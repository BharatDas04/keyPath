// Keeps "Your songs" the same on every device, through a small Supabase database
// (see sync/supabase-setup.sql). No accounts: each library has a long random sync code,
// shared between devices as a link (…/#sync=CODE).
import { SYNC_URL, SYNC_KEY } from './sync-config.js';
import { loadLibrary, upsertSong, deleteSong, deletedIds, dirtyIds, clearDirty, markAllDirty, onLibraryChange, isDemoId, restoredAt } from './songs.js';

const CODE_KEY = 'keypath.sync.code', SEQ_KEY = 'keypath.sync.seq', LAST_KEY = 'keypath.sync.last';
const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const set = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, String(v)); } catch { /* blocked */ } };

export const syncAvailable = () => !!(SYNC_URL && SYNC_KEY);
export const syncCode = () => get(CODE_KEY);
export const lastSynced = () => +get(LAST_KEY) || 0;

let status = { state: 'off', error: null };
const statusListeners = new Set();
export function onSyncStatus(fn) { statusListeners.add(fn); fn(status); }
function setStatus(state, error = null) { status = { state, error }; statusListeners.forEach((f) => f(status)); }
let pulledListener = () => {};
export function onRemoteChange(fn) { pulledListener = fn; }

export function syncLink(code = syncCode()) {
  const u = new URL(location.href); u.hash = '#sync=' + code; u.search = '';
  // links made in the Windows app (127.0.0.1) still point at the web version, which works everywhere
  if (/^(127\.0\.0\.1|localhost)$/.test(u.hostname)) return 'https://bharatdas04.github.io/keyPath/#sync=' + code;
  return u.href;
}
export function parseSyncCode(text) {
  const m = /(?:#sync=|^)([A-Za-z0-9_-]{24,64})\s*$/.exec(String(text || '').trim());
  return m ? m[1] : null;
}

function newCode() {
  const b = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function rpc(fn, body) {
  const r = await fetch(`${SYNC_URL.replace(/\/$/, '')}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: SYNC_KEY, Authorization: `Bearer ${SYNC_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!r.ok) {
    let msg = `HTTP ${r.status}`;
    try { const j = await r.json(); msg = j.message || j.error || msg; } catch { /* not json */ }
    throw new Error(msg);
  }
  return r.json();
}

// Start syncing this device with a new library (turnOn()) or an existing one (join(code)).
export async function turnOn() { return join(newCode()); }
export async function join(code) {
  set(CODE_KEY, code); set(SEQ_KEY, 0);
  markAllDirty(); // this device's songs join the shared library
  return syncNow();
}
export function turnOff() { set(CODE_KEY, null); set(SEQ_KEY, null); set(LAST_KEY, null); setStatus('off'); }

let running = null, again = false;
export function syncNow() {
  if (!syncAvailable() || !syncCode()) { setStatus('off'); return Promise.resolve(false); }
  if (running) { again = true; return running; }
  running = (async () => {
    let changedHere = false;
    try {
      do {
        again = false;
        setStatus('syncing');
        const code = syncCode();
        // 1) pull what other devices changed
        const rows = await rpc('kp_pull', { p_code: code, p_since: +get(SEQ_KEY) || 0 });
        const local = new Map(loadLibrary().map((s) => [s.id, s]));
        const del = deletedIds();
        const dirty = new Set(dirtyIds());
        let maxSeq = +get(SEQ_KEY) || 0;
        for (const row of rows) {
          maxSeq = Math.max(maxSeq, +row.seq);
          const mine = local.get(row.id);
          const myTime = dirty.has(row.id) ? Math.max(mine?.updated || 0, del[row.id] || 0, restoredAt(row.id)) : 0;
          if (myTime > row.updated_at) continue; // this device has a newer change; it is pushed below
          if (row.deleted) {
            if (mine || isDemoId(row.id)) { if (!del[row.id] || del[row.id] < row.updated_at) { deleteSong(row.id, { fromSync: true, at: row.updated_at }); changedHere = true; } }
          } else if (isDemoId(row.id)) {
            if (del[row.id] && del[row.id] < row.updated_at) { delete del[row.id]; try { localStorage.setItem('keypath.deleted.v1', JSON.stringify(del)); } catch { /* blocked */ } changedHere = true; }
          } else if (row.data && (!mine || (mine.updated || 0) < row.updated_at)) {
            upsertSong({ ...row.data, updated: row.updated_at }, { fromSync: true });
            changedHere = true;
          }
          dirty.delete(row.id);
        }
        set(SEQ_KEY, maxSeq);
        // 2) push what changed here
        const ids = dirtyIds();
        if (ids.length) {
          const lib = new Map(loadLibrary().map((s) => [s.id, s]));
          const del2 = deletedIds();
          const songs = ids.map((id) => {
            const s = lib.get(id);
            if (s) return { id, data: s, deleted: false, updated_at: s.updated || Date.now() };
            if (del2[id]) return { id, deleted: true, updated_at: del2[id] };
            if (isDemoId(id)) return { id, data: { restored: true }, deleted: false, updated_at: restoredAt(id) || Date.now() };
            return null;
          }).filter(Boolean);
          for (let i = 0; i < songs.length; i += 20) await rpc('kp_push', { p_code: code, p_songs: songs.slice(i, i + 20) });
          clearDirty(ids);
        }
        set(LAST_KEY, Date.now());
      } while (again);
      setStatus('ok');
    } catch (err) {
      console.warn('sync failed', err);
      setStatus('error', navigator.onLine === false ? 'offline' : String(err.message || err));
    } finally {
      running = null;
    }
    if (changedHere) pulledListener();
    return changedHere;
  })();
  return running;
}

// Sync on start, when the app comes back to the front, every minute while open, and shortly after a change.
let timer = 0;
export function startAutoSync() {
  if (!syncAvailable()) return;
  onLibraryChange(() => { clearTimeout(timer); timer = setTimeout(syncNow, 1500); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncNow(); });
  window.addEventListener('online', () => syncNow());
  setInterval(() => { if (document.visibilityState === 'visible') syncNow(); }, 60000);
  syncNow();
}
