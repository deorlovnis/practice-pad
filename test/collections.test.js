import test from 'node:test';
import assert from 'node:assert/strict';
import { COLLECTIONS } from '../src/collections/index.js';
import { regroup, paces } from '../src/patterns.js';
import { engrave } from '../src/notation.js';

const find = (id) => COLLECTIONS.find((collection) => collection.id === id);
const rolls = find('drum-rolls');
const reading = find('rhythm-reading');
const strokes = (pattern) => pattern.slots.filter((slot) => slot.kind === 'note');
const named = (collection, name) => collection.patterns.find((pattern) => pattern.name === name);

// Every way a pattern can be shown: at each pace where the collection offers paces, else as written.
const writings = (collection, pattern) =>
  collection.paced ? paces(pattern).map((n) => [`${n} per click`, regroup(pattern, n)]) : [['as written', pattern.beats]];

test('every collection has patterns with their own ids', () => {
  assert.equal(new Set(COLLECTIONS.map((collection) => collection.id)).size, COLLECTIONS.length);
  for (const collection of COLLECTIONS) {
    assert.ok(collection.patterns.length > 0, collection.name);
    assert.equal(new Set(collection.patterns.map((pattern) => pattern.id)).size, collection.patterns.length, collection.name);
    for (const pattern of collection.patterns) assert.ok(strokes(pattern).length > 0, pattern.name);
  }
});

test('every pattern can be written out, however it is shown', () => {
  for (const collection of COLLECTIONS) {
    for (const pattern of collection.patterns) {
      for (const [how, beats] of writings(collection, pattern)) {
        const { total, symbols } = engrave(beats);
        const notes = symbols.filter((symbol) => symbol.type === 'note');
        assert.equal(notes.length, strokes(pattern).length, `${pattern.name}, ${how}: a note for every stroke`);
        assert.ok(notes.every((note) => note.beams !== undefined), `${pattern.name}, ${how}: every note has a written length`);
        assert.equal(symbols.reduce((sum, symbol) => sum + symbol.ticks, 0), total, `${pattern.name}, ${how}: notes and rests fill the bar`);
      }
    }
  }
});

test('a drum roll has the number of strokes in its name', () => {
  // Five and seven are written twice in one pass; the longer rolls once.
  const perPass = { Five: 2 * 5, Seven: 2 * 7, Nine: 9, Ten: 10, Eleven: 11, Thirteen: 13, Fifteen: 15 };
  for (const [word, count] of Object.entries(perPass)) {
    assert.equal(strokes(named(rolls, `${word} stroke roll`)).length, count, word);
  }
});

test('a drum roll names the hand of every stroke and can be slowed down', () => {
  assert.equal(rolls.paced, true);
  for (const pattern of rolls.patterns) {
    assert.ok(strokes(pattern).every((stroke) => stroke.hand === 'R' || stroke.hand === 'L'), pattern.name);
    assert.ok(paces(pattern).includes(1), pattern.name);
  }
  const single = named(rolls, 'Single paradiddle');
  assert.equal(strokes(single).map((stroke) => stroke.hand).join(''), 'RLRRLRLL');
  assert.deepEqual(strokes(single).map((stroke) => stroke.accent), [true, false, false, false, true, false, false, false]);
  assert.equal(named(rolls, 'Nine stroke roll').swap, true);
  assert.equal(named(rolls, 'Seven stroke roll').swap, false);
});

test('a rhythm-reading pattern is one bar of four beats, written in full', () => {
  assert.equal(reading.paced, false);
  for (const pattern of reading.patterns) {
    assert.equal(pattern.beats.length, 4, pattern.name);
    assert.ok(strokes(pattern).every((stroke) => stroke.hand === null), pattern.name);
    const cut = engrave(pattern.beats).symbols.filter((symbol) => symbol.cut);
    assert.equal(cut.length, 0, `${pattern.name}: no note is written shorter than it is held`);
  }
});
