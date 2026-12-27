// Ajustar la partitura a la pantalla: un marc damunt de la pàgina sencera diu quin tros es vol veure, i després es tria si val per a aquesta pàgina o per a totes.
// Un ajust és {x0,y0,x1,y1}, en fraccions de la pàgina: serveix per a qualsevol pantalla i com es tingui agafada. Els d'abans són {u,v,z}: centre i amplada.
import { $, el } from './ui.js';

const MIN = .15, REACH = 40;
export const FULL = { x0: 0, y0: 0, x1: 1, y1: 1 };
export const whole = (r) => r.x0 < .005 && r.y0 < .005 && r.x1 > .995 && r.y1 > .995;
// L'ajust d'una pàgina: el seu, si en té (false: sencera), o el de tota la partitura.
export const pinOf = (pins, n) => (n in pins ? pins[n] : pins.all) || null;
// Com es veu un ajust en una pantalla w × h si la pàgina sencera hi fa W × H: centre (u,v) i amplada de pàgina / amplada de pantalla.
export const viewOf = (p, w, h, W, H) => p.x0 === undefined ? p : { u: (p.x0 + p.x1) / 2, v: (p.y0 + p.y1) / 2, z: W * Math.min(w / ((p.x1 - p.x0) * W), h / ((p.y1 - p.y0) * H)) / w };

// Els marges blancs d'un dibuix. more: [x,y] en fraccions que també hi han de cabre (les anotacions).
export function margins(img, more = []) {
  const w = 300, h = Math.round(w * (img.height || img.naturalHeight) / (img.width || img.naturalWidth)), c = el('canvas', { width: w, height: h }), g = c.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data, cols = new Uint16Array(w), rows = new Uint16Array(h); c.width = c.height = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 1] < 225) { cols[x]++; rows[y]++; }
  const a = (l) => l.findIndex((n) => n > 1), b = (l) => l.findLastIndex((n) => n > 1) + 1; if (a(cols) < 0 || a(rows) < 0) return { ...FULL };
  const xs = [a(cols) / w, b(cols) / w, ...more.map((p) => p[0])], ys = [a(rows) / h, b(rows) / h, ...more.map((p) => p[1])], air = .012;
  const r = { x0: Math.max(0, Math.min(...xs) - air), y0: Math.max(0, Math.min(...ys) - air), x1: Math.min(1, Math.max(...xs) + air), y1: Math.min(1, Math.max(...ys) + air) };
  return r.x1 - r.x0 < MIN || r.y1 - r.y0 < MIN ? { ...FULL } : r;
}

let on = null; // { r: el marc, page(): on és la pàgina a la pantalla, auto(), done(rect | null, totes?) }
export const cropping = () => !!on;
export function openCrop(o) { on = { ...o, r: { ...o.r } }; $('crop').hidden = $('cropBar').hidden = false; drawCrop(); }
export function endCrop() { if (!on) return false; on = drag = null; $('crop').hidden = $('cropBar').hidden = true; return true; }
export function drawCrop() {
  if (!on) return; const p = on.page(), { r } = on;
  $('cropBox').style.cssText = `left:${p.x + r.x0 * p.W}px;top:${p.y + r.y0 * p.H}px;width:${(r.x1 - r.x0) * p.W}px;height:${(r.y1 - r.y0) * p.H}px`;
}
let drag = null;
const box = $('crop');
box.addEventListener('pointerdown', (e) => {
  e.stopPropagation(); if (!on || drag) return; try { box.setPointerCapture(e.pointerId); } catch { /* ja alliberat */ }
  const o = box.getBoundingClientRect(), p = on.page(), { r } = on, x = e.clientX - o.left - p.x, y = e.clientY - o.top - p.y;
  // La vora més propera de cada eix, si el dit hi cau a prop; si no n'hi ha cap, es mou tot el marc.
  const edge = (v, a, b, lo, hi) => { const da = Math.abs(v - a), db = Math.abs(v - b), reach = Math.min(REACH, (b - a) / 3); return da <= db ? (da < reach || v < a ? lo : null) : db < reach || v > b ? hi : null; };
  drag = { id: e.pointerId, x: e.clientX, y: e.clientY, r: { ...r }, h: edge(x, r.x0 * p.W, r.x1 * p.W, 'x0', 'x1'), v: edge(y, r.y0 * p.H, r.y1 * p.H, 'y0', 'y1') };
});
box.addEventListener('pointermove', (e) => {
  e.stopPropagation(); if (!on || drag?.id !== e.pointerId) return; const p = on.page(), s = drag.r, clamp = (v, a, b) => Math.max(a, Math.min(b, v)); let dx = (e.clientX - drag.x) / p.W, dy = (e.clientY - drag.y) / p.H; const r = { ...s };
  if (!drag.h && !drag.v) { dx = clamp(dx, -s.x0, 1 - s.x1); dy = clamp(dy, -s.y0, 1 - s.y1); r.x0 += dx; r.x1 += dx; r.y0 += dy; r.y1 += dy; }
  if (drag.h) r[drag.h] = drag.h === 'x0' ? clamp(s.x0 + dx, 0, s.x1 - MIN) : clamp(s.x1 + dx, s.x0 + MIN, 1);
  if (drag.v) r[drag.v] = drag.v === 'y0' ? clamp(s.y0 + dy, 0, s.y1 - MIN) : clamp(s.y1 + dy, s.y0 + MIN, 1);
  on.r = r; drawCrop();
});
for (const t of ['pointerup', 'pointercancel']) box.addEventListener(t, (e) => { e.stopPropagation(); if (drag?.id === e.pointerId) drag = null; });
const set = (r) => { if (on) { on.r = { ...r }; drawCrop(); } }, done = (all) => { const o = on; if (!o) return; endCrop(); o.done(o.r, all); };
$('cropAuto').onclick = () => set(on.auto()); $('cropFull').onclick = () => set(FULL);
$('cropOne').onclick = () => done(false); $('cropAll').onclick = () => done(true); $('cropNo').onclick = () => { const o = on; endCrop(); o?.done(null); };
