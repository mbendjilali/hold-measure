// ---- core: pure image / geometry functions (img = {w,h,data:RGBA Uint8ClampedArray}) ----
const Core = (() => {
  function prep(img) {
    const { w, h, data } = img, n = w * h;
    const gray = new Float32Array(n), sat = new Float32Array(n), val = new Float32Array(n);
    const cr = new Float32Array(n), cg = new Float32Array(n);
    const L = new Float32Array(n), A = new Float32Array(n), B = new Float32Array(n);
    const lin = new Float32Array(256);
    for (let i = 0; i < 256; i++) { const c = i / 255; lin[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }
    const f = t => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
    for (let i = 0; i < n; i++) {
      const r = data[4 * i], g = data[4 * i + 1], b = data[4 * i + 2];
      gray[i] = 0.299 * r + 0.587 * g + 0.114 * b;
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      val[i] = mx / 255; sat[i] = mx ? (mx - mn) / mx : 0;
      const s = r + g + b + 1; cr[i] = r / s; cg[i] = g / s;
      const R = lin[r], G = lin[g], Bl = lin[b];
      const X = (0.4124 * R + 0.3576 * G + 0.1805 * Bl) / 0.9505, Y = 0.2126 * R + 0.7152 * G + 0.0722 * Bl, Z = (0.0193 * R + 0.1192 * G + 0.9505 * Bl) / 1.089;
      const fx = f(X), fy = f(Y), fz = f(Z);
      L[i] = 116 * fy - 16; A[i] = 500 * (fx - fy); B[i] = 200 * (fy - fz);
    }
    return { w, h, rgba: data, gray, sat, val, cr, cg, L, A, B };
  }

  function median(a) { if (!a.length) return NaN; const s = Float64Array.from(a).sort(); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }

  // ---------- hole detection ----------
  // ---------- hole candidates (dark round blobs with a ring sample) ----------
  function holeCandidates(P, opt = {}) {
    const { w, h, gray } = P, n = w * h;
    const contrast = opt.contrast ?? 22;
    const R = Math.max(8, Math.round(Math.max(w, h) / 45));
    const S = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += gray[y * w + x]; S[(y + 1) * (w + 1) + x + 1] = S[y * (w + 1) + x + 1] + row; } }
    const dark = new Uint8Array(n);
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - R), y1 = Math.min(h, y + R + 1);
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - R), x1 = Math.min(w, x + R + 1);
        const m = (S[y1 * (w + 1) + x1] - S[y0 * (w + 1) + x1] - S[y1 * (w + 1) + x0] + S[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
        if (m - gray[y * w + x] > Math.max(contrast, 0.2 * m)) dark[y * w + x] = 1;
      }
    }
    const lab = new Int32Array(n), comps = [], stack = new Int32Array(n);
    const maxA = (Math.max(w, h) / 45) ** 2, minA = Math.max(6, (Math.max(w, h) / 700) ** 2);
    for (let i = 0; i < n; i++) {
      if (!dark[i] || lab[i]) continue;
      let sp = 0, area = 0, sx = 0, sy = 0, x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1; const id = comps.length + 1;
      stack[sp++] = i; lab[i] = id;
      while (sp) {
        const p = stack[--sp], x = p % w, y = (p / w) | 0; area++; sx += x; sy += y;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (x > 0 && dark[p - 1] && !lab[p - 1]) { lab[p - 1] = id; stack[sp++] = p - 1; }
        if (x < w - 1 && dark[p + 1] && !lab[p + 1]) { lab[p + 1] = id; stack[sp++] = p + 1; }
        if (y > 0 && dark[p - w] && !lab[p - w]) { lab[p - w] = id; stack[sp++] = p - w; }
        if (y < h - 1 && dark[p + w] && !lab[p + w]) { lab[p + w] = id; stack[sp++] = p + w; }
      }
      comps.push({ area, x: sx / area + 0.5, y: sy / area + 0.5, bw: x1 - x0 + 1, bh: y1 - y0 + 1 });
    }
    const cand = comps.filter(c => c.area >= minA && c.area <= maxA && c.bw / c.bh > 0.5 && c.bw / c.bh < 2 && c.area / (c.bw * c.bh) > 0.45);
    for (const c of cand) {
      c.r = Math.sqrt(c.area / Math.PI);
      const rr = 2.2 * c.r + 2; c.ring = [];
      for (let k = 0; k < 24; k++) {
        const x = Math.round(c.x + rr * Math.cos(k * Math.PI / 12)), y = Math.round(c.y + rr * Math.sin(k * Math.PI / 12));
        if (x < 0 || y < 0 || x >= w || y >= h) continue; const p = y * w + x;
        c.ring.push([P.cr[p], P.cg[p], gray[p]]);
      }
      c.rc = [median(c.ring.map(s => s[0])), median(c.ring.map(s => s[1])), median(c.ring.map(s => s[2]))];
    }
    return cand.filter(c => c.ring.length >= 12);
  }
  // keep candidates whose surroundings match a wall colour `ref`, then choose the blob size class that forms the most regular grid
  function selectHoles(cand, ref, opt = {}) {
    const tol = opt.chromaTol ?? 0.03;
    const ok = cand.filter(c => c.ring.filter(s => Math.hypot(s[0] - ref[0], s[1] - ref[1]) < tol && s[2] > 0.35 * ref[2] && s[2] < 1.6 * ref[2]).length / c.ring.length >= 0.6);
    if (ok.length < 6) return { holes: ok, score: 0 };
    let best = null;
    for (const m of [...new Set(ok.map(c => 2 ** Math.round(Math.log2(c.area))))]) {
      const sub = ok.filter(c => c.area > 0.35 * m && c.area < 2.8 * m); if (sub.length < 6) continue;
      const B = basis(sub); let s = 0; for (const seed of seeds(sub, 15)) s = Math.max(s, indexLattice(sub, B, seed).filter(Boolean).length);
      if (!best || s > best.score || (s === best.score && m > best.m)) best = { m, score: s, holes: sub };
    }
    return best || { holes: ok, score: 0 };
  }
  // compatibility: single best hole set
  function detectHoles(P, opt = {}) {
    const cand = holeCandidates(P, opt), ref = [0, 1, 2].map(j => median(cand.flatMap(c => c.ring.map(s => s[j]))));
    const r = selectHoles(cand, ref, opt);
    return { holes: r.holes.map(c => ({ x: c.x, y: c.y, r: c.r })), wall: { r: ref[0], g: ref[1], y: ref[2] } };
  }
  function seeds(pts, k) { const n = pts.length, out = []; for (let s = 0; s < Math.min(k, n); s++) out.push(Math.floor((s + 0.5) * n / Math.min(k, n))); return out; }

  // ---------- lattice ----------
  function basis(pts) {
    const vecs = [], nn = [];
    for (const p of pts) {
      const d = pts.filter(q => q !== p).map(q => [q.x - p.x, q.y - p.y]).sort((a, b) => Math.hypot(...a) - Math.hypot(...b)).slice(0, 4);
      if (d.length) nn.push(Math.hypot(...d[0]));
      vecs.push(...d);
    }
    const m = median(nn);
    const v = vecs.filter(d => Math.hypot(...d) < 1.25 * m && Math.hypot(...d) > 0.6 * m);
    const NB = 90, hist = new Float64Array(NB);
    const ang = d => { let a = Math.atan2(d[1], d[0]); if (a < 0) a += Math.PI; if (a >= Math.PI) a -= Math.PI; return a; };
    for (const d of v) hist[Math.floor(ang(d) / Math.PI * NB) % NB]++;
    const sm = hist.map((_, i) => hist[(i + NB - 1) % NB] + 2 * hist[i] + hist[(i + 1) % NB]);
    let p1 = 0; for (let i = 0; i < NB; i++) if (sm[i] > sm[p1]) p1 = i;
    let p2 = -1; for (let i = 0; i < NB; i++) { const dd = Math.min(Math.abs(i - p1), NB - Math.abs(i - p1)); if (dd > 15 && (p2 < 0 || sm[i] > sm[p2])) p2 = i; }
    const pick = pk => {
      const c = (pk + 0.5) / NB * Math.PI, u = [Math.cos(c), Math.sin(c)];
      const sel = v.filter(d => { const da = Math.abs(ang(d) - c); return Math.min(da, Math.PI - da) < 0.15; })
        .map(d => (d[0] * u[0] + d[1] * u[1] < 0 ? [-d[0], -d[1]] : d));
      return [median(sel.map(d => d[0])), median(sel.map(d => d[1]))];
    };
    let a = pick(p1), b = pick(p2);
    if (Math.abs(a[0]) < Math.abs(b[0])) [a, b] = [b, a];
    if (a[0] < 0) a = [-a[0], -a[1]];
    if (b[1] < 0) b = [-b[0], -b[1]];
    return { a, b };
  }

  function indexLattice(pts, B, seedIdx) {
    let seed = seedIdx;
    if (seed == null) { const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length, cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
      seed = 0; pts.forEach((p, i) => { if (Math.hypot(p.x - cx, p.y - cy) < Math.hypot(pts[seed].x - cx, pts[seed].y - cy)) seed = i; }); }
    const idx = new Array(pts.length).fill(null), taken = new Map();
    const tol = 0.3 * Math.min(Math.hypot(...B.a), Math.hypot(...B.b));
    idx[seed] = [0, 0]; taken.set('0,0', seed);
    const q = [[seed, B.a, B.b]];
    while (q.length) {
      const [k, a, b] = q.shift(), p = pts[k], [i, j] = idx[k];
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const tx = p.x + di * a[0] + dj * b[0], ty = p.y + di * a[1] + dj * b[1];
        let best = -1, bd = tol;
        pts.forEach((r, m) => { const d = Math.hypot(r.x - tx, r.y - ty); if (d < bd) { bd = d; best = m; } });
        if (best < 0 || idx[best]) continue;
        const key = (i + di) + ',' + (j + dj); if (taken.has(key)) continue;
        idx[best] = [i + di, j + dj]; taken.set(key, best);
        const r = pts[best], dv = [(r.x - p.x) * (di + dj), (r.y - p.y) * (di + dj)];
        q.push([best, di ? dv : a, dj ? dv : b]);
      }
    }
    return idx;
  }

  // ---------- homography ----------
  function solve(M, v) { // Gaussian elimination, M n×n
    const n = v.length, a = M.map((r, i) => [...r, v[i]]);
    for (let c = 0; c < n; c++) {
      let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
      [a[c], a[p]] = [a[p], a[c]]; if (Math.abs(a[c][c]) < 1e-12) return null;
      for (let r = 0; r < n; r++) if (r !== c) { const f = a[r][c] / a[c][c]; for (let k = c; k <= n; k++) a[r][k] -= f * a[c][k]; }
    }
    return a.map((r, i) => r[n] / r[i]);
  }
  function normT(P) {
    const mx = P.reduce((s, p) => s + p[0], 0) / P.length, my = P.reduce((s, p) => s + p[1], 0) / P.length;
    const d = P.reduce((s, p) => s + Math.hypot(p[0] - mx, p[1] - my), 0) / P.length || 1, s = Math.SQRT2 / d;
    return [[s, 0, -s * mx], [0, s, -s * my], [0, 0, 1]];
  }
  const mul = (A, B) => A.map((r, i) => [0, 1, 2].map(j => r[0] * B[0][j] + r[1] * B[1][j] + r[2] * B[2][j]));
  function inv(M) {
    const [a, b, c] = M[0], [d, e, f] = M[1], [g, h, i] = M[2];
    const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, det = a * A + b * B + c * C;
    return [[A / det, -(b * i - c * h) / det, (b * f - c * e) / det], [B / det, (a * i - c * g) / det, -(a * f - c * d) / det], [C / det, -(a * h - b * g) / det, (a * e - b * d) / det]];
  }
  const ap = (H, x, y) => { const z = H[2][0] * x + H[2][1] * y + H[2][2]; return [(H[0][0] * x + H[0][1] * y + H[0][2]) / z, (H[1][0] * x + H[1][1] * y + H[1][2]) / z]; };
  function fitH(src, dst) {
    if (src.length < 4) return null;
    const Ts = normT(src), Td = normT(dst);
    const s = src.map(p => ap(Ts, p[0], p[1])), d = dst.map(p => ap(Td, p[0], p[1]));
    const M = Array.from({ length: 8 }, () => new Array(8).fill(0)), v = new Array(8).fill(0);
    for (let k = 0; k < s.length; k++) {
      const [x, y] = s[k], [u, w] = d[k];
      for (const [row, rhs] of [[[x, y, 1, 0, 0, 0, -x * u, -y * u], u], [[0, 0, 0, x, y, 1, -x * w, -y * w], w]])
        for (let i = 0; i < 8; i++) { v[i] += row[i] * rhs; for (let j = 0; j < 8; j++) M[i][j] += row[i] * row[j]; }
    }
    const hv = solve(M, v); if (!hv) return null;
    const Hn = [[hv[0], hv[1], hv[2]], [hv[3], hv[4], hv[5]], [hv[6], hv[7], 1]];
    const H = mul(inv(Td), mul(Hn, Ts)); const k = H[2][2];
    return H.map(r => r.map(x => x / k));
  }

  // ---------- grid fit with lens term and camera pose ----------
  // undistort / distort with one radial term around the image centre (r normalised by half the diagonal)
  function lens(k1, c, rn) {
    const und = (x, y) => { const dx = x - c[0], dy = y - c[1], s = 1 + k1 * (dx * dx + dy * dy) / (rn * rn); return [c[0] + dx * s, c[1] + dy * s]; };
    const dist = (x, y) => { const qx = x - c[0], qy = y - c[1]; let px = qx, py = qy; for (let i = 0; i < 6; i++) { const s = 1 + k1 * (px * px + py * py) / (rn * rn); px = qx / s; py = qy / s; } return [c[0] + px, c[1] + py]; };
    return { und, dist };
  }
  function fitGrid(holes, step, opt = {}) {
    if (holes.length < 6) return { error: 'Too few holes detected (' + holes.length + ').' };
    const W = opt.w || 1400, Hh = opt.h || 1050, c = [W / 2, Hh / 2], rn = Math.hypot(W, Hh) / 2;
    const B = basis(holes);
    let idx = indexLattice(holes, B), nb = idx.filter(Boolean).length;
    for (const s of seeds(holes, 25)) { if (nb >= 0.8 * holes.length) break; const t = indexLattice(holes, B, s), n = t.filter(Boolean).length; if (n > nb) { idx = t; nb = n; } }
    if (nb < 4) return { error: 'Could not index the hole grid.' };
    let use = holes.map((_, k) => idx[k] ? [idx[k][0] * step, idx[k][1] * step] : null), k1 = 0, L = lens(0, c, rn);
    const fitWith = (L, use) => { const K = use.map((u, k) => (u ? k : -1)).filter(k => k >= 0); return { K, H: fitH(K.map(k => L.und(holes[k].x, holes[k].y)), K.map(k => use[k])) }; };
    const rmsOf = (L, H, use, K) => Math.sqrt(K.reduce((s, k) => { const q = ap(H, ...L.und(holes[k].x, holes[k].y)); return s + (q[0] - use[k][0]) ** 2 + (q[1] - use[k][1]) ** 2; }, 0) / K.length);
    let H = null, robust = false;
    for (let it = 0; it < 6; it++) {
      const f = fitWith(L, use); H = f.H; if (!H) return { error: 'Homography fit failed.' };
      // lens term: golden-section search on k1 with the current correspondences (only with enough holes)
      if (it === 2 && opt.lens !== false && f.K.length >= 12) {
        const cost = kk => { const Lk = lens(kk, c, rn), g = fitWith(Lk, use); return g.H ? rmsOf(Lk, g.H, use, g.K) : 1e9; };
        let lo = -0.3, hi = 0.3; const gr = (Math.sqrt(5) - 1) / 2;
        let x1 = hi - gr * (hi - lo), x2 = lo + gr * (hi - lo), f1 = cost(x1), f2 = cost(x2);
        for (let i = 0; i < 22; i++) { if (f1 < f2) { hi = x2; x2 = x1; f2 = f1; x1 = hi - gr * (hi - lo); f1 = cost(x1); } else { lo = x1; x1 = x2; f1 = f2; x2 = lo + gr * (hi - lo); f2 = cost(x2); } }
        const kb = (lo + hi) / 2, r0 = cost(0), rb = cost(kb);
        if (rb < 0.85 * r0) { k1 = kb; L = lens(k1, c, rn); H = fitWith(L, use).H; }
      }
      // a poor fit means two planes (or a bent panel) share the indexing: keep the largest locally consistent set (local RANSAC)
      if (it === 1 && f.K.length >= 16 && rmsOf(L, H, use, f.K) > 0.03 * step) {
        const K = f.K; let bestIn = null;
        for (const s of seeds(K, 40)) {
          const k0 = K[s], near = K.slice().sort((a, b) => Math.hypot(holes[a].x - holes[k0].x, holes[a].y - holes[k0].y) - Math.hypot(holes[b].x - holes[k0].x, holes[b].y - holes[k0].y)).slice(0, 10);
          const Hs = fitH(near.map(k => L.und(holes[k].x, holes[k].y)), near.map(k => use[k])); if (!Hs) continue;
          const inl = K.filter(k => { const q = ap(Hs, ...L.und(holes[k].x, holes[k].y)); return Math.hypot(q[0] - use[k][0], q[1] - use[k][1]) < 0.035 * step; });
          if (!bestIn || inl.length > bestIn.length) bestIn = inl;
        }
        if (bestIn && bestIn.length >= 8) { const keep = new Set(bestIn); use = use.map((u, k) => (keep.has(k) ? u : null)); H = fitWith(L, use).H; robust = true; }
      }
      const res = holes.map(p => { const q = ap(H, ...L.und(p.x, p.y)), n = [Math.round(q[0] / step) * step, Math.round(q[1] / step) * step]; return { n, d: Math.hypot(q[0] - n[0], q[1] - n[1]) }; });
      const md = median(res.filter((r, k) => use[k]).map(r => r.d));
      const thr = it < 1 ? 0.25 * step : Math.min(robust ? 0.05 * step : 0.25 * step, Math.max(4 * md, 0.05 * step));
      use = res.map(r => (r.d < thr ? r.n : null));
    }
    const f = fitWith(L, use); H = f.H; if (!H) return { error: 'Homography fit failed.' };
    const K = f.K, Hi = inv(H);
    const toWall = (x, y) => ap(H, ...L.und(x, y)), toImg = (X, Y) => L.dist(...ap(Hi, X, Y));
    const d = K.map(k => { const q = toWall(holes[k].x, holes[k].y); return Math.hypot(q[0] - use[k][0], q[1] - use[k][1]); });
    const dpx = K.map(k => { const q = toImg(use[k][0], use[k][1]); return Math.hypot(q[0] - holes[k].x, q[1] - holes[k].y); });
    const rms = Math.sqrt(d.reduce((s, x) => s + x * x, 0) / d.length), rmsPx = Math.sqrt(dpx.reduce((s, x) => s + x * x, 0) / dpx.length);
    const nodes = K.map(k => use[k]);
    const G = { H, Hi, k1, toWall, toImg, used: use.map(u => !!u), node: use, n: K.length, rms, rmsPx, basis: B,
      ext: { x0: Math.min(...nodes.map(p => p[0])), x1: Math.max(...nodes.map(p => p[0])), y0: Math.min(...nodes.map(p => p[1])), y1: Math.max(...nodes.map(p => p[1])) } };
    G.cmPx = step / ((Math.hypot(...B.a) + Math.hypot(...B.b)) / 2);
    G.pose = pose(Hi, c, Math.max(W, Hh));
    G.view = (X, Y) => { const C = G.pose.C; return Math.atan2(Math.hypot(X - C[0], Y - C[1]), Math.abs(C[2])) * 180 / Math.PI; };
    return G;
  }
  // camera pose from the wall->image homography: focal from the two rotation constraints (principal point at centre), fallback to a phone-like focal
  function pose(Hi, c, long) {
    const T = [[1, 0, -c[0]], [0, 1, -c[1]], [0, 0, 1]], A = mul(T, Hi), a1 = [A[0][0], A[1][0], A[2][0]], a2 = [A[0][1], A[1][1], A[2][1]], a3 = [A[0][2], A[1][2], A[2][2]];
    const c1 = a1[0] * a2[0] + a1[1] * a2[1], d1 = a1[2] * a2[2], c2 = (a1[0] ** 2 + a1[1] ** 2) - (a2[0] ** 2 + a2[1] ** 2), d2 = a1[2] ** 2 - a2[2] ** 2;
    let f = null, est = false; const den = c1 * c1 + c2 * c2;
    if (den > 0) { const a = -(c1 * d1 + c2 * d2) / den; if (a > 0) { const ff = 1 / Math.sqrt(a); if (ff > 0.35 * long && ff < 2.3 * long) { f = ff; est = true; } } }
    if (!f) f = 0.75 * long;
    const m1 = [a1[0] / f, a1[1] / f, a1[2]], m2 = [a2[0] / f, a2[1] / f, a2[2]], m3 = [a3[0] / f, a3[1] / f, a3[2]];
    let lam = 2 / (Math.hypot(...m1) + Math.hypot(...m2)); if (m3[2] * lam < 0) lam = -lam;
    const r1 = m1.map(v => v * lam), r2 = m2.map(v => v * lam), t = m3.map(v => v * lam), r3 = [r1[1] * r2[2] - r1[2] * r2[1], r1[2] * r2[0] - r1[0] * r2[2], r1[0] * r2[1] - r1[1] * r2[0]];
    const C = [0, 1, 2].map(j => -(r1[j] * t[0] + r2[j] * t[1] + r3[j] * t[2]));
    return { f, est, C, dist: Math.abs(C[2]) };
  }

  // ---------- several wall planes ----------
  // repeatedly: pick a wall colour among the remaining candidates, select holes, fit a grid; remove its area; stop when no plane has >= minHoles
  // hole contrast chosen automatically: the setting whose planes fit the most holes (each plane counted only if its error is reasonable)
  function fitPlanesAuto(P, opt = {}) {
    if (opt.contrast != null && opt.contrast !== 'auto') return fitPlanes(P, opt);
    let best = null;
    for (const contrast of [16, 22, 30]) {
      const pls = fitPlanes(P, { ...opt, contrast }), score = pls.reduce((s, pl) => s + pl.G.n * Math.max(0, 1 - pl.G.rms / 0.8), 0);
      if (!best || score > best.score) best = { score, pls, contrast };
    }
    best.pls.contrast = best.contrast; return best.pls;
  }
  function fitPlanes(P, opt = {}) {
    const step = opt.step || 20, minHoles = opt.minHoles || 8, { w, h } = P;
    let rest = holeCandidates(P, opt);
    for (const m of opt.manual || []) rest.push({ x: m[0], y: m[1], r: m[2] || 5, area: Math.PI * (m[2] || 5) ** 2, ring: [], rc: null, manual: true });
    const off = opt.off || [], isOff = c => off.some(o => Math.hypot(o[0] - c.x, o[1] - c.y) < Math.max(4, 1.2 * c.r));
    rest = rest.filter(c => !isOff(c));
    const planes = [];
    for (let iter = 0; iter < 6 && rest.length >= minHoles; iter++) {
      // candidate wall colours: overall median of ring colours, plus k-means centres of ring colours
      const rc = rest.filter(c => c.rc), refs = [];
      if (rc.length) refs.push([0, 1, 2].map(j => median(rc.map(c => c.rc[j]))));
      let C = seeds(rc, 5).map(i => rc[i].rc.slice());
      for (let it = 0; it < 8 && C.length; it++) { const acc = C.map(() => [0, 0, 0, 0]); for (const c of rc) { let bi = 0, bd = 1e9; C.forEach((k, i) => { const d = ((c.rc[0] - k[0]) / 0.03) ** 2 + ((c.rc[1] - k[1]) / 0.03) ** 2 + (Math.log(c.rc[2] + 8) - Math.log(k[2] + 8)) ** 2 / 0.09; if (d < bd) { bd = d; bi = i; } }); acc[bi][0] += c.rc[0]; acc[bi][1] += c.rc[1]; acc[bi][2] += c.rc[2]; acc[bi][3]++; } C = acc.filter(a => a[3]).map(a => [a[0] / a[3], a[1] / a[3], a[2] / a[3]]); }
      refs.push(...C);
      let best = null;
      for (const ref of refs) {
        const sel = selectHoles(rest.filter(c => c.rc), ref, opt), hs = sel.holes.concat(rest.filter(c => c.manual));
        if (hs.length < minHoles) continue;
        const G = fitGrid(hs.map(c => ({ x: c.x, y: c.y, r: c.r, src: c })), step, { w, h, lens: opt.lens });
        if (G.error || G.n < minHoles || G.rms > (opt.maxRms ?? 1.0)) continue;
        if (!best || G.n > best.G.n) best = { G, ref, holes: hs };
      }
      if (!best) break;
      // grow: adopt hole-sized blobs of any surrounding colour (e.g. the same panel in shade) that land on this plane's grid nodes
      { const ma = median(best.holes.filter((_, k) => best.G.used[k]).map(c => c.area)), inB = new Set(best.holes);
        const extra = rest.filter(c => !inB.has(c) && c.area > 0.35 * ma && c.area < 2.8 * ma && (() => { const q = best.G.toWall(c.x, c.y); return Math.hypot(q[0] - Math.round(q[0] / step) * step, q[1] - Math.round(q[1] / step) * step) < 0.04 * step; })());
        if (extra.length) { const hs = best.holes.concat(extra), G2 = fitGrid(hs.map(c => ({ x: c.x, y: c.y, r: c.r })), step, { w, h, lens: opt.lens });
          if (!G2.error && G2.n > best.G.n && G2.rms <= Math.max(1.25 * best.G.rms, best.G.rms + 0.1)) best = { G: G2, ref: best.ref, holes: hs }; } }
      const pl = { G: best.G, wallRGB: best.ref, holes: best.holes.map((c, k) => ({ x: c.x, y: c.y, r: c.r, used: best.G.used[k], manual: !!c.manual })) };
      pl.inliers = pl.holes.filter(hh => hh.used);
      planes.push(pl);
      // remove candidates that fall inside this plane's grid area (within one step of its hull in wall coordinates)
      const hullW = hull(pl.inliers.map(hh => best.G.toWall(hh.x, hh.y)));
      rest = rest.filter(c => !(pl.inliers.some(hh => hh.x === c.x && hh.y === c.y)) && distToPoly(best.G.toWall(c.x, c.y), hullW) > 0.5 * step);
    }
    // final assignment: every hole-sized blob joins the plane whose grid predicts it best (within its area), then planes are refitted
    if (planes.length > 1) {
      const all = holeCandidates(P, opt).filter(c => !isOff(c)).concat((opt.manual || []).map(m => ({ x: m[0], y: m[1], r: m[2] || 5, area: Math.PI * (m[2] || 5) ** 2, manual: true })));
      const hulls = planes.map(pl => hull(pl.inliers.map(hh => pl.G.toWall(hh.x, hh.y)))), areas = planes.map(pl => median(pl.inliers.map(hh => Math.PI * hh.r * hh.r)));
      const sets = planes.map(() => []);
      for (const c of all) { let bi = -1, bd = 0.045 * step;
        planes.forEach((pl, i) => { if (!c.manual && (c.area < 0.35 * areas[i] || c.area > 2.8 * areas[i])) return; const q = pl.G.toWall(c.x, c.y); if (!isFinite(q[0]) || distToPoly(q, hulls[i]) > step) return;
          const d = Math.hypot(q[0] - Math.round(q[0] / step) * step, q[1] - Math.round(q[1] / step) * step); if (d < bd) { bd = d; bi = i; } });
        if (bi >= 0) sets[bi].push(c); }
      planes.forEach((pl, i) => { if (sets[i].length < Math.max(minHoles, 0.8 * pl.inliers.length)) return;
        const G = fitGrid(sets[i].map(c => ({ x: c.x, y: c.y, r: c.r })), step, { w, h, lens: opt.lens });
        if (G.error || G.n < pl.G.n || G.rms > Math.max(1.25 * pl.G.rms, pl.G.rms + 0.1)) return;
        pl.G = G; pl.holes = sets[i].map((c, k) => ({ x: c.x, y: c.y, r: c.r, used: G.used[k], manual: !!c.manual })); pl.inliers = pl.holes.filter(hh => hh.used); });
    }
    planeRegions(planes, w, h, step);
    return planes;
  }
  function distToPoly(p, poly) { // 0 inside (convex poly), else distance to boundary
    if (poly.length < 3) return Infinity; let inside = true, dmin = Infinity;
    for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length], ex = b[0] - a[0], ey = b[1] - a[1], cr = ex * (p[1] - a[1]) - ey * (p[0] - a[0]); if (cr < 0) inside = false;
      const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ey) / (ex * ex + ey * ey || 1))); dmin = Math.min(dmin, Math.hypot(p[0] - a[0] - t * ex, p[1] - a[1] - t * ey)); }
    return inside ? 0 : dmin;
  }
  // region of each plane: one plane => whole photo; several => pixels within 1 grid step of the plane's hole hull (wall coords), ties to the plane with the nearest inlier hole
  function planeRegions(planes, w, h, step) {
    if (!planes.length) return;
    if (planes.length === 1) { planes[0].region = null; planes[0].poly = [[0, 0], [w, 0], [w, h], [0, h]]; return; }
    const CS = 6, cw = Math.ceil(w / CS), chh = Math.ceil(h / CS), own = new Int8Array(cw * chh).fill(-1);
    const hw = planes.map(pl => hull(pl.inliers.map(hh => pl.G.toWall(hh.x, hh.y))));
    for (let cy = 0; cy < chh; cy++) for (let cx = 0; cx < cw; cx++) {
      const x = cx * CS + CS / 2, y = cy * CS + CS / 2; let bi = -1, bd = Infinity;
      planes.forEach((pl, i) => { const q = pl.G.toWall(x, y); if (!isFinite(q[0])) return; const dpoly = distToPoly(q, hw[i]); if (dpoly > step) return;
        const sp = 1 / pl.G.cmPx * step; let dn = Infinity; for (const hh of pl.inliers) dn = Math.min(dn, Math.hypot(hh.x - x, hh.y - y)); const s = dn / sp + dpoly / step; if (s < bd) { bd = s; bi = i; } });
      own[cy * cw + cx] = bi;
    }
    planes.forEach((pl, i) => { const m = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (own[((y / CS) | 0) * cw + ((x / CS) | 0)] === i) m[y * w + x] = 1; pl.region = m;
      const poly = hw[i].map((p, k, A) => { const cxw = A.reduce((s, q) => s + q[0], 0) / A.length, cyw = A.reduce((s, q) => s + q[1], 0) / A.length, dx = p[0] - cxw, dy = p[1] - cyw, L = Math.hypot(dx, dy) || 1; return pl.G.toImg(p[0] + dx / L * step, p[1] + dy / L * step); });
      pl.poly = poly; });
  }
  // predicted grid nodes (image coords) inside a plane's region
  function planeNodes(pl, w, h, step) {
    const G = pl.G, e = G.ext, out = [];
    for (let X = e.x0 - 10 * step; X <= e.x1 + 10 * step; X += step) for (let Y = e.y0 - 10 * step; Y <= e.y1 + 10 * step; Y += step) {
      const [x, y] = G.toImg(X, Y); if (!(x >= 0 && y >= 0 && x < w && y < h)) continue;
      if (pl.region && !pl.region[(y | 0) * w + (x | 0)]) continue; out.push([x, y]);
    }
    return out;
  }

  // ---------- segmentation ----------
  // tol ~ 1..6 ; shade = how much brightness differences count (0..1)
  function wand(P, x, y, tol, shade = 0.5, edge = 0.9) {
    const { w, h, gray } = P, n = w * h; x = Math.round(x); y = Math.round(y);
    if (!P.sm) { const li0 = new Float32Array(n); for (let i = 0; i < n; i++) li0[i] = Math.log(gray[i] + 8); P.sm = [blur(P.cr, w, h, 2), blur(P.cg, w, h, 2), blur(li0, w, h, 2)]; }
    const [cr, cg, li] = P.sm;
    let sr = 0, sg = 0, si = 0, c = 0;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      const p = yy * w + xx; sr += cr[p]; sg += cg[p]; si += li[p]; c++;
    }
    sr /= c; sg /= c; si /= c;
    const kc = 1 / 0.012 ** 2, ki = shade * shade / 0.25 ** 2, t2 = tol * tol, e2 = (edge ?? 0.9) ** 2;
    const d2 = (p, r, g, l) => ((cr[p] - r) ** 2 + (cg[p] - g) ** 2) * kc + (li[p] - l) ** 2 * ki;
    const m = new Uint8Array(n), st = new Int32Array(n); let sp = 0;
    const ok = (q, p) => !m[q] && d2(q, cr[p], cg[p], li[p]) < e2 && d2(q, sr, sg, si) < t2;
    const s0 = y * w + x; m[s0] = 1; st[sp++] = s0;
    while (sp) {
      const p = st[--sp], px = p % w;
      if (px > 0 && ok(p - 1, p)) { m[p - 1] = 1; st[sp++] = p - 1; }
      if (px < w - 1 && ok(p + 1, p)) { m[p + 1] = 1; st[sp++] = p + 1; }
      if (p >= w && ok(p - w, p)) { m[p - w] = 1; st[sp++] = p - w; }
      if (p < n - w && ok(p + w, p)) { m[p + w] = 1; st[sp++] = p + w; }
    }
    return clean(m, w, h, Math.max(2, Math.round(Math.max(w, h) / 500)));
  }

  // log-chroma features, robust in dark pixels: [ln((R+k)/(G+k)), ln((B+k)/(G+k)), ln(gray+8)]
  function feats(P) {
    if (P.lf) return P.lf;
    const { w, h, gray } = P, n = w * h, d = P.rgba, f1 = new Float32Array(n), f2 = new Float32Array(n), f3 = new Float32Array(n);
    for (let i = 0; i < n; i++) { const r = d[4 * i] + 12, g = d[4 * i + 1] + 12, b = d[4 * i + 2] + 12; f1[i] = Math.log(r / g); f2[i] = Math.log(b / g); f3[i] = Math.log(gray[i] + 8); }
    P.lr = [f1, f2, f3];
    return (P.lf = [blur(f1, w, h, 1), blur(f2, w, h, 1), blur(f3, w, h, 1)]);
  }
  // wall colour in feature space, from the rings around detected holes
  function wallFeat(P, holes) {
    const [f1, f2] = feats(P), a = [], b = [];
    for (const hl of holes) for (let k = 0; k < 16; k++) {
      const x = Math.round(hl.x + 2.4 * hl.r * Math.cos(k * Math.PI / 8)), y = Math.round(hl.y + 2.4 * hl.r * Math.sin(k * Math.PI / 8));
      if (x >= 0 && y >= 0 && x < P.w && y < P.h) { a.push(f1[y * P.w + x]); b.push(f2[y * P.w + x]); }
    }
    return [median(a), median(b)];
  }
  // grid holes visible inside rect => certain wall: returns list of [x, y, r]
  function visibleHoles(P, rect, G, step, hr, wf, wallG) {
    if (!G || G.error || !wf) return [];
    const { w, h, gray } = P, [f1, f2] = feats(P), out = [];
    const cs = [[rect[0], rect[1]], [rect[2], rect[1]], [rect[2], rect[3]], [rect[0], rect[3]]].map(p => G.toWall(p[0], p[1]));
    const X0 = Math.floor(Math.min(...cs.map(p => p[0])) / step), X1 = Math.ceil(Math.max(...cs.map(p => p[0])) / step);
    const Y0 = Math.floor(Math.min(...cs.map(p => p[1])) / step), Y1 = Math.ceil(Math.max(...cs.map(p => p[1])) / step);
    const disc = (x, y, r) => { let s = 0, c = 0; for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (dx * dx + dy * dy <= r * r) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < w && yy < h) { s += gray[yy * w + xx]; c++; } } return c ? s / c : 255; };
    for (let i = X0; i <= X1; i++) for (let j = Y0; j <= Y1; j++) {
      const [u, v] = G.toImg(i * step, j * step);
      if (u < rect[0] || v < rect[1] || u > rect[2] || v > rect[3]) continue;
      let best = null; const sr = Math.max(2, Math.round(hr * 0.6)), R = Math.ceil(hr * 0.7);
      for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) { const x = Math.round(u) + dx, y = Math.round(v) + dy, m = disc(x, y, sr); if (!best || m < best[2]) best = [x, y, m]; }
      const [x, y, cm] = best, ring = [];
      for (let k = 0; k < 16; k++) { const xx = Math.round(x + 2.3 * hr * Math.cos(k * Math.PI / 8)), yy = Math.round(y + 2.3 * hr * Math.sin(k * Math.PI / 8)); if (xx >= 0 && yy >= 0 && xx < w && yy < h) ring.push(yy * w + xx); }
      if (ring.length < 12) continue;
      const rm = median(ring.map(p => gray[p]));
      if (!(rm - cm > Math.max(14, 0.3 * rm) && cm < 0.7 * rm)) continue;
      // a dark ring may be a cast shadow, or a screw hole on a dark hold: a real wall hole in shadow is still a deep, nearly black disc
      if (wallG && rm < 0.8 * wallG && (rm < 0.33 * wallG || cm / rm > (hr >= 4 ? 0.35 : 0.5))) continue;
      // ring must look like wall or shadowed wall: not warmer / more saturated than the wall
      const okc = ring.filter(p => f1[p] < wf[0] + 0.035 && Math.abs(f2[p] - wf[1]) < 0.3 && f1[p] > wf[0] - 0.25).length;
      if (okc / ring.length >= 0.75) out.push([x, y, hr]);
    }
    return out;
  }
  // global shadow chroma direction (raw feature units), from rings of all visible grid holes in the photo
  function shadowDir(P, G, step, hr, wf, wallG) {
    const vis = visibleHoles(P, [0, 0, P.w - 1, P.h - 1], G, step, hr, wf, wallG); if (vis.length < 3) return null;
    const [f1, f2, f3] = feats(P), rings = vis.map(([x, y]) => { const s = [[], [], []];
      for (let k = 0; k < 24; k++) { const xx = Math.round(x + 2.3 * hr * Math.cos(k * Math.PI / 12)), yy = Math.round(y + 2.3 * hr * Math.sin(k * Math.PI / 12)); if (xx >= 0 && yy >= 0 && xx < P.w && yy < P.h) { const p = yy * P.w + xx; s[0].push(f1[p]); s[1].push(f2[p]); s[2].push(f3[p]); } }
      return s.map(median); });
    const top = Math.max(...rings.map(r => r[2])), lit = rings.filter(r => r[2] > top - 0.35), sh = rings.filter(r => r[2] < top - 0.45);
    if (!sh.length || !lit.length) return null;
    const v = [median(sh.map(r => r[0])) - median(lit.map(r => r[0])), median(sh.map(r => r[1])) - median(lit.map(r => r[1]))], L = Math.hypot(...v);
    return L > 0.03 ? { v, n: sh.length } : null;
  }
  // GrabCut-lite: rect = [x0,y0,x1,y1]; border band + visible grid holes = background; iterative k-means colour models
  let GUARD_K = 0.25; const setGuardK = k => { GUARD_K = k; };
  function boxSeg(P, rect, opt = {}) {
    const { w, h } = P, n = w * h, [F1, F2, F3] = feats(P), kc = 1 / (opt.chromaScale ?? 0.05), ki = (opt.shade ?? 0.6) / 0.25;
    let [x0, y0, x1, y1] = rect.map(Math.round); x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(w - 1, x1); y1 = Math.min(h - 1, y1);
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1; if (bw < 6 || bh < 6) return null;
    const F = new Float32Array(bw * bh * 3);
    const E = new Float32Array(bw * bh * 3), [R1, R2, R3] = P.lr;
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) { const p = (y + y0) * w + x + x0, k = (y * bw + x) * 3; E[k] = R1[p] * kc; E[k + 1] = R2[p] * kc; E[k + 2] = R3[p] * ki; }
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) { const p = (y + y0) * w + x + x0, k = (y * bw + x) * 3; F[k] = F1[p] * kc; F[k + 1] = F2[p] * kc; F[k + 2] = F3[p] * ki; }
    const band = Math.max(2, Math.round(Math.min(bw, bh) * 0.012));
    const fixed = new Uint8Array(bw * bh); // 1 = certain background
    if (!opt.noBand) for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) if (x < band || y < band || x >= bw - band || y >= bh - band) fixed[y * bw + x] = 1;
    // outline mode: outside the grown outline is never hold (4); only its wall-like pixels seed the wall model (1),
    // so neighbouring holds and the hold's own shadow there do not teach the flood their colours
    if (opt.within) { let nw = 0; const wc = opt.wallF ? [opt.wallF[0] * kc, opt.wallF[1] * kc] : null, wg = opt.wallRef ? Math.log(opt.wallRef.g + 8) * ki : null;
      for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) { const p = (y + y0) * w + x + x0, i = y * bw + x; if (opt.within[p]) continue; fixed[i] = 4;
        if (wc && wg !== null && Math.hypot(F[3 * i] - wc[0], F[3 * i + 1] - wc[1]) < 1.0 && F[3 * i + 2] > wg - 0.6 * ki && F[3 * i + 2] < wg + 0.6 * ki) { fixed[i] = 1; nw++; } }
      if (nw < 50) for (let i = 0; i < bw * bh; i++) if (fixed[i] === 4) fixed[i] = 1; }
    const guard = opt.guard ? new Uint8Array(bw * bh) : null; // outline mode: inside the shrunk outline the flood may only enter almost-perfect wall
    if (guard) for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) if (opt.guard[(y + y0) * w + x + x0]) guard[y * bw + x] = 1;
    if (opt.region) for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) if (!opt.region[(y + y0) * w + x + x0]) fixed[y * bw + x] = 2;
    const vis = visibleHoles(P, [x0, y0, x1, y1], opt.G, opt.step, opt.holeR || 5, opt.wallF, opt.wallRef && opt.wallRef.g).filter(([hx, hy]) => fixed[(hy - y0) * bw + hx - x0] !== 2);
    const mds = [], mpos = [];
    for (const [hx, hy, hr] of vis) {
      const R = Math.round(3 * hr), ring = [];
      for (let k = 0; k < 24; k++) { const x = Math.round(hx + 2.3 * hr * Math.cos(k * Math.PI / 12)) - x0, y = Math.round(hy + 2.3 * hr * Math.sin(k * Math.PI / 12)) - y0; if (x >= 0 && y >= 0 && x < bw && y < bh) ring.push(3 * (y * bw + x)); }
      const md = [0, 1, 2].map(j => median(ring.map(k => F[k + j])));
      mds.push(md); mpos.push([hx - x0, hy - y0]);
      for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
        const x = hx - x0 + dx, y = hy - y0 + dy, d2 = dx * dx + dy * dy; if (x < 0 || y < 0 || x >= bw || y >= bh || d2 > R * R || d2 < (1.8 * hr) ** 2) continue;
        const k = 3 * (y * bw + x); if (fixed[y * bw + x] !== 2 && (F[k] - md[0]) ** 2 + (F[k + 1] - md[1]) ** 2 + (F[k + 2] - md[2]) ** 2 < 0.8) fixed[y * bw + x] = 1;
      }
    }
    const kmeans = (idx, K) => {
      if (!idx.length) return [];
      let C = []; for (let k = 0; k < K; k++) { const i = idx[Math.floor((k + 0.5) / K * idx.length)]; C.push([F[3 * i], F[3 * i + 1], F[3 * i + 2]]); }
      for (let it = 0; it < 6; it++) {
        const S = C.map(() => [0, 0, 0, 0]);
        for (const i of idx) { let b = 0, bd = 1e18; for (let k = 0; k < C.length; k++) { const d = (F[3 * i] - C[k][0]) ** 2 + (F[3 * i + 1] - C[k][1]) ** 2 + (F[3 * i + 2] - C[k][2]) ** 2; if (d < bd) { bd = d; b = k; } } const s = S[b]; s[0] += F[3 * i]; s[1] += F[3 * i + 1]; s[2] += F[3 * i + 2]; s[3]++; }
        C = S.filter(s => s[3]).map(s => [s[0] / s[3], s[1] / s[3], s[2] / s[3]]);
      }
      return C;
    };
    const near = (i, C) => { let bd = 1e18; for (const c of C) { const d = (F[3 * i] - c[0]) ** 2 + (F[3 * i + 1] - c[1]) ** 2 + (F[3 * i + 2] - c[2]) ** 2; if (d < bd) bd = d; } return bd; };
    const sub = (a, m) => { const st = Math.max(1, Math.floor(a.length / m)); return a.filter((_, k) => k % st === 0); };
    // certain-background model is fixed; fg model re-estimated
    const fixI = []; for (let i = 0; i < bw * bh; i++) if (fixed[i] === 1) fixI.push(i);
    if (!fixI.length) return opt.all ? [] : null;
    const Cfix = kmeans(sub(fixI, 6000), opt.noBand ? 10 : 8);
    // background = reachable from certain background through wall/shadow-like pixels
    // shadow direction: chroma offset of dark certain-background clusters from the wall colour
    let sd = null;
    {
      const wI = Math.max(...Cfix.map(k => k[2]), ...mds.map(m => m[2])), wc = mds.length ? null : null;
      const lit = mds.filter(m => m[2] > wI - 0.25 * ki), sh = mds.filter(m => m[2] < wI - 0.35 * ki);
      const ref = lit.length ? [median(lit.map(m => m[0])), median(lit.map(m => m[1]))] : (opt.wallF ? [opt.wallF[0] * kc, opt.wallF[1] * kc] : null);
      if (ref && sh.length) {
        const v = [median(sh.map(m => m[0])) - ref[0], median(sh.map(m => m[1])) - ref[1]], L = Math.hypot(...v);
        if (L > 0.8) sd = { wc: ref, u: [v[0] / L, v[1] / L], L };
      }
      if (!sd && ref && opt.shadowDir) { const v = [opt.shadowDir.v[0] * kc, opt.shadowDir.v[1] * kc], L = Math.hypot(...v); sd = { wc: ref, u: [v[0] / L, v[1] / L], L }; }
    }
    const wI = Math.max(...Cfix.map(k => k[2])), wch = opt.wallF ? [opt.wallF[0] * kc, opt.wallF[1] * kc] : null;
    // local lit-wall brightness map from the rings of unshaded visible holes (inverse-distance weighting, 16 px cells)
    const litI = [], litP = [];
    if (wch) mds.forEach((m, k) => { if (Math.hypot(m[0] - wch[0], m[1] - wch[1]) < 1.0) { litI.push(m[2]); litP.push(mpos[k]); } });
    const CS = 16, cw = Math.ceil(bw / CS), ch = Math.ceil(bh / CS), wmap = new Float32Array(cw * ch).fill(wI);
    if (litI.length >= 3) for (let cy = 0; cy < ch; cy++) for (let cx = 0; cx < cw; cx++) {
      const px = cx * CS + CS / 2, py = cy * CS + CS / 2; let sw = 0, sv = 0;
      for (let k = 0; k < litI.length; k++) { const d2 = (litP[k][0] - px) ** 2 + (litP[k][1] - py) ** 2 + 400, wt = 1 / (d2 * d2); sw += wt; sv += wt * litI[k]; }
      wmap[cy * cw + cx] = sv / sw;
    }
    const wAt = r => wmap[(((r / bw) | 0) / CS | 0) * cw + ((r % bw) / CS | 0)];
    const dimWall = r => wch && F[3 * r + 2] > wAt(r) - (opt.dimmer ?? 0.95) * ki && Math.hypot(F[3 * r] - wch[0], F[3 * r + 1] - wch[1]) < (opt.wallDrift ?? 1.8);
    const brightWall = r => wch && F[3 * r + 2] > wAt(r) - (opt.dim ?? 0.45) * ki && Math.hypot(F[3 * r] - wch[0], F[3 * r + 1] - wch[1]) < (opt.wallDrift ?? 1.8);
    // strict shadow signature: darker than wall, chroma shifted along the learned shadow direction by about its usual amount
    const gLo = Math.log(22 + 8) * ki;
    const shadowLike = r => { if (!sd) return false; const a = F[3 * r] - sd.wc[0], b = F[3 * r + 1] - sd.wc[1], pr = a * sd.u[0] + b * sd.u[1], pe = Math.abs(a * sd.u[1] - b * sd.u[0]);
      return F[3 * r + 2] > Math.max(gLo, wAt(r) - 1.0 * ki) && F[3 * r + 2] < wAt(r) - 0.15 * ki && pr > 0.45 * sd.L && pr < 1.8 * sd.L && pe < 0.6 * sd.L; };
    const towardShadow = r => sd && ((F[3 * r] - sd.wc[0]) * sd.u[0] + (F[3 * r + 1] - sd.wc[1]) * sd.u[1]) > 0.3 * sd.L;
    // wall tolerance: fixed, or derived from how tightly the certain-wall samples cluster ('auto')
    let tolV = opt.tol ?? 1.3;
    if (opt.tol === 'auto' || typeof opt.tol === 'object') { const smp = sub(fixI, 3000).map(i => Math.sqrt(near(i, Cfix))).sort((x, y) => x - y), q = smp[Math.floor(0.9 * (smp.length - 1))] || 0.5;
      const k = typeof opt.tol === 'object' ? opt.tol.k : 2.0; tolV = Math.min(1.4, Math.max(0.6, k * q)); if (opt.tolOut) opt.tolOut.push(+q.toFixed(3)); }
    const tau2 = tolV ** 2, step2 = (opt.step2 ?? 0.35) ** 2, loose2 = (opt.loose ?? 3.5) ** 2, edge2 = (opt.edge ?? 0.55) ** 2, stepW2 = (opt.stepW ?? 0.8) ** 2, stepD2 = (opt.stepD ?? 0) ** 2, lab = new Uint8Array(bw * bh).fill(1), q = new Int32Array(bw * bh); let qh = 0, qt = 0;
    // enclosed pockets of plain wall: patches matching the wall very closely also seed the flood
    { const s2 = (0.5 * (opt.tol ?? 1.3)) ** 2, strong = new Uint8Array(bw * bh), minN = (opt.minPx || 200) / 2;
      for (let i = 0; i < bw * bh; i++) if (!fixed[i] && !(guard && guard[i]) && near(i, Cfix) < s2) strong[i] = 1;
      const seen = new Uint8Array(bw * bh), st = [];
      for (let i = 0; i < bw * bh; i++) { if (!strong[i] || seen[i]) continue; const px = [i]; seen[i] = 1; st.push(i);
        while (st.length) { const p = st.pop(), x = p % bw; for (const r of [x > 0 ? p - 1 : -1, x < bw - 1 ? p + 1 : -1, p - bw, p + bw]) if (r >= 0 && r < bw * bh && strong[r] && !seen[r]) { seen[r] = 1; px.push(r); st.push(r); } }
        if (px.length >= minN) for (const p of px) fixed[p] = 1; } }
    for (let i = 0; i < bw * bh; i++) if (fixed[i]) { lab[i] = 0; if (fixed[i] === 1) q[qt++] = i; }
    while (qh < qt) {
      const p = q[qh++], x = p % bw;
      for (const r of [x > 0 ? p - 1 : -1, x < bw - 1 ? p + 1 : -1, p >= bw ? p - bw : -1, p + bw < bw * bh ? p + bw : -1])
        if (r >= 0 && lab[r]) { if (guard && guard[r] && !(GUARD_K > 0 && near(r, Cfix) < GUARD_K * tau2)) continue; const ds = (F[3 * r] - F[3 * p]) ** 2 + (F[3 * r + 1] - F[3 * p + 1]) ** 2 + (F[3 * r + 2] - F[3 * p + 2]) ** 2; if (shadowLike(r)) { lab[r] = 0; q[qt++] = r; continue; } if ((E[3 * r + 2] - E[3 * p + 2]) ** 2 > edge2) continue; const dn = near(r, Cfix); if (dn < tau2 || (dn < loose2 && ((ds < step2 && towardShadow(r)) || (ds < stepW2 && brightWall(r)) || (ds < stepD2 && dimWall(r))))) { lab[r] = 0; q[qt++] = r; } }
    }
    // cut thin bridges: opening on the fg map, choose the main component there, then give back fg pixels within reach
    const mo = (src, r, dil) => { const t = new Uint8Array(src.length), o = new Uint8Array(src.length);
      for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) { let v = dil ? 0 : 1; for (let k = -r; k <= r; k++) { const xx = x + k, s = xx < 0 || xx >= bw ? 0 : src[y * bw + xx]; if (dil ? s : !s) { v = dil ? 1 : 0; break; } } t[y * bw + x] = v; }
      for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) { let v = dil ? 0 : 1; for (let k = -r; k <= r; k++) { const yy = y + k, s = yy < 0 || yy >= bh ? 0 : t[yy * bw + x]; if (dil ? s : !s) { v = dil ? 1 : 0; break; } } o[y * bw + x] = v; }
      return o; };
    const rb = Math.max(2, Math.round(Math.max(w, h) / 350)), full = lab.slice();
    lab.set(mo(mo(full, rb, false), rb, true));
    // connected components of the opened fg map
    const comp = new Int32Array(bw * bh), st = [], info = [null]; let id = 0;
    for (let i = 0; i < bw * bh; i++) {
      if (!lab[i] || comp[i]) continue; id++; let cnt = 0, pk = 0, edge = false, cx = 0, cy = 0; st.push(i); comp[i] = id;
      while (st.length) { const p = st.pop(), x = p % bw, y = (p / bw) | 0; cnt++; cx += x; cy += y; if (opt.pick && opt.pick[(y + y0) * w + x + x0]) pk++;
        if (x + x0 === 0 || y + y0 === 0 || x + x0 === w - 1 || y + y0 === h - 1 || fixed[p - 1] === 2 || fixed[p + 1] === 2 || fixed[p - bw] === 2 || fixed[p + bw] === 2) edge = true;
        for (const q of [x > 0 ? p - 1 : -1, x < bw - 1 ? p + 1 : -1, p - bw, p + bw]) if (q >= 0 && q < bw * bh && lab[q] && !comp[q]) { comp[q] = id; st.push(q); } }
      info.push({ id, cnt, pk, edge, cx: cx / cnt + x0, cy: cy / cnt + y0 });
    }
    let keep;
    if (opt.all) keep = info.slice(1).filter(c => c.cnt >= (opt.minPx || 50) && c.cnt < 0.4 * n);
    else { let b = null; const sc = c => opt.pick ? c.pk * 1e7 + c.cnt : c.cnt; for (const c of info.slice(1)) if (!b || sc(c) > sc(b)) b = c; keep = b ? [b] : []; }
    if (!keep.length) return opt.all ? [] : null;
    // give back fg pixels (removed by the opening) within 2*rb steps of a kept component
    const own = new Int32Array(bw * bh), dist = new Uint8Array(bw * bh), kq = [], ks = new Set(keep.map(c => c.id));
    for (let i = 0; i < bw * bh; i++) if (ks.has(comp[i])) { own[i] = comp[i]; kq.push(i); }
    for (let qh = 0; qh < kq.length; qh++) {
      const p = kq[qh], x = p % bw; if (dist[p] >= 2 * rb) continue;
      for (const r of [x > 0 ? p - 1 : -1, x < bw - 1 ? p + 1 : -1, p >= bw ? p - bw : -1, p + bw < bw * bh ? p + bw : -1])
        if (r >= 0 && full[r] && !own[r]) { own[r] = own[p]; dist[r] = dist[p] + 1; kq.push(r); }
    }
    const masks = keep.map(k => {
      const m = new Uint8Array(n);
      for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) if (own[y * bw + x] === k.id) m[(y + y0) * w + x + x0] = 1;
      const o = clean(m, w, h, Math.max(2, Math.round(Math.max(w, h) / 400)), wallPocket(P, opt)); o.vis = vis; o.edge = k.edge; o.cx = k.cx; o.cy = k.cy; return o;
    });
    return opt.all ? masks : masks[0];
  }
  // Euclidean-ish (chamfer 1, √2) distance, inside a crop, from every pixel to the nearest pixel where src differs from its own value
  function chamfer(src, cw, ch) {
    const D = new Float32Array(cw * ch), R2 = Math.SQRT2;
    for (let i = 0; i < D.length; i++) D[i] = 1e9;
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) { const i = y * cw + x, v = src[i];
      if ((x > 0 && src[i - 1] !== v) || (x < cw - 1 && src[i + 1] !== v) || (y > 0 && src[i - cw] !== v) || (y < ch - 1 && src[i + cw] !== v)) D[i] = 0.5; }
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) { const i = y * cw + x; let d = D[i];
      if (x > 0) d = Math.min(d, D[i - 1] + 1); if (y > 0) { d = Math.min(d, D[i - cw] + 1); if (x > 0) d = Math.min(d, D[i - cw - 1] + R2); if (x < cw - 1) d = Math.min(d, D[i - cw + 1] + R2); } D[i] = d; }
    for (let y = ch - 1; y >= 0; y--) for (let x = cw - 1; x >= 0; x--) { const i = y * cw + x; let d = D[i];
      if (x < cw - 1) d = Math.min(d, D[i + 1] + 1); if (y < ch - 1) { d = Math.min(d, D[i + cw] + 1); if (x < cw - 1) d = Math.min(d, D[i + cw + 1] + R2); if (x > 0) d = Math.min(d, D[i + cw - 1] + R2); } D[i] = d; }
    return D;
  }
  // a hand-drawn outline -> the hold it most likely means. d = how far (photo px) the true edge may lie from the line, either way.
  // Outside the outline grown by d is certain wall; the hold is the segmented piece overlapping the outline shrunk by d.
  // Pixels of other holds (taken) stay theirs unless they lie inside the shrunk outline. Falls back to the drawn outline when no edge is found.
  function outlineSeg(P, poly, d, opt, taken) {
    const { w, h } = P, n = w * h, drawn = polyMask(poly, w, h), bb = bbox(drawn, w, h); if (!bb) return null;
    let area = 0; for (let y = bb.y0; y <= bb.y1; y++) for (let x = bb.x0; x <= bb.x1; x++) area += drawn[y * w + x];
    d = Math.max(2, Math.min(d, 0.45 * Math.sqrt(area / Math.PI)));
    const pad = Math.ceil(d) + 4, X0 = Math.max(0, bb.x0 - pad), Y0 = Math.max(0, bb.y0 - pad), X1 = Math.min(w - 1, bb.x1 + pad), Y1 = Math.min(h - 1, bb.y1 + pad), cw = X1 - X0 + 1, ch = Y1 - Y0 + 1;
    const crop = new Uint8Array(cw * ch); for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) crop[y * cw + x] = drawn[(y + Y0) * w + x + X0];
    const D = chamfer(crop, cw, ch), within = new Uint8Array(n), inner = new Uint8Array(n);
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) { const i = y * cw + x, p = (y + Y0) * w + x + X0;
      if (crop[i] || D[i] <= d) within[p] = 1; if (crop[i] && D[i] > d) inner[p] = 1; }
    let innerN = 0; for (let i = 0; i < n; i++) innerN += inner[i];
    const res = { drawn, within, inner, d, snapped: false, why: '' };
    const m = boxSeg(P, [X0, Y0, X1, Y1], { ...opt, noBand: true, within, guard: innerN ? inner : null, pick: innerN ? inner : drawn });
    if (!m) { res.mask = drawn; res.why = 'nothing'; return res; }
    let a = 0, ov = 0, bd = 0, bout = 0, bin = 0;
    for (let y = Y0; y <= Y1; y++) for (let x = X0; x <= X1; x++) { const p = y * w + x;
      if (!within[p] || (taken && taken[p] && !inner[p])) m[p] = 0; }
    for (let y = Y0; y <= Y1; y++) for (let x = X0; x <= X1; x++) { const p = y * w + x; if (!m[p]) continue; a++; if (drawn[p]) ov++;
      const nb = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1];
      if (nb.some(q => q < 0 || !m[q])) { bd++; if (nb.some(q => q >= 0 && !within[q])) bout++; else if (innerN && inner[p] && nb.some(q => q >= 0 && !inner[q] && !m[q])) bin++; } }
    const iou = ov / (a + area - ov);
    // no edge found: the fitted border runs along the limits (grown outline, or the protected inside) instead of image edges
    if (a < 0.2 * area) res.why = 'small';
    else if (bout + bin > 0.5 * bd) res.why = 'noedge';
    if (res.why) { res.mask = drawn; return res; }
    res.mask = m; res.snapped = true; res.iou = iou; return res;
  }
  // whole photo: wall model from visible grid holes only, every remaining region is a hold
  function autoSeg(P, opt) { return boxSeg(P, [0, 0, P.w - 1, P.h - 1], { ...opt, noBand: true, all: true }); }
  function blur(a, w, h, r) {
    const t = new Float32Array(a.length), o = new Float32Array(a.length);
    for (let y = 0; y < h; y++) { let s = 0, c = 0; const row = y * w;
      for (let x = -r; x < w; x++) { if (x + r < w) { s += a[row + x + r]; c++; } if (x - r - 1 >= 0) { s -= a[row + x - r - 1]; c--; } if (x >= 0) t[row + x] = s / c; } }
    for (let x = 0; x < w; x++) { let s = 0, c = 0;
      for (let y = -r; y < h; y++) { if (y + r < h) { s += t[(y + r) * w + x]; c++; } if (y - r - 1 >= 0) { s -= t[(y - r - 1) * w + x]; c--; } if (y >= 0) o[y * w + x] = s / c; } }
    return o;
  }
  function bbox(m, w, h) {
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (m[y * w + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    return x1 < 0 ? null : { x0, y0, x1, y1 };
  }
  function clean(m, w, h, r, keepHole) { // closing + hole filling, inside padded bbox; keepHole(pixels) may veto filling a hole
    const bb = bbox(m, w, h); if (!bb) return m;
    const X0 = Math.max(0, bb.x0 - r - 1), Y0 = Math.max(0, bb.y0 - r - 1), X1 = Math.min(w - 1, bb.x1 + r + 1), Y1 = Math.min(h - 1, bb.y1 + r + 1);
    const morph = (src, dil) => {
      const t = new Uint8Array(src), o = new Uint8Array(src);
      for (let y = Y0; y <= Y1; y++) for (let x = X0; x <= X1; x++) { let v = dil ? 0 : 1; for (let k = -r; k <= r; k++) { const xx = x + k; const s = xx < 0 || xx >= w ? 0 : src[y * w + xx]; if (dil ? s : !s) { v = dil ? 1 : 0; break; } } t[y * w + x] = v; }
      for (let y = Y0; y <= Y1; y++) for (let x = X0; x <= X1; x++) { let v = dil ? 0 : 1; for (let k = -r; k <= r; k++) { const yy = y + k; const s = yy < 0 || yy >= h ? 0 : t[yy * w + x]; if (dil ? s : !s) { v = dil ? 1 : 0; break; } } o[y * w + x] = v; }
      return o;
    };
    let o = morph(morph(m, true), false);
    // fill holes: flood outside from bbox border
    const out = new Uint8Array(w * h), st = []; const push = (x, y) => { const p = y * w + x; if (!o[p] && !out[p]) { out[p] = 1; st.push(p); } };
    for (let x = X0; x <= X1; x++) { push(x, Y0); push(x, Y1); } for (let y = Y0; y <= Y1; y++) { push(X0, y); push(X1, y); }
    while (st.length) { const p = st.pop(), x = p % w, y = (p / w) | 0; if (x > X0) push(x - 1, y); if (x < X1) push(x + 1, y); if (y > Y0) push(x, y - 1); if (y < Y1) push(x, y + 1); }
    for (let y = Y0; y <= Y1; y++) for (let x = X0; x <= X1; x++) {
      const p = y * w + x; if (out[p] || o[p]) continue;
      // an enclosed hole: collect it, then fill unless vetoed
      const hole = [p]; out[p] = 2; for (let k = 0; k < hole.length; k++) { const q = hole[k], qx = q % w, qy = (q / w) | 0;
        for (const [nx, ny] of [[qx - 1, qy], [qx + 1, qy], [qx, qy - 1], [qx, qy + 1]]) { if (nx < X0 || nx > X1 || ny < Y0 || ny > Y1) continue; const s = ny * w + nx; if (!o[s] && !out[s]) { out[s] = 2; hole.push(s); } } }
      if (!(keepHole && keepHole(hole))) for (const q of hole) o[q] = 1;
    }
    return o;
  }
  function polyMask(poly, w, h) {
    const m = new Uint8Array(w * h);
    const ys = poly.map(p => p[1]); const y0 = Math.max(0, Math.floor(Math.min(...ys))), y1 = Math.min(h - 1, Math.ceil(Math.max(...ys)));
    for (let y = y0; y <= y1; y++) {
      const yc = y + 0.5, xs = [];
      for (let i = 0; i < poly.length; i++) { const [ax, ay] = poly[i], [bx, by] = poly[(i + 1) % poly.length]; if ((ay <= yc) !== (by <= yc)) xs.push(ax + (yc - ay) / (by - ay) * (bx - ax)); }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) for (let x = Math.max(0, Math.ceil(xs[k] - 0.5)); x <= Math.min(w - 1, Math.floor(xs[k + 1] - 0.5)); x++) m[y * w + x] = 1;
    }
    return m;
  }
  function boundaryPts(m, w, h) {
    const pts = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const p = y * w + x; if (!m[p]) continue;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1 || !m[p - 1] || !m[p + 1] || !m[p - w] || !m[p + w]) pts.push([x, y], [x + 1, y], [x, y + 1], [x + 1, y + 1]);
    }
    return pts;
  }

  // ---------- geometry ----------
  function hull(P) {
    const p = P.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]); if (p.length < 3) return p;
    const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [], up = [];
    for (const q of p) { while (lo.length > 1 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
    for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length > 1 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
    return lo.slice(0, -1).concat(up.slice(0, -1));
  }
  function minRect(P) { // rotating calipers over hull edges
    const H = hull(P); let best = null;
    for (let i = 0; i < H.length; i++) {
      const a = H[i], b = H[(i + 1) % H.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (!L) continue;
      const u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], v = [-u[1], u[0]];
      let s0 = 1e18, s1 = -1e18, t0 = 1e18, t1 = -1e18;
      for (const q of H) { const s = q[0] * u[0] + q[1] * u[1], t = q[0] * v[0] + q[1] * v[1]; if (s < s0) s0 = s; if (s > s1) s1 = s; if (t < t0) t0 = t; if (t > t1) t1 = t; }
      const area = (s1 - s0) * (t1 - t0);
      if (!best || area < best.area) best = { area, u, v, s0, s1, t0, t1 };
    }
    const { u, v, s0, s1, t0, t1 } = best, pt = (s, t) => [s * u[0] + t * v[0], s * u[1] + t * v[1]];
    const corners = [pt(s0, t0), pt(s1, t0), pt(s1, t1), pt(s0, t1)];
    let len = s1 - s0, wid = t1 - t0, dir = u; if (wid > len) { [len, wid] = [wid, len]; dir = v; }
    let ang = Math.atan2(dir[1], dir[0]) * 180 / Math.PI; ang = ((ang % 180) + 180) % 180; if (ang > 90) ang -= 180;
    let ha = 0; for (let i = 0; i < H.length; i++) { const a = H[i], b = H[(i + 1) % H.length]; ha += a[0] * b[1] - b[0] * a[1]; }
    return { corners, length: len, width: wid, angle: ang, center: pt((s0 + s1) / 2, (t0 + t1) / 2), hullArea: Math.abs(ha) / 2, hull: H };
  }

  // length = diameter of the point set (segment AB); width = longest chord CD perpendicular to AB,
  // C and D in the set. Points are slotted into slices of thickness `bin` perpendicular to AB.
  function lengthWidth(P, bin) {
    const H = hull(P); let L = -1, A = null, B = null;
    for (let i = 0; i < H.length; i++) for (let j = i + 1; j < H.length; j++) { const d = (H[i][0] - H[j][0]) ** 2 + (H[i][1] - H[j][1]) ** 2; if (d > L) { L = d; A = H[i]; B = H[j]; } }
    if (!A) return null; L = Math.sqrt(L);
    const u = [(B[0] - A[0]) / L, (B[1] - A[1]) / L], v = [-u[1], u[0]], sl = new Map();
    for (const p of P) {
      const s = (p[0] - A[0]) * u[0] + (p[1] - A[1]) * u[1], t = (p[0] - A[0]) * v[0] + (p[1] - A[1]) * v[1], k = Math.round(s / bin);
      const e = sl.get(k); if (!e) sl.set(k, [t, t, p, p]); else { if (t < e[0]) { e[0] = t; e[2] = p; } if (t > e[1]) { e[1] = t; e[3] = p; } }
    }
    let W = -1, C = null, D = null; for (const e of sl.values()) if (e[1] - e[0] > W) { W = e[1] - e[0]; C = e[2]; D = e[3]; }
    let ang = Math.atan2(u[1], u[0]) * 180 / Math.PI; ang = ((ang % 180) + 180) % 180; if (ang > 90) ang -= 180;
    let ha = 0; for (let i = 0; i < H.length; i++) { const a = H[i], b = H[(i + 1) % H.length]; ha += a[0] * b[1] - b[0] * a[1]; }
    return { A, B, C, D, length: L, width: W, angle: ang, mid: [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2], hullArea: Math.abs(ha) / 2, hull: H };
  }


  // ---------- colour split of one region into differently coloured holds ----------
  // shading-invariant chromaticity (r, g) = R/(R+G+B), G/(R+G+B), small offset to calm near-black pixels
  function hueF(P) {
    if (P.hf) return P.hf;
    const d = P.rgba, n = P.w * P.h, a = new Float32Array(n), b = new Float32Array(n);
    for (let i = 0; i < n; i++) { const r = d[4 * i] + 10, g = d[4 * i + 1] + 10, bl = d[4 * i + 2] + 10, s = r + g + bl; a[i] = r / s; b[i] = g / s; }
    return (P.hf = [blur(a, P.w, P.h, 1), blur(b, P.w, P.h, 1)]);
  }
  function wallRef(P, holes) {
    const [a, b] = hueF(P), A = [], B = [], G = [];
    for (const hl of holes) for (let k = 0; k < 16; k++) {
      const x = Math.round(hl.x + 2.4 * hl.r * Math.cos(k * Math.PI / 8)), y = Math.round(hl.y + 2.4 * hl.r * Math.sin(k * Math.PI / 8));
      if (x >= 0 && y >= 0 && x < P.w && y < P.h) { const p = y * P.w + x; A.push(a[p]); B.push(b[p]); G.push(P.gray[p]); }
    }
    return { a: median(A), b: median(B), g: median(G) };
  }
  // split one region into several holds: (1) by hue angle between saturated colours, (2) at narrow necks
  function wallPocket(P, opt) {
    const W = opt.wallRef; if (!W) return null; const [ha, hb] = hueF(P), minN = (opt.minPx || 50) / 2;
    return px => { if (px.length < minN) return false; let a = 0, b = 0, g = 0; for (const p of px) { a += ha[p]; b += hb[p]; g += P.gray[p]; } const n = px.length;
      return Math.hypot(a / n - W.a, b / n - W.b) < 0.035 && g / n > 0.65 * W.g; };
  }
  function splitByColour(P, mask, opt = {}) {
    const { w, h } = P, [ha, hb] = hueF(P), minPx = opt.minPx || 50;
    const parts = hueSplit(P, mask, opt), out = [];
    for (const m of parts) for (const m2 of coreSplit(P, m, opt)) out.push(...neckSplit(P, m2, opt));
    if (out.length > 1 && opt.wallRef) { const [ha, hb] = hueF(P), W = opt.wallRef;
      const wallish = m => { let a = 0, b = 0, g = 0, n = 0; for (const p of regionIdx(m, w, h)) { a += ha[p]; b += hb[p]; g += P.gray[p]; n++; } if (!n) return false; a /= n; b /= n; g /= n; const sat = Math.hypot(a - 1 / 3, b - 1 / 3, (1 - a - b) - 1 / 3);
        return (Math.hypot(a - W.a, b - W.b) < 0.03 && g > 0.4 * W.g) || (sat < 0.05 && Math.hypot(a - W.a, b - W.b) < 0.05 && g > 0.3 * W.g); };
      const keep = out.filter(m => !wallish(m)); if (keep.length) { out.length = 0; out.push(...keep); } }
    return out.map(m => { const bb = bbox(m, w, h); let n = 0, cx = 0, cy = 0; for (let y = bb.y0; y <= bb.y1; y++) for (let x = bb.x0; x <= bb.x1; x++) if (m[y * w + x]) { n++; cx += x; cy += y; }
      const mg = Math.max(3, Math.round(Math.max(w, h) / 300)); m.edge = bb.x0 <= mg || bb.y0 <= mg || bb.x1 >= w - 1 - mg || bb.y1 >= h - 1 - mg;
      if (!m.edge && opt.region) { outer: for (let y = bb.y0; y <= bb.y1; y++) for (let x = bb.x0; x <= bb.x1; x++) { const p = y * w + x; if (!m[p]) continue;
        for (let dy = -mg; dy <= mg; dy += mg) for (let dx = -mg; dx <= mg; dx += mg) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < w && yy < h && !opt.region[yy * w + xx]) { m.edge = true; break outer; } } } } m.cx = cx / n; m.cy = cy / n; m.n = n; return m; }).filter(m => m.n >= minPx);
  }
  // pieces of one object share a long boundary; two touching holds share a short one
  function contactFracs(parts, w, h) {
    const owner = new Int16Array(w * h).fill(-1); parts.forEach((m, i) => { for (let p = 0; p < m.length; p++) if (m[p]) owner[p] = i; });
    return parts.map((m, i) => { let per = 0, shared = 0; for (let p = 0; p < m.length; p++) { if (!m[p]) continue; const x = p % w; let bd = false, sh = false;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) { if (q < 0 || q >= w * h || owner[q] !== i) { bd = true; if (q >= 0 && q < w * h && owner[q] >= 0) sh = true; } }
      if (bd) { per++; if (sh) shared++; } } return per ? shared / per : 1; });
  }
  function shortContacts(parts, w, h, maxFrac = 0.25) {
    const owner = new Int16Array(w * h).fill(-1); parts.forEach((m, i) => { for (let p = 0; p < m.length; p++) if (m[p]) owner[p] = i; });
    return parts.every((m, i) => { let per = 0, shared = 0; for (let p = 0; p < m.length; p++) { if (!m[p]) continue; const x = p % w; let bd = false, sh = false;
        for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) { if (q < 0 || q >= w * h || owner[q] !== i) { bd = true; if (q >= 0 && q < w * h && owner[q] >= 0) sh = true; } }
        if (bd) { per++; if (sh) shared++; } } return per && shared / per < maxFrac; });
  }
  function coversNode(m, nodes, w, h) { if (!nodes) return true; for (const [x, y] of nodes) { const xi = Math.round(x), yi = Math.round(y);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = xi + dx, yy = yi + dy; if (xx >= 0 && yy >= 0 && xx < w && yy < h && m[yy * w + xx]) return true; } } return false; }
  function hueAngle(P, m, idx) { const [ha, hb] = hueF(P); let a = 0, b = 0, n = 0; for (const p of idx) if (m[p]) { a += ha[p]; b += hb[p]; n++; } a /= n; b /= n;
    const dr = a - 1 / 3, dg = b - 1 / 3, db = (1 - a - b) - 1 / 3; return Math.atan2((dg - db) * Math.sqrt(3) / 2, dr - (dg + db) / 2); }
  function regionIdx(mask, w, h) { const bb = bbox(mask, w, h), idx = []; if (bb) for (let y = bb.y0; y <= bb.y1; y++) for (let x = bb.x0; x <= bb.x1; x++) if (mask[y * w + x]) idx.push(y * w + x); return idx; }
  // grow seed labels (Map pixel->id) over the region, at most `maxD` steps (Infinity = whole region)
  function growParts(mask, w, h, own, ids, maxD = Infinity) {
    const q = [...own.keys()], d = new Map(q.map(p => [p, 0]));
    for (let k = 0; k < q.length; k++) { const p = q[k], x = p % w; if (d.get(p) >= maxD) continue;
      for (const r of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) if (r >= 0 && r < w * h && mask[r] && !own.has(r)) { own.set(r, own.get(p)); d.set(r, d.get(p) + 1); q.push(r); } }
    return ids.map(id => { const m = new Uint8Array(w * h); for (const [p, o] of own) if (o === id) m[p] = 1; return m; });
  }
  function components(sel, idx, w) { // sel: Set of pixels; returns [{px:[...]}] 4-connected
    const seen = new Set(), out = [];
    for (const p of idx) { if (!sel.has(p) || seen.has(p)) continue; const px = [p], st = [p]; seen.add(p);
      while (st.length) { const q = st.pop(), x = q % w; for (const r of [x > 0 ? q - 1 : -1, x < w - 1 ? q + 1 : -1, q - w, q + w]) if (r >= 0 && sel.has(r) && !seen.has(r)) { seen.add(r); px.push(r); st.push(r); } }
      out.push(px); }
    return out;
  }
  function hueSplit(P, mask, opt) {
    const { w, h } = P, [ha, hb] = hueF(P), idx = regionIdx(mask, w, h), minPx = opt.minPx || 50;
    if (idx.length < 2 * minPx) return [mask];
    const st = Math.max(1, Math.floor(idx.length / 4000)), smp = idx.filter((_, k) => k % st === 0);
    let C = [0, 1, 2, 3, 4].map(k => { const p = smp[Math.floor((k + 0.5) / 5 * smp.length)]; return [ha[p], hb[p]]; });
    const near = p => { let bi = 0, bd = 1e9; C.forEach((c, k) => { const d = (ha[p] - c[0]) ** 2 + (hb[p] - c[1]) ** 2; if (d < bd) { bd = d; bi = k; } }); return bi; };
    for (let it = 0; it < 8; it++) { const acc = C.map(() => [0, 0, 0]); for (const p of smp) { const k = near(p); acc[k][0] += ha[p]; acc[k][1] += hb[p]; acc[k][2]++; } C = acc.filter(a => a[2]).map(a => [a[0] / a[2], a[1] / a[2]]); }
    // saturated clusters grouped by hue angle
    const satMin = opt.satMin ?? 0.1, angSep = (opt.hueSep ?? 50) * Math.PI / 180;
    const info = C.map(c => { const dr = c[0] - 1 / 3, dg = c[1] - 1 / 3, db = (1 - c[0] - c[1]) - 1 / 3; const x = dr - (dg + db) / 2, y = (dg - db) * Math.sqrt(3) / 2; return { sat: Math.hypot(dr, dg, db), ang: Math.atan2(y, x) }; });
    const group = C.map(() => -1); let ng = 0;
    info.forEach((f, k) => { if (f.sat < satMin) return; for (let j = 0; j < k; j++) if (group[j] >= 0) { let d = Math.abs(f.ang - info[j].ang); d = Math.min(d, 2 * Math.PI - d); if (d < angSep) { group[k] = group[j]; return; } } group[k] = ng++; });
    let neutralGroup = -1;
    if (ng === 1) { const cnt = C.map(() => 0); for (const p of smp) cnt[near(p)]++; const nIdx = info.map((f, k) => (f.sat < satMin ? k : -1)).filter(k => k >= 0), mass = nIdx.reduce((s, k) => s + cnt[k], 0) / smp.length;
      if (mass > 0.2) { neutralGroup = ng++; for (const k of nIdx) group[k] = neutralGroup; } }
    if (ng < 2) return [mask];
    const minSeed = Math.max(minPx, 0.04 * idx.length), own = new Map(), ids = [];
    for (let g = 0; g < ng; g++) {
      let sel = new Set(idx.filter(p => group[near(p)] === g));
      if (g === neutralGroup) { // neutral seeds stay clear of coloured pixels, so a coloured hold's dark rim is not taken as a separate neutral hold
        const col = idx.filter(p => group[near(p)] >= 0 && group[near(p)] !== neutralGroup), dist = new Map(col.map(p => [p, 0])), q = col.slice();
        for (let k = 0; k < q.length; k++) { const p = q[k], d = dist.get(p); if (d >= 4) continue; for (const r of [p - 1, p + 1, p - w, p + w]) if (mask[r] && !dist.has(r)) { dist.set(r, d + 1); q.push(r); } }
        sel = new Set([...sel].filter(p => !dist.has(p))); }
      for (const px of components(sel, idx, w)) { const big = px.length >= minSeed, nodeSeed = opt.nodes && px.length >= 0.5 * minPx && coversNode(new Set(px).has.bind(new Set(px)) && (() => { const m = new Uint8Array(w * h); for (const p of px) m[p] = 1; return m; })(), opt.nodes, w, h);
        if (big || nodeSeed) { const id = ids.length; ids.push(id); for (const p of px) own.set(p, id); } }
    }
    if (ids.length < 2) return [mask];
    let parts = growParts(mask, w, h, own, ids).map(m => clean(m, w, h, 2, wallPocket(P, opt))).map(m => { for (let k = 0; k < m.length; k++) if (m[k] && !mask[k]) m[k] = 0; return m; });
    if (neutralGroup >= 0) { // colour against neutral: accept only two substantial pieces touching along a short boundary
      // fold the most-contacted piece (a dark rim, a shading band) into the largest piece until every piece touches the others only briefly
      while (parts.length >= 2) { const fr = contactFracs(parts, w, h), worst = fr.indexOf(Math.max(...fr)); if (fr[worst] < 0.25) break;
        const sizes = parts.map(m => idx.reduce((s, p) => s + m[p], 0)), big = sizes.indexOf(Math.max(...sizes)); if (worst === big) return [mask];
        for (const p of idx) if (parts[worst][p]) parts[big][p] = 1; parts.splice(worst, 1); }
      const sizes = parts.map(m => idx.reduce((s, p) => s + m[p], 0));
      return parts.length >= 2 && sizes.every(s => s >= Math.max(minPx, 0.03 * idx.length)) ? parts : [mask]; }
    if (opt.nodes) { // pieces without a bolt node merge back into the largest bolted piece, unless their colour is a clear hue jump (>= 90 deg)
      const ok = parts.map(m => coversNode(m, opt.nodes, w, h)); if (!ok.some(Boolean)) return [mask];
      const sizes = parts.map(m => idx.reduce((s, p) => s + m[p], 0)), main = parts.reduce((b, m, i) => (ok[i] && (b < 0 || sizes[i] > sizes[b]) ? i : b), -1), mainHue = hueAngle(P, parts[main], idx);
      const keep = []; parts.forEach((m, i) => { if (ok[i]) return keep.push(m); let d = Math.abs(hueAngle(P, m, idx) - mainHue); d = Math.min(d, 2 * Math.PI - d);
        if (d >= Math.PI / 2) keep.push(m); else { const M = parts[main]; for (const p of idx) if (m[p]) M[p] = 1; } });
      parts = keep; if (parts.length < 2) return [mask]; }
    return parts;
  }
  // strongly coloured cores separated by duller pixels (a tinted shadow between two holds) => separate holds
  function coreSplit(P, mask, opt) {
    const { w, h } = P, [ha, hb] = hueF(P), idx = regionIdx(mask, w, h), minPx = opt.minPx || 50, sc = Math.max(w, h) / 1400;
    if (idx.length < 2 * minPx) return [mask];
    const sat = p => { const dr = ha[p] - 1 / 3, dg = hb[p] - 1 / 3; return Math.hypot(dr, dg, -dr - dg); };
    const sel = new Set(idx.filter(p => sat(p) > (opt.coreSat ?? 0.2)));
    const big = components(sel, idx, w).filter(px => px.length >= Math.max(minPx * 0.5, 0.03 * idx.length));
    if (big.length < 2) return [mask];
    const own = new Map(), ids = big.map((px, i) => { for (const p of px) own.set(p, i); return i; });
    const parts = growParts(mask, w, h, own, ids, Math.round(6 * sc)).map(m => clean(m, w, h, 2, wallPocket(P, opt)));
    const kept = parts.filter(m => { let n = 0; for (const p of idx) if (m[p]) n++; return n >= minPx; });
    return kept.length >= 2 && kept.every(m => coversNode(m, opt.nodes, w, h)) && shortContacts(kept, w, h) ? kept : [mask];
  }
  function neckSplit(P, mask, opt) {
    const { w, h } = P, idx = regionIdx(mask, w, h), minPx = opt.minPx || 50, sc = Math.max(w, h) / 1400;
    if (idx.length < 2 * minPx) return [mask];
    const bb = bbox(mask, w, h), bw = bb.x1 - bb.x0 + 1, bh = bb.y1 - bb.y0 + 1, loc = new Uint8Array(bw * bh);
    for (const p of idx) loc[((p / w | 0) - bb.y0) * bw + (p % w) - bb.x0] = 1;
    const mo = (src, r, dil) => { const t = new Uint8Array(src.length), o = new Uint8Array(src.length);
      for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) { let v = dil ? 0 : 1; for (let k = -r; k <= r; k++) { const xx = x + k, s = xx < 0 || xx >= bw ? 0 : src[y * bw + xx]; if (dil ? s : !s) { v = dil ? 1 : 0; break; } } t[y * bw + x] = v; }
      for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) { let v = dil ? 0 : 1; for (let k = -r; k <= r; k++) { const yy = y + k, s = yy < 0 || yy >= bh ? 0 : t[yy * bw + x]; if (dil ? s : !s) { v = dil ? 1 : 0; break; } } o[y * bw + x] = v; }
      return o; };
    for (const r0 of opt.neckRadii || [4, 6, 8, 10]) {
      const r = Math.max(2, Math.round(r0 * sc)), er = mo(loc, r, false), sel = new Set();
      for (let i = 0; i < er.length; i++) if (er[i]) sel.add((i / bw | 0) * w + bb.y0 * w + (i % bw) + bb.x0);
      const big = components(sel, [...sel], w).filter(px => px.length >= Math.max(minPx * 0.3, (opt.neckMin ?? 0.03) * idx.length));
      if (big.length < 2) continue;
      // big pieces of the eroded region become seeds; give each the pixels it reaches within r+3 steps
      const own = new Map(), ids = big.map((px, i) => { for (const p of px) own.set(p, i); return i; });
      const parts = growParts(mask, w, h, own, ids, r + 3).map(m => clean(m, w, h, 2, wallPocket(P, opt))).filter(m => { let n = 0; for (const p of idx) if (m[p]) n++; return n >= minPx; });
      if (parts.length >= 2 && parts.every(m => coversNode(m, opt.nodes, w, h)) && shortContacts(parts, w, h)) return parts;
    }
    return [mask];
  }
  // per-plane segmentation context, and whole-photo detection over all planes
  function preparePlane(P, pl, step) {
    const uh = pl.inliers, G = pl.G;
    pl.hr = median(uh.map(h => h.r)); pl.wallF = wallFeat(P, uh); pl.wallRef = wallRef(P, uh);
    { const [f1, f2] = feats(P), A = [], B = [];
      for (const hl of uh) { const a = [], b = []; for (let k = 0; k < 16; k++) { const x = Math.round(hl.x + 2.4 * hl.r * Math.cos(k * Math.PI / 8)), y = Math.round(hl.y + 2.4 * hl.r * Math.sin(k * Math.PI / 8)); if (x >= 0 && y >= 0 && x < P.w && y < P.h) { a.push(f1[y * P.w + x]); b.push(f2[y * P.w + x]); } } A.push(median(a)); B.push(median(b)); }
      const mad = v => { const m = median(v); return 1.4826 * median(v.map(x => Math.abs(x - m))); };
      pl.spread = Math.max(mad(A), mad(B)); pl.chromaScale = Math.min(0.2, Math.max(0.05, 3 * pl.spread)); }
    pl.sdir = shadowDir(P, G, step, pl.hr, pl.wallF, pl.wallRef.g); pl.nodes = planeNodes(pl, P.w, P.h, step);
    pl.org = [G.ext.x0, G.ext.y0]; return pl;
  }
  function segOptFor(pl, step, tol) { return { G: pl.G, step, holeR: pl.hr, wallF: pl.wallF, shadowDir: pl.sdir, tol, wallRef: pl.wallRef, region: pl.region, nodes: pl.nodes, chromaScale: pl.chromaScale, minPx: Math.round((2.5 / pl.G.cmPx) ** 2) }; }
  function isStrip(r) { return r.length > 15 && r.width < 4.5 && r.length / r.width > 5; }
  // not a hold: longer than any hold, a thin strip, or an elongated piece lying along a plane/photo boundary (panel trims)
  function isSurface(r, edge) { return r.length > 130 || isStrip(r) || (edge && r.width < 10 && r.length / r.width > 5); }
  function detectAll(P, planes, opt = {}) {
    const step = opt.step || 20, out = [];
    planes.forEach((pl, i) => {
      const o = segOptFor(pl, step, opt.tol ?? 0.9); o.tolOut = opt.tolOut;
      let ms = autoSeg(P, o); if (opt.split !== false) ms = ms.flatMap(m => splitByColour(P, m, o));
      // drop wall seen through another hold: a wall-coloured, unsaturated region lying inside another region once that region's gaps are filled
      const [ha, hb] = hueF(P), W = pl.wallRef, filled = new Map();
      ms.forEach((m, k) => { m.__drop = false; const idx = regionIdx(m, P.w, P.h); let a = 0, b = 0, g = 0; for (const p of idx) { a += ha[p]; b += hb[p]; g += P.gray[p]; }
        const n = idx.length; a /= n; b /= n; g /= n; const sat = Math.hypot(a - 1 / 3, b - 1 / 3, (1 - a - b) - 1 / 3);
        if (!(sat < 0.09 && Math.hypot(a - W.a, b - W.b) < 0.08 && g > 0.3 * W.g)) return;
        for (let j = 0; j < ms.length; j++) { if (j === k) continue; if (!filled.has(j)) filled.set(j, clean(ms[j], P.w, P.h, 1)); const F = filled.get(j); let inside = 0; for (const p of idx) if (F[p]) inside++;
          if (inside > 0.9 * n) { m.__drop = true; break; } } });
      for (const m of ms) { if (m.__drop) continue;
        m.plane = i; out.push(m); }
    });
    return out;
  }

  // ---------- Mistigrip calibre template (gabarit de calibrage, 11/2025), dimensions in cm ----------
  // hold placed with its length AB on the axis and its widest end on the base line
  const TPL = { lines: [22.72, 39.72, 54.72, 69.22, 84.72, 99.72, 114.72, 129.36], arcs: [4.0, 7.5, 10.5], boxTop: 13.5, boxHalf: 20, boxCorner: [6.47, 12.95],
    white: 12.25, orange: s => 14.03 + (s - 13.4) * (20.08 - 14.03) / (69.23 - 13.4) };
  function templateSize(pts, A, B) {
    const L = Math.hypot(B[0] - A[0], B[1] - A[1]); if (!L) return null;
    const u = [(B[0] - A[0]) / L, (B[1] - A[1]) / L], st = new Float32Array(pts.length * 2);
    pts.forEach((p, i) => { const dx = p[0] - A[0], dy = p[1] - A[1]; st[2 * i] = dx * u[0] + dy * u[1]; st[2 * i + 1] = Math.abs(-dx * u[1] + dy * u[0]); });
    const evalOrient = flip => {
      let wBase = 0, wTop = 0, zone = 0, inArc = [true, true, true], inBox = true;
      for (let i = 0; i < pts.length; i++) {
        const s = Math.min(L, Math.max(0, flip ? L - st[2 * i] : st[2 * i])), t = st[2 * i + 1];
        if (s < 0.3 * L) wBase = Math.max(wBase, t); if (s > 0.7 * L) wTop = Math.max(wTop, t);
        TPL.arcs.forEach((r, k) => { if (s * s + t * t > r * r) inArc[k] = false; });
        const boxHalf = s <= TPL.boxCorner[0] ? TPL.boxHalf : TPL.boxHalf - (s - TPL.boxCorner[0]) * (TPL.boxHalf - TPL.boxCorner[1]) / (TPL.boxTop - TPL.boxCorner[0]);
        if (s > TPL.boxTop || t > boxHalf) inBox = false;
        if (s > TPL.boxTop) { if (t > TPL.orange(s)) zone = 2; else if (t > TPL.white && zone < 1) zone = 1; }
        else if (t > TPL.boxHalf) zone = 2;
      }
      let cal; const a = inArc.indexOf(true);
      if (a >= 0) cal = a + 1; else if (inBox) cal = 4; else { const k = TPL.lines.findIndex(h => L <= h); cal = k >= 0 ? k + 5 : null; }
      if (cal != null && cal <= 4) zone = 0;
      return { cal, zone, size: cal == null ? null : cal + zone, monster: cal == null, wBase, wTop, base: flip ? 'B' : 'A' };
    };
    const a = evalOrient(false), b = evalOrient(true);
    // rule: widest end at the base; when both ends are about as wide, the placement giving the smaller size
    if (Math.abs(a.wBase - b.wBase) < 0.05 * Math.max(a.wBase, b.wBase, 1e-6)) return (a.size ?? 99) <= (b.size ?? 99) ? a : b;
    return a.wBase > b.wBase ? a : b;
  }

  return { setGuardK, outlineSeg, chamfer, templateSize, fitPlanesAuto, isSurface, isStrip, preparePlane, segOptFor, detectAll, fitPlanes, planeNodes, holeCandidates, selectHoles, splitByColour, wallRef, autoSeg, lengthWidth, wallFeat, visibleHoles, shadowDir, prep, detectHoles, fitGrid, fitH, ap, inv, wand, boxSeg, clean, polyMask, boundaryPts, hull, minRect, bbox, median };
})();
if (typeof module !== 'undefined') module.exports = Core;
