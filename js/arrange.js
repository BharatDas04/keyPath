// Lead sheet (melody + chord symbols) -> two-hand piano part.
// Right hand: melody folded into C4..C6. Left hand: chord voiced around C3,
// with smooth voice leading. Difficulty changes what the left hand plays.

export const QUAL = { maj: [0, 4, 7], min: [0, 3, 7], dim: [0, 3, 6], aug: [0, 4, 8], sus4: [0, 5, 7], 7: [0, 4, 7, 10], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10] };
const SUFFIX = { maj: '', min: 'm', dim: 'dim', aug: 'aug', sus4: 'sus4', 7: '7', maj7: 'maj7', m7: 'm7' };
const SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

export function chordName(c, flats) {
  return (flats ? FLAT : SHARP)[c.root] + (SUFFIX[c.quality] ?? '');
}

export function parseChordName(s) {
  const m = /^([A-G])([#b]?)(.*)$/.exec(s.trim());
  if (!m) return null;
  let root = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1]];
  if (m[2] === '#') root = (root + 1) % 12;
  if (m[2] === 'b') root = (root + 11) % 12;
  const rest = m[3];
  const quality = Object.keys(SUFFIX).find((k) => SUFFIX[k] === rest) ?? (rest === 'M' ? 'maj' : rest === '-' ? 'min' : null);
  return quality ? { root, quality } : null;
}

function foldInto(m, lo, hi) {
  while (m < lo) m += 12;
  while (m > hi) m -= 12;
  return m;
}

function voicings(pcs, lo, hi) {
  // all inversions of the pitch-class set within [lo, hi]
  const out = [];
  for (let base = lo; base <= hi; base++) {
    if (!pcs.includes(base % 12)) continue;
    const v = [base];
    let ok = true;
    for (const pc of pcs) {
      if (pc === base % 12) continue;
      let m = base + 1; while (m % 12 !== pc) m++;
      if (m > hi + 4) { ok = false; break; }
      v.push(m);
    }
    if (ok) out.push(v.sort((a, b) => a - b));
  }
  return out;
}

// Split a [start, start+dur) span at barlines so nothing crosses a bar.
function splitAtBars(start, dur, bar) {
  const parts = [];
  let s = start, rem = dur;
  while (rem > 1e-6) {
    const toBar = bar - (s % bar);
    const d = Math.min(rem, toBar);
    parts.push([s, d, parts.length > 0]);
    s += d; rem -= d;
  }
  return parts;
}

export function arrange(sheet, { difficulty = 'normal', transpose = 0 } = {}) {
  if (sheet.piano && sheet.piano.length) return arrangePiano(sheet, { difficulty, transpose });
  const bar = sheet.beatsPerBar || 4;
  const notes = [];
  // right hand
  const mel = sheet.melody.map((n) => n.midi + transpose);
  const med = mel.length ? [...mel].sort((a, b) => a - b)[mel.length >> 1] : 72;
  const octaveShift = Math.round((67 - med) / 12) * 12; // centre the tune around G4
  sheet.melody.forEach((n, i) => {
    const midi = foldInto(mel[i] + octaveShift, 60, 88);
    for (const [s, d, tied] of splitAtBars(n.start, n.dur, bar)) notes.push({ hand: 'R', midi: [midi], start: s, dur: d, tied, src: i });
  });
  // left hand
  let prev = null;
  sheet.chords.forEach((c, ci) => {
    const root = (c.root + transpose + 120) % 12;
    const pcs = (QUAL[c.quality] || QUAL.maj).map((iv) => (root + iv) % 12);
    const label = chordName({ root, quality: c.quality }, sheet.flats);
    // re-strike the chord on each bar it covers
    for (const [s, d] of splitAtBars(c.start, c.dur, bar)) {
      let midi;
      if (difficulty === 'easy') {
        midi = [foldInto(48 + root, 43, 54)];
      } else {
        const opts = voicings(pcs.slice(0, 3), 45, 57);
        const centre = prev ? prev.reduce((a, b) => a + b, 0) / prev.length : 52;
        opts.sort((a, b) => Math.abs(a.reduce((x, y) => x + y, 0) / a.length - centre) - Math.abs(b.reduce((x, y) => x + y, 0) / b.length - centre));
        midi = opts[0] || pcs.map((pc) => 48 + pc);
        if (difficulty === 'hard') midi = [foldInto(36 + root, 33, 44), ...midi];
        prev = midi;
      }
      if (difficulty === 'hard' && d >= 2) {
        // root on the beat, chord on the off-beats: a simple "oom-pah" pattern
        const [bass, ...upper] = midi;
        for (let k = 0; k < d; k += 1) notes.push({ hand: 'L', midi: k % 2 === 0 ? [bass] : upper, start: s + k, dur: Math.min(1, d - k), label: k === 0 ? label : undefined, src: ci });
      } else {
        notes.push({ hand: 'L', midi, start: s, dur: d, label, src: ci });
      }
    }
  });
  notes.sort((a, b) => a.start - b.start || (a.hand === 'R' ? -1 : 1));
  const end = notes.reduce((m, n) => Math.max(m, n.start + n.dur), 0);
  return { notes, bars: Math.max(1, Math.ceil(end / bar)), beatsPerBar: bar };
}

// A full two-hand part made elsewhere (e.g. the desktop app's Pop2Piano pipeline).
// Easy mode thins the left hand to its lowest note and the right hand to its top note.
function arrangePiano(sheet, { difficulty, transpose }) {
  const bar = sheet.beatsPerBar || 4;
  const chordAt = (t) => sheet.chords?.find((c) => t >= c.start && t < c.start + c.dur);
  const labelled = new Set();
  const notes = [];
  sheet.piano.forEach((n, i) => {
    let midi = n.midi.map((m) => m + transpose).sort((a, b) => a - b);
    if (difficulty === 'easy') midi = n.hand === 'L' ? [midi[0]] : [midi[midi.length - 1]];
    let label;
    if (n.hand === 'L') {
      const c = chordAt(n.start);
      if (c && !labelled.has(c)) { labelled.add(c); label = chordName({ root: (c.root + transpose + 120) % 12, quality: c.quality }, sheet.flats); }
    }
    for (const [s, d, tied] of splitAtBars(n.start, n.dur, bar)) notes.push({ hand: n.hand, midi, start: s, dur: d, tied, src: i, label: tied ? undefined : label, piano: true });
  });
  notes.sort((a, b) => a.start - b.start || (a.hand === 'R' ? -1 : 1));
  const end = notes.reduce((m, n) => Math.max(m, n.start + n.dur), 0);
  return { notes, bars: Math.max(1, Math.ceil(end / bar)), beatsPerBar: bar };
}

// Group notes into "steps": the moments where the player must press something.
export function steps(arrangement, hands = 'both') {
  const map = new Map();
  for (const n of arrangement.notes) {
    if (n.tied) continue;
    if (hands !== 'both' && n.hand !== hands) continue;
    const k = n.start;
    if (!map.has(k)) map.set(k, { start: k, notes: [] });
    map.get(k).notes.push(n);
  }
  return [...map.values()].sort((a, b) => a.start - b.start).map((s) => ({ ...s, midi: [...new Set(s.notes.flatMap((n) => n.midi))] }));
}
