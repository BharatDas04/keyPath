// Small DSP toolkit shared by the transcriber (offline) and the live mic listener.
// Pure JS, no dependencies, works in browsers and Node.

export const A4 = 440;
export const midiToHz = (m) => A4 * Math.pow(2, (m - 69) / 12);
export const hzToMidi = (f) => 69 + 12 * Math.log2(f / A4);

// In-place iterative radix-2 complex FFT. re/im are Float32Arrays of length n (power of two).
const twiddleCache = new Map();
function twiddles(n) {
  let t = twiddleCache.get(n);
  if (!t) {
    const cos = new Float32Array(n / 2), sin = new Float32Array(n / 2);
    for (let i = 0; i < n / 2; i++) {
      cos[i] = Math.cos((-2 * Math.PI * i) / n);
      sin[i] = Math.sin((-2 * Math.PI * i) / n);
    }
    t = { cos, sin };
    twiddleCache.set(n, t);
  }
  return t;
}

export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  const { cos, sin } = twiddles(n);
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1, step = n / size;
    for (let i = 0; i < n; i += size) {
      for (let j = 0, k = 0; j < half; j++, k += step) {
        const a = i + j, b = a + half;
        const tr = re[b] * cos[k] - im[b] * sin[k];
        const ti = re[b] * sin[k] + im[b] * cos[k];
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
      }
    }
  }
}

const hannCache = new Map();
export function hann(n) {
  let w = hannCache.get(n);
  if (!w) {
    w = new Float32Array(n);
    for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
    hannCache.set(n, w);
  }
  return w;
}

// Magnitude spectrum of a frame (length n, power of two). Returns Float32Array(n/2).
export function magnitudeSpectrum(frame, n = frame.length) {
  const w = hann(n);
  const re = new Float32Array(n), im = new Float32Array(n);
  for (let i = 0; i < n; i++) re[i] = (frame[i] || 0) * w[i];
  fft(re, im);
  const mag = new Float32Array(n / 2);
  for (let i = 0; i < n / 2; i++) mag[i] = Math.hypot(re[i], im[i]);
  return mag;
}

// Short-time Fourier transform magnitudes. Yields arrays of frames.
export function stft(signal, n, hop, onProgress) {
  const frames = [];
  const count = Math.max(1, Math.floor((signal.length - n) / hop) + 1);
  const buf = new Float32Array(n);
  for (let f = 0; f < count; f++) {
    const off = f * hop;
    for (let i = 0; i < n; i++) buf[i] = signal[off + i] || 0;
    frames.push(magnitudeSpectrum(buf, n));
    if (onProgress && f % 200 === 0) onProgress(f / count);
  }
  return frames;
}

// Linear-interpolating resampler (good enough after a low-pass; used in Node tests).
export function resample(x, fromRate, toRate) {
  if (fromRate === toRate) return x;
  const ratio = fromRate / toRate;
  // crude box low-pass when downsampling
  let src = x;
  if (ratio > 1) {
    const k = Math.round(ratio);
    src = new Float32Array(x.length);
    let acc = 0;
    for (let i = 0; i < x.length; i++) {
      acc += x[i];
      if (i >= k) acc -= x[i - k];
      src[i] = acc / k;
    }
  }
  const out = new Float32Array(Math.floor(x.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const p = i * ratio, i0 = Math.floor(p), fr = p - i0;
    out[i] = (src[i0] || 0) * (1 - fr) + (src[i0 + 1] || 0) * fr;
  }
  return out;
}

// Harmonic salience for a MIDI pitch given a magnitude spectrum.
// Sums the peak magnitude near each of the first `harmonics` partials.
export function salience(mag, sampleRate, n, midi, harmonics = 6, decay = 0.8) {
  const f0 = midiToHz(midi);
  const binHz = sampleRate / n;
  let s = 0, w = 1;
  for (let h = 1; h <= harmonics; h++) {
    const f = f0 * h;
    const b = f / binHz;
    if (b >= mag.length - 2) break;
    // search +-~35 cents around the partial (at least one bin)
    const tol = Math.max(1, Math.round((b * 0.02)));
    let peak = 0;
    for (let k = Math.max(1, Math.floor(b) - tol); k <= Math.ceil(b) + tol; k++) {
      if (mag[k] > peak) peak = mag[k];
    }
    s += w * peak;
    w *= decay;
  }
  return s;
}

export const NOTE_NAMES_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const NOTE_NAMES_FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
export function midiName(m, flats = false) {
  const names = flats ? NOTE_NAMES_FLAT : NOTE_NAMES_SHARP;
  return names[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
}
