// Play-along logic. Feed it mic/keyboard frames; it decides when you've played the right
// notes, flags wrong ones, and stops the score until you get it right.
import { steps as buildSteps } from './arrange.js';

export class Practice {
  constructor(arrangement, { hands = 'R', mode = 'wait', bpm = 90, speed = 1, lenientOctave = true, ignore = () => new Map() } = {}) {
    this.arr = arrangement;
    this.hands = hands; this.mode = mode; this.bpm = bpm; this.speed = speed;
    this.lenientOctave = lenientOctave;
    this.ignore = ignore; // () => Map of midi notes our own synth is sounding
    this.steps = buildSteps(arrangement, hands);
    this.listeners = {};
    this.reset(0);
  }
  on(evt, fn) { (this.listeners[evt] ||= []).push(fn); return this; }
  emit(evt, ...a) { (this.listeners[evt] || []).forEach((f) => f(...a)); }

  reset(fromBeat = 0) {
    this.idx = Math.max(0, this.steps.findIndex((s) => s.start >= fromBeat - 1e-6));
    if (this.idx < 0) this.idx = 0;
    this.cursor = this.steps[this.idx]?.start ?? 0;
    this.state = 'ready';
    this.lastOnset = new Map();
    this.armedAt = -Infinity;
    this.mistakes = 0; this.hits = 0;
    this.lastTick = null;
    this.startedAt = null;
  }

  get step() { return this.steps[this.idx]; }

  start(now) {
    if (!this.steps.length) return;
    this.state = this.mode === 'tempo' ? 'running' : 'waiting';
    // tempo mode: one bar of count-in before the current note
    if (this.mode === 'tempo') this.cursor = this.step.start - (this.arr.beatsPerBar || 4);
    this.armedAt = now - 200;
    this.lastTick = now;
    this.startedAt ??= now;
    this.emit('step', this.idx, this.step);
  }
  pause() { this.state = 'paused'; }

  // allowed notes that should never count as "wrong" right now
  allowed() {
    const set = new Set();
    const add = (m) => { set.add(m); set.add(m + 12); set.add(m - 12); set.add(m + 19); set.add(m + 24); };
    for (let k = Math.max(0, this.idx - 2); k <= Math.min(this.steps.length - 1, this.idx + 1); k++) this.steps[k].midi.forEach(add);
    // notes from the hand we are not checking, and notes still held from earlier
    for (const n of this.arr.notes) {
      const cur = this.cursor;
      if (n.start <= cur + 0.5 && n.start + n.dur >= cur - 1) n.midi.forEach(add);
    }
    for (const m of this.ignore().keys()) add(m);
    return set;
  }

  matched(e, now) {
    const cands = this.lenientOctave ? [e, e - 12, e + 12] : [e];
    return cands.some((m) => (this.lastOnset.get(m) ?? -Infinity) >= this.armedAt && (this.present?.get(m) || 0) >= 2);
  }

  frame({ notes, onsets, instant = false }, now) {
    if (this.state === 'ready' || this.state === 'paused' || this.state === 'done') return;
    const ign = this.ignore();
    for (const m of onsets) if (instant || !ign.has(m)) this.lastOnset.set(m, now);
    // how many consecutive frames each note has been sounding (attack transients flicker)
    this.present ||= new Map();
    for (const m of [...this.present.keys()]) if (!notes.has(m)) this.present.delete(m);
    for (const m of notes.keys()) this.present.set(m, instant ? 99 : (this.present.get(m) || 0) + 1);
    const step = this.step;
    if (!step) return;

    // early hits in tempo mode: only within half a beat before the note
    const inWindow = this.mode !== 'tempo' || this.state === 'waiting' || this.cursor >= step.start - 0.6;
    if (inWindow && step.midi.every((e) => this.matched(e, now))) {
      this.hits++;
      this.emit('hit', this.idx, step);
      this.advance(now);
      return;
    }

    // wrong notes: a fresh, strong, steady note that isn't anything we expect
    let max = 0; for (const v of notes.values()) max = Math.max(max, v);
    const allowed = this.allowed();
    for (const [m, strength] of notes) {
      if (allowed.has(m) || (!instant && ign.has(m))) continue;
      if (now - (this.lastOnset.get(m) ?? -Infinity) > 400) continue; // only freshly played notes
      if (this.reported?.has(m) && this.reported.get(m) === this.lastOnset.get(m)) continue; // already flagged
      if (strength < 0.45 * max) continue;
      if (!instant && (this.present.get(m) || 0) < 3) continue; // must ring for ~75 ms
      const nb = Math.max(notes.get(m - 1) || 0, notes.get(m + 1) || 0);
      if (!instant && nb > 1.5 * strength) continue; // spectral leakage from a louder neighbour
      (this.reported ||= new Map()).set(m, this.lastOnset.get(m));
      this.mistakes++;
      this.emit('wrong', m, step);
      if (this.mode === 'tempo') this.wait(now);
      break;
    }
  }

  advance(now) {
    this.idx++;
    this.armedAt = now + 1; // the next note needs a fresh key press
    if (this.idx >= this.steps.length) {
      this.state = 'done';
      this.emit('done', { hits: this.hits, mistakes: this.mistakes, seconds: (now - this.startedAt) / 1000 });
      return;
    }
    if (this.mode === 'tempo') {
      if (this.state === 'waiting') { this.state = 'running'; this.cursor = Math.max(this.cursor, this.steps[this.idx - 1].start); }
    } else {
      this.cursor = this.step.start;
    }
    this.emit('step', this.idx, this.step);
  }

  wait(now) {
    if (this.state === 'waiting') return;
    this.state = 'waiting';
    this.cursor = this.step.start;
    this.armedAt = now - 100;
    this.emit('waiting', this.idx, this.step);
  }

  // tempo mode clock
  tick(now) {
    const dt = this.lastTick == null ? 0 : (now - this.lastTick) / 1000;
    this.lastTick = now;
    if (this.mode !== 'tempo' || this.state !== 'running') return;
    this.cursor += dt * (this.bpm / 60) * this.speed;
    const step = this.step;
    if (step && this.cursor > step.start + 0.35) this.wait(now); // missed it: stop here
  }
}
