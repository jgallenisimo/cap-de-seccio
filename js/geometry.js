// Geometria única de les anotacions: la fan servir la pantalla (canvas) i l'exportació (PDF),
// de manera que el que es veu és exactament el que s'exporta.
//
// Format d'una anotació (v1); la versió, l'origen i l'esborrat de les compartides són a merge.js:
//   { v, id, page, type, c, w, t, ... }
//   page: pàgina de la partitura de referència (1..n)
//   coordenades: enters 0..10000, relatius a l'amplada (x) i l'alçada (y) de la pàgina
//   w: gruix o mida, com a fracció de l'amplada de la pàgina
//   stroke {pts:[x,y,...]} · arrow/circle {pts:[x1,y1,x2,y2]} · text {x,y,text} · symbol {x,y,sym}
//   hairpin {pts:[vèrtex x,y, extrem x,y], o: obertura (fracció de l'amplada)}
//   custom {x,y,d:[[x,y,...],...],lw}: símbol dibuixat a mà, en mil·lèsimes de la seva mida
//   g: grup de traços fets seguits (s'accepten junts) · src: id original si ve del cap de secció
export const Q = 10000;
const K = 0.5523;

const oval = (cx, cy, rx, ry) => [
  ['M', cx + rx, cy],
  ['C', cx + rx, cy + ry * K, cx + rx * K, cy + ry, cx, cy + ry],
  ['C', cx - rx * K, cy + ry, cx - rx, cy + ry * K, cx - rx, cy],
  ['C', cx - rx, cy - ry * K, cx - rx * K, cy - ry, cx, cy - ry],
  ['C', cx + rx * K, cy - ry, cx + rx, cy - ry * K, cx + rx, cy], ['Z']];
const line = (...p) => p.map(([x, y], i) => [i ? 'L' : 'M', x, y]);

// Símbols en una caixa d'alçada 1 centrada a l'origen (y cap avall). lw = gruix de línia.
export const SYMBOLS = {
  avall: { n: 'Arc avall', d: [{ s: line([-.38, .42], [-.38, -.36], [.38, -.36], [.38, .42]), lw: .09 }, { s: [...line([-.42, -.42], [.42, -.42], [.42, -.12], [-.42, -.12]), ['Z']], fill: 1 }] },
  amunt: { n: 'Arc amunt', d: [{ s: line([-.28, -.48], [0, .48], [.28, -.48]), lw: .1 }] },
  polze: { n: 'Polze', d: [{ s: oval(0, -.14, .24, .32), lw: .1 }, { s: line([0, .18], [0, .52]), lw: .1 }] },
  accent: { n: 'Accent', d: [{ s: line([-.5, -.26], [.5, 0], [-.5, .26]), lw: .1 }] },
  marcato: { n: 'Marcato', d: [{ s: line([-.28, .4], [0, -.4], [.28, .4]), lw: .11 }] },
  tenuto: { n: 'Tenuto', d: [{ s: line([-.42, 0], [.42, 0]), lw: .12 }] },
  staccato: { n: 'Staccato', d: [{ s: oval(0, 0, .14, .14), fill: 1 }] },
  caldero: { n: 'Calderó', d: [{ s: [['M', -.6, .28], ['C', -.6, -.55, .6, -.55, .6, .28]], lw: .1 }, { s: oval(0, .18, .1, .1), fill: 1 }] },
  respiracio: { n: 'Respiració', d: [{ s: [['M', -.12, -.3], ['C', .1, -.46, .3, -.1, -.14, .34], ['C', .06, 0, .02, -.08, -.08, -.1], ['C', -.2, -.14, -.2, -.26, -.12, -.3], ['Z']], fill: 1 }] },
  cesura: { n: 'Cesura', d: [{ s: line([-.3, .45], [.02, -.45]), lw: .09 }, { s: line([0, .45], [.32, -.45]), lw: .09 }] },
  cresc: { n: 'Regulador creixent', wide: 1, d: [{ s: line([1.3, -.32], [-1.3, 0], [1.3, .32]), lw: .08 }] },
  dim: { n: 'Regulador decreixent', wide: 1, d: [{ s: line([-1.3, -.32], [1.3, 0], [-1.3, .32]), lw: .08 }] },
  ulleres: { n: 'Atenció', wide: 1, d: [{ s: oval(-.42, .05, .3, .3), lw: .09 }, { s: oval(.42, .05, .3, .3), lw: .09 }, { s: [['M', -.13, 0], ['C', -.06, -.12, .06, -.12, .13, 0]], lw: .09 }, { s: line([-.72, 0], [-.92, -.3]), lw: .09 }, { s: line([.72, 0], [.92, -.3]), lw: .09 }] },
  sostingut: { n: 'Sostingut', d: [{ s: line([-.12, -.42], [-.12, .48]), lw: .06 }, { s: line([.12, -.48], [.12, .42]), lw: .06 }, { s: line([-.28, -.1], [.28, -.24]), lw: .13 }, { s: line([-.28, .24], [.28, .1]), lw: .13 }] },
  bemoll: { n: 'Bemoll', d: [{ s: [['M', -.18, -.55], ['L', -.18, .42], ['C', .12, .24, .3, .04, .18, -.08], ['C', .08, -.18, -.1, -.08, -.18, .04]], lw: .09 }] },
  becaire: { n: 'Becaire', d: [{ s: line([-.15, -.5], [-.15, .24], [.15, .14]), lw: .07 }, { s: line([.15, .5], [.15, -.24], [-.15, -.14]), lw: .07 }] },
  coda: { n: 'Coda', d: [{ s: oval(0, 0, .26, .34), lw: .09 }, { s: line([0, -.5], [0, .5]), lw: .07 }, { s: line([-.44, 0], [.44, 0]), lw: .07 }] },
};
export const DYNAMICS = ['pp', 'p', 'mp', 'mf', 'f', 'ff', 'fp', 'sfz'];
export const FINGERS = ['0', '1', '2', '3', '4'];
export const WORDS = ['pizz.', 'arco', 'div.', 'unis.', 'sul pont.', 'sul tasto', 'rit.', 'a tempo', 'cresc.', 'dim.'];

// Retorna primitives en píxels/punts per a una pàgina de W×H:
//   {segs, lw} traç · {segs, fill:true} ple · {text, x, y, size, font} (x,y = inici de la línia base)
export function primitives(a, W, H, measure) {
  const X = (v) => v / Q * W, Y = (v) => v / Q * H, lw = a.w * W;
  if (a.type === 'stroke') {
    const p = a.pts, n = p.length / 2;
    if (n < 2) return [{ segs: oval(X(p[0]), Y(p[1]), lw * .7, lw * .7), fill: true }];
    let px = X(p[0]), py = Y(p[1]);
    const s = [['M', px, py]];
    for (let i = 1; i < n - 1; i++) {
      const qx = X(p[2 * i]), qy = Y(p[2 * i + 1]);
      const ex = (qx + X(p[2 * i + 2])) / 2, ey = (qy + Y(p[2 * i + 3])) / 2;
      s.push(['C', px + (qx - px) * 2 / 3, py + (qy - py) * 2 / 3, ex + (qx - ex) * 2 / 3, ey + (qy - ey) * 2 / 3, ex, ey]);
      px = ex; py = ey;
    }
    s.push(['L', X(p[2 * n - 2]), Y(p[2 * n - 1])]);
    return [{ segs: s, lw }];
  }
  if (a.type === 'arrow') {
    const [x1, y1, x2, y2] = [X(a.pts[0]), Y(a.pts[1]), X(a.pts[2]), Y(a.pts[3])];
    const g = Math.atan2(y2 - y1, x2 - x1), h = Math.max(lw * 4.5, W * .014);
    const tip = (d) => [x2 - h * Math.cos(g + d), y2 - h * Math.sin(g + d)];
    return [{ segs: line([x1, y1], [x2, y2]), lw }, { segs: line(tip(.5), [x2, y2], tip(-.5)), lw }];
  }
  if (a.type === 'circle') {
    const [x1, y1, x2, y2] = [X(a.pts[0]), Y(a.pts[1]), X(a.pts[2]), Y(a.pts[3])];
    return [{ segs: oval((x1 + x2) / 2, (y1 + y2) / 2, Math.abs(x2 - x1) / 2, Math.abs(y2 - y1) / 2), lw }];
  }
  if (a.type === 'hairpin') {
    const [x1, y1, x2, y2] = [X(a.pts[0]), Y(a.pts[1]), X(a.pts[2]), Y(a.pts[3])], h = a.o * W / 2;
    return [{ segs: line([x2, y2 - h], [x1, y1], [x2, y2 + h]), lw }];
  }
  const x = X(a.x), y = Y(a.y);
  if (a.type === 'custom') return a.d.flatMap((d) => primitives({ type: 'stroke', w: a.lw / 1000, pts: d.map((v) => v * 10) }, lw, lw))
    .map((p) => ({ ...p, segs: p.segs.map(([o, ...v]) => [o, ...v.map((k, i) => k + (i % 2 ? y : x))]) }));
  if (a.type === 'text') return a.text.split('\n').map((text, i) => ({ text, x, y: y + i * lw * 1.2, size: lw, font: 'sans' }));
  const def = SYMBOLS[a.sym];
  if (def) return def.d.map((d) => ({
    segs: d.s.map(([o, ...v]) => [o, ...v.map((k, i) => (i % 2 ? y : x) + k * lw)]),
    ...(d.fill ? { fill: true } : { lw: d.lw * lw }),
  }));
  const font = DYNAMICS.includes(a.sym) ? 'dyn' : FINGERS.includes(a.sym) ? 'sans' : 'word';
  const size = lw * (font === 'dyn' ? 1.15 : .95);
  return [{ text: a.sym, x: x - measure(a.sym, font, size) / 2, y: y + size * .32, size, font }];
}

const FONT = {
  sans: (s) => `600 ${s}px Helvetica, Arial, sans-serif`,
  dyn: (s) => `italic 700 ${s}px "Times New Roman", Times, serif`,
  word: (s) => `italic 400 ${s}px "Times New Roman", Times, serif`,
};
const mctx = document.createElement('canvas').getContext('2d');
export const measureScreen = (t, f, s) => { mctx.font = FONT[f](100); return mctx.measureText(t).width * s / 100; };

function trace(ctx, segs) {
  ctx.beginPath();
  for (const [o, ...v] of segs) o === 'M' ? ctx.moveTo(...v) : o === 'L' ? ctx.lineTo(...v) : o === 'C' ? ctx.bezierCurveTo(...v) : ctx.closePath();
}
export function draw(ctx, a, W, H, halo = 0) {
  ctx.lineCap = ctx.lineJoin = 'round';
  for (const p of primitives(a, W, H, measureScreen)) {
    ctx.fillStyle = ctx.strokeStyle = halo ? '#ffd400' : a.c;
    if (p.text != null) {
      ctx.font = FONT[p.font](p.size);
      if (halo) { ctx.lineWidth = halo; ctx.strokeText(p.text, p.x, p.y); } else ctx.fillText(p.text, p.x, p.y);
      continue;
    }
    trace(ctx, p.segs);
    if (p.fill && !halo) ctx.fill();
    else { ctx.lineWidth = (p.lw || 0) + halo; ctx.stroke(); }
  }
}

// Punts representatius (en píxels) per saber si la goma toca l'anotació.
export function outline(a, W, H) {
  const out = [];
  for (const p of primitives(a, W, H, measureScreen)) {
    if (p.text != null) {
      const w = measureScreen(p.text, p.font, p.size);
      for (let k = 0; k <= w; k += Math.max(4, w / 12)) out.push([p.x + k, p.y - p.size * .3]);
      continue;
    }
    let l = null, start = null;
    const add = (x, y) => {
      if (l) { const n = Math.ceil(Math.hypot(x - l[0], y - l[1]) / 6); for (let i = 1; i < n; i++) out.push([l[0] + (x - l[0]) * i / n, l[1] + (y - l[1]) * i / n]); }
      out.push([x, y]); l = [x, y];
    };
    for (const [o, ...v] of p.segs) {
      if (o === 'M') { l = null; add(...v); start = l; }
      else if (o === 'L') add(...v);
      else if (o === 'C') { const b = l; for (let i = 1; i <= 8; i++) { const t = i / 8, u = 1 - t; add(u ** 3 * b[0] + 3 * u * u * t * v[0] + 3 * u * t * t * v[2] + t ** 3 * v[4], u ** 3 * b[1] + 3 * u * u * t * v[1] + 3 * u * t * t * v[3] + t ** 3 * v[5]); } }
      else if (start) add(...start);
    }
  }
  return out;
}
export const hits = (a, x, y, r, W, H) => outline(a, W, H).some(([px, py]) => Math.hypot(px - x, py - y) < r);

// Simplificació de Douglas-Peucker sobre [x,y,...]
export function simplify(pts, tol) {
  const n = pts.length / 2;
  if (n < 3) return pts;
  const keep = new Uint8Array(n); keep[0] = keep[n - 1] = 1;
  const stack = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const ax = pts[2 * a], ay = pts[2 * a + 1], dx = pts[2 * b] - ax, dy = pts[2 * b + 1] - ay, L = Math.hypot(dx, dy);
    let m = 0, k = -1;
    for (let i = a + 1; i < b; i++) {
      const ex = pts[2 * i] - ax, ey = pts[2 * i + 1] - ay;
      const d = L ? Math.abs(ex * dy - ey * dx) / L : Math.hypot(ex, ey);
      if (d > m) { m = d; k = i; }
    }
    if (m > tol) { keep[k] = 1; stack.push([a, k], [k, b]); }
  }
  const out = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(pts[2 * i], pts[2 * i + 1]);
  return out;
}

// Tot el que arriba de la xarxa passa per aquí abans de dibuixar-se.
export function clean(a) {
  if (!a || typeof a !== 'object' || typeof a.id !== 'string' || !/^[\w-]{1,40}$/.test(a.id)) return null;
  const num = (v) => typeof v === 'number' && Number.isFinite(v);
  if (!Number.isInteger(a.page) || a.page < 1 || !num(a.w) || a.w <= 0 || a.w > .3) return null;
  if (!/^#[0-9a-f]{6}$/i.test(a.c)) return null;
  const b = { v: 1, id: a.id, page: a.page, type: a.type, c: a.c, w: a.w, t: num(a.t) ? a.t : 0 };
  for (const k of ['g', 'src']) if (typeof a[k] === 'string' && /^[\w-]{1,40}$/.test(a[k])) b[k] = a[k];
  if (['stroke', 'arrow', 'circle'].includes(a.type)) {
    if (!Array.isArray(a.pts) || a.pts.length < 2 || a.pts.length % 2 || !a.pts.every(num)) return null;
    if (a.type !== 'stroke' && a.pts.length !== 4) return null;
    return { ...b, pts: a.pts.slice() };
  }
  if (a.type === 'hairpin') return Array.isArray(a.pts) && a.pts.length === 4 && a.pts.every(num) && num(a.o) && a.o >= 0 && a.o < .5 ? { ...b, pts: a.pts.slice(), o: a.o } : null;
  if (!num(a.x) || !num(a.y)) return null;
  if (a.type === 'custom') return Array.isArray(a.d) && a.d.length && a.d.length <= 60 && a.d.every((d) => Array.isArray(d) && d.length >= 2 && d.length % 2 === 0 && d.length < 2000 && d.every(num)) && num(a.lw) ? { ...b, x: a.x, y: a.y, d: a.d.map((d) => d.slice()), lw: a.lw } : null;
  if (a.type === 'text' && typeof a.text === 'string') return { ...b, x: a.x, y: a.y, text: a.text.slice(0, 300) };
  if (a.type === 'symbol' && typeof a.sym === 'string' && (Object.hasOwn(SYMBOLS, a.sym) || [...DYNAMICS, ...FINGERS, ...WORDS].includes(a.sym))) return { ...b, x: a.x, y: a.y, sym: a.sym };
  return null;
}
