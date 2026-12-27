// Les produccions de la teva secció, a la biblioteca: es refresquen soles mentre no hi ha cap partitura oberta.
// Una producció és un conjunt de partitures compartides (sessions) amb el mateix `prod`; les d'abans, sense `prod`, en són una cadascuna.
import { $, S, el } from './ui.js';
import { lib, syncNames } from './library.js';
import { local } from './config.js';
import { secName } from './sections.js';
import { archived, checkLeads, syncArch, tellHome } from './archive.js';

let list = [], ready = false, every = false, stop = null, go = {};
export const prodOf = (r) => r.prod || r.code;
export const roomName = (r) => r.name || r.title || 'Producció';
const mineOf = (code) => lib.scores.find((s) => s.code === code);
const many = (n) => n === 1 ? '1 partitura' : n + ' partitures';

function button(title, small, act, on, fn) { return el('button', { className: 'room' + (on ? ' on' : ''), onclick: fn }, el('span', {}, el('b', { textContent: title }), el('small', { textContent: small.filter(Boolean).join(' · ') })), el('i', { textContent: act })); }
const live = (l) => { const n = l.reduce((a, r) => a + (r.n || 0), 0); return l.some((r) => r.lead) ? 'el cap ja hi és' : n ? (n === 1 ? '1 músic connectat' : `${n} músics connectats`) : ''; };

// Les que ja tens i les que es veuen ara a la secció, juntes.
function prods() {
  const m = new Map(lib.prods.filter((p) => p.shared).map((p) => [p.id, { ...p, own: true, list: [] }]));
  for (const r of list) { const id = prodOf(r), p = m.get(id) || { id, name: roomName(r), sec: r.sec, by: r.by, list: [] }; p.gc ||= r.gc; p.list.push(r); m.set(id, p); }
  return [...m.values()].filter((p) => p.own ? !archived(lib.prods.find((x) => x.id === p.id)) : !p.list.some((r) => r.arch?.on));
}
// Partitures d'una producció que encara no són en aquest dispositiu.
export const missing = (id) => list.filter((r) => prodOf(r) === id && !mineOf(r.code)).sort((a, b) => (a.t || 0) - (b.t || 0));
export const roomsOf = (id) => list.filter((r) => prodOf(r) === id);
const off = () => !S.tr || S.tr.reach === false;
export const looking = () => !!S.tr?.rooms && !ready && !off();

export function renderRooms() {
  tellHome(); const all = prods(), shown = all.filter((p) => every || p.gc || !p.sec || p.sec === S.sec), rest = all.length - shown.length;
  $('roomBox').hidden = !!lib.filter; $('prodInvite').hidden = !lib.prods.find((p) => p.id === lib.filter && !archived(p))?.lead || !(S.tr?.groups || window.CapAndroid);
  $('roomsTitle').textContent = S.sec ? 'Produccions de ' + (every ? 'totes les seccions' : secName(S.sec)) : 'Produccions';
  $('secFirst').hidden = !!S.sec; $('rooms').hidden = !S.sec;
  const seen = JSON.stringify([all, every, S.sec, lib.scores.map((s) => [s.code, s.prod]), ready, off(), lib.filter]); if (seen === renderRooms.seen) return; renderRooms.seen = seen;
  $('rooms').replaceChildren(...shown.map((p) => { const n = new Set([...p.list.map((r) => r.code), ...lib.scores.filter((s) => s.prod === p.id).map((s) => s.code || s.id)]).size, now = live(p.list);
    return button(p.name, [every || p.sec !== S.sec ? p.sec || 'Sense secció' : '', n ? many(n) : 'Encara sense partitures', p.by && 'cap: ' + p.by, now], p.own ? 'Obre' : 'Entra', !!now, () => go.prod(p)); }));
  $('joinList').replaceChildren(...list.filter((r) => (!r.sec || r.sec === S.sec) && !mineOf(r.code)).map((r) => button(r.title || roomName(r), [roomName(r) !== r.title && roomName(r), r.by && 'cap: ' + r.by], 'Tria', false, () => { $('joinDlg').close(); go.score(r, true); })));
  $('more').replaceChildren(...(lib.filter && missing(lib.filter).length ? [el('h3', { textContent: 'Partitures del cap' }), ...missing(lib.filter).map((r) => button(r.title || roomName(r), [live([r])], 'Entra', !!live([r]), () => go.score(r)))] : []));
  $('roomsNote').hidden = !S.sec || !!shown.length;
  $('roomsNote').textContent = off() ? 'Sense connexió no es poden buscar produccions. Les partitures que ja tens s\'obren igualment.' : !S.tr.rooms ? 'Entra-hi amb el codi que t\'ha donat el cap.' : !ready ? 'Buscant produccions…'
    : local && !S.tr.cloudUp ? `Ara no se'n veu cap. Entra a la wifi que ha creat el cap: escaneja amb la càmera el codi que ensenya. Després, la producció sortirà aquí sola.`  : S.tr.groups && S.tr.cloudUp ? 'Per entrar en una producció, escaneja el codi QR del cap o toca «Tinc un codi».' : 'Encara no n\'hi ha cap. Quan el cap en creï una, sortirà aquí sola.';
  $('roomsAll').hidden = !rest && !every; $('roomsAll').textContent = every ? 'Només la meva secció' : `Altres seccions (${rest})`;
}
// Només es busca mentre es veu la biblioteca o el diàleg per unir-s'hi: tocant no es gasta res.
export function watchRooms(again) {
  if (again && stop) { stop(); stop = null; list = []; ready = false; }
  const want = !!S.tr?.rooms && !S.concert && (!S.ses || $('joinDlg').open);
  if (want && !stop) stop = S.tr.rooms((l) => { list = l.filter((r) => !r.closed || mineOf(r.code)).sort((a, b) => !!b.lead - !!a.lead || (b.n || 0) - (a.n || 0) || (b.t || 0) - (a.t || 0)); ready = true; syncNames(list); syncArch(l); if (l.length || S.codes?.length) checkLeads(l); renderRooms(); });
  if (!want && stop) { stop(); stop = null; }
  renderRooms();
}
export function initRooms(acts) {
  go = acts; $('roomsAll').onclick = () => { every = !every; renderRooms(); };
}
