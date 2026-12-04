{
const $ = id => document.getElementById(id);
const MAXD = 1400, PAL = ['#ff2d95', '#00b4ff', '#ffd400', '#39d353', '#ff6a00', '#8b5cf6', '#00e0c6', '#ff4040', '#b5e61d', '#ff9ecd'];
const PCOL = ['#3fae2a', '#e0338a', '#d9a400', '#2a8bd6'];
const S = { img: null, P: null, w: 0, h: 0, planes: [], off: [], manual: [], holds: [], sel: -1, mode: 'box', poly: [], drag: null, hist: [], nid: 1, hover: null, rplane: 0 };
const cImg = $('cImg'), cMask = $('cMask'), cDraw = $('cDraw');
const step = () => +$('step').value || 20;
const contrastOpt = () => (+$('contrast').value <= 6 ? 'auto' : +$('contrast').value);
S.rect = false; S.view = null;
// tester / user mode, remembered in this browser
try { if (localStorage.getItem('holdTester') === '1') $('tester').checked = true; } catch {}
document.body.classList.toggle('tester', $('tester').checked);
const syncPro = () => { $('proBtn').classList.toggle('on', $('tester').checked); $('proBtn').setAttribute('aria-pressed', $('tester').checked); };
$('proBtn').onclick = () => { $('tester').checked = !$('tester').checked; $('tester').onchange(); syncPro(); }; syncPro();
$('tester').onchange = () => { document.body.classList.toggle('tester', $('tester').checked); try { localStorage.setItem('holdTester', $('tester').checked ? '1' : '0'); } catch {} if (!$('tester').checked && S.tool === 'hole') setTool('select'); renderAll(); };

function toast(t, act) {
  const e = $('toast'); e.textContent = t; e.classList.toggle('act', !!act);
  if (act) { const b = document.createElement('button'); b.textContent = act.label; b.onclick = () => { e.classList.remove('show'); act.fn(); }; e.append(b); }
  e.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => e.classList.remove('show'), act ? 4500 : 1800);
}
function snap() { S.hist.push({ off: S.off.slice(), manual: S.manual.slice(), holds: S.holds.slice(), sel: S.sel }); if (S.hist.length > 60) S.hist.shift(); }
function undo() { const s = S.hist.pop(); if (!s) return toast('Rien à annuler'); const refitNeeded = s.off.length !== S.off.length || s.manual.length !== S.manual.length; S.off = s.off; S.manual = s.manual; S.holds = s.holds; S.sel = s.sel; refitNeeded ? refit() : renderAll(); }

// ---------- loading ----------
function setAspect(w, h) { const st = $('stage').style; st.aspectRatio = w + ' / ' + h; st.maxWidth = isTouch() ? '' : `calc((100vh - 190px) * ${(w / h).toFixed(4)})`; }
async function loadSrc(src) { const im = new Image(); im.src = src; await im.decode(); return loadImage(im); }
// draw the photo (or its cropped part), show the loading wheel over it for at least 0.5 s, then fit the grid and detect holds
async function loadImage(im, cr) {
  const sx = cr ? cr.sx : 0, sy = cr ? cr.sy : 0, sw = cr ? cr.sw : im.naturalWidth, sh = cr ? cr.sh : im.naturalHeight;
  document.body.classList.remove('nophoto', 'cropping'); stopGuide();
  const sc = Math.min(1, MAXD / Math.max(sw, sh)), w = Math.round(sw * sc), h = Math.round(sh * sc);
  S.rect = false; $('rectify').checked = false; S.view = null; S.touchDraw = null;
  for (const c of [cImg, cMask]) { c.width = w; c.height = h; }
  setAspect(w, h);
  const x = cImg.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(im, sx, sy, sw, sh, 0, 0, w, h);
  S.img = x.getImageData(0, 0, w, h); S.w = w; S.h = h; S.P = Core.prep({ w, h, data: S.img.data });
  S.holds = []; S.planes = []; S.sel = -1; S.hist = []; S.poly = []; S.hi = null; S.nid = 1; S.off = []; S.manual = []; S.rplane = 0; Z.z = 1; Z.tx = 0; Z.ty = 0;
  $('gbanner').hidden = true; $('sheet').hidden = true; applyView();
  $('busy').hidden = false; const t0 = performance.now();
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); // let the photo and the wheel show first
  try { refit(); autoDetect(false); }
  finally { const left = 500 - (performance.now() - t0); if (left > 0) await new Promise(r => setTimeout(r, left)); $('busy').hidden = true; }
}

// ---------- crop step (photos chosen from the gallery or a folder) ----------
const CR = { im: null, url: null, r: [0, 0, 1, 1], d: null };
async function openCrop(file) {
  const url = URL.createObjectURL(file), im = new Image(); im.src = url;
  try { await im.decode(); } catch { URL.revokeObjectURL(url); return toast('Impossible d’ouvrir cette photo'); }
  if (CR.url) URL.revokeObjectURL(CR.url);
  Object.assign(CR, { im, url, r: [0, 0, 1, 1] }); $('cropImg').src = url;
  stopGuide(); document.body.classList.add('cropping'); placeCrop(); $('stage').scrollIntoView({ block: 'start' });
}
function placeCrop() { const [x0, y0, x1, y1] = CR.r, c = $('crect').style; c.left = x0 * 100 + '%'; c.top = y0 * 100 + '%'; c.width = (x1 - x0) * 100 + '%'; c.height = (y1 - y0) * 100 + '%'; }
function closeCrop() { document.body.classList.remove('cropping'); if (!S.P) startGuide(); else applyView(); }
$('crect').addEventListener('pointerdown', e => { e.preventDefault(); $('crect').setPointerCapture(e.pointerId); CR.d = { h: e.target.dataset.h || 'move', x: e.clientX, y: e.clientY, r: CR.r.slice(), b: $('cropBox').getBoundingClientRect() }; });
$('crect').addEventListener('pointermove', e => {
  const D = CR.d; if (!D) return; const dx = (e.clientX - D.x) / D.b.width, dy = (e.clientY - D.y) / D.b.height, M = 0.1, cl = (v, a, b) => Math.min(b, Math.max(a, v));
  let [x0, y0, x1, y1] = D.r;
  if (D.h === 'move') { const w = x1 - x0, h = y1 - y0; x0 = cl(x0 + dx, 0, 1 - w); y0 = cl(y0 + dy, 0, 1 - h); x1 = x0 + w; y1 = y0 + h; }
  else { if (D.h.includes('w')) x0 = cl(x0 + dx, 0, x1 - M); if (D.h.includes('e')) x1 = cl(x1 + dx, x0 + M, 1); if (D.h.includes('n')) y0 = cl(y0 + dy, 0, y1 - M); if (D.h.includes('s')) y1 = cl(y1 + dy, y0 + M, 1); }
  CR.r = [x0, y0, x1, y1]; placeCrop();
});
for (const ev of ['pointerup', 'pointercancel']) $('crect').addEventListener(ev, () => { CR.d = null; });
$('cropCancel').onclick = closeCrop;
$('cropOk').onclick = () => { const W = CR.im.naturalWidth, H = CR.im.naturalHeight, [x0, y0, x1, y1] = CR.r;
  const cr = { sx: Math.round(x0 * W), sy: Math.round(y0 * H), sw: Math.round((x1 - x0) * W), sh: Math.round((y1 - y0) * H) };
  loadImage(CR.im, cr).catch(() => toast('Impossible d’ouvrir cette photo')); };
// fit every wall plane, then re-attach existing holds to the plane they sit in and re-measure them
function refit() {
  S.planes = Core.fitPlanesAuto(S.P, { step: step(), contrast: contrastOpt(), off: S.off, manual: S.manual });
  if (S.planes.contrast) $('cv').textContent = contrastOpt() === 'auto' ? `auto (${S.planes.contrast})` : String(contrastOpt());
  S.planes.forEach(pl => Core.preparePlane(S.P, pl, step()));
  if (S.rplane >= S.planes.length) S.rplane = 0;
  S.holds.forEach(hd => { hd.plane = planeAt(hd.bb.x0 / 2 + hd.bb.x1 / 2, hd.bb.y0 / 2 + hd.bb.y1 / 2, hd.mask); measure(hd); });
  const sel = $('rplane'); sel.innerHTML = S.planes.map((_, i) => `<option value="${i}">${i + 1}</option>`).join(''); sel.value = S.rplane; $('rpl').hidden = !S.rect || S.planes.length < 2;
  renderAll();
}
function planeAt(x, y, mask) {
  if (!S.planes.length) return -1; if (S.planes.length === 1) return 0;
  if (mask) { const cnt = S.planes.map(pl => { let n = 0; for (let i = 0; i < mask.length; i += 3) if (mask[i] && pl.region[i]) n++; return n; }); const b = cnt.indexOf(Math.max(...cnt)); if (cnt[b] > 0) return b; }
  const p = Math.round(y) * S.w + Math.round(x); return S.planes.findIndex(pl => pl.region[p]);
}

// ---------- holds ----------
function measure(hd) {
  const pl = S.planes[hd.plane]; if (!pl) { hd.r = null; return; }
  const G = pl.G, { w } = S, b = hd.bb, m = hd.mask, pts = [];
  for (let y = b.y0; y <= b.y1; y++) for (let x = b.x0; x <= b.x1; x++) if (m[y * w + x]) pts.push(G.toWall(x + 0.5, y + 0.5));
  if (pts.length < 3) { hd.r = null; return; }
  const r = Core.lengthWidth(pts, G.cmPx);
  r.cx = r.mid[0] - pl.org[0]; r.cy = r.mid[1] - pl.org[1];
  r.img = ['A', 'B', 'C', 'D'].map(k => G.toImg(...r[k]));
  r.view = G.view(...r.mid); r.infl = Math.tan(r.view * Math.PI / 180);
  r.tpl = Core.templateSize(pts, r.A, r.B);
  hd.r = r;
}
function newHold(mask, plane) { const id = S.nid++; const hd = { id, name: 'Prise ' + id, color: PAL[(id - 1) % PAL.length], mask, bb: Core.bbox(mask, S.w, S.h), edge: !!mask.edge, plane }; measure(hd); return hd; }
function addMask(mask, plane, mode) { // mode: new | add | sub
  const bb = Core.bbox(mask, S.w, S.h); if (!bb && mode !== 'sub') return toast('Rien de sélectionné ici');
  snap();
  const wasNew = mode !== 'sub' && S.sel < 0;
  if (mode === 'new' || S.sel < 0) { S.holds.push(newHold(mask, plane)); S.sel = S.holds.length - 1; }
  else {
    const o = S.holds[S.sel], m = new Uint8Array(o.mask);
    for (let i = 0; i < m.length; i++) m[i] = mode === 'add' ? (m[i] | mask[i]) : (m[i] & !mask[i] ? 1 : 0);
    const nb = Core.bbox(m, S.w, S.h); if (!nb) { S.holds.splice(S.sel, 1); S.sel = -1; renderAll(); return; }
    const n = { ...o, mask: m, bb: nb }; measure(n); S.holds[S.sel] = n;
  }
  if (mode !== 'sub') takeFrom(S.sel, mask, mode === 'new' || wasNew);
  renderAll();
}
// a pixel belongs to one hold: what hold `keep` gained leaves the others; a hold left with under 40% of itself is dropped
function takeFrom(keep, m, inherit) {
  const hk = S.holds[keep], out = []; let heir = null, heirN = 0;
  S.holds.forEach((o, j) => {
    if (j === keep) { out.push(o); return; }
    const b = o.bb; let ov = 0, tot = 0;
    for (let y = b.y0; y <= b.y1; y++) for (let x = b.x0; x <= b.x1; x++) { const p = y * S.w + x; if (o.mask[p]) { tot++; if (m[p]) ov++; } }
    if (!ov) { out.push(o); return; }
    if (tot - ov < 0.4 * tot || tot - ov < 25) { if (ov > heirN) { heir = o; heirN = ov; } return; }
    const nm = new Uint8Array(o.mask); for (let y = b.y0; y <= b.y1; y++) for (let x = b.x0; x <= b.x1; x++) { const p = y * S.w + x; if (m[p]) nm[p] = 0; }
    const n = { ...o, mask: nm, bb: Core.bbox(nm, S.w, S.h) }; measure(n); out.push(n);
  });
  // a new hold drawn over an old one replaces it: keep the old number and colour
  if (inherit && heir) { hk.id = heir.id; hk.name = heir.name; hk.color = heir.color; if (S.nid === hk.id + 1) S.nid--; S.nid = Math.max(S.nid, ...out.map(o => o.id + 1)); }
  S.holds = out; S.sel = out.indexOf(hk);
}
function autoDetect(undoable = true) {
  if (!S.planes.length) return toast('Aucune grille trouvée sur cette photo');
  if (undoable) snap();
  const ms = Core.detectAll(S.P, S.planes, { step: step(), tol: +$('wtol').value, split: $('split').checked });
  let dropped = 0; const hs = [];
  S.nid = 1;
  for (const m of ms) { const hd = newHold(m, m.plane); if (hd.r && Core.isSurface(hd.r, hd.edge)) { dropped++; continue; } hs.push(hd); }
  hs.sort((a, b) => sizeKey(a) - sizeKey(b));
  hs.forEach((hd, i) => { hd.id = i + 1; hd.name = 'Prise ' + (i + 1); hd.color = PAL[i % PAL.length]; }); S.nid = hs.length + 1;
  S.holds = hs; S.sel = -1;
  renderAll(); toast(hs.length + (hs.length > 1 ? ' prises trouvées' : ' prise trouvée') + (dropped ? `, ${dropped} bord${dropped > 1 ? 's' : ''} de panneau ou surface${dropped > 1 ? 's' : ''} ignoré${dropped > 1 ? 's' : ''}` : ''));
}
const CUT_GREY = '#8f8a82', holdCol = hd => hd.edge ? CUT_GREY : hd.color; // holds cut by the photo edge are shown in grey
const sizeKey = hd => !hd.r || !hd.r.tpl ? 1e9 : hd.r.tpl.monster ? 1e8 + hd.r.length : hd.r.tpl.size * 1000 + hd.r.length;
const sizeText = hd => { const t = hd.r && hd.r.tpl; if (!t) return '—'; return t.monster ? 'monstre' : (hd.edge ? '≥' : '') + t.size; };
function sortedHolds() { return S.holds.map((hd, k) => [hd, k]).sort((p, q) => (p[0].edge - q[0].edge) || (sizeKey(p[0]) - sizeKey(q[0]))); }
function rectMask(r) { const m = new Uint8Array(S.w * S.h); for (let y = Math.max(0, r[1] | 0); y <= Math.min(S.h - 1, r[3]); y++) for (let x = Math.max(0, r[0] | 0); x <= Math.min(S.w - 1, r[2]); x++) m[y * S.w + x] = 1; return m; }
function holdAt(x, y) { x = Math.floor(x); y = Math.floor(y); if (x < 0 || y < 0 || x >= S.w || y >= S.h) return -1; const p = y * S.w + x; for (let i = S.holds.length - 1; i >= 0; i--) if (S.holds[i].mask[p]) return i; return -1; }

// ---------- start screen: four capture tips, each a short looping sketch ----------
const TIPS = [
  ['Cadrez toute la prise', 'Laissez un peu de mur tout autour.'],
  ['Face au mur', 'Tenez le téléphone parallèle au mur, pas de biais.'],
  ['Gardez la grille visible', 'Les trous du mur autour de la prise donnent l’échelle.'],
  ['Rien devant', 'Écartez cordes, dégaines et grimpeurs du cadre.']];
function buildGuide() {
  const HOLD = 'M126 80C138 58 184 55 198 72C212 89 206 119 187 129C166 141 137 137 125 121C115 107 116 93 126 80Z';
  const under = (x, y) => x > 104 && x < 216 && y > 44 && y < 152;
  const holes = (cls, stagger) => { let o = '', k = 0; for (let y = 20; y <= 180; y += 40) for (let x = 20; x <= 300; x += 40) { if (under(x, y)) continue; o += `<circle class="${cls}" cx="${x}" cy="${y}" r="3.4" fill="#4a4f55"${stagger ? ` style="--d:${k++}"` : ''}/>`; } return o; };
  const wall = '<rect x="0" y="0" width="320" height="200" fill="#d9d4ca"/>';
  const hold = `<path d="${HOLD}" fill="#e8a33b"/><path d="${HOLD}" fill="none" stroke="#9a6514" stroke-width="2"/><circle cx="162" cy="98" r="4" fill="#5a3a0a"/>`;
  const ok = '<g class="ok"><circle cx="290" cy="30" r="15" fill="#3fae2a"/><path d="M283 30l5 5 9-10" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></g>';
  const corner = (x, y, dx, dy) => `<path d="M${x} ${y + 18 * dy}V${y}H${x + 18 * dx}"/>`;
  const finder = `<g class="an finder" fill="none" stroke="#1c1a17" stroke-width="4" stroke-linecap="square">${corner(84, 40, 1, 1)}${corner(236, 40, -1, 1)}${corner(84, 160, 1, -1)}${corner(236, 160, -1, -1)}</g>`;
  const lines = '<g class="gl" stroke="#3fae2a" stroke-width="1.4" opacity=".75">' + [20, 60, 100, 140, 180, 220, 260, 300].map(x => `<line x1="${x}" y1="8" x2="${x}" y2="192"/>`).join('') + [20, 60, 100, 140, 180].map(y => `<line x1="8" y1="${y}" x2="312" y2="${y}"/>`).join('') + '</g>';
  const rope = '<g class="an rope"><path d="M60 -10C120 60 150 90 170 120S230 190 250 214" fill="none" stroke="#2f5fb4" stroke-width="11" stroke-linecap="round"/><path d="M60 -10C120 60 150 90 170 120S230 190 250 214" fill="none" stroke="#7fa3e0" stroke-width="3" stroke-dasharray="6 9" stroke-linecap="round"/></g>';
  const v = (n, body) => `<g class="v v${n}">${body}</g>`;
  $('gviz').innerHTML = `<svg viewBox="0 0 320 200">${
    v(1, wall + holes('h') + hold + finder + ok)}${
    v(2, `<g class="an wallg">${wall}${holes('h')}${hold}</g>` + ok)}${
    v(3, wall + lines + holes('hole', true) + hold + ok)}${
    v(4, wall + holes('h') + hold + rope + ok)}</svg>`;
  $('gdots').innerHTML = TIPS.map((t, i) => `<button aria-label="Conseil ${i + 1} : ${t[0]}"></button>`).join('');
  [...$('gdots').children].forEach((b, i) => b.onclick = () => { showTip(i); restartGuide(); });
}
let tipI = 0, tipT = null;
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
function showTip(i) {
  tipI = i; $('gTitle').textContent = TIPS[i][0];
  $('gviz').querySelectorAll('.v').forEach((g, k) => g.classList.toggle('on', k === i));
  [...$('gdots').children].forEach((b, k) => b.setAttribute('aria-current', k === i));
}
function restartGuide() { clearInterval(tipT); tipT = calm() ? null : setInterval(() => showTip((tipI + 1) % TIPS.length), 3000); }
// touch screens: a coarse pointer, or touch without hover (some browsers report neither query reliably)
if (matchMedia('(pointer: coarse)').matches || (navigator.maxTouchPoints > 0 && !matchMedia('(hover: hover)').matches)) document.body.classList.add('touch');
function startGuide() { if (!$('gviz').firstChild) buildGuide(); showTip(0); restartGuide(); }
function stopGuide() { clearInterval(tipT); tipT = null; }

// ---------- view: zoom and pan (CSS transform on the photo, overlay drawn at screen resolution) ----------
const Z = { z: 1, tx: 0, ty: 0 }, ZMAX = 16;
const stageR = () => $('stage').getBoundingClientRect();
function resetView() { Z.z = 1; Z.tx = 0; Z.ty = 0; applyView(); }
function applyView() {
  const r = stageR(); Z.z = Math.min(ZMAX, Math.max(1, Z.z));
  Z.tx = Math.min(0, Math.max(r.width * (1 - Z.z), Z.tx)); Z.ty = Math.min(0, Math.max(r.height * (1 - Z.z), Z.ty));
  $('view').style.transform = `translate(${Z.tx}px,${Z.ty}px) scale(${Z.z})`;
  $('view').classList.toggle('px', cImg.width && Z.z * r.width / cImg.width > 2.5);
  $('zv').textContent = Math.round(Z.z * 100) + '%'; $('stage').classList.toggle('zoomed', Z.z > 1.01);
  drawOverlay();
}
function zoomAt(cx, cy, f) { const ix = (cx - Z.tx) / Z.z, iy = (cy - Z.ty) / Z.z; Z.z = Math.min(ZMAX, Math.max(1, Z.z * f)); Z.tx = cx - ix * Z.z; Z.ty = cy - iy * Z.z; applyView(); }
// pointer -> canvas coordinates (photo pixels, or rectified-view pixels), and -> photo pixels
function cpos(e) { const r = stageR(), b = r.width / cImg.width * Z.z; return [(e.clientX - r.left - Z.tx) / b, (e.clientY - r.top - Z.ty) / b]; }
function toPhoto(p) { if (S.rect && S.view) { const V = S.view; return V.G.toImg(V.X0 + p[0] / V.k, V.Y0 + p[1] / V.k); } return p; }
const pos = e => toPhoto(cpos(e));

// ---------- drawing ----------
function renderMasks() {
  const x = cMask.getContext('2d'); x.clearRect(0, 0, S.w, S.h);
  if (!$('showMask').checked) return;
  const id = x.createImageData(S.w, S.h), d = id.data;
  S.holds.forEach((hd, k) => {
    const c = holdCol(hd), R = parseInt(c.slice(1, 3), 16), G = parseInt(c.slice(3, 5), 16), B = parseInt(c.slice(5, 7), 16), a = dimmed(hd) && k !== S.sel ? 25 : hd.edge ? (k === S.sel ? 200 : 175) : k === S.sel ? 150 : 95;
    const src = S.img.data, grey = hd.edge && !(dimmed(hd) && k !== S.sel); // cut holds: the photo itself in black and white
    for (let y = hd.bb.y0; y <= hd.bb.y1; y++) for (let xx = hd.bb.x0; xx <= hd.bb.x1; xx++) { const p = y * S.w + xx; if (!hd.mask[p]) continue;
      if (grey) { const q = 4 * p, l = 0.299 * src[q] + 0.587 * src[q + 1] + 0.114 * src[q + 2]; d[q] = d[q + 1] = d[q + 2] = l * 0.8 + 30; d[q + 3] = 245; }
      else { d[4 * p] = R; d[4 * p + 1] = G; d[4 * p + 2] = B; d[4 * p + 3] = a; } }
  });
  x.putImageData(id, 0, 0);
}
const gridOn = () => $('showGrid').checked;
function drawOverlay() {
  const r = stageR(); if (!r.width) return; const dpr = window.devicePixelRatio || 1;
  const W = Math.round(r.width * dpr), H = Math.round(r.height * dpr); if (cDraw.width !== W || cDraw.height !== H) { cDraw.width = W; cDraw.height = H; }
  const x = cDraw.getContext('2d'); x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, W, H); if (!S.P || !cImg.width) return;
  const b = r.width / cImg.width, k = dpr * b * Z.z; x.setTransform(k, 0, 0, k, dpr * Z.tx, dpr * Z.ty); x.lineJoin = 'round'; x.lineCap = 'round';
  const u = Math.max(cImg.width, cImg.height) / 900 / Z.z;
  if (S.rect) rectOverlay(x, u); else photoOverlay(x, u);
  if (S.rect && S.view) { x.setTransform(dpr, 0, 0, dpr, 0, 0); scaleBar(x, b * Z.z, r.width); }
}
function photoOverlay(x, u) {
  const st = step(), multi = S.planes.length > 1, T = $('tester').checked, holeTool = activeTool() === 'hole';
  S.planes.forEach((pl, i) => {
    const G = pl.G, col = PCOL[i % PCOL.length];
    if (gridOn()) {
      x.save(); x.beginPath(); pl.poly.forEach((p, k) => k ? x.lineTo(...p) : x.moveTo(...p)); x.closePath(); x.clip();
      if (multi) { x.fillStyle = col + '18'; x.fill(); }
      const e = G.ext, pad = 10 * st; x.strokeStyle = col + '99'; x.lineWidth = 1.2 * u; x.beginPath();
      for (let gx = e.x0 - pad; gx <= e.x1 + pad + 1e-6; gx += st) for (let t = 0; t <= 40; t++) { const p = G.toImg(gx, e.y0 - pad + (e.y1 - e.y0 + 2 * pad) * t / 40); t ? x.lineTo(...p) : x.moveTo(...p); }
      for (let gy = e.y0 - pad; gy <= e.y1 + pad + 1e-6; gy += st) for (let t = 0; t <= 40; t++) { const p = G.toImg(e.x0 - pad + (e.x1 - e.x0 + 2 * pad) * t / 40, gy); t ? x.lineTo(...p) : x.moveTo(...p); }
      x.stroke(); x.restore();
    }
    if (gridOn() || holeTool) for (const hl of pl.holes) {
      if (!hl.used && !T) continue;
      x.lineWidth = 2.2 * u; x.strokeStyle = hl.used ? col : '#ffb020';
      x.beginPath(); x.arc(hl.x, hl.y, Math.max(hl.r * 1.6, 6 * u), 0, 7); x.stroke();
    }
  });
  if (T && (gridOn() || holeTool)) for (const o of S.off) {
    x.lineWidth = 2.2 * u; x.strokeStyle = '#ff3b30'; x.beginPath(); x.moveTo(o[0] - 6 * u, o[1] - 6 * u); x.lineTo(o[0] + 6 * u, o[1] + 6 * u); x.moveTo(o[0] + 6 * u, o[1] - 6 * u); x.lineTo(o[0] - 6 * u, o[1] + 6 * u); x.stroke();
  }
  S.holds.forEach((hd, k) => {
    if (!hd.r || (dimmed(hd) && k !== S.sel)) return; const [A, B, C, D] = hd.r.img, sel = k === S.sel;
    segs(x, A, B, C, D, holdCol(hd), (sel ? 3.5 : 2.5) * u, u);
    holdLabels(x, A, B, C, D, hd, u);
  });
  // selected hold outline while editing or when its panel is open, so it is easy to find
  if (!S.touchDraw && S.sel >= 0 && S.holds[S.sel]) { x.strokeStyle = '#fff'; x.lineWidth = 1.6 * u; x.setLineDash([5 * u, 4 * u]); const bb = S.holds[S.sel].bb; x.strokeRect(bb.x0 - 2 * u, bb.y0 - 2 * u, bb.x1 - bb.x0 + 1 + 4 * u, bb.y1 - bb.y0 + 1 + 4 * u); x.setLineDash([]); }
  const D = S.drag;
  if (D && !D.pan && D.moved && activeTool() === 'box') { const [a, b, c, d] = D.r; x.strokeStyle = D.erase ? '#ff3b30' : '#e8a33b'; x.lineWidth = 2 * u; x.setLineDash([6 * u, 4 * u]); x.strokeRect(a, b, c - a, d - b); x.setLineDash([]); }
  if (S.poly.length) {
    const er = !S.touchDraw && eraseNow(); x.strokeStyle = er ? '#ff3b30' : '#e8a33b'; x.fillStyle = er ? 'rgba(255,59,48,.18)' : 'rgba(232,163,59,.2)'; x.lineWidth = 2 * u; x.beginPath();
    S.poly.forEach((p, i) => i ? x.lineTo(...p) : x.moveTo(...p)); if (S.hover && !S.lasso) x.lineTo(...S.hover); x.fill(); x.stroke();
    if (!S.lasso) for (const p of S.poly) { x.beginPath(); x.arc(p[0], p[1], 3.5 * u, 0, 7); x.fillStyle = x.strokeStyle; x.fill(); }
  }
}
function rectOverlay(x, u) {
  const V = S.view; if (!V) return; const { G, X0, Y0, k } = V, Tm = (a, b) => [(a - X0) * k, (b - Y0) * k], st = step(), e = G.ext;
  if (gridOn()) { x.strokeStyle = 'rgba(63,174,42,.5)'; x.lineWidth = u; x.beginPath();
    for (let gx = Math.ceil((X0 - e.x0) / st) * st + e.x0; gx <= V.X1; gx += st) { x.moveTo(...Tm(gx, Y0)); x.lineTo(...Tm(gx, V.Y1)); }
    for (let gy = Math.ceil((Y0 - e.y0) / st) * st + e.y0; gy <= V.Y1; gy += st) { x.moveTo(...Tm(X0, gy)); x.lineTo(...Tm(V.X1, gy)); }
    x.stroke(); }
  S.holds.forEach((hd, n) => {
    if (!hd.r || hd.plane !== S.rplane) return; const r = hd.r;
    segs(x, Tm(...r.A), Tm(...r.B), Tm(...r.C), Tm(...r.D), holdCol(hd), (n === S.sel ? 3.5 : 2.5) * u, u);
    holdLabels(x, Tm(...r.A), Tm(...r.B), Tm(...r.C), Tm(...r.D), hd, u);
  });
}
function scaleBar(x, s, rw) { // s = screen px per rectified-canvas px
  const V = S.view, L = [2, 5, 10, 20, 40, 80, 160].filter(c => c * V.k * s <= 170).pop() || 2, len = L * V.k * s, p0 = [rw - len - 16, 34];
  x.fillStyle = 'rgba(0,0,0,.7)'; x.fillRect(p0[0] - 6, p0[1] - 22, len + 12, 32);
  x.fillStyle = '#fff'; x.fillRect(p0[0], p0[1], len, 4); x.font = '500 13px "JetBrains Mono", ui-monospace, monospace'; x.textAlign = 'left'; x.textBaseline = 'alphabetic'; x.fillText(L + ' cm', p0[0], p0[1] - 6);
}
// text along a segment, kept upright, on a dark pill, offset to one side of the line
function alongLabel(x, P, Q, t, at, side, u) {
  let ang = Math.atan2(Q[1] - P[1], Q[0] - P[0]); if (ang > Math.PI / 2) ang -= Math.PI; if (ang < -Math.PI / 2) ang += Math.PI;
  const c = [P[0] + (Q[0] - P[0]) * at, P[1] + (Q[1] - P[1]) * at], off = 12 * u * side;
  x.save(); x.translate(c[0] - Math.sin(ang) * off, c[1] + Math.cos(ang) * off); x.rotate(ang);
  x.font = `700 ${12 * u}px "JetBrains Mono", ui-monospace, monospace`; const tw = x.measureText(t).width + 10 * u;
  x.fillStyle = 'rgba(0,0,0,.75)'; x.fillRect(-tw / 2, -9 * u, tw, 18 * u); x.fillStyle = '#fff'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(t, 0, u); x.restore();
}
function holdLabels(x, A, B, C, D, hd, u) {
  const r = hd.r, ge = hd.edge ? '≥' : '', t = String(hd.id);
  // put each label on the half of its segment away from where AB and CD cross
  const ab = [B[0] - A[0], B[1] - A[1]], L2 = ab[0] ** 2 + ab[1] ** 2 || 1, tAB = ((C[0] - A[0]) * ab[0] + (C[1] - A[1]) * ab[1]) / L2;
  const side = P => Math.abs((P[0] - A[0]) * ab[1] - (P[1] - A[1]) * ab[0]), sCD = side(C) / ((side(C) + side(D)) || 1);
  if (Math.sqrt(L2) > 40 * u) alongLabel(x, A, B, `${ge}${fr1(r.length)} cm`, tAB < 0.5 ? 0.76 : 0.24, -1, u);
  if (Math.hypot(D[0] - C[0], D[1] - C[1]) > 40 * u) alongLabel(x, C, D, `${ge}${fr1(r.width)} cm`, sCD < 0.5 ? 0.76 : 0.24, 1, u);
  // hold number just past the end of AB opposite the length label
  const L = Math.sqrt(L2), dir = [ab[0] / L, ab[1] / L], end = tAB < 0.5 ? A : B, sg = tAB < 0.5 ? -1 : 1, pos = [end[0] + sg * dir[0] * 14 * u, end[1] + sg * dir[1] * 14 * u];
  x.font = `700 ${14 * u}px "JetBrains Mono", ui-monospace, monospace`; const tw = x.measureText(t).width + 10 * u;
  x.fillStyle = 'rgba(0,0,0,.8)'; x.fillRect(pos[0] - tw / 2, pos[1] - 10 * u, tw, 20 * u); x.fillStyle = '#fff'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(t, pos[0], pos[1] + u);
}
function segs(x, A, B, C, D, col, lw, u) {
  for (const [P, Q, dash] of [[A, B, []], [C, D, [7 * u, 4 * u]]]) {
    x.setLineDash([]); x.strokeStyle = 'rgba(0,0,0,.6)'; x.lineWidth = lw + 2.5 * u; x.beginPath(); x.moveTo(...P); x.lineTo(...Q); x.stroke();
    x.setLineDash(dash); x.strokeStyle = col; x.lineWidth = lw; x.beginPath(); x.moveTo(...P); x.lineTo(...Q); x.stroke();
  }
  x.setLineDash([]);
  for (const P of [A, B, C, D]) { x.beginPath(); x.arc(P[0], P[1], lw * 1.3, 0, 7); x.fillStyle = col; x.fill(); x.strokeStyle = 'rgba(0,0,0,.7)'; x.lineWidth = u; x.stroke(); }
}
function renderStats() {
  if (!S.P) { $('gstat').innerHTML = '<div class="plrow"><span>Pas encore de photo</span></div>'; return; }
  const T = $('tester').checked, bad = !S.planes.length ? 'Aucune grille de trous trouvée. Reprenez la photo face au mur, avec plus de trous visibles et rien devant.' : S.planes.some(pl => pl.G.rms >= 0.6) ? 'La grille du mur est incertaine : les tailles peuvent être faussées. Reprenez la photo face au mur si possible.' : '';
  $('gbanner').hidden = T || !bad; $('gbanner').textContent = bad;
  if (!S.planes.length) { $('gstat').innerHTML = `<div class="plrow"><b class="bad">Aucune grille de trous de 20 cm trouvée.</b> <span>${T ? 'Passez en mode Modifier et utilisez Trous pour cliquer quelques trous, ou changez le contraste des trous.' : 'Reprenez la photo avec plus de trous visibles et rien devant le mur.'}</span></div>`; return; }
  if (!T) { $('gstat').innerHTML = S.planes.map((pl, i) => { const ok = pl.G.rms < 0.6;
      return `<div class="plrow">${S.planes.length > 1 ? `<span class="pl" style="background:${PCOL[i % PCOL.length]}">${i + 1}</span>` : ''}<b class="${ok ? '' : 'bad'}">${ok ? 'Grille trouvée' : 'Grille trouvée, mais incertaine'}</b><span>${pl.G.n} trous${ok ? '' : ' · vérifiez les lignes de la grille sur la photo'}</span></div>`; }).join(''); return; }
  $('gstat').innerHTML = S.planes.map((pl, i) => { const G = pl.G, ok = G.rms < 0.6, ps = G.pose;
    return `<div class="plrow"><span class="pl" style="background:${PCOL[i % PCOL.length]}">${i + 1}</span><b>${G.n} trous</b><b class="${ok ? '' : 'bad'}">${fr(G.rms, 2)} cm RMS</b><span>${fr(G.rmsPx, 1)} px · caméra ≈ ${fr(ps.dist / 100, 1)} m${ps.est ? '' : ' (focale supposée)'}${G.k1 ? ' · objectif k₁ ' + fr(G.k1, 3) : ''}${pl.sdir ? ' · couleur d’ombre apprise' : ''}</span></div>`; }).join('');
}
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const f1 = v => v.toFixed(1), fr = (v, d) => v.toFixed(d).replace('.', ','), fr1 = v => fr(v, 1);
function renderList() {
  if (!S.holds.length) { $('list').innerHTML = `<div class="empty">${isTouch() ? 'Aucune prise trouvée. Touchez « Ajouter une prise » pour en entourer une.' : 'Aucune prise pour l’instant. Passez en mode Modifier, puis Détecter toutes les prises ou entourez une prise.'}</div>`; return; }
  const multi = S.planes.length > 1, T = $('tester').checked, open = !isTouch() || S.listOpen;
  const table = `<div class="scroll"><table><thead><tr><th>Prise</th><th title="Taille de gabarit Mistigrip (calibre)">Taille</th><th>Longueur</th><th>Largeur</th>${T ? '<th>Angle</th><th title="Angle entre la ligne de visée et la normale au mur au niveau de la prise">Vue</th><th>Centre</th>' : ''}<th class="edit"></th></tr></thead><tbody>${
    sortedHolds().map(([hd, k], i, all) => { const r = hd.r, t = r && r.tpl, first = hd.edge && (i === 0 || !all[i - 1][0].edge); return `${first ? `<tr class="cutsep"><td colspan="${T ? 8 : 5}">Coupées par le bord : mesures minimales</td></tr>` : ''}<tr data-k="${k}" class="${[k === S.sel ? 'sel' : '', hd.edge ? 'cutrow' : ''].join(' ')}"><td><span class="sw" style="background:${hd.color}"></span>${esc(hd.name)}${multi && hd.plane >= 0 ? ` <span class="pl" style="background:${PCOL[hd.plane % PCOL.length]}">${hd.plane + 1}</span>` : ''}</td>${
      r ? `<td title="${t ? (t.monster ? 'Plus de 130 cm : sur devis' : `calibre ${t.cal} d’après la longueur${t.zone ? `, +${t.zone} pour la largeur (zone ${t.zone === 1 ? 'orange' : 'verte'})` : ''}`) : ''}"><b>${sizeText(hd)}</b>${T && t && !t.monster && t.zone ? ` <span class="mute">(${t.cal}+${t.zone})</span>` : ''}</td><td>${hd.edge ? '≥' : ''}${fr1(r.length)}</td><td>${hd.edge ? '≥' : ''}${fr1(r.width)}</td>${T ? `<td>${fr1(-r.angle)}°</td><td title="≈ +${fr(r.infl, 2)} cm par cm d’épaisseur">${r.view.toFixed(0)}°</td><td>${fr1(r.cx)} ; ${fr1(r.cy)}</td>` : ''}` : `<td colspan="${T ? 6 : 3}">pas de plan de mur ici</td>`}<td class="edit"><button data-del="${k}" aria-label="Supprimer ${esc(hd.name)}">✕</button></td></tr>`; }).join('')
  }</tbody></table></div><div class="hint">Classées de la plus petite à la plus grande taille de gabarit (gabarit de calibrage Mistigrip : calibre d’après la longueur, plus 1 ou 2 quand la largeur atteint la zone orange ou verte). Longueur = trait plein, largeur = pointillés, en cm.${T ? ` Angle de AB ; centre = milieu de AB${multi ? ', dans son plan' : ''}. Vue = angle de vue au niveau de la prise.` : ''} Les prises coupées par le bord de la photo ou d’un panneau sont grisées en fin de liste : leurs tailles sont des minimums.</div>`;
  $('list').innerHTML = isTouch() ? `<details id="listFold"${open ? ' open' : ''}><summary><span>Liste détaillée (${S.holds.length})</span><span class="chev" aria-hidden="true"></span></summary>${table}</details>` : table;
  const d = $('listFold'); if (d) d.ontoggle = () => { S.listOpen = d.open; };
}
// ---------- rectified view: the same stage, flattened onto one wall plane ----------
function rectView() {
  const pl = S.planes[S.rplane]; if (!pl) return null;
  const G = pl.G, st = step(), e = G.ext, cs = pl.poly.map(p => G.toWall(...p));
  const X0 = Math.max(Math.min(...cs.map(p => p[0])), e.x0 - 3 * st), X1 = Math.min(Math.max(...cs.map(p => p[0])), e.x1 + 3 * st);
  const Y0 = Math.max(Math.min(...cs.map(p => p[1])), e.y0 - 3 * st), Y1 = Math.min(Math.max(...cs.map(p => p[1])), e.y1 + 3 * st);
  const k = Math.min(MAXD / (X1 - X0), MAXD / (Y1 - Y0)), W = Math.round((X1 - X0) * k), H = Math.round((Y1 - Y0) * k);
  return { pl, G, X0, Y0, X1, Y1, k, W, H };
}
function warpRect() {
  const V = S.view = rectView(); if (!V) return;
  const { G, X0, Y0, k, W, H, pl } = V;
  if (cImg.width !== W || cImg.height !== H) { for (const c of [cImg, cMask]) { c.width = W; c.height = H; } setAspect(W, H); }
  const owner = new Int16Array(S.w * S.h).fill(-1); S.holds.forEach((hd, i) => { if (hd.plane !== S.rplane) return; const b = hd.bb; for (let y = b.y0; y <= b.y1; y++) for (let x = b.x0; x <= b.x1; x++) if (hd.mask[y * S.w + x]) owner[y * S.w + x] = i; });
  const xi = cImg.getContext('2d'), xm = cMask.getContext('2d'), im = xi.createImageData(W, H), mm = xm.createImageData(W, H), d = im.data, md = mm.data, s = S.img.data, reg = pl.region, showM = $('showMask').checked;
  const rgb = S.holds.map(hd => [1, 3, 5].map(j => parseInt(holdCol(hd).slice(j, j + 2), 16)));
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const [uf, vf] = G.toImg(X0 + (i + 0.5) / k, Y0 + (j + 0.5) / k), u = uf | 0, v = vf | 0, o = 4 * (j * W + i);
    if (u >= 0 && v >= 0 && u < S.w && v < S.h) { const p = v * S.w + u, q = 4 * p, inside = !reg || reg[p]; d[o] = s[q]; d[o + 1] = s[q + 1]; d[o + 2] = s[q + 2]; d[o + 3] = inside ? 255 : 70;
      const h = owner[p]; if (showM && h >= 0) { if (S.holds[h].edge) { const l = 0.299 * s[q] + 0.587 * s[q + 1] + 0.114 * s[q + 2]; md[o] = md[o + 1] = md[o + 2] = l * 0.8 + 30; md[o + 3] = 245; } else { md[o] = rgb[h][0]; md[o + 1] = rgb[h][1]; md[o + 2] = rgb[h][2]; md[o + 3] = h === S.sel ? 150 : 95; } } }
  }
  xi.clearRect(0, 0, W, H); xi.putImageData(im, 0, 0); xm.clearRect(0, 0, W, H); xm.putImageData(mm, 0, 0);
}
function setRect(on) {
  if (on && !S.planes.length) { $('rectify').checked = false; return toast('Aucune grille sur laquelle redresser'); }
  if (on && S.editing) setEdit(false, true);
  S.rect = on; $('rectify').checked = on; S.poly = []; S.drag = null;
  $('rpl').hidden = !on || S.planes.length < 2;
  if (!on) { for (const c of [cImg, cMask]) { c.width = S.w; c.height = S.h; } setAspect(S.w, S.h); cImg.getContext('2d').putImageData(S.img, 0, 0); S.view = null; }
  Z.z = 1; Z.tx = 0; Z.ty = 0; renderAll();
}

// ---------- mode, tools, hints ----------
S.editing = false; S.tool = 'select'; S.op = 'add'; S.lasso = false; S.spacePan = false; S.alt = false;
const activeTool = () => S.touchDraw ? 'outline' : (S.rect || !S.editing) ? 'view' : S.tool;
const eraseNow = () => (S.op === 'erase') !== S.alt;
const COMMON = ' Maintenez <kbd>Alt</kbd> pour passer d’Ajouter à Effacer, <kbd>Espace</kbd>+glisser ou clic droit pour déplacer la vue, molette pour zoomer. <kbd>Échap</kbd> désélectionne.';
const HINTS = {
  view: 'Molette pour zoomer, glissez pour vous déplacer, cliquez sur une prise pour la sélectionner. Passez en mode <b>Modifier</b> pour corriger un contour.',
  select: 'Cliquez sur une prise pour la sélectionner, sur le mur pour désélectionner. Glissez pour vous déplacer, molette pour zoomer. Puis choisissez un outil : <b>Contour</b> pour entourer une prise, <b>Cadre</b> pour trouver une prise dans un cadre.',
  outline: 'Glissez autour de la prise pour tracer son contour ; un clic sélectionne une prise. Inutile d’être précis : le contour s’ajuste au bord de la prise. Maintenez <kbd>Maj</kbd> en fermant pour le garder tel que tracé ; Effacer coupe toujours exactement le long de votre trait.' + COMMON,
  box: 'Tracez un cadre autour d’une prise, avec un peu de mur autour : la prise est trouvée à l’intérieur ; un clic sélectionne une prise. Sans prise sélectionnée, le cadre crée de nouvelles prises (une par prise à l’intérieur) ; avec une prise sélectionnée, il l’agrandit ou en retire le cadre.' + COMMON,
  hole: 'Cliquez sur un trou pour l’exclure de l’ajustement (croix rouge), sur la croix pour le rétablir. Cliquez sur le mur pour ajouter un trou manqué. Tous les plans sont réajustés.',
  rect: 'Vue redressée : la photo projetée sur le plan du mur, la grille est carrée et les distances à l’échelle. Molette pour zoomer, glissez pour vous déplacer, cliquez sur une prise pour la sélectionner. Revenez à Photo pour modifier.'
};
function hintHTML() {
  if (S.rect) return HINTS.rect; if (!S.editing) return document.body.classList.contains('touch') ? (S.touchDraw ? 'Entourez la prise du doigt.' : 'Pincez pour zoomer, glissez pour vous déplacer, touchez deux fois pour zoomer ou revenir. Touchez une prise pour voir sa taille.') : HINTS.view;
  const t = S.tool; if (t === 'select' || t === 'hole') return HINTS[t];
  const h = S.holds[S.sel];
  return (h ? `<b>Modification de ${esc(h.name)}.</b> ${S.op === 'erase' ? 'Effacer en retire des pixels.' : 'Ajouter l’agrandit ; les pixels pris à d’autres prises les quittent.'} ` : `<b>Aucune prise sélectionnée :</b> ${S.op === 'erase' ? 'sélectionnez-en une à effacer.' : 'Ajouter crée une nouvelle prise.'} `) + HINTS[t];
}
function setCursor() { const t = activeTool(); cDraw.style.cursor = S.drag && S.drag.pan && S.drag.moved ? 'grabbing' : S.spacePan || t === 'view' || t === 'select' ? 'grab' : 'crosshair'; }
function setTool(t) {
  if (t === 'hole' && !$('tester').checked) return; if (!S.editing) setEdit(true); if (!S.editing) return;
  S.tool = t; S.poly = []; S.lasso = false;
  for (const [id, v] of [['tSelect', 'select'], ['tOutline', 'outline'], ['tBox', 'box'], ['tHole', 'hole']]) $(id).classList.toggle('on', v === t);
  setCursor(); drawOverlay(); $('hint').innerHTML = hintHTML();
}
function setOp(o) { S.op = o; $('opAdd').classList.toggle('on', o === 'add'); $('opErase').classList.toggle('on', o === 'erase'); drawOverlay(); $('hint').innerHTML = hintHTML(); }
function setEdit(on, quiet) {
  if (on && !S.P) { $('editSw').checked = false; return; }
  if (on && S.rect) setRect(false);
  S.editing = on; $('editSw').checked = on; document.body.classList.toggle('editing', on);
  S.poly = []; S.drag = null; S.lasso = false; setCursor();
  if (!quiet) renderAll();
}
// numbers follow the list: smallest template size first (colours stay with their hold)
function renumber() { sortedHolds().forEach(([hd], i) => { hd.id = i + 1; hd.name = 'Prise ' + (i + 1); }); S.nid = S.holds.length + 1; }
function renderAll() {
  renumber();
  if (!S.P) { renderStats(); renderList(); drawOverlay(); $('hint').innerHTML = HINTS.view; return; }
  if (S.rect) warpRect(); else renderMasks();
  applyView(); renderStats(); renderSizes(); renderList(); renderSheet(); $('hint').innerHTML = hintHTML(); $('delHold').disabled = S.sel < 0; setCursor();
}

// ---------- phones: size summary, hold panel, finger redraw ----------
const isTouch = () => document.body.classList.contains('touch');
const sizeGroup = hd => sizeText(hd);
const dimmed = hd => S.hi != null && sizeGroup(hd) !== S.hi;
function renderSizes() {
  const g = new Map(); for (const [hd] of sortedHolds()) { if (!hd.r || hd.edge) continue; const k = sizeGroup(hd); g.set(k, (g.get(k) || 0) + 1); }
  if (S.hi != null && !g.has(S.hi)) S.hi = null;
  const n = S.holds.filter(h => !h.edge).length, nc = S.holds.length - n;
  $('sizes').innerHTML = !S.holds.length ? '' : `<p class="sz-total"><b>${n} prise${n > 1 ? 's' : ''}</b> · par taille de gabarit${nc ? `<br><span class="mute">+ ${nc} coupée${nc > 1 ? 's' : ''} par le bord de la photo, à reprendre</span>` : ''}</p><div class="chips">${[...g].map(([k, c]) =>
    `<button class="chip${S.hi === k ? ' on' : ''}" data-size="${esc(k)}" aria-pressed="${S.hi === k}"><span>${k === 'monstre' ? 'Monstre' : 'Taille ' + esc(k)}</span><b>× ${c}</b></button>`).join('')}</div><p class="hint">${isTouch() ? 'Touchez' : 'Cliquez sur'} une taille pour voir ces prises sur la photo.</p>`;
}
function zoomTo(hd) {
  if (S.rect || !hd) return; const r = stageR(), b = r.width / cImg.width, bb = hd.bb;
  const z = Math.min(6, Math.max(1, Math.min(r.width * 0.55 / ((bb.x1 - bb.x0 + 1) * b), r.height * 0.55 / ((bb.y1 - bb.y0 + 1) * b))));
  Z.z = z; Z.tx = r.width / 2 - (bb.x0 + bb.x1 + 1) / 2 * b * z; Z.ty = r.height / 2 - (bb.y0 + bb.y1 + 1) / 2 * b * z; applyView();
}
const toStage = () => $('stage').scrollIntoView({ behavior: calm() ? 'auto' : 'smooth', block: 'start' });
function renderSheet() {
  const sh = $('sheet'), td = S.touchDraw, hd = S.holds[S.sel], show = !S.rect && !S.editing && (td || hd);
  sh.hidden = !show; document.body.classList.toggle('sheet-open', !!show); sh.classList.toggle('is-cut', !!(show && !td && hd && hd.edge)); if (!show) return;
  requestAnimationFrame(() => document.body.style.setProperty('--sheet-h', sh.offsetHeight + 'px'));
  if (td) {
    sh.innerHTML = `<div class="grab" aria-hidden="true"></div><div class="sh-head"><b>${td.mode === 'add' ? 'Nouvelle prise' : 'Redessiner ' + esc(hd ? hd.name : '')}</b><button class="x" data-sh="cancel" aria-label="Annuler">✕</button></div>
      <p class="sh-why">Entourez la prise du doigt, sans lever le doigt. Pas besoin d’être précis : le contour s’ajuste au bord de la prise. Deux doigts pour zoomer.</p>
      <div class="sh-act"><button data-sh="cancel">Annuler</button></div>`;
    return;
  }
  const r = hd.r, t = r && r.tpl, ge = hd.edge ? '≥ ' : '';
  sh.innerHTML = `<div class="grab" aria-hidden="true"></div><div class="sh-head"><span class="sw" style="background:${holdCol(hd)}"></span><b>${esc(hd.name)}</b><button class="x" data-sh="close" aria-label="Fermer">✕</button></div>
    ${r ? `<div class="sh-main"><div class="sh-size"><span>Taille</span><b>${t && t.monster ? 'Monstre' : esc(sizeText(hd))}</b></div>
    <div class="sh-dims"><span>Longueur <b>${ge}${fr1(r.length)} cm</b></span><span>Largeur <b>${ge}${fr1(r.width)} cm</b></span></div></div>
    <p class="sh-why">${t ? (t.monster ? 'Plus de 130 cm : sur devis.' : `Calibre ${t.cal} d’après la longueur${t.zone ? `, +${t.zone} pour la largeur (zone ${t.zone === 1 ? 'orange' : 'verte'})` : ''}.`) : ''}</p>
    ${hd.edge ? '<p class="sh-warn">Prise coupée par le bord de la photo : ces mesures sont des minimums. Reprenez la photo avec toute la prise.</p>' : ''}` : '<p class="sh-why">Cette prise est en dehors du mur mesuré.</p>'}
    <div class="sh-act"><button data-sh="redraw">Redessiner</button><button data-sh="del" class="danger">Supprimer</button></div>`;
  // keep the hold visible above the panel
  if (isTouch() && !S.rect && hd.bb) { const sr = stageR(), b = sr.width / cImg.width * Z.z, bottom = sr.top + Z.ty + (hd.bb.y1 + 1) * b, lim = innerHeight - sh.offsetHeight - 12;
    if (bottom > lim) scrollBy({ top: Math.min(bottom - lim, Math.max(0, sr.top + Z.ty + hd.bb.y0 * b - 12)), behavior: calm() ? 'auto' : 'smooth' }); }
}
function startTouchDraw(mode) {
  if (!S.planes.length) return toast('Aucune grille trouvée sur cette photo');
  if (mode === 'add') S.sel = -1; S.touchDraw = { mode }; S.poly = []; S.lasso = false; if (isTouch()) toStage(); renderAll();
}
function touchClose() {
  const td = S.touchDraw, poly = S.poly; S.poly = []; S.lasso = false;
  if (poly.length < 3) { drawOverlay(); return; }
  const raw = Core.polyMask(poly, S.w, S.h), c = centroid(raw), keep = td.mode === 'redraw' ? S.holds[S.sel] : null, pi = keep ? keep.plane : planeAt(c[0], c[1], raw);
  if (pi < 0) { drawOverlay(); return toast('C’est en dehors du mur mesuré'); }
  const taken = new Uint8Array(S.w * S.h); S.holds.forEach(hd => { if (hd === keep) return; const b = hd.bb; for (let y = b.y0; y <= b.y1; y++) for (let x = b.x0; x <= b.x1; x++) if (hd.mask[y * S.w + x]) taken[y * S.w + x] = 1; });
  const res = Core.outlineSeg(S.P, poly, FIT_PX / (stageR().width / S.w * Z.z), Core.segOptFor(S.planes[pi], step(), +$('wtol').value), taken), m = res ? res.mask : raw, bb = Core.bbox(m, S.w, S.h);
  if (!bb) { drawOverlay(); return toast('Rien trouvé ici'); }
  m.edge = bb.x0 <= 1 || bb.y0 <= 1 || bb.x1 >= S.w - 2 || bb.y1 >= S.h - 2;
  snap();
  if (keep) { const n = { ...keep, mask: m, bb, edge: m.edge }; measure(n); S.holds[S.sel] = n; takeFrom(S.sel, m, false); }
  else { S.holds.push(newHold(m, pi)); S.sel = S.holds.length - 1; takeFrom(S.sel, m, true); }
  S.touchDraw = null; renderAll();
  toast(res && res.snapped ? 'Contour ajusté au bord de la prise' : 'Pas de bord net : contour gardé tel que tracé', { label: 'Annuler', fn: undo });
}
const SW = { d: null, skipClick: 0 };
function closeSheet() { if (S.touchDraw) { S.touchDraw = null; S.poly = []; S.lasso = false; } else S.sel = -1; renderAll(); }
$('sheet').addEventListener('pointerdown', e => { if (e.button) return; SW.d = { id: e.pointerId, y: e.clientY, t: Date.now(), btn: e.target.closest('[data-sh]'), dy: 0, drag: false }; });
$('sheet').addEventListener('pointermove', e => {
  const D = SW.d; if (!D || e.pointerId !== D.id || !isTouch()) return; D.dy = e.clientY - D.y;
  if (!D.drag && D.dy > 8) { D.drag = true; try { $('sheet').setPointerCapture(e.pointerId); } catch {} }
  if (D.drag) $('sheet').style.transform = `translateY(${Math.max(0, D.dy)}px)`;
});
$('sheet').addEventListener('pointerup', e => {
  const D = SW.d; SW.d = null; if (!D || e.pointerId !== D.id) return; const sh = $('sheet');
  if (D.drag) { const fast = D.dy / Math.max(1, Date.now() - D.t) > 0.5; sh.style.transform = ''; if (D.dy > 60 || fast) closeSheet(); return; }
  const a = e.target.closest('[data-sh]'); if (a && a === D.btn) { SW.skipClick = Date.now(); sheetAct(a.dataset.sh); }
});
$('sheet').addEventListener('pointercancel', () => { SW.d = null; $('sheet').style.transform = ''; });
$('sheet').addEventListener('click', e => { const a = e.target.closest('[data-sh]'); if (!a || Date.now() - SW.skipClick < 600) return; sheetAct(a.dataset.sh); }); // keyboard
// the click a phone sends after a finger release would land on whatever replaced the panel (the undo message, the photo): swallow it
document.addEventListener('click', e => { if (Date.now() - SW.skipClick < 500) { e.stopPropagation(); e.preventDefault(); } }, true);
function sheetAct(k) {
  if (k === 'close' || k === 'cancel') closeSheet();
  else if (k === 'redraw') startTouchDraw('redraw');
  else if (k === 'del') { const name = S.holds[S.sel].name; snap(); S.holds.splice(S.sel, 1); S.sel = -1; renderAll(); toast(name + ' supprimée', { label: 'Annuler', fn: undo }); }
}
$('addHold').onclick = () => startTouchDraw('add');
$('sizes').addEventListener('click', e => { const c = e.target.closest('[data-size]'); if (!c) return; const k = c.dataset.size; S.hi = S.hi === k ? null : k; if (S.hi != null) S.sel = -1; if (S.hi != null && isTouch()) { resetView(); toStage(); } renderAll(); });

// ---------- edits (Edit mode only) ----------
function centroid(m) { let sx = 0, sy = 0, n = 0; const b = Core.bbox(m, S.w, S.h); if (!b) return [0, 0]; for (let y = b.y0; y <= b.y1; y++) for (let x = b.x0; x <= b.x1; x++) if (m[y * S.w + x]) { sx += x; sy += y; n++; } return [sx / n, sy / n]; }
function applyEdit(m, erase) {
  if (!S.editing) return;
  if (erase) { if (S.sel < 0) { drawOverlay(); return toast('Sélectionnez une prise à effacer'); } return addMask(m, S.holds[S.sel].plane, 'sub'); }
  const c = centroid(m), pi = S.sel >= 0 ? S.holds[S.sel].plane : planeAt(c[0], c[1], m);
  if (S.sel < 0 && pi < 0) { drawOverlay(); return toast('C’est en dehors de tout plan de mur ajusté'); }
  addMask(m, pi, S.sel >= 0 ? 'add' : 'new');
}
function deleteSel() { if (!S.editing || S.sel < 0) return; snap(); S.holds.splice(S.sel, 1); S.sel = -1; renderAll(); }
// Outline: a hand-drawn line is fitted to the hold it most likely means (Core.outlineSeg). Erase, and Shift when closing, keep the line as drawn.
const FIT_PX = 14; // how far (screen px) a hand-drawn line may miss the hold edge, either way
function closePoly(asDrawn) {
  const er = eraseNow(); S.lasso = false;
  if (S.poly.length < 3) { S.poly = []; drawOverlay(); return; }
  const poly = S.poly; S.poly = [];
  if (er || asDrawn) return applyEdit(Core.polyMask(poly, S.w, S.h), er);
  const raw = Core.polyMask(poly, S.w, S.h), c = centroid(raw), pi = S.sel >= 0 ? S.holds[S.sel].plane : planeAt(c[0], c[1], raw);
  if (pi < 0) return applyEdit(raw, false);
  const taken = new Uint8Array(S.w * S.h); S.holds.forEach((hd, k) => { if (k === S.sel) return; const b = hd.bb; for (let y = b.y0; y <= b.y1; y++) for (let x = b.x0; x <= b.x1; x++) if (hd.mask[y * S.w + x]) taken[y * S.w + x] = 1; });
  const res = Core.outlineSeg(S.P, poly, FIT_PX / (stageR().width / S.w * Z.z), Core.segOptFor(S.planes[pi], step(), +$('wtol').value), taken);
  if (!res) return applyEdit(raw, false);
  applyEdit(res.mask, false);
  if (!res.snapped) toast('Pas de bord net ici : votre contour est gardé tel que tracé');
  else if (S.holds[S.sel]) toast(S.holds[S.sel].name + ' ajustée au bord de la prise');
}
function holeClick(p) {
  const tol = Math.max(S.w, S.h) / 90 / Z.z; snap();
  const oi = S.off.findIndex(o => Math.hypot(o[0] - p[0], o[1] - p[1]) < tol);
  if (oi >= 0) S.off.splice(oi, 1);
  else { const mi = S.manual.findIndex(o => Math.hypot(o[0] - p[0], o[1] - p[1]) < tol); if (mi >= 0) S.manual.splice(mi, 1);
    else { let best = null, bd = tol; for (const pl of S.planes) for (const hl of pl.holes) { const d = Math.hypot(hl.x - p[0], hl.y - p[1]); if (d < bd) { bd = d; best = hl; } }
      if (best) S.off.push([best.x, best.y]); else S.manual.push([p[0], p[1], S.planes.length ? S.planes[0].hr : 5]); } }
  refit();
}
function boxEdit(D) {
  if (D.erase) { if (S.sel < 0) { drawOverlay(); return toast('Sélectionnez une prise à effacer'); } return addMask(rectMask(D.r), S.holds[S.sel].plane, 'sub'); }
  const pi = S.sel >= 0 ? S.holds[S.sel].plane : planeAt((D.r[0] + D.r[2]) / 2, (D.r[1] + D.r[3]) / 2); if (pi < 0) { drawOverlay(); return toast('Ce cadre est en dehors de tout plan de mur ajusté'); }
  const o = Core.segOptFor(S.planes[pi], step(), +$('wtol').value), m = Core.boxSeg(S.P, D.r, o); if (!m) { drawOverlay(); return toast('Rien trouvé dans ce cadre'); }
  if (S.sel >= 0) return addMask(m, pi, 'add');
  const parts = $('split').checked ? Core.splitByColour(S.P, m, o) : [m]; if (!parts.length) { drawOverlay(); return toast('Rien trouvé dans ce cadre'); }
  snap(); const h0 = S.hist.length; parts.forEach(q => { addMask(q, pi, 'new'); S.sel = -1; }); S.hist.length = h0; S.sel = S.holds.length - 1; renderAll();
  toast(parts.length > 1 ? parts.length + ' prises dans ce cadre' : S.holds[S.sel].name + ' tracée');
}

// ---------- pointer: pan, pinch, tools ----------
const ptrs = new Map();
function startPinch() { const [a, b] = [...ptrs.values()], r = stageR(); S.pinch = { d0: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, z0: Z.z, m0: [(a[0] + b[0]) / 2 - r.left, (a[1] + b[1]) / 2 - r.top], tx0: Z.tx, ty0: Z.ty }; S.drag = null; if (S.lasso) { S.poly = []; S.lasso = false; } }
function doPinch() { const [a, b] = [...ptrs.values()], r = stageR(), P = S.pinch, m = [(a[0] + b[0]) / 2 - r.left, (a[1] + b[1]) / 2 - r.top];
  const z = Math.min(ZMAX, Math.max(1, P.z0 * Math.hypot(a[0] - b[0], a[1] - b[1]) / P.d0)), ix = (P.m0[0] - P.tx0) / P.z0, iy = (P.m0[1] - P.ty0) / P.z0;
  Z.z = z; Z.tx = m[0] - ix * z; Z.ty = m[1] - iy * z; applyView(); }
cDraw.addEventListener('contextmenu', e => e.preventDefault());
cDraw.addEventListener('pointerdown', e => {
  if (!S.P) return; cDraw.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, [e.clientX, e.clientY]);
  if (ptrs.size === 2) { startPinch(); drawOverlay(); return; } if (ptrs.size > 2) return;
  const t = activeTool(), panBtn = e.button === 1 || e.button === 2 || S.spacePan;
  if (panBtn || t === 'view' || t === 'select') { S.drag = { pan: true, c: [e.clientX, e.clientY], tx: Z.tx, ty: Z.ty, moved: false, pick: !panBtn }; return; }
  const p = pos(e); S.alt = e.altKey;
  S.drag = { p, c: [e.clientX, e.clientY], r: [p[0], p[1], p[0], p[1]], moved: false, erase: eraseNow(), fresh: S.poly.length === 0 };
  if (t === 'outline' && S.drag.fresh) S.drag.start = p;
});
cDraw.addEventListener('pointermove', e => {
  if (!S.P) return; if (ptrs.has(e.pointerId)) ptrs.set(e.pointerId, [e.clientX, e.clientY]);
  if (S.pinch) { if (ptrs.size >= 2) doPinch(); return; }
  const t = activeTool(); S.alt = e.altKey;
  const D = S.drag;
  if (!D) return;
  if (D.pan) { const dx = e.clientX - D.c[0], dy = e.clientY - D.c[1]; if (Math.hypot(dx, dy) > 4) { if (!D.moved) { D.moved = true; setCursor(); } } if (D.moved) { Z.tx = D.tx + dx; Z.ty = D.ty + dy; applyView(); } return; }
  const p = pos(e), a = D.p; if (Math.hypot(e.clientX - D.c[0], e.clientY - D.c[1]) > 5) D.moved = true;
  D.r = [Math.min(a[0], p[0]), Math.min(a[1], p[1]), Math.max(a[0], p[0]), Math.max(a[1], p[1])];
  if (t === 'outline' && D.fresh && D.moved) { if (!S.lasso) { S.lasso = true; S.poly = [D.start]; } const l = S.poly[S.poly.length - 1]; if (Math.hypot(p[0] - l[0], p[1] - l[1]) > 2 / (stageR().width / cImg.width * Z.z)) S.poly.push(p); }
  drawOverlay();
});
let lastTap = null;
function endPointer(e, cancel) {
  ptrs.delete(e.pointerId);
  if (S.pinch) { if (ptrs.size < 2) S.pinch = null; S.drag = null; return; }
  if (cancel) { S.drag = null; if (S.lasso) { S.poly = []; S.lasso = false; } drawOverlay(); return; }
  const D = S.drag; S.drag = null; if (!D || !S.P) return; setCursor();
  if (D.pan) {
    if (!D.moved && e.pointerType === 'touch') { const now = Date.now(), L = lastTap; lastTap = { t: now, x: e.clientX, y: e.clientY };
      if (L && now - L.t < 320 && Math.hypot(e.clientX - L.x, e.clientY - L.y) < 30) { lastTap = null; const r = stageR(); if (Z.z > 1.01) resetView(); else zoomAt(e.clientX - r.left, e.clientY - r.top, 2.5); return; } }
    if (!D.moved && D.pick) { const i = holdAt(...pos(e)); if (i !== S.sel) { S.sel = i; renderAll(); } } return; }
  const t = activeTool(), p = pos(e);
  if (t === 'box') { if (D.moved) boxEdit(D); else { S.sel = holdAt(...p); renderAll(); } }
  else if (t === 'outline') {
    if (S.lasso) return S.touchDraw ? touchClose() : closePoly(e.shiftKey);
    if (S.touchDraw) return;
    S.poly = []; S.sel = holdAt(...p); renderAll(); // a click selects
  } else if (t === 'hole') holeClick(p);
}
cDraw.addEventListener('pointerup', e => endPointer(e, false));
cDraw.addEventListener('pointercancel', e => endPointer(e, true));
let overStage = false; $('stage').addEventListener('pointerenter', () => overStage = true); $('stage').addEventListener('pointerleave', () => overStage = false);
$('stage').addEventListener('wheel', e => {
  if (!S.P) return; e.preventDefault(); const r = stageR(), dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
  zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-Math.max(-300, Math.min(300, dy)) * 0.0015));
}, { passive: false });
new ResizeObserver(() => applyView()).observe($('stage'));
$('zIn').onclick = () => { const r = stageR(); zoomAt(r.width / 2, r.height / 2, 1.5); };
$('zOut').onclick = () => { const r = stageR(); zoomAt(r.width / 2, r.height / 2, 1 / 1.5); };
$('zFit').onclick = resetView;
for (const id of ['zIn', 'zOut', 'zFit']) $(id).addEventListener('pointerdown', e => e.stopPropagation());

// ---------- keyboard ----------
const typing = el => el.tagName === 'SELECT' || el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !['checkbox', 'range', 'file', 'button'].includes(el.type));
document.addEventListener('keydown', e => {
  if (typing(e.target)) return;
  if (e.key === 'Alt') { S.alt = true; if (S.editing) { e.preventDefault(); drawOverlay(); } return; }
  if (e.key === ' ' && overStage && S.P) { e.preventDefault(); if (!S.spacePan) { S.spacePan = true; setCursor(); drawOverlay(); } return; }
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && k === 'z') { if (S.editing) { e.preventDefault(); undo(); } return; }
  if (e.ctrlKey || e.metaKey) return;
  if (k === 'escape') { if (S.touchDraw) { S.touchDraw = null; S.poly = []; S.lasso = false; renderAll(); } else if (S.poly.length) { S.poly = []; S.lasso = false; drawOverlay(); } else if (S.sel >= 0) { S.sel = -1; renderAll(); } }
  else if ((k === 'delete' || k === 'backspace') && S.editing && S.sel >= 0) { e.preventDefault(); deleteSel(); }
  else if (k === 'e') setEdit(!S.editing);
  else if (k === 'r') setRect(!S.rect);
  else if (k === '0') resetView();
  else if (k === '+' || k === '=') $('zIn').click(); else if (k === '-') $('zOut').click();
  else if (S.editing) {
    if (k === 'v') setTool('select'); else if (k === 'l' || k === 'p') setTool('outline'); else if (k === 'm') setTool('box'); else if (k === 'h') setTool('hole');
    else if (k === 'x') setOp(S.op === 'add' ? 'erase' : 'add');
  }
});
document.addEventListener('keyup', e => {
  if (e.key === 'Alt') { S.alt = false; drawOverlay(); }
  if (e.key === ' ' && S.spacePan) { S.spacePan = false; setCursor(); drawOverlay(); }
});
window.addEventListener('blur', () => { S.alt = false; S.spacePan = false; setCursor(); });

// ---------- controls ----------
$('editSw').onchange = () => setEdit($('editSw').checked);
$('tSelect').onclick = () => setTool('select'); $('tOutline').onclick = () => setTool('outline'); $('tBox').onclick = () => setTool('box'); $('tHole').onclick = () => setTool('hole');
$('opAdd').onclick = () => setOp('add'); $('opErase').onclick = () => setOp('erase');
$('undo').onclick = () => { if (S.editing) undo(); };
$('delHold').onclick = deleteSel;
$('auto').onclick = () => { if (S.editing) autoDetect(true); };
$('showGrid').onchange = () => drawOverlay(); $('showMask').onchange = () => renderAll();
$('rectify').onchange = () => setRect($('rectify').checked);
$('step').onchange = () => { snap(); refit(); };
$('wtol').oninput = () => { $('wv').textContent = (+$('wtol').value).toFixed(2); };
$('contrast').oninput = () => { $('cv').textContent = contrastOpt() === 'auto' ? 'auto' : $('contrast').value; };
$('contrast').onchange = () => { if (S.P) { snap(); refit(); } };
$('rplane').onchange = () => { S.rplane = +$('rplane').value; Z.z = 1; Z.tx = 0; Z.ty = 0; renderAll(); };
$('clear').onclick = () => { if (!S.editing || !S.holds.length) return; snap(); S.holds = []; S.sel = -1; renderAll(); toast('Prises effacées', { label: 'Annuler', fn: undo }); };
$('list').addEventListener('click', e => {
  const del = e.target.closest('[data-del]'); if (del) { if (!S.editing) return; snap(); S.holds.splice(+del.dataset.del, 1); S.sel = -1; renderAll(); return; }
  const tr = e.target.closest('tr[data-k]'); if (tr) { S.sel = +tr.dataset.k; const pl = S.holds[S.sel].plane; if (S.rect && pl >= 0 && pl !== S.rplane) { S.rplane = pl; $('rplane').value = pl; Z.z = 1; Z.tx = 0; Z.ty = 0; }
    if (isTouch()) { S.hi = null; toStage(); zoomTo(S.holds[S.sel]); } renderAll(); }
});
function rows() { return sortedHolds().map(p => p[0]).filter(h => h.r).map(h => { const pl = S.planes[h.plane]; return { id: h.id, name: h.name, plane: h.plane + 1, cut: !!h.edge, template_size: h.r.tpl ? (h.r.tpl.monster ? 'monster' : h.r.tpl.size) : null, calibre: h.r.tpl ? h.r.tpl.cal : null, width_zone: h.r.tpl ? h.r.tpl.zone : null, length_cm: +f1(h.r.length), width_cm: +f1(h.r.width), angle_AB_deg: +f1(-h.r.angle), view_deg: Math.round(h.r.view), inflation_cm_per_cm_thickness: +h.r.infl.toFixed(2), ...Object.fromEntries(['A', 'B', 'C', 'D'].map(k => [k + '_cm', [+f1(h.r[k][0] - pl.org[0]), +f1(h.r[k][1] - pl.org[1])]])) }; }); }
async function copy(t, what) { try { await navigator.clipboard.writeText(t); toast(what + ' copié'); } catch { toast('Presse-papiers indisponible ici'); } }
$('cpJson').onclick = () => copy(JSON.stringify({ grid_step_cm: step(), planes: S.planes.map((p, i) => ({ plane: i + 1, holes: p.G.n, rms_cm: +p.G.rms.toFixed(3), camera_distance_cm: Math.round(p.G.pose.dist), lens_k1: +p.G.k1.toFixed(4) })), holds: rows() }, null, 2), 'JSON');
$('cpCsv').onclick = () => { const R = rows(); if (!R.length) return toast('Aucune prise pour l’instant'); copy(['id,name,plane,cut,template_size,calibre,width_zone,length_cm,width_cm,angle_AB_deg,view_deg,inflation_cm_per_cm_thickness,Ax,Ay,Bx,By,Cx,Cy,Dx,Dy', ...R.map(r => [r.id, '"' + r.name.replace(/"/g, '""') + '"', r.plane, r.cut, r.template_size, r.calibre, r.width_zone, r.length_cm, r.width_cm, r.angle_AB_deg, r.view_deg, r.inflation_cm_per_cm_thickness, ...r.A_cm, ...r.B_cm, ...r.C_cm, ...r.D_cm].join(','))].join('\n'), 'CSV'); };
$('fileCam').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) loadSrc(URL.createObjectURL(f)).catch(() => toast('Impossible d’ouvrir cette photo')); };
const CROP_STEP = false; // the crop step (openCrop) is kept but switched off
const openPhoto = f => CROP_STEP ? openCrop(f) : loadSrc(URL.createObjectURL(f)).catch(() => toast('Impossible d’ouvrir cette photo'));
for (const id of ['file', 'filePick']) $(id).onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) openPhoto(f); };
$('sample').onclick = () => loadSrc('wall.jpg').catch(() => toast('Photo d’exemple indisponible'));
$('stage').addEventListener('dragover', e => e.preventDefault());
$('stage').addEventListener('drop', e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f && f.type.startsWith('image/')) openPhoto(f); });

if (!isTouch()) document.querySelector('.side').prepend($('sheet'));
renderAll();
startGuide();
}
