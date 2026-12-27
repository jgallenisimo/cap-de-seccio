import * as store from './store.js';
import { $, S, el, uid, toast, busy, fail, ask, pickOne, inClaude, sendLink } from './ui.js';
import { ClaudeTransport } from './transport.js';
import { firebaseConfig, local, site, VERSION } from './config.js';
import { Book, warm, sweep, shedPics } from './pages.js';
import { Session, limit, keys } from './session.js';
import { initTools, choose, swapEraser, T } from './tools.js';
import * as R from './reader.js';
import { cropping } from './crop.js';
import { lib, loadLibrary, renderLibrary, importFiles, addScore, saveScore, openExport, link, keepProd, openProd, prodNow, refresh } from './library.js';
import { pickSection, secLong, secName, capOf } from './sections.js';
import { initRooms, renderRooms, watchRooms, roomName, prodOf } from './rooms.js';
import { initPedal, openPedal } from './pedal.js';
import * as Concert from './concert.js';
import * as Study from './study.js';
import * as Arch from './archive.js';
import './guide.js';
import { keepAwake } from './awake.js';
import { demoPdf } from './demo.js';
import { addCode, codeFor, codeOf, dropCode, groupOf, hasLeft, loadCodes, nice, openInvite, prodCode, rand } from './invite.js';

const LINK = local ? site : inClaude ? document.querySelector('meta[name=app-link]').content : location.href.split('#')[0];
const config = window.__firebase ? window.__firebase.config : firebaseConfig; // les proves hi injecten l'emulador
let online; // promesa: la connexió amb el servei

async function connect() {
  if (inClaude) return ClaudeTransport.connect();
  // Una pàgina servida per l'Android d'un altre (http): només la xarxa local.
  if (local && !window.CapAndroid) return (await import('./local.js')).LocalTransport.connect();
  let serve; if (local) { const a = await import('./android.js'); a.initAndroid(); serve = a.serve; }
  const { Direct } = await import('./direct.js'), { HybridTransport } = await import('./hybrid.js');
  return HybridTransport.connect({ serve, direct: !local && Direct.able ? Direct : null, cloud: config && (async () => (await import('./firebase.js')).FirebaseTransport.connect(config, window.__firebase?.emulator)) });
}
// L'adreça numèrica pot canviar d'un dia a l'altre i el navegador ho prendria per una altra app, amb la biblioteca buida.
// Si aquest aparell entén el nom fix, s'hi passa abans que hi hagi res desat.
async function sameAddress() {
  const fixed = 'capdeseccio.local'; if (location.hostname === fixed || location.hostname === 'localhost' || lib.scores.length) return;
  try { const r = await fetch(`http://${fixed}:${location.port}/ping`, { signal: AbortSignal.timeout(2500) }); if (r.ok && !lib.scores.length && !S.ses) location.replace(`http://${fixed}:${location.port}/${location.hash}`); } catch { /* no l'entén: es queda aquí */ }
}
// Una partitura que fa caure l'app no l'ha de tornar a fer caure cada cop que s'obre: a la tercera, es va a la biblioteca.
const tries = (n) => { try { if (n === undefined) return +localStorage.getItem('cds-tries') || 0; localStorage.setItem('cds-tries', n); } catch { return 0; } };
const calm = () => new Promise((r) => setTimeout(r, 1200)).then(() => tries(0));
async function boot() {
  keepAwake(); navigator.storage?.persist?.().catch(() => {}); store.watchDisk(disk); shedPics(() => S.score?.hash);
  $('who').value = (await store.peek('name')) || '';
  await initTools(() => { R.annotate(!!T.tool); });
  await initPedal(() => !!S.ses || !!S.concert || !!S.study, (a) => S.concert ? Concert.act[a]?.() : S.study ? Study.act[a]?.() : ({ next: () => R.go(S.page + 1), prev: () => R.go(S.page - 1), undo: R.undo, redo: R.redo, layers: toggleLayers, eraser: swapEraser, annotate: R.quick,
    accept: () => R.decide(S.ses.pending().filter((x) => S.ses.toLocal(x.page) === S.page), 'ok') })[a]?.());
  await loadLibrary(); await Concert.initConcerts({ quiet: () => watchRooms(), done: () => { renderLibrary(); watchRooms(); S.publish(); if (S.tr?.catchUp) catchUp(); } }); const stuck = tries() >= 2; tries(stuck ? 0 : tries() + 1); await Concert.resume(() => !stuck); S.sec = (await store.get('sec')) || null; mySec(); await renderLibrary(); initRooms({
    prod: async (p) => { if (!p.own) await keepProd({ id: p.id, name: p.name, sec: p.sec, by: p.by, ...(p.gc && { gc: p.gc }) }); for (const s of lib.scores) if (s.code && s.prod !== p.id && p.list.some((r) => r.code === s.code)) { s.prod = p.id; const my = (await store.get('info:' + s.code))?.my; if (my?.role === 'cap') await keepProd({ id: p.id, lead: true, pin: my.pin }); } await saveScore(); openProd(p); },
    score: (r, join) => enter(r.code, { mine: join ? joining : null, askName: true }),
  }); renderRooms();
  if (!inClaude && !(local && !window.CapAndroid)) { await loadCodes(); S.linked = /^#p-([a-z0-9]{8})$/i.exec(location.hash)?.[1].toUpperCase(); if (navigator.standalone && hasLeft(S.linked)) S.linked = null; linkNote(); } // la icona de l'iPad porta sempre l'enllaç: si la producció s'ha eliminat, no torna
  if (local && !window.CapAndroid) sameAddress();
  window.__ready = true; $('rescue').hidden = true; calm(); store.onOther(elsewhere); idleWork();
  online = connect().catch((e) => { console.warn(e); return null; }).then((tr) => {
    S.tr = tr; if (tr && S.concert) tr.rest = true; if (tr) { tr.asleep = Arch.asleep; tr.onOutdated = Arch.outdated; } if (tr?.groups && config) { const e = window.__firebase?.emulator; store.set('sync', { projectId: config.projectId, apiKey: config.apiKey, store: e ? `http://127.0.0.1:${e.firestore}` : 'https://firestore.googleapis.com', auth: e ? `http://127.0.0.1:${e.auth}/securetoken.googleapis.com` : 'https://securetoken.googleapis.com' }); } // el que li cal a sw.js per enviar if (tr?.groups) { tr.codes = S.codes; tr.groupFor = async (info) => { const p = lib.prods.find((x) => x.id === info.prod); return p ? groupOf(await codeFor(p)) : null; }; }
    if (tr?.state) tr.state((v, text) => { $('net').textContent = text || (v ? 'A punt, sense internet' : 'Tornant a connectar…'); $('nearBtn').hidden = !tr.near?.direct || tr.near.live || !!tr.cloudUp; nearUi(); if (v) { S.publish(); Arch.send(); } if (!S.ses) renderRooms(); }); else $('net').textContent = tr ? 'Connectat' : 'Sense connexió. Les partitures del dispositiu funcionen igualment.';
    if (tr?.catchUp) { tr.onCloud = () => { catchUp(); Arch.send(); }; if (tr.cloudUp) catchUp(); }
    if (tr && S.ses?.code) { S.ses.attach(tr); status(); }
    renderRooms.seen = ''; watchRooms(); if (tr) { S.publish(); Arch.send(); }
    return tr;
  });
  const slow = setTimeout(() => $('net').textContent = 'La connexió triga. Mentrestant pots obrir les partitures del dispositiu.', 10000); online.then(() => clearTimeout(slow));
  // Si el sistema ha tancat l'app o s'ha recarregat, es torna on era.
  const m = /^#s-([a-z0-9]{5})$/i.exec(location.hash), last = stuck ? null : await store.peek('open'), s = last && lib.scores.find((x) => x.id === last);
  if (S.concert) return; if (stuck) return store.set('open', null); if (S.linked && !S.codes.includes(S.linked)) return joinProd(S.linked); if (m && s?.code !== m[1].toUpperCase()) { await Promise.race([online, nap(10000)]); enter(m[1], { askName: true }); } else if (s) S.open(s);
}

const nap = (ms) => new Promise((r) => setTimeout(r, ms));
// A la biblioteca, sense pressa: es preparen les pàgines que falten i es fa neteja.
const idle = () => !S.ses && !S.concert && !S.study && document.visibilityState === 'visible';
const idleWork = () => warm(() => [...lib.scores], idle).then(() => idleWork.done || !idle() ? null : (idleWork.done = true, sweep(lib.scores))).catch((e) => console.warn('neteja', e));
// Una altra finestra de l'app ha desat alguna cosa: aquí no s'hi ha de passar per damunt.
let seenT; function elsewhere(k) {
  if (k === 'scores' || k === 'prods') { clearTimeout(seenT); seenT = setTimeout(async () => { await refresh(); if (!S.ses && !S.concert) renderLibrary(); }, 60); }
  if (k === 'concerts') Concert.refresh();
  const s = S.ses; if (s?.read && k === s.ownKey) s.loadPersonal(S.score).then(() => { R.paint(); R.chips(); }).catch(() => {});
}
// El que no s'ha pogut desar es diu a la barra i a la biblioteca, mai en un avís damunt la partitura.
let unsaved = ''; // en queda alguna cosa per desar
function disk(bad, full) { unsaved = !bad ? '' : full ? 'No queda espai per desar' : 'Encara no s\'ha desat'; $('diskNote').hidden = !bad; $('diskNote').textContent = !bad ? '' : full ? 'No queda espai al dispositiu. Allibera\'n i no tanquis l\'app: les últimes anotacions encara no són desades.' : 'Aquest navegador no està desant els canvis. No tanquis l\'app fins que desaparegui aquest avís.'; status(); }
const catchUp = () => !S.concert && S.tr.catchUp(lib.scores.filter((s) => s.code).map((s) => s.code));
const offline = () => !S.tr || S.tr.reach === false;

// Sense internet, des de la web instal·lada: entrar a la wifi que ha creat l'Android i prou. El número només cal si és una altra wifi.
function nearUi() {
  const n = S.tr?.near; if (!n?.direct || !$('nearDlg').open) return;
  $('nearState').textContent = n.live ? 'Connectat. Ja pots tancar aquest quadre: les produccions surten a la llista.' : 'Buscant el dispositiu Android…';
}
$('nearBtn').onclick = () => { $('nearNo').value = ''; $('nearDlg').showModal(); nearUi(); S.tr?.near?.now(); };
$('nearGo').onclick = async () => {
  const v = $('nearNo').value.trim(), k = /^\d{1,5}$/.test(v) && +v < 65536 ? `192.168.${v >> 8}.${v & 255}` : /^(\d{1,3}\.){3}\d{1,3}(:\d+)?$/.test(v) ? v : null, n = S.tr?.near;
  if (!k || !n) { $('nearState').textContent = 'El número té com a molt 5 xifres. Surt a l\'Android, a «Convida la secció».'; return; }
  $('nearState').textContent = 'Connectant…'; await n.aim(k); if (n.live) nearUi(); else $('nearState').textContent = 'No respon ningú. Comprova que aquest dispositiu sigui a la wifi de l\'Android i que l\'app hi sigui oberta.';
};

// Les invitacions: qui n'obre l'enllaç, n'escaneja el QR o n'escriu el codi entra en aquella producció, i en cap altra (invite.js). No cal cap compte.
S.addCode = addCode; S.dropCode = dropCode;
async function invite(p) {
  if (window.CapAndroid && !S.tr?.cloudUp) return (await import('./android.js')).invite(); // sense internet, la wifi que fa l'Android
  if (p) openInvite(p, LINK);
}
$('invNear').hidden = !window.CapAndroid; $('invNear').onclick = async () => { $('inviteDlg').close(); (await import('./android.js')).invite(); };
$('prodInvite').onclick = () => invite(prodNow());
async function joinProd(code) {
  const tr = S.tr || await Promise.race([online, nap(12000)]);
  if (tr && !tr.groups) return toast('Encara no s\'hi pot entrar per internet. Entra a la wifi que ha creat l\'Android de la secció i la producció sortirà aquí sola.');
  // Es mira un sol cop; després queda apuntada i la llista s'actualitza sola.
  let rows = null; await busy('Buscant la producció…', async () => { rows = tr && await limit(tr.look(code), 12000).catch(() => null); await addCode(code); });
  if (!rows) { await addCode(code); return toast('Ara no hi ha internet. La producció sortirà aquí quan n\'hi hagi.'); }
  const r = rows.find((x) => !x.closed); if (!r) return toast('Amb aquest codi encara no hi ha cap partitura. Comprova que sigui el bo. Quan el cap n\'hi posi una, sortirà aquí sola.');
  if (!S.sec && r.sec) setMySec(r.sec);
  const had = lib.prods.find((x) => x.id === prodOf(r))?.gc, p = await keepProd({ id: prodOf(r), name: roomName(r), sec: r.sec, by: r.by, gc: code });
  if (Arch.archived(p)) { p.away = null; await saveScore(); } Arch.syncLead(rows); if (had && had !== code) await dropCode(had);
  if (!S.ses) openProd(p); else if (joining) { $('joinDlg').showModal(); watchRooms(); } // des d'una partitura oberta: ara en surten les de la producció i es tria quina és
}
addEventListener('hashchange', () => { if (/^#(p|s)-/i.test(location.hash)) location.reload(); });

/* ---------- Obrir i tancar ---------- */
S.open = async (score) => {
  try {
    await busy('Obrint…', async (alive) => { // no s'espera cap connexió: si arriba després, s'hi afegeix (attach)
      const saved = score.code && await store.peek('info:' + score.code), buf = await store.peek('pdf:' + score.hash);
      if (!buf && !await store.peek(`pic:${score.hash}:${score.page || 1}`)) throw new Error('falta el PDF');
      if (alive()) await start(score, buf, null, saved);
    }, true);
  } catch (e) { fail(e, 'No s\'ha pogut obrir la partitura.'); }
};
async function start(score, buf, doc, saved) {
  const book = doc || new Book(score.hash, buf, score.pages); await book.count(); if (S.ses) await R.idle();
  S.ses?.close(); S.ses = null; choose(null); if (S.pdf !== book) S.pdf?.close();
  S.score = score; S.bytes = buf; S.pdf = book;
  const ses = S.ses = new Session(S.tr, score.code || null, saved?.info || { title: score.title }, saved?.my || { name: '' });
  S.private = false; S.tow = false;
  if (score.code) { const m = await store.peek('mate').catch(() => null); if (m && Date.now() - m.at < 432e5) { ses.mate = m; S.tow = true; } } // el company dura l'assaig, encara que es canviï de partitura; l'endemà, no
  // Si les anotacions no es poden llegir, la partitura s'obre igualment i es tornen a provar soles.
  const own = () => ses.loadPersonal(score).catch((e) => { console.warn('anotacions', e); setTimeout(() => S.ses === ses && own().then(() => { R.paint(); R.chips(); status(); }), 4000); });
  await own();
  if (score.code) ses.saveInfo();
  // La còpia de referència s'obre amb les anotacions que ja hi ha posades; només fan pampallugues les que arriben després.
  if (score.layer && !score.seeded) ses.addEventListener('shared', function first() { if (!ses.fresh) return; ses.removeEventListener('shared', first); score.seeded = true; R.takeAll(ses); saveScore(); });
  ses.addEventListener('shared', () => { R.paint(); R.chips(); });
  ses.addEventListener('status', () => { status(); later(); }); ses.addEventListener('peers', peers);
  ses.addEventListener('trouble', (e) => { if (e.detail?.code === 'permission-denied') { if (ses.leader) Arch.outdated(score.code); else ses.banned = true; } ses.problem = { quota_exceeded: 'No queda espai per desar més anotacions compartides.', 'resource-exhausted': 'S\'ha arribat al límit diari gratuït. Els canvis queden desats aquí i s\'enviaran més tard.', 'permission-denied': 'Aquest dispositiu ja no té permís de cap de secció. Torna a entrar amb la clau.' }[e.detail?.code] || 'La sincronització s\'ha aturat. Les teves anotacions són desades aquí.'; status(); });
  ses.addEventListener('mate', (e) => { const { fan, left } = e.detail || {}; if (left) { S.tow = false; store.set('mate', null); say(`Passes tu la pàgina: ${tag(left)} ja no la passa per tu`); } else if (fan) say(ses.fan ? `${tag(ses.fan)} és el teu company de faristol` : 'Ja no tens company de faristol'); status(); peers(); R.chips(); });
  ses.addEventListener('page', (e) => { if (S.tow && !ses.stale(S.turned)) R.go(ses.toLocal(e.detail.page), true); });
  ses.addEventListener('info', (e) => {
    if (e.detail.sec && ses.info.sec) { score.sec = ses.info.sec; saveScore(); }
    status(); peers();
  });
  S.page = score.page || 1; ses.turn = { page: ses.toRef(S.page), pt: Date.now() };
  $('home').hidden = true; $('reader').hidden = false; $('toast').hidden = true; R.bar(true); window.CapAndroid?.full?.(true);
  mode(false); status(); peers(); layersUi();
  store.set('open', score.id); lib.scores.sort((a, b) => (b === score) - (a === score)); saveScore();
  address(score.code); watchRooms();
  await R.openReader(); R.buttons(); // primer es veu la partitura; la connexió, després i sense poder-la aturar
  const join = () => S.ses === ses && ses.open().catch((e) => { console.warn('sessió', e); if (!ses.loaded) setTimeout(join, 4000); });
  join(); status();
}
S.visit = (n) => R.go(n, true); // des de l'estudi
S.onPage = (n) => { S.score.page = n; saveScore(); };
function address(code) { try { history.replaceState(history.state, '', code ? '#s-' + code.toLowerCase() : S.linked ? '#p-' + S.linked.toLowerCase() : location.pathname + location.search); } catch { if (code) location.hash = 's-' + code.toLowerCase(); } }
function leave() {
  if (!S.ses) return; const back = S.fromStudy; S.fromStudy = null; R.arm(false);
  S.ses.close(); S.pdf?.close(); S.ses = S.score = S.pdf = S.bytes = null; store.set('open', null); address(null); choose(null);
  document.body.classList.remove('quiet'); window.CapAndroid?.full?.(false); $('reader').hidden = true; $('reader').classList.remove('private'); $('home').hidden = false; renderLibrary(); watchRooms(); S.publish(); if (S.tr?.catchUp) catchUp(); if (back) Study.open(back.prod); setTimeout(idleWork, 3000);
}
// El botó «enrere» d'Android tanca el diàleg o torna a la biblioteca, però no tanca l'app. Tocant, el mateix gest pot sortir sol en lliscar des de la vora:
// el primer només ensenya la barra; per sortir de la partitura en cal un altre.
try { history.pushState({ app: 1 }, ''); } catch { /* no permès */ }
addEventListener('popstate', () => { const d = document.querySelector('dialog[open]'); if (S.concert) Concert.bar(true); else if (d) d.close(); else if (S.study) Study.close(); else if (Arch.isOpen()) Arch.close(); else if (S.ses) { cropping() ? $('cropNo').click() : T.tool ? choose(null) : document.body.classList.contains('quiet') ? R.bar(true) : leave(); } else if (Arch.archived(prodNow())) Arch.openArchive(); else if (lib.filter) { lib.filter = null; renderLibrary(); } try { history.pushState({ app: 1 }, ''); } catch { /* no permès */ } });

/* ---------- Sessions compartides ---------- */
// Crear una producció: només el nom, i després el cap hi afegeix les partitures que vol. Cada partitura compartida és una sessió:
// el PDF i la capa compartida en són la referència, que es conserva d'un dia per l'altre i va acumulant el que el cap hi afegeix.
let making = null;
async function create(score = null, prod = null) {
  const sec = score?.sec || prod?.sec || S.sec; making = { score, prod, sec }; $('newName').value = prod?.name || ''; $('newShared').checked = true; $('newBy').value = (await store.get('name')) || '';
  const n = !score ? 0 : S.ses && S.score === score ? R.ownMarks().length : ((await store.get(keys(score).ownKey)) || []).filter((a) => !a.src).length;
  $('newMineRow').hidden = !n; $('newMine').checked = true; $('newMineText').textContent = n === 1 ? 'Comparteix també la meva anotació' : `Comparteix també les meves ${n} anotacions`;
  newUi(); $('newDlg').showModal();
}
S.newProd = create;
const newUi = () => { const on = $('newShared').checked; $('newMore').hidden = !on; $('newSec').textContent = 'Secció: ' + (making.sec ? secLong(making.sec) : 'tria-la');
  $('newNote').textContent = !on ? 'Només serà en aquest dispositiu.' : making.score || making.prod ? 'Seràs el cap: tothom rebrà les teves anotacions.' : 'Seràs el cap. Un cop creada, hi afegeixes els PDF.'; };
$('newShared').onchange = newUi;
$('newSec').onclick = async () => { const a = await pickSection(making.sec); if (a) { making.sec = a; newUi(); } };
$('newForm').onsubmit = async (e) => {
  e.preventDefault(); const { score, prod } = making, on = $('newShared').checked, name = ($('newName').value.trim() || score?.title || 'Producció nova').slice(0, 60), by = $('newBy').value.trim(), marks = !$('newMineRow').hidden && $('newMine').checked;
  if (on && !making.sec) { const a = await pickSection(); if (!a) return; making.sec = a; newUi(); }
  $('newDlg').close(); const id = prod?.id || uid(), sec = making.sec; if (by) { store.set('name', by); $('who').value = by; }
  if (!on) { lib.prods.unshift({ id, name, t: Date.now() }); if (score) score.prod = id; await saveScore(); return S.ses ? status() : openProd({ id }); }
  if (!S.sec) { setMySec(sec); renderRooms(); }
  const p = await keepProd({ id, name, sec, by, lead: true, pin: rand(8) });
  if (score) { score.prod = p.id; await saveScore(); await shareOne(score, p, marks); } else { await openProd(p); if (prod) S.publish(); if (window.CapAndroid && !S.tr?.cloudUp) (await import('./android.js')).invite(true); }
};
// Comparteix una partitura des del lector o des de les opcions, i l'obre.
async function shareOne(s, p, marks) {
  if (!(S.tr || await online) || offline()) { if (!S.ses) renderLibrary(); return toast('Ara no hi ha connexió. Es compartirà sola quan n\'hi hagi.'); }
  try {
    const on = await busy('Compartint la partitura…', async () => { // si es feia des del lector, es continua llegint i escrivint; si mentrestant se'n surt, es comparteix igual
      const here = S.ses && S.score === s, buf = here ? S.bytes : await store.get('pdf:' + s.hash), saved = await publish(s, p, buf); if (here ? S.score !== s : S.ses) return false;
      if (here) s.page = S.page; await start(s, buf, here ? S.pdf : null, saved); return true;
    });
    if (!on) return S.ses ? null : renderLibrary();
    if (marks) R.sendMine();
    if (window.CapAndroid && !S.tr?.cloudUp) invite(); else openMenu();
  } catch (e) { fail(e, 'No s\'ha pogut compartir la partitura.'); }
}
const going = new Set(); // les que s'estan compartint ara
async function publish(s, p, buf) { going.add(s); try { return await share(s, p, buf); } finally { going.delete(s); } }
async function share(s, p, buf) {
  const tr = S.tr, gc = tr.groups && await codeFor(p);
  let code; do code = rand(5); while (await limit(tr.getSession(code), 15000));
  const info = { v: 1, prod: p.id, name: p.name, title: s.title, sec: p.sec, by: p.by || '', hash: s.hash, pdf: null, pages: s.pages, page: s.page || 1, t: Date.now(), ...(p.closed && { closed: true }), ...(gc && { group: groupOf(gc) }) };
  await limit(tr.createSession(code, info, p.pin), 20000);
  info.pdf = await limit(tr.putPdf(code, s.hash, new Blob([buf], { type: 'application/pdf' })), 180000);
  await limit(tr.patchSession(code, { pdf: info.pdf }), 20000);
  const saved = { info, my: { role: 'cap', pin: p.pin, name: p.by || '' } };
  await store.set('info:' + code, saved); s.code = code; s.sec = p.sec; await saveScore(); return saved;
}
// Les partitures que el cap ha posat en una producció i encara no s'han pogut compartir. Retorna quantes en queden.
let sending = null, retry;
S.publish = () => sending ? sending.then(S.publish) : sending = (async () => { // si ja n'hi ha una tanda en marxa, després es miren les que s'hi han afegit
  clearTimeout(retry); if (S.concert) return 0;
  const todo = () => lib.scores.filter((s) => !s.code && !s.layer && s !== S.score && !going.has(s) && lib.prods.some((p) => p.id === s.prod && p.lead && !p.rot)), first = todo(); if (!first.length) return 0;
  if (offline()) return first.length;
  try { for (let s, n = first.length; (s = todo()[0]) && n-- > 0;) { const buf = await store.get('pdf:' + s.hash); await publish(s, lib.prods.find((p) => p.id === s.prod), buf); if (!S.ses) renderLibrary(); } } catch (e) { console.warn('compartir', e); }
  const left = todo().length; if (left) retry = setTimeout(S.publish, 15000); return left;
})().finally(() => { sending = null; });
S.patchAll = async (list, d) => { const tr = S.tr; if (list.length && offline()) throw new Error('sense connexió');
  for (const s of list) { const i = await store.get('info:' + s.code); if (tr.catchUp && i?.my.pin) await limit(tr.claim(s.code, i.my.pin), 12000); await limit(tr.patchSession(s.code, d), 12000); if (i) { Object.assign(i.info, d); await store.set('info:' + s.code, i); } } };
// Un PDF del dispositiu, com a partitura pròpia per a l'assaig.
const ownPdf = () => new Promise((ok) => { const i = $('pdfJoin'); i.value = ''; i.onchange = () => ok(i.files[0] || null); i.oncancel = () => ok(null); i.click(); });
async function enter(raw, { mine, change, askName } = {}) {
  const [code, pin] = raw.toUpperCase().replace(/\s/g, '').split('-');
  if (!/^[A-Z0-9]{5}$/.test(code)) return toast('El codi d\'una producció té 8 lletres o números.');
  const saved = await store.get('info:' + code); let name = $('who').value.trim();
  if (askName && !name && !(await store.get('asked'))) { store.set('asked', true); name = (await ask('El teu nom, perquè el cap sàpiga qui hi ha (opcional)'))?.slice(0, 30) || ''; $('who').value = name; }
  store.set('name', name);
  try {
    await busy('Obrint la partitura…', async (alive) => {
      const tr = S.tr || await Promise.race([online, nap(12000)]); let info = null, shut = false, down = !tr || offline();
      if (tr && !offline()) try { info = await limit(tr.getSession(code), 15000); } catch (e) { down = true; if (e?.code === 'permission-denied') { shut = true; if (pin && await limit(tr.claim(code, pin), 15000).catch(() => false)) { info = await limit(tr.getSession(code), 15000); down = shut = false; } } }
      if (!info) {
        if (!saved || (!down && !local && !tr.near)) return toast(shut ? 'Aquesta producció té una invitació nova. Demana-la al cap.' : down ? 'No hi ha connexió i aquesta partitura no és al dispositiu.' : local ? 'En aquesta wifi no hi ha cap partitura amb aquest codi. L\'aparell del cap ha de tenir l\'app oberta i heu de ser a la mateixa wifi.' : 'No hi ha cap partitura amb aquest codi. Si l\'han compartida amb l\'app d\'Android, s\'hi entra des de l\'app.');
        info = saved.info; down = true;
      }
      const my = { ...(saved?.my || { role: 'music' }), name: name || saved?.my?.name || '' }, held = lib.prods.find((p) => p.id === prodOf({ ...info, code })), key = pin || (my.role === 'cap' && (my.pin || info.pin)) || (held?.lead && held.pin);
      if (key && !down) {
        if (await limit(tr.claim(code, key), 15000)) Object.assign(my, { role: 'cap', pin: key });
        else if (pin) return toast('La clau de cap de secció no és correcta.'); else my.role = 'music';
      } else if (pin && my.role !== 'cap') return toast('Cal connexió per entrar com a cap de secció.');
      const was = lib.scores.find((s) => s.code === code), known = !change && was;
      if (!known && !change && S.sec && info.sec && S.sec !== info.sec) {
        $('busy').hidden = true;
        if (await pickOne(`Aquesta producció és de ${secName(info.sec)}`, `La teva secció és ${secLong(S.sec)}. Comprova que sigui la bona.`, ['Entra-hi igualment', 'Torna enrere']) !== 0) return;
        $('busy').hidden = false;
      }
      if (!S.sec && info.sec) { setMySec(info.sec); renderRooms(); }
      // Amb quina partitura: la pròpia, que conserva les anotacions de casa, o la de referència, només amb les del cap.
      const layer = 'ref-' + code, own = lib.scores.filter((s) => (!s.code || s === was) && !s.layer), same = own.filter((s) => s.hash === info.hash);
      let score = known || mine || (my.role === 'cap' && same[0]) || null, ref = false;
      if (!score && my.role !== 'cap') {
        const like = [...same, ...own.filter((s) => s.pages === info.pages && !same.includes(s))].slice(0, 4), REF = 'La de referència, només amb les anotacions ' + (info.by ? 'de ' + info.by : 'del cap');
        const opts = [...like.map((s) => ['La meva: ' + s.title, s]), [REF, 'ref'], ['La meva, d\'un PDF del dispositiu…', 'pdf']];
        $('busy').hidden = true;
        const i = await pickOne('Amb quina partitura vols tocar?', `${info.title}. Amb la teva conserves les anotacions que hi tinguis. Ho podràs canviar des del menú.`, opts.map(([t]) => t));
        if (i < 0) return; score = opts[i][1];
        if (score === 'pdf') { const f = await ownPdf(); if (!f) return; score = (await addScore(await f.arrayBuffer(), f.name.replace(/\.pdf$/i, ''))).score; }
        if (score === 'ref') { ref = true; score = lib.scores.find((s) => s.layer === layer) || null; }
        $('busy').hidden = false;
      }
      let buf = await store.get('pdf:' + (score?.hash || info.hash));
      if (!buf) { if (down || !info.pdf) return toast(down ? 'Cal connexió per baixar la partitura.' : 'La partitura encara s\'està pujant. Torna-ho a provar d\'aquí a un moment.'); buf = await tr.getPdf(code, info.pdf); }
      if (!alive()) return;
      if (was && was !== score) was.code = null;
      const next = { info, my }; await store.set('info:' + code, next);
      const gc = !(down && lib.prods.some((p) => p.id === prodOf({ ...info, code }) && p.gc)) && codeOf(info.group); if (gc) await addCode(gc);
      const prod = await keepProd({ ...(gc && { gc }), id: prodOf({ ...info, code }), name: roomName(info), sec: info.sec, by: info.by, ...(my.role === 'cap' && { lead: true, pin: my.pin }) }); if (lib.filter) lib.filter = prod.id;
      if (score) {
        if (info.sec) score.sec = info.sec;
        score.prod = prod.id; await link(score, code); await start(score, buf, null, next);
        if (score.pages !== info.pages) toast(`El teu PDF té ${score.pages} pàgines i el del cap, ${info.pages}: les marques poden no coincidir.`);
      } else { const r = await addScore(buf, info.title, { code, prod: prod.id, ...(ref && { layer }), ...(info.sec && { sec: info.sec }) }); await start(r.score, buf, r.doc, next); }
    }, true);
  } catch (e) { fail(e, 'No s\'ha pogut obrir la partitura.'); }
}

/* ---------- Barra i menú ---------- */
function mode(priv) {
  const lead = S.ses.leader; S.private = lead && priv;
  $('mode').hidden = !lead; $('mode').setAttribute('aria-checked', !S.private); $('mode').title = $('mode').lastElementChild.textContent = S.private ? 'Privat' : 'Compartint';
  $('mode').setAttribute('aria-label', S.private ? 'Mode privat: les anotacions no es comparteixen' : 'Les anotacions es comparteixen amb la secció');
  $('reader').classList.toggle('private', S.private);
}
$('mode').onclick = () => mode(!S.private);
// NORMA: tocar és el primer. El que passa sol (talls, reconnexions, canvis de qui passa la pàgina) només s'escriu a la barra,
// mai en un avís ni en un diàleg sobre la partitura, i no la mou.
let said = '', sayT;
function say(text) { said = text; clearTimeout(sayT); sayT = setTimeout(() => { said = ''; status(); }, 6000); status(); }
function status() {
  const s = S.ses; if (!s) return; const unread = !s.read && 'No es poden llegir les anotacions';
  $('tow').hidden = !s.code; $('tow').setAttribute('aria-pressed', S.tow || !!s.fan);
  $('mDisk').hidden = !unsaved; $('mDisk').textContent = $('diskNote').textContent;
  const bad = unread || unsaved, put = (state, word, text) => { $('status').className = state; $('status').replaceChildren(...(word ? [el('b', { textContent: word })] : []), ...(text ? [el('span', { textContent: text })] : [])); $('reader').classList.toggle('cut', state === 'off'); };
  if (!s.code) return put(bad ? 'bad' : '', '', bad || said || S.score.sec || '');
  // Tres estats, i «connectat» només quan s'ha comprovat (session.js, link).
  const n = new Set(s.outbox.map((o) => o.id)).size, link = s.hold ? 'off' : s.link, own = s.dropped || s.failed || !s.online, sec = S.score.sec || '';
  const word = { on: 'CONNECTAT', wait: 'CONNECTANT' }[link] || 'DESCONNECTAT', many = n ? `${n} per enviar` : '';
  const text = s.problem && n ? 'No s\'envia' : s.hold ? 'Esperant el cap' : link === 'off' ? many || (own ? 'Sense connexió' : 'No arriba res del cap') : link === 'alone' ? 'El cap no hi és' : link === 'wait' ? many : said || (n ? 'Enviant…' : S.tow ? { here: `${tag(s.mate)} et passa la pàgina`, taken: `${tag(s.mate)} ja té company`, away: `${tag(s.mate)} no hi és` }[s.near || 'away'] : s.fan ? `Passes la pàgina a ${tag(s.fan)}` : sec);
  put(link, word, bad || text);
  $('mNet').textContent = s.banned ? 'Aquesta producció té una invitació nova i aquest dispositiu no la té. Tot el que ja tens continua aquí i ho pots fer servir; per rebre marques noves, demana-la al cap.' : (s.problem && n && s.problem) || (s.hold ? 'Aquest servidor encara no té la partitura. S\'hi posarà quan entri el cap; mentrestant tot el que tens continua aquí.' : link !== 'off' ? '' : own ? 'Sense connexió. Pots continuar tocant i anotant: tot s\'enviarà sol quan torni.' : 'Tu tens connexió, però fa estona que no arriba res del dispositiu del cap. Pots continuar tocant i anotant: les seves marques arribaran soles quan torni.');
}
S.say = say; S.onDemoted = () => { mode(false); layersUi(); peers(); status(); say('Ara el cap és un altre'); };
// Els músics sense nom surten amb dues lletres del seu dispositiu, les mateixes a tot arreu, per poder-los distingir.
const mark = (id) => { let h = 7; for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0; return 'ABCDEFGHJKLMNPQRSTUVWXYZ'[h % 24] + (h % 8 + 2); };
const tag = (p) => p.name || (p.role === 'cap' ? capOf(S.score.sec).replace(/^./, (c) => c.toUpperCase()) : p.id ? 'Músic ' + mark(p.id) : 'Músic');
function peers() {
  const s = S.ses; if (!s) return;
  const list = s.peers.length ? s.peers : [{ me: true, name: s.my.name, role: s.my.role }];
  $('peers').replaceChildren(...list.map((p) => {
    const pair = s.code && !p.me && (p.id === s.mate?.id || p.id === s.fan?.id);
    return el('li', { textContent: [tag(p) + (p.role === 'cap' && p.name ? ` (${capOf(S.score.sec)})` : ''), p.me && 'tu', pair && 'company de faristol'].filter(Boolean).join(' · ') });
  }));
  if (s.code && s.online && !s.leader && !list.some((p) => p.role === 'cap')) $('peers').append(el('li', { className: 'note', textContent: 'El cap encara no hi és. Quan entri, rebràs les seves marques en directe.' }));
  turnUi(); status();
}

/* ---------- Companys de faristol ---------- */
// Ho engega el dispositiu que vol que li passin la pàgina: a qui la passa no li canvia res, i qualsevol dels dos ho pot deixar amb un toc.
function setMate(p) {
  const s = S.ses, m = p && { id: p.id, name: p.name || '', role: p.role || '', at: Date.now() };
  S.tow = !!m; store.set('mate', m); s.setMate(m); say(m ? `${tag(m)} et passa la pàgina` : 'Passes tu la pàgina'); R.chips(); peers();
}
async function pickMate() {
  const s = S.ses, me = s.tr?.me, free = s.peers.filter((p) => !p.me && p.id && p.id !== me && !(p.tow?.fan && p.tow.fan !== me) && !(p.tow?.to && p.tow.to !== me));
  if (!free.length) return say(s.peers.some((p) => !p.me) ? 'Tothom ja té company' : 'El teu company encara no hi és');
  const self = s.peers.find((p) => p.me), n = await pickOne('Qui et passa la pàgina?', `Tria el teu company de faristol. Quan passi la pàgina, amb el pedal o amb el dit, també passarà aquí.${self ? ` En aquest dispositiu ets «${tag(self)}».` : ''}`, [...free.map(tag), 'Cancel·la']);
  if (n >= 0 && n < free.length && S.ses === s) setMate(free[n]);
}
const mateTap = () => { const s = S.ses; if (S.tow) setMate(null); else if (s.fan) { s.dropFan(); say('Ja no tens company de faristol'); peers(); } else return pickMate(); };
function turnUi() {
  const s = S.ses; if (!s.code) return;
  $('mMate').textContent = S.tow ? `Deixa de seguir ${tag(s.mate)}` : s.fan ? `Deixa de passar la pàgina a ${tag(s.fan)}` : 'Tria qui et passa la pàgina';
}
$('mMate').onclick = () => { $('menu').close(); mateTap(); };
$('tow').onclick = mateTap;
$('news').onclick = () => { S.news = !S.news; R.chips(); };

/* ---------- Secció ---------- */
function mySec() { $('mySec').textContent = S.sec || 'Secció'; $('mySec').title = 'La teva secció: ' + secLong(S.sec); }
function setMySec(a) { S.sec = a; store.set('sec', a); mySec(); for (const s of lib.scores) if (!s.code) s.sec ??= a; saveScore(); }
$('mySec').onclick = async () => { const a = await pickSection(S.sec); if (a) { setMySec(a); renderLibrary(); renderRooms(); } };
$('secFirst').onclick = () => $('mySec').click();
$('mSec').onclick = async () => {
  $('menu').close(); const s = S.ses, a = await pickSection(S.score.sec); if (!a) return;
  try { if (s.code) { await limit(s.tr.patchSession(s.code, { sec: a }), 12000); s.info.sec = a; s.saveInfo(); } S.score.sec = a; await saveScore(); status(); } catch (e) { fail(e, 'No s\'ha pogut canviar la secció.'); }
};
function layersUi() { $('showMine').checked = S.show.mine; $('showShared').checked = S.show.shared; $('showShared').parentElement.hidden = !S.ses.code; $('showShared').nextElementSibling.textContent = S.ses.leader ? 'Les compartides' : 'Les del ' + capOf(S.score.sec); $('showMine').nextElementSibling.textContent = S.ses.leader ? 'Les privades' : 'Les meves anotacions'; $('eye').classList.toggle('off', !S.show.mine || !S.show.shared); }
function toggleLayers() { const v = !(S.show.mine || S.show.shared); S.show.mine = S.show.shared = v; layersUi(); R.paint(); R.chips(); }
function openMenu() {
  const s = S.ses, on = !!s.code; $('mTitle').textContent = (S.score.sec ? S.score.sec + ' · ' : '') + S.score.title; $('mShare').hidden = on; $('mSes').hidden = !on;
  const n = s.study.size; $('mStudy').textContent = n ? `Estudi: ${n === 1 ? '1 passatge' : n + ' passatges'}` : 'Estudi';
  $('mSec').hidden = on && !s.leader; $('mSec').textContent = 'Secció: ' + secLong(S.score.sec);
  if (on) {
    const own = s.leader ? R.ownMarks().length : 0, wait = s.pending().length;
    $('sendMine').hidden = !own; $('sendMine').textContent = `Envia les privades a tothom (${own})`; $('acceptAll').hidden = !wait; $('acceptAll').textContent = `Accepta totes les marques del cap (${wait})`;
    $('change').hidden = s.leader; $('mKind').hidden = s.leader; $('mKind').textContent = S.score.layer ? 'Toques amb la partitura de referència.' : 'Toques amb la teva partitura.';
    $('invite').hidden = !(window.CapAndroid || S.tr?.groups); $('copyLink').hidden = !$('invite').hidden;
    $('mCode').textContent = s.code; $('mPin').hidden = !s.leader; $('recover').hidden = s.leader;
    $('mPin').textContent = s.leader ? `Per continuar com a cap en un altre dispositiu, entra amb ${s.code}-${s.my.pin || s.info.pin}.` : '';
    const n = s.refused.length; $('recover').disabled = !n; $('recover').textContent = n ? `Recupera les descartades (${n})` : 'Cap anotació descartada'; peers();
  }
  $('menu').showModal();
}
$('sendMine').onclick = () => { $('menu').close(); R.sendMine(); };
$('acceptAll').onclick = () => { $('menu').close(); R.acceptAll(); };
$('mEye').onclick = () => { $('menu').close(); layersUi(); $('eyeDlg').showModal(); };
$('recover').onclick = () => { const s = S.ses; s.decide(s.refused, null); $('menu').close(); R.paint(); R.chips(); };
$('menuBtn').onclick = openMenu; $('back').onclick = leave; $('share').onclick = async () => {
  $('menu').close(); const s = S.score, list = Arch.active().filter((p) => p.lead); if (!list.length) return create(s);
  const i = await pickOne('A quina producció?', '', [...list.map((p) => p.name), 'Una de nova…']); if (i < 0) return; if (i === list.length) return create(s);
  const n = R.ownMarks().length, m = n ? await pickOne('Les teves anotacions', 'Ja n\'has fet en aquesta partitura.', [n === 1 ? 'Comparteix-la també' : `Comparteix també les ${n}`, 'Deixa-les privades']) : 1; if (m < 0) return;
  s.prod = list[i].id; await saveScore(); shareOne(s, list[i], m === 0);
};
$('mStudy').onclick = () => { $('menu').close(); Study.open(Study.HERE); };
$('mExport').onclick = () => { $('menu').close(); openExport(S.score); };
$('pedal').onclick = () => { $('menu').close(); openPedal(); };
$('undo').onclick = R.undo; $('redo').onclick = R.redo;
$('penBtn').onclick = R.quick;
$('swap').onclick = swapEraser;
$('eye').onclick = () => { layersUi(); $('eyeDlg').showModal(); };
for (const [id, k] of [['showMine', 'mine'], ['showShared', 'shared']]) $(id).onchange = (e) => { S.show[k] = e.target.checked; layersUi(); R.paint(); R.chips(); };
$('pageNo').onclick = () => { $('pageGrid').replaceChildren(...Array.from({ length: S.pdf.numPages }, (_, i) => { const b = el('button', { textContent: i + 1, onclick: () => { $('pageDlg').close(); R.go(i + 1); } }); if (i + 1 === S.page) b.setAttribute('aria-current', 'page'); return b; })); $('pageDlg').showModal(); };
$('copyLink').onclick = () => sendLink($('copyLink'), 'Cap de secció', S.score.title, LINK + '#s-' + S.ses.code.toLowerCase());

let joining = null; // la partitura oberta que es farà servir, si n'hi ha
$('joinOpen').onclick = () => { joining = null; $('joinTitle').textContent = 'Entra amb un codi'; $('joinList').hidden = true; $('joinDlg').showModal(); };
$('joinThis').onclick = () => { joining = S.score; $('joinTitle').textContent = 'Per a quina partitura?'; $('menu').close(); $('joinList').hidden = false; $('joinDlg').showModal(); watchRooms(); };
$('joinDlg').addEventListener('close', () => setTimeout(watchRooms));
$('joinForm').onsubmit = () => { const v = $('code').value, p = prodCode(v); $('code').value = ''; if (p) { const name = $('who').value.trim(); if (name) store.set('name', name); joinProd(p); } else enter(v, { mine: joining }); };
$('newOpen').onclick = () => create();
$('change').onclick = () => { $('menu').close(); enter(S.ses.code, { change: true }); };
$('invite').onclick = () => { $('menu').close(); invite(lib.prods.find((p) => p.id === S.score.prod)); };
$('demo').onclick = async () => { const r = await addScore(await demoPdf(), 'Partitura de prova'); S.open(r.score); };
$('pdfNew').onchange = (e) => { const f = [...e.target.files]; e.target.value = ''; if (f.length) importFiles(f); };
addEventListener('online', () => { status(); S.publish(); }); addEventListener('offline', status);
// Després de tocar un botó, el focus torna a la partitura perquè el pedal no el torni a prémer.
addEventListener('click', (e) => { if (S.ses && e.detail && e.target.closest('button') && !document.querySelector('dialog[open]')) $('stage').focus({ preventScroll: true }); });
// Amb una altra app al davant, el sistema atura aquesta. Si queden indicacions del cap per enviar, es demana al navegador que les enviï quan hi hagi connexió (sw.js).
// Cal un navegador amb «background sync»: Chrome d'Android, sí; Safari, no. Si no n'hi ha, s'envien en tornar a l'app.
let askedT = 0; function later() {
  if (!S.ses?.leader || !S.ses.outbox.length || (navigator.onLine && document.visibilityState === 'visible') || Date.now() - askedT < 1000) return; askedT = Date.now();
  navigator.serviceWorker?.ready.then((r) => r.sync?.register('indicacions')).catch(() => {});
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { askedT = 0; later(); } }); addEventListener('offline', () => setTimeout(later, 50));
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.ses?.code) { if (S.ses.fresh) S.ses.reload(); S.ses.flush(); } });
boot().catch((e) => { console.error(e); window.__rescue?.(e); $('net').textContent = 'L\'app no ha arrencat bé. Tanca-la del tot i torna-la a obrir.'; });

/* ---------- Versió nova, menú de l'app i «Quant a» ---------- */
// La versió nova es baixa sencera de fons i no s'hi passa mai mentre s'està tocant: només en engegar l'app a la biblioteca, o si es demana.
let fresh = null;
async function updates() {
  if (inClaude || !('serviceWorker' in navigator) || !(location.protocol === 'https:' || location.hostname === 'localhost')) return;
  const reg = await navigator.serviceWorker.register('sw.js'), ready = (w) => { if (!navigator.serviceWorker.controller) return; fresh = () => { navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true }); w.postMessage('ara'); }; $('update').hidden = false; };
  if (reg.waiting) { ready(reg.waiting); if (fresh && performance.now() < 8000 && !S.ses && !S.concert && !S.study && !document.querySelector('dialog[open]') && !await store.peek('open')) fresh(); }
  reg.addEventListener('updatefound', () => { const w = reg.installing; w?.addEventListener('statechange', () => { if (w.state === 'installed') ready(w); }); });
}
$('update').onclick = () => fresh ? fresh() : newApk && (location.href = site + 'descarrega/');
// L'app d'Android no s'actualitza sola: mira si a la web n'hi ha una de més nova i ho diu a la biblioteca, mai damunt de la partitura.
let newApk = false, askedApk = 0;
async function apkNews() {
  if (!local || !window.CapAndroid || newApk || fresh || !navigator.onLine || document.visibilityState !== 'visible' || Date.now() - askedApk < 6 * 36e5) return; askedApk = Date.now();
  try {
    const r = await fetch(site + 'js/config.js', { cache: 'no-cache', signal: AbortSignal.timeout(10000) }), there = r.ok && /VERSION = '([\d.]+)'/.exec(await r.text())?.[1]; if (!there) return;
    const [a, b] = [there, VERSION].map((v) => [0, 1, 2].reduce((n, i) => n * 1000 + (+v.split('.')[i] || 0), 0)); if (a <= b || fresh) return;
    newApk = true; $('update').textContent = 'Hi ha una versió nova: baixa-la'; $('update').hidden = false;
  } catch { askedApk = 0; }
}
document.addEventListener('visibilitychange', apkNews);
$('appMenu').onclick = () => $('appDlg').showModal();
$('aPedal').onclick = () => { $('appDlg').close(); openPedal(); };
$('aboutVersion').textContent = 'Versió ' + VERSION;
for (const id of ['aAbout', 'mAbout']) $(id).onclick = () => { $(id).closest('dialog').close(); $('aboutDlg').showModal(); };
for (const id of ['aFeedback', 'mFeedback']) $(id).href = `mailto:jordigallensimo@gmail.com?subject=${encodeURIComponent('Cap de secció ' + VERSION)}`;
// Al Safari, el que es desa en una pestanya es pot esborrar al cap de set dies sense obrir-la. A la pantalla d'inici, no.
$('keepNote').hidden = inClaude || local || navigator.standalone !== false;
// Un enllaç s'obre al navegador. Qui té l'app instal·lada a part hi ha d'escriure el codi: aquí se li diu.
function linkNote() {
  if (!S.linked) return; const how = `obre-la, toca «Tinc un codi» i escriu-hi ${nice(S.linked)}.`;
  if (navigator.standalone === false) $('keepNote').textContent = `Si ja tens l'app a la pantalla d'inici, ${how} Si no, toca Compartir i «Afegeix a la pantalla d'inici».`;
  else if (!local && /Android/.test(navigator.userAgent) && !matchMedia('(display-mode: fullscreen),(display-mode: standalone)').matches) { $('keepNote').textContent = `Si tens l'app d'Android instal·lada, ${how} Si no, la pots fer servir aquí mateix.`; $('keepNote').hidden = false; }
}
updates().catch(() => {});
setTimeout(apkNews, 3000);
