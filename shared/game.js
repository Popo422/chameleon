// Pure game rules shared by the Durable Object (online) and pass-and-play mode.
// No DOM, no Workers APIs — only `crypto.getRandomValues`, which both have.
import topicsData from './topics.json' with { type: 'json' };

export const MIN_PLAYERS = 3;
export const MAX_PLAYERS = 8;
export const NAME_MAX = 20;
// A player who drops gets this long to come back before others may act for
// them (use the host controls, skip their guess).
export const OFFLINE_GRACE_MS = 60_000;
export const COLS = ['A', 'B', 'C', 'D'];
export const LANGS = ['en', 'fil'];
export const VOTE_SECONDS = [0, 30, 60, 90, 120]; // 0 = no timer
export const CARD_STYLES = ['word', 'coords'];

export const DEFAULT_SETTINGS = Object.freeze({
  lang: 'en',
  topicIndex: null, // null = random each round
  voteSeconds: 60,
  cardStyle: 'word', // 'coords' = card shows only the square (like the board game)
});

// Room codes: 4 letters, no I/O so they can't be misread as 1/0.
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
export const CODE_LENGTH = 4;

export function randomInt(n) {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] % n;
}

export function randomId(len = 10) {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  for (let i = 0; i < len; i++) s += chars[randomInt(chars.length)];
  return s;
}

export function randomRoomCode() {
  let s = '';
  for (let i = 0; i < CODE_LENGTH; i++) s += CODE_CHARS[randomInt(CODE_CHARS.length)];
  return s;
}

export function normalizeRoomCode(raw) {
  return String(raw ?? '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, CODE_LENGTH);
}

export function isRoomCode(code) {
  return typeof code === 'string' && code.length === CODE_LENGTH && [...code].every((c) => CODE_CHARS.includes(c));
}

export function cleanName(raw) {
  return String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
}

export function topicsFor(lang) {
  return lang === 'fil' ? topicsData.filipinoTopics : topicsData.topics;
}

export function getTopic(lang, index) {
  return topicsFor(lang)[index] ?? null;
}

/** "B3" for row 2 (0-based) / col 1 (0-based). Columns are letters, rows numbers. */
export function cellLabel(row, col) {
  return `${COLS[col]}${row + 1}`;
}

/** Validate/merge a partial settings object onto `base`. Unknown/invalid values are ignored. */
export function mergeSettings(base, patch = {}) {
  const next = { ...base };
  if (LANGS.includes(patch.lang) && patch.lang !== base.lang) {
    next.lang = patch.lang;
    next.topicIndex = null; // topic indexes differ per language
  }
  if ('topicIndex' in patch) {
    const list = topicsFor(next.lang);
    const ti = patch.topicIndex;
    if (ti === null || (Number.isInteger(ti) && ti >= 0 && ti < list.length)) next.topicIndex = ti;
  }
  if (VOTE_SECONDS.includes(patch.voteSeconds)) next.voteSeconds = patch.voteSeconds;
  if (CARD_STYLES.includes(patch.cardStyle)) next.cardStyle = patch.cardStyle;
  return next;
}

/**
 * Deal a round: topic, secret square, chameleon, and clue order.
 * Clue order keeps seating (join) order but starts from a random player.
 */
export function dealRound(playerIds, settings, rand = randomInt) {
  const list = topicsFor(settings.lang);
  const ti = Number.isInteger(settings.topicIndex) ? settings.topicIndex : rand(list.length);
  const start = rand(playerIds.length);
  return {
    lang: settings.lang,
    topicIndex: ti,
    row: rand(4),
    col: rand(4),
    chameleonId: playerIds[rand(playerIds.length)],
    order: [...playerIds.slice(start), ...playerIds.slice(0, start)],
    cardStyle: settings.cardStyle,
  };
}

export function secretWord(round) {
  return getTopic(round.lang, round.topicIndex).words[round.row][round.col];
}

/**
 * votes: { voterId: targetId }. The chameleon is only "accused" when a single
 * player has strictly the most votes; a tie means nobody was singled out.
 */
export function tallyVotes(votes) {
  const counts = {};
  for (const target of Object.values(votes)) {
    if (target) counts[target] = (counts[target] || 0) + 1;
  }
  let max = 0;
  let top = [];
  for (const [id, n] of Object.entries(counts)) {
    if (n > max) {
      max = n;
      top = [id];
    } else if (n === max) {
      top.push(id);
    }
  }
  return { counts, top, accusedId: top.length === 1 ? top[0] : null, tie: top.length > 1 };
}

/** The chameleon's guess is right if the chosen square holds the secret word. */
export function isCorrectGuess(round, row, col) {
  const words = getTopic(round.lang, round.topicIndex).words;
  const picked = words[row]?.[col];
  return typeof picked === 'string' && picked.toLowerCase() === secretWord(round).toLowerCase();
}

/**
 * Board-game scoring:
 *  - escaped (not singled out):          chameleon +2
 *  - guessed (caught, named the word):   chameleon +1
 *  - caught  (caught, wrong guess):      everyone else +2
 */
export function scoreRound(outcome, chameleonId, playerIds) {
  const delta = Object.fromEntries(playerIds.map((id) => [id, 0]));
  if (outcome === 'escaped') delta[chameleonId] = 2;
  else if (outcome === 'guessed') delta[chameleonId] = 1;
  else if (outcome === 'caught') {
    for (const id of playerIds) if (id !== chameleonId) delta[id] = 2;
  }
  return delta;
}

export const OUTCOME_TEXT = {
  escaped: { title: 'The Chameleon got away', detail: 'Nobody was singled out. Chameleon +2.' },
  guessed: { title: 'Caught, but guessed the word', detail: 'The Chameleon was caught but guessed the word. Chameleon +1.' },
  caught: { title: 'Chameleon caught', detail: 'Wrong guess. Everyone else +2.' },
};
