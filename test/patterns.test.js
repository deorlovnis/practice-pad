import test from 'node:test';
import assert from 'node:assert/strict';
import { parse, regroup, paces, otherHand } from '../src/patterns.js';

const kinds = (entries) => entries.map((entry) => ({ note: 'x', hold: '-', rest: '.' })[entry.kind]).join('');

test('reads a pattern beat by beat', () => {
  const pattern = parse({ name: 'Dotted quarter', pattern: 'x- -x x .' });
  assert.equal(pattern.id, 'dotted-quarter');
  assert.equal(pattern.beats.length, 4);
  assert.equal(pattern.per, 2);
  assert.deepEqual(pattern.beats.map(kinds), ['x-', '-x', 'x', '.']);
});

test('puts beats of different divisions on one even grid', () => {
  const pattern = parse({ name: 'Mixed', pattern: 'xx xxx x .' });
  assert.equal(pattern.per, 6);
  assert.equal(kinds(pattern.slots), 'x--x--' + 'x-x-x-' + 'x-----' + '......');
});

test('reads hands and accents', () => {
  const [first, second, third] = parse({ name: 'Hands', pattern: 'Rlx' }).slots;
  assert.deepEqual([first.hand, first.accent], ['R', true]);
  assert.deepEqual([second.hand, second.accent], ['L', false]);
  assert.equal(third.hand, null);
});

test('refuses a character it does not know', () => {
  assert.throws(() => parse({ name: 'Bad', pattern: 'x?x' }), /not a character of a pattern/);
});

test('spreads the same notes over more beats at a slower pace', () => {
  const roll = parse({ name: 'Roll', pattern: 'rrllR--- llrrL---' });
  assert.deepEqual(paces(roll), [1, 2, 4, 8]);
  assert.equal(regroup(roll, 8).length, 2);
  assert.equal(regroup(roll, 2).length, 8);
  assert.deepEqual(regroup(roll, 2).map(kinds).slice(0, 4), ['xx', 'xx', 'x-', '--']);
  assert.deepEqual(paces(parse({ name: 'Six', pattern: 'Rlrlrr Lrlrll' })), [1, 2, 3, 6]);
});

test('lets the other hand lead', () => {
  const beats = otherHand(parse({ name: 'Nine', pattern: 'rrllrrll R-------' }).beats);
  assert.equal(beats[0].map((entry) => entry.hand).join(''), 'LLRRLLRR');
  assert.equal(beats[1][0].hand, 'L');
  assert.equal(beats[1][1].kind, 'hold');
});
