// The page: its three tabs, the controls, the run of a practice session, and the picture.
//
//   Metronome     the click alone
//   Practice pad  free play: the microphone measures hits against the click
//   Collections   a list of exercises; an opened exercise shows the practice (its
//                 notation) beside the metronome that measures the playing

import { Metronome } from './metronome.js';
import { thresholdsFor } from './listener.js';
import { ON_BEAT_S, measureDelay, judge, summarize, decibels } from './timing.js';
import { drawScale } from './scale.js';
import { drawNotation } from './notation.js';
import { regroup, paces, otherHand } from './patterns.js';
import { COLLECTIONS } from './collections/index.js';

const STORE = 'practice-pad';
const SETTLE_S = 0.5; // lets the microphone open before the first click
const OVERLOADED = 5; // this many clipped samples in a tenth of a second: the microphone is overloaded
const PAD_HINT = 'Press Start, wait for the count-in, then play along with the click.';

const el = (id) => document.getElementById(id);

// Diagnosis: with "?diagnose" in the address, every practice run is recorded and
// saved as a file on Stop: the raw sound of the microphone and everything the
// page made of it. It is for finding out why hits are missed. Nothing is sent
// anywhere; the file goes to the Downloads folder.
const DIAGNOSE = typeof location !== 'undefined' && new URLSearchParams(location.search).has('diagnose');
const LONGEST_TAPE_S = 90;
let diagnosis = null;

const saved = JSON.parse(localStorage.getItem(STORE) ?? '{}');
const settings = {
  tab: 'metronome', // 'metronome', 'pad' or 'collections'
  bpm: 100,
  beats: 4,
  subdivision: 1, // points of the grid per beat
  clickBetween: false, // whether the subdivisions click too, or are only drawn and measured
  collection: '', // id of the collection the open exercise is from
  pattern: '', // id of the exercise that is open on the Collections tab, or '' when its list shows
  perClick: 1, // notes per click in a collection that offers it: 1 is slowest, the pattern's own `per` is as written
  delay: null, // last measured delay between scheduling a click and hearing it, in seconds
  ...saved,
};
// Settings saved before the page had tabs: start on the metronome with no exercise open.
if (!['metronome', 'pad', 'collections'].includes(saved.tab)) Object.assign(settings, { tab: 'metronome', pattern: '' });
const save = () => localStorage.setItem(STORE, JSON.stringify(settings));

let ctx = null;
let metro = null;
let listener = null;
let mic = null;
let run = null; // the practice-pad run in progress, or the one just finished
let frozenAt = null; // the moment Stop froze the picture
let starting = false;
let sampling = false; // playing a sample of the pattern, not listening to the player

// A worker keeps ticking when the tab is in the background; a page timer does not.
const ticker = new Worker(
  URL.createObjectURL(
    new Blob(
      ['let t; onmessage = (e) => { clearInterval(t); if (e.data) t = setInterval(() => postMessage(0), e.data); };'],
      { type: 'text/javascript' },
    ),
  ),
);
ticker.onmessage = () => {
  metro.schedule();
  if (diagnosis) {
    // The metronome forgets old steps; the diagnosis keeps them all.
    const known = diagnosis.steps.at(-1)?.number ?? -Infinity;
    diagnosis.steps.push(...metro.steps.filter((step) => step.number > known).map(({ number, time, dur, sub }) => ({ number, time, dur, sub })));
  }
  announceClicks();
  advance();
};

const audibleNow = () => ctx.currentTime - (ctx.outputLatency || 0);
const beatDur = () => 60 / settings.bpm;

// The exercise that is open, and the collection it is from. Only on the Collections tab.
const collection = () => (settings.tab === 'collections' ? COLLECTIONS.find((c) => c.id === settings.collection) : null) ?? null;
const drilled = () => collection()?.patterns.find((pattern) => pattern.id === settings.pattern) ?? null;

// Whether the microphone measures the playing: in free play and in an exercise.
const listening = () => settings.tab === 'pad' || drilled() !== null;
// The list of exercises has no metronome on screen, so nothing runs there.
const browsing = () => settings.tab === 'collections' && drilled() === null;

// The shape of the bar now:
//   beats, subdivision   the grid of the click and the measuring
//   notes                which steps of the bar are to be played, or null when all are
//   written              the pattern beat by beat, for the notation
// A pattern brings its own shape. In a collection with "Notes per click" the same
// notes are spread over more beats when fewer go on a click.
function shape() {
  const pattern = drilled();
  if (!pattern) {
    return { beats: settings.beats, subdivision: settings.subdivision, clickBetween: settings.clickBetween, notes: null, written: null, swap: false };
  }
  const perClick = !collection().paced ? pattern.per : paces(pattern).includes(settings.perClick) ? settings.perClick : 1;
  const written = collection().paced ? regroup(pattern, perClick) : pattern.beats;
  return {
    beats: written.length,
    subdivision: perClick,
    clickBetween: false,
    notes: pattern.slots.map((slot) => (slot.kind === 'note' ? slot : null)),
    written,
    swap: pattern.swap,
  };
}

// How many clicks of count-in come before a practice-pad run: whole bars for a
// short bar, and four clicks for a long one. At least four, so the delay of the
// click can be measured.
const countInBeats = (beats) => (beats < 4 ? 2 * beats : beats <= 7 ? beats : 4);

function say(status, note = '') {
  el('status').textContent = status;
  el('note').textContent = note;
}

function describe(offset) {
  const ms = Math.round(Math.abs(offset) * 1000);
  return ms === 0 ? '0 ms' : `${ms} ms ${offset > 0 ? 'late' : 'early'}`;
}

// The readout of the hit just played: how far off it was, and how loud. Nothing clears it.
function showLast(hit) {
  const loudness = hit ? decibels(hit.level) : null;
  el('lastTiming').textContent = hit ? describe(hit.offset) : '';
  el('lastLoudness').textContent = loudness === null ? '' : `${loudness === 0 ? '0' : `−${-loudness}`} dB`;
  el('last').className = hit ? (hit.onBeat ? 'good' : 'off') : '';
}

function showSummary() {
  const { count, onBeat, average } = summarize(run.hits);
  el('status').textContent =
    count === 0 ? 'Play along with the click.' : `Average ${describe(average)} · ${onBeat} of ${count} on the beat`;
}

async function openMic() {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });
  if (!listener) {
    await ctx.audioWorklet.addModule('src/listener.js');
    listener = new AudioWorkletNode(ctx, 'pad-listener');
    listener.port.onmessage = (event) => heard(event.data);
    // The listener makes no sound, but a node is only run while it leads to the output.
    const silent = ctx.createGain();
    silent.gain.value = 0;
    listener.connect(silent);
    silent.connect(ctx.destination);
  }
  listener.port.postMessage({ thresholds: thresholdsFor(null), record: DIAGNOSE });
  mic = { stream, source: ctx.createMediaStreamSource(stream) };
  mic.source.connect(listener);
}

function closeMic() {
  mic?.source.disconnect();
  mic?.stream.getTracks().forEach((track) => track.stop());
  mic = null;
}

// Starts the click. With `sample` it also plays the pattern, so one can hear how
// it should sound at this tempo; the microphone stays off.
async function start(sample = false) {
  if (starting) return;
  starting = true;
  el('start').disabled = true;
  el('listen').disabled = true;
  try {
    ctx ??= new AudioContext({ latencyHint: 'interactive' });
    await ctx.resume();
    metro ??= new Metronome(ctx);
    const bar = shape();
    Object.assign(metro, {
      bpm: settings.bpm,
      beats: bar.beats,
      subdivision: bar.subdivision,
      clickBetween: bar.clickBetween,
      notes: bar.notes,
      playNotes: sample,
    });
    sampling = sample;
    run = null;
    frozenAt = null;
    showLast(null);
    say('');

    let lead = 0.1;
    let leadBeats = 0;
    if (sample) {
      leadBeats = Math.min(bar.beats, 4);
      say(`The pattern starts after ${leadBeats} clicks.`);
    } else if (listening()) {
      await openMic();
      lead = SETTLE_S;
      leadBeats = countInBeats(bar.beats);
      run = {
        announced: -Infinity, // number of the last step whose click the listener was told about
        from: ctx.currentTime + lead,
        playFrom: null, // set when the count-in ends
        delay: null,
        clicksHeard: [],
        levels: [],
        waiting: [],
        hits: [],
      };
      say('Count-in: stay quiet while the click is measured.', DIAGNOSE ? 'Diagnosis mode: this run is being recorded.' : '');
      if (DIAGNOSE) diagnosis = { tape: [], seconds: 0, steps: [], heard: [], thresholds: [] };
    }
    metro.start(ctx.currentTime + lead, leadBeats);
    metro.schedule();
    ticker.postMessage(25);
    el(sample ? 'listen' : 'start').textContent = 'Stop';
    requestAnimationFrame(frame);
  } catch (error) {
    closeMic();
    say(
      listening() && !sample ? 'The microphone could not be opened. Allow it for this page and press Start again.' : 'The sound could not be started.',
      String(error?.message ?? error),
    );
  } finally {
    starting = false;
    el('start').disabled = false;
    el('listen').disabled = false;
  }
}

function stop() {
  if (!metro?.running) return;
  frozenAt = audibleNow();
  metro.stop();
  ticker.postMessage(0);
  closeMic();
  el('start').textContent = 'Start';
  el('listen').textContent = 'Listen';
  if (sampling) {
    sampling = false;
    frozenAt = null;
    say(PAD_HINT);
  } else if (run && run.playFrom === null) {
    run = null; // stopped during the count-in
    say(PAD_HINT);
  }
  if (diagnosis) saveDiagnosis();
  draw();
}

// Ends the count-in once the first bar of playing has begun: works out the delay
// of the click and how loud a hit must be, then scores the hits that came early.
function advance() {
  if (!run || run.playFrom !== null || !metro.running) return;
  const first = metro.steps.find((step) => step.number === 0);
  if (!first || ctx.currentTime < first.time) return;

  const clicks = metro.steps.filter((step) => step.number < 0 && step.sub === 0).map((step) => step.time);
  const measured = measureDelay(clicks, run.clicksHeard);
  if (measured === null && settings.delay === null) {
    stop();
    say('The click was not heard.', 'Turn the volume up, or hold one headphone to the microphone during the count-in.');
    return;
  }
  run.delay = measured ?? settings.delay;
  run.playFrom = first.time;
  if (measured !== null) {
    settings.delay = measured;
    save();
  }

  // The click leaks a little into the band where hits are found. A hit must be
  // clearly louder than anything heard while nobody was playing.
  const quietUntil = first.time - first.dur * metro.subdivision * 0.5;
  const quiet = run.levels.filter((l) => l.time >= run.from - 0.2 && l.time <= quietUntil);
  const highs = quiet.map((l) => l.high).sort((a, b) => a - b);
  const leak = {
    low: Math.max(0, ...quiet.map((l) => l.low)),
    high: Math.max(0, ...highs),
    highQuiet: highs[Math.floor(highs.length / 2)] ?? 0, // most moments of the count-in hold no click: the room
  };
  const thresholds = thresholdsFor(leak);
  listener.port.postMessage({ thresholds });
  announceClicks();
  diagnosis?.thresholds.push({ from: ctx.currentTime, thresholds, leak, delay: run.delay, measured: measured !== null });

  const ms = Math.round(run.delay * 1000);
  showSummary();
  el('note').textContent =
    measured !== null
      ? `Sound delay measured: ${ms} ms.`
      : `The click was not heard, so the last measured delay of ${ms} ms is used.`;
  console.info('practice-pad', { delay: run.delay, measured: measured !== null, leak, thresholds });

  for (const early of run.waiting) score(early);
  run.waiting = [];
}

// Tells the listener when the coming clicks will reach the microphone, so that it
// guards its high band around them and listens at full sensitivity in between.
// The horizon is the next click not scheduled yet: none can arrive before it.
function announceClicks() {
  if (!run || run.delay === null || !metro.running) return;
  const frame = (time) => Math.round((time + run.delay) * ctx.sampleRate);
  const fresh = metro.steps.filter((step) => step.number > run.announced && metro.sounds(step));
  run.announced = metro.steps.at(-1)?.number ?? run.announced;
  listener.port.postMessage({ expect: { clicks: fresh.map((step) => frame(step.time)), horizon: frame(metro.next.time) } });
}

function heard(sound) {
  if (sound.type === 'audio') {
    if (diagnosis && diagnosis.seconds < LONGEST_TAPE_S) {
      diagnosis.tape.push(sound);
      diagnosis.seconds += sound.samples.length / ctx.sampleRate;
    }
    return;
  }
  if (diagnosis && sound.type !== 'level') diagnosis.heard.push(sound);
  if (!run || !metro.running) return;
  advance();
  if (!run) return;
  if (sound.type === 'level') {
    if (run.playFrom === null) run.levels.push(sound);
    else if (sound.clipped >= OVERLOADED && !run.overloaded) {
      // Clipping blurs both the moment and the loudness of a hit; say so once.
      run.overloaded = true;
      el('note').textContent += ' The microphone is overloaded: move it further away or play softer for exact results.';
    }
  } else if (sound.type === 'click') {
    if (run.playFrom === null) run.clicksHeard.push(sound.time);
  } else if (run.playFrom === null) {
    run.waiting.push(sound);
  } else {
    score(sound);
  }
}

// Writes the recording of a run to a file: the sound as 16-bit samples in base64,
// with the clock position of its first sample, and the page's side of the story.
function saveDiagnosis() {
  const { tape, steps, heard: sounds, thresholds } = diagnosis;
  diagnosis = null;
  if (tape.length === 0) return;
  const bytes = new Uint8Array(tape.reduce((sum, piece) => sum + piece.samples.length, 0) * 2);
  const view = new DataView(bytes.buffer);
  let at = 0;
  for (const piece of tape) {
    for (const sample of piece.samples) {
      view.setInt16(at, Math.max(-1, Math.min(1, sample)) * 32767, true);
      at += 2;
    }
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const bar = shape();
  const report = {
    version: 2, // 2: the detector with a low and a high band

    browser: navigator.userAgent,
    sampleRate: ctx.sampleRate,
    firstFrame: tape[0].frame, // the sound starts at firstFrame / sampleRate on the clock of the steps
    pieces: tape.map((piece) => [piece.frame, piece.samples.length]),
    bpm: settings.bpm,
    exercise: drilled()?.id ?? null,
    beats: bar.beats,
    subdivision: bar.subdivision,
    notes: bar.notes ? bar.notes.flatMap((note, i) => (note ? [i] : [])) : null,
    steps,
    thresholds,
    heard: sounds,
    hits: run?.hits ?? [],
    audio: btoa(binary),
  };
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(report)], { type: 'application/json' }));
  link.download = `practice-pad-diagnosis-${new Date().toISOString().slice(0, 19).replaceAll(':', '-')}.json`;
  link.click();
  el('note').textContent = 'Diagnosis saved to the Downloads folder.';
}

function score(sound) {
  const time = sound.time - run.delay; // the moment of the hit, on the clock the clicks are scheduled on
  const around = metro.notesAround(time);
  if (!around) return;
  const { offset, onBeat, target } = judge(around, time);
  if (target.bar < 0) return; // still the count-in
  // A hit is drawn in the bar of the note it was aimed at. One that comes just
  // before the bar line is early for the first note of the next bar, so it is
  // shown there, a little to the left of the first tick.
  const hit = { bar: target.bar, at: (target.index + offset / around.dur) / metro.stepsPerBar, offset, onBeat, level: sound.level };
  run.hits.push(hit);
  showLast(hit);
  showSummary();
}

function draw() {
  const now = frozenAt ?? (metro?.running ? audibleNow() : null);
  const bar = shape();
  const barDur = bar.beats * beatDur();
  const place = now !== null ? metro.position(now) : null;
  // A pattern that swaps hands leads with the other hand on every second pass.
  const pass = place ? place.bar : 0;
  const swapped = bar.swap && pass > 0 && pass % 2 === 1;
  drawNotation(el('notation'), { beats: swapped ? otherHand(bar.written) : bar.written });
  drawScale(el('scale'), {
    beats: bar.beats,
    subdivision: bar.subdivision,
    notes: bar.notes,
    tolerance: listening() ? ON_BEAT_S / barDur : 0,
    playhead: place && metro.running ? place.at : null,
    // Only the hits of the bar being played; after Stop, those of the last bar.
    hits: run && place ? run.hits.filter((hit) => hit.bar === place.bar) : [],
  });
}

function frame() {
  draw();
  if (metro.running) requestAnimationFrame(frame);
}

// A row of buttons to choose one of `items`; `chosen` is the one shown as pressed.
function showChoices(row, items, chosen, choose) {
  row.replaceChildren(
    ...items.map((item) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = item.name;
      button.setAttribute('aria-pressed', String(item === chosen));
      button.addEventListener('click', () => choose(item));
      return button;
    }),
  );
}

// The Collections tab: every collection as a list of its exercises. Choosing one
// opens it, at the slowest pace where the collection offers paces.
function showLibrary() {
  el('library').replaceChildren(
    ...COLLECTIONS.map((from) => {
      const section = document.createElement('section');
      const heading = document.createElement('h2');
      const count = document.createElement('span');
      heading.textContent = from.name;
      count.textContent = `${from.patterns.length} exercises`;
      heading.append(count);
      const rows = from.patterns.map((pattern) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.textContent = pattern.name;
        row.addEventListener('click', () => reshape({ collection: from.id, pattern: pattern.id, perClick: 1 }));
        return row;
      });
      section.append(heading, ...rows);
      return section;
    }),
  );
}

function showTempo() {
  el('bpm').value = settings.bpm;
  el('bpmOut').textContent = settings.bpm;
}

function showSettings() {
  showTempo();
  el('beats').value = settings.beats;
  el('subdivision').value = settings.subdivision;
  el('clickBetween').checked = settings.clickBetween;
  el('clickBetween').disabled = settings.subdivision === 1;

  const pattern = drilled();
  el('exerciseName').textContent = pattern ? `${collection().name} · ${pattern.name}` : '';
  const steps = pattern && collection().paced ? paces(pattern).map((n) => ({ name: n })) : [];
  showChoices(el('paces'), steps, steps.find((step) => step.name === shape().subdivision), (step) => reshape({ perClick: step.name }));

  for (const [tab, button] of [['metronome', 'modeMetronome'], ['pad', 'modePad'], ['collections', 'modeCollections']]) {
    el(button).setAttribute('aria-pressed', String(settings.tab === tab));
    document.body.classList.toggle(`tab-${tab}`, settings.tab === tab);
  }
  document.body.classList.toggle('exercise', pattern !== null);
  document.body.classList.toggle('paced', steps.length > 0);
}

function setTempo(bpm) {
  settings.bpm = Math.min(240, Math.max(40, Math.round(bpm)));
  if (metro) metro.bpm = settings.bpm;
  save();
  showTempo();
  if (!metro?.running) draw();
}

// Beats, subdivision, tab and exercise change the shape of the bar, so the click starts again.
function reshape(change) {
  Object.assign(settings, change);
  save();
  showSettings();
  const wasRunning = metro?.running;
  const wasSampling = sampling;
  stop();
  if (wasRunning && !browsing() && (!wasSampling || shape().notes)) {
    start(wasSampling);
  } else {
    run = null;
    frozenAt = null;
    showLast(null);
    say(listening() ? PAD_HINT : '');
    draw();
  }
}

el('bpm').addEventListener('input', (event) => setTempo(Number(event.target.value)));
el('slower').addEventListener('click', () => setTempo(settings.bpm - 1));
el('faster').addEventListener('click', () => setTempo(settings.bpm + 1));
el('beats').addEventListener('change', (event) => reshape({ beats: Number(event.target.value) }));
el('subdivision').addEventListener('change', (event) => reshape({ subdivision: Number(event.target.value) }));
el('clickBetween').addEventListener('change', (event) => {
  settings.clickBetween = event.target.checked;
  if (metro) metro.clickBetween = settings.clickBetween;
  save();
});
el('modeMetronome').addEventListener('click', () => reshape({ tab: 'metronome' }));
el('modePad').addEventListener('click', () => reshape({ tab: 'pad' }));
el('modeCollections').addEventListener('click', () => reshape({ tab: 'collections' }));
el('back').addEventListener('click', () => reshape({ pattern: '' }));
el('start').addEventListener('click', () => {
  const wasPractising = metro?.running && !sampling;
  stop();
  if (!wasPractising) start();
});
el('listen').addEventListener('click', () => {
  const wasSampling = metro?.running && sampling;
  stop();
  if (!wasSampling) start(true);
});
window.addEventListener('resize', draw);
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', draw);

showLibrary();
showSettings();
say(listening() ? PAD_HINT : '');
draw();
