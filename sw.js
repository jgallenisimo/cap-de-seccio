// Permet obrir l'app sense connexió. Primer la xarxa (sempre l'última versió); si no respon, la còpia desada.
const C = 'cap-de-seccio-18';
const FILES = ['./', 'css/app.css', 'manifest.webmanifest', 'icons/192.png', 'icons/icona.svg', 'css/jost.css', ...['main', 'ui', 'sections', 'tools', 'reader', 'library', 'concert', 'study', 'pedal', 'awake', 'store', 'transport', 'config', 'local', 'direct', 'hybrid', 'rooms', 'android', 'firebase', 'session', 'geometry', 'export', 'demo'].map((n) => `js/${n}.js`),
  ...['pdf.min', 'pdf.worker.min', 'pdf-lib.min', 'qrcode', 'firebase-app', 'firebase-auth', 'firebase-firestore'].map((n) => `vendor/${n}.js`)];
self.addEventListener('install', (e) => e.waitUntil(caches.open(C).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n.startsWith('cap-de-seccio-') && n !== C).map((n) => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.includes('/descarrega/')) return; // la pàgina de descàrrega, sempre de la xarxa
  const lib = u.pathname.includes('/vendor/');
  e.respondWith((async () => {
    const c = await caches.open(C), hit = await c.match(e.request, { ignoreSearch: true });
    if (lib && hit) return hit; // les biblioteques són grans i només canvien amb la versió de la memòria cau
    try {
      const r = await fetch(e.request, hit ? { signal: AbortSignal.timeout(4000) } : {});
      if (r.ok) c.put(e.request, r.clone());
      return r;
    } catch (err) { if (hit) return hit; throw err; }
  })());
});
