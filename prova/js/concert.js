// Mode concert: una llista de partitures en l'ordre del programa, amb les pàgines seguides.
// NORMA: res pot interrompre la música. Per això el concert no depèn de cap altra peça de l'app:
//   - abans de començar, cada pàgina es converteix en una imatge, amb les anotacions a sobre, i es desa al dispositiu;
//   - en començar, totes les imatges es carreguen a la memòria. Tocant no es llegeix cap PDF, ni el disc, ni la xarxa;
//   - no hi ha avisos ni diàlegs. L'única connexió possible és «a remolc», apagada si no es demana, i si falla no es nota.
import * as store from './store.js';
import { $, S, el, uid, toast, busy, ask, fail, all } from './ui.js';
import { lib, marksOf } from './library.js';
import { Book, decode, free } from './pages.js';
import { draw } from './geometry.js';
import { Session } from './session.js';
import { missing } from './rooms.js';

const VERSION = 1, MAXPX = 9e6; // píxels per pàgina: prou nítid per a qualsevol tauleta
const many = (n, one, more) => n === 1 ? '1 ' + one : n + ' ' + more;
let list = [], hooks = {};
const saveList = () => store.set('concerts', list);
const scoresOf = (c) => c.items.map((id) => lib.scores.find((s) => s.id === id)).filter(Boolean);
const summary = (l) => l.length ? many(l.length, 'partitura', 'partitures') + ' · ' + many(l.reduce((a, s) => a + s.pages, 0), 'pàgina', 'pàgines') : 'Encara sense partitures';

/* ---------- Preparar: de PDF i anotacions a imatges ---------- */
const byTime = (a, b) => a.t - b.t;
// Mida de la pantalla sense comptar com es té agafada: girar la tauleta no obliga a tornar a preparar res.
const box = () => { const a = screen.width, b = screen.height; return { long: Math.max(a, b), short: Math.min(a, b), dpr: Math.min(devicePixelRatio || 1, 2) }; };
async function recipe(s) { // tot el que fa que les imatges d'una partitura siguin aquestes i no unes altres
  const { own, left } = await marksOf(s), marks = [...[...left].sort(byTime), ...[...own].sort(byTime)], pins = (await store.get('pins:' + s.hash)) || {};
  const text = JSON.stringify([VERSION, s.hash, marks, pins, box()]);
  return { s, marks, pins, sig: await store.sha256(new TextEncoder().encode(text).buffer) };
}
const jpeg = (c) => new Promise((ok, no) => c.toBlob((b) => b ? ok(b.arrayBuffer()) : no(new Error('imatge')), 'image/jpeg', .92));
async function paintPage(page, n, { marks, pins }) {
  const v = page.getViewport({ scale: 1 }), k = v.width / v.height, { long, short, dpr } = box(), z = pins[n]?.z || 0;
  let W = Math.max(Math.min(short, long * k), Math.min(long, short * k), Math.min(z * long, short * 2.4)) * dpr; W = Math.max(900, Math.min(W, Math.sqrt(MAXPX * k)));
  const vp = page.getViewport({ scale: W / v.width }), c = el('canvas', { width: Math.round(vp.width), height: Math.round(vp.height) }), g = c.getContext('2d', { alpha: false });
  await page.render({ canvasContext: g, viewport: vp }).promise;
  g.setTransform(1, 0, 0, 1, 0, 0); for (const a of marks) if (a.page === n) draw(g, a, c.width, c.height);
  try { return { data: await jpeg(c), w: v.width, h: v.height, pin: pins[n] || null }; } finally { c.width = c.height = 0; }
}
const same = (m, r) => !!m && m.pieces.length === r.length && r.every((x, i) => m.pieces[i].sig === x.sig && m.pieces[i].title === x.s.title);
let queue = Promise.resolve();
// Retorna el concert preparat. Només es torna a fer el que ha canviat; el que hi havia desat no es toca fins que el nou és complet.
function prepare(c, tell = () => {}, alive = () => true) {
  const p = queue.then(async () => {
    const rec = []; for (const s of scoresOf(c)) rec.push(await recipe(s));
    const old = await store.get('stage:' + c.id); if (same(old, rec)) return old;
    const total = rec.reduce((a, r) => a + r.s.pages, 0); let done = 0, firm = true; const pieces = [];
    for (const r of rec) {
      let set = await store.get('imgs:' + r.sig);
      if (!set) {
        const buf = await store.get('pdf:' + r.s.hash); if (!buf) throw Object.assign(new Error('falta el PDF'), { title: r.s.title });
        const book = new Book(null, buf, r.s.pages); set = { pages: [] };
        try {
          for (let n = 1; n <= await book.count(); n++) {
            if (!alive()) return null;
            tell(done + n, total); const { data, ...info } = await book.use(async (doc) => paintPage(await doc.getPage(n), n, r));
            firm = (await store.set(`img:${r.sig}:${n}`, data)) && firm; set.pages.push(info);
          }
        } catch (e) { throw Object.assign(e, { title: r.s.title }); } finally { book.close(); }
        firm = (await store.set('imgs:' + r.sig, set)) && firm;
      }
      done += r.s.pages; pieces.push({ id: r.s.id, title: r.s.title, sig: r.sig, pages: set.pages });
    }
    const m = { pieces, firm, t: Date.now() }; await store.set('stage:' + c.id, m); await tidy(); return m;
  });
  queue = p.catch(() => {}); return p;
}
async function tidy() { // esborra les imatges que ja no fa servir cap concert
  const keep = new Set(); for (const c of list) for (const p of (await store.get('stage:' + c.id))?.pieces || []) keep.add(p.sig);
  for (const k of await store.keys()) { const [kind, id] = String(k).split(':'); if (kind === 'stage' ? !list.some((c) => c.id === id) : (kind === 'img' || kind === 'imgs') && !keep.has(id)) await store.del(k); }
}

/* ---------- Biblioteca: les llistes ---------- */
export async function initConcerts(h) { hooks = h; list = (await store.get('concerts')) || []; }
export async function refresh() { const l = await store.peek('concerts'); if (l && !$('conDlg').open && !C) { list = l; renderConcerts(); } }
export function renderConcerts() {
  $('conBox').hidden = !!lib.filter; $('prodCon').hidden = !lib.filter || !lib.scores.some((s) => s.prod === lib.filter);
  $('conNote').hidden = !!list.length;
  $('cons').replaceChildren(...list.map((c) => el('button', { className: 'room', onclick: () => edit(c) }, el('span', {}, el('b', { textContent: c.name }), el('small', { textContent: summary(scoresOf(c)) })), el('i', { textContent: 'Obre' }))));
}
async function create(name, items = []) {
  const c = { id: uid(), name, items, t: Date.now() }; list.unshift(c); await saveList(); renderConcerts(); return c;
}
let now = null, job = 0, later; // el concert obert a l'editor
function edit(c) { now = c; rows(); if (!$('conDlg').open) $('conDlg').showModal(); get(0); }
async function change(items) { now.items = items; rows(); renderConcerts(); get(); await saveList(); }
const state = (text, bad) => { $('conState').textContent = text; $('conState').classList.toggle('bad', !!bad); };
// Es prepara sol mentre es fa la llista: quan es toca «Comença», ja està a punt.
function get(ms = 500) {
  clearTimeout(later); const id = ++job, c = now, l = scoresOf(c); $('conGo').disabled = !l.length;
  if (!l.length) return state('Afegeix les partitures en l\'ordre del concert.');
  state('Preparant…');
  later = setTimeout(() => prepare(c, (n, of) => id === job && state(`Preparant la pàgina ${n} de ${of}…`), () => id === job && !S.ses).then((m) => { if (m && id === job) state(m.firm ? `A punt i desat en aquest dispositiu: ${many(m.pieces.reduce((a, p) => a + p.pages.length, 0), 'pàgina', 'pàgines')}.` : 'A punt, però no hi ha prou espai per desar-ho. No tanquis l\'app abans del concert.', !m.firm); },
    (e) => { console.warn('concert', e); if (id === job) state(trouble(e), true); }), ms);
}
const trouble = (e) => e?.title ? `No s'ha pogut preparar «${e.title}». Obre-la per comprovar-la o treu-la de la llista.` : 'No s\'ha pogut preparar el concert. Torna-ho a provar.';
const ARROW = { up: '<svg viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6"/></svg>', down: '<svg viewBox="0 0 24 24"><path d="M12 5v14M6 13l6 6 6-6"/></svg>', out: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>' };
function rows() {
  const l = scoresOf(now), ids = l.map((s) => s.id); $('conName').textContent = now.name;
  const ic = (kind, label, off, run) => { const b = el('button', { className: 'ic', ariaLabel: label, title: label, disabled: off, onclick: run }); b.innerHTML = ARROW[kind]; return b; };
  const move = (i, d) => { const a = [...ids]; [a[i], a[i + d]] = [a[i + d], a[i]]; change(a); };
  $('conList').replaceChildren(...l.map((s, i) => el('li', {}, el('span', {}, el('b', { textContent: `${i + 1}. ${s.title}` }), el('small', { textContent: many(s.pages, 'pàgina', 'pàgines') })),
    el('div', {}, ic('up', 'Puja ' + s.title, !i, () => move(i, -1)), ic('down', 'Baixa ' + s.title, i === l.length - 1, () => move(i, 1)), ic('out', 'Treu ' + s.title, false, () => change(ids.filter((x) => x !== s.id)))))));
}
function choose() {
  const has = new Set(now.items), rest = lib.scores.filter((s) => !has.has(s.id)), first = rest.filter((s) => s.prod && s.prod === now.prod), order = [...first, ...rest.filter((s) => !first.includes(s))], picked = [];
  $('conPickNote').textContent = order.length ? 'Toca-les en l\'ordre del concert.' : lib.scores.length ? 'Ja hi són totes les de la biblioteca.' : 'Primer afegeix els PDF a la biblioteca.';
  const mark = () => { for (const b of all('#conPickList button')) { const i = picked.indexOf(b.dataset.id); b.setAttribute('aria-pressed', i >= 0); b.firstElementChild.textContent = i >= 0 ? i + 1 : ''; } $('conPickGo').disabled = !picked.length; $('conPickGo').textContent = picked.length ? `Afegeix ${many(picked.length, 'partitura', 'partitures')}` : 'Afegeix'; };
  $('conPickList').replaceChildren(...order.map((s) => { const p = lib.prods.find((x) => x.id === s.prod), b = el('button', { onclick: () => { const i = picked.indexOf(s.id); i >= 0 ? picked.splice(i, 1) : picked.push(s.id); mark(); } }, el('i'), el('span', {}, el('b', { textContent: s.title }), el('small', { textContent: [p?.name, many(s.pages, 'pàgina', 'pàgines')].filter(Boolean).join(' · ') }))); b.dataset.id = s.id; return b; }));
  $('conPickGo').onclick = () => { $('conPick').close(); change([...scoresOf(now).map((s) => s.id), ...picked]); };
  mark(); $('conPick').showModal();
}
$('conNew').onclick = async () => { const name = await ask('Nom del concert'); if (name) { edit(await create(name.slice(0, 60))); if (lib.scores.length) choose(); } };
$('prodCon').onclick = async () => {
  const p = lib.prods.find((x) => x.id === lib.filter); let c = list.find((x) => x.prod === p.id); const mine = lib.scores.filter((s) => s.prod === p.id).sort((a, b) => a.t - b.t).map((s) => s.id);
  if (!c) { c = await create(p.name, mine); c.prod = p.id; await saveList(); }
  edit(c); const n = missing(p.id).length; if (n) toast(`${n === 1 ? 'Falta 1 partitura' : `Falten ${n} partitures`} del cap que encara no has obert.`);
};
$('conAdd').onclick = choose;
$('conRename').onclick = async () => { const n = await ask('Nom del concert', now.name); if (n) { now.name = n.slice(0, 60); await saveList(); rows(); renderConcerts(); } };
$('conDel').onclick = async () => {
  const c = now, i = list.indexOf(c); $('conDlg').close(); list.splice(i, 1); renderConcerts(); await saveList();
  toast('Concert eliminat. Les partitures es conserven.', 'Desfés', async () => { list.splice(i, 0, c); renderConcerts(); await saveList(); });
};
$('conGo').onclick = async () => {
  const c = now; clearTimeout(later); job++;
  try {
    const m = await busy('Preparant el concert…', async () => { const m = await prepare(c, (n, of) => { $('busy').firstElementChild.textContent = `Preparant la pàgina ${n} de ${of}…`; }); return load(c, m).catch(() => null) || m; });
    if (!m?.deck) throw new Error('concert');
    if (!window.CapAndroid && !('standalone' in navigator)) document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {});
    begin(m, 0);
  } catch (e) { e?.title ? (console.error(e), get(), toast(trouble(e))) : fail(e, 'No s\'ha pogut començar el concert.'); }
};
// Totes les pàgines a la memòria. Si el sistema n'havia esborrat alguna, es torna a preparar tot.
async function load(c, m, again = true) {
  const deck = [];
  for (const [k, p] of m.pieces.entries()) for (const [i, info] of p.pages.entries()) { const data = await store.get(`img:${p.sig}:${i + 1}`); if (data) deck.push({ ...info, k, n: i + 1, blob: new Blob([data], { type: 'image/jpeg' }) }); else if (!again) return null; else { for (const x of m.pieces) await store.del('imgs:' + x.sig); await store.del('stage:' + c.id); return load(c, await prepare(c), false); } }
  return deck.length && { id: c.id, pieces: m.pieces, deck };
}
// Si l'app s'ha tancat a mig concert, es torna a obrir a la mateixa pàgina, tal com estava preparat.
export async function resume(can) {
  try {
    const at = await store.get('onstage'); if (at && !can()) { await store.set('onstage', null); return false; } if (!at || Date.now() - at.t > 6 * 36e5) return false;
    const m = await store.get('stage:' + at.id), c = m && await load({ id: at.id }, m, false); if (!c) return false;
    begin(c, Math.min(at.i, c.deck.length - 1)); return true;
  } catch (e) { console.warn('concert', e); return false; }
}

/* ---------- A l'escenari ---------- */
const stage = $('cStage'), sheet = $('cSheet'), ready = new Map();
let C = null, V = null, barT, outT;
function begin(c, i) {
  for (const d of all('dialog[open]')) d.close();
  C = S.concert = c; ready.clear(); c.i = -1; if (S.tr) S.tr.rest = true; hooks.quiet?.(); // res no busca xarxa mentre es toca
  $('toast').hidden = true; $('concert').hidden = false; $('home').inert = true; window.CapAndroid?.full?.(true);
  V = seen = null; sheet.replaceChildren(); go(i); bar(true); stage.focus({ preventScroll: true });
}
function end() {
  if (!C) return; tow.on = false; towTo(); C = S.concert = null; seen = null; for (const k of [...ready.keys()]) drop(k); sheet.replaceChildren(); clearTimeout(barT); store.set('onstage', null);
  if (S.tr) S.tr.rest = false; $('concert').hidden = true; $('home').inert = false; window.CapAndroid?.full?.(false); if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  hooks.done?.();
}
let seen = null; // el dibuix que es veu ara
function drop(k) { const p = ready.get(k); ready.delete(k); p?.then((x) => { x.out = true; if (x !== seen) free(x); }, () => {}); }
function sheetOf(i) {
  if (!ready.has(i)) { const p = decode(C.deck[i].blob); p.catch(() => ready.delete(i)); ready.set(i, p); }
  return ready.get(i);
}
export function go(i, from) {
  if (!C) return; i = Math.max(0, Math.min(C.deck.length - 1, i)); if (i === C.i) return;
  const was = C.deck[C.i], d = C.deck[i]; C.i = i; store.set('onstage', { id: C.id, i, t: Date.now() }).catch(() => {}); show();
  if (tow.on) try { was?.k === d.k ? lead() : towTo(was, from); } catch (e) { console.warn('remolc', e); }
}
async function show() {
  const c = C, i = c.i; let cv; label();
  for (let n = 0; !cv && n < 3; n++) { try { cv = await sheetOf(i); } catch (e) { console.warn('pàgina', e); } if (C !== c || c.i !== i) return; }
  if (!cv) return void setTimeout(() => { if (C === c && c.i === i) show(); }, 1500); V = c.deck[i]; const old = seen; seen = cv; sheet.replaceChildren(cv.el); if (old !== cv && old?.out) free(old); sheet.dataset.i = i; home();
  for (const k of ready.keys()) if (k < i - 1 || k > i + 2) drop(k); // la propera ja està dibuixada abans de demanar-la
  for (const k of [i + 1, i - 1, i + 2]) if (k >= 0 && k < c.deck.length) sheetOf(k).catch(() => {});
}
// La pàgina es veu com a l'assaig: sencera o amb el zoom que s'hi hagi fixat.
let P = { x: 0, y: 0, w: 1, h: 1 };
function home() {
  if (!V) return; const w = stage.clientWidth, h = stage.clientHeight, k = Math.min(w / V.w, h / V.h), W = V.w * k, H = V.h * k, z = V.pin ? Math.max(1, V.pin.z * w / W) : 1;
  P = { w: W * z, h: H * z, x: 0, y: 0 }; if (V.pin) { P.x = w / 2 - V.pin.u * P.w; P.y = h / 2 - V.pin.v * P.h; } place();
}
function place() {
  const w = stage.clientWidth, h = stage.clientHeight, fix = (p, size, room) => size <= room ? (room - size) / 2 : Math.min(0, Math.max(room - size, p));
  P.x = fix(P.x, P.w, w); P.y = fix(P.y, P.h, h); sheet.style.cssText = `width:${P.w}px;height:${P.h}px;transform:translate(${P.x}px,${P.y}px)`;
}
new ResizeObserver(home).observe(stage);
// En tornar a l'app, alguns sistemes han buidat els dibuixos: es refan des de la memòria.
document.addEventListener('visibilitychange', () => { if (C && document.visibilityState === 'visible') { for (const k of [...ready.keys()]) drop(k); show(); } });

const first = (k) => C.deck.findIndex((d) => d.k === k);
export function piece(d) { if (!C) return; const k = Math.max(0, Math.min(C.pieces.length - 1, C.deck[C.i].k + d)); go(first(k), 'jump'); }
let hit = 0;
export const act = { next: () => turn(1), prev: () => turn(-1), nextPiece: () => piece(1), prevPiece: () => piece(-1) };
function turn(d) { const t = performance.now(); if (t - hit < 120) return; hit = t; tow.self = Date.now(); go(C.i + d); if (!$('cBar').hidden) bar(false); } // un pedal que rebota no passa dues pàgines

function label() {
  const d = C.deck[C.i], p = C.pieces[d.k]; $('cTitle').textContent = p.title; $('cPage').textContent = `Partitura ${d.k + 1} de ${C.pieces.length} · pàgina ${d.n} de ${p.pages.length}`;
  $('cPrev').disabled = d.k === 0; $('cNext').disabled = d.k === C.pieces.length - 1;
  const s = lib.scores.find((x) => x.id === p.id); $('cTow').hidden = !S.tr || !s?.code; $('cTow').setAttribute('aria-pressed', tow.on);
}
export function bar(on) {
  clearTimeout(barT); $('cBar').hidden = !on; unsure(); if (!on) $('cList').hidden = true; else { label(); barT = setTimeout(() => bar(false), window.__bar ?? 6000); }
}
const unsure = () => { clearTimeout(outT); $('cOut').textContent = 'Surt'; $('cOut').classList.remove('sure'); };
$('cOut').onclick = () => { if ($('cOut').classList.contains('sure')) return end(); bar(true); $('cOut').textContent = 'Surt del concert'; $('cOut').classList.add('sure'); outT = setTimeout(unsure, 4000); };
$('cPrev').onclick = () => { piece(-1); bar(true); }; $('cNext').onclick = () => { piece(1); bar(true); };
$('cMenu').onclick = () => {
  const open = $('cList').hidden; bar(true); $('cList').hidden = !open; if (!open) return;
  $('cList').replaceChildren(...C.pieces.map((p, k) => { const b = el('button', { textContent: `${k + 1}. ${p.title}`, onclick: () => { go(first(k), 'jump'); bar(false); } }); if (k === C.deck[C.i].k) b.setAttribute('aria-current', 'true'); return b; })); $('cList').querySelector('[aria-current]').scrollIntoView({ block: 'center' });
};
$('cList').addEventListener('scroll', () => { if (!$('cBar').hidden && !$('cList').hidden) { clearTimeout(barT); barT = setTimeout(() => bar(false), window.__bar ?? 6000); } });
$('concert').addEventListener('click', (e) => { if (C && e.target.closest('button')) stage.focus({ preventScroll: true }); }); // el pedal no ha de tornar a prémer cap botó

let touch = null; const fingers = new Set();
stage.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false }); stage.addEventListener('contextmenu', (e) => e.preventDefault());
stage.addEventListener('pointerdown', (e) => {
  if (e.isPrimary) fingers.clear(); fingers.add(e.pointerId); if (fingers.size > 1) { touch = null; return; } // la mà recolzada no passa la pàgina
  try { stage.setPointerCapture(e.pointerId); } catch { /* ja alliberat */ } touch = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, px: P.x, py: P.y };
});
stage.addEventListener('pointermove', (e) => { if (touch?.id !== e.pointerId) return; const dx = e.clientX - touch.x, dy = e.clientY - touch.y; if (!touch.pan && Math.hypot(dx, dy) < 14) return; touch.pan = true; if (P.w > stage.clientWidth + 1 || P.h > stage.clientHeight + 1) { P.x = touch.px + dx; P.y = touch.py + dy; place(); } });
const lift = (e) => {
  fingers.delete(e.pointerId); const t = touch; if (t?.id !== e.pointerId) return; touch = null; if (e.type === 'pointercancel' || !C) return;
  const dx = e.clientX - t.x, dy = e.clientY - t.y;
  if (!t.pan) { if (e.timeStamp - t.t > 700) return; const f = (e.clientX - stage.getBoundingClientRect().left) / stage.clientWidth; f < .28 ? turn(-1) : f > .72 ? turn(1) : bar($('cBar').hidden); }
  else if (P.w <= stage.clientWidth + 1 && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.3) turn(dx < 0 ? 1 : -1);
};
stage.addEventListener('pointerup', lift); stage.addEventListener('pointercancel', lift);

/* ---------- A remolc, només si es demana ---------- */
// Es fa servir la sessió de la partitura que sona. En acabar-la, qui passa la pàgina hi deixa «una més que l'última»: qui el segueix va a la següent del seu programa.
// Qui va a remolc sempre pot passar la pàgina pel seu compte; el proper pas de qui la porta el torna a posar a lloc.
const tow = { on: false, ses: null, turn: 0 };
const here = () => C.deck[C.i];
function lead() { const s = tow.ses; if (s?.driver) s.setPage(here().n); }
function follow(s, live) {
  if (!tow.on || tow.ses !== s || s.driver || !C || !tow.seen) return; if (live && s.stale(tow.self)) return; const n = s.leaderPage, d = here(), last = C.pieces[d.k].pages.length;
  if (n > last) { if (live && d.k + 1 < C.pieces.length) go(first(d.k + 1), 'tow'); } else if (n >= 1 && n !== d.n) go(first(d.k) + n - 1, 'tow');
}
async function towTo(was, from) {
  const id = ++tow.turn, old = tow.ses, stale = () => id !== tow.turn || !tow.on || !C; tow.ses = null; tow.seen = false;
  try {
    if (old?.driver && was && from !== 'jump' && C && here().k === was.k + 1) { old.setPage(C.pieces[was.k].pages.length + 1); for (let n = 0; old.turning && n < 15; n++) await new Promise((r) => setTimeout(r, 100)); }
  } catch (e) { console.warn('remolc', e); }
  old?.close(); if (stale()) return;
  try {
    const score = lib.scores.find((x) => x.id === C.pieces[here().k].id), saved = score?.code && await store.get('info:' + score.code); if (!saved || !S.tr || stale()) return;
    const s = new Session(S.tr, score.code, saved.info, saved.my); s.tow = true; s.leaderPage = saved.info.page; await s.loadPersonal(score); if (stale()) return; tow.ses = s;
    let up = false;
    s.addEventListener('page', () => { if (s.driverHere) tow.seen = true; follow(s, true); });
    s.addEventListener('peers', () => { if (s.driverHere && !tow.seen && tow.ses === s) { tow.seen = true; setTimeout(() => follow(s), 500); } });
    s.addEventListener('status', () => { if (s.online && !up && tow.ses === s && C) lead(); up = s.online; });
    await s.open(); if (!stale()) lead();
  } catch (e) { console.warn('remolc', e); }
}
$('cTow').onclick = () => { tow.on = !tow.on; if (S.tr) S.tr.rest = !tow.on; towTo(); bar(true); };
