// Transport amb Firebase: Firestore (dades i partitura) i entrada anònima. Vegeu el contracte a transport.js.
import { groupOf } from './invite.js';
import { newer, norm } from './merge.js';
import { initializeApp } from '../vendor/firebase-app.js';
import { initializeAuth, indexedDBLocalPersistence, signInAnonymously, connectAuthEmulator } from '../vendor/firebase-auth.js';
import { getFirestore, connectFirestoreEmulator, doc, collection, getDoc, getDocsFromServer, getDocFromServer, setDoc, updateDoc, deleteDoc, writeBatch, onSnapshot, query, limit as first, enableNetwork, disableNetwork, Bytes } from '../vendor/firebase-firestore.js';

const LISTED = ['name', 'title', 'sec', 'by', 't', 'closed', 'prod'];
const listed = (d) => Object.fromEntries(LISTED.map((k) => [k, d[k] ?? null]));
const PART = 900_000, MAX = 25e6;
const BEAT = 5 * 60_000; // presència dels músics: poques escriptures per no gastar la quota gratuïta
// El batec del cap: cada PACE, si hi ha algú més, i només quan tot el que ha fet ja és al servidor. Qui el rep sap que ho té tot; si en passen LATE sense cap, és que no està sincronitzat amb el cap.
// Amb 10 dispositius i 3 hores són unes 1.350 escriptures i 13.500 lectures (el pla gratuït en dona 20.000 i 50.000 al dia).
const PACE = 8000, LATE = 15000, ALONE = 30000;

// Els punts viatgen com a text: una llista de números crearia milers d'entrades d'índex.
const pack = (a) => ({ ...a, ...(a.pts && { pts: a.pts.join(' ') }), ...(a.d && { d: JSON.stringify(a.d) }) });
const json = (t) => { try { return JSON.parse(t); } catch { return null; } };
const unpack = (a) => ({ ...a, ...(typeof a.pts === 'string' && { pts: a.pts.split(' ').map(Number) }), ...(typeof a.d === 'string' && { d: json(a.d) }) });

export class FirebaseTransport {
  static async connect(config, emulator) {
    const t = new FirebaseTransport(), app = initializeApp(config);
    t.auth = initializeAuth(app, { persistence: indexedDBLocalPersistence });
    t.fs = getFirestore(app);
    if (emulator) { connectAuthEmulator(t.auth, `http://127.0.0.1:${emulator.auth}`, { disableWarnings: true }); connectFirestoreEmulator(t.fs, '127.0.0.1', emulator.firestore); }
    t.flying = new Map(); t.groups = new Map(); t.gcs = new Map(); // assaig → grup, i invitació amb què s'ha trobat
    await t.auth.authStateReady();
    await t.sign(); t.me = t.uid;
    return t;
  }
  async sign() { if (!this.auth.currentUser) await signInAnonymously(this.auth); this.uid = this.auth.currentUser.uid; }
  at(code, ...p) { return doc(this.fs, 'sessions', code, ...p); }
  anns(code) { return collection(this.fs, 'sessions', code, 'anns'); }

  ping() { return getDocFromServer(this.at('00000')); }
  async getSession(code) {
    let s; try { s = await getDocFromServer(this.at(code)); } catch (e) { if (e.code !== 'permission-denied' || !await this.admit(code)) throw e; s = await getDocFromServer(this.at(code)); }
    if (!s.exists()) return null; this.groups.set(code, s.data().group); return s.data();
  }
  // Una producció recuperada amb una altra plantilla demana la invitació nova: s'ensenya la que es té. Diu si val.
  async admit(code) {
    for (const gc of new Set([this.gcs.get(code), ...(this.codes || [])])) if (gc) try { await setDoc(this.at(code, 'members', this.uid), { gc }); return true; } catch (e) { if (e.code !== 'permission-denied') throw e; }
    return false;
  }
  // Escolta; si no la deixen passar, ensenya la invitació i ho torna a provar una vegada.
  hear(code, sub, err) {
    let stop, off = false, n = 0;
    const go = () => { stop = sub(async (e) => { if (e.code === 'permission-denied' && !n++ && await this.admit(code).catch(() => false)) { if (!off) go(); } else if (!off) err(e); }, n); }; go();
    return () => { off = true; stop(); };
  }
  // Recuperar amb un altre cap o una altra plantilla: clau i invitació noves, tot alhora. La partitura, les indicacions i els identificadors no es toquen.
  async rekey(code, { pin, group, patch }) {
    const now = (await getDocFromServer(this.at(code))).data(), b = writeBatch(this.fs), row = (g) => doc(this.fs, 'groups', g, 'rooms', code);
    b.update(this.at(code, 'private', 'key'), { pin }); b.set(this.at(code, 'leaders', this.uid), { pin }); b.update(this.at(code), { ...patch, group });
    if (now.pdf) b.set(row(group), listed({ ...now, ...patch })); if (now.group && now.group !== group) b.delete(row(now.group));
    await b.commit(); this.groups.set(code, group);
  }
  async createSession(code, info, pin) {
    const b = writeBatch(this.fs);
    b.set(this.at(code), { ...info, owner: this.uid }); this.groups.set(code, info.group);
    b.set(this.at(code, 'private', 'key'), { pin });
    b.set(this.at(code, 'leaders', this.uid), { pin });
    await b.commit();
  }
  async claim(code, pin) {
    try { await setDoc(this.at(code, 'leaders', this.uid), { pin }); return true; }
    catch (e) { if (e.code === 'permission-denied') return false; throw e; }
  }
  // La llista d'assajos és a part, sota la invitació de la producció: només la veu qui la té. Un assaig hi surt quan ja té la partitura penjada.
  async patchSession(code, d) {
    if (!LISTED.some((k) => k in d) && !('pdf' in d)) return updateDoc(this.at(code), d);
    if (!this.groups.has(code)) await this.getSession(code);
    const b = writeBatch(this.fs), g = this.groups.get(code); b.update(this.at(code), d);
    if (g) { const now = { ...(await getDoc(this.at(code))).data(), ...d }; b.set(doc(this.fs, 'groups', g, 'rooms', code), listed(now)); }
    return b.commit();
  }
  async listAnns(code) { return (await getDocsFromServer(this.anns(code))).docs.map((x) => unpack(x.data())); }
  // Una llista per a cada invitació que té aquest dispositiu (codes). fn(files, de la memòria?, hi són totes?)
  list(code) { return collection(this.fs, 'groups', groupOf(code), 'rooms'); }
  rows(q, gc) { return q.docs.map((d) => { this.gcs.set(d.id, gc); return { ...d.data(), code: d.id, gc }; }); }
  async look(code) { return this.rows(await getDocsFromServer(this.list(code)), code); }
  rooms(fn) {
    const codes = this.codes || [], got = new Map(); if (!codes.length) { fn([], false, true); return () => {}; }
    const put = (c, rows, cached) => { got.set(c, { rows, cached }); const l = [...got.values()]; fn(l.flatMap((x) => x.rows), l.some((x) => x.cached), l.length === codes.length); };
    const stops = codes.map((c) => onSnapshot(this.asleep?.(c) ? query(this.list(c), first(1)) : this.list(c), { includeMetadataChanges: true }, (q) => put(c, this.rows(q, c), q.metadata.fromCache), () => put(c, got.get(c)?.rows || [], false)));
    return () => stops.forEach((f) => f());
  }

  // Sense xarxa, el SDK guarda l'escriptura i la promesa queda oberta: en reintentar es reaprofita la mateixa.
  once(key, fn) {
    if (!this.flying.has(key)) this.flying.set(key, fn().finally(() => this.flying.delete(key)));
    return this.flying.get(key);
  }
  // rev: número de revisió de la capa compartida. Va en el mateix lot que les marques: així qui les rep sap si són més noves que les que té d'un altre camí.
  write(code, ops, rev) {
    return this.once(code + ops.map((o) => [o.id, o.ann.n, o.ann.re, o.ann.del].join('.')).join(), async () => {
      try { await this.put(code, ops, rev); } catch (e) {
        if (e.code !== 'permission-denied') throw e;
        // Les regles no deixen passar una versió antiga damunt d'una de nova. Es mira què hi ha i s'envia només el que encara mana; si res no ha canviat, és que no hi ha permís.
        const left = newer(ops.map((o) => o.ann), (await this.listAnns(code)).map(norm).filter(Boolean)); if (left.length === ops.length) throw e;
        if (left.length) await this.put(code, left, rev);
      }
    });
  }
  put(code, ops, rev) {
    const b = writeBatch(this.fs), col = this.anns(code);
    for (const o of ops) b.set(doc(col, o.id), pack(o.ann));
    if (rev) b.update(this.at(code), { rev });
    return b.commit();
  }
  watch(code, on) {
    const live = { includeMetadataChanges: true };
    const err = (e) => on.error({ code: e.code });
    // Després d'un tall, el SDK pot trigar fins a un minut a tornar-ho a provar. Aquí se l'hi empeny abans, cada cop més espaiat per no tallar una connexió lenta.
    let up = false, wait = 5, n = 0; const again = () => { wait = 5; n = 0; };
    const push = setInterval(() => { if (up || !navigator.onLine || (document.visibilityState !== 'visible' && !this.eager)) return again(); if (++n < wait) return; n = 0; wait = Math.min(wait * 2, 40); this.kick(); }, 1000);
    const now = () => { if (!up && navigator.onLine && document.visibilityState === 'visible') { again(); this.kick(); } }; addEventListener('online', now); document.addEventListener('visibilitychange', now);
    // Les marques i la revisió són dues lectures; el SDK les dona del mateix moment, una darrere l'altra. S'avisa un sol cop, amb totes dues.
    let d, q, soon; const both = () => { soon ??= setTimeout(() => { soon = undefined; if (!d || !q) return; const cached = d.metadata.fromCache || q.metadata.fromCache || d.metadata.hasPendingWrites || q.metadata.hasPendingWrites; on.anns(q.docs.map((x) => unpack(x.data())), cached, d.data()?.rev || 0, d.exists() ? d.data() : null); }); };
    const stop = this.hear(code, (err) => { const u1 = onSnapshot(this.at(code), live, (s) => { d = s; up = !s.metadata.fromCache; on.online?.(up); if (s.exists()) { this.groups.set(code, s.data().group); on.session(s.data(), s.metadata.fromCache); } both(); }, err);
    const u2 = onSnapshot(this.anns(code), live, (s) => { q = s; both(); }, () => {}); return () => { u1(); u2(); }; }, err);
    return () => { stop(); clearInterval(push); clearTimeout(soon); removeEventListener('online', now); document.removeEventListener('visibilitychange', now); };
  }
  kick() { return disableNetwork(this.fs).then(() => enableNetwork(this.fs)).catch(() => {}); }

  async putPdf(code, hash, blob) {
    if (blob.size > MAX) throw { code: 'too_large' };
    const u = new Uint8Array(await blob.arrayBuffer()), n = Math.ceil(u.length / PART);
    for (let i = 0; i < n; i += 4) await Promise.all([0, 1, 2, 3].filter((k) => i + k < n).map((k) =>
      setDoc(this.at(code, 'pdf', String(i + k)), { d: Bytes.fromUint8Array(u.slice((i + k) * PART, (i + k + 1) * PART)) })));
    return { parts: n, bytes: u.length };
  }
  async getPdf(code, ref) {
    const parts = await Promise.all(Array.from({ length: ref.parts }, (_, i) => getDoc(this.at(code, 'pdf', String(i)))));
    const out = new Uint8Array(ref.bytes); let at = 0;
    for (const p of parts) { if (!p.exists()) throw new Error('falta un tros de la partitura'); const u = p.data().d.toUint8Array(); out.set(u, at); at += u.length; }
    if (at !== ref.bytes) throw new Error('partitura incompleta');
    return out.buffer;
  }

  // on: peers(llista); lead(estat del cap: 'ok' | 'late' no en sabem res | 'gone' no hi és | 'wait' encara no se sap); beat(promesa): un batec enviat, per saber si hi ha connexió de debò;
  // clear(): tot el que ha fet el cap ja és al servidor?; check(): fa estona que no se sap res del cap, cal mirar si el tall és d'aquí.
  async channel(code, meta, on) {
    const me = this.at(code, 'people', this.uid), caps = new Map(), known = new Map(), cap = () => meta.role === 'cap', now = () => performance.now();
    let last = [], flying = false, sent = -1e9, soon = true, said, asked = -1e9, left = false;
    const beat = () => {
      flying = true; soon = false; sent = now();
      const p = setDoc(me, { name: (meta.name || '').slice(0, 30), role: meta.role, tow: meta.tow, t: Date.now() }); on.beat?.(p); p.catch(() => {}).finally(() => { flying = false; });
    };
    // El pas de pàgina del company: a l'instant i sense tocar l'hora (t), que voldria dir «soc el cap i ja ho he enviat tot». Si se'n passen moltes seguides, s'envia l'última.
    let turning = false, again = false;
    const turn = () => {
      if (left) return; if (turning) { again = true; return; } turning = true;
      updateDoc(me, { tow: meta.tow }).catch(() => { soon = true; }).finally(() => { turning = false; if (again) { again = false; turn(); } });
    };
    const here = (p) => p.me || Date.now() - p.t < BEAT * 2.2;
    const tell = () => on.peers(last.filter(here).sort((a, b) => (a.role === 'cap' ? 0 : 1) - (b.role === 'cap' ? 0 : 1)));
    // Un batec compta si segueix de prop l'anterior: després d'un tall, el primer que arriba pot ser vell. Aleshores es fa un senyal al cap, que contesta de seguida.
    const listen = () => {
      const t = now(), there = new Set();
      for (const p of last) if (p.role === 'cap' && !p.me) {
        const c = caps.get(p.id); there.add(p.id);
        if (!c) { if (here(p)) caps.set(p.id, { t: p.t, at: t, since: t, ok: false }); } else if (c.t !== p.t) { const near = t - c.at < LATE; Object.assign(c, { t: p.t, at: t, ok: near }); if (!near) soon = true; }
      }
      for (const id of caps.keys()) if (!there.has(id)) caps.delete(id);
    };
    const lead = () => {
      const t = now(), l = [...caps.values()]; for (const c of l) if (t - c.at > LATE) c.ok = false;
      const v = !l.length ? 'gone' : l.every((c) => c.ok) ? 'ok' : l.some((c) => !c.ok && t - c.since > LATE) ? 'late' : 'wait';
      if (v !== said) { said = v; on.lead?.(v); if (v === 'late') asked = -1e9; }
      if (!cap() && (v === 'late' || v === 'gone') && document.visibilityState === 'visible' && t - asked > (v === 'late' ? 30000 : 60000)) { if (asked < 0 && v === 'gone') asked = t; else { asked = t; on.check?.(); } }
    };
    const step = () => {
      if (left) return; if (heard) lead(); if (flying) return;
      const wait = soon ? 1500 : !cap() ? BEAT : last.some((p) => !p.me && here(p)) ? PACE : ALONE;
      if (now() - sent >= wait && (cap() ? on.clear?.() ?? true : soon || document.visibilityState === 'visible')) beat();
    };
    let heard = false; beat();
    const timer = setInterval(step, 1000), slow = setInterval(tell, BEAT);
    const stop = this.hear(code, (err, n) => { soon ||= n > 0; return onSnapshot(collection(this.fs, 'sessions', code, 'people'), (q) => {
      last = q.docs.map((d) => ({ me: d.id === this.uid, id: d.id, tow: d.data().tow || null, name: String(d.data().name || ''), role: d.data().role, t: d.data().t }));
      if (!q.metadata.fromCache) { heard = true; listen(); lead(); }
      // El cap contesta de seguida als músics que entren o que tornen.
      for (const p of last) { if (cap() && !p.me && p.role !== 'cap' && known.get(p.id) !== p.t) soon = true; known.set(p.id, p.t); }
      tell(); step();
    }, err); }, () => {});
    const bye = () => { deleteDoc(me).catch(() => {}); };
    const back = (e) => { if (e.persisted) soon = true; }, seen = () => { if (document.visibilityState === 'visible') { soon = true; step(); } };
    addEventListener('pagehide', bye); addEventListener('pageshow', back); document.addEventListener('visibilitychange', seen);
    // Les anotacions i la pàgina ja arriben al moment pel flux de la base de dades: no cal cap altre canal.
    return { emit() {}, meta(m, quick) { meta = m; if (quick) turn(); else { soon = true; step(); } }, leave() { left = true; clearInterval(timer); clearInterval(slow); stop(); removeEventListener('pagehide', bye); removeEventListener('pageshow', back); document.removeEventListener('visibilitychange', seen); bye(); } };
  }
}
