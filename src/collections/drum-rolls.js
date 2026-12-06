// Basic drum rolls and paradiddles, with the hand for every stroke.
//
// Only rudiments that are in the public domain belong here. These eleven are from
// the Standard 26 American rudiments, which go back to Strube's "Drum and Fife
// Instructor" of 1869. The patterns are written out here from scratch; nothing is
// copied from a published rudiment sheet.

export default {
  id: 'drum-rolls',
  name: 'Drum rolls',
  paced: true, // offers "Notes per click", to drill a roll slowly
  patterns: [
    { name: 'Single stroke roll', pattern: 'rlrl rlrl' },
    { name: 'Double stroke roll', pattern: 'rrll rrll' },
    { name: 'Five stroke roll', pattern: 'rrllR--- llrrL---' },
    { name: 'Seven stroke roll', pattern: 'rrllrrL- rrllrrL-' },
    { name: 'Nine stroke roll', pattern: 'rrllrrll R-------', swap: true },
    { name: 'Ten stroke roll', pattern: 'rrllrrll R-L-....' },
    { name: 'Eleven stroke roll', pattern: 'rrllrrll rrL-....' },
    { name: 'Thirteen stroke roll', pattern: 'rrllrrll rrllR---', swap: true },
    { name: 'Fifteen stroke roll', pattern: 'rrllrrll rrllrrL-' },
    { name: 'Single paradiddle', pattern: 'Rlrr Lrll' },
    { name: 'Double paradiddle', pattern: 'Rlrlrr Lrlrll' },
  ],
};
