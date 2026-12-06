import test from 'node:test';
import assert from 'node:assert/strict';
import { measureDelay, judge, summarize, decibels } from '../src/timing.js';

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);

test('measures the delay between a click and hearing it', () => {
  const clicks = [1, 1.5, 2, 2.5];
  near(measureDelay(clicks, clicks.map((t) => t + 0.043)), 0.043);
});

test('ignores echoes and a stray sound when measuring the delay', () => {
  const clicks = [1, 1.5, 2, 2.5];
  const heard = [1.043, 1.09, 1.543, 1.8, 2.043, 2.543];
  near(measureDelay(clicks, heard), 0.043);
});

test('gives no delay when the click was heard fewer than three times', () => {
  assert.equal(measureDelay([1, 1.5, 2, 2.5], [1.043, 2.043]), null);
});

test('gives no delay when the times heard do not agree', () => {
  assert.equal(measureDelay([1, 1.5, 2, 2.5], [1.02, 1.56, 2.1, 2.64]), null);
});

test('judges a hit against the nearer of the two notes around it', () => {
  const before = { time: 10, bar: 0, index: 0 };
  const after = { time: 10.5, bar: 0, index: 1 };
  const around = { before, after };
  near(judge(around, 10.012).offset, 0.012);
  assert.equal(judge(around, 10.012).onBeat, true);
  assert.equal(judge(around, 10.012).target, before);
  near(judge(around, 10.48).offset, -0.02); // early for the next note
  assert.equal(judge(around, 10.48).target, after);
  assert.equal(judge(around, 10.2).onBeat, false);
});

test('judges a hit before the very first note against that note', () => {
  const after = { time: 10, bar: 0, index: 0 };
  near(judge({ before: null, after }, 9.99).offset, -0.01);
});

test('narrows the on-the-beat zone between two notes that are close together', () => {
  const close = { before: { time: 0 }, after: { time: 0.08 } };
  assert.equal(judge(close, 0.025).onBeat, false);
  assert.equal(judge(close, 0.015).onBeat, true);
  const apart = { before: { time: 0 }, after: { time: 1 } }; // a fine grid, but the notes are far apart
  assert.equal(judge(apart, 0.025).onBeat, true);
});

test('gives the loudness of a hit in decibels below the loudest the microphone can take', () => {
  assert.equal(decibels(1), 0);
  assert.equal(decibels(0.5), -6);
  assert.equal(decibels(0.1), -20);
  assert.equal(decibels(0.324), -10);
  assert.equal(decibels(1.2), 0); // an overshoot still reads as the ceiling
  assert.equal(decibels(0), null);
});

test('summarizes a run', () => {
  const hits = [
    { offset: 0.01, onBeat: true },
    { offset: -0.02, onBeat: true },
    { offset: 0.07, onBeat: false },
  ];
  const summary = summarize(hits);
  assert.equal(summary.count, 3);
  assert.equal(summary.onBeat, 2);
  near(summary.average, 0.02);
  assert.equal(summarize([]).count, 0);
});
