import test from 'node:test';
import assert from 'node:assert/strict';
import { Metronome } from '../src/metronome.js';

// A stand-in for the browser's audio clock that records which tones were started.
function fakeContext() {
  const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} });
  const ctx = {
    currentTime: 0,
    destination: {},
    started: [],
    sampleRate: 48000,
    tapped: [],
    createGain: () => ({ gain: param(), connect() {}, disconnect() {} }),
    createBuffer: (channels, length) => ({ getChannelData: () => new Float32Array(length) }),
    createBufferSource: () => ({ connect() {}, start: (time) => ctx.tapped.push(time), stop() {} }),
    createBiquadFilter: () => ({ frequency: param(), Q: param(), connect() {} }),
    createOscillator: () => ({
      frequency: param(),
      connect() {},
      start: (time) => ctx.started.push(time),
      stop() {},
    }),
  };
  return ctx;
}

function play(metro, ctx, seconds) {
  for (let t = 0; t < seconds; t += 0.025) {
    ctx.currentTime = t;
    metro.schedule();
  }
}

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);

test('clicks on every beat and counts bars and beats', () => {
  const ctx = fakeContext();
  const metro = new Metronome(ctx);
  Object.assign(metro, { bpm: 120, beats: 3 });
  metro.start(1);
  play(metro, ctx, 4);
  const steps = metro.steps.slice(0, 5);
  steps.forEach((step, i) => near(step.time, 1 + i * 0.5));
  assert.deepEqual(steps.map((step) => [step.bar, step.beat]), [[0, 0], [0, 1], [0, 2], [1, 0], [1, 1]]);
  near(ctx.started[4], 3);
});

test('lays out the subdivisions but keeps them silent unless asked', () => {
  const ctx = fakeContext();
  const metro = new Metronome(ctx);
  Object.assign(metro, { bpm: 60, beats: 2, subdivision: 2 });
  metro.start(0.5);
  play(metro, ctx, 3);
  assert.deepEqual(metro.steps.slice(0, 4).map((step) => step.time), [0.5, 1, 1.5, 2]);
  assert.deepEqual(metro.steps.slice(0, 4).map((step) => step.sub), [0, 1, 0, 1]);
  assert.deepEqual(ctx.started.slice(0, 2), [0.5, 1.5]);
});

test('clicks between the beats when asked, except during the count-in', () => {
  const ctx = fakeContext();
  const metro = new Metronome(ctx);
  Object.assign(metro, { bpm: 60, beats: 2, subdivision: 2, clickBetween: true });
  metro.start(0.5, 2);
  play(metro, ctx, 4);
  assert.deepEqual(metro.steps.slice(0, 6).map((step) => step.time), [0.5, 1, 1.5, 2, 2.5, 3]);
  assert.deepEqual(ctx.started.slice(0, 4), [0.5, 1.5, 2.5, 3]);
});

test('follows a tempo change from the next click', () => {
  const ctx = fakeContext();
  const metro = new Metronome(ctx);
  metro.bpm = 60;
  metro.start(0.5);
  play(metro, ctx, 1);
  metro.bpm = 120;
  for (let t = 1; t < 3; t += 0.025) {
    ctx.currentTime = t;
    metro.schedule();
  }
  assert.deepEqual(metro.steps.slice(0, 4).map((step) => step.time), [0.5, 1.5, 2, 2.5]);
});

test('finds where a moment falls in the bar', () => {
  const ctx = fakeContext();
  const metro = new Metronome(ctx);
  Object.assign(metro, { bpm: 120, beats: 4 });
  metro.start(1);
  play(metro, ctx, 4);
  assert.equal(metro.position(0.5), null);
  near(metro.position(1.75).at, 0.375);
  assert.equal(metro.position(3.25).bar, 1);
  near(metro.position(3.25).at, 0.125);
  near(metro.stepAt(1.75).time, 1.5);
});

test('finds the notes around a moment when every step is a note', () => {
  const ctx = fakeContext();
  const metro = new Metronome(ctx);
  Object.assign(metro, { bpm: 120, beats: 2, subdivision: 2 });
  metro.start(1);
  play(metro, ctx, 1.2); // schedules only the first few steps
  const around = metro.notesAround(1.3);
  assert.deepEqual(around.before, { time: 1.25, bar: 0, index: 1 });
  near(around.after.time, 1.5);
  near(around.dur, 0.25);
  assert.equal(metro.notesAround(0.9).before, null);
  near(metro.notesAround(0.9).after.time, 1);
});

test('skips the empty steps of a pattern, also into the next bar', () => {
  const ctx = fakeContext();
  const metro = new Metronome(ctx);
  // One beat of four steps with notes on the first two: x x . .
  Object.assign(metro, { bpm: 60, beats: 1, subdivision: 4, notes: [{}, {}, null, null] });
  metro.start(1);
  play(metro, ctx, 1.7); // the next bar, at 2, is not scheduled yet
  const around = metro.notesAround(1.6);
  assert.deepEqual(around.before, { time: 1.25, bar: 0, index: 1 });
  assert.deepEqual(around.after, { time: 2, bar: 1, index: 0 });
});

test('plays the strokes of the pattern when asked, after the count-in', () => {
  const ctx = fakeContext();
  const metro = new Metronome(ctx);
  // One beat of four steps with strokes on the first two: x x . .
  Object.assign(metro, { bpm: 60, beats: 1, subdivision: 4, notes: [{ accent: true }, {}, null, null], playNotes: true });
  metro.start(1, 1);
  play(metro, ctx, 3.5);
  assert.deepEqual(ctx.tapped, [2, 2.25, 3, 3.25]);
});

test('keeps the pattern silent unless asked', () => {
  const ctx = fakeContext();
  const metro = new Metronome(ctx);
  Object.assign(metro, { bpm: 60, beats: 1, subdivision: 4, notes: [{}, {}, null, null] });
  metro.start(1);
  play(metro, ctx, 3);
  assert.deepEqual(ctx.tapped, []);
});

test('counts in for a few beats at the end of the bar before the first', () => {
  const ctx = fakeContext();
  const metro = new Metronome(ctx);
  Object.assign(metro, { bpm: 60, beats: 8, subdivision: 1 });
  metro.start(1, 4); // four clicks, then bar 0
  play(metro, ctx, 6.5);
  assert.deepEqual(metro.steps.slice(0, 6).map((step) => [step.time, step.bar, step.beat]), [
    [1, -1, 4],
    [2, -1, 5],
    [3, -1, 6],
    [4, -1, 7],
    [5, 0, 0],
    [6, 0, 1],
  ]);
  near(metro.position(1.5).at, 4.5 / 8);
  assert.equal(metro.notesAround(0.5).before, null);
  assert.deepEqual(metro.notesAround(4.9).after, { time: 5, bar: 0, index: 0 });
});

test('goes silent on stop', () => {
  const ctx = fakeContext();
  const metro = new Metronome(ctx);
  metro.start(0.1);
  play(metro, ctx, 1);
  metro.stop();
  const before = ctx.started.length;
  ctx.currentTime = 2;
  metro.schedule();
  assert.equal(ctx.started.length, before);
  assert.equal(metro.running, false);
});
