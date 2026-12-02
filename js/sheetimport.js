// Sheet music files -> a KeyPath song.
// MusicXML (.musicxml / .xml / .mxl) and MIDI (.mid / .midi) are read here in the browser.
// Photos and PDFs are read by the Windows app (homr), which hands back MusicXML.

const STEP = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const MAJOR_TONIC = (fifths) => (((fifths * 7) % 12) + 12) % 12;

const q16 = (x) => Math.round(x * 4) / 4;

// ---------------- MusicXML ----------------
// `doc` is an XML Document (DOMParser in the browser, xmldom in tests).
export function songFromMusicXML(doc, { title } = {}) {
  const root = doc.documentElement;
  if (!root || !/score-(partwise|timewise)/.test(root.nodeName)) throw new Error('not MusicXML');
  if (root.nodeName === 'score-timewise') throw new Error('Timewise MusicXML is not supported. Export it as "partwise" (the normal kind).');
  const kids = (el, name) => [...el.childNodes].filter((n) => n.nodeType === 1 && (!name || n.nodeName === name));
  const kid = (el, name) => kids(el, name)[0];
  const txt = (el, name) => { const k = name ? kid(el, name) : el; return k ? k.textContent.trim() : null; };

  const workTitle = txt(root, 'work') && txt(kid(root, 'work'), 'work-title');
  const movTitle = txt(root, 'movement-title');
  const credit = kids(root, 'credit').map((c) => txt(c, 'credit-words')).find(Boolean);
  const parts = kids(root, 'part');
  if (!parts.length) throw new Error('No music found in this file.');

  const notes = []; // {hand, midi, start, dur}
  let beats = 4, beatType = 4, fifths = 0, mode = 'major', bpm = null;
  const measureStarts = []; // beat at which each measure starts (from the first part)
  let firstMeasureLen = null, fullBar = null;

  // Which hand does each (part, staff) belong to?
  const partInfo = parts.map((p) => {
    let staves = 1; const clefs = {};
    for (const m of kids(p, 'measure').slice(0, 2)) {
      for (const a of kids(m, 'attributes')) {
        if (kid(a, 'staves')) staves = +txt(a, 'staves');
        for (const c of kids(a, 'clef')) clefs[+(c.getAttribute('number') || 1)] = txt(c, 'sign');
      }
    }
    const hasNotes = kids(p, 'measure').some((m) => kids(m, 'note').some((n) => !kid(n, 'rest')));
    return { staves, clefs, hasNotes };
  });
  const pianoPart = partInfo.findIndex((i) => i.staves >= 2);
  const handOf = (pi, staff) => {
    const info = partInfo[pi];
    if (pianoPart >= 0) {
      if (pi !== pianoPart) return null; // only the piano part
      return staff >= 2 ? 'L' : 'R';
    }
    // separate single-staff parts: bass clef -> left hand, else right; 2 parts -> top/bottom
    const used = partInfo.map((x, i) => (x.hasNotes ? i : -1)).filter((i) => i >= 0);
    if (info.clefs[1] === 'F') return 'L';
    if (used.length >= 2 && pi === used[used.length - 1] && used.length === 2) return 'L';
    return 'R';
  };

  parts.forEach((part, pi) => {
    let divisions = 1, pos = 0, measureStart = 0;
    const lastStart = {}; // voice -> start of previous note, for <chord/>
    const open = new Map(); // tie continuation: `${hand}:${midi}` -> note
    let mi = 0;
    for (const m of kids(part, 'measure')) {
      let maxPos = 0;
      pos = 0;
      for (const el of kids(m)) {
        const name = el.nodeName;
        if (name === 'attributes') {
          if (kid(el, 'divisions')) divisions = +txt(el, 'divisions') || 1;
          const t = kid(el, 'time');
          if (t && pi === 0) { beats = +txt(t, 'beats') || 4; beatType = +txt(t, 'beat-type') || 4; }
          const k = kid(el, 'key');
          if (k && pi === 0 && kid(k, 'fifths')) { fifths = +txt(k, 'fifths'); mode = txt(k, 'mode') || 'major'; }
        } else if (name === 'sound' || name === 'direction') {
          const snd = name === 'sound' ? el : kids(el, 'sound')[0];
          if (snd?.getAttribute('tempo') && bpm == null) bpm = +snd.getAttribute('tempo');
          if (name === 'direction' && bpm == null) {
            const met = el.getElementsByTagName('metronome')[0];
            const pm = met && met.getElementsByTagName('per-minute')[0];
            if (pm && +pm.textContent) bpm = +pm.textContent;
          }
        } else if (name === 'backup') {
          pos -= +txt(el, 'duration') || 0;
        } else if (name === 'forward') {
          pos += +txt(el, 'duration') || 0; maxPos = Math.max(maxPos, pos);
        } else if (name === 'note') {
          if (kid(el, 'grace') || kid(el, 'cue')) continue;
          const dur = +txt(el, 'duration') || 0;
          const voice = txt(el, 'voice') || '1';
          const isChord = !!kid(el, 'chord');
          const start = isChord ? (lastStart[voice] ?? pos) : pos;
          if (!isChord) { lastStart[voice] = pos; pos += dur; maxPos = Math.max(maxPos, pos); }
          const pitch = kid(el, 'pitch');
          if (kid(el, 'rest') || !pitch) continue;
          const hand = handOf(pi, +(txt(el, 'staff') || 1));
          if (!hand) continue;
          const midi = STEP[txt(pitch, 'step')] + Math.round(+(txt(pitch, 'alter') || 0)) + (+txt(pitch, 'octave') + 1) * 12;
          const sBeat = measureStart + (start / divisions) * 4 / 4; // quarter-note beats
          const dBeat = (dur / divisions);
          const ties = kids(el, 'tie').map((t) => t.getAttribute('type'));
          const key = `${hand}:${midi}`;
          const prev = open.get(key);
          if (ties.includes('stop') && prev && Math.abs(prev.start + prev.dur - sBeat) < 0.02) {
            prev.dur += dBeat;
          } else {
            const n = { hand, midi, start: sBeat, dur: dBeat };
            notes.push(n); open.set(key, n);
          }
          if (!ties.includes('start')) open.delete(key);
        }
      }
      const len = maxPos / divisions;
      if (pi === 0) {
        measureStarts.push(measureStart);
        if (mi === 0) firstMeasureLen = len;
        if (mi === 1) fullBar = len;
      }
      measureStart += len || (beats * 4) / beatType;
      mi++;
    }
  });

  return finishSong(notes, {
    title: title || movTitle || workTitle || credit || 'Sheet music',
    bar: (beats * 4) / beatType, fifths, mode, bpm, firstMeasureLen, source: 'sheet-musicxml',
  });
}

// ---------------- MIDI ----------------
export function songFromMIDI(buf, { title } = {}) {
  const d = new DataView(buf instanceof ArrayBuffer ? buf : buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  const str = (o, n) => String.fromCharCode(...new Uint8Array(d.buffer, o, n));
  if (str(0, 4) !== 'MThd') throw new Error('not a MIDI file');
  const ntracks = d.getUint16(10), div = d.getUint16(12);
  if (div & 0x8000) throw new Error('This MIDI file uses SMPTE timing, which is not supported.');
  let o = 8 + d.getUint32(4);
  const tracks = [];
  let bpm = null, beats = 4, beatType = 4, fifths = 0, mode = 'major', name = null;
  for (let t = 0; t < ntracks && o < d.byteLength; t++) {
    if (str(o, 4) !== 'MTrk') break;
    const len = d.getUint32(o + 4); let p = o + 8; const end = p + len; o = end;
    let tick = 0, status = 0;
    const on = new Map(); const out = [];
    const vlq = () => { let v = 0, b; do { b = d.getUint8(p++); v = (v << 7) | (b & 0x7f); } while (b & 0x80); return v; };
    while (p < end) {
      tick += vlq();
      let b = d.getUint8(p);
      if (b & 0x80) { status = b; p++; } else if (!status) break;
      const type = status & 0xf0, ch = status & 0x0f;
      if (status === 0xff) {
        const mt = d.getUint8(p++); const ml = vlq(); const md = p; p += ml;
        if (mt === 0x51 && bpm == null) bpm = 60000000 / ((d.getUint8(md) << 16) | (d.getUint8(md + 1) << 8) | d.getUint8(md + 2));
        else if (mt === 0x58 && tick === 0) { beats = d.getUint8(md); beatType = 2 ** d.getUint8(md + 1); }
        else if (mt === 0x59 && tick === 0) { fifths = d.getInt8(md); mode = d.getUint8(md + 1) ? 'minor' : 'major'; }
        else if (mt === 0x03 && t === 0 && !name) name = str(md, ml).trim();
        status = 0;
      } else if (status === 0xf0 || status === 0xf7) { p += vlq(); status = 0; }
      else if (type === 0x90 || type === 0x80) {
        const note = d.getUint8(p), vel = d.getUint8(p + 1); p += 2;
        const k = ch * 128 + note;
        if (type === 0x90 && vel > 0) { if (!on.has(k)) on.set(k, tick); }
        else if (on.has(k)) { if (ch !== 9) out.push({ midi: note, s: on.get(k), e: tick, ch }); on.delete(k); }
      } else if (type === 0xc0 || type === 0xd0) p += 1;
      else p += 2;
    }
    if (out.length) tracks.push(out);
  }
  if (!tracks.length) throw new Error('No notes found in this MIDI file.');
  // hands: two or more note tracks -> first is right hand, the rest left; one track -> split at middle C
  const notes = [];
  tracks.forEach((tr, ti) => {
    for (const n of tr) {
      const hand = tracks.length >= 2 ? (ti === 0 ? 'R' : 'L') : n.midi >= 60 ? 'R' : 'L';
      notes.push({ hand, midi: n.midi, start: q16(n.s / div), dur: Math.max(0.25, q16((n.e - n.s) / div)) });
    }
  });
  if (tracks.length >= 2) {
    // if the "right hand" track is actually lower, swap
    const avg = (h) => { const xs = notes.filter((n) => n.hand === h); return xs.reduce((a, n) => a + n.midi, 0) / (xs.length || 1); };
    if (avg('R') < avg('L')) notes.forEach((n) => (n.hand = n.hand === 'R' ? 'L' : 'R'));
  }
  return finishSong(notes, { title: title || name || 'MIDI song', bar: (beats * 4) / beatType, fifths, mode, bpm, source: 'sheet-midi' });
}

// ---------------- shared ----------------
function finishSong(rawNotes, { title, bar, fifths, mode, bpm, firstMeasureLen = null, source }) {
  let notes = rawNotes.filter((n) => n.dur > 0 && n.midi >= 21 && n.midi <= 108);
  if (!notes.length) throw new Error('No notes found in this file.');
  // a pickup (short first bar): shift so bar lines land where they do on paper
  const shift = firstMeasureLen && firstMeasureLen < bar - 1e-6 ? bar - firstMeasureLen : 0;
  // group same hand + start + length into one chord
  const groups = new Map();
  for (const n of notes) {
    const start = +(n.start + shift).toFixed(4), dur = +n.dur.toFixed(4);
    const k = `${n.hand}|${start}|${dur}`;
    if (!groups.has(k)) groups.set(k, { hand: n.hand, midi: [], start, dur });
    const g = groups.get(k); if (!g.midi.includes(n.midi)) g.midi.push(n.midi);
  }
  const piano = [...groups.values()].sort((a, b) => a.start - b.start || (a.hand === 'R' ? -1 : 1));
  piano.forEach((g) => g.midi.sort((a, b) => a - b));
  // melody = top right-hand note at each moment (used for key/range and older views)
  const melody = [];
  for (const g of piano) {
    if (g.hand !== 'R') continue;
    const top = g.midi[g.midi.length - 1];
    const last = melody[melody.length - 1];
    if (last && last.start === g.start) { if (top > last.midi) { last.midi = top; last.dur = g.dur; } continue; }
    melody.push({ midi: top, start: g.start, dur: g.dur });
  }
  const end = piano.reduce((m, g) => Math.max(m, g.start + g.dur), 0);
  const minor = mode === 'minor';
  const tonic = minor ? (MAJOR_TONIC(fifths) + 9) % 12 : MAJOR_TONIC(fifths);
  return {
    id: 's' + Date.now().toString(36),
    title: String(title).slice(0, 120),
    created: Date.now(),
    source,
    settings: { difficulty: 'normal', hands: 'R', mode: 'wait', speed: 0.75, transpose: 0, names: true, lenient: true },
    sheet: {
      bpm: Math.round(bpm || 90), beatsPerBar: bar, flats: fifths < 0,
      key: { tonic, mode: minor ? 'minor' : 'major' },
      melody, chords: chordsFromNotes(piano, Math.ceil(end / bar), bar), piano,
    },
  };
}

// chord symbols (major/minor) every half bar, from the notes themselves
export function chordsFromNotes(piano, bars, bpb = 4) {
  const tmpl = [];
  for (let root = 0; root < 12; root++) {
    for (const [quality, iv] of [['maj', [0, 4, 7]], ['min', [0, 3, 7]]]) {
      const t = new Array(12).fill(0); iv.forEach((k, i) => (t[(root + k) % 12] = [1, 0.9, 0.8][i]));
      const n = Math.hypot(...t); tmpl.push({ root, quality, t: t.map((x) => x / n) });
    }
  }
  // half bars in 4/4 and 2/2; whole bars in 3/4, 6/8 and other odd meters
  const half = bpb % 2 === 0 && bpb >= 4 ? bpb / 2 : bpb, chords = [];
  for (let seg = 0; seg < (bars * bpb) / half; seg++) {
    const s0 = seg * half, s1 = s0 + half;
    const pc = new Array(12).fill(0), bass = new Array(12).fill(0);
    for (const n of piano) {
      const ov = Math.min(s1, n.start + n.dur) - Math.max(s0, n.start);
      if (ov <= 0) continue;
      for (const m of n.midi) pc[m % 12] += ov;
      if (n.hand === 'L') bass[Math.min(...n.midi) % 12] += ov;
    }
    const norm = Math.hypot(...pc); if (!norm) continue;
    const bs = bass.reduce((a, b) => a + b, 0) || 1;
    let best = null, bestV = -1;
    for (const c of tmpl) {
      const v = c.t.reduce((a, x, i) => a + x * pc[i] / norm, 0) + 0.3 * bass[c.root] / bs;
      if (v > bestV) { bestV = v; best = c; }
    }
    const last = chords[chords.length - 1];
    if (last && last.root === best.root && last.quality === best.quality && Math.abs(last.start + last.dur - s0) < 1e-6 && s0 % bpb !== 0) last.dur += half;
    else chords.push({ root: best.root, quality: best.quality, start: s0, dur: half });
  }
  return chords;
}

// ---------------- .mxl (zipped MusicXML) ----------------
export async function unzipMXL(buf) {
  const d = new DataView(buf);
  let eocd = -1;
  for (let i = d.byteLength - 22; i >= Math.max(0, d.byteLength - 65557); i--) if (d.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('not a zip file');
  const count = d.getUint16(eocd + 10, true); let p = d.getUint32(eocd + 16, true);
  const files = {};
  const dec = new TextDecoder();
  for (let k = 0; k < count; k++) {
    const method = d.getUint16(p + 10, true), csize = d.getUint32(p + 20, true);
    const nlen = d.getUint16(p + 28, true), xlen = d.getUint16(p + 30, true), clen = d.getUint16(p + 32, true);
    const local = d.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(buf, p + 46, nlen));
    p += 46 + nlen + xlen + clen;
    const lh = local + 30 + d.getUint16(local + 26, true) + d.getUint16(local + 28, true);
    files[name] = { method, data: new Uint8Array(buf, lh, csize) };
  }
  const read = async (f) => {
    if (f.method === 0) return dec.decode(f.data);
    if (f.method !== 8) throw new Error('unsupported zip compression');
    const s = new Blob([f.data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return await new Response(s).text();
  };
  let target = null;
  if (files['META-INF/container.xml']) {
    const m = /full-path="([^"]+)"/.exec(await read(files['META-INF/container.xml']));
    if (m && files[m[1]]) target = m[1];
  }
  target ||= Object.keys(files).find((n) => !n.startsWith('META-INF') && /\.(musicxml|xml)$/i.test(n));
  if (!target) throw new Error('No MusicXML inside this .mxl file.');
  return read(files[target]);
}

export const SHEET_EXT = /\.(musicxml|xml|mxl|mid|midi)$/i;
export const IMAGE_EXT = /\.(png|jpe?g|webp|bmp|tiff?|heic|pdf)$/i;

// Browser entry point: File -> song (MusicXML or MIDI). `xmlText` lets the desktop OMR path reuse it.
export async function songFromSheetFile(file, { xmlText = null, parser = new DOMParser() } = {}) {
  const base = (file?.name || '').replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim();
  if (xmlText == null && /\.midi?$/i.test(file.name)) {
    const song = songFromMIDI(await file.arrayBuffer());
    if (song.title === 'MIDI song' && base) song.title = base;
    return song;
  }
  let text = xmlText;
  if (text == null) {
    const buf = await file.arrayBuffer();
    const head = new Uint8Array(buf, 0, 4);
    text = head[0] === 0x50 && head[1] === 0x4b ? await unzipMXL(buf) : new TextDecoder().decode(buf);
  }
  const doc = parser.parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('not MusicXML');
  const song = songFromMusicXML(doc);
  if (song.title === 'Sheet music' && base) song.title = base;
  return song;
}
