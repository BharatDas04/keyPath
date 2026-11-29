// Shared AudioContext + a small piano-like synth for demos and tapping the on-screen keys.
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

export function playNote(midi, when = 0, dur = 0.5, vel = 0.7) {
  const c = audioCtx();
  const t = Math.max(c.currentTime, when || c.currentTime);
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
  const startDelay = (t - c.currentTime) * 1000;
  setTimeout(() => live.set(midi, (live.get(midi) || 0) + 1), startDelay);
  setTimeout(() => { const n = (live.get(midi) || 1) - 1; if (n <= 0) live.delete(midi); else live.set(midi, n); }, startDelay + (len + 0.35) * 1000);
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
