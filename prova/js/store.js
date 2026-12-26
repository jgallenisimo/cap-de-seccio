// Emmagatzematge local (IndexedDB). Aquí hi ha l'única còpia de les partitures i les anotacions del músic, i per això:
//   - una lectura que falla és un error, mai un «no hi ha res»: si no, l'app desaria una biblioteca buida al damunt de la bona;
//   - si el sistema tanca la base de dades (l'iPad ho fa quan l'app passa una estona en segon pla), es torna a obrir i es repeteix;
//   - el que no s'ha pogut desar es queda a la memòria i es torna a provar sol. `watchDisk` avisa mentre en quedi.
const PROVA = location.pathname.includes('/prova/'); // la versió de prova no comparteix dades amb la bona
export const DB = PROVA ? 'cap-de-seccio-prova' : 'cap-de-seccio';
const mem = new Map(), turn = new Map(); // el que encara no és al disc; i l'últim canvi demanat de cada clau
let dbp = null, only = false, shed = null, tell = () => {}, timer; // only: el navegador no deixa desar res
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const FLAG = DB === 'cap-de-seccio' ? 'cds-db' : 'cds-db-prova'; // la prova i l'app de debò comparteixen adreça
const flag = (v) => { try { return v ? localStorage.setItem(FLAG, v) : localStorage.getItem(FLAG); } catch { return null; } };
const bus = typeof BroadcastChannel === 'function' ? new BroadcastChannel(DB) : null;

function open() {
  return dbp ??= new Promise((ok, no) => {
    const late = setTimeout(() => no(new Error('la base de dades no respon')), 6000), r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => { clearTimeout(late); const db = r.result; db.onclose = () => { dbp = null; }; db.onversionchange = () => { db.close(); dbp = null; }; flag('1'); ok(db); };
    r.onerror = () => { clearTimeout(late); no(r.error); };
  });
}
async function once(mode, fn) {
  const db = await open();
  return new Promise((ok, no) => {
    const tx = db.transaction('kv', mode), late = setTimeout(() => { no(new Error('el disc no respon')); try { tx.abort(); } catch { /* ja s'ha acabat */ } }, 30000), r = fn(tx.objectStore('kv')), end = (f, v) => { clearTimeout(late); f(v); };
    tx.oncomplete = () => end(ok, r.result); tx.onabort = tx.onerror = () => end(no, tx.error || r.error || new Error('disc'));
  });
}
const full = (e) => e?.name === 'QuotaExceededError';
async function run(mode, fn, stale) {
  for (const pause of [30, 150, 500, 1500, 0]) {
    if (stale?.()) return undefined;
    try { return await once(mode, fn); } catch (e) {
      if (full(e) || !pause) throw e;
      const old = dbp; dbp = null; old?.then((db) => db.close(), () => {}); await wait(pause);
    }
  }
}
// Navegació privada o disc prohibit: es pot fer servir l'app, però només amb la memòria. Si aquí ja s'hi havia desat res, és una avaria i no es dona per buit.
const barred = async (e) => { if (flag()) throw e; only = true; tell(true, false); };

export function watchDisk(fn) { tell = fn; }
export const whenFull = (fn) => { shed = fn; }; // pages.js: esborra dibuixos que es poden tornar a fer
export function onOther(fn) { if (bus) bus.onmessage = (e) => fn(e.data); } // una altra finestra de l'app ha desat aquesta clau

export async function get(k) {
  if (mem.has(k)) return mem.get(k);
  if (only) return undefined;
  try { return await run('readonly', (s) => s.get(k)); } catch (e) { await barred(e); }
}
// Per a dades que no són imprescindibles: si no es poden llegir, es continua sense.
export const peek = (k) => get(k).catch(() => undefined);
export async function set(k, v) {
  const n = (turn.get(k) || 0) + 1, old = () => turn.get(k) !== n; turn.set(k, n);
  try {
    if (only) throw new Error('sense disc');
    try { await run('readwrite', (s) => s.put(v, k), old); } catch (e) { if (!full(e) || !shed || old()) throw e; await shed(); await run('readwrite', (s) => s.put(v, k), old); }
    if (!old() && mem.delete(k) && !mem.size) tell(false, false);
    bus?.postMessage(k); return true;
  } catch (e) {
    if (old()) return false;
    console.warn('desar', k, e); mem.set(k, v); tell(true, full(e)); clearTimeout(timer); if (!only) timer = setTimeout(again, 5000); return false;
  }
}
const again = async () => { for (const [k, v] of [...mem]) if (!await set(k, v)) break; };
// Còpies que es poden tornar a fer: si no hi caben, no passa res i no s'intenta més.
export async function cache(k, v) { if (only) return false; try { await once('readwrite', (s) => s.put(v, k)); return true; } catch { return false; } }
export async function del(k) { mem.delete(k); turn.set(k, (turn.get(k) || 0) + 1); if (!only) try { await run('readwrite', (s) => s.delete(k)); } catch { /* es queda ocupant lloc, i prou */ } }
export async function keys() { let l = []; if (!only) try { l = (await run('readonly', (s) => s.getAllKeys())) || []; } catch { /* només la memòria */ } return [...new Set([...l, ...mem.keys()])]; }
export async function sha256(buf) {
  if (!crypto.subtle) return sha(new Uint8Array(buf)).slice(0, 40); // adreça local sense https
  const h = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 40);
}

// SHA-256 en JavaScript, per a les pàgines servides sense https (l'assaig sense internet).
function sha(u) {
  const K = [], H = [], root = (x, p) => { const r = x ** p; return (r - Math.floor(r)) * 2 ** 32 | 0; };
  for (let n = 2; K.length < 64; n++) { let prime = true; for (let d = 2; d * d <= n; d++) if (n % d === 0) { prime = false; break; } if (prime) { if (H.length < 8) H.push(root(n, 1 / 2)); K.push(root(n, 1 / 3)); } }
  const len = u.length, total = (len + 9 + 63) >> 6 << 6, tail = new Uint8Array(128), from = len >> 6 << 6, w = new Int32Array(64);
  tail.set(u.subarray(from)); tail[len - from] = 128; const end = new DataView(tail.buffer), last = total - from; end.setUint32(last - 8, Math.floor(len / 2 ** 29)); end.setUint32(last - 4, len << 3);
  for (let p = 0; p < total; p += 64) {
    const s = p < from ? u : tail, o = p < from ? p : p - from;
    for (let i = 0; i < 16; i++) w[i] = s[o + i * 4] << 24 | s[o + i * 4 + 1] << 16 | s[o + i * 4 + 2] << 8 | s[o + i * 4 + 3];
    for (let i = 16; i < 64; i++) { const a = w[i - 15], b = w[i - 2]; w[i] = w[i - 16] + w[i - 7] + ((a >>> 7 | a << 25) ^ (a >>> 18 | a << 14) ^ a >>> 3) + ((b >>> 17 | b << 15) ^ (b >>> 19 | b << 13) ^ b >>> 10) | 0; }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const x = h + ((e >>> 6 | e << 26) ^ (e >>> 11 | e << 21) ^ (e >>> 25 | e << 7)) + (e & f ^ ~e & g) + K[i] + w[i] | 0, y = ((a >>> 2 | a << 30) ^ (a >>> 13 | a << 19) ^ (a >>> 22 | a << 10)) + (a & b ^ a & c ^ b & c) | 0;
      h = g; g = f; f = e; e = d + x | 0; d = c; c = b; b = a; a = x + y | 0;
    }
    [a, b, c, d, e, f, g, h].forEach((v, i) => { H[i] = H[i] + v | 0; });
  }
  return H.map((v) => (v >>> 0).toString(16).padStart(8, '0')).join('');
}
