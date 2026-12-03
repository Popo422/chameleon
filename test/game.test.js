import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  dealRound,
  tallyVotes,
  scoreRound,
  isCorrectGuess,
  secretWord,
  mergeSettings,
  DEFAULT_SETTINGS,
  topicsFor,
  cellLabel,
  normalizeRoomCode,
  isRoomCode,
  randomRoomCode,
  cleanName,
} from '../shared/game.js';

test('every topic is a 4x4 grid with no duplicate words', () => {
  for (const lang of ['en', 'fil']) {
    for (const t of topicsFor(lang)) {
      assert.equal(t.words.length, 4, t.category);
      for (const row of t.words) assert.equal(row.length, 4, t.category);
      const flat = t.words.flat().map((w) => w.toLowerCase());
      assert.equal(new Set(flat).size, 16, `${t.category} has duplicate words`);
    }
  }
});

test('dealRound picks a chameleon in the round and rotates seating order', () => {
  const ids = ['a', 'b', 'c', 'd'];
  for (let i = 0; i < 200; i++) {
    const r = dealRound(ids, DEFAULT_SETTINGS);
    assert.ok(ids.includes(r.chameleonId));
    assert.equal(r.order.length, 4);
    assert.deepEqual([...r.order].sort(), ids);
    // rotation keeps relative seating
    const start = ids.indexOf(r.order[0]);
    assert.deepEqual(r.order, [...ids.slice(start), ...ids.slice(0, start)]);
    assert.ok(r.row >= 0 && r.row < 4 && r.col >= 0 && r.col < 4);
  }
});

test('dealRound honours a fixed topic', () => {
  const r = dealRound(['a', 'b', 'c'], { ...DEFAULT_SETTINGS, topicIndex: 2 });
  assert.equal(r.topicIndex, 2);
  assert.equal(secretWord(r), topicsFor('en')[2].words[r.row][r.col]);
});

test('tallyVotes: a single leader is accused, ties accuse nobody', () => {
  assert.deepEqual(tallyVotes({ a: 'c', b: 'c', c: 'a' }).accusedId, 'c');
  const tie = tallyVotes({ a: 'b', b: 'a' });
  assert.equal(tie.accusedId, null);
  assert.equal(tie.tie, true);
  assert.equal(tallyVotes({}).accusedId, null);
});

test('scoring follows the board game', () => {
  const ids = ['a', 'b', 'c'];
  assert.deepEqual(scoreRound('escaped', 'a', ids), { a: 2, b: 0, c: 0 });
  assert.deepEqual(scoreRound('guessed', 'a', ids), { a: 1, b: 0, c: 0 });
  assert.deepEqual(scoreRound('caught', 'a', ids), { a: 0, b: 2, c: 2 });
});

test('isCorrectGuess compares the chosen square to the secret', () => {
  const r = { lang: 'en', topicIndex: 0, row: 1, col: 2 };
  assert.equal(isCorrectGuess(r, 1, 2), true);
  assert.equal(isCorrectGuess(r, 0, 0), false);
  assert.equal(isCorrectGuess(r, 9, 9), false);
});

test('mergeSettings validates and resets topic on language change', () => {
  let s = mergeSettings(DEFAULT_SETTINGS, { topicIndex: 3 });
  assert.equal(s.topicIndex, 3);
  s = mergeSettings(s, { lang: 'fil' });
  assert.equal(s.lang, 'fil');
  assert.equal(s.topicIndex, null);
  s = mergeSettings(s, { topicIndex: 999, voteSeconds: 7, cardStyle: 'nope', lang: 'xx' });
  assert.deepEqual(s, { ...DEFAULT_SETTINGS, lang: 'fil' });
  s = mergeSettings(s, { voteSeconds: 0, cardStyle: 'coords' });
  assert.equal(s.voteSeconds, 0);
  assert.equal(s.cardStyle, 'coords');
});

test('room codes and names', () => {
  for (let i = 0; i < 100; i++) assert.ok(isRoomCode(randomRoomCode()));
  assert.equal(normalizeRoomCode(' kt-zw9 '), 'KTZW');
  assert.equal(isRoomCode('KTZI'), false); // I is excluded
  assert.equal(cellLabel(2, 1), 'B3');
  assert.equal(cleanName('  Sam   the   Man  '), 'Sam the Man');
  assert.equal(cleanName('x'.repeat(50)).length, 20);
});
