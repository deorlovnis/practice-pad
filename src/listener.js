// Hears the microphone and reports the moment of every sudden sound.
//
// The metronome click is pitched at 2500 Hz and 3333 Hz. Hits are listened for
// on both sides of it, so a click coming out of the speaker is never taken for a
// hit, even when both land at the same moment:
//
//   low   150-1250 Hz  the body of a hit: a thump, a clap, a pad. Always there, but
//                      it rings on, so this band alone cannot tell fast hits apart.
//   high  above 7 kHz  the sharp attack of a stick. It is gone within a few
//                      milliseconds, so this band follows very fast playing and
//                      dates a hit to a fraction of a millisecond.
//
// A hit is reported once, whichever band hears it; the high band is the more
// exact, and it comes first. The click itself is found above 1800 Hz and is only
// used to measure how late it arrives.
//
// The click does leak a little into the high band, as distortion of the speaker,
// for about ten milliseconds after it arrives. The page knows when every click
// arrives and tells the listener (see expect()). Only around those moments does a
// hit have to be louder than the leak; the rest of the time the high band listens
// at full sensitivity, which is what lets it hear soft, fast rebounds of a stick.
//
// Two things can put a burst of high pitch where there is no new hit: a
// microphone that is overloaded and clips the sound, and the ringing of a loud
// thump. So where the sound clips, or where the burst is faint beside what is
// ringing in the low band, the high band is only believed when the low band
// hears a hit at the same moment.
//
// This file is loaded two ways: by the browser as an audio worklet, and by the
// tests as a plain module.

const JUMP = 2.5; // an onset is a level this many times above the level just before it
const PEAK_S = 0.005; // how long after an onset its loudness is measured
const MERGE_S = 0.01; // an onset in one band this close to an onset in the other is the same hit
const GUARD_BEFORE_S = 0.003; // the high band is guarded from this long before a click arrives ...
const GUARD_AFTER_S = 0.014; // ... until this long after, when its leak has died away
const CLIPPED = 0.985; // a sample this close to full scale is taken as clipped
const CLIP_NEAR_S = 0.002; // clipping this close to an onset makes the high band doubtful
const RING_SHARE = 0.25; // so does an onset fainter than this share of what rings in the low band
const HIGH_FROM_HZ = 7000;
const LEVEL_S = 0.1; // how often the loudest level of each band is reported

// How each band listens, in seconds:
//   hold  the level holds each peak about this long, so it does not dip between the waves of the sound
//   lull  a rise may pause this long and still be one rise
//   rise, fall  how fast the "level just before" follows the level up and down; a
//         slow fall keeps the ringing of one hit from being taken for the next
//   gap   shortest time between two onsets
//   back  an onset is dated to where its rise began, at most this far back
const SLOW = { hold: 0.004, lull: 0.002, rise: 0.005, fall: 0.04, gap: 0.035, back: 0.005 };
const FAST = { hold: 0.0007, lull: 0.0005, rise: 0.002, fall: 0.012, gap: 0.008, back: 0.002 };

const QUIETEST = { low: 0.02, high: 0.03, highOpen: 0.015, click: 0.005 };
const LOUDEST_THRESHOLD = 0.3;

// How loud a hit must be, given what was heard while nobody was playing:
//   leak.low, leak.high   the loudest level of each band, which is mostly the click leaking in
//   leak.highQuiet        the level of the high band between the clicks: the room
// Returns { low, high, highOpen }: `high` holds around a click, `highOpen` the
// rest of the time. `leak` is null when nothing has been measured yet.
export function thresholdsFor(leak) {
  const above = (level, quietest) => Math.min(Math.max(3 * (level ?? 0), quietest), LOUDEST_THRESHOLD);
  const high = above(leak?.high, QUIETEST.high);
  return { low: above(leak?.low, QUIETEST.low), high, highOpen: Math.min(above(leak?.highQuiet, QUIETEST.highOpen), high) };
}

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
  constructor(sampleRate, filters, threshold, pace) {
    this.filters = filters;
    this.threshold = threshold;
    this.hold = 1 - rate(pace.hold, sampleRate);
    this.rise = rate(pace.rise, sampleRate);
    this.fall = rate(pace.fall, sampleRate);
    this.lullFrames = Math.round(pace.lull * sampleRate);
    this.gapFrames = Math.round(pace.gap * sampleRate);
    this.backFrames = Math.round(pace.back * sampleRate);
    this.peakFrames = Math.round(PEAK_S * sampleRate);
    this.sample = 0; // the sound of this band right now
    this.level = 0; // its loudness right now
    this.before = 0; // its loudness a moment ago; lags behind a sudden rise
    this.risingFrom = 0; // where the rise now under way began
    this.lull = Infinity; // frames since the level was last rising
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
    this.sample = x;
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
    const { low, high } = thresholdsFor(null);
    this.low = new Band(
      sampleRate,
      [...butterworth('highpass', 150, 2, sampleRate), ...butterworth('lowpass', 1250, 8, sampleRate)],
      low,
      SLOW,
    );
    // A sample rate too low to carry the high band leaves the low band to do the work.
    this.high = sampleRate > 3 * HIGH_FROM_HZ ? new Band(sampleRate, butterworth('highpass', HIGH_FROM_HZ, 8, sampleRate), high, FAST) : null;
    this.clicks = new Band(sampleRate, butterworth('highpass', 1800, 4, sampleRate), QUIETEST.click, SLOW);
    this.mergeFrames = Math.round(MERGE_S * sampleRate);
    this.lastHit = -Infinity;
    // The sound without the click, low and high together, kept for a moment so the
    // loudness of a hit can be read once the hit is known.
    this.body = new Float32Array(Math.round((PEAK_S + SLOW.back + MERGE_S + 0.002) * sampleRate));
    this.clips = new Uint8Array(this.body.length); // which of those moments were clipped
    this.clipNearFrames = Math.round(CLIP_NEAR_S * sampleRate);
    this.doubtful = null; // an onset of the high band, waiting for the low band to confirm it
    // When the click is expected: guarded stretches of frames, soonest first, and
    // how far ahead the page vouches that no other click will arrive.
    this.guarded = { high, open: high, windows: [], horizon: -Infinity };
    this.guardBefore = Math.round(GUARD_BEFORE_S * sampleRate);
    this.guardAfter = Math.round(GUARD_AFTER_S * sampleRate);
    this.levelFrames = Math.round(LEVEL_S * sampleRate);
    this.levelLeft = this.levelFrames;
    this.loudest = { low: 0, high: 0, clipped: 0 };
  }

  // Sets how loud a hit must be in each band; see thresholdsFor().
  set thresholds({ low, high, highOpen = high }) {
    this.low.threshold = low;
    this.guarded.high = high;
    this.guarded.open = highOpen;
  }

  // Tells the listener when clicks arrive at the microphone: `clicks` are frames,
  // in any order, and `horizon` is the frame up to which the page vouches that no
  // other click will arrive. Past the horizon the high band stays guarded, so a
  // page that falls silent can never make a click pass for a hit.
  expect({ clicks = [], horizon }) {
    for (const frame of clicks) this.guarded.windows.push([frame - this.guardBefore, frame + this.guardAfter]);
    this.guarded.windows.sort((a, b) => a[0] - b[0]);
    if (horizon !== undefined) this.guarded.horizon = horizon - this.guardBefore;
  }

  // The threshold of the high band at `frame`: guarded around a click, open between clicks.
  highThreshold(frame) {
    const { windows, horizon, high, open } = this.guarded;
    while (windows.length && windows[0][1] < frame) windows.shift();
    const around = windows.length > 0 && windows[0][0] <= frame;
    return around || frame >= horizon ? high : open;
  }

  // Whether the sound clipped close to the onset at `onsetFrame`, looking back from `frame`.
  clippedNear(onsetFrame, frame) {
    const size = this.clips.length;
    const from = Math.max(onsetFrame - this.clipNearFrames, frame - size + 1);
    for (let f = from; f <= Math.min(onsetFrame + this.clipNearFrames, frame); f++) if (this.clips[f % size]) return true;
    return false;
  }

  // The loudest moment of the sound without the click, from a hit's onset to now.
  loudnessSince(onsetFrame, frame) {
    let peak = 0;
    const size = this.body.length;
    for (let f = Math.max(onsetFrame, frame - size + 1); f <= frame; f++) peak = Math.max(peak, this.body[f % size]);
    return peak;
  }

  // Takes a block of samples whose first sample is at position `frame`.
  // Returns what was heard, each with its time in seconds:
  //   { type: 'hit', time, level, by }   level: loudness of the hit; by: the band that heard it
  //   { type: 'click', time, level }
  //   { type: 'level', time, low, high, clipped } now and then: the loudest level of each band
  //                                      since the last one, and how many samples were clipped
  feed(samples, frame) {
    const heard = [];
    const hit = (onsetFrame, at, by) => {
      this.lastHit = onsetFrame;
      heard.push({ type: 'hit', time: onsetFrame / this.sampleRate, level: this.loudnessSince(onsetFrame, at), by });
    };
    for (let i = 0; i < samples.length; i++) {
      const at = frame + i;
      const clipped = Math.abs(samples[i]) >= CLIPPED;
      if (this.high) this.high.threshold = this.highThreshold(at);
      const high = this.high?.step(samples[i], at);
      const low = this.low.step(samples[i], at);
      this.body[at % this.body.length] = Math.abs(this.low.sample + (this.high?.sample ?? 0));
      this.clips[at % this.clips.length] = clipped ? 1 : 0;
      if (clipped) this.loudest.clipped++;

      if (this.doubtful && at > this.doubtful.until) this.doubtful = null; // nothing confirmed it: it was no hit
      if (high && Math.abs(high.frame - this.lastHit) > this.mergeFrames) {
        const faint = high.level < RING_SHARE * this.low.before;
        if (faint || this.clippedNear(high.frame, at)) this.doubtful = { frame: high.frame, until: at + this.mergeFrames };
        else hit(high.frame, at, 'high');
      }
      if (low) {
        if (this.doubtful && Math.abs(low.frame - this.doubtful.frame) <= this.mergeFrames) {
          hit(this.doubtful.frame, at, 'high'); // confirmed: a real hit, dated by the high band
          this.doubtful = null;
        } else if (Math.abs(low.frame - this.lastHit) > this.mergeFrames) {
          hit(low.frame, at, 'low');
        }
      }
      const click = this.clicks.step(samples[i], at);
      if (click) heard.push({ type: 'click', time: click.frame / this.sampleRate, level: click.level });

      if (this.low.level > this.loudest.low) this.loudest.low = this.low.level;
      if (this.high && this.high.level > this.loudest.high) this.loudest.high = this.high.level;
      if (--this.levelLeft === 0) {
        heard.push({ type: 'level', time: (at) / this.sampleRate, ...this.loudest });
        this.levelLeft = this.levelFrames;
        this.loudest = { low: 0, high: 0, clipped: 0 };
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
        this.tape = null; // while diagnosing: the raw sound, handed to the page in pieces
        this.port.onmessage = (event) => {
          if ('thresholds' in event.data) this.listener.thresholds = event.data.thresholds;
          if ('expect' in event.data) this.listener.expect(event.data.expect);
          if ('record' in event.data) this.tape = event.data.record ? { samples: new Float32Array(4096), filled: 0, frame: 0 } : null;
        };
      }

      process(inputs) {
        const samples = inputs[0][0];
        if (samples) {
          for (const heard of this.listener.feed(samples, currentFrame)) this.port.postMessage(heard);
          if (this.tape) this.record(samples);
        }
        return true;
      }

      record(samples) {
        const tape = this.tape;
        if (tape.filled === 0) tape.frame = currentFrame;
        tape.samples.set(samples, tape.filled);
        tape.filled += samples.length;
        if (tape.filled + samples.length > tape.samples.length) {
          this.port.postMessage({ type: 'audio', frame: tape.frame, samples: tape.samples.slice(0, tape.filled) });
          tape.filled = 0;
        }
      }
    },
  );
}
