// Els dos camins alhora: internet (Firebase) i un Android de la secció sense internet (local.js, i direct.js des d'una web https).
// Una producció és la mateixa pels dos costats. Cada lot de marques del cap porta un número de revisió que només creix:
//   - qui rep les marques només fa cas del camí que va més al dia, i una còpia endarrerida no pot esborrar res;
//   - el cap posa al dia el camí que s'ha quedat enrere, comparant-lo amb la seva còpia. No hi ha cap cua a part que es pugui perdre.
import * as store from './store.js';
import { LocalTransport } from './local.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const limit = (p, ms) => Promise.race([p, wait(ms).then(() => { throw { code: 'offline' }; })]);
const any = (list) => Promise.any(list).catch((e) => { const l = e.errors || []; throw l.find((x) => x?.code && x.code !== 'offline') || l[0] || { code: 'offline' }; });
const INFO = ['name', 'title', 'sec', 'by', 'closed', 'prod', 'drv', 'ir'];
const same = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());

export class HybridTransport {
  static async connect({ cloud, serve, direct }) {
    const t = new HybridTransport(); t.groups = !!cloud; t.pins = new Map(); t.claimed = new Set();
    t.near = await LocalTransport.connect(serve, direct); t.me = t.near.me;
    // Buscar un Android a la wifi només quan pot fer falta, i mai per primera vegada amb una partitura oberta: el navegador podria demanar permís.
    t.near.may = () => !t.rest && (t.near.last.length > 0 || (!t.cloudUp && !t.room)); t.near.pace = () => t.cloudUp ? 8000 : t.near.last.length ? 3000 : 6000; t.near.few = () => t.cloudUp;
    t.near.state(() => { t.say(); t.relist(); });
    if (cloud) await Promise.race([t.reachCloud(cloud), t.near.up, wait(6000)]);
    return t;
  }
  async reachCloud(cloud) {
    for (;;) {
      try { this.cloud = await cloud(); break; } catch (e) { console.warn('internet', e); await Promise.race([wait(20000), new Promise((r) => addEventListener('online', r, { once: true }))]); }
    }
    this.cloud.codes = this.wanted; if (this.me !== this.cloud.me) { this.me = this.near.me = this.cloud.me; store.set('device', this.me); if (this.near.live) this.near.enter(); }
    addEventListener('offline', () => this.setCloud(false)); addEventListener('online', () => this.probe()); setInterval(() => this.probe(), 10000); await this.probe();
    this.relist(); if (this.room) this.joinCloud(this.room);
  }
  // Tenir wifi no vol dir tenir internet: es comprova preguntant-ho al servei, i només mentre no se sap que n'hi ha.
  async probe() {
    if (this.rest || this.cloudUp || this.probing || !navigator.onLine || document.visibilityState !== 'visible') return; this.probing = true;
    if (await limit(this.cloud.ping(), 5000).then(() => true, () => false)) this.setCloud(true); this.probing = false;
  }
  setCloud(v) { if (v === !!this.cloudUp) return; this.cloudUp = v; this.say(); if (v) this.onCloud?.(); }
  get reach() { return this.near.live || !!this.cloudUp; }
  state(fn) { this.tell = fn; this.say(); }
  say() { this.tell?.(this.reach, this.cloudUp ? 'Connectat' : this.near.live && !this.near.serve ? 'Connectat sense internet' : this.near.live ? 'A punt, sense internet' : 'Sense connexió. Les partitures del dispositiu funcionen igualment.'); }
  set codes(l) { this.wanted = l; if (this.cloud) { this.cloud.codes = l; this.relist(); } } // les invitacions que té aquest dispositiu
  look(code) { return this.cloud ? limit(this.cloud.look(code), 10000) : Promise.reject({ code: 'offline' }); }

  // --- la llista de produccions ---
  rooms(fn) {
    const l = this.listing = { fn, near: [], cloud: [], ready: !this.groups }; const give = setTimeout(() => { l.ready = true; this.mix(l); }, 5000);
    l.stop = this.near.rooms((x) => { l.near = x; this.mix(l); }); this.relist();
    return () => { clearTimeout(give); l.stop(); this.listening?.(); this.listening = null; if (this.listing === l) this.listing = null; };
  }
  relist() {
    const l = this.listing; if (!l || !this.cloud) return; this.listening?.(); this.listening = null;
    if (!this.wanted?.length) { l.cloud = []; l.ready = true; return this.mix(l); }
    // En començar a escoltar, la primera resposta pot venir de la memòria encara que hi hagi internet: només compta si dura.
    let lost; const stop = this.cloud.rooms((x, cached, whole) => { clearTimeout(lost); if (cached) lost = setTimeout(() => this.setCloud(false), 4000); else this.setCloud(true); if ((cached || !whole) && !x.length) return; l.cloud = x; l.ready ||= whole; this.mix(l); });
    this.listening = () => { clearTimeout(lost); stop(); };
  }
  mix(l) {
    if (l !== this.listing || (!l.ready && !l.near.length)) return; const m = new Map(l.cloud.map((r) => [r.code, r]));
    for (const r of l.near) { const c = m.get(r.code); m.set(r.code, c ? { ...r, ...c, n: r.n, lead: r.lead } : r); } l.fn([...m.values()]);
  }

  // --- una partitura ---
  async getSession(code) {
    let asked = false; const ask = async (p) => { const x = await p; asked = true; return x; };
    if (this.near.live) try { const x = await limit(ask(this.near.getSession(code)), 7000); if (x) return x; } catch { /* es mira per internet */ }
    if (this.cloud && this.cloudUp) try { return await limit(ask(this.cloud.getSession(code)), 10000); } catch (e) { this.setCloud(false); if (!asked) throw e; }
    if (!asked) throw { code: 'offline' }; return null;
  }
  paths(near, cloud) { const l = []; if (this.near.live) l.push(near()); if (this.cloud && this.cloudUp) l.push(cloud()); return l.length ? any(l) : Promise.reject({ code: 'offline' }); }
  async createSession(code, info, pin) {
    this.pins.set(code, pin); const d = { ...info, ir: Date.now() };
    await this.paths(() => limit(this.near.createSession(code, d, pin), 9000), () => limit(this.cloud.createSession(code, d, pin).then(() => this.claimed.add(code)), 15000));
  }
  async putPdf(code, hash, blob) {
    const l = []; if (this.near.live) l.push(this.near.putPdf(code, hash, blob)); if (this.cloud && this.claimed.has(code)) l.push(this.cloud.putPdf(code, hash, blob));
    const r = await Promise.allSettled(l), good = r.filter((x) => x.status === 'fulfilled').map((x) => x.value); if (!good.length) throw r[0]?.reason || { code: 'offline' };
    return good.find((x) => typeof x === 'object') || good[0];
  }
  async getPdf(code, ref) {
    if (this.near.live) try { return await this.near.getPdf(code); } catch { /* per internet */ }
    if (!this.cloud || typeof ref !== 'object') throw { code: 'offline' }; return this.cloud.getPdf(code, ref);
  }
  async claim(code, pin) {
    const no = (e) => { if (e?.code === 'not_found') return false; throw e; }, l = [];
    if (this.near.live) l.push(this.near.claim(code, pin).catch(no)); if (this.cloud && this.cloudUp) l.push(limit(this.cloud.claim(code, pin), 10000).then((v) => { if (v) this.claimed.add(code); return v; }));
    const r = (await Promise.allSettled(l)).filter((x) => x.status === 'fulfilled'); if (!r.length) throw { code: 'offline' };
    const ok = r.some((x) => x.value); if (ok) this.pins.set(code, pin); return ok;
  }
  // El cap hi posa la data del canvi (ir); la pàgina ja porta la seva (pt).
  patchSession(code, d) {
    const x = this.pins.has(code) && Object.keys(d).some((k) => k !== 'page' && k !== 'pt') ? { ...d, ir: Date.now() } : d;
    return this.paths(() => this.near.patchSession(code, x), () => this.cloud.patchSession(code, x));
  }
  async write(code, ops) {
    const h = this.room?.code === code ? this.room : null; if (!h || h.rev === undefined) throw { code: 'offline' };
    if (h.settling) await Promise.race([h.settling, wait(3000)]);
    const rev = Math.max(Date.now(), h.rev + 1, (h.sent || 0) + 1), l = []; h.sent = rev;
    if (this.near.live && this.near.room?.map) l.push(this.near.write(code, ops, rev));
    if (h.cloudUp && h.settled && !h.settling) { h.seen = null; h.flying = (h.flying || 0) + 1; l.push(this.confirm(h, this.cloud.write(code, ops, rev)).finally(() => { h.flying--; })); } // el que se sabia d'internet ja no val: cal tornar-ho a llegir
    if (!l.length) throw { code: 'offline' }; await any(l);
  }

  // El SDK pot trigar molt a adonar-se d'un tall. Si una escriptura no es confirma, es dona per caigut fins que ho faci.
  confirm(h, p) {
    const t = setTimeout(() => { h.cloudUp = false; this.setCloud(false); this.up(h); }, 4000);
    const back = () => { clearTimeout(t); if (!h.closed && !h.cloudUp) { h.cloudUp = true; this.setCloud(true); this.up(h); this.settle(h); } };
    return p.then(back, (e) => { clearTimeout(t); throw e; });
  }

  watch(code, on, copy, pin) {
    const h = this.room = { code, on, copy, pin, chans: {} }; if (pin) this.pins.set(code, pin);
    h.start = store.get('shared:' + code).then((c) => { h.rev ??= c?.rev || 0; if (c?.rev) h.list = c.anns; });
    h.stopNear = this.near.watch(code, {
      session: (d) => this.info(h, d), online: (v) => { h.near = v; this.up(h); }, hold: (v) => { h.held = v; this.up(h); }, error() {},
      anns: (list, cached, rev) => this.accept(h, list, rev),
    }, copy, pin);
    on.online?.(false); if (this.cloud) this.joinCloud(h);
    return () => { if (this.room === h) this.room = null; h.closed = true; h.stopNear(); h.stopCloud?.(); clearInterval(h.timer); };
  }
  up(h) { if (h.closed) return; h.on.hold?.(!!h.held && !h.near && !h.cloudUp); const v = !!(h.near || h.cloudUp); if (v !== h.up) { h.up = v; h.on.online?.(v); } }
  // Una dada antiga d'un camí endarrerit no fa tornar enrere el que ja se sap per l'altre.
  info(h, d) { if (h.closed) return; if ((d.ir || 0) < (h.ir || 0)) { const { page, pt } = d; return h.on.session({ page, pt }); } h.ir = d.ir || 0; const { rev, ...x } = d; if (typeof x.pdf !== 'object' && typeof h.pdf === 'object') x.pdf = h.pdf; h.pdf = x.pdf; h.on.session(x); }
  accept(h, list, rev = 0) {
    if (h.closed || rev < (h.rev || 0)) return false; h.rev = rev; h.list = list; const n = this.near.room; if (n?.code === h.code) n.rev = rev; h.on.anns(list, false, rev);
    // El cap refresca l'Android que s'hagi quedat enrere.
    if (h.pin) { clearTimeout(h.lag); h.lag = setTimeout(() => { if (!h.closed && this.near.live && n?.map && n.srv < h.rev) this.near.enter(); }, 1500); }
    return true;
  }
  async joinCloud(h) {
    await h.start; if (h.closed || h.stopCloud) return;
    h.stopCloud = this.cloud.watch(h.code, {
      online: (v) => { h.cloudUp = v; this.setCloud(v); this.up(h); if (v) this.settle(h); },
      session: (d, cached) => { if (!cached) this.info(h, d); },
      error: (e) => { h.cloudUp = false; this.up(h); if (!this.near.live) h.on.error(e); },
      anns: (list, cached, rev, doc) => { if (cached || h.closed) return; h.seen = { list, rev, doc }; if (doc) this.accept(h, list, rev); store.set('cloud:' + h.code, rev); this.settle(h); },
    });
    if (h.chans.on) this.cloudChan(h); h.timer = setInterval(() => this.settle(h), 5000);
  }
  // El cap deixa la còpia d'internet igual que la seva: hi crea la producció si es va fer sense connexió, hi envia les marques que hi falten i la partitura.
  settle(h) {
    if (!h.pin || !h.cloudUp || !h.seen || h.settling || h.flying || h.closed) return; const { doc, rev } = h.seen, info = h.copy().info;
    const behind = !doc || rev < h.rev || (doc.ir || 0) < (h.ir || 0) || (doc.pt || 0) < (info.pt || 0) || (!doc.pdf || typeof doc.pdf !== 'object');
    if (!behind && this.claimed.has(h.code)) { h.settled = true; return; }
    const { list, seen } = h; h.seen = null;
    h.settling = this.repair(h.code, h.pin, info, list || [], h.rev, seen, h.ir).then(() => { h.settled = true; }, (e) => { h.seen ||= seen; console.warn('posar al dia internet', e); }).finally(() => { h.settling = null; });
  }
  async repair(code, pin, info, anns, rev, { list, rev: at, doc }, ir = 0) {
    const c = this.cloud, ok = (p) => limit(p, 30000), mine = Object.fromEntries(INFO.filter((k) => k in info).map((k) => [k, info[k]]));
    if (!doc) { const { pdf, rev: _, ...x } = info; await ok(c.createSession(code, { ...x, pdf: null, ...(this.groupFor && { group: x.group || await this.groupFor(x) }) }, pin)); this.claimed.add(code); }
    else if (!this.claimed.has(code)) { if (!(await ok(c.claim(code, pin)))) throw new Error('clau'); this.claimed.add(code); }
    if (rev > at) {
      const there = new Map(list.map((a) => [a.id, a])), here = new Map(anns.map((a) => [a.id, a])), ops = [];
      for (const [id, a] of here) if (!there.has(id) || !same(a, there.get(id))) ops.push({ id, ann: a }); for (const id of there.keys()) if (!here.has(id)) ops.push({ id, ann: null });
      // La revisió va amb l'últim lot: fins aleshores, ningú no pren per bona una còpia a mitges.
      for (let i = 0; i === 0 || i < ops.length; i += 200) await ok(c.write(code, ops.slice(i, i + 200), i + 200 >= ops.length ? rev : 0));
    }
    const patch = {}; if (doc && ir > (doc.ir || 0)) Object.assign(patch, mine, { ir }); if (doc && (info.pt || 0) > (doc.pt || 0)) Object.assign(patch, { page: info.page, pt: info.pt }); if (Object.keys(patch).length) await ok(c.patchSession(code, patch));
    if (typeof doc?.pdf !== 'object' || !doc.pdf) { const buf = await store.get('pdf:' + info.hash); if (buf) await limit(c.putPdf(code, info.hash, new Blob([buf])), 180000).then((pdf) => c.patchSession(code, { pdf })); }
  }
  // Les partitures del cap que no són obertes: el que s'hi va fer sense internet també hi puja.
  async catchUp(codes) {
    if (this.catching) return; this.catching = true;
    try {
      for (const code of codes) {
        if (!this.cloudUp || !this.cloud || this.room?.code === code) continue; const saved = await store.get('info:' + code), my = saved?.my; if (my?.role !== 'cap' || !my.pin) continue;
        const c = await store.get('shared:' + code), rev = c?.rev || 0, at = await store.get('cloud:' + code); if (at !== undefined && at !== null && at >= rev && typeof saved.info.pdf === 'object') continue;
        const doc = await limit(this.cloud.getSession(code), 10000), list = doc ? await limit(this.cloud.listAnns(code), 20000) : [];
        if (!doc || (doc.rev || 0) <= rev) await this.repair(code, my.pin, saved.info, c?.anns || [], rev, { list, rev: doc?.rev || 0, doc }, saved.info.ir || 0);
        const now = await limit(this.cloud.getSession(code), 10000); await store.set('cloud:' + code, Math.max(rev, now?.rev || 0)); if (now?.pdf && typeof now.pdf === 'object') { saved.info.pdf = now.pdf; await store.set('info:' + code, saved); }
      }
    } catch (e) { console.warn('posar al dia', e); } finally { this.catching = false; }
  }

  async channel(code, meta, on) {
    const h = this.room, peers = { near: [], cloud: [] }, c = h.chans = { on, meta };
    c.peers = (k) => (l) => { peers[k] = l; if (h.closed) return; const m = new Map(); for (const p of [...peers.near, ...peers.cloud]) if (!m.has(p.id)) m.set(p.id, p); on.peers([...m.values()].sort((a, b) => (b.role === 'cap') - (a.role === 'cap'))); };
    c.near = await this.near.channel(code, meta, { peers: c.peers('near'), online: (v) => { if (!v) c.peers('near')([]); } });
    if (this.cloud) this.cloudChan(h);
    return { emit() {}, meta(m) { c.meta = m; c.near.meta(m); c.cloud?.meta(m); }, leave() { c.left = true; c.near.leave(); c.cloud?.leave(); } };
  }
  async cloudChan(h) { const c = h.chans; if (c.cloud || c.busy) return; c.busy = true; const ch = await this.cloud.channel(h.code, c.meta, { peers: c.peers('cloud'), online() {} }); if (c.left) ch.leave(); else c.cloud = ch; }
}
