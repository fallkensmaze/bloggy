import { CwDecoder } from './cwDecoder.js'

// Sesión de decodificación, dentro de un Web Worker para no frenar ni el hilo
// de audio ni la página. Pura: `post(mensaje, transfer)` se inyecta.

/** Franja que se manda a la cascada. */
export const VIEW_MIN_HZ = 150, VIEW_MAX_HZ = 1900

export function createCwSession(sampleRate, post, { options = {}, rowSeconds = 0.05, scope = true } = {}) {
  const rx = new CwDecoder(sampleRate, options)
  const { binHz } = rx.finder
  const b0 = Math.floor(VIEW_MIN_HZ / binHz), b1 = Math.min(rx.finder.bins - 1, Math.ceil(VIEW_MAX_HZ / binHz))
  const perRow = Math.max(1, Math.round(rowSeconds / 0.025))
  const peak = new Float32Array(b1 - b0 + 1)
  let frames = 0, floorDb = null, rows = [], tail = [], chars = [], scopeAt = 0, since = 0, finished = false

  rx.onSpectrum = power => {
    for (let k = b0; k <= b1; k++) peak[k - b0] = Math.max(peak[k - b0], power[k])
    if (++frames < perRow) return
    frames = 0
    const db = Array.from(peak, p => 10 * Math.log10(p + 1e-14))
    // El fondo se ajusta solo, para que la cascada no dependa del volumen.
    const median = [...db].sort((a, b) => a - b)[Math.floor(db.length * 0.4)]
    floorDb = floorDb === null ? median : floorDb + 0.04 * (median - floorDb)
    rows.push(Uint8ClampedArray.from(db, v => (v - floorDb + 4) / 42 * 255))
    peak.fill(0)
  }

  function send() {
    const status = rx.status()
    const points = scope ? rx.scope(scopeAt) : []
    if (points.length) scopeAt = points[points.length - 1][0]
    post({ type: 'update', chars, tail, status, rows, binHz, minHz: b0 * binHz, scope: points, seconds: rx.seconds })
    chars = []; rows = []; since = 0
  }

  function take(got) { chars.push(...got.chars); tail = got.tail }

  function push(samples) {
    if (finished) return
    take(rx.push(samples))
    since += samples.length
    if (since >= sampleRate / 10) send()
  }

  function finish() {
    if (finished) return
    take(rx.finish()); finished = true; tail = []
    send()
  }

  return {
    handle(data) {
      if (data?.type === 'pcm') push(data.samples)
      else if (data?.type === 'set') { if (!finished) rx.set(data.changes) }
      else if (data?.type === 'flush') { finish(); post({ type: 'flushed' }) }
    },
    push, finish,
  }
}

/** Audio completo: avisa del avance y entrega la cascada en `viewRows` filas. */
export function decodeWhole(samples, sampleRate, post, { options = {}, viewRows = 160 } = {}) {
  const seconds = samples.length / sampleRate
  const session = createCwSession(sampleRate, post, { options, rowSeconds: Math.max(0.025, seconds / viewRows), scope: false })
  const chunk = Math.round(sampleRate * 0.25)
  for (let i = 0; i < samples.length; i += chunk) {
    session.push(samples.subarray(i, i + chunk))
    post({ type: 'progress', value: Math.min(1, (i + chunk) / samples.length) })
  }
  session.finish()
  post({ type: 'flushed' })
}
