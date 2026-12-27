// Lector: mostra la pàgina, gestiona zoom, gestos, dibuix i les anotacions pendents del cap.
import * as store from './store.js';
import { $, S, el, uid } from './ui.js';
import { T, mm, color, choose, refresh } from './tools.js';
import { Q, draw, hits, outline, simplify } from './geometry.js';
import { free } from './pages.js';
import { copyOf } from './session.js';
import { FULL, cropping, drawCrop, endCrop, margins, openCrop, pinOf, viewOf, whole } from './crop.js';

const stage = $('stage'), sheet = $('sheet');
const ink = $('ink'), pend = $('pend'), live = $('live'), detail = $('detail');
const MAXZ = 16;
const V = { W: 1, H: 1, s: 1, x: 0, y: 0, mm: 210, n: 0 }; // W,H: pàgina ajustada a la pantalla (px); s: zoom; mm: amplada real
let pins = {}, cache = new Map(), base = null, turn = 0, again, // base: el dibuix que es veu; cache: el de la pàgina oberta i els de les del costat
  detailTask = null, detailT;
const hist = { u: [], r: [] };

export const layer = () => S.ses.leader && !S.private ? 'shared' : 'mine';
const local = (name, a) => name === 'shared' ? S.ses.toLocal(a.page) : a.page;
const byTime = (a, b) => a.t - b.t;
const mine = () => [...S.ses.personal.values()].filter((a) => a.page === S.page).sort(byTime);
const capSolid = () => S.ses.leader ? [...S.ses.shared.values()].filter((a) => local('shared', a) === S.page).sort(byTime) : [];
const waiting = () => S.show.shared ? S.ses.pending().filter((a) => local('shared', a) === S.page).sort(byTime) : [];

/* ---------- Pàgina i zoom ---------- */
export async function openReader() {
  arm(false); endCrop(); clear(); V.n = 0; hist.u = []; hist.r = []; act = nav = grab = tri = before = null; touches.clear();
  pins = (await store.peek('pins:' + S.score.hash)) || {};
  await show();
  stage.focus({ preventScroll: true });
  const book = S.pdf; book.fill(S.page, idle, () => book === S.pdf && !!S.ses).catch((e) => console.warn('pàgines', e)); // la resta de pàgines, a la memòria i al disc
}
const drop = (x) => { x.out = true; if (x !== base) free(x); };
function clear(keep = () => false) { for (const [k, p] of cache) if (!keep(k)) { cache.delete(k); p.then(drop, () => {}); } }
function sheetOf(n) {
  if (!cache.has(n)) { const p = S.pdf.sheet(n); cache.set(n, p); p.catch(() => cache.get(n) === p && cache.delete(n)); }
  return cache.get(n);
}
const fit = ({ w, h }) => { const k = Math.min(stage.clientWidth / w, stage.clientHeight / h); return { W: w * k, H: h * k, pw: w, ph: h, mm: w * 25.4 / 72 }; };
// Mentre hi ha un gest viu, la pàgina no es mou. Si el sistema s'ha quedat el gest i no n'avisa, no s'espera per sempre.
let seen = 0; export const idle = async () => { while ((act || nav || tri) && performance.now() - seen < (act ? 4000 : 1200)) await new Promise((r) => setTimeout(r, 30)); };
export async function show(keep, target) {
  const id = ++turn, doc = S.pdf, n = S.page = Math.max(1, Math.min(doc.numPages, S.page)), gone = () => id !== turn || doc !== S.pdf || !S.ses; clearTimeout(again);
  $('pageNo').textContent = n + '/' + doc.numPages; $('prevPg').disabled = n <= 1; $('nextPg').disabled = n >= doc.numPages;
  if (keep) await idle(); if (gone()) return;
  const same = V.n === n && base;
  const put = (size) => { const to = cropping() ? null : target !== undefined ? target : same && keep && !V.home ? V.s > 1.03 ? view() : null : pinOf(pins, n); Object.assign(V, fit(size), { n }); look(to); }; // una pàgina sencera continua sencera encara que canviï l'espai
  if (same) put({ w: V.pw, h: V.ph }); // la mateixa pàgina s'ajusta a l'instant amb el dibuix que ja hi ha
  let x; try { x = await sheetOf(n); } catch (e) { console.warn('pàgina', n, e); if (!gone() && !same) lost(n, put); return; }
  if (gone()) return;
  if (base !== x) { const old = base; base = x; sheet.replaceChildren(x.el); if (old?.out) free(old); }
  if (!same) put(x);
  chips(); clear((k) => Math.abs(k - n) < 2);
  for (const m of [n + 1, n - 1]) if (m >= 1 && m <= doc.numPages) sheetOf(m).catch(() => {});
  if (S.score.page !== n) S.onPage?.(n);
}
// Ni la imatge ni el PDF: es diu a la mateixa pàgina, sense cap avís al damunt, i es torna a provar sol. Les altres pàgines es poden llegir igual.
function lost(n, put) {
  const old = base, retry = () => { clearTimeout(again); show(); }; base = { el: el('div', { className: 'lost' }, el('p', { textContent: `La pàgina ${n} no s'ha pogut dibuixar.` }), el('button', { className: 'chip', textContent: 'Torna-ho a provar', onclick: retry })) };
  sheet.replaceChildren(base.el); if (old?.out) free(old); put({ w: V.pw || 595, h: V.ph || 842 }); V.n = 0; chips(); again = setTimeout(retry, 6000);
}
// En tornar a l'app, alguns sistemes han buidat els dibuixos: es refan des de la memòria.
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.ses && base) { clear(); show(true).catch(() => {}); } });
// Una vista es descriu sense píxels, perquè serveixi en qualsevol pantalla: centre (u,v) i amplada de pàgina / amplada de pantalla.
const view = () => ({ u: (stage.clientWidth / 2 - V.x) / (V.W * V.s), v: (stage.clientHeight / 2 - V.y) / (V.H * V.s), z: V.W * V.s / stage.clientWidth });
function look(p) {
  V.home = !!p && p === pinOf(pins, V.n); if (p) p = viewOf(p, stage.clientWidth, stage.clientHeight, V.W, V.H); // home: es veu l'ajust d'aquesta pàgina, i no un zoom del moment
  V.s = p ? Math.max(1, Math.min(MAXZ, p.z * stage.clientWidth / V.W)) : 1;
  if (p) { V.x = stage.clientWidth / 2 - p.u * V.W * V.s; V.y = stage.clientHeight / 2 - p.v * V.H * V.s; }
  place(); settle(0);
}
function place() {
  const w = stage.clientWidth, h = stage.clientHeight, sw = V.W * V.s, sh = V.H * V.s;
  V.x = sw <= w ? (w - sw) / 2 : Math.min(0, Math.max(w - sw, V.x));
  V.y = sh <= h ? (h - sh) / 2 : Math.min(0, Math.max(h - sh, V.y));
  sheet.style.width = V.W + 'px'; sheet.style.height = V.H + 'px';
  sheet.style.transform = `translate(${V.x}px,${V.y}px) scale(${V.s})`;
  detail.hidden = true; pinned(); paint(); drawCrop();
}
// En aturar-se, es torna a dibuixar només el tros visible a màxima nitidesa.
function settle(ms = 90) {
  clearTimeout(detailT); detailTask?.cancel(); detailTask = null;
  if (V.s < 1.05) return;
  detailT = setTimeout(async () => {
    const d = Math.min(devicePixelRatio || 1, 2), w = stage.clientWidth, h = stage.clientHeight, state = () => [turn, V.s, V.x, V.y].join(), key = state(), book = S.pdf; let page;
    try { page = await book.getPage(V.n); } catch { return; } if (key !== state() || book !== S.pdf) return; // sense el PDF es continua veient la imatge
    const c = el('canvas', { width: Math.round(w * d), height: Math.round(h * d) });
    try {
      const task = detailTask = page.render({ canvasContext: c.getContext('2d'), viewport: page.getViewport({ scale: V.W * V.s * d / V.pw, offsetX: V.x * d, offsetY: V.y * d }), background: 'rgba(0,0,0,0)' });
      await task.promise; if (key !== state()) return;
      detail.width = c.width; detail.height = c.height; const g = detail.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(V.x * d, V.y * d, V.W * V.s * d, V.H * V.s * d); g.drawImage(c, 0, 0); detail.hidden = false;
    } catch { /* s'ha mogut, o el PDF no respon */ } finally { c.width = c.height = 0; }
  }, ms);
}
function pinned() { $('pin').setAttribute('aria-pressed', !!pinOf(pins, S.page) || cropping()); }
// Ajustar la pàgina a la pantalla (crop.js). El marc surt on ja era; si s'havia ampliat amb els dits, on es mirava; i si no, als marges.
$('pin').onclick = () => {
  if (endCrop()) return void show().catch(() => {}); if (!base || !V.n || !S.ses) return;
  const n = V.n, own = pinOf(pins, n), w = stage.clientWidth, h = stage.clientHeight, sw = V.W * V.s, sh = V.H * V.s, cut = (v) => Math.max(0, Math.min(1, v));
  const seen = { x0: cut(-V.x / sw), y0: cut(-V.y / sh), x1: cut((w - V.x) / sw), y1: cut((h - V.y) / sh) }, img = base.el, home = V.home, big = V.s > 1.03;
  if (T.tool) choose(null); /* el que es mirava s'ha mesurat abans: en plegar les eines, la pàgina canvia de mida */ arm(false); S.news = false; bar(true);
  const auto = () => { try { return margins(img, [...mine(), ...capSolid(), ...waiting()].flatMap((a) => outline(a, 1000, 1000 * V.H / V.W).map(([x, y]) => [cut(x / 1000), cut(y / 1000 * V.W / V.H)]))); } catch (e) { console.warn('marges', e); return FULL; } };
  openCrop({ r: home && own.x0 !== undefined ? own : big ? seen : own === null && n in pins ? FULL : auto(), auto, page: () => ({ x: V.x, y: V.y, W: V.W * V.s, H: V.H * V.s }),
    done(r, all) {
      if (!r) return void show().catch(() => {}); const v = whole(r) ? false : r, was = { ...pins };
      commit({ pins: { was, now: all ? (v ? { all: v } : {}) : { ...pins, [n]: v } } }); // «totes» val per a totes; després se'n pot canviar una de sola
    } });
  look(null); chips();
};
// Doble toc amb dos dits: torna a l'ajust de la pàgina i, si ja hi era, a la pàgina sencera.
function resetZoom() { const p = pinOf(pins, S.page); look(p && !V.home ? p : null); chips(); }
// Amb un ajust fet amb el marc ja es veu tot el que es volia: el dit no arrossega la pàgina, la passa.
const locked = () => V.home && pinOf(pins, V.n)?.x0 !== undefined;

const flash = () => { const b = $('tow'); b.classList.remove('no'); void b.offsetWidth; b.classList.add('no'); };
let autoAt = 0, autoBy = 0; // l'última pàgina que ha passat sola, anant a remolc: quan i cap on
export function go(n, auto) {
  n = Math.max(1, Math.min(S.pdf.numPages, n)); if (n !== S.page) endCrop();
  if (auto && act) return void setTimeout(() => S.ses && S.tow && go(S.ses.toLocal(S.ses.leaderPage), true), 120); // no talla un traç a mitges
  if (n !== S.page) {
    S.news = false;
    // A remolc, la pàgina passa sola, però cadascú la pot passar sempre: si la connexió falla o fa tard, ningú no s'ha de quedar encallat.
    // Només es descarta el toc que coincideix amb un pas que acaba d'arribar, per no passar-ne dues.
    if (S.tow && !S.ses.driver) { const t = performance.now(); if (auto) { autoAt = t; autoBy = n - S.page; } else { if (t - autoAt < 800 && n - S.page === autoBy) { autoAt = 0; return flash(); } S.turned = Date.now(); } }
    S.page = n; cancel(); show().catch((e) => console.warn('pàgina', e));
    if (S.ses.driver) S.ses.setPage(S.ses.toRef(n));
  }
  chips();
}

/* ---------- Pintar ---------- */
function surface(c, max) {
  const d = Math.min(devicePixelRatio || 1, max), w = Math.round(stage.clientWidth * d), h = Math.round(stage.clientHeight * d);
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  const g = c.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, w, h);
  g.beginPath(); g.setTransform(d, 0, 0, d, V.x * d, V.y * d); return g;
}
const stamp = (g, list) => { for (const a of list) try { draw(g, a, V.W * V.s, V.H * V.s); } catch (e) { console.warn('anotació', a.id, e); } }; // una de dolenta no amaga les altres
let frame = 0;
export function paint() {
  if (!frame) frame = requestAnimationFrame(() => {
    frame = 0; if (!S.ses || !V.n) return;
    const hide = (a) => !act?.gone?.has(a.id) && act?.from?.id !== a.id;
    const g = surface(ink, 2);
    g.save(); g.beginPath(); g.rect(0, 0, V.W * V.s, V.H * V.s); g.clip();
    if (S.show.shared) stamp(g, capSolid().filter(hide));
    if (S.show.mine) stamp(g, mine().filter(hide));
    if (S.show.mine) for (const b of passages()) if (!act?.boxes?.has(b.id)) frameOf(g, b);
    g.restore();
    const w = waiting(), held = grab?.held ? grab.ids : null;
    pend.hidden = !w.length;
    if (w.length) stamp(surface(pend, 1.5), held ? w.filter((a) => !held.has(a.id)) : w);
    const l = surface(live, 2);
    if (act?.ann) draw(l, act.ann, V.W * V.s, V.H * V.s);
    if (act?.box) frameOf(l, act.box, true);
    if (act?.at) { l.beginPath(); l.arc(...act.at, rubber(), 0, 7); l.fillStyle = '#7d848044'; l.strokeStyle = '#555'; l.lineWidth = 1.5; l.fill(); l.stroke(); }
    if (held) { l.translate(grab.dx, grab.dy); l.globalAlpha = Math.hypot(grab.dx, grab.dy) > SWIPE ? .35 : 1; stamp(l, w.filter((a) => held.has(a.id))); }
  });
}
/* ---------- Passatges per a l'estudi (study.js) ---------- */
const passages = () => [...S.ses.study.values()].filter((b) => b.page === S.page);
const edges = (b) => [b.x0 / Q * V.W * V.s, b.y0 / Q * V.H * V.s, b.x1 / Q * V.W * V.s, b.y1 / Q * V.H * V.s];
function frameOf(g, b, live) {
  const [x0, y0, x1, y1] = edges(b); g.save(); g.strokeStyle = '#d92b1f'; g.lineWidth = 1.4; g.setLineDash([6, 4]);
  if (live) { g.fillStyle = '#d92b1f14'; g.fillRect(x0, y0, x1 - x0, y1 - y0); }
  g.strokeRect(x0, y0, x1 - x0, y1 - y0); g.restore();
}
const onEdge = (b, x, y, r) => { const [x0, y0, x1, y1] = edges(b), out = x > x0 - r && x < x1 + r && y > y0 - r && y < y1 + r; return out && !(x > x0 + r && x < x1 - r && y > y0 + r && y < y1 - r); };
// El triangle: el dit següent, en lloc de passar pàgina o escriure, obre un rectangle. Un toc sense arrossegar ho deixa córrer, i al cap d'una estona també.
let armed = false, armT;
export function arm(on) {
  clearTimeout(armT); armed = on; $('mark').setAttribute('aria-pressed', on); $('hint').hidden = !on;
  if (on) { S.news = false; chips(); bar(false); armT = setTimeout(function late() { act?.box ? armT = setTimeout(late, 4000) : arm(false); }, 15000); }
}
$('mark').onclick = () => arm(!armed);
function stretch(e) {
  const p = at(e), [x, y] = act.start, b = act.box, m = act.held ? 14 / V.s : 0, mx = m / V.W * Q, my = m / V.H * Q; // si el dit encara no s'ha mogut, un quadrat petit indica que ja es pot arrossegar
  Object.assign(b, { x0: Math.min(x - mx, p[0]), y0: Math.min(y - my, p[1]), x1: Math.max(x + mx, p[0]), y1: Math.max(y + my, p[1]) });
  if (Math.hypot(e.clientX - act.from0[0], e.clientY - act.from0[1]) > 20) Object.assign(b, { x0: Math.min(x, p[0]), y0: Math.min(y, p[1]), x1: Math.max(x, p[0]), y1: Math.max(y, p[1]) });
  paint();
}
function capture() {
  const { box } = act; act = null; arm(false); const [x0, y0, x1, y1] = edges(box); paint();
  if (x1 - x0 < 30 || y1 - y0 < 16) return;
  if (!S.show.mine) { S.show.mine = true; $('showMine').checked = true; }
  navigator.vibrate?.(15); commit({ study: { add: [{ ...box, id: uid(), page: S.page, t: Date.now() }], del: [] } });
}

export function chips() {
  if (!S.ses) return;
  const out = [], all = S.ses.pending(), here = waiting().length;
  const chip = (cls, text, run) => out.push(el('button', { className: 'chip ' + cls, textContent: text, onclick: run }));
  if (here > 1) chip('all', `Accepta-les totes (${here})`, () => decide(waiting(), 'ok'));
  if (S.show.shared && all.length > here && all.length > 8) chip('whole', `Accepta tota la partitura (${all.length})`, acceptAll);
  // Amb la pàgina ajustada, una marca nova pot caure fora del que es veu.
  const w = stage.clientWidth, h = stage.clientHeight, far = V.s > 1.03 ? waiting().filter((a) => !outline(a, V.W * V.s, V.H * V.s).some(([x, y]) => x + V.x > 0 && x + V.x < w && y + V.y > 0 && y + V.y < h)).length : 0;
  if (far) chip('far', far === 1 ? 'Hi ha una marca del cap fora del que veus' : `Hi ha ${far} marques del cap fora del que veus`, () => { look(null); chips(); });
  const pages = [...new Set(all.map((a) => S.ses.toLocal(a.page)))].filter((p) => p !== S.page && p <= S.pdf.numPages).sort((a, b) => a - b);
  if (pages.length && S.show.shared && !S.tow) chip('new', `Marques del cap a la pàgina ${pages.slice(0, 5).join(', ')}${pages.length > 5 ? '…' : ''}`, () => go(pages[0]));
  // Les opcions no surten soles damunt la partitura: primer cal tocar el comptador de la barra.
  $('news').hidden = !out.length; $('news').textContent = all.length; if (!out.length) S.news = false;
  $('news').setAttribute('aria-expanded', !!S.news); $('chips').replaceChildren(...(S.news ? out : []));
}

/* ---------- Canvis, desfer i refer ---------- */
function run(op, back) {
  const [add, del] = back ? [op.del, op.add] : [op.add, op.del];
  if (op.ids) S.ses.decide(op.ids, back ? op.was : op.now);
  if (op.send) { // del privat a tothom, o a l'inrevés en desfer
    const pub = op.send.map((a) => ({ ...a, page: S.ses.toRef(a.page) }));
    back ? (S.ses.change('shared', [], pub), S.ses.change('mine', op.send, [])) : (S.ses.change('mine', [], op.send), S.ses.change('shared', pub, []));
  }
  if (op.pins) { pins = back ? op.pins.was : op.pins.now; store.set('pins:' + S.score.hash, { ...pins }); show().catch(() => {}); }
  if (op.study) S.ses.changeStudy(back ? op.study.del : op.study.add, back ? op.study.add : op.study.del);
  if (op.own) S.ses.change('mine', back ? op.own : [], back ? [] : op.own); // el que la goma del cap ha tret de la capa pròpia
  if (add.length || del.length) S.ses.change(op.layer, add, del);
  buttons(); paint(); chips();
}
export function commit(op) { op = { layer: layer(), add: [], del: [], page: S.page, ...op }; hist.u.push(op); if (hist.u.length > 300) hist.u.shift(); hist.r = []; run(op); }
export function step(from, to) {
  const op = hist[from].pop(); if (!op) return;
  hist[to].push(op); run(op, from === 'u'); if (op.page !== S.page) go(op.page);
}
export const undo = () => step('u', 'r'), redo = () => step('r', 'u');
$('prevPg').onclick = () => go(S.page - 1); $('nextPg').onclick = () => go(S.page + 1);
export function buttons() { $('undo').disabled = !hist.u.length; $('redo').disabled = !hist.r.length; }
export const acceptAll = () => decide(S.ses.pending(), 'ok');
// Envia a tothom, de cop, les anotacions que el cap tenia només per a ell.
export const ownMarks = () => [...S.ses.personal.values()].filter((a) => !a.src);
export function sendMine() { const send = ownMarks().sort(byTime); if (send.length) { commit({ send }); S.say?.(send.length === 1 ? '1 anotació enviada a tothom' : `${send.length} anotacions enviades a tothom`); } }
// Acceptar copia l'anotació a la capa pròpia; descartar només l'amaga en aquest dispositiu.
const mineOf = (a) => copyOf(a, S.ses.toLocal(a.page));
export function takeAll(ses) { const l = ses.pending(); ses.change('mine', l.map(mineOf), []); ses.decide(l.map((a) => a.id), 'ok'); }
export function decide(list, now) {
  if (!list.length) return;
  const add = now === 'ok' ? list.map(mineOf) : [];
  commit({ layer: 'mine', add, ids: list.map((a) => a.id), was: null, now });
}

/* ---------- Gestos ---------- */
// Fregar: moure el dit de pressa endavant i enrere. Diu true quan ha girat tres cops en menys d'un segon, o dos si abans s'ha mantingut quiet:
// passar pàgina, moure la pàgina ampliada o penedir-se a mig camí no giren mai tant.
function rub(o, e) {
  const p = [e.clientX, e.clientY], far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]); o.turn ??= o.far ??= p;
  if (far(p, o.turn) > far(o.far, o.turn)) o.far = p;
  else if (far(o.far, o.turn) > 14 && far(p, o.far) > 10 && (p[0] - o.far[0]) * (o.far[0] - o.turn[0]) + (p[1] - o.far[1]) * (o.far[1] - o.turn[1]) < 0) { o.turns = [...(o.turns || []), e.timeStamp].slice(-3); o.turn = o.far; o.far = p; }
  const need = o.held ? 2 : 3; return o.turns?.length >= need && e.timeStamp - o.turns.at(-need) < 1000;
}
const touches = new Map();
const SWIPE = 24; // píxels que ha de lliscar el dit per descartar una marca del cap
let tri = null, act = null, nav = null, grab = null, penSeen = false, twoTap = 0, group = null;
const pos = (e) => { const r = stage.getBoundingClientRect(); return [e.clientX - r.left - V.x, e.clientY - r.top - V.y]; };
const at = (e) => { const [x, y] = pos(e); return [x / (V.W * V.s), y / (V.H * V.s)].map((v) => Math.round(Math.max(0, Math.min(1, v)) * Q)); };
const frac = (v) => v / V.mm;
const make = (extra) => ({ v: 1, id: uid(), page: layer() === 'shared' ? S.ses.toRef(S.page) : S.page, c: color(), w: frac(mm()), t: Date.now(), ...extra });
// La marca del cap que hi ha sota el dit: la més propera, no la de sobre.
const nearest = (list, e, r) => {
  const [x, y] = pos(e); let best = null;
  for (const a of list) for (const [px, py] of outline(a, V.W * V.s, V.H * V.s)) { const d = Math.hypot(px - x, py - y); if (d < r) { r = d; best = a; } }
  return best;
};
// Un signe fet amb més d'un traç: els traços del mateix grup que gairebé es toquen (4 mm). Dos signes escrits de pressa comparteixen grup, però són dues marques.
function sign(target, list) {
  const gap = 4 / V.mm * V.W * V.s, box = (a) => { const o = outline(a, V.W * V.s, V.H * V.s), xs = o.map((p) => p[0]), ys = o.map((p) => p[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; };
  const rest = list.filter((a) => a.id !== target.id && target.g && a.g === target.g && a.page === target.page).map((a) => [a, box(a)]), out = [[target, box(target)]];
  for (const [, b] of out) for (let i = rest.length; i--;) { const c = rest[i][1]; if (c[0] - b[2] < gap && b[0] - c[2] < gap && c[1] - b[3] < gap && b[1] - c[3] < gap) out.push(...rest.splice(i, 1)); }
  return new Set(out.map(([a]) => a.id));
}
const pick = (list, e, r) => { const [x, y] = pos(e); return list.findLast((a) => hits(a, x, y, r, V.W * V.s, V.H * V.s)); };

stage.addEventListener('touchstart', (e) => { if (!e.target.closest('.chip')) e.preventDefault(); }, { passive: false }); // sense lupa ni zoom del navegador
for (const t of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) stage.addEventListener(t, () => { seen = performance.now(); }, true);
stage.addEventListener('contextmenu', (e) => e.preventDefault());
stage.addEventListener('pointerdown', (e) => {
  if (e.target.closest('.chip,#crop') || !base || !S.ses) return;
  stage.focus({ preventScroll: true });
  try { stage.setPointerCapture(e.pointerId); } catch { /* punter ja alliberat */ }
  if (e.pointerType === 'pen') penSeen = true;
  if (e.isPrimary && e.pointerType === 'touch' && !act?.pen) { touches.clear(); tri = null; } // primer dit: res pendent d'un gest que el sistema hagi tallat
  touches.set(e.pointerId, [e.clientX, e.clientY]);
  if (touches.size === 3 && e.pointerType === 'touch' && !act?.pen) { // tres dits: entra i surt d'anotar
    const n = nav; cancel();
    if (n?.pinch) { V.s = n.s; V.x = n.x; V.y = n.y; place(); settle(); }
    tri = { t: n?.ts || e.timeStamp, still: !n || n.still !== false || e.timeStamp - n.ts < 350, from: new Map(touches) }; return;
  }
  if (tri) { tri.still = false; return; }
  if (touches.size === 2 && e.pointerType === 'touch') {
    if (act?.pen) return;
    cancel();
    const [a, b] = [...touches.values()], r = stage.getBoundingClientRect();
    nav = { pinch: Math.max(20, Math.hypot(a[0] - b[0], a[1] - b[1])), mx: (a[0] + b[0]) / 2 - r.left, my: (a[1] + b[1]) / 2 - r.top, s: V.s, x: V.x, y: V.y, t: Date.now(), ts: e.timeStamp, still: true };
    return;
  }
  if (touches.size > 1) return;
  const p = { ts: e.timeStamp, clientX: e.clientX, clientY: e.clientY, pointerId: e.pointerId, pointerType: e.pointerType, rubber: e.button === 5 || !!(e.buttons & 32) }; // rubber: l'extrem de goma del llapis electrònic
  if (armed) {
    $('hint').hidden = true; const start = at(p), mine = act = { id: p.pointerId, pen: p.pointerType === 'pen', t: 'box', start, from0: [p.clientX, p.clientY], box: { x0: start[0], y0: start[1], x1: start[0], y1: start[1] } };
    setTimeout(() => { if (act === mine && !mine.moved) { mine.held = true; navigator.vibrate?.(12); stretch(p); } }, 260); return;
  }
  const target = !p.rubber && T.tool !== 'eraser' && nearest(waiting(), e, T.tool ? 16 : 22);
  if (target) {
    grab = { p, id: e.pointerId, t: e.timeStamp, dx: 0, dy: 0, ids: sign(target, waiting()), all: new Set(S.ses.pending().filter((a) => a.id === target.id || (target.g && a.g === target.g)).map((a) => a.id)) };
    const mineGrab = grab; setTimeout(() => { if (grab === mineGrab) { grab.held = true; navigator.vibrate?.(12); paint(); } }, 260);
    return;
  }
  start(p);
});
function start(p) {
  if (p.rubber || T.tool && (p.pointerType !== 'touch' || !penSeen)) begin(p);
  else {
    const mine = nav = { x0: p.clientX, y0: p.clientY, x: V.x, y: V.y, home: V.home, t: Date.now(), ts: p.ts, id: p.pointerId, path: [p] };
    setTimeout(() => { if (nav === mine && !mine.moved && !T.tool) { mine.held = true; navigator.vibrate?.(12); } }, 260);
  }
}
stage.addEventListener('pointermove', (e) => {
  if (!touches.has(e.pointerId)) return;
  touches.set(e.pointerId, [e.clientX, e.clientY]);
  if (tri) { const o = tri.from.get(e.pointerId); if (o && Math.hypot(e.clientX - o[0], e.clientY - o[1]) > 40) tri.still = false; return; }
  if (grab?.id === e.pointerId) {
    grab.dx = e.clientX - grab.p.clientX; grab.dy = e.clientY - grab.p.clientY;
    if (grab.held) { grab.rubbed ||= rub(grab, e); return paint(); }
    if (Math.hypot(grab.dx, grab.dy) < 10) return;
    if (!T.tool || e.pointerType === 'touch') { grab.held = true; return paint(); } // lliscar-hi amb el dit la descarta, també amb una eina a la mà
    const { p } = grab; grab = null; start(p); // amb el llapis electrònic o el ratolí, volia dibuixar
  }
  if (act?.id === e.pointerId) return move(e);
  if (nav && !nav.pinch) {
    nav.moved ||= Math.hypot(e.clientX - nav.x0, e.clientY - nav.y0) > 12; nav.path.push({ clientX: e.clientX, clientY: e.clientY });
    if (rub(nav, e)) { // la goma ràpida: esborra pel camí que ja ha fet el dit i, en aixecar-lo, es continua llegint
      const n = nav; nav = null; V.x = n.x; V.y = n.y; V.home = n.home; place(); settle();
      act = { id: e.pointerId, pen: e.pointerType === 'pen', t: 'eraser', gone: new Map(), boxes: new Map() }; n.path.forEach((p) => erase(p)); return;
    }
  }
  if (nav?.pinch && touches.size >= 2) {
    const [a, b] = [...touches.values()], r = stage.getBoundingClientRect(), ratio = Math.hypot(a[0] - b[0], a[1] - b[1]) / nav.pinch;
    const mx = (a[0] + b[0]) / 2 - r.left, my = (a[1] + b[1]) / 2 - r.top;
    if (nav.still && Math.abs(ratio - 1) < .08 && Math.hypot(mx - nav.mx, my - nav.my) < 12) return;
    nav.still = V.home = false;
    V.s = Math.max(1, Math.min(MAXZ, nav.s * ratio ** 1.8)); // exponent: amb un gest curt ja s'amplia molt
    V.x = mx - (nav.mx - nav.x) / nav.s * V.s; V.y = my - (nav.my - nav.y) / nav.s * V.s;
    place(); settle();
  } else if (nav && !nav.pinch && V.s > 1.02 && !locked() && !(V.home && Math.hypot(e.clientX - nav.x0, e.clientY - nav.y0) < 12)) {
    V.home = false; V.x = nav.x + e.clientX - nav.x0; V.y = nav.y + e.clientY - nav.y0; place(); settle();
  }
});
function up(e) {
  if (!touches.delete(e.pointerId)) return;
  const lost = e.type === 'pointercancel';
  // Molts Android es queden els tres dits per fer captures i ens cancel·len el toc, de vegades abans que vegem el tercer dit.
  if (!tri && lost && nav?.pinch && nav.still && e.timeStamp - nav.ts < 500) { tri = { t: nav.ts, still: true, from: new Map() }; nav = null; }
  if (tri) {
    if (tri.still && e.timeStamp - tri.t < 800) { navigator.vibrate?.(15); quick(); bar(false); } // n'hi ha prou que s'aixequi el primer dit
    tri.still = false; if (!touches.size) tri = null; return;
  }
  if (grab?.id === e.pointerId) {
    const g = grab, d = Math.hypot(e.clientX - g.p.clientX, e.clientY - g.p.clientY); grab = null; paint(); // un gest molt ràpid pot no haver avisat de cap moviment
    if (lost) return;
    const list = (ids) => S.ses.pending().filter((a) => ids.has(a.id));
    if (d > SWIPE || g.rubbed) decide(list(g.ids), 'no'); else if (d < 12 && e.timeStamp - g.t < 700) decide(list(g.all), 'ok');
    return;
  }
  if (act?.id === e.pointerId) return lost ? cancel() : finish();
  if (nav?.pinch) {
    if (touches.size) return;
    const n = nav; nav = null;
    if (!lost && n.still && e.timeStamp - n.ts < 350) { if (Date.now() - twoTap < 500) { twoTap = 0; resetZoom(); } else twoTap = Date.now(); }
    return;
  }
  const n = nav; nav = null;
  if (!n || n.id !== e.pointerId || lost) return;
  const dx = e.clientX - n.x0, dy = e.clientY - n.y0;
  if (Math.hypot(dx, dy) < 12) {
    if (e.timeStamp - n.ts > 600 || T.tool) return;
    const r = stage.getBoundingClientRect(), f = (e.clientX - r.left) / r.width;
    f < .28 ? go(S.page - 1) : f > .72 ? go(S.page + 1) : bar(document.body.classList.contains('quiet'));
  } else if ((V.s < 1.05 || locked()) && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.3) go(S.page + (dx < 0 ? 1 : -1));
}
stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);

/* ---------- Dibuix ---------- */
function begin(p) {
  const name = layer() === 'shared' ? 'shared' : 'mine', t = p.rubber ? 'eraser' : T.tool, [x, y] = at(p);
  if (!S.show[name]) { S.show[name] = true; $('showMine').checked = S.show.mine; $('showShared').checked = S.show.shared; }
  act = { id: p.pointerId, pen: p.pointerType === 'pen', t, y0: p.clientY };
  if (t === 'eraser') { act.gone = new Map(); act.boxes = new Map(); erase(p); return; }
  if (t === 'symbol' || t === 'text') { // tocar un símbol ja posat l'agafa per moure'l
    const own = name === 'shared' ? capSolid() : mine(), hit = pick(own.filter((a) => ['symbol', 'text', 'custom'].includes(a.type)), p, 9);
    if (hit) { act.from = hit; act.off = [hit.x - x, hit.y - y]; act.ann = { ...hit, id: name === 'shared' ? hit.id : uid(), t: Date.now() }; return paint(); }
  }
  if (t === 'pen') act.ann = make({ type: 'stroke', pts: [x, y] });
  else if (t === 'arrow' || t === 'circle') act.ann = make({ type: t, pts: [x, y, x, y] });
  else if (t === 'hairpin') act.ann = make({ type: 'hairpin', pts: [x, y, x, y], o: frac(5) });
  else if (t === 'text') act.ann = make({ type: 'text', text: '', x, y });
  else { const c = T.customs.find((k) => k.id === T.sym); act.ann = make(c ? { type: 'custom', x, y, d: c.d, lw: c.lw } : { type: 'symbol', x, y, sym: T.sym }); }
  paint();
}
function move(e) {
  if (act.box) { act.moved = true; return stretch(e); }
  const a = act.ann;
  if (act.t === 'eraser') return erase(e);
  if (a.type === 'stroke') { const ev = e.getCoalescedEvents?.() || []; for (const c of ev.length ? ev : [e]) { const p = at(c), n = a.pts.length; if (p[0] !== a.pts[n - 2] || p[1] !== a.pts[n - 1]) a.pts.push(...p); } }
  else if (a.type === 'hairpin') { // el vèrtex és on s'ha posat el dit; dreta = creixent, esquerra = decreixent; amunt = més obert
    a.pts[2] = at(e)[0];
    a.o = Math.max(frac(1.2), Math.min(frac(40), frac(5) + (act.y0 - e.clientY) / (V.W * V.s) * 1.2));
  } else if (a.pts) { const p = at(e); a.pts[2] = p[0]; a.pts[3] = p[1]; }
  else { const p = at(e), o = act.off || [0, 0]; act.moved = true; a.x = Math.max(0, Math.min(Q, p[0] + o[0])); a.y = Math.max(0, Math.min(Q, p[1] + o[1])); }
  paint();
}
const rubber = () => Math.max(8, T.size.eraser / 2 / V.mm * V.W * V.s); // radi de la goma, a la pantalla
function erase(e) {
  const p = pos(e), r = rubber(), shared = layer() === 'shared'; act.at = p;
  // Compartint, la goma del cap treu tot el que toca i es veu: també el que tenia només per a ell. En privat no toca mai el que és de tothom.
  const seenBy = [...(shared && S.show.shared ? capSolid() : []), ...(S.show.mine ? mine() : [])];
  for (const a of seenBy) if (!act.gone.has(a.id)) if (hits(a, ...p, r + (a.type === 'stroke' ? a.w * V.W * V.s / 2 : 0), V.W * V.s, V.H * V.s)) act.gone.set(a.id, a);
  if (S.show.mine) { for (const b of passages()) if (onEdge(b, ...p, 12)) act.boxes.set(b.id, b); }
  paint();
}
function cancel() { act = nav = grab = null; paint(); }
function finish() {
  if (act.box) return capture();
  const { ann: a, t, gone, boxes, from, moved } = act; act = null; paint();
  if (t === 'eraser') {
    const all = [...gone.values()], pub = layer() === 'shared', own = pub ? all.filter((a) => !S.ses.shared.has(a.id)) : [];
    if (gone.size || boxes.size) commit({ del: all.filter((a) => !own.includes(a)), ...(own.length && { own }), ...(boxes.size && { study: { add: [], del: [...boxes.values()] } }) }); return;
  }
  if (from) { if (moved && Math.hypot(a.x - from.x, a.y - from.y) > 15) commit({ add: [a], del: [from] }); return; }
  const long = a.pts && Math.hypot((a.pts.at(-2) - a.pts[0]) * V.W, (a.pts.at(-1) - a.pts[1]) * V.H) / Q * V.s;
  if (t === 'pen') {
    if (a.pts.length > 4) a.pts = simplify(a.pts, Math.max(.7, 5 / V.s));
    if (a.pts.length === 4 && long < 3) a.pts.length = 2;
    // Traços seguits i propers formen un grup: una paraula escrita a mà s'accepta amb un sol toc.
    const near = group && group.page === a.page && a.t - group.end < 1200 && Math.hypot((a.pts[0] - group.x) / Q * V.mm, (a.pts[1] - group.y) / Q * V.mm * V.H / V.W) < 25;
    a.g = near ? group.g : uid(); group = { g: a.g, page: a.page, end: Date.now(), x: a.pts.at(-2), y: a.pts.at(-1) };
  } else if (a.pts && long < 14) return;
  if (t === 'text') return askText(a, layer());
  commit({ add: [a] });
}
function askText(a, name) {
  $('textIn').value = ''; $('textDlg').showModal(); $('textIn').focus();
  $('textDlg').querySelector('form').onsubmit = () => { const text = $('textIn').value.trim(); if (text && S.ses) commit({ layer: name, add: [{ ...a, text }] }); };
}
// En entrar a anotar es recorda com es veia la pàgina per tocar; en sortir, s'hi torna.
let before = null;
export const quick = () => choose(T.tool ? null : 'pen');
// La barra es veu sempre, i no tapa la partitura: diu si s'està connectat. Quan fa estona que no es toca, els botons s'apaguen una mica;
// aleshores el gest «enrere» només els torna a encendre (main.js), perquè una vora fregada sense voler no tregui ningú de la partitura.
const STAY = window.__bar ?? 5000; // les proves l'allarguen
let barT;
export function bar(on) {
  clearTimeout(barT); document.body.classList.toggle('quiet', !on && !T.tool);
  if (on && !T.tool) barT = setTimeout(() => { if (!S.ses || T.tool) return; S.news || document.querySelector('dialog[open]') ? bar(true) : bar(false); }, STAY);
}
$('bar').addEventListener('pointerdown', () => { if (!T.tool) bar(true); });
export function annotate(on) {
  const was = !$('free').hidden;
  if (on) endCrop();
  if (on && !was) { before = V.n ? { page: S.page, view: V.home ? undefined : V.s > 1.03 ? view() : null } : null; bar(true); }
  $('reader').classList.toggle('edit', on);
  $('free').hidden = $('music').hidden = !on; $('penBtn').setAttribute('aria-pressed', on);
  refresh();
  if (!on && was && S.ses && base) { // si s'ha canviat de pàgina, la nova es mostra amb el seu zoom fixat
    const b = before; before = null; bar(true);
    show(false, b?.page === S.page ? b.view : undefined).catch(() => {});
  }
}
// L'espai canvia en obrir les barres d'eines: la pàgina s'hi torna a ajustar, però mai a mig traç.
let rs;
const refit = () => { clearTimeout(rs); rs = setTimeout(() => { if (S.ses && base) show(true).catch(() => {}); }, 50); };
new ResizeObserver(refit).observe(stage);
