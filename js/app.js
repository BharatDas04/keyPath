import { allSongs, getSong, upsertSong, deleteSong, deletedIds, restoreDemos, DEMOS } from './songs.js';
import { syncAvailable, syncCode, syncLink, parseSyncCode, turnOn, join, turnOff, syncNow, startAutoSync, onSyncStatus, onRemoteChange, lastSynced } from './sync.js';
import { arrange, chordName, QUAL } from './arrange.js';
import { createScore, drawClefs, SCORE_HEIGHT, spell } from './score.js';
import { Listener } from './listen.js';
import { Practice } from './practice.js';
import { audioCtx, playNote, decodeToMono, setAudioSession, soundingNotes, prefetchPiano } from './audio.js';
import { SR, transcribe } from './transcribe.js';
import { midiName } from './dsp.js';
import { songFromSheetFile, SHEET_EXT, IMAGE_EXT } from './sheetimport.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const KEYS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

function toast(msg, ms = 3200) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), ms);
}

// ---------------- routing ----------------
function route() {
  if (location.hash.startsWith('#sync=')) { joinFromLink(); return; } // joinFromLink switches to the song list
  const h = location.hash || '#/';
  stopEverything();
  $$('.view').forEach((v) => (v.hidden = true));
  if (h.startsWith('#/play/')) { const id = decodeURIComponent(h.slice(7)); const song = getSong(id); if (song) { $('#view-play').hidden = false; openPlay(song); return; } }
  if (h === '#/add') { $('#view-add').hidden = false; openAdd(); return; }
  $('#view-library').hidden = false; renderLibrary();
}
window.addEventListener('hashchange', route);
document.addEventListener('click', (e) => { const go = e.target.closest('[data-go]'); if (go) location.hash = go.dataset.go; });

// ---------------- library ----------------
function songRow(s) {
  const li = document.createElement('li');
  li.className = 'song-item';
  const thumb = s.youtubeId ? `style="background-image:url(https://i.ytimg.com/vi/${s.youtubeId}/mqdefault.jpg)"` : '';
  const key = s.sheet.key ? `${KEYS[s.sheet.key.tonic]}${s.sheet.key.mode === 'minor' ? ' minor' : ' major'}` : '';
  li.innerHTML = `<div class="thumb" ${thumb}>${s.youtubeId ? '' : '🎹'}</div><div class="meta"><b></b><small>${s.sheet.bpm} BPM · ${key}${s.demo ? '' : ' · from you'}</small></div><button class="del" aria-label="Delete">🗑</button><span class="go">›</span>`;
  li.querySelector('b').textContent = s.title;
  li.onclick = () => (location.hash = '#/play/' + encodeURIComponent(s.id));
  const del = li.querySelector('.del');
  del.onclick = (e) => {
    e.stopPropagation();
    if (!del.classList.contains('confirm')) {
      del.classList.add('confirm'); del.textContent = 'Delete';
      setTimeout(() => { del.classList.remove('confirm'); del.textContent = '🗑'; }, 3000);
      return;
    }
    deleteSong(s.id); renderLibrary();
    toast(`Deleted “${s.title}”${syncCode() ? ' on all your devices' : ''}.`);
  };
  return li;
}
function renderLibrary() {
  const songs = allSongs();
  const mine = songs.filter((s) => !s.demo), demos = songs.filter((s) => s.demo);
  $('#my-songs').replaceChildren(...mine.map(songRow));
  $('#demo-songs').replaceChildren(...demos.map(songRow));
  $('#my-empty').hidden = mine.length > 0;
  const del = deletedIds();
  $('#restore-demos').hidden = !DEMOS.some((d) => del[d.id]);
  $('#install-hint').hidden = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
}

$('#restore-demos').onclick = () => { restoreDemos(); renderLibrary(); };

// ---------------- sync between devices ----------------
function ago(t) {
  const s = Math.round((Date.now() - t) / 1000);
  return s < 60 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`;
}
function renderSync(st = { state: syncCode() ? 'ok' : 'off' }) {
  if (!syncAvailable()) return;
  $('#sync-box').hidden = false;
  const on = !!syncCode();
  $('#sync-dot').className = 'sync-dot ' + (on ? st.state : '');
  $('#sync-text').textContent = !on ? 'Your songs are only on this device.'
    : st.state === 'syncing' ? 'Syncing…'
    : st.state === 'error' ? (st.error === 'offline' ? 'Offline. Will sync when you are back online.' : "Couldn't sync right now. Will try again.")
    : `Synced with your devices${lastSynced() ? ' · ' + ago(lastSynced()) : ''}`;
  $('#sync-open').textContent = on ? 'Sync link' : 'Sync devices';
  $('#sync-off').hidden = on; $('#sync-on-box').hidden = !on;
  if (on) $('#sync-link').value = syncLink();
}
$('#sync-open').onclick = () => { renderSync(); $('#sync-sheet').hidden = false; };
$('#sync-close').onclick = () => ($('#sync-sheet').hidden = true);
$('#sync-sheet').addEventListener('click', (e) => { if (e.target.id === 'sync-sheet') e.currentTarget.hidden = true; });
$('#sync-on').onclick = async () => { await turnOn(); renderSync(); renderLibrary(); };
$('#sync-join').onclick = async () => {
  const code = parseSyncCode($('#sync-paste').value);
  if (!code) { toast("That doesn't look like a KeyPath sync link.", 5000); return; }
  await join(code); renderSync(); renderLibrary(); $('#sync-sheet').hidden = true;
  toast('This device is now synced.');
};
$('#sync-copy').onclick = async () => {
  try { await navigator.clipboard.writeText(syncLink()); toast('Link copied.'); }
  catch { $('#sync-link').select(); toast('Select the link and copy it.'); }
};
$('#sync-share').onclick = () => { if (navigator.share) navigator.share({ title: 'KeyPath sync link', url: syncLink() }).catch(() => {}); else $('#sync-copy').click(); };
$('#sync-now').onclick = () => syncNow().then(() => renderLibrary());
$('#sync-stop').onclick = () => { turnOff(); renderSync(); toast('Sync is off on this device. Your songs stay here.'); };
onSyncStatus((st) => renderSync(st));
onRemoteChange(() => { if (!$('#view-library').hidden) renderLibrary(); });
// opening a sync link (…/#sync=CODE) joins this device
async function joinFromLink() {
  const m = /^#sync=([A-Za-z0-9_-]{24,64})$/.exec(location.hash);
  if (!m) return;
  history.replaceState(null, '', location.pathname + location.search + '#/');
  route();
  if (!syncAvailable()) return;
  if (syncCode() === m[1]) { toast('This device is already synced.'); return; }
  await join(m[1]); renderLibrary();
  toast('This device is now synced. Your songs from your other devices are here.', 5000);
}

// ---------------- add a song ----------------
export function parseYouTubeId(url) {
  if (!url) return null;
  const s = url.trim();
  if (/^[\w-]{11}$/.test(s)) return s;
  try {
    const u = new URL(s);
    if (u.hostname.endsWith('youtu.be')) return u.pathname.slice(1, 12) || null;
    if (u.hostname.includes('youtube')) {
      if (u.searchParams.get('v')) return u.searchParams.get('v').slice(0, 11);
      const m = /\/(embed|shorts|live|v)\/([\w-]{11})/.exec(u.pathname);
      if (m) return m[2];
    }
  } catch { /* not a URL */ }
  return null;
}

const add = { ytId: null, recorder: null, chunks: [], recStart: 0, timer: null, stream: null, meterRaf: 0 };

function openAdd() {
  $('#analyse-card').hidden = true;
  $('#rec-start').disabled = false; $('#rec-stop').disabled = true; $('#rec-time').textContent = '0:00';
}

// Embedded inside another site (e.g. a claude.ai artifact): YouTube players and lookups are blocked there.
const EMBEDDED = (() => { try { return window.self !== window.top && !window.top.location.href; } catch { return true; } })();

async function loadYouTube() {
  const id = parseYouTubeId($('#yt-url').value);
  if (!id) { toast("That doesn't look like a YouTube link."); return; }
  add.ytId = id;
  const box = $('#yt-frame');
  box.hidden = false;
  if (EMBEDDED) {
    box.classList.add('linked');
    box.innerHTML = `<p>✓ Video linked. This version can't play YouTube inside the app, and no app can turn a YouTube link straight into notes, so the next step is to give me the song's audio below.</p>`;
    $('#song-title').focus();
    $$('.step-card')[1].scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  box.innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${id}?playsinline=1&rel=0" title="YouTube video" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe>`;
  try {
    const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent('https://www.youtube.com/watch?v=' + id)}`);
    if (r.ok) { const j = await r.json(); if (j.title && !$('#song-title').value) $('#song-title').value = j.title; }
  } catch { /* title lookup is optional */ }
}
$('#yt-load').onclick = loadYouTube;
$('#yt-url').addEventListener('change', loadYouTube);

$('#rec-start').onclick = async () => {
  try {
    const ctx = audioCtx();
    setAudioSession('play-and-record');
    add.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    const mime = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find((m) => window.MediaRecorder?.isTypeSupported?.(m));
    add.recorder = new MediaRecorder(add.stream, mime ? { mimeType: mime } : undefined);
    add.chunks = [];
    add.recorder.ondataavailable = (e) => e.data.size && add.chunks.push(e.data);
    add.recorder.onstop = async () => {
      add.stream.getTracks().forEach((t) => t.stop());
      cancelAnimationFrame(add.meterRaf);
      const blob = new Blob(add.chunks, { type: add.recorder.mimeType || 'audio/mp4' });
      analyse(await blob.arrayBuffer());
    };
    add.recorder.start(1000);
    add.recStart = Date.now();
    $('#rec-start').disabled = true; $('#rec-stop').disabled = false;
    add.timer = setInterval(() => {
      const s = Math.floor((Date.now() - add.recStart) / 1000);
      $('#rec-time').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
      if (s >= 600) $('#rec-stop').click();
    }, 250);
    const an = ctx.createAnalyser(); an.fftSize = 1024;
    ctx.createMediaStreamSource(add.stream).connect(an);
    const buf = new Float32Array(an.fftSize);
    const loop = () => { an.getFloatTimeDomainData(buf); let p = 0; for (const v of buf) p = Math.max(p, Math.abs(v)); $('#rec-meter').style.width = Math.min(100, p * 140) + '%'; add.meterRaf = requestAnimationFrame(loop); };
    loop();
    toast('Listening. Play the song now, then tap Stop when it ends.');
  } catch (err) {
    toast(micErrorText(err), 6000);
  }
};
$('#rec-stop').onclick = () => {
  clearInterval(add.timer);
  $('#rec-stop').disabled = true;
  if (add.recorder?.state === 'recording') add.recorder.stop();
};
$('#file-in').onchange = async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  if (!$('#song-title').value) $('#song-title').value = f.name.replace(/\.[^.]+$/, '');
  analyse(await f.arrayBuffer(), f.name);
  e.target.value = '';
};

function micErrorText(err) {
  if (!window.isSecureContext) return 'The microphone only works when the app is opened over https.';
  if (err && (err.name === 'NotAllowedError' || err.name === 'SecurityError')) return 'Microphone access was blocked. On iPhone/iPad: Settings › Safari › Microphone › Allow, then try again.';
  if (err && err.name === 'NotFoundError') return 'No microphone was found.';
  return 'Could not start the microphone: ' + (err?.message || err);
}

// ---------------- desktop helper (KeyPath for Windows serves this page from 127.0.0.1) ----------------
let DESKTOP = null;
async function detectDesktop() {
  if (!/^(127\.0\.0\.1|localhost)$/.test(location.hostname)) return;
  try {
    const r = await fetch('/api/health', { cache: 'no-store' });
    if (r.ok) DESKTOP = await r.json();
  } catch { /* plain web version */ }
  if (DESKTOP) {
    $('#desk-make').hidden = false;
    $('#desk-note').textContent = DESKTOP.device === 'cuda'
      ? 'Runs on this computer with the Pop2Piano model, using your graphics card (about a minute per song).'
      : 'Runs on this computer with the Pop2Piano model (a few minutes per song without a graphics card).';
    if (DESKTOP.omr) {
      $('#sheet-hint').textContent = 'A photo or PDF of the sheet music (pick several photos for several pages), or a MusicXML or MIDI file.';
      $('#sheet-in').accept += ',image/*,.pdf,application/pdf';
    } else {
      $('#sheet-hint').textContent = 'A MusicXML or MIDI file. For photos and PDFs, run Setup.bat again to add the sheet music reader.';
    }
  }
}

function analyseCard() {
  const card = $('#analyse-card');
  card.hidden = false; card.scrollIntoView({ behavior: 'smooth', block: 'center' });
  return (p, label) => { $('#an-bar').style.width = Math.round(p * 100) + '%'; if (label) $('#an-label').textContent = label + '…'; };
}

async function pollJob(id, setP) {
  for (;;) {
    await new Promise((res) => setTimeout(res, 1000));
    let st;
    try { st = await (await fetch('/api/jobs/' + id, { cache: 'no-store' })).json(); } catch { continue; }
    if (st.state === 'running') { setP(st.progress, st.label); continue; }
    return st;
  }
}

async function desktopJob(startReq) {
  const setP = analyseCard();
  setP(0.01, 'Starting');
  $('#an-note').textContent = 'You can leave this page open and come back. The song is also saved in the KeyPath\\desktop\\songs folder.';
  let job;
  try {
    const r = await startReq();
    job = await r.json();
    if (!r.ok) throw new Error(job.error || 'Could not start');
  } catch (err) { setP(0, 'Could not start'); toast(String(err.message || err), 6000); return; }
  const st = await pollJob(job.id, setP);
  if (st.state === 'error') { setP(0, 'Something went wrong'); toast(st.error, 8000); return; }
  {
    const song = st.song;
    if ($('#song-title').value.trim()) song.title = $('#song-title').value.trim();
    if (!upsertSong(song)) toast("This song can't be saved in this browser.", 5000);
    location.hash = '#/play/' + encodeURIComponent(song.id);
    return;
  }
}
$('#desk-go').onclick = () => {
  const url = $('#yt-url').value.trim();
  if (!parseYouTubeId(url)) { toast('Paste a YouTube link first.'); return; }
  add.ytId = parseYouTubeId(url);
  desktopJob(() => fetch('/api/jobs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url, title: $('#song-title').value.trim() || null }) }));
};

async function analyse(arrayBuffer, filename = 'recording.m4a') {
  if (DESKTOP) {
    return desktopJob(() => fetch('/api/jobs-file', { method: 'POST', headers: { 'X-Filename': filename, 'X-Title': $('#song-title').value.trim() || '' }, body: arrayBuffer }));
  }
  const setP = analyseCard();
  setP(0.01, 'Opening the audio');
  let samples;
  try {
    ({ samples } = await decodeToMono(arrayBuffer, SR));
  } catch {
    setP(0, "Couldn't read that audio");
    toast("I couldn't read that file. Try an MP3, M4A or WAV.", 5000);
    return;
  }
  if (samples.length < SR * 5) { setP(0, 'That was too short'); toast('I need at least 5 seconds of music.'); return; }
  // Step 1 (when available): Spotify's Basic Pitch model finds the notes; it runs on the phone's GPU.
  let notes = null;
  try {
    setP(0.03, 'Loading the note finder');
    await loadNoteModel();
    notes = await window.KPBasicPitch.run(samples, new URL('vendor/basic-pitch-model/model.json', location.href).href,
      (p) => setP(0.05 + 0.6 * p, 'Listening for notes'));
  } catch (err) {
    console.warn('Basic Pitch unavailable, using the built-in method', err);
    notes = null;
  }
  let sheet;
  try {
    sheet = await runTranscription(samples, (p, label) => setP(notes ? 0.65 + 0.35 * p : p, label), notes);
  } catch (err) {
    setP(0, 'Something went wrong'); toast(String(err?.message || err), 6000); return;
  }
  if (!sheet.melody.length && !sheet.chords.length) { setP(0, 'I could not find any notes'); toast("I couldn't hear any clear notes in that audio.", 5000); return; }
  const song = {
    id: 's' + Date.now().toString(36),
    title: $('#song-title').value.trim() || 'Untitled song',
    youtubeId: add.ytId,
    created: Date.now(),
    sheet,
    settings: { difficulty: 'normal', hands: 'R', mode: 'wait', speed: 0.75, transpose: 0, names: true, lenient: true },
  };
  if (!upsertSong(song)) toast("This song can't be saved here, so it will be gone when you close the page.", 5000);
  location.hash = '#/play/' + encodeURIComponent(song.id);
}

// Runs the transcriber in a worker when the page allows it, otherwise on the main thread.
function makeWorker() {
  // single-file build: the worker source is inlined in the page
  const src = document.getElementById('kp-worker-src')?.textContent;
  if (src) return new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
  return new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
}
// Loads TensorFlow.js + Basic Pitch on first use (about 1.4 MB, cached afterwards).
let modelLoading = null;
function loadNoteModel() {
  if (window.KPBasicPitch) return Promise.resolve();
  if (document.getElementById('kp-worker-src')) return Promise.reject(new Error('single-file build'));
  const addScript = (src) => new Promise((res, rej) => { const el = document.createElement('script'); el.src = src; el.onload = res; el.onerror = () => rej(new Error('could not load ' + src)); document.head.appendChild(el); });
  modelLoading ||= addScript('vendor/tf.min.js').then(() => addScript('vendor/basicpitch.js'));
  return modelLoading;
}

function runTranscription(samples, setP, notes = null) {
  return new Promise((resolve, reject) => {
    let worker;
    const fallback = () => {
      setP(0.02, 'Analysing');
      // let the progress bar paint before the heavy work starts
      setTimeout(() => { try { resolve(transcribe(samples, { onProgress: () => {}, notes })); } catch (e) { reject(e); } }, 50);
    };
    try { worker = makeWorker(); } catch { fallback(); return; }
    const copy = samples.slice();
    worker.onerror = (e) => { e.preventDefault?.(); worker.terminate(); fallback(); };
    worker.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'progress') setP(m.p, m.label);
      else if (m.type === 'error') { worker.terminate(); reject(new Error(m.message)); }
      else if (m.type === 'done') { worker.terminate(); resolve(m.sheet); }
    };
    worker.postMessage({ samples: copy, notes }, [copy.buffer]);
  });
}

// ---------------- play ----------------
const P = {
  song: null, arr: null, score: null, scale: 1, practice: null, listener: null,
  cursor: 0, shown: 0, raf: 0, listening: false, playback: null, selected: null, keyEls: new Map(),
};

function settings() { return P.song.settings ||= { difficulty: 'normal', hands: 'R', mode: 'wait', speed: 1, transpose: 0, names: true, lenient: true }; }
function persist() { if (!P.song.demo) upsertSong(P.song); }

function setSeg(sel, v) { $$(sel + ' button').forEach((b) => b.classList.toggle('on', b.dataset.v === v)); }

function openPlay(song) {
  P.song = structuredClone(song);
  const s = settings();
  $('#play-title').textContent = song.title;
  $('#play-meta').textContent = `${song.sheet.bpm} BPM · ${KEYS[(song.sheet.key?.tonic ?? 0)]}${song.sheet.key?.mode === 'minor' ? 'm' : ''}${song.demo ? '' : song.source === 'sheet-musicxml' || song.source === 'sheet-midi' ? ' · from sheet music' : song.source === 'sheet-photo' ? ' · scanned, may need fixes' : ' · auto-transcribed, may need fixes'}`;
  setSeg('#seg-hands', s.hands); setSeg('#seg-mode', s.mode); setSeg('#seg-diff', s.difficulty);
  $('#sel-speed').value = String(s.speed);
  $('#chk-names').checked = s.names; $('#chk-octave').checked = s.lenient; $('#chk-edit').checked = false;
  $('#tr-val').textContent = s.transpose > 0 ? '+' + s.transpose : s.transpose;
  $('#row-video').hidden = !song.youtubeId || EMBEDDED; $('#chk-video').checked = false; $('#video-panel').hidden = true;
  $('#btn-delete').hidden = false;
  $('#btn-mic').textContent = micLabel();
  setStatus(micAvailable ? 'Tap “Play along” and allow the mic, or tap the keys.' : 'Tap “Start”, then tap the highlighted keys below.');
  build(0);
  cancelAnimationFrame(P.raf);
  P.raf = requestAnimationFrame(frameLoop);
}

function build(fromBeat = 0) {
  const s = settings();
  P.arr = arrange(P.song.sheet, { difficulty: s.difficulty, transpose: s.transpose });
  const flats = P.song.sheet.flats;
  P.score = createScore($('#score'), P.arr, { flats, ppb: 64 });
  drawClefs($('#clefs'));
  $('#score').classList.toggle('names', s.names);
  $('#score').classList.toggle('editing', $('#chk-edit').checked);
  $('#score').classList.add('jump');
  layout();
  buildKeyboard();
  P.practice = new Practice(P.arr, { hands: s.hands, mode: s.mode, bpm: P.song.sheet.bpm, speed: s.speed, lenientOctave: s.lenient, ignore: soundingNotes });
  P.practice.reset(fromBeat);
  P.practice
    .on('step', (i, st) => { markSteps(); promptFor(st); })
    .on('hit', () => { flashStatus('good'); })
    .on('wrong', (m, st) => {
      setStatus(`Not quite: that was ${midiName(m, flats)}. Play ${names(st.midi)}.`, 'wrong');
      const ph = $('#playhead'); ph.classList.remove('wrong'); void ph.offsetWidth; ph.classList.add('wrong');
      flashKey(m, 'wrong');
    })
    .on('waiting', (i, st) => { markSteps(); setStatus(`Stopped. Play ${names(st.midi)} to keep going.`, 'wrong'); })
    .on('done', (stats) => {
      const mins = Math.floor(stats.seconds / 60), secs = Math.round(stats.seconds % 60);
      $('#done-stats').textContent = `${stats.hits} notes played, ${stats.mistakes} wrong ${stats.mistakes === 1 ? 'note' : 'notes'}, ${mins}:${String(secs).padStart(2, '0')}.`;
      $('#done-sheet').hidden = false;
    });
  P.cursor = P.practice.cursor; P.shown = P.cursor;
  markSteps();
  if (P.listening) P.practice.start(performance.now());
}

function names(midis) { return midis.slice().sort((a, b) => b - a).map((m) => midiName(m, P.song.sheet.flats)).join(' + '); }

function layout() {
  const wrap = $('#score-wrap');
  const h = wrap.clientHeight || 260;
  P.scale = Math.max(0.6, Math.min(1.6, h / SCORE_HEIGHT));
  const svg = $('#score');
  svg.style.height = SCORE_HEIGHT * P.scale + 'px';
  svg.style.width = P.score.width * P.scale + 'px';
  const clefs = $('#clefs');
  clefs.style.height = SCORE_HEIGHT * P.scale + 'px'; clefs.style.width = 70 * P.scale + 'px';
  const top = (h - SCORE_HEIGHT * P.scale) / 2;
  $('#scroller').style.top = top + 'px'; clefs.style.top = top + 'px';
  P.playX = Math.max(90 * P.scale, Math.min(wrap.clientWidth * 0.3, 260));
  $('#playhead').style.left = P.playX + 'px';
}
window.addEventListener('resize', () => { if (P.score && !$('#view-play').hidden) { layout(); buildKeyboard(); } });

function markSteps() {
  const pr = P.practice;
  const cur = pr.step?.start;
  const checked = new Set(pr.steps.map((s) => s.start));
  for (const [start, els] of P.score.byStart) {
    for (const g of els) {
      const hand = g.classList.contains('hand-R') ? 'R' : 'L';
      const inPlay = pr.hands === 'both' || pr.hands === hand;
      g.classList.toggle('dim', !inPlay);
      g.classList.toggle('active', inPlay && start === cur && checked.has(start));
      g.classList.toggle('done', inPlay && cur !== undefined && start < cur);
    }
  }
  highlightKeys(pr.step);
}

function promptFor(st) {
  if (!st) return;
  if (!P.listening) return;
  const pr = P.practice;
  if (pr.mode === 'tempo' && pr.cursor < st.start - 0.5) setStatus(`Get ready… first note ${names(st.midi)}`);
  else setStatus(`Play ${names(st.midi)}`);
}

function setStatus(text, kind = '') {
  $('#status-text').textContent = text;
  const s = $('#status'); s.classList.toggle('wrong', kind === 'wrong'); s.classList.toggle('good', kind === 'good');
}
function flashStatus(kind) {
  const s = $('#status'); s.classList.remove('wrong'); s.classList.add(kind);
  clearTimeout(flashStatus.t); flashStatus.t = setTimeout(() => s.classList.remove(kind), 250);
}

// keyboard
function buildKeyboard() {
  const kb = $('#keyboard');
  kb.innerHTML = ''; P.keyEls.clear();
  const all = P.arr.notes.flatMap((n) => n.midi);
  let lo = Math.min(...all, 48), hi = Math.max(...all, 72);
  const wide = kb.clientWidth > 700;
  lo = Math.min(lo, wide ? 36 : 48); hi = Math.max(hi, wide ? 84 : 72);
  while (KEYS[lo % 12] !== 'C' && KEYS[lo % 12] !== 'F') lo--;
  while (KEYS[hi % 12] !== 'B' && KEYS[hi % 12] !== 'E') hi++;
  const whites = [];
  for (let m = lo; m <= hi; m++) if (!KEYS[m % 12].includes('#')) whites.push(m);
  const w = 100 / whites.length;
  let wi = 0;
  for (let m = lo; m <= hi; m++) {
    const black = KEYS[m % 12].includes('#');
    const k = document.createElement('div');
    k.className = 'key ' + (black ? 'black' : 'white');
    if (black) { k.style.left = `calc(${wi * w}% - ${w * 0.3}%)`; k.style.width = w * 0.6 + '%'; }
    else { k.style.left = wi * w + '%'; k.style.width = w + '%'; wi++; }
    if (KEYS[m % 12] === 'C') k.innerHTML = `<span>${midiName(m)}</span>`;
    k.dataset.m = m;
    kb.appendChild(k); P.keyEls.set(m, k);
  }
  highlightKeys(P.practice?.step);
}
function highlightKeys(step) {
  for (const k of P.keyEls.values()) k.classList.remove('exp-R', 'exp-L');
  if (!step) return;
  for (const n of step.notes) for (const m of n.midi) P.keyEls.get(m)?.classList.add('exp-' + n.hand);
}
function flashKey(m, cls) {
  const k = P.keyEls.get(m) || P.keyEls.get(m + 12) || P.keyEls.get(m - 12);
  if (!k) return;
  k.classList.add(cls); clearTimeout(k._t); k._t = setTimeout(() => k.classList.remove(cls), 450);
}
$('#keyboard').addEventListener('pointerdown', (e) => {
  const k = e.target.closest('.key'); if (!k) return;
  e.preventDefault();
  const m = +k.dataset.m;
  audioCtx();
  k.classList.add('down'); setTimeout(() => k.classList.remove('down'), 160);
  const pr = P.practice;
  if (pr && (pr.state === 'ready' || pr.state === 'paused')) pr.start(performance.now());
  pr?.frame({ notes: new Map([[m, 1]]), onsets: new Set([m]), instant: true }, performance.now());
  playNote(m, 0, 0.6);
});

// mic availability: inside an embedded page (e.g. a claude.ai artifact) the browser may block
// the microphone. Then the app runs in "tap the keys" mode.
let micAvailable = (() => {
  if (!navigator.mediaDevices?.getUserMedia || !window.isSecureContext) return false;
  // embedded by another site (e.g. a claude.ai artifact): no mic there, use tap mode
  try { if (window.self !== window.top && !window.top.location.href) return false; } catch { return false; }
  try { const pp = document.permissionsPolicy || document.featurePolicy; if (pp?.allowsFeature) return pp.allowsFeature('microphone'); } catch { /* unknown */ }
  return true;
})();
const micLabel = () => (micAvailable ? '🎤 Play along' : '▶ Start');
function applyMicAvailability() {
  $$('.src-opt')[0].hidden = !micAvailable;
  if (!P.listening) $('#btn-mic').textContent = micLabel();
  $('.lvl').hidden = !micAvailable;
}
function startTapMode() {
  P.listening = true;
  $('#btn-mic').textContent = '⏸ Pause';
  if (P.practice.state === 'done') P.practice.reset(0);
  P.practice.start(performance.now());
  promptFor(P.practice.step);
}

$('#btn-mic').onclick = async () => {
  if (P.listening) { stopListening(); return; }
  stopPlayback();
  if (!micAvailable) { startTapMode(); return; }
  try {
    const ctx = audioCtx();
    setAudioSession('play-and-record');
    P.listener ||= new Listener();
    if (!P.listener.running) await P.listener.start(ctx);
    P.unsub?.();
    P.unsub = P.listener.on((f) => {
      const now = performance.now();
      P.practice.frame(f, now);
      $('#mic-lvl').style.width = Math.min(100, Math.sqrt(f.level / (P.listener.floor || 1e-4)) * 25) + '%';
      for (const m of f.onsets) if (P.keyEls.has(m)) flashKey(m, 'heard');
    });
    P.listening = true;
    $('#btn-mic').textContent = '⏸ Pause';
    if (P.practice.state === 'done') P.practice.reset(0);
    P.practice.start(performance.now());
    promptFor(P.practice.step);
  } catch (err) {
    if (err && (err.name === 'NotAllowedError' || err.name === 'SecurityError') && window.self !== window.top) {
      micAvailable = false; applyMicAvailability();
      toast("The mic isn't available in this version, so tap the keys below to play along.", 6000);
      startTapMode();
      return;
    }
    toast(micErrorText(err), 6000);
  }
};
function stopListening() {
  P.listening = false;
  P.unsub?.(); P.unsub = null;
  P.listener?.stop();
  P.practice?.pause();
  $('#btn-mic').textContent = micLabel();
  setStatus(`Paused. Tap “${micAvailable ? 'Play along' : 'Start'}” to continue.`);
  setAudioSession('playback');
}

// playback (hear it)
$('#btn-listen').onclick = () => {
  if (P.playback) { stopPlayback(); return; }
  if (P.listening) stopListening();
  const ctx = audioCtx();
  setAudioSession('playback');
  const s = settings();
  const bps = (P.song.sheet.bpm / 60) * s.speed;
  const from = P.practice.step?.start ?? 0;
  const t0 = ctx.currentTime + 0.15;
  const hands = s.hands;
  const oscs = [];
  for (const n of P.arr.notes) {
    if (n.start < from || n.tied) continue;
    // include tied continuation in the sounding length
    let dur = n.dur;
    const cont = P.arr.notes.find((x) => x.tied && x.hand === n.hand && Math.abs(x.start - (n.start + n.dur)) < 1e-6 && x.midi[0] === n.midi[0]);
    if (cont) dur += cont.dur;
    const vel = hands === 'both' || hands === n.hand ? 0.8 : 0.45;
    for (const m of n.midi) oscs.push(playNote(m, t0 + (n.start - from) / bps, (dur / bps) * 0.95, n.hand === 'L' ? vel * 0.7 : vel));
  }
  P.playback = { t0, from, bps, oscs };
  $('#btn-listen').textContent = '■ Stop';
  setStatus('Listening to the arrangement…');
};
function stopPlayback() {
  if (!P.playback) return;
  for (const o of P.playback.oscs) { try { o.stop(); } catch { /* already stopped */ } }
  soundingNotes().clear();
  P.playback = null;
  $('#btn-listen').textContent = '▶ Hear it';
}

$('#btn-restart').onclick = () => jumpTo(0);

// segmented controls & settings
function segHandler(sel, key, rebuild = true) {
  $(sel).addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    settings()[key] = b.dataset.v; setSeg(sel, b.dataset.v); persist();
    if (rebuild) build(P.practice?.step?.start ?? 0);
  });
}
segHandler('#seg-hands', 'hands');
segHandler('#seg-mode', 'mode');
segHandler('#seg-diff', 'difficulty');
$('#sel-speed').onchange = (e) => { settings().speed = parseFloat(e.target.value); persist(); build(P.practice.step?.start ?? 0); };
$('#open-settings').onclick = () => ($('#settings').hidden = false);
$('#close-settings').onclick = () => ($('#settings').hidden = true);
$('#settings').addEventListener('click', (e) => { if (e.target.id === 'settings') e.currentTarget.hidden = true; });
$('#chk-names').onchange = (e) => { settings().names = e.target.checked; persist(); $('#score').classList.toggle('names', e.target.checked); };
$('#chk-octave').onchange = (e) => { settings().lenient = e.target.checked; persist(); P.practice.lenientOctave = e.target.checked; };
$('#chk-edit').onchange = (e) => { $('#score').classList.toggle('editing', e.target.checked); if (!e.target.checked) closeEdit(); else { $('#settings').hidden = true; toast('Tap any note or chord to fix it.'); } };
$('#chk-video').onchange = (e) => {
  const vp = $('#video-panel');
  vp.hidden = !e.target.checked;
  vp.innerHTML = e.target.checked ? `<iframe src="https://www.youtube-nocookie.com/embed/${P.song.youtubeId}?playsinline=1&rel=0" title="YouTube video" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe>` : '';
};
const transpose = (d) => { const s = settings(); s.transpose = Math.max(-12, Math.min(12, s.transpose + d)); $('#tr-val').textContent = s.transpose > 0 ? '+' + s.transpose : s.transpose; persist(); build(P.practice.step?.start ?? 0); };
$('#tr-up').onclick = () => transpose(1);
$('#tr-down').onclick = () => transpose(-1);
$('#btn-delete').onclick = () => {
  const b = $('#btn-delete');
  if (b.dataset.confirm !== '1') { b.dataset.confirm = '1'; b.textContent = 'Tap again to delete'; setTimeout(() => { b.dataset.confirm = ''; b.textContent = 'Delete song'; }, 3000); return; }
  deleteSong(P.song.id); $('#settings').hidden = true; location.hash = '#/';
};
$('#btn-export').onclick = () => {
  const blob = new Blob([JSON.stringify(P.song)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = (P.song.title || 'song').replace(/[^\w\- ]+/g, '').trim().slice(0, 60) + '.keypath.json';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};
$('#import-in').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try {
    const song = JSON.parse(await f.text());
    if (!song?.sheet || !Array.isArray(song.sheet.melody)) throw new Error('not a KeyPath song');
    song.demo = false;
    song.id ||= 's' + Date.now().toString(36);
    if (getSong(song.id)?.demo) song.id = 's' + Date.now().toString(36);
    song.settings ||= { difficulty: 'normal', hands: 'R', mode: 'wait', speed: 0.75, transpose: 0, names: true, lenient: true };
    upsertSong(song);
    toast(`Added “${song.title}”.`);
    renderLibrary();
  } catch { toast("That file isn't a KeyPath song file.", 5000); }
};
// ---------------- sheet music import ----------------
function busy(p, label, note) {
  $('#busy-sheet').hidden = p == null;
  if (p == null) return;
  $('#busy-bar').style.width = Math.round(p * 100) + '%';
  if (label) $('#busy-label').textContent = label + '…';
  if (note != null) $('#busy-note').textContent = note;
}
function addImported(song) {
  if (!upsertSong(song)) toast("This song can't be saved in this browser.", 5000);
  renderLibrary();
  location.hash = '#/play/' + encodeURIComponent(song.id);
}
async function importSheets(files) {
  files = [...files];
  if (!files.length) return;
  const sheets = files.filter((f) => SHEET_EXT.test(f.name));
  const images = files.filter((f) => IMAGE_EXT.test(f.name) || /^image\/|pdf/.test(f.type));
  if (sheets.length) {
    try {
      const song = await songFromSheetFile(sheets[0]);
      if (!song.sheet.piano.length) throw new Error('No notes found in this file.');
      addImported(song);
      toast(`Added “${song.title}” from the sheet music.`);
    } catch (err) {
      console.warn(err);
      toast(/not (MusicXML|a MIDI|a zip)/.test(err.message) ? "I couldn't read that file. Use MusicXML (.musicxml, .mxl) or MIDI (.mid)." : err.message, 6000);
    }
    return;
  }
  if (!images.length) { toast('Pick a MusicXML or MIDI file' + (DESKTOP?.omr ? ', or a photo or PDF of the sheet music.' : '.'), 5000); return; }
  if (!DESKTOP) { toast('Reading photos and PDFs needs the Windows app. Here, use a MusicXML or MIDI file (MuseScore and most notation apps can save one).', 8000); return; }
  if (!DESKTOP.omr) { toast('The sheet music reader isn\'t installed. Close KeyPath, run Setup.bat again, then try again.', 8000); return; }
  if (images.some((f) => /\.heic$/i.test(f.name) || f.type === 'image/heic')) { toast('HEIC photos aren\'t supported. Use JPG or PNG (on iPhone: Settings › Camera › Formats › Most Compatible).', 8000); return; }
  // pack the pages: [u32 name length][name][u64 size][bytes] ...
  busy(0.01, 'Sending the pages', `${images.length} ${images.length === 1 ? 'file' : 'files'}. About 10 seconds per page.`);
  const enc = new TextEncoder(); const chunks = [];
  for (const f of images) {
    const name = enc.encode(f.name); const head = new DataView(new ArrayBuffer(4));
    head.setUint32(0, name.length, true);
    const size = new DataView(new ArrayBuffer(8)); size.setBigUint64(0, BigInt(f.size), true);
    chunks.push(head, name, size, await f.arrayBuffer());
  }
  let job;
  try {
    const r = await fetch('/api/omr', { method: 'POST', body: new Blob(chunks) });
    job = await r.json();
    if (!r.ok) throw new Error(job.error || 'Could not start');
  } catch (err) { busy(null); toast(String(err.message || err), 6000); return; }
  const st = await pollJob(job.id, (p, label) => busy(p, label));
  if (st.state === 'error') { busy(null); toast(st.error, 9000); return; }
  try {
    const base = images[0].name.replace(/\.[^.]+$/, '');
    const song = await songFromSheetFile({ name: base + '.musicxml' }, { xmlText: st.musicxml });
    if (!song.sheet.piano.length) throw new Error("I couldn't find any notes on that page.");
    if (song.title === 'Sheet music' || !song.title.trim() || /^(IMG|DSC|PXL|Scan)[_ -]?\d/i.test(song.title)) song.title = 'Sheet music ' + new Date().toLocaleDateString();
    song.source = 'sheet-photo';
    busy(null);
    addImported(song);
    toast('Done. Notes read from a photo can have mistakes: tap ⚙ › Fix notes to correct them.', 6000);
  } catch (err) { busy(null); toast(err.message, 6000); }
}
$('#sheet-in').onchange = (e) => { const fs = [...e.target.files]; e.target.value = ''; importSheets(fs); };

// ---------------- moving around the score ----------------
function jumpTo(beat) {
  stopPlayback(); closeEdit();
  $('#done-sheet').hidden = true;
  P.practice.reset(Math.max(0, beat));
  P.cursor = P.practice.cursor;
  markSteps();
  if (P.listening) P.practice.start(performance.now());
  promptFor(P.practice.step);
}
function moveBars(dir) {
  const pr = P.practice; if (!pr?.steps.length) return;
  const bar = P.arr.beatsPerBar || 4;
  const cur = pr.step?.start ?? pr.steps[pr.steps.length - 1].start;
  const b = Math.floor(cur / bar + 1e-6);
  if (dir < 0) {
    const first = pr.steps.find((s) => s.start >= b * bar - 1e-6);
    jumpTo(first && cur > first.start + 1e-6 ? b * bar : (b - 1) * bar);
  } else {
    const next = pr.steps.find((s) => s.start >= (b + 1) * bar - 1e-6);
    if (next) jumpTo(next.start); else toast('That was the last bar.');
  }
}
$('#btn-back').onclick = () => moveBars(-1);
$('#btn-fwd').onclick = () => moveBars(1);
document.addEventListener('keydown', (e) => {
  if ($('#view-play').hidden || /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName || '')) return;
  if (e.key === 'ArrowLeft') { e.preventDefault(); moveBars(-1); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); moveBars(1); }
  else if (e.key === 'Home') { e.preventDefault(); jumpTo(0); }
});

$('#done-close').onclick = () => ($('#done-sheet').hidden = true);
$('#done-again').onclick = () => { $('#done-sheet').hidden = true; P.practice.reset(0); markSteps(); if (P.listening) P.practice.start(performance.now()); };

// editing
$('#score').addEventListener('click', (e) => {
  const g = e.target.closest('.note'); if (!g) return;
  if (!$('#chk-edit').checked) { jumpTo(parseFloat(g.dataset.start)); return; }
  const start = parseFloat(g.dataset.start);
  const hand = g.classList.contains('hand-R') ? 'R' : 'L';
  const n = P.arr.notes.find((x) => x.start === start && x.hand === hand);
  if (!n) return;
  // demos become a personal copy the first time they're edited
  if (P.song.demo) { P.song = { ...P.song, id: 's' + Date.now().toString(36), demo: false, title: P.song.title + ' (my version)' }; $('#play-title').textContent = P.song.title; $('#btn-delete').hidden = false; }
  P.selected = { hand, src: n.src, start, piano: !!n.piano };
  showEdit();
});
function showEdit() {
  const sel = P.selected; const bar = $('#edit-bar'); bar.hidden = false;
  $$('.score .note.sel').forEach((x) => x.classList.remove('sel'));
  (P.score.byStart.get(sel.start) || []).filter((g) => g.classList.contains('hand-' + sel.hand)).forEach((g) => g.classList.add('sel'));
  const isMel = sel.hand === 'R' || sel.piano;
  $$('#edit-bar [data-edit="up"], #edit-bar [data-edit="down"]').forEach((b) => (b.hidden = !isMel));
  const cs = $('#edit-chord'); cs.hidden = isMel;
  if (sel.piano) {
    const pn = P.song.sheet.piano[sel.src];
    $('#edit-what').textContent = pn ? pn.midi.map((m) => midiName(m + settings().transpose, P.song.sheet.flats)).join(' ') : '';
  } else if (isMel) {
    const m = P.song.sheet.melody[sel.src];
    $('#edit-what').textContent = m ? midiName(m.midi + settings().transpose, P.song.sheet.flats) : '';
  } else {
    const c = P.song.sheet.chords[sel.src];
    $('#edit-what').textContent = 'Chord';
    const opts = [];
    for (let r = 0; r < 12; r++) for (const q of ['maj', 'min', '7', 'm7', 'maj7', 'sus4', 'dim']) opts.push(`<option value="${r}|${q}">${chordName({ root: r, quality: q }, P.song.sheet.flats)}</option>`);
    cs.innerHTML = opts.join('');
    cs.value = `${c.root}|${c.quality}`;
  }
}
function closeEdit() { P.selected = null; $('#edit-bar').hidden = true; $$('.score .note.sel').forEach((x) => x.classList.remove('sel')); }
$('#edit-chord').onchange = (e) => {
  const [r, q] = e.target.value.split('|');
  const c = P.song.sheet.chords[P.selected.src]; c.root = +r; c.quality = q;
  persist(); const keep = P.selected; build(P.practice.step?.start ?? 0); P.selected = keep; showEdit();
};
$('#edit-bar').addEventListener('click', (e) => {
  const b = e.target.closest('[data-edit]'); if (!b) return;
  const act = b.dataset.edit;
  if (act === 'close') { closeEdit(); return; }
  const sel = P.selected; if (!sel) return;
  const sh = P.song.sheet;
  if (act === 'del') {
    if (sel.piano) sh.piano.splice(sel.src, 1);
    else if (sel.hand === 'R') sh.melody.splice(sel.src, 1); else sh.chords.splice(sel.src, 1);
    persist(); closeEdit(); build(P.practice.step?.start ?? 0); return;
  }
  if (sel.piano) {
    const pn = sh.piano[sel.src]; pn.midi = pn.midi.map((m) => m + (act === 'up' ? 1 : -1));
    pn.midi.forEach((m) => playNote(m + settings().transpose, 0, 0.4));
  } else if (sel.hand === 'R') {
    const m = sh.melody[sel.src]; m.midi += act === 'up' ? 1 : -1;
    playNote(m.midi + settings().transpose, 0, 0.4);
  }
  persist(); const keep = sel; build(P.practice.step?.start ?? 0); P.selected = keep; showEdit();
});

// animation
function frameLoop(now) {
  P.raf = requestAnimationFrame(frameLoop);
  if (!P.practice || $('#view-play').hidden) return;
  const pr = P.practice;
  pr.tick(now);
  let target = pr.cursor;
  if (P.playback) {
    const ctx = audioCtx();
    target = P.playback.from + Math.max(0, ctx.currentTime - P.playback.t0) * P.playback.bps;
    if (target > P.arr.bars * P.arr.beatsPerBar + 1) stopPlayback();
  }
  if (pr.mode === 'tempo' && pr.state === 'running') P.shown = target;
  else P.shown += (target - P.shown) * 0.2;
  const x = P.score.xOf(P.shown) * P.scale;
  $('#scroller').style.transform = `translate3d(${(P.playX - x).toFixed(1)}px,0,0)`;
}

function stopEverything() {
  stopPlayback();
  if (P.listening) stopListening();
  closeEdit();
  $('#settings').hidden = true; $('#done-sheet').hidden = true;
  if (add.recorder?.state === 'recording') { clearInterval(add.timer); add.recorder.onstop = null; add.recorder.stop(); add.stream?.getTracks().forEach((t) => t.stop()); }
}

// ---------------- boot ----------------
if ('serviceWorker' in navigator && location.protocol === 'https:' && window.self === window.top && !document.getElementById('kp-worker-src')) {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
    // home-screen apps resume instead of reloading: look for a new version each time the app comes back
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
  }).catch(() => {});
  // a new version took over: reload now, unless you're in the middle of playing
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return;
    const busy = P.listening || P.playback || location.hash.startsWith('#/play/');
    if (busy) { toast('KeyPath was updated. Go back to the song list to load the new version.', 6000); window.addEventListener('hashchange', () => { if (!location.hash.startsWith('#/play/') && !reloading) { reloading = true; location.reload(); } }); return; }
    reloading = true; location.reload();
  });
}
applyMicAvailability();
detectDesktop();
joinFromLink().finally(startAutoSync);
try { prefetchPiano(); } catch { /* the synth still works */ }
route();

// exposed for automated tests
window.__keypath = { P, getSong, spell, QUAL };
