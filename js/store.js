// Emmagatzematge local (IndexedDB) amb reserva en memòria si el navegador el bloqueja.
const mem = new Map();
let dbp = null;
export let persistent = true;

function open() {
  return dbp ??= new Promise((ok) => {
    try {
      const r = indexedDB.open('cap-de-seccio', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => ok(r.result);
      r.onerror = () => { persistent = false; ok(null); };
    } catch { persistent = false; ok(null); }
  });
}
async function run(mode, fn) {
  const db = await open();
  if (!db) return undefined;
  return new Promise((ok, no) => {
    const tx = db.transaction('kv', mode);
    const r = fn(tx.objectStore('kv'));
    tx.oncomplete = () => ok(r.result);
    tx.onerror = tx.onabort = () => no(tx.error);
  });
}
export async function get(k) {
  if (mem.has(k)) return mem.get(k);
  try { return await run('readonly', (s) => s.get(k)); } catch { return undefined; }
}
export async function set(k, v) {
  try {
    if (await open()) { await run('readwrite', (s) => s.put(v, k)); mem.delete(k); return true; }
  } catch { persistent = false; }
  mem.set(k, v);
  return false;
}
export async function del(k) { mem.delete(k); try { if (await open()) await run('readwrite', (s) => s.delete(k)); } catch { /* ja no hi és */ } }
export async function keys() { let l = []; try { if (await open()) l = (await run('readonly', (s) => s.getAllKeys())) || []; } catch { /* només la memòria */ } return [...new Set([...l, ...mem.keys()])]; }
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
