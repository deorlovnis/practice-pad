// Hears the microphone and reports the moment of every sudden sound.
//
// The sound is split into two bands. Stick hits are found below 1250 Hz and the
// metronome click, which is pitched at 2500 Hz and up, above 1800 Hz. So a click
// coming out of the speaker is never taken for a hit, even when both land at the
// same moment.
//
// This file is loaded two ways: by the browser as an audio worklet, and by the
// tests as a plain module.

const JUMP = 2.5; // an onset is a level this many times above the level just before it
const HOLD_S = 0.004; // the level holds each peak about this long, so it does not dip between the waves of a low sound
const LULL_S = 0.002; // a rise may pause this long and still be one rise
const RISE_S = 0.005;
const FALL_S = 0.04;
const GAP_S = 0.035; // shortest time between two onsets
const PEAK_S = 0.008; // how long after an onset its loudness is measured
const BACK_S = 0.005; // an onset is dated to where its rise began, at most this far back
const LEVEL_S = 0.1; // how often the loudness of the hit band is reported

export const QUIETEST_HIT = 0.02;
const QUIETEST_CLICK = 0.005;

function filter(type, freq, q, sampleRate) {
  const w = (2 * Math.PI * freq) / sampleRate;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  const edge = type === 'lowpass' ? (1 - cos) / 2 : (1 + cos) / 2;
  const b1 = type === 'lowpass' ? 1 - cos : -(1 + cos);
  const a0 = 1 + alpha;
  return { b0: edge / a0, b1: b1 / a0, b2: edge / a0, a1: (-2 * cos) / a0, a2: (1 - alpha) / a0, z1: 0, z2: 0 };
}

// A Butterworth filter of even order, as a chain of two-pole sections.
function butterworth(type, freq, order, sampleRate) {
  const sections = [];
  for (let k = 0; k < order / 2; k++) {
    const q = 1 / (2 * Math.cos((Math.PI * (2 * k + 1)) / (2 * order)));
    sections.push(filter(type, freq, q, sampleRate));
  }
  return sections;
}

const rate = (seconds, sampleRate) => 1 - Math.exp(-1 / (seconds * sampleRate));

class Band {
  constructor(sampleRate, filters, threshold) {
    this.filters = filters;
    this.threshold = threshold;
    this.hold = 1 - rate(HOLD_S, sampleRate);
    this.lullFrames = Math.round(LULL_S * sampleRate);
    this.rise = rate(RISE_S, sampleRate);
    this.fall = rate(FALL_S, sampleRate);
    this.gapFrames = Math.round(GAP_S * sampleRate);
    this.peakFrames = Math.round(PEAK_S * sampleRate);
    this.backFrames = Math.round(BACK_S * sampleRate);
    this.risingFrom = 0; // where the rise now under way began
    this.lull = Infinity; // frames since the level was last rising
    this.level = 0; // loudness right now
    this.before = 0; // loudness a moment ago; lags behind a sudden rise
    this.wait = 0;
    this.onset = null;
  }

  // Takes one sample. Returns an onset {frame, level} once its loudness is known, else null.
  step(sample, frame) {
    let x = sample;
    for (const f of this.filters) {
      const y = f.b0 * x + f.z1;
      f.z1 = f.b1 * x - f.a1 * y + f.z2;
      f.z2 = f.b2 * x - f.a2 * y;
      x = y;
    }
    this.level = Math.max(Math.abs(x), this.level * this.hold);
    // A loud hit and a soft one cross the threshold at different moments, but both
    // start to rise at the true moment of the hit. That start is what gets reported.
    const rising = this.level > JUMP * this.before;
    if (!rising) this.lull++;
    else {
      if (this.lull > this.lullFrames) this.risingFrom = frame;
      this.lull = 0;
    }
    this.before += (this.level - this.before) * (this.level > this.before ? this.rise : this.fall);

    let finished = null;
    if (this.onset) {
      if (this.level > this.onset.level) this.onset.level = this.level;
      if (--this.onset.left === 0) {
        finished = { frame: this.onset.frame, level: this.onset.level };
        this.onset = null;
      }
    }
    if (this.wait > 0) this.wait--;
    else if (rising && this.level > this.threshold) {
      const from = Math.max(this.risingFrom, frame - this.backFrames);
      this.onset = { frame: from, level: this.level, left: this.peakFrames };
      this.wait = this.gapFrames;
    }
    return finished;
  }
}

export class Listener {
  constructor(sampleRate) {
    this.sampleRate = sampleRate;
    this.hits = new Band(
      sampleRate,
      [...butterworth('highpass', 150, 2, sampleRate), ...butterworth('lowpass', 1250, 8, sampleRate)],
      QUIETEST_HIT,
    );
    this.clicks = new Band(sampleRate, butterworth('highpass', 1800, 4, sampleRate), QUIETEST_CLICK);
    this.levelFrames = Math.round(LEVEL_S * sampleRate);
    this.levelLeft = this.levelFrames;
    this.loudest = 0;
  }

  // Takes a block of samples whose first sample is at position `frame`.
  // Returns what was heard: hits and clicks with their time in seconds, and now and
  // then the loudest level seen in the hit band.
  feed(samples, frame) {
    const heard = [];
    for (let i = 0; i < samples.length; i++) {
      const hit = this.hits.step(samples[i], frame + i);
      if (hit) heard.push({ type: 'hit', time: hit.frame / this.sampleRate, level: hit.level });
      const click = this.clicks.step(samples[i], frame + i);
      if (click) heard.push({ type: 'click', time: click.frame / this.sampleRate, level: click.level });

      if (this.hits.level > this.loudest) this.loudest = this.hits.level;
      if (--this.levelLeft === 0) {
        heard.push({ type: 'level', time: (frame + i) / this.sampleRate, level: this.loudest });
        this.levelLeft = this.levelFrames;
        this.loudest = 0;
      }
    }
    return heard;
  }
}

if (typeof AudioWorkletProcessor !== 'undefined') {
  registerProcessor(
    'pad-listener',
    class extends AudioWorkletProcessor {
      constructor() {
        super();
        this.listener = new Listener(sampleRate);
        this.port.onmessage = (event) => {
          this.listener.hits.threshold = event.data.hitThreshold;
        };
      }

      process(inputs) {
        const samples = inputs[0][0];
        if (samples) {
          for (const heard of this.listener.feed(samples, currentFrame)) this.port.postMessage(heard);
        }
        return true;
      }
    },
  );
}
