import { DurableObject } from 'cloudflare:workers';
import {
  MIN_PLAYERS,
  MAX_PLAYERS,
  DEFAULT_SETTINGS,
  cleanName,
  dealRound,
  getTopic,
  isCorrectGuess,
  mergeSettings,
  randomId,
  scoreRound,
  secretWord,
  tallyVotes,
} from '../shared/game.js';

// A room with no messages for this long (and nobody connected) is deleted.
const IDLE_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_MESSAGE_BYTES = 4096;
const TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/;
const IN_ROUND = new Set(['clues', 'voting', 'guess']);

class GameError extends Error {}

const send = (ws, msg) => {
  try {
    ws.send(JSON.stringify(msg));
  } catch {
    // socket already closing — nothing to do
  }
};

/**
 * One Durable Object per room code. It is the single source of truth: clients
 * send intents ("vote for X"), the room validates them, mutates state, persists,
 * and pushes each player a *personalised* view. Secrets (the word, who the
 * chameleon is) never leave the server for players who shouldn't see them.
 *
 * Uses the WebSocket Hibernation API so idle rooms cost nothing; all state is
 * persisted to storage and reloaded in the constructor after hibernation.
 */
export class GameRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.room = null;
    ctx.blockConcurrencyWhile(async () => {
      this.room = (await ctx.storage.get('room')) ?? null;
    });
    // Answer keep-alive pings without waking the object.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  // ---------------------------------------------------------------- RPC ----

  /** Called by the Worker to create the room with its host already seated. */
  async create({ code, token, name }) {
    if (this.room) return { ok: false, error: 'exists' };
    const cleaned = cleanName(name);
    if (!cleaned) return { ok: false, error: 'Enter a name.' };
    if (!TOKEN_RE.test(token ?? '')) return { ok: false, error: 'Bad session token.' };

    const host = this.newPlayer(token, cleaned);
    const now = Date.now();
    this.room = {
      code,
      createdAt: now,
      lastActive: now,
      hostId: host.id,
      phase: 'lobby',
      settings: { ...DEFAULT_SETTINGS },
      players: [host],
      round: null,
      roundNo: 0,
    };
    await this.persist();
    await this.scheduleAlarm(); // arms idle cleanup, so abandoned rooms are deleted
    return { ok: true };
  }

  async info() {
    if (!this.room) return { exists: false };
    return {
      exists: true,
      phase: this.room.phase,
      players: this.room.players.length,
      joinable: this.isJoinable(),
    };
  }

  // ---------------------------------------------------------- WebSocket ----

  async fetch(request) {
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Expected a WebSocket upgrade', { status: 426 });
    }
    const { 0: client, 1: server } = new WebSocketPair();
    if (!this.room) {
      // Accept just long enough to tell the client why, then close.
      server.accept();
      send(server, { type: 'fatal', code: 'not_found', message: 'This room no longer exists.' });
      server.close(4404, 'not found');
      return new Response(null, { status: 101, webSocket: client });
    }
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ playerId: null });
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== 'string' || raw.length > MAX_MESSAGE_BYTES) return;
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!msg || typeof msg.type !== 'string') return;

    if (!this.room) {
      send(ws, { type: 'fatal', code: 'not_found', message: 'This room no longer exists.' });
      ws.close(4404, 'not found');
      return;
    }

    try {
      if (msg.type === 'hello') {
        await this.onHello(ws, msg);
        return;
      }
      const { playerId } = ws.deserializeAttachment() ?? {};
      const me = this.player(playerId);
      if (!me) throw new GameError('You are not in this room.');
      await this.onAction(me, msg);
    } catch (err) {
      if (err instanceof GameError) send(ws, { type: 'error', message: err.message });
      else {
        console.error('room error', err);
        send(ws, { type: 'error', message: 'Something went wrong.' });
      }
    }
  }

  async webSocketClose(ws, code, reason) {
    try {
      ws.close(code, reason);
    } catch {
      // already closed
    }
    await this.afterDisconnect(ws);
  }

  async webSocketError(ws) {
    await this.afterDisconnect(ws);
  }

  async afterDisconnect(ws) {
    if (!this.room) return;
    this.broadcast(ws); // others see this player go offline
    await this.scheduleAlarm();
  }

  // ------------------------------------------------------------- Alarms ----

  // One alarm drives both the voting deadline and idle cleanup. To stay light
  // on storage writes (free tier: 100k rows/day), it is NOT re-armed on every
  // action: it's set when a room is created/voting starts, and when it fires it
  // re-checks reality and re-arms for whatever is due next.

  async alarm() {
    if (!this.room) return;
    const now = Date.now();
    const r = this.room.round;

    if (this.room.phase === 'voting' && r?.voteEndsAt && now >= r.voteEndsAt - 250) {
      this.finishVoting();
      await this.persist();
      this.broadcast();
    } else if (now >= this.room.lastActive + IDLE_TTL_MS) {
      if (this.ctx.getWebSockets().length === 0) {
        this.room = null;
        await this.ctx.storage.deleteAll();
        return;
      }
      this.room.lastActive = now; // people still connected, just quiet
      await this.persist();
    }
    await this.ctx.storage.setAlarm(this.nextDue());
  }

  nextDue() {
    const r = this.room.round;
    if (this.room.phase === 'voting' && r?.voteEndsAt) return r.voteEndsAt;
    return this.room.lastActive + IDLE_TTL_MS;
  }

  async scheduleAlarm() {
    if (!this.room) {
      await this.ctx.storage.deleteAlarm();
      return;
    }
    const current = await this.ctx.storage.getAlarm(); // a read, not a write
    const due = this.nextDue();
    // Only write when nothing is armed, or something is due sooner than the armed alarm.
    if (current === null || due < current) await this.ctx.storage.setAlarm(due);
  }

  // ------------------------------------------------------------ Handlers ---

  async onHello(ws, { token, name }) {
    if (!TOKEN_RE.test(token ?? '')) {
      send(ws, { type: 'fatal', code: 'bad_token', message: 'Invalid session.' });
      ws.close(4400, 'bad token');
      return;
    }
    let me = this.room.players.find((p) => p.token === token);

    if (!me) {
      const fail = (code, message) => {
        send(ws, { type: 'join_error', code, message });
        ws.close(4403, code);
      };
      if (!this.isJoinable()) {
        return fail(
          this.room.players.length >= MAX_PLAYERS ? 'full' : 'in_progress',
          this.room.players.length >= MAX_PLAYERS
            ? `Room is full (max ${MAX_PLAYERS}).`
            : 'A round is in progress. You can join when it ends.',
        );
      }
      const cleaned = cleanName(name);
      if (!cleaned) return fail('name_required', 'Enter a name.');
      if (this.room.players.some((p) => p.name.toLowerCase() === cleaned.toLowerCase())) {
        return fail('name_taken', 'Someone in the room already has that name.');
      }
      me = this.newPlayer(token, cleaned);
      this.room.players.push(me);
      if (!this.player(this.room.hostId)) this.room.hostId = me.id;
    }

    ws.serializeAttachment({ playerId: me.id });
    this.room.lastActive = Date.now();
    await this.commit();
  }

  async onAction(me, msg) {
    const room = this.room;
    const r = room.round;
    const phase = room.phase;
    room.lastActive = Date.now();

    // Host actions. If the host has dropped, anyone still connected may act,
    // so a room can never get stuck waiting on an absent host.
    const requireControl = () => {
      if (me.id !== room.hostId && this.isConnected(room.hostId)) {
        throw new GameError('Only the host can do that.');
      }
    };
    const requirePhase = (...allowed) => {
      if (!allowed.includes(phase)) throw new GameError('Not possible right now.');
    };

    switch (msg.type) {
      case 'settings': {
        requireControl();
        requirePhase('lobby', 'results');
        room.settings = mergeSettings(room.settings, msg.settings ?? {});
        break;
      }

      case 'start': {
        requireControl();
        requirePhase('lobby', 'results');
        if (room.players.length < MIN_PLAYERS) {
          throw new GameError(`Need at least ${MIN_PLAYERS} players.`);
        }
        const deal = dealRound(room.players.map((p) => p.id), room.settings);
        room.roundNo += 1;
        room.round = { ...deal, no: room.roundNo, votes: {}, voteEndsAt: null, tally: null, result: null };
        room.phase = 'clues';
        break;
      }

      case 'startVoting': {
        requireControl();
        requirePhase('clues');
        r.votes = {};
        r.voteEndsAt = room.settings.voteSeconds > 0 ? Date.now() + room.settings.voteSeconds * 1000 : null;
        room.phase = 'voting';
        break;
      }

      case 'vote': {
        requirePhase('voting');
        if (!r.order.includes(me.id)) throw new GameError('You are not in this round.');
        const target = msg.targetId;
        if (target === me.id) throw new GameError("You can't vote for yourself.");
        if (!r.order.includes(target)) throw new GameError('Pick a player in this round.');
        r.votes[me.id] = target; // may change until voting closes
        if (r.order.every((id) => r.votes[id])) this.finishVoting();
        break;
      }

      case 'endVoting': {
        requireControl();
        requirePhase('voting');
        this.finishVoting();
        break;
      }

      case 'guess': {
        requirePhase('guess');
        if (me.id !== r.chameleonId) throw new GameError('Only the Chameleon guesses.');
        const { row, col } = msg;
        if (![row, col].every((n) => Number.isInteger(n) && n >= 0 && n < 4)) {
          throw new GameError('Pick a square.');
        }
        const word = getTopic(r.lang, r.topicIndex).words[row][col];
        this.finishRound(isCorrectGuess(r, row, col) ? 'guessed' : 'caught', { row, col, word });
        break;
      }

      case 'skipGuess': {
        // Escape hatch when the caught chameleon has disconnected.
        requireControl();
        requirePhase('guess');
        if (this.isConnected(r.chameleonId)) throw new GameError('The Chameleon is still choosing.');
        this.finishRound('caught', null);
        break;
      }

      case 'toLobby': {
        // Back to settings; from mid-round this cancels the round without scoring.
        requireControl();
        room.phase = 'lobby';
        room.round = null;
        break;
      }

      case 'kick': {
        requireControl();
        if (msg.playerId === me.id) throw new GameError("You can't kick yourself.");
        if (!this.player(msg.playerId)) return;
        this.removePlayer(msg.playerId, 'kicked');
        break;
      }

      case 'leave': {
        this.removePlayer(me.id, 'left');
        break;
      }

      default:
        throw new GameError('Unknown action.');
    }

    await this.commit();
  }

  // ------------------------------------------------------------- Rules -----

  finishVoting() {
    const r = this.room.round;
    const t = tallyVotes(r.votes);
    r.voteEndsAt = null;
    r.tally = { counts: t.counts, accusedId: t.accusedId, tie: t.tie };
    if (t.accusedId && t.accusedId === r.chameleonId) {
      this.room.phase = 'guess';
    } else {
      this.finishRound('escaped', null);
    }
  }

  finishRound(outcome, guess) {
    const r = this.room.round;
    const ids = r.order.filter((id) => this.player(id));
    const delta = scoreRound(outcome, r.chameleonId, ids);
    for (const p of this.room.players) p.score += delta[p.id] ?? 0;
    r.result = { outcome, delta, guess };
    this.room.phase = 'results';
  }

  removePlayer(id, why) {
    const room = this.room;
    const gone = this.player(id);
    if (!gone) return;
    room.players = room.players.filter((p) => p.id !== id);

    // Tell every tab this player had open, then disconnect them.
    for (const ws of this.socketsFor(id)) {
      send(ws, { type: why, message: why === 'kicked' ? 'The host removed you from the room.' : 'You left the room.' });
      ws.serializeAttachment({ playerId: null });
      try {
        ws.close(4000, why);
      } catch {
        // ignore
      }
    }

    if (room.players.length === 0) {
      this.room = null;
      return;
    }
    if (room.hostId === id) room.hostId = room.players[0].id; // longest-seated player

    const r = room.round;
    if (r && IN_ROUND.has(room.phase)) {
      if (id === r.chameleonId || room.players.length < MIN_PLAYERS) {
        room.phase = 'lobby';
        room.round = null;
        this.notice(`${gone.name} left, so the round was cancelled.`);
        return;
      }
      r.order = r.order.filter((pid) => pid !== id);
      delete r.votes[id];
      for (const [voter, target] of Object.entries(r.votes)) if (target === id) delete r.votes[voter];
      if (room.phase === 'voting' && r.order.every((pid) => r.votes[pid])) this.finishVoting();
    }
    this.notice(`${gone.name} ${why === 'kicked' ? 'was removed' : 'left'}.`);
  }

  // ------------------------------------------------------------ Helpers ----

  newPlayer(token, name) {
    return { id: randomId(), token, name, score: 0, joinedAt: Date.now() };
  }

  player(id) {
    return id ? this.room?.players.find((p) => p.id === id) ?? null : null;
  }

  isJoinable() {
    return (this.room.phase === 'lobby' || this.room.phase === 'results') && this.room.players.length < MAX_PLAYERS;
  }

  socketsFor(playerId) {
    return this.ctx.getWebSockets().filter((ws) => ws.deserializeAttachment()?.playerId === playerId);
  }

  connectedIds(exclude) {
    const ids = new Set();
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === exclude || ws.readyState !== 1 /* OPEN */) continue;
      const id = ws.deserializeAttachment()?.playerId;
      if (id) ids.add(id);
    }
    return ids;
  }

  isConnected(playerId) {
    return this.connectedIds().has(playerId);
  }

  notice(message) {
    this.pendingNotices = [...(this.pendingNotices ?? []), message];
  }

  async persist() {
    if (this.room) await this.ctx.storage.put('room', this.room);
    else await this.ctx.storage.deleteAll();
  }

  /** Save, re-arm alarms, and push fresh state to everyone. */
  async commit() {
    await this.persist();
    await this.scheduleAlarm();
    this.broadcast();
  }

  broadcast(exclude = null) {
    const notices = this.pendingNotices ?? [];
    this.pendingNotices = [];
    if (!this.room) return;
    const connected = this.connectedIds(exclude);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === exclude) continue;
      const me = this.player(ws.deserializeAttachment()?.playerId);
      if (!me) continue;
      send(ws, this.viewFor(me, connected));
      for (const message of notices) send(ws, { type: 'notice', message });
    }
  }

  /** Everything this player is allowed to know — and nothing more. */
  viewFor(me, connected) {
    const room = this.room;
    const r = room.round;
    const phase = room.phase;
    const caughtOrDone = phase === 'guess' || phase === 'results';
    const done = phase === 'results';

    let round = null;
    if (r) {
      const topic = getTopic(r.lang, r.topicIndex);
      const inRound = r.order.includes(me.id) || r.chameleonId === me.id;
      let card = null;
      if (inRound) {
        card =
          me.id === r.chameleonId
            ? { chameleon: true }
            : { chameleon: false, row: r.row, col: r.col, word: r.cardStyle === 'coords' ? null : secretWord(r) };
      }
      round = {
        no: r.no,
        category: topic.category,
        words: topic.words,
        order: r.order,
        cardStyle: r.cardStyle,
        card,
        voteEndsAt: r.voteEndsAt,
        myVote: r.votes[me.id] ?? null,
        votedIds: phase === 'voting' ? Object.keys(r.votes) : [],
        chameleonId: caughtOrDone ? r.chameleonId : null,
        tally: caughtOrDone ? r.tally : null,
        votes: done ? r.votes : null,
        secret: done ? { row: r.row, col: r.col, word: secretWord(r) } : null,
        result: done ? r.result : null,
      };
    }

    return {
      type: 'state',
      serverNow: Date.now(),
      code: room.code,
      phase,
      hostId: room.hostId,
      you: me.id,
      settings: room.settings,
      players: room.players.map((p) => ({
        id: p.id,
        name: p.name,
        score: p.score,
        connected: connected.has(p.id),
      })),
      round,
    };
  }
}
