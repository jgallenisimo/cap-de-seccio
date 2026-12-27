// Els dos camins alhora: internet (Firebase) i un Android de la secció sense internet (local.js, i direct.js des d'una web https).
// Una producció és la mateixa pels dos costats. Les indicacions es fusionen una per una (merge.js), vinguin d'on vinguin i en l'ordre que sigui:
//   - una còpia endarrerida no pot esborrar ni ressuscitar res;
//   - el cap envia a cada camí les que hi falten o hi són antigues, comparant-lo amb la seva còpia. No hi ha cap cua a part que es pugui perdre.
import * as store from './store.js';
import { LocalTransport } from './local.js';
import { join, newer, norm } from './merge.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const limit = (p, ms) => Promise.race([p, wait(ms).then(() => { throw { code: 'offline' }; })]);
const any = (list) => Promise.any(list).catch((e) => { const l = e.errors || []; throw l.find((x) => x?.code && x.code !== 'offline') || l[0] || { code: 'offline' }; });
const INFO = ['name', 'title', 'sec', 'by', 'closed', 'prod', 'drv', 'ir'];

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
    this.cloud.codes = this.wanted; this.cloud.asleep = (gc) => this.asleep?.(gc); if (this.me !== this.cloud.me) { this.me = this.near.me = this.cloud.me; store.set('device', this.me); if (this.near.live) this.near.enter(); }
    addEventListener('offline', () => this.setCloud(false)); addEventListener('online', () => this.probe()); document.addEventListener('visibilitychange', () => this.probe()); setInterval(() => this.probe(), 10000); await this.probe();
    this.relist(); if (this.room) this.joinCloud(this.room);
  }
  // Tenir wifi no vol dir tenir internet: es comprova preguntant-ho al servei, i només mentre no se sap que n'hi ha.
  async probe() {
    if (this.rest || this.cloudUp || this.probing || !navigator.onLine || (document.visibilityState !== 'visible' && !this.room?.pin)) return; this.probing = true; // el cap pot tenir una altra app al davant i indicacions per enviar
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
    if (this.cloud && this.cloudUp) try { return await limit(ask(this.cloud.getSession(code)), 10000); } catch (e) { if (e?.code === 'permission-denied') throw e; this.setCloud(false); if (!asked) throw e; }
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
  // Clau i invitació noves (archive.js): només per internet, que és on es comprova qui mana.
  async rekey(code, d) { if (!this.cloud || !this.cloudUp) throw { code: 'offline' }; await this.cloud.rekey(code, d); this.pins.set(code, d.pin); this.claimed.add(code); if (this.near.live) this.near.patchSession(code, d.patch).catch(() => {}); }
  // La clau ja no val? Només és cert si la partitura hi és i el servei la refusa.
  async revoked(code, pin) {
    if (!this.cloud || !this.cloudUp) return false; let there = true; try { there = !!await limit(this.cloud.getSession(code), 10000); } catch (e) { if (e?.code !== 'permission-denied') throw e; }
    if (!there || await limit(this.cloud.claim(code, pin), 10000)) return false; this.pins.delete(code); this.claimed.delete(code); return true;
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
  confirm(h, p, ms = 4000) {
    const t = setTimeout(() => { if (h.closed) return; h.cloudUp = false; this.setCloud(false); this.up(h); this.cloud.kick(); }, ms); // la connexió vella pot no refer-se mai: se'n fa una de nova
    const back = () => { clearTimeout(t); if (!h.closed && !h.cloudUp) { h.cloudUp = true; this.setCloud(true); this.up(h); this.settle(h); } };
    return p.then(back, (e) => { clearTimeout(t); throw e; });
  }

  watch(code, on, copy, pin) {
    const h = this.room = { code, on, copy, pin, chans: {} }; if (pin) this.pins.set(code, pin);
    h.start = store.get('shared:' + code).then((c) => { h.rev ??= c?.rev || 0; });
    h.stopNear = this.near.watch(code, {
      session: (d) => this.info(h, d), online: (v) => { h.near = v; this.up(h); }, hold: (v) => { h.held = v; this.up(h); }, error() {},
      anns: (list, cached, rev) => this.accept(h, list, rev),
    }, copy, pin);
    if (this.cloud) this.cloud.eager = !!pin; on.online?.(false); if (this.cloud) this.joinCloud(h);
    return () => { if (this.room === h) this.room = null; h.closed = true; h.stopNear(); h.stopCloud?.(); clearInterval(h.timer); };
  }
  up(h) { if (h.closed) return; h.on.hold?.(!!h.held && !h.near && !h.cloudUp); const v = !!(h.near || h.cloudUp); if (v !== h.up) { h.up = v; h.on.online?.(v); } this.lead(h); }
  // Què se sap del cap, pel camí que sigui: a la wifi local ho diu el servidor; per internet, els seus batecs (firebase.js, channel).
  lead(h) { const c = h.chans; let v = h.near && c.nearCap ? 'ok' : h.cloudUp ? c.cap || 'wait' : h.near ? 'gone' : 'wait'; if (v === 'gone' && c.nearLost) v = 'late'; if (!h.closed && v !== h.lead) { h.lead = v; c.on?.lead?.(v); } }
  // El cap ja ho té tot a internet? Mentre no, no fa batec: qui el rep ha de poder confiar que no li falta res.
  clear(h) { return !h.pin || (!!h.settled && !h.settling && !h.flying && !(h.seen && newer(h.copy().anns, (h.seen.list || []).map(norm).filter(Boolean)).length)); }
  // Fa estona que no arriba res del cap: si internet no contesta, el tall és d'aquí i es torna a connectar.
  async check(h) {
    if (h.closed || !h.cloudUp) return; if (await limit(this.cloud.ping(), 5000).then(() => true, () => false) || h.closed || !h.cloudUp) return;
    h.cloudUp = false; this.setCloud(false); this.up(h); this.cloud.kick();
  }
  // Una dada antiga d'un camí endarrerit no fa tornar enrere el que ja se sap per l'altre.
  info(h, d) { if (h.closed) return; if ((d.ir || 0) < (h.ir || 0)) { const { page, pt } = d; return h.on.session({ page, pt }); } h.ir = d.ir || 0; const { rev, ...x } = d; if (typeof x.pdf !== 'object' && typeof h.pdf === 'object') x.pdf = h.pdf; h.pdf = x.pdf; h.on.session(x); }
  accept(h, list, rev = 0) {
    if (h.closed) return; h.on.anns(list, false, rev); h.rev = Math.max(h.rev || 0, rev); const n = this.near.room; if (n?.code === h.code) n.rev = h.rev;
    // El cap refresca l'Android que s'hagi quedat enrere.
    if (h.pin) { clearTimeout(h.lag); h.lag = setTimeout(() => { if (h.closed || !this.near.live || !n?.map) return; n.srv < h.rev ? this.near.enter() : this.near.push(n); }, 1500); }
  }
  async joinCloud(h) {
    await h.start; if (h.closed || h.stopCloud) return; this.cloud.eager = !!h.pin;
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
    if (!h.pin || !h.cloudUp || !h.seen || h.settling || h.flying || h.closed) return; const { doc, rev, list } = h.seen, { info, anns } = h.copy(), ops = newer(anns, (list || []).map(norm).filter(Boolean));
    const behind = !doc || ops.length || (doc.ir || 0) < (h.ir || 0) || (doc.pt || 0) < (info.pt || 0) || (!doc.pdf || typeof doc.pdf !== 'object');
    if (!behind && this.claimed.has(h.code)) { h.settled = true; return; }
    const { seen } = h; h.seen = null;
    h.settling = this.repair(h.code, h.pin, info, ops, Math.max(h.rev, rev || 0), seen, h.ir).then(() => { h.settled = true; }, (e) => { h.seen ||= seen; console.warn('posar al dia internet', e); }).finally(() => { h.settling = null; });
  }
  async repair(code, pin, info, ops, rev, { doc }, ir = 0) {
    const c = this.cloud, ok = (p) => limit(p, 30000), mine = Object.fromEntries(INFO.filter((k) => k in info).map((k) => [k, info[k]]));
    if (!doc) { const { pdf, rev: _, ...x } = info; await ok(c.createSession(code, { ...x, pdf: null, ...(this.groupFor && { group: x.group || await this.groupFor(x) }) }, pin)); this.claimed.add(code); }
    else if (!this.claimed.has(code)) { if (!(await ok(c.claim(code, pin)))) { this.onOutdated?.(code); throw new Error('clau'); } this.claimed.add(code); }
    if (ops.length) {
      // La revisió va amb l'últim lot: fins aleshores, ningú no pren per bona una còpia a mitges.
      for (let i = 0; i < ops.length; i += 200) await ok(c.write(code, ops.slice(i, i + 200), i + 200 >= ops.length ? rev : 0));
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
        const c = await store.get('shared:' + code), rev = c?.rev || 0, at = await store.get('cloud:' + code), out = ((await store.get('outbox:' + code)) || []).filter((o) => o.ann); if (!out.length && at !== undefined && at !== null && at >= rev && typeof saved.info.pdf === 'object') continue;
        let doc; try { doc = await limit(this.cloud.getSession(code), 10000); } catch (e) { if (e?.code !== 'permission-denied') throw e; this.onOutdated?.(code); continue; } // ara mana un altre: que no aturi les altres
        const list = (doc ? await limit(this.cloud.listAnns(code), 20000) : []).map(norm).filter(Boolean), there = new Set(list.map((a) => a.id));
        // Una indicació antiga (sense versió) que internet no té, si internet va més al dia, és que s'hi va esborrar.
        const all = new Map((c?.anns || []).map((a) => [a.id, a])); join(all, out.map((o) => o.ann)); // també les que esperaven a la cua quan es va tancar la partitura
        const mine = [...all.values()].filter((a) => a.n !== undefined || a.del || there.has(a.id) || !doc || (doc.rev || 0) <= rev);
        try { await this.repair(code, my.pin, saved.info, newer(mine, list), Math.max(rev, doc?.rev || 0), { doc }, saved.info.ir || 0); } catch (e) { if (e?.message === 'clau') continue; throw e; }
        if (out.length && this.room?.code !== code) { const key = (o) => [o.id, o.ann?.n, o.ann?.re, o.ann?.del, o.ann?.by].join(), sent = new Set(out.map(key)); await store.set('outbox:' + code, ((await store.get('outbox:' + code)) || []).filter((o) => !sent.has(key(o)))); }
        const now = await limit(this.cloud.getSession(code), 10000); await store.set('cloud:' + code, Math.max(rev, now?.rev || 0)); if (now?.pdf && typeof now.pdf === 'object') { saved.info.pdf = now.pdf; await store.set('info:' + code, saved); }
      }
    } catch (e) { console.warn('posar al dia', e); } finally { this.catching = false; }
  }

  async channel(code, meta, on) {
    const h = this.room, peers = { near: [], cloud: [] }, c = h.chans = { on, meta };
    c.peers = (k) => (l) => { peers[k] = l; if (h.closed) return; const m = new Map(); for (const p of [...peers.near, ...peers.cloud]) { const q = m.get(p.id); if (!q) m.set(p.id, p); else if ((p.tow?.pt || p.tow?.at || 0) > (q.tow?.pt || q.tow?.at || 0)) m.set(p.id, { ...q, tow: p.tow }); } on.peers([...m.values()].sort((a, b) => (b.role === 'cap') - (a.role === 'cap'))); };
    const nearPeers = c.peers('near'), hear = (l) => { const was = c.nearCap; c.nearCap = l.some((p) => !p.me && p.role === 'cap'); if (c.nearCap) c.nearLost = false; else if (was) c.nearLost = !h.cloudUp || !c.cap || c.cap === 'gone'; // no se sap si ha plegat o si se li ha tallat: es diu
      nearPeers(l); this.lead(h); };
    c.near = await this.near.channel(code, meta, { peers: hear, online: (v) => { if (!v) hear([]); } });
    if (this.cloud) this.cloudChan(h);
    return { emit() {}, meta(m, quick) { c.meta = m; c.near.meta(m); c.cloud?.meta(m, quick); }, leave() { c.left = true; c.near.leave(); c.cloud?.leave(); } };
  }
  async cloudChan(h) { const c = h.chans; if (c.cloud || c.busy) return; c.busy = true; const ch = await this.cloud.channel(h.code, c.meta, { peers: c.peers('cloud'), lead: (v) => { c.cap = v; this.lead(h); }, beat: (p) => { if (h.cloudUp && h.pin) this.confirm(h, p, 7000).catch(() => {}); }, clear: () => this.clear(h), check: () => this.check(h) }); if (c.left) ch.leave(); else c.cloud = ch; }
}
