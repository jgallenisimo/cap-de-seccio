// Exportació: afegeix les anotacions com a traços vectorials sobre el PDF original, sense tocar-ne el contingut.
import { primitives } from './geometry.js';

export async function exportPdf(bytes, layers, pdfjsDoc) {
  const L = window.PDFLib;
  let doc;
  try { doc = await L.PDFDocument.load(bytes); } catch (e) {
    throw /encrypt/i.test(String(e)) ? { code: 'encrypted' } : e;
  }
  const std = L.StandardFonts;
  const fonts = {};
  const names = { sans: std.HelveticaBold, dyn: std.TimesRomanBoldItalic, word: std.TimesRomanItalic };
  const font = async (f) => fonts[f] ??= await doc.embedFont(names[f]);
  for (const f of Object.keys(names)) await font(f);
  const safe = (f, t) => [...t].map((ch) => { try { fonts[f].encodeText(ch); return ch; } catch { return '?'; } }).join('');
  const measure = (t, f, s) => fonts[f].widthOfTextAtSize(safe(f, t), s);

  const byPage = new Map();
  for (const a of layers.flat()) byPage.set(a.page, [...(byPage.get(a.page) || []), a]);
  for (const [n, anns] of byPage) {
    if (n > doc.getPageCount()) continue;
    const page = doc.getPage(n - 1);
    const vp = (await pdfjsDoc.getPage(n)).getViewport({ scale: 1 });
    // Matriu "coordenades de pantalla → coordenades del PDF": resol rotació i retall de la pàgina.
    const o = vp.convertToPdfPoint(0, 0), x = vp.convertToPdfPoint(1, 0), y = vp.convertToPdfPoint(0, 1);
    const ops = [L.pushGraphicsState(), L.concatTransformationMatrix(x[0] - o[0], x[1] - o[1], y[0] - o[0], y[1] - o[1], o[0], o[1]),
      L.setLineCap(L.LineCapStyle.Round), L.setLineJoin(L.LineJoinStyle.Round)];
    const keys = {};
    for (const a of anns) {
      const rgb = [1, 3, 5].map((i) => parseInt(a.c.slice(i, i + 2), 16) / 255);
      ops.push(L.setStrokingRgbColor(...rgb), L.setFillingRgbColor(...rgb));
      for (const p of primitives(a, vp.width, vp.height, measure)) {
        if (p.text != null) {
          const f = fonts[p.font];
          const key = keys[p.font] ??= page.node.newFontDictionary(f.name, f.ref);
          ops.push(L.beginText(), L.setFontAndSize(key, p.size), L.setTextMatrix(1, 0, 0, -1, p.x, p.y), L.showText(f.encodeText(safe(p.font, p.text))), L.endText());
          continue;
        }
        if (!p.fill) ops.push(L.setLineWidth(p.lw));
        for (const [c, ...v] of p.segs) ops.push(c === 'M' ? L.moveTo(...v) : c === 'L' ? L.lineTo(...v) : c === 'C' ? L.appendBezierCurve(...v) : L.closePath());
        ops.push(p.fill ? L.fill() : L.stroke());
      }
    }
    ops.push(L.popGraphicsState());
    page.pushOperators(...ops);
  }
  return new Blob([await doc.save()], { type: 'application/pdf' });
}
