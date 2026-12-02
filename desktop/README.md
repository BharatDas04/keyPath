# KeyPath for Windows

The Windows version turns a YouTube link into a two-hand piano part. It uses Pop2Piano, an AI model trained to make piano covers of pop songs, and it all runs on your own PC. The app opens in your browser as usual: sheet music, play along with the mic, slow down, and edit notes.

## Install (once)

1. On GitHub, click **Code → Download ZIP**, then unzip it somewhere, for example `Documents\keyPath`.
2. Open the `desktop` folder and double-click **Setup.bat**.
   - It installs Python 3.11 if you don't have it.
   - It installs the AI libraries (about 2 to 3 GB) and downloads the model (about 1 GB).
   - It takes 10 to 30 minutes.
   - If Windows says "Windows protected your PC", click **More info → Run anyway**.
3. When it finishes, there's a **KeyPath** shortcut on your Desktop.

## Use

- Double-click **KeyPath**. A black window opens, then the app opens in your browser. Keep the black window open while you use the app.
- Open **Add a song**, paste a YouTube link, then click **Make the piano sheet from this link**.
  - With an NVIDIA graphics card, a song takes about a minute.
  - Without one, it takes a few minutes.
- You can also choose an audio file (mp3, m4a, wav) in step 2.
- Each song is also saved in `desktop\songs`.
- **Moving a song to your iPhone or iPad:** open the song's ⚙ settings, click **Save song file**, then send the file to your phone. On the phone, open the web app and tap **Import a song file** on the home screen.

## Sheet music (photos and PDFs)

- On the home screen, click **Add sheet music** and pick a PDF, or one or more photos of the pages (JPG or PNG).
  - Each page takes about 10 seconds.
  - Several photos are joined into one song, in the order you pick them.
- The reader is [homr](https://github.com/liebharc/homr), an open-source sheet music reader. Setup installs it in `desktop\.venv-omr`.
- **What works best:** printed piano music shot straight on, flat, in good light, one page per photo.
- **What reads less well:** handwritten music, very dense pages, and photos taken at an angle or in shadow.
- **Not supported yet:** repeat signs and endings (the music is played once, as written). Tuplets get rounded.
- To fix a wrong note, open ⚙ and turn on **Fix notes**.
- MusicXML (.musicxml, .mxl) and MIDI (.mid) files don't need the reader. They also work in the iPhone/iPad version.

## If something goes wrong

- **Setup stopped with an error:** take a screenshot of the black window.
- **"YouTube refused the download":** run Setup.bat again. This updates the downloader.
- **Test mode without the sheet reader:** `set KEYPATH_FAKE_OMR=..\test\sheet-waltz.musicxml`.
- **Test mode without the AI:** `set KEYPATH_FAKE=..\test\desktop-sample.json` before running `KeyPath.bat`.
