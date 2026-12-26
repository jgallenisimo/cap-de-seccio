// Les seccions de l'orquestra: abreviatura (la que es veu a tot arreu) i nom complet.
import { $, el, ask } from './ui.js';

const SECTIONS = [
  ['Corda', [['Vlí I', 'violins primers'], ['Vlí II', 'violins segons'], ['Vla', 'violes'], ['Vlc', 'violoncels'], ['Cb', 'contrabaixos']]],
  ['Vent fusta', [['Fl', 'flautes'], ['Ob', 'oboès'], ['Cl', 'clarinets'], ['Fg', 'fagots'], ['Sax', 'saxòfons']]],
  ['Vent metall', [['Tpa', 'trompes'], ['Tpt', 'trompetes'], ['Tbn', 'trombons'], ['Tba', 'tubes']]],
  ['Altres', [['Perc', 'percussió'], ['Arpa', 'arpes'], ['Tecla', 'teclats'], ['Cor', 'cor']]],
];
const NAMES = new Map(SECTIONS.flatMap(([, list]) => list));
export const secName = (a) => NAMES.get(a) || a;
export const secLong = (a) => !a ? 'sense indicar' : NAMES.has(a) ? `${a} (${NAMES.get(a)})` : a;
export const capOf = (a) => { const n = a ? secName(a) : 'secció'; return `cap ${/^[aeiouàèéíòóúh]/i.test(n) ? 'd\'' : 'de '}${n}`; };

// Tria una secció. Retorna l'abreviatura, o null si es tanca sense triar.
export function pickSection(current) {
  return new Promise((ok) => {
    let out = null, other = false; const d = $('secDlg');
    const choose = (a) => { out = a; d.close(); };
    $('secList').replaceChildren(...SECTIONS.flatMap(([title, list]) => [el('h3', { textContent: title }), el('div', { className: 'secs' }, ...list.map(([a, n]) => {
      const b = el('button', { onclick: () => choose(a) }, el('b', { textContent: a }), el('span', { textContent: n })); b.dataset.sec = a; b.setAttribute('aria-pressed', a === current); return b;
    }))]), el('button', { className: 'btn line', textContent: 'Una altra…', onclick: () => { other = true; d.close(); } }));
    d.addEventListener('close', async () => ok(other ? (await ask('Nom de la secció', NAMES.has(current) ? '' : current || ''))?.slice(0, 24) || null : out), { once: true });
    d.showModal();
  });
}
