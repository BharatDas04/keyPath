// Live microphone note recognition.
// Polyphonic estimate per frame: iteratively pick the most salient pitch, then remove its
// harmonics from the spectrum, until what's left is below the noise floor.
// Emits {notes: Map(midi -> strength), onsets: Set(midi), level} about 40 times a second.

import { midiToHz } from './dsp.js';

const LO = 33, HI = 96; // A1..C7
const HARM = 6;

// floor: absolute magnitude below which nothing counts (from the adaptive noise estimate).
export function detectNotes(mag, sampleRate, n, floor, maxNotes = 6) {
  const binHz = sampleRate / n;
  const N = mag.length;
  const work = Float32Array.from(mag);
  // local baseline: moving average over +-20 bins, so peaks must stand out from their neighbourhood
  const pre = new Float64Array(N + 1);
  const rebase = () => { for (let i = 0; i < N; i++) pre[i + 1] = pre[i] + work[i]; };
  rebase();
  const base = (k) => { const a = Math.max(0, k - 20), b = Math.min(N, k + 21); return (pre[b] - pre[a]) / (b - a); };
  const isPeak = (k) => work[k] >= work[k - 1] && work[k] >= work[k + 1] && work[k] >= work[k - 2] && work[k] >= work[k + 2];
  // returns {s, f0ok}: weighted sum of prominent partial peaks
  const sal = (m) => {
    const f0 = midiToHz(m);
    let s = 0, w = 1, hits = 0, f0ok = false;
    for (let h = 1; h <= HARM; h++) {
      const b = (f0 * h) / binHz;
      if (b >= N - 3) break;
      const tol = Math.max(1, Math.round(b * 0.012));
      let p = 0, pk = -1;
      for (let k = Math.max(2, Math.round(b) - tol); k <= Math.round(b) + tol; k++) if (work[k] > p) { p = work[k]; pk = k; }
      const good = pk > 0 && isPeak(pk) && p > floor && p > 2.2 * base(pk);
      if (good) { hits++; s += w * p; if (h === 1 || (h === 2 && m < 40)) f0ok = true; }
      w *= 0.75;
    }
    return hits >= 2 && f0ok ? s : 0;
  };
  const found = new Map();
  let first = 0;
  for (let it = 0; it < maxNotes; it++) {
    let best = -1, bestS = 0;
    for (let m = LO; m <= HI; m++) {
      if (found.has(m)) continue;
      const s = sal(m);
      if (s > bestS) { bestS = s; best = m; }
    }
    if (best < 0) break;
    if (it === 0) first = bestS;
    if (bestS < first * 0.12) break;
    found.set(best, bestS);
    // subtract the chosen note's harmonics, using spectral smoothness: its own contribution to
    // partial h is at most about the mean of partials h-1 and h+1. Anything above that likely
    // belongs to another note (e.g. an octave above).
    const f0 = midiToHz(best);
    const parts = [];
    for (let h = 1; h <= 14; h++) {
      const b = (f0 * h) / binHz;
      if (b >= N - 6) break;
      const k0 = Math.round(b), tol = Math.max(1, Math.round(b * 0.025) + 1);
      let p = 0; for (let k = Math.max(1, k0 - 2); k <= k0 + 2; k++) if (work[k] > p) p = work[k];
      parts.push({ k0, tol, p });
    }
    parts.forEach((pt, i) => {
      const nb = i === 0 ? (parts[1]?.p ?? pt.p) : i === parts.length - 1 ? parts[i - 1].p : (parts[i - 1].p + parts[i + 1].p) / 2;
      const own = Math.min(pt.p, nb * 1.1);
      const f = pt.p > 0 ? Math.max(0.05, 1 - own / pt.p) : 0.05;
      for (let k = Math.max(1, pt.k0 - pt.tol); k <= pt.k0 + pt.tol; k++) work[k] *= f;
    });
    rebase();
  }
  return found;
}

export class Listener {
  constructor() {
    this.ctx = null; this.analyser = null; this.stream = null; this.timer = null;
    this.handlers = new Set();
    this.floor = 1e-4;
  }
  on(fn) { this.handlers.add(fn); return () => this.handlers.delete(fn); }

  async start(ctx) {
    this.ctx = ctx;
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    const src = ctx.createMediaStreamSource(this.stream);
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 8192;
    this.analyser.smoothingTimeConstant = 0;
    src.connect(this.analyser);
    this.db = new Float32Array(this.analyser.frequencyBinCount);
    this.mag = new Float32Array(this.analyser.frequencyBinCount);
    this.noise = 0; this.frames = 0;
    this.timer = setInterval(() => this.tick(), 25);
  }

  stop() {
    clearInterval(this.timer); this.timer = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
  }

  get running() { return !!this.timer; }

  tick() {
    this.analyser.getFloatFrequencyData(this.db);
    let sum = 0;
    for (let i = 0; i < this.db.length; i++) {
      const v = Number.isFinite(this.db[i]) ? Math.pow(10, this.db[i] / 20) : 0;
      this.mag[i] = v; sum += v;
    }
    const level = sum / this.db.length;
    // room noise estimate: tracks the quietest recent level, drifting up slowly (~3 dB per 10 s)
    // so it recovers if the room gets louder. Digital silence (0) is ignored.
    if (level > 0) {
      this.frames = (this.frames || 0) + 1;
      this.noise = this.noise ? Math.min(this.noise * 1.0009, Math.max(level, this.noise * 0.5)) : level;
      if (this.frames < 20) this.noise = Math.min(this.noise, level);
    }
    const quiet = this.noise || level;
    this.floor = Math.max(3e-5, quiet * 6);
    // gate: nothing is played if the frame is barely louder than the room
    const notes = !this.frames || this.frames < 8 || level < quiet * 1.8 ? new Map() : detectNotes(this.mag, this.ctx.sampleRate, this.analyser.fftSize, this.floor);
    this.emitFrame(notes, level);
  }

  // shared with tests / on-screen keyboard
  emitFrame(notes, level = 0) {
    // onset = note appears after being absent for a few frames (hysteresis against flicker),
    // or its strength jumps well above its recent minimum (a re-struck key).
    this.state ||= new Map(); // midi -> {absent, age, peak, dip}
    const onsets = new Set();
    for (const [m, s] of notes) {
      let st = this.state.get(m);
      if (!st || st.absent >= 3) {
        onsets.add(m);
        st = { absent: 0, age: 0, peak: s, dip: s };
      } else {
        st.absent = 0; st.age++;
        if (s > st.peak) { st.peak = s; st.dip = s; } else st.dip = Math.min(st.dip, s);
        // re-struck key: the note had decayed noticeably and now jumps back up
        if (st.age >= 4 && st.dip < 0.7 * st.peak && s > 2 * st.dip) {
          onsets.add(m);
          st = { absent: 0, age: 0, peak: s, dip: s };
        }
      }
      this.state.set(m, st);
    }
    for (const [m, st] of this.state) {
      if (notes.has(m)) continue;
      st.absent++;
      if (st.absent > 20) this.state.delete(m);
    }
    for (const fn of this.handlers) fn({ notes, onsets, level });
  }
}
