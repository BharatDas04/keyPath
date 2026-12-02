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
const DEL_KEY = 'keypath.deleted.v1'; // id -> time it was deleted (also hides practice pieces)
const DIRTY_KEY = 'keypath.dirty.v1'; // ids changed here and not yet sent to the sync server
// In-memory copies so the app still works (for this visit) where storage is blocked.
const memory = {};
function readJSON(k, fallback) {
  try { const v = localStorage.getItem(k); if (v !== null) return JSON.parse(v); } catch { /* storage blocked */ }
  return k in memory ? structuredClone(memory[k]) : fallback;
}
function writeJSON(k, v) {
  memory[k] = structuredClone(v);
  try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; }
}
export function loadLibrary() { return readJSON(KEY, []); }
export function saveLibrary(list) { return writeJSON(KEY, list); }
export function deletedIds() { return readJSON(DEL_KEY, {}); }

const listeners = new Set();
export function onLibraryChange(fn) { listeners.add(fn); }
function changed(id) {
  const d = new Set(readJSON(DIRTY_KEY, [])); d.add(id); writeJSON(DIRTY_KEY, [...d]);
  listeners.forEach((f) => f(id));
}
export function dirtyIds() { return readJSON(DIRTY_KEY, []); }
export function clearDirty(ids) { const d = new Set(readJSON(DIRTY_KEY, [])); ids.forEach((i) => d.delete(i)); writeJSON(DIRTY_KEY, [...d]); }
export function markAllDirty() {
  const ids = [...loadLibrary().map((s) => s.id), ...Object.keys(deletedIds())];
  writeJSON(DIRTY_KEY, [...new Set([...dirtyIds(), ...ids])]);
}

export function allSongs() {
  const del = deletedIds();
  return [...loadLibrary(), ...DEMOS.filter((d) => !del[d.id])];
}
export function getSong(id) { return allSongs().find((s) => s.id === id); }
export function upsertSong(song, { fromSync = false } = {}) {
  if (!fromSync) song.updated = Date.now();
  const list = loadLibrary().filter((s) => s.id !== song.id);
  list.unshift(song);
  list.sort((a, b) => (b.created || 0) - (a.created || 0));
  const ok = saveLibrary(list);
  const del = deletedIds();
  if (del[song.id]) { delete del[song.id]; writeJSON(DEL_KEY, del); }
  if (!fromSync) changed(song.id);
  return ok;
}
export function deleteSong(id, { fromSync = false, at = Date.now() } = {}) {
  saveLibrary(loadLibrary().filter((s) => s.id !== id));
  const del = deletedIds(); del[id] = at; writeJSON(DEL_KEY, del);
  if (!fromSync) changed(id);
}
export function restoreDemos() {
  const del = deletedIds();
  for (const d of DEMOS) if (del[d.id]) { delete del[d.id]; writeJSON(DEL_KEY, del); upsertDemoRestore(d.id); }
}
function upsertDemoRestore(id) {
  // tell other devices: a "not deleted" marker newer than the deletion
  const d = new Set(readJSON(DIRTY_KEY, [])); d.add(id); writeJSON(DIRTY_KEY, [...d]);
  const r = readJSON('keypath.restored.v1', {}); r[id] = Date.now(); writeJSON('keypath.restored.v1', r);
  listeners.forEach((f) => f(id));
}
export function restoredAt(id) { return readJSON('keypath.restored.v1', {})[id] || 0; }
export function isDemoId(id) { return DEMOS.some((d) => d.id === id); }
