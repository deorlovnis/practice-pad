# Practice Pad

A metronome that listens. The microphone hears your stick hits or claps, and one
scale shows the clicks as ticks and your hits as dots, so you can see whether
each hit was early, late or on the beat.

It has three tabs:

- **Metronome**: the click alone.
- **Practice pad**: free play. You set the beats and subdivisions, play along,
  and every hit is measured.
- **Collections**: lists of exercises. Opening one shows the practice on the
  left, which is the exercise in music notation, and the metronome that measures
  your playing on the right. On a narrow screen the two stack.

It is a plain web page with no server and no build step. It is meant to run as a
Telegram Mini App later and runs in any browser now.

## Run it on a Mac

```
python3 -m http.server 8000
```

Then open <http://localhost:8000> in Safari or Firefox.

## How pad mode measures

- The click is pitched at 2500 Hz and 3333 Hz. Hits are listened for on both
  sides of it, so the click coming out of the speaker is not taken for a hit:
  below 1250 Hz for the body of a hit, and above 7 kHz for the sharp attack of a
  stick. The high band dies away within a few milliseconds, which is what lets
  the page follow very fast playing and date a hit to a fraction of a
  millisecond.
- The click does leak a little into the high band for about ten milliseconds.
  The page knows when every click arrives, so only around those moments does a
  hit have to be louder than that leak. The rest of the time the high band
  listens at full sensitivity and hears soft, fast rebounds of a stick, down to
  about 10 ms apart.
- Each hit also shows its loudness in decibels. 0 dB is the loudest the
  microphone can take, and a softer hit is a negative number: −6 dB is half the
  signal, −20 dB a tenth.
- A microphone that is overloaded clips the sound. The page says so, because
  clipping blurs both the moment and the loudness of a hit.
- Every run starts with a count-in. The microphone listens to the click during the
  count-in and measures how late the click arrives. That delay is taken off every
  hit. The microphone must hear the click, so use the speaker, or hold one
  headphone to the microphone during the count-in.
- Hits are measured against the nearest tick of the scale: a beat, or a
  subdivision when subdivisions are on. The subdivisions can be silent, so you
  can play off the beat against a click that is only on the beat.
- A hit within 30 ms of a tick counts as on the beat.

## Collections

The Collections tab lists every collection with its exercises. Choosing an
exercise opens it; "‹ Collections" goes back to the list. Hits are measured
against the notes of the exercise, and the click stays on the beats.

- **Drum rolls**: basic rolls and paradiddles, with the hand (R or L) under every
  stroke and ">" over an accent. "Notes per click" sets the pace without touching
  the tempo of the click: at 1 every stroke falls on a click, which is where a
  newly opened roll starts, and higher numbers go up to the roll as written.
- **Rhythm reading**: one-bar rhythms to clap, from easy to harder. They are read
  as written, one click to a beat.

"Listen" plays a sample of the exercise at the tempo that is set: a few clicks,
then the notes with the click, accents louder. The microphone is off while it
plays.

The microphone cannot tell which hand played or how hard, so hands and accents
are shown as a guide and not checked.

### Adding exercises

A collection is one file in `src/collections/`, listed in `index.js` there. An
exercise is one line: a name and the rhythm as text, beat by beat. `src/patterns.js`
explains the text, for example `x- -x x x` for a dotted quarter, an eighth and
two quarters. Only material that is in the public domain or free to use goes in.

## Tests

```
node --test
```
