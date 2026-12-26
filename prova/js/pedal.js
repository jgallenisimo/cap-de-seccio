// Pedal: els pedals Bluetooth es comporten com un teclat. Cada acció pot tenir la tecla que es vulgui.
import { $, el, toast } from './ui.js';
import * as store from './store.js';
const DEFAULT = { next: ['ArrowRight', 'ArrowDown', 'PageDown', 'Space', 'Enter'], prev: ['ArrowLeft', 'ArrowUp', 'PageUp'], accept: [], layers: [], undo: [], eraser: [], annotate: [], nextPiece: [], prevPiece: [] };
const LABEL = { next: 'Pàgina següent', prev: 'Pàgina anterior', accept: 'Accepta les marques del cap', layers: 'Mostra o amaga les anotacions', undo: 'Desfés', eraser: 'Canvia entre escriure i esborrar', annotate: 'Entra i surt d\'anotar', nextPiece: 'Concert: partitura següent', prevPiece: 'Concert: partitura anterior' };
const KEY = { ArrowRight: 'Fletxa dreta', ArrowLeft: 'Fletxa esquerra', ArrowUp: 'Fletxa amunt', ArrowDown: 'Fletxa avall', PageDown: 'Av Pàg', PageUp: 'Re Pàg', Space: 'Espai', Enter: 'Retorn' };
let map = structuredClone(DEFAULT), wait = null;
const code = (e) => e.code || e.key;
export async function initPedal(active, run) {
  map = { ...map, ...(await store.get('pedal')) };
  addEventListener('keydown', (e) => {
    if (wait) {
      e.preventDefault(); if (code(e) === 'Escape') { wait = null; return list(); }
      const k = code(e); if (!k) return;
      for (const a in map) map[a] = map[a].filter((x) => x !== k);
      map[wait] = [k]; wait = null; store.set('pedal', map); toast('Pedal desat.'); return list();
    }
    if (!active() || document.querySelector('dialog[open]') || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); return run(e.shiftKey ? 'redo' : 'undo'); }
    const a = Object.keys(map).find((x) => map[x].includes(code(e)));
    if (a) { e.preventDefault(); if (!e.repeat) run(a); }
  });
  $('pedalReset').onclick = () => { map = structuredClone(DEFAULT); wait = null; store.set('pedal', map); list(); };
  $('pedalDlg').addEventListener('close', () => { wait = null; });
}
function list() {
  $('pedalList').replaceChildren(...Object.keys(LABEL).map((a) => el('button', { className: wait === a ? 'wait' : '', onclick: (e) => { wait = a; list(); e.preventDefault(); } }, el('b', { textContent: LABEL[a] }), el('span', { textContent: wait === a ? 'Prem el pedal ara…' : map[a].map((k) => KEY[k] || k).join(', ') || 'Sense assignar' }))));
}
export function openPedal() { list(); $('pedalDlg').showModal(); }
