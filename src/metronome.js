// Plays the click and lays out the grid that hits are measured against.
//
// A "step" is one point of the grid: a beat, or a subdivision between two beats.
// Beats always click. Subdivisions click only when `clickBetween` is on; otherwise
// they are silent points of the grid. Times are in the audio clock of the context,
// in seconds.
//
// Hits are measured against "notes": the steps one is meant to play. Without a
// pattern every step is a note. With a pattern, `notes` has one entry per step of
// the bar, and only the steps with an entry are notes. With `playNotes` on, the
// notes of the pattern are sounded as stick strokes: a sample of how it should sound.
//
// Bar 0 is the first bar that is played. A lead-in of some beats may come before
// it, as the count-in: its steps are in bars below zero, and there only the beats
// click. A lead-in shorter than a bar is the end of bar -1.

const AHEAD_S = 0.12; // how far ahead clicks are handed to the audio clock
const REMEMBERED = 400;

// All clicks are pitched at 2500 Hz and up so the listener can tell them from stick hits.
const SOUNDS = {
  accent: { freq: 3333, gain: 0.9 },
  beat: { freq: 2500, gain: 0.7 },
  between: { freq: 2500, gain: 0.25 },
};

export class Metronome {
  constructor(ctx) {
    this.ctx = ctx;
    this.bpm = 100;
    this.beats = 4;
    this.subdivision = 1;
    this.clickBetween = false; // whether the subdivisions click too
    this.notes = null; // the pattern being drilled, or null when every step is a note
    this.playNotes = false; // whether the notes of the pattern are sounded too
    this.noise = null;
    this.first = 0; // number of the first step: below zero when there is a lead-in
    this.steps = []; // grid points scheduled so far, oldest first
    this.next = null;
    this.out = null;
  }

  get running() {
    return this.next !== null;
  }

  get stepsPerBar() {
    return this.beats * this.subdivision;
  }

  // Starts at `time` with `leadBeats` beats of count-in before bar 0.
  start(time, leadBeats = 0) {
    this.stop();
    this.steps = [];
    this.first = leadBeats > 0 ? -leadBeats * this.subdivision : 0;
    this.next = { time, number: this.first };
    this.out = this.ctx.createGain();
    this.out.connect(this.ctx.destination);
  }

  stop() {
    this.next = null;
    this.out?.disconnect(); // silences clicks already handed to the audio clock
    this.out = null;
  }

  // Schedules the steps that are due soon. Call it many times a second while running.
  schedule() {
    if (!this.next) return;
    const now = this.ctx.currentTime;
    if (this.next.time < now - 0.05) this.next.time = now + 0.05; // the timer stalled: carry on from now
    while (this.next.time < now + AHEAD_S) {
      const { time, number } = this.next;
      const index = this.indexOf(number);
      const step = {
        number,
        time,
        dur: 60 / this.bpm / this.subdivision,
        bar: Math.floor(number / this.stepsPerBar),
        index,
        beat: Math.floor(index / this.subdivision),
        sub: index % this.subdivision,
      };
      this.steps.push(step);
      const leadIn = number < 0;
      if (this.sounds(step)) this.click(step);
      const note = this.notes?.[index];
      if (this.playNotes && note && !leadIn) this.tap(step, note);
      this.next = { time: time + step.dur, number: number + 1 };
    }
    if (this.steps.length > REMEMBERED) this.steps.splice(0, this.steps.length - REMEMBERED);
  }

  // Whether the step clicks: every beat, and the subdivisions when asked, but not in the lead-in.
  sounds(step) {
    return step.sub === 0 || (this.clickBetween && step.number >= 0);
  }

  // Where in its bar the step with this number falls; numbers below zero are the lead-in.
  indexOf(number) {
    const size = this.stepsPerBar;
    return ((number % size) + size) % size;
  }

  click(step) {
    const { freq, gain } = SOUNDS[step.sub ? 'between' : step.beat === 0 ? 'accent' : 'beat'];
    const tone = this.ctx.createOscillator();
    const shape = this.ctx.createGain();
    tone.frequency.value = freq;
    shape.gain.setValueAtTime(0, step.time);
    shape.gain.linearRampToValueAtTime(gain, step.time + 0.002);
    shape.gain.exponentialRampToValueAtTime(0.001, step.time + 0.05);
    tone.connect(shape);
    shape.connect(this.out);
    tone.start(step.time);
    tone.stop(step.time + 0.06);
  }

  // Sounds one stroke of the pattern: a short burst of noise for the stick on a
  // low thump for the pad. An accented stroke is louder.
  tap(step, note) {
    const ctx = this.ctx;
    if (!this.noise) {
      this.noise = ctx.createBuffer(1, Math.round(ctx.sampleRate * 0.1), ctx.sampleRate);
      const samples = this.noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    const loud = note.accent ? 1 : 0.4;

    const stick = ctx.createBufferSource();
    const colour = ctx.createBiquadFilter();
    const stickShape = ctx.createGain();
    stick.buffer = this.noise;
    colour.type = 'bandpass';
    colour.frequency.value = 1400;
    colour.Q.value = 0.7;
    stickShape.gain.setValueAtTime(loud, step.time);
    stickShape.gain.exponentialRampToValueAtTime(0.001, step.time + 0.06);
    stick.connect(colour);
    colour.connect(stickShape);
    stickShape.connect(this.out);
    stick.start(step.time);
    stick.stop(step.time + 0.07);

    const pad = ctx.createOscillator();
    const padShape = ctx.createGain();
    pad.type = 'triangle';
    pad.frequency.value = 240;
    padShape.gain.setValueAtTime(0.8 * loud, step.time);
    padShape.gain.exponentialRampToValueAtTime(0.001, step.time + 0.05);
    pad.connect(padShape);
    padShape.connect(this.out);
    pad.start(step.time);
    pad.stop(step.time + 0.06);
  }

  // The last step at or before `time`; the first step if `time` is before all of them.
  stepAt(time) {
    for (let i = this.steps.length - 1; i >= 0; i--) {
      if (this.steps[i].time <= time) return this.steps[i];
    }
    return this.steps[0] ?? null;
  }

  // The notes just before and just after `time`, each as {time, bar, index}, and
  // the length of a step there. `before` is null ahead of the very first note. A
  // note that is not scheduled yet is placed by the tempo of the step at `time`.
  notesAround(time) {
    if (this.steps.length === 0) return null;
    let i = this.steps.length - 1;
    while (i > 0 && this.steps[i].time > time) i--;
    const here = this.steps[i];
    const ahead = time < here.time; // before everything scheduled so far
    const size = this.stepsPerBar;
    const isNote = (number) => !this.notes || Boolean(this.notes[this.indexOf(number)]);
    const place = (number) => ({
      time: this.steps[i + number - here.number]?.time ?? here.time + (number - here.number) * here.dur,
      bar: Math.floor(number / size),
      index: this.indexOf(number),
    });
    let before = ahead ? this.first - 1 : here.number;
    while (before >= this.first && !isNote(before)) before--;
    let after = ahead ? here.number : here.number + 1;
    for (let tries = 0; tries < size && !isNote(after); tries++) after++;
    return { before: before >= this.first ? place(before) : null, after: place(after), dur: here.dur };
  }

  // Where `time` falls: which bar, and how far through it from 0 to 1.
  position(time) {
    const step = this.stepAt(time);
    if (!step || time < step.time) return null;
    const through = Math.min((time - step.time) / step.dur, 1);
    return { bar: step.bar, at: (step.index + through) / this.stepsPerBar };
  }
}
