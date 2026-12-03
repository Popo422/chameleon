import { DurableObject } from 'cloudflare:workers';
import {
  MIN_PLAYERS,
  MAX_PLAYERS,
  OFFLINE_GRACE_MS,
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

// Rooms clean themselves up (see alarm()):
const EMPTY_LOBBY_MS = 15 * 60 * 1000; // nobody connected, sitting in the lobby
const EMPTY_GAME_MS = 60 * 60 * 1000; // nobody connected mid-game: time for people to come back
const IDLE_TTL_MS = 6 * 60 * 60 * 1000; // nothing has happened for this long, connected or not
// Clients ping every 15 s (auto-answered without waking the object). A socket silent
// for this long counts as offline even if the network hasn't noticed it died. Generous
// enough for background tabs, whose timers browsers throttle to about one a minute.
const STALE_MS = 75 * 1000;
// A socket has this long to say hello before it may be closed to make room.
const HELLO_MS = 10 * 1000;
const MAX_SOCKETS = MAX_PLAYERS * 3 + 8;
const MAX_GONE = 40; // remembered tokens of players who left or were removed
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
      emptySince: now, // until the host's socket says hello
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

  /** Leave over HTTP, for a client whose socket is down. Idempotent. */
  async leave(token) {
    const me = this.room?.players.find((p) => p.token === token);
    if (!me) return { ok: true };
    this.room.lastActive = Date.now();
    this.removePlayer(me.id, 'left');
    await this.commit();
    return { ok: true };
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
    // Dead or anonymous sockets must not pile up or crowd out real players.
    this.prune();
    const open = this.ctx.getWebSockets().filter((ws) => ws.readyState === 1 /* OPEN */).length;
    if (open >= MAX_SOCKETS) return new Response('Room is busy', { status: 503 });
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ playerId: null, at: Date.now() });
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
    if (this.settle()) await this.persist();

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
    // Tell the sender its numbered action was dealt with (applied or refused),
    // so it knows not to resend it after a reconnect.
    if (msg.type !== 'hello' && Number.isInteger(msg.n)) send(ws, { type: 'ack', n: msg.n });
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
    const now = Date.now();
    const connected = this.connectedIds(ws);
    const me = this.player(ws.deserializeAttachment()?.playerId);
    let dirty = false;
    if (me && !connected.has(me.id)) {
      me.offlineAt = now; // starts the grace period before others may act for them
      dirty = true;
    }
    if (connected.size === 0 && this.room.emptySince == null) {
      this.room.emptySince = now; // starts the empty-room cleanup clock
      dirty = true;
    }
    if (dirty) await this.persist();
    this.broadcast(ws); // others see this player go offline
    await this.scheduleAlarm();
  }

  // ------------------------------------------------------------- Alarms ----

  // One alarm drives the voting deadline and room cleanup. To stay light on
  // storage writes (free tier: 100k rows/day), it is NOT re-armed on every
  // action: it's set when a room is created/voting starts/the room empties, and
  // when it fires it re-checks reality and re-arms for whatever is due next.

  async alarm() {
    if (!this.room) return;
    const now = Date.now();
    const room = this.room;
    const r = room.round;

    this.prune();
    // Sockets that died without closing never told us the room emptied.
    const empty = this.connectedIds().size === 0;
    const emptySince = empty ? room.emptySince ?? now : null;
    let dirty = this.settle() || emptySince !== (room.emptySince ?? null);
    room.emptySince = emptySince;

    if (room.phase === 'voting' && r?.voteEndsAt && now >= r.voteEndsAt - 250) {
      this.finishVoting();
      await this.persist();
      this.broadcast();
      dirty = false;
    } else if ((empty && now >= emptySince + this.emptyTtl()) || now >= room.lastActive + IDLE_TTL_MS) {
      await this.destroy();
      return;
    }
    if (dirty) await this.persist();
    await this.ctx.storage.setAlarm(Math.max(this.nextDue(), now + 1000));
  }

  emptyTtl() {
    return this.room.phase === 'lobby' ? EMPTY_LOBBY_MS : EMPTY_GAME_MS;
  }

  nextDue() {
    const room = this.room;
    const r = room.round;
    let due = room.lastActive + IDLE_TTL_MS;
    if (room.emptySince != null) due = Math.min(due, room.emptySince + this.emptyTtl());
    if (room.phase === 'voting' && r?.voteEndsAt) due = Math.min(due, r.voteEndsAt);
    return due;
  }

  /** Delete the room and everything stored for it. */
  async destroy() {
    for (const ws of this.ctx.getWebSockets()) {
      send(ws, { type: 'fatal', code: 'not_found', message: 'This room was closed because nobody was playing.' });
      try {
        ws.close(4404, 'closed');
      } catch {
        // already closed
      }
    }
    this.room = null;
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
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
    // Someone who left or was removed is told so instead of being quietly
    // re-seated (or left staring at a frozen screen). A lobby kick sticks.
    const gone = this.room.gone?.[token];
    if (gone) {
      const kicked = gone !== 'left';
      send(ws, {
        type: kicked ? 'kicked' : 'left',
        banned: gone === 'banned',
        message: kicked ? 'The host removed you from the room.' : 'You left the room.',
      });
      ws.close(4000, gone);
      return;
    }

    let me = this.room.players.find((p) => p.token === token);

    if (me) {
      // Same seat; pick up a changed name unless someone else has it.
      const cleaned = cleanName(name);
      if (cleaned && cleaned !== me.name && !this.room.players.some((p) => p !== me && p.name.toLowerCase() === cleaned.toLowerCase())) {
        me.name = cleaned;
      }
    } else {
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
    }

    me.onlineAt = Date.now();
    ws.serializeAttachment({ playerId: me.id, at: Date.now() });
    this.room.lastActive = Date.now();
    this.room.emptySince = null;
    await this.commit();
  }

  async onAction(me, msg) {
    const room = this.room;
    const r = room.round;
    const phase = room.phase;
    room.lastActive = Date.now();

    // Host actions. If the host has been gone for longer than the grace period,
    // anyone still connected may act, so a room can never get stuck waiting on
    // an absent host (but a brief drop doesn't cost them the controls).
    const requireControl = () => {
      if (me.id !== room.hostId && !this.isAway(room.hostId)) {
        throw new GameError(
          this.isConnected(room.hostId) ? 'Only the host can do that.' : 'The host dropped. Give them a minute to reconnect.',
        );
      }
    };
    const requirePhase = (...allowed) => {
      if (!allowed.includes(phase)) throw new GameError('Not possible right now.');
    };

    switch (msg.type) {
      case 'settings': {
        requireControl();
        requirePhase('lobby', 'results');
        room.settings = mergeSettings(room.settings, msg.settings && typeof msg.settings === 'object' ? msg.settings : {});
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
        if (!this.isAway(r.chameleonId)) {
          throw new GameError(
            this.isConnected(r.chameleonId) ? 'The Chameleon is still choosing.' : 'Give the Chameleon a minute to reconnect.',
          );
        }
        this.finishRound('caught', null);
        break;
      }

      case 'toLobby': {
        // Back to settings; from mid-round this cancels the round without scoring.
        requireControl();
        requirePhase('clues', 'voting', 'guess', 'results');
        room.phase = 'lobby';
        room.round = null;
        break;
      }

      case 'kick': {
        requireControl();
        if (msg.playerId === me.id) throw new GameError("You can't kick yourself.");
        if (!this.player(msg.playerId)) return;
        // Removed between rounds means not welcome back; removed mid-round just frees a stuck seat.
        this.removePlayer(msg.playerId, IN_ROUND.has(phase) ? 'kicked' : 'banned');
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
    // So the results still read properly if someone leaves while they're up.
    r.names = Object.fromEntries(this.room.players.map((p) => [p.id, p.name]));
    this.room.phase = 'results';
  }

  removePlayer(id, why) {
    const room = this.room;
    const gone = this.player(id);
    if (!gone) return;
    room.players = room.players.filter((p) => p.id !== id);
    const kicked = why !== 'left';

    // Remember the token, so a socket that reconnects later (it may have been
    // offline just now) is told what happened rather than re-seated.
    const goneTokens = Object.entries({ ...room.gone, [gone.token]: why });
    room.gone = Object.fromEntries(goneTokens.slice(-MAX_GONE));

    // Tell every tab this player had open, then disconnect them.
    for (const ws of this.socketsFor(id)) {
      send(ws, {
        type: kicked ? 'kicked' : 'left',
        banned: why === 'banned',
        message: kicked ? 'The host removed you from the room.' : 'You left the room.',
      });
      ws.serializeAttachment({ playerId: null, at: Date.now() });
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
    this.ensureHost();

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
    this.notice(`${gone.name} ${kicked ? 'was removed' : 'left'}.`);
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

  /** The host must always be someone in the room: the first connected player, else the longest-seated. */
  ensureHost() {
    const room = this.room;
    if (!room || room.players.length === 0 || this.player(room.hostId)) return;
    const connected = this.connectedIds();
    room.hostId = (room.players.find((p) => connected.has(p.id)) ?? room.players[0]).id;
  }

  socketsFor(playerId) {
    return this.ctx.getWebSockets().filter((ws) => ws.deserializeAttachment()?.playerId === playerId);
  }

  /** When a socket last pinged (answered automatically, even while hibernating) or said hello. */
  heard(ws) {
    const pinged = this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0;
    return Math.max(pinged, ws.deserializeAttachment()?.at ?? 0);
  }

  /** Close sockets that never said who they are or have gone silent. */
  prune() {
    const now = Date.now();
    for (const ws of this.ctx.getWebSockets()) {
      const id = ws.deserializeAttachment()?.playerId;
      const heard = this.heard(ws);
      if (heard > now - (id ? STALE_MS : HELLO_MS)) continue;
      const p = this.player(id);
      if (p) p.offlineAt = Math.max(p.offlineAt ?? 0, heard);
      try {
        ws.close(4001, 'stale'); // a client that is in fact alive just reconnects
      } catch {
        // already closed
      }
    }
  }

  connectedIds(exclude) {
    const ids = new Set();
    const cutoff = Date.now() - STALE_MS;
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === exclude || ws.readyState !== 1 /* OPEN */) continue;
      const id = ws.deserializeAttachment()?.playerId;
      if (id && this.heard(ws) > cutoff) ids.add(id);
    }
    return ids;
  }

  isConnected(playerId) {
    return this.connectedIds().has(playerId);
  }

  /**
   * Make sure every offline player has a drop time on record. Normally
   * afterDisconnect() does it, but a socket can vanish without its close
   * handler having run (yet, or at all: e.g. a deploy), and the grace period
   * must still start counting.
   */
  settle(connected = this.connectedIds()) {
    let dirty = false;
    for (const p of this.room.players) {
      if (connected.has(p.id) || (p.offlineAt ?? 0) >= (p.onlineAt ?? 0) || this.socketsFor(p.id).length > 0) continue;
      p.offlineAt = Date.now();
      dirty = true;
    }
    return dirty;
  }

  /** When an offline player was last known to be here (0 if unknown, e.g. older stored rooms). */
  lastSeen(playerId) {
    let seen = this.player(playerId)?.offlineAt ?? 0;
    for (const ws of this.socketsFor(playerId)) seen = Math.max(seen, this.heard(ws));
    return seen;
  }

  /** Offline for long enough that the others needn't wait for them. */
  isAway(playerId) {
    if (!this.player(playerId)) return true;
    return !this.isConnected(playerId) && this.lastSeen(playerId) <= Date.now() - OFFLINE_GRACE_MS;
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
    this.ensureHost();
    await this.persist();
    await this.scheduleAlarm();
    this.broadcast();
  }

  broadcast(exclude = null) {
    const notices = this.pendingNotices ?? [];
    this.pendingNotices = [];
    if (!this.room) return;
    const connected = this.connectedIds(exclude);
    this.settle(connected);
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
        names: done ? r.names ?? null : null,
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
        // When they dropped (server clock); others may act for them OFFLINE_GRACE_MS later.
        offlineAt: connected.has(p.id) ? null : this.lastSeen(p.id),
      })),
      round,
    };
  }
}
