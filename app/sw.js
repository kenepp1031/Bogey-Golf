// Keeps the whole app and course on the phone so it opens with no signal.
// Raise VERSION whenever any file changes, so phones pick up the new copy.
const VERSION = 'bogey-4';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'logic.js', 'scene.js', 'manifest.webmanifest', 'icon-180.png', 'icon-512.png',
  'lib/three.module.js', 'lib/three.core.js', 'lib/OrbitControls.js',
  'data/course.json', 'data/ground.bin', 'data/greens.bin', 'data/trees.bin',
  ...[0, 1, 2, 3].flatMap(r => [0, 1].flatMap(c => [`data/c${r}${c}.webp`, `data/t${r}${c}.webp`]))];

self.addEventListener('install', e => e.waitUntil(
  caches.open(VERSION).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => /^(arrowhead|bogey)-/.test(k) && k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(VERSION).then(c => c.match(e.request, { ignoreSearch: true })).then(r => r || fetch(e.request)));
});
