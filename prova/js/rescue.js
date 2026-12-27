// Lector d'emergència. No fa servir cap altra peça de l'app: si l'app no arrenca, llegeix les pàgines que ja hi ha desades com a imatges.
// Les anotacions s'hi posen si es pot (geometry.js); si no, es veu la partitura neta.
(function () {
  var NAME = location.pathname.indexOf('/prova/') >= 0 ? 'cap-de-seccio-prova' : 'cap-de-seccio', box, db, cur = null, shownUp = false;
  function get(k) { return new Promise(function (ok, no) { try { var r = db.transaction('kv').objectStore('kv').get(k); r.onsuccess = function () { ok(r.result); }; r.onerror = function () { no(r.error); }; } catch (e) { no(e); } }); }
  function open() { return new Promise(function (ok, no) { var r = indexedDB.open(NAME); r.onupgradeneeded = function () { r.transaction.abort(); }; r.onsuccess = function () { ok(r.result); }; r.onerror = function () { no(r.error); }; }); }
  function add(to, tag, text, run) { var e = document.createElement(tag); if (text) e.textContent = text; if (run) e.onclick = run; to.append(e); return e; }
  async function start(why) {
    if (window.__ready || shownUp) return; shownUp = true; if (why) console.warn('emergència', why);
    try { db = await open(); var scores = (await get('scores')) || [], ready = []; for (var s of scores) if (await get('pic:' + s.hash + ':1')) ready.push(s); } catch (e) { shownUp = false; return; }
    if (window.__ready || !ready.length) { shownUp = false; return; }
    box = document.getElementById('rescue'); box.replaceChildren(); box.hidden = false;
    add(box, 'h2', 'L\'app no ha arrencat bé'); add(box, 'p', 'Pots llegir igualment les teves partitures. No s\'ha perdut res.');
    var retry = add(box, 'button', 'Torna-ho a provar', function () { location.reload(); }); retry.className = 'main';
    ready.forEach(function (s) { add(box, 'button', s.title, function () { read(s); }); });
  }
  async function read(s) {
    cur = { s: s, n: s.page || 1, marks: [] };
    try { var id = s.layer || s.hash, own = (await get('personal:' + id)) || [], dec = (s.code && await get('dec:' + s.code + (s.layer ? ':ref' : ''))) || {}, all = (s.code && await get('shared:' + s.code)) || {}; var list = (all.anns || []).filter(function (a) { return !a.del; }), m = null; try { m = await import('./merge.js'); } catch (e) { /* sense saber quines han canviat */ } cur.marks = list.filter(function (a) { return m ? !m.fate(dec, a) : !dec[a.id]; }).concat(own); } catch (e) { /* sense anotacions */ }
    try { cur.geo = await import('./geometry.js'); } catch (e) { /* sense anotacions */ }
    show();
  }
  async function show() {
    var c = cur, n = c.n, d = null; try { d = await get('pic:' + c.s.hash + ':' + n); } catch (e) { /* es diu a sota */ } if (cur !== c || c.n !== n) return;
    box.replaceChildren(); box.className = 'read'; var out = add(box, 'button', '‹ ' + n + '/' + c.s.pages, function () { cur = null; shownUp = false; box.className = ''; start(); }); out.className = 'out';
    if (!d) return void add(box, 'p', 'Aquesta pàgina no està desada.');
    var img = new Image(), url = URL.createObjectURL(new Blob([d.data], { type: 'image/jpeg' })); img.onload = function () { URL.revokeObjectURL(url); }; img.src = url; box.append(img);
    try { await img.decode(); if (c.geo && c.marks.length) { var k = document.createElement('canvas'); k.width = img.naturalWidth; k.height = img.naturalHeight; var g = k.getContext('2d'); g.drawImage(img, 0, 0); c.marks.forEach(function (a) { if (a.page === n) try { c.geo.draw(g, a, k.width, k.height); } catch (e) { /* aquesta no */ } }); if (cur === c && c.n === n) img.replaceWith(k); } } catch (e) { /* es queda la imatge */ }
  }
  function go(d) { if (!cur) return; var n = Math.max(1, Math.min(cur.s.pages, cur.n + d)); if (n !== cur.n) { cur.n = n; show(); } }
  addEventListener('click', function (e) { if (cur && box.contains(e.target) && e.target.tagName !== 'BUTTON') go(e.clientX < innerWidth * .4 ? -1 : 1); });
  addEventListener('keydown', function (e) { if (!cur) return; if (/Right|Down|Space|Enter/.test(e.code)) { e.preventDefault(); go(1); } else if (/Left|Up/.test(e.code)) { e.preventDefault(); go(-1); } });
  addEventListener('error', function (e) { if (e.target && e.target.tagName === 'SCRIPT') start('no s\'ha carregat ' + e.target.src); }, true);
  window.__rescue = start; window.__rescued = function () { return !!cur; };
  setTimeout(function () { start('l\'app triga massa'); }, 12000);
})();
