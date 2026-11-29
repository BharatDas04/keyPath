// Writes test WAVs: a played melody for the mic test, and a full synthetic song for import.
import fs from 'fs';
import { tone, makeSong } from './synth.mjs';
function wav(path, samples, sr) {
  const b = Buffer.alloc(44 + samples.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + samples.length * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(samples.length * 2, 40);
  let peak = 0; for (const v of samples) peak = Math.max(peak, Math.abs(v));
  for (let i = 0; i < samples.length; i++) b.writeInt16LE(Math.round((samples[i] / (peak || 1)) * 0.8 * 32767), 44 + i * 2);
  fs.writeFileSync(path, b);
}
const out = process.argv[2];
const sr = 48000;
const piano = [1, 0.7, 0.45, 0.3, 0.2, 0.15, 0.1, 0.06];
// mic test: 2s silence, then E4 E4 F4 G4, a wrong note (A#4), then G4 F4 E4 D4 — 0.9 s apart
const seq = [64, 64, 65, 67, 70, 67, 65, 64, 62];
const buf = new Float32Array(sr * 14);
seq.forEach((m, i) => tone(buf, sr, 2 + i * 0.9, 0.8, m, 0.3, piano, 2));
for (let i = 0; i < buf.length; i++) buf[i] += (Math.random() - 0.5) * 0.004;
wav(out + '/mic-ode.wav', buf, sr);
const song = makeSong({ sr: 44100, bpm: 100, lead: 0.5 });
wav(out + '/song.wav', song.samples, 44100);
console.log('ok');
