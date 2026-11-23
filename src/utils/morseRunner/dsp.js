/*
 * Ported from VE3NEA/MorseRunner (VCL/MorseKey.pas, VCL/MorseTbl.pas, VCL/MovAvg.pas,
 * VCL/Mixers.pas, VCL/VolumCtl.pas, Qsb.pas, RndFunc.pas).
 * Original author: Alex Shovkoplyas, VE3NEA.
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

export const DEFAULTRATE = 11025
export const BUFSIZE = 512
export const TWO_PI = 2 * Math.PI
export const NOISEAMP = 6000
export const MAX_OUT = 20000

export function blocksToSeconds(blocks) {
  return (blocks * BUFSIZE) / DEFAULTRATE
}

export function secondsToBlocks(sec) {
  return Math.round((sec * DEFAULTRATE) / BUFSIZE)
}

/**
 * Mulberry32 deterministic PRNG (when seeded) or Math.random wrapper.
 */
export function createRng(seed = null) {
  if (seed === null || seed === undefined) {
    return () => Math.random()
  }
  let a = seed >>> 0
  return function next() {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function rndUniform(rng) {
  return 2 * rng() - 1
}

export function rndRayleigh(rng, mean) {
  const u = Math.max(1e-12, rng())
  return mean * Math.sqrt(-Math.log(u) * (4 / Math.PI))
}

export function rndGaussLim(rng, mean, lim) {
  const u1 = Math.max(1e-12, rng())
  const u2 = rng()
  const g = Math.sqrt(-2 * Math.log(u1)) * Math.cos(TWO_PI * u2)
  const val = mean + g * (lim / 3)
  return Math.max(mean - lim, Math.min(mean + lim, val))
}

export function rndUShaped(rng) {
  return Math.sin(Math.PI * (rng() - 0.5))
}

export function rndPoisson(rng, mean) {
  if (mean <= 0) return 0
  const l = Math.exp(-mean)
  let k = 0
  let p = 1
  do {
    k += 1
    p *= rng()
  } while (p > l && k < 64)
  return k - 1
}

// International Morse code table (from VCL/MorseTbl.pas)
export const MORSE_TABLE = {
  A: '.-', B: '-...', C: '-.-.', D: '-..', E: '.', F: '..-.', G: '--.',
  H: '....', I: '..', J: '.---', K: '-.-', L: '.-..', M: '--', N: '-.',
  O: '---', P: '.--.', Q: '--.-', R: '.-.', S: '...', T: '-', U: '..-',
  V: '...-', W: '.--', X: '-..-', Y: '-.--', Z: '--..',
  0: '-----', 1: '.----', 2: '..---', 3: '...--', 4: '....-',
  5: '.....', 6: '-....', 7: '--...', 8: '---..', 9: '----.',
  '/': '-..-.', '?': '..--..', '=': '-...-', '+': '.-.-.', '.': '.-.-.-',
  ',': '--..--', '-': '-....-'
}

function blackmanHarrisKernel(x) {
  return (
    0.35875 -
    0.48829 * Math.cos(TWO_PI * x) +
    0.14128 * Math.cos(4 * Math.PI * x) -
    0.01168 * Math.cos(6 * Math.PI * x)
  )
}

function blackmanHarrisStepResponse(len) {
  const out = new Float32Array(len)
  for (let i = 0; i < len; i++) {
    out[i] = blackmanHarrisKernel(i / len)
  }
  for (let i = 1; i < len; i++) {
    out[i] += out[i - 1]
  }
  const scale = out[len - 1] > 0 ? 1 / out[len - 1] : 1
  for (let i = 0; i < len; i++) {
    out[i] *= scale
  }
  return out
}

/**
 * Port of TKeyer (VCL/MorseKey.pas): smooth Blackman-Harris CW envelope without key clicks.
 */
export class Keyer {
  constructor(rate = DEFAULTRATE, bufSize = BUFSIZE, riseTime = 0.005) {
    this.rate = rate
    this.bufSize = bufSize
    this.riseTime = riseTime
    this._makeRamp()
  }

  _makeRamp() {
    this.rampLen = Math.max(4, Math.round(2.7 * this.riseTime * this.rate))
    this.rampOn = blackmanHarrisStepResponse(this.rampLen)
    this.rampOff = new Float32Array(this.rampLen)
    for (let i = 0; i < this.rampLen; i++) {
      this.rampOff[this.rampLen - 1 - i] = this.rampOn[i]
    }
  }

  encode(txt) {
    const upper = String(txt || '').toUpperCase()
    let res = ''
    for (let i = 0; i < upper.length; i++) {
      const ch = upper[i]
      if (ch === ' ' || ch === '_') {
        res += ' '
      } else if (MORSE_TABLE[ch]) {
        res += MORSE_TABLE[ch] + ' '
      }
    }
    if (res.length > 0) {
      res = res.slice(0, -1) + '~'
    }
    return res
  }

  getEnvelope(morseMsg, wpm) {
    const clampedWpm = Math.max(10, Math.min(80, wpm || 25))
    let unitCnt = 0
    for (let i = 0; i < morseMsg.length; i++) {
      const ch = morseMsg[i]
      if (ch === '.') unitCnt += 2
      else if (ch === '-') unitCnt += 4
      else if (ch === ' ') unitCnt += 2
      else if (ch === '~') unitCnt += 1
    }

    const samplesInUnit = Math.max(this.rampLen + 2, Math.round((0.1 * this.rate * 12) / clampedWpm))
    const trueLen = unitCnt * samplesInUnit + this.rampLen
    const len = this.bufSize * Math.max(1, Math.ceil(trueLen / this.bufSize))
    const env = new Float32Array(len)

    let p = 0
    const addRampOn = () => {
      env.set(this.rampOn, p)
      p += this.rampLen
    }
    const addRampOff = () => {
      env.set(this.rampOff, p)
      p += this.rampLen
    }
    const addOn = (dur) => {
      const n = Math.max(0, dur * samplesInUnit - this.rampLen)
      env.fill(1, p, p + n)
      p += n
    }
    const addOff = (dur) => {
      p += Math.max(0, dur * samplesInUnit - this.rampLen)
    }

    for (let i = 0; i < morseMsg.length; i++) {
      const ch = morseMsg[i]
      if (ch === '.') {
        addRampOn(); addOn(1); addRampOff(); addOff(1)
      } else if (ch === '-') {
        addRampOn(); addOn(3); addRampOff(); addOff(1)
      } else if (ch === ' ') {
        addOff(2)
      } else if (ch === '~') {
        addOff(1)
      }
    }
    return env
  }
}

/**
 * Port of TMovingAverage (VCL/MovAvg.pas): 3-pass recursive complex LPF for CW selectivity.
 */
export class MovingAverage {
  constructor(points = 31, passes = 3, samplesInInput = BUFSIZE, gainDb = 0) {
    this.points = Math.max(1, Math.round(points))
    this.passes = passes
    this.samplesInInput = samplesInInput
    this.gainDb = gainDb
    this.reset()
  }

  setBandwidth(bwHz, rate = DEFAULTRATE) {
    const bw = Math.max(100, Math.min(600, bwHz))
    this.points = Math.max(1, Math.round((0.7 * rate) / bw))
    this.gainDb = 10 * Math.log10(500 / bw)
    this.reset()
  }

  reset() {
    const bufLen = this.samplesInInput + this.points
    this.bufRe = Array.from({ length: this.passes + 1 }, () => new Float64Array(bufLen))
    this.bufIm = Array.from({ length: this.passes + 1 }, () => new Float64Array(bufLen))
    this.norm = Math.pow(10, 0.05 * this.gainDb) * Math.pow(this.points, -this.passes)
  }

  _doFilter(data, bufs) {
    const n = this.samplesInInput
    const pts = this.points
    // Push new data into bufs[0]
    const b0 = bufs[0]
    b0.copyWithin(0, n)
    for (let i = 0; i < n; i++) b0[pts + i] = data[i]

    // Multi-pass recursive moving average
    for (let p = 1; p <= this.passes; p++) {
      const src = bufs[p - 1]
      const dst = bufs[p]
      dst.copyWithin(0, n)
      for (let i = pts; i < src.length; i++) {
        dst[i] = dst[i - 1] - src[i - pts] + src[i]
      }
    }

    const last = bufs[this.passes]
    const out = new Float32Array(n)
    const norm = this.norm
    for (let i = 0; i < n; i++) {
      out[i] = last[pts + i] * norm
    }
    return out
  }

  filterReIm(re, im) {
    return {
      re: this._doFilter(re, this.bufRe),
      im: this._doFilter(im, this.bufIm)
    }
  }
}

/**
 * Port of TModulator (VCL/Mixers.pas): mixes complex baseband up to audio pitch.
 */
export class Modulator {
  constructor(samplesPerSec = DEFAULTRATE, carrierFreq = 600) {
    this.samplesPerSec = samplesPerSec
    this.carrierFreq = carrierFreq
    this.phase = 0
    this.dPhase = (TWO_PI * carrierFreq) / samplesPerSec
  }

  setCarrierFreq(freq) {
    this.carrierFreq = Math.max(300, Math.min(1200, freq))
    this.dPhase = (TWO_PI * this.carrierFreq) / this.samplesPerSec
  }

  modulate(re, im) {
    const out = new Float32Array(re.length)
    let ph = this.phase
    const dPh = this.dPhase
    for (let i = 0; i < re.length; i++) {
      out[i] = re[i] * Math.sin(ph) - im[i] * Math.cos(ph)
      ph += dPh
      if (ph >= TWO_PI) ph -= TWO_PI
    }
    this.phase = ph
    return out
  }
}

/**
 * Port of TVolumeControl (VCL/VolumCtl.pas): lookahead soft-knee AGC.
 */
export class VolumeControl {
  constructor() {
    this.maxOut = MAX_OUT
    this.noiseIn = Math.pow(10, 0.05 * 76)
    this.noiseOut = Math.min(0.25 * this.maxOut, Math.pow(10, 0.05 * 76))
    this.attackSamples = 155
    this.holdSamples = 155
    this.agcEnabled = true
    this._calcBeta()
    this._makeAttackShape()
  }

  _calcBeta() {
    this.beta = this.noiseIn / Math.log(this.maxOut / (this.maxOut - this.noiseOut))
    this.defaultGain = this.noiseOut / this.noiseIn
  }

  _makeAttackShape() {
    this.len = 2 * (this.attackSamples + this.holdSamples) + 1
    this.attackShape = new Float32Array(this.len)
    for (let i = 0; i < this.attackSamples; i++) {
      const v = Math.log(0.5 - 0.5 * Math.cos(((i + 1) * Math.PI) / (this.attackSamples + 1)))
      this.attackShape[i] = v
      this.attackShape[this.len - 1 - i] = v
    }
    this.reset()
  }

  reset() {
    this.realBuf = new Float32Array(this.len)
    this.magBuf = new Float32Array(this.len)
    this.magBuf.fill(-23)
    this.bufIdx = 0
  }

  _calcAgcGain() {
    let envel = 1e-10
    let di = this.bufIdx
    const len = this.len
    const magBuf = this.magBuf
    const shape = this.attackShape
    for (let wi = 0; wi < len; wi++) {
      const sample = magBuf[di] + shape[wi]
      if (sample > envel) envel = sample
      di += 1
      if (di === len) di = 0
    }
    envel = Math.exp(envel)
    return (this.maxOut * (1 - Math.exp(-envel / this.beta))) / envel
  }

  process(data) {
    const out = new Float32Array(data.length)
    if (!this.agcEnabled) {
      for (let i = 0; i < data.length; i++) {
        const v = data[i] * this.defaultGain
        out[i] = Math.max(-this.maxOut, Math.min(this.maxOut, v))
      }
      return out
    }

    const len = this.len
    const half = len >> 1
    for (let i = 0; i < data.length; i++) {
      const v = data[i]
      this.realBuf[this.bufIdx] = v
      this.magBuf[this.bufIdx] = Math.log(Math.abs(v) + 1e-10)
      this.bufIdx += 1
      if (this.bufIdx === len) this.bufIdx = 0
      const mid = (this.bufIdx + half) % len
      out[i] = this.realBuf[mid] * this._calcAgcGain()
    }
    return out
  }
}

/**
 * Port of TQsb (Qsb.pas): Rayleigh fading envelope via 3-pass moving average.
 */
export class Qsb {
  constructor(rng, bandwidth = 0.2) {
    this.rng = rng
    this.qsbLevel = 1.0
    this.gain = 1.0
    this.setBandwidth(bandwidth)
  }

  setBandwidth(bw) {
    this.bandwidth = Math.max(0.05, bw)
    this.points = Math.max(2, Math.ceil((0.37 * DEFAULTRATE) / ((BUFSIZE / 4) * this.bandwidth)))
    this.passes = 3
    this.reQueues = Array.from({ length: this.passes }, () => new Float32Array(this.points))
    this.imQueues = Array.from({ length: this.passes }, () => new Float32Array(this.points))
    this.reSums = new Float64Array(this.passes)
    this.imSums = new Float64Array(this.passes)
    this.idx = 0
    const warmup = Math.min(200, this.points * 3)
    for (let i = 0; i < warmup; i++) {
      this.gain = this._newGain()
    }
  }

  _stepFilter(valRe, valIm) {
    let r = valRe
    let im = valIm
    const pts = this.points
    const idx = this.idx
    for (let p = 0; p < this.passes; p++) {
      this.reSums[p] += r - this.reQueues[p][idx]
      this.reQueues[p][idx] = r
      r = this.reSums[p] / pts

      this.imSums[p] += im - this.imQueues[p][idx]
      this.imQueues[p][idx] = im
      im = this.imSums[p] / pts
    }
    this.idx = (idx + 1) % pts
    return { r, im }
  }

  _newGain() {
    const { r, im } = this._stepFilter(rndUniform(this.rng), rndUniform(this.rng))
    const g = Math.sqrt((r * r + im * im) * 3 * this.points)
    return g * this.qsbLevel + (1 - this.qsbLevel)
  }

  applyTo(arr) {
    const step = BUFSIZE / 4
    const blkCnt = Math.floor(arr.length / step)
    for (let b = 0; b < blkCnt; b++) {
      const nextGain = this._newGain()
      const dG = (nextGain - this.gain) / step
      const base = b * step
      for (let i = 0; i < step; i++) {
        arr[base + i] *= this.gain
        this.gain += dG
      }
    }
  }
}
