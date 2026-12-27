// Transport sense internet: un Android de la secció fa de servidor (android/src/…/Server.java) i la resta s'hi connecta per WebSocket.
// Vegeu el contracte a transport.js. Missatges: {i, op, code, …} → {i, ok | err}; avisos: {ev: 'full' | 'ops' | 'info' | 'peers', …}.
// Cada Android amb l'app és un servidor possible. El de casa («home») és el que ha servit aquesta pàgina i coneix els altres de la mateixa wifi (/hosts);
// l'assaig s'agafa del que el té: primer on hi ha el cap, després el que té la còpia més recent. Es canvia de servidor sol i sense avisar.
// Des d'una web https no es pot obrir ni http ni WebSocket: aleshores `direct` és la classe Direct (direct.js), i tot passa per aquell canal.
// Si l'aparell que fa de servidor canvia, el del cap torna a posar-hi l'assaig: porta el PDF, les marques i un número de revisió.
import * as store from './store.js';
import { uid } from './ui.js';
import { newer, norm, tomb } from './merge.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// On buscar un Android sense saber-ne l'adreça: la wifi que crea l'app sempre té la primera; les altres són habituals dels punts d'accés.
const GUESS = ['192.168.49.1', 'capdeseccio.local', '192.168.43.1', '172.20.10.1', '10.42.0.1'];

export class LocalTransport {
  // serve: només a l'app Android, obre el servidor d'aquest aparell als altres
  static async connect(serve, direct) {
    const t = new LocalTransport(); t.direct = direct; t.host = t.home = direct ? '' : location.host; t.serve = serve; t.known = []; t.pins = new Map(); t.waiting = new Map(); t.bins = new Map(); t.n = 0;
    t.me = await store.get('device'); if (!t.me) await store.set('device', t.me = uid());
    if (direct) t.last = window.__near || (await store.get('near')) || []; // les adreces que ja han funcionat
    t.dial(); addEventListener('online', () => t.now()); document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && t.now());
    setInterval(() => t.beat(), 2500); t.roam();
    if (!direct) await Promise.race([t.up, wait(3000)]); // si encara no respon, es continua provant de fons
    return t;
  }
  state(fn) { this.tell = fn; fn(this.live); }
  // Canvia de servidor sense tancar la partitura.
  async aim(host) {
    if (host === this.host && this.live) return;
    if (this.direct) { this.aimed = host; if (this.trying) { this.trying = false; this.cancel(); } } else this.host = host; const up = new Promise((r) => { this.opened = r; }), w = this.ws; if (w) { this.lost(); w.close(); } clearTimeout(this.again); this.dial(); await Promise.race([up, wait(4000)]);
  }
  dial() {
    this.up ??= new Promise((r) => { this.isUp = r; });
    if (this.direct) return this.reach();
    const ws = new WebSocket(`ws://${this.host}/ws`); this.take(ws); ws.onopen = () => this.hello();
  }
  take(ws) {
    this.ws = ws; this.seen = Date.now();
    ws.onmessage = (e) => { if (ws !== this.ws) return; this.seen = Date.now(); this.hear(JSON.parse(e.data)); };
    ws.ondata = (id, b) => { if (ws !== this.ws) return; this.seen = Date.now(); this.bins.get(id)?.push(b.slice()); };
    ws.onclose = () => { if (ws === this.ws) this.lost(); };
  }
  hello() { this.seen = Date.now(); this.live = true; this.isUp(); this.opened?.(); this.tell?.(true); if (this.room) this.enter(); }
  // Des de la web: es truca alhora a totes les adreces possibles i es queda la primera que contesta. `may` diu si ara cal buscar, i `pace`, cada quan.
  async reach() {
    clearTimeout(this.again); if (this.ws || this.trying) return;
    if (document.visibilityState !== 'visible' || !(this.may?.() ?? true)) { this.again = setTimeout(() => this.dial(), 3000); return; }
    const hosts = this.aimed ? [this.aimed] : this.few?.() && this.last.length ? this.last.slice(0, 2) : [...new Set([...this.last, ...GUESS])], tries = []; let off = false; this.trying = true;
    const won = await new Promise((done) => { this.cancel = () => { off = true; done(null); }; let left = hosts.length; for (const h of hosts) try { const d = new this.direct(h); tries.push(d); d.onopen = () => done(d); d.onclose = () => { if (!--left) done(null); }; } catch { left--; } if (!left) done(null); setTimeout(() => done(null), 6000); });
    for (const d of tries) if (d !== won || off) { d.onclose = null; d.close(); }
    if (off) return; this.trying = false;
    if (!won || won.done) { this.aimed = null; this.opened?.(); this.again = setTimeout(() => this.dial(), this.pace?.() ?? 3000); return; }
    this.host = won.host; this.home ||= won.host; this.last = [won.host, ...this.last.filter((h) => h !== won.host)].slice(0, 6); store.set('near', this.last);
    this.take(won); this.hello();
  }
  lost() {
    this.ws = null; this.live = false; this.tell?.(false);
    for (const w of this.waiting.values()) w.no({ code: 'offline' }); this.waiting.clear();
    if (this.room) this.room.checked = this.room.lead = false; // en tornar pot ser un altre aparell, sense el PDF
    this.room?.on.online?.(false); this.room?.chan?.online(false);
    clearTimeout(this.again); this.again = setTimeout(() => this.dial(), 700);
  }
  now() { if (this.direct && !this.live) return void this.reach(); if (!this.live) { clearTimeout(this.again); if (this.ws) { const w = this.ws; this.ws = null; w.close(); } this.dial(); } else this.beat(); }
  // Batec: detecta en uns 6 s un tall que el sistema no ha avisat.
  beat() {
    if (!this.ws) return;
    if (Date.now() - this.seen > 6000) { const w = this.ws; this.lost(); w.close(); } else if (this.live) this.ask('ping').catch(() => {});
  }
  // bytes: el PDF que acompanya la petició (només amb `direct`)
  ask(op, more = {}, bytes) {
    if (!this.live) return Promise.reject({ code: 'offline' });
    const i = ++this.n, ws = this.ws, m = JSON.stringify({ i, op, ...more }), r = new Promise((ok, no) => this.waiting.set(i, { ok, no }));
    if (bytes) ws.data(i, bytes).then(() => ws.send(m), () => {}); else ws.send(m);
    return r;
  }
  hear(m) {
    if (m.i) { const w = this.waiting.get(m.i); this.waiting.delete(m.i); return 'err' in m ? w?.no({ code: m.err }) : w?.ok(m.ok); }
    const r = this.room; if (!r || m.code !== r.code) return;
    if (m.ev === 'peers') r.lead = m.list.some((p) => p.role === 'cap' && p.id !== this.me);
    if (m.ev === 'peers') r.chan?.peers(m.list.map((p) => ({ me: p.id === this.me, id: p.id, name: String(p.name || ''), role: p.role, tow: p.tow || null })));
    if (m.ev === 'info') r.on.session(m.info);
    if (m.ev === 'ops') { if (!r.map) return; for (const o of m.ops) r.map.set(o.id, o.ann || tomb(o.id, r.map.get(o.id), '')); r.srv = m.rev; r.rev = Math.max(r.rev, m.rev); r.on.anns([...r.map.values()], false, m.rev); }
    if (m.ev === 'full') this.full(r, m);
  }
  async full(r, m) {
    const pin = this.pins.get(r.code), old = m.rev < r.rev; r.srv = m.rev; if (m.info) r.on.anns(m.anns, false, m.rev); // abans de res, es fusiona: també una còpia antiga pot portar indicacions que aquí no hi són
    if (!m.info || old) { // servidor nou, o un d'antic que ha tornat: mana la còpia més recent
      r.map = null; if (!pin) r.on.hold?.(true); r.on.online?.(false);
      if (pin && r.copy) await this.restore(r, m, pin).catch((e) => console.warn('relleu', e)); // els músics esperen que el cap hi arribi
      return;
    }
    r.map = new Map(m.anns.map((a) => [a.id, a])); r.rev = m.rev;
    r.on.hold?.(false); r.on.session(m.info); r.on.online?.(true); r.chan?.online(true);
    if (pin) this.push(r);
    if (pin && !r.checked) { r.checked = true; this.pdfThere(r).catch(() => { r.checked = false; }); }
  }
  // El cap envia al servidor el que ell té més nou.
  push(r) {
    if (!this.live || !r.map || !r.copy) return; const ops = newer(r.copy().anns, [...r.map.values()].map(norm).filter(Boolean));
    if (ops.length) this.ask('write', { code: r.code, ops, t: r.rev }).catch(() => {});
  }
  async restore(r, m, pin) {
    const { info, anns, was } = r.copy();
    await this.ask('restore', { code: r.code, pin, ...(was && { was }), info, anns, rev: Math.max(r.rev, m.rev + 1, 1) }); if (this.host === this.home) this.serve?.();
    // el servidor contesta amb un «full» que ja posa tothom al dia
  }
  async pdfThere(r) {
    const { info } = r.copy(), h = await (this.direct ? this.ask('has', { code: r.code }) : fetch(this.url(r.code), { method: 'HEAD' }).then((x) => x.ok));
    if (h) return; const buf = await store.get('pdf:' + info.hash); if (buf) await this.putPdf(r.code, info.hash, new Blob([buf]));
  }
  url(code) { return `http://${this.host}/pdf/${code}`; }
  async enter() {
    const r = this.room; if (!r) return;
    if (r.rev === undefined) r.rev = (await store.get('shared:' + r.code))?.rev || 0; // la revisió es desa amb les marques: sempre van juntes
    if (r === this.room) await this.ask('enter', { code: r.code, me: this.me, pin: this.pins.get(r.code) || '', was: r.copy?.().was || '', meta: r.meta || {} }).catch(() => {});
  }

  // --- quins assajos hi ha, i on ---
  async list() {
    if (this.direct) return ((await this.ask('list').catch(() => null)) || []).map((x) => ({ ...x, host: x.host || this.host })).sort((a, b) => b.lead - a.lead || b.rev - a.rev || (b.host === this.host) - (a.host === this.host));
    const get = (h, p, ms) => fetch(`http://${h}${p}`, { signal: AbortSignal.timeout(ms) }).then((r) => r.json());
    const more = await get(this.home, '/hosts', 6000).catch(() => null); if (more) this.known = more;
    const all = await Promise.all([this.home, ...this.known].map((host) => get(host, '/list', 2500).then((l) => l.map((x) => ({ ...x, host })), () => [])));
    return all.flat().sort((a, b) => b.lead - a.lead || b.rev - a.rev || (b.host === this.host) - (a.host === this.host));
  }
  rooms(fn) {
    let on = true;
    (async () => { while (on) { if (document.visibilityState === 'visible') { const seen = new Set(), l = (await this.list()).filter((x) => !seen.has(x.code) && seen.add(x.code)); if (on) fn(l); } await wait(2500); } })();
    return () => { on = false; };
  }
  // Amb una partitura oberta: si aquí no hi ha el cap, mira si l'assaig és en un altre aparell. Amb el cap present no busca res.
  async roam() {
    for (let idle = 0, none = 0; ; await wait(idle > 6 ? 12000 : 3000)) {
      const r = this.room; if (!r || (this.live && r.map && (this.pins.has(r.code) || r.lead)) || document.visibilityState !== 'visible') { idle = none = 0; continue; }
      const all = (await this.list()).filter((x) => x.code === r.code), cur = all.find((x) => x.host === this.host), best = all[0]; idle++;
      if (r !== this.room) continue;
      if (best) { none = 0; if (best.host !== this.host && (!cur || (!cur.lead && (best.lead || best.rev > cur.rev)))) { idle = 0; await this.aim(best.host); } }
      else if (++none > 1 && this.host !== this.home) await this.aim(this.home); // ningú no el té: el cap el refà al seu aparell
    }
  }
  async getSession(code) {
    const at = (await this.list()).find((x) => x.code === code); if (at) await this.aim(at.host);
    return this.ask('get', { code });
  }
  async createSession(code, info, pin) {
    await this.aim(this.home); this.serve?.(); await this.ask('create', { code, info, pin, rev: Date.now() }); this.pins.set(code, pin); }
  async claim(code, pin) { const ok = await this.ask('claim', { code, pin }); if (ok) this.pins.set(code, pin); return ok; }
  patchSession(code, d) { return this.ask('patch', { code, d }); }
  write(code, ops, t = Date.now()) {
    // Encara no ens hem posat d'acord amb el servidor (relleu en marxa): la cua ho tornarà a provar.
    if (this.room?.code === code && !this.room.map) return Promise.reject({ code: 'offline' });
    return this.ask('write', { code, ops, t });
  }
  async putPdf(code, hash, blob) {
    if (this.direct) { const k = await this.ask('put', { code, pin: this.pins.get(code) || '' }, new Uint8Array(await blob.arrayBuffer())); if (k !== 200) throw { code: 'pdf' }; return hash; }
    const r = await fetch(this.url(code) + '?pin=' + this.pins.get(code), { method: 'PUT', body: blob });
    if (!r.ok) throw { code: r.status === 413 ? 'too_large' : 'pdf' };
    return hash;
  }
  async getPdf(code) {
    if (this.direct) { const i = this.n + 1, bin = []; this.bins.set(i, bin); try { if (!(await this.ask('pdf', { code }))) throw new Error('pdf'); return await new Blob(bin).arrayBuffer(); } finally { this.bins.delete(i); } }
    const r = await fetch(this.url(code)); if (!r.ok) throw new Error('pdf ' + r.status); return r.arrayBuffer();
  }
  // copy() dona la còpia d'aquest aparell, per si cal refer l'assaig en un altre servidor.
  watch(code, on, copy, pin) {
    if (pin) { this.pins.set(code, pin); if (this.host === this.home) this.serve?.(); }
    const r = this.room = { code, on, copy, meta: null }; this.live ? this.enter() : on.online?.(false);
    return () => { if (this.room === r) { this.room = null; this.ask('leave').catch(() => {}); } };
  }
  async channel(code, meta, on) {
    const r = this.room, say = (m) => { r.meta = m; if (this.live && r === this.room) this.ask('meta', { code, meta: m }).catch(() => {}); };
    r.chan = on; say(meta);
    return { emit() {}, meta: say, leave() { r.chan = null; } }; // el servidor ja ho reparteix tot a l'instant
  }
}
