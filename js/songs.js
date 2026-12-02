// Built-in practice pieces (public-domain melodies) and the saved-song library.
import { parseChordName } from './arrange.js';
import { WALTZ_F_MINOR } from './builtin-songs.js';

// expand a compact built-in two-hand song (see builtin-songs.js)
function builtin({ bpm, beatsPerBar, piano, chords: ch }, key, flats) {
  const notes = piano.map(([r, start, dur, ...midi]) => ({ hand: r ? 'R' : 'L', midi, start, dur }));
  const mel = [];
  for (const n of notes) {
    if (n.hand !== 'R') continue;
    const top = Math.max(...n.midi), last = mel[mel.length - 1];
    if (last && last.start === n.start) { if (top > last.midi) last.midi = top; continue; }
    mel.push({ midi: top, start: n.start, dur: n.dur });
  }
  return { bpm, beatsPerBar, flats, key, melody: mel, chords: ch.map(([root, quality, start, dur]) => ({ root, quality, start, dur })), piano: notes };
}

const NOTE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
function parseNote(s) {
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(s);
  let v = NOTE[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
  return v + (parseInt(m[3], 10) + 1) * 12;
}
// "E4 E4 F4 G4:2 r:1" -> notes; default duration 1 beat
function melody(str) {
  const out = []; let t = 0;
  for (const tok of str.trim().split(/\s+/)) {
    const [n, d] = tok.split(':');
    const dur = d ? parseFloat(d) : 1;
    if (n !== 'r') out.push({ midi: parseNote(n), start: t, dur });
    t += dur;
  }
  return out;
}
function chords(str) {
  const out = []; let t = 0;
  for (const tok of str.trim().split(/\s+/)) {
    const [n, d] = tok.split(':');
    const dur = d ? parseFloat(d) : 4;
    const c = parseChordName(n);
    if (c) out.push({ ...c, start: t, dur });
    t += dur;
  }
  return out;
}

export const DEMOS = [
  {
    id: 'builtin-waltz-fm', demo: true, title: 'Waltz in F minor', artist: 'From your sheet music', source: 'sheet-musicxml',
    settings: { difficulty: 'normal', hands: 'R', mode: 'wait', speed: 0.5, transpose: 0, names: true, lenient: true },
    sheet: builtin(WALTZ_F_MINOR, { tonic: 5, mode: 'minor' }, true),
  },
  {
    id: 'demo-scale', demo: true, title: 'Warm-up: C major scale', artist: 'Exercise',
    sheet: {
      bpm: 80, beatsPerBar: 4, flats: false, key: { tonic: 0, mode: 'major' },
      melody: melody('C4 D4 E4 F4 G4 A4 B4 C5 B4 A4 G4 F4 E4 D4 C4:2'),
      chords: chords('C C G:2 C:2 C'),
    },
  },
  {
    id: 'demo-twinkle', demo: true, title: 'Twinkle, Twinkle, Little Star', artist: 'Traditional',
    sheet: {
      bpm: 90, beatsPerBar: 4, flats: false, key: { tonic: 0, mode: 'major' },
      melody: melody(`C4 C4 G4 G4 A4 A4 G4:2 F4 F4 E4 E4 D4 D4 C4:2
        G4 G4 F4 F4 E4 E4 D4:2 G4 G4 F4 F4 E4 E4 D4:2
        C4 C4 G4 G4 A4 A4 G4:2 F4 F4 E4 E4 D4 D4 C4:2`),
      chords: chords(`C F:2 C:2 F:2 C:2 G:2 C:2
        C:2 F:2 C:2 G:2 C:2 F:2 C:2 G:2
        C F:2 C:2 F:2 C:2 G:2 C:2`),
    },
  },
  {
    id: 'demo-ode', demo: true, title: 'Ode to Joy', artist: 'Beethoven',
    sheet: {
      bpm: 96, beatsPerBar: 4, flats: false, key: { tonic: 0, mode: 'major' },
      melody: melody(`E4 E4 F4 G4 G4 F4 E4 D4 C4 C4 D4 E4 E4:1.5 D4:0.5 D4:2
        E4 E4 F4 G4 G4 F4 E4 D4 C4 C4 D4 E4 D4:1.5 C4:0.5 C4:2
        D4 D4 E4 C4 D4 E4:0.5 F4:0.5 E4 C4 D4 E4:0.5 F4:0.5 E4 D4 C4 D4 G3:2
        E4 E4 F4 G4 G4 F4 E4 D4 C4 C4 D4 E4 D4:1.5 C4:0.5 C4:2`),
      chords: chords(`C G C G C G C G:2 C:2
        G C:2 G:2 C:2 G:2 C:2 G:2
        C G C G:2 C:2`),
    },
  },
];

const KEY = 'keypath.songs.v1';
// In-memory copy so the app still works (for this visit) where storage is blocked.
let memory = null;
export function loadLibrary() {
  try { const v = localStorage.getItem(KEY); if (v !== null) return JSON.parse(v); } catch { /* storage blocked */ }
  return memory ? structuredClone(memory) : [];
}
export function saveLibrary(list) {
  memory = structuredClone(list);
  try { localStorage.setItem(KEY, JSON.stringify(list)); return true; } catch { return false; }
}
export function allSongs() { return [...loadLibrary(), ...DEMOS]; }
export function getSong(id) { return allSongs().find((s) => s.id === id); }
export function upsertSong(song) {
  const list = loadLibrary().filter((s) => s.id !== song.id);
  list.unshift(song);
  return saveLibrary(list);
}
export function deleteSong(id) { saveLibrary(loadLibrary().filter((s) => s.id !== id)); }
