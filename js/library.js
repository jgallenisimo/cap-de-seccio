// Biblioteca del dispositiu: partitures agrupades per producció, i exportació.
import { $, S, el, uid, toast, busy, ask, pickOne, fail, inClaude } from './ui.js';
import * as store from './store.js';
import { Book } from './pages.js';
import { keys } from './session.js';
import { alive, fate } from './merge.js';
import { exportPdf } from './export.js';
import { renderRooms, prodOf, roomName } from './rooms.js';
import { renderConcerts } from './concert.js';
import { renderStudy } from './study.js';
import { active, archive, archived, migrate, noteOf, openArchive } from './archive.js';

export const lib = { scores: [], prods: [], filter: null };
const save = () => Promise.all([store.set('scores', lib.scores), store.set('prods', lib.prods)]);
export const saveScore = save;

export async function loadLibrary() {
  lib.scores = (await store.get('scores')) || []; lib.prods = (await store.get('prods')) || [];
  // Sessions de la primera versió, d'abans que hi hagués biblioteca.
  for (const r of (await store.get('recent')) || []) {
    const i = await store.get('info:' + r.code), hash = i && (i.my.hash || i.info.hash);
    if (hash && !lib.scores.some((s) => s.code === r.code)) lib.scores.push({ id: uid(), title: r.title, prod: null, hash, pages: i.info.pages, code: r.code, t: r.t || Date.now(), page: 1 });
  }
  if (lib.prods.filter(migrate).length) await save();
  if (await store.get('recent')) { await save(); await store.set('recent', null); }
}
const thumb = (book) => book.use(async (doc) => {
  const p = await doc.getPage(1), v = p.getViewport({ scale: 1 }), vp = p.getViewport({ scale: 360 / v.width }), c = el('canvas', { width: 360, height: Math.round(vp.height) });
  await p.render({ canvasContext: c.getContext('2d', { alpha: false }), viewport: vp }).promise; return c.toDataURL('image/jpeg', .7);
});
export async function addScore(buf, title, more = {}) {
  const hash = await store.sha256(buf), doc = new Book(hash, buf); await doc.count();
  const old = lib.scores.find((s) => more.code ? s.code === more.code : s.hash === hash && !s.code && !s.layer);
  if (old) { Object.assign(old, more); await save(); return { score: old, doc, old: true }; }
  if (!await store.set('pdf:' + hash, buf)) toast('No queda espai al dispositiu: aquesta partitura es perdrà en tancar l\'app.');
  if (!await store.get('thumb:' + hash)) await store.set('thumb:' + hash, await thumb(doc).catch(() => null));
  const score = { id: uid(), title: title.slice(0, 80), prod: lib.filter, hash, pages: doc.numPages, page: 1, t: Date.now(), sec: S.sec, ...more };
  lib.scores.unshift(score); await save();
  return { score, doc };
}
// Una altra finestra de l'app ha canviat la biblioteca: s'agafa la seva versió, sense canviar els objectes que ja es fan servir.
export async function refresh() {
  const mix = (now, next) => next.map((n) => { const o = now.find((x) => x.id === n.id); if (!o) return n; for (const k of Object.keys(o)) if (!(k in n)) delete o[k]; return Object.assign(o, n); });
  const [s, p] = await Promise.all([store.peek('scores'), store.peek('prods')]); if (s) lib.scores = mix(lib.scores, s); if (p) lib.prods = mix(lib.prods, p);
}
export async function link(score, code) { score.code = code; await save(); }
export const prodNow = () => lib.prods.find((p) => p.id === lib.filter);
export async function importFiles(files) {
  let n = 0, last = null; const p = prodNow();
  await busy(files.length > 1 ? 'Afegint les partitures…' : 'Afegint la partitura…', async () => {
    for (const f of files) try {
      const buf = await f.arrayBuffer(), hash = p && await store.sha256(buf); if (p && lib.scores.some((s) => s.hash === hash && s.prod === p.id)) { last = { old: true }; continue; }
      last = await addScore(buf, f.name.replace(/\.pdf$/i, ''), p ? { prod: p.id, ...(p.sec && { sec: p.sec }) } : {}); last.doc.close(); if (p || !last.old) n++;
    } catch (e) { fail(e, `No s'ha pogut afegir «${f.name}».`); }
  });
  renderLibrary();
  if (last && !n) return toast('Ja la tenies.'); if (!n) return;
  const said = n === 1 ? 'Partitura afegida.' : `${n} partitures afegides.`;
  if (p?.lead) { const left = await S.publish(); toast(left ? said + ' Es compartiran quan hi hagi connexió.' : said + ' La secció ja les pot obrir.'); } else toast(said);
}
// Els noms de les produccions els posa el cap: si en canvia un, aquí també.
export function syncNames(list) {
  let hit = false; for (const r of list) { const p = lib.prods.find((x) => x.id === prodOf(r) && x.shared && !x.lead); if (p && p.name !== roomName(r)) { p.name = roomName(r); hit = true; } }
  if (hit) { save(); if (!S.ses) renderLibrary(); }
}
// Una producció compartida passa a ser també a la biblioteca d'aquest dispositiu.
export async function keepProd(d) {
  let p = lib.prods.find((x) => x.id === d.id); if (!p) lib.prods.unshift(p = { id: d.id, t: Date.now() });
  Object.assign(p, d, { shared: true }); await save(); return p;
}
export async function openProd(p) { lib.filter = p.id; await renderLibrary(); $('shelfBox').scrollTop = 0; }

export async function renderLibrary() {
  if (lib.filter && !lib.prods.some((p) => p.id === lib.filter)) lib.filter = null;
  const prods = active(), tab = (id, name) => { const b = el('button', { textContent: name, onclick: () => { lib.filter = id; renderLibrary(); } }); b.setAttribute('aria-pressed', lib.filter === id); return b; };
  $('prods').replaceChildren(tab(null, 'Totes'), ...prods.map((p) => tab(p.id, p.name)));
  const p = prodNow(), old = archived(p); if (old) { const b = tab(p.id, 'Arxiu'); b.onclick = openArchive; $('prods').append(b); }
  $('prods').hidden = !prods.length && !old;
  $('prods').querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  $('prodOpts').hidden = old; $('prodBack').hidden = !old; $('pdfLab').hidden = old; $('prodHead').hidden = !p; $('prodName').textContent = p?.name || ''; $('newOpen').hidden = !!p; $('pdfLab').textContent = p ? 'Afegeix partitures' : 'Afegeix PDF';
  const got = p && lib.scores.some((s) => s.prod === p.id); $('prodNote').hidden = !p || (got && !p.lead && !old);
  $('prodNote').textContent = !p ? '' : old ? noteOf(p) : p.lead ? (got ? 'Compartida amb la secció' + (p.sec ? ' (' + p.sec + ')' : '') + '. Hi pots afegir més partitures quan vulguis.' : 'Ja està creada. Ara afegeix-hi els PDF: la secció els trobarà aquí.') : p.shared ? 'Tria una partitura per començar.' : 'Només és en aquest dispositiu. Afegeix-hi els PDF que vulguis.';
  const groups = lib.filter ? [[null, lib.scores.filter((s) => s.prod === lib.filter)]] : [...prods.map((p) => [p.name, lib.scores.filter((s) => s.prod === p.id)]), [prods.length ? 'Sense producció' : null, lib.scores.filter((s) => !lib.prods.some((p) => p.id === s.prod))]];
  const out = [];
  for (const [name, list] of groups) {
    if (!list.length) continue;
    if (name) out.push(el('h2', { textContent: name }));
    out.push(el('div', { className: 'cards' }, ...await Promise.all(list.map(card))));
  }
  $('shelf').replaceChildren(...out); $('empty').hidden = !!out.length || !!p; renderConcerts(); renderStudy(); renderRooms();
}
async function card(s) {
  const src = await store.get('thumb:' + s.hash), ph = src ? null : el('div', { className: 'ph' });
  if (ph) store.get('pdf:' + s.hash).then(async (b) => { if (!b) return; const book = new Book(s.hash, b), t = await thumb(book).finally(() => book.close()); await store.set('thumb:' + s.hash, t); ph.replaceWith(el('img', { src: t, alt: '' })); }).catch(() => {}); // partitures d'abans que hi hagués miniatures
  const open = el('button', { className: 'open', onclick: () => S.open(s) }, ph || el('img', { src, alt: '' }), el('b', { textContent: s.title }), el('span', { textContent: (s.sec ? s.sec + ' · ' : '') + (s.code ? 'compartida' : lib.prods.some((p) => p.id === s.prod && p.lead) ? 'pendent de compartir' : s.pages === 1 ? '1 pàgina' : s.pages + ' pàgines') }));
  const more = el('button', { className: 'ic', ariaLabel: 'Opcions de ' + s.title, onclick: () => options(s) }); more.innerHTML = '<svg viewBox="0 0 24 24"><circle class="f" cx="5" cy="12" r="2"/><circle class="f" cx="12" cy="12" r="2"/><circle class="f" cx="19" cy="12" r="2"/></svg>';
  return el('div', { className: 'card' }, open, more);
}
// El que fa el cap amb una producció o una partitura compartida ho veu tota la secció; si no es pot enviar, no es canvia.
const share = async (list, d) => { try { await busy('Un moment…', () => S.patchAll(list.filter((s) => s.code), d)); return true; } catch (e) { fail(e, 'No s\'ha pogut canviar per a la secció.'); return false; } };
$('prodOpts').onclick = async () => {
  const p = prodNow(), mine = () => lib.scores.filter((s) => s.prod === p.id), opts = [['Canvia el nom', async () => {
    const name = (await ask('Nom de la producció', p.name))?.slice(0, 60); if (!name || (p.lead && !await share(mine(), { name }))) return; p.name = name; await save(); renderLibrary(); }]];
  if (p.lead) opts.push([p.closed ? 'Torna-la a mostrar a la secció' : 'Amaga-la a la secció', async () => { if (!await share(mine(), { closed: !p.closed })) return; p.closed = !p.closed; await save(); toast(p.closed ? 'La secció ja no la veu a la llista. Qui ja hi era hi continua entrant.' : 'La secció la torna a veure a la llista.'); }]);
  if (!p.shared) opts.push(['Comparteix-la amb la secció', () => S.newProd(null, p)]);
  opts.push(['Arxiva la producció', () => archive(p)]);
  opts.push(['Elimina la producció', async () => {
    if (p.lead && !p.closed && !await share(mine(), { closed: true })) return;
    const i = lib.prods.indexOf(p); lib.prods.splice(i, 1); lib.filter = null; await save(); if (p.gc) await S.dropCode(p.gc); renderLibrary();
    toast('Producció eliminada. Les partitures es conserven.', 'Desfés', async () => { lib.prods.splice(i, 0, p); await save(); if (p.gc) await S.addCode(p.gc); renderLibrary(); if (p.lead && !p.closed) share(mine(), { closed: false }); });
  }]);
  if (!p.lead && p.shared) opts.shift(); // el nom el posa el cap
  const i = await pickOne(p.name, '', opts.map(([t]) => t)); if (i >= 0) opts[i][1]();
};
const leads = (s) => s.code && lib.prods.some((p) => p.id === s.prod && p.lead);
function options(s) {
  $('cardTitle').textContent = s.title;
  $('cProd').replaceChildren(el('option', { value: '', textContent: 'Sense producció' }), ...lib.prods.filter((p) => !archived(p) || p.id === s.prod).map((p) => el('option', { value: p.id, textContent: p.name })), el('option', { value: '+', textContent: 'Producció nova…' }));
  $('cProd').value = lib.prods.some((p) => p.id === s.prod) ? s.prod : '';
  $('cProd').onchange = async () => { let v = $('cProd').value || null; $('cardDlg').close(); if (v === '+') return S.newProd(s); s.prod = v; await save(); renderLibrary(); if (lib.prods.some((p) => p.id === v && p.lead)) S.publish(); };
  $('cProd').disabled = !!s.code && lib.prods.some((p) => p.id === s.prod && p.shared); // una partitura compartida ja és de la seva producció
  $('cRename').onclick = async () => { $('cardDlg').close(); const t = await ask('Títol de la partitura', s.title); if (t) { if (leads(s)) await share([s], { title: t }); s.title = t; await save(); renderLibrary(); } };
  $('cExport').onclick = () => { $('cardDlg').close(); openExport(s); };
  $('cDelete').onclick = async () => { // «Desfés» ho recupera tot: el PDF s'esborra al cap d'un mes (sweep, a pages.js), i les anotacions, mai
    $('cardDlg').close(); const lead = leads(s); if (lead && !await share([s], { closed: true })) return; const i = lib.scores.indexOf(s); lib.scores.splice(i, 1); await save(); await store.set('trash', [...((await store.get('trash')) || []), { hash: s.hash, t: Date.now() }]); renderLibrary();
    toast('Partitura eliminada.', 'Desfés', async () => { lib.scores.splice(i, 0, s); await save(); renderLibrary(); if (lead) share([s], { closed: false }); });
  };
  $('cardDlg').showModal();
}

/* ---------- Exportació ---------- */
// Les anotacions d'una partitura: pròpies, i del cap (cap: sense les descartades; left: només les que encara no s'han acceptat ni descartat).
export async function marksOf(s) {
  const own = ((await store.get(keys(s).ownKey)) || []), dec = (s.code && await store.get(keys(s).decKey)) || {}, i = s.code && await store.get('info:' + s.code);
  const open = S.ses && S.score === s, leader = i?.my.role === 'cap';
  const shared = open ? [...S.ses.shared.values()] : (s.code && alive((await store.get('shared:' + s.code))?.anns || [])) || [];
  return { own, leader, left: shared.filter((a) => leader || !fate(dec, a)), cap: shared.filter((a) => fate(dec, a) !== 'no') };
}
let job = 0, ready = null;
const NAME = { all: ' (anotada)', mine: ' (meves)', cap: ' (cap de secció)', none: '' };
export async function openExport(s) {
  const { own, leader, left, cap } = await marksOf(s);
  const choices = [['all', 'Amb totes les anotacions', [left, own]], ['mine', leader ? 'Només les privades' : 'Només les meves i les acceptades', [own]], ...(s.code ? [['cap', leader ? 'Només les compartides' : 'Només les del cap de secció', [cap]]] : []), ['none', 'Sense anotacions', []]];
  $('expSet').replaceChildren(...choices.map(([k, t, l], n) => el('label', {}, el('input', { type: 'radio', name: 'exp', checked: !n, onchange: () => build(s, k, l) }), el('span', { textContent: t }))));
  const can = !!window.CapAndroid || !!navigator.canShare?.({ files: [new File(['x'], 'x.pdf', { type: 'application/pdf' })] }) && !inClaude;
  $('expShare').hidden = !can; $('expSave').className = 'btn ' + (can ? 'line' : 'solid');
  $('expNote').textContent = can ? 'Tria forScore, MobileSheets o qualsevol altra app que obri PDF.' : 'Després, obre el fitxer desat amb forScore, MobileSheets o l\'app que facis servir.';
  $('exportDlg').showModal(); build(s, ...choices[0].filter((_, k) => k !== 1));
}
// El fitxer es prepara en triar l'opció, perquè en tocar «Envia» el menú del sistema surti a l'instant.
async function build(s, key, layers) {
  const id = ++job; ready = null; $('expShare').disabled = $('expSave').disabled = true;
  try {
    const bytes = await store.get('pdf:' + s.hash); let book;
    const blob = layers.flat().length ? await exportPdf(bytes, layers, book = S.pdf && S.score === s ? S.pdf : new Book(s.hash, bytes, s.pages)) : new Blob([bytes], { type: 'application/pdf' });
    if (book && book !== S.pdf) book.close(); if (id !== job) return;
    ready = { blob, name: s.title.replace(/[\\/:*?"<>|]/g, ' ').trim() + NAME[key] + '.pdf' }; $('expShare').disabled = $('expSave').disabled = false;
  } catch (e) { if (id === job) { console.error(e); toast(e?.code === 'encrypted' ? 'Aquest PDF està protegit i no s\'hi poden afegir anotacions. El pots exportar sense.' : 'No s\'ha pogut preparar el PDF.'); } }
}
$('expShare').onclick = async () => { try {
  if (window.CapAndroid) { await (await import('./android.js')).shareFile(ready.blob, ready.name); return $('exportDlg').close(); }
  await navigator.share({ files: [new File([ready.blob], ready.name, { type: 'application/pdf' })] }); $('exportDlg').close(); } catch (e) { if (e.name !== 'AbortError') toast('Aquest dispositiu no ho permet. Fes servir «Desa el PDF».'); } };
$('expSave').onclick = async () => {
  try {
    if (inClaude) {
      const d = await window.claude.use('downloads'); if (!d) throw { code: 'unavailable' };
      await d.save({ filename: ready.name, data: ready.blob });
    } else if (window.CapAndroid) await (await import('./android.js')).saveFile(ready.blob, ready.name);
    else { const a = el('a', { href: URL.createObjectURL(ready.blob), download: ready.name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
    $('exportDlg').close(); toast('PDF desat.');
  } catch (e) { if (e?.code !== 'declined') { console.error(e); toast(e?.code === 'host_unavailable' ? 'Aquí no es poden desar fitxers. Obre l\'enllaç al navegador (Chrome o Safari).' : 'No s\'ha pogut desar el PDF.'); } }
};
