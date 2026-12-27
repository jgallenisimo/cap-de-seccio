// Una partitura oberta en aquest dispositiu: capa personal i, si té codi de sessió, capa compartida amb cua fora de línia.
import * as store from './store.js';
import { alive, beats, fate, join, next, norm, sig, tomb, verdict } from './merge.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export const limit = (p, ms) => Promise.race([p, wait(ms).then(() => { throw { code: 'timeout' }; })]);

// On es desa la capa pròpia i què s'ha fet amb cada marca del cap. La còpia de referència d'un assaig no es barreja mai amb la partitura del músic.
export const keys = (s) => ({ ownKey: 'personal:' + (s.layer || s.hash), decKey: 'dec:' + s.code + (s.layer ? ':ref' : ''), studyKey: 'study:' + (s.layer || s.hash) });

// La còpia que el músic incorpora: és seva, però recorda sempre de quina indicació ve (src).
export const copyOf = ({ by, re, ...a }, page) => ({ ...a, id: 'c' + a.id.slice(0, 39), src: a.id, page });

export class Session extends EventTarget {
  constructor(tr, code, info, my) {
    super();
    Object.assign(this, { tr, code, info, my });
    this.all = new Map();      // totes les indicacions compartides, també les esborrades: id → la versió que mana (merge.js)
    this.shared = new Map();   // les que es veuen
    this.rev = 0;              // revisió més alta que s'ha vist: només serveix per a les indicacions antigues, sense versió pròpia
    this.personal = new Map();
    this.study = new Map();    // passatges per treballar a casa (study.js)
    this.outbox = [];
    this.dec = {};             // què ha fet el músic amb cada anotació del cap (merge.js, fate)
    this.peers = [];
    this.mate = null;          // el company que em passa la pàgina: {id, name, at}
    this.fan = null;           // el company a qui la passo
    this.turn = { page: 1, pt: 0 }; // l'última pàgina que he passat jo
    this.online = false;
    this.lead = '';            // què se sap del cap: 'ok', 'late', 'gone' o 'wait' (transport.js, channel)
    this.pause = 0;            // després d'un rebuig del servidor, no insistir fins aquesta hora
    this.fresh = false;        // ja tenim una lectura definitiva?
  }
  get leader() { return !!this.code && this.my.role === 'cap'; }
  // Companys de faristol: dos dispositius i prou. Un passa la pàgina, amb el pedal o amb el dit, i a l'altre li passa sola.
  // Ho diu cadascú amb la seva presència (tow), sense tocar res del cap: {to, at} «segueixo aquest»; {fan, page, pt} «a mi em segueix aquest, i soc aquí»; {no, noAt} «ja no».
  get towing() {
    const m = this.mate, f = this.fan, n = this.shed;
    return m || f || n ? { ...(m && { to: m.id, at: m.at }), ...(f && { fan: f.id, ...this.turn }), ...(n && { no: n.id, noAt: n.at }) } : false;
  }
  // L'estat que veu el músic. 'on' només si s'ha comprovat: la connexió va, ja s'ha llegit tot i, si no és el cap, el cap també hi és i no té res per enviar.
  // 'off': tall, d'aquí o del cap; 'alone': hi ha connexió, però el cap no té la partitura oberta; 'wait': encara no se sap.
  get link() {
    if (this.dropped || this.failed || (!navigator.onLine && !this.tr?.near?.live)) return 'off'; if (!this.tr || !this.online || !this.fresh) return 'wait'; if (this.leader) return 'on';
    return { ok: 'on', late: 'off', gone: 'alone', wait: 'wait' }[this.lead || (this.peers.some((p) => !p.me && p.role === 'cap') ? 'ok' : 'gone')];
  }
  fire(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  async open() {
    if (!this.code) return;
    const c = await store.get('shared:' + this.code), out = (await store.get('outbox:' + this.code)) || [];
    join(this.all, c?.anns || []); this.rev = Math.max(this.rev, c?.rev || 0);
    for (const o of out) o.ann ??= tomb(o.id, this.all.get(o.id), ''); // esborrats que esperaven, d'una versió antiga de l'app
    join(this.all, out.map((o) => o.ann));
    const early = this.outbox; this.outbox = [...out, ...early]; // la partitura ja és a la pantalla: mentrestant s'hi pot haver escrit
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
      poke: () => this.reload(),
      peers: (p) => { this.peers = p; this.stand(p); this.fire('peers'); },
      lead: (v) => { this.lead = v; this.fire('status'); },
      online: (v) => { const back = v && !this.online; this.online = v;
        // El canal es refresca sol de tant en tant: només es dona per caigut si dura més de 2 s.
        if (v) { this.joined = true; this.dropped = false; clearTimeout(this.dropT); this.dropT = 0; } else if ((this.joined || this.tr.state) && !this.dropT) this.dropT = setTimeout(() => { this.dropped = true; this.fire('status'); }, this.joined ? 2000 : 8000);
        this.fire('status'); if (back) { this.failed = false; this.flush(); if (this.fresh) this.reload(); } },
    };
    this.stop = this.tr.watch(this.code, {
      session: (d) => {
        const old = this.info; this.info = { ...old, ...d }; this.saveInfo();
        this.fire('info', { sec: old.sec !== this.info.sec });
      },
      anns: (list, cached, rev) => this.snapshot(list, cached, rev),
      error: (e) => this.fire('trouble', e),
      online: (v) => on.online(v),
      hold: (v) => { this.hold = v; this.fire('status'); }, // servidor nou: encara no hi ha arribat el cap amb l'assaig
    }, () => ({ info: this.info, anns: [...this.all.values()], was: this.my.was }), this.leader && this.my.pin);
    this.tick = setInterval(() => this.outbox.length && this.flush(), 5000);
    this.kick = () => this.flush();
    addEventListener('online', this.kick);
    if (!this.quiet) this.tr.channel(this.code, this.meta(), on).then((ch) => { if (this.closed) ch.leave(); else this.ch = ch; });
    this.flush();
  }
  detach() { this.stop?.(); this.stop = null; this.ch?.leave(); clearInterval(this.tick); clearTimeout(this.dropT); removeEventListener('online', this.kick); }
  close() { this.closed = true; this.detach(); }
  saveInfo() { return store.set('info:' + this.code, { info: this.info, my: this.my, t: Date.now() }); }

  // --- capa compartida: recepció ---
  // Cada indicació es compara amb la que ja hi ha i mana la versió més alta: una còpia endarrerida no pot desfer res.
  snapshot(list, cached, rev) {
    if (cached && (this.fresh || !list.length)) return;
    const first = !this.fresh && !this.shared.size, came = list.map(norm).filter(Boolean); let n = join(this.all, came);
    if (!cached && !(rev < this.rev)) {
      // Les indicacions fetes amb versions antigues de l'app no deixen fitxa en esborrar-se: aquestes, i només aquestes, si no hi són és que ja no hi són.
      const there = new Set(came.map((a) => a.id)), mine = new Set(this.outbox.map((o) => o.id));
      for (const [id, a] of this.all) if (a.n === undefined && !a.del && !there.has(id) && !mine.has(id)) { this.all.delete(id); n++; }
      n += !this.fresh; this.fresh = true; this.rev = rev || 0;
    }
    if (n) this.merge(!first); this.keepShared(); this.fire('status');
  }
  keepShared() { clearTimeout(this.cacheT); this.cacheT = setTimeout(() => { if (this.loaded) store.set('shared:' + this.code, { anns: [...this.all.values()], rev: this.rev }); }, 400); }
  heard(raw, id) {
    const a = raw ? norm(raw) : tomb(id, this.all.get(id), '');
    if (a && join(this.all, [a])) { this.merge(true); this.keepShared(); }
  }
  async reload() {
    if (!this.tr.listAnns) return; // el flux ja es posa al dia sol
    try { this.snapshot(await limit(this.tr.listAnns(this.code), 15000), false); } catch { /* el flux en directe ja ho recuperarà */ }
  }
  merge(announce) {
    const was = this.shared; this.shared = new Map(alive([...this.all.values()]).map((a) => [a.id, a]));
    const added = announce && !this.leader ? [...this.shared.values()].filter((a) => !fate(this.dec, a) && !(was.has(a.id) && sig(was.get(a.id)) === sig(a))) : [];
    this.followCap();
    this.fire('shared', added);
  }
  meta() { return { name: this.my.name || '', role: this.my.role || 'music', tow: this.towing }; }
  publish() { this.ch?.meta(this.meta(), true); }
  setMate(m) { this.mate = m; this.heardPt = 0; this.publish(); this.stand(this.peers); }
  // Aquest dispositiu ha passat la pàgina. Només s'envia si hi ha company.
  turned(page) { this.turn = { page, pt: Math.max(Date.now(), this.turn.pt + 1) }; if (this.fan) this.publish(); }
  dropFan() { const f = this.fan; if (!f) return; this.shed = f; this.fan = null; this.publish(); this.fire('mate'); }
  stand(list) {
    const me = this.tr?.me, others = list.filter((p) => !p.me && p.id !== me), was = this.fan, m = this.mate, there = m && others.find((p) => p.id === m.id), t = there?.tow;
    let want = others.filter((p) => p.tow?.to === me);
    const shed = !this.shed || want.some((p) => p.id === this.shed.id && p.tow.at === this.shed.at); if (!shed) this.shed = null; // ja se n'ha assabentat
    if (this.shed) want = want.filter((p) => p.id !== this.shed.id || p.tow.at !== this.shed.at);
    const f = want.find((p) => p.id === was?.id) || want.sort((a, b) => a.tow.at - b.tow.at)[0]; // només un: el que ja ho era o, si no, el primer
    this.fan = f ? { id: f.id, at: f.tow.at, name: f.name, role: f.role } : null;
    if (this.fan?.id !== was?.id || !shed) this.publish();
    this.near = there ? t?.fan && t.fan !== me ? 'taken' : 'here' : 'away';
    if (t?.no === me && t.noAt === m.at) { this.mate = null; this.publish(); return this.fire('mate', { left: m }); }
    if (this.fan?.id !== was?.id) this.fire('mate', { fan: true });
    if (t?.fan === me && t.pt > (this.heardPt || 0)) { this.heardPt = t.pt; this.remotePage(t.page, t.pt); }
  }
  // Una pàgina que arriba tard (tall, cobertura dolenta) no ha de moure qui mentrestant ja l'ha passat pel seu compte (self: quan).
  stale(self) { return this.lag > 3000 && self > Date.now() - this.lag; }
  remotePage(page, pt) {
    if (!Number.isInteger(page) || page < 1) return;
    this.matePage = page;
    // Quant triga de més, respecte de la vegada que ha arribat més de pressa: els rellotges dels dos dispositius poden no anar alhora.
    const d = Date.now() - (pt || 0), who = this.mate?.id || ''; if (who !== this.clockOf) { this.clockOf = who; this.clock = d; }
    this.clock = Math.min(this.clock, d); this.lag = d - this.clock;
    this.fire('page', { page });
  }

  // --- capa compartida: enviament (només el responsable) ---
  queue(ops) {
    if (!this.leader || !ops.length) return;
    const by = this.tr?.me || this.me || '';
    ops = ops.map(({ id, ann }) => { const cur = this.all.get(id), a = ann ? next(ann, cur, by) : tomb(id, cur, by); this.all.set(id, a); this.outbox.push({ id, ann: a }); return { id, ann: a }; });
    this.merge(false); this.keepShared();
    if (ops.length > 8) this.bulk = true; // un enviament gran s'avisa un sol cop, quan ja és al servidor
    else for (const op of ops) this.ch?.emit('ann', op.ann);
    this.saveOutbox();
    this.flush();
  }
  saveOutbox() { this.fire('status'); return this.loaded ? store.set('outbox:' + this.code, this.outbox) : false; } // sense haver llegit la cua desada, no s'hi escriu al damunt
  async flush() {
    if (this.busy || this.closed || !this.tr || Date.now() < this.pause) return;
    this.busy = true;
    try {
      while (this.outbox.length && !this.closed) {
        this.outbox = this.outbox.filter((o) => !beats(this.all.get(o.id), o.ann)); // mentrestant ha arribat una versió que mana més: aquest canvi ja no compta
        const ops = [], ids = new Set(); // un lot: canvis seguits de marques diferents
        for (const o of this.outbox) { if (ids.has(o.id) || ops.length === 200) break; ids.add(o.id); ops.push(o); }
        try {
          await limit(this.tr.write(this.code, ops), 12000 + ops.length * 200);
        } catch (e) {
          this.failed = true; this.fire('status');
          if (e?.code === 'quota_exceeded' || e?.code === 'invalid_argument' || e?.code === 'permission-denied' || e?.code === 'resource-exhausted') { this.pause = Date.now() + 3e5; this.fire('trouble', e); }
          return; // es conserva a la cua; el rellotge de sota ho torna a provar cada 5 s
        }
        this.failed = false;
        this.outbox.splice(0, ops.length);
        await this.saveOutbox();
      }
      if (this.bulk && !this.outbox.length) { this.bulk = false; this.ch?.emit('poke', {}); }
    } finally { this.busy = false; }
  }
  // --- capa personal: no surt mai del dispositiu ---
  async loadPersonal(score) {
    Object.assign(this, keys(score));
    const [own, dec, study] = await Promise.all([store.get(this.ownKey), this.code && store.get(this.decKey), store.get(this.studyKey)]), first = !this.read;
    const mix = (list, now) => new Map([...(list || []).map((a) => [a.id, a]), ...(first ? now : [])]), extra = first && this.personal.size + this.study.size + Object.keys(this.dec).length;
    this.personal = mix(own, this.personal); this.study = mix(study, this.study); this.dec = { ...dec, ...(first && this.dec) }; this.read = true;
    this.followCap(); // el que el cap ha esborrat abans de poder llegir les incorporades
    if (extra) { this.savePersonal(); this.changeStudy([], []); this.decide([]); } // el que s'ha escrit abans de poder llegir la resta
  }
  changeStudy(add, del) {
    for (const b of del) this.study.delete(b.id);
    for (const b of add) this.study.set(b.id, b);
    return this.keep(this.studyKey, [...this.study.values()]);
  }
  change(layer, add, del) {
    if (layer === 'shared') return this.queue([...del.filter((a) => !add.some((b) => b.id === a.id)).map((a) => ({ id: a.id, ann: null })), ...add.map((a) => ({ id: a.id, ann: a }))]);
    for (const a of del) this.personal.delete(a.id);
    for (const a of add) this.personal.set(a.id, a);
    this.savePersonal(); this.followCap();
  }
  // El que el cap esborra o canvia desapareix també de les còpies incorporades, encara que el músic les hagi mogut. Si torna tal com era, tornen; les que el músic ha esborrat pel seu compte, no.
  followCap() {
    if (!this.code || !this.read) return; if (this.leader) return this.ownLead();
    let n = 0;
    for (const a of [...this.personal.values()]) {
      if (!a.src || !this.dec[a.src]) continue; const cur = this.all.get(a.src); // sense src, és del músic i no es toca mai
      if (cur ? cur.del || !fate(this.dec, cur) : this.fresh && a.n === undefined) { this.personal.delete(a.id); this.dec[a.src] = 'gone' + (this.dec[a.src].match(/:.*/)?.[0] || ''); n++; }
    }
    for (const a of this.shared.values()) if (this.dec[a.id] && !this.dec[a.id].includes(':') && fate(this.dec, a)) { this.dec[a.id] = verdict(this.dec[a.id], a); n++; } // decisions d'una versió antiga de l'app
    for (const a of this.shared.values()) if (fate(this.dec, a) === 'gone') { this.dec[a.id] = verdict('ok', a); n++; const c = copyOf(a, this.toLocal(a.page)); this.personal.set(c.id, c); }
    if (n) { this.savePersonal(); this.keep(this.decKey, { ...this.dec }); }
  }
  // Qui passa a ser el cap ja veu la capa compartida: les còpies que n'havia incorporat com a músic hi serien repetides. Les que havia mogut es queden, com a seves.
  ownLead() {
    if (!this.fresh) return; let n = 0;
    for (const a of [...this.personal.values()]) { const cur = a.src && this.all.get(a.src); if (!cur) continue; n++; if (cur.del || sig({ ...cur, page: this.toLocal(cur.page) }) === sig(a)) this.personal.delete(a.id); else { const { src, ...own } = a; this.personal.set(a.id, own); } }
    if (n) this.savePersonal();
  }
  // Deixa de ser el cap. Tot el que veia ho continua veient: les compartides com a incorporades, i el que no havia pogut enviar, com a anotacions seves.
  async demote() {
    const lost = new Map(this.outbox.map((o) => [o.id, o.ann])); this.outbox = []; this.bulk = false; this.failed = false; this.problem = '';
    for (const [id, a] of lost) { this.all.delete(id); if (a && !a.del) { const { by, re, n, ...own } = a; own.id = 'p' + id.slice(0, 39); own.page = this.toLocal(a.page); this.personal.set(own.id, own); } } // de la versió que val, en mana el servidor
    this.my.role = 'music'; delete this.my.pin; delete this.my.was; this.fresh = false; this.merge(false);
    const has = new Set([...this.personal.values()].map((a) => a.src));
    for (const a of this.shared.values()) if (!has.has(a.id) && fate(this.dec, a) !== 'no') { const c = copyOf(a, this.toLocal(a.page)); this.personal.set(c.id, c); this.dec[a.id] = verdict('ok', a); }
    await Promise.all([this.savePersonal(), this.keep(this.decKey, { ...this.dec }), this.saveInfo(), store.set('shared:' + this.code, { anns: [...this.all.values()], rev: this.rev }), this.saveOutbox()]);
    const { tr } = this; if (this.stop) { this.detach(); this.attach(tr); } this.fire('shared', []); this.fire('status');
  }
  savePersonal() { return this.keep(this.ownKey, [...this.personal.values()]); }
  // Si no s'ha pogut llegir el que hi havia desat, no s'hi escriu al damunt.
  keep(key, value) { return this.read ? store.set(key, value) : false; }

  // Anotacions del cap que el músic encara no ha acceptat ni descartat.
  pending() { return this.leader ? [] : [...this.shared.values()].filter((a) => !fate(this.dec, a)); }
  get refused() { return [...this.shared.values()].filter((a) => fate(this.dec, a) === 'no').map((a) => a.id); }
  decide(ids, value) {
    for (const id of ids) { const a = this.shared.get(id); value && a ? this.dec[id] = verdict(value, a) : delete this.dec[id]; }
    this.keep(this.decKey, { ...this.dec });
  }
  layer(name) { return name === 'shared' ? this.shared : this.personal; }

  // Punt d'extensió de la fase 2: pàgina de la partitura de referència → pàgina de la partitura pròpia.
  // Ara és la identitat (mateixa paginació); més endavant, taula de pàgines o de compassos.
  toLocal(page) { return page; }
  toRef(page) { return page; }
}
