import assert from 'node:assert/strict'
import {
  BUFSIZE,
  DEFAULTRATE,
  Keyer,
  MovingAverage,
  VolumeControl
} from '../src/utils/morseRunner/dsp.js'
import {
  ContestEngine,
  OPER_STATE,
  RUN_MODES,
  callToScore,
  checkCallMatch,
  extractPrefix
} from '../src/utils/morseRunner/contest.js'
import { DEFAULT_CALLSIGNS, parseCallsignFile } from '../src/utils/morseRunner/callsigns.js'

// 1. Keyer timing and smooth Blackman-Harris envelope
const keyer = new Keyer(DEFAULTRATE, BUFSIZE)
const enc = keyer.encode('CQ TEST')
assert.ok(enc.includes('-.-.'), 'C should encode to -.-.')
assert.ok(enc.endsWith('~'), 'Encoded message should end with ~')
const env = keyer.getEnvelope(enc, 25)
assert.equal(env.length % BUFSIZE, 0, 'Envelope length must be a multiple of BUFSIZE')
let maxEnv = 0
for (let i = 0; i < env.length; i++) {
  assert.ok(Number.isFinite(env[i]) && env[i] >= 0 && env[i] <= 1.0001, 'Envelope sample out of [0,1]')
  if (env[i] > maxEnv) maxEnv = env[i]
}
assert.ok(maxEnv > 0.99, 'Envelope peak must reach ~1.0')

// 2. MovingAverage CW selectivity: narrower BW attenuates off-center tone (300 Hz offset) more than DC
const filtNarrow = new MovingAverage(31, 3, BUFSIZE, 0)
filtNarrow.setBandwidth(150)
const filtWide = new MovingAverage(31, 3, BUFSIZE, 0)
filtWide.setBandwidth(600)
const reOff = new Float32Array(BUFSIZE)
const imOff = new Float32Array(BUFSIZE)
for (let i = 0; i < BUFSIZE; i++) {
  const ph = (2 * Math.PI * 300 * i) / DEFAULTRATE
  reOff[i] = Math.cos(ph)
  imOff[i] = Math.sin(ph)
}
let outNarrow, outWide
for (let b = 0; b < 4; b++) {
  outNarrow = filtNarrow.filterReIm(reOff, imOff)
  outWide = filtWide.filterReIm(reOff, imOff)
}
const rms = (a) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length)
assert.ok(rms(outNarrow.re) < rms(outWide.re) * 0.25, 'Narrow CW filter must strongly attenuate 300 Hz offset')

// 3. VolumeControl AGC soft-knee compression keeps strong signals bounded below MaxOut
const agc = new VolumeControl()
const loud = new Float32Array(BUFSIZE).fill(250000)
let agcOut
for (let b = 0; b < 3; b++) agcOut = agc.process(loud)
for (let i = 0; i < agcOut.length; i++) {
  assert.ok(Math.abs(agcOut[i]) <= 20001, 'AGC must compress strong signals within MaxOut')
}

// 4. WPX prefix extraction (Log.pas)
assert.equal(extractPrefix('EA4KD'), 'EA4')
assert.equal(extractPrefix('EA4KD/P'), 'EA4')
assert.equal(extractPrefix('G3LET/MM'), 'G3')
assert.equal(extractPrefix('K1AR/6'), 'K6')
assert.equal(extractPrefix('W1/EA4KD'), 'W1')
assert.equal(extractPrefix('9A1AA'), '9A1')

// 5. HST callsign scoring
assert.ok(callToScore('EA4KD', keyer) > 0)

// 6. DP callsign matching (DxOper.pas)
assert.equal(checkCallMatch('EA4KD', 'EA4KD', false), 'mcYes')
assert.equal(checkCallMatch('EA4?D', 'EA4KD', false), 'mcAlmost')
assert.equal(checkCallMatch('EA4K', 'EA4KD', false), 'mcAlmost')
assert.equal(checkCallMatch('JA1BJI', 'EA4KD', false), 'mcNo')
assert.equal(checkCallMatch('E', 'EA4KD', false), 'mcNo')

// 7. Callsign parser (plain text and null-terminated MASTER.DTA style)
assert.ok(DEFAULT_CALLSIGNS.length >= 150)
const parsedTxt = parseCallsignFile('ea4kd\nK1AR, dl5axx\ninvalid!\nEA4KD')
assert.deepEqual(parsedTxt, ['EA4KD', 'K1AR', 'DL5AXX'])
const dtaBytes = new TextEncoder().encode('VE3NEA\0G3LET\0W1AW\0')
assert.deepEqual(parseCallsignFile(dtaBytes.buffer), ['VE3NEA', 'G3LET', 'W1AW'])

// 8. End-to-end deterministic ContestEngine QSO (Single Calls mode)
const engine = new ContestEngine({
  seed: 12345,
  myCall: 'EA1ABC',
  wpm: 30,
  runMode: RUN_MODES.SINGLE,
  callsigns: ['VE3NEA'],
  qsb: false,
  qrn: false,
  qrm: false,
  lids: false
})
engine.start()

// Run until DX station spawns and finishes calling
for (let i = 0; i < 120; i++) {
  const blk = engine.getAudioBlock()
  assert.equal(blk.length, BUFSIZE)
  for (let j = 0; j < blk.length; j++) {
    assert.ok(Number.isFinite(blk[j]) && blk[j] >= -1 && blk[j] <= 1, 'Audio output must be finite in [-1,1]')
  }
}
assert.equal(engine.dxCount(), 1, 'Single Calls mode should spawn 1 DX station')
const dx = engine.stations.find((s) => s.isDx)
assert.equal(dx.myCall, 'VE3NEA')
const trueNr = dx.nr

// Wait until DX is listening (finished calling)
for (let i = 0; i < 200 && dx.state === 'stSending'; i++) engine.getAudioBlock()

// Operator sends EXCH (VE3NEA 5NN 001)
engine.sendOperatorKey('EXCH', 'VE3NEA')
// Advance until operator finishes sending and DX receives & replies
for (let i = 0; i < 250; i++) engine.getAudioBlock()
assert.equal(dx.oper.state, OPER_STATE.NEED_END, 'DX should advance to NEED_END after receiving exact call + NR')

// Operator logs QSO with correct NR and sends TU
const qso = engine.saveQso('VE3NEA', 599, trueNr)
assert.ok(qso !== null)
engine.sendOperatorKey('TU_CQ', 'VE3NEA')
for (let i = 0; i < 150; i++) engine.getAudioBlock()

assert.equal(qso.err, 'OK', 'Completed QSO with matching call/RST/NR must verify as OK')
const st = engine.getStats()
assert.equal(st.verQso, 1)
assert.equal(st.verMult, 1)
assert.equal(st.verScore, 1)

// Logging a non-existent callsign yields NIL
const nilQso = engine.saveQso('ZZ9ZZZ', 599, 1)
assert.equal(nilQso.err, 'NIL')

console.log('morse-runner tests passed')
