// Només dins l'app Android: fer de servidor per a l'assaig sense internet, crear la wifi i convidar els altres.
import { $, el } from './ui.js';
import qrcode from '../vendor/qrcode.js';

const A = window.CapAndroid;
let waits = {}; // respostes que esperem del pont: 'saved'
window.__android = (what, value) => { if (what === 'state') return draw(); const w = waits[what]; delete waits[what]; w?.(value); };
const once = (what, call) => new Promise((r) => { waits[what] = r; call(); });
const b64 = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = no; r.readAsDataURL(blob); });
export const saveFile = async (blob, name) => { const data = await b64(blob), ok = await once('saved', () => A.save(name, data)); if (ok === null) throw { code: 'declined' }; if (!ok) throw new Error('save'); };
export const shareFile = async (blob, name) => A.share(name, await b64(blob));

// Obre el servidor d'aquest aparell perquè la resta de la secció hi trobi l'assaig. Es fa sol quan el cap crea o obre un assaig.
export const serve = () => { if (!JSON.parse(A.state()).hosting && document.visibilityState === 'visible') A.host(true); };
const code = (text) => { const q = qrcode(0, 'M'); q.addData(text); q.make(); const n = q.getModuleCount(); let d = ''; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`; const box = el('div', { className: 'qr' }); box.innerHTML = `<svg viewBox="-3 -3 ${n + 6} ${n + 6}" role="img" aria-label="Codi QR"><path d="${d}"/></svg>`; return box; };
const number = (ip) => { const [a, b, c, d] = ip.split('.').map(Number); return a === 192 && b === 168 ? String(c * 256 + d) : ip; }; // el desfà nearGo, a main.js
const esc = (t) => t.replace(/[\\;,:"]/g, '\\$&');

let shown = '', timer, room = false; // room: ja hi ha una wifi a la sala
function draw() {
  const s = JSON.parse(A.state()), w = s.wifi; s.ips.sort((a, b) => b.startsWith('192.168.49.') - a.startsWith('192.168.49.')); // la de la wifi pròpia, primer
  $('hostBtn').textContent = w.state === 'on' || (s.hosting && s.guests) ? 'Ensenya els codis per entrar-hi' + (s.guests ? ` (${s.guests} ${s.guests === 1 ? 'connectat' : 'connectats'})` : '') : 'Crea la wifi per a la secció';
  $('hostCount').textContent = s.guests ? (s.guests === 1 ? '1 dispositiu connectat' : `${s.guests} dispositius connectats`) : 'Encara no hi ha ningú connectat';
  const key = JSON.stringify([s.ips, w, room]); if (key === shown) return; shown = key;
  const url = s.ips.length && `http://${s.ips[0]}:${s.port}/`, note = (textContent) => el('p', { className: 'note', textContent }), h = (textContent) => el('h3', { textContent }), out = [];
  if (w.state === 'on') out.push(h('1. Entreu a la wifi d\'aquest dispositiu'), note('Escanegeu-lo amb la càmera.' + (w.fixed ? ' El nom i la clau són sempre els mateixos: qui hi ha entrat un cop, hi torna sol.' : '') + ' Si algun Android avisa que la wifi no té internet, digueu-li que s\'hi quedi connectat.'), code(`WIFI:T:WPA;S:${esc(w.ssid)};P:${esc(w.pass)};;`), el('p', { className: 'note sel', textContent: `Xarxa: ${w.ssid}\nContrasenya: ${w.pass}` }), el('button', { className: 'btn line', textContent: 'Tanca aquesta wifi', onclick: () => A.wifi(false) }));
  else if (room) out.push(h('1. Tots a la mateixa wifi'), note('Comprova que els altres siguin a la mateixa wifi que aquest dispositiu. No cal que tingui internet.'), el('button', { className: 'btn line', textContent: 'No tenim wifi: crea-la', onclick: () => { room = false; A.wifi(true); draw(); } }));
  else { // on s'assaja gairebé mai no hi ha wifi: crear-la és el primer que surt
    out.push(h('1. Crea la wifi de la secció'), note('No cal internet ni cap aparell més: la fa aquest dispositiu. Els altres hi entraran amb un codi QR.'),
      el('button', { className: 'btn solid', disabled: w.state === 'starting', textContent: w.state === 'starting' ? 'Creant la wifi…' : 'Crea la wifi', onclick: () => A.wifi(true) }));
    if (w.state === 'failed') out.push(note('Aquest dispositiu no ha pogut crear la wifi. Comprova que la wifi i la ubicació estiguin activades i el punt d\'accés apagat, o activa el punt d\'accés als ajustos.'));
    if (w.state === 'denied') out.push(note('Android demana aquest permís per crear una wifi. L\'app no llegeix la teva ubicació. El pots donar als ajustos de l\'app.'));
    if (w.state === 'failed' || w.state === 'denied') out.push(el('button', { className: 'btn line', textContent: 'Obre els ajustos de xarxa', onclick: () => A.settings() }));
    if (url) out.push(el('button', { className: 'btn line', textContent: 'Ja som tots en una mateixa wifi', onclick: () => { room = true; draw(); } }));
  }
  if (url && (room || w.state === 'on')) out.push(h('2. Obriu l\'app'), note('Qui ja la té, a l\'Android o a l\'escriptori de l\'iPad, l\'obre i hi troba la producció, amb les seves partitures i anotacions. No cal cap codi.'), note('Si un iPad no s\'hi connecta sol, que toqui «Connecta\'t sense internet» i hi escrigui aquest número:'), el('p', { className: 'note sel big', textContent: number(s.ips[0]) }),
    note('Qui encara no la té escaneja aquest codi: s\'obre al navegador i hi troba la mateixa llista.'), code(url), el('p', { className: 'note sel', textContent: url }));
  $('hostSteps').replaceChildren(...out);
}
// En crear una producció, si la wifi ja és en marxa no cal tornar-ho a ensenyar.
export function invite(once) { serve(); if (once === true && JSON.parse(A.state()).wifi.state === 'on') return; shown = ''; draw(); $('hostDlg').showModal(); clearInterval(timer); timer = setInterval(draw, 2000); }
export function initAndroid() {
  $('hostBtn').hidden = false; draw(); $('hostBtn').onclick = invite;
  $('hostDlg').addEventListener('close', () => { clearInterval(timer); draw(); });
}
