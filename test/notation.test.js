import test from 'node:test';
import assert from 'node:assert/strict';
import { parse, regroup } from '../src/patterns.js';
import { engrave } from '../src/notation.js';

// The symbols of a pattern in words: "8th", "q." for a dotted quarter, "rest/1" for an eighth rest.
const word = (symbol) => {
  if (symbol.type === 'rest') return symbol.flags ? `rest/${symbol.flags}` : 'rest';
  const length = symbol.hollow ? (symbol.stem ? 'half' : 'whole') : ['q', '8th', '16th', '32nd'][symbol.beams];
  return length + (symbol.dotted ? '.' : '') + (symbol.tuplet ? `(${symbol.tuplet})` : '');
};
const written = (pattern, perClick) => {
  const parsed = parse({ name: 'Test', pattern });
  return engrave(perClick ? regroup(parsed, perClick) : parsed.beats).symbols.map(word).join(' ');
};

test('writes quarters, eighths and sixteenths', () => {
  assert.equal(written('x xx xxxx x-xx'), 'q 8th 8th 16th 16th 16th 16th 8th 16th 16th');
});

test('writes a note held over the beat as one longer note', () => {
  assert.equal(written('x - x x'), 'half q q');
  assert.equal(written('x - - x'), 'half. q');
  assert.equal(written('x - - -'), 'whole');
  assert.equal(written('x- -x x x'), 'q. 8th q q');
  assert.equal(written('xx -x x x'), '8th q 8th q q'); // syncopation: a quarter across the beat
});

test('writes dotted notes inside a beat', () => {
  assert.equal(written('x--x x x x'), '8th. 16th q q q');
});

test('writes silence as rests', () => {
  assert.equal(written('x . x .'), 'q rest q rest');
  assert.equal(written('.x x x x'), 'rest/1 8th q q q');
  assert.equal(written('..x. x x x'), 'rest/1 16th rest/2 q q q');
});

test('marks the notes of a triplet beat, next to plain beats', () => {
  assert.equal(written('x xxx xx x'), 'q 8th(3) 8th(3) 8th(3) 8th 8th q');
  assert.equal(written('Rlrlrr Lrlrll'), Array(12).fill('16th(6)').join(' '));
});

test('places every symbol on the even grid of the bar', () => {
  const { per, total, symbols } = engrave(parse({ name: 'Test', pattern: 'x-xx .x xxx x' }).beats);
  assert.equal(per, 12);
  assert.equal(total, 48);
  assert.deepEqual(symbols.map((symbol) => symbol.tick), [0, 6, 9, 12, 18, 24, 28, 32, 36]);
});

test('writes a drum roll with longer notes when it is slowed down', () => {
  const nine = 'rrllrrll R-------';
  assert.equal(written(nine, 8), `${Array(8).fill('32nd').join(' ')} q`);
  assert.equal(written(nine, 4), `${Array(8).fill('16th').join(' ')} half`);
  assert.equal(written(nine, 2), `${Array(8).fill('8th').join(' ')} whole`);
  // Eight beats is longer than any one note here: a whole note, then rests.
  assert.equal(written(nine, 1), `${Array(8).fill('q').join(' ')} whole rest rest rest rest`);
  assert.equal(written('rrllrrll R-L-....', 8), `${Array(8).fill('32nd').join(' ')} 16th 16th rest/1`);
});

test('says when a note is written shorter than it is held', () => {
  const symbols = engrave(regroup(parse({ name: 'Test', pattern: 'rrllrrll R-------' }), 1)).symbols;
  assert.deepEqual(symbols.filter((symbol) => symbol.cut).map((symbol) => symbol.tick), [8]);
});
