// Prueba la página /decodificador-morse sin navegador: React sobre jsdom, con el
// worklet y el Worker de verdad ejecutados aquí mismo. Web Audio, el micrófono y
// el canvas son dobles, así que esto NO valida ni el aspecto ni el audio real:
// para eso está `npm run test:cw:browser`, que necesita Chrome.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { JSDOM } from 'jsdom'
import { createServer } from 'vite'
import { synthCw } from '../src/utils/cwSignal.js'
import { createCwSession, decodeWhole } from '../src/utils/cwDecodeSession.js'
import { HeardAudio } from '../src/utils/cwHeardAudio.js'

const source = async path => (await readFile(new URL(path, import.meta.url), 'utf8')).replace(/^import .*$/gm, '')
const workletCode = await source('../src/worklets/sstvCapture.worklet.js')
const workerCode = await source('../src/workers/cwDecoder.worker.js')

const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://prueba.local/', pretendToBeVisual: true })
const { window } = dom
const define = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
for (const k of ['window', 'document', 'localStorage', 'HTMLElement', 'Node', 'MouseEvent', 'Event']) define(k, k === 'window' ? window : window[k])
define('navigator', window.navigator)
Object.defineProperty(window, 'isSecureContext', { value: true })

const painted = { rows: 0, lines: 0, cleared: 0 }
window.HTMLCanvasElement.prototype.getContext = () => ({
  drawImage() {}, fillRect() {}, beginPath() {}, moveTo() {}, stroke() {}, lineTo(x, y) { assert.ok(Number.isFinite(x) && Number.isFinite(y)); painted.lines++ },
  clearRect() { painted.cleared++ }, createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4), h }), putImageData(image) { painted.rows += image.h },
})

const downloads = []
window.HTMLAnchorElement.prototype.click = function () { downloads.at(-1).name = this.download }
URL.createObjectURL = blob => { downloads.push({ blob }); return 'blob:prueba' }
URL.revokeObjectURL = () => {}

// El audio guardado es lo último que se oyó, en orden y sin pasar del límite.
{
  const heard = new HeardAudio(16000, 1), at = k => Math.fround(k / 1e5)
  const feed = (from, n) => heard.push(Float32Array.from({ length: n }, (_, i) => at(from + i)))
  assert.equal(heard.audio().samples.length, 0)
  feed(0, 700); feed(700, 700)
  assert.deepEqual([heard.audio().samples.length, heard.audio().samples[0], heard.audio().samples[1399]], [1400, 0, at(1399)])
  for (let k = 1400; k < 70000; k += 700) feed(k, 700)
  const { samples, sampleRate } = heard.audio()
  assert.equal(sampleRate, 16000); assert.equal(samples.length, 16000); assert.equal(heard.seconds, 1)
  assert.ok(samples.every((v, i) => v === at(54000 + i)), 'se conserva justo el último tramo')
  assert.ok(heard.length < 16000 + 700, 'lo antiguo se descarta')
  assert.equal(new HeardAudio(48000).sampleRate, 16000); assert.equal(new HeardAudio(44100).sampleRate, 22050)
  console.log('  ok  el audio escuchado conserva justo los últimos minutos')
}

const workers = new Set()
class InlineWorker {
  constructor() {
    workers.add(this)
    this.self = { postMessage: data => setImmediate(() => { if (workers.has(this)) this.onmessage?.({ data: structuredClone(data) }) }) }
    new Function('self', 'createCwSession', 'decodeWhole', workerCode)(this.self, createCwSession, decodeWhole)
  }
  postMessage(data) { setImmediate(() => { if (workers.has(this)) this.self.onmessage({ data }) }) }
  terminate() { workers.delete(this) }
}
define('Worker', InlineWorker)

// ── Web Audio de mentira: entrega los bloques al worklet mucho más deprisa ──
const RATE = 48000
let micSamples = null, micTracks = [], contexts = 0, constraints = null
const param = () => ({ value: 0, setTargetAtTime(v) { assert.ok(Number.isFinite(v)); this.value = v } })
class Fake { connect(to) { this.to = [...this.to || [], to]; return to } disconnect() { this.to = [] } }
const gains = []; let fileAudio = null, fileGate = null, opened = 0
class FakeContext {
  constructor() { FakeContext.last = this; this.sampleRate = RATE; this.state = 'running'; this.currentTime = 0; this.destination = new Fake(); this.audioWorklet = { addModule: async () => {} }; contexts++ }
  async resume() { await FakeContext.gate } async close() { if (this.state !== 'closed') contexts--; this.state = 'closed' }
  createBiquadFilter() { return Object.assign(new Fake(), { frequency: param(), Q: param() }) }
  createGain() { const g = Object.assign(new Fake(), { gain: param() }); gains.push(g); return g }
  createBuffer(_, n, rate) { assert.ok(n > 0, 'createBuffer vacío'); return { x: new Float32Array(n), rate, copyToChannel(s) { this.x.set(s) } } }
  createBufferSource() { const s = new Fake(); s.start = () => { const k = RATE / s.buffer.rate, x = new Float32Array(Math.floor(s.buffer.x.length * k)); for (let i = 0; i < x.length; i++) x[i] = s.buffer.x[Math.floor(i / k)]; pump(s, x, () => s.onended?.()) }; s.stop = () => { s.stopped = true }; return s }
  createMediaStreamSource() { const s = new Fake(); setTimeout(() => pump(s, micSamples), 0); return s }
}
function pump(node, x, end) {
  let at = 0
  const tick = () => {
    if (node.stopped || !node.to?.length) return
    const worklet = node.to.find(n => n.processor)
    for (let k = 0; k < 375 && at < x.length; k++, at += 128) worklet.processor.process([[x.slice(at, at + 128)]])
    if (at < x.length) setTimeout(tick, 1); else end?.()
  }
  setTimeout(tick, 1)
}
class FakeWorkletNode extends Fake {
  constructor(_, name) {
    super()
    const { port1, port2 } = new MessageChannel(); this.port = port1
    let Processor
    class Base { constructor() { this.port = port2 } }
    new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', workletCode)(Base, (n, c) => { assert.equal(n, name); Processor = c }, RATE)
    this.processor = new Processor()
  }
}
Object.assign(window, { AudioContext: FakeContext, OfflineAudioContext: class { constructor(c, n, rate) { this.rate = rate } async decodeAudioData() { const f = fileAudio, rate = this.rate; await fileGate; if (!f) throw new Error('formato'); return { length: f.length, sampleRate: rate, numberOfChannels: 2, getChannelData: c => c ? f : new Float32Array(f.length) } } }, AudioWorkletNode: FakeWorkletNode }); define('AudioWorkletNode', FakeWorkletNode)
Object.defineProperty(window.navigator, 'mediaDevices', { configurable: true, value: {
  getUserMedia: async c => { opened++; constraints = c.audio; const t = { readyState: 'live', stop() { this.readyState = 'ended' }, getSettings: () => ({}) }; micTracks.push(t); return { getTracks: () => [t], getAudioTracks: () => [t] } },
  enumerateDevices: async () => [{ kind: 'audioinput', deviceId: 'x1', label: 'Cable de radio' }],
} })

const server = await createServer({ configFile: false, logLevel: 'error', esbuild: { jsx: 'automatic' }, oxc: { jsx: { runtime: 'automatic' } }, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' })
let root
try {
  const { default: Page } = await server.ssrLoadModule('/src/pages/CwDecoder.jsx')
  const { createElement } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const $ = q => window.document.querySelector(q), $$ = q => [...window.document.querySelectorAll(q)]
  const text = () => $('.cwd-text').textContent, state = () => $('.cwd-state').textContent
  const button = label => $$('button').find(b => b.textContent.trim().startsWith(label))
  const check = label => $$('.cwd-check').find(l => l.textContent.includes(label)).querySelector('input')
  const until = async (fn, label, ms = 30000) => {
    for (const end = Date.now() + ms; Date.now() < end;) { if (fn()) return; await new Promise(r => setTimeout(r, 10)) }
    throw new Error(`Tiempo agotado: ${label} · «${text()}» · ${state()} · ${$('.cwd-alert')?.textContent ?? ''}`)
  }
  const press = async label => { await until(() => button(label) && !button(label).disabled, `botón ${label}`); button(label).click(); await new Promise(r => setTimeout(r, 20)) }
  const idle = () => state() === 'Parado'

  root = createRoot($('#root')); root.render(createElement(Page))
  await until(() => button('Escuchar'), 'montaje')

  await press('Generar y decodificar')
  await until(() => idle() && text().includes('CQ CQ DE EA0XXX EA0XXX PSE K'), 'señal de prueba')
  assert.match($('[data-testid="cw-tone"]').textContent, /^(69[7-9]|70[0-3]) Hz$/); assert.match($('[data-testid="cw-wpm"]').textContent, /^(19|20|21) WPM$/)
  assert.ok(painted.rows > 100, 'la cascada recibe filas')
  console.log('  ok  generar y decodificar la señal de prueba')

  const canvas = $('.cwd-waterfall canvas')
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 875, height: 180 })
  const tune = async hz => { canvas.dispatchEvent(new window.MouseEvent('click', { bubbles: true, clientX: (hz - 150) / 2 })); await new Promise(r => setTimeout(r, 30)); await until(idle, `sintonizar ${hz}`) }
  await tune(1300); assert.ok(!text().includes('EA0'), text()); assert.equal(check('Tono automático').checked, false)
  await tune(702); assert.ok(text().includes('DE EA0XXX'), text())
  check('Tono automático').click()
  console.log('  ok  un clic en la cascada fija el tono y vuelve a decodificar')

  await press('Borrar'); assert.ok(!text().includes('EA0'))
  console.log('  ok  borrar el texto')

  micSamples = synthCw('VVV DE EA7MIC EA7MIC <SK>', { sampleRate: RATE, wpm: 25, tone: 600, snrDb: 10 })
  await press('Escuchar')
  await until(() => text().includes('DE EA7MIC EA7MIC'), 'micrófono')
  for (const k of ['echoCancellation', 'noiseSuppression', 'autoGainControl']) assert.equal(constraints[k], false)
  assert.ok(gains.every(g => g.gain.value === 0), 'la escucha está cerrada si no se pide')
  assert.ok(painted.lines > 100, 'el osciloscopio recibe puntos')
  const count = downloads.length
  await press('Guardar WAV'); assert.ok(!idle(), 'guardar no corta la escucha'); assert.equal(downloads.length, count + 1)
  const readWav = async ({ blob, name }) => {
    assert.match(name, /^cw-.*\.wav$/); assert.equal(blob.type, 'audio/wav')
    const v = new DataView(await blob.arrayBuffer()), samples = new Float32Array((v.byteLength - 44) / 2)
    for (let i = 0; i < samples.length; i++) samples[i] = v.getInt16(44 + i * 2, true) / 32767
    return { samples, rate: v.getUint32(24, true) }
  }
  const decoded = ({ samples, rate }) => { let out = ''; decodeWhole(samples, rate, d => { if (d.type === 'update') out += d.chars.map(c => c.ch).join('') }); return out }
  const midway = await readWav(downloads.at(-1))
  assert.equal(midway.rate, 16000); assert.ok(decoded(midway).includes('EA7MICEA7MIC'), 'el WAV a media escucha contiene lo oído')
  await press('Detener'); await until(idle, 'parar')
  assert.ok(text().includes('<SK>') && $$('.cwd-prosign').some(e => e.textContent === '<SK>'), text())
  assert.ok(micTracks.every(t => t.readyState === 'ended')); assert.equal(contexts, 0); assert.equal(workers.size, 0)
  console.log('  ok  micrófono simulado: sin procesado, copia en directo y libera todo al parar')

  await until(() => window.document.body.textContent.includes('Escuchado a las'), 'audio escuchado')
  await press('Guardar WAV')
  const whole = await readWav(downloads.at(-1))
  assert.ok(Math.abs(whole.samples.length / 16000 - micSamples.length / RATE) < 0.01, 'el WAV final dura lo que se ha escuchado, sin perder el final')
  console.log('  ok  Guardar WAV descarga lo escuchado, durante la escucha y al parar')
  await press('Decodificar entero'); await until(() => idle() && text().includes('EA7MIC'), 'decodificar la grabación')
  console.log('  ok  lo escuchado se puede volver a decodificar')

  check('Oír con filtro').click()
  await press('Reproducir y decodificar')
  await until(() => gains.at(-1).gain.value > 0, 'escucha filtrada')
  await until(() => idle() && text().includes('DE EA7MIC EA7MIC'), 'fin de la reproducción')
  assert.equal(contexts, 0); assert.equal(workers.size, 0)
  check('Oír con filtro').click()
  console.log('  ok  reproducir una grabación decodifica y termina solo')
  await press('Generar y reproducir'); await until(() => idle() && text().includes('DE EA0XXX EA0XXX PSE K'), 'reproducir a 16 kHz')
  console.log('  ok  la señal de prueba (16 kHz) también se reproduce')

  // Detener mientras el audio aún se está abriendo: no se llega a pedir el micrófono.
  let open; const before = opened
  FakeContext.gate = new Promise(resolve => { open = resolve })
  await press('Escuchar'); button('Detener').click(); await new Promise(r => setTimeout(r, 20)); open(); FakeContext.gate = null
  await until(idle, 'parar durante el arranque'); await new Promise(r => setTimeout(r, 50))
  assert.equal(opened, before, 'se ha abierto el micrófono después de parar'); assert.equal(contexts, 0)
  console.log('  ok  parar durante el arranque no abre el micrófono')

  // El audio se corta o la página se va: el micrófono se suelta al momento.
  micSamples = synthCw('VVV VVV VVV VVV VVV VVV VVV VVV VVV VVV', { sampleRate: RATE, wpm: 5 })
  for (const [name, cut] of [['suspensión', () => { FakeContext.last.state = 'suspended'; FakeContext.last.onstatechange() }], ['pagehide', () => window.dispatchEvent(new window.Event('pagehide'))]]) {
    await press('Escuchar'); await until(() => state() !== 'Abriendo el audio…' && !idle(), name)
    cut(); assert.equal(micTracks.at(-1).readyState, 'ended', `${name}: el micrófono sigue abierto`)
    await new Promise(r => setTimeout(r, 300)); assert.equal(contexts, 0, `${name}: queda un AudioContext`); assert.equal(workers.size, 0, `${name}: queda un Worker`)
    assert.ok(idle(), `${name}: la página cree que sigue escuchando`)
  }
  console.log('  ok  si se suspende el audio o se cierra la página, se libera todo sin esperar')

  const choose = (name, size) => { const input = $('.cwd-file input'), file = new window.File(['x'], name); file.arrayBuffer = async () => new ArrayBuffer(1); if (size) Object.defineProperty(file, 'size', { value: size }); Object.defineProperty(input, 'files', { value: [file], configurable: true }); input.dispatchEvent(new window.Event('change', { bubbles: true })) }
  const alert = () => $('.cwd-error')?.textContent ?? ''
  fileAudio = new Float32Array(0); choose('vacio.wav'); await until(() => alert().includes('no contiene audio') && idle(), 'archivo vacío')
  fileAudio = { length: 16000 * 3600 }; choose('largo.mp3'); await until(() => alert().includes('minutos') && idle(), 'archivo largo')
  choose('enorme.wav', 2e9); await until(() => alert().includes('MB') && idle(), 'archivo enorme')
  fileAudio = null; choose('roto.ogg'); await until(() => alert().includes('Safari') && idle(), 'archivo ilegible')
  let read; fileGate = new Promise(resolve => { read = resolve })
  fileAudio = synthCw('CQ DE EA5FIL K', { sampleRate: 16000, tone: 800, snrDb: 12 }); choose('bueno.wav')
  await until(() => state() === 'Leyendo el archivo…', 'aviso de lectura'); assert.ok(!button('Escuchar'), 'no se puede escuchar mientras se lee')
  const cleared = painted.cleared; read(); await until(() => idle() && text().includes('CQ DE EA5FIL K'), 'archivo en el canal derecho')
  assert.ok(painted.cleared > cleared, 'la cascada anterior se borra')
  console.log('  ok  archivos: vacío, largo, enorme, ilegible y bueno (canal derecho)')

  await press('Decodificar entero'); const at = text(); button('Detener')?.click(); await until(idle, 'cancelar')
  const frozen = text(); await new Promise(r => setTimeout(r, 300)); assert.equal(text(), frozen, `llega texto tras cancelar (${at})`); assert.equal(workers.size, 0)
  console.log('  ok  cancelar corta la decodificación')

  const tone = () => $('input[type="number"]'), type = v => { Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(tone(), v); tone().dispatchEvent(new window.Event('input', { bubbles: true })) }
  const saved = () => JSON.parse(window.localStorage.getItem('cw_decoder_settings_v1')).tone, wait = () => new Promise(r => setTimeout(r, 30))
  if (check('Tono automático').checked) check('Tono automático').click()
  await wait(); type('720'); await wait(); assert.equal(saved(), 720, 'vale sin salir del campo')
  for (const wrong of ['', '9000']) { type(wrong); await wait(); assert.equal(saved(), 720); tone().focus(); tone().blur(); await wait(); assert.equal(tone().value, '720', `«${wrong}» se queda escrito`) }
  console.log('  ok  el campo de tono aplica lo válido y descarta lo demás')
  console.log('\nPágina CW: 14 comprobaciones superadas (jsdom, sin audio ni navegador reales)')
} finally {
  root?.unmount(); await server.close()
}
process.exit(0)
