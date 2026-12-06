// Draws the one scale: a bar with its notes as ticks and the hits as dots on the same line.
//
// view = {
//   beats, subdivision,
//   notes:     the pattern being drilled, one entry per step of the bar, empty where
//              there is no note. null instead of a list means every step is a note.
//              The notes themselves are drawn above the scale, by notation.js.
//   tolerance: widest reach of the on-the-beat zone to each side of a note, as a
//              fraction of the bar, or 0 to hide the zones,
//   playhead:  how far through the bar the music is, 0 to 1, or null,
//   hits:      [{ at: 0 to 1, or below 0 for a hit early on the first note, onBeat }],
// }

export const EDGE = 20; // room left and right of the bar
const DOT = 6;

export function drawScale(canvas, view) {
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
  const line = Math.round(height * 0.55);
  const x = (at) => EDGE + at * (width - 2 * EDGE);
  const steps = view.beats * view.subdivision;
  const stepWidth = (width - 2 * EDGE) / steps;
  const isNote = (i) => !view.notes || Boolean(view.notes[i % steps]);

  // The gaps, in steps, from each note to the notes before and after it; the bar repeats.
  const noteSteps = Array.from({ length: steps }, (_, i) => i).filter(isNote);
  const gaps = noteSteps.map((step, n) => ({
    step,
    before: (step - noteSteps[(n - 1 + noteSteps.length) % noteSteps.length] + steps - 1) % steps + 1,
    after: (noteSteps[(n + 1) % noteSteps.length] - step + steps - 1) % steps + 1,
  }));
  const smallestGap = Math.min(steps, ...gaps.map((gap) => gap.after));

  // The on-the-beat zone around each note. It narrows towards a close neighbour,
  // the same way a hit is judged.
  if (view.tolerance > 0) {
    g.fillStyle = colour('--good');
    g.globalAlpha = 0.14;
    const reach = (gap) => Math.min(view.tolerance, gap / steps / 4) * (width - 2 * EDGE);
    for (const gap of gaps) {
      for (const at of gap.step === 0 ? [0, 1] : [gap.step / steps]) {
        g.fillRect(x(at) - reach(gap.before), line - 16, reach(gap.before) + reach(gap.after), 32);
      }
    }
    g.globalAlpha = 1;
  }

  g.strokeStyle = colour('--muted');
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(x(0), line);
  g.lineTo(x(1), line);
  g.stroke();

  // The numbers shrink when a long bar puts the beats close together.
  g.textAlign = 'center';
  g.font = `600 ${Math.max(9, Math.min(13, stepWidth * view.subdivision * 0.62))}px system-ui, sans-serif`;
  for (let i = 0; i <= steps; i++) {
    const isBeat = i % view.subdivision === 0;
    const isNextBar = i === steps;
    if (!isBeat && !isNote(i)) continue;
    // A beat with nothing to play on it is a faint tick.
    const strong = isBeat && isNote(i);
    const tall = isBeat ? 16 : 7;
    g.strokeStyle = colour(strong && !isNextBar ? '--fg' : '--muted');
    g.lineWidth = strong ? 2 : 1;
    g.beginPath();
    g.moveTo(x(i / steps), line - tall);
    g.lineTo(x(i / steps), line + tall);
    g.stroke();
    if (isBeat) {
      g.fillStyle = colour(isNextBar ? '--muted' : '--fg');
      g.fillText(String(isNextBar ? 1 : i / view.subdivision + 1), x(i / steps), line - 40);
    }
  }

  // Dots shrink when the notes are close together, so neighbours do not merge.
  const dot = Math.max(3, Math.min(DOT, smallestGap * stepWidth * 0.35));
  for (const hit of view.hits) {
    g.fillStyle = colour(hit.onBeat ? '--good' : '--off');
    g.beginPath();
    g.arc(Math.max(dot, x(hit.at)), line, dot, 0, 2 * Math.PI);
    g.fill();
  }

  if (view.playhead !== null) {
    g.strokeStyle = colour('--accent');
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(x(view.playhead), 6);
    g.lineTo(x(view.playhead), height - 6);
    g.stroke();
  }
}
