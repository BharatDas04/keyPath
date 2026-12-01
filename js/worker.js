// Runs the transcriber off the main thread so the UI stays responsive.
import { transcribe } from './transcribe.js';

self.onmessage = (e) => {
  try {
    const sheet = transcribe(e.data.samples, {
      notes: e.data.notes,
      onProgress: (p, label) => self.postMessage({ type: 'progress', p, label }),
    });
    self.postMessage({ type: 'done', sheet });
  } catch (err) {
    self.postMessage({ type: 'error', message: String(err && err.message || err) });
  }
};
