// Shared AudioContext + the piano sound (Salamander Grand Piano samples, with a small
// synth as a fallback while they load or where they can't be loaded).
import { midiToHz } from './dsp.js';

let ctx = null, master = null, wave = null;

export function audioCtx() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    ctx = new AC({ latencyHint: 'interactive' });
    master = ctx.createGain();
    master.gain.value = 0.5;
    const comp = ctx.createDynamicsCompressor();
    master.connect(comp).connect(ctx.destination);
    // a few decaying harmonics give a soft, piano-ish timbre
    const real = new Float32Array([0, 1, 0.55, 0.3, 0.18, 0.1, 0.06, 0.03]);
    wave = ctx.createPeriodicWave(real, new Float32Array(real.length));
    loadPiano();
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

// iOS: let audio play with the ringer switch on silent, and share the session with the mic.
export function setAudioSession(type) {
  try { if (navigator.audioSession) navigator.audioSession.type = type; } catch { /* not supported */ }
}

const live = new Map(); // midi -> count of sounding synth voices (to ignore our own sound in the mic)
export function soundingNotes() { return live; }

// ---- sampled piano ----
// One recorded note every 3 semitones (A0 .. C8); the notes in between are re-pitched.
const SAMPLE_NAMES = ['C', 'Ds', 'Fs', 'A'];
const SAMPLE_MIDIS = [];
for (let m = 21; m <= 108; m += 3) SAMPLE_MIDIS.push(m);
const sampleName = (m) => SAMPLE_NAMES[(m % 12) / 3] + (Math.floor(m / 12) - 1);
const samples = new Map(); // midi -> AudioBuffer
let pianoBytes = null, pianoLoading = null;

// Fetch the sample files early (no audio context needed yet).
export function prefetchPiano() {
  if (pianoBytes) return pianoBytes;
  const base = new URL('vendor/piano/', document.baseURI); // the app page sits at the site root
  pianoBytes = SAMPLE_MIDIS.map((m) => fetch(new URL(sampleName(m) + '.mp3', base)).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null));
  return pianoBytes;
}
function loadPiano() {
  if (pianoLoading) return pianoLoading;
  let list;
  try { list = prefetchPiano(); } catch { return (pianoLoading = Promise.resolve()); }
  pianoLoading = Promise.all(list.map(async (p, i) => {
    const bytes = await p; if (!bytes) return;
    try {
      const buf = await new Promise((res, rej) => { const r = ctx.decodeAudioData(bytes.slice(0), res, rej); if (r?.then) r.then(res, rej); });
      samples.set(SAMPLE_MIDIS[i], buf);
    } catch { /* keep the synth for this range */ }
  }));
  return pianoLoading;
}
export function pianoReady() { return samples.size > 0; }

function nearestSample(midi) {
  let best = null, bd = 99;
  for (const m of samples.keys()) { const d = Math.abs(m - midi); if (d < bd) { bd = d; best = m; } }
  return bd <= 6 ? best : null;
}

function trackLive(midi, t, len) {
  const c = ctx;
  const startDelay = (t - c.currentTime) * 1000;
  setTimeout(() => live.set(midi, (live.get(midi) || 0) + 1), startDelay);
  setTimeout(() => { const n = (live.get(midi) || 1) - 1; if (n <= 0) live.delete(midi); else live.set(midi, n); }, startDelay + (len + 0.35) * 1000);
}

export function playNote(midi, when = 0, dur = 0.5, vel = 0.7) {
  const c = audioCtx();
  const t = Math.max(c.currentTime, when || c.currentTime);
  const sm = nearestSample(midi);
  if (sm != null) {
    const src = c.createBufferSource();
    src.buffer = samples.get(sm);
    src.playbackRate.value = 2 ** ((midi - sm) / 12);
    // softer notes are also a little darker, like a real piano
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 1800 + 14000 * vel * vel;
    const g = c.createGain();
    const len = Math.max(0.2, dur);
    const level = 1.1 * vel ** 1.3;
    g.gain.setValueAtTime(level, t);
    g.gain.setValueAtTime(level, t + len);
    g.gain.setTargetAtTime(0.0001, t + len, 0.09); // key released: the damper stops the string
    src.connect(lp).connect(g).connect(master);
    src.start(t);
    src.stop(t + len + 0.6);
    trackLive(midi, t, len);
    return src;
  }
  const osc = c.createOscillator();
  osc.setPeriodicWave(wave);
  osc.frequency.value = midiToHz(midi);
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.setValueAtTime(Math.min(9000, midiToHz(midi) * 8), t);
  lp.frequency.exponentialRampToValueAtTime(Math.max(400, midiToHz(midi) * 2), t + 1.5);
  const g = c.createGain();
  const peak = 0.35 * vel;
  const len = Math.max(0.15, dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + 0.008);
  g.gain.exponentialRampToValueAtTime(peak * 0.35, t + Math.min(len, 0.6));
  g.gain.setValueAtTime(peak * 0.35 * Math.exp(-Math.max(0, len - 0.6)), t + len);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len + 0.25);
  osc.connect(lp).connect(g).connect(master);
  osc.start(t);
  osc.stop(t + len + 0.3);
  trackLive(midi, t, len);
  return osc;
}

// Decode any audio file/blob and convert to mono Float32 at the given rate.
export async function decodeToMono(arrayBuffer, rate) {
  const c = audioCtx();
  const buf = await new Promise((res, rej) => {
    const p = c.decodeAudioData(arrayBuffer, res, rej);
    if (p && p.then) p.then(res, rej);
  });
  const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const len = Math.ceil(buf.duration * rate);
  const off = new OAC(1, len, rate);
  const src = off.createBufferSource();
  src.buffer = buf;
  src.connect(off.destination);
  src.start();
  const out = await off.startRendering();
  return { samples: out.getChannelData(0), duration: buf.duration };
}
