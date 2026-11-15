// SSTV (slow-scan television) for Robot 36 Color and Martin M1: encoder and a
// streaming receiver. Pure and sample-rate agnostic, like aprsModem.js, so the
// same code runs in the AudioWorklet, on decoded audio files and in the Node
// suite. Pixel frequency is 1500 Hz (black) … 2300 Hz (white).

const MS = 0.001

export const SSTV_MODES = Object.freeze({
  robot36: Object.freeze({ id: 'robot36', name: 'Robot 36 Color', vis: 8, width: 320, height: 240, lineMs: 150, syncMs: 9 }),
  martin1: Object.freeze({ id: 'martin1', name: 'Martin M1', vis: 44, width: 320, height: 256, lineMs: 446.446, syncMs: 4.862 })
})
const BY_VIS = new Map(Object.values(SSTV_MODES).map(m => [m.vis, m]))

// Robot 36 timing inside one 150 ms line.
const R36 = { porch: 3, y: 88, sep: 4.5, porch2: 1.5, chroma: 44 }
// Martin M1: sync, then porch / G / sep / B / sep / R / sep.
const M1 = { porch: 0.572, scan: 146.432 }
export const HEADER_SECONDS = 0.3 + 0.01 + 0.3 + 0.03 * 10

const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v
const pixelHz = v => 1500 + 800 * v // v in 0..1

// BT.601 limited range, as Robot 36 transmits it.
export function rgbToYuv(r, g, b) {
  return [16 + (65.738 * r + 129.057 * g + 25.064 * b) / 256,
    128 + (112.439 * r - 94.154 * g - 18.285 * b) / 256,
    128 + (-37.945 * r - 74.494 * g + 112.439 * b) / 256]
}
export function yuvToRgb(y, ry, by) {
  const c = 298.082 * (y - 16)
  return [clamp((c + 408.583 * (ry - 128)) / 256, 0, 255),
    clamp((c - 100.291 * (by - 128) - 208.120 * (ry - 128)) / 256, 0, 255),
    clamp((c + 516.411 * (by - 128)) / 256, 0, 255)]
}

// Nearest-neighbour resample so any RGBA image fits the mode; pages already
// prepare the exact size, this only keeps the encoder total.
function fitImage(image, width, height) {
  if (!image || !image.data || !(image.width > 0) || !(image.height > 0)) throw new Error('Imagen no válida.')
  if (image.width === width && image.height === height) return image.data
  const out = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const sx = Math.min(image.width - 1, Math.floor(x * image.width / width)), sy = Math.min(image.height - 1, Math.floor(y * image.height / height))
    const i = (y * width + x) * 4, j = (sy * image.width + sx) * 4
    out[i] = image.data[j]; out[i + 1] = image.data[j + 1]; out[i + 2] = image.data[j + 2]; out[i + 3] = 255
  }
  return out
}

// Header and lines as a list of segments: { hz, s } for a tone or
// { px: Float32Array of frequencies, s } for a scan. `vis` and `parity`
// override the header so the suite can send unknown codes and bad parity.
export function sstvSegments(image, modeId, { vis, parity } = {}) {
  const mode = SSTV_MODES[modeId]
  if (!mode) throw new Error(`Modo SSTV desconocido: ${modeId}`)
  const data = fitImage(image, mode.width, mode.height)
  const W = mode.width
  const segs = [{ hz: 1900, s: 0.3 }, { hz: 1200, s: 0.01 }, { hz: 1900, s: 0.3 }, { hz: 1200, s: 0.03 }]
  const code = vis ?? mode.vis
  let ones = 0
  for (let k = 0; k < 7; k++) { const bit = (code >> k) & 1; ones += bit; segs.push({ hz: bit ? 1100 : 1300, s: 0.03 }) }
  const p = parity ?? (ones & 1)
  segs.push({ hz: p ? 1100 : 1300, s: 0.03 }, { hz: 1200, s: 0.03 })

  if (mode.id === 'robot36') {
    const yuv = new Float32Array(W * mode.height * 3)
    for (let i = 0; i < W * mode.height; i++) yuv.set(rgbToYuv(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]), i * 3)
    for (let y = 0; y < mode.height; y++) {
      const luma = new Float32Array(W), chroma = new Float32Array(W / 2)
      for (let x = 0; x < W; x++) luma[x] = pixelHz(yuv[(y * W + x) * 3] / 255)
      const odd = y & 1, pair = y - odd, c = odd ? 2 : 1 // odd lines carry B-Y, even R-Y
      for (let x = 0; x < W / 2; x++) {
        let sum = 0
        for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) sum += yuv[((Math.min(pair + dy, mode.height - 1)) * W + 2 * x + dx) * 3 + c]
        chroma[x] = pixelHz(sum / 4 / 255)
      }
      segs.push({ hz: 1200, s: mode.syncMs * MS }, { hz: 1500, s: R36.porch * MS }, { px: luma, s: R36.y * MS },
        { hz: odd ? 2300 : 1500, s: R36.sep * MS }, { hz: 1900, s: R36.porch2 * MS }, { px: chroma, s: R36.chroma * MS })
    }
  } else {
    for (let y = 0; y < mode.height; y++) {
      const ch = [1, 2, 0].map(c => { const a = new Float32Array(W); for (let x = 0; x < W; x++) a[x] = pixelHz(data[(y * W + x) * 4 + c] / 255); return a })
      segs.push({ hz: 1200, s: mode.syncMs * MS }, { hz: 1500, s: M1.porch * MS }, { px: ch[0], s: M1.scan * MS }, { hz: 1500, s: M1.porch * MS },
        { px: ch[1], s: M1.scan * MS }, { hz: 1500, s: M1.porch * MS }, { px: ch[2], s: M1.scan * MS }, { hz: 1500, s: M1.porch * MS })
    }
  }
  return segs
}

// Continuous-phase FM synthesis. Segment limits come from the exact running
// time in floating point, never from per-segment rounding, so a 2-minute
// Martin frame does not drift by thousands of rounding errors.
export function synthesizeSegments(segs, { sampleRate = 48000, amplitude = 0.6, offsetHz = 0, lead = 0.2, tail = 0.2 } = {}) {
  const body = segs.reduce((a, g) => a + g.s, 0)
  const out = new Float32Array(Math.ceil((lead + body + tail) * sampleRate))
  const k = 2 * Math.PI / sampleRate
  let t0 = lead, phase = 0, s = Math.ceil(lead * sampleRate)
  for (const g of segs) {
    const t1 = t0 + g.s, end = t1 * sampleRate
    for (; s < end && s < out.length; s++) {
      let hz = g.hz
      if (g.px) hz = g.px[Math.min(g.px.length - 1, Math.floor((s / sampleRate - t0) / g.s * g.px.length))]
      out[s] = amplitude * Math.sin(phase)
      phase += k * (hz + offsetHz); if (phase > 2 * Math.PI) phase -= 2 * Math.PI
    }
    t0 = t1
  }
  return out
}

export function encodeSstv(image, modeId, options = {}) {
  const { vis, parity, ...synth } = options
  return synthesizeSegments(sstvSegments(image, modeId, { vis, parity }), synth)
}

// 16-bit PCM mono WAV.
export function encodeWav(samples, sampleRate) {
  const bytes = new Uint8Array(44 + samples.length * 2), v = new DataView(bytes.buffer)
  const str = (o, s) => { for (let i = 0; i < s.length; i++) bytes[o + i] = s.charCodeAt(i) }
  str(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ')
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sampleRate, true)
  v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, samples.length * 2, true)
  for (let i = 0; i < samples.length; i++) v.setInt16(44 + i * 2, Math.round(clamp(samples[i], -1, 1) * 32767), true)
  return bytes
}

// Complex low-pass applied after mixing with 1700 Hz: windowed sinc with a
// Blackman window, cut-off about 1000 Hz, 1.5 ms long and odd so its group
// delay is a whole number of samples. A moving average would leave hundreds of
// hertz of ripple from the 3400 Hz image.
export function sstvLowpass(sampleRate, cutoff = 1000) {
  let n = Math.round(1.5 * MS * sampleRate); if (n % 2 === 0) n++
  const h = new Float64Array(n), m = (n - 1) / 2
  let sum = 0
  for (let i = 0; i < n; i++) {
    const x = i - m
    const sinc = x === 0 ? 2 * cutoff / sampleRate : Math.sin(2 * Math.PI * cutoff * x / sampleRate) / (Math.PI * x)
    const w = 0.42 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1)) + 0.08 * Math.cos(4 * Math.PI * i / (n - 1))
    h[i] = sinc * w; sum += h[i]
  }
  for (let i = 0; i < n; i++) h[i] /= sum
  return h
}

const RING = 1 << 17, MASK = RING - 1 // ≈2.7 s at 48 kHz of instantaneous frequency
const CHUNK = 2048 // analysis runs at least this often, whatever the push size
const MIX_HZ = 1700

export class SstvReceiver {
  constructor(sampleRate) {
    if (!(sampleRate >= 8000)) throw new Error('La frecuencia de muestreo debe ser de al menos 8 kHz.')
    this.sampleRate = sampleRate
    this.h = sstvLowpass(sampleRate); this.taps = this.h.length; this.delay = (this.taps - 1) / 2
    this.bufR = new Float64Array(this.taps * 2); this.bufI = new Float64Array(this.taps * 2); this.bp = 0
    const w = 2 * Math.PI * MIX_HZ / sampleRate
    this.rotC = Math.cos(w); this.rotS = Math.sin(w); this.oc = 1; this.os = 0
    this.zr = 0; this.zi = 0; this.zp = 0; this.level = 0; this.levelAlpha = 1 / sampleRate // ~1 s
    this.freq = new Float32Array(RING); this.n = 0; this.avail = 0
    this.events = []
    this.bs = 2 * MS * sampleRate
    this.scan = 0
    this.hdr = { phase: 0, l1: 0, x: 0, b: 0, l2: 0, sum: 0, cnt: 0, lastLEnd: 0 }
    this.vis = null
    this.state = 'idle'; this.lineIndex = 0; this.mode = null; this.image = null; this.offset = 0
    this.histX = new Float64Array(16); this.histY = new Float64Array(16); this.histN = 0; this.histAt = 0
    this.yRows = [new Float32Array(320), new Float32Array(320)]
    this.ry = new Float32Array(160).fill(128); this.by = new Float32Array(160).fill(128)
  }

  // Feeds mono samples. Returns the events produced, in an array that is
  // reused by the next call: consume or copy it first. `rows` carries a view
  // into `image`, which is replaced (not overwritten) when a new image starts.
  push(samples) {
    this.events.length = 0
    for (let i = 0; i < samples.length; i += CHUNK) { this.demod(samples, i, Math.min(samples.length, i + CHUNK)); this.analyze() }
    return this.events
  }
  // End of input: pads with silence so the filter and the last line drain,
  // then closes an image still being received as incomplete.
  finish() {
    this.events.length = 0
    const pad = new Float32Array(Math.ceil(this.sampleRate * 0.2))
    for (let i = 0; i < pad.length; i += CHUNK) { this.demod(pad, i, Math.min(pad.length, i + CHUNK)); this.analyze() }
    if (this.state === 'image') this.endImage(false, this.expected)
    this.vis = null; this.state = 'idle'
    return this.events
  }

  demod(x, from, to) {
    const { h, taps, bufR, bufI, rotC, rotS, freq, delay } = this
    const k = this.sampleRate / (2 * Math.PI)
    let { oc, os, bp, zr, zi, zp, level, n } = this
    for (let i = from; i < to; i++) {
      const v = x[i]
      bp = bp === 0 ? taps - 1 : bp - 1
      bufR[bp] = bufR[bp + taps] = v * oc; bufI[bp] = bufI[bp + taps] = -v * os
      const c = oc * rotC - os * rotS; os = os * rotC + oc * rotS; oc = c
      let yr = 0, yi = 0
      for (let j = 0; j < taps; j++) { yr += h[j] * bufR[bp + j]; yi += h[j] * bufI[bp + j] }
      const p = yr * yr + yi * yi
      level += this.levelAlpha * (p - level)
      // Silence (or a dropout far below the recent level) has no frequency:
      // mark it 0 before atan2 turns rounding noise into random tones.
      let f = 0
      const floor = Math.max(1e-10, level * 1e-3)
      if (p > floor && zp > floor) f = Math.atan2(yi * zr - yr * zi, yr * zr + yi * zi) * k + MIX_HZ
      zr = yr; zi = yi; zp = p
      const at = n - delay
      if (at >= 0) freq[at & MASK] = f
      n++
    }
    // Keep the oscillator on the unit circle.
    const g = 1 / Math.hypot(oc, os); oc *= g; os *= g
    Object.assign(this, { oc, os, bp, zr, zi, zp, level, n })
    this.avail = Math.max(0, n - delay)
  }

  // Robust mean of the frequency over samples [a, b): mean, then the mean of
  // the samples within 1.5σ of it. No arrays are created.
  mean(a, b) {
    const { freq } = this
    let i0 = Math.ceil(a), i1 = Math.ceil(b)
    if (i1 <= i0) { i0 = Math.round(a); i1 = i0 + 1 }
    let s = 0, q = 0
    for (let i = i0; i < i1; i++) { const f = freq[i & MASK]; s += f; q += f * f }
    const cnt = i1 - i0, m = s / cnt, sd = Math.sqrt(Math.max(0, q / cnt - m * m)), lim = Math.max(1.5 * sd, 20)
    let s2 = 0, c2 = 0
    for (let i = i0; i < i1; i++) { const f = freq[i & MASK]; if (Math.abs(f - m) <= lim) { s2 += f; c2++ } }
    return c2 ? s2 / c2 : m
  }

  analyze() {
    for (;;) {
      if (this.state === 'image') { if (!this.decodeLine()) return; continue }
      if (this.vis) { if (!this.readVis()) return; continue }
      const end = this.scan + this.bs
      if (end > this.avail) return
      if (this.scan < this.avail - RING / 2) { this.scan = this.avail - RING / 2; this.resetHeader(); continue } // fell behind: skip
      const m = this.mean(this.scan, end)
      this.headerBlock(m, this.scan, end)
      this.scan = end
    }
  }

  resetHeader() { Object.assign(this.hdr, { phase: 0, l1: 0, x: 0, b: 0, l2: 0, sum: 0, cnt: 0 }) }

  // 2 ms blocks: L leader (1900 ± 200), B break/bit (900–1500), X other.
  // ≥100 ms L, a 3–12 block break, ≥100 ms L, then B is the start bit.
  headerBlock(m, start, end) {
    const cls = Math.abs(m - 1900) <= 200 ? 'L' : m >= 900 && m <= 1500 ? 'B' : 'X'
    const h = this.hdr
    if (h.phase === 0) {
      if (cls === 'L') { h.l1++; h.x = 0 } else if (cls === 'X') { if (!(h.l1 > 0 && ++h.x <= 2)) { h.l1 = 0; h.x = 0 } }
      else if (h.l1 >= 50) { h.phase = 1; h.b = 1; h.x = 0 } else { h.l1 = 0; h.x = 0 }
    } else if (h.phase === 1) {
      if (cls === 'B') { if (++h.b > 12) this.resetHeader() } else if (cls === 'X') { if (++h.x > 2) this.resetHeader() }
      else if (h.b >= 3) Object.assign(h, { phase: 2, l2: 1, sum: m, cnt: 1, lastLEnd: end, x: 0 })
      else { this.resetHeader(); h.l1 = 1 }
    } else {
      if (cls === 'L') { h.l2++; h.sum += m; h.cnt++; h.lastLEnd = end; h.x = 0 }
      else if (cls === 'X') { if (++h.x > 2) this.resetHeader() }
      else if (h.l2 >= 50) {
        this.vis = { t0: (h.lastLEnd + start) / 2, off: clamp(h.sum / h.cnt - 1900, -150, 150) }
        this.resetHeader()
      } else this.resetHeader()
    }
  }

  readVis() {
    const sr = this.sampleRate, { off } = this.vis
    let t0 = this.vis.t0
    if (this.avail < t0 + 0.32 * sr) return false
    this.vis = null
    // Refine t0 on the 1550 Hz crossing (midpoint of 1900 → 1200) nearest the coarse estimate.
    let best = null
    for (let i = Math.ceil(t0 - 4 * MS * sr); i <= t0 + 4 * MS * sr; i++) {
      const a = this.freq[(i - 1) & MASK] - off, b = this.freq[i & MASK] - off
      if (a >= 1550 && b < 1550 && b > -off) {
        const t = i - 1 + (a - 1550) / (a - b)
        if (best === null || Math.abs(t - t0) < Math.abs(best - t0)) best = t
      }
    }
    if (best !== null) t0 = best
    const bit = k => this.mean(t0 + ((k + 0.5) * 30 - 6) * MS * sr, t0 + ((k + 0.5) * 30 + 6) * MS * sr) - off
    const startBit = bit(0), stopBit = bit(9)
    if (Math.abs(startBit - 1200) > 150 || Math.abs(stopBit - 1200) > 150) return true
    let code = 0, ones = 0
    for (let k = 0; k < 8; k++) {
      const f = bit(k + 1)
      if (f < 1000 || f > 1400) return true
      if (f < 1200) { ones++; if (k < 7) code |= 1 << k }
    }
    if (ones & 1) return true // even parity
    const mode = BY_VIS.get(code)
    if (!mode) return true
    // t0 is the start of the start bit: ten 30 ms bits, then line 0.
    this.startImage(mode, t0 + 0.3 * sr, off)
    return true
  }

  startImage(mode, lineStart, off) {
    this.mode = mode; this.offset = off; this.state = 'image'; this.lineIndex = 0
    this.expected = lineStart; this.misses = 0; this.histN = 0; this.histAt = 0
    this.image = new Uint8ClampedArray(mode.width * mode.height * 4)
    for (let i = 3; i < this.image.length; i += 4) this.image[i] = 255
    this.ry.fill(128); this.by.fill(128)
    this.events.push({ type: 'start', mode: mode.id, name: mode.name, width: mode.width, height: mode.height, vis: mode.vis, offsetHz: off })
  }

  endImage(complete, at) {
    this.events.push({ type: 'end', complete, mode: this.mode.id, lines: this.lineIndex })
    this.state = 'idle'; this.scan = Math.max(this.scan, at); this.resetHeader()
  }

  // Least-squares line start over the last ≤16 sync edges found.
  fit() {
    const n = this.histN
    if (n < 4) return null
    let mx = 0, my = 0
    for (let i = 0; i < n; i++) { mx += this.histX[i]; my += this.histY[i] }
    mx /= n; my /= n
    let sxy = 0, sxx = 0
    for (let i = 0; i < n; i++) { const dx = this.histX[i] - mx; sxy += dx * (this.histY[i] - my); sxx += dx * dx }
    const nominal = this.mode.lineMs * MS * this.sampleRate
    const slope = sxx > 0 ? sxy / sxx : nominal
    if (Math.abs(slope / nominal - 1) > 0.02) return null
    return { a: my - slope * mx, b: slope }
  }

  // Rising edge of the sync pulse: first upward crossing of 1350 Hz (offset
  // removed) preceded by ≥60 % of a sync length in the sync band and followed
  // by ≥60 % of 0.5 ms above it.
  findEdge(from, to, S) {
    const { freq, offset: off } = this
    const post = Math.max(2, Math.round(0.5 * MS * this.sampleRate))
    for (let j = Math.ceil(from); j <= to; j++) {
      const g = freq[j & MASK] - off, gp = freq[(j - 1) & MASK] - off
      if (freq[j & MASK] === 0 || g < 1350 || gp >= 1350) continue
      let below = 0
      for (let i = j - Math.round(S); i < j; i++) { const f = freq[i & MASK]; if (f !== 0 && f - off > 900 && f - off < 1350) below++ }
      if (below < 0.6 * S) continue
      let above = 0
      for (let i = j; i < j + post; i++) if (freq[i & MASK] - off >= 1350) above++
      if (above < 0.6 * post) continue
      return freq[(j - 1) & MASK] === 0 ? j : j - 1 + (1350 - gp) / (g - gp)
    }
    return null
  }

  decodeLine() {
    const sr = this.sampleRate, mode = this.mode
    const S = mode.syncMs * MS * sr, nominal = mode.lineMs * MS * sr
    const e = this.expected
    if (this.avail < e + nominal + 25 * MS * sr) return false
    let fit = this.fit()
    const edge = this.findEdge(e + S - 6 * MS * sr, e + S + 10 * MS * sr, S)
    let start = null
    if (edge !== null) {
      start = edge - S
      if (fit && Math.abs(start - (fit.a + fit.b * this.lineIndex)) > 1.5 * MS * sr) start = null // outlier
    }
    if (start === null) {
      if (++this.misses > 12) { this.events.push({ type: 'lost', mode: mode.id, lines: this.lineIndex }); this.endImage(false, e); return true }
    } else {
      this.misses = 0
      this.histX[this.histAt] = this.lineIndex; this.histY[this.histAt] = start
      this.histAt = (this.histAt + 1) & 15; this.histN = Math.min(16, this.histN + 1)
      fit = this.fit()
    }
    const lineStart = fit ? fit.a + fit.b * this.lineIndex : start ?? e
    const period = fit ? fit.b : nominal
    // Inside the line, positions stretch with the measured period: with a
    // sound-card clock error the last channel of a Martin line would otherwise
    // land most of a pixel off.
    const ms = MS * sr * period / nominal
    if (mode.id === 'robot36') this.robotLine(lineStart, ms); else this.martinLine(lineStart, ms)
    this.expected = lineStart + period
    if (++this.lineIndex === mode.height) this.endImage(true, this.expected)
    return true
  }

  // Pixel value 0..1 of pixel k among n spread over [t, t + dur): central 50 %.
  scanLine(t, dur, n, out, scale) {
    const w = dur / n, off = this.offset
    for (let k = 0; k < n; k++) {
      const a = t + k * w
      out[k] = clamp((this.mean(a + 0.25 * w, a + 0.75 * w) - off - 1500) / 800, 0, 1) * scale
    }
  }

  robotLine(L0, ms) {
    const y = this.lineIndex, odd = y & 1
    const luma = this.yRows[odd]
    this.scanLine(L0 + (9 + R36.porch) * ms, R36.y * ms, 320, luma, 255)
    const sepAt = L0 + (9 + R36.porch + R36.y) * ms
    const isBy = this.mean(sepAt + 1.5 * ms, sepAt + 3 * ms) - this.offset > 1900
    this.scanLine(L0 + (9 + R36.porch + R36.y + R36.sep + R36.porch2) * ms, R36.chroma * ms, 160, isBy ? this.by : this.ry, 255)
    if (!odd) return
    const img = this.image, W = 320
    for (let r = 0; r < 2; r++) {
      const row = this.yRows[r], base = (y - 1 + r) * W * 4
      for (let x = 0; x < W; x++) {
        const c = x >> 1, l = 298.082 * (row[x] - 16), u = this.by[c] - 128, v = this.ry[c] - 128, i = base + x * 4
        img[i] = (l + 408.583 * v) / 256
        img[i + 1] = (l - 100.291 * u - 208.120 * v) / 256
        img[i + 2] = (l + 516.411 * u) / 256
      }
    }
    this.events.push({ type: 'rows', y0: y - 1, y1: y + 1, rgba: img.subarray((y - 1) * W * 4, (y + 1) * W * 4) })
  }

  martinLine(L0, ms) {
    const y = this.lineIndex, W = 320, row = this.yRows[0]
    const img = this.image, base = y * W * 4
    const starts = [4.862 + M1.porch, 4.862 + 2 * M1.porch + M1.scan, 4.862 + 3 * M1.porch + 2 * M1.scan]
    const channel = [1, 2, 0] // G, B, R
    for (let c = 0; c < 3; c++) {
      this.scanLine(L0 + starts[c] * ms, M1.scan * ms, W, row, 255)
      for (let x = 0; x < W; x++) img[base + x * 4 + channel[c]] = row[x]
    }
    this.events.push({ type: 'rows', y0: y, y1: y + 1, rgba: img.subarray(base, base + W * 4) })
  }
}
