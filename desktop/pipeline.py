"""KeyPath desktop pipeline: song audio -> two-hand piano arrangement -> KeyPath song JSON.

Steps
  1. get audio: a YouTube link (downloaded with yt-dlp, on this computer, for personal practice)
     or a local audio/video file; decoded to mono float32 with the bundled ffmpeg.
  2. Pop2Piano (sweetcocoa/pop2piano, via Hugging Face transformers) writes a piano cover as MIDI.
     Its feature extractor normally needs `essentia`, which has no Windows build, so the beat
     tracking step is replaced with librosa's.
  3. the MIDI is put on a beat grid, split into right/left hand and written in the format the
     KeyPath web app reads (sheet.piano), plus melody + chord symbols for older app versions.

Run directly:  python pipeline.py <youtube-url-or-audio-file> [out.json]
"""
from __future__ import annotations

import json
import math
import os
import re
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Callable, Optional

import numpy as np

HERE = Path(__file__).resolve().parent
MODEL_ID = "sweetcocoa/pop2piano"
SR_IN = 44100  # Pop2Piano's reference rate for rhythm analysis

Progress = Callable[[float, str], None]


def _noop(p: float, label: str) -> None:
    pass


# ---------------------------------------------------------------- audio
def ffmpeg_exe() -> str:
    import imageio_ffmpeg
    return imageio_ffmpeg.get_ffmpeg_exe()


def youtube_id(url: str) -> Optional[str]:
    m = re.search(r"(?:v=|youtu\.be/|shorts/|embed/|live/)([\w-]{11})", url or "")
    return m.group(1) if m else None


def download_youtube(url: str, workdir: Path, progress: Progress = _noop) -> tuple[Path, str]:
    """Downloads the best audio stream as-is (no re-encode). Returns (path, title)."""
    import yt_dlp

    def hook(d):
        if d.get("status") == "downloading":
            total = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
            if total:
                progress(0.02 + 0.13 * d.get("downloaded_bytes", 0) / total, "Downloading the song")

    opts = {
        "format": "bestaudio/best",
        "outtmpl": str(workdir / "%(id)s.%(ext)s"),
        "noplaylist": True,
        "quiet": True,
        "no_warnings": True,
        "progress_hooks": [hook],
        "ffmpeg_location": ffmpeg_exe(),
    }
    with yt_dlp.YoutubeDL(opts) as ydl:
        info = ydl.extract_info(url, download=True)
        path = Path(ydl.prepare_filename(info))
    return path, info.get("title") or "Untitled song"


def decode_audio(path: Path, sr: int = SR_IN) -> np.ndarray:
    """Any audio/video file -> mono float32 at `sr`, via ffmpeg."""
    cmd = [ffmpeg_exe(), "-v", "error", "-i", str(path), "-ac", "1", "-ar", str(sr), "-f", "f32le", "-"]
    raw = subprocess.run(cmd, check=True, capture_output=True).stdout
    audio = np.frombuffer(raw, dtype=np.float32).copy()
    if audio.size < sr * 3:
        raise ValueError("That audio is shorter than 3 seconds.")
    return audio


# ---------------------------------------------------------------- Pop2Piano
_model_cache: dict = {}


def beat_times(audio: np.ndarray, sr: int) -> tuple[float, np.ndarray]:
    import librosa
    tempo, beats = librosa.beat.beat_track(y=audio, sr=sr, units="time", tightness=120)
    tempo = float(np.atleast_1d(tempo)[0])
    return tempo, np.asarray(beats, dtype=np.float64)


def load_pop2piano(progress: Progress = _noop):
    if "model" in _model_cache:
        return _model_cache["model"], _model_cache["fe"], _model_cache["tok"], _model_cache["device"]
    import torch
    from transformers import Pop2PianoForConditionalGeneration
    # import the modules directly: the package-level names are hidden when essentia is missing
    from transformers.models.pop2piano.feature_extraction_pop2piano import Pop2PianoFeatureExtractor
    from transformers.models.pop2piano.tokenization_pop2piano import Pop2PianoTokenizer

    class LibrosaRhythmFE(Pop2PianoFeatureExtractor):
        """Pop2Piano features with librosa beat tracking instead of essentia (no Windows build)."""
        rhythm_sr = SR_IN

        def extract_rhythm(self, audio):
            tempo, beats = beat_times(np.asarray(audio, dtype=np.float32), self.rhythm_sr)
            if len(beats) < 4:
                raise ValueError("Couldn't find a steady beat in this song.")
            return tempo, beats, None, None, None

    progress(0.17, "Loading the piano model (first time downloads ~1 GB)")
    device = "cuda" if torch.cuda.is_available() else "cpu"
    model = Pop2PianoForConditionalGeneration.from_pretrained(MODEL_ID).to(device)
    model.eval()
    fe = LibrosaRhythmFE.from_pretrained(MODEL_ID)
    tok = Pop2PianoTokenizer.from_pretrained(MODEL_ID)
    _model_cache.update(model=model, fe=fe, tok=tok, device=device)
    return model, fe, tok, device


def pop2piano_midi(audio: np.ndarray, sr: int, composer: str = "composer1", progress: Progress = _noop):
    import torch
    model, fe, tok, device = load_pop2piano(progress)
    progress(0.3, "Listening to the song")
    fe.rhythm_sr = sr
    inputs = fe(audio=audio, sampling_rate=sr, return_tensors="pt")
    progress(0.4, f"Writing the piano part ({'graphics card' if device == 'cuda' else 'processor, this can take a few minutes'})")
    with torch.no_grad():
        out = model.generate(input_features=inputs["input_features"].to(device), composer=composer)
    progress(0.85, "Turning it into sheet music")
    decoded = tok.batch_decode(token_ids=out.cpu(), feature_extractor_output=inputs)
    return decoded["pretty_midi_objects"][0]


# ---------------------------------------------------------------- MIDI -> KeyPath song
MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]
MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]


def detect_key(pc_weights: np.ndarray) -> dict:
    best = None
    for tonic in range(12):
        for mode, prof in (("major", MAJOR), ("minor", MINOR)):
            rot = np.roll(prof, tonic)
            r = np.corrcoef(pc_weights, rot)[0, 1] if pc_weights.std() > 0 else 0
            if best is None or r > best[0]:
                best = (r, tonic, mode)
    _, tonic, mode = best
    flats = tonic in ((5, 10, 3, 8, 1, 6) if mode == "major" else (2, 7, 0, 5, 10, 3))
    return {"tonic": tonic, "mode": mode, "flats": bool(flats)}


def make_time_to_beat(beats: np.ndarray, tempo: float):
    period = float(np.median(np.diff(beats))) if len(beats) > 1 else 60.0 / max(tempo, 1)

    def t2b(t: float) -> float:
        if t <= beats[0]:
            return (t - beats[0]) / period
        if t >= beats[-1]:
            return len(beats) - 1 + (t - beats[-1]) / period
        i = int(np.searchsorted(beats, t, side="right") - 1)
        return i + (t - beats[i]) / (beats[i + 1] - beats[i])
    return t2b


def split_hands(groups: list[list[dict]]) -> list[dict]:
    """groups: notes sharing an onset. Top note (melody) + nearby upper notes -> right hand."""
    out = []
    for g in groups:
        g = sorted(g, key=lambda n: n["midi"])
        start = g[0]["start"]
        top = g[-1]["midi"]
        r, l = [], []
        for n in g:
            if n is g[-1] or (n["midi"] >= 60 and top - n["midi"] <= 12):
                r.append(n)
            else:
                l.append(n)
        # keep each hand playable: at most 4 notes, within an octave plus a bit
        r = [n for n in r if top - n["midi"] <= 12][-4:]
        if l:
            low = l[0]["midi"]
            l = [n for n in l if n["midi"] - low <= 14][:4]
        for hand, notes in (("R", r), ("L", l)):
            by_dur: dict[float, list[int]] = {}
            for n in notes:
                by_dur.setdefault(n["dur"], []).append(n["midi"])
            for dur, ms in by_dur.items():
                out.append({"hand": hand, "midi": sorted(set(ms)), "start": start, "dur": dur})
    return out


def chords_from_notes(piano: list[dict], bars: int, bpb: int = 4) -> list[dict]:
    chords = []
    tmpl = {}
    for root in range(12):
        for q, iv in (("maj", (0, 4, 7)), ("min", (0, 3, 7))):
            t = np.zeros(12)
            for k, w in zip(iv, (1.0, 0.9, 0.8)):
                t[(root + k) % 12] = w
            tmpl[(root, q)] = t / np.linalg.norm(t)
    half = bpb / 2
    for seg in range(int(bars * 2)):
        s0, s1 = seg * half, (seg + 1) * half
        pc = np.zeros(12)
        bass = np.zeros(12)
        for n in piano:
            ov = min(s1, n["start"] + n["dur"]) - max(s0, n["start"])
            if ov <= 0:
                continue
            for m in n["midi"]:
                pc[m % 12] += ov
            if n["hand"] == "L":
                bass[min(n["midi"]) % 12] += ov
        if pc.sum() == 0:
            continue
        v = pc / np.linalg.norm(pc)
        best = max(tmpl, key=lambda k: float(v @ tmpl[k]) + 0.3 * bass[k[0]] / (bass.sum() or 1))
        last = chords[-1] if chords else None
        if last and (last["root"], last["quality"]) == best and last["start"] + last["dur"] == s0 and s0 % bpb != 0:
            last["dur"] += half
        else:
            chords.append({"root": best[0], "quality": best[1], "start": s0, "dur": half})
    return chords


def midi_to_song(pm, audio_beats: np.ndarray, tempo: float, title: str, youtube: Optional[str]) -> dict:
    notes = [n for inst in pm.instruments if not inst.is_drum for n in inst.notes]
    if not notes:
        raise ValueError("The model didn't write any notes for this song.")
    t2b = make_time_to_beat(audio_beats, tempo)
    q = lambda x: round(x * 4) / 4  # noqa: E731  (16th-note grid)

    raw = []
    for n in notes:
        b0, b1 = t2b(n.start), t2b(n.end)
        s = q(b0)
        d = max(0.25, q(b1) - s)
        raw.append({"midi": int(n.pitch), "start": s, "dur": min(d, 8.0)})

    # downbeat: the beat phase where the lowest notes land most often
    counts = np.zeros(4)
    for n in raw:
        if n["start"] == math.floor(n["start"]):
            counts[int(n["start"]) % 4] += 2.0 if n["midi"] < 55 else 1.0
    phase = int(np.argmax(counts))
    first = min(n["start"] for n in raw)
    shift = phase + math.floor((first - phase) / 4) * 4
    for n in raw:
        n["start"] -= shift

    groups: dict[float, list[dict]] = {}
    for n in raw:
        groups.setdefault(n["start"], []).append(n)
    piano = split_hands([groups[k] for k in sorted(groups)])
    piano.sort(key=lambda n: (n["start"], n["hand"] != "R"))

    # same-hand overlaps: trim a note when the next one in that hand starts (keeps it readable)
    for hand in ("R", "L"):
        hn = [n for n in piano if n["hand"] == hand]
        for a, b in zip(hn, hn[1:]):
            if b["start"] > a["start"] and a["start"] + a["dur"] > b["start"]:
                a["dur"] = max(0.25, b["start"] - a["start"])

    end = max(n["start"] + n["dur"] for n in piano)
    bars = math.ceil(end / 4)
    pc = np.zeros(12)
    for n in piano:
        for m in n["midi"]:
            pc[m % 12] += n["dur"]
    key = detect_key(pc)
    melody = [{"midi": n["midi"][-1], "start": n["start"], "dur": n["dur"]} for n in piano if n["hand"] == "R"]
    chords = chords_from_notes(piano, bars)

    beat_list = [float(t) for t in audio_beats]
    score_beats = beat_list[shift:] if shift >= 0 else beat_list
    return {
        "id": "s" + format(int(time.time() * 1000), "x"),
        "title": title,
        "youtubeId": youtube,
        "created": int(time.time() * 1000),
        "source": "desktop-pop2piano",
        "settings": {"difficulty": "normal", "hands": "R", "mode": "wait", "speed": 0.75, "transpose": 0, "names": True, "lenient": True},
        "sheet": {
            "bpm": int(round(tempo)),
            "beatsPerBar": 4,
            "flats": key["flats"],
            "key": {"tonic": key["tonic"], "mode": key["mode"]},
            "melody": melody,
            "chords": chords,
            "piano": piano,
            "beatTimes": [round(t, 3) for t in score_beats],
        },
    }


# ---------------------------------------------------------------- entry point
def transcribe(source: str, title: Optional[str] = None, progress: Progress = _noop, composer: str = "composer1") -> dict:
    t0 = time.time()
    with tempfile.TemporaryDirectory(prefix="keypath-") as tmp:
        work = Path(tmp)
        yt = youtube_id(source) if source.startswith("http") else None
        if source.startswith("http"):
            progress(0.02, "Downloading the song")
            path, yt_title = download_youtube(source, work, progress)
            title = title or yt_title
        else:
            path = Path(source)
            title = title or path.stem
        progress(0.15, "Opening the audio")
        audio = decode_audio(path, SR_IN)
    tempo, beats = beat_times(audio, SR_IN)
    pm = pop2piano_midi(audio, SR_IN, composer=composer, progress=progress)
    song = midi_to_song(pm, beats, tempo, title or "Untitled song", yt)
    song["processingSeconds"] = round(time.time() - t0, 1)
    progress(1.0, "Done")
    return song


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(1)
    song = transcribe(sys.argv[1], progress=lambda p, l: print(f"{p * 100:5.1f}%  {l}", flush=True))
    out = Path(sys.argv[2]) if len(sys.argv) > 2 else Path(f"{song['title'][:40]}.keypath.json".replace("/", "-"))
    out.write_text(json.dumps(song), encoding="utf-8")
    print(f"Saved {out}  ({song['processingSeconds']} s, {len(song['sheet']['piano'])} note groups, {song['sheet']['bpm']} BPM)")
