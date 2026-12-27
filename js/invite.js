// Cada producció té la seva invitació: un codi de 8 lletres i números, que és alhora el QR, l'enllaç (#p-…) i el que s'escriu a «Tinc un codi».
// Qui el té veu aquella producció i cap altra. A Firestore és el nom de la llista (groups/PRODUCCIO-codi): no es pot endevinar ni llistar.
import * as store from './store.js';
import { $, S, toast } from './ui.js';
import { lib, keepProd } from './library.js';
import { watchRooms } from './rooms.js';

const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', MANY = 40;
export const rand = (n) => [...crypto.getRandomValues(new Uint32Array(n))].map((v) => ABC[v % ABC.length]).join('');
export const groupOf = (code) => 'PRODUCCIO-' + code;
export const codeOf = (group) => /^PRODUCCIO-([A-Z0-9]{8})$/.exec(group || '')?.[1] || null;
export const nice = (code) => code.slice(0, 4) + '-' + code.slice(4);
export const prodCode = (text) => /^([A-Z0-9]{4})-?([A-Z0-9]{4})$/.exec(text.toUpperCase().replace(/\s/g, ''))?.slice(1).join('') || null;

S.codes = []; let left = []; // les produccions on s'ha entrat, i les que s'han eliminat d'aquest dispositiu
const read = async () => { S.codes = (await store.get('codes')) || []; left = (await store.get('left')) || []; };
export const loadCodes = () => read().catch((e) => { console.warn('invitacions', e); S.codes = lib.prods.map((p) => p.gc).filter(Boolean); }); // l'app arrenca igualment
export const hasLeft = (code) => left.includes(code);
async function keep(change) {
  await read(); change(); S.codes = S.codes.filter((c, i) => i < MANY || lib.prods.some((p) => p.gc === c)); left = left.slice(0, MANY); // si no es pot llegir, no s'hi escriu al damunt
  await store.set('codes', S.codes); await store.set('left', left);
  if (S.tr?.groups) { S.tr.codes = S.codes; watchRooms(true); }
}
export const addCode = (code) => S.codes.includes(code) ? null : keep(() => { S.codes = [code, ...S.codes.filter((c) => c !== code)]; left = left.filter((c) => c !== code); });
export const dropCode = (code) => keep(() => { S.codes = S.codes.filter((c) => c !== code); left = [code, ...left.filter((c) => c !== code)]; });
// El codi d'una producció del cap: es fa el primer cop que cal i ja no canvia.
export async function codeFor(p) { if (!p.gc) await keepProd({ id: p.id, gc: rand(8) }); const { gc } = lib.prods.find((x) => x.id === p.id); await addCode(gc); return gc; }

export async function openInvite(p, link) {
  const code = await codeFor(p), url = link + '#p-' + code.toLowerCase(), { qr } = await import('./qr.js');
  $('invName').textContent = p.name; $('invCode').textContent = nice(code); $('invQr').replaceChildren(qr(url));
  $('invSend').onclick = async () => {
    if (navigator.share && matchMedia('(pointer:coarse)').matches) try { return await navigator.share({ title: 'Cap de secció', text: `${p.name}. Codi: ${nice(code)}`, url }); } catch (e) { if (e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(url); toast('Enllaç copiat.'); } catch { toast(url); }
  };
  $('inviteDlg').showModal();
}
