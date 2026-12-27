// La guia: els gestos de l'app i com va l'estudi. Només s'obre des dels menús; mai no surt sola damunt d'una partitura.
// Si canvia un gest a reader.js, concert.js o study.js, s'ha de canviar també aquí.
import { $, el } from './ui.js';

const dot = (x, y) => `<circle class="f" cx="${x}" cy="${y}" r="3.4"/>`, page = '<rect class="p" x="7" y="3" width="34" height="42" rx="3"/>';
const ART = {
  vores: page + dot(13, 24) + dot(35, 24) + '<path d="M22 20l-4 4 4 4M26 20l4 4-4 4"/>',
  llisca: page + dot(33, 24) + '<path d="M28 24H14M19 19l-5 5 5 5"/>',
  amplia: page + dot(19, 30) + dot(29, 18) + '<path d="M15 35l-3 4M12 35v4h4M33 13l3-4M36 13V9h-4"/>',
  dos: page + dot(18, 24) + dot(30, 24) + '<circle cx="18" cy="24" r="6.600"/><circle cx="30" cy="24" r="6.600"/>',
  tres: page + dot(14, 27) + dot(24, 21) + dot(34, 27),
  frega: page + '<path d="M12 31l22-5-20-5 20-5"/>' + dot(12, 31),
  accepta: page + '<path class="m" d="M18 15l6 14 6-14"/>' + dot(24, 34) + '<circle cx="24" cy="34" r="6.600"/>',
  descarta: page + '<path class="m" d="M18 12l6 14 6-14"/>' + dot(14, 34) + '<path d="M19 34h16M30 29l5 5-5 5"/>',
  regulador: page + dot(13, 24) + '<path class="m" d="M36 16L13 24l23 8"/>',
  mou: page + '<path class="m" d="M12 14l5 11 5-11"/><path d="M22 30l10 6M32 30v6h-6"/>' + dot(18, 28),
  llapis: page + '<path class="m" d="M15 34l2-8 14-14 6 6-14 14z"/>',
  parella: '<rect class="p" x="3" y="8" width="19" height="27" rx="2"/><rect class="p" x="26" y="8" width="19" height="27" rx="2"/><path d="M9 21h7M13 18l3 3-3 3M32 21h7M36 18l3 3-3 3"/>' + dot(12, 42),
  concert: page + dot(24, 24) + '<circle cx="24" cy="24" r="7"/><path d="M12 9h24"/>',
  estudi: '<path class="r" d="M24 8l19 33H5z"/><path class="r" d="M24 20v10M24 35v.4"/>',
};
const PARTS = [
  ['Tot llegint', [
    ['vores', 'Toca un costat', 'El de la dreta passa a la pàgina següent, i el de l\'esquerra torna enrere.'],
    ['llisca', 'Llisca de costat', 'També passa la pàgina.'],
    ['amplia', 'Separa dos dits', 'Amplia la partitura. Ajunta\'ls per reduir-la.'],
    ['dos', 'Dos tocs amb dos dits', 'La pàgina torna a la seva mida.'],
    ['tres', 'Un toc amb tres dits', 'Agafes el llapis. Un altre toc igual, i tornes a llegir.'],
    ['frega', 'Frega de pressa, d\'un costat a l\'altre', 'Esborra el que hi ha sota el dit sense haver d\'agafar la goma: les teves marques i les que has acceptat. Si ets el cap i comparteixes, s\'esborra per a tothom. Es desfà amb la fletxa.'],
  ]],
  ['Les marques del cap, quan fan pampallugues', [
    ['accepta', 'Toca la marca', 'L\'acceptes i es queda a la teva partitura.'],
    ['descarta', 'Llisca-hi per sobre', 'La descartes. Es desfà amb la fletxa.'],
  ]],
  ['Tot escrivint', [
    ['regulador', 'Regulador: arrossega des de la punta', 'Cap a la dreta fas un creixent, i cap a l\'esquerra, un decreixent. Si a més puges el dit, s\'obre més.'],
    ['mou', 'Arrossega un símbol ja posat', 'Amb l\'eina de símbols o la de text, el mous de lloc.'],
    ['llapis', 'Amb llapis electrònic', 'El llapis escriu, i el dit només llisca per passar pàgina. Si el llapis té goma a l\'altra punta, també esborra.'],
  ]],
  ['Amb el company de faristol', [
    ['parella', 'Toca la icona de l\'enllaç i tria\'l', 'Quan el teu company passi la pàgina, amb el pedal o amb el dit, també passarà a la teva pantalla. Cadascú conserva les seves anotacions. Un altre toc, i ho deixeu.'],
  ]],
  ['Al concert', [
    ['concert', 'Toca al mig de la pàgina', 'Surt la barra per canviar d\'obra o sortir. Els costats passen la pàgina.'],
  ]],
];
const STUDY = ['A la partitura, toca el triangle vermell i arrossega el dit per damunt del passatge que vols treballar. Queda marcat amb un requadre.',
  'Els passatges es reuneixen a l\'estudi, en l\'ordre de la partitura i separats per produccions. L\'obres des de la pantalla inicial o des del menú de la partitura.',
  'Cada passatge porta sempre les últimes anotacions, teves i del cap. Toca\'l per anar a la seva pàgina.',
  'Quan ja no el vulguis a l\'estudi, toca la X. També el pots treure passant la goma per la vora del requadre.'];

const art = (k) => { const i = el('i', { className: 'gart' }); i.innerHTML = `<svg viewBox="0 0 48 48" aria-hidden="true">${ART[k]}</svg>`; return i; };
function fill() {
  $('guideList').replaceChildren(...PARTS.flatMap(([title, rows]) => [el('h3', { textContent: title }), el('ul', {}, ...rows.map(([k, name, text]) => el('li', {}, art(k), el('span', {}, el('b', { textContent: name }), el('small', { textContent: text })))))]),
    el('h3', { id: 'guideStudy', textContent: 'La icona de l\'estudi' }), el('div', { className: 'gstudy' }, art('estudi'), el('ol', {}, ...STUDY.map((t) => el('li', { textContent: t })))));
}
export function openGuide() { if (!$('guideList').childElementCount) fill(); $('guideDlg').showModal(); $('guideDlg').scrollTop = 0; }
for (const [id, from] of [['aGuide', 'appDlg'], ['mGuide', 'menu']]) $(id).onclick = () => { $(from).close(); openGuide(); };
