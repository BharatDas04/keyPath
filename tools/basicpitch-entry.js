// Bundled by tools/build-vendor.sh into vendor/basicpitch.js (exposes window.KPBasicPitch).
// Wraps Spotify's Basic Pitch (Apache-2.0) note-transcription model.
import { BasicPitch, outputToNotesPoly, noteFramesToTime, addPitchBendsToNoteEvents } from '@spotify/basic-pitch';

let modelPromise = null;

// samples: Float32Array, mono, 22050 Hz. Returns [{midi, start, dur, amp}] in seconds.
async function run(samples, modelUrl, onProgress = () => {}) {
  const tf = globalThis.tf;
  try { await tf.setBackend('webgl'); } catch { /* fall back to whatever is available */ }
  await tf.ready();
  modelPromise ||= tf.loadGraphModel(modelUrl);
  const bp = new BasicPitch(modelPromise);
  const frames = [], onsets = [], contours = [];
  await bp.evaluateModel(samples, (f, o, c) => { frames.push(...f); onsets.push(...o); contours.push(...c); }, onProgress);
  // onset threshold, frame threshold, min note length (frames, ~11.6 ms each)
  const notes = noteFramesToTime(addPitchBendsToNoteEvents(contours, outputToNotesPoly(frames, onsets, 0.45, 0.3, 8)));
  // bend: spread of the pitch-bend curve (in 1/3 semitones); singing and vibrato wobble, piano doesn't
  return notes.map((n) => {
    const pb = n.pitchBends || [];
    let m = 0; for (const v of pb) m += v; m /= pb.length || 1;
    let sd = 0; for (const v of pb) sd += (v - m) ** 2; sd = Math.sqrt(sd / (pb.length || 1));
    return { midi: n.pitchMidi, start: n.startTimeSeconds, dur: n.durationSeconds, amp: n.amplitude, bend: Math.round(sd * 100) / 100 };
  });
}

globalThis.KPBasicPitch = { run };
