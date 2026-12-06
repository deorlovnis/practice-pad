// Draws a pattern in music notation, on a one-line staff above the scale.
//
// Every note is drawn exactly above its tick on the scale. Under a note is the
// hand that plays it, when the pattern names hands, and ">" above marks an accent.
//
// engrave() decides how the pattern is written: which note lengths, rests, beams
// and triplets. It does not draw ties. A note too long to be written as one note
// is written as the longest note that fits, followed by rests; for a clap or a
// drum stroke that sounds the same.

import { EDGE } from './scale.js';

const gcd = (a, b) => (b ? gcd(b, a % b) : a);
const lcm = (a, b) => (a * b) / gcd(a, b);

// The lengths, in beats, a note may have when it starts on a beat and outlasts it.
const LONG = [4, 3, 2, 1.5, 1];

// How a length of so many quarter notes is written, or null if it is not one note:
// `beams` is 1 for an eighth, 2 for a sixteenth, 3 for a thirty-second; `dotted`
// adds half again; a half note and a whole note are `hollow`, and the whole note
// has no `stem`.
function glyph(quarters) {
  let q = quarters;
  let beams = 0;
  let doublings = 0;
  while (q < 1 && beams < 5) {
    q *= 2;
    beams++;
  }
  while (q >= 2) {
    q /= 2;
    doublings++;
  }
  if (q !== 1 && q !== 1.5) return null;
  return { beams, dotted: q === 1.5, hollow: doublings >= 1, stem: doublings < 2 };
}

// Turns a pattern, beat by beat as parse() gives it, into the symbols to draw.
// Time is counted in ticks, `per` to a beat, fine enough for every beat. Returns
// { per, total, symbols }, the symbols in order of time, each one of
//   { type: 'note', tick, ticks, beams, dotted, hollow, stem, tuplet, hand, accent, cut }
//   { type: 'rest', tick, ticks, flags }   flags: 0 for a quarter rest, 1 for an eighth rest, ...
// `tuplet` is 3 or 6 for a note of a triplet beat. `cut` says the note was held
// longer than it is written.
export function engrave(beats) {
  const per = beats.map((beat) => beat.length).reduce(lcm);
  const total = beats.length * per;
  const division = (tick) => beats[Math.floor(tick / per)].length;
  const triplet = (tick) => (division(tick) % 3 === 0 ? division(tick) : null);
  // The written length, in quarter notes, of `ticks` starting at `tick`. Inside a
  // triplet beat three notes are written in the space of two.
  const written = (ticks, tick) => (triplet(tick) && ticks < per ? (ticks * 3) / (2 * per) : ticks / per);
  // The longest length up to `ticks` that is one note, for a note inside its beat.
  const longestIn = (ticks, tick) => {
    const unit = per / division(tick);
    for (let length = ticks; length > unit; length -= unit) if (glyph(written(length, tick))) return length;
    return unit;
  };

  // The notes as they sound: where each starts and how long it is held.
  const sounding = [];
  let open = null;
  beats.forEach((beat, b) => {
    const unit = per / beat.length;
    beat.forEach((entry, k) => {
      const tick = b * per + k * unit;
      if (entry.kind === 'note') {
        open = { tick, ticks: unit, hand: entry.hand, accent: entry.accent };
        sounding.push(open);
      } else if (entry.kind === 'hold' && open) {
        open.ticks += unit;
      } else {
        open = null;
      }
    });
  });

  const symbols = [];
  const silent = Array(total).fill(true);
  for (const note of sounding) {
    const into = note.tick % per; // how far into its beat the note starts
    const room = per - into;
    let ticks;
    if (note.ticks <= room) ticks = longestIn(note.ticks, note.tick);
    else if (into === 0) ticks = LONG.map((n) => n * per).find((length) => Number.isInteger(length) && length <= note.ticks);
    else if (2 * into === per && note.ticks >= per) ticks = per; // a quarter across the beat: syncopation
    else ticks = longestIn(room, note.tick);
    silent.fill(false, note.tick, note.tick + ticks);
    symbols.push({
      type: 'note',
      tick: note.tick,
      ticks,
      ...glyph(written(ticks, note.tick)),
      tuplet: ticks < per ? triplet(note.tick) : null,
      hand: note.hand,
      accent: note.accent,
      cut: ticks < note.ticks,
    });
  }

  // Rests fill the silence, beat by beat: a quarter rest for a silent beat, and
  // inside a beat the longest rests that sit on their own grid.
  beats.forEach((beat, b) => {
    const from = b * per;
    if (silent.slice(from, from + per).every(Boolean)) {
      symbols.push({ type: 'rest', tick: from, ticks: per, flags: 0 });
      return;
    }
    const unit = per / beat.length;
    const lengths = [];
    if (beat.length % 3 === 0) lengths.push(2 * unit, unit);
    else for (let length = per / 2; length >= unit && Number.isInteger(length); length /= 2) lengths.push(length);
    let tick = from;
    while (tick < from + per) {
      if (!silent[tick]) {
        tick++;
        continue;
      }
      let end = tick;
      while (end < from + per && silent[end]) end++;
      const length = lengths.find((l) => l <= end - tick && (tick - from) % l === 0) ?? unit;
      symbols.push({ type: 'rest', tick, ticks: length, flags: glyph(written(length, tick))?.beams ?? 1 });
      tick += length;
    }
  });

  symbols.sort((a, b) => a.tick - b.tick);
  return { per, total, symbols };
}

// A quarter rest, as a zigzag with a hook.
function drawQuarterRest(g, x, y) {
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(x - 3, y - 11);
  g.lineTo(x + 3, y - 4);
  g.lineTo(x - 2, y + 1);
  g.lineTo(x + 3, y + 6);
  g.quadraticCurveTo(x - 5, y + 3, x - 1, y + 11);
  g.stroke();
}

// An eighth rest, or a shorter one: a slanted stroke with a small hook for every flag.
function drawShortRest(g, x, y, flags) {
  const top = y - 8;
  const high = 11 + 6 * (flags - 1);
  g.lineWidth = 1.6;
  g.beginPath();
  g.moveTo(x + 4, top);
  g.lineTo(x - 1, top + high);
  g.stroke();
  for (let i = 0; i < flags; i++) {
    const hookY = top + 1 + i * 6;
    const hookX = x + 4 - (5 * (1 + i * 6)) / high; // where the stroke is at that height
    g.beginPath();
    g.ellipse(hookX - 6.5, hookY + 1.5, 2.1, 2.1, 0, 0, 2 * Math.PI);
    g.fill();
    g.beginPath();
    g.moveTo(hookX - 6.5, hookY + 3);
    g.quadraticCurveTo(hookX - 2.5, hookY + 4, hookX, hookY);
    g.stroke();
  }
}

// view = { beats }: the pattern beat by beat, or null when there is nothing to draw.
export function drawNotation(canvas, view) {
  if (!view.beats) return;
  const pixels = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height) return; // not on screen
  if (canvas.width !== Math.round(width * pixels) || canvas.height !== Math.round(height * pixels)) {
    canvas.width = Math.round(width * pixels);
    canvas.height = Math.round(height * pixels);
  }
  const g = canvas.getContext('2d');
  g.setTransform(pixels, 0, 0, pixels, 0, 0);
  g.clearRect(0, 0, width, height);

  const style = getComputedStyle(canvas);
  const colour = (name) => style.getPropertyValue(name).trim();
  const { per, total, symbols } = engrave(view.beats);
  const tickWidth = (width - 2 * EDGE) / total;
  const x = (tick) => EDGE + tick * tickWidth; // the same place as that moment on the scale
  // Sizes follow the closest pair of symbols, so a dense pattern stays readable.
  const closest = Math.min(per, ...symbols.slice(1).map((symbol, i) => symbol.tick - symbols[i].tick)) * tickWidth;
  const markY = 15;
  const beamY = 24;
  const headY = height - 38;
  const letterY = height - 10;
  const headWide = Math.max(3.5, Math.min(6, closest * 0.3));
  const headHigh = headWide * 0.72;
  const stub = Math.max(5, Math.min(9, closest * 0.45));
  const letterSize = Math.max(9, Math.min(13, closest * 0.7));
  const stemOf = (symbol) => x(symbol.tick) + headWide - 0.75;

  // The staff line with a bar line at each end.
  g.strokeStyle = colour('--muted');
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(x(0) - 13, headY);
  g.lineTo(x(total) - 13, headY);
  for (const end of [x(0) - 13, x(total) - 13]) {
    g.moveTo(end, headY - 12);
    g.lineTo(end, headY + 12);
  }
  g.stroke();

  g.textAlign = 'center';
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.fillStyle = colour('--fg');
  g.strokeStyle = colour('--fg');

  // Short notes next to each other in a beat share beams; one on its own gets flags.
  const drawBeams = (group) => {
    const most = Math.max(...group.map((note) => note.beams));
    for (let level = 1; level <= most; level++) {
      const y = beamY + (level - 1) * 6;
      group.forEach((note, j) => {
        if (note.beams < level) return;
        const stem = stemOf(note);
        const next = group[j + 1];
        const previous = group[j - 1];
        if (group.length === 1) {
          g.lineWidth = 2;
          g.beginPath();
          g.moveTo(stem, y);
          g.quadraticCurveTo(stem + 2, y + 6, stem + 8, y + 11);
          g.stroke();
        } else if (next && next.beams >= level) {
          g.fillRect(stem, y, stemOf(next) - stem, 3.5);
        } else if (!(previous && previous.beams >= level)) {
          // Alone at this level: a short beam towards its neighbour.
          g.fillRect(previous ? stem - stub : stem, y, stub, 3.5);
        }
      });
    }
  };
  let group = [];
  for (const symbol of symbols) {
    const beat = Math.floor(symbol.tick / per);
    const short = symbol.type === 'note' && symbol.beams > 0;
    if (group.length && (!short || group[0].beat !== beat)) {
      drawBeams(group);
      group = [];
    }
    if (short) group.push({ ...symbol, beat });
  }
  if (group.length) drawBeams(group);

  // The number over a triplet beat.
  view.beats.forEach((beat, b) => {
    const inBeat = symbols.filter((symbol) => symbol.tuplet && Math.floor(symbol.tick / per) === b);
    if (inBeat.length === 0) return;
    g.font = 'italic 600 12px system-ui, sans-serif';
    g.fillText(String(beat.length), (stemOf(inBeat[0]) + stemOf(inBeat[inBeat.length - 1])) / 2, markY);
  });

  for (const symbol of symbols) {
    const at = x(symbol.tick);
    if (symbol.type === 'rest') {
      if (symbol.flags === 0) drawQuarterRest(g, at, headY);
      else drawShortRest(g, at, headY, symbol.flags);
      continue;
    }
    if (symbol.stem) {
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(stemOf(symbol), headY - 1);
      g.lineTo(stemOf(symbol), beamY);
      g.stroke();
    }
    g.beginPath();
    if (symbol.hollow) {
      g.lineWidth = 1.8;
      g.ellipse(at, headY, headWide - 0.9, headHigh - 0.9, -0.35, 0, 2 * Math.PI);
      g.stroke();
    } else {
      g.ellipse(at, headY, headWide, headHigh, -0.35, 0, 2 * Math.PI);
      g.fill();
    }
    if (symbol.dotted) {
      g.beginPath();
      g.ellipse(at + headWide + 4, headY - 3, 1.6, 1.6, 0, 0, 2 * Math.PI);
      g.fill();
    }
    if (symbol.accent) {
      g.font = '700 14px system-ui, sans-serif';
      g.fillText('>', at, markY);
    }
    if (symbol.hand) {
      g.font = `${symbol.accent ? 700 : 400} ${letterSize}px system-ui, sans-serif`;
      g.fillStyle = colour(symbol.accent ? '--fg' : '--muted');
      g.fillText(symbol.hand, at, letterY);
      g.fillStyle = colour('--fg');
    }
  }
  g.lineCap = 'butt';
  g.lineJoin = 'miter';
}
