// Una partitura oberta en aquest dispositiu: capa personal i, si té codi de sessió, capa compartida amb cua fora de línia.
import * as store from './store.js';
import { clean } from './geometry.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export const limit = (p, ms) => Promise.race([p, wait(ms).then(() => { throw { code: 'timeout' }; })]);

// On es desa la capa pròpia i què s'ha fet amb cada marca del cap. La còpia de referència d'un assaig no es barreja mai amb la partitura del músic.
export const keys = (s) => ({ ownKey: 'personal:' + (s.layer || s.hash), decKey: 'dec:' + s.code + (s.layer ? ':ref' : ''), studyKey: 'study:' + (s.layer || s.hash) });

export class Session extends EventTarget {
  constructor(tr, code, info, my) {
    super();
    Object.assign(this, { tr, code, info, my });
    this.base = new Map();     // últim estat confirmat pel servidor
    this.overlay = new Map();  // canvis més nous que l'estat confirmat: id → {ann|null, until}
    this.shared = new Map();   // el que es veu = base + overlay
    this.personal = new Map();
    this.study = new Map();    // passatges per treballar a casa (study.js)
    this.outbox = [];
    this.dec = {};             // què ha fet el músic amb cada anotació del cap: 'ok' acceptada, 'no' descartada, 'gone' acceptada i després esborrada pel cap
    this.peers = [];
    this.online = false;
    this.pause = 0;            // després d'un rebuig del servidor, no insistir fins aquesta hora
    this.fresh = false;        // ja tenim una lectura definitiva?
  }
  get leader() { return !!this.code && this.my.role === 'cap'; }
  // Pas de pàgina «a remolc»: el porta un sol músic, el cap o l'assistent que el cap ha triat (info.drv = {id, name}).
  get driver() { const d = this.info.drv; return !!this.code && (d ? d.id === this.tr?.me : this.leader); }
  get driverName() { return this.info.drv ? this.info.drv.name || 'l\'assistent' : 'el cap'; }
  get driverHere() { const d = this.info.drv; return this.online && this.peers.some((p) => !p.me && (d ? p.id === d.id : p.role === 'cap')); }
  fire(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  async open() {
    if (!this.code) return;
    const c = await store.get('shared:' + this.code), out = (await store.get('outbox:' + this.code)) || [];
    for (const a of c?.anns || []) if (!this.base.has(a.id)) this.base.set(a.id, a);
    const early = this.outbox; this.outbox = [...out, ...early]; // la partitura ja és a la pantalla: mentrestant s'hi pot haver escrit
    for (const o of this.outbox) this.overlay.set(o.id, { ann: o.ann, until: Infinity });
    this.merge(false);
    this.loaded = true; if (early.length) this.saveOutbox();
    if (this.tr) this.attach(this.tr);
  }
  // Es connecta a l'assaig. Si la connexió arriba més tard que la partitura, es fa llavors.
  attach(tr) {
    if (this.stop || this.closed || !this.code) return;
    this.tr = tr;
    if (!this.loaded) return; // open() hi tornarà quan hagi llegit el que hi ha al dispositiu
    const on = {
      ann: (a) => this.heard(a), del: (d) => typeof d?.id === 'string' && this.heard(null, d.id),
      page: (d) => { // el camí ràpid; la mateixa pàgina arriba també per la base de dades
        const who = this.info.drv?.id;
        if (this.driver || (who && d?.by !== who) || !(d?.pt > (this.info.pt || 0))) return;
        Object.assign(this.info, { page: d.page, pt: d.pt }); this.saveInfo(); this.remotePage(d.page);
      },
      poke: () => this.reload(),
      peers: (p) => { this.peers = p; this.fire('peers'); },
      online: (v) => { const back = v && !this.online; this.online = v;
        // El canal es refresca sol de tant en tant: només es dona per caigut si dura més de 2 s.
        if (v) { this.joined = true; this.dropped = false; clearTimeout(this.dropT); this.dropT = 0; } else if ((this.joined || this.tr.state) && !this.dropT) this.dropT = setTimeout(() => { this.dropped = true; this.fire('status'); }, 2000);
        this.fire('status'); if (back) { this.failed = false; this.flush(); if (this.fresh) this.reload(); } },
    };
    this.stop = this.tr.watch(this.code, {
      session: (d) => {
        const old = this.info, late = (d.pt || 0) < (old.pt || 0), was = this.driver; // una lectura endarrerida no fa tornar enrere la pàgina
        this.info = { ...old, ...d, ...(late && { page: old.page, pt: old.pt }) }; this.saveInfo();
        this.fire('info', { driver: this.driver !== was, sec: old.sec !== this.info.sec }); if (!this.driver && (d.pt || 0) > (old.pt || 0)) this.remotePage(this.info.page); // en reconnectar, la pàgina no es mou si ningú no l'ha passat
      },
      anns: (list, cached, rev) => this.snapshot(list, cached, rev),
      error: (e) => this.fire('trouble', e),
      online: (v) => on.online(v),
      hold: (v) => { this.hold = v; this.fire('status'); }, // servidor nou: encara no hi ha arribat el cap amb l'assaig
    }, () => ({ info: this.info, anns: [...this.base.values()] }), this.leader && this.my.pin);
    this.tick = setInterval(() => this.expire(), 5000);
    this.kick = () => this.flush();
    addEventListener('online', this.kick);
    if (!this.quiet) this.tr.channel(this.code, this.meta(), on).then((ch) => { if (this.closed) ch.leave(); else this.ch = ch; });
    this.flush();
  }
  detach() { this.stop?.(); this.stop = null; this.ch?.leave(); clearInterval(this.tick); clearTimeout(this.dropT); removeEventListener('online', this.kick); }
  close() { this.closed = true; this.detach(); }
  saveInfo() { return store.set('info:' + this.code, { info: this.info, my: this.my, t: Date.now() }); }

  // --- capa compartida: recepció ---
  snapshot(list, cached, rev) {
    if (cached && (this.fresh || !list.length)) return;
    const first = !this.fresh && !this.base.size;
    this.base = new Map(list.map(clean).filter(Boolean).map((a) => [a.id, a]));
    if (!cached) {
      this.fresh = true;
      for (const [id, o] of this.overlay) if (o.until !== Infinity && !!o.ann === this.base.has(id)) this.overlay.delete(id);
    }
    this.merge(!first);
    clearTimeout(this.cacheT);
    this.cacheT = setTimeout(() => store.set('shared:' + this.code, { anns: [...this.base.values()], rev }), 400);
    this.fire('status');
  }
  heard(raw, id) {
    const ann = raw && clean(raw);
    if (raw && !ann) return;
    const key = ann ? ann.id : id;
    if (this.overlay.get(key)?.until === Infinity) return; // els canvis propis pendents manen
    this.overlay.set(key, { ann, until: Date.now() + 3e5 });
    this.merge(true);
  }
  async reload() {
    if (!this.tr.listAnns) return; // el flux ja es posa al dia sol
    try { this.snapshot(await limit(this.tr.listAnns(this.code), 15000), false); } catch { /* el flux en directe ja ho recuperarà */ }
  }
  expire() {
    let n = 0;
    for (const [id, o] of this.overlay) if (o.until < Date.now()) { this.overlay.delete(id); n++; }
    if (n) this.merge(false);
    if (this.outbox.length) this.flush();
  }
  merge(announce) {
    const next = new Map(this.base);
    for (const [id, o] of this.overlay) o.ann ? next.set(id, o.ann) : next.delete(id);
    const added = announce && !this.leader ? [...next.values()].filter((a) => !this.shared.has(a.id) && !this.dec[a.id]) : [];
    this.shared = next;
    this.followCap();
    this.fire('shared', added);
  }
  meta() { return { name: this.my.name || '', role: this.my.role || 'music', tow: !!this.tow }; }
  setTow(v) { this.tow = v; this.ch?.meta(this.meta()); }
  // Una pàgina que arriba tard (tall, cobertura dolenta) no ha de moure qui mentrestant ja l'ha passat pel seu compte (self: quan).
  stale(self) { return this.lag > 3000 && self > Date.now() - this.lag; }
  remotePage(page) {
    if (!Number.isInteger(page) || page < 1) return;
    this.leaderPage = page;
    // Quant triga de més, respecte de la vegada que ha arribat més de pressa: els rellotges dels dos dispositius poden no anar alhora.
    const d = Date.now() - (this.info.pt || 0), who = this.info.drv?.id || ''; if (who !== this.clockOf) { this.clockOf = who; this.clock = d; }
    this.clock = Math.min(this.clock, d); this.lag = d - this.clock;
    this.fire('page', { page });
  }

  // --- capa compartida: enviament (només el responsable) ---
  queue(ops) {
    if (!this.leader || !ops.length) return;
    for (const op of ops) { this.outbox.push(op); this.overlay.set(op.id, { ann: op.ann, until: Infinity }); }
    this.merge(false);
    if (ops.length > 8) this.bulk = true; // un enviament gran s'avisa un sol cop, quan ja és al servidor
    else for (const op of ops) op.ann ? this.ch?.emit('ann', op.ann) : this.ch?.emit('del', { id: op.id });
    this.saveOutbox();
    this.flush();
  }
  saveOutbox() { this.fire('status'); return this.loaded ? store.set('outbox:' + this.code, this.outbox) : false; } // sense haver llegit la cua desada, no s'hi escriu al damunt
  async flush() {
    if (this.busy || this.closed || !this.tr || Date.now() < this.pause) return;
    this.busy = true;
    try {
      while (this.outbox.length && !this.closed) {
        const ops = [], ids = new Set(); // un lot: canvis seguits de marques diferents
        for (const o of this.outbox) { if (ids.has(o.id) || ops.length === 200) break; ids.add(o.id); ops.push(o); }
        try {
          await limit(this.tr.write(this.code, ops), 12000 + ops.length * 200);
        } catch (e) {
          this.failed = true; this.fire('status');
          if (e?.code === 'quota_exceeded' || e?.code === 'invalid_argument' || e?.code === 'permission-denied' || e?.code === 'resource-exhausted') { this.pause = Date.now() + 3e5; this.fire('trouble', e); }
          return; // es conserva a la cua; expire() ho torna a provar cada 5 s
        }
        this.failed = false;
        this.outbox.splice(0, ops.length);
        const left = new Set(this.outbox.map((o) => o.id));
        for (const op of ops) if (!left.has(op.id)) this.overlay.set(op.id, { ann: op.ann, until: Date.now() + 1e4 });
        await this.saveOutbox();
      }
      if (this.bulk && !this.outbox.length) { this.bulk = false; this.ch?.emit('poke', {}); }
    } finally { this.busy = false; }
  }
  // Només el qui porta el pas de pàgina. S'envia a l'instant; si se'n passen moltes seguides, es desa l'última.
  async setPage(page) {
    if (!this.driver) return;
    const pt = Math.max(Date.now(), (this.info.pt || 0) + 1);
    Object.assign(this.info, { page, pt }); this.saveInfo();
    if (!this.tr) return;
    this.ch?.emit('page', { page, pt, by: this.tr.me });
    if (this.turning) return;
    this.turning = true;
    for (let sent; sent !== this.info.pt && this.driver && !this.closed;) { sent = this.info.pt; await limit(this.tr.patchSession(this.code, { page: this.info.page, pt: sent }), 12000).catch(() => {}); }
    this.turning = false;
  }
  async setDriver(drv) {
    await limit(this.tr.patchSession(this.code, { drv }), 12000);
    this.info = { ...this.info, drv }; this.saveInfo();
  }

  // --- capa personal: no surt mai del dispositiu ---
  async loadPersonal(score) {
    Object.assign(this, keys(score));
    const [own, dec, study] = await Promise.all([store.get(this.ownKey), this.code && store.get(this.decKey), store.get(this.studyKey)]), first = !this.read;
    const mix = (list, now) => new Map([...(list || []).map((a) => [a.id, a]), ...(first ? now : [])]), extra = first && this.personal.size + this.study.size + Object.keys(this.dec).length;
    this.personal = mix(own, this.personal); this.study = mix(study, this.study); this.dec = { ...dec, ...(first && this.dec) }; this.read = true;
    if (extra) { this.savePersonal(); this.changeStudy([], []); this.decide([]); } // el que s'ha escrit abans de poder llegir la resta
  }
  changeStudy(add, del) {
    for (const b of del) this.study.delete(b.id);
    for (const b of add) this.study.set(b.id, b);
    return this.keep(this.studyKey, [...this.study.values()]);
  }
  change(layer, add, del) {
    if (layer === 'shared') return this.queue([...del.map((a) => ({ id: a.id, ann: null })), ...add.map((a) => ({ id: a.id, ann: a }))]);
    for (const a of del) this.personal.delete(a.id);
    for (const a of add) this.personal.set(a.id, a);
    this.savePersonal(); this.followCap();
  }
  // El que el cap esborra desapareix també de les còpies acceptades; si ho desfà, tornen. Les que el músic ha esborrat pel seu compte no tornen.
  followCap() {
    if (!this.code || this.leader) return;
    let n = 0;
    for (const a of [...this.personal.values()]) if (a.src && this.dec[a.src] && !this.shared.has(a.src) && (this.fresh || this.overlay.get(a.src)?.ann === null)) { this.personal.delete(a.id); this.dec[a.src] = 'gone'; n++; }
    for (const a of this.shared.values()) if (this.dec[a.id] === 'gone') {
      this.dec[a.id] = 'ok'; n++;
      const c = { ...a, id: 'c' + a.id.slice(0, 39), src: a.id, page: this.toLocal(a.page) }; this.personal.set(c.id, c);
    }
    if (n) { this.savePersonal(); this.keep(this.decKey, { ...this.dec }); }
  }
  savePersonal() { return this.keep(this.ownKey, [...this.personal.values()]); }
  // Si no s'ha pogut llegir el que hi havia desat, no s'hi escriu al damunt.
  keep(key, value) { return this.read ? store.set(key, value) : false; }

  // Anotacions del cap que el músic encara no ha acceptat ni descartat.
  pending() { return this.leader ? [] : [...this.shared.values()].filter((a) => !this.dec[a.id]); }
  decide(ids, value) {
    for (const id of ids) value ? this.dec[id] = value : delete this.dec[id];
    this.keep(this.decKey, { ...this.dec });
  }
  layer(name) { return name === 'shared' ? this.shared : this.personal; }

  // Punt d'extensió de la fase 2: pàgina de la partitura de referència → pàgina de la partitura pròpia.
  // Ara és la identitat (mateixa paginació); més endavant, taula de pàgines o de compassos.
  toLocal(page) { return page; }
  toRef(page) { return page; }
}
