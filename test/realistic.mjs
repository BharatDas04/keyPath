// A harder synthetic "pop song": sung melody (vibrato, glides, timing drift), piano comping,
// bass, drums and reverb. Used to compare transcription methods. Writes WAV + truth JSON.
import fs from 'fs';
import { midiToHz } from '../js/dsp.js';

const sr = 22050, bpm = 92, beat = 60 / bpm;
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const noise = () => rnd() * 2 - 1;

const prog = ['G', 'D', 'Em', 'C', 'G', 'D', 'C:2 D:2', 'G', 'Em', 'C', 'G', 'D', 'Em', 'C', 'Am:2 D:2', 'G'];
const ROOT = { G: 43, D: 38, Em: 40, C: 36, Am: 45 };
const QUAL = { G: 'maj', D: 'maj', Em: 'min', C: 'maj', Am: 'min' };
// melody per bar: [beat, dur, midi]
const mel = [
  [[0, 1, 67], [1, 1, 71], [2, 1.5, 74], [3.5, 0.5, 72]],
  [[0, 2, 69], [2, 1, 66], [3, 1, 69]],
  [[0, 1.5, 71], [1.5, 0.5, 69], [2, 1, 67], [3, 1, 64]],
  [[0, 3, 64], [3, 1, 67]],
  [[0, 1, 67], [1, 1, 71], [2, 1, 74], [3, 1, 76]],
  [[0, 1.5, 74], [1.5, 0.5, 72], [2, 2, 69]],
  [[0, 1, 72], [1, 1, 71], [2, 1, 69], [3, 1, 66]],
  [[0, 4, 67]],
  [[0, 1, 71], [1, 1, 71], [2, 1, 71], [3, 1, 72]],
  [[0, 2, 76], [2, 1, 74], [3, 1, 72]],
  [[0, 1, 74], [1, 1, 71], [2, 2, 67]],
  [[0, 1, 69], [1, 1, 69], [2, 1, 66], [3, 1, 69]],
  [[0, 1.5, 71], [1.5, 0.5, 72], [2, 1, 71], [3, 1, 67]],
  [[0, 2, 64], [2, 2, 67]],
  [[0, 1, 69], [1, 1, 72], [2, 1, 66], [3, 1, 69]],
  [[0, 4, 67]],
];

const lead = 1.0;
const total = Math.ceil((lead + prog.length * 4 * beat + 2) * sr);
const voc = new Float32Array(total), pno = new Float32Array(total), bas = new Float32Array(total), drm = new Float32Array(total);

function partials(buf, t0, dur, f0fn, amps, env) {
  const i0 = Math.floor(t0 * sr), n = Math.floor(dur * sr);
  const ph = new Float64Array(amps.length);
  for (let i = 0; i < n && i0 + i < buf.length; i++) {
    const t = i / sr, f = f0fn(t), e = env(t);
    let s = 0;
    for (let h = 0; h < amps.length; h++) {
      ph[h] += 2 * Math.PI * f * (h + 1) / sr;
      if (f * (h + 1) < sr / 2) s += amps[h] * Math.sin(ph[h]);
    }
    buf[i0 + i] += e * s;
  }
}
// vowel-ish formant weighting of a sawtooth
function vocalAmps(f0) {
  const a = [];
  for (let h = 1; h <= 24; h++) {
    const f = f0 * h;
    const form = Math.exp(-(((f - 700) / 250) ** 2)) + 0.7 * Math.exp(-(((f - 1200) / 300) ** 2)) + 0.3 * Math.exp(-(((f - 2600) / 400) ** 2));
    a.push((1 / h) * (0.25 + 2 * form));
  }
  return a;
}

const truthMel = [], truthChords = [];
let prevF = null;
prog.forEach((bar, b) => {
  const tb = lead + b * 4 * beat;
  // chords
  const parts = bar.split(' ').map((x) => { const [n, d] = x.split(':'); return [n, d ? +d : 4]; });
  let off = 0;
  for (const [name, d] of parts) {
    truthChords.push({ root: ROOT[name] % 12, quality: QUAL[name], start: b * 4 + off, dur: d });
    const r = ROOT[name], third = QUAL[name] === 'maj' ? 4 : 3;
    const tones = [r + 24, r + 24 + third, r + 31, r + 36].map((m) => (m > 71 ? m - 12 : m));
    for (let k = 0; k < d * 2; k++) { // eighth-note piano arpeggio
      const m = tones[k % tones.length];
      const t = tb + (off + k * 0.5) * beat;
      partials(pno, t, beat * 1.2, () => midiToHz(m), [1, 0.6, 0.4, 0.25, 0.15, 0.1, 0.06], (x) => Math.min(1, x / 0.004) * Math.exp(-3 * x) * 0.16);
    }
    for (const k of [0, 2]) if (k < d) { // bass on 1 and 3
      partials(bas, tb + (off + k) * beat, beat * 1.9, () => midiToHz(r), [1, 0.5, 0.25], (x) => Math.min(1, x / 0.01) * Math.exp(-1.2 * x) * 0.35);
    }
    off += d;
  }
  // drums
  for (let k = 0; k < 4; k++) {
    const t = tb + k * beat, i0 = Math.floor(t * sr);
    if (k % 2 === 0) { let ph = 0; for (let i = 0; i < sr * 0.25; i++) { const f = 50 + 70 * Math.exp(-i / (sr * 0.03)); ph += 2 * Math.PI * f / sr; drm[i0 + i] += 0.6 * Math.sin(ph) * Math.exp(-i / (sr * 0.08)); } }
    else for (let i = 0; i < sr * 0.18; i++) drm[i0 + i] += 0.35 * (noise() * 0.8 + 0.4 * Math.sin(2 * Math.PI * 190 * i / sr)) * Math.exp(-i / (sr * 0.05));
    for (const h of [0, 0.5]) { const j0 = Math.floor((t + h * beat) * sr); for (let i = 0; i < sr * 0.04; i++) drm[j0 + i] += 0.08 * noise() * Math.exp(-i / (sr * 0.01)); }
  }
  // vocal
  for (const [s, d, m] of mel[b]) {
    truthMel.push({ midi: m, start: b * 4 + s, dur: d });
    const jitter = (rnd() - 0.5) * 0.06;
    const t0 = tb + s * beat + jitter, dur = d * beat * 0.92;
    const f1 = midiToHz(m), f0 = prevF ?? f1;
    const fn = (t) => {
      const glide = t < 0.05 ? f0 + (f1 - f0) * (t / 0.05) : f1;
      const vib = t > 0.18 ? Math.pow(2, (0.35 * Math.sin(2 * Math.PI * 5.5 * t)) / 12) : 1;
      return glide * vib;
    };
    partials(voc, t0, dur, fn, vocalAmps(f1), (x) => Math.min(1, x / 0.03) * Math.min(1, (dur - x) / 0.05) * 0.12);
    prevF = f1;
  }
});

// mix + simple reverb (a few feedback combs)
const mix = new Float32Array(total);
for (let i = 0; i < total; i++) mix[i] = voc[i] + pno[i] + bas[i] + drm[i];
const wet = new Float32Array(total);
for (const [dl, g] of [[1557, 0.6], [1617, 0.58], [1491, 0.55], [1422, 0.6]]) {
  const buf = new Float32Array(total);
  for (let i = 0; i < total; i++) { buf[i] = mix[i] + (i >= dl ? g * buf[i - dl] : 0); wet[i] += 0.07 * buf[i]; }
}
for (let i = 0; i < total; i++) mix[i] += wet[i];

function wav(path, x) {
  const b = Buffer.alloc(44 + x.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + x.length * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(x.length * 2, 40);
  let pk = 0; for (const v of x) pk = Math.max(pk, Math.abs(v));
  for (let i = 0; i < x.length; i++) b.writeInt16LE(Math.round((x[i] / pk) * 0.9 * 32767), 44 + i * 2);
  fs.writeFileSync(path, b);
}
const out = process.argv[2] || 'test';
wav(`${out}/realistic.wav`, mix);
fs.writeFileSync(`${out}/realistic.truth.json`, JSON.stringify({ bpm, melody: truthMel, chords: truthChords }));
console.log('wrote', `${out}/realistic.wav`);
