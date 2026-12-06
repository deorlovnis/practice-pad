// Reads a rhythm pattern from text.
//
// A pattern is written beat by beat, the beats separated by spaces. A beat has as
// many characters as it is divided into: 1 for a whole beat, 2 for eighths, 3 for
// a triplet, 4 for sixteenths, 8 for thirty-seconds. Each character is one of:
//   x      a note
//   r l    a note played with the right or the left hand
//   X R L  the same, accented
//   -      the note before it is held on
//   .      silence
// So "x- -x x x" is a dotted quarter, an eighth and two quarters.
//
// parse() returns the pattern both ways it is needed:
//   beats  beat by beat as it was written, for the notation
//   slots  on one even grid fine enough for every beat, with `per` steps to a
//          beat, for the click and the measuring
// An entry of either is { kind: 'note', hand, accent }, { kind: 'hold' } or { kind: 'rest' }.

const REST = { kind: 'rest' };
const HOLD = { kind: 'hold' };

const gcd = (a, b) => (b ? gcd(b, a % b) : a);
const lcm = (a, b) => (a * b) / gcd(a, b);

function read(character) {
  if (character === '.') return REST;
  if (character === '-') return HOLD;
  const plain = character.toLowerCase();
  if (!'xrl'.includes(plain)) throw new Error(`"${character}" is not a character of a pattern`);
  return { kind: 'note', hand: plain === 'x' ? null : plain.toUpperCase(), accent: character !== plain };
}

export function parse({ name, pattern, swap = false }) {
  const beats = pattern.trim().split(/\s+/).map((beat) => [...beat].map(read));
  const per = beats.map((beat) => beat.length).reduce(lcm);
  // On the even grid a written character covers several steps: its own, then holds of it.
  const slots = beats.flatMap((beat) =>
    beat.flatMap((entry) => [entry, ...Array(per / beat.length - 1).fill(entry.kind === 'rest' ? REST : HOLD)]),
  );
  return {
    id: name.toLowerCase().replaceAll(' ', '-'),
    name,
    per,
    beats,
    slots,
    swap, // whether the other hand leads on every second pass
  };
}

// The pattern on its even grid, cut into beats of `perClick` steps: the same notes
// spread over more beats when `perClick` is smaller than the pattern's own `per`.
export const regroup = (pattern, perClick) =>
  Array.from({ length: pattern.slots.length / perClick }, (_, beat) => pattern.slots.slice(beat * perClick, (beat + 1) * perClick));

// The choices for notes per click: every number that divides the pattern's grid evenly.
export const paces = (pattern) => Array.from({ length: pattern.per }, (_, i) => i + 1).filter((n) => pattern.per % n === 0);

// The same beats led by the other hand.
export const otherHand = (beats) =>
  beats.map((beat) => beat.map((entry) => (entry.hand ? { ...entry, hand: entry.hand === 'R' ? 'L' : 'R' } : entry)));
