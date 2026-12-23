// Daily intrinsic flood with a near point source: fit the cos^3 dome, divide it
// out and compute NEMA-like integral and differential uniformity.
export const BLOCK = 13
export const UFOV_MM = { width: 532, height: 386 }
export const LIMITS = { iuCfov: 5, iuUfov: 5, duCfov: 3, duUfov: 3 }

export function rebin(data, rows, cols, block = BLOCK) {
  const h = Math.floor(rows / block)
  const w = Math.floor(cols / block)
  const r0 = Math.floor((rows - h * block) / 2)
  const c0 = Math.floor((cols - w * block) / 2)
  const out = new Float64Array(h * w)
  for (let y = 0; y < h * block; y++) {
    for (let x = 0; x < w * block; x++) out[Math.floor(y / block) * w + Math.floor(x / block)] += data[(y + r0) * cols + x + c0]
  }
  return { img: out, h, w }
}

function geometry(h, w, px) {
  const area = (fraction) => {
    const hy = fraction * UFOV_MM.height / 2 / px
    const hx = fraction * UFOV_MM.width / 2 / px
    return Array.from({ length: h * w }, (_, i) => {
      const y = Math.floor(i / w)
      const x = i % w
      const dy = Math.max(0, Math.min(y + 1, h / 2 + hy) - Math.max(y, h / 2 - hy))
      const dx = Math.max(0, Math.min(x + 1, w / 2 + hx) - Math.max(x, w / 2 - hx))
      return dy * dx
    })
  }
  const full = area(1)
  const ufov = full.map((a) => a >= 0.5)
  return { ufov, whole: full.map((a) => a > 0.999999), cfov: area(0.75).map((a, i) => a >= 0.5 && ufov[i]) }
}

function solve(A, b) {
  const n = b.length
  const M = A.map((row, i) => [...row, b[i]])
  for (let k = 0; k < n; k++) {
    let p = k
    for (let i = k + 1; i < n; i++) if (Math.abs(M[i][k]) > Math.abs(M[p][k])) p = i
    ;[M[k], M[p]] = [M[p], M[k]]
    for (let i = k + 1; i < n; i++) {
      const f = M[i][k] / M[k][k]
      for (let j = k; j <= n; j++) M[i][j] -= f * M[k][j]
    }
  }
  const x = new Array(n).fill(0)
  for (let i = n - 1; i >= 0; i--) {
    let s = M[i][n]
    for (let j = i + 1; j < n; j++) s -= M[i][j] * x[j]
    x[i] = s / M[i][i]
  }
  return x
}

const dome = ([i0, x0, y0, d], x, y) => i0 * (1 + ((x - x0) ** 2 + (y - y0) ** 2) / (d * d)) ** -1.5

// Adds the longer path in a 9.5 mm NaI crystal at 140 keV (mu*t about 2.33).
const obliqueDome = (p, x, y) => {
  const cos = (1 + ((x - p[1]) ** 2 + (y - p[2]) ** 2) / (p[3] * p[3])) ** -0.5
  return dome(p, x, y) * (1 - Math.exp(-2.33 / cos)) / (1 - Math.exp(-2.33))
}

// Levenberg-Marquardt with a numeric Jacobian; four parameters only.
function fitDome(points, model = dome, fixedDistance = null) {
  let p = [1.3, 0, 0, fixedDistance ?? 390]
  const free = fixedDistance ? 3 : 4
  const residuals = (q) => points.map(([x, y, v]) => model(q, x, y) - v)
  const cost = (r) => r.reduce((s, v) => s + v * v, 0)
  let r = residuals(p)
  let lambda = 1e-3
  for (let it = 0; it < 100; it++) {
    const J = p.slice(0, free).map((value, k) => {
      const step = k === 0 ? 1e-6 : 1e-3
      const q = [...p]
      q[k] = value + step
      return residuals(q).map((v, i) => (v - r[i]) / step)
    })
    const JtJ = J.map((a, i) => J.map((b, j) => a.reduce((s, v, m) => s + v * b[m], 0) * (i === j ? 1 + lambda : 1)))
    const Jtr = J.map((a) => -a.reduce((s, v, m) => s + v * r[m], 0))
    const delta = solve(JtJ, Jtr)
    const trial = p.map((v, k) => v + (delta[k] ?? 0))
    const tr = residuals(trial)
    if (cost(tr) < cost(r)) {
      const done = cost(r) - cost(tr) < 1e-12 * cost(r)
      p = trial
      r = tr
      lambda /= 10
      if (done) break
    } else {
      lambda *= 10
      if (lambda > 1e8) break
    }
  }
  return p
}

function uniformity(img, h, w, ufov, cfov, cfovMeasured = cfov) {
  let sum = 0
  let count = 0
  cfov.forEach((inside, i) => { if (inside) { sum += img[i]; count++ } })
  const mean = sum / count
  const off = img.map((v, i) => !ufov[i] || v <= 0)
  const rowsIn = []
  const colsIn = []
  ufov.forEach((inside, i) => { if (inside) { rowsIn.push(Math.floor(i / w)); colsIn.push(i % w) } })
  const edgeRows = [Math.min(...rowsIn), Math.max(...rowsIn)]
  const edgeCols = [Math.min(...colsIn), Math.max(...colsIn)]
  ufov.forEach((inside, i) => {
    if (inside && img[i] < 0.75 * mean && (edgeRows.includes(Math.floor(i / w)) || edgeCols.includes(i % w))) off[i] = true
  })
  const at = (y, x) => (y >= 0 && y < h && x >= 0 && x < w ? y * w + x : -1)
  const valid = off.map((excluded, i) => {
    const y = Math.floor(i / w)
    const x = i % w
    return !excluded && [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([a, b]) => at(y + a, x + b) < 0 || !off[at(y + a, x + b)])
  })
  const smooth = new Float64Array(h * w).fill(NaN)
  for (let i = 0; i < h * w; i++) {
    if (!valid[i]) continue
    let num = 0
    let den = 0
    for (let a = -1; a <= 1; a++) {
      for (let b = -1; b <= 1; b++) {
        const j = at(Math.floor(i / w) + a, (i % w) + b)
        if (j < 0 || !valid[j]) continue
        const k = (2 - Math.abs(a)) * (2 - Math.abs(b))
        num += k * img[j]
        den += k
      }
    }
    smooth[i] = num / den
  }
  const contrast = (values) => {
    const max = Math.max(...values)
    const min = Math.min(...values)
    return 100 * (max - min) / (max + min)
  }
  const measure = (region) => {
    const inside = (i) => i >= 0 && valid[i] && region[i]
    const iu = contrast([...smooth].filter((_, i) => inside(i)))
    let du = 0
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        for (const [dy, dx] of [[0, 1], [1, 0]]) {
          const line = [0, 1, 2, 3, 4].map((k) => at(y + k * dy, x + k * dx))
          if (line.every(inside)) du = Math.max(du, contrast(line.map((i) => smooth[i])))
        }
      }
    }
    return { iu, du }
  }
  const c = measure(cfovMeasured)
  const u = measure(ufov)
  return { values: { iuCfov: c.iu, iuUfov: u.iu, duCfov: c.du, duUfov: u.du }, smooth }
}

// Empirical recipe chosen a posteriori to resemble the console figures: dome fitted
// on a central 11-pixel grid, dome divided out per pixel and CFOV ending at block
// column 63. It imitates the console; it is not the vendor algorithm.
function consoleLike(frame, rows, cols, pixelMm, geometryData, fixedDistance = null) {
  if (rows !== 1024 || cols !== 1024) return null
  const points = []
  let sum = 0
  for (let i = 17; i <= 75; i++) {
    for (let j = 5; j <= 85; j++) {
      let v = 0
      for (let y = 0; y < 11; y++) for (let x = 0; x < 11; x++) v += frame[(i * 11 + y) * cols + 5 + j * 11 + x]
      points.push([(5 + (j + 0.5) * 11 - 512) * pixelMm, ((i + 0.5) * 11 - 512) * pixelMm, v])
      sum += v
    }
  }
  const params = fitDome(points.map(([x, y, v]) => [x, y, v * points.length / sum]), dome, fixedDistance)
  const divided = new Float64Array(rows * cols)
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) divided[y * cols + x] = frame[y * cols + x] / dome(params, (x - 511.5) * pixelMm, (y - 511.5) * pixelMm)
  }
  const { img, h, w } = rebin(divided, rows, cols)
  const { ufov, cfov } = geometryData
  return {
    ...uniformity(img, h, w, ufov, cfov, cfov.map((inside, i) => inside && i % w <= 63)),
    fit: { x0: params[1], y0: params[2], distance: Math.abs(params[3]) }
  }
}

// Effective fixed geometry per camera and detector ([d, x0, y0] in mm), fitted
// so that the figures resemble the console on even days and checked on odd days.
// Cameras are keyed by the SHA-256 of StationName.
export const CAMERAS = {
  e7162ea9d03e1d58c5037a991f9edefaaa589d431adef0920191df5467097c50: { label: 'Cámara 1', heads: [[376, 1.3, -11.6], [367, 4.3, -22.6]], distances: [377, 368] },
  a8058b8d6acf5fad3e1e8e9a17a51c91ab107985774ebd66c91613302c3434d6: { label: 'Cámara 2', heads: [[390, 1.6, -12.8], [368, 4.0, -18.0]], distances: [387, 367] },
  '0fed861c8de7d97742bbea363f0b440ec79b51dd837c36a049ec45b50c9bfd07': { label: 'Cámara 3', heads: [[378, 1.6, -15.1], [370, 1.7, -21.4]], distances: [377, 371] }
}

export async function findCamera(stationName) {
  if (!stationName || !globalThis.crypto?.subtle) return null
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(stationName.trim()))
  return CAMERAS[[...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('')] ?? null
}

export function analyzeDetector(frame, rows, cols, pixelMm, geometryMm = null, distanceMm = null, customMm = null) {
  const { img, h, w } = rebin(frame, rows, cols)
  const geometryData = geometry(h, w, pixelMm * BLOCK)
  const { ufov, cfov, whole } = geometryData
  const px = pixelMm * BLOCK
  const xy = (i) => [((i % w) - (w - 1) / 2) * px, (Math.floor(i / w) - (h - 1) / 2) * px]
  let sum = 0
  let count = 0
  ufov.forEach((inside, i) => { if (inside) { sum += img[i]; count++ } })
  const mean = sum / count
  if (!(mean > 0)) throw new Error('La imagen no tiene cuentas en el campo útil.')
  const points = []
  whole.forEach((inside, i) => { if (inside) points.push([...xy(i), img[i] / mean]) })

  const describe = (params) => ({ x0: params[1], y0: params[2], distance: Math.abs(params[3]) })
  // Divide by a dome given at the block centres; its scale is matched to the counts for plotting.
  const withModel = (params, model) => {
    const result = uniformity(img.map((v, i) => v / model(params, ...xy(i))), h, w, ufov, cfov)
    let num = 0
    let den = 0
    points.forEach(([x, y, v]) => { const m = model(params, x, y); num += v * m; den += m * m })
    return { ...result, fit: describe(params), curve: (x, y) => model(params, x, y) * num / den }
  }

  const methods = { raw: uniformity(img, h, w, ufov, cfov) }
  methods.fit = withModel(fitDome(points), dome)
  methods.oblique = withModel(fitDome(points, obliqueDome), obliqueDome)
  const imitation = consoleLike(frame, rows, cols, pixelMm, geometryData)
  if (imitation) {
    const params = [1, imitation.fit.x0, imitation.fit.y0, imitation.fit.distance]
    methods.console = { ...imitation, curve: withModel(params, dome).curve }
  }
  const centred = distanceMm && consoleLike(frame, rows, cols, pixelMm, geometryData, distanceMm)
  if (centred) {
    const params = [1, centred.fit.x0, centred.fit.y0, centred.fit.distance]
    methods.distance = { ...centred, curve: withModel(params, dome).curve }
  }
  if (customMm) {
    methods.custom = withModel(fitDome(points, dome, customMm), dome)
    methods.customOblique = withModel(fitDome(points, obliqueDome, customMm), obliqueDome)
    const grid = consoleLike(frame, rows, cols, pixelMm, geometryData, customMm)
    if (grid) methods.customConsole = { ...grid, curve: withModel([1, grid.fit.x0, grid.fit.y0, customMm], dome).curve }
  }
  if (geometryMm) methods.camera = withModel([1, geometryMm[1], geometryMm[2], geometryMm[0]], dome)

  const profileRow = Math.floor(h / 2)
  const profile = []
  for (let x = 0; x < w; x++) {
    const i = profileRow * w + x
    if (ufov[i]) profile.push({ x: xy(i)[0], y: xy(i)[1], counts: img[i] / mean })
  }
  return { h, w, methods, profile, counts: frame.reduce((s, v) => s + v, 0) }
}
