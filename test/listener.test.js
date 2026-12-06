import test from 'node:test';
import assert from 'node:assert/strict';
import { Listener, thresholdsFor } from '../src/listener.js';

const RATE = 48000;

// Synthetic room: faint noise, stick hits, and clicks as the metronome plays them,
// with a little speaker distortion. A hit is a burst of noise (the stick) on a low
// thump (the pad); a `bright` hit is the burst alone, and a `sharp` one a burst as
// short as the attack of a real stick, gone in a few milliseconds; a `dull` hit has no sharp
// attack; a `ringing` hit has a thump that rings on and beats, as hits on a desk do;
// a hit with `boom` also has a deep slow boom of that size, below what is listened to.
// With `clip` the microphone is overloaded: the sound is cut off at full scale.
// With `leak` the speaker distorts: the click leaks into the high band by that much.
function room(seconds, { hits = [], clicks = [], clip = false, leak = 0, rate = RATE }) {
  const RATE = rate;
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
      const stick = hit.dull ? 0 : noise() * Math.exp(-t / (hit.sharp ? 0.0015 : hit.bright ? 0.006 : 0.003));
      const pad = 0.6 * Math.sin(2 * Math.PI * 320 * t) * Math.exp(-t / 0.012) + 0.4 * Math.sin(2 * Math.PI * 700 * t) * Math.exp(-t / 0.008);
      samples[from + i] += loud * (hit.bright || hit.sharp ? stick : 0.5 * stick + 0.5 * pad);
    }
    if (hit.boom) {
      for (let i = 0; i < 0.6 * RATE && from + i < samples.length; i++) {
        const t = i / RATE;
        samples[from + i] += hit.boom * Math.sin(2 * Math.PI * 80 * t) * Math.exp(-t / 0.15);
      }
    }
    if (hit.ringing) {
      for (let i = 0; i < 0.25 * RATE && from + i < samples.length; i++) {
        const t = i / RATE;
        samples[from + i] += loud * 0.7 * Math.sin(2 * Math.PI * 190 * t) * Math.exp(-t / 0.03) * (0.75 + 0.25 * Math.cos(2 * Math.PI * 26 * t));
      }
    }
  }
  for (const time of clicks) {
    const from = Math.round(time * RATE);
    for (let i = 0; i < 0.06 * RATE; i++) {
      const t = i / RATE;
      const shape = t < 0.002 ? t / 0.002 : Math.exp((-(t - 0.002) / 0.048) * Math.log(1000));
      const tone = 0.5 * shape * Math.sin(2 * Math.PI * 2500 * t);
      samples[from + i] += tone + 0.05 * tone * tone + leak * tone * tone * tone;
    }
  }
  if (clip) for (let i = 0; i < samples.length; i++) samples[i] = Math.max(-1, Math.min(1, samples[i]));
  return samples;
}

function listen(samples, rate = RATE) {
  const listener = new Listener(rate);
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
  const level = (heard) => Math.max(...heard.filter((sound) => sound.type === 'level').map((sound) => sound.low));
  const leak = level(listen(room(2, { clicks: [0.5, 1.0, 1.5] })));
  const hit = level(listen(room(2, { hits: [{ time: 1.0 }] })));
  assert.ok(leak < hit / 10, `leak ${leak.toFixed(4)}, hit ${hit.toFixed(4)}`);
});

test('follows a fast roll of ringing stick hits, 25 a second, to a quarter of a millisecond', () => {
  const at = Array.from({ length: 50 }, (_, i) => 0.5 + i / 25);
  const loud = (i) => 0.25 + 0.15 * (i % 3); // uneven strokes
  const heard = listen(room(3, { hits: at.map((time, i) => ({ time, loud: loud(i), ringing: true })), clicks: [0.5, 1.0, 1.5, 2.0] }));
  const hits = heard.filter((sound) => sound.type === 'hit');
  assert.equal(hits.length, at.length, `heard ${hits.length} of ${at.length}`);
  hits.forEach((hit, i) => assert.ok(Math.abs(hit.time - at[i]) < 0.00025, `stroke ${i}: ${((hit.time - at[i]) * 1000).toFixed(3)} ms off`));
  assert.ok(hits.every((hit) => hit.by === 'high'));
});

test('takes a ringing thump for one hit, not for several', () => {
  const heard = listen(room(2, { hits: [{ time: 0.5, loud: 0.8, dull: true, ringing: true }, { time: 1.2, loud: 0.8, dull: true, ringing: true }] }));
  assertHeardAt(times(heard, 'hit'), [0.5, 1.2]);
});

test('reports the loudness of a hit, louder for a harder hit', () => {
  const hits = listen(room(2, { hits: [{ time: 0.5, loud: 0.2 }, { time: 1.2, loud: 0.6 }] })).filter((sound) => sound.type === 'hit');
  assert.equal(hits.length, 2);
  const ratio = hits[1].level / hits[0].level;
  assert.ok(ratio > 2.4 && ratio < 3.6, `three times as hard came out ${ratio.toFixed(2)} times as loud`);
});

test('does not take a click for a hit when it pushes a booming hit into clipping', () => {
  // The boom alone stays just under full scale; the click on top of it, 39 ms later, goes over.
  const samples = room(2, { hits: [{ time: 1.0, loud: 0.3, dull: true, boom: 0.93 }], clicks: [1.039], clip: true });
  const heard = listen(samples);
  assert.ok(heard.some((sound) => sound.type === 'level' && sound.clipped > 0), 'the sound is clipped');
  assertHeardAt(times(heard, 'hit'), [1.0]);

  // The scene is a real trap: a listener that ignores clipping hears a second hit at the click.
  const naive = new Listener(RATE);
  naive.clippedNear = () => false;
  const fooled = [];
  for (let frame = 0; frame < samples.length; frame += 128) fooled.push(...naive.feed(samples.subarray(frame, frame + 128), frame));
  assert.equal(times(fooled, 'hit').length, 2);
});

test('still hears a hard stick hit that clips', () => {
  const heard = listen(room(2, { hits: [{ time: 1.0, loud: 2.5 }], clip: true }));
  const hits = heard.filter((sound) => sound.type === 'hit');
  assert.equal(hits.length, 1);
  assert.ok(Math.abs(hits[0].time - 1.0) < 0.00025 && hits[0].by === 'high');
});

test('makes do with the low band when the sample rate cannot carry the high one', () => {
  const rate = 16000;
  const heard = listen(room(2, { hits: [{ time: 0.5 }, { time: 1.2 }], rate }), rate);
  const hits = heard.filter((sound) => sound.type === 'hit');
  assertHeardAt(hits.map((hit) => hit.time), [0.5, 1.2]);
  assert.ok(hits.every((hit) => hit.by === 'low'));
});

test('asks a hit to be three times louder than what leaks in, within limits', () => {
  assert.deepEqual(thresholdsFor(null), { low: 0.02, high: 0.03, highOpen: 0.015 });
  const { low, high, highOpen } = thresholdsFor({ low: 0.05, high: 0.02, highQuiet: 0.007 });
  assert.ok(Math.abs(low - 0.15) < 1e-12 && Math.abs(high - 0.06) < 1e-12 && Math.abs(highOpen - 0.021) < 1e-12);
  assert.deepEqual(thresholdsFor({ low: 1, high: 1, highQuiet: 1 }), { low: 0.3, high: 0.3, highOpen: 0.3 });
});

// Soft stick ticks, too faint to stand out against what the click leaks into the high band.
const ticks = (times) => times.map((time) => ({ time, loud: 0.045, sharp: true }));
const leaky = (seconds, options) => room(seconds, { ...options, leak: 1 });
function listenAsThePage(samples, clicks, horizon = Infinity) {
  const listener = new Listener(RATE);
  const heard = [];
  let told = false;
  for (let frame = 0; frame < samples.length; frame += 128) {
    if (!told && frame >= 0.4 * RATE) {
      // As the page does after the count-in: thresholds from the leak, then the clicks to come.
      told = true;
      const levels = heard.filter((sound) => sound.type === 'level');
      listener.thresholds = thresholdsFor({ low: Math.max(...levels.map((l) => l.low)), high: Math.max(...levels.map((l) => l.high)), highQuiet: 0.001 });
      if (clicks) listener.expect({ clicks: clicks.map((time) => Math.round(time * RATE)), horizon: horizon * RATE });
    }
    heard.push(...listener.feed(samples.subarray(frame, frame + 128), frame));
  }
  return heard.filter((sound) => sound.type === 'hit' && sound.time > 0.4);
}

test('hears soft fast rebounds between the clicks once it knows when the clicks come', () => {
  const clicks = [0.1, 0.2, 0.3, 0.6, 1.1, 1.6];
  const soft = [0.75, 0.762, 0.778, 0.9, 0.912, 1.3, 1.325];
  const samples = leaky(2, { clicks, hits: ticks(soft) });
  const told = listenAsThePage(samples, clicks);
  assert.equal(told.length, soft.length, `heard ${told.map((hit) => hit.time.toFixed(3))}`);
  told.forEach((hit, i) => assert.ok(Math.abs(hit.time - soft[i]) < 0.00025 && hit.by === 'high', `rebound ${i}`));
  // Not told about the clicks, it has to stay guarded all the time and hears none of them.
  assert.equal(listenAsThePage(samples, null).length, 0);
});

test('stays guarded past the horizon the page vouched for', () => {
  const clicks = [0.1, 0.2, 0.3, 0.6];
  const samples = leaky(2, { clicks: [...clicks, 1.1], hits: ticks([0.8, 1.4]) });
  // The page told of clicks up to 1.0 only; the click at 1.1 comes unannounced and must not pass for a hit.
  const heard = listenAsThePage(samples, clicks, 1.0);
  assert.deepEqual(heard.map((hit) => hit.time.toFixed(2)), ['0.80']);
});

test('takes two sharp strikes 12 ms apart for two hits, but not a faint tick on a ringing thump', () => {
  const double = listen(room(2, { hits: [{ time: 1.0, loud: 0.5, sharp: true }, { time: 1.012, loud: 0.4, sharp: true }] }));
  assert.equal(times(double, 'hit').length, 2);
  const thump = listen(room(2, { hits: [{ time: 1.0, loud: 0.9, dull: true, ringing: true }, { time: 1.012, loud: 0.06, sharp: true }] }));
  assertHeardAt(times(thump, 'hit'), [1.0]);
});
