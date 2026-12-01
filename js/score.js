// Grand-staff renderer: draws an arrangement as one long horizontal SVG strip
// that scrolls past a fixed playhead.
import { GLYPHS } from './glyphs.js';

const NS = 'http://www.w3.org/2000/svg';
const SP = 10; // staff space in px
const HALF = SP / 2;
const TREBLE_BOTTOM = 96; // y of the E4 line
const BASS_BOTTOM = 196; // y of the G2 line
export const SCORE_HEIGHT = 236;
const X0 = 24;

const SHARP_L = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6], SHARP_A = [0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0];
const FLAT_L = [0, 1, 1, 2, 2, 3, 4, 4, 5, 5, 6, 6], FLAT_A = [0, -1, 0, -1, 0, 0, -1, 0, -1, 0, -1, 0];
const LETTERS = 'CDEFGAB';

export function spell(midi, flats) {
  const pc = ((midi % 12) + 12) % 12;
  const oct = Math.floor(midi / 12) - 1;
  const letter = (flats ? FLAT_L : SHARP_L)[pc];
  const acc = (flats ? FLAT_A : SHARP_A)[pc];
  // Cb/B# style octave wrap is not needed with these tables
  return { letter, acc, d: oct * 7 + letter, name: LETTERS[letter] + (acc > 0 ? '♯' : acc < 0 ? '♭' : '') };
}

const yOf = (d, staff) => (staff === 'R' ? TREBLE_BOTTOM - (d - 30) * HALF : BASS_BOTTOM - (d - 18) * HALF);

function el(tag, attrs = {}, parent) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (parent) parent.appendChild(e);
  return e;
}
const glyph = (name, x, y, parent, cls = 'glyph') => el('path', { d: GLYPHS[name], transform: `translate(${x.toFixed(1)},${y.toFixed(1)})`, class: cls }, parent);

const NOTE_VALUES = [4, 3, 2, 1.5, 1, 0.75, 0.5, 0.25];
const REST_VALUES = [4, 2, 1, 0.5, 0.25];
function decompose(dur, values, start, bar) {
  // split a duration into printable values, keeping pieces aligned to beats where possible
  const out = [];
  let rem = Math.round(dur * 4) / 4, s = start;
  while (rem > 0.01) {
    let v = values.find((x) => x <= rem + 1e-6 && (x < 1 || (s % 1 === 0))) ?? values[values.length - 1];
    if (v === 0.75 && s % 0.5 !== 0) v = 0.25;
    // avoid a dotted value straddling the middle of the bar in 4/4
    if (bar === 4 && v === 3 && s % 4 !== 0) v = 2;
    if (bar === 4 && v === 2 && s % 2 !== 0) v = 1;
    if (v === 4 && s % 4 !== 0) v = 2;
    out.push([s, v]);
    s += v; rem -= v;
  }
  return out;
}

export function drawClefs(svg) {
  svg.setAttribute('viewBox', `0 0 70 ${SCORE_HEIGHT}`);
  for (const bottom of [TREBLE_BOTTOM, BASS_BOTTOM]) for (let i = 0; i < 5; i++) el('line', { x1: 0, x2: 70, y1: bottom - i * SP, y2: bottom - i * SP, class: 'staff-line' }, svg);
  el('line', { x1: 1, x2: 1, y1: TREBLE_BOTTOM - 4 * SP, y2: BASS_BOTTOM, class: 'bar-line' }, svg);
  glyph('gClef', 8, yOf(32, 'R'), svg);
  glyph('fClef', 8, yOf(24, 'L'), svg);
}

export function createScore(svg, arrangement, { flats = false, ppb = 64 } = {}) {
  svg.innerHTML = '';
  const bpb = arrangement.beatsPerBar;
  const bars = arrangement.bars;
  const width = X0 + bars * bpb * ppb + 40;
  svg.setAttribute('viewBox', `0 0 ${width} ${SCORE_HEIGHT}`);
  svg.setAttribute('width', width);
  svg.setAttribute('height', SCORE_HEIGHT);
  svg.style.width = width + 'px';
  const xOf = (beat) => X0 + beat * ppb + 14;
  const gStaff = el('g', { class: 'staves' }, svg);
  for (const bottom of [TREBLE_BOTTOM, BASS_BOTTOM]) for (let i = 0; i < 5; i++) el('line', { x1: 0, x2: width, y1: bottom - i * SP, y2: bottom - i * SP, class: 'staff-line' }, gStaff);
  for (let b = 0; b <= bars; b++) {
    const x = X0 + b * bpb * ppb;
    el('line', { x1: x, x2: x, y1: TREBLE_BOTTOM - 4 * SP, y2: BASS_BOTTOM, class: b === bars ? 'bar-line end' : 'bar-line' }, gStaff);
    if (b < bars) { const t = el('text', { x: x + 3, y: TREBLE_BOTTOM - 4 * SP - 28, class: 'bar-num' }, gStaff); t.textContent = b + 1; }
  }

  const gNotes = el('g', { class: 'notes' }, svg);
  const byStart = new Map();
  const register = (start, node) => { if (!byStart.has(start)) byStart.set(start, []); byStart.get(start).push(node); };

  // accidental state per bar & staff
  const accState = { R: new Map(), L: new Map() };
  let curBar = -1;

  const notes = [...arrangement.notes].sort((a, b) => a.start - b.start);
  const lastPieceEnd = { R: null, L: null }; // for ties

  for (const n of notes) {
    const bar = Math.floor(n.start / bpb + 1e-6);
    if (bar !== curBar) { curBar = bar; accState.R.clear(); accState.L.clear(); }
    const staff = n.hand;
    const heads = n.midi.map((m) => ({ midi: m, ...spell(m, flats) })).sort((a, b) => a.d - b.d);
    const mid = staff === 'R' ? 34 : 22; // middle line
    const avg = heads.reduce((s, h) => s + h.d, 0) / heads.length;
    const up = avg < mid;
    const g = el('g', { class: `note hand-${staff}`, 'data-start': n.start }, gNotes);
    register(n.start, g);
    if (n.label) {
      const t = el('text', { x: xOf(n.start) - 6, y: TREBLE_BOTTOM - 4 * SP - 14, class: 'chord-name' }, gNotes);
      t.textContent = n.label;
    }
    const pieces = decompose(n.dur, NOTE_VALUES, n.start, bpb);
    pieces.forEach(([s, v], pi) => {
      const x = xOf(s);
      const showAcc = pi === 0;
      // ledger lines
      const minD = heads[0].d, maxD = heads[heads.length - 1].d;
      const [lo, hi] = staff === 'R' ? [30, 38] : [18, 26];
      for (let d = lo - 2; d >= minD; d -= 2) el('line', { x1: x - 10, x2: x + 10, y1: yOf(d, staff), y2: yOf(d, staff), class: 'ledger' }, g);
      for (let d = hi + 2; d <= maxD; d += 2) el('line', { x1: x - 10, x2: x + 10, y1: yOf(d, staff), y2: yOf(d, staff), class: 'ledger' }, g);
      let prevD = -99, shifted = false;
      const headYs = [];
      heads.forEach((h) => {
        const y = yOf(h.d, staff);
        headYs.push(y);
        let hx = x;
        if (h.d - prevD === 1 && !shifted) { hx = up ? x + 11 : x - 11; shifted = true; } else shifted = false;
        prevD = h.d;
        if (showAcc && !n.tied) {
          const cur = accState[staff].get(h.d) ?? 0;
          if (cur !== h.acc) {
            glyph(h.acc > 0 ? 'sharp' : h.acc < 0 ? 'flat' : 'natural', x - 22, y, g, 'glyph acc');
            accState[staff].set(h.d, h.acc);
          }
        }
        const hollow = v >= 2;
        const rx = v === 4 ? 7.2 : 6.2;
        el('ellipse', { cx: hx, cy: y, rx, ry: 4.4, transform: `rotate(-20 ${hx} ${y})`, class: hollow ? 'head hollow' : 'head' }, g);
        const t = el('text', { x: hx, y: y + 2.6, class: hollow ? 'nn hollow' : 'nn' }, g);
        t.textContent = h.name.replace(/[♯♭]/, '');
      });
      if (v < 4) {
        const top = Math.min(...headYs), bot = Math.max(...headYs);
        if (up) {
          const sx = x + 5.6, sy = top - 34;
          el('line', { x1: sx, x2: sx, y1: bot, y2: sy, class: 'stem' }, g);
          if (v === 0.5 || v === 0.75) glyph('flag8Up', sx - 0.6, sy, g);
          if (v === 0.25) glyph('flag16Up', sx - 0.6, sy, g);
        } else {
          const sx = x - 5.6, sy = bot + 34;
          el('line', { x1: sx, x2: sx, y1: top, y2: sy, class: 'stem' }, g);
          if (v === 0.5 || v === 0.75) glyph('flag8Down', sx - 0.6, sy, g);
          if (v === 0.25) glyph('flag16Down', sx - 0.6, sy, g);
        }
      }
      if (v === 0.75 || v === 1.5 || v === 3) heads.forEach((h) => { const y = yOf(h.d, staff); el('circle', { cx: x + 11, cy: h.d % 2 === (staff === 'R' ? 0 : 0) ? y - 3 : y, r: 1.8, class: 'dot' }, g); });
      // tie from previous piece
      const prev = pi > 0 ? xOf(pieces[pi - 1][0]) : (n.tied && lastPieceEnd[staff] !== null ? lastPieceEnd[staff] : null);
      if (prev !== null) heads.forEach((h) => {
        const y = yOf(h.d, staff) + (up ? 7 : -7);
        const c = up ? y + 6 : y - 6;
        el('path', { d: `M${prev + 7} ${y} Q${(prev + x) / 2} ${c} ${x - 7} ${y}`, class: 'tie' }, g);
      });
    });
    lastPieceEnd[staff] = xOf(pieces[pieces.length - 1][0]);
  }

  // rests
  for (const staff of ['R', 'L']) {
    const occ = notes.filter((n) => n.hand === staff).map((n) => [n.start, n.start + n.dur]);
    for (let b = 0; b < bars; b++) {
      const b0 = b * bpb, b1 = b0 + bpb;
      const inBar = occ.filter(([s, e]) => e > b0 && s < b1).sort((a, c) => a[0] - c[0]);
      let t = b0;
      const gaps = [];
      for (const [s, e] of inBar) { if (s > t + 1e-6) gaps.push([t, s]); t = Math.max(t, e); }
      if (t < b1 - 1e-6) gaps.push([t, b1]);
      for (const [s, e] of gaps) {
        if (e - s >= bpb - 1e-6) { drawRest(svg, gNotes, xOf(s) + (bpb * ppb) / 2 - 20, 4, staff); continue; }
        for (const [rs, v] of decompose(e - s, REST_VALUES, s, bpb)) drawRest(svg, gNotes, xOf(rs), v, staff);
      }
    }
  }

  return { svg, width, xOf, byStart, ppb };
}

function drawRest(svg, parent, x, v, staff) {
  const midY = yOf(staff === 'R' ? 34 : 22, staff);
  if (v === 4) el('rect', { x: x - 6, y: midY - SP, width: 12, height: 5, class: 'rest' }, parent);
  else if (v === 2) el('rect', { x: x - 6, y: midY - 5, width: 12, height: 5, class: 'rest' }, parent);
  else if (v === 1) glyph('restQuarter', x - 5, midY, parent, 'glyph rest');
  else if (v === 0.5) glyph('restEighth', x - 4, midY, parent, 'glyph rest');
  else glyph('rest16th', x - 4, midY, parent, 'glyph rest');
}
