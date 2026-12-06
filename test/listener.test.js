import test from 'node:test';
import assert from 'node:assert/strict';
import { Listener } from '../src/listener.js';

const RATE = 48000;

// Synthetic room: faint noise, stick hits, and clicks as the metronome plays them,
// with a little speaker distortion. A hit is a burst of noise (the stick) on a low
// thump (the pad); a `bright` hit is the burst alone.
function room(seconds, { hits = [], clicks = [] }) {
  const samples = new Float32Array(Math.round(seconds * RATE));
  let seed = 7;
  const noise = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 31 - 1;
  };
  for (let i = 0; i < samples.length; i++) samples[i] = 0.001 * noise();
  for (const hit of hits) {
    const loud = hit.loud ?? 0.4;
    const from = Math.round(hit.time * RATE);
    for (let i = 0; i < 0.06 * RATE; i++) {
      const t = i / RATE;
      const stick = noise() * Math.exp(-t / (hit.bright ? 0.006 : 0.003));
      const pad = 0.6 * Math.sin(2 * Math.PI * 320 * t) * Math.exp(-t / 0.012) + 0.4 * Math.sin(2 * Math.PI * 700 * t) * Math.exp(-t / 0.008);
      samples[from + i] += loud * (hit.bright ? stick : 0.5 * stick + 0.5 * pad);
    }
  }
  for (const time of clicks) {
    const from = Math.round(time * RATE);
    for (let i = 0; i < 0.06 * RATE; i++) {
      const t = i / RATE;
      const shape = t < 0.002 ? t / 0.002 : Math.exp((-(t - 0.002) / 0.048) * Math.log(1000));
      const tone = 0.5 * shape * Math.sin(2 * Math.PI * 2500 * t);
      samples[from + i] += tone + 0.05 * tone * tone;
    }
  }
  return samples;
}

function listen(samples) {
  const listener = new Listener(RATE);
  const heard = [];
  for (let frame = 0; frame < samples.length; frame += 128) {
    heard.push(...listener.feed(samples.subarray(frame, frame + 128), frame));
  }
  return heard;
}

const times = (heard, type) => heard.filter((sound) => sound.type === type).map((sound) => sound.time);

function assertHeardAt(actual, expected) {
  assert.equal(actual.length, expected.length, `heard at ${actual.map((t) => t.toFixed(4))}`);
  actual.forEach((time, i) => {
    const lateBy = time - expected[i];
    assert.ok(lateBy > -0.0005 && lateBy < 0.0015, `expected ${expected[i]}, heard ${time.toFixed(4)}`);
  });
}

test('hears every stick hit within 1.5 ms, also a fast double', () => {
  const at = [0.5, 1.0, 1.5, 1.56];
  const heard = listen(room(2, { hits: at.map((time) => ({ time })) }));
  assertHeardAt(times(heard, 'hit'), at);
});

test('hears a soft hit after a loud one', () => {
  const heard = listen(room(1, { hits: [{ time: 0.3, loud: 0.6 }, { time: 0.45, loud: 0.15 }] }));
  assertHeardAt(times(heard, 'hit'), [0.3, 0.45]);
});

test('hears a bright hit with little low end', () => {
  const heard = listen(room(1, { hits: [{ time: 0.5, loud: 0.5, bright: true }] }));
  assertHeardAt(times(heard, 'hit'), [0.5]);
});

test('times a soft hit and a loud hit alike', () => {
  const heard = listen(room(1, { hits: [{ time: 0.3, loud: 0.08 }, { time: 0.6, loud: 0.8 }] }));
  const [soft, loud] = times(heard, 'hit');
  assert.ok(Math.abs(soft - 0.3 - (loud - 0.6)) < 0.0005, `soft ${soft.toFixed(4)}, loud ${loud.toFixed(4)}`);
});

test('does not take the click for a hit', () => {
  const heard = listen(room(2, { clicks: [0.5, 1.0, 1.5] }));
  assert.deepEqual(times(heard, 'hit'), []);
});

test('hears a hit that lands exactly on a click', () => {
  const heard = listen(room(2, { clicks: [0.5, 1.0, 1.5], hits: [{ time: 1.0 }] }));
  assertHeardAt(times(heard, 'hit'), [1.0]);
});

test('times the click for the count-in within 1.5 ms', () => {
  const at = [0.5, 1.0, 1.5];
  const heard = listen(room(2, { clicks: at }));
  assertHeardAt(times(heard, 'click'), at);
});

test('reports how loud the click leaks into the hit band, far below a hit', () => {
  const level = (heard) => Math.max(...heard.filter((sound) => sound.type === 'level').map((sound) => sound.level));
  const leak = level(listen(room(2, { clicks: [0.5, 1.0, 1.5] })));
  const hit = level(listen(room(2, { hits: [{ time: 1.0 }] })));
  assert.ok(leak < hit / 10, `leak ${leak.toFixed(4)}, hit ${hit.toFixed(4)}`);
});
