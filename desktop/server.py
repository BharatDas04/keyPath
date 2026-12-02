"""KeyPath desktop server: serves the web app on http://127.0.0.1:8765 and runs the
transcription pipeline for it. Only listens on this computer (127.0.0.1).

API
  GET  /api/health                -> {"ok": true, "device": "cuda"|"cpu"|"?"}
  POST /api/jobs   {"url", "title"}            -> {"id"}
  POST /api/jobs-file  (raw file body, header X-Filename, optional X-Title) -> {"id"}
  POST /api/omr   (pages packed as [u32 name length][name][u64 size][bytes]..., optional X-Title)
                                  -> {"id"}; the finished job has "musicxml" instead of "song"
  GET  /api/jobs/<id>             -> {"state": "running"|"done"|"error", "progress", "label", "song"?, "error"?}
"""
from __future__ import annotations

import json
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import threading
import traceback
import uuid
import webbrowser
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent  # the web app
PORT = int(os.environ.get("KEYPATH_PORT", "8765"))
FAKE = os.environ.get("KEYPATH_FAKE")  # path to a song JSON: skip the models (for testing)
SONGS = HERE / "songs"  # every finished song is also saved here
SONGS.mkdir(exist_ok=True)

OMR_DIR = HERE / ".venv-omr"
OMR_EXE = Path(os.environ.get("KEYPATH_OMR_EXE") or OMR_DIR / ("Scripts/homr.exe" if os.name == "nt" else "bin/homr"))
FAKE_OMR = os.environ.get("KEYPATH_FAKE_OMR")  # path to a MusicXML file: skip the reader (for testing)

jobs: dict[str, dict] = {}
run_lock = threading.Lock()  # one transcription at a time (the model uses all the memory it can get)


def run_job(job_id: str, source: str, title: str | None, cleanup: Path | None = None):
    job = jobs[job_id]

    def progress(p: float, label: str):
        job["progress"], job["label"] = round(float(p), 3), label

    try:
        progress(0.01, "Waiting for the previous song to finish" if run_lock.locked() else "Starting")
        with run_lock:
            if FAKE:
                import time
                for i in range(5):
                    progress(0.2 * i, "Pretending to work (test mode)")
                    time.sleep(0.2)
                song = json.loads(Path(FAKE).read_text(encoding="utf-8"))
                song["title"] = title or song.get("title", "Test song")
            else:
                import pipeline
                song = pipeline.transcribe(source, title=title, progress=progress)
        safe = "".join(c for c in song["title"] if c.isalnum() or c in " -_")[:60].strip() or "song"
        (SONGS / f"{safe}.keypath.json").write_text(json.dumps(song), encoding="utf-8")
        job.update(state="done", progress=1.0, label="Done", song=song)
    except Exception as e:  # report to the page, keep the server alive
        traceback.print_exc()
        job.update(state="error", error=friendly_error(e))
    finally:
        if cleanup:
            try:
                cleanup.unlink()
            except OSError:
                pass


def run_omr_job(job_id: str, folder: Path, pages: list[Path]):
    """Read photos/PDFs of sheet music with homr (installed by Setup in .venv-omr)."""
    job = jobs[job_id]

    def progress(p: float, label: str):
        job["progress"], job["label"] = round(float(p), 3), label

    try:
        progress(0.02, "Waiting for the previous job to finish" if run_lock.locked() else "Reading the sheet music")
        with run_lock:
            if FAKE_OMR:
                import time
                time.sleep(0.5)
                xml = Path(FAKE_OMR).read_text(encoding="utf-8")
            else:
                if not OMR_EXE.exists():
                    raise RuntimeError("The sheet music reader isn't installed yet. Close KeyPath, double-click Setup.bat again, then try again.")
                total = len(pages)
                for p in pages:
                    if p.suffix.lower() == ".pdf":
                        total += 2  # a PDF usually has a few pages
                cmd = [str(OMR_EXE), *[p.name for p in pages]]
                env = dict(os.environ, PYTHONIOENCODING="utf-8")
                proc = subprocess.Popen(cmd, cwd=folder, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                        text=True, encoding="utf-8", errors="replace", env=env,
                                        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
                done, tail = 0, []
                for line in proc.stdout:
                    tail = (tail + [line.rstrip()])[-15:]
                    m = re.match(r"Merging (\d+) files", line)
                    if m:
                        total = max(1, int(m.group(1)))
                    if line.startswith("Finished"):
                        done += 1
                    progress(0.05 + 0.9 * min(done, total) / max(total, 1),
                             f"Reading page {min(done + 1, total)} of {total}" if total > 1 else "Reading the sheet music")
                if proc.wait() != 0:
                    sys.stderr.write("\n".join(tail) + "\n")
                    raise RuntimeError("The sheet music reader failed on this file. Try a sharper, straight-on photo, or a PDF. (" + (tail[-1] if tail else "no output") + ")")
                out = folder / (pages[0].stem + ".musicxml")
                if not out.exists():
                    raise RuntimeError("The sheet music reader didn't find any music in this file.")
                xml = out.read_text(encoding="utf-8")
        job.update(state="done", progress=1.0, label="Done", musicxml=xml)
    except Exception as e:
        traceback.print_exc()
        job.update(state="error", error=friendly_error(e))
    finally:
        shutil.rmtree(folder, ignore_errors=True)


def friendly_error(e: Exception) -> str:
    msg = str(e) or e.__class__.__name__
    low = msg.lower()
    if "sign in to confirm" in low or "http error 403" in low:
        return "YouTube refused the download. Try again later, or update yt-dlp by running Setup again."
    if "video unavailable" in low or "private video" in low:
        return "That video isn't available."
    if "out of memory" in low:
        return "Ran out of memory. Close other apps and try again, or try a shorter song."
    if "connection" in low or "resolve" in low:
        return "No internet connection (needed for YouTube and the first model download)."
    return msg[:400]


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, fmt, *args):  # quieter console
        if "/api/jobs/" not in (args[0] if args else ""):
            sys.stderr.write("%s\n" % (fmt % args))

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def _json(self, obj, code=200):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/api/health":
            device = "?"
            try:
                import torch
                device = "cuda" if torch.cuda.is_available() else "cpu"
            except Exception:
                pass
            return self._json({"ok": True, "device": device, "fake": bool(FAKE), "omr": bool(FAKE_OMR) or OMR_EXE.exists()})
        if self.path.startswith("/api/jobs/"):
            job = jobs.get(self.path.rsplit("/", 1)[-1])
            return self._json(job or {"state": "error", "error": "Unknown job"}, 200 if job else 404)
        return super().do_GET()

    def do_POST(self):
        length = int(self.headers.get("Content-Length") or 0)
        if self.path == "/api/jobs":
            try:
                data = json.loads(self.rfile.read(length) or b"{}")
            except ValueError:
                return self._json({"error": "Bad request"}, 400)
            url = (data.get("url") or "").strip()
            if not url.startswith(("https://www.youtube.com/", "https://youtube.com/", "https://youtu.be/", "https://m.youtube.com/", "https://music.youtube.com/")):
                return self._json({"error": "Please paste a YouTube link."}, 400)
            return self._start(url, data.get("title") or None)
        if self.path == "/api/jobs-file":
            if length <= 0 or length > 300 * 1024 * 1024:
                return self._json({"error": "File is empty or too big (max 300 MB)."}, 400)
            name = Path(self.headers.get("X-Filename") or "song.mp3").name
            fd, tmp = tempfile.mkstemp(suffix=Path(name).suffix or ".mp3", prefix="keypath-")
            remaining = length
            with os.fdopen(fd, "wb") as f:
                while remaining > 0:
                    chunk = self.rfile.read(min(1 << 20, remaining))
                    if not chunk:
                        break
                    f.write(chunk)
                    remaining -= len(chunk)
            title = self.headers.get("X-Title") or Path(name).stem
            return self._start(tmp, title, cleanup=Path(tmp))
        if self.path == "/api/omr":
            if length <= 0 or length > 200 * 1024 * 1024:
                return self._json({"error": "Files are empty or too big (max 200 MB)."}, 400)
            body = self.rfile.read(length)
            folder = Path(tempfile.mkdtemp(prefix="keypath-omr-"))
            pages, o = [], 0
            try:
                while o < len(body):
                    (n,) = struct.unpack_from("<I", body, o); o += 4
                    name = body[o:o + n].decode("utf-8", "replace"); o += n
                    (size,) = struct.unpack_from("<Q", body, o); o += 8
                    ext = Path(name).suffix.lower()
                    if ext not in (".png", ".jpg", ".jpeg", ".pdf", ".bmp", ".tif", ".tiff", ".webp"):
                        raise ValueError(f"{Path(name).name}: use a photo (JPG or PNG) or a PDF.")
                    p = folder / f"page{len(pages) + 1:02d}{ext}"
                    p.write_bytes(body[o:o + size]); o += size
                    pages.append(p)
            except (struct.error, ValueError) as e:
                shutil.rmtree(folder, ignore_errors=True)
                return self._json({"error": str(e) if isinstance(e, ValueError) else "Bad upload"}, 400)
            if not pages:
                shutil.rmtree(folder, ignore_errors=True)
                return self._json({"error": "No files received."}, 400)
            job_id = uuid.uuid4().hex[:12]
            jobs[job_id] = {"state": "running", "progress": 0.0, "label": "Starting"}
            threading.Thread(target=run_omr_job, args=(job_id, folder, pages), daemon=True).start()
            return self._json({"id": job_id})
        self._json({"error": "Not found"}, 404)

    def _start(self, source, title, cleanup=None):
        job_id = uuid.uuid4().hex[:12]
        jobs[job_id] = {"state": "running", "progress": 0.0, "label": "Starting"}
        threading.Thread(target=run_job, args=(job_id, source, title, cleanup), daemon=True).start()
        self._json({"id": job_id})


def main():
    sys.path.insert(0, str(HERE))
    server = ThreadingHTTPServer(("127.0.0.1", PORT), partial(Handler, directory=str(ROOT)))
    url = f"http://127.0.0.1:{PORT}/"
    print(f"KeyPath is running at {url}  (close this window to stop it)")
    if not os.environ.get("KEYPATH_NO_BROWSER"):
        threading.Timer(1.0, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
