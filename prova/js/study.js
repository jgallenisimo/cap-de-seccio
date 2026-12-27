// Mode estudi: els passatges marcats a les partitures, junts i en l'ordre en què hi surten.
// Un passatge és només un rectangle {id, page, x0, y0, x1, y1, t} (coordenades com les de les anotacions). El tros de partitura i les marques
// es dibuixen cada vegada a partir de l'original: per això sempre porten les últimes anotacions, pròpies i del cap.
// És personal: es desa al costat de la capa pròpia (`study:…`) i no surt mai del dispositiu.
import * as store from './store.js';
import { $, S, el, toast, busy, fail } from './ui.js';
import { lib, renderLibrary } from './library.js';
import { paint as paintReader } from './reader.js';
import { Book, decode, free } from './pages.js';
import { archived } from './archive.js';
import { draw, Q } from './geometry.js';
import { Session, keys } from './session.js';

const MAXW = 1500; // amplada màxima de la pàgina sencera (px): un tros petit no s'amplia sense mesura
const many = (n, one, more) => n === 1 ? '1 ' + one : n + ' ' + more;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const body = $('stuList');
let W = null, came = null; // W: l'estudi obert; came: el passatge des d'on s'ha anat a la partitura

// Ordre de lectura: per pàgina, de dalt a baix, i d'esquerra a dreta els que són al mateix sistema.
export function inOrder(list) {
  const out = []; let row = [];
  const flush = () => { out.push(...row.sort((a, b) => a.x0 - b.x0)); row = []; };
  for (const b of [...list].sort((a, b) => a.page - b.page || a.y0 - b.y0)) {
    const f = row[0], shared = f && f.page === b.page ? Math.min(f.y1, b.y1) - Math.max(f.y0, b.y0) : 0;
    if (f && shared < Math.min(f.y1 - f.y0, b.y1 - b.y0) / 2) flush();
    row.push(b);
  }
  flush(); return out;
}
// Partitures amb algun passatge, per produccions: [{id, name, list: [[partitura, quants]]}]. Les que no són de cap producció van juntes, al final.
async function marked() {
  const out = [], seen = new Set(), n = new Map(await Promise.all([...new Set(lib.scores.map((s) => keys(s).studyKey))].map(async (k) => [k, (await store.get(k))?.length])));
  for (const p of [...lib.prods, { id: null, name: 'Sense producció' }]) {
    const list = [];
    for (const s of [...lib.scores].sort((a, b) => a.t - b.t)) { // sempre en el mateix ordre, encara que se n'obri una
      const k = keys(s).studyKey; if ((lib.prods.some((x) => x.id === s.prod) ? s.prod : null) !== p.id || seen.has(p.id + k)) continue; seen.add(p.id + k);
      if (n.get(k)) list.push([s, n.get(k)]);
    }
    if (list.length) out.push({ id: p.id, name: p.name, list });
  }
  return out;
}
let turn = 0;
export async function renderStudy() {
  const id = ++turn, all = (await marked()).filter((p) => lib.filter ? p.id === lib.filter : !archived(lib.prods.find((x) => x.id === p.id))); if (id !== turn) return;
  $('stuBox').hidden = !all.length; $('stuHead').hidden = !!lib.filter;
  $('stuRows').replaceChildren(...all.map((p) => el('button', { className: 'room', onclick: () => open(p.id) }, el('span', {}, el('b', { textContent: lib.filter ? 'Estudi' : p.name }), el('small', { textContent: `${many(p.list.reduce((a, [, n]) => a + n, 0), 'passatge', 'passatges')} per treballar` })), el('i', { textContent: 'Obre' }))));
}

/* ---------- Obrir i tancar ---------- */
// prod: l'estudi d'una producció (null: les partitures sense producció). HERE: només la partitura oberta al lector.
export const HERE = Symbol('aquí');
export async function open(prod) {
  const here = prod === HERE, group = here ? null : (await marked()).find((p) => p.id === prod); if (!here && !group) return;
  const w = { here, prod, name: group?.name, items: [], rows: [], off: new AbortController(), live: null };
  try {
    await busy('Obrint l\'estudi…', async () => {
      w.items = (await Promise.all((here ? [S.score] : group.list.map(([x]) => x)).map(async (s) => {
        let ses = S.ses, doc = S.pdf;
        if (!here) { const saved = s.code && await store.get('info:' + s.code); ses = new Session(null, saved ? s.code : null, saved?.info || {}, saved?.my || {}); ses.quiet = true; await ses.loadPersonal(s); await ses.open(); }
        if (!here) { doc = new Book(s.hash, null, s.pages); doc.load = () => store.get('pdf:' + s.hash); try { await doc.count(); } catch (e) { console.warn('estudi', s.title, e); ses.close(); doc.close(); return null; } }
        return { s, ses, doc, sizes: (await store.peek('sizes:' + s.hash)) || {} };
      }))).filter(Boolean);
    });
  } catch (e) { drop(w); return fail(e, 'No s\'ha pogut obrir l\'estudi.'); }
  if (W) drop(W);
  W = w; S.study = true; $('study').hidden = false; $('toast').hidden = true;
  for (const it of w.items) it.ses.addEventListener('shared', () => { for (const r of w.rows) if (r.it === it) ink(r); }, { signal: w.off.signal });
  await build(); if (W !== w) return;
  const back = came && w.rows.find((r) => r.b.id === came); came = null; back ? back.box.scrollIntoView({ block: 'center' }) : body.scrollTop = 0;
  listen(w).catch((e) => console.warn('estudi', e));
}
function drop(w) { w.off.abort(); w.eye?.disconnect(); for (const r of w.rows) r.task?.cancel(); for (const x of sheets.values()) x.then(loose, () => {}); sheets.clear(); if (!w.here) for (const { ses, doc } of w.items) { ses.close(); doc.close(); } }
export function close() {
  if (!W) return; const { here } = W; drop(W); W = null; S.study = false; $('study').hidden = true; body.replaceChildren(); $('toast').hidden = true;
  here ? paintReader() : renderLibrary();
}
$('stuBack').onclick = close;

// Les marques noves del cap: es pregunta per cada partitura, i després s'escolta la que s'està mirant. No surt a la llista de connectats.
async function listen(w) {
  const far = w.here ? [] : w.items.filter((i) => i.ses.code && !i.ses.leader), todo = [...far];
  while (W === w && far.length) {
    const it = todo[0] || nearest(w, far);
    if (S.tr && it !== w.live) { w.live?.ses.detach(); w.live = it; it.ses.attach(S.tr); for (let n = 0; W === w && !it.ses.fresh && n < 50; n++) await wait(100); }
    if (S.tr) todo.shift(); if (!todo.length || !S.tr) await wait(1000);
  }
}
function nearest(w, far) { const top = body.getBoundingClientRect().top, r = w.rows.find((x) => far.includes(x.it) && x.box.getBoundingClientRect().bottom > top + 40); return r?.it || w.live || far[0]; }

/* ---------- Pintar ---------- */
const shape = async (hash) => { const src = await store.peek('thumb:' + hash), i = new Image(); if (src) try { i.src = src; await i.decode(); return [i.naturalWidth, i.naturalHeight]; } catch { /* miniatura malmesa */ } return [210, 297]; };
async function build() {
  const w = W, out = [], rows = [];
  // La forma de cada pàgina: la que ja se sap o, el primer cop, la de la miniatura; en dibuixar-la es comprova (fits). Així la llista surt sense esperar cap pàgina.
  await Promise.all(w.items.map(async (it) => { it.guess ??= Object.values(it.sizes)[0] || await shape(it.s.hash); })); if (W !== w) return;
  for (const it of w.items) {
    const list = inOrder(it.ses.study.values()).filter((b) => b.page <= it.doc.numPages); if (!list.length) continue;
    if (!w.here) out.push(el('h2', { textContent: it.s.title }));
    for (const b of list) {
      const [width, height] = it.sizes[b.page] || it.guess, base = el('canvas'), top = el('canvas');
      const crop = el('button', { className: 'crop', title: 'Obre\'l a la partitura', ariaLabel: `Obre a la partitura el passatge de la pàgina ${b.page}`, onclick: () => visit(r) }, base, top);
      const box = el('article', {}, crop, el('div', { className: 'head' }, el('span', { textContent: 'Pàgina ' + b.page }), el('button', { className: 'ic', title: 'Treu de l\'estudi', ariaLabel: `Treu de l'estudi el passatge de la pàgina ${b.page}`, innerHTML: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>', onclick: () => done(r) })));
      const r = { it, b, W: width, H: height, base, top, crop, box }; rows.push(r); out.push(box);
    }
  }
  if (W !== w) return;
  w.rows = rows; w.eye?.disconnect(); body.replaceChildren(...out); note(); size();
  // Només tenen dibuix els passatges que es veuen o són a prop.
  w.eye = new IntersectionObserver((l) => { for (const e of l) { const r = rows.find((x) => x.crop === e.target); r.seen = e.isIntersecting; r.seen ? render(r) : blank(r); } }, { root: body, rootMargin: '80% 0px' });
  for (const r of rows) w.eye.observe(r.crop);
}
function note() {
  const n = W.rows.length; $('stuTitle').textContent = 'Estudi' + (W.name ? ' · ' + W.name : '');
  $('stuNote').textContent = n ? `${many(n, 'passatge', 'passatges')} per treballar. Toca'n un per anar-hi a la partitura.` : 'No hi ha cap passatge. A la partitura, toca el triangle vermell i arrossega el dit per damunt del que vols treballar.';
}
function size() {
  const room = body.clientWidth - 2 * parseFloat(getComputedStyle(body).paddingLeft), high = body.clientHeight * .85;
  for (const r of W.rows) {
    const fw = (r.b.x1 - r.b.x0) / Q, fh = (r.b.y1 - r.b.y0) / Q, k = r.H / r.W; r.full = Math.min(room / fw, MAXW, high / (fh * k)); // amplada que tindria la pàgina sencera
    r.crop.style.width = r.full * fw + 'px'; r.crop.style.height = r.full * k * fh + 'px';
  }
}
const blank = (r) => { r.task?.cancel(); r.task = null; r.done = 0; r.step = ''; r.base.width = r.base.height = r.top.width = r.top.height = 0; };
// Les pàgines desades (pages.js), a punt per retallar-ne passatges. Només es tenen les últimes: a pantalla completa ocupen molt.
const sheets = new Map(), HOLD = 4, loose = (x) => x.bitmap ? x.bitmap.close() : free(x);
function sheet(it, n) {
  const k = it.doc.hash + ':' + n; let x = sheets.get(k); sheets.delete(k); sheets.set(k, x ??= it.doc.make(n).then(async (p) => ({ ...await createImageBitmap(p.blob).then((b) => ({ el: b, bitmap: b }), () => decode(p.blob)), w: p.w, h: p.h }))); x.catch(() => sheets.delete(k));
  while (sheets.size > HOLD) { const [old, y] = sheets.entries().next().value; sheets.delete(old); y.then((z) => setTimeout(loose, 1000, z), () => {}); } return x;
}
// Primer es retalla la imatge desada de la pàgina, que surt de seguida. Si el passatge es veu més gros que la imatge, després s'afina amb el PDF, d'un en un i sense que es noti.
// El tros ja dibuixat es desa petit: les altres vegades surt a l'instant, sense tocar la pàgina sencera ni el PDF. Les anotacions no hi van mai: es pinten a part, sempre les d'ara.
const slot = (r) => `tros:${r.it.doc.hash}:${r.b.id}`;
const keep = (r, full) => { if (r.it.doc.hash) r.base.toBlob(async (b) => b && store.cache(slot(r), { full, data: await b.arrayBuffer() }), 'image/jpeg', .92); };
// La pàgina no tenia la forma que es pensava: es corregeix, i es recorda. Diu si ja estava bé.
function fits(r, w, h) {
  const { it, b } = r, was = it.sizes[b.page]; if (!was || was[0] !== w || was[1] !== h) { it.sizes[b.page] = [w, h]; if (it.s.hash) store.cache('sizes:' + it.s.hash, { ...it.sizes }); }
  if (Math.abs(h / w / (r.H / r.W) - 1) < .004) return true;
  for (const x of W?.rows || []) if (x.it === it && x.b.page === b.page) { x.W = w; x.H = h; } size(); for (const x of W.rows) if (x.seen) render(x); return false;
}
async function render(r) {
  const d = Math.min(devicePixelRatio || 1, 2), full = r.full * d; if (r.done === full) return; blank(r); r.done = full;
  const c = r.base, k = r.H / r.W, on = () => r.done === full && r.seen; c.width = r.top.width = Math.round(full * (r.b.x1 - r.b.x0) / Q); c.height = r.top.height = Math.round(full * k * (r.b.y1 - r.b.y0) / Q); ink(r);
  const g = c.getContext('2d', { alpha: false }); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); r.step = 'imatge';
  const got = await store.peek(slot(r)); if (!on()) return;
  if (got?.data) try { const x = await decode(new Blob([got.data], { type: 'image/jpeg' })); if (!on()) return free(x); g.drawImage(x.el, 0, 0, c.width, c.height); free(x); r.step = got.full >= full * .98 ? '' : 'fi'; } catch (e) { console.warn('tros', e); }
  if (r.step) work();
}
// La feina que queda es fa d'una en una, començant pel que hi ha a la pantalla: primer es retalla la imatge desada de cada pàgina i, quan ja es veuen tots,
// els que surten més grossos que la imatge s'afinen amb el PDF; si mentrestant se n'ha d'ensenyar un altre, l'afinat s'espera. Si res d'això falla, es queda el que ja es veia.
const working = {}, next = (step) => { const w = W, top = w && body.getBoundingClientRect(); return w ? w.rows.filter((r) => r.seen && r.done && r.step === step && !r.at).sort((a, b) => far(a, top) - far(b, top))[0] : null; };
async function inTurn(step, fn, after) {
  const many = step === 'imatge' ? 3 : 1; if ((working[step] || 0) >= many) return; working[step] = (working[step] || 0) + 1; if (many > 1) inTurn(step, fn, after);
  try {
    for (let r; (r = next(step));) {
      const w = W, full = r.done; r.at = full;
      try { await fn(r, full); } catch (e) { if (W === w) console.warn('passatge', e); if (r.done === full && r.step === step) r.step = after; } finally { r.at = 0; }
      await wait(0);
    }
  } finally { working[step]--; }
}
async function work() {
  for (const r of W?.rows || []) if (r.task && r.step === 'fi' && next('imatge')) r.task.cancel(); // l'afinat ja es reprendrà
  await inTurn('imatge', cut, 'fi'); await wait(300); if (!working.imatge && !next('imatge')) inTurn('fi', async (r, full) => { while (next('imatge') || working.imatge) await wait(100); if (r.seen && r.done === full) await refine(r, full); }, '');
}
async function cut(r, full) {
  if (!await r.it.doc.pic(r.b.page)) return refine(r, full); // partitura acabada d'afegir, encara sense imatges: només es dibuixa el tros
  const { el: pic, w, h } = await sheet(r.it, r.b.page); if (r.done !== full || !fits(r, w, h)) return;
  const c = r.base, g = c.getContext('2d'), k = r.H / r.W, wide = pic.width || pic.naturalWidth, high = pic.height || pic.naturalHeight; if (!wide) throw new Error('imatge buida');
  g.imageSmoothingQuality = 'high'; g.drawImage(pic, r.b.x0 / Q * wide, r.b.y0 / Q * high, c.width / full * wide, c.height / (full * k) * high, 0, 0, c.width, c.height);
  r.step = full > wide * 1.1 ? 'fi' : ''; keep(r, r.step ? wide : full);
}
async function refine(r, full) {
  const c = el('canvas', { width: r.base.width, height: r.base.height }), k = r.H / r.W;
  try {
    await r.it.doc.use(async (doc) => {
      const page = await doc.getPage(r.b.page), v = page.getViewport({ scale: 1 }); if (r.done !== full || !fits(r, v.width, v.height)) return;
      const task = r.task = page.render({ canvasContext: c.getContext('2d', { alpha: false }), viewport: page.getViewport({ scale: full / v.width, offsetX: -r.b.x0 / Q * full, offsetY: -r.b.y0 / Q * full * k }) });
      await task.promise.catch((e) => { if (e?.name !== 'RenderingCancelledException') throw e; task.stopped = true; }); if (r.task === task) r.task = null; if (r.done !== full || task.stopped) return;
      r.step = ''; r.base.getContext('2d').drawImage(c, 0, 0); keep(r, full);
    });
  } finally { c.width = c.height = 0; }
}
const far = (r, box) => { const b = r.box.getBoundingClientRect(); return Math.max(0, box.top - b.bottom, b.top - box.bottom); }; // els de la pantalla, primer
// Totes les marques que valen ara: les del cap que no s'han descartat i les pròpies.
function ink(r) {
  if (!r.done) return; const { ses } = r.it, g = r.top.getContext('2d'), full = r.done, k = r.H / r.W, t = (a, b) => a.t - b.t;
  g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, r.top.width, r.top.height); g.translate(-r.b.x0 / Q * full, -r.b.y0 / Q * full * k);
  const cap = (ses.leader ? [...ses.shared.values()] : ses.pending()).filter((a) => ses.toLocal(a.page) === r.b.page).sort(t), own = [...ses.personal.values()].filter((a) => a.page === r.b.page).sort(t);
  for (const a of [...cap, ...own]) draw(g, a, full, full * k);
}
let late; new ResizeObserver(() => { clearTimeout(late); late = setTimeout(() => { if (!W) return; size(); for (const r of W.rows) if (r.seen) render(r); }, 80); }).observe(body);

/* ---------- Accions ---------- */
async function done(r) {
  const w = W, { it, b } = r; store.del(slot(r)).catch(() => {}); it.ses.changeStudy([], [b]); const at = body.scrollTop; await build(); body.scrollTop = at;
  toast('Passatge tret de l\'estudi.', 'Desfés', async () => { it.ses.changeStudy([b], []); if (W === w) { await build(); body.scrollTop = at; } else if (S.ses) paintReader(); else renderStudy(); });
}
async function visit({ it, b }) {
  const { here, prod } = W; came = b.id; S.fromStudy = here ? null : { prod };
  if (here) { close(); return S.visit(b.page); }
  it.s.page = b.page; close(); await S.open(it.s); if (!S.ses) S.fromStudy = null; else if (S.page !== b.page) S.visit(b.page);
}
// Amb el pedal es va d'un passatge a l'altre.
const step = (d) => {
  const top = body.getBoundingClientRect().top + 12, y = W.rows.map((r) => r.box.getBoundingClientRect().top - top), i = d > 0 ? y.findIndex((v) => v > 8) : y.findLastIndex((v) => v < -8);
  if (i >= 0) body.scrollBy({ top: y[i], behavior: 'smooth' }); else if (d < 0) body.scrollTo({ top: 0, behavior: 'smooth' });
};
export const act = { next: () => step(1), prev: () => step(-1) };
