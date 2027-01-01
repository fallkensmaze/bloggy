// SSTV (slow-scan television) encoder and streaming receiver for Robot 36/72,
// Martin M1/M2, Scottie S1/S2 and PD90/120/180. Pure and sample-rate agnostic, like
// aprsModem.js, so the same code runs in the AudioWorklet, on decoded audio
// files and in the Node suite. Pixel frequency is 1500 Hz (black) … 2300 Hz (white).

const MS = 0.001

export const SSTV_MODES = Object.freeze({
  robot36: Object.freeze({
    id: 'robot36', name: 'Robot 36 Color', vis: 8, width: 320, height: 240,
    scanLines: 240, rowsPerLine: 1, lineMs: 150, syncMs: 9, preSyncMs: 0, syncOffsetMs: 0, family: 'robot36'
  }),
  robot72: Object.freeze({
    id: 'robot72', name: 'Robot 72 Color', vis: 12, width: 320, height: 240,
    scanLines: 240, rowsPerLine: 1, lineMs: 300, syncMs: 9, preSyncMs: 0, syncOffsetMs: 0, family: 'robot72'
  }),
  martin1: Object.freeze({
    id: 'martin1', name: 'Martin M1', vis: 44, width: 320, height: 256,
    scanLines: 256, rowsPerLine: 1, lineMs: 446.446, syncMs: 4.862, preSyncMs: 0, syncOffsetMs: 0,
    porchMs: 0.572, scanMs: 146.432, family: 'martin'
  }),
  martin2: Object.freeze({
    id: 'martin2', name: 'Martin M2', vis: 40, width: 320, height: 256,
    scanLines: 256, rowsPerLine: 1, lineMs: 226.798, syncMs: 4.862, preSyncMs: 0, syncOffsetMs: 0,
    porchMs: 0.572, scanMs: 73.216, family: 'martin'
  }),
  scottie1: Object.freeze({
    id: 'scottie1', name: 'Scottie S1', vis: 60, width: 320, height: 256,
    scanLines: 256, rowsPerLine: 1, lineMs: 428.22, syncMs: 9, preSyncMs: 9, syncOffsetMs: 279.48,
    porchMs: 1.5, scanMs: 138.24, family: 'scottie'
  }),
  scottie2: Object.freeze({
    id: 'scottie2', name: 'Scottie S2', vis: 56, width: 320, height: 256,
    scanLines: 256, rowsPerLine: 1, lineMs: 277.692, syncMs: 9, preSyncMs: 9, syncOffsetMs: 179.128,
    porchMs: 1.5, scanMs: 88.064, family: 'scottie'
  }),
  pd90: Object.freeze({
    id: 'pd90', name: 'PD 90', vis: 99, width: 320, height: 256,
    scanLines: 128, rowsPerLine: 2, lineMs: 703.04, syncMs: 20, preSyncMs: 0, syncOffsetMs: 0,
    porchMs: 2.08, scanMs: 170.24, family: 'pd'
  }),
  pd120: Object.freeze({
    id: 'pd120', name: 'PD 120', vis: 95, width: 640, height: 496,
    scanLines: 248, rowsPerLine: 2, lineMs: 508.48, syncMs: 20, preSyncMs: 0, syncOffsetMs: 0,
    porchMs: 2.08, scanMs: 121.6, family: 'pd'
  }),
  pd180: Object.freeze({
    id: 'pd180', name: 'PD 180', vis: 96, width: 640, height: 496,
    scanLines: 248, rowsPerLine: 2, lineMs: 754.24, syncMs: 20, preSyncMs: 0, syncOffsetMs: 0,
    porchMs: 2.08, scanMs: 183.04, family: 'pd'
  })
})
const BY_VIS = new Map(Object.values(SSTV_MODES).map(m => [m.vis, m]))

// Robot 36 timing inside one 150 ms line.
const R36 = { porch: 3, y: 88, sep: 4.5, porch2: 1.5, chroma: 44 }
// Robot 72 timing inside one 300 ms line: sync 9 + porch 3 + Y 138 + sep 4.5 + porch 1.5 + RY 69 + sep 4.5 + porch 1.5 + BY 69.
const R72 = { porch: 3, y: 138, sep: 4.5, porch2: 1.5, chroma: 69 }
export const HEADER_SECONDS = 0.3 + 0.01 + 0.3 + 0.03 * 10

export function modeDurationSeconds(mode) {
  return HEADER_SECONDS + ((mode.preSyncMs || 0) + (mode.scanLines || mode.height) * mode.lineMs) * MS
}

const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v
const pixelHz = v => 1500 + 800 * v // v in 0..1

// BT.601 limited range, as Robot and PD modes transmit it.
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
export function sstvSegments(image, modeId, { vis, parity, wakeTone = 0 } = {}) {
  const mode = SSTV_MODES[modeId]
  if (!mode) throw new Error(`Modo SSTV desconocido: ${modeId}`)
  const data = fitImage(image, mode.width, mode.height)
  const W = mode.width
  const segs = []
  if (wakeTone > 0) segs.push({ hz: 1900, s: wakeTone }, { hz: 1500, s: 0.02 })
  segs.push({ hz: 1900, s: 0.3 }, { hz: 1200, s: 0.01 }, { hz: 1900, s: 0.3 }, { hz: 1200, s: 0.03 })
  const code = vis ?? mode.vis
  let ones = 0
  for (let k = 0; k < 7; k++) { const bit = (code >> k) & 1; ones += bit; segs.push({ hz: bit ? 1100 : 1300, s: 0.03 }) }
  const p = parity ?? (ones & 1)
  segs.push({ hz: p ? 1100 : 1300, s: 0.03 }, { hz: 1200, s: 0.03 })

  if (mode.family === 'robot36') {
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
  } else if (mode.family === 'robot72') {
    const yuv = new Float32Array(W * mode.height * 3)
    for (let i = 0; i < W * mode.height; i++) yuv.set(rgbToYuv(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]), i * 3)
    for (let y = 0; y < mode.height; y++) {
      const luma = new Float32Array(W), ry = new Float32Array(W / 2), by = new Float32Array(W / 2)
      for (let x = 0; x < W; x++) luma[x] = pixelHz(yuv[(y * W + x) * 3] / 255)
      for (let x = 0; x < W / 2; x++) {
        const i0 = (y * W + 2 * x) * 3, i1 = i0 + 3
        ry[x] = pixelHz(0.5 * (yuv[i0 + 1] + yuv[i1 + 1]) / 255)
        by[x] = pixelHz(0.5 * (yuv[i0 + 2] + yuv[i1 + 2]) / 255)
      }
      segs.push({ hz: 1200, s: mode.syncMs * MS }, { hz: 1500, s: R72.porch * MS }, { px: luma, s: R72.y * MS },
        { hz: 1500, s: R72.sep * MS }, { hz: 1900, s: R72.porch2 * MS }, { px: ry, s: R72.chroma * MS },
        { hz: 2300, s: R72.sep * MS }, { hz: 1500, s: R72.porch2 * MS }, { px: by, s: R72.chroma * MS })
    }
  } else if (mode.family === 'martin') {
    for (let y = 0; y < mode.height; y++) {
      const ch = [1, 2, 0].map(c => { const a = new Float32Array(W); for (let x = 0; x < W; x++) a[x] = pixelHz(data[(y * W + x) * 4 + c] / 255); return a })
      segs.push({ hz: 1200, s: mode.syncMs * MS }, { hz: 1500, s: mode.porchMs * MS }, { px: ch[0], s: mode.scanMs * MS }, { hz: 1500, s: mode.porchMs * MS },
        { px: ch[1], s: mode.scanMs * MS }, { hz: 1500, s: mode.porchMs * MS }, { px: ch[2], s: mode.scanMs * MS }, { hz: 1500, s: mode.porchMs * MS })
    }
  } else if (mode.family === 'scottie') {
    // Scottie sends one 9 ms starting sync pulse before line 0, then on every
    // line: sep + G + sep + B + sync (9 ms) + porch + R.
    segs.push({ hz: 1200, s: mode.preSyncMs * MS })
    for (let y = 0; y < mode.height; y++) {
      const ch = [1, 2, 0].map(c => { const a = new Float32Array(W); for (let x = 0; x < W; x++) a[x] = pixelHz(data[(y * W + x) * 4 + c] / 255); return a })
      segs.push({ hz: 1500, s: mode.porchMs * MS }, { px: ch[0], s: mode.scanMs * MS },
        { hz: 1500, s: mode.porchMs * MS }, { px: ch[1], s: mode.scanMs * MS },
        { hz: 1200, s: mode.syncMs * MS }, { hz: 1500, s: mode.porchMs * MS }, { px: ch[2], s: mode.scanMs * MS })
    }
  } else if (mode.family === 'pd') {
    const yuv = new Float32Array(W * mode.height * 3)
    for (let i = 0; i < W * mode.height; i++) yuv.set(rgbToYuv(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]), i * 3)
    for (let y = 0; y < mode.height; y += 2) {
      const y0 = new Float32Array(W), ry = new Float32Array(W), by = new Float32Array(W), y1 = new Float32Array(W)
      const row1 = Math.min(y + 1, mode.height - 1)
      for (let x = 0; x < W; x++) {
        const a = (y * W + x) * 3, b = (row1 * W + x) * 3
        y0[x] = pixelHz(yuv[a] / 255)
        y1[x] = pixelHz(yuv[b] / 255)
        ry[x] = pixelHz(0.5 * (yuv[a + 1] + yuv[b + 1]) / 255)
        by[x] = pixelHz(0.5 * (yuv[a + 2] + yuv[b + 2]) / 255)
      }
      segs.push({ hz: 1200, s: mode.syncMs * MS }, { hz: 1500, s: mode.porchMs * MS },
        { px: y0, s: mode.scanMs * MS }, { px: ry, s: mode.scanMs * MS },
        { px: by, s: mode.scanMs * MS }, { px: y1, s: mode.scanMs * MS })
    }
  }
  return segs
}

// Continuous-phase FM synthesis. Segment limits come from the exact running
// time in floating point, never from per-segment rounding, so a 2-minute frame
// does not drift by thousands of rounding errors. Short cosine ramps at the
// outer edges prevent clicks when `tail > 0` without altering tone timing.
export function synthesizeSegments(segs, { sampleRate = 48000, amplitude = 0.6, offsetHz = 0, lead = 0.2, tail = 0.2 } = {}) {
  const body = segs.reduce((a, g) => a + g.s, 0)
  const out = new Float32Array(Math.ceil((lead + body + tail) * sampleRate))
  const k = 2 * Math.PI / sampleRate
  const sStart = Math.ceil(lead * sampleRate)
  let t0 = lead, phase = 0, s = sStart
  for (const g of segs) {
    const t1 = t0 + g.s, end = t1 * sampleRate
    for (; s < end && s < out.length; s++) {
      let hz = g.hz
      // s / sampleRate can land a hair before t0 in floating point (Robot 36 at
      // 48 kHz with the wake preamble does): index -1 is undefined, the phase
      // turns NaN and every later sample is NaN, i.e. the whole picture is silent.
      if (g.px) hz = g.px[clamp(Math.floor((s / sampleRate - t0) / g.s * g.px.length), 0, g.px.length - 1)]
      out[s] = amplitude * Math.sin(phase)
      phase += k * (hz + offsetHz); if (phase > 2 * Math.PI) phase -= 2 * Math.PI
    }
    t0 = t1
  }
  if (tail > 0) {
    const ramp = Math.min(Math.round(0.003 * sampleRate), Math.floor((s - sStart) / 4))
    for (let i = 0; i < ramp; i++) {
      const w = 0.5 - 0.5 * Math.cos(Math.PI * (i + 1) / (ramp + 1))
      out[s - 1 - i] *= w
    }
  }
  return out
}

export function encodeSstv(image, modeId, options = {}) {
  const { vis, parity, wakeTone, ...synth } = options
  return synthesizeSegments(sstvSegments(image, modeId, { vis, parity, wakeTone }), synth)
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
// delay is a whole number of samples.
export function sstvLowpass(sampleRate, cutoff = 1000, msLen = 1.5) {
  let n = Math.round(msLen * MS * sampleRate); if (n % 2 === 0) n++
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

const CHUNK = 2048 // analysis runs at least this often, whatever the push size
const MIX_HZ = 1700
const HPF_HZ = 400
const HDR_BLOCKS = 256 // ring of 2 ms header blocks (power of two)
const LEAD_BLOCKS = 150 // up to 300 ms of leader looked at before a start bit
const MIN_LEAD_BLOCKS = 72 // allow truncated leaders (>=144 ms) when Bluetooth/mic opens late
const MAX_WIDTH = 640
const SYNC_SHARE = 0.2 // least share of the power in the 1200 Hz band for a sync reading
const SNR_LOST = -10
const WEAK_SNR = 13 // below this the line sync is looked for over several lines
const RIDGE_SNR = 16 // below this the picture comes from trackRidge()
const CLEAN_SNR = 28 // below this (and above RIDGE_SNR) from cleanLine(); above, from the plain discriminator
const FIT_TOL_MS = 3 // a sync pulse further than this from the line the others agree on is left out
const RIDGE_BINS = 41 // 1900 +- 500 Hz in 25 Hz steps
const RIDGE_STEP = 0.15 // log-likelihood cost of moving one bin in 1 ms
const RIDGE_CAP = 3 // cost of any larger jump (an edge in the picture)
const parity7 = v => { let p = 0; for (; v; v >>= 1) p ^= v & 1; return p }

// Pixel window as a fraction of the pixel: the central half (sharpest) at
// ≥ 16 dB of estimated SNR, widening linearly to two pixels at ≤ 4 dB.
export function pixelWindow(snrDb) { return 0.5 + 1.5 * clamp((16 - snrDb) / 12, 0, 1) }

function ringSizeFor(sampleRate) {
  let ring = 1 << 18 // 5.46 s at 48 kHz
  while (ring < sampleRate * 6) ring <<= 1
  return ring
}

export class SstvReceiver {
  constructor(sampleRate, options = {}) {
    if (!(sampleRate >= 8000)) throw new Error('La frecuencia de muestreo debe ser de al menos 8 kHz.')
    this.sampleRate = sampleRate
    this.blindSync = Boolean(options.blindSync)
    this.reportUnknownVis = Boolean(options.reportUnknownVis)
    this.lastUnknownVis = null
    this.manualSlantPpm = Number.isFinite(options.slantPpm) ? options.slantPpm : 0
    this.manualPhaseMs = Number.isFinite(options.phaseMs) ? options.phaseMs : 0
    this.manualOffsetHz = Number.isFinite(options.offsetHz) ? options.offsetHz : null
    this.lockSlant = Boolean(options.lockSlant)

    this.ring = ringSizeFor(sampleRate)
    this.mask = this.ring - 1

    // Stage 1a: 400 Hz 2nd-order Butterworth HPF (clean wideband path: keeps 2 px sharpness & <= 1 sample step error).
    const Kh = Math.tan(Math.PI * HPF_HZ / sampleRate), nh = 1 / (1 + Math.SQRT2 * Kh + Kh * Kh)
    this.hb0 = nh; this.ha1 = 2 * (Kh * Kh - 1) * nh; this.ha2 = (1 - Math.SQRT2 * Kh + Kh * Kh) * nh
    this.hs1 = 0; this.hs2 = 0

    // Stage 1b: Parallel acoustic IF bandpass (820 Hz HPF + 2650 Hz LPF + 140 Hz syllabic RMS AGC).
    // Rejects 400-820 Hz room rumble/voice/hum-intermod and >2.7 kHz harmonics, and normalizes
    // level tilts and slow fading without touching the clean wideband discriminator path.
    const Kh2 = Math.tan(Math.PI * 820 / sampleRate), nh2 = 1 / (1 + Math.SQRT2 * Kh2 + Kh2 * Kh2)
    this.h2b0 = nh2; this.h2a1 = 2 * (Kh2 * Kh2 - 1) * nh2; this.h2a2 = (1 - Math.SQRT2 * Kh2 + Kh2 * Kh2) * nh2
    this.h2s1 = 0; this.h2s2 = 0

    const lpfHz = Math.min(2650, 0.42 * sampleRate)
    const Kl = Math.tan(Math.PI * lpfHz / sampleRate), nl = 1 / (1 + Math.SQRT2 * Kl + Kl * Kl)
    this.lb0 = Kl * Kl * nl; this.lb1 = 2 * this.lb0; this.lb2 = this.lb0
    this.la1 = 2 * (Kl * Kl - 1) * nl; this.la2 = (1 - Math.SQRT2 * Kl + Kl * Kl) * nl
    this.ls1 = 0; this.ls2 = 0

    const Ke = Math.tan(Math.PI * 140 / sampleRate), ne = 1 / (1 + Math.SQRT2 * Ke + Ke * Ke)
    this.eb0 = Ke * Ke * ne; this.eb1 = 2 * this.eb0; this.eb2 = this.eb0
    this.ea1 = 2 * (Ke * Ke - 1) * ne; this.ea2 = (1 - Math.SQRT2 * Ke + Ke * Ke) * ne
    this.es1 = 0; this.es2 = 0

    const Kr = Math.tan(Math.PI * 60 / sampleRate), nr = 1 / (1 + Math.SQRT2 * Kr + Kr * Kr)
    this.rb0 = Kr * Kr * nr; this.rb1 = 2 * this.rb0; this.rb2 = this.rb0
    this.ra1 = 2 * (Kr * Kr - 1) * nr; this.ra2 = (1 - Math.SQRT2 * Kr + Kr * Kr) * nr
    this.rawEs1 = 0; this.rawEs2 = 0

    // Main symmetric complex FIR @ 1700 Hz (cutoff 1000 Hz, 1.5 ms: 73 taps at 48 kHz, 67 at 44.1 kHz).
    this.h = sstvLowpass(sampleRate, 1000, 1.5)
    this.taps = this.h.length; this.hHalf = (this.taps - 1) >> 1
    this.bufR = new Float64Array(this.taps * 2); this.bufI = new Float64Array(this.taps * 2); this.bp = 0
    const w = 2 * Math.PI * MIX_HZ / sampleRate
    this.rotC = Math.cos(w); this.rotS = Math.sin(w); this.oc = 1; this.os = 0

    // On-demand Low-band FIR (1200 ± 320 Hz, 3.0 ms) for VIS start/stop & sync pulses under 2nd-harmonic distortion.
    this.hlow = sstvLowpass(sampleRate, 320, 3.0)
    this.lowTaps = this.hlow.length; this.lowHalf = (this.lowTaps - 1) >> 1
    this._lowR = new Float64Array(this.lowTaps * 2); this._lowI = new Float64Array(this.lowTaps * 2)

    // On-demand ridge tracker (see trackRidge), used instead of the plain
    // discriminator below RIDGE_SNR. Works on a decimated baseband around 1900 Hz.
    this.rdD = Math.max(1, Math.floor(sampleRate / 8000)); this.rdRate = sampleRate / this.rdD
    this.hrd = sstvLowpass(sampleRate, 600, 5); this.rdHalf = (this.hrd.length - 1) >> 1
    this.hres = sstvLowpass(this.rdRate, 300, 2)
    this.ridge = null

    // On-demand picture filter for fair signals (see cleanLine).
    this.clD = Math.max(1, Math.floor(sampleRate / 12000)); this.clRate = sampleRate / this.clD
    this.clWide = sstvLowpass(sampleRate, 1300, 2.5); this.clSmooth = sstvLowpass(this.clRate, 500, 2.5)
    this.clBand = null; this.clBandHz = 0; this.clean = null

    this._hdrR = new Float64Array(this.taps * 2); this._hdrI = new Float64Array(this.taps * 2)

    this.hpfDelay = Math.round(2 * sampleRate / 48000)
    this.sigIirDelay = this.hpfDelay + this._computeSigBpfDelay(1750)
    this.delay = this.hHalf + this.hpfDelay
    this.snrScale = 2 * this.h.reduce((a, v) => a + v * v, 0) * sampleRate / 6000

    this.zr = 0; this.zi = 0; this.zp = 0; this.level = 0; this.levelAlpha = 1 / sampleRate
    this.sig = new Float32Array(this.ring)
    this.raw = new Float32Array(this.ring)
    this.freq = new Float32Array(this.ring)
    this.pow = new Float32Array(this.ring)
    this.rawPow = new Float32Array(this.ring)
    this.n = 0; this.avail = 0
    this.lastFreqHz = 0

    this.edgeBuf = new Float64Array(Math.ceil(0.10 * sampleRate))
    this.hdrFreqBuf = new Float64Array(Math.ceil(0.65 * sampleRate))
    this.hdrPowBuf = new Float64Array(Math.ceil(0.65 * sampleRate))
    this.lowFreqBuf = new Float64Array(Math.ceil(0.42 * sampleRate))
    this.lowPowBuf = new Float64Array(this.lowFreqBuf.length)
    this.scratch = new Float64Array(512); this.visRead = new Float64Array(8)

    this.events = []
    this.bs = 2 * MS * sampleRate
    this.scan = 0
    this.hdr = { n: 0, cls: new Uint8Array(HDR_BLOCKS), m: new Float32Array(HDR_BLOCKS), end: new Float64Array(HDR_BLOCKS) }
    this.visQueue = []
    this.blindNextAt = Math.round(3.8 * sampleRate)
    this.suppressBlindUntil = 0

    this.state = 'idle'; this.lineIndex = 0; this.scanLineIndex = 0; this.mode = null; this.image = null
    this.offset = 0; this.gain = 1
    this.m2 = 0; this.m4 = 0; this.syncM4 = 0; this.snrSum = 0; this.snrSeen = 0; this.snrN = 0; this.window = 0.5
    this.histX = new Float64Array(16); this.histY = new Float64Array(16); this.fitUse = new Uint8Array(16); this.histN = 0; this.histAt = 0
    this.reAnchor = null; this.firstStart = null; this.weakLeader = false

    this.yRows = [new Float32Array(MAX_WIDTH), new Float32Array(MAX_WIDTH)]
    this.ry = new Float32Array(MAX_WIDTH).fill(128)
    this.by = new Float32Array(MAX_WIDTH).fill(128)
    this.ryHist = [new Float32Array(MAX_WIDTH).fill(128), new Float32Array(MAX_WIDTH).fill(128)]
    this.byHist = [new Float32Array(MAX_WIDTH).fill(128), new Float32Array(MAX_WIDTH).fill(128)]
    this.chromaPairs = 0
    this.sepPol = 0
  }

  _computeSigBpfDelay(f) {
    const sr = this.sampleRate
    const gd = (b0, b1, b2, a1, a2) => {
      const dw = 2 * Math.PI * 5 / sr, w1 = 2 * Math.PI * f / sr - dw, w2 = 2 * Math.PI * f / sr + dw
      const ph = w => {
        const c1 = Math.cos(-w), s1 = Math.sin(-w), c2 = Math.cos(-2 * w), s2 = Math.sin(-2 * w)
        return Math.atan2(b1 * s1 + b2 * s2, b0 + b1 * c1 + b2 * c2) - Math.atan2(a1 * s1 + a2 * s2, 1 + a1 * c1 + a2 * c2)
      }
      let d = ph(w1) - ph(w2); if (d < -Math.PI) d += 2 * Math.PI; if (d > Math.PI) d -= 2 * Math.PI
      return d / (2 * dw)
    }
    return Math.round(gd(this.h2b0, -2 * this.h2b0, this.h2b0, this.h2a1, this.h2a2) + gd(this.lb0, this.lb1, this.lb2, this.la1, this.la2))
  }

  push(samples) {
    this.events.length = 0
    for (let i = 0; i < samples.length; i += CHUNK) { this.demod(samples, i, Math.min(samples.length, i + CHUNK)); this.analyze() }
    return this.events
  }

  finish() {
    this.events.length = 0
    const pad = new Float32Array(Math.ceil(this.sampleRate * 0.25))
    for (let i = 0; i < pad.length; i += CHUNK) { this.demod(pad, i, Math.min(pad.length, i + CHUNK)); this.analyze() }
    if (this.state === 'image') this.endImage(false, this.expected)
    this.visQueue.length = 0; this.state = 'idle'
    return this.events
  }

  // Manual start ("Forzar inicio") while listening or re-decoding without a VIS header.
  forceStart(modeId, { offsetHz = 0, atSample = null } = {}) {
    const mode = SSTV_MODES[modeId]
    if (!mode) throw new Error(`Modo SSTV desconocido: ${modeId}`)
    this.events.length = 0
    if (this.state === 'image') this.endImage(false, this.expected)
    this.visQueue.length = 0
    this.gain = 1
    this.offset = this.manualOffsetHz !== null ? this.manualOffsetHz : clamp(offsetHz, -250, 250)
    this.weakLeader = false
    let startAt = atSample !== null ? atSample : this.avail
    // If enough audio is already in the ring, snap onto the sync comb phase of the chosen mode.
    const P = mode.lineMs * MS * this.sampleRate
    const lookback = Math.min(this.avail - Math.max(0, this.avail - this.ring + Math.round(0.5 * this.sampleRate)), Math.round(4 * P))
    if (atSample === null && lookback >= Math.round(2.2 * P)) {
      const from = Math.floor(this.avail - lookback)
      const hit = this.iqCombMode(mode, from, Math.floor(lookback / P), this.offset)
      if (hit && hit.score > 0.12) {
        const syncPos = from + hit.phaseSamp
        let line0 = syncPos - mode.syncOffsetMs * MS * this.sampleRate
        while (line0 + P < this.avail - P) line0 += P
        startAt = Math.max(0, line0)
      }
    }
    this.startImage(mode, startAt)
    return this.events
  }

  get snrDb() {
    if (this.state !== 'image' || !(this.m2 > 0)) return null
    return this.momentSnr(this.m2, this.m4)
  }

  momentSnr(m2, m4) {
    const S = Math.sqrt(Math.max(0, 2 * m2 * m2 - m4)), N = m2 - S
    return 10 * Math.log10(Math.max(1e-3, S / Math.max(N, m2 * 1e-4)) * this.snrScale)
  }

  // A line full of fine detail has no steady stretch and reads 17 dB on a perfect
  // signal. The sync pulse is always a plain tone: when it is clean, so is the line.
  get cleanSync() { return this.syncM4 > 0 && this.momentSnr(1, this.syncM4) >= CLEAN_SNR }

  // For display: null when the moment estimate has collapsed, which happens with
  // hum or a voice as strong as the tone and says nothing about the picture.
  get shownSnrDb() { const snr = this.snrDb; return snr !== null && snr > SNR_LOST ? snr : null }

  demod(x, from, to) {
    const { h, taps, hHalf, bufR, bufI, rotC, rotS, sig, raw, hpfDelay, freq, pow, rawPow, delay, sigIirDelay, mask,
      hb0, ha1, ha2, h2b0, h2a1, h2a2, lb0, lb1, lb2, la1, la2, eb0, eb1, eb2, ea1, ea2, rb0, rb1, rb2, ra1, ra2 } = this
    const k = this.sampleRate / (2 * Math.PI)
    let { oc, os, bp, zr, zi, zp, level, n, hs1, hs2, h2s1, h2s2, ls1, ls2, es1, es2, rawEs1, rawEs2 } = this
    let fLast = this.lastFreqHz
    for (let i = from; i < to; i++) {
      const u = x[i]
      const v0 = hb0 * u + hs1; hs1 = -2 * hb0 * u - ha1 * v0 + hs2; hs2 = hb0 * u - ha2 * v0

      const v1 = h2b0 * v0 + h2s1; h2s1 = -2 * h2b0 * v0 - h2a1 * v1 + h2s2; h2s2 = h2b0 * v0 - h2a2 * v1
      const vb = lb0 * v1 + ls1; ls1 = lb1 * v1 - la1 * vb + ls2; ls2 = lb2 * v1 - la2 * vb

      const vp2 = vb * vb
      const rp = rb0 * vp2 + rawEs1; rawEs1 = rb1 * vp2 - ra1 * rp + rawEs2; rawEs2 = rb2 * vp2 - ra2 * rp
      const rpClean = rp > 0 ? rp : 0
      level += this.levelAlpha * (rpClean - level)

      const env2 = eb0 * vp2 + es1; es1 = eb1 * vp2 - ea1 * env2 + es2; es2 = eb2 * vp2 - ea2 * env2
      const floor = Math.max(1e-12, level * 1e-4)
      const vsig = env2 > floor ? vb / Math.sqrt(env2 + 1e-18) : 0
      if (n >= hpfDelay) raw[(n - hpfDelay) & mask] = v0
      const sigAt = n - sigIirDelay
      if (sigAt >= 0) sig[sigAt & mask] = vsig

      bp = bp === 0 ? taps - 1 : bp - 1
      bufR[bp] = bufR[bp + taps] = v0 * oc; bufI[bp] = bufI[bp + taps] = -v0 * os
      const c = oc * rotC - os * rotS; os = os * rotC + oc * rotS; oc = c
      let yr = h[hHalf] * bufR[bp + hHalf], yi = h[hHalf] * bufI[bp + hHalf]
      for (let j = 0; j < hHalf; j++) {
        const hj = h[j], opp = bp + taps - 1 - j
        yr += hj * (bufR[bp + j] + bufR[opp]); yi += hj * (bufI[bp + j] + bufI[opp])
      }
      const p = yr * yr + yi * yi
      let f = 0
      const wFloor = Math.max(1e-10, level * 1e-3)
      if (p > wFloor && zp > wFloor) {
        f = Math.atan2(yi * zr - yr * zi, yr * zr + yi * zi) * k + MIX_HZ
        fLast = f
      }
      zr = yr; zi = yi; zp = p
      const at = n - delay
      if (at >= 0) { freq[at & mask] = f; pow[at & mask] = p; rawPow[at & mask] = rpClean }
      n++
    }
    const g = 1 / Math.hypot(oc, os); oc *= g; os *= g
    Object.assign(this, { oc, os, bp, zr, zi, zp, level, n, hs1, hs2, h2s1, h2s2, ls1, ls2, es1, es2, rawEs1, rawEs2, lastFreqHz: fLast })
    this.avail = Math.max(0, n - delay)
  }

  demodBandWindow(fromIdx, toIdx, centerHz, hFilt, taps, half, lR, lI, outBuf, outPow = null) {
    const sr = this.sampleRate, { sig, mask } = this
    const i0 = Math.ceil(fromIdx), i1 = Math.ceil(toIdx), len = i1 - i0
    if (len <= 0 || len > outBuf.length) return 0
    const w = 2 * Math.PI * centerHz / sr, rotC = Math.cos(w), rotS = Math.sin(w), k = sr / (2 * Math.PI)
    let oc = 1, os = 0, zr = 0, zi = 0, zp = 0
    const start = i0 - half, total = len + taps - 1; let lp = 0
    for (let idx = 0; idx < total; idx++) {
      const sIdx = start + idx, v = sIdx >= 0 ? sig[sIdx & mask] : 0
      lp = lp === 0 ? taps - 1 : lp - 1
      lR[lp] = lR[lp + taps] = v * oc; lI[lp] = lI[lp + taps] = -v * os
      const c = oc * rotC - os * rotS; os = os * rotC + oc * rotS; oc = c
      if ((idx & 63) === 63) { const g = 1 / Math.hypot(oc, os); oc *= g; os *= g }
      if (idx >= taps - 1) {
        let yr = hFilt[half] * lR[lp + half], yi = hFilt[half] * lI[lp + half]
        for (let j = 0; j < half; j++) {
          const hj = hFilt[j], opp = lp + taps - 1 - j
          yr += hj * (lR[lp + j] + lR[opp]); yi += hj * (lI[lp + j] + lI[opp])
        }
        const p = yr * yr + yi * yi
        let f = 0
        if (p > 1e-6 && zp > 1e-6) f = Math.atan2(yi * zr - yr * zi, yr * zr + yi * zi) * k + centerHz
        const oi = idx - (taps - 1)
        outBuf[oi] = f; if (outPow) outPow[oi] = p
        zr = yr; zi = yi; zp = p
      }
    }
    return len
  }

  // Threshold extension for weak or echoing pictures. A discriminator follows
  // whatever is strongest at each instant: when the tone fades (white is often
  // 5-10 dB weaker through a small speaker and a room) it jumps to the echo of
  // earlier pixels or to noise, and white turns black. Here the whole line is
  // looked at first:
  //  1. Baseband around 1900 Hz with a 5 ms FIR (1300-2500 Hz), taken before the
  //     AGC, so hum and voices below 1 kHz neither beat with it nor pump it.
  //  2. 4 ms spectra every 1 ms, 25 Hz bins, +6 dB from black to white.
  //  3. Viterbi: the most energetic path whose jumps are paid for (bounded, so
  //     a real edge in the picture still passes).
  //  4. Residual FM within +-300 Hz of that path, weighted by its power.
  // Leaves prefix sums (power-weighted Hz, power) that ridgeMean() averages.
  trackRidge(from, to) {
    const { raw, mask, rdD: D, rdRate: fs, hrd, rdHalf, hres } = this
    const pad = Math.ceil(0.006 * this.sampleRate), n = Math.ceil((to - from + 2 * pad) / D), base = Math.floor(from) - pad
    if (!this.ridge || this.ridge.re.length < n) {
      const a = () => new Float64Array(n + 16)
      this.ridge = { re: a(), im: a(), num: a(), den: a(), hz: a(), zr: a(), zi: a() }
    }
    const { re, im, num, den, hz, zr, zi } = this.ridge, TAU = 2 * Math.PI, sr = this.sampleRate
    const center = 1900 + this.offset, len = (n - 1) * D + 2 * rdHalf + 1, s0 = base - rdHalf
    if (!this.rdMixR || this.rdMixR.length < len) { this.rdMixR = new Float64Array(len + 64); this.rdMixI = new Float64Array(len + 64) }
    const mr = this.rdMixR, mi = this.rdMixI, w = TAU * center / sr, rc = Math.cos(w), rs = Math.sin(w)
    let oc = 1, os = 0
    for (let i = 0; i < len; i++) {
      const at = s0 + i, v = at >= 0 && at < this.n - this.hpfDelay ? raw[at & mask] : 0
      mr[i] = v * oc; mi[i] = -v * os
      const c = oc * rc - os * rs; os = os * rc + oc * rs; oc = c
      if ((i & 255) === 255) { const g = 1 / Math.hypot(oc, os); oc *= g; os *= g }
    }
    let total = 0
    for (let k = 0; k < n; k++) {
      const a = k * D, b = a + 2 * rdHalf
      let x = hrd[rdHalf] * mr[a + rdHalf], y = hrd[rdHalf] * mi[a + rdHalf]
      for (let j = 0; j < rdHalf; j++) { x += hrd[j] * (mr[a + j] + mr[b - j]); y += hrd[j] * (mi[a + j] + mi[b - j]) }
      re[k] = x; im[k] = y; total += x * x + y * y
    }

    const B = RIDGE_BINS, hop = Math.max(1, Math.round(0.001 * fs)), W = Math.round(0.004 * fs) | 1, hW = W >> 1, T = Math.ceil(n / hop)
    if (!this.rdCos) {
      this.rdCos = new Float64Array(B * W); this.rdSin = new Float64Array(B * W)
      for (let b = 0; b < B; b++) for (let j = 0; j < W; j++) {
        const f = (b - (B >> 1)) * 25, win = (0.5 - 0.5 * Math.cos(TAU * (j + 1) / (W + 1))) * 10 ** (6 / 20 * f / 800)
        this.rdCos[b * W + j] = win * Math.cos(TAU * f * (j - hW) / fs); this.rdSin[b * W + j] = win * Math.sin(TAU * f * (j - hW) / fs)
      }
    }
    if (!this.rdBack || this.rdBack.length < T * B) this.rdBack = new Uint8Array(T * B)
    const back = this.rdBack, C = this.rdCos, Sn = this.rdSin, E = new Float64Array(B), tiny = 1e-6 * total / n + 1e-20
    let sc = new Float64Array(B), nx = new Float64Array(B)
    for (let t = 0; t < T; t++) {
      const mid = t * hop; let sum = 0
      for (let b = 0; b < B; b++) {
        let x = 0, y = 0
        for (let j = 0, q = b * W, i = mid - hW; j < W; j++, q++, i++) if (i >= 0 && i < n) { x += re[i] * C[q] + im[i] * Sn[q]; y += im[i] * C[q] - re[i] * Sn[q] }
        sum += E[b] = x * x + y * y + tiny
      }
      // Linear jump cost capped at RIDGE_CAP: best of staying near (two sweeps) or a free jump.
      let top = 0
      for (let b = 1; b < B; b++) if (sc[b] > sc[top]) top = b
      for (let b = 0; b < B; b++) { nx[b] = sc[b]; back[t * B + b] = b }
      for (let b = 1; b < B; b++) if (nx[b - 1] - RIDGE_STEP > nx[b]) { nx[b] = nx[b - 1] - RIDGE_STEP; back[t * B + b] = back[t * B + b - 1] }
      for (let b = B - 2; b >= 0; b--) if (nx[b + 1] - RIDGE_STEP > nx[b]) { nx[b] = nx[b + 1] - RIDGE_STEP; back[t * B + b] = back[t * B + b + 1] }
      for (let b = 0; b < B; b++) {
        if (sc[top] - RIDGE_CAP > nx[b]) { nx[b] = sc[top] - RIDGE_CAP; back[t * B + b] = top }
        nx[b] += Math.log(E[b] / sum + 1e-3)
      }
      const s = sc; sc = nx; nx = s
    }
    let b = 0
    for (let k = 1; k < B; k++) if (sc[k] > sc[b]) b = k
    let prev = 0
    for (let t = T - 1; t >= 0; t--) {
      const f = (b - (B >> 1)) * 25
      if (t === T - 1) for (let k = t * hop; k < n; k++) hz[k] = f
      else for (let j = 0; j < hop; j++) hz[t * hop + j] = f + (prev - f) * j / hop
      prev = f; b = back[t * B + b]
    }

    let ph = 0
    for (let k = 0; k < n; k++) {
      ph += TAU * hz[k] / fs; const c = Math.cos(ph), s = Math.sin(ph)
      zr[k] = re[k] * c + im[k] * s; zi[k] = im[k] * c - re[k] * s
    }
    const hl = hres.length, hh = hl >> 1, floor = tiny
    let pr = 0, pi = 0; num[0] = den[0] = 0
    for (let k = 0; k < n; k++) {
      let x = 0, y = 0
      for (let j = Math.max(0, hh - k), e = Math.min(hl, n + hh - k); j < e; j++) { x += hres[j] * zr[k + j - hh]; y += hres[j] * zi[k + j - hh] }
      const p = x * x + y * y + floor, d = clamp(Math.atan2(y * pr - x * pi, x * pr + y * pi) * fs / TAU, -300, 300)
      num[k + 1] = num[k] + p * (hz[k] + d); den[k + 1] = den[k] + p
      pr = x; pi = y
    }
    this.ridge.base = base; this.ridge.n = n
  }

  // Picture of a fair signal (16-28 dB). Nothing is lost there, but the plain
  // discriminator takes in everything from 700 to 2700 Hz and whatever else is in
  // the room beats with the tone: hum and voices below 800 Hz and, above all, the
  // tail of each sync pulse, 12-25 dB down through the line, which drew curved
  // fringes over flat areas in a real PD 90 reception.
  //  1. Baseband around 1900 Hz, +-1300 Hz.
  //  2. What remains at 1200 Hz between sync pulses is measured over +-10 ms and
  //     subtracted (the picture starts at 1500 Hz).
  //  3. A narrower filter that moves with the tone (its own frequency, smoothed),
  //     as wide as the pixels of the mode need.
  // Leaves the same kind of prefix sums as trackRidge(), for ridgeMean().
  cleanLine(from, to, pixelMs) {
    const { raw, mask, clD: D, clRate: fs, clWide: h, clSmooth, sampleRate: sr } = this, TAU = 2 * Math.PI
    const bandHz = clamp(600 * Math.sqrt(0.5 / pixelMs), 600, 950)
    if (this.clBandHz !== bandHz) { this.clBand = sstvLowpass(fs, bandHz, 2100 / bandHz); this.clBandHz = bandHz }
    const H = (h.length - 1) >> 1, pad = Math.ceil(0.012 * sr), n = Math.ceil((to - from + 2 * pad) / D), base = Math.floor(from) - pad
    const len = (n - 1) * D + 2 * H + 1, s0 = base - H
    if (!this.clean || this.clean.re.length < n) {
      const a = () => new Float64Array(n + 16)
      this.clean = { re: a(), im: a(), xr: a(), xi: a(), hz: a(), path: a(), num: a(), den: a(), gap: new Uint8Array(n + 16), mr: new Float64Array(len + 64), mi: new Float64Array(len + 64) }
    }
    const { re, im, xr, xi, hz, path, num, den, gap, mr, mi } = this.clean
    const w = TAU * (1900 + this.offset) / sr, rc = Math.cos(w), rs = Math.sin(w)
    let oc = 1, os = 0
    for (let i = 0; i < len; i++) {
      const at = s0 + i, v = at >= 0 && at < this.n - this.hpfDelay ? raw[at & mask] : 0
      mr[i] = v * oc; mi[i] = -v * os
      const c = oc * rc - os * rs; os = os * rc + oc * rs; oc = c
      if ((i & 255) === 255) { const g = 1 / Math.hypot(oc, os); oc *= g; os *= g }
    }
    for (let k = 0; k < n; k++) {
      const a = k * D, b = a + 2 * H
      let x = h[H] * mr[a + H], y = h[H] * mi[a + H]
      for (let j = 0; j < H; j++) { x += h[j] * (mr[a + j] + mr[b - j]); y += h[j] * (mi[a + j] + mi[b - j]) }
      re[k] = x; im[k] = y
    }

    // 2. Residual 1200 Hz tone, never averaged across a sync pulse.
    const S = this.mode.syncMs * MS * sr, syncAt = from + (this.mode.syncOffsetMs || 0) * MS * sr, guard = 1.5 * MS * sr
    gap.fill(0, 0, n)
    for (let q = -1; q <= 1; q++) {
      const a = syncAt + q * (to - from) - guard - base
      for (let k = Math.max(0, Math.ceil(a / D)), e = Math.min(n, (a + S + 2 * guard) / D); k < e; k++) gap[k] = 1
    }
    const hw = Math.round(0.01 * fs), wt = TAU * 700 / fs
    if (!this.clWin) this.clWin = Float64Array.from({ length: hw + 1 }, (_, j) => 0.5 + 0.5 * Math.cos(Math.PI * j / (hw + 1)))
    const win = this.clWin
    for (let k = 0; k < n; k++) { const c = Math.cos(wt * k), d = Math.sin(wt * k); xr[k] = re[k] * c - im[k] * d; xi[k] = im[k] * c + re[k] * d }
    for (let k = 0; k < n; k++) {
      if (gap[k]) continue
      let x = xr[k], y = xi[k], sum = 1
      for (let j = 1; j <= hw && k - j >= 0 && !gap[k - j]; j++) { x += win[j] * xr[k - j]; y += win[j] * xi[k - j]; sum += win[j] }
      for (let j = 1; j <= hw && k + j < n && !gap[k + j]; j++) { x += win[j] * xr[k + j]; y += win[j] * xi[k + j]; sum += win[j] }
      const c = Math.cos(wt * k), d = Math.sin(wt * k)
      re[k] -= (x * c + y * d) / sum; im[k] -= (y * c - x * d) / sum
    }

    // 3. Smoothed frequency, then FM of what is left within the moving filter.
    hz[0] = 0
    for (let k = 1; k < n; k++) hz[k] = clamp(Math.atan2(im[k] * re[k - 1] - re[k] * im[k - 1], re[k] * re[k - 1] + im[k] * im[k - 1]) * fs / TAU, -800, 500)
    const smooth = clSmooth, qs = smooth.length >> 1
    let ph = 0
    for (let k = 0; k < n; k++) {
      let x = 0
      for (let j = 0; j < smooth.length; j++) x += smooth[j] * hz[clamp(k + j - qs, 0, n - 1)]
      path[k] = x; ph += TAU * x / fs
      const c = Math.cos(ph), d = Math.sin(ph)
      xr[k] = re[k] * c + im[k] * d; xi[k] = im[k] * c - re[k] * d
    }
    const band = this.clBand, qb = band.length >> 1
    let pr = 0, pi = 0; num[0] = den[0] = 0
    for (let k = 0; k < n; k++) {
      let x = 0, y = 0
      for (let j = Math.max(0, qb - k), e = Math.min(band.length, n + qb - k); j < e; j++) { x += band[j] * xr[k + j - qb]; y += band[j] * xi[k + j - qb] }
      const p = x * x + y * y + 1e-20
      num[k + 1] = num[k] + p * (path[k] + Math.atan2(y * pr - x * pi, x * pr + y * pi) * fs / TAU); den[k + 1] = den[k] + p
      pr = x; pi = y
    }
    this.clean.base = base; this.clean.n = n
  }

  // Power-weighted mean frequency over samples [a, b), as sent (offset removed).
  ridgeMean(a, b, track = this.ridge, D = this.rdD) {
    const { num, den, base, n } = track
    const u = clamp((a - base) / D + 0.5, 0, n - 1), v = clamp((b - base) / D + 0.5, u + 1e-3, n)
    const at = (arr, x) => { const i = Math.min(n - 1, Math.floor(x)); return arr[i] + (x - i) * (arr[i + 1] - arr[i]) }
    return 1900 + (at(num, v) - at(num, u)) / (at(den, v) - at(den, u))
  }

  // Median + IQR trimmed mean, ignoring silent samples (f === 0). Immune to
  // 2nd-harmonic beat plateaus and FM click outliers without allocating memory.
  robustMean(arr, a, b, isRing = true, offset = 0) {
    const mask = this.mask
    let i0 = Math.ceil(a) - offset, i1 = Math.ceil(b) - offset
    if (i1 <= i0) { i0 = Math.round(a) - offset; i1 = i0 + 1 }
    const sc = this.scratch; let n = 0
    for (let i = i0; i < i1 && n < sc.length; i++) {
      const f = isRing ? arr[i & mask] : arr[Math.max(0, Math.min(arr.length - 1, i))]
      if (f !== 0) sc[n++] = f
    }
    if (n === 0) return 0
    if (n <= 2) return n === 1 ? sc[0] : (sc[0] + sc[1]) * 0.5
    for (let i = 1; i < n; i++) { const v = sc[i]; let j = i - 1; while (j >= 0 && sc[j] > v) { sc[j + 1] = sc[j]; j-- } sc[j + 1] = v }
    const med = (n & 1) ? sc[n >> 1] : 0.5 * (sc[(n >> 1) - 1] + sc[n >> 1])
    const iqr = sc[Math.max(0, n - 1 - (n >> 2))] - sc[n >> 2]
    const lim = Math.max(2.2 * iqr, 45)
    let s = 0, c = 0
    for (let i = 0; i < n; i++) if (Math.abs(sc[i] - med) <= lim) { s += sc[i]; c++ }
    return c ? s / c : med
  }

  mean(a, b) { return this.robustMean(this.freq, a, b, true) }
  tone(f) { return MIX_HZ + (f - MIX_HZ) / this.gain - this.offset }

  analyze() {
    const sr = this.sampleRate
    for (;;) {
      if (this.state === 'image') { if (!this.decodeLine()) return; continue }
      if (this.visQueue.length > 0 && this.avail >= this.visQueue[0].t0 + 1.40 * sr) {
        const cand = this.visQueue.shift()
        if (this.readVis(cand)) { this.visQueue.length = 0; continue }
      }
      const end = this.scan + this.bs
      const sigAvail = this.n - this.hHalf - this.sigIirDelay
      if (end > sigAvail || end > this.avail) {
        if (this.state === 'idle' && this.blindSync &&
            this.avail >= this.blindNextAt && this.avail >= this.suppressBlindUntil) {
          this.blindNextAt = this.avail + Math.round(1.0 * sr)
          if (this.tryBlindSync()) continue
        }
        return
      }
      if (this.scan < this.avail - this.ring / 2) {
        this.scan = this.avail - this.ring / 2; this.resetHeader(); this.visQueue.length = 0; continue
      }
      const hLen = this.demodBandWindow(this.scan, end, MIX_HZ, this.h, this.taps, this.hHalf, this._hdrR, this._hdrI, this.hdrFreqBuf)
      let m = hLen > 0 ? this.robustMean(this.hdrFreqBuf, 0, hLen, false) : 0
      if (m === 0 || Math.abs(m - 1900) > 160) {
        const len = this.demodBandWindow(this.scan, end, 1200, this.hlow, this.lowTaps, this.lowHalf, this._lowR, this._lowI, this.lowFreqBuf)
        if (len > 0) { const ml = this.robustMean(this.lowFreqBuf, 0, len, false); if (ml >= 850 && ml <= 1550) m = ml }
      }
      this.headerBlock(m, this.scan, end)
      this.scan = end
    }
  }

  resetHeader() { this.hdr.n = 0 }

  headerBlock(m, start, end) {
    const cls = Math.abs(m - 1900) <= 200 ? 1 : m >= 900 && m <= 1500 ? 2 : 0
    const h = this.hdr, i = h.n++ & (HDR_BLOCKS - 1)
    h.cls[i] = cls; h.m[i] = m; h.end[i] = end
    if (cls !== 2 || h.n < MIN_LEAD_BLOCKS + 3) return
    const at = k => (h.n - 1 - k) & (HDR_BLOCKS - 1)
    if (h.cls[at(1)] !== 2 || h.cls[at(2)] === 2) return
    const look = Math.min(LEAD_BLOCKS, h.n - 3)
    let ls = 0, near = 0, lastLEnd = -1
    const sc = this.scratch
    for (let k = 2; k < look + 2; k++) {
      const j = at(k); if (h.cls[j] !== 1) continue
      if (ls < sc.length) sc[ls] = h.m[j]
      ls++; if (k < 52) near++; if (lastLEnd < 0) lastLEnd = h.end[j]
    }
    if (ls < Math.max(50, Math.ceil(0.7 * look)) || near < 25) return
    const nL = Math.min(ls, sc.length)
    for (let a = 1; a < nL; a++) { const v = sc[a]; let b = a - 1; while (b >= 0 && sc[b] > v) { sc[b + 1] = sc[b]; b-- } sc[b + 1] = v }
    const lead = sc[nL >> 1], bStart = h.end[at(1)] - this.bs
    const t0 = (lastLEnd + bStart) / 2
    if (this.visQueue.length > 0 && t0 - this.visQueue[this.visQueue.length - 1].t0 < 15 * MS * this.sampleRate) return
    if (this.visQueue.length < 8) this.visQueue.push({ t0, lead, off: clamp(lead - 1900, -150, 150) })
  }

  fskBitFreqs(t0, off) {
    const sr = this.sampleRate, { sig, mask } = this
    const w0 = 2 * Math.PI * (1300 + off) / sr, w1 = 2 * Math.PI * (1100 + off) / sr
    const r = new Float64Array(8); let cohSum = 0
    for (let k = 0; k < 8; k++) {
      const a = Math.ceil(t0 + ((k + 1.5) * 30 - 10) * MS * sr), b = Math.ceil(t0 + ((k + 1.5) * 30 + 10) * MS * sr)
      let c0 = 0, s0 = 0, c1 = 0, s1 = 0, pw = 0; const len = b - a
      if (this.visWin?.length !== len) this.visWin = Float64Array.from({ length: len }, (_, n) => 0.5 - 0.5 * Math.cos(2 * Math.PI * n / (len - 1)))
      const win = this.visWin, r0c = Math.cos(w0), r0s = Math.sin(w0), r1c = Math.cos(w1), r1s = Math.sin(w1)
      let o0c = Math.cos(w0 * a), o0s = Math.sin(w0 * a), o1c = Math.cos(w1 * a), o1s = Math.sin(w1 * a)
      for (let i = a, n = 0; i < b; i++, n++) {
        const vw = sig[i & mask] * win[n]
        pw += vw * vw; c0 += vw * o0c; s0 -= vw * o0s; c1 += vw * o1c; s1 -= vw * o1s
        const t0c = o0c * r0c - o0s * r0s; o0s = o0s * r0c + o0c * r0s; o0c = t0c
        const t1c = o1c * r1c - o1s * r1s; o1s = o1s * r1c + o1c * r1s; o1c = t1c
      }
      const e0 = Math.hypot(c0, s0), e1 = Math.hypot(c1, s1)
      cohSum += Math.max(e0, e1) / Math.sqrt(Math.max(1e-18, pw * len * 0.375))
      r[k] = 1200 + off + 100 * (e0 - e1) / Math.max(1e-18, e0 + e1)
    }
    return { r, coh: cohSum / 8 }
  }

  readVis(cand) {
    const sr = this.sampleRate, { off, lead } = cand
    let t0 = cand.t0
    if (t0 - 0.35 * sr < this.avail - this.ring + 64) return false // too old in ring
    const sStart = Math.floor(t0 - 5 * MS * sr), sEnd = Math.ceil(t0 + 5 * MS * sr)
    const sLen = this.demodBandWindow(sStart, sEnd, MIX_HZ, this.h, this.taps, this.hHalf, this._hdrR, this._hdrI, this.hdrFreqBuf)
    let best = null
    for (let k = 1; k < sLen; k++) {
      const a = this.hdrFreqBuf[k - 1] - off, b = this.hdrFreqBuf[k] - off
      if (a >= 1550 && b < 1550 && b > -off) {
        const t = sStart + k - 1 + (a - 1550) / (a - b)
        if (best === null || Math.abs(t - t0) < Math.abs(best - t0)) best = t
      }
    }
    if (best !== null) t0 = best

    let unknownCode = null
    const tryAt = t => {
      const res = this.checkVis(t, lead, off)
      if (res?.unknown !== undefined) { unknownCode = res.unknown; return null }
      return res
    }
    let mode = tryAt(t0)
    for (let i = 0; !mode && i < 3; i++) {
      const t1 = i === 0 ? this.alignVis(t0, off) : i === 1 ? t0 - 30 * MS * sr : this.alignVis(t0 - 30 * MS * sr, off)
      if (i !== 0 || Math.abs(t1 - t0) >= MS * sr) { mode = tryAt(t1); if (mode) t0 = t1 }
    }
    if (!mode) {
      if (unknownCode !== null) {
        this.lastUnknownVis = unknownCode
        this.suppressBlindUntil = Math.max(this.suppressBlindUntil, t0 + 45 * sr)
        if (this.reportUnknownVis) this.events.push({ type: 'vis_unknown', vis: unknownCode })
      }
      return false
    }
    const visEnd = t0 + 0.3 * sr
    let lineStart = visEnd + (mode.preSyncMs || 0) * MS * sr
    // Snap lineStart when >= 2 of the first 3 sync edges agree within 1.5 ms.
    const S = mode.syncMs * MS * sr, P = mode.lineMs * MS * sr, syncOff = (mode.syncOffsetMs || 0) * MS * sr
    const offsets = []
    let ownPulse = false, ownStart = null // does line 0 have its own pulse, right after the header?
    for (let i = 0; i < 3; i++) {
      const expSync = lineStart + i * P + syncOff
      if (expSync + S + 20 * MS * sr > this.avail) break
      const edge = this.findEdge(expSync + S - 18 * MS * sr, expSync + S + 18 * MS * sr, S, i === 0 && mode.preSyncMs === 0 && syncOff === 0)
      if (edge !== null) offsets.push(edge - S - expSync)
      if (edge !== null && i === 0 && Math.abs(edge - S - expSync) <= 6 * MS * sr) ownPulse = true
    }
    offsets.sort((a, b) => a - b)
    if (offsets.length >= 2 && (offsets[offsets.length - 1] - offsets[0] <= 2 * MS * sr ||
        (offsets.length === 3 && (offsets[1] - offsets[0] <= 1.5 * MS * sr || offsets[2] - offsets[1] <= 1.5 * MS * sr)))) {
      const snap = offsets[offsets.length >> 1]
      if (Math.abs(snap) > 0.8 * MS * sr && Math.abs(snap) <= 18 * MS * sr) lineStart += snap
    } else {
      // The edges disagree. Some encoders leave out the first sync pulse, which
      // puts every later one a whole pulse early, out of reach of the search
      // above: look further back for the pulses of the following lines.
      const reach = S + 10 * MS * sr, step = 0.25 * MS * sr
      let top = 0.4, shift = 0
      for (let d = -reach; d <= 18 * MS * sr; d += step) {
        let s = 0, n = 0
        for (let i = 1; i < 3; i++) {
          const at = lineStart + i * P + syncOff + d
          if (lineStart + i * P + syncOff + 18 * MS * sr + 2 * S > this.avail) break
          s += this.syncContrast(at, S); n++
        }
        if (n && s / n > top) { top = s / n; shift = d }
      }
      // Others do send it but cut line 0 short (22 ms in a real PD 90 reception):
      // line 0 is then drawn from the header and its pulse, which says nothing
      // about the rest, is kept out of the line fit.
      if (ownPulse && Math.abs(shift) > 6 * MS * sr) ownStart = lineStart
      lineStart += shift
    }
    this.startImage(mode, lineStart, 0.5)
    this.firstStart = ownStart
    return true
  }

  // How much a 1200 Hz pulse of S samples stands out at `at`: coherent share of
  // the power there (0..1) minus the mean share of its two neighbours.
  syncContrast(at, S) {
    const { sig, mask } = this, len = Math.round(S), w = 2 * Math.PI * (1200 + this.offset) / this.sampleRate
    const rc = Math.cos(w), rs = Math.sin(w), from = Math.round(at) - len
    if (from < Math.max(0, this.avail - this.ring + 64) || from + 3 * len > this.avail) return 0
    let oc = 1, os = 0, out = 0
    for (let part = 0; part < 3; part++) {
      let x = 0, y = 0, e = 0
      for (let i = from + part * len, end = i + len; i < end; i++) {
        const v = sig[i & mask]; x += v * oc; y += v * os; e += v * v
        const c = oc * rc - os * rs; os = os * rc + oc * rs; oc = c
      }
      out += (part === 1 ? 1 : -0.5) * (e > 1e-9 ? 2 * (x * x + y * y) / (len * e) : 0)
    }
    return out
  }

  alignVis(t0, off) {
    const sr = this.sampleRate; let best = t0, top = -Infinity
    for (let i = 0; i <= 48; i++) {
      const d = (i & 1 ? i + 1 : -i) / 4, t = t0 + d * MS * sr
      const { r } = this.fskBitFreqs(t, off); let lo = Infinity, hi = -Infinity
      for (let k = 0; k < 8; k++) { lo = Math.min(lo, r[k]); hi = Math.max(hi, r[k]) }
      let sc = 0; for (let k = 0; k < 8; k++) sc += Math.abs(r[k] - (lo + hi) / 2)
      if (sc > top) { top = sc; best = t }
    }
    return best
  }

  checkVis(t0, lead, off) {
    const sr = this.sampleRate
    const fsk = this.fskBitFreqs(t0, off)
    if (fsk.coh < 0.25) return null
    const spanStart = Math.floor(t0 - 5 * MS * sr), spanEnd = Math.ceil(t0 + 305 * MS * sr)
    const len = this.demodBandWindow(spanStart, spanEnd, 1200 + off, this.hlow, this.lowTaps, this.lowHalf, this._lowR, this._lowI, this.lowFreqBuf)
    const rb = k => len ? this.robustMean(this.lowFreqBuf, Math.max(0, Math.ceil(t0 + ((k + 0.5) * 30 - 10) * MS * sr) - spanStart), Math.min(len, Math.ceil(t0 + ((k + 0.5) * 30 + 10) * MS * sr) - spanStart), false) : 0
    const r = this.visRead
    for (let k = 0; k < 8; k++) r[k] = fsk.r[k]
    let lo = Infinity, hi = -Infinity; for (let k = 0; k < 8; k++) { lo = Math.min(lo, r[k]); hi = Math.max(hi, r[k]) }
    if (hi - lo < 45) return null
    const thr = (lo + hi) / 2; let byte = 0; for (let k = 0; k < 8; k++) if (r[k] < thr) byte |= 1 << k

    const b0 = rb(0), b9 = rb(9)
    const estOff = clamp(lead - 1900, -150, 150)
    const e0 = Math.abs((b0 || this.mean(t0 + 5 * MS * sr, t0 + 25 * MS * sr)) - estOff - 1200)
    const e9 = Math.abs((b9 || this.mean(t0 + 275 * MS * sr, t0 + 295 * MS * sr)) - estOff - 1200)
    if (e9 > 450 || Math.min(e0, e9) > 250) return null

    // Check if the hard-decoded byte is a clean, decisive valid-parity VIS for an unknown mode.
    const code7 = byte & 0x7f, parityOk = ((byte >> 7) & 1) === parity7(code7)
    let minBitMargin = Infinity
    for (let k = 0; k < 8; k++) minBitMargin = Math.min(minBitMargin, Math.abs(r[k] - thr))
    if (parityOk && !BY_VIS.has(code7) && fsk.coh >= 0.45 && minBitMargin >= 0.25 * (hi - lo) && e0 < 200 && e9 < 200) {
      return { unknown: code7 }
    }

    let mode = null, top = -Infinity, second = -Infinity, word = 0
    for (const m of BY_VIS.values()) {
      const w = m.vis | parity7(m.vis) << 7; let sc = 0
      for (let k = 0; k < 8; k++) sc += (w >> k) & 1 ? thr - r[k] : r[k] - thr
      if (sc > top) { second = top; top = sc; mode = m; word = w } else if (sc > second) second = sc
    }
    const diff = byte ^ word
    if (diff & (diff - 1)) return null
    if (diff && !(Math.abs(r[31 - Math.clz32(diff)] - thr) < 0.25 * (hi - lo))) return null
    if (top - second < 0.5 * (hi - lo)) return null

    this.offset = this.manualOffsetHz !== null ? this.manualOffsetHz : estOff
    if (top - second < 1.5 * (hi - lo)) {
      const visEnd = t0 + 0.3 * sr
      let bestM = mode, bestSync = this.syncScore(mode, visEnd)
      for (const m of BY_VIS.values()) {
        if (m === mode) continue
        const w = m.vis | parity7(m.vis) << 7
        const d2 = byte ^ w
        // Only consider runner-ups that actually scored close on the VIS bits themselves.
        if (top - this.visScore(w, r, thr) >= 1.5 * (hi - lo)) continue
        if ((d2 & (d2 - 1)) !== 0 && diff === 0) continue
        const v = this.syncScore(m, visEnd)
        // Require positive sync evidence (> 0.15): buried echo syncs score < 0 and must not override VIS bits.
        if (v > Math.max(0.15, bestSync + 0.25)) { bestSync = v; bestM = m }
      }
      if (bestM !== mode) { mode = bestM; word = mode.vis | parity7(mode.vis) << 7 }
    }

    // Measure leader SNR on clean sig[] before deciding whether FM-threshold contrast gain g < 1 applies.
    const lStart = Math.floor(Math.max(0, t0 - 0.28 * sr)), lEnd = Math.ceil(t0 + 0.28 * sr)
    const wLen = this.demodBandWindow(lStart, lEnd, MIX_HZ, this.h, this.taps, this.hHalf, this._hdrR, this._hdrI, this.hdrFreqBuf, this.hdrPowBuf)
    const lEndIdx = Math.ceil(t0 - 0.02 * sr) - lStart
    let sP = 0, qP = 0, nP = 0
    for (let i = 0; i < lEndIdx && i < wLen; i++) { const p = this.hdrPowBuf[i]; sP += p; qP += p * p; nP++ }
    let leaderSnr = 20
    if (nP > 10 && sP > 0) {
      const m2 = sP / nP, m4 = qP / nP, S = Math.sqrt(Math.max(0, 2 * m2 * m2 - m4)), N = m2 - S
      leaderSnr = 10 * Math.log10(Math.max(1e-3, S / Math.max(N, m2 * 1e-4)) * this.snrScale)
    }
    this.weakLeader = leaderSnr < 12
    let g = 1
    if (leaderSnr < 9 && wLen > 0) {
      let ones = 0, wsum = 0
      for (let k = 0; k < 8; k++) {
        ones += (word >> k) & 1
        const ba = Math.ceil(t0 + ((k + 1.5) * 30 - 10) * MS * sr) - lStart
        const bb = Math.ceil(t0 + ((k + 1.5) * 30 + 10) * MS * sr) - lStart
        wsum += this.robustMean(this.hdrFreqBuf, ba, bb, false)
      }
      const gMeas = (lead - wsum / 8) / (1900 - (ones * 1100 + (8 - ones) * 1300) / 8)
      if (gMeas >= 0.5 && gMeas <= 1.0) g = gMeas
    }
    this.gain = g
    if (this.manualOffsetHz === null && g < 0.99) {
      this.offset = clamp((lead - MIX_HZ) / this.gain + MIX_HZ - 1900, -150, 150)
    }
    // Hum and voices pull the leader reading by 10-20 Hz, a visible colour cast
    // in the YUV modes: on a weak leader read it with the tracker.
    if (this.weakLeader && this.manualOffsetHz === null) {
      const a = t0 - 0.27 * sr, b = t0 - 0.02 * sr
      if (a > 0) { this.trackRidge(a, b); this.offset = clamp(this.ridgeMean(a, b) + this.offset - 1900, -150, 150) }
    }
    return mode
  }

  visScore(word, r, thr) {
    let sc = 0
    for (let k = 0; k < 8; k++) sc += (word >> k) & 1 ? thr - r[k] : r[k] - thr
    return sc
  }

  syncScore(mode, visEnd) {
    const sr = this.sampleRate, S = mode.syncMs * MS * sr, P = mode.lineMs * MS * sr
    const pre = (mode.preSyncMs || 0) * MS * sr, syncOff = (mode.syncOffsetMs || 0) * MS * sr
    const starts = pre > 0 ? [visEnd, visEnd + pre + syncOff, visEnd + pre + syncOff + P] : [visEnd + syncOff, visEnd + syncOff + P, visEnd + syncOff + 2 * P]
    let s = 0, n = 0
    for (let i = 0; i < starts.length; i++) {
      const t = starts[i]
      if (t + S > this.avail) continue
      for (let j = Math.ceil(t + 0.25 * S); j < t + 0.75 * S; j++) {
        const f = this.freq[j & this.mask]; n++
        if (f !== 0) s += clamp((1350 + this.offset - f) / 150, -1, 1)
      }
    }
    return n > 0 ? s / n : -1
  }

  // Pre-discriminator quadrature 1200 Hz energy-ratio comb over `numLines` lines.
  iqCombMode(mode, fromSample, numLines, offsetHz = 0) {
    const sr = this.sampleRate, { sig, mask } = this
    const nomP = mode.lineMs * MS * sr, S = Math.round(mode.syncMs * MS * sr)
    const span = Math.ceil((numLines + 1.2) * nomP) + 2 * S
    if (fromSample < 0 || fromSample + span > this.avail || fromSample < this.avail - this.ring + 128) return null
    const pr = new Float64Array(span + 1), pi = new Float64Array(span + 1), pe = new Float64Array(span + 1)
    const w = 2 * Math.PI * (1200 + offsetHz) / sr, rotC = Math.cos(w), rotS = Math.sin(w)
    let oc = 1, os = 0
    for (let k = 0; k < span; k++) {
      const x = sig[(fromSample + k) & mask]
      pr[k + 1] = pr[k] + x * oc; pi[k + 1] = pi[k] + x * os; pe[k + 1] = pe[k] + x * x
      const c = oc * rotC - os * rotS; os = os * rotC + oc * rotS; oc = c
      if ((k & 127) === 127) { const g = 1 / Math.hypot(oc, os); oc *= g; os *= g }
    }
    const syncAt = j => {
      const re = pr[j + S] - pr[j], im = pi[j + S] - pi[j], en = pe[j + S] - pe[j]
      return en > 1e-8 ? (2 * (re * re + im * im)) / (S * en) : 0
    }
    const step = Math.max(1, Math.round(0.4 * MS * sr))
    let best = null
    for (let clk = -0.004; clk <= 0.00401; clk += 0.001) {
      const P = nomP * (1 + clk), nBins = Math.ceil(P / step)
      for (let b = 0; b < nBins; b++) {
        let acc = 0, used = 0
        for (let line = 0; line < numLines; line++) {
          const j = Math.round(S + line * P + b * step)
          if (j < S || j + 2 * S > span) continue
          acc += syncAt(j) - 0.5 * (syncAt(j - S) + syncAt(j + S))
          used++
        }
        if (used >= Math.max(3, numLines - 1)) {
          const score = acc / used
          if (!best || score > best.score) best = { score, phaseSamp: S + b * step, P, clk }
        }
      }
    }
    return best
  }

  // Blind sync (VIS-less) detector: triggers only when a clean periodic train of
  // 1200 Hz sync pulses clearly stands above surrounding video energy.
  tryBlindSync() {
    const sr = this.sampleRate
    const winSec = 3.5, span = Math.round(winSec * sr)
    if (this.avail < span + Math.round(0.2 * sr)) return false
    const from = this.avail - span
    // Reject silent or pure-tone / pure-noise streams: require both sync-band and video-band activity.
    let active = 0, video = 0, syncBand = 0, total = 0
    const step = Math.max(1, Math.round(0.5 * MS * sr))
    for (let i = from; i < this.avail; i += step) {
      const f = this.freq[i & this.mask]; total++
      if (f > 0) {
        active++
        if (f >= 1460 && f <= 2380) video++
        else if (f >= 1080 && f <= 1360) syncBand++
      }
    }
    if (active < 0.7 * total || video < 0.45 * active || syncBand < 0.005 * active || syncBand > 0.25 * active) return false

    const candidates = [SSTV_MODES.robot36, SSTV_MODES.martin1, SSTV_MODES.scottie1, SSTV_MODES.martin2, SSTV_MODES.scottie2, SSTV_MODES.robot72, SSTV_MODES.pd120]
    const scores = new Map()
    let bestMode = null, bestHit = null
    for (const m of candidates) {
      const P = m.lineMs * MS * sr
      let nLines = clamp(Math.floor(span / P) - 1, 5, 18)
      while (nLines >= 5 && Math.ceil((nLines + 1.2) * P) + 2 * Math.round(m.syncMs * MS * sr) > span) nLines--
      if (nLines < 5) continue
      const hit = this.iqCombMode(m, from, nLines, 0)
      if (!hit) continue
      scores.set(m.id, hit)
      if (!bestHit || hit.score > bestHit.score) { bestHit = hit; bestMode = m }
    }
    if (!bestMode || !bestHit || bestHit.score < 0.48) return false
    // Disambiguate Robot 72 (300 ms) vs Robot 36 (150 ms): if 150 ms scores close to 300 ms, it is Robot 36.
    if (bestMode.id === 'robot72') {
      const r36 = scores.get('robot36')
      if (r36 && r36.score >= 0.78 * bestHit.score) { bestMode = SSTV_MODES.robot36; bestHit = r36 }
    }
    // Require clear separation over unrelated periods so random tones/speech cannot trigger.
    let secondScore = -Infinity
    for (const [id, h] of scores.entries()) {
      if (id === bestMode.id) continue
      if ((bestMode.id === 'robot36' && id === 'robot72') || (bestMode.id === 'robot72' && id === 'robot36')) continue
      if (h.score > secondScore) secondScore = h.score
    }
    if (bestHit.score - secondScore < 0.16) return false

    this.gain = 1
    this.offset = this.manualOffsetHz !== null ? this.manualOffsetHz : 0
    this.weakLeader = false
    let lineStart = from + bestHit.phaseSamp - (bestMode.syncOffsetMs || 0) * MS * sr
    // Rewind within the available ring so we recover the 3.5 s already buffered.
    const P = bestHit.P
    while (lineStart - P >= Math.max(0, this.avail - this.ring + Math.round(0.4 * sr)) && lineStart > from + P) lineStart -= P
    this.visQueue.length = 0
    this.startImage(bestMode, lineStart)
    return true
  }

  startImage(mode, lineStart, parityPrior = 0) {
    this.mode = mode; this.state = 'image'; this.lineIndex = 0; this.scanLineIndex = 0
    this.expected = lineStart; this.misses = 0; this.histN = 0; this.histAt = 0; this.reAnchor = null; this.firstStart = null
    let p = 0
    const i0 = Math.max(0, Math.ceil(lineStart - 0.3 * this.sampleRate)), i1 = Math.max(i0 + 1, Math.ceil(lineStart))
    for (let i = i0; i < i1; i++) p += this.rawPow[i & this.mask]
    this.refPow = Math.max(1e-9, p / (i1 - i0))
    this.m2 = 0; this.m4 = 0; this.syncM4 = 0; this.snrSum = 0; this.snrSeen = 0; this.snrN = 0; this.window = 0.5
    this.image = new Uint8ClampedArray(mode.width * mode.height * 4)
    for (let i = 3; i < this.image.length; i += 4) this.image[i] = 255
    this.ry.fill(128); this.by.fill(128)
    this.ryHist[0].fill(128); this.ryHist[1].fill(128)
    this.byHist[0].fill(128); this.byHist[1].fill(128)
    this.chromaPairs = 0; this.sepPol = parityPrior; this.syncHz = []
    this.events.push({ type: 'start', mode: mode.id, name: mode.name, width: mode.width, height: mode.height, vis: mode.vis, offsetHz: this.offset })
  }

  endImage(complete, at) {
    this.events.push({ type: 'end', complete, mode: this.mode.id, lines: this.lineIndex, snrDb: 2 * this.snrSeen > this.snrN ? this.snrSum / this.snrSeen : null })
    this.state = 'idle'; this.scan = Math.max(this.scan, at); this.resetHeader()
    this.blindNextAt = Math.max(this.blindNextAt, Math.round(at + 2.5 * this.sampleRate))
  }

  // Line start against line number over the last sync pulses. One wrong pulse
  // (an echo, a shape in the picture, a first line of another length) would bend
  // the next sixteen lines, so the pulses are first put to a vote: of the lines
  // through each pulse at the nominal period and through each pair of them, the
  // one most pulses agree with decides which ones enter the least squares.
  fit() {
    const nominal = this.mode.lineMs * MS * this.sampleRate * (1 + this.manualSlantPpm * 1e-6)
    const { histN: N, histX: X, histY: Y, fitUse: use } = this
    if (N < 4) return null
    const tol = FIT_TOL_MS * MS * this.sampleRate
    let top = -Infinity, va = 0, vb = nominal
    const vote = (i, b) => {
      let sc = -Math.abs(b / nominal - 1) * 100 // prefer the nominal period when undecided
      for (let k = 0; k < N; k++) sc += Math.max(0, 1 - Math.abs(Y[k] - Y[i] - b * (X[k] - X[i])) / tol)
      if (sc > top) { top = sc; va = Y[i] - b * X[i]; vb = b }
    }
    for (let i = 0; i < N; i++) {
      vote(i, nominal)
      if (!this.lockSlant) for (let j = 0; j < i; j++) {
        const b = (Y[i] - Y[j]) / (X[i] - X[j])
        if (Math.abs(b / nominal - 1) <= 0.02) vote(i, b)
      }
    }
    let n = 0, mx = 0, my = 0, x0 = Infinity, x1 = -Infinity
    for (let i = 0; i < N; i++) {
      use[i] = Math.abs(Y[i] - va - vb * X[i]) <= tol ? 1 : 0
      if (use[i]) { n++; mx += X[i]; my += Y[i]; x0 = Math.min(x0, X[i]); x1 = Math.max(x1, X[i]) }
    }
    mx /= n; my /= n
    if (this.lockSlant) return { a: my - nominal * mx, b: nominal }
    if (n < 3) return null
    let sxy = 0, sxx = 0
    for (let i = 0; i < N; i++) if (use[i]) { const dx = X[i] - mx; sxy += dx * (Y[i] - my); sxx += dx * dx }
    let ss = 0
    for (let i = 0; i < N; i++) if (use[i]) { const r = Y[i] - my - sxy / sxx * (X[i] - mx); ss += r * r }
    const lam = Math.min(20, ss / Math.max(1, n - 2) / (5e-4 * nominal) ** 2)
    const slope = n < 8 && x1 - x0 > 2 * n ? nominal : (sxy + lam * nominal) / (sxx + lam)
    if (Math.abs(slope / nominal - 1) > 0.02) return null
    return { a: my - slope * mx, b: slope }
  }

  findEdge(from, to, S, first = false) {
    const { freq, offset: off, edgeBuf: c, lowFreqBuf, hdrFreqBuf, mask } = this
    const Si = Math.round(S), P = Math.round(MS * this.sampleRate)
    const j0 = Math.ceil(from), j1 = Math.floor(to), base = j0 - Si, len = j1 + Si - base
    if (len <= 0 || len + 1 > c.length) return null
    const lowOk = this.demodBandWindow(base, base + len, 1250 + off, this.hlow, this.lowTaps, this.lowHalf, this._lowR, this._lowI, lowFreqBuf, this.lowPowBuf) === len
    const sigOk = this.demodBandWindow(base, base + len, MIX_HZ, this.h, this.taps, this.hHalf, this._hdrR, this._hdrI, hdrFreqBuf, this.hdrPowBuf) === len
    c[0] = 0
    for (let k = 0; k < len; k++) {
      const fw = sigOk ? hdrFreqBuf[k] : freq[(base + k) & mask]
      const fl = lowOk ? lowFreqBuf[k] : fw
      // The low band always reads near 1200 Hz, also on bare noise: believe it only
      // when it holds a real share of the power.
      const f = (fl > 0 && fl - off < 1420 && (!sigOk || this.lowPowBuf[k] > SYNC_SHARE * this.hdrPowBuf[k])) ? fl : fw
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
      const j = bj + s * d
      const g = freq[j & mask] - off, gp = freq[(j - 1) & mask] - off
      if (freq[j & mask] !== 0 && freq[(j - 1) & mask] !== 0 && g >= 1350 && gp < 1350) return j - 1 + (1350 - gp) / (g - gp)
    }
    return bj
  }

  // Every sync pulse is a 1200 Hz reference: follow a detuned or drifting
  // receiver (and correct a VIS-less start, which assumes no offset).
  trackOffset(syncStart, S) {
    if (this.manualOffsetHz !== null || (this.gain !== 1 && !this.weakLeader)) return
    const len = this.demodBandWindow(syncStart + 0.25 * S, syncStart + 0.75 * S, 1200 + this.offset, this.hlow, this.lowTaps, this.lowHalf, this._lowR, this._lowI, this.lowFreqBuf)
    if (!len) return
    const hz = this.robustMean(this.lowFreqBuf, 0, len, false) - 1200
    // Echo and noise give scattered readings: move only when three pulses in a
    // row agree, and leave small differences alone.
    const seen = this.syncHz
    seen.push(hz); if (seen.length > 3) seen.shift()
    if (seen.length < 3 || Math.max(...seen) - Math.min(...seen) > 12) return
    const error = (seen[0] + seen[1] + seen[2]) / 3 - this.offset
    if (Math.abs(error) < 12 || Math.abs(error) > 100) return
    this.offset = clamp(this.offset + 0.3 * error, -150, 150)
  }

  // Weak signal: a single edge is easily moved by echo or a voice, so slide the
  // expected sync positions of the last lines together and keep the shift where
  // the pulses stand out most. Returns the end of this line's pulse, or null.
  findCombEdge(center, period, S, winMs) {
    const sr = this.sampleRate, step = 0.25 * MS * sr, R = Math.ceil(winMs / 0.25)
    const lines = Math.min(6, this.scanLineIndex + 1), sc = new Float64Array(2 * R + 1)
    let used = 0
    for (let l = 0; l < lines; l++) {
      const at = center - S - l * period
      if (this.scanLineIndex - l === 0 && this.scanLineIndex > 0) break // the VIS stop bit runs into the first pulse
      if (at - R * step - 2 * S < this.avail - this.ring) break
      for (let k = 0; k <= 2 * R; k++) sc[k] += this.syncContrast(at + (k - R) * step, S)
      used++
    }
    let b = 1
    for (let k = 1; k < 2 * R; k++) if (sc[k] > sc[b]) b = k
    if (!used || !(sc[b] > 0.35 * used) || b === 1 || b === 2 * R - 1) return null
    const den = sc[b - 1] - 2 * sc[b] + sc[b + 1]
    return center + (b - R + (den < 0 ? clamp(0.5 * (sc[b - 1] - sc[b + 1]) / den, -0.5, 0.5) : 0)) * step
  }

  // Lost audio shifts every later sync by an arbitrary amount. Scan half a line
  // to each side for the clearest pulse, with a bonus for confirming the previous candidate.
  findEdgeWide(center, period, S, lineIdx) {
    const step = 30 * MS * this.sampleRate, hits = []
    for (let d = -period / 2; d < period / 2; d += step) {
      const edge = this.findEdge(center + d, center + d + step, S)
      if (edge !== null) hits.push(edge)
    }
    if (!hits.length) return null
    const syncOff = (this.mode.syncOffsetMs || 0) * MS * this.sampleRate
    const want = this.reAnchor
      ? this.reAnchor.start + (lineIdx - this.reAnchor.line) * period + syncOff + S
      : center
    const score = edge => this.syncContrast(edge - S, S) + (Math.abs(edge - want) <= 1.5 * MS * this.sampleRate ? 0.3 : 0)
    return hits.reduce((a, b) => score(b) > score(a) ? b : a)
  }

  decodeLine() {
    const sr = this.sampleRate, mode = this.mode
    const S = mode.syncMs * MS * sr
    const baseNominal = mode.lineMs * MS * sr
    const nominal = baseNominal * (1 + this.manualSlantPpm * 1e-6)
    const syncOff = (mode.syncOffsetMs || 0) * MS * sr
    const e = this.expected
    const searching = this.misses >= 4 && !this.lockSlant
    if (this.avail < e + nominal * (searching ? 1.6 : 1) + 25 * MS * sr) return false

    let fit = this.fit()
    const lineIdx = this.scanLineIndex
    const pred = fit ? fit.a + fit.b * lineIdx + syncOff + S : null
    const winMs = pred === null ? 16 : this.misses >= 4 ? 12 : 1.5
    const center = pred === null ? e + syncOff + S : pred
    const first = lineIdx === 0 && (mode.preSyncMs || 0) === 0 && syncOff === 0
    const snrNow = this.snrN ? this.snrDb : null, weak = this.snrN > 3 ? snrNow !== null && snrNow < WEAK_SNR : this.weakLeader
    const ownFirst = lineIdx === 0 && this.firstStart !== null
    let edge = null, at = center, reach = winMs
    if (weak && !this.lockSlant && lineIdx > 0 && (pred === null || this.misses >= 1)) {
      const comb = this.findCombEdge(center, fit ? fit.b : nominal, S, pred === null ? 8 : 3)
      if (comb !== null) { at = comb; reach = 1.5; edge = comb }
    }
    const fine = this.lockSlant || ownFirst || (weak && first) ? null : this.findEdge(at - reach * MS * sr, at + reach * MS * sr, S, first)
    if (fine !== null) edge = fine

    let found = edge
    if (searching && (found === null || (fit && Math.abs(found - center) > 1.5 * MS * sr))) {
      const wide = this.findEdgeWide(center, nominal, S, lineIdx)
      if (wide !== null) found = wide
    }

    let start = null
    if (found !== null) {
      start = found - S - syncOff
      if (fit && Math.abs(start - (fit.a + fit.b * lineIdx)) > 1.5 * MS * sr) {
        if (this.misses >= 4) {
          const back = this.reAnchor, kept = fit.a + fit.b * lineIdx
          // Two edges that agree can also be an echo or a shape in the picture:
          // move only where the pulses stand out more than where they were expected.
          if (back && Math.abs(start - (back.start + (lineIdx - back.line) * nominal)) <= 1.5 * MS * sr &&
              this.syncContrast(start + syncOff, S) + this.syncContrast(back.start + syncOff, S) >
              this.syncContrast(kept + syncOff, S) + this.syncContrast(kept - (lineIdx - back.line) * fit.b + syncOff, S) + 0.2) {
            this.histN = 0; this.histAt = 0
            this.histX[0] = this.reAnchor.line; this.histY[0] = this.reAnchor.start
            this.histAt = 1; this.histN = 1; this.reAnchor = null
          } else {
            this.reAnchor = { line: lineIdx, start }
            start = null
          }
        } else start = null
      } else this.reAnchor = null
    }

    if (start === null && !this.lockSlant && !ownFirst) {
      if (++this.misses > 12 && this.linePower(e, nominal) < 0.04 * this.refPow) {
        this.events.push({ type: 'lost', mode: mode.id, lines: this.lineIndex }); this.endImage(false, e); return true
      }
    } else if (start !== null) {
      this.misses = 0
      this.histX[this.histAt] = lineIdx; this.histY[this.histAt] = start
      this.histAt = (this.histAt + 1) & 15; this.histN = Math.min(16, this.histN + 1)
      fit = this.fit()
      this.trackOffset(start + syncOff, S)
    }

    const lineStart = fit ? fit.a + fit.b * lineIdx : start ?? e
    const period = fit ? fit.b : nominal
    this.measureSnr(lineStart, period)
    const ms = MS * sr * period / baseNominal
    const shiftedStart = (ownFirst ? this.firstStart : lineStart) + this.manualPhaseMs * ms
    this.lineFrom = shiftedStart; this.lineTo = shiftedStart + period; this.ridgeLine = this.cleanAt = -1

    if (mode.family === 'robot36') this.robot36Line(shiftedStart, ms)
    else if (mode.family === 'robot72') this.robot72Line(shiftedStart, ms)
    else if (mode.family === 'martin') this.martinLine(shiftedStart, ms)
    else if (mode.family === 'scottie') this.scottieLine(shiftedStart, ms)
    else if (mode.family === 'pd') this.pdLine(shiftedStart, ms)

    this.expected = lineStart + period
    this.scanLineIndex++
    this.lineIndex = Math.min(mode.height, this.scanLineIndex * (mode.rowsPerLine || 1))
    if (this.scanLineIndex === (mode.scanLines || mode.height)) this.endImage(true, this.expected)
    return true
  }

  linePower(t, period) {
    const i0 = Math.ceil(t), i1 = Math.ceil(t + period); let s = 0
    for (let i = i0; i < i1; i++) s += this.rawPow[i & this.mask]
    return s / Math.max(1, i1 - i0)
  }

  // Median normalized M4/M2^2 across stationary 4 ms sub-blocks: accurate even
  // under slow fading, OS AGC pumping, or speaker frequency response slopes.
  measureSnr(t, period) {
    const sr = this.sampleRate, { pow, freq, mask } = this
    const blk = Math.round(4 * MS * sr), i0 = Math.ceil(t), i1 = Math.ceil(t + period)
    let fallS = 0, fallQ = 0, fallN = 0
    const bSnrs = this.scratch; let nb = 0
    for (let b = i0; b + blk <= i1; b += blk) {
      let s = 0, q = 0, fLo = Infinity, fHi = -Infinity
      for (let i = b; i < b + blk; i++) {
        const p = pow[i & mask], f = freq[i & mask]
        s += p; q += p * p
        if (f > 0) { if (f < fLo) fLo = f; if (f > fHi) fHi = f }
      }
      fallS += s; fallQ += q; fallN += blk
      if (fHi > fLo && fHi - fLo < 120 && s > 0 && nb < 200) {
        const m2 = s / blk, m4 = q / blk
        bSnrs[nb++] = m4 / (m2 * m2)
      }
    }
    let m2, m4
    if (nb >= 3) {
      for (let i = 1; i < nb; i++) { const v = bSnrs[i]; let j = i - 1; while (j >= 0 && bSnrs[j] > v) { bSnrs[j + 1] = bSnrs[j]; j-- } bSnrs[j + 1] = v }
      m2 = 1; m4 = bSnrs[nb >> 1]
    } else {
      m2 = fallS / Math.max(1, fallN); m4 = fallQ / Math.max(1, fallN)
    }
    const a = this.m2 > 0 ? 0.3 : 1
    if (m2 > 0) { const k = 1 / m2; this.m2 += a * (1 - this.m2); this.m4 += a * (m4 * k * k - this.m4) }
    const cut = 1.2 * MS * sr, s0 = Math.ceil(t + (this.mode.syncOffsetMs || 0) * MS * sr + cut), s1 = s0 + Math.floor(this.mode.syncMs * MS * sr - 2 * cut)
    let p2 = 0, p4 = 0
    for (let i = s0; i < s1; i++) { const p = pow[i & mask]; p2 += p; p4 += p * p }
    if (p2 > 0) { const v = p4 * (s1 - s0) / (p2 * p2); this.syncM4 += (this.syncM4 > 0 ? 0.3 : 1) * (v - this.syncM4) }
    const snr = this.snrDb; if (snr === null) return
    this.snrN++; if (snr > SNR_LOST) { this.snrSum += snr; this.snrSeen++ }
    this.window = pixelWindow(snr)
  }

  scanLine(t, dur, n, out, scale, winOverride = this.window, forceWeak = false) {
    const w = dur / n, m = (1 - winOverride) / 2, lastSnr = this.snrN ? this.snrDb : 20
    // A weak leader asks for the tracker until the picture has an SNR of its own.
    const weak = forceWeak || (lastSnr !== null && lastSnr < (this.cleanSync ? WEAK_SNR : RIDGE_SNR)) || (this.weakLeader && !(this.snrN > 3))
    if (weak) {
      if (this.ridgeLine !== this.scanLineIndex) { this.trackRidge(this.lineFrom, this.lineTo); this.ridgeLine = this.scanLineIndex }
      const half = Math.max(0.75, 0.5 * winOverride) * w
      for (let k = 0; k < n; k++) { const c = t + (k + 0.5) * w; out[k] = clamp((this.ridgeMean(c - half, c + half) - 1500) / 800, 0, 1) * scale }
      return
    }
    if (lastSnr !== null && lastSnr < CLEAN_SNR && !this.cleanSync && this.gain === 1) {
      // Luma (or green) is always scanned first, so the filter fits the finest pixels.
      if (this.cleanAt !== this.scanLineIndex) { this.cleanLine(this.lineFrom, this.lineTo, dur / n / (MS * this.sampleRate)); this.cleanAt = this.scanLineIndex }
      const half = 0.35 * w
      for (let k = 0; k < n; k++) { const c = t + (k + 0.5) * w; out[k] = clamp((this.ridgeMean(c - half, c + half, this.clean, this.clD) - 1500) / 800, 0, 1) * scale }
      return
    }
    for (let k = 0; k < n; k++) {
      const a = t + k * w, f = this.mean(a + m * w, a + (1 - m) * w)
      out[k] = clamp((this.tone(f) - 1500) / 800, 0, 1) * scale
    }
  }

  // Horizontal linear interpolation on half-width (160 -> 320) chroma samples.
  chromaAt(arr, x, chromaLen) {
    const pos = clamp((x - 0.5) * 0.5, 0, chromaLen - 1)
    const c0 = Math.floor(pos), c1 = Math.min(chromaLen - 1, c0 + 1), t = pos - c0
    return arr[c0] + t * (arr[c1] - arr[c0])
  }

  robot36Line(L0, ms) {
    const y = this.scanLineIndex, odd = y & 1, luma = this.yRows[odd]
    this.scanLine(L0 + (9 + R36.porch) * ms, R36.y * ms, 320, luma, 255)
    const sepAt = L0 + (9 + R36.porch + R36.y) * ms
    const sepHz = this.tone(this.mean(sepAt + 0.5 * ms, sepAt + 4 * ms))
    const vote = clamp((sepHz - 1900) / 400, -1, 1) * (odd ? 1 : -1)
    this.sepPol = 0.85 * this.sepPol + 0.15 * vote
    const isBy = this.sepPol >= 0 ? Boolean(odd) : !odd
    const lastSnr = this.snrDb ?? 20
    const cWin = lastSnr < 14 ? Math.max(1.0, Math.min(2.3, this.window * 1.2)) : Math.max(0.7, this.window)
    this.scanLine(L0 + (9 + R36.porch + R36.y + R36.sep + R36.porch2) * ms, R36.chroma * ms, 160, isBy ? this.by : this.ry, 255, cWin, lastSnr < 15)
    if (!odd) return

    const W = 320, halfW = 160, desp = lastSnr < 12 && this.chromaPairs >= 2
    const med3 = (a, b, c) => a > b ? (b > c ? b : a > c ? c : a) : (a > c ? a : b > c ? c : b)
    const slot = this.chromaPairs & 1
    const img = this.image
    for (let r = 0; r < 2; r++) {
      const row = this.yRows[r], base = (y - 1 + r) * W * 4
      for (let x = 0; x < W; x++) {
        let uVal = this.chromaAt(this.by, x, halfW)
        let vVal = this.chromaAt(this.ry, x, halfW)
        if (desp) {
          const c = x >> 1
          const uMed = med3(this.byHist[0][c], this.byHist[1][c], this.by[c])
          const vMed = med3(this.ryHist[0][c], this.ryHist[1][c], this.ry[c])
          uVal = 0.5 * uVal + 0.5 * uMed
          vVal = 0.5 * vVal + 0.5 * vMed
        }
        const l = 298.082 * (row[x] - 16), u = uVal - 128, v = vVal - 128, i = base + x * 4
        img[i] = (l + 408.583 * v) / 256
        img[i + 1] = (l - 100.291 * u - 208.120 * v) / 256
        img[i + 2] = (l + 516.411 * u) / 256
      }
    }
    for (let c = 0; c < halfW; c++) { this.byHist[slot][c] = this.by[c]; this.ryHist[slot][c] = this.ry[c] }
    this.chromaPairs++
    this.events.push({ type: 'rows', y0: y - 1, y1: y + 1, rgba: img.subarray((y - 1) * W * 4, (y + 1) * W * 4) })
  }

  robot72Line(L0, ms) {
    const y = this.scanLineIndex, W = 320, halfW = 160, luma = this.yRows[0]
    const lastSnr = this.snrDb ?? 20
    const cWin = lastSnr < 14 ? Math.max(1.0, Math.min(2.3, this.window * 1.2)) : Math.max(0.7, this.window)
    this.scanLine(L0 + (9 + R72.porch) * ms, R72.y * ms, W, luma, 255)
    const ryAt = 9 + R72.porch + R72.y + R72.sep + R72.porch2
    const byAt = ryAt + R72.chroma + R72.sep + R72.porch2
    this.scanLine(L0 + ryAt * ms, R72.chroma * ms, halfW, this.ry, 255, cWin, lastSnr < 15)
    this.scanLine(L0 + byAt * ms, R72.chroma * ms, halfW, this.by, 255, cWin, lastSnr < 15)
    const img = this.image, base = y * W * 4
    for (let x = 0; x < W; x++) {
      const l = 298.082 * (luma[x] - 16), u = this.chromaAt(this.by, x, halfW) - 128, v = this.chromaAt(this.ry, x, halfW) - 128, i = base + x * 4
      img[i] = (l + 408.583 * v) / 256
      img[i + 1] = (l - 100.291 * u - 208.120 * v) / 256
      img[i + 2] = (l + 516.411 * u) / 256
    }
    this.events.push({ type: 'rows', y0: y, y1: y + 1, rgba: img.subarray(base, base + W * 4) })
  }

  martinLine(L0, ms) {
    const mode = this.mode, y = this.scanLineIndex, W = mode.width, row = this.yRows[0]
    const img = this.image, base = y * W * 4
    const p = mode.porchMs, sc = mode.scanMs, s = mode.syncMs
    const starts = [s + p, s + 2 * p + sc, s + 3 * p + 2 * sc]
    const channel = [1, 2, 0] // G, B, R
    for (let c = 0; c < 3; c++) {
      this.scanLine(L0 + starts[c] * ms, sc * ms, W, row, 255)
      for (let x = 0; x < W; x++) img[base + x * 4 + channel[c]] = row[x]
    }
    this.events.push({ type: 'rows', y0: y, y1: y + 1, rgba: img.subarray(base, base + W * 4) })
  }

  scottieLine(L0, ms) {
    const mode = this.mode, y = this.scanLineIndex, W = mode.width, row = this.yRows[0]
    const img = this.image, base = y * W * 4
    const p = mode.porchMs, sc = mode.scanMs, s = mode.syncMs
    // Line layout from L0: sep(1.5) + G + sep(1.5) + B + sync(9) + porch(1.5) + R.
    const starts = [p, 2 * p + sc, 2 * p + 2 * sc + s + p]
    const channel = [1, 2, 0] // G, B, R
    for (let c = 0; c < 3; c++) {
      this.scanLine(L0 + starts[c] * ms, sc * ms, W, row, 255)
      for (let x = 0; x < W; x++) img[base + x * 4 + channel[c]] = row[x]
    }
    this.events.push({ type: 'rows', y0: y, y1: y + 1, rgba: img.subarray(base, base + W * 4) })
  }

  pdLine(L0, ms) {
    const mode = this.mode, y0 = this.scanLineIndex * 2, W = mode.width
    const row0 = this.yRows[0], row1 = this.yRows[1]
    const sc = mode.scanMs, baseMs = mode.syncMs + mode.porchMs
    const lastSnr = this.snrDb ?? 20
    const cWin = lastSnr < 14 ? Math.max(1.0, Math.min(2.3, this.window * 1.2)) : this.window
    this.scanLine(L0 + baseMs * ms, sc * ms, W, row0, 255)
    this.scanLine(L0 + (baseMs + sc) * ms, sc * ms, W, this.ry, 255, cWin, lastSnr < 15)
    this.scanLine(L0 + (baseMs + 2 * sc) * ms, sc * ms, W, this.by, 255, cWin, lastSnr < 15)
    this.scanLine(L0 + (baseMs + 3 * sc) * ms, sc * ms, W, row1, 255)
    const img = this.image
    for (let r = 0; r < 2; r++) {
      const row = r === 0 ? row0 : row1, base = (y0 + r) * W * 4
      for (let x = 0; x < W; x++) {
        const l = 298.082 * (row[x] - 16), u = this.by[x] - 128, v = this.ry[x] - 128, i = base + x * 4
        img[i] = (l + 408.583 * v) / 256
        img[i + 1] = (l - 100.291 * u - 208.120 * v) / 256
        img[i + 2] = (l + 516.411 * u) / 256
      }
    }
    this.events.push({ type: 'rows', y0, y1: y0 + 2, rgba: img.subarray(y0 * W * 4, (y0 + 2) * W * 4) })
  }
}

// Offline / post-reception re-decoder: rescues slanted, phase-shifted, detuned
// or VIS-less recordings from an in-memory Float32Array PCM buffer.
export function redecodeSstvAudio(samples, sampleRate, {
  modeId = 'auto', startSec = 0, slantPpm = 0, phaseMs = 0, offsetHz = null, lockSlant = false, blindSync = true, onProgress
} = {}) {
  const iStart = clamp(Math.floor(startSec * sampleRate), 0, samples.length)
  const sub = iStart > 0 ? samples.subarray(iStart) : samples
  const rx = new SstvReceiver(sampleRate, {
    blindSync: modeId === 'auto' ? blindSync : false,
    reportUnknownVis: true,
    slantPpm, phaseMs, offsetHz, lockSlant
  })
  const images = [], unknownVis = []
  let current = null
  const take = events => {
    for (const e of events) {
      if (e.type === 'vis_unknown') unknownVis.push(e.vis)
      else if (e.type === 'start') {
        current = { mode: e.mode, name: e.name, width: e.width, height: e.height, offsetHz: e.offsetHz, rgba: rx.image, lines: 0, complete: false, time: startSec + rx.n / sampleRate }
        images.push(current)
      } else if (e.type === 'rows' && current) current.lines = e.y1
      else if (e.type === 'end' && current) { current.complete = e.complete; current.snrDb = e.snrDb; current = null }
    }
  }
  const forced = modeId !== 'auto' && SSTV_MODES[modeId] ? modeId : null
  let forcePending = Boolean(forced)
  const slice = Math.max(2048, Math.round(sampleRate * 0.25))
  for (let i = 0; i < sub.length; i += slice) {
    take(rx.push(sub.subarray(i, i + slice)))
    // If a specific mode was requested and no VIS triggered within the first ~2.2 s, force start and snap to syncs.
    if (forcePending && images.length === 0 && (i + slice >= Math.min(sub.length, Math.round(2.2 * sampleRate)))) {
      forcePending = false
      take(rx.forceStart(forced, { offsetHz: offsetHz ?? 0 }))
    }
    onProgress?.(Math.min(1, (i + slice) / Math.max(1, sub.length)))
  }
  if (forcePending && images.length === 0 && sub.length > 0) {
    take(rx.forceStart(forced, { offsetHz: offsetHz ?? 0, atSample: 0 }))
  }
  take(rx.finish())
  return { images, unknownVis }
}

// Whole-recording slant estimate for the rescue panel. The live receiver
// tracks the line period from a few recent sync edges; this looks at every
// line at once, so a recording whose tracking failed can be straightened:
//  1. FM discriminator sampled every ~0.1 ms, turned into a sync indicator
//     (+1 below 1350 Hz, -1 above), tolerant of ±100 Hz of detuning.
//  2. Sync contrast per bin: indicator over one sync length minus its two
//     neighbours, so it peaks at the start of each 1200 Hz pulse.
//  3. Segments of ~1.2 s: best sync phase modulo the nominal period.
//  4. The longest run of consistent segments is fitted, sync time against
//     line number, by trimmed least squares; the slope is the real period.
// Returns { modeId, ppm, segments, lines, residualMs, fromSec, toSec, score }
// or null when no clear sync train is found. `ppm` is what the receiver's
// `slantPpm` option expects: the received period relative to nominal.
const SLANT_LIMIT_PPM = 3000
export function estimateSstvSlant(samples, sampleRate, { modeId = 'auto', startSec = 0 } = {}) {
  const sr = sampleRate
  const D = Math.max(1, Math.round(1e-4 * sr)), binS = D / sr
  const i0 = clamp(Math.floor(startSec * sr), 0, samples.length)
  const nb = Math.floor((samples.length - i0) / D)
  if (nb < Math.round(3 / binS)) return null

  // 1. Sync indicator per bin from two consecutive outputs of the complex FIR.
  const h = sstvLowpass(sr, 1000, 1.5), taps = h.length
  const bR = new Float64Array(taps * 2), bI = new Float64Array(taps * 2)
  const w = 2 * Math.PI * MIX_HZ / sr, rc = Math.cos(w), rs = Math.sin(w), k = sr / (2 * Math.PI)
  const ind = new Float32Array(nb)
  let oc = 1, os = 0, bp = 0, hp = 0, hx = 0, pr = 0, pi = 0, pp = 0, lvl = 0
  for (let n = 0; n < nb * D; n++) {
    const x = samples[i0 + n], u = x - hx + 0.995 * hp; hx = x; hp = u // DC blocker
    lvl += (u * u - lvl) * 2e-4
    bp = bp === 0 ? taps - 1 : bp - 1
    bR[bp] = bR[bp + taps] = u * oc; bI[bp] = bI[bp + taps] = -u * os
    const c = oc * rc - os * rs; os = os * rc + oc * rs; oc = c
    if ((n & 1023) === 1023) { const g = 1 / Math.hypot(oc, os); oc *= g; os *= g }
    const m = n % D
    if (m !== 0 && m !== 1 && D > 1) continue
    let yr = 0, yi = 0
    for (let j = 0; j < taps; j++) { yr += h[j] * bR[bp + j]; yi += h[j] * bI[bp + j] }
    const p = yr * yr + yi * yi
    if (m === 1 || D === 1) {
      const floor = Math.max(1e-12, lvl * 1e-3)
      if (p > floor && pp > floor) {
        const f = Math.atan2(yi * pr - yr * pi, yr * pr + yi * pi) * k + MIX_HZ
        ind[Math.floor(n / D)] = clamp((1350 - f) / 150, -1, 1)
      }
    }
    pr = yr; pi = yi; pp = p
  }
  const cum = new Float64Array(nb + 1)
  for (let b = 0; b < nb; b++) cum[b + 1] = cum[b] + ind[b]

  const modes = modeId !== 'auto' && SSTV_MODES[modeId] ? [SSTV_MODES[modeId]] : Object.values(SSTV_MODES)
  let best = null
  for (const mode of modes) {
    const r = slantForMode(mode, cum, nb, binS)
    if (!r) continue
    const rank = r.segments * r.score
    if (!best || rank > best.rank) best = { ...r, rank }
  }
  if (!best) return null
  const { rank, ...out } = best
  return { ...out, fromSec: startSec + out.fromBin * binS, toSec: startSec + out.toBin * binS }
}

function slantForMode(mode, cum, nb, binS) {
  const Pb = mode.lineMs * MS / binS, Sb = Math.max(2, Math.round(mode.syncMs * MS / binS))
  const mean = (a, b) => (cum[b] - cum[a]) / (b - a)
  const contrast = b => b < Sb || b + 2 * Sb > nb ? 0 : mean(b, b + Sb) - 0.5 * (mean(b - Sb, b) + mean(b + Sb, b + 2 * Sb))
  const K = Math.max(3, Math.round(1.2 / (mode.lineMs * MS)))
  const nPhase = Math.ceil(Pb)
  const segs = []
  for (let s0 = Sb; s0 + (K + 0.2) * Pb + 2 * Sb < nb; s0 += K * Pb) {
    let top = -Infinity, bestP = 0
    const sc = new Float64Array(nPhase)
    for (let p = 0; p < nPhase; p++) {
      let acc = 0
      for (let l = 0; l < K; l++) acc += contrast(Math.round(s0 + p + l * Pb))
      sc[p] = acc / K
      if (sc[p] > top) { top = sc[p]; bestP = p }
    }
    if (top < 0.9) continue
    // A second, equally strong sync half a line away means a shorter period
    // (Robot 36 heard as Robot 72): this mode is not the one transmitted.
    const half = sc[(bestP + Math.round(Pb / 2)) % nPhase]
    if (half > 0.6 * top) continue
    const a = sc[(bestP + nPhase - 1) % nPhase], c = sc[(bestP + 1) % nPhase], den = a - 2 * top + c
    const frac = den < 0 ? clamp(0.5 * (a - c) / den, -0.5, 0.5) : 0
    segs.push({ t: s0 + bestP + frac, score: top })
  }
  if (segs.length < 4) return null

  // Longest run of segments whose sync positions agree within the slant range.
  let runs = [], run = [segs[0]]
  for (let i = 1; i < segs.length; i++) {
    const last = run[run.length - 1], dt = segs[i].t - last.t, n = Math.round(dt / Pb)
    const r = dt - n * Pb
    if (n >= 1 && Math.abs(r) <= n * Pb * SLANT_LIMIT_PPM * 1e-6 + 2 * MS / binS) run.push(segs[i])
    else { runs.push(run); run = [segs[i]] }
  }
  runs.push(run)
  run = runs.reduce((a, b) => b.length > a.length ? b : a)
  if (run.length < 4) return null

  const xs = run.map(s => Math.round((s.t - run[0].t) / Pb)), ys = run.map(s => s.t)
  let use = xs.map(() => true), slope = Pb, icpt = ys[0], rms = 0
  for (let pass = 0; pass < 3; pass++) {
    let n = 0, mx = 0, my = 0
    for (let i = 0; i < xs.length; i++) if (use[i]) { n++; mx += xs[i]; my += ys[i] }
    if (n < 4) return null
    mx /= n; my /= n
    let sxy = 0, sxx = 0
    for (let i = 0; i < xs.length; i++) if (use[i]) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2 }
    if (!(sxx > 0)) return null
    slope = sxy / sxx; icpt = my - slope * mx
    let ss = 0
    for (let i = 0; i < xs.length; i++) if (use[i]) ss += (ys[i] - icpt - slope * xs[i]) ** 2
    rms = Math.sqrt(ss / Math.max(1, n - 2))
    const lim = Math.max(3 * rms, 0.5 * MS / binS)
    use = xs.map((x, i) => Math.abs(ys[i] - icpt - slope * x) <= lim)
  }
  const kept = use.filter(Boolean).length, lines = xs[xs.length - 1] - xs[0]
  if (kept < 4 || lines < 12) return null
  const ppm = (slope / Pb - 1) * 1e6
  if (Math.abs(ppm) > SLANT_LIMIT_PPM) return null
  const score = run.reduce((a, s) => a + s.score, 0) / run.length
  return { modeId: mode.id, ppm, segments: kept, lines, residualMs: rms * binS / MS, score, fromBin: run[0].t, toBin: run[run.length - 1].t }
}

// Circular PCM buffer kept strictly in local memory so a reception can be
// re-decoded with manual slant/phase/offset/mode or exported as WAV.
export class AudioRingRecorder {
  constructor(sampleRate, maxSeconds = 210) {
    this.sampleRate = sampleRate
    this.capacity = Math.max(Math.round(sampleRate * 2), Math.ceil(sampleRate * maxSeconds))
    this.buf = new Float32Array(this.capacity)
    this.writeAt = 0
    this.total = 0
  }
  push(chunk) {
    const n = chunk.length
    if (n >= this.capacity) {
      this.buf.set(chunk.subarray(n - this.capacity), 0)
      this.writeAt = 0; this.total += n
      return
    }
    const first = Math.min(n, this.capacity - this.writeAt)
    this.buf.set(chunk.subarray(0, first), this.writeAt)
    if (first < n) this.buf.set(chunk.subarray(first), 0)
    this.writeAt = (this.writeAt + n) % this.capacity
    this.total += n
  }
  get length() { return Math.min(this.total, this.capacity) }
  get duration() { return this.length / this.sampleRate }
  snapshot() {
    const len = this.length
    const out = new Float32Array(len)
    if (len === 0) return out
    if (this.total <= this.capacity) {
      out.set(this.buf.subarray(0, len), 0)
    } else {
      const tail = this.capacity - this.writeAt
      out.set(this.buf.subarray(this.writeAt), 0)
      out.set(this.buf.subarray(0, this.writeAt), tail)
    }
    return out
  }
  clear() { this.writeAt = 0; this.total = 0 }
}
