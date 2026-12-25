// Connexió directa amb l'app d'Android sense internet, des d'una web https. Un navegador no hi deixa obrir ni http ni WebSocket, però sí WebRTC.
// No cal cap servidor d'enllaç: les credencials, l'empremta i el port de l'app són fixos (android/src/…/Rtc.java) i la resposta SDP es fabrica aquí mateix.
// Es fa servir com un WebSocket (send, close, onopen, onmessage, onclose), i a més data(id, bytes) i ondata(id, tros, últim) per a les partitures.
const PORT = 7321, PIECE = 16000, FULL = 256000;
const PRINT = '85:AB:89:BC:27:3F:9D:9B:A4:05:25:E4:2D:9D:8E:1B:DF:68:B3:90:95:FE:E7:7D:CA:4B:CF:48:5B:50:0E:27';
const answer = (host, port, mid) => ['v=0', 'o=- 1 1 IN IP4 0.0.0.0', 's=-', 't=0 0', 'a=group:BUNDLE ' + mid, 'a=ice-lite', 'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0', 'a=mid:' + mid,
  'a=ice-ufrag:capdeseccio', 'a=ice-pwd:capdeseccio-sense-internet-0001', 'a=fingerprint:sha-256 ' + PRINT, 'a=setup:passive', 'a=sctp-port:5000', 'a=max-message-size:262144',
  `a=candidate:1 1 udp 2130706431 ${host} ${port} typ host`, 'a=end-of-candidates', ''].join('\r\n');

export class Direct {
  static get able() { return typeof RTCPeerConnection === 'function'; }
  constructor(host) {
    const [ip, port] = host.split(':'); this.host = host; this.words = []; this.dec = new TextDecoder(); this.enc = new TextEncoder();
    const pc = this.pc = new RTCPeerConnection({ iceServers: [] }), ch = this.ch = pc.createDataChannel('app', { negotiated: true, id: 0 });
    ch.binaryType = 'arraybuffer'; ch.bufferedAmountLowThreshold = FULL / 2;
    ch.onopen = () => this.onopen?.(); ch.onclose = () => this.end(); ch.onmessage = (e) => this.hear(new Uint8Array(e.data));
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed' || pc.connectionState === 'closed') this.end(); };
    (async () => {
      await pc.setLocalDescription(await pc.createOffer()); if (this.done) return;
      await pc.setRemoteDescription({ type: 'answer', sdp: answer(ip, port || PORT, /a=mid:(\S+)/.exec(pc.localDescription.sdp)?.[1] || '0') });
    })().catch(() => this.end());
  }
  end() { if (this.done) return; this.done = true; try { this.pc.close(); } catch { /* ja és tancada */ } this.onclose?.(); }
  close() { this.end(); }
  // Trames: 1 octet de tipus (bit 0 = última, bit 1 = dades), 4 d'identificador, i el contingut.
  frame(kind, id, bytes) { const f = new Uint8Array(5 + bytes.length); f[0] = kind; new DataView(f.buffer).setUint32(1, id); f.set(bytes, 5); this.ch.send(f); }
  send(text) { if (this.done) return; const b = this.enc.encode(text); for (let at = 0; ; at += PIECE) { const last = at + PIECE >= b.length; this.frame(last ? 1 : 0, 0, b.subarray(at, at + PIECE)); if (last) return; } }
  // Espera quan la cua és plena: les marques i el batec hi continuen passant entremig.
  async data(id, b) {
    for (let at = 0; ; at += PIECE) {
      while (this.ch.bufferedAmount > FULL) { if (this.done) throw { code: 'offline' }; await new Promise((r) => { const go = () => { clearTimeout(t); this.ch.removeEventListener('bufferedamountlow', go); r(); }, t = setTimeout(go, 500); this.ch.addEventListener('bufferedamountlow', go); }); }
      if (this.done) throw { code: 'offline' };
      const last = at + PIECE >= b.length; this.frame(last ? 3 : 2, id, b.subarray(at, at + PIECE)); if (last) return;
    }
  }
  hear(f) {
    if (this.done || f.length < 5) return; const b = f.subarray(5), last = f[0] & 1;
    if (f[0] & 2) return this.ondata?.(new DataView(f.buffer, f.byteOffset).getUint32(1), b, !!last);
    this.words.push(b); if (!last) return;
    let all = b; if (this.words.length > 1) { all = new Uint8Array(this.words.reduce((n, w) => n + w.length, 0)); let at = 0; for (const w of this.words) { all.set(w, at); at += w.length; } }
    this.words = []; this.onmessage?.({ data: this.dec.decode(all) });
  }
}
