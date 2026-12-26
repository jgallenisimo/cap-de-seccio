// Un codi QR com a dibuix SVG.
import qrcode from '../vendor/qrcode.js';
import { el } from './ui.js';
export const qr = (text) => { const q = qrcode(0, 'M'); q.addData(text); q.make(); const n = q.getModuleCount(); let d = ''; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`; const box = el('div', { className: 'qr' }); box.innerHTML = `<svg viewBox="-3 -3 ${n + 6} ${n + 6}" role="img" aria-label="Codi QR"><path d="${d}"/></svg>`; return box; };
