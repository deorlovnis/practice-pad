// Turns what the listener heard into timing results. Times are in seconds.

export const ON_BEAT_S = 0.03; // a hit this close to a note counts as on the beat
const LONGEST_DELAY_S = 0.4;
const AGREE_S = 0.005;

const mean = (values) => values.reduce((sum, v) => sum + v, 0) / values.length;

// The delay between scheduling a click and hearing it in the microphone.
// `clicks` are the scheduled times and `heard` the times the listener reported.
// Returns null when the click was not heard clearly at least three times.
export function measureDelay(clicks, heard) {
  const delays = [];
  clicks.forEach((click, i) => {
    const end = Math.min(click + LONGEST_DELAY_S, clicks[i + 1] ?? Infinity);
    const first = heard.find((time) => time >= click && time < end);
    if (first !== undefined) delays.push(first - click);
  });
  if (delays.length < 3) return null;
  const sorted = [...delays].sort((a, b) => a - b);
  const middle = sorted[Math.floor(sorted.length / 2)];
  const agreeing = delays.filter((d) => Math.abs(d - middle) <= AGREE_S);
  return agreeing.length >= 3 ? mean(agreeing) : null;
}

// How far a hit landed from the nearer of the two notes around it. `around` is
// {before, after}: the notes on each side of the hit. A positive offset is late,
// a negative one early. `target` is the note the hit is measured against. Between
// two notes that are close together the on-the-beat zone narrows to a quarter of
// the gap, so the zones of neighbours never meet.
export function judge(around, time) {
  const { before, after } = around;
  const target = before && time - before.time <= after.time - time ? before : after;
  const offset = time - target.time;
  const gap = before ? after.time - before.time : Infinity;
  return { offset, onBeat: Math.abs(offset) <= Math.min(ON_BEAT_S, gap / 4), target };
}

// The loudness of a hit in decibels, from its level where 1 is the loudest the
// microphone can take. So 0 dB is the ceiling and a softer hit is a negative
// number: -6 dB is half as loud a signal, -20 dB a tenth.
export function decibels(level) {
  return level > 0 ? Math.min(0, Math.round(20 * Math.log10(level))) : null;
}

export function summarize(hits) {
  if (hits.length === 0) return { count: 0, onBeat: 0, average: 0 };
  return {
    count: hits.length,
    onBeat: hits.filter((hit) => hit.onBeat).length,
    average: mean(hits.map((hit) => hit.offset)),
  };
}
