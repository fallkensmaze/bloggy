// Assertions for src/utils/sstvModem.js (Robot 36 Color and Martin M1).
//
// An empty canvas proves nothing: a receiver with the wrong VIS bit order,
// line timing or colour matrix simply never shows an image, and noise never
// shows one either. Every receive case here encodes a synthetic image
// (gradients, shapes and a strip of pure colours) and demands it back within
// a pixel-error bound, under the impairments a radio link adds: tuning offset,
// sound-card clock error, noise, low level, clipping, a dropout and arbitrary
// AudioWorklet block sizes. The header, timing and tone frequencies are pinned
// against fixed reference values computed by hand, never by the decoder.

import assert from 'node:assert/strict'
import { AudioRingRecorder, HEADER_SECONDS, SSTV_MODES, SstvReceiver, encodeSstv, encodeWav, estimateSstvSlant, modeDurationSeconds, pixelWindow, redecodeSstvAudio, sstvLowpass, sstvSegments, synthesizeSegments, rgbToYuv, yuvToRgb } from '../src/utils/sstvModem.js'
import { createDecodeSession } from '../src/utils/sstvDecodeSession.js'

let passed = 0
const test = (name, fn) => { fn(); passed++; console.log(`  ok  ${name}`) }

function rng(seed) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647 }
function gauss(r) { return Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r()) }
function addNoise(audio, sigma, seed = 1) {
  const r = rng(seed), out = Float32Array.from(audio)
  for (let i = 0; i < out.length; i++) out[i] += sigma * gauss(r)
  return out
}
function concat(...parts) {
  const out = new Float32Array(parts.reduce((a, p) => a + p.length, 0))
  let at = 0; for (const p of parts) { out.set(p, at); at += p.length }
  return out
}

// Synthetic test card: horizontal and vertical gradients, a disc, a dark box,
// thin bars and a bottom strip of pure colours.
const STRIP = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [0, 255, 255], [255, 0, 255], [255, 255, 0], [255, 255, 255], [0, 0, 0]]
function testCard(W, H) {
  const d = new Uint8ClampedArray(W * H * 4)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let r = x * 255 / (W - 1), g = y * 255 / (H - 1), b = 128 + 100 * Math.sin(x / 17 + y / 23)
    if ((x - 200) ** 2 + (y - 90) ** 2 < 45 ** 2) { r = 250; g = 230; b = 20 }
    if (x > 30 && x < 110 && y > 40 && y < 120) { r = 20; g = 30; b = 90 }
    if (y > 140 && y < 170 && Math.floor(x / 8) % 2) { r = g = b = 235 }
    if (y >= H - 40) [r, g, b] = STRIP[Math.floor(x / (W / STRIP.length))]
    const i = (y * W + x) * 4
    d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255
  }
  return { width: W, height: H, data: d }
}
function solid(W, H, [r, g, b]) {
  const d = new Uint8ClampedArray(W * H * 4)
  for (let i = 0; i < W * H; i++) { d[i * 4] = r; d[i * 4 + 1] = g; d[i * 4 + 2] = b; d[i * 4 + 3] = 255 }
  return { width: W, height: H, data: d }
}
const PATCHES = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [0, 255, 255], [255, 0, 255], [255, 255, 0], [255, 255, 255], [0, 0, 0], [64, 64, 64], [128, 128, 128], [192, 192, 192]]
function patchCard(W, H) {
  const d = new Uint8ClampedArray(W * H * 4), pw = W / PATCHES.length
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const [r, g, b] = PATCHES[Math.min(PATCHES.length - 1, Math.floor(x / pw))], i = (y * W + x) * 4
    d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255
  }
  return { width: W, height: H, data: d }
}

// Runs a receiver over audio in blocks; returns all events (copied) and the receiver.
function receive(audio, sampleRate, { chunk = 128 } = {}) {
  const rx = new SstvReceiver(sampleRate), events = [], images = []
  const take = list => { for (const e of list) { if (e.type === 'start') images.push(rx.image); events.push({ ...e, rgba: undefined }) } }
  for (let i = 0; i < audio.length; i += chunk) take(rx.push(audio.subarray(i, i + chunk)))
  take(rx.finish())
  return { rx, events, images, kinds: events.map(e => e.type).filter(t => t !== 'rows') }
}
const luma = (d, i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]
function errors(got, want, W, rows = [0, want.length / 4 / W]) {
  let l = 0, c = [0, 0, 0], n = 0
  for (let y = rows[0]; y < rows[1]; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4
    l += Math.abs(luma(got, i) - luma(want, i)); for (let k = 0; k < 3; k++) c[k] += Math.abs(got[i + k] - want[i + k]); n++
  }
  return { luma: l / n, rgb: c.map(v => v / n) }
}
// Mean luma error of 8 × 8 block averages: zero-mean pixel noise averages out,
// a misplaced line, a timing slip or a wrong colour matrix does not.
function blockError(got, want, W, H) {
  let e = 0, n = 0
  for (let by = 0; by + 8 <= H; by += 8) for (let bx = 0; bx + 8 <= W; bx += 8) {
    let a = 0, b = 0
    for (let y = by; y < by + 8; y++) for (let x = bx; x < bx + 8; x++) { const i = (y * W + x) * 4; a += luma(got, i); b += luma(want, i) }
    e += Math.abs(a - b) / 64; n++
  }
  return e / n
}
const cards = { robot36: testCard(320, 240), martin1: testCard(320, 256) }
// Pixel-error bounds (0..255 scale). Robot 36 sends chroma at half resolution
// (2 × 2 average), so its RGB error is larger than its luma error by design.
const LIMIT = { robot36: { luma: 3, rgb: 6 }, martin1: { luma: 2, rgb: 2 } }
function expectImage(result, modeId, { luma = LIMIT[modeId].luma, rgb = LIMIT[modeId].rgb, card = cards[modeId], index = 0, label = '' } = {}) {
  const starts = result.events.filter(e => e.type === 'start'), ends = result.events.filter(e => e.type === 'end')
  assert.ok(starts.length > index, `${label} no start event (events: ${result.kinds.join(',')})`)
  assert.equal(starts[index].mode, modeId)
  assert.equal(ends[index]?.complete, true, `${label} image ${index} not complete (events: ${result.kinds.join(',')})`)
  const e = errors(result.images[index], card.data, card.width)
  assert.ok(e.luma < luma, `${label} luma error ${e.luma.toFixed(2)} ≥ ${luma}`)
  e.rgb.forEach((v, k) => assert.ok(v < rgb, `${label} channel ${'RGB'[k]} error ${v.toFixed(2)} ≥ ${rgb}`))
  return e
}
const fmt = e => `luma ${e.luma.toFixed(2)}, RGB ${e.rgb.map(v => v.toFixed(2)).join('/')}`

// Instantaneous frequency of a pure sinusoid over samples [a, b), independent
// of the receiver: x[n−1] + x[n+1] = 2·cos(ω)·x[n], solved by least squares.
function toneHz(x, sampleRate, t0, t1) {
  let num = 0, den = 0
  for (let n = Math.ceil(t0 * sampleRate) + 1; n < t1 * sampleRate - 1; n++) { num += x[n] * (x[n - 1] + x[n + 1]); den += 2 * x[n] * x[n] }
  return Math.acos(num / den) * sampleRate / (2 * Math.PI)
}

console.log('Header and timing (fixed reference values)')
const visByte = segs => {
  const bits = segs.slice(4, 12).map(s => s.hz === 1100 ? 1 : (assert.equal(s.hz, 1300), 0))
  return { bits, byte: bits.reduce((a, b, k) => a | (b << k), 0) }
}
test('Robot 36 VIS is 0x88: data bits 0,0,0,1,0,0,0 LSB first, parity 1 (1100 Hz)', () => {
  const segs = sstvSegments(solid(320, 240, [0, 0, 0]), 'robot36')
  assert.deepEqual(segs.slice(0, 4).map(s => [s.hz, s.s]), [[1900, 0.3], [1200, 0.01], [1900, 0.3], [1200, 0.03]])
  const { bits, byte } = visByte(segs)
  assert.deepEqual(bits, [0, 0, 0, 1, 0, 0, 0, 1]); assert.equal(byte, 0x88)
  assert.equal(segs[12].hz, 1200); assert.equal(segs[12].s, 0.03)
})
test('Martin M1 VIS is 0xAC: data bits 0,0,1,1,0,1,0, parity 1', () => {
  const { bits, byte } = visByte(sstvSegments(solid(320, 256, [0, 0, 0]), 'martin1'))
  assert.deepEqual(bits, [0, 0, 1, 1, 0, 1, 0, 1]); assert.equal(byte, 0xac)
})
test('total duration with lead = tail = 0: 36.91 s and 115.200 s (0.91 + lines × period)', () => {
  for (const sr of [48000, 44100]) {
    const r = encodeSstv(cards.robot36, 'robot36', { sampleRate: sr, lead: 0, tail: 0 })
    const m = encodeSstv(cards.martin1, 'martin1', { sampleRate: sr, lead: 0, tail: 0 })
    assert.ok(Math.abs(r.length / sr - 36.91) < 1.5 / sr, `Robot ${r.length / sr}`)
    assert.ok(Math.abs(m.length / sr - (0.91 + 256 * 0.446446)) < 1.5 / sr, `Martin ${m.length / sr}`)
    assert.ok(Math.abs(0.91 + 256 * 0.446446 - 115.2) < 0.001)
  }
})
test('emitter frequencies at given instants: header, sync 1200, porch 1500, black 1500, white 2300', () => {
  const sr = 48000, H = 0.91
  const black = encodeSstv(solid(320, 256, [0, 0, 0]), 'martin1', { sampleRate: sr, lead: 0, tail: 0 })
  const white = encodeSstv(solid(320, 256, [255, 255, 255]), 'martin1', { sampleRate: sr, lead: 0, tail: 0 })
  const near = (got, want, what) => assert.ok(Math.abs(got - want) < 1, `${what}: ${got.toFixed(2)} Hz, expected ${want}`)
  near(toneHz(black, sr, 0.05, 0.25), 1900, 'leader'); near(toneHz(black, sr, 0.3015, 0.3085), 1200, 'break')
  near(toneHz(black, sr, 0.61 + 0.035, 0.61 + 0.055), 1300, 'data bit 0 (first)'); near(toneHz(black, sr, 0.61 + 0.245, 0.61 + 0.265), 1100, 'parity 1')
  const line = 0.446446 * 10
  near(toneHz(black, sr, H + line + 0.0005, H + line + 0.0043), 1200, 'sync')
  near(toneHz(black, sr, H + line + 0.00491, H + line + 0.00538), 1500, 'porch')
  near(toneHz(black, sr, H + line + 0.010, H + line + 0.14), 1500, 'black')
  near(toneHz(white, sr, H + line + 0.010, H + line + 0.14), 2300, 'white')
  // Robot 36 range-limited black (Y = 16) is 1500 + 800·16/255 Hz; separators 1500 / 2300.
  const robot = encodeSstv(solid(320, 240, [0, 0, 0]), 'robot36', { sampleRate: sr, lead: 0, tail: 0 })
  near(toneHz(robot, sr, H + 0.15 * 4 + 0.015, H + 0.15 * 4 + 0.098), 1500 + 800 * 16 / 255, 'Robot black luma')
  near(toneHz(robot, sr, H + 0.15 * 4 + 0.1005, H + 0.15 * 4 + 0.104), 1500, 'Robot even separator')
  near(toneHz(robot, sr, H + 0.15 * 5 + 0.1005, H + 0.15 * 5 + 0.104), 2300, 'Robot odd separator')
})
test('phase is continuous: no sample-to-sample jump larger than a 2300 Hz tone allows', () => {
  const sr = 44100, a = encodeSstv(cards.robot36, 'robot36', { sampleRate: sr, amplitude: 1, lead: 0, tail: 0 })
  const maxStep = 2 * Math.sin(Math.PI * 2300 / sr) + 1e-4
  for (let i = 1; i < a.length; i++) assert.ok(Math.abs(a[i] - a[i - 1]) <= maxStep, `jump at ${i}`)
})
// Robot 36 at 48 kHz with the 0.35 s wake preamble (the page defaults) used to
// put a sample a hair before its scan segment: px[-1] made the phase NaN and
// the whole picture went out as NaN, i.e. silence, while the header was fine.
test('every mode, 44.1/48 kHz, with and without wake preamble: no NaN sample', () => {
  for (const sr of [44100, 48000]) for (const wakeTone of [0, 0.35]) for (const m of Object.values(SSTV_MODES)) {
    const a = encodeSstv(testCard(m.width, m.height), m.id, { sampleRate: sr, wakeTone })
    const k = a.findIndex(v => !Number.isFinite(v))
    assert.equal(k, -1, `${m.id} @ ${sr} Hz, wake ${wakeTone}: non-finite sample at ${(k / sr).toFixed(3)} s`)
  }
})
test('Robot 36 colour matrices are inverse of each other on pure colours', () => {
  for (const c of PATCHES) yuvToRgb(...rgbToYuv(...c)).forEach((v, k) => assert.ok(Math.abs(v - c[k]) < 1.5, `${c} → ${v}`))
})
test('WAV header: 16-bit PCM mono at the given rate', () => {
  const w = encodeWav(new Float32Array([0, 1, -1]), 44100), v = new DataView(w.buffer)
  assert.equal(String.fromCharCode(...w.slice(0, 4)), 'RIFF'); assert.equal(v.getUint32(24, true), 44100)
  assert.equal(v.getUint16(34, true), 16); assert.equal(v.getInt16(46, true), 32767); assert.equal(v.getInt16(48, true), -32767)
})

console.log('Demodulator filter')
test('Blackman FIR has 73 taps at 48 kHz and 67 at 44.1 kHz, unity DC gain', () => {
  assert.equal(sstvLowpass(48000).length, 73); assert.equal(sstvLowpass(44100).length, 67)
  assert.ok(Math.abs(sstvLowpass(48000).reduce((a, b) => a + b, 0) - 1) < 1e-12)
})
for (const sr of [48000, 44100]) test(`tone sweep 1100…2300 Hz at ${sr} Hz: steady-state error < ±15 Hz, delay compensated`, () => {
  let worst = 0
  for (let hz = 1100; hz <= 2300; hz += 20) {
    const rx = new SstvReceiver(sr)
    rx.push(synthesizeSegments([{ hz, s: 0.06 }], { sampleRate: sr, lead: 0, tail: 0 }))
    for (let i = Math.round(0.005 * sr); i < rx.avail - rx.taps; i++) worst = Math.max(worst, Math.abs(rx.freq[i] - hz))
  }
  assert.ok(worst < 15, `worst error ${worst.toFixed(2)} Hz`)
  // A 1200 → 2300 Hz step must cross its midpoint where the encoder put it.
  const rx = new SstvReceiver(sr)
  rx.push(synthesizeSegments([{ hz: 1200, s: 0.02 }, { hz: 2300, s: 0.02 }], { sampleRate: sr, lead: 0, tail: 0 }))
  let cross = -1
  for (let i = 1; i < rx.avail; i++) if (rx.freq[i - 1] < 1750 && rx.freq[i] >= 1750) { cross = i; break }
  assert.ok(Math.abs(cross - 0.02 * sr) <= 2, `step crossing at ${cross}, expected ${0.02 * sr}`)
})
test('exact silence is "no frequency" (0), not random tones', () => {
  const rx = new SstvReceiver(48000)
  rx.push(concat(synthesizeSegments([{ hz: 1900, s: 0.05 }], { lead: 0, tail: 0 }), new Float32Array(48000)))
  for (let i = Math.round(0.06 * 48000); i < rx.avail; i++) assert.equal(rx.freq[i], 0, `sample ${i}`)
})

console.log('Round trip')
for (const modeId of ['robot36', 'martin1']) for (const sr of [48000, 44100]) test(`${SSTV_MODES[modeId].name} at ${sr} Hz, 128-sample blocks`, () => {
  const r = receive(encodeSstv(cards[modeId], modeId, { sampleRate: sr }), sr)
  assert.deepEqual(r.kinds, ['start', 'end'])
  console.log(`      ${fmt(expectImage(r, modeId))}`)
})
test('result does not depend on the block size (1, 37, 4096, whole file)', () => {
  const sr = 44100, audio = addNoise(encodeSstv(cards.robot36, 'robot36', { sampleRate: sr }), 0.05, 9)
  const ref = receive(audio, sr).images[0]
  for (const chunk of [1, 37, 4096, audio.length]) {
    const r = receive(audio, sr, { chunk })
    assert.deepEqual(r.kinds, ['start', 'end'], `chunk ${chunk}`)
    assert.ok(r.images[0].every((v, i) => v === ref[i]), `chunk ${chunk} differs`)
  }
})
test('rows arrive in order, cover the whole image once, Robot in pairs', () => {
  for (const modeId of ['robot36', 'martin1']) {
    const r = receive(encodeSstv(cards[modeId], modeId), 48000), m = SSTV_MODES[modeId]
    const rows = r.events.filter(e => e.type === 'rows')
    let next = 0
    for (const e of rows) { assert.equal(e.y0, next); assert.equal(e.y1 - e.y0, modeId === 'robot36' ? 2 : 1); next = e.y1 }
    assert.equal(next, m.height)
  }
})
test('pure colour and grey patches come back within ±3 per channel (patch centres)', () => {
  for (const modeId of ['robot36', 'martin1']) {
    const m = SSTV_MODES[modeId], card = patchCard(m.width, m.height)
    const r = receive(encodeSstv(card, modeId), 48000), img = r.images[0], pw = m.width / PATCHES.length
    assert.equal(r.events.find(e => e.type === 'end')?.complete, true)
    PATCHES.forEach((c, p) => {
      const cx = Math.round((p + 0.5) * pw), sum = [0, 0, 0]; let n = 0
      for (let y = 100; y < 140; y++) for (let x = cx - 6; x < cx + 6; x++) { for (let k = 0; k < 3; k++) sum[k] += img[(y * m.width + x) * 4 + k]; n++ }
      sum.forEach((s, k) => assert.ok(Math.abs(s / n - c[k]) <= 3, `${modeId} patch ${c}: channel ${'RGB'[k]} = ${(s / n).toFixed(1)}`))
    })
  }
})

console.log('Impairments')
test('3 s of noise and 1 s of silence before the header', () => {
  const sr = 48000, r = rng(4), pre = new Float32Array(sr * 3).map(() => 0.2 * gauss(r))
  const res = receive(concat(pre, new Float32Array(sr), encodeSstv(cards.robot36, 'robot36', { sampleRate: sr })), sr)
  assert.deepEqual(res.kinds, ['start', 'end']); expectImage(res, 'robot36')
})
// Noise. A discriminator with a ±1 kHz filter turns white noise into
// zero-mean pixel noise whose size is set by the SNR, not by the decoder: on a
// flat grey card the same noise gives this floor. The test card must stay
// within the floor plus the clean-decode error (+20 % margin), and its 8 × 8
// block averages, where the noise cancels, must match the original closely.
function noisy(modeId, sigma, seed, sampleRate) {
  const m = SSTV_MODES[modeId], grey = solid(m.width, m.height, [128, 128, 128])
  const floorRes = receive(addNoise(encodeSstv(grey, modeId, { sampleRate }), sigma, seed), sampleRate)
  const floor = errors(floorRes.images[0], grey.data, m.width)
  const res = receive(addNoise(encodeSstv(cards[modeId], modeId, { sampleRate }), sigma, seed), sampleRate)
  const e = expectImage(res, modeId, { luma: 1.2 * (floor.luma + LIMIT[modeId].luma), rgb: 1.2 * (Math.max(...floor.rgb) + LIMIT[modeId].rgb), label: modeId })
  const block = blockError(res.images[0], cards[modeId].data, m.width, m.height)
  assert.ok(block < LIMIT[modeId].luma, `${modeId} 8×8 block luma error ${block.toFixed(2)}`)
  console.log(`      ${modeId}: ${fmt(e)} · grey-card floor luma ${floor.luma.toFixed(2)} · 8×8 blocks ${block.toFixed(2)}`)
}
test('moderate Gaussian noise (σ = 0.1 on amplitude 0.6, 18 dB over the whole band)', () => {
  for (const modeId of ['robot36', 'martin1']) noisy(modeId, 0.1, 7, 44100)
})
test('SNR fixed at 10 dB over the whole band (σ² = A²/20)', () => {
  for (const modeId of ['robot36', 'martin1']) noisy(modeId, Math.sqrt(0.6 ** 2 / 2 / 10), 13, 48000)
})
for (const off of [-120, -60, 60, 120]) test(`tuning offset ${off > 0 ? '+' : ''}${off} Hz is measured on the leader and removed`, () => {
  for (const modeId of off === 120 || off === -120 ? ['robot36', 'martin1'] : ['robot36']) {
    const res = receive(encodeSstv(cards[modeId], modeId, { offsetHz: off }), 48000)
    const start = res.events.find(e => e.type === 'start')
    assert.ok(start && Math.abs(start.offsetHz - off) < 5, `${modeId} measured ${start?.offsetHz}`)
    expectImage(res, modeId, { label: `${modeId} ${off} Hz` })
  }
})
test('clock error of 0.1 % (decoded at sampleRate × 1.001) is tracked to the last line', () => {
  for (const modeId of ['robot36', 'martin1']) {
    const res = receive(encodeSstv(cards[modeId], modeId, { sampleRate: 48000 }), 48000 * 1.001)
    console.log(`      ${modeId}: ${fmt(expectImage(res, modeId, { label: modeId }))}`)
    const rows = SSTV_MODES[modeId].height
    const tail = errors(res.images[0], cards[modeId].data, 320, [rows - 40, rows])
    assert.ok(tail.luma < LIMIT[modeId].luma, `${modeId} last 40 rows luma ${tail.luma.toFixed(2)}`)
  }
})
test('offset and clock error together (−120 Hz, −0.1 %; +120 Hz, +0.1 %), clean and with noise', () => {
  for (const [off, k, modeId] of [[-120, 1 / 1.001, 'martin1'], [120, 1.001, 'robot36']]) {
    const audio = encodeSstv(cards[modeId], modeId, { sampleRate: 44100, offsetHz: off })
    expectImage(receive(audio, 44100 * k), modeId, { label: `${modeId} ${off} Hz ${k}` })
    const res = receive(addNoise(audio, 0.05, 3), 44100 * k)
    expectImage(res, modeId, { luma: 10, rgb: 16, label: `${modeId} ${off} Hz ${k} noisy` })
    const block = blockError(res.images[0], cards[modeId].data, 320, SSTV_MODES[modeId].height)
    assert.ok(block < LIMIT[modeId].luma, `${modeId} 8×8 blocks ${block.toFixed(2)}`)
  }
})
test('amplitude 0.01 (−40 dB) decodes as well as full level', () => {
  expectImage(receive(encodeSstv(cards.martin1, 'martin1', { amplitude: 0.01 }), 48000), 'martin1')
  expectImage(receive(encodeSstv(cards.robot36, 'robot36', { amplitude: 0.01, sampleRate: 44100 }), 44100), 'robot36')
})
test('clipped input (×10 and saturated at ±1) still decodes', () => {
  for (const modeId of ['robot36', 'martin1']) {
    const clipped = encodeSstv(cards[modeId], modeId).map(v => Math.max(-1, Math.min(1, v * 10)))
    console.log(`      ${modeId}: ${fmt(expectImage(receive(clipped, 48000), modeId, { label: modeId }))}`)
  }
})
test('1 s of silence in the middle of a Martin M1: resynchronises and finishes', () => {
  const sr = 48000, audio = encodeSstv(cards.martin1, 'martin1', { sampleRate: sr })
  const at = Math.round((0.2 + 0.91 + 100 * 0.446446 + 0.1) * sr)
  audio.fill(0, at, at + sr)
  const res = receive(audio, sr)
  assert.deepEqual(res.kinds, ['start', 'end']); assert.equal(res.events.find(e => e.type === 'end').complete, true)
  const before = errors(res.images[0], cards.martin1.data, 320, [0, 100]), after = errors(res.images[0], cards.martin1.data, 320, [104, 256])
  assert.ok(before.luma < 2 && after.luma < 2, `before ${before.luma.toFixed(2)}, after ${after.luma.toFixed(2)}`)
})
test('1 s of silence inserted (timing shifted): ends incomplete, then decodes the next image', () => {
  const sr = 48000, audio = encodeSstv(cards.martin1, 'martin1', { sampleRate: sr })
  const at = Math.round((0.2 + 0.91 + 100 * 0.446446 + 0.1) * sr)
  const res = receive(concat(audio.subarray(0, at), new Float32Array(sr), audio.subarray(at), encodeSstv(cards.robot36, 'robot36', { sampleRate: sr })), sr)
  const ends = res.events.filter(e => e.type === 'end')
  assert.equal(res.events.filter(e => e.type === 'start').length, 2, res.kinds.join(','))
  assert.equal(ends.length, 2); assert.equal(ends[1].complete, true)
  const first = errors(res.images[0], cards.martin1.data, 320, [0, 100])
  assert.ok(first.luma < 2, `lines before the gap ${first.luma.toFixed(2)}`)
  expectImage(res, 'robot36', { index: 1 })
})

// Noise bench. SNR is the tone power A²/2 over the noise in a 3 kHz audio
// band, the way a receiver's audio is judged: white noise of variance σ² has
// σ²·6000/fs there, so σ² = (A²/2)·(fs/6000)/SNR. The errors are printed for
// every case, and the bounds below were set on the measured values with some
// margin. Before the noise work (trimmed mean of the central half of each
// pixel, first-crossing sync, strict header) the same cases gave, as luma /
// mean RGB error: Robot 36 at 10 dB 28.1 / 44.6, at 6 dB lost after 23 lines,
// at 3 and 0 dB and in the room no image; Martin M1 at 10 dB 17.4 / 25.1, at
// 6 dB 26.0 / 37.3, at 3 and 0 dB and in the room no image. 0 dB is the
// threshold: it decodes in about half the noise realisations, so it is only
// printed.
console.log('Noise bench (SNR in a 3 kHz band, 48 kHz)')
const sigmaFor = (amplitude, snrDb, sr = 48000) => Math.sqrt(amplitude ** 2 / 2 * (sr / 6000) / 10 ** (snrDb / 10))
// A phone in a room: level 0.05, white noise at 10 dB, rumble (one-pole low-pass
// near 75 Hz, σ 0.1, whose 6 dB/octave tail still reaches the SSTV band), mains
// hum at 50 and 100 Hz (0.08 + 0.04, above the signal) and soft saturation.
function roomAudio(audio, seed, sr = 48000) {
  const r = rng(seed), out = new Float32Array(audio.length), s = sigmaFor(0.05, 10, sr), k = 0.01, g = 0.1 * Math.sqrt((2 - k) / k)
  let lp = 0
  for (let i = 0; i < audio.length; i++) {
    lp += k * (g * gauss(r) - lp)
    const hum = 0.08 * Math.sin(2 * Math.PI * 50 * i / sr) + 0.04 * Math.sin(2 * Math.PI * 100 * i / sr + 1)
    out[i] = Math.tanh(2.5 * (audio[i] / 12 + lp + hum + s * gauss(r))) / 2.5
  }
  return out
}
const BENCH = [
  { name: 'white 10 dB', make: a => addNoise(a, sigmaFor(0.6, 10), 11), robot36: [26, 41, 9], martin1: [13, 19, 3.5], snr: 10 },
  { name: 'white 6 dB', make: a => addNoise(a, sigmaFor(0.6, 6), 11), robot36: [35, 55, 14.5], martin1: [16, 23, 6], snr: 6 },
  { name: 'white 3 dB', make: a => addNoise(a, sigmaFor(0.6, 3), 11), robot36: [45, 70, 23], martin1: [24, 33, 11], snr: 3 },
  { name: 'white 0 dB', make: a => addNoise(a, sigmaFor(0.6, 0), 11) },
  { name: 'room (hum, rumble, saturation)', make: a => roomAudio(a, 11), robot36: [54, 82, 33], martin1: [36, 47, 26] },
  { name: 'level 0.05, 6 dB, 12-bit', make: a => { const s = sigmaFor(0.05, 6), r = rng(11); return a.map(v => Math.round((v / 12 + s * gauss(r)) * 2048) / 2048) }, robot36: [35, 55, 14.5], martin1: [16, 23, 6] }
]
const meanRgb = e => (e.rgb[0] + e.rgb[1] + e.rgb[2]) / 3
for (const modeId of ['robot36', 'martin1']) {
  const clean = encodeSstv(cards[modeId], modeId, { sampleRate: 48000 })
  for (const c of BENCH) test(`${SSTV_MODES[modeId].name}, ${c.name}${c[modeId] ? `: luma < ${c[modeId][0]}, RGB < ${c[modeId][1]}` : ' (printed only)'}`, () => {
    const res = receive(c.make(clean), 48000, { chunk: 4096 })
    const start = res.events.find(e => e.type === 'start'), end = res.events.find(e => e.type === 'end')
    if (!c[modeId]) {
      const e = start && start.mode === modeId && res.images[0] ? errors(res.images[0], cards[modeId].data, 320) : null
      console.log(`      ${e ? `luma ${e.luma.toFixed(2)}, RGB ${meanRgb(e).toFixed(2)}, ${end?.lines} lines, SNR ${end?.snrDb?.toFixed(1)} dB` : 'no image'}`)
      return
    }
    assert.equal(start?.mode, modeId, `${c.name}: events ${res.kinds.join(',')}`)
    assert.equal(end?.complete, true, `${c.name}: image not complete (events ${res.kinds.join(',')})`)
    const e = errors(res.images[0], cards[modeId].data, 320), block = blockError(res.images[0], cards[modeId].data, 320, SSTV_MODES[modeId].height)
    console.log(`      luma ${e.luma.toFixed(2)}, RGB ${meanRgb(e).toFixed(2)} · 8×8 blocks ${block.toFixed(2)} · estimated SNR ${end.snrDb.toFixed(1)} dB`)
    assert.ok(e.luma < c[modeId][0], `luma ${e.luma.toFixed(2)}`)
    assert.ok(meanRgb(e) < c[modeId][1], `RGB ${meanRgb(e).toFixed(2)}`)
    // Most of the noise averages out in 8 × 8 blocks (not all: pixels clip at
    // 0 and 255); a slipped line or a lost contrast does not.
    assert.ok(block < c[modeId][2], `8×8 block luma error ${block.toFixed(2)}`)
    // Estimated SNR within ±1.5 dB of the true one for white noise.
    if (c.snr !== undefined) assert.ok(Math.abs(end.snrDb - c.snr) < 1.5, `estimated SNR ${end.snrDb.toFixed(1)} dB, true ${c.snr} dB`)
  })
}
test('estimated SNR of a clean signal is high (> 15 dB) and the receiver exposes it only while receiving', () => {
  for (const modeId of ['robot36', 'martin1']) {
    const res = receive(encodeSstv(cards[modeId], modeId), 48000)
    assert.ok(res.events.find(e => e.type === 'end').snrDb > 15, modeId)
    assert.equal(res.rx.snrDb, null)
  }
})
test('pixel window: central half at ≥ 16 dB, two pixels at ≤ 4 dB, linear between', () => {
  assert.equal(pixelWindow(30), 0.5); assert.equal(pixelWindow(16), 0.5); assert.equal(pixelWindow(10), 1.25)
  assert.equal(pixelWindow(4), 2); assert.equal(pixelWindow(-5), 2)
})
// Bars 2 px wide (4 px period), white/black: a clean signal must keep its
// sharpness. Before the noise work the modulation was 59 % (Robot 36 luma) and
// 82 % (Martin M1); the 400 Hz high-pass costs about 2 points.
test('clean sharpness: 4 px period bars keep ≥ 52 % (Robot 36) and ≥ 75 % (Martin M1) modulation', () => {
  for (const [modeId, min] of [['robot36', 52], ['martin1', 75]]) {
    const H = SSTV_MODES[modeId].height, d = new Uint8ClampedArray(320 * H * 4)
    const on = x => Math.floor(x / 2) % 2 === 1
    for (let y = 0; y < H; y++) for (let x = 0; x < 320; x++) { const i = (y * 320 + x) * 4; d[i] = d[i + 1] = d[i + 2] = on(x) ? 235 : 20; d[i + 3] = 255 }
    const img = receive(encodeSstv({ width: 320, height: H, data: d }, modeId), 48000, { chunk: 4096 }).images[0]
    let hi = 0, lo = 0, n = 0
    for (let y = 20; y < H - 20; y++) for (let x = 40; x < 280; x++) { const v = img[(y * 320 + x) * 4 + 1]; if (on(x)) hi += v; else lo += v; n++ }
    const depth = (hi - lo) / (n / 2) / 215 * 100
    console.log(`      ${modeId}: ${depth.toFixed(0)} %`)
    assert.ok(depth >= min, `${modeId} modulation ${depth.toFixed(1)} %`)
  }
})
test('mains hum and rumble far above the signal, without picture, produce no image', () => {
  const sr = 48000, quiet = new Float32Array(sr * 20)
  assert.deepEqual(receive(roomAudio(quiet, 5), sr).kinds, [])
})

console.log('Room echo (speaker to microphone across a room)')
// Direct sound plus a diffuse tail: about one reflection every 0.5 ms with
// Gaussian amplitude decaying 60 dB in rt60, scaled to a direct-to-reverberant
// ratio drr (dB). A phone a metre or two from a speaker in an ordinary room
// sits around 0 dB. The echo smears the 10 ms break and, through comb
// notches, can hide the 1200 Hz start bit and the line syncs: the header used
// to be found in 6 of 16 rooms at 0 dB, and a found image was dropped as
// `lost` after 12 lines without a sync.
function echoTaps(rt60, drr, seed, sr = 48000) {
  const r = rng(seed), taps = [[0, 1]], tau = rt60 / 6.9
  let e = 0
  for (let t = 0.002; t < rt60; t += 0.0005 * (0.5 + r())) { const a = gauss(r) * Math.exp(-t / tau); taps.push([Math.round(t * sr), a]); e += a * a }
  const g = 10 ** (-drr / 20) / Math.sqrt(e)
  for (let k = 1; k < taps.length; k++) taps[k][1] *= g
  return taps
}
function withEcho(x, taps) {
  const y = new Float32Array(x.length)
  for (const [d, c] of taps) for (let i = d; i < x.length; i++) y[i] += c * x[i - d]
  return y
}
test('room echo (RT60 0.4 s, 0 dB direct-to-reverberant): header found in the right mode in ≥ 12 of 16 rooms, never the wrong one', () => {
  const sr = 48000, grey = solid(320, 256, [128, 128, 128])
  for (const modeId of ['robot36', 'martin1']) {
    const head = encodeSstv(grey, modeId, { sampleRate: sr }).subarray(0, 3 * sr)
    let found = 0
    for (let seed = 1; seed <= 16; seed++) {
      const starts = receive(withEcho(head, echoTaps(0.4, 0, seed)), sr, { chunk: 4096 }).events.filter(e => e.type === 'start')
      assert.ok(starts.length <= 1 && starts.every(e => e.mode === modeId), `${modeId} seed ${seed}: ${starts.map(e => e.mode)}`)
      found += starts.length
    }
    console.log(`      ${modeId}: ${found}/16`)
    assert.ok(found >= 12, `${modeId}: header found in ${found}/16`)
  }
})
test('room echo: a Robot 36 picture whose syncs are buried runs on to the last line, on time', () => {
  const sr = 48000
  const res = receive(withEcho(encodeSstv(cards.robot36, 'robot36', { sampleRate: sr }), echoTaps(0.4, 0, 1)), sr, { chunk: 4096 })
  assert.deepEqual(res.kinds, ['start', 'end'])
  const end = res.events.find(e => e.type === 'end')
  assert.equal(end.complete, true); assert.equal(end.lines, 240)
  // The echo of earlier pixels and lines blurs the picture itself (at 0 dB
  // it is barely recognisable, whatever the decoder), so what is checked is
  // the timing: after 240 lines the receiver must expect line 240 where the
  // encoder put it (0.2 s lead + 0.91 s header + 240 × 150 ms), within 2 ms.
  const want = (0.2 + HEADER_SECONDS + 240 * 0.15) * sr, slip = (res.rx.expected - want) / sr * 1000
  console.log(`      line timing after 240 lines: ${slip.toFixed(2)} ms`)
  assert.ok(Math.abs(slip) <= 2, `line timing ${slip.toFixed(2)} ms`)
})

console.log('False positives and header checks')
test('30 s of pure noise produce no image', () => {
  const sr = 48000, r = rng(17)
  assert.deepEqual(receive(new Float32Array(sr * 30).map(() => 0.3 * gauss(r)), sr).kinds, [])
})
test('isolated tones and leader-like bursts without a valid header produce no image', () => {
  const sr = 44100, opts = { sampleRate: sr, lead: 0.1, tail: 0.1 }
  const cases = [
    [{ hz: 1900, s: 3 }], [{ hz: 1200, s: 2 }], [{ hz: 1500, s: 1 }, { hz: 2300, s: 1 }],
    [{ hz: 1900, s: 0.3 }, { hz: 1200, s: 0.2 }, { hz: 1900, s: 0.3 }, { hz: 1200, s: 0.4 }], // break too long
    [{ hz: 1900, s: 0.3 }, { hz: 1200, s: 0.01 }, { hz: 1900, s: 0.3 }], // header without VIS
    [{ hz: 1900, s: 0.3 }, { hz: 1200, s: 0.01 }, { hz: 1900, s: 0.3 }, { hz: 1200, s: 0.3 }] // all-zero bits at 1200 Hz
  ]
  for (const segs of cases) assert.deepEqual(receive(synthesizeSegments(segs, opts), sr).kinds, [], JSON.stringify(segs.map(s => s.hz)))
})
test('wrong parity is rejected', () => {
  for (const modeId of ['robot36', 'martin1']) {
    assert.deepEqual(receive(encodeSstv(cards[modeId], modeId, { parity: 0 }), 48000).kinds, [], modeId)
  }
})
test('unknown VIS is ignored and a valid image after it is still received', () => {
  const sr = 48000
  const unknown = encodeSstv(cards.robot36, 'robot36', { sampleRate: sr, vis: 0x2a, parity: 1 }) // 42 = 0101010b, three ones
  const res = receive(concat(unknown, encodeSstv(cards.robot36, 'robot36', { sampleRate: sr })), sr)
  assert.deepEqual(res.kinds, ['start', 'end']); expectImage(res, 'robot36')
})
test('two images in one stream (Robot 36 then Martin M1) are both received', () => {
  const sr = 44100
  const res = receive(concat(encodeSstv(cards.robot36, 'robot36', { sampleRate: sr }), encodeSstv(cards.martin1, 'martin1', { sampleRate: sr })), sr)
  assert.deepEqual(res.kinds, ['start', 'end', 'start', 'end'])
  expectImage(res, 'robot36', { index: 0 }); expectImage(res, 'martin1', { index: 1 })
  assert.notEqual(res.images[0], res.images[1], 'a new image buffer per start')
})
test('header cut short (inside the VIS) produces no image', () => {
  const sr = 48000, audio = encodeSstv(cards.robot36, 'robot36', { sampleRate: sr })
  assert.deepEqual(receive(audio.subarray(0, Math.round((0.2 + 0.75) * sr)), sr).kinds, [])
})
test('transmission cut after 30 lines: lost and incomplete end in silence; incomplete end on finish()', () => {
  const sr = 48000, audio = encodeSstv(cards.robot36, 'robot36', { sampleRate: sr })
  const cut = audio.subarray(0, Math.round((0.2 + 0.91 + 30 * 0.15) * sr))
  const silent = receive(concat(cut, new Float32Array(sr * 4)), sr)
  assert.deepEqual(silent.kinds, ['start', 'lost', 'end']); assert.equal(silent.events.find(e => e.type === 'end').complete, false)
  const finished = receive(cut, sr)
  assert.deepEqual(finished.kinds, ['start', 'end']); assert.equal(finished.events.find(e => e.type === 'end').complete, false)
  const r = new SstvReceiver(sr); r.push(cut); r.finish(); assert.equal(r.state, 'idle')
  assert.ok(errors(silent.images[0], cards.robot36.data, 320, [0, 28]).luma < 3)
})

console.log('Additional standard modes, mobile acoustic impairments and rescue tools')
test('Robot 72, Martin M2, Scottie S1/S2 and PD 120 VIS bytes, durations and clean round trips', () => {
  const expectedVis = { robot72: 0x0c, martin2: 0x28, scottie1: 0x3c, scottie2: 0xb8, pd120: 0x5f }
  for (const [modeId, wantByte] of Object.entries(expectedVis)) {
    const m = SSTV_MODES[modeId], card = testCard(m.width, m.height)
    const segs = sstvSegments(solid(m.width, m.height, [0, 0, 0]), modeId)
    assert.equal(visByte(segs).byte, wantByte, `${modeId} VIS byte`)
    const audio = encodeSstv(card, modeId, { sampleRate: 48000, lead: 0, tail: 0 })
    assert.ok(Math.abs(audio.length / 48000 - modeDurationSeconds(m)) < 2 / 48000, `${modeId} duration`)
    const res = receive(encodeSstv(card, modeId, { sampleRate: 48000 }), 48000, { chunk: 4096 })
    const lim = modeId === 'robot72' || modeId === 'pd120' ? { luma: 3.5, rgb: 6.5 } : { luma: 2.5, rgb: 3 }
    const e = expectImage(res, modeId, { card, luma: lim.luma, rgb: lim.rgb, label: modeId })
    console.log(`      ${modeId} (${m.width}×${m.height}): ${fmt(e)}`)
  }
})
test('sample rates 16000 Hz, 88200 Hz and 96000 Hz decode cleanly without ring-buffer wrap', () => {
  for (const sr of [16000, 88200, 96000]) {
    const res = receive(encodeSstv(cards.robot36, 'robot36', { sampleRate: sr }), sr, { chunk: 2048 })
    expectImage(res, 'robot36', { luma: sr === 16000 ? 4.5 : 3, rgb: sr === 16000 ? 8 : 6, label: `${sr} Hz` })
  }
})
test('mobile micro-speaker 2nd-harmonic distortion (HPF 1450 Hz + asymmetric saturation) still decodes', () => {
  const sr = 48000
  const K = Math.tan(Math.PI * 1450 / sr), nrm = 1 / (1 + Math.SQRT2 * K + K * K)
  const b0 = nrm, a1 = 2 * (K * K - 1) * nrm, a2 = (1 - Math.SQRT2 * K + K * K) * nrm
  const speakerDistort = x => {
    const out = new Float32Array(x.length); let s1 = 0, s2 = 0
    for (let i = 0; i < x.length; i++) {
      const u = x[i], v = b0 * u + s1; s1 = -2 * b0 * u - a1 * v + s2; s2 = b0 * u - a2 * v
      const d = 3.0 * v; out[i] = Math.tanh(d + 0.45 * d * d)
    }
    return out
  }
  for (const modeId of ['robot36', 'martin1']) {
    const res = receive(speakerDistort(encodeSstv(cards[modeId], modeId, { sampleRate: sr })), sr, { chunk: 4096 })
    const e = expectImage(res, modeId, { luma: 15, rgb: 24, label: `${modeId} 2nd harmonic` })
    console.log(`      ${modeId} speaker H2: ${fmt(e)}`)
  }
})
test('truncated leader (400 ms lost on mic/Bluetooth wakeup) and wakeTone preamble both decode', () => {
  const sr = 48000
  const full = encodeSstv(cards.robot36, 'robot36', { sampleRate: sr, lead: 0 })
  const cutLeader = full.subarray(Math.round(0.40 * sr))
  expectImage(receive(cutLeader, sr, { chunk: 2048 }), 'robot36', { label: 'truncated leader' })
  const withWake = encodeSstv(cards.martin1, 'martin1', { sampleRate: sr, lead: 0.15, wakeTone: 0.35 })
  expectImage(receive(withWake, sr, { chunk: 4096 }), 'martin1', { label: 'wakeTone preamble' })
})
test('mid-image 10 ms audio dropout (buffer xrun) re-anchors and recovers the bottom of the frame', () => {
  const sr = 48000, audio = encodeSstv(cards.robot36, 'robot36', { sampleRate: sr })
  const at = Math.round((0.2 + HEADER_SECONDS + 80 * 0.15 + 0.05) * sr)
  const drop = Math.round(0.010 * sr)
  const glitched = concat(audio.subarray(0, at), audio.subarray(at + drop), new Float32Array(sr * 0.3))
  const res = receive(glitched, sr, { chunk: 2048 })
  const tail = errors(res.images[0], cards.robot36.data, 320, [110, 236])
  assert.ok(tail.luma < 6, `tail luma after 10 ms xrun: ${tail.luma.toFixed(2)}`)
})
test('slow amplitude fading (±65 % envelope modulation at 12 dB SNR) keeps accurate SNR and image', () => {
  const sr = 48000, clean = encodeSstv(cards.robot36, 'robot36', { sampleRate: sr })
  const r = rng(29), s = sigmaFor(0.6, 12, sr), faded = new Float32Array(clean.length)
  for (let i = 0; i < clean.length; i++) {
    const env = 1 + 0.65 * Math.sin(2 * Math.PI * 0.9 * i / sr)
    faded[i] = clean[i] * env + s * gauss(r)
  }
  const res = receive(faded, sr, { chunk: 4096 })
  const end = res.events.find(e => e.type === 'end')
  assert.ok(end.snrDb > 4, `faded SNR estimate collapsed to ${end.snrDb}`)
  expectImage(res, 'robot36', { luma: 24, rgb: 36, label: 'fading' })
})
test('blind sync (VIS header completely missing) locks onto ongoing Robot 36 and Martin M1, never on noise', () => {
  const sr = 48000
  for (const [modeId, skipLines, checkFrom, checkTo] of [['robot36', 20, 0, 140], ['martin1', 12, 0, 180]]) {
    const full = encodeSstv(cards[modeId], modeId, { sampleRate: sr, lead: 0 })
    const mid = full.subarray(Math.round((HEADER_SECONDS + skipLines * SSTV_MODES[modeId].lineMs * 0.001 + 0.03) * sr))
    const rx = new SstvReceiver(sr, { blindSync: true })
    let start = null
    for (let i = 0; i < mid.length; i += 4096) {
      for (const e of rx.push(mid.subarray(i, i + 4096))) if (e.type === 'start') start = e
    }
    rx.finish()
    assert.equal(start?.mode, modeId, `blind sync ${modeId}`)
    assert.ok(rx.lineIndex >= checkTo - checkFrom + 20, `blind sync lines ${rx.lineIndex}`)
  }
  const r = rng(41), noise = new Float32Array(sr * 12).map(() => 0.3 * gauss(r))
  const rxN = new SstvReceiver(sr, { blindSync: true })
  const ev = [...rxN.push(noise), ...rxN.finish()]
  assert.equal(ev.filter(e => e.type === 'start').length, 0, 'no false blind sync on pure noise')
})
test('redecodeSstvAudio rescues slanted VIS-less audio, reports unknown VIS, and AudioRingRecorder wraps cleanly', () => {
  const sr = 48000
  const slanted = encodeSstv(cards.robot36, 'robot36', { sampleRate: Math.round(sr * 1.0015), lead: 0 })
  const noVis = slanted.subarray(Math.round((HEADER_SECONDS + 10 * 0.15) * sr * 1.0015))
  const rescued = redecodeSstvAudio(noVis, sr, { modeId: 'robot36', slantPpm: 1500, lockSlant: true })
  assert.equal(rescued.images.length, 1)
  assert.equal(rescued.images[0].mode, 'robot36')
  assert.ok(rescued.images[0].lines >= 200)

  const unk = encodeSstv(cards.robot36, 'robot36', { sampleRate: sr, vis: 0x2a, parity: 1 }).subarray(0, 3 * sr)
  const unkRes = redecodeSstvAudio(unk, sr, { modeId: 'auto', blindSync: false })
  assert.deepEqual(unkRes.unknownVis, [0x2a])

  const ring = new AudioRingRecorder(100, 1) // capacity = 200 samples (minimum 2 s)
  ring.push(Float32Array.from({ length: 150 }, (_, i) => i + 1))
  ring.push(Float32Array.from({ length: 120 }, (_, i) => 151 + i))
  const snap = ring.snapshot()
  assert.equal(snap.length, 200)
  assert.equal(snap[0], 71); assert.equal(snap[199], 270)
})

console.log('Automatic slant estimate (rescue)')
// Two devices never share a sample clock. A recording stretched by a known
// factor has a known line period, so the estimate is checked against the
// stretch itself, never against the receiver. A picture with a vertical bar
// then shows whether re-decoding with the estimate comes out straight.
function stretchPpm(x, ppm) {
  const k = 1 + ppm * 1e-6, n = Math.floor(x.length * k), o = new Float32Array(n)
  for (let i = 0; i < n; i++) { const t = i / k, j = Math.floor(t), f = t - j; o[i] = (x[j] ?? 0) * (1 - f) + (x[j + 1] ?? 0) * f }
  return o
}
function roomEcho(x) {
  const o = Float32Array.from(x)
  for (const [ms, g] of [[7, 0.5], [19, 0.35], [33, 0.2]]) { const d = Math.round(ms * 48); for (let i = d; i < x.length; i++) o[i] += g * x[i - d] }
  return o
}
function barCard(W, H) {
  const d = new Uint8ClampedArray(W * H * 4)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4, v = x >= 60 && x < 72 ? 255 : 30
    d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255
  }
  return { width: W, height: H, data: d }
}
// Left edge of the bar (half-way crossing of green) averaged over a band of rows.
function barEdge(rgba, W, y0, y1) {
  let s = 0, n = 0
  for (let y = y0; y < y1; y++) for (let x = 20; x < 150; x++) {
    const a = rgba[(y * W + x - 1) * 4 + 1], b = rgba[(y * W + x) * 4 + 1]
    if (a < 142 && b >= 142) { s += x - 1 + (142 - a) / (b - a); n++; break }
  }
  return n ? s / n : NaN
}
test('slant estimate within 5 ppm for every mode family, clean, noisy and with room echo', () => {
  const sr = 48000
  for (const id of ['robot36', 'martin1', 'scottie1', 'pd120']) {
    const m = SSTV_MODES[id], base = encodeSstv(barCard(m.width, m.height), id, { sampleRate: sr, wakeTone: 0.35 })
    for (const [ppm, cond] of [[-800, 'clean'], [450, 'noise'], [-300, 'echo'], [1500, 'echo']]) {
      let a = stretchPpm(base, ppm)
      if (cond === 'echo') a = roomEcho(a)
      if (cond !== 'clean') a = addNoise(a, 0.15, 21)
      const r = estimateSstvSlant(a, sr)
      assert.ok(r, `${id} ${ppm} ppm ${cond}: no estimate`)
      assert.equal(r.modeId, id, `${id} ${ppm} ppm ${cond}: mode`)
      assert.ok(Math.abs(r.ppm - ppm) <= 5, `${id} ${ppm} ppm ${cond}: estimated ${r.ppm.toFixed(1)} ppm`)
      assert.ok(r.lines >= 0.9 * m.scanLines, `${id} ${ppm} ppm ${cond}: only ${r.lines} lines used`)
    }
  }
})
test('re-decoding with the estimated slant is straight (bar drift under 1 px), also after 30 s of noise', () => {
  const sr = 48000
  for (const [id, ppm] of [['robot36', -1200], ['martin1', 900]]) {
    const m = SSTV_MODES[id]
    const lead = addNoise(new Float32Array(sr * 30), 0.05, 4)
    const sig = stretchPpm(encodeSstv(barCard(m.width, m.height), id, { sampleRate: sr }), ppm)
    const a = addNoise(concat(lead, sig), 0.05, 5)
    const r = estimateSstvSlant(a, sr)
    assert.ok(r && r.modeId === id && r.fromSec > 29, `${id}: estimate ${JSON.stringify(r)}`)
    // What the page does: keep Automático, start 1.6 s before the measured picture, the pulses keep refining the phase.
    const { images } = redecodeSstvAudio(a, sr, { startSec: Math.floor((r.fromSec - 1.6) / 0.2) * 0.2, slantPpm: Math.round(r.ppm) })
    const img = images.find(i => i.mode === id)
    assert.ok(img && img.lines === m.height, `${id}: complete picture`)
    const top = barEdge(img.rgba, m.width, 8, 28), bottom = barEdge(img.rgba, m.width, m.height - 28, m.height - 8)
    assert.ok(Math.abs(bottom - top) < 1, `${id} ${ppm} ppm: bar moved ${(bottom - top).toFixed(2)} px top to bottom`)
    // Horizontal phase too: the bar starts at x = 60 (locking the slope from the VIS alone put it 2 px left).
    assert.ok(Math.abs(top - 60) < 1.5, `${id}: bar at ${top.toFixed(2)} px instead of 60`)
  }
})
test('slant estimate refuses noise, a steady tone and a short clip', () => {
  const sr = 48000
  assert.equal(estimateSstvSlant(addNoise(new Float32Array(sr * 40), 0.3, 8), sr), null)
  const tone = new Float32Array(sr * 20); for (let i = 0; i < tone.length; i++) tone[i] = 0.5 * Math.sin(2 * Math.PI * 1200 * i / sr)
  assert.equal(estimateSstvSlant(tone, sr), null)
  assert.equal(estimateSstvSlant(new Float32Array(sr), sr), null)
})

test('long audio dropouts (40–200 ms) are found again within a few lines', () => {
  const sr = 48000, audio = encodeSstv(cards.robot36, 'robot36', { sampleRate: sr })
  const at = Math.round((0.2 + HEADER_SECONDS + 80 * 0.15 + 0.05) * sr)
  for (const ms of [40, 100, 200]) {
    const drop = Math.round(ms / 1000 * sr)
    const glitched = concat(audio.subarray(0, at), audio.subarray(at + drop), new Float32Array(sr * 0.5))
    const res = receive(glitched, sr, { chunk: 2048 })
    const tail = errors(res.images[0], cards.robot36.data, 320, [120, 230])
    assert.ok(tail.luma < 8, `tail luma after ${ms} ms dropout: ${tail.luma.toFixed(2)}`)
  }
})
test('Robot 36 joined on either line parity keeps red red and yellow yellow', () => {
  const sr = 48000
  for (const [r, g, b] of [[220, 30, 30], [230, 220, 30]]) {
    const audio = encodeSstv(solid(320, 240, [r, g, b]), 'robot36', { sampleRate: sr })
    for (const line of [40, 41]) {
      const rx = new SstvReceiver(sr, { blindSync: false }), from = Math.round((0.2 + HEADER_SECONDS + line * 0.15) * sr)
      rx.push(audio.subarray(from, from + 4096))
      rx.forceStart('robot36', { atSample: 0 })
      const img = rx.image
      rx.push(audio.subarray(from + 4096, from + 12 * sr))
      const i = (30 * 320 + 160) * 4
      assert.ok(Math.abs(img[i] - r) < 40 && Math.abs(img[i + 2] - b) < 40, `line ${line}: got ${img[i]},${img[i + 1]},${img[i + 2]} for ${r},${g},${b}`)
    }
  }
})
test('Scottie S1 without a VIS header is picked up by blind sync', () => {
  const sr = 48000, m = SSTV_MODES.scottie1, audio = encodeSstv(testCard(m.width, m.height), 'scottie1', { sampleRate: sr })
  const rx = new SstvReceiver(sr, { blindSync: true }), part = audio.subarray(8 * sr, 16 * sr), started = []
  for (let i = 0; i < part.length; i += 4096) for (const e of rx.push(part.subarray(i, i + 4096))) if (e.type === 'start') started.push(e.mode)
  assert.deepEqual(started, ['scottie1'])
})
test('the live decode session batches rows and answers flush', () => {
  const sr = 48000, got = []
  const session = createDecodeSession(sr, message => got.push(message))
  const audio = encodeSstv(cards.robot36, 'robot36', { sampleRate: sr })
  for (let i = 0; i < audio.length; i += 2048) session.handle({ type: 'pcm', samples: audio.subarray(i, i + 2048) })
  session.handle({ type: 'flush' })
  const rows = got.filter(e => e.type === 'rows'), end = got.find(e => e.type === 'end')
  assert.ok(end?.complete && rows.at(-1).y1 === 240 && got.at(-1).type === 'flushed', got.map(e => e.type).join(','))
})

test('PD 90 and PD 180 decode from their VIS header', () => {
  const sr = 48000
  for (const modeId of ['pd90', 'pd180']) {
    const m = SSTV_MODES[modeId], card = testCard(m.width, m.height)
    const res = receive(encodeSstv(card, modeId, { sampleRate: sr }), sr, { chunk: 4096 })
    const e = expectImage(res, modeId, { card, luma: 3.5, rgb: 6.5, label: modeId })
    console.log(`      ${modeId} (${m.width}×${m.height}): ${fmt(e)}`)
  }
})
test('a detuned picture joined without VIS is retuned from its sync pulses', () => {
  const sr = 48000
  const audio = synthesizeSegments(sstvSegments(cards.martin1, 'martin1'), { sampleRate: sr, offsetHz: 80 }).subarray(Math.round((0.2 + HEADER_SECONDS) * sr))
  const rx = new SstvReceiver(sr)
  rx.push(audio.subarray(0, 4096)); rx.forceStart('martin1', { atSample: 0 })
  const img = rx.image
  for (let i = 4096; i < audio.length; i += 4096) rx.push(audio.subarray(i, i + 4096))
  assert.ok(Math.abs(rx.offset - 80) < 15, `tracked offset ${rx.offset.toFixed(1)} Hz`)
  assert.ok(errors(img, cards.martin1.data, 320, [120, 240]).luma < 8, `lower half ${JSON.stringify(errors(img, cards.martin1.data, 320, [120, 240]))}`)
})

console.log('Small speaker, room and hum (from a real PD 90 recording)')
// What a microphone in front of a phone or a laptop gave on a real PD 90
// reception: white (2300 Hz) weaker than black, room echo, a hum at 520 Hz as
// strong as the tone, people talking (here noise around 1200 Hz) and some hiss. The old receiver lost the line
// sync (up to 91 ms off), turned faded white into black streaks and mixed up
// the colours, although the tone was plainly visible in a spectrogram.
function smallSpeakerRoom(x, seed, sr = 48000) {
  const r = rng(seed), y = withEcho(x, echoTaps(0.3, 7, seed, sr)), out = new Float32Array(x.length)
  // Two one-pole low-passes at 1100 Hz: 2300 Hz comes out 5.5 dB below 1500 Hz.
  const k = 1 - Math.exp(-2 * Math.PI * 1100 / sr); let a = 0, b = 0
  for (let i = 0; i < x.length; i++) { a += k * (y[i] - a); b += k * (a - b); out[i] = b }
  let p = 0; for (const v of out) p += v * v
  const rms = Math.sqrt(p / out.length), hiss = rms * Math.sqrt(sr / 6000 / 10 ** 1.4)
  // Voice: noise through a resonator at 1200 Hz, about 200 Hz wide, 12 dB below the tone.
  const q = Math.exp(-Math.PI * 200 / sr), c1 = 2 * q * Math.cos(2 * Math.PI * 1200 / sr), voice = new Float32Array(x.length)
  let v1 = 0, v2 = 0, pv = 0
  for (let i = 0; i < voice.length; i++) { const v = gauss(r) + c1 * v1 - q * q * v2; v2 = v1; v1 = v; voice[i] = v; pv += v * v }
  const gv = rms * 10 ** (-12 / 20) / Math.sqrt(pv / voice.length)
  for (let i = 0; i < out.length; i++) out[i] = 0.001 / rms * (out[i] + 1.1 * rms * Math.sin(2 * Math.PI * 520 * i / sr) + gv * voice[i] + hiss * gauss(r))
  return out
}
// Before: luma 20.4 / 37.1 / 32.7, and Martin M1 lines up to 68 ms off.
for (const [modeId, maxLuma, maxBlock, maxSlip] of [['pd90', 14, 7, 1.5], ['martin1', 15, 10.5, 4], ['robot36', 20, 10.5, 1.5]]) {
  test(`${SSTV_MODES[modeId].name}: weak treble, echo and a 520 Hz hum: luma < ${maxLuma}, blocks < ${maxBlock}, lines within ${maxSlip} ms`, () => {
    const m = SSTV_MODES[modeId], card = testCard(m.width, m.height)
    const sr = 48000, audio = smallSpeakerRoom(encodeSstv(card, modeId, { sampleRate: sr }), 5), rx = new SstvReceiver(sr)
    let start = null, end = null, image = null, slip = 0
    const line0 = (0.2 + modeDurationSeconds(m) - m.scanLines * m.lineMs * 0.001) * sr
    const take = events => { for (const e of events) { if (e.type === 'start') { start = e; image = rx.image } if (e.type === 'end') end = e } }
    for (let i = 0; i < audio.length; i += 4096) {
      take(rx.push(audio.subarray(i, i + 4096)))
      if (rx.scanLineIndex > 2) slip = Math.max(slip, Math.abs(rx.expected - line0 - rx.scanLineIndex * m.lineMs * sr / 1000) / sr * 1000)
    }
    take(rx.finish())
    assert.equal(start?.mode, modeId)
    assert.equal(end?.complete, true)
    const e = errors(image, card.data, m.width), block = blockError(image, card.data, m.width, m.height)
    console.log(`      ${modeId}: ${fmt(e)} · 8×8 blocks ${block.toFixed(2)} · worst line ${slip.toFixed(2)} ms off`)
    assert.ok(slip < maxSlip, `worst line ${slip.toFixed(2)} ms off`)
    assert.ok(e.luma < maxLuma, `luma ${e.luma.toFixed(2)}`); assert.ok(block < maxBlock, `blocks ${block.toFixed(2)}`)
    assert.ok(end.snrDb === null || end.snrDb > -10, `SNR ${end.snrDb}: a collapsed estimate must not be shown`)
  })
}
test('an encoder that leaves out the first sync pulse (line 0 starts 20 ms early) is aligned from the first lines', () => {
  const sr = 48000, m = SSTV_MODES.pd90, full = encodeSstv(barCard(m.width, m.height), 'pd90', { sampleRate: sr })
  const at = Math.round((0.2 + HEADER_SECONDS) * sr), audio = concat(full.subarray(0, at), full.subarray(at + Math.round(0.02 * sr)))
  for (const [name, x] of [['clean', audio], ['noisy', addNoise(audio, 0.1, 6)], ['room', smallSpeakerRoom(audio, 5)]]) {
    const res = receive(x, sr, { chunk: 4096 }), edge = barEdge(res.images[0], m.width, 2, 8)
    console.log(`      ${name}: bar at ${edge.toFixed(2)} px`)
    assert.ok(Math.abs(edge - 60) < 1.5, `${name}: bar at ${edge.toFixed(2)} px instead of 60`)
  }
})

// Real PD 90 reception (19 dB): line 0 kept its sync pulse but was 22 ms short, so
// its pulse lay 17-22 ms off the line of all the others. That single point bent the
// line fit: errors of 3 ms up to line 20, seen as a curved green left edge.
test('a first line cut 22 ms short does not bend the lines that follow', () => {
  const sr = 48000, m = SSTV_MODES.pd90, full = encodeSstv(barCard(m.width, m.height), 'pd90', { sampleRate: sr })
  const at = Math.round((0.2 + HEADER_SECONDS + 0.67) * sr), audio = concat(full.subarray(0, at), full.subarray(at + Math.round(0.022 * sr)))
  for (const [name, x] of [['clean', audio], ['20 dB', addNoise(audio, 0.12, 6)], ['room', fairRoom(audio, 5)]]) {
    const { images } = receive(x, sr, { chunk: 4096 })
    const edges = []; for (let y = 2; y < 60; y += 2) edges.push(barEdge(images[0], m.width, y, y + 2))
    const worst = Math.max(...edges.map(e => Math.abs(e - 60))), first = barEdge(images[0], m.width, 0, 2)
    console.log(`      ${name}: line 0 at ${first.toFixed(2)} px, worst of rows 2-60 ${worst.toFixed(2)} px`)
    assert.ok(worst < 2, `${name}: bar ${worst.toFixed(2)} px off`)
    assert.ok(Math.abs(first - 60) < 4, `${name}: line 0 bar at ${first.toFixed(2)} px`)
  }
})

// The same reception: a good signal whose sync pulses leave a tail in the room and
// with hum and voices at 200-700 Hz. Both beat with the tone and drew fringes over
// flat areas. White noise between 13 and 26 dB used to give a worse picture than
// 12 dB, where the ridge tracker took over.
function fairRoom(audio, seed, sr = 48000) {
  const r = rng(seed), out = Float32Array.from(audio), n = Math.round(0.25 * sr), taps = []
  let e = 0
  for (let t = 40; t < n; t += 20 + Math.floor(r() * 60)) { const a = gauss(r) * 10 ** (-3 * t / (0.3 * sr)); taps.push([t, a]); e += a * a }
  const k = Math.sqrt(10 ** -1.6 / e)
  for (const [t, a] of taps) for (let i = t; i < audio.length; i++) out[i] += k * a * audio[i - t]
  let l1 = 0, l2 = 0, p = 0; const low = new Float32Array(audio.length)
  for (let i = 0; i < low.length; i++) { l1 += 0.09 * (gauss(r) - l1); l2 += 0.026 * (l1 - l2); low[i] = l1 - l2; p += low[i] ** 2 }
  const g = 0.6 / Math.SQRT2 * 0.1 / Math.sqrt(p / low.length)
  for (let i = 0; i < low.length; i++) out[i] += g * low[i]
  return out
}
test('fair signal in a room (sync tails, hum at -20 dB): flat areas without fringes, detail kept', () => {
  const m = SSTV_MODES.pd90, W = m.width, card = solid(W, m.height, [226, 230, 226])
  for (let y = 40; y < 80; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) card.data[(y * W + x) * 4 + c] = 15
  for (let y = 100; y < 140; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) card.data[(y * W + x) * 4 + c] = x % 4 < 2 ? 230 : 15
  const { images } = receive(fairRoom(encodeSstv(card, 'pd90', { sampleRate: 48000 }), 3), 48000, { chunk: 4096 }), got = images[0]
  const ripple = (y0, y1) => { let s = 0, n = 0; for (let y = y0; y < y1; y++) for (let x = 10; x < W - 10; x++) { const i = (y * W + x) * 4; s += Math.abs(luma(got, i) - luma(card.data, i)); n++ } return s / n }
  let hi = 0, lo = 0, n = 0
  for (let y = 104; y < 136; y++) for (let x = 40; x < 280; x += 4) { for (let d = 0; d < 2; d++) { hi += luma(got, (y * W + x + d) * 4); lo += luma(got, (y * W + x + 2 + d) * 4) } n += 2 }
  const depth = 100 * (hi - lo) / n / 215
  console.log(`      white ${ripple(160, 250).toFixed(2)}, black ${ripple(44, 76).toFixed(2)}, 2 px bars ${depth.toFixed(0)} %`)
  assert.ok(ripple(160, 250) < 4.5 && ripple(44, 76) < 5.5); assert.ok(depth > 55, `bars ${depth.toFixed(0)} %`)
})
test('more SNR never gives a clearly worse picture: 15, 20 and 26 dB against 12 dB', () => {
  for (const modeId of ['pd90', 'robot36']) {
    const m = SSTV_MODES[modeId], card = testCard(m.width, m.height), audio = encodeSstv(card, modeId, { sampleRate: 48000 })
    const e = [12, 15, 20, 26].map((db, i) => errors(receive(addNoise(audio, Math.sqrt(0.18 * 8 / 10 ** (db / 10)), 21 + i), 48000, { chunk: 4096 }).images[0], card.data, m.width).luma)
    console.log(`      ${modeId} at 12, 15, 20, 26 dB: luma ${e.map(v => v.toFixed(2)).join(', ')}`)
    // 16 dB changes from the ridge tracker to the sharper cleanLine(): allow 10 % there.
    for (let i = 1; i < e.length; i++) assert.ok(e[i] < 0.9 * e[0] && e[i] < 1.1 * e[i - 1], `${modeId}: ${e.join(', ')}`)
  }
})

console.log(`\n${passed} SSTV assertions passed`)
