// ── Señal CW de prueba ──────────────────────────────────────────────────────
// Genera Morse con defectos de la vida real para la página /decodificador-morse y sus pruebas.
// La S/R se define como en radio: potencia del tono con la llave pulsada frente
// al ruido contenido en 2500 Hz.
import { morseTimeline } from './morse.js'
import { SNR_REF_HZ } from './cwDecoder.js'

/** Aleatorio reproducible (mulberry32). */
export function seededRandom(seed = 1) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6D2B79F5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
export const gaussian = rnd => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd())

// Suma a `out` una estación. jitter: desviación relativa de cada marca y hueco.
function addStation(out, sr, { text, wpm, effWpm = wpm, tone, amplitude, start = 0, driftHz = 0, jitter = 0, dashRatio = 3, qsbDb = 0, qsbHz = 0.2, rise = 0.005, rnd }) {
  const { events } = morseTimeline(text, { wpm, effWpm })
  const total = out.length / sr, unit = 1.2 / wpm
  const ramp = Math.max(1, Math.round(Math.min(rise, unit / 4) * sr))
  let shift = start, prevEnd = 0
  const vary = d => d * Math.max(0.4, 1 + jitter * gaussian(rnd))
  const marks = events.map(e => {
    const gap = e.start - prevEnd
    prevEnd = e.start + e.dur
    shift += jitter ? vary(gap) : gap
    const from = shift
    const dur = e.symbol === '-' ? unit * dashRatio : e.dur
    shift += jitter ? vary(dur) : dur
    return [from, shift]
  })
  const depth = 1 - 10 ** (-qsbDb / 20)
  for (const [a, b] of marks) {
    const i0 = Math.round(a * sr), i1 = Math.min(out.length, Math.round(b * sr) + ramp)
    for (let i = i0; i < i1; i++) {
      const up = Math.min(1, (i - i0) / ramp), down = Math.min(1, (i1 - i) / ramp), t = i / sr
      const env = (0.5 - 0.5 * Math.cos(Math.PI * up)) * (0.5 - 0.5 * Math.cos(Math.PI * down))
      const fade = 1 - depth * (0.5 - 0.5 * Math.cos(2 * Math.PI * qsbHz * t))
      // Deriva lineal de `driftHz` a lo largo de todo el audio.
      out[i] += amplitude * env * fade * Math.sin(2 * Math.PI * (tone * t + driftHz * t * t / (2 * total)))
    }
  }
  return shift
}

export function cwDuration(text, { wpm = 20, effWpm = wpm, lead = 0.6, trail = 1 } = {}) {
  return lead + morseTimeline(text, { wpm, effWpm }).duration + trail
}

/** Paso banda FIR de fase lineal, como el filtro de SSB de un receptor. */
export function bandpass(x, sr, lo = 300, hi = 2700, ms = 12) {
  const n = Math.round(ms / 1000 * sr) | 1, m = (n - 1) / 2, h = new Float64Array(n)
  const sinc = (f, t) => t === 0 ? 2 * f / sr : Math.sin(2 * Math.PI * f * t / sr) / (Math.PI * t)
  for (let i = 0; i < n; i++) h[i] = (sinc(hi, i - m) - sinc(lo, i - m)) * (0.54 + 0.46 * Math.cos(Math.PI * (i - m) / m))
  const out = new Float32Array(x.length)
  for (let i = 0; i < x.length; i++) {
    let s = 0
    const a = Math.max(0, i + m - x.length + 1), b = Math.min(n - 1, i + m)
    for (let j = a; j <= b; j++) s += h[j] * x[i + m - j]
    out[i] = s
  }
  return out
}

/**
 * impulses: { rate (por segundo), amplitude (veces la del tono) }. Se suman
 * ANTES del filtro de banda, como los recibe un receptor de verdad.
 * qrm: lista de estaciones { text, wpm, offsetHz, db }.
 */
export function synthCw(text, {
  sampleRate = 8000, wpm = 20, effWpm, tone = 650, snrDb = null, lead = 0.6, trail = 1, driftHz = 0,
  jitter = 0, dashRatio = 3, qsbDb = 0, qsbHz = 0.2, qrm = [], impulses = null, bandLimit = false, seed = 1, peak = 0.7, rise = 0.005,
} = {}) {
  const rnd = seededRandom(seed), sr = sampleRate
  const slack = jitter || dashRatio > 3 ? 1.08 + Math.max(0, dashRatio - 3) * 0.12 : 1
  const total = lead + trail + morseTimeline(text, { wpm, effWpm }).duration * slack
  const out = new Float32Array(Math.ceil(total * sr))
  if (text) addStation(out, sr, { text, wpm, effWpm, tone, amplitude: 1, start: lead, driftHz, jitter, dashRatio, qsbDb, qsbHz, rise, rnd })
  for (const q of qrm) addStation(out, sr, { text: q.text, wpm: q.wpm, tone: tone + q.offsetHz, amplitude: 10 ** ((q.db ?? 0) / 20), start: q.start ?? 0.1, rise, rnd })
  if (snrDb !== null) {
    const sigma = Math.sqrt(0.5 / 10 ** (snrDb / 10) * (sr / 2) / SNR_REF_HZ)
    for (let i = 0; i < out.length; i++) out[i] += sigma * gaussian(rnd)
  }
  if (impulses) addImpulses(out, sr, impulses, rnd)
  const y = bandLimit ? bandpass(out, sr) : out
  let max = 0
  for (const v of y) max = Math.max(max, Math.abs(v))
  if (max > 0) for (let i = 0; i < y.length; i++) y[i] *= peak / max
  return y
}

// Chasquidos muy cortos (0,1 ms) de signo y tamaño aleatorios.
function addImpulses(out, sr, { rate = 8, amplitude = 20 }, rnd) {
  const n = Math.max(1, Math.round(sr * 0.0001))
  for (let t = -Math.log(1 - rnd()) / rate; t < out.length / sr; t += -Math.log(1 - rnd()) / rate) {
    const a = amplitude * (0.5 + rnd()) * (rnd() < 0.5 ? -1 : 1), i0 = Math.floor(t * sr)
    for (let i = i0; i < Math.min(out.length, i0 + n); i++) out[i] += a
  }
}

/** Ruido blanco solo, para comprobar que no se inventa texto. */
export function synthNoise(seconds, { sampleRate = 8000, seed = 1, bandLimit = false, rms = 0.1 } = {}) {
  const rnd = seededRandom(seed), x = new Float32Array(Math.round(seconds * sampleRate))
  for (let i = 0; i < x.length; i++) x[i] = rms * gaussian(rnd)
  return bandLimit ? bandpass(x, sampleRate) : x
}
