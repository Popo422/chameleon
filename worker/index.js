import { isRoomCode, normalizeRoomCode, randomRoomCode } from '../shared/game.js';

export { GameRoom } from './room.js';

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });

const roomStub = (env, code) => env.ROOMS.get(env.ROOMS.idFromName(code));

/**
 * API surface (everything else is the static SPA, served by Workers Assets):
 *   POST /api/rooms              { token, name } -> { code }   create a room, seating the host
 *   GET  /api/rooms/:code                         -> { exists, phase, players, joinable }
 *   POST /api/rooms/:code/leave  { token } -> { ok }           leave without a working socket
 *   GET  /api/rooms/:code/ws     WebSocket upgrade -> GameRoom Durable Object
 */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const parts = url.pathname.split('/').filter(Boolean); // ['api','rooms',code?,'ws'?]

    if (parts[0] !== 'api' || parts[1] !== 'rooms') {
      return json({ error: 'Not found' }, 404);
    }

    if (parts.length === 2 && request.method === 'POST') {
      let body;
      try {
        body = await request.json();
      } catch {
        return json({ error: 'Invalid JSON' }, 400);
      }
      // Pick an unused code. Collisions are rare; retry a few times.
      for (let attempt = 0; attempt < 8; attempt++) {
        const code = randomRoomCode();
        const res = await roomStub(env, code).create({ code, token: body?.token, name: body?.name });
        if (res.ok) return json({ code });
        if (res.error !== 'exists') return json({ error: res.error }, 400);
      }
      return json({ error: 'Could not allocate a room code. Try again.' }, 503);
    }

    const code = normalizeRoomCode(parts[2]);
    if (!isRoomCode(code)) return json({ error: 'Invalid room code' }, 400);

    if (parts.length === 3 && request.method === 'GET') {
      return json(await roomStub(env, code).info());
    }

    if (parts.length === 4 && parts[3] === 'leave' && request.method === 'POST') {
      let body;
      try {
        body = await request.json();
      } catch {
        return json({ error: 'Invalid JSON' }, 400);
      }
      if (typeof body?.token !== 'string') return json({ error: 'Bad session token.' }, 400);
      return json(await roomStub(env, code).leave(body.token));
    }

    if (parts.length === 4 && parts[3] === 'ws') {
      if (request.headers.get('Upgrade') !== 'websocket') {
        return json({ error: 'Expected a WebSocket upgrade' }, 426);
      }
      return roomStub(env, code).fetch(request);
    }

    return json({ error: 'Not found' }, 404);
  },
};
