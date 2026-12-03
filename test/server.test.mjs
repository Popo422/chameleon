// Protocol test against the real Worker + Durable Object.
// Run `npm run dev` first, then `npm run test:server` (BASE_URL to override).
import assert from 'node:assert/strict';
import WebSocket from 'ws';

const BASE = process.env.BASE_URL ?? 'http://localhost:5180';
const WS_BASE = BASE.replace(/^http/, 'ws');
let tokenSeq = 0;
const token = () => `test-token-${Date.now()}-${++tokenSeq}-abcdef`;

async function createRoom(name) {
  const t = token();
  const res = await fetch(`${BASE}/api/rooms`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: t, name }),
  });
  const body = await res.json();
  assert.equal(res.status, 200, JSON.stringify(body));
  return { code: body.code, token: t };
}

/** A scripted player: connects, says hello, records every message. */
function player(code, name, tok = token()) {
  const ws = new WebSocket(`${WS_BASE}/api/rooms/${code}/ws`);
  const p = { name, token: tok, ws, msgs: [], state: null, waiters: [] };
  ws.on('message', (data) => {
    const text = data.toString();
    if (text === 'pong') return;
    const msg = JSON.parse(text);
    p.msgs.push(msg);
    if (msg.type === 'state') p.state = msg;
    p.waiters = p.waiters.filter((w) => !w(msg));
  });
  p.opened = new Promise((resolve, reject) => {
    ws.once('open', () => {
      ws.send(JSON.stringify({ type: 'hello', token: tok, name }));
      resolve();
    });
    ws.once('error', reject);
  });
  // Keep-alive like the real client; a silent socket counts as offline after a while.
  const ping = setInterval(() => ws.readyState === WebSocket.OPEN && ws.send('ping'), 15_000);
  ws.once('close', () => clearInterval(ping));
  p.send = (type, data = {}) => ws.send(JSON.stringify({ type, ...data }));
  /** Resolve with the first message (past or future) matching pred. */
  p.wait = (pred, label = 'message', ms = 5000) =>
    new Promise((resolve, reject) => {
      const hit = p.msgs.find(pred);
      if (hit) return resolve(hit);
      const timer = setTimeout(() => reject(new Error(`${name}: timed out waiting for ${label}`)), ms);
      p.waiters.push((msg) => {
        if (!pred(msg)) return false;
        clearTimeout(timer);
        resolve(msg);
        return true;
      });
    });
  /** Wait for a *new* state matching pred. */
  p.until = (pred, label = 'state', ms = 5000) => {
    const start = p.msgs.length;
    if (p.state && pred(p.state)) return Promise.resolve(p.state);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${name}: timed out waiting for ${label}; last phase=${p.state?.phase}`)), ms);
      p.waiters.push((msg) => {
        if (msg.type !== 'state' || p.msgs.length <= start || !pred(msg)) return false;
        clearTimeout(timer);
        resolve(msg);
        return true;
      });
    });
  };
  p.close = () => ws.close();
  return p;
}

const results = [];
async function step(name, fn) {
  const t0 = Date.now();
  try {
    await fn();
    results.push(`ok   ${name} (${Date.now() - t0}ms)`);
  } catch (err) {
    results.push(`FAIL ${name}\n     ${err.stack}`);
    throw err;
  }
}

async function main() {
  let code, alice, bob, carol, dave;

  await step('create room + info', async () => {
    const created = await createRoom('Alice');
    code = created.code;
    assert.match(code, /^[A-Z]{4}$/);
    const info = await (await fetch(`${BASE}/api/rooms/${code}`)).json();
    assert.deepEqual(info, { exists: true, phase: 'lobby', players: 1, joinable: true });
    const missing = await (await fetch(`${BASE}/api/rooms/ZZZZ`)).json();
    assert.equal(missing.exists, false);
    alice = player(code, 'Alice', created.token);
    await alice.opened;
    await alice.until((s) => s.players.length === 1, 'host state');
    assert.equal(alice.state.hostId, alice.state.you);
  });

  await step('players join; duplicate names rejected', async () => {
    bob = player(code, 'Bob');
    carol = player(code, 'Carol');
    await Promise.all([bob.opened, carol.opened]);
    await alice.until((s) => s.players.length === 3, '3 players');
    const dupe = player(code, 'bob');
    const err = await dupe.wait((m) => m.type === 'join_error', 'join_error');
    assert.equal(err.code, 'name_taken');
  });

  await step('non-host cannot start; host can', async () => {
    bob.send('start');
    const err = await bob.wait((m) => m.type === 'error', 'error');
    assert.match(err.message, /host/i);
    alice.send('settings', { settings: { topicIndex: 0, voteSeconds: 0 } });
    await alice.until((s) => s.settings.topicIndex === 0 && s.settings.voteSeconds === 0, 'settings applied');
    alice.send('start');
    await Promise.all([alice, bob, carol].map((p) => p.until((s) => s.phase === 'clues', 'clues')));
  });

  let chameleon, others, secret;
  await step('secrets: only non-chameleons get the word; nobody learns who the chameleon is', async () => {
    const all = [alice, bob, carol];
    const cards = all.map((p) => p.state.round.card);
    const chamIdx = cards.findIndex((c) => c.chameleon);
    assert.equal(cards.filter((c) => c.chameleon).length, 1, 'exactly one chameleon');
    chameleon = all[chamIdx];
    others = all.filter((p) => p !== chameleon);
    secret = others[0].state.round.card;
    for (const p of others) {
      assert.equal(p.state.round.card.word, secret.word);
      assert.deepEqual([p.state.round.card.row, p.state.round.card.col], [secret.row, secret.col]);
    }
    for (const p of all) {
      const r = p.state.round;
      assert.equal(r.chameleonId, null);
      assert.equal(r.secret, null);
      assert.equal(r.votes, null);
    }
    const chamJson = JSON.stringify(chameleon.state);
    assert.ok(!chamJson.includes('"row":') && !chamJson.includes('"col":'), 'chameleon view must not include the secret square');
    assert.deepEqual(chameleon.state.round.card, { chameleon: true });
    // Everyone sees the same board and clue order.
    assert.deepEqual(alice.state.round.words, bob.state.round.words);
    assert.deepEqual(alice.state.round.order, carol.state.round.order);
  });

  await step('mid-round join is refused', async () => {
    const late = player(code, 'Late');
    const err = await late.wait((m) => m.type === 'join_error', 'join_error');
    assert.equal(err.code, 'in_progress');
  });

  await step('reconnect with the same token keeps the seat', async () => {
    const id = bob.state.you;
    const card = bob.state.round.card;
    bob.close();
    await alice.until((s) => s.players.find((p) => p.id === id)?.connected === false, 'bob offline');
    const bob2 = player(code, 'Bob', bob.token);
    await bob2.until((s) => s.phase === 'clues', 'bob back');
    assert.equal(bob2.state.you, id);
    assert.deepEqual(bob2.state.round.card, card);
    if (chameleon === bob) chameleon = bob2;
    others = others.map((p) => (p === bob ? bob2 : p));
    bob = bob2;
    await alice.until((s) => s.players.find((p) => p.id === id)?.connected === true, 'bob online');
  });

  await step('rejoining under a changed name keeps the seat and updates the name', async () => {
    const id = bob.state.you;
    const tab = player(code, 'Robert', bob.token);
    await tab.until((s) => s.you === id, 'second tab seated');
    await alice.until((s) => s.players.find((p) => p.id === id)?.name === 'Robert', 'renamed');
    assert.equal(alice.state.players.length, 3, 'no extra seat');
    const clash = player(code, 'Carol', bob.token); // someone else has that name: keep the old one
    await clash.until((s) => s.you === id, 'third tab seated');
    assert.equal(clash.state.players.find((p) => p.id === id).name, 'Robert');
    tab.close();
    clash.close();
  });

  await step('voting: self-vote rejected; unanimous accusation → guess → correct guess scores 1', async () => {
    alice.send('startVoting');
    await Promise.all([alice, bob, carol].map((p) => p.until((s) => s.phase === 'voting', 'voting')));
    const chamId = chameleon.state.you;
    chameleon.send('vote', { targetId: chamId });
    const err = await chameleon.wait((m) => m.type === 'error' && /yourself/.test(m.message), 'self-vote error');
    assert.ok(err);
    for (const p of others) p.send('vote', { targetId: chamId });
    await alice.until((s) => s.round.votedIds.length === 2, '2 votes');
    chameleon.send('vote', { targetId: others[0].state.you });
    await Promise.all([alice, bob, carol].map((p) => p.until((s) => s.phase === 'guess', 'guess')));
    for (const p of [alice, bob, carol]) assert.equal(p.state.round.chameleonId, chamId);
    assert.equal(chameleon.state.round.card.chameleon, true);
    assert.equal(chameleon.state.round.secret, null, 'chameleon must not get the secret before guessing');
    // Nothing the chameleon was ever sent this round gives away the square or the word's position.
    for (const m of chameleon.msgs.filter((x) => x.type === 'state' && x.round && x.phase !== 'results')) {
      assert.ok(!/"(row|col|secret)":\s*[^n]/.test(JSON.stringify(m)), 'no secret in any chameleon message');
    }
    // ...and nobody was told who the chameleon is before they were caught.
    for (const p of [alice, bob, carol]) {
      for (const m of p.msgs.filter((x) => x.type === 'state' && (x.phase === 'clues' || x.phase === 'voting'))) {
        assert.equal(m.round.chameleonId, null);
        assert.equal(m.round.tally, null);
      }
    }
    alice.send('start');
    await alice.wait((m) => m.type === 'error' && /right now/.test(m.message), 'start refused mid-round');
    others[0].send('guess', { row: 0, col: 0 });
    await others[0].wait((m) => m.type === 'error' && /Chameleon/.test(m.message), 'non-chameleon guess rejected');
    chameleon.send('guess', { row: secret.row, col: secret.col });
    const done = await alice.until((s) => s.phase === 'results', 'results');
    assert.equal(done.round.result.outcome, 'guessed');
    assert.equal(done.players.find((p) => p.id === chamId).score, 1);
    assert.equal(done.round.secret.word, secret.word);
    assert.equal(Object.keys(done.round.votes).length, 3);
  });

  let eve;
  await step('late joiner allowed between rounds, sits out nothing', async () => {
    dave = player(code, 'Dave');
    await alice.until((s) => s.players.length === 4, 'dave joined');
    assert.equal(dave.state.round.card, null, 'not dealt into the finished round');
    eve = player(code, 'Eve');
    await alice.until((s) => s.players.length === 5, 'eve joined');
  });

  await step('next round: tie means the chameleon escapes (+2)', async () => {
    alice.send('start');
    const all = [alice, bob, carol, dave, eve];
    await Promise.all(all.map((p) => p.until((s) => s.phase === 'clues' && s.round.no === 2, 'round 2')));
    const cham = all.find((p) => p.state.round.card.chameleon);
    const before = alice.state.players.find((p) => p.id === cham.state.you).score;
    alice.send('startVoting');
    await Promise.all(all.map((p) => p.until((s) => s.phase === 'voting', 'voting 2')));
    const ids = all.map((p) => p.state.you);
    // 2 votes each for ids[0] and ids[1] → tie
    all[0].send('vote', { targetId: ids[1] });
    all[1].send('vote', { targetId: ids[0] });
    all[2].send('vote', { targetId: ids[0] });
    all[3].send('vote', { targetId: ids[1] });
    all[4].send('vote', { targetId: ids[2] });
    const res = await alice.until((s) => s.phase === 'results', 'results 2');
    assert.equal(res.round.tally.tie, true);
    assert.equal(res.round.result.outcome, 'escaped');
    assert.equal(res.players.find((p) => p.id === cham.state.you).score, before + 2);
  });

  await step('leaving on the results screen (over HTTP) leaves the results intact for the others', async () => {
    const eveId = eve.state.you;
    const before = bob.state.round;
    const res = await fetch(`${BASE}/api/rooms/${code}/leave`, { method: 'POST', body: JSON.stringify({ token: eve.token }) });
    assert.deepEqual(await res.json(), { ok: true });
    await eve.wait((m) => m.type === 'left', 'left over the socket too');
    const s = await bob.until((st) => st.players.length === 4, 'eve gone');
    assert.equal(s.phase, 'results');
    assert.deepEqual(s.round.result, before.result);
    assert.deepEqual(s.round.secret, before.secret);
    assert.equal(s.round.chameleonId, before.chameleonId);
    assert.equal(s.round.names[eveId], 'Eve', 'results can still name who left');
    assert.ok(s.players.some((p) => p.id === s.hostId), 'host is someone in the room');
    // Leaving again is harmless, and the old seat cannot be walked back into.
    const again = await fetch(`${BASE}/api/rooms/${code}/leave`, { method: 'POST', body: JSON.stringify({ token: eve.token }) });
    assert.equal(again.status, 200);
    const ghost = player(code, 'Eve', eve.token);
    await ghost.wait((m) => m.type === 'left', 'told they left');
    assert.equal(bob.state.players.length, 4);
  });

  await step('host drops → grace period, then others can drive; lobby kick sticks; silent sockets are pruned', async () => {
    const lurker = new WebSocket(`${WS_BASE}/api/rooms/${code}/ws`); // never says hello
    const lurkerClosed = new Promise((resolve) => lurker.once('close', (c) => resolve(c)));
    alice.close();
    const off = await bob.until((s) => s.players.find((p) => p.id === s.hostId)?.connected === false, 'host offline');
    assert.ok(off.players.find((p) => p.id === off.hostId).offlineAt > Date.now() - 10_000, 'offlineAt is sent');
    bob.send('kick', { playerId: dave.state.you });
    await bob.wait((m) => m.type === 'error' && /minute/.test(m.message), 'takeover refused during the grace period');
    assert.equal(bob.state.players.length, 4);
    await new Promise((r) => setTimeout(r, 61_000));
    bob.send('kick', { playerId: dave.state.you });
    const kicked = await dave.wait((m) => m.type === 'kicked', 'kicked');
    assert.equal(kicked.banned, true, 'removed between rounds = not welcome back');
    const s = await bob.until((st) => st.players.length === 3, 'dave removed');
    assert.equal(s.phase, 'results', 'a kick does not wipe the results');
    const back = player(code, 'Dave', dave.token);
    const refused = await back.wait((m) => m.type === 'kicked', 'kicked again on return');
    assert.equal(refused.banned, true);
    assert.equal(bob.state.players.length, 3);
    alice = player(code, 'Alice', alice.token);
    await alice.until((st) => st.players.find((p) => p.id === st.you)?.connected, 'alice back');
    assert.equal(alice.state.hostId, alice.state.you, 'host seat kept across reconnect');
    assert.equal(await lurkerClosed, 4001, 'socket that never said hello was closed');
  });

  await step('vote timer fires via Durable Object alarm', async () => {
    alice.send('settings', { settings: { voteSeconds: 30 } });
    await alice.until((s) => s.settings.voteSeconds === 30, 'timer set');
    alice.send('start');
    await alice.until((s) => s.phase === 'clues' && s.round.no === 3, 'round 3');
    alice.send('startVoting');
    const v = await alice.until((s) => s.phase === 'voting', 'voting 3');
    assert.ok(v.round.voteEndsAt > Date.now());
    const res = await alice.until((s) => s.phase === 'results' || s.phase === 'guess', 'timer expiry', 40_000);
    assert.equal(res.round.result?.outcome ?? 'escaped', 'escaped', 'no votes → chameleon escapes');
  });

  await step('chameleon leaving mid-round cancels it; host handoff on leave', async () => {
    alice.send('start');
    const all = [alice, bob, carol];
    await Promise.all(all.map((p) => p.until((s) => s.phase === 'clues' && s.round.no === 4, 'round 4')));
    const cham = all.find((p) => p.state.round.card.chameleon);
    const stay = all.filter((p) => p !== cham);
    cham.send('leave');
    await cham.wait((m) => m.type === 'left', 'left ack');
    const s = await stay[0].until((st) => st.phase === 'lobby', 'back to lobby');
    assert.equal(s.players.length, 2);
    await stay[0].wait((m) => m.type === 'notice' && /cancelled/.test(m.message), 'cancel notice');
    assert.ok(s.players.some((p) => p.id === s.hostId), 'room still has a host');
    assert.ok(!s.players.some((p) => p.id === cham.state.you), 'the leaver is gone');
    // Wrong-phase actions are refused, and numbered actions are acknowledged either way.
    const host = stay.find((p) => p.state.you === s.hostId);
    const refusals = () => host.msgs.filter((m) => m.type === 'error' && /right now/.test(m.message)).length;
    const before = refusals();
    host.send('toLobby', { n: 7 });
    await host.wait((m) => m.type === 'ack' && m.n === 7, 'ack 7');
    host.send('vote', { targetId: stay.find((p) => p !== host).state.you, n: 8 });
    await host.wait((m) => m.type === 'ack' && m.n === 8, 'ack 8');
    host.send('settings', { settings: { voteSeconds: 0 }, n: 9 });
    await host.wait((m) => m.type === 'ack' && m.n === 9, 'ack 9');
    assert.equal(refusals(), before + 2, 'toLobby and vote refused in the lobby');
    assert.equal(host.state.phase, 'lobby');
    assert.equal(host.state.settings.voteSeconds, 0, 'valid action applied');
  });

  await step('last player leaving deletes the room', async () => {
    const remaining = [alice, bob, carol].filter((p) => p.ws.readyState === WebSocket.OPEN && p.state?.players.some((q) => q.id === p.state.you));
    for (const p of remaining) {
      p.send('leave');
      await p.wait((m) => m.type === 'left', 'left');
    }
    const info = await (await fetch(`${BASE}/api/rooms/${code}`)).json();
    assert.equal(info.exists, false);
  });

  await step('rejects bad input', async () => {
    const res = await fetch(`${BASE}/api/rooms`, { method: 'POST', body: '{"token":"short","name":"x"}' });
    assert.equal(res.status, 400);
    const res2 = await fetch(`${BASE}/api/rooms`, { method: 'POST', body: JSON.stringify({ token: token(), name: '   ' }) });
    assert.equal(res2.status, 400);
    const ghost = player('QQQQ', 'Nobody');
    const fatal = await ghost.wait((m) => m.type === 'fatal', 'fatal');
    assert.equal(fatal.code, 'not_found');
  });
}

main()
  .then(() => {
    console.log(results.join('\n'));
    console.log(`\n${results.length} checks passed`);
    process.exit(0);
  })
  .catch(() => {
    console.log(results.join('\n'));
    process.exit(1);
  });
