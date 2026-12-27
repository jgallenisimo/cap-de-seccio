// Permet obrir l'app sense connexió. Cada versió es baixa sencera abans de fer-se servir: mai no es barregen fitxers de dues versions,
// i obrir l'app no depèn de la cobertura que hi hagi. La versió nova entra quan l'app ho demana (updates, a main.js), no pas mentre es toca.
// En publicar, puja sempre aquest número.
const PROVA = self.registration.scope.includes('/prova/'), PRE = PROVA ? 'prova-cds-' : 'cap-de-seccio-', C = PRE + '33';
const FILES = ['./', 'css/app.css', 'manifest.webmanifest', 'icons/180.png', 'icons/192.png', 'icons/icona.svg', 'css/jost.css', ...['main', 'ui', 'sections', 'tools', 'reader', 'pages', 'rescue', 'library', 'concert', 'study', 'pedal', 'awake', 'store', 'transport', 'config', 'local', 'direct', 'hybrid', 'rooms', 'android', 'firebase', 'session', 'merge', 'crop', 'archive', 'guide', 'invite', 'qr', 'geometry', 'export', 'demo'].map((n) => `js/${n}.js`),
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

// Les indicacions que el cap ha fet sense connexió i que l'app, aturada pel sistema, no pot enviar: ho demana main.js (later) i el navegador ho crida quan torna la connexió.
// Es llegeix la mateixa cua que té l'app i s'escriu amb les mateixes regles (firestore.rules): repetir-ho no fa res, i una versió antiga no en pot trepitjar cap de nova.
// La cua no es toca: l'app la buida quan torna i comprova que tot ja hi és.
const ask = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const base = (name) => new Promise((ok, no) => { const r = indexedDB.open(name); r.onupgradeneeded = () => r.transaction.abort(); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const field = (v) => v === null ? { nullValue: null } : typeof v === 'boolean' ? { booleanValue: v } : typeof v === 'string' ? { stringValue: v } : Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
const doc = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, field(v)]));
async function send() {
  const db = await base(PROVA ? 'cap-de-seccio-prova' : 'cap-de-seccio'), kv = () => db.transaction('kv').objectStore('kv'), todo = [];
  let net;
  try {
    net = await ask(kv().get('sync')); if (!net) return;
    for (const k of await ask(kv().getAllKeys(IDBKeyRange.bound('outbox:', 'outbox;')))) { const code = k.slice(7), ops = await ask(kv().get(k)), info = await ask(kv().get('info:' + code)); if (ops?.length && info?.my?.role === 'cap') todo.push([code, ops]); }
  } finally { db.close(); }
  if (!todo.length) return;
  const au = await base('firebaseLocalStorageDb'); let user; try { user = (await ask(au.transaction('firebaseLocalStorage').objectStore('firebaseLocalStorage').getAll())).map((r) => r.value).find((v) => v?.apiKey === net.apiKey && v.stsTokenManager); } finally { au.close(); }
  if (!user) return; let { accessToken: key, refreshToken, expirationTime } = user.stsTokenManager;
  if (!(expirationTime > Date.now() + 60000)) {
    const r = await fetch(`${net.auth}/v1/token?key=${net.apiKey}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }) }); if (!r.ok) throw new Error('clau ' + r.status); key = (await r.json()).id_token;
  }
  const root = `projects/${net.projectId}/databases/(default)/documents`;
  const commit = async (writes) => { const r = await fetch(`${net.store}/v1/${root}:commit`, { method: 'POST', headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' }, body: JSON.stringify({ writes }) }); if (!r.ok && r.status !== 403) throw new Error('enviar ' + r.status); return r.ok; };
  for (const [code, ops] of todo) {
    const last = new Map(); for (const o of ops) if (o.ann) last.set(o.id, o.ann); // de cada indicació, només l'última versió
    const marks = [...last].map(([id, a]) => ({ update: { name: `${root}/sessions/${code}/anns/${id}`, fields: doc({ ...a, ...(a.pts && { pts: a.pts.join(' ') }), ...(a.d && { d: JSON.stringify(a.d) }) }) } }));
    const rev = { update: { name: `${root}/sessions/${code}`, fields: doc({ rev: Date.now() }) }, updateMask: { fieldPaths: ['rev'] }, currentDocument: { exists: true } };
    for (let i = 0; i < marks.length; i += 200) { const part = marks.slice(i, i + 200); if (!await commit([...part, rev])) for (const m of part) await commit([m]); } // si n'hi ha una que ja no mana, les regles refusen tot el lot: van d'una en una
  }
}
// La connexió que acaba de tornar pot fallar encara uns segons; si es deixés córrer, el navegador no ho tornaria a provar fins al cap de cinc minuts.
async function insist() { for (let n = 0; ; n++) try { return await send(); } catch (e) { if (n === 7) throw e; await new Promise((r) => setTimeout(r, 4000)); } }
self.addEventListener('sync', (e) => { if (e.tag === 'indicacions') e.waitUntil(insist()); });
