import assert from 'node:assert/strict'
import { SAMPLE_RATE, wavBytes } from '../src/utils/emergencyRadioAudio.js'
import { FskAudioReceiver, KNOWN, airBits, encodeCodedFrame, voxAudio, voxBits } from '../src/utils/radioAudioModem.js'

let checks = 0
function test(name, fn) { fn(); checks++; console.log(`✓ ${name}`) }
const packet = { type: 1, net: 17, origin: 2, sender: 2, dst: 255, next: 255, ttl: 1, epoch: 51, seq: 1, attempt: 0, priority: 2, payload: [65] }

test('Tone meters recover known sine RMS and distinguish the two carriers at both rates', () => {
  for (const baud of [300, 600]) for (const [tone, frequency] of [1200, 2400].entries()) {
    const rx = new FskAudioReceiver(baud)
    const amplitude = 0.2
    rx.push(Float32Array.from({ length: 9600 }, (_, i) => amplitude * Math.sin(2 * Math.PI * frequency * i / SAMPLE_RATE)))
    const d = rx.diagnostics()
    // A sine with peak A has mean square A²/2, independent of bit rate.
    assert.ok(Math.abs(d.tonesDb[tone] - 10 * Math.log10(amplitude ** 2 / 2)) < 0.001)
    assert.ok(d.tonesDb[1 - tone] <= -99)
    assert.equal(d.prefixes, 0); assert.equal(d.accepted, 0)
    assert.deepEqual(rx.diagnostics().tonesDb, [-100, -100], 'interval peaks are consumed, not stale')
  }
})
test('Sync acquisition survives reporting and mute resets, independently of CRC rejection', () => {
  const rx = new FskAudioReceiver(300)
  const bare = { leadMs: 0, tailMs: 0 }
  rx.push(voxBits(airBits(encodeCodedFrame(packet)).slice(0, KNOWN.length + 2), bare))
  const partial = rx.diagnostics()
  assert.ok(partial.prefixes > 0); assert.equal(partial.accepted, 0); assert.equal(partial.rejected, 0)
  rx.reset()
  assert.equal(rx.diagnostics().prefixes, partial.prefixes)
  // A flipped bit on air would be corrected; break the header CRC before coding.
  const bad = encodeCodedFrame(packet); bad.header[17] ^= 1
  rx.push(voxBits(airBits(bad), bare))
  const rejected = rx.diagnostics()
  assert.ok(rejected.rejected > 0); assert.equal(rejected.accepted, 0)
  rx.reset()
  assert.equal(rx.push(voxAudio(packet)).length, 1)
  assert.equal(rx.diagnostics().accepted, 1)
})

// The worker session at native sample rates, fed in audio-block pieces and
// without any browser-only text encoders. Messages are cloned/transferred.
const textEncoder = globalThis.TextEncoder; const textDecoder = globalThis.TextDecoder
let createRadioSession
try {
  globalThis.TextEncoder = undefined; globalThis.TextDecoder = undefined
  ;({ createRadioSession } = await import('../src/utils/radioDecodeSession.js'))
} finally { globalThis.TextEncoder = textEncoder; globalThis.TextDecoder = textDecoder }
const processor = rate => {
  const messages = []
  const session = createRadioSession(rate, 300, (data, transfer = []) => messages.push(structuredClone(data, { transfer })))
  return { messages, session, get recording() { return session.recording } }
}
const command = (p, data) => p.session.handle(data)
function feed(p, count, rate, frequency = 1200) {
  for (let i = 0; i < count; i += 128) {
    const samples = Float32Array.from({ length: Math.min(128, count - i) }, (_, j) => 0.2 * Math.sin(2 * Math.PI * frequency * (i + j) / rate))
    command(p, { type: 'pcm', samples })
  }
}
try {
  test('No recording without opt-in; exactly ten seconds of PCM at 44.1/48 kHz, with no duplicate delivery', () => {
    for (const rate of [44100, 48000]) {
      const p = processor(rate)
      feed(p, rate, rate)
      assert.equal(p.recording, null)
      assert.equal(p.messages.some(m => m.type === 'recording'), false)
      command(p, { type: 'record', id: 7 })
      feed(p, rate * 11, rate)
      const results = p.messages.filter(m => m.type === 'recording')
      assert.equal(results.length, 1)
      const r = results[0]
      assert.equal(r.id, 7); assert.equal(r.samples.length, 96000); assert.equal(r.sampleRate, 9600)
      assert.equal(p.recording, null)
      // A 1.2 kHz sine has period 8 samples after resampling; no normalization.
      // The anti-alias filter delays the output by under a millisecond, so the
      // phase at the start of the take is arbitrary and feed() restarts the
      // sine there: check the RMS over whole periods well after that step.
      const settled = r.samples.subarray(40, 120)
      const rms = Math.sqrt(settled.reduce((sum, x) => sum + x * x, 0) / settled.length)
      assert.ok(Math.abs(rms - 0.2 / Math.SQRT2) < 0.003, `RMS ${rms}`)
      assert.equal(r.before.accepted, 0); assert.equal(r.after.accepted, 0)
      const wav = new DataView(wavBytes(r.samples))
      assert.equal(wav.getUint32(24, true), 9600); assert.equal(wav.getUint32(40, true), 192000)
      assert.ok(p.messages.some(m => m.type === 'level' && m.recordingSeconds > 0))
    }
  })
  test('Cancellation and TX discard partial audio; muted recording requests are ignored', () => {
    const p = processor(48000)
    command(p, { type: 'record', id: 1 }); feed(p, 4800, 48000)
    command(p, { type: 'cancel-record' }); feed(p, 48000, 48000)
    assert.equal(p.recording, null); assert.equal(p.messages.some(m => m.type === 'recording'), false)
    command(p, { type: 'record', id: 2 }); feed(p, 4800, 48000)
    command(p, { type: 'mute', value: true }); command(p, { type: 'record', id: 3 })
    assert.equal(p.recording, null)
    feed(p, 48000, 48000)
    assert.equal(p.messages.some(m => m.type === 'recording'), false)
    const last = p.messages.at(-1)
    assert.deepEqual(last.tonesDb, [-100, -100]); assert.equal(last.receiving, false)
  })
} finally { /* nothing global to restore */ }

// The worklet: copies audio in order, relays control messages after it, and
// never lets the microphone reach the speakers.
let Processor
globalThis.sampleRate = 48000
globalThis.AudioWorkletProcessor = class { constructor() { this.messages = []; this.port = { postMessage: data => this.messages.push(data) } } }
globalThis.registerProcessor = (name, klass) => { assert.equal(name, 'radio-audio-capture'); Processor = klass }
await import('../src/worklets/radioCapture.worklet.js')
test('The capture worklet forwards audio before control messages, relays replies and outputs silence', () => {
  const p = new Processor(), sent = []
  const decoder = { postMessage: data => sent.push(data) }
  p.port.onmessage({ data: { type: 'decoder', port: decoder } })
  for (let i = 0; i < 20; i++) {
    const output = new Float32Array(128)
    assert.equal(p.process([[new Float32Array(128).fill(0.1)]], [[output]]), true)
    assert.ok(output.every(x => x === 0))
  }
  p.port.onmessage({ data: { type: 'mute', value: true } })
  assert.deepEqual(sent.map(m => m.type), ['pcm', 'pcm', 'mute'])
  assert.equal(sent[0].samples.length + sent[1].samples.length, 2560)
  decoder.onmessage({ data: { type: 'level', db: -20 } })
  assert.equal(p.messages.at(-1).db, -20)
})
delete globalThis.AudioWorkletProcessor; delete globalThis.registerProcessor; delete globalThis.sampleRate
console.log(`\n${checks} audio-diagnostic checks passed.`)
