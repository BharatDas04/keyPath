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
