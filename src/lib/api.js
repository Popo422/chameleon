import { newToken, saveSession } from './session';

async function request(path, init) {
  let res;
  try {
    res = await fetch(path, init);
  } catch {
    throw new Error("Can't reach the game server. Check your connection.");
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Server error (${res.status})`);
  return body;
}

/** Create a room with us as host. Returns the room code. */
export async function createRoom(name) {
  const token = newToken();
  const { code } = await request('/api/rooms', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token, name }),
  });
  saveSession(code, { token, name });
  return code;
}

/** { exists, phase, players, joinable } */
export function roomInfo(code) {
  return request(`/api/rooms/${code}`);
}

/** Leave the room over HTTP, so it works (or visibly fails) even when the socket is down. */
export function leaveRoom(code, token) {
  return request(`/api/rooms/${code}/leave`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token }),
  });
}

export function socketUrl(code) {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}/api/rooms/${code}/ws`;
}
