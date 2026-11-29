// Synthesises a small test "song" with known melody + chords, to check the transcriber.
import { midiToHz } from '../js/dsp.js';

export function tone(buf, sr, t0, dur, midi, amp, harmonics = [1, 0.5, 0.33, 0.25, 0.2], decay = 2.5) {
  const f = midiToHz(midi);
  const i0 = Math.floor(t0 * sr), n = Math.floor(dur * sr);
  for (let i = 0; i < n && i0 + i < buf.length; i++) {
    const t = i / sr;
    const env = Math.min(1, t / 0.01) * Math.exp(-decay * t) * Math.min(1, (dur - t) / 0.03);
    let s = 0;
    harmonics.forEach((a, h) => { s += a * Math.sin(2 * Math.PI * f * (h + 1) * t); });
    buf[i0 + i] += amp * env * s;
  }
}

export function makeSong({ sr = 22050, bpm = 100, lead = 0.0, seed = 1 } = {}) {
  const beat = 60 / bpm;
  const prog = [[48, 'maj'], [43, 'maj'], [45, 'min'], [41, 'maj']]; // C G Am F
  // melody, in (beat, dur, midi) per bar
  const melBars = [
    [[0, 1, 76], [1, 1, 74], [2, 2, 72]],
    [[0, 1, 74], [1, 1, 71], [2, 1, 74], [3, 1, 79]],
    [[0, 1.5, 72], [1.5, 0.5, 71], [2, 2, 69]],
    [[0, 1, 69], [1, 1, 72], [2, 2, 77]],
  ];
  const bars = 8;
  const len = Math.ceil((lead + bars * 4 * beat + 1) * sr);
  const buf = new Float32Array(len);
  let rnd = seed;
  const rand = () => ((rnd = (rnd * 16807) % 2147483647) / 2147483647) * 2 - 1;
  const melody = [], chords = [];
  for (let b = 0; b < bars; b++) {
    const [root, q] = prog[b % 4];
    const t = lead + b * 4 * beat;
    const third = q === 'maj' ? 4 : 3;
    chords.push({ root: root % 12, quality: q, start: b * 4, dur: 4 });
    for (let k = 0; k < 4; k++) {
      tone(buf, sr, t + k * beat, beat * 0.95, root - 12, 0.25, [1, 0.6, 0.3], 1.5); // bass
      for (const iv of [0, third, 7]) tone(buf, sr, t + k * beat, beat * 0.9, root + 12 + iv, 0.09, [1, 0.3], 2); // pad
      // hi-hat click
      const i0 = Math.floor((t + k * beat) * sr);
      for (let i = 0; i < 400; i++) buf[i0 + i] += 0.3 * rand() * Math.exp(-i / 80);
    }
    for (const [s, d, m] of melBars[b % 4]) {
      tone(buf, sr, t + s * beat, d * beat * 0.95, m, 0.16, [1, 0.6, 0.4, 0.3, 0.2, 0.1], 0.8);
      melody.push({ midi: m, start: b * 4 + s, dur: d });
    }
  }
  return { samples: buf, melody, chords, bpm };
}
