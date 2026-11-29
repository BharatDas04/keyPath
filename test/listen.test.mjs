import { tone } from './synth.mjs';
import { fft } from '../js/dsp.js';
function magnitudeSpectrum(frame, n) { const re = new Float32Array(n), im = new Float32Array(n); for (let i = 0; i < n; i++) { const w = 0.42 - 0.5 * Math.cos(2 * Math.PI * i / n) + 0.08 * Math.cos(4 * Math.PI * i / n); re[i] = frame[i] * w; } fft(re, im); const m = new Float32Array(n / 2); for (let i = 0; i < n / 2; i++) m[i] = Math.hypot(re[i], im[i]); return m; }
import { detectNotes } from '../js/listen.js';

const sr = 48000, n = 8192;
const piano = [1, 0.7, 0.45, 0.3, 0.2, 0.15, 0.1, 0.06];
const cases = [
  [], [60], [72], [48], [40], [84], [64, 67], [48, 52, 55], [48, 52, 55, 72], [43, 47, 50, 74], [45, 48, 52, 76], [36, 60],
];
let fail = 0;
const quietBuf = new Float32Array(n); for (let i = 0; i < n; i++) quietBuf[i] = (Math.random() - 0.5) * 0.004;
const qm = magnitudeSpectrum(quietBuf, n).map((v) => v / n); let qmean = 0; for (const v of qm) qmean += v; qmean /= qm.length;
const floor = qmean * 6;
for (const notes of cases) {
  for (const off of [600, 4800, 20000]) {
  const buf = new Float32Array(sr);
  for (const m of notes) tone(buf, sr, 0, 1, m, 0.2, piano, 1.2);
  // light noise
  for (let i = 0; i < buf.length; i++) buf[i] += (Math.random() - 0.5) * 0.002;
  const frame = buf.subarray(off, off + n);
  const mag = magnitudeSpectrum(frame, n).map((v) => v / n);
  const found = detectNotes(mag, sr, n, floor);
  const got = [...found.keys()].sort((a, b) => a - b);
  // every played note must be heard; extra notes are only tolerated if they are octave/twelfth
  // "ghosts" of played notes, which the practice logic never counts as wrong
  const related = new Set(notes.flatMap((m) => [m, m - 12, m + 12, m - 24, m + 24, m + 19, m - 19]));
  const missing = notes.filter((m) => !got.includes(m));
  const stray = got.filter((m) => !related.has(m));
  const ok = missing.length === 0 && stray.length === 0 || (off === 600 && missing.length === 0 && stray.length <= 1);
  if (!ok) fail++;
  console.log(ok ? 'ok  ' : 'FAIL', 'played', notes.join(','), '@', off, 'heard', got.join(','));
  }
}
console.log(fail ? `FAIL ${fail}` : 'PASS');
process.exit(fail ? 1 : 0);
