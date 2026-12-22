// Distorsión por la placa de 9 orificios (3×3, paso nominal 40 mm) del corte 5
// del maniquí ACR Medium. Función pura: img = {data, rows, cols, pixelSpacing:[psFila, psColumna]}.
// Convenio: x = columna (derecha), y = fila (abajo). Todo el ajuste se hace en mm.

const PITCH = 40;            // paso nominal, SUPUESTO (confirmar con plano o TC del maniquí)
const NODES = [];
for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) NODES.push({ i, j, key: 'TCB'[j + 1] + 'LCR'[i + 1] });

// Eliminación de Gauss con pivote. Devuelve la inversa.
function invert(A) {
  const n = A.length, M = A.map((r, i) => [...r, ...r.map((_, k) => (k === i ? 1 : 0))]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-14) return null;
    [M[c], M[p]] = [M[p], M[c]];
    const d = M[c][c];
    for (let k = 0; k < 2 * n; k++) M[c][k] /= d;
    for (let r = 0; r < n; r++) if (r !== c) {
      const f = M[r][c];
      if (f) for (let k = 0; k < 2 * n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map(r => r.slice(n));
}

// Centro del maniquí: centroide del recuadro de lo que supera la mitad del percentil 95.
function phantomBox(img) {
  const s = Float32Array.from(img.data).sort();
  const t = 0.5 * s[Math.floor(0.95 * s.length)];
  let x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1;
  for (let y = 0; y < img.rows; y++) {
    let n = 0, a = 1e9, b = -1;
    for (let x = 0; x < img.cols; x++) if (img.data[y * img.cols + x] > t) { n++; if (x < a) a = x; if (x > b) b = x; }
    if (n >= 5) { x0 = Math.min(x0, a); x1 = Math.max(x1, b); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  }
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
}

// Candidatos: máximos locales BRILLANTES de (disco r≤1,5 mm − mediana del anillo 4–7 mm).
function findCandidates(img, c) {
  const [psY, psX] = img.pixelSpacing, half = 55, D = [], O = [];
  const m = Math.ceil(7 / Math.min(psX, psY));
  for (let dy = -m; dy <= m; dy++) for (let dx = -m; dx <= m; dx++) {
    const r = Math.hypot(dx * psX, dy * psY);
    if (r <= 1.5) D.push([dx, dy]);
    if (r >= 4 && r <= 7) O.push([dx, dy]);
  }
  const at = (x, y) => img.data[y * img.cols + x];
  const resp = new Float64Array(img.rows * img.cols);
  const X0 = Math.max(m, Math.round(c.cx - half / psX)), X1 = Math.min(img.cols - 1 - m, Math.round(c.cx + half / psX));
  const Y0 = Math.max(m, Math.round(c.cy - half / psY)), Y1 = Math.min(img.rows - 1 - m, Math.round(c.cy + half / psY));
  const ring = new Float64Array(O.length);
  for (let y = Y0; y <= Y1; y++) for (let x = X0; x <= X1; x++) {
    let s = 0;
    for (const [dx, dy] of D) s += at(x + dx, y + dy);
    for (let k = 0; k < O.length; k++) ring[k] = at(x + O[k][0], y + O[k][1]);
    ring.sort();
    const med = ring[O.length >> 1], hi = ring[Math.floor(0.95 * O.length)];
    const v = s / D.length - med;
    // el anillo debe ser placa oscura homogénea: descarta bordes de la placa
    resp[y * img.cols + x] = hi - med < 0.5 * v ? v : 0;
  }
  const out = [];
  for (let y = Y0 + 1; y < Y1; y++) for (let x = X0 + 1; x < X1; x++) {
    const v = resp[y * img.cols + x];
    if (v <= 0) continue;
    let ok = true;
    for (let b = -1; b <= 1 && ok; b++) for (let a = -1; a <= 1; a++) {
      if (!a && !b) continue;
      const w = resp[(y + b) * img.cols + x + a];
      if (w > v || (w === v && (b < 0 || (b === 0 && a < 0)))) { ok = false; break; }
    }
    if (ok) out.push({ x, y, v });
  }
  out.sort((a, b) => b.v - a.v);
  const sel = [];
  for (const p of out) {
    if (sel.length >= 30) break;
    if (p.v < 0.1 * out[0].v) break;
    if (!sel.some(q => Math.hypot((q.x - p.x) * psX, (q.y - p.y) * psY) < 6)) sel.push(p);
  }
  return sel;
}

// Gaussiana 2D (A, x, y, sx, sy, fondo) por Levenberg-Marquardt en ventana de ±3,5 mm.
// Devuelve centro en píxeles y su incertidumbre típica (residuo del ajuste) en mm.
function fitGaussian(img, px, py, halfMm = 3.5) {
  const [psY, psX] = img.pixelSpacing;
  const hx = Math.round(halfMm / psX), hy = Math.round(halfMm / psY), P = [];
  for (let y = py - hy; y <= py + hy; y++) for (let x = px - hx; x <= px + hx; x++) {
    if (x < 0 || y < 0 || x >= img.cols || y >= img.rows) return null;
    P.push([(x - px) * psX, (y - py) * psY, img.data[y * img.cols + x]]);
  }
  const vals = P.map(p => p[2]).sort((a, b) => a - b);
  let q = [vals.at(-1) - vals[vals.length >> 2], 0, 0, 1, 1, vals[vals.length >> 2]];
  const model = (t, x, y) => t[0] * Math.exp(-0.5 * (((x - t[1]) / t[3]) ** 2 + ((y - t[2]) / t[4]) ** 2)) + t[5];
  const cost = t => P.reduce((s, [x, y, v]) => s + (v - model(t, x, y)) ** 2, 0);
  let lam = 1e-3, c0 = cost(q), cov = null;
  const normal = t => {
    const H = Array.from({ length: 6 }, () => new Array(6).fill(0)), g = new Array(6).fill(0);
    for (const [x, y, v] of P) {
      const ux = (x - t[1]) / t[3], uy = (y - t[2]) / t[4], e = Math.exp(-0.5 * (ux * ux + uy * uy));
      const J = [e, t[0] * e * ux / t[3], t[0] * e * uy / t[4], t[0] * e * ux * ux / t[3], t[0] * e * uy * uy / t[4], 1];
      const r = v - t[0] * e - t[5];
      for (let a = 0; a < 6; a++) { g[a] += J[a] * r; for (let b = 0; b < 6; b++) H[a][b] += J[a] * J[b]; }
    }
    return { H, g };
  };
  for (let it = 0; it < 100; it++) {
    const { H, g } = normal(q);
    const inv = invert(H.map((r, a) => r.map((h, b) => (a === b ? h * (1 + lam) : h))));
    if (!inv) return null;
    const step = inv.map(r => r.reduce((s, h, b) => s + h * g[b], 0));
    const t = q.map((v, a) => v + step[a]);
    const ok = t[3] > 0.2 && t[4] > 0.2 && t[3] < 5 && t[4] < 5;
    const c1 = ok ? cost(t) : Infinity;
    if (c1 < c0) {
      const done = c0 - c1 < 1e-10 * c0;
      q = t; c0 = c1; lam = Math.max(lam / 10, 1e-9);
      if (done) break;
    } else { lam *= 10; if (lam > 1e8) break; }
  }
  const s2 = c0 / (P.length - 6);
  cov = invert(normal(q).H);
  if (!cov) return null;
  return {
    x: px + q[1] / psX, y: py + q[2] / psY, amp: q[0], sx: q[3], sy: q[4], bg: q[5], noise: Math.sqrt(s2),
    u: Math.sqrt(s2 * (cov[1][1] + cov[2][2])),
  };
}

// Ajuste rígido (traslación + rotación, SIN escala) por mínimos cuadrados con todos los nodos.
function rigidFit(nodes, pitch = PITCH) {
  const n = nodes.length;
  const m = nodes.reduce((s, p) => [s[0] + p.X / n, s[1] + p.Y / n, s[2] + p.i / n, s[3] + p.j / n], [0, 0, 0, 0]);
  let a = 0, b = 0;
  for (const p of nodes) {
    const X = p.X - m[0], Y = p.Y - m[1], I = p.i - m[2], J = p.j - m[3];
    a += I * X + J * Y; b += I * Y - J * X;
  }
  const th = Math.atan2(b, a), c = Math.cos(th), s = Math.sin(th);
  const tx = m[0] - pitch * (c * m[2] - s * m[3]), ty = m[1] - pitch * (s * m[2] + c * m[3]);
  const at = (i, j) => [tx + pitch * (c * i - s * j), ty + pitch * (s * i + c * j)];
  return { th, tx, ty, at };
}

// Ajuste afín completo: columnas = vectores de la rejilla; de ahí pasos, ortogonalidad y residuo no lineal.
function affineFit(nodes) {
  const N = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], bx = [0, 0, 0], by = [0, 0, 0];
  for (const p of nodes) {
    const v = [p.i, p.j, 1];
    for (let a = 0; a < 3; a++) { bx[a] += v[a] * p.X; by[a] += v[a] * p.Y; for (let b = 0; b < 3; b++) N[a][b] += v[a] * v[b]; }
  }
  const inv = invert(N); if (!inv) return null;
  const mul = b => inv.map(r => r[0] * b[0] + r[1] * b[1] + r[2] * b[2]);
  const cx = mul(bx), cy = mul(by);
  const pi = Math.hypot(cx[0], cy[0]), pj = Math.hypot(cx[1], cy[1]);
  const res = nodes.map(p => Math.hypot(p.X - cx[0] * p.i - cx[1] * p.j - cx[2], p.Y - cy[0] * p.i - cy[1] * p.j - cy[2]));
  return {
    pitchX: pi, pitchY: pj,
    shearDeg: 90 - Math.acos((cx[0] * cx[1] + cy[0] * cy[1]) / (pi * pj)) * 180 / Math.PI,
    maxNonlinear: Math.max(...res),
  };
}

export function measureAcrMediumPlate(img, { pitchMm = PITCH, limitMm = 1.0, gateMm = 5, maxRotDeg = 15, k = 2 } = {}) {
  const [psY, psX] = img.pixelSpacing;
  const c = phantomBox(img), cand = findCandidates(img, c);
  const fail = message => ({ evaluable: false, message, candidates: cand });
  if (cand.length < 9) return fail(`Solo ${cand.length} orificios candidatos; se necesitan 9.`);
  for (const p of cand) { p.X = p.x * psX; p.Y = p.y * psY; }

  const assign = at => {
    const used = new Set(), out = [];
    for (const nd of NODES) {
      const [x, y] = at(nd.i, nd.j);
      let best = null, d0 = gateMm;
      for (const p of cand) { const d = Math.hypot(p.X - x, p.Y - y); if (d < d0 && !used.has(p)) { d0 = d; best = p; } }
      if (best) { used.add(best); out.push({ ...nd, X: best.X, Y: best.Y, p: best, d: d0 }); }
    }
    return out;
  };
  let hyp = null;
  for (const o of cand) for (let deg = -maxRotDeg; deg <= maxRotDeg; deg++) {
    const C = Math.cos(deg * Math.PI / 180), Sn = Math.sin(deg * Math.PI / 180);
    const a = assign((i, j) => [o.X + pitchMm * (C * i - Sn * j), o.Y + pitchMm * (Sn * i + C * j)]);
    const rms = Math.sqrt(a.reduce((s, p) => s + p.d * p.d, 0) / a.length);
    if (!hyp || a.length > hyp.a.length || (a.length === hyp.a.length && rms < hyp.rms)) hyp = { a, rms };
  }
  if (hyp.a.length < 9) return fail(`Solo ${hyp.a.length}/9 orificios encajan en la rejilla; no evaluable.`);

  const nodes = [];
  for (const a of hyp.a) {
    const g = fitGaussian(img, a.p.x, a.p.y);
    if (!g || g.amp < 5 * g.noise || Math.hypot((g.x - a.p.x) * psX, (g.y - a.p.y) * psY) > 2)
      return fail(`El orificio ${a.key} no admite un ajuste subpíxel fiable.`);
    nodes.push({ i: a.i, j: a.j, key: a.key, ...g, X: g.x * psX, Y: g.y * psY });
  }
  const fit = rigidFit(nodes, pitchMm);
  for (const n of nodes) {
    const [x, y] = fit.at(n.i, n.j);
    n.xIdeal = x / psX; n.yIdeal = y / psY; n.dx = n.X - x; n.dy = n.Y - y; n.d = Math.hypot(n.dx, n.dy);
  }
  const dist = (p, q) => { const f = key => nodes.find(n => n.key === key); return Math.hypot(f(p).X - f(q).X, f(p).Y - f(q).Y); };
  const worst = nodes.reduce((a, b) => (b.d > a.d ? b : a));
  const max = worst.d, rms = Math.sqrt(nodes.reduce((s, n) => s + n.d * n.d, 0) / 9);
  const U = k * worst.u;    // solo la localización; no incluye la tolerancia mecánica de la placa
  const state = max >= limitMm ? 'fuera' : max + U >= limitMm ? 'dudoso' : 'dentro';
  return {
    evaluable: true, state, max, rms, worst: worst.key, U, thetaDeg: fit.th * 180 / Math.PI, center: c, nodes,
    affine: affineFit(nodes), candidates: cand,
    spans: { filas: [dist('TL', 'TR'), dist('CL', 'CR'), dist('BL', 'BR')], columnas: [dist('TL', 'BL'), dist('TC', 'BC'), dist('TR', 'BR')], diagonales: [dist('TL', 'BR'), dist('TR', 'BL')] },
  };
}
