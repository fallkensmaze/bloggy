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
const HPF_HZ = 400
const HDR_BLOCKS = 256 // ring of 2 ms header blocks (power of two)
const LEAD_BLOCKS = 150 // 300 ms of leader looked at before a start bit
const parity7 = v => { let p = 0; for (; v; v >>= 1) p ^= v & 1; return p }

// Pixel window as a fraction of the pixel: the central half (sharpest) at
// ≥ 16 dB of estimated SNR, widening linearly to two pixels at ≤ 4 dB. Below
// the FM threshold the error of a pixel is set by the samples averaged, not
// by the decoder, so resolution is traded for noise only when noise dominates.
export function pixelWindow(snrDb) { return 0.5 + 1.5 * clamp((16 - snrDb) / 12, 0, 1) }

export class SstvReceiver {
  constructor(sampleRate) {
    if (!(sampleRate >= 8000)) throw new Error('La frecuencia de muestreo debe ser de al menos 8 kHz.')
    this.sampleRate = sampleRate
    this.h = sstvLowpass(sampleRate); this.taps = this.h.length
    // 2nd-order Butterworth high-pass at 400 Hz (bilinear) ahead of the mixer:
    // the short FIR alone rejects 50 Hz mains hum (1650 Hz from the mixer) by
    // only ~16 dB, and room rumble and hum reach a phone microphone. Its phase
    // delay in the SSTV band (~2 samples at 48 kHz, measured on tone steps) is
    // added to the FIR group delay.
    const K = Math.tan(Math.PI * HPF_HZ / sampleRate), nrm = 1 / (1 + Math.SQRT2 * K + K * K)
    this.hb0 = nrm; this.ha1 = 2 * (K * K - 1) * nrm; this.ha2 = (1 - Math.SQRT2 * K + K * K) * nrm
    this.hs1 = 0; this.hs2 = 0
    this.delay = (this.taps - 1) / 2 + Math.round(2 * sampleRate / 48000)
    // Converts the SNR measured after the FIR into SNR in a 3 kHz audio band
    // (white noise): signal A²/2 → A²/4 after mixing, noise σ²·Σh² after the FIR.
    this.snrScale = 2 * this.h.reduce((a, v) => a + v * v, 0) * sampleRate / 6000
    this.bufR = new Float64Array(this.taps * 2); this.bufI = new Float64Array(this.taps * 2); this.bp = 0
    const w = 2 * Math.PI * MIX_HZ / sampleRate
    this.rotC = Math.cos(w); this.rotS = Math.sin(w); this.oc = 1; this.os = 0
    this.zr = 0; this.zi = 0; this.zp = 0; this.level = 0; this.levelAlpha = 1 / sampleRate // ~1 s
    this.freq = new Float32Array(RING); this.pow = new Float32Array(RING); this.n = 0; this.avail = 0
    this.edgeBuf = new Float64Array(Math.ceil(0.05 * sampleRate)); this.visRead = new Float64Array(8)
    this.events = []
    this.bs = 2 * MS * sampleRate
    this.scan = 0
    this.hdr = { n: 0, cls: new Uint8Array(HDR_BLOCKS), m: new Float32Array(HDR_BLOCKS), end: new Float64Array(HDR_BLOCKS) }
    this.vis = null
    this.state = 'idle'; this.lineIndex = 0; this.mode = null; this.image = null; this.offset = 0; this.gain = 1
    this.m2 = 0; this.m4 = 0; this.snrSum = 0; this.snrN = 0; this.window = 0.5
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

  // Estimated SNR (dB in a 3 kHz band) of the image being received, from the
  // envelope moments of the last lines; null when no image is being received.
  get snrDb() {
    if (this.state !== 'image' || !(this.m2 > 0)) return null
    // Constant-envelope signal S plus complex Gaussian noise N:
    // E|z|² = S + N and E|z|⁴ = S² + 4SN + 2N², so S² = 2·M2² − M4.
    const S = Math.sqrt(Math.max(0, 2 * this.m2 * this.m2 - this.m4)), N = this.m2 - S
    return 10 * Math.log10(Math.max(1e-3, S / Math.max(N, this.m2 * 1e-4)) * this.snrScale)
  }

  demod(x, from, to) {
    const { h, taps, bufR, bufI, rotC, rotS, freq, pow, delay, hb0, ha1, ha2 } = this
    const k = this.sampleRate / (2 * Math.PI)
    let { oc, os, bp, zr, zi, zp, level, n, hs1, hs2 } = this
    for (let i = from; i < to; i++) {
      const u = x[i], v = hb0 * u + hs1
      hs1 = -2 * hb0 * u - ha1 * v + hs2; hs2 = hb0 * u - ha2 * v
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
      if (at >= 0) { freq[at & MASK] = f; pow[at & MASK] = p }
      n++
    }
    // Keep the oscillator on the unit circle.
    const g = 1 / Math.hypot(oc, os); oc *= g; os *= g
    Object.assign(this, { oc, os, bp, zr, zi, zp, level, n, hs1, hs2 })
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
  // A reading of the discriminator back to a tone: below the FM threshold
  // every reading is pulled towards the centre of the filter, 1700 Hz, by the
  // contrast gain measured on the VIS header; then the offset is removed.
  tone(f) { return MIX_HZ + (f - MIX_HZ) / this.gain - this.offset }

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

  resetHeader() { this.hdr.n = 0 }

  // 2 ms blocks: L leader (1900 ± 200), B break/bit (900–1500), X other.
  // A candidate start bit is the start of a run of B blocks (two in a row)
  // preceded by a mostly-L leader: ≥ 70 % of the last 300 ms and ≥ 50 % of
  // the 100 ms just before it. The 10 ms break between the two leaders is not
  // required: in a room the echo of the speaker smears it (and the 1200 Hz
  // tail then sprinkles B and X blocks over the start of the second leader),
  // which used to discard the whole header. The history is not cleared by a
  // stray run, so a false candidate inside the leader (which the VIS checks
  // reject) does not hide the real start bit that follows.
  headerBlock(m, start, end) {
    const cls = Math.abs(m - 1900) <= 200 ? 1 : m >= 900 && m <= 1500 ? 2 : 0
    const h = this.hdr, i = h.n++ & (HDR_BLOCKS - 1)
    h.cls[i] = cls; h.m[i] = m; h.end[i] = end
    if (cls !== 2 || h.n < LEAD_BLOCKS + 3) return
    const at = k => (h.n - 1 - k) & (HDR_BLOCKS - 1) // k blocks before the current one
    if (h.cls[at(1)] !== 2 || h.cls[at(2)] === 2) return // only the second B of a run
    let ls = 0, sum = 0, near = 0, lastLEnd = -1
    for (let k = 2; k < LEAD_BLOCKS + 2; k++) {
      const j = at(k)
      if (h.cls[j] !== 1) continue
      ls++; sum += h.m[j]
      if (k < 52) near++
      if (lastLEnd < 0) lastLEnd = h.end[j]
    }
    if (ls < 0.7 * LEAD_BLOCKS || near < 25) return
    const bStart = h.end[at(1)] - this.bs, lead = sum / ls
    this.vis = { t0: (lastLEnd + bStart) / 2, lead, off: clamp(lead - 1900, -150, 150) }
  }

  readVis() {
    const sr = this.sampleRate, { off, lead } = this.vis
    let t0 = this.vis.t0
    if (this.avail < t0 + 1.25 * sr) return false // the bits, and three Martin lines for syncScore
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
    // In a room the echo of the 600 ms leader can hide the start bit, so the
    // run of B blocks found may begin late, up to the first data bit. If the
    // header does not check out where it was found, it is read again at the
    // alignment that makes the bits most decisive (±12 ms in 0.5 ms steps),
    // then one bit earlier; the same checks apply to each try.
    let mode = this.checkVis(t0, lead)
    for (let i = 0; !mode && i < 3; i++) {
      const t1 = i === 0 ? this.alignVis(t0) : i === 1 ? t0 - 30 * MS * sr : this.alignVis(t0 - 30 * MS * sr)
      if (i !== 0 || Math.abs(t1 - t0) >= MS * sr) { mode = this.checkVis(t1, lead); if (mode) t0 = t1 }
    }
    // t0 is the start of the start bit: ten 30 ms bits, then line 0.
    if (mode) this.startImage(mode, t0 + 0.3 * sr)
    return true
  }

  // Sum over the data bits of the distance of each reading to their midpoint:
  // highest where every read window sits inside one bit.
  alignVis(t0) {
    const sr = this.sampleRate, r = this.visRead
    let best = t0, top = -Infinity
    for (let i = 0; i <= 48; i++) {
      const d = (i & 1 ? i + 1 : -i) / 4 // ms: 0, +0.5, −0.5, +1 … ±12; ties keep the nearest
      const t = t0 + d * MS * sr
      let lo = Infinity, hi = -Infinity
      for (let k = 0; k < 8; k++) { r[k] = this.mean(t + ((k + 1.5) * 30 - 10) * MS * sr, t + ((k + 1.5) * 30 + 10) * MS * sr); lo = Math.min(lo, r[k]); hi = Math.max(hi, r[k]) }
      let sc = 0
      for (let k = 0; k < 8; k++) sc += Math.abs(r[k] - (lo + hi) / 2)
      if (sc > top) { top = sc; best = t }
    }
    return best
  }

  // Validates the VIS read with the start bit at t0. Returns the mode, or null.
  // Leaves this.gain and this.offset set for the accepted mode.
  checkVis(t0, lead) {
    const sr = this.sampleRate
    // Below the FM threshold every reading is pulled towards 1700 Hz:
    // f_read ≈ 1700 + g·(f + offset − 1700), with a contrast gain g < 1. So
    // the data bits are split at the midpoint of their own readings (every
    // known VIS has ones and zeros), and g and the offset come from the leader
    // against the mean of the bits, whose true value is known once they are
    // decoded. Without noise g = 1 and this is the plain reading.
    const raw = k => this.mean(t0 + ((k + 0.5) * 30 - 10) * MS * sr, t0 + ((k + 0.5) * 30 + 10) * MS * sr)
    const r = this.visRead
    let lo = Infinity, hi = -Infinity
    for (let k = 0; k < 8; k++) { r[k] = raw(k + 1); lo = Math.min(lo, r[k]); hi = Math.max(hi, r[k]) }
    const thr = (lo + hi) / 2
    let byte = 0, sum = 0
    for (let k = 0; k < 8; k++) { sum += r[k]; if (r[k] < thr) byte |= 1 << k }
    // Soft decision between the known codes (byte with even parity): the score
    // of a code adds each reading's distance to the threshold, signed by the
    // bit the code expects. The best code must be at most one bit from the
    // hard decision, that bit must be unsure, and the runner-up must trail
    // clearly: Robot 36 and Martin M1 are only two bits apart, and a clean
    // header with bad parity or an unknown code is rejected as before.
    let mode = null, top = -Infinity, second = -Infinity, word = 0
    for (const m of BY_VIS.values()) {
      const w = m.vis | parity7(m.vis) << 7
      let sc = 0
      for (let k = 0; k < 8; k++) sc += (w >> k) & 1 ? thr - r[k] : r[k] - thr
      if (sc > top) { second = top; top = sc; mode = m; word = w } else if (sc > second) second = sc
    }
    const diff = byte ^ word
    if (diff & (diff - 1)) return null // two or more bits away
    if (diff && !(Math.abs(r[31 - Math.clz32(diff)] - thr) < 0.25 * (hi - lo))) return null
    if (top - second < 0.5 * (hi - lo)) return null
    // Still close (a clean header leads by twice the spread): let the first
    // three line syncs decide between the two modes.
    if (top - second < 1.5 * (hi - lo)) {
      this.offset = clamp(lead - 1900, -150, 150)
      let other = null, sOther = -Infinity
      for (const m of BY_VIS.values()) if (m !== mode) { const v = this.syncScore(m, t0 + 0.3 * sr); if (v > sOther) { sOther = v; other = m } }
      // Only clear evidence overrides the bits: under a room echo the 1200 Hz
      // syncs can be notched out and both modes score near −1.
      if (sOther > Math.max(-0.5, this.syncScore(mode, t0 + 0.3 * sr) + 0.2)) { mode = other; word = mode.vis | parity7(mode.vis) << 7 }
    }
    let ones = 0
    for (let k = 0; k < 8; k++) ones += (word >> k) & 1
    const g = (lead - sum / 8) / (1900 - (ones * 1100 + (8 - ones) * 1300) / 8)
    if (!(g >= 0.4 && g <= 1.15) || hi - lo < 100 * g || hi - lo > 300 * g) return null
    this.gain = Math.min(1, g); this.offset = clamp((lead - MIX_HZ) / g + MIX_HZ - 1900, -150, 150)
    // Start and stop bits at 1200 Hz: one within 250 Hz, and the stop bit
    // within 500. The start bit is not required: in a room the echo of the
    // 600 ms leader (or a notch at 1200 Hz) can dominate it while the data bits
    // that follow read cleanly.
    const e0 = Math.abs(this.tone(raw(0)) - 1200), e9 = Math.abs(this.tone(raw(9)) - 1200)
    if (e9 > 500 || Math.min(e0, e9) > 250) return null
    for (let k = 0; k < 8; k++) { const f = this.tone(r[k]); if (f < 950 || f > 1450) return null }
    return mode
  }

  // Mean sync-ness (see findEdge) over the central half of the syncs of the
  // first three lines if the picture starting at t were in this mode.
  syncScore(mode, t) {
    const sr = this.sampleRate, S = mode.syncMs * MS * sr, P = mode.lineMs * MS * sr
    let s = 0, n = 0
    for (let i = 0; i < 3; i++) for (let j = Math.ceil(t + i * P + 0.25 * S); j < t + i * P + 0.75 * S; j++) {
      const f = this.freq[j & MASK]; n++
      if (f !== 0) s += clamp((1350 + this.offset - f) / 150, -1, 1)
    }
    return s / n
  }

  startImage(mode, lineStart) {
    this.mode = mode; this.state = 'image'; this.lineIndex = 0
    this.expected = lineStart; this.misses = 0; this.histN = 0; this.histAt = 0
    // Signal power over the VIS (the 300 ms before line 0): a line far below it
    // is the end of the transmission, not a sync buried in echo.
    let p = 0
    const i0 = Math.ceil(lineStart - 0.3 * this.sampleRate), i1 = Math.ceil(lineStart)
    for (let i = i0; i < i1; i++) p += this.pow[i & MASK]
    this.refPow = p / (i1 - i0)
    this.m2 = 0; this.m4 = 0; this.snrSum = 0; this.snrN = 0; this.window = 0.5
    this.image = new Uint8ClampedArray(mode.width * mode.height * 4)
    for (let i = 3; i < this.image.length; i += 4) this.image[i] = 255
    this.ry.fill(128); this.by.fill(128)
    this.events.push({ type: 'start', mode: mode.id, name: mode.name, width: mode.width, height: mode.height, vis: mode.vis, offsetHz: this.offset })
  }

  endImage(complete, at) {
    this.events.push({ type: 'end', complete, mode: this.mode.id, lines: this.lineIndex, snrDb: this.snrN ? this.snrSum / this.snrN : null })
    this.state = 'idle'; this.scan = Math.max(this.scan, at); this.resetHeader()
  }

  // Least-squares line start over the last ≤16 sync edges found. With noisy
  // edges the slope is pulled towards the nominal period, as a prior of
  // ±0.05 % on the clock weighted against the scatter of the edges (λ =
  // σ²/σ_b², at most 20 lines²): a few jittery edges cannot walk the line off
  // the picture, and clean edges keep the plain fit, so a real clock error
  // (0.1 %) is still followed exactly.
  fit() {
    const n = this.histN
    if (n < 4) return null
    let mx = 0, my = 0
    for (let i = 0; i < n; i++) { mx += this.histX[i]; my += this.histY[i] }
    mx /= n; my /= n
    let sxy = 0, sxx = 0
    for (let i = 0; i < n; i++) { const dx = this.histX[i] - mx; sxy += dx * (this.histY[i] - my); sxx += dx * dx }
    const nominal = this.mode.lineMs * MS * this.sampleRate
    let ss = 0
    for (let i = 0; i < n; i++) { const r = this.histY[i] - my - sxy / sxx * (this.histX[i] - mx); ss += r * r }
    const lam = Math.min(20, ss / Math.max(1, n - 2) / (5e-4 * nominal) ** 2)
    // Fewer than eight edges spread over many lines (syncs buried in a room
    // echo, found now and then) cannot tell a clock error from their own
    // jitter: four such edges once slanted a Robot 36 picture by 15 ms. Then
    // the slope is the nominal period and only the origin is fitted.
    const slope = n < 8 && this.histX[(this.histAt + 15) & 15] - this.histX[(this.histAt + 16 - n) & 15] > 2 * n ? nominal : (sxy + lam * nominal) / (sxx + lam)
    if (Math.abs(slope / nominal - 1) > 0.02) return null
    return { a: my - slope * mx, b: slope }
  }

  // Rising edge of the sync pulse in [from, to]. Each sample gets a soft
  // "sync-ness" c(f) = clamp((1350 − f)/150, −1, 1), offset removed (+1 on the
  // 1200 Hz sync, −1 on the porch and picture). The edge is where the mean of
  // c over the sync length before it is highest — a matched filter that the
  // porch, ambiguous in noise, cannot bias — and it counts only if that mean
  // beats the mean over the same length after it by ≥ 0.6 (2 when clean, 0
  // on average for noise). On line 0 the VIS stop bit before the sync is
  // also 1200 Hz, so there the first millisecond after the edge is
  // subtracted. Prefix sums over a preallocated buffer keep it linear; the
  // sub-sample position is the 1350 Hz up-crossing nearest the best candidate.
  findEdge(from, to, S) {
    const { freq, offset: off, edgeBuf: c } = this
    const Si = Math.round(S), P = Math.round(MS * this.sampleRate), first = this.lineIndex === 0
    const j0 = Math.ceil(from), j1 = Math.floor(to), base = j0 - Si
    const len = j1 + Si - base
    if (len + 1 > c.length) return null
    c[0] = 0
    for (let k = 0; k < len; k++) {
      const f = freq[(base + k) & MASK]
      c[k + 1] = c[k] + (f === 0 ? 0 : clamp((1350 + off - f) / 150, -1, 1))
    }
    let best = -Infinity, bj = -1
    for (let j = j0; j <= j1; j++) {
      const k = j - base, pre = (c[k] - c[k - Si]) / Si, score = first ? pre - (c[k + P] - c[k]) / P : pre
      if (pre - (c[k + Si] - c[k]) / Si >= 0.6 && score > best) { best = score; bj = j }
    }
    if (bj < 0) return null
    const r = Math.round(0.3 * MS * this.sampleRate)
    for (let d = 0; d <= r; d++) for (let s = -1; s <= 1; s += 2) {
      const j = bj + s * d, g = freq[j & MASK] - off, gp = freq[(j - 1) & MASK] - off
      if (freq[j & MASK] !== 0 && freq[(j - 1) & MASK] !== 0 && g >= 1350 && gp < 1350) return j - 1 + (1350 - gp) / (g - gp)
    }
    return bj
  }

  decodeLine() {
    const sr = this.sampleRate, mode = this.mode
    const S = mode.syncMs * MS * sr, nominal = mode.lineMs * MS * sr
    const e = this.expected
    if (this.avail < e + nominal + 25 * MS * sr) return false
    let fit = this.fit()
    // Search around the fitted line once there is one, else widely around the expected start.
    const pred = fit ? fit.a + fit.b * this.lineIndex + S : null
    const edge = pred === null ? this.findEdge(e + S - 6 * MS * sr, e + S + 10 * MS * sr, S) : this.findEdge(pred - 1.5 * MS * sr, pred + 1.5 * MS * sr, S)
    let start = null
    if (edge !== null) {
      start = edge - S
      if (fit && Math.abs(start - (fit.a + fit.b * this.lineIndex)) > 1.5 * MS * sr) start = null // outlier
    }
    if (start === null) {
      // Twelve lines without a sync end the image only if the signal is gone
      // (below −13 dB of the header). In a room the echo of the picture can
      // bury every 1200 Hz sync while the picture itself is still readable:
      // then the lines run on at the fitted or nominal period.
      if (++this.misses > 12 && this.linePower(e, nominal) < 0.05 * this.refPow) { this.events.push({ type: 'lost', mode: mode.id, lines: this.lineIndex }); this.endImage(false, e); return true }
    } else {
      this.misses = 0
      this.histX[this.histAt] = this.lineIndex; this.histY[this.histAt] = start
      this.histAt = (this.histAt + 1) & 15; this.histN = Math.min(16, this.histN + 1)
      fit = this.fit()
    }
    const lineStart = fit ? fit.a + fit.b * this.lineIndex : start ?? e
    const period = fit ? fit.b : nominal
    this.measureSnr(lineStart, period)
    // Inside the line, positions stretch with the measured period: with a
    // sound-card clock error the last channel of a Martin line would otherwise
    // land most of a pixel off.
    const ms = MS * sr * period / nominal
    if (mode.id === 'robot36') this.robotLine(lineStart, ms); else this.martinLine(lineStart, ms)
    this.expected = lineStart + period
    if (++this.lineIndex === mode.height) this.endImage(true, this.expected)
    return true
  }

  linePower(t, period) {
    const i0 = Math.ceil(t), i1 = Math.ceil(t + period)
    let s = 0
    for (let i = i0; i < i1; i++) s += this.pow[i & MASK]
    return s / (i1 - i0)
  }

  // Envelope moments of the line, averaged over the last lines (≈3), give the
  // SNR estimate and from it the pixel window. Only samples of this line are
  // read, so the result does not depend on how the input was split in blocks.
  measureSnr(t, period) {
    const { pow } = this, i0 = Math.ceil(t), i1 = Math.ceil(t + period)
    let s = 0, q = 0
    for (let i = i0; i < i1; i++) { const p = pow[i & MASK]; s += p; q += p * p }
    const m2 = s / (i1 - i0), m4 = q / (i1 - i0), a = this.m2 > 0 ? 0.3 : 1
    this.m2 += a * (m2 - this.m2); this.m4 += a * (m4 - this.m4)
    const snr = this.snrDb
    if (snr === null) return // silent line: keep the last window
    this.snrSum += snr; this.snrN++
    this.window = pixelWindow(snr)
  }

  // Pixel value 0..1 of pixel k among n spread over [t, t + dur): robust mean
  // over a window centred on the pixel, `this.window` pixels wide.
  scanLine(t, dur, n, out, scale) {
    const w = dur / n, m = (1 - this.window) / 2
    for (let k = 0; k < n; k++) {
      const a = t + k * w
      out[k] = clamp((this.tone(this.mean(a + m * w, a + (1 - m) * w)) - 1500) / 800, 0, 1) * scale
    }
  }

  robotLine(L0, ms) {
    const y = this.lineIndex, odd = y & 1
    const luma = this.yRows[odd]
    this.scanLine(L0 + (9 + R36.porch) * ms, R36.y * ms, 320, luma, 255)
    const sepAt = L0 + (9 + R36.porch + R36.y) * ms
    const isBy = this.tone(this.mean(sepAt + 0.5 * ms, sepAt + 4 * ms)) > 1900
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
