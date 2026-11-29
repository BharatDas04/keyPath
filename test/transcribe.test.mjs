import { makeSong } from './synth.mjs';
import { transcribe } from '../js/transcribe.js';

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
let failed = 0;
for (const cfg of [{ bpm: 100, lead: 0.0 }, { bpm: 84, lead: 0.7 }, { bpm: 126, lead: 1.3 }]) {
  const truth = makeSong(cfg);
  const t0 = Date.now();
  const res = transcribe(truth.samples);
  const ms = Date.now() - t0;
  // melody accuracy: fraction of true notes with a detected note at same start (+-0.5 beat) & pitch (allow octave)
  let hits = 0, octHits = 0;
  for (const n of truth.melody) {
    const m = res.melody.find((x) => Math.abs(x.start - n.start) <= 0.5 && x.midi === n.midi);
    const mo = res.melody.find((x) => Math.abs(x.start - n.start) <= 0.5 && (x.midi - n.midi) % 12 === 0);
    if (m) hits++; if (mo) octHits++;
  }
  let chordHits = 0, chordTotal = 0;
  for (let beat = 0; beat < truth.chords.length * 4; beat += 2) {
    const tc = truth.chords.find((c) => beat >= c.start && beat < c.start + c.dur);
    const rc = res.chords.find((c) => beat >= c.start && beat < c.start + c.dur);
    chordTotal++;
    if (rc && rc.root === tc.root && rc.quality === tc.quality) chordHits++;
  }
  const mAcc = hits / truth.melody.length, cAcc = chordHits / chordTotal;
  console.log(`bpm ${cfg.bpm} -> est ${res.bpm}; melody ${(mAcc * 100).toFixed(0)}% (octave-agnostic ${(100 * octHits / truth.melody.length).toFixed(0)}%), chords ${(cAcc * 100).toFixed(0)}%, ${res.melody.length} notes, ${ms} ms`);
  console.log('  chords:', res.chords.slice(0, 8).map((c) => `${c.start}:${NAMES[c.root]}${c.quality === 'min' ? 'm' : ''}`).join(' '));
  console.log('  melody:', res.melody.slice(0, 10).map((n) => `${n.start}:${n.midi}/${n.dur}`).join(' '));
  if (mAcc < 0.7 || cAcc < 0.8 || Math.abs(res.bpm - cfg.bpm) > 4) failed++;
}
if (failed) { console.log(`FAIL (${failed})`); process.exit(1); } else console.log('PASS');
