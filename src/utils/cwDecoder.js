// ── Decodificador CW (Morse desde audio) ────────────────────────────────────
// Puro: sin DOM ni Web Audio. Lo comparten el Worker de /decodificador-morse, la lectura de
// ficheros y scripts/test-cw-decoder.mjs. Método descrito en CW_DECODER.md.
//
//   audio → diezmado a ~8 kHz → (blanker) → mezcla I/Q al tono → banda base
//         → banco de velocidades 5-50 WPM; cada una con su filtro adaptado,
//           su umbral y un Viterbi de segmentos (punto, raya, hueco, pausa)
//         → la velocidad que mejor explica el audio reciente da el texto.
//
// Un segmento se puntúa con la verosimilitud «hay tono / solo ruido» de sus
// muestras más la de su duración. El silencio puntúa 0, así que la puntuación
// acumulada es directamente la evidencia de que hay Morse, y de ella salen el
// silenciador (no inventar texto con ruido) y la elección de velocidad.
import { REVERSE_TABLE } from './morse.js'

const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v

// Letras frecuentes en Europa que no están en la tabla del entrenador.
const EXTRA_CHARS = { '--.--': 'Ñ', '..-..': 'É', '..--': 'Ü', '---.': 'Ö', '.-.-': 'Ä', '.--.-': 'Å' }
export const UNKNOWN_CHAR = '□'
export const charForPattern = p => REVERSE_TABLE[p] || EXTRA_CHARS[p] || UNKNOWN_CHAR

export const CW_MIN_WPM = 5, CW_MAX_WPM = 50
export const CW_MIN_TONE = 250, CW_MAX_TONE = 1800
export const SNR_REF_HZ = 2500

const HOPS = 8            // resolución temporal: pasos por punto
const LOOK = 5 * HOPS     // anticipación para medir el nivel local (±5 puntos)
const RING = 4096         // historia de cada velocidad, en pasos (512 puntos)
const MASK = RING - 1
const LLR_CLIP = 10       // tope de «aquí no hay tono»…
const LLR_TOP = 16        // …y de «aquí sí»: partir una raya en dos sale caro
const FILTER_DOTS = 0.9   // longitud del filtro adaptado (Hann), en puntos
const INDEPENDENCE = 1.5 / (HOPS * FILTER_DOTS) // muestras independientes por paso
const IDLE_HOPS = 5 * HOPS
const MEMORY_SECONDS = 9   // cuánto pesa el pasado al elegir velocidad
const OPEN_EVIDENCE = 26   // nats de evidencia para empezar a escribir

function logI0(x) {
  if (x < 3.75) {
    const t = (x / 3.75) ** 2
    return Math.log(1 + t * (3.5156229 + t * (3.0899424 + t * (1.2067492 + t * (0.2659732 + t * (0.0360768 + t * 0.0045813))))))
  }
  return x - 0.5 * Math.log(2 * Math.PI * x) + Math.log1p(0.125 / x)
}

function hann(n) {
  const h = new Float64Array(n)
  let sum = 0
  for (let i = 0; i < n; i++) { h[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * (i + 0.5) / n); sum += h[i] }
  for (let i = 0; i < n; i++) h[i] /= sum
  return h
}

// ── Diezmado ────────────────────────────────────────────────────────────────

export class Decimator {
  constructor(sampleRate, target = 8000) {
    this.factor = Math.max(1, Math.floor(sampleRate / target + 1e-6))
    this.rate = sampleRate / this.factor
    const n = this.factor === 1 ? 1 : 16 * this.factor + 1
    this.h = new Float64Array(n)
    const fc = 0.42 / this.factor, m = (n - 1) / 2
    let sum = 0
    for (let i = 0; i < n; i++) {
      const x = i - m
      this.h[i] = n === 1 ? 1 : (x === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * x) / (Math.PI * x)) * (0.54 + 0.46 * Math.cos(Math.PI * x / (m + 1)))
      sum += this.h[i]
    }
    for (let i = 0; i < n; i++) this.h[i] /= sum
    this.tail = new Float32Array(n - 1)
    this.phase = 0
  }
  push(input) {
    if (this.factor === 1) return Float32Array.from(input)
    const { h, factor } = this, n = h.length
    const buf = new Float32Array(this.tail.length + input.length)
    buf.set(this.tail); buf.set(input, this.tail.length)
    const out = new Float32Array(Math.max(0, Math.ceil((input.length - this.phase) / factor)))
    let k = 0, i = this.phase
    for (; i < input.length; i += factor) {
      let s = 0
      for (let j = 0; j < n; j++) s += h[j] * buf[i + j]
      out[k++] = s
    }
    this.phase = i - input.length
    this.tail = buf.slice(buf.length - (n - 1))
    return out
  }
}

// ── Blanker de impulsos ─────────────────────────────────────────────────────
// Un tono (o varios) es predecible muestra a muestra; un chasquido no. Se busca
// el impulso en el residuo de una predicción lineal, de modo que no hace falta
// conocer el tono y sirve también con audio ya recortado a 2,7 kHz, donde el
// chasquido se ha ensanchado y no asoma en frecuencias altas. Lo borrado no se
// sustituye por ceros: sale con peso 0 y el filtro adaptado promedia el resto.

const LPC_ORDER = 10

export class ImpulseBlanker {
  constructor(rate, enabled = true) {
    this.rate = rate
    this.enabled = enabled      // apagado solo retrasa: así se puede cambiar sin perder audio
    this.block = Math.round(rate * 0.1)
    this.pre = Math.round(rate * 0.0012)
    this.post = Math.round(rate * 0.0018)
    this.maxRun = Math.round(rate * 0.014)
    this.hist = new Float32Array(this.block * 2)
    this.pending = new Float32Array(0)
    this.medians = []
    this.blanked = 0; this.seen = 0
  }

  predictor(x) {
    const n = x.length, r = new Float64Array(LPC_ORDER + 1)
    const w = this.window || (this.window = hann(n))
    const y = new Float64Array(n)
    // Muestras recortadas a 4 veces la mediana: el propio impulso no debe
    // enseñar al predictor a anticiparlo.
    const abs = Float32Array.from(x, Math.abs).sort()
    const lim = 4 * abs[n >> 1] + 1e-9
    for (let i = 0; i < n; i++) y[i] = clamp(x[i], -lim, lim) * w[i]
    for (let k = 0; k <= LPC_ORDER; k++) for (let i = k; i < n; i++) r[k] += y[i] * y[i - k]
    if (!(r[0] > 0)) return null
    r[0] *= 1.0005
    const a = new Float64Array(LPC_ORDER + 1); a[0] = 1
    let err = r[0]
    for (let i = 1; i <= LPC_ORDER; i++) {
      let acc = r[i]
      for (let j = 1; j < i; j++) acc += a[j] * r[i - j]
      const k = -acc / err, prev = a.slice()
      for (let j = 1; j < i; j++) a[j] = prev[j] + k * prev[i - j]
      a[i] = k; err *= 1 - k * k
      if (!(err > 0)) return null
    }
    return a
  }

  // Devuelve { x, w }; retrasa la salida un bloque (0,1 s).
  push(input) {
    const all = new Float32Array(this.pending.length + input.length)
    all.set(this.pending); all.set(input, this.pending.length)
    const blocks = Math.floor(all.length / this.block)
    const x = new Float32Array(blocks * this.block), w = new Float32Array(x.length)
    for (let b = 0; b < blocks; b++) this.one(all.subarray(b * this.block, (b + 1) * this.block), x, w, b * this.block)
    this.pending = all.slice(blocks * this.block)
    // Antes del primer bloque no hay audio, solo el retardo: no se entrega.
    const skip = blocks && !this.primed ? this.block : 0
    if (blocks) this.primed = true
    return { x: x.subarray(skip), w: w.subarray(skip) }
  }

  flush() {
    const n = this.pending.length, primed = this.primed
    const a = this.push(new Float32Array(2 * this.block - n)), size = (primed ? this.block : 0) + n
    return { x: a.x.subarray(0, size), w: a.w.subarray(0, size) }
  }

  // Analiza [bloque anterior | bloque nuevo] y entrega el anterior.
  one(fresh, outX, outW, at) {
    const { block, hist } = this
    hist.copyWithin(0, block); hist.set(fresh, block)
    const a = this.enabled ? this.predictor(hist) : null
    const n = hist.length, env = new Float32Array(n)
    if (a) {
      const e = new Float32Array(n)
      for (let i = LPC_ORDER; i < n; i++) {
        let s = 0
        for (let j = 0; j <= LPC_ORDER; j++) s += a[j] * hist[i - j]
        e[i] = Math.abs(s)
      }
      for (let i = 2; i < n - 2; i++) env[i] = (e[i - 2] + e[i - 1] + e[i] + e[i + 1] + e[i + 2]) / 5
    }
    const mark = new Uint8Array(n)
    if (a) {
      const median = Float32Array.from(env).sort()[n >> 1]
      this.medians.push(median)
      if (this.medians.length > 9) this.medians.shift()
      const base = Float64Array.from(this.medians).sort()[this.medians.length >> 1]
      const hi = 4.2 * base + 1e-9, lo = 2.2 * base
      for (let i = 0; i < n; i++) {
        if (env[i] < hi) continue
        let from = i, to = i
        while (from > 0 && env[from - 1] > lo && i - from < this.maxRun) from--
        while (to < n - 1 && env[to + 1] > lo && to - i < this.maxRun) to++
        // Algo que dura no es un impulso: es señal nueva y no se toca.
        if (to - from < this.maxRun) for (let k = Math.max(0, from - this.pre); k <= Math.min(n - 1, to + this.post); k++) mark[k] = 1
        i = to
      }
    }
    let count = 0
    for (let i = 0; i < block; i++) count += this.carry?.[i] || mark[i] ? 1 : 0
    // Si habría que borrar más de medio bloque, no son impulsos aislados.
    const use = count < block * 0.5
    for (let i = 0; i < block; i++) {
      const off = use && (this.carry?.[i] || mark[i])
      outX[at + i] = hist[i]; outW[at + i] = off ? 0 : 1
      if (off) this.blanked++
    }
    this.seen += block
    this.carry = mark.slice(block)
  }
}

// ── Espectro y búsqueda de tono ─────────────────────────────────────────────

export function fftInPlace(re, im) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1, ang = -2 * Math.PI / len
    for (let k = 0; k < half; k++) {
      const c = Math.cos(ang * k), s = Math.sin(ang * k)
      for (let i = k; i < n; i += len) {
        const j = i + half
        const tr = re[j] * c - im[j] * s, ti = re[j] * s + im[j] * c
        re[j] = re[i] - tr; im[j] = im[i] - ti; re[i] += tr; im[i] += ti
      }
    }
  }
}

// Un solo NaN envenenaría para siempre las sumas acumuladas.
const finite = x => x.every(Number.isFinite) ? x : x.map(v => Number.isFinite(v) ? v : 0)

const quantile = (sorted, q) => sorted[clamp(Math.floor(q * sorted.length), 0, sorted.length - 1)]

export class ToneFinder {
  constructor(rate, { seconds = 5 } = {}) {
    this.rate = rate
    this.size = 1024
    this.win = hann(512)                       // 64 ms a 8 kHz
    this.hop = Math.round(rate * 0.025)
    this.binHz = rate / this.size
    this.bins = Math.min(this.size / 2, Math.ceil(2800 / this.binHz))
    this.frames = Math.round(seconds / 0.025)
    this.power = new Float32Array(this.frames * this.bins)
    this.count = 0
    this.buf = new Float32Array(512); this.at = 0; this.since = 0
    this.last = new Float32Array(this.bins)
    this.re = new Float64Array(this.size); this.im = new Float64Array(this.size)
  }
  push(x, onFrame) {
    for (let i = 0; i < x.length; i++) {
      this.buf[this.at] = x[i]; this.at = (this.at + 1) & 511
      if (++this.since < this.hop) continue
      this.since = 0
      this.re.fill(0); this.im.fill(0)
      for (let k = 0; k < 512; k++) this.re[k] = this.buf[(this.at + k) & 511] * this.win[k]
      fftInPlace(this.re, this.im)
      const row = (this.count++ % this.frames) * this.bins
      for (let k = 0; k < this.bins; k++) {
        const p = this.re[k] ** 2 + this.im[k] ** 2
        this.power[row + k] = p; this.last[k] = p
      }
      onFrame?.(this.last)
    }
  }
  /** Tonos manipulados, del más al menos claro: [{ hz, excess }]. */
  candidates(minHz = CW_MIN_TONE, maxHz = CW_MAX_TONE) {
    const n = Math.min(this.count, this.frames), { bins, binHz } = this
    if (n < 40) return []
    const mean = new Float64Array(bins)
    for (let f = 0; f < n; f++) for (let k = 0; k < bins; k++) mean[k] += this.power[f * bins + k] / n
    // Fuera del filtro del receptor casi no hay ruido y cualquier residuo parece
    // señal: nada 30 dB por debajo de lo más fuerte cuenta.
    const strongest = mean.reduce((a, b) => Math.max(a, b), 0)
    const span = Math.round(250 / binHz), close = Math.round(100 / binHz), out = []
    const lo = Math.max(2, Math.ceil(minHz / binHz)), hi = Math.min(bins - 3, Math.floor(maxHz / binHz))
    for (let k = lo; k <= hi; k++) {
      if (!(mean[k] >= mean[k - 1] && mean[k] > mean[k + 1] && mean[k] >= mean[k - 2] && mean[k] > mean[k + 2])) continue
      const floorOf = (half, q) => quantile(mean.slice(Math.max(0, k - half), Math.min(bins, k + half + 1)).sort(), q)
      // El entorno cercano manda si el ruido ya viene en una banda estrecha.
      const excess = mean[k] / Math.max(1e-16, floorOf(span, 0.35), floorOf(close, 0.25), 1e-3 * strongest)
      if (excess < 1.45) continue
      // Una portadora fija no baja nunca; una manipulada, sí.
      const col = new Float32Array(n)
      for (let f = 0; f < n; f++) col[f] = this.power[f * bins + k]
      col.sort()
      if (quantile(col, 0.12) > 0.4 * quantile(col, 0.88)) continue
      const a = Math.log(mean[k - 1] + 1e-20), b = Math.log(mean[k] + 1e-20), c = Math.log(mean[k + 1] + 1e-20)
      const shift = clamp((a - c) / (2 * (a - 2 * b + c) || -1), -0.5, 0.5)
      out.push({ hz: (k + shift) * binHz, excess })
    }
    return out.sort((p, q) => q.excess - p.excess).slice(0, 6)
  }
}

// ── Una velocidad del banco ─────────────────────────────────────────────────

const logNormal = (d, median, sd) => -0.5 * (Math.log(d / median) / sd) ** 2 - Math.log(sd * 2.5066 * d)

// Duraciones en puntos. Holgadas a propósito: la manipulación manual se desvía
// un 20-30 % y los flancos ruidosos añaden lo suyo.
const DUR = (() => {
  const table = (from, to, fn) => {
    const t = new Float64Array(Math.round(to * HOPS) + 1).fill(-Infinity)
    for (let d = Math.round(from * HOPS); d < t.length; d++) t[d] = fn(d / HOPS)
    return { from: Math.round(from * HOPS), to: t.length - 1, t }
  }
  const longGap = d => Math.log(0.28) + (d < 3 ? logNormal(d, 3, 0.24) : logNormal(3, 3, 0.24) - 0.35 * (d - 3))
  return {
    dot: table(0.375, 2, d => Math.log(0.55) + logNormal(d, 1, 0.27)),
    dash: table(1.6, 5, d => Math.log(0.45) + logNormal(d, 3, 0.23)),
    intra: table(0.45, 2.25, d => Math.log(0.72) + logNormal(d, 1, 0.33)),
    long: table(1.75, IDLE_HOPS / HOPS, longGap),
    idle: longGap(IDLE_HOPS / HOPS),
  }
})()
const START_COST = -2.5   // arrancar desde el silencio
const CARRIER_COST = -6   // tono continuo: explica una portadora sin dar letras
const CARRIER_HOPS = 6 * HOPS

const LEVEL_WEIGHT = Float64Array.from({ length: LOOK + 1 }, (_, d) => clamp(1 - 0.55 * (d / HOPS - 1.5) / 3.5, 0.45, 1))

const DOT = 1, DASH = 2, CARRIER = 3
const INTRA = 1, LONG = 2, IDLE = 3

class SpeedTrack {
  constructor(wpm, fb) {
    this.wpm = wpm
    this.fb = fb
    this.dot = 1.2 / wpm * fb
    this.hop = this.dot / HOPS
    this.g = hann(Math.max(5, Math.round(this.dot * FILTER_DOTS)))
    this.k = 0        // pasos filtrados
    this.t = 0        // pasos decodificados
    this.r = new Float32Array(RING); this.wt = new Float32Array(RING); this.cr = new Float32Array(RING); this.ci = new Float32Array(RING)
    this.llr = new Float32Array(RING); this.level = new Float32Array(RING); this.noise = new Float32Array(RING)
    this.C = new Float64Array(RING); this.P = new Float64Array(RING); this.M = new Float64Array(RING).fill(-Infinity); this.S = new Float64Array(RING)
    this.mFit = new Float64Array(RING); this.sFit = new Float64Array(RING)
    this.idleFit = 0; this.carrierFit = 0; this.bestFit = 0; this.fit = 0
    this.mType = new Uint8Array(RING); this.mDur = new Int32Array(RING)
    this.sType = new Uint8Array(RING).fill(IDLE); this.sDur = new Int32Array(RING)
    this.idle = 0; this.idleFrom = -1
    this.carrier = -Infinity; this.carrierFrom = 0
    this.best = 0; this.evidence = 0
    this.big = new Float64Array(10)
    this.sigma = 0; this.measured = false; this.a = 0; this.aSlow = 0
    this.decay = Math.exp(-this.hop / fb / MEMORY_SECONDS)
    this.afcRe = 0; this.afcIm = 0; this.afcN = 0
    this.noiseHops = Math.min(60 * HOPS, Math.max(16 * HOPS, Math.round(8 * fb / this.hop)))
  }

  /**
   * Cuánto convence esta velocidad. La evidencia sola no basta: con señal
   * fuerte, una velocidad triple también lo cubre todo leyendo puntos como
   * rayas y rayas partidas. Lo que la delata son sus duraciones forzadas.
   */
  quality() {
    return this.evidence <= 0 ? 0 : this.evidence ** 1.5 / this.wpm ** 0.8 * Math.exp(0.9 * this.fit / this.wpm)
  }

  /** Segundo (en el reloj de la banda base) al que corresponde un paso. */
  timeOf(hop) { return (hop * this.hop - this.g.length / 2) / this.fb }
  hopAt(sec) { return (sec * this.fb + this.g.length / 2) / this.hop }

  run(bb) {
    const { g } = this, n = g.length
    for (;;) {
      const end = Math.round(this.k * this.hop)
      if (end >= bb.total) break
      let re = 0, im = 0, w = 0
      for (let j = 0; j < n; j++) {
        const q = end - j
        if (q < 0) break
        const i = q & bb.mask
        re += g[j] * bb.re[i]; im += g[j] * bb.im[i]; w += g[j] * bb.w[i]
      }
      // Sin datos suficientes (arranque, tramo borrado): r = -1, no cuenta.
      const valid = w > 0.3, s = valid ? 2 / w : 0, m = this.k & MASK
      re *= s; im *= s
      this.cr[m] = re; this.ci[m] = im; this.r[m] = valid ? Math.hypot(re, im) : -1; this.wt[m] = w
      this.k++
      if (this.k > LOOK) this.step(false)
    }
  }

  measureNoise() {
    const span = Math.min(this.k, this.noiseHops)
    let v = new Float32Array(span), n = 0
    for (let i = 0; i < span; i++) { const r = this.r[(this.k - 1 - i) & MASK]; if (r >= 0) v[n++] = r }
    if (n < 40) return
    this.measured = true
    v = v.subarray(0, n).sort()
    // El 15 % más bajo son huecos; qué cuantil del ruido representa depende de
    // cuánto tiempo hay tono, que se estima con el propio sigma (dos vueltas).
    const p = v[Math.floor(0.15 * n)]
    let s = p / 0.7
    for (let i = 0; i < 3; i++) {
      let lo = 0, hi = n
      while (lo < hi) { const mid = (lo + hi) >> 1; if (v[mid] < 3 * s) lo = mid + 1; else hi = mid }
      s = p / Math.sqrt(-2 * Math.log(1 - clamp(0.15 * n / Math.max(1, lo), 0.15, 0.7)))
    }
    this.sigma = s
  }

  measureLevel() {
    // Media de los pasos 3.º a 10.º más altos en ±5 puntos: no se deja llevar
    // por un pico aislado. Los lejanos cuentan menos, para seguir el QSB rápido.
    const from = Math.max(0, this.t - LOOK, this.k - RING + 1), to = Math.min(this.k, this.t + LOOK + 1)
    const big = this.big.fill(0)
    for (let i = from; i < to; i++) {
      const v = this.r[i & MASK] * LEVEL_WEIGHT[Math.abs(i - this.t)]
      if (v <= big[0]) continue
      let j = 1                                 // orden creciente, sin ordenar todo
      while (j < big.length && big[j] < v) { big[j - 1] = big[j]; j++ }
      big[j - 1] = v
    }
    let top = 0
    for (let j = 0; j < 8; j++) top += big[j] / 8
    // Tras una pausa larga puede contestar otra estación mucho más floja.
    this.aSlow = Math.max(top, this.aSlow * (top < 0.3 * this.aSlow ? 0.985 : 0.996))
    this.a = Math.max(top, 4.5 * this.sigma, 0.18 * this.aSlow, 2e-5)
  }

  step(padding) {
    const t = this.t, m = t & MASK
    let llr = -LLR_CLIP
    if (!padding) {
      if (t % 16 === 0) this.measureNoise()
      if (t % 2 === 0) this.measureLevel()
      const A = this.a
      // Con señal fuerte manda la irregularidad de la amplitud, no el ruido.
      // Si parte del filtro está borrada, promedia menos y el ruido sube.
      const v = this.sigma ** 2 / Math.max(0.3, this.wt[m]) + (0.13 * A) ** 2
      llr = this.r[m] < 0 || !this.measured ? 0 : clamp(logI0(this.r[m] * A / v) - A * A / (2 * v), -LLR_CLIP, LLR_TOP)
    } else { this.r[m] = 0; this.cr[m] = 0; this.ci[m] = 0 }
    this.llr[m] = llr; this.level[m] = this.a; this.noise[m] = this.sigma
    const C = t > 0 ? this.C[(t - 1) & MASK] + llr * INDEPENDENCE : llr * INDEPENDENCE
    this.C[m] = C
    if (llr > 3 && t > 0) {
      const p = (t - 1) & MASK
      this.afcRe += this.cr[m] * this.cr[p] + this.ci[m] * this.ci[p]
      this.afcIm += this.ci[m] * this.cr[p] - this.cr[m] * this.ci[p]
      this.afcN++
    }

    // Marca que termina en t (incluido); empezó tras un hueco acabado en t-d.
    let mb = -Infinity, mt = 0, md = 0
    for (const [type, D] of [[DOT, DUR.dot], [DASH, DUR.dash]]) {
      const top = Math.min(D.to, t)
      for (let d = D.from; d <= top; d++) {
        const i = (t - d) & MASK, v = this.S[i] + C - this.C[i] + D.t[d]
        if (v > mb) { mb = v; mt = type; md = d }
      }
    }
    let mf = mt ? this.sFit[(t - md) & MASK] + (mt === DOT ? DUR.dot : DUR.dash).t[md] : -Infinity
    if (t >= CARRIER_HOPS) {
      const i = (t - CARRIER_HOPS) & MASK
      // Sin premio por muestra: un tono fijo no es evidencia de Morse.
      const enter = this.S[i] + CARRIER_COST
      const stay = this.carrier + Math.min(0, llr) * INDEPENDENCE
      if (enter > stay) { this.carrier = enter; this.carrierFrom = t - CARRIER_HOPS; this.carrierFit = this.sFit[i] + CARRIER_COST } else this.carrier = stay
      if (this.carrier > mb) { mb = this.carrier; mt = CARRIER; md = t - this.carrierFrom; mf = this.carrierFit }
    }
    this.M[m] = mb; this.mType[m] = mt; this.mDur[m] = md; this.mFit[m] = mf

    // Hueco que termina en t: el siguiente paso puede empezar una marca.
    if (t >= IDLE_HOPS) {
      const v = this.M[(t - IDLE_HOPS) & MASK] + DUR.idle
      if (v > this.idle) { this.idle = v; this.idleFrom = t - IDLE_HOPS; this.idleFit = this.mFit[(t - IDLE_HOPS) & MASK] + DUR.idle }
    }
    let sb = this.idle + START_COST, st = IDLE, sd = t - this.idleFrom
    for (const [type, D] of [[INTRA, DUR.intra], [LONG, DUR.long]]) {
      const top = Math.min(D.to, t)
      for (let d = D.from; d <= top; d++) {
        const v = this.M[(t - d) & MASK] + D.t[d]
        if (v > sb) { sb = v; st = type; sd = d }
      }
    }
    this.S[m] = sb; this.sType[m] = st; this.sDur[m] = sd
    this.sFit[m] = st === IDLE ? this.idleFit + START_COST : this.mFit[(t - sd) & MASK] + (st === INTRA ? DUR.intra : DUR.long).t[sd]

    // Tono dentro de un hueco: señal de que se está partiendo una marca.
    const P = (t > 0 ? this.P[(t - 1) & MASK] : 0) + Math.max(0, llr) * INDEPENDENCE
    this.P[m] = P
    if (st !== IDLE) this.sFit[m] -= 2 * (P - this.P[(t - sd) & MASK])

    let best = this.idle, fit = this.idleFit
    for (let d = 0; d < IDLE_HOPS && d <= t; d++) { const i = (t - d) & MASK; if (this.M[i] > best) { best = this.M[i]; fit = this.mFit[i] } }
    this.evidence = this.evidence * this.decay + (best - this.best)
    this.fit = this.fit * this.decay + (fit - this.bestFit)
    this.best = best; this.bestFit = fit
    this.t++
    // Todo es relativo: se resta la mejor puntuación antes de perder precisión.
    if ((this.t & 0x3fff) === 0) {
      const base = this.best, c0 = this.C[m]
      for (let i = 0; i < RING; i++) { this.M[i] -= base; this.S[i] -= base; this.C[i] -= c0 }
      this.idle -= base; this.carrier -= base; this.best -= base
    }
  }

  flush() {
    while (this.t < this.k) this.step(false)
    for (let i = 0; i < IDLE_HOPS + HOPS; i++) { this.step(true); this.k = this.t }
  }

  /** Marcas de la mejor explicación hasta ahora que empiezan después de `sinceHop`. */
  trace(sinceHop) {
    const marks = []
    if (this.t === 0) return marks
    const last = this.t - 1, floor = Math.max(0, sinceHop, this.t - RING + 400)
    let best = this.idle, at = this.idleFrom, open = false
    for (let d = 0; d < IDLE_HOPS && d <= last; d++) {
      const v = this.M[(last - d) & MASK]
      if (v > best) { best = v; at = last - d; open = false }
    }
    for (let d = 3; d < 4 * HOPS && d <= last; d++) {
      const i = (last - d) & MASK, v = this.S[i] + this.C[last & MASK] - this.C[i] - 3
      if (v > best) { best = v; at = last - d; open = true }
    }
    if (open) at = this.prevMark(at, null)
    while (at > floor) {
      const m = at & MASK, dur = this.mDur[m], start = at - dur
      if (start < floor) break
      const mark = { type: this.mType[m], start, end: at, gap: 0, gapType: IDLE }
      marks.push(mark)
      at = this.prevMark(start, mark)
      if (dur <= 0) break
    }
    marks.reverse()
    marks.open = open
    return marks
  }

  // De un hueco terminado en `s` al final de la marca anterior.
  prevMark(s, mark) {
    if (s < 0) return -1
    const m = s & MASK, type = this.sType[m]
    if (mark) { mark.gapType = type; mark.gap = this.sDur[m] }
    return s - this.sDur[m]
  }
}

// ── Canal: un tono con su banco de velocidades ──────────────────────────────

const BB_RING = 8192

export function speedGrid(min = CW_MIN_WPM, max = CW_MAX_WPM) {
  const n = Math.max(1, Math.round(Math.log(max / min) / Math.log(1.1)))
  return Array.from({ length: n + 1 }, (_, i) => min * (max / min) ** (i / n))
}

export class CwChannel {
  constructor(tone, rate, { center = tone, wpm = null, startSec = 0, afc = true, afcRange = 0, sensitivity = 1, searching = false } = {}) {
    this.rate = rate; this.tone = tone; this.center = center
    this.afc = afc; this.afcRange = afcRange
    // Buscar por todo el espectro da al ruido muchas más oportunidades de parecer
    // Morse que escuchar un tono fijo: se pide más.
    this.searching = searching
    this.setSensitivity(sensitivity)
    this.factor = Math.max(1, Math.round(rate / 1000))
    this.fb = rate / this.factor
    this.h = hann(Math.round(rate * 0.008))
    this.xr = new Float64Array(this.h.length); this.xi = new Float64Array(this.h.length); this.xw = new Float64Array(this.h.length)
    this.xAt = 0; this.n = 0; this.phase = 0
    this.bb = { re: new Float32Array(BB_RING), im: new Float32Array(BB_RING), w: new Float32Array(BB_RING), mask: BB_RING - 1, total: 0 }
    this.startSec = startSec
    this.tracks = (wpm ? [wpm] : speedGrid()).map(v => new SpeedTrack(v, this.fb))
    this.fixedWpm = wpm
    this.pick = null; this.open = false; this.quietSince = 0
    this.committed = 0            // s de banda base ya convertidos en texto
    this.gaps = []; this.units = []; this.amps = []; this.ahead = []
    this.lastEnd = null; this.lastAfc = 0
    this.snrDb = null; this.wpm = wpm
  }

  get seconds() { return this.bb.total / this.fb }

  setSensitivity(v) { this.need = (this.searching ? 1.4 : 1) * OPEN_EVIDENCE / v }

  push(x, w = null) {
    const { h, xr, xi, xw, bb, factor } = this, L = h.length
    // Un Worker lento puede recibir tramos largos: nunca más que el anillo.
    const slice = 2048 * factor
    for (let from = 0; from < x.length; from += slice) {
      const to = Math.min(x.length, from + slice)
      for (let i = from; i < to; i++) {
        const v = w ? w[i] : 1, s = x[i] * v
        xr[this.xAt] = s * Math.cos(this.phase); xi[this.xAt] = -s * Math.sin(this.phase); xw[this.xAt] = v
        this.phase += 2 * Math.PI * this.tone / this.rate
        if (this.phase > 2 * Math.PI) this.phase -= 2 * Math.PI
        if (++this.xAt === L) this.xAt = 0
        if (++this.n % factor) continue
        let re = 0, im = 0, ww = 0
        for (let j = 0, p = this.xAt; j < L; j++) { re += h[j] * xr[p]; im += h[j] * xi[p]; ww += h[j] * xw[p]; if (++p === L) p = 0 }
        const k = bb.total++ & bb.mask
        bb.re[k] = re; bb.im[k] = im; bb.w[k] = ww
      }
      for (const tr of this.tracks) tr.run(bb)
      this.choose()
      this.trackTone()
    }
  }

  choose() {
    let top = this.tracks[0], best = -Infinity
    const scores = this.tracks.map(tr => tr.quality())
    scores.forEach((q, i) => { if (q > best) { best = q; top = this.tracks[i] } })
    this.top = top
    if (!this.pick || !this.open) this.pick = top
    else if (top !== this.pick) {
      // Afinar es barato; saltar a otra velocidad muy distinta exige más.
      const far = Math.abs(Math.log(top.wpm / this.pick.wpm)) > 0.3
      if (best > (far ? 1.6 : 1.2) * this.pick.quality()) this.pick = top
    }
    if (!this.open) {
      // La primera decisión espera a que haya bastante señal para fiarse de la
      // velocidad; lo recibido mientras tanto no se pierde.
      let rival = 0
      this.tracks.forEach((tr, i) => { if (Math.abs(Math.log(tr.wpm / top.wpm)) > 0.3) rival = Math.max(rival, scores[i]) })
      if (top.evidence > this.need && best > 1.3 * rival && this.seconds > 2) { this.open = true; this.quietSince = this.seconds }
    } else if (this.pick.evidence > 5) this.quietSince = this.seconds
    else if (this.seconds - this.quietSince > 4) this.open = false
  }

  trackTone() {
    const tr = this.pick
    const every = Math.max(0.25, 10 * 1.2 / tr.wpm)
    if (this.seconds - this.lastAfc < every) return
    this.lastAfc = this.seconds
    if (this.afc && this.open && tr.afcN >= 6) {
      const hz = Math.atan2(tr.afcIm, tr.afcRe) / (2 * Math.PI) * tr.fb / tr.hop
      const limit = 0.25 * tr.wpm / 1.2
      this.tone += 0.5 * clamp(hz, -limit, limit)
      if (this.afcRange) this.tone = clamp(this.tone, this.center - this.afcRange, this.center + this.afcRange)
    }
    for (const s of this.tracks) { s.afcRe = 0; s.afcIm = 0; s.afcN = 0 }
  }

  flush() {
    // Los últimos 8 ms siguen en el filtro de canal.
    this.push(new Float32Array(this.h.length))
    for (const tr of this.tracks) tr.flush()
    this.choose()
    // Al acabar ya no se puede esperar más para separar velocidades rivales.
    if (!this.open && this.top.evidence > 0.85 * this.need) { this.open = true; this.pick = this.top }
  }

  /** { chars, tail }: letras definitivas nuevas y las provisionales. */
  read(final = false) {
    if (!this.open) return { chars: [], tail: [] }
    const tr = this.pick
    const marks = tr.trace(Math.round(tr.hopAt(this.committed)))
    const groups = []
    let group = null
    for (const mark of marks) {
      if (mark.type === CARRIER) { group = null; continue }
      if (!group || mark.gapType !== INTRA) groups.push(group = [])
      group.push(mark)
    }
    const chars = [], tail = []
    // Punto medido, no el nominal del banco: puede diferir un 20-30 %.
    let hops = this.units.reduce((s, u) => s + u[0], 0) * tr.fb / tr.hop, units = this.units.reduce((s, u) => s + u[1], 0)
    for (const g of groups) g.forEach((m, i) => {
      hops += m.end - m.start + (i ? m.gap : 0); units += (m.type === DASH ? 3 : 1) + (i ? 1 : 0)
    })
    this.dotSec = (units > 12 ? clamp(hops / units, 0.6 * HOPS, 1.7 * HOPS) : HOPS) * tr.hop / tr.fb
    this.gapsAhead = groups.slice(1, 20).map((g, i) => (g[0].start - groups[i][groups[i].length - 1].end) * tr.hop / tr.fb / this.dotSec).filter(d => d < 40)
    this.ahead = groups.slice(0, 12).map(g => this.ampOf(tr, g))
    const safe = tr.t - 1 - (final ? 0 : 10 * HOPS)
    groups.forEach((g, i) => {
      const next = groups[i + 1]
      const done = g[g.length - 1].end <= safe && (next || tr.t - g[g.length - 1].end > 4 * HOPS)
      const c = this.toChar(tr, g, tail.length ? tail[tail.length - 1] : null)
      if (c.score < 2.5 || this.isNoise(c, chars)) return
      if (done && !tail.length) { this.learn(tr, g, c.gap); chars.push(c); this.committed = c.end + 0.5 * tr.dot / tr.fb; this.lastEnd = c.end } else tail.push(c)
    })
    if (chars.length) this.measure(tr)
    this.amps.push(...chars.map(c => c.amp))
    if (this.amps.length > 12) this.amps.splice(0, this.amps.length - 12)
    return { chars, tail }
  }

  // Una «letra» suelta, casi a ras de ruido y muy por debajo de las vecinas, es
  // ruido: aparecen antes de empezar la transmisión y al terminar.
  isNoise(c, fresh) {
    const next = [...this.ahead].sort((a, b) => a - b)
    if (next.length > 3 && c.amp > 0.45 * next[next.length >> 1]) return false   // habla otra, más floja
    const near = [...this.amps, ...fresh.map(f => f.amp), ...this.ahead].sort((a, b) => a - b)
    return near.length > 2 && c.amp < 9 * c.sigma && c.amp < 0.45 * near[near.length >> 1]
  }

  ampOf(tr, g) {
    let top = 0
    for (const m of g) for (let k = m.start + 1; k <= m.end; k++) top = Math.max(top, tr.r[k & MASK])
    return top
  }

  toChar(tr, g, before) {
    const pattern = g.map(m => m.type === DASH ? '-' : '.').join('')
    const start = tr.timeOf(g[0].start), end = tr.timeOf(g[g.length - 1].end)
    const dotSec = this.dotSec
    let conf = 1, score = 0
    g.forEach((m, i) => {
      let s = 0
      for (let k = m.start + 1; k <= m.end; k++) s += tr.llr[k & MASK]
      const n = m.end - m.start
      score += s * INDEPENDENCE
      const d = n / HOPS
      conf = Math.min(conf, s / n / (0.75 * LLR_CLIP), 0.15 + 1.7 * Math.abs(Math.log(d / 1.75)))
      if (i > 0) conf = Math.min(conf, 0.15 + 1.7 * Math.abs(Math.log(m.gap / HOPS / 1.75)))
    })
    // ¿Separación de palabra? El umbral sigue la pausa típica entre letras de
    // quien transmite: así el espaciado Farnsworth no parte cada letra.
    const prev = before ? before.end : this.lastEnd
    let space = false
    if (prev !== null) {
      const gap = (start - prev) / dotSec
      const sorted = [...this.gaps, ...this.gapsAhead].sort((a, b) => a - b)
      const typical = sorted.length >= 6 ? clamp(sorted[Math.floor(sorted.length * 0.45)], 2.6, 14) : 3
      space = gap > Math.max(4.4, 1.5 * typical)
      if (Math.abs(Math.log((start - prev) / dotSec / 1.75)) < 0.2) conf = Math.min(conf, 0.45)
    }
    const ch = charForPattern(pattern)
    if (ch === UNKNOWN_CHAR) conf = Math.min(conf, 0.2)
    return { ch, pattern, space, conf: clamp(conf, 0, 1), score, time: this.startSec + start, start, end, gap: prev === null ? null : (start - prev) / dotSec, amp: this.ampOf(tr, g), sigma: tr.noise[g[0].end & MASK] }
  }

  // Ritmo de quien transmite, solo con letras ya aceptadas.
  learn(tr, g, gap) {
    g.forEach((m, i) => {
      this.units.push([(m.end - m.start) * tr.hop / this.fb, m.type === DASH ? 3 : 1])
      if (i > 0) this.units.push([m.gap * tr.hop / this.fb, 1])
    })
    if (gap !== null && gap < 40) this.gaps.push(gap)
    this.units = this.units.slice(-40); this.gaps = this.gaps.slice(-40)
  }

  measure(tr) {
    let sec = 0, u = 0
    for (const [s, n] of this.units) { sec += s; u += n }
    if (!this.fixedWpm && u > 0) this.wpm = clamp(1.2 * u / sec, CW_MIN_WPM, CW_MAX_WPM)
    let a = 0, n = 0, noise = 0, q = 0
    for (let i = Math.max(0, tr.t - 80 * HOPS); i < tr.t; i++) {
      const k = i & MASK
      if (tr.llr[k] >= 0.8 * LLR_CLIP || (tr.llr[k] > 3 && tr.level[k] < 9 * tr.noise[k])) { a += tr.r[k] ** 2; n++ }
      noise += tr.noise[k] ** 2; q++
    }
    if (n && q) {
      const s2 = noise / q
      this.snrDb = clamp(10 * Math.log10(Math.max(1e-3, (a / n - 2 * s2)) / Math.max(1e-14, 2 * s2) * (1.5 * tr.fb / tr.g.length) / SNR_REF_HZ), -30, 60)
    }
  }
}

// ── Decodificador completo ──────────────────────────────────────────────────

const HISTORY_SECONDS = 12
const SNAP_HZ = 30

/**
 * push(muestras) → { chars, tail }.
 *   chars — letras definitivas nuevas { ch, pattern, space, conf, time }
 *   tail  — letras provisionales que aún pueden cambiar
 * Opciones: tone / wpm en null = automático; blanker; sensitivity (0,6-1,6).
 */
export class CwDecoder {
  constructor(sampleRate, { tone = null, wpm = null, blanker = false, sensitivity = 1, minTone = CW_MIN_TONE, maxTone = CW_MAX_TONE } = {}) {
    if (!(sampleRate >= 6000)) throw new Error('Hace falta audio de al menos 6 kHz de frecuencia de muestreo.')
    this.sampleRate = sampleRate
    this.options = { tone, wpm, blanker, sensitivity, minTone, maxTone }
    this.decimator = new Decimator(sampleRate)
    this.rate = this.decimator.rate
    this.blanker = new ImpulseBlanker(this.rate, blanker)
    this.finder = new ToneFinder(this.rate)
    this.hist = new Float32Array(Math.round(HISTORY_SECONDS * this.rate))
    this.histW = new Float32Array(this.hist.length)
    this.total = 0
    this.doneSec = 0            // hasta dónde hay texto definitivo
    this.lastSearch = 0
    this.rejected = []
    this.level = 0
    this.channel = tone ? this.makeChannel(tone, 0) : null
    this.onSpectrum = null
  }

  get seconds() { return this.total / this.rate }
  get locked() { return Boolean(this.channel?.open) }

  makeChannel(tone, startSec, searching = !this.options.tone) {
    const { wpm, sensitivity } = this.options, manual = this.options.tone
    return new CwChannel(tone, this.rate, { center: manual || tone, wpm, sensitivity, startSec, searching, afcRange: this.options.tone ? 30 : 0 })
  }

  /** Cambia tono, velocidad, blanker o sensibilidad sobre la marcha. */
  set(changes) {
    Object.assign(this.options, changes)
    const { tone, blanker } = this.options
    if ('blanker' in changes) this.blanker.enabled = blanker
    if ('sensitivity' in changes) this.channel?.setSensitivity(this.options.sensitivity)
    if ('tone' in changes || 'wpm' in changes) {
      const at = tone || this.channel?.tone
      this.rejected = []
      this.channel = at ? this.replay(at) : null
    }
  }

  // Canal nuevo alimentado con el audio reciente aún sin texto.
  replay(tone, sinceSec = this.doneSec, searching = !this.options.tone) {
    const from = Math.max(0, this.total - this.hist.length, Math.floor(sinceSec * this.rate))
    const ch = this.makeChannel(tone, from / this.rate, searching)
    const n = this.hist.length, x = new Float32Array(this.total - from), w = new Float32Array(x.length)
    for (let i = 0; i < x.length; i++) { x[i] = this.hist[(from + i) % n]; w[i] = this.histW[(from + i) % n] }
    ch.push(x, w)
    return ch
  }

  search(final = false) {
    const { minTone, maxTone } = this.options, now = this.seconds
    this.rejected = this.rejected.filter(r => r.until > now)
    for (const c of this.finder.candidates(minTone, maxTone)) {
      if (this.rejected.some(r => Math.abs(r.hz - c.hz) < 12)) continue
      if (this.channel && !final && Math.abs(this.channel.tone - c.hz) < 12) continue
      const ch = this.replay(c.hz)
      if (final) ch.flush()
      if (ch.open) { this.channel = ch; return true }
      this.rejected.push({ hz: c.hz, until: now + (ch.top.evidence > 5 ? 0.8 : 5) })
      if (!final) return false       // un candidato por turno: no acaparar la CPU
    }
    return false
  }

  // Con el tono puesto a mano (o con el dedo) nunca se acierta al hercio, y a
  // 5 WPM el filtro mide menos de 10 Hz: antes de escribir se centra en la señal.
  snap() {
    const { tone } = this.options, now = this.seconds
    if (!tone || this.locked || now < 1.2 || now - this.lastSearch < 0.5) return false
    this.lastSearch = now
    const near = this.finder.candidates(tone - SNAP_HZ, tone + SNAP_HZ).sort((a, b) => Math.abs(a.hz - tone) - Math.abs(b.hz - tone))[0]
    if (!near || Math.abs(near.hz - this.channel.tone) <= 3) return false
    this.channel = this.replay(near.hz, this.doneSec, true)     // ya incluye lo que acaba de llegar
    return true
  }

  // Enganchado a algo flojo mientras hay cerca una señal mucho más clara: se
  // cambia. Una estación que copia bien no se abandona por otra más fuerte.
  reconsider() {
    const mine = this.channel.pick.evidence
    if (mine > 60) return
    const best = this.finder.candidates(this.options.minTone, this.options.maxTone)[0]
    if (!best || Math.abs(best.hz - this.channel.tone) < 25) return
    // Con lo que queda sin escribir no bastaría para juzgarla.
    const ch = this.replay(best.hz, Math.min(this.doneSec, this.seconds - 6))
    if (ch.open && ch.pick.evidence > 4 * Math.max(10, mine)) this.channel = ch
  }

  push(samples) {
    const chars = []
    let tail = []
    // Tramos de 0,25 s como mucho, para que buscar y decodificar se alternen.
    const slice = Math.round(this.sampleRate * 0.25)
    for (let i = 0; i < samples.length; i += slice) {
      const x = this.decimator.push(finite(samples.subarray(i, i + slice)))
      const out = this.blanker.push(x)
      this.feed(out.x, out.w)
      const got = this.collect(false)
      chars.push(...got.chars); tail = got.tail
    }
    return { chars, tail }
  }

  feed(x, w) {
    const n = this.hist.length
    let power = 0
    for (let i = 0; i < x.length; i++) {
      const at = (this.total + i) % n
      this.hist[at] = x[i]; this.histW[at] = w ? w[i] : 1
      power += x[i] * x[i]
    }
    if (x.length) this.level = power / x.length
    this.total += x.length
    this.finder.push(x, this.onSpectrum)
    if (!this.snap()) this.channel?.push(x, w)
    if (!this.options.tone && !this.locked && this.seconds - this.lastSearch >= 0.5 && this.seconds > 2) {
      this.lastSearch = this.seconds
      this.search()
    } else if (!this.options.tone && this.locked && this.seconds - this.lastSearch >= 2) {
      this.lastSearch = this.seconds
      this.reconsider()
    }
  }

  collect(final) {
    if (!this.channel) return { chars: [], tail: [] }
    const got = this.channel.read(final)
    if (got.chars.length) this.doneSec = got.chars[got.chars.length - 1].end + this.channel.startSec + 0.05
    // El primer carácter tras volver a sintonizar empieza palabra.
    if (got.chars.length) { if (this.spokeOn && this.spokeOn !== this.channel) got.chars[0].space = true; this.spokeOn = this.channel }
    return got
  }

  finish() {
    const rest = this.blanker.flush()
    this.feed(rest.x, rest.w)
    if (this.channel) this.channel.flush()
    if (!this.options.tone && !this.locked) this.search(true)
    return this.collect(true)
  }

  status() {
    const ch = this.channel, tr = ch?.pick
    return {
      locked: this.locked,
      tone: ch && (this.locked || this.options.tone) ? ch.tone : null,
      wpm: this.locked ? ch.wpm || tr.wpm : this.options.wpm,
      snrDb: this.locked ? ch.snrDb : null,
      evidence: ch?.top?.evidence ?? 0,
      blanked: this.options.blanker && this.blanker.seen ? this.blanker.blanked / this.blanker.seen : 0,
      levelDb: 10 * Math.log10(this.level + 1e-10),
    }
  }

  /** Envolvente, umbral y estado de la llave desde `sinceSec` (reloj del audio). */
  scope(sinceSec, stepSec = 0.01) {
    const ch = this.channel, tr = ch?.pick, out = []
    if (!tr) return out
    const end = ch.startSec + tr.timeOf(tr.t - 1)
    for (let at = Math.max(sinceSec + stepSec, end - 6); at <= end; at += stepSec) {
      const h = Math.round(tr.hopAt(at - ch.startSec))
      if (h < 0 || h >= tr.t || h < tr.t - RING + 1) continue
      const k = h & MASK
      out.push([at, tr.r[k], tr.level[k] / 2, tr.llr[k] > 0 ? 1 : 0])
    }
    return out
  }
}

/** Letras → texto; `prosigns` escribe <AR> <BT> <KN> <AS> en vez de + = ( &. */
const SHARED_PROSIGNS = { '+': '<AR>', '=': '<BT>', '(': '<KN>', '&': '<AS>' }
export const glyph = (c, prosigns = false) => (prosigns && SHARED_PROSIGNS[c.ch]) || c.ch
export function charsToText(chars, { prosigns = false } = {}) {
  return chars.map((c, i) => (c.space && i > 0 ? ' ' : '') + glyph(c, prosigns)).join('')
}

/**
 * Con espaciado Farnsworth la pausa típica entre letras no se conoce hasta tener
 * unas cuantas; las primeras se separan de nuevo cuando ya se sabe.
 */
export function settleSpaces(chars) {
  if (chars.length < 8) return chars
  const gaps = chars.slice(1, 16).map(c => c.gap).filter(g => g !== null && g < 40).sort((a, b) => a - b)
  if (gaps.length < 6) return chars
  const limit = Math.max(4.4, 1.5 * gaps[Math.floor(gaps.length * 0.45)])
  return chars.map((c, i) => i === 0 || i > 12 || c.gap === null || c.space === c.gap > limit ? c : { ...c, space: c.gap > limit })
}

/** Decodifica un audio entero de una vez. */
export function decodeCw(samples, sampleRate, options = {}) {
  const rx = new CwDecoder(sampleRate, options), chars = []
  const chunk = Math.round(sampleRate * 0.25)
  let status = rx.status()
  for (let i = 0; i < samples.length; i += chunk) {
    chars.push(...rx.push(samples.subarray(i, i + chunk)).chars)
    if (rx.locked) status = rx.status()
  }
  chars.push(...rx.finish().chars)
  if (rx.locked) status = rx.status()
  const settled = settleSpaces(chars)
  return { chars: settled, text: charsToText(settled), ...status }
}
