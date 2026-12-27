// Eines: escriptura lliure, escriptura musical, colors, gruixos i símbols propis.
import { $, all, S, el, uid } from './ui.js';
import * as store from './store.js';
import { SYMBOLS, DYNAMICS, WORDS, simplify } from './geometry.js';

const COLORS = [['Blau', '#1f5fd0'], ['Vermell', '#d92b1f'], ['Blanc', '#ffffff'], ['Negre', '#141414'], ['Verd', '#1d8f3c'], ['Groc', '#f7d400'], ['Taronja', '#f28c00'], ['Lila', '#8a3ab9'], ['Rosa', '#e0177d'], ['Marró', '#7a4a21'], ['Gris', '#7d8480'], ['Turquesa', '#008c95']];
const QUICK = ['avall', 'amunt', '1', '2', '3', '4', 'polze'];
// Mides en mil·límetres reals de la pàgina: [mínim, màxim, inicial]
const RANGE = { pen: [.2, 20, .5], shape: [.2, 20, .6], text: [2, 20, 4], symbol: [2, 30, 7], hairpin: [.2, 3, .5], eraser: [2, 40, 7] };

export const T = { tool: null, sym: 'avall', custom: null, extra: 'respiracio', color: { free: '#1f5fd0', music: '#1f5fd0' }, more: { free: '#141414', music: '#141414' }, size: Object.fromEntries(Object.entries(RANGE).map(([k, v]) => [k, v[2]])), customs: [] };
let last = 'pen'; // l'eina a què es torna en deixar la goma
export const section = (t = T.tool === 'eraser' ? last : T.tool) => t === 'symbol' || t === 'hairpin' ? 'music' : 'free';
const KIND = { arrow: 'shape', circle: 'shape' };
const kind = () => !T.tool ? null : KIND[T.tool] || T.tool;
export const mm = () => T.size[kind()];
export const color = () => T.color[section()];
let changed = () => {};
const keep = () => store.set('tools', { sym: T.sym, extra: T.extra, color: T.color, more: T.more, size: T.size });

export function symIcon(k) {
  const d = SYMBOLS[k];
  return `<svg class="sy${d.wide ? ' w' : ''}" viewBox="${d.wide ? '-1.4 -.7 2.8 1.4' : '-.7 -.7 1.4 1.4'}">${d.d.map((p) => `<path d="${p.s.map((c) => c.join(' ')).join('')}" ${p.fill ? 'fill="currentColor" stroke="none"' : `stroke-width="${p.lw * 1.15}"`}/>`).join('')}</svg>`;
}
const customIcon = (c) => `<svg class="sy" viewBox="-600 -600 1200 1200">${c.d.map((d) => `<path stroke-width="${+c.lw}" d="M${d.map(Number).join(' ')}${d.length < 4 ? 'h1' : ''}"/>`).join('')}</svg>`;
function face(b, k) { const c = T.customs.find((x) => x.id === k); if (c) { b.innerHTML = customIcon(c); b.title = 'Símbol propi'; } else if (SYMBOLS[k]) { b.innerHTML = symIcon(k); b.title = SYMBOLS[k].n; } else { b.textContent = k; b.title = k; if (k.length > 2) b.style.font = 'italic 16px "Times New Roman",serif'; } b.setAttribute('aria-label', b.title); return b; }

export async function initTools(onChange) {
  changed = onChange;
  const s = await store.get('tools'); if (s) for (const k of Object.keys(s)) T[k] = typeof s[k] === 'object' ? { ...T[k], ...s[k] } : s[k];
  T.customs = (await store.get('customs')) || [];
  for (const b of all('[data-tool]')) b.onclick = () => b.dataset.tool === 'eraser' ? swapEraser() : choose(b.dataset.tool);
  $('sizeIn').oninput = (e) => { const [a, z] = RANGE[kind()]; const v = a * (z / a) ** (e.target.value / 100); T.size[kind()] = v < 1 ? Math.round(v * 20) / 20 : v < 5 ? Math.round(v * 10) / 10 : Math.round(v * 2) / 2; size(); keep(); };
  for (const [n, c] of COLORS) { const b = el('button', { title: n, ariaLabel: n }, el('i')); b.style.setProperty('--c', c); b.onclick = () => paintWith(c); $('colorGrid').append(b); }
  $('colorIn').onchange = (e) => paintWith(e.target.value);
  for (const k of Object.keys(SYMBOLS)) if (!QUICK.includes(k)) $('symGrid').append(face(el('button', { onclick: () => pick(k) }), k));
  for (const [list, cls, box] of [[DYNAMICS, 'dyn', 'symGrid'], [['0'], 'fin', 'symGrid'], [WORDS, '', 'wordGrid']]) for (const k of list) { const b = face(el('button', { onclick: () => pick(k) }), k); b.style.font = ''; b.className = cls; $(box).append(b); }
  $('customEdit').onclick = () => { $('customGrid').classList.toggle('editing'); $('customEdit').textContent = $('customGrid').classList.contains('editing') ? 'Fet' : 'Edita'; };
  // En un mòbil, el gruix és a la finestra del color: així les eines només ocupen una fila.
  const small = matchMedia(SMALL), seat = () => small.matches ? $('sizeSlot').append($('size')) : $('free').append($('size')); small.onchange = seat; seat();
  customs(); pad(); refresh();
}
const SMALL = '(max-width:620px),(max-height:500px)';
export function choose(tool) { if (tool && tool !== 'eraser') last = tool; T.tool = tool; refresh(); changed(); }
export const swapEraser = () => choose(T.tool === 'eraser' ? last : 'eraser');
function pick(k) { if (!QUICK.includes(k)) T.extra = k; T.sym = k; $('palette').close(); keep(); choose('symbol'); }
function paintWith(c) { const s = section(); T.color[s] = c; if (!COLORS.slice(0, 3).some((x) => x[1] === c)) T.more[s] = c; if (T.tool === 'eraser' || !T.tool) T.tool = last; $('colorDlg').close(); keep(); refresh(); changed(); }

function size() {
  const k = kind(); $('size').style.visibility = k ? '' : 'hidden'; if (!k) return;
  const [a, z] = RANGE[k], v = T.size[k];
  $('sizeIn').value = Math.log(v / a) / Math.log(z / a) * 100;
  $('sizeOut').textContent = v.toLocaleString('ca', { maximumFractionDigits: 2 }) + ' mm';
  const d = Math.min(42, Math.max(2, v * 2.1)), i = $('sizeDot').firstElementChild; i.style.width = i.style.height = d + 'px'; i.style.color = k === 'eraser' ? '#7d8480' : color(); $('colors').lastElementChild?.style.setProperty('--d', Math.max(5, Math.min(18, v * 2.1)) + 'px');
}
export function refresh() {
  $('swap').hidden = !T.tool; $('swap').setAttribute('aria-pressed', T.tool === 'eraser');
  for (const b of all('[data-tool]')) b.setAttribute('aria-pressed', b.dataset.tool === T.tool);
  const s = section(), base = COLORS.slice(0, 3), extra = T.more[s];
  const sw = (c, n) => { const b = el('button', { className: 'ic', title: n, ariaLabel: n, onclick: () => paintWith(c) }, el('i')); b.style.setProperty('--c', c); b.setAttribute('aria-pressed', c === T.color[s]); return b; };
  const four = sw(extra, COLORS.find((x) => x[1] === extra)?.[0] || 'Color triat'), any = el('button', { className: 'ic any', title: 'Més colors i gruix', ariaLabel: 'Més colors i gruix', onclick: () => $('colorDlg').showModal() }, el('i')); four.classList.add('extra');
  any.setAttribute('aria-pressed', !base.some((x) => x[1] === T.color[s])); any.style.setProperty('--c', color()); $('colors').replaceChildren(...base.map(([n, c]) => sw(c, n)), four, any);
  const quick = [...QUICK, T.extra].map((k) => { const b = face(el('button', { onclick: () => pick(k) }), k); b.dataset.sym = k; b.setAttribute('aria-pressed', T.tool === 'symbol' && T.sym === k); return b; });
  const hair = el('button', { title: 'Regulador', ariaLabel: 'Regulador', onclick: () => choose('hairpin') }); hair.id = 'hairpin'; hair.innerHTML = '<svg viewBox="0 0 24 24"><path d="M22 6L2 12l20 6"/></svg>'; hair.setAttribute('aria-pressed', T.tool === 'hairpin');
  const more = el('button', { className: 'more', title: 'Més símbols', ariaLabel: 'Més símbols', onclick: () => $('palette').showModal() }); more.id = 'moreSym'; more.innerHTML = '<svg viewBox="0 0 24 24"><circle class="f" cx="5" cy="12" r="2"/><circle class="f" cx="12" cy="12" r="2"/><circle class="f" cx="19" cy="12" r="2"/></svg>';
  quick.splice(7, 0, hair); $('quick').replaceChildren(...quick, more);
  size();
}

/* ---------- Símbols dibuixats a mà ---------- */
function customs() {
  $('customEdit').hidden = !T.customs.length;
  if (!T.customs.length) $('customGrid').classList.remove('editing');
  const add = el('button', { className: 'new', textContent: 'Dibuixa', onclick: () => { $('palette').close(); $('drawDlg').showModal(); redraw(); } });
  $('customGrid').replaceChildren(...T.customs.map((c) => face(el('button', { onclick: () => {
    if (!$('customGrid').classList.contains('editing')) return pick(c.id);
    T.customs = T.customs.filter((x) => x !== c); store.set('customs', T.customs); // les que ja són a la partitura hi continuen
    if (T.extra === c.id) T.extra = 'respiracio'; if (T.sym === c.id) T.sym = 'avall';
    keep(); customs(); refresh();
  } }), c.id)), add);
}
let strokes = [], redraw;
function pad() {
  const c = $('drawPad'), g = c.getContext('2d'); let cur = null;
  redraw = () => {
    g.clearRect(0, 0, 600, 600); g.strokeStyle = '#d5d2c6'; g.lineWidth = 2; g.setLineDash([8, 10]); g.strokeRect(60, 60, 480, 480); g.setLineDash([]);
    g.strokeStyle = '#141414'; g.lineWidth = 26; g.lineCap = g.lineJoin = 'round';
    for (const s of strokes) { g.beginPath(); g.moveTo(s[0], s[1]); for (let i = 2; i < s.length; i += 2) g.lineTo(s[i], s[i + 1]); if (s.length < 4) g.lineTo(s[0] + .1, s[1]); g.stroke(); }
    $('drawSave').disabled = $('drawClear').disabled = !strokes.length;
  };
  const at = (e) => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * 600, (e.clientY - r.top) / r.height * 600]; };
  c.onpointerdown = (e) => { if (cur) return; c.setPointerCapture(e.pointerId); cur = at(e); strokes.push(cur); redraw(); };
  c.onpointermove = (e) => { if (cur) { cur.push(...at(e)); redraw(); } };
  c.onpointerup = c.onpointercancel = () => { cur = null; };
  $('drawClear').onclick = () => { strokes = []; redraw(); };
  $('drawSave').onclick = () => {
    const all = strokes.flat(), xs = all.filter((_, i) => !(i % 2)), ys = all.filter((_, i) => i % 2);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), k = 1000 / Math.max(x1 - x0, y1 - y0, 150);
    const d = strokes.slice(0, 60).map((s) => simplify(s, 2).map((v, i) => Math.round((v - (i % 2 ? (y0 + y1) : (x0 + x1)) / 2) * k)).slice(0, 1998));
    const sym = { id: 'u' + uid(), d, lw: Math.round(Math.min(26 * k, 140)) };
    T.customs.push(sym); store.set('customs', T.customs); strokes = []; $('drawDlg').close(); customs(); pick(sym.id);
  };
}
