// Peces d'interfície compartides: avisos, diàlegs i estat global de l'app.
export const $ = (id) => document.getElementById(id);
export const all = (sel, root = document) => root.querySelectorAll(sel);
export const inClaude = !!window.claude?.use;

// Estat únic de l'app oberta.
export const S = { tr: null, ses: null, concert: null, study: false, score: null, pdf: null, bytes: null, page: 1, private: false, tow: false, sec: null, show: { mine: true, shared: true } };

export const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
export const uid = () => [...crypto.getRandomValues(new Uint8Array(10))].map((b) => b.toString(36).padStart(2, '0')).join('').slice(0, 16);

let timer;
export function toast(text, action, run) {
  const [t, b] = $('toast').children; t.textContent = text; b.hidden = !action; b.textContent = action || ''; b.onclick = () => { $('toast').hidden = true; run(); };
  $('toast').hidden = false; clearTimeout(timer); timer = setTimeout(() => $('toast').hidden = true, action ? 7000 : 4500);
}
// Mentre es llegeix una partitura no es tapa mai: només surt una etiqueta petita. A la biblioteca, si triga, es pot deixar córrer.
let job = 0;
export async function busy(text, fn, canStop) {
  const b = $('busy'), id = ++job, alive = () => id === job; b.firstElementChild.textContent = text; b.classList.toggle('slim', !$('reader').hidden && $('study').hidden); b.lastElementChild.hidden = true; b.hidden = false;
  const slow = canStop && setTimeout(() => { if (alive()) b.lastElementChild.hidden = false; }, 6000); b.lastElementChild.onclick = () => { job++; b.hidden = true; };
  try { return await fn(alive); } finally { clearTimeout(slow); if (alive()) b.hidden = true; }
}
export function ask(label, value = '') {
  return new Promise((ok) => {
    $('askLab').textContent = label; $('askIn').value = value; let out = null;
    $('askDlg').querySelector('form').onsubmit = () => { out = $('askIn').value.trim() || null; };
    $('askDlg').addEventListener('close', () => ok(out), { once: true });
    $('askDlg').showModal(); $('askIn').select();
  });
}
// Pregunta amb botons: retorna l'índex triat o -1.
export function pickOne(title, note, options) {
  return new Promise((ok) => {
    $('pickTitle').textContent = title; $('pickNote').textContent = note; let out = -1;
    $('pickList').replaceChildren(...options.map((t, i) => el('button', { className: 'btn ' + (i ? 'line' : 'solid'), textContent: t, onclick: () => { out = i; $('pickDlg').close(); } })));
    $('pickDlg').addEventListener('close', () => ok(out), { once: true }); $('pickDlg').showModal();
  });
}
// Envia un enllaç amb l'app que es vulgui (correu, missatges…) o, si el dispositiu no ho permet, el copia. Es diu al mateix botó: un avís quedaria tapat pel diàleg obert.
export async function sendLink(b, title, text, url) {
  if (window.CapAndroid?.send) return window.CapAndroid.send(title, `${text}\n${url}`); // dins de l'app d'Android, el navegador no té navigator.share
  if (navigator.share && matchMedia('(pointer:coarse)').matches) try { return await navigator.share({ title, text, url }); } catch (e) { if (e.name === 'AbortError') return; }
  const was = b.dataset.was ||= b.textContent; clearTimeout(b.back);
  try { await navigator.clipboard.writeText(url); b.textContent = 'Enllaç copiat: enganxa\'l on vulguis'; b.back = setTimeout(() => { b.textContent = was; }, 5000); } catch { b.textContent = url; }
}
export function fail(e, text) {
  console.error(e);
  const why = { PasswordException: 'El PDF està protegit amb contrasenya.', InvalidPDFException: 'Aquest fitxer no és un PDF vàlid.' }[e?.name]
    || { too_large: `El PDF supera els ${inClaude ? 32 : 25} MB.`, 'resource-exhausted': 'S\'ha arribat al límit diari gratuït. Torna-ho a provar demà.', no_upload: 'Aquest compte no pot pujar partitures.', quota_or_state: 'No queda espai per a més partitures.', quota_exceeded: 'No queda espai a la base de dades.' }[e?.code];
  toast(why || text + ' Torna-ho a provar.');
}
for (const b of all('[data-close]')) b.onclick = () => b.closest('dialog').close();
for (const d of all('dialog')) d.addEventListener('click', (e) => e.target === d && d.close());
