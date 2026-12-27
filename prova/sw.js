// Permet obrir l'app sense connexió. Cada versió es baixa sencera abans de fer-se servir: mai no es barregen fitxers de dues versions,
// i obrir l'app no depèn de la cobertura que hi hagi. La versió nova entra quan l'app ho demana (updates, a main.js), no pas mentre es toca.
// En publicar, puja sempre aquest número.
const PROVA = self.registration.scope.includes('/prova/'), PRE = PROVA ? 'prova-cds-' : 'cap-de-seccio-', C = PRE + '25';
const FILES = ['./', 'css/app.css', 'manifest.webmanifest', 'icons/180.png', 'icons/192.png', 'icons/icona.svg', 'css/jost.css', ...['main', 'ui', 'sections', 'tools', 'reader', 'pages', 'rescue', 'library', 'concert', 'study', 'pedal', 'awake', 'store', 'transport', 'config', 'local', 'direct', 'hybrid', 'rooms', 'android', 'firebase', 'session', 'merge', 'invite', 'qr', 'geometry', 'export', 'demo'].map((n) => `js/${n}.js`),
  ...['pdf.min', 'pdf.worker.min', 'pdf-lib.min', 'qrcode', 'firebase-app', 'firebase-auth', 'firebase-firestore'].map((n) => `vendor/${n}.js`)];
self.addEventListener('install', (e) => e.waitUntil(caches.open(C).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))));
self.addEventListener('message', (e) => { if (e.data === 'ara') self.skipWaiting(); });
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n.startsWith(PRE) && n !== C).map((n) => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url), root = new URL(self.registration.scope).pathname, path = u.pathname.slice(root.length);
  if (e.request.method !== 'GET' || u.origin !== location.origin || !u.pathname.startsWith(root) || path.startsWith('descarrega/') || (!PROVA && path.startsWith('prova/'))) return; // la pàgina de descàrrega, sempre de la xarxa
  e.respondWith((async () => {
    const c = await caches.open(C), hit = await c.match(e.request.mode === 'navigate' ? './' : e.request, { ignoreSearch: true });
    return hit || fetch(e.request);
  })());
});
