// Compares transcription methods on a WAV with known truth.
// Usage: node test/compare.mjs test/realistic   (needs realistic.wav, .truth.json, and optionally .notes.json from the model)
import fs from 'fs';
import { transcribe, SR } from '../js/transcribe.js';
import { resample } from '../js/dsp.js';

const base = process.argv[2];
const truth = JSON.parse(fs.readFileSync(base + '.truth.json'));
const wav = fs.readFileSync(base + '.wav');
const rate = wav.readUInt32LE(24);
const n = (wav.length - 44) / 2;
let x = new Float32Array(n);
for (let i = 0; i < n; i++) x[i] = wav.readInt16LE(44 + i * 2) / 32768;
x = resample(x, rate, SR);
const notes = fs.existsSync(base + '.notes.json') ? JSON.parse(fs.readFileSync(base + '.notes.json')) : null;

function score(res) {
  // align: truth bar 0 may be shifted by whole bars relative to result; try shifts
  let best = null;
  for (const sh of [-8, -4, 0, 4, 8]) {
    let hit = 0, oct = 0;
    for (const t of truth.melody) {
      const s = t.start + sh;
      if (res.melody.some((r) => Math.abs(r.start - s) <= 0.5 && r.midi === t.midi)) hit++;
      if (res.melody.some((r) => Math.abs(r.start - s) <= 0.5 && (r.midi - t.midi) % 12 === 0)) oct++;
    }
    let ch = 0, tot = 0;
    for (const c of truth.chords) for (let b = c.start; b < c.start + c.dur; b += 1) {
      tot++;
      const r = res.chords.find((rc) => b + sh >= rc.start && b + sh < rc.start + rc.dur);
      if (r && r.root === c.root && r.quality === c.quality) ch++;
    }
    const sc = { shift: sh, melody: hit / truth.melody.length, melodyAnyOctave: oct / truth.melody.length, chords: ch / tot, extra: res.melody.length - truth.melody.length, bpm: res.bpm };
    if (!best || sc.melody + sc.chords > best.melody + best.chords) best = sc;
  }
  return best;
}
const pct = (v) => (v * 100).toFixed(0) + '%';
for (const [name, opts] of [['signal-processing', {}], ['basic-pitch', { notes }]]) {
  if (name === 'basic-pitch' && !notes) continue;
  const res = transcribe(x.slice(), opts);
  const s = score(res);
  console.log(`${name.padEnd(18)} bpm ${s.bpm}/${truth.bpm}  melody ${pct(s.melody)} (any octave ${pct(s.melodyAnyOctave)})  chords ${pct(s.chords)}  notes ${res.melody.length} vs ${truth.melody.length}`);
}
