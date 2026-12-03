// Per-room identity. The token is a private secret that proves "I am this
// player" to the room — it lets a refresh / dropped connection rejoin the same
// seat. It never leaves this device except to the room's own WebSocket.

const roomKey = (code) => `chameleon.room.${code}`;
const NAME_KEY = 'chameleon.name';
const LAST_ROOM_KEY = 'chameleon.lastRoom';

const read = (key) => {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
};

export function newToken() {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function getSession(code) {
  const s = read(roomKey(code));
  return s?.token && s?.name ? s : null;
}

export function saveSession(code, session) {
  localStorage.setItem(roomKey(code), JSON.stringify(session));
  localStorage.setItem(LAST_ROOM_KEY, code);
  localStorage.setItem(NAME_KEY, session.name);
}

export function clearSession(code) {
  localStorage.removeItem(roomKey(code));
  if (localStorage.getItem(LAST_ROOM_KEY) === code) localStorage.removeItem(LAST_ROOM_KEY);
}

/** Stop offering this room on the home screen, but keep the token (a removed player stays removed). */
export function forgetLastRoom(code) {
  if (localStorage.getItem(LAST_ROOM_KEY) === code) localStorage.removeItem(LAST_ROOM_KEY);
}

export const getLastName = () => localStorage.getItem(NAME_KEY) ?? '';
export const getLastRoom = () => {
  const code = localStorage.getItem(LAST_ROOM_KEY);
  return code && getSession(code) ? code : null;
};
