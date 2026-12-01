"""KeyPath desktop server: serves the web app on http://127.0.0.1:8765 and runs the
transcription pipeline for it. Only listens on this computer (127.0.0.1).

API
  GET  /api/health                -> {"ok": true, "device": "cuda"|"cpu"|"?"}
  POST /api/jobs   {"url", "title"}            -> {"id"}
  POST /api/jobs-file  (raw file body, header X-Filename, optional X-Title) -> {"id"}
  GET  /api/jobs/<id>             -> {"state": "running"|"done"|"error", "progress", "label", "song"?, "error"?}
"""
from __future__ import annotations

import json
import os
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
            return self._json({"ok": True, "device": device, "fake": bool(FAKE)})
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
