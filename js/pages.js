// Les pàgines d'una partitura. NORMA: el músic ha de poder llegir sempre, falli el que falli.
// Tocant, cada pàgina és una imatge desada al dispositiu (`pic:HASH:n`) i carregada a la memòria: no depèn del motor de PDF, del disc ni de la xarxa.
// El PDF només es fa servir la primera vegada, per fer les imatges, i per veure-hi més nítid en ampliar. Si el seu motor cau o es penja, se n'engega un de nou.
import * as store from './store.js';
import { el } from './ui.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const MAXPX = 9e6, KEEP = 80e6; // píxels per pàgina, i octets d'imatges que es tenen a la memòria
let lib;
async function engine() {
  try { const m = await (lib ??= import('../vendor/pdf.min.js')); m.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.min.js', import.meta.url).href; return m; } catch (e) { lib = null; throw e; }
}
export const openPdf = async (buf) => (await engine()).getDocument({ data: buf.slice(0), isEvalSupported: false }).promise;
const final = (e) => ['PasswordException', 'InvalidPDFException'].includes(e?.name); // el fitxer és dolent: no cal insistir-hi

// Un dibuix a punt per posar a la pantalla: un canvas o, si no en queda memòria, la mateixa imatge.
export async function decode(blob) {
  const url = URL.createObjectURL(blob), img = new Image(); img.src = url;
  const src = await createImageBitmap(blob).catch(async () => { await img.decode(); return img; });
  const c = el('canvas', { width: src.width || src.naturalWidth, height: src.height || src.naturalHeight }), g = c.getContext('2d', { alpha: false });
  if (!g) { src.close?.(); await img.decode(); return { el: img, url }; }
  g.drawImage(src, 0, 0); src.close?.(); URL.revokeObjectURL(url); return { el: c };
}
// Safari triga molt a alliberar els canvas que ja no es fan servir i, quan en té massa, els deixa en blanc.
export function free(x) { if (x?.url) URL.revokeObjectURL(x.url); if (x?.el?.getContext) x.el.width = x.el.height = 0; }

const jpeg = (c) => new Promise((ok, no) => c.toBlob((b) => b ? ok(b) : no(new Error('imatge')), 'image/jpeg', .92));
// Prou nítid per a la pantalla sencera, es tingui agafada com es tingui.
function width(w, h) { const a = screen.width, b = screen.height, long = Math.max(a, b), short = Math.min(a, b), k = w / h; return Math.max(900, Math.min(Math.max(Math.min(short, long * k), Math.min(long, short * k)) * Math.min(devicePixelRatio || 1, 2), Math.sqrt(MAXPX * k))); }

export class Book {
  constructor(hash, buf, pages) { Object.assign(this, { hash, buf, numPages: pages, pics: new Map(), size: 0, making: new Map() }); }
  close() { this.closed = true; this.heal(); this.pics.clear(); }
  heal() { const d = this.doc; this.doc = null; d?.then((x) => x.destroy()).catch(() => {}); }
  // Tota feina amb el PDF té un límit de temps. A la primera fallada es torna a obrir amb un motor nou.
  async use(fn) {
    for (const ms of [8000, 45000]) {
      this.buf ??= await this.load?.(); // l'estudi només va a buscar el PDF si li cal
      if (!this.buf) throw new Error('falta el PDF');
      const p = this.doc ??= openPdf(this.buf); let t;
      try { return await Promise.race([(async () => fn(await p))(), new Promise((_, no) => { t = setTimeout(() => no(new Error('el PDF no respon')), ms); })]); }
      catch (e) { if (this.doc === p) this.heal(); if (final(e) || this.closed || ms > 8000) throw e; console.warn('pdf', e); } finally { clearTimeout(t); }
    }
  }
  async count() { return this.numPages ??= await this.use((d) => d.numPages); }
  getPage(n) { return this.use((d) => d.getPage(n)); }

  async pic(n) {
    const got = this.pics.get(n); if (got) return got;
    const d = await store.peek(`pic:${this.hash}:${n}`); if (!d) return null;
    return this.hold(n, { w: d.w, h: d.h, blob: new Blob([d.data], { type: 'image/jpeg' }) });
  }
  hold(n, x) { if (!this.closed && !this.pics.has(n) && this.size < KEEP) { this.pics.set(n, x); this.size += x.blob.size; } return x; }
  // La imatge de la pàgina; si encara no n'hi ha, es fa i es desa.
  make(n) {
    if (!this.making.has(n)) this.making.set(n, (async () => {
      const old = await this.pic(n); if (old) return old;
      const x = await this.use(async (doc) => {
        const page = await doc.getPage(n), v = page.getViewport({ scale: 1 }), vp = page.getViewport({ scale: width(v.width, v.height) / v.width }), c = el('canvas', { width: Math.round(vp.width), height: Math.round(vp.height) });
        try { await page.render({ canvasContext: c.getContext('2d', { alpha: false }), viewport: vp }).promise; return { w: v.width, h: v.height, blob: await jpeg(c) }; } finally { c.width = c.height = 0; page.cleanup(); }
      });
      if (this.hash) x.saved = store.cache(`pic:${this.hash}:${n}`, { w: x.w, h: x.h, data: await x.blob.arrayBuffer() });
      return this.hold(n, x);
    })().finally(() => this.making.delete(n)));
    return this.making.get(n);
  }
  async sheet(n) { const x = await this.make(n); return { w: x.w, h: x.h, ...await decode(x.blob) }; }
  // Deixa totes les pàgines a punt, de mica en mica i sense fer nosa. Torna false si no hi ha lloc per desar-les.
  async fill(from = 1, pause = async () => {}, on = () => true) {
    let room = true; const total = await this.count(), order = Array.from({ length: total }, (_, i) => (from - 1 + i) % total + 1);
    for (const n of order) { await pause(); if (this.closed || !on()) return null; try { if ((await (await this.make(n)).saved) === false) room = false; } catch (e) { console.warn('pàgina', n, e); if (final(e)) return false; room = false; } if (!this.pics.has(n) && !room) break; await wait(20); }
    if (room) await store.cache('pics:' + this.hash, total); return room;
  }
}

// Des de la biblioteca es preparen totes les partitures, encara que no s'hagin obert mai. S'atura quan se n'obre una.
let warming = null;
export function warm(scores, on) {
  return warming ??= (async () => {
    await wait(1500);
    for (const s of scores()) {
      if (!on()) return; if (!s.hash || await store.peek('pics:' + s.hash)) continue;
      const e = await navigator.storage?.estimate?.().catch(() => null); if (e?.quota && e.usage > e.quota * .7) return;
      const buf = await store.peek('pdf:' + s.hash); if (!buf) continue;
      const b = new Book(s.hash, buf, s.pages); try { if (await b.fill(1, undefined, on) === false) continue; } catch (x) { console.warn('preparar', s.title, x); } finally { b.close(); }
    }
  })().finally(() => { warming = null; });
}
// Neteja: imatges de partitures que ja no hi són i PDF eliminats fa més d'un mes. Les anotacions no s'esborren mai.
export async function sweep(scores) {
  const live = new Set(scores.map((s) => s.hash)), trash = (await store.get('trash')) || [], due = trash.filter((x) => !live.has(x.hash) && Date.now() - x.t > 30 * 864e5);
  for (const k of await store.keys()) { const [kind, hash] = String(k).split(':'); if (['pic', 'pics', 'sizes', 'tros'].includes(kind) && !live.has(hash)) await store.del(k); }
  for (const { hash } of due) { await store.del('pdf:' + hash); await store.del('thumb:' + hash); }
  const left = trash.filter((x) => !live.has(x.hash) && !due.includes(x)); if (left.length !== trash.length) await store.set('trash', left);
}
// El disc és ple: abans de deixar de desar una anotació, es llencen les imatges de les partitures que no són obertes.
export const shedPics = (open) => store.whenFull(async () => { const hash = open(); for (const k of await store.keys()) if (/^(pics?|tros):/.test(k) && String(k).split(':')[1] !== hash) await store.del(k); });
