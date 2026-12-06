// Basic rhythm-reading patterns to clap: one bar of four beats each, from easy to
// harder. They are common rhythm cells, written out here from scratch.

export default {
  id: 'rhythm-reading',
  name: 'Rhythm reading',
  paced: false, // read as written, one click to a beat
  patterns: [
    { name: 'Quarters and eighths', pattern: 'x xx x xx' },
    { name: 'Half notes', pattern: 'x - x xx' },
    { name: 'Quarter rests', pattern: 'x . xx x' },
    { name: 'Sixteenths', pattern: 'xxxx x xx x' },
    { name: 'Eighth and two sixteenths', pattern: 'x-xx x-xx xx x' },
    { name: 'Two sixteenths and eighth', pattern: 'xxx- xxx- x-xx x' },
    { name: 'Dotted quarter', pattern: 'x- -x x x' },
    { name: 'Off-beat eighths', pattern: '.x .x .x x' },
    { name: 'Syncopation', pattern: 'xx -x x x' },
    { name: 'Dotted eighth', pattern: 'x--x x--x xx x' },
    { name: 'Triplets', pattern: 'x xxx x xxx' },
    { name: 'Mixed bar', pattern: 'x-xx .x xxx x' },
  ],
};
