// Transport: l'única peça que sap com viatgen les dades. La resta de l'app només coneix
// aquests mètodes, i per canviar de servei (p. ex. Firebase) n'hi ha prou amb una altra classe igual.
//
//   getSession(code) → dades | null        createSession(code, dades, clau)      claim(code, clau) → bool      patchSession(code, dades)
//   watch(code, {session, anns, error, online?}, còpia(), clau) → aturar()   (còpia i clau: només per refer l'assaig en un altre servidor)
//   write(code, [{id, ann}]): desa un lot d'indicacions, també les esborrades (ann.del, vegeu merge.js); es pot repetir sense perill
//   me: identificador d'aquest dispositiu, el mateix que surt a la llista de presents
//   putPdf(code, hash, blob) → ref         getPdf(code, ref) → ArrayBuffer
//   channel(code, meta, {ann, del, page, poke, peers, online, lead?}) → {emit(tema, dades), meta(meta, de seguida?), leave()}
//   rooms(fn) → aturar()  (opcional: avisa amb la llista d'assajos [{code, name, title, sec, by, t, closed, n?, lead?}])
//   listAnns(code) → [ann]  (opcional: només si el flux pot perdre canvis)

import * as store from './store.js';
import { uid } from './ui.js';

export class ClaudeTransport {
  static async connect() {
    if (!window.claude?.use) return null;
    const [db, room, assets] = await Promise.all(['db', 'room', 'assets'].map((n) => window.claude.use(n).catch(() => null)));
    if (!db) return null;
    let me = await store.get('device'); if (!me) await store.set('device', me = uid());
    return Object.assign(new ClaudeTransport(), { db, room, assets, me });
  }
  doc(code) { return this.db.doc('sessions/' + code); }
  anns(code) { return this.db.collection('sessions/' + code + '/anns'); }
  async getSession(code) { const s = await this.doc(code).get(); return s.exists ? s.data() : null; }
  rooms(fn) { return this.db.collection('sessions').onSnapshot((q) => fn(q.docs.map((d) => { const { name, title, sec, by, t, closed, prod } = d.data(); return { code: d.id, name, title, sec, by, t, closed, prod }; })), () => {}); }
  createSession(code, d, pin) { return this.doc(code).set({ ...d, pin }); }
  async claim(code, pin) { return (await this.getSession(code))?.pin === pin; }
  patchSession(code, d) { return this.doc(code).update(d); }
  async write(code, ops) {
    const todo = [...ops], col = this.anns(code);
    const lane = async () => { for (let o; (o = todo.shift());) await col.doc(o.id).set(o.ann); };
    await Promise.all(Array.from({ length: Math.min(6, ops.length) }, lane));
  }
  async listAnns(code) { return (await this.anns(code).get()).docs.map((d) => d.data()); }
  watch(code, on) {
    const u1 = this.doc(code).onSnapshot((s) => s.exists && on.session(s.data(), s.metadata.fromCache), on.error);
    const u2 = this.anns(code).onSnapshot((q) => on.anns(q.docs.map((d) => d.data()), q.metadata.fromCache), on.error);
    return () => { u1(); u2(); };
  }
  async putPdf(code, hash, blob) {
    const row = this.db.doc('pdfs/' + hash), old = await row.get();
    if (old.exists) return old.data().asset;
    if (!this.assets) throw { code: 'no_upload' };
    const { id } = await this.assets.upload(blob, { type: 'application/pdf' });
    await row.set({ asset: id, bytes: blob.size, t: Date.now() });
    return id;
  }
  async getPdf(code, ref) {
    const r = await fetch('/_blob/' + ref);
    if (!r.ok) throw new Error('pdf ' + r.status);
    return r.arrayBuffer();
  }
  async channel(code, meta, on) {
    const none = { emit() {}, meta() {}, leave() {} };
    if (!this.room) return none;
    let r;
    try { r = await this.room.join('s-' + code.toLowerCase()); } catch { return none; }
    for (const topic of ['ann', 'del', 'page', 'poke']) r.on(topic, (m) => { if (!m.sameTab) on[topic](m.data); }, () => {});
    r.onPeers(({ peers }) => on.peers(peers.map((p) => ({ me: p.sameTab, id: p.presence.id, tow: p.presence.tow || null, name: String(p.presence.name || ''), role: p.presence.role }))), () => {});
    r.onConnection(on.online, () => on.online(false));
    const say = (m) => r.presence({ ...m, id: this.me }).catch(() => {});
    say(meta);
    return {
      meta: say,
      emit: (topic, data) => {
        // El canal admet 4 KB: si l'anotació és més gran, s'avisa i cadascú la llegeix de la base de dades.
        const big = new TextEncoder().encode(JSON.stringify(data)).length > 3900;
        r.emit(big ? 'poke' : topic, big ? {} : data).catch(() => {});
      },
      leave: () => r.leave().catch(() => {}),
    };
  }
}
