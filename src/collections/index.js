// The collections of patterns to drill. To add one, write a file like the others
// in this folder and list it here.

import { parse } from '../patterns.js';
import drumRolls from './drum-rolls.js';
import rhythmReading from './rhythm-reading.js';

export const COLLECTIONS = [drumRolls, rhythmReading].map((collection) => ({
  ...collection,
  patterns: collection.patterns.map(parse),
}));
