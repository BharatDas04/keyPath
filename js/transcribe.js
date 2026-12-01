// Audio -> lead sheet (melody + chords + beat grid).
// Pipeline: STFT -> onset envelope -> tempo + beat tracking -> beat-synchronous chroma
// -> chord recognition (Viterbi over half-bars) -> melody pitch tracking (harmonic salience
// + Viterbi) -> note segmentation -> quantisation to the beat grid.
//
// Everything here is heuristic signal processing. It works best on songs with a clear
// lead (voice or instrument) and steady tempo. Results are meant as a starting point.

import { stft, salience, midiToHz } from './dsp.js';

export const SR = 22050;

const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function mean(a) { let s = 0; for (const v of a) s += v; return a.length ? s / a.length : 0; }
function median(a) { if (!a.length) return 0; const b = Float64Array.from(a).sort(); return b[b.length >> 1]; }

// ---------- onset envelope ----------
function onsetEnvelope(frames) {
  const env = new Float32Array(frames.length);
  let prev = null;
  for (let f = 0; f < frames.length; f++) {
    const m = frames[f];
    const lim = Math.min(m.length, 900); // ignore > ~4.8 kHz at n=4096/22050
    let flux = 0;
    if (prev) {
      for (let k = 2; k < lim; k++) {
        const d = Math.log1p(100 * m[k]) - Math.log1p(100 * prev[k]);
        if (d > 0) flux += d;
      }
    }
    env[f] = flux;
    prev = m;
  }
  // subtract local mean (~0.5 s) and half-wave rectify, normalise
  const w = 11, out = new Float32Array(env.length);
  for (let i = 0; i < env.length; i++) {
    let s = 0, c = 0;
    for (let j = Math.max(0, i - w); j <= Math.min(env.length - 1, i + w); j++) { s += env[j]; c++; }
    out[i] = Math.max(0, env[i] - s / c);
  }
  let sd = 0; for (const v of out) sd += v * v; sd = Math.sqrt(sd / out.length) || 1;
  for (let i = 0; i < out.length; i++) out[i] /= sd;
  return out;
}

// ---------- tempo + beats (dynamic-programming beat tracker) ----------
function estimatePeriod(env, fps) {
  const minLag = Math.round((fps * 60) / 200), maxLag = Math.round((fps * 60) / 55);
  let best = minLag, bestScore = -Infinity;
  const scores = [];
  for (let lag = minLag; lag <= maxLag; lag++) {
    let s = 0;
    for (let i = lag; i < env.length; i++) s += env[i] * env[i - lag];
    s /= env.length - lag;
    const bpm = (60 * fps) / lag;
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 110) / 0.9, 2));
    scores.push([lag, s * prior]);
    if (s * prior > bestScore) { bestScore = s * prior; best = lag; }
  }
  // refine with parabolic interpolation
  const i = best - minLag;
  if (i > 0 && i < scores.length - 1) {
    const a = scores[i - 1][1], b = scores[i][1], c = scores[i + 1][1];
    const d = (a - c) / (2 * (a - 2 * b + c) || 1);
    if (Math.abs(d) < 1) return best + d;
  }
  return best;
}

function trackBeats(env, period, tightness = 100) {
  const n = env.length;
  const score = new Float32Array(n), back = new Int32Array(n).fill(-1);
  for (let t = 0; t < n; t++) {
    let bestV = 0, bestI = -1;
    const lo = Math.max(0, Math.round(t - 2 * period)), hi = Math.round(t - period / 2);
    for (let tau = lo; tau <= hi; tau++) {
      const r = Math.log((t - tau) / period);
      const v = score[tau] - tightness * r * r;
      if (v > bestV || bestI < 0) { bestV = v; bestI = tau; }
    }
    score[t] = env[t] + (bestI >= 0 ? bestV : 0);
    back[t] = bestI;
  }
  // start backtracking at best score within final period
  let t = n - 1, best = -Infinity;
  for (let i = Math.max(0, Math.floor(n - period)); i < n; i++) if (score[i] > best) { best = score[i]; t = i; }
  const beats = [];
  while (t >= 0) { beats.push(t); t = back[t]; }
  beats.reverse();
  return beats;
}

// ---------- chroma ----------
function chromaFrames(frames, n, sr, midiLo, midiHi) {
  // per-semitone peak magnitude (avoids bias towards high pitches, which span more FFT bins)
  const binHz = sr / n;
  const ranges = [];
  for (let m = midiLo; m <= midiHi; m++) {
    const lo = Math.max(1, Math.round(440 * Math.pow(2, (m - 69.5) / 12) / binHz));
    const hi = Math.min(n / 2 - 1, Math.round(440 * Math.pow(2, (m - 68.5) / 12) / binHz));
    ranges.push([m % 12, lo, Math.max(lo, hi)]);
  }
  return frames.map((mag) => {
    const c = new Float32Array(12);
    for (const [pc, lo, hi] of ranges) {
      let p = 0; for (let k = lo; k <= hi; k++) if (mag[k] > p) p = mag[k];
      c[pc] += p;
    }
    for (let k = 0; k < 12; k++) c[k] = Math.sqrt(c[k]);
    return c;
  });
}

function normalise(v) {
  let s = 0; for (const x of v) s += x * x; s = Math.sqrt(s) || 1;
  return Array.from(v, (x) => x / s);
}

// ---------- chords ----------
const QUALITIES = { maj: [0, 4, 7], min: [0, 3, 7] };
const CHORD_STATES = [];
for (let r = 0; r < 12; r++) for (const q of ['maj', 'min']) CHORD_STATES.push({ root: r, quality: q });

function chordTemplates() {
  return CHORD_STATES.map(({ root, quality }) => {
    const t = new Array(12).fill(0);
    const iv = QUALITIES[quality];
    t[(root + iv[0]) % 12] = 1; t[(root + iv[1]) % 12] = 0.9; t[(root + iv[2]) % 12] = 0.8;
    return normalise(t);
  });
}

function recogniseChords(segChroma, segBass) {
  const T = chordTemplates();
  const S = CHORD_STATES.length;
  const em = segChroma.map((c, i) => {
    const cn = normalise(c), bn = normalise(segBass[i]);
    return T.map((t, s) => {
      let d = 0; for (let k = 0; k < 12; k++) d += cn[k] * t[k];
      d += 0.5 * bn[CHORD_STATES[s].root];
      return 12 * d; // log-likelihood-ish
    });
  });
  const stay = Math.log(0.6), move = Math.log(0.4 / (S - 1));
  let prev = em[0].slice();
  const back = [];
  for (let i = 1; i < em.length; i++) {
    const cur = new Array(S), bk = new Array(S);
    let bestPrev = 0; for (let s = 1; s < S; s++) if (prev[s] > prev[bestPrev]) bestPrev = s;
    for (let s = 0; s < S; s++) {
      const a = prev[s] + stay, b = prev[bestPrev] + move;
      if (a >= b) { cur[s] = a + em[i][s]; bk[s] = s; } else { cur[s] = b + em[i][s]; bk[s] = bestPrev; }
    }
    back.push(bk); prev = cur;
  }
  let s = 0; for (let k = 1; k < S; k++) if (prev[k] > prev[s]) s = k;
  const path = [s];
  for (let i = back.length - 1; i >= 0; i--) { s = back[i][s]; path.push(s); }
  path.reverse();
  return path.map((p) => CHORD_STATES[p]);
}

export function detectKey(chroma) {
  let best = { score: -Infinity };
  for (let r = 0; r < 12; r++) for (const [mode, prof] of [['major', MAJOR_PROFILE], ['minor', MINOR_PROFILE]]) {
    const rot = prof.map((_, i) => prof[(i - r + 12) % 12]);
    const mc = mean(chroma), mp = mean(rot);
    let num = 0, da = 0, db = 0;
    for (let i = 0; i < 12; i++) { const a = chroma[i] - mc, b = rot[i] - mp; num += a * b; da += a * a; db += b * b; }
    const score = num / Math.sqrt(da * db || 1);
    if (score > best.score) best = { score, tonic: r, mode };
  }
  const flatMajors = [5, 10, 3, 8, 1, 6]; // F Bb Eb Ab Db Gb
  const flatMinors = [2, 7, 0, 5, 10, 3]; // d g c f bb eb
  best.flats = best.mode === 'major' ? flatMajors.includes(best.tonic) : flatMinors.includes(best.tonic);
  return best;
}

// ---------- melody ----------
const MEL_LO = 55, MEL_HI = 84; // G3..C6 search range

function trackMelody(frames, n, sr, energyOf) {
  const P = MEL_HI - MEL_LO + 1;
  const sal = frames.map((mag) => {
    const row = new Float32Array(P);
    for (let p = 0; p < P; p++) row[p] = salience(mag, sr, n, MEL_LO + p, 8, 0.8);
    // suppress sub-octave ghosts: a pitch whose octave above is much stronger is likely an artefact
    return row;
  });
  const peaks = sal.map((r) => Math.max(...r));
  const voicedRef = median(peaks.filter((v) => v > 0)) || 1;
  const U = P; // unvoiced state index
  const S = P + 1;
  const emit = (f, s) => {
    const thr = 0.55 * voicedRef;
    if (s === U) return Math.log(0.3);
    const v = sal[f][s] / (peaks[f] || 1);
    const voiced = peaks[f] > thr ? 1 : 0.15;
    return Math.log(1e-3 + v * v * voiced);
  };
  const trans = (a, b) => {
    if (a === b) return 0;
    if (a === U || b === U) return -2.5;
    return -1.2 - 0.15 * Math.abs(a - b);
  };
  let prev = new Float64Array(S);
  for (let s = 0; s < S; s++) prev[s] = emit(0, s);
  const back = [];
  for (let f = 1; f < frames.length; f++) {
    const cur = new Float64Array(S), bk = new Int16Array(S);
    for (let s = 0; s < S; s++) {
      let bv = -Infinity, bi = 0;
      for (let q = 0; q < S; q++) { const v = prev[q] + trans(q, s); if (v > bv) { bv = v; bi = q; } }
      cur[s] = bv + emit(f, s); bk[s] = bi;
    }
    back.push(bk); prev = cur;
  }
  let s = 0; for (let k = 1; k < S; k++) if (prev[k] > prev[s]) s = k;
  const path = new Int16Array(frames.length);
  path[frames.length - 1] = s;
  for (let f = back.length - 1; f >= 0; f--) { s = back[f][s]; path[f] = s; }
  return Array.from(path, (p, f) => (p === U ? null : { midi: MEL_LO + p, strength: sal[f][p] }));
}

function segmentNotes(track, onset, fps) {
  const notes = [];
  const minFrames = Math.max(3, Math.round(0.08 * fps));
  let cur = null;
  const flush = () => { if (cur && cur.end - cur.start >= minFrames) notes.push(cur); cur = null; };
  for (let f = 0; f < track.length; f++) {
    const t = track[f];
    if (!t) { flush(); continue; }
    const newOnset = cur && onset[f] > 2.2 && f - cur.start >= minFrames;
    if (!cur || t.midi !== cur.midi || newOnset) { flush(); cur = { midi: t.midi, start: f, end: f + 1 }; }
    else cur.end = f + 1;
  }
  flush();
  return notes;
}

// ---------- melody from model notes ----------
// notes: polyphonic note events from the Basic Pitch model, in seconds.
// Picks one line through them: the most prominent note in the melody range at each moment,
// ignoring overtone "ghosts" (an octave/twelfth above a louder note) and favouring higher notes slightly.
export function melodyFromNotes(notes, { lo = 52, hi = 90 } = {}) {
  // 1. stitch fragments: the model often splits a held or wobbly (sung) note into pieces
  const byPitch = new Map();
  for (const n of [...notes].sort((a, b) => a.start - b.start)) {
    const list = byPitch.get(n.midi) || [];
    const last = list[list.length - 1];
    // join only onto a short piece: a full-length note followed by the same pitch is a repeated note
    if (last && n.start - (last.start + last.dur) < 0.08 && last.piece < 0.4) {
      last.dur = Math.max(last.dur, n.start + n.dur - last.start);
      last.piece = n.dur;
      last.amp = Math.max(last.amp, n.amp); last.bend = Math.max(last.bend || 0, n.bend || 0);
    } else list.push({ ...n, piece: n.dur });
    byPitch.set(n.midi, list);
  }
  const all = [...byPitch.values()].flat();
  const cands = all.filter((n) => n.midi >= lo && n.midi <= hi && n.dur >= 0.06);
  const overlaps = (a, b) => a.start < b.start + b.dur && b.start < a.start + a.dur;
  // 2. score: loud, long, and "sung" (pitch wobble/vibrato: piano and drums don't bend) win;
  //    overtone ghosts of a louder lower note are dropped; a slight preference for higher notes
  const ghost = (c) => (c.bend || 0) < 0.2 && all.some((o) => o !== c && [12, 19, 24].includes(c.midi - o.midi) && o.amp >= c.amp && overlaps(c, o) && Math.abs(c.start - o.start) < 0.05);
  const scored = cands.filter((c) => !ghost(c))
    .map((c) => ({ ...c, score: c.amp * Math.pow(Math.min(c.dur, 2), 0.5) * (1 + 3 * Math.min(c.bend || 0, 1)) + 0.004 * (c.midi - lo) }));
  if (!scored.length) return [];
  const end = Math.max(...scored.map((n) => n.start + n.dur));
  const step = 0.02, F = Math.ceil(end / step) + 1;
  const pick = new Array(F).fill(null);
  const best = new Float32Array(F);
  for (const n of scored) {
    for (let f = Math.floor(n.start / step); f < Math.ceil((n.start + n.dur) / step) && f < F; f++) {
      if (n.score > best[f]) { best[f] = n.score; pick[f] = n; }
    }
  }
  // merge runs of the same note into segments
  const segs = [];
  let cur = null;
  for (let f = 0; f < F; f++) {
    const n = pick[f];
    if (cur && n === cur.note) { cur.t1 = (f + 1) * step; continue; }
    if (cur) segs.push(cur);
    cur = n ? { note: n, midi: n.midi, t0: Math.max(n.start, f * step), t1: (f + 1) * step } : null;
  }
  if (cur) segs.push(cur);
  // a note that only peeks through for a moment is noise
  return segs.filter((g) => g.t1 - g.t0 >= 0.08).map((g) => ({ midi: g.midi, t0: g.t0, t1: g.t1 }));
}

// ---------- main ----------
// samples: Float32Array mono at SR. Returns a song "lead sheet".
// notes (optional): note events from the Basic Pitch model; when given they drive the melody.
export function transcribe(samples, { onProgress = () => {}, notes = null } = {}) {
  const sr = SR;
  const nA = 8192, hopA = 1024; // chroma / bass
  const nB = 4096, hopB = 512; // onsets / melody
  const fps = sr / hopB;

  onProgress(0.02, 'Analysing rhythm');
  const framesB = stft(samples, nB, hopB, (p) => onProgress(0.02 + 0.25 * p, 'Analysing rhythm'));
  const onset = onsetEnvelope(framesB);
  const period = estimatePeriod(onset, fps);
  const beatFrames = trackBeats(onset, period);
  // extend the grid back to the start of the audio (the tracker often skips the first beat)
  while (beatFrames[0] - period > -period * 0.3) beatFrames.unshift(Math.max(0, Math.round(beatFrames[0] - period)));
  const bpm = (60 * fps) / period;
  const ONSET_LAG = 0.065; // flux peaks ~65 ms before the frame centre reaches the attack
  const beatTimes = beatFrames.map((f) => (f * hopB + nB / 2) / sr + ONSET_LAG);

  onProgress(0.3, 'Finding chords');
  const framesA = stft(samples, nA, hopA, (p) => onProgress(0.3 + 0.2 * p, 'Finding chords'));
  const chroma = chromaFrames(framesA, nA, sr, 40, 90);
  const bass = chromaFrames(framesA, nA, sr, 28, 52);
  const timeA = (i) => (i * hopA + nA / 2) / sr;

  // beat-synchronous chroma
  const beatChroma = [], beatBass = [];
  for (let b = 0; b < beatTimes.length; b++) {
    const t0 = beatTimes[b], t1 = beatTimes[b + 1] ?? t0 + 60 / bpm;
    const c = new Float32Array(12), cb = new Float32Array(12);
    let cnt = 0;
    for (let i = 0; i < chroma.length; i++) {
      const t = timeA(i);
      if (t >= t0 && t < t1) { for (let k = 0; k < 12; k++) { c[k] += chroma[i][k]; cb[k] += bass[i][k]; } cnt++; }
    }
    beatChroma.push(c); beatBass.push(cb);
  }

  // downbeat phase: chord changes most likely on beat 1
  let phase = 0, bestNov = -Infinity;
  for (let ph = 0; ph < 4; ph++) {
    let nov = 0;
    for (let b = ph; b < beatChroma.length; b += 4) {
      if (b === 0) continue;
      const a = normalise(beatChroma[b - 1]), c = normalise(beatChroma[b]);
      let d = 0; for (let k = 0; k < 12; k++) d += (a[k] - c[k]) ** 2;
      const ab = normalise(beatBass[b - 1]), cb = normalise(beatBass[b]);
      for (let k = 0; k < 12; k++) d += 0.5 * (ab[k] - cb[k]) ** 2;
      nov += d + 0.3 * onset[beatFrames[b]];
    }
    if (nov > bestNov) { bestNov = nov; phase = ph; }
  }

  // half-bar chord segments (2 beats), aligned with downbeats
  const segStart = [];
  for (let b = phase; b < beatChroma.length; b += 2) segStart.push(b);
  const segChroma = segStart.map((b) => { const c = new Float32Array(12); for (let k = b; k < Math.min(b + 2, beatChroma.length); k++) for (let j = 0; j < 12; j++) c[j] += beatChroma[k][j]; return c; });
  const segBass = segStart.map((b) => { const c = new Float32Array(12); for (let k = b; k < Math.min(b + 2, beatBass.length); k++) for (let j = 0; j < 12; j++) c[j] += beatBass[k][j]; return c; });
  const segEnergy = segChroma.map((c) => c.reduce((a, b) => a + b, 0));
  const energyFloor = 0.15 * median(segEnergy);
  const chordPath = segChroma.length ? recogniseChords(segChroma, segBass) : [];

  const totalChroma = new Array(12).fill(0);
  for (const c of chroma) for (let k = 0; k < 12; k++) totalChroma[k] += c[k];
  const key = detectKey(totalChroma);

  onProgress(0.55, 'Following the melody');
  const frameTime = (f) => (f * hopB + nB / 2) / sr - (nB / 4) / sr;
  let segs;
  if (notes && notes.length) {
    segs = melodyFromNotes(notes);
  } else {
    const track = trackMelody(framesB, nB, sr);
    segs = segmentNotes(track, onset, fps).map((g) => ({ midi: g.midi, t0: frameTime(g.start), t1: frameTime(g.end) }));
  }
  onProgress(0.85, 'Writing the notes');

  // time (s) -> beat position (in tracker beats, fractional)
  const timeToBeat = (t) => {
    if (t <= beatTimes[0]) return (t - beatTimes[0]) * (bpm / 60);
    for (let i = 0; i < beatTimes.length - 1; i++) {
      if (t < beatTimes[i + 1]) return i + (t - beatTimes[i]) / (beatTimes[i + 1] - beatTimes[i]);
    }
    return beatTimes.length - 1 + (t - beatTimes[beatTimes.length - 1]) * (bpm / 60);
  };
  const q = (x) => Math.round(x * 2) / 2;

  let melody = segs.map((s) => {
    const b0 = timeToBeat(s.t0) - phase;
    const b1 = timeToBeat(s.t1) - phase;
    return { midi: s.midi, start: q(b0), end: q(b1) };
  }).filter((n) => n.start >= 0);
  // monophonic cleanup: one note per start, truncate overlaps
  melody.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
  const mono = [];
  for (const n of melody) {
    if (mono.length && mono[mono.length - 1].start === n.start) continue;
    if (mono.length && mono[mono.length - 1].end > n.start) mono[mono.length - 1].end = n.start;
    mono.push(n);
  }
  melody = mono.map((n) => ({ midi: n.midi, start: n.start, dur: Math.max(0.5, n.end - n.start) }))
    .filter((n) => n.dur > 0);
  // fix any overlap introduced by the minimum duration
  for (let i = 0; i < melody.length - 1; i++) {
    if (melody[i].start + melody[i].dur > melody[i + 1].start) melody[i].dur = melody[i + 1].start - melody[i].start;
  }
  melody = melody.filter((n) => n.dur >= 0.5);

  // chords in score beats
  let chords = [];
  segStart.forEach((b, i) => {
    const c = chordPath[i];
    const start = b - phase;
    if (segEnergy[i] < energyFloor) return;
    const last = chords[chords.length - 1];
    const barStart = start % 4 === 0;
    if (last && last.root === c.root && last.quality === c.quality && last.start + last.dur === start && !barStart) last.dur += 2;
    else chords.push({ root: c.root, quality: c.quality, start, dur: 2 });
  });

  // trim leading empty measures
  const first = Math.min(melody[0]?.start ?? Infinity, chords[0]?.start ?? Infinity);
  const shift = Number.isFinite(first) ? Math.floor(first / 4) * 4 : 0;
  melody = melody.map((n) => ({ ...n, start: n.start - shift }));
  chords = chords.map((c) => ({ ...c, start: c.start - shift }));
  // beat k of the score corresponds to tracker beat k + phase + shift
  const scoreBeatTimes = beatTimes.slice(phase + shift);

  onProgress(1, 'Done');
  return {
    bpm: Math.round(bpm),
    beatsPerBar: 4,
    key: { tonic: key.tonic, mode: key.mode },
    flats: key.flats,
    melody,
    chords,
    beatTimes: scoreBeatTimes.map((t) => Math.round(t * 1000) / 1000),
  };
}

export { midiToHz };
