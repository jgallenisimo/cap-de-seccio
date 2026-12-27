// Fusió d'indicacions compartides, una per una. No sap res de xarxes ni de pantalles: només diu, de dues versions de la mateixa indicació, quina mana.
//
// Cada indicació del cap porta, a més del dibuix (geometry.js):
//   id: no canvia mai, tampoc quan el cap la modifica
//   n:  versió. Puja d'un en un i no depèn de cap rellotge. Les fetes amb versions antigues de l'app no en porten: compten com la 1
//   by: dispositiu que l'ha escrit. Desempata si dos caps la canvien alhora
//   del: esborrada. En queda la fitxa sense dibuix, perquè una còpia antiga no la pugui fer tornar
//   re: quantes vegades s'ha recuperat d'un esborrat (el «Desfés» del cap). Un canvi fet sense saber que s'havia esborrat no la recupera
//
// L'ordre és total: tothom arriba al mateix resultat, rebi els canvis en l'ordre que els rebi. Les regles de Firestore (firestore.rules) fan la mateixa comparació.
import { clean } from './geometry.js';

const int = (v, d) => Number.isInteger(v) && v >= 0 && v < 1e9 ? v : d;
export const ver = (a) => int(a?.n, 1);
const key = (a) => [int(a.re, 0), a.del ? 1 : 0, ver(a), typeof a.by === 'string' ? a.by : ''];
/** > 0 si mana a, < 0 si mana b, 0 si són la mateixa versió. */
export function order(a, b) {
  const x = key(a), y = key(b);
  for (let i = 0; i < 4; i++) if (x[i] !== y[i]) return x[i] > y[i] ? 1 : -1;
  return 0;
}
export const beats = (a, b) => !b || order(a, b) > 0;

const stamp = (b, n, by, re) => { b.n = n; if (by) b.by = by; else delete b.by; if (re) b.re = re; else delete b.re; return b; };
/** Tot el que arriba de fora passa per aquí. */
export function norm(a) {
  if (a?.del) return typeof a.id === 'string' && /^[\w-]{1,40}$/.test(a.id) ? stamp({ v: 1, id: a.id, del: true }, ver(a), typeof a.by === 'string' ? a.by.slice(0, 40) : '', int(a.re, 0)) : null;
  const b = clean(a); if (!b || a.n === undefined) return b;
  return stamp(b, ver(a), typeof a.by === 'string' ? a.by.slice(0, 40) : '', int(a.re, 0));
}
/** El cap escriu una indicació: nova, modificada (cur és la que hi havia) o recuperada (cur era esborrada). */
export const next = (a, cur, by) => stamp({ ...a }, cur ? ver(cur) + 1 : 1, by, cur ? int(cur.re, 0) + (cur.del ? 1 : 0) : 0);
/** El cap n'esborra una. */
export const tomb = (id, cur, by) => stamp({ v: 1, id, del: true }, cur ? ver(cur) + 1 : 2, by, cur ? int(cur.re, 0) : 0);

/** Posa a `all` (id → versió) el que mana de `list`. Diu quantes han canviat. Que en falti una a la llista no vol dir mai que s'hagi esborrat. */
export function join(all, list) { let n = 0; for (const a of list) if (beats(a, all.get(a.id))) { all.set(a.id, a); n++; } return n; }
/** El que `mine` té més nou que `theirs`: el que cal enviar-hi. */
export function newer(mine, theirs) { const t = new Map(theirs.map((a) => [a.id, a])); return mine.filter((a) => beats(a, t.get(a.id))).map((a) => ({ id: a.id, ann: a })); }
export const alive = (list) => list.filter((a) => a && !a.del);

/** El dibuix, resumit. Si no canvia, la decisió del músic continua valent encara que canviï la versió. */
export function sig(a) {
  const s = JSON.stringify([a.page, a.type, a.c, a.w, a.pts || 0, a.x ?? 0, a.y ?? 0, a.text || 0, a.sym || 0, a.o || 0, a.d || 0, a.lw || 0]); let h = 2166136261, k = 5381;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h = Math.imul(h ^ c, 16777619); k = (Math.imul(k, 33) + c) | 0; }
  return (h >>> 0).toString(36) + (k >>> 0).toString(36);
}
// El que ha decidit el músic, desat com a «ok:DIBUIX». Les decisions antigues no duen dibuix i valen per a la primera versió.
export const verdict = (value, a) => value + ':' + sig(a);
/** 'ok' incorporada, 'no' descartada, 'gone' incorporada i després revocada; res si encara està per decidir o el cap l'ha canviada. */
export function fate(dec, a) { const s = dec?.[a.id]; if (!s) return undefined; const [v, g] = s.split(':'); return (g ? g === sig(a) : ver(a) === 1) ? v : undefined; }
