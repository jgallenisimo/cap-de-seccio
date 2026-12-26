// Partitura d'exemple generada al moment, per provar l'app sense tenir cap PDF a mà.
export async function demoPdf() {
  const { PDFDocument, StandardFonts } = window.PDFLib;
  const doc = await PDFDocument.create();
  doc.setCreationDate(new Date(0)); doc.setModificationDate(new Date(0));
  const it = await doc.embedFont(StandardFonts.TimesRomanItalic), b = await doc.embedFont(StandardFonts.TimesRomanBold), r = await doc.embedFont(StandardFonts.TimesRoman);
  let bar = 1, seed = 7;
  const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (let p = 1; p <= 3; p++) {
    const g = doc.addPage([595, 842]);
    if (p === 1) { g.drawText('Estudi per a la secció', { x: 188, y: 780, size: 22, font: b }); g.drawText('Partitura de prova', { x: 246, y: 760, size: 12, font: it }); g.drawText('Violoncel', { x: 45, y: 742, size: 12, font: r }); }
    else g.drawText('Violoncel', { x: 45, y: 800, size: 10, font: r });
    g.drawText(String(p), { x: 294, y: 28, size: 11, font: r });
    let step = 4;
    for (let y = p === 1 ? 700 : 765; y > 80; y -= 74) {
      for (let i = 0; i < 5; i++) g.drawLine({ start: { x: 45, y: y - i * 6 }, end: { x: 550, y: y - i * 6 }, thickness: .6 });
      g.drawText(String(bar), { x: 45, y: y + 8, size: 8, font: it });
      const w = (550 - 45) / 4;
      for (let m = 0; m < 4; m++, bar++) {
        const x0 = 45 + m * w;
        g.drawLine({ start: { x: x0 + w, y }, end: { x: x0 + w, y: y - 24 }, thickness: .9 });
        for (let k = 0; k < 4; k++) {
          step = Math.max(-1, Math.min(9, step + Math.round((rnd() - .5) * 5)));
          const x = x0 + 18 + k * (w - 22) / 4, ny = y - 24 + step * 3, up = step < 4;
          g.drawEllipse({ x, y: ny, xScale: 3.9, yScale: 2.8 });
          g.drawLine({ start: { x: x + (up ? 3.5 : -3.5), y: ny }, end: { x: x + (up ? 3.5 : -3.5), y: ny + (up ? 20 : -20) }, thickness: .9 });
          if (step < 0) g.drawLine({ start: { x: x - 6.5, y: y - 30 }, end: { x: x + 6.5, y: y - 30 }, thickness: .6 });
        }
      }
    }
  }
  return (await doc.save()).slice().buffer;
}
