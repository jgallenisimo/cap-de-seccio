// L'arxiu: una producció és activa o arxivada, i res més. Arxivar no toca cap partitura, cap anotació, cap codi ni cap clau: només canvia on es veu.
//
// L'estat de la secció el posa el cap i viatja amb cada partitura compartida: arch = {on, t: quan, by: qui, d: data de la producció, n: quantes partitures}. Mana el més recent.
//   p.arch  l'últim que se'n sap        p.todo  el cap l'ha canviat i encara no ho té tothom
//   p.own   el que un músic ha triat només per al seu dispositiu: {on, over}; deixa de valer quan el cap la torna a arxivar o a recuperar
//   p.rot   una recuperació amb invitació i clau noves que encara no s'ha acabat (si es talla, continua sola)
// Recuperar no fa cap còpia: són les mateixes partitures compartides, amb els mateixos identificadors, i cada indicació conserva qui la va escriure (by).
import * as store from './store.js';
import { $, S, el, toast, busy, pickOne, fail } from './ui.js';
import { lib, renderLibrary, saveScore as save, openProd } from './library.js';
import { prodOf, roomsOf, watchRooms } from './rooms.js';
import { addCode, dropCode, groupOf, rand } from './invite.js';
import { limit, Session } from './session.js';

export function archived(p) { return !p ? false : p.own && p.own.over === (p.arch?.t || 0) ? p.own.on : !!p.arch?.on; }
export const active = () => lib.prods.filter((p) => !archived(p));
// Les arxivades també han de saber si el cap les recupera, però n'hi ha prou de mirar-ne una sola partitura (firebase.js, rooms).
export const asleep = (gc) => lib.prods.some((p) => p.gc === gc && archived(p) && p.id !== lib.filter);
const pick = ({ on, t, by, d, n }) => ({ on: !!on, t, by: by || '', d: d || t, n: n || 0 });
const good = (a) => a && Number.isFinite(a.t) ? pick(a) : null;
const later = (a, b) => (a?.t || 0) > (b?.t || 0);
const mine = (id) => lib.scores.filter((s) => s.prod === id);

/* ---------- L'estat ---------- */
async function change(p, on) {
  if (p.shared && !p.lead) p.own = { on, over: p.arch?.t || 0 };
  else { p.arch = { on, t: Math.max(Date.now(), (p.arch?.t || 0) + 1), by: p.by || '', d: p.arch?.d || p.t, n: mine(p.id).length }; delete p.own; if (p.shared) p.todo = true; }
  await save(); settle();
}
function settle() { watchRooms(true); send(); }
export async function archive(p) {
  const note = (!p.shared ? 'Desapareixerà de la pantalla inicial.' : p.lead ? 'Desapareixerà de la pantalla inicial de tota la secció.' : 'Desapareixerà de la teva pantalla inicial, només en aquest dispositiu.') + ' No s\'esborra res, i la podràs recuperar quan vulguis des de l\'Arxiu.';
  if (await pickOne(`Arxivar «${p.name}»?`, note, ['Arxiva-la', 'Cancel·la']) !== 0) return;
  await change(p, true); lib.filter = null; renderLibrary();
  toast(p.todo && off() ? 'Producció arxivada. La secció ho sabrà quan hi hagi connexió.' : 'Producció arxivada.', 'Desfés', async () => { await change(p, false); openProd(p); });
}
const off = () => !S.tr || S.tr.reach === false;
export async function recover(p) {
  if (p.shared && p.lead) return choose(p);
  if (await pickOne(`Recuperar «${p.name}»?`, p.shared ? 'Tornarà a la pantalla inicial d\'aquest dispositiu. Per recuperar-la per a tota la secció, ho ha de fer el cap.' : 'Tornarà a la pantalla inicial, tal com era.', ['Recupera-la', 'Cancel·la']) !== 0) return;
  await change(p, false); back(p); toast('Producció recuperada.');
}
function back(p) { close(); openProd(p); }

// Les llistes de la secció porten l'estat. S'agafa el més recent; si aquí se'n sap un de més nou i som el cap, es torna a enviar.
const nudged = new Map();
export function syncArch(rows) {
  let hit = false;
  for (const p of lib.prods) {
    if (!p.shared || p.rot) continue; const list = rows.filter((r) => prodOf(r) === p.id); if (!list.length) continue;
    const top = list.reduce((a, r) => later(r.arch, a) ? good(r.arch) : a, null);
    if (later(top, p.arch)) { p.arch = top; delete p.todo; delete p.own; hit = true; }
    if (p.lead && p.arch && !p.todo && Date.now() - (nudged.get(p.id) || 0) > 60000 && list.some((r) => later(p.arch, r.arch))) { nudged.set(p.id, Date.now()); p.todo = true; hit = true; }
    const by = list.find((r) => r.by)?.by; if (by && !p.lead && by !== p.by) { p.by = by; hit = true; }
  }
  if (hit) { save(); if (!S.ses && !S.concert) { renderLibrary(); if (open) draw(); } send(); }
}
// Una producció que abans tenia partitures a la llista i ara cap: potser l'ha recuperada un altre cap amb una clau nova. Es comprova un sol cop.
const asked = new Set();
export function checkLeads(rows) {
  for (const p of lib.prods) { const s = p.lead && p.gc && !p.rot && !asked.has(p.id) && !rows.some((r) => r.gc === p.gc || prodOf(r) === p.id) && mine(p.id).find((x) => x.code); if (s && S.tr?.cloudUp) { asked.add(p.id); outdated(s.code); } }
}

/* ---------- Enviar-lo a la secció ---------- */
// El que hi ha a internet, si n'hi ha; si no, el que té l'Android de la secció.
const read = (code) => limit(S.tr.cloud && S.tr.cloudUp ? S.tr.cloud.getSession(code) : S.tr.getSession(code), 15000);
const know = async (code) => (await store.get('info:' + code)) || null;
// Totes les partitures compartides d'una producció: les d'aquest dispositiu i les que hi hagi posat un altre cap. Sempre en el mateix ordre.
async function codesOf(p) {
  let rows = roomsOf(p.id); if (p.gc && S.tr.cloudUp) rows = [...rows, ...await limit(S.tr.look(p.gc), 12000)];
  return [...new Set([...mine(p.id).map((s) => s.code), ...rows.filter((r) => prodOf(r) === p.id).map((r) => r.code)].filter(Boolean))].sort();
}
const keep = async (code, d, my) => { const i = await know(code); if (i) { Object.assign(i.info, d); if (my) Object.assign(i.my, my); await store.set('info:' + code, i); } };
let job = null, retry;
export const send = () => job ? job.then(send) : job = (async () => {
  clearTimeout(retry); const todo = lib.prods.filter((p) => p.lead && (p.todo || p.rot)); if (!todo.length || off() || S.concert) return;
  for (const p of todo) try { await (p.rot ? rekey(p) : spread(p)); } catch (e) { console.warn('arxiu', e); }
  if (lib.prods.some((p) => p.lead && (p.todo || p.rot))) retry = setTimeout(send, 20000);
})().finally(() => { job = null; });
async function spread(p) {
  const now = { ...p.arch };
  for (const code of await codesOf(p)) {
    await keep(code, { arch: now }); const there = await read(code); if (!there) continue; // encara no és enlloc: hi anirà amb la partitura
    if (later(there.arch, now)) { p.arch = good(there.arch); delete p.todo; await save(); if (!S.ses) renderLibrary(); return; } // un altre cap ho ha canviat després
    if (later(now, there.arch)) { const pin = (await know(code))?.my.pin || p.pin; if (S.tr.claim && pin && !await limit(S.tr.claim(code, pin), 12000)) return outdated(code); await limit(S.tr.patchSession(code, { arch: now }), 12000); }
  }
  if (p.arch.t === now.t && !(S.tr.groups && !S.tr.cloudUp)) { delete p.todo; await save(); if (open) draw(); }
}

/* ---------- Recuperar amb una altra plantilla o un altre cap ---------- */
// No hi ha comptes d'usuari: qui hi entra és qui té la invitació, i mana qui té la clau. Per això no es reactiva res d'abans: es fan de noves,
// i les regles de Firestore deixen fora les antigues. El que cadascú tenia al seu dispositiu hi continua, i les indicacions no es toquen.
function choose(p) {
  $('recTitle').textContent = `Recuperar «${p.name}»?`; $('recNew').checked = true; $('recBy').value = $('who').value.trim() || p.by || ''; const ui = () => { $('recByRow').hidden = !$('recNew').checked; }; ui();
  $('recNew').onchange = $('recSame').onchange = ui;
  $('recForm').onsubmit = async (e) => {
    e.preventDefault(); if (!$('recNew').checked) { $('recDlg').close(); await change(p, false); back(p); return toast(off() ? 'Producció recuperada. La secció ho sabrà quan hi hagi connexió.' : 'Producció recuperada per a tota la secció.'); }
    if (!S.tr?.cloudUp) return void ($('recNote').textContent = 'Per canviar la invitació i la clau cal internet.');
    $('recDlg').close(); const by = $('recBy').value.trim().slice(0, 30) || p.by || '';
    try {
      p.rot ??= { pin: rand(8), gc: rand(8), by, arch: { on: false, t: Math.max(Date.now(), (p.arch?.t || 0) + 1), by, d: p.arch?.d || p.t, n: mine(p.id).length } }; await save(); // abans de res es desa: si es talla a mitges, s'acaba amb la mateixa clau
      await busy('Recuperant la producció…', async () => { await (job || null); if (p.rot) await rekey(p); if (p.rot) throw { code: 'offline' }; });
      if (!p.lead) { draw(); return toast('Ara el cap d\'aquesta producció és un altre. La continues tenint a l\'Arxiu.'); }
      back(p); toast('Producció recuperada. Ara convida qui en forma part.');
    } catch (err) { retry = setTimeout(send, 15000); draw(); fail(err, 'La recuperació encara no s\'ha acabat i continuarà sola quan hi hagi connexió.'); }
  };
  $('recNote').textContent = ''; $('recDlg').showModal();
}
async function rekey(p) {
  if (!S.tr?.cloudUp) throw { code: 'offline' }; const { pin, gc, by, arch } = p.rot, group = groupOf(gc);
  const past = (i) => by === i.by ? i.past || [] : [...(i.past || []), { name: i.by || '', id: i.owner || '', t: arch.t }].slice(-20);
  for (const code of await codesOf(p)) {
    const saved = await know(code), old = saved?.my.pin || p.pin; let there = null, shut = false; try { there = await read(code); } catch (e) { if (e?.code !== 'permission-denied') throw e; shut = true; }
    const d = (i) => ({ arch, by, past: past(i), group, gate: true, drv: null, ir: Date.now() });
    if (!there && !shut) { if (saved) await keep(code, { ...d(saved.info) }, { pin, role: 'cap' }); continue; } // encara no era a internet: hi anirà ja amb la clau nova
    if (there?.group !== group) {
      if (!await limit(S.tr.cloud.claim(code, old), 12000)) return outdated(code);
      there ??= await read(code); const next = d(there); await limit(S.tr.rekey(code, { pin, group, patch: next }), 20000); there = { ...there, ...next };
    }
    const { rev, owner, ...info } = there; await keep(code, info, { pin, role: 'cap', name: by, was: old });
  }
  const gone = p.gc; Object.assign(p, { pin, gc, by, arch }); delete p.rot; delete p.todo; delete p.own; await save();
  await addCode(gc); if (gone) await dropCode(gone);
}

/* ---------- Aquest dispositiu ja no és el cap ---------- */
// Només es dona per cert si el servei diu que la clau ja no val. El que no s'havia enviat es queda com a anotació pròpia; res del dispositiu no s'esborra.
const looking = new Map();
export const outdated = (code) => { if (!looking.has(code)) looking.set(code, check(code).catch((e) => console.warn('clau', e)).finally(() => looking.delete(code))); return looking.get(code); };
async function check(code) {
  const pin = (await know(code))?.my.pin; if (!pin || !S.tr?.revoked) return false;
  for (let n = 0; !S.tr.cloudUp && n < 15; n++) await new Promise((r) => setTimeout(r, 2000)); // el servei acaba de tancar la partitura: es comprova quan se sap segur que hi ha internet
  if (!S.tr.cloudUp || !await S.tr.revoked(code, pin)) return false;
  const s = lib.scores.find((x) => x.code === code), p = lib.prods.find((x) => x.id === s?.prod), list = p ? mine(p.id).filter((x) => x.code) : [s].filter(Boolean);
  if (p) { p.lead = false; for (const k of ['pin', 'todo', 'rot']) delete p[k]; await save(); }
  for (const x of list) {
    if (S.ses?.code === x.code) { await S.ses.demote(); S.onDemoted?.(); continue; }
    const i = await know(x.code); if (i?.my.role !== 'cap') continue;
    const ses = new Session(null, x.code, i.info, i.my); ses.quiet = true; await ses.loadPersonal(x); await ses.open(); await ses.demote(); ses.close();
  }
  if (!S.ses && !S.concert) renderLibrary(); return true;
}

/* ---------- Pantalla ---------- */
let open = false;
const plain = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const when = (p) => new Date(p.arch?.d || p.t || Date.now()), day = (t) => new Date(t).toLocaleDateString('ca', { day: 'numeric', month: 'long', year: 'numeric' });
export function info(p) {
  const list = mine(p.id), n = Math.max(list.length, p.arch?.n || 0);
  return [when(p).toLocaleDateString('ca', { month: 'long', year: 'numeric' }), p.sec || list.find((s) => s.sec)?.sec, n === 1 ? '1 partitura' : n + ' partitures', p.by && 'cap: ' + p.by].filter(Boolean).join(' · ');
}
export const noteOf = (p) => p.rot ? 'S\'està recuperant: s\'acabarà sola quan hi hagi connexió.' : `Arxivada${p.arch?.on ? ' el ' + day(p.arch.t) : ''} · ${info(p)}. Pots obrir-ne les partitures amb totes les anotacions.${p.todo ? ' La secció ho sabrà quan hi hagi connexió.' : ''}`;
function draw() {
  const q = plain($('archFind').value.trim()), all = lib.prods.filter(archived), list = all.filter((p) => plain(p.name).includes(q)).sort((a, b) => when(b) - when(a)), out = []; let year;
  for (const p of list) {
    const y = when(p).getFullYear(); if (y !== year) out.push(el('h2', { textContent: year = y }));
    out.push(el('div', { className: 'arow' }, el('button', { className: 'room', onclick: () => { close(); openProd(p).then(() => p.gc && watchRooms(true)); } }, el('span', {}, el('b', { textContent: p.name }), el('small', { textContent: p.rot ? noteOf(p) : info(p) })), el('i', { textContent: 'Obre' })), el('button', { className: 'btn line', textContent: 'Recupera', ariaLabel: 'Recupera ' + p.name, onclick: () => recover(p) })));
  }
  $('archFind').hidden = !all.length; $('archNote').textContent = !all.length ? 'Encara no hi ha cap producció arxivada. Per arxivar-ne una, obre-la i toca «Opcions».' : !list.length ? 'No n\'hi ha cap amb aquest nom.' : ''; $('archNote').hidden = !$('archNote').textContent;
  $('archList').replaceChildren(...out);
}
export function openArchive() { open = true; if (archived(lib.prods.find((p) => p.id === lib.filter))) { lib.filter = null; renderLibrary(); } $('archFind').value = ''; draw(); $('arch').hidden = false; $('archBody').scrollTop = 0; }
export function close() { open = false; $('arch').hidden = true; }
export const isOpen = () => open;
export function tellHome() { const n = lib.prods.filter(archived).length; $('archOpen').textContent = n ? `Arxiu (${n})` : 'Arxiu'; if (open) draw(); }
$('archOpen').onclick = openArchive; $('archBack').onclick = close; $('archFind').oninput = draw; $('prodBack').onclick = () => { const p = lib.prods.find((x) => x.id === lib.filter); if (p) recover(p); };
