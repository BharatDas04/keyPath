# KeyPath (working name)

A web app for iPhone and iPad that turns a song into two-hand piano sheet music and listens while you play.

- **Add a song:** paste a YouTube link (for reference and the title), then let the app hear the song, either by recording it through the mic while the video plays, or from an audio file.
- **Transcription (on the device):** beat tracking, chord recognition (left hand) and melody tracking (right hand), quantised to a 4/4 grid. No server, nothing uploaded.
- **Play along:** grand-staff score scrolls past a playhead. *Wait* mode stops on every note until you play it; *Tempo* mode keeps the beat and stops when you miss or play a wrong note.
- **Mic note recognition:** polyphonic pitch detection on the live mic (single notes and chords).
- Pick right hand, left hand or both; left-hand difficulty (single notes, chords, bass + chord); speed; transpose; fix wrong notes or chords by tapping them.

No build step: plain ES modules. Serve the folder over HTTPS (the mic needs a secure origin) and open it in Safari, then Share > Add to Home Screen.

```
python3 -m http.server 8080   # local testing at http://localhost:8080
node test/transcribe.test.mjs # transcriber on synthetic songs
node test/listen.test.mjs     # mic note detection on synthetic piano tones
```

Known limits: YouTube audio can't be downloaded by the app (YouTube's terms and Safari both prevent it). Transcription of real recordings is approximate, especially the melody; chords are more reliable. Assumes 4/4 and a steady tempo.

Music glyphs: Bravura font outlines, SIL Open Font License 1.1.

## Sheet music

Use **Add sheet music** on the home screen.
- **MusicXML (.musicxml, .mxl) and MIDI (.mid):** read directly in the app, on any device. MuseScore and most notation apps can save these.
- **Photos and PDFs:** read by the Windows app (see below).

In play-along you can use ⏮ ◀ ▶ (or the Home and arrow keys) to move by bar, or tap any note to start from there.

## Sync between devices

Songs can sync between your devices through a free Supabase project. To set it up:
1. Run `sync/supabase-setup.sql` in the project's SQL Editor.
2. Put the project URL and its public (anon) key in `js/sync-config.js`.

In the app, open **Sync devices**, then open the sync link once on each of your other devices. There are no accounts: the link is the key, so keep it private.

## Windows app

For much better notes, the Windows version uses the Pop2Piano AI model on your PC. See [desktop/README.md](desktop/README.md).

## Note finder (Basic Pitch)

When adding a song, the app first runs Spotify's [Basic Pitch](https://github.com/spotify/basic-pitch-ts) model (Apache-2.0) on the phone via TensorFlow.js (`vendor/`, loaded on first use, ~1.4 MB). The melody is picked from its notes, favouring loud, long and "sung" notes (pitch wobble/vibrato). If the model can't load, the built-in signal-processing method is used.

On a synthetic test song with a singer, piano, bass, drums and reverb (`node test/realistic.mjs test`, then `node test/compare.mjs test/realistic`), melody accuracy went from 58% to 76%; chords stayed at 97%.

Rebuild `vendor/basicpitch.js`: bundle `tools/basicpitch-entry.js` with esbuild, aliasing `@tensorflow/tfjs` to `tools/tfshim.js` (uses the global `tf` from `vendor/tf.min.js`, tfjs 3.21.0).

## Credits

- Piano sound: [Salamander Grand Piano](https://creativecommons.org/licenses/by/3.0/) by Alexander Holm (CC BY 3.0), MP3s from the Tone.js project. See `vendor/piano/LICENSE.txt`.
