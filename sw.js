// Offline support: cache the app shell. Network-first and revalidated with the server
// (cache: 'no-cache'), so a new version shows up on the next open, even from the home screen.
const CACHE = 'keypath-v6';
const SHELL = ['./', 'index.html', 'styles.css', 'manifest.webmanifest', 'icons/icon.svg', 'icons/apple-touch-icon.png',
  'js/app.js', 'js/arrange.js', 'js/audio.js', 'js/builtin-songs.js', 'js/dsp.js', 'js/glyphs.js', 'js/listen.js', 'js/practice.js', 'js/score.js', 'js/sheetimport.js', 'js/songs.js', 'js/sync.js', 'js/sync-config.js', 'js/transcribe.js', 'js/worker.js'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'no-cache' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request)));
});
