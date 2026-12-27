// Mode estudi: els passatges marcats a les partitures, junts i en l'ordre en què hi surten.
// Un passatge és només un rectangle {id, page, x0, y0, x1, y1, t} (coordenades com les de les anotacions). El tros de partitura i les marques
// es dibuixen cada vegada a partir de l'original: per això sempre porten les últimes anotacions, pròpies i del cap.
// És personal: es desa al costat de la capa pròpia (`study:…`) i no surt mai del dispositiu.
import * as store from './store.js';
import { $, S, el, toast, busy, fail } from './ui.js';
import { lib, renderLibrary } from './library.js';
import { paint as paintReader } from './reader.js';
import { Book } from './pages.js';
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
  const out = [], seen = new Set();
  for (const p of [...lib.prods, { id: null, name: 'Sense producció' }]) {
    const list = [];
    for (const s of [...lib.scores].sort((a, b) => a.t - b.t)) { // sempre en el mateix ordre, encara que se n'obri una
      const k = keys(s).studyKey; if ((lib.prods.some((x) => x.id === s.prod) ? s.prod : null) !== p.id || seen.has(p.id + k)) continue; seen.add(p.id + k);
      const n = (await store.get(k))?.length; if (n) list.push([s, n]);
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
      for (const s of here ? [S.score] : group.list.map(([x]) => x)) {
        let ses = S.ses;
        if (!here) { const saved = s.code && await store.get('info:' + s.code); ses = new Session(null, saved ? s.code : null, saved?.info || {}, saved?.my || {}); ses.quiet = true; await ses.loadPersonal(s); await ses.open(); }
        const buf = here || await store.get('pdf:' + s.hash); if (!buf) { ses.close(); continue; }
        w.items.push({ s, ses, doc: here ? S.pdf : new Book(s.hash, buf, s.pages) });
      }
    });
  } catch (e) { drop(w); return fail(e, 'No s\'ha pogut obrir l\'estudi.'); }
  if (W) drop(W);
  W = w; S.study = true; $('study').hidden = false; $('toast').hidden = true;
  for (const it of w.items) it.ses.addEventListener('shared', () => { for (const r of w.rows) if (r.it === it) ink(r); }, { signal: w.off.signal });
  await build(); if (W !== w) return;
  const back = came && w.rows.find((r) => r.b.id === came); came = null; back ? back.box.scrollIntoView({ block: 'center' }) : body.scrollTop = 0;
  listen(w).catch((e) => console.warn('estudi', e));
}
function drop(w) { w.off.abort(); w.eye?.disconnect(); if (!w.here) for (const { ses, doc } of w.items) { ses.close(); doc.close(); } }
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
async function build() {
  const w = W, out = [], rows = [];
  for (const it of w.items) {
    const list = inOrder(it.ses.study.values()).filter((b) => b.page <= it.doc.numPages); if (!list.length) continue;
    if (!w.here) out.push(el('h2', { textContent: it.s.title }));
    for (const b of list) {
      const page = await it.doc.getPage(b.page), v = page.getViewport({ scale: 1 }), base = el('canvas'), top = el('canvas');
      const crop = el('button', { className: 'crop', title: 'Obre\'l a la partitura', ariaLabel: `Obre a la partitura el passatge de la pàgina ${b.page}`, onclick: () => visit(r) }, base, top);
      const box = el('article', {}, crop, el('div', { className: 'head' }, el('span', { textContent: 'Pàgina ' + b.page }), el('button', { className: 'txt', textContent: 'Ja està treballat', onclick: () => done(r) })));
      const r = { it, b, page, W: v.width, H: v.height, base, top, crop, box }; rows.push(r); out.push(box);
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
const blank = (r) => { r.task?.cancel(); r.task = null; r.done = 0; r.base.width = r.base.height = r.top.width = r.top.height = 0; };
async function render(r) {
  const d = Math.min(devicePixelRatio || 1, 2), full = r.full * d; if (r.done === full) return; blank(r); r.done = full;
  const c = r.base, k = r.H / r.W; c.width = r.top.width = Math.round(full * (r.b.x1 - r.b.x0) / Q); c.height = r.top.height = Math.round(full * k * (r.b.y1 - r.b.y0) / Q); ink(r);
  const task = r.task = r.page.render({ canvasContext: c.getContext('2d', { alpha: false }), viewport: r.page.getViewport({ scale: full / r.W, offsetX: -r.b.x0 / Q * full, offsetY: -r.b.y0 / Q * full * k }) });
  try { await task.promise; } catch (e) { if (r.task === task) { r.done = 0; console.warn('passatge', e); } }
}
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
  const w = W, { it, b } = r; it.ses.changeStudy([], [b]); const at = body.scrollTop; await build(); body.scrollTop = at;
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
