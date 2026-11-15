import captureUrl from '../worklets/sstvCapture.worklet.js?worker&url'
import { SstvReceiver } from './sstvModem.js'

// The microphone is decoded inside an AudioWorklet; nothing is uploaded or
// recorded. Same lifecycle as BrowserAprsReceiver.
export class BrowserSstvReceiver {
  constructor({ deviceId = '' } = {}, callbacks = {}) {
    this.deviceId = deviceId; this.callbacks = callbacks; this.closed = false; this.active = false
  }
  async start() {
    const Audio = window.AudioContext || window.webkitAudioContext
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw new Error('El micrófono necesita HTTPS o localhost.')
    if (!Audio || !window.AudioWorkletNode) throw new Error('Este navegador no ofrece AudioWorklet. Prueba un navegador actualizado.')
    this.context = new Audio({ latencyHint: 'interactive' })
    try {
      await this.context.resume()
      // Voice processing ruins SSTV: echo cancellation and noise suppression
      // eat the tones and AGC pumps the level along the image.
      this.stream = await navigator.mediaDevices.getUserMedia({ video: false, audio: {
        channelCount: { ideal: 1 }, echoCancellation: false, noiseSuppression: false, autoGainControl: false,
        ...(this.deviceId ? { deviceId: { exact: this.deviceId } } : {})
      } })
      if (this.closed) { this.stream.getTracks().forEach(t => t.stop()); return }
      await this.context.audioWorklet.addModule(captureUrl)
      if (this.closed) return
      this.capture = new AudioWorkletNode(this.context, 'sstv-capture', { channelCount: 1, channelCountMode: 'explicit',
        numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] })
      this.capture.onprocessorerror = () => this.stopWithReason('El procesador de audio ha fallado. Vuelve a iniciar la escucha.')
      this.input = this.context.createMediaStreamSource(this.stream)
      // The worklet outputs silence; it is connected only so the graph keeps pulling audio.
      this.input.connect(this.capture).connect(this.context.destination)
      this.capture.port.onmessage = ({ data }) => {
        if (!this.active) return
        if (data.type === 'level') this.callbacks.onLevel?.(data)
        else if (data.type === 'start') this.callbacks.onImageStart?.(data)
        else if (data.type === 'rows') this.callbacks.onRows?.(data)
        else if (data.type === 'lost') this.callbacks.onLost?.(data)
        else if (data.type === 'end') this.callbacks.onImageEnd?.(data)
      }
      await this.context.resume()
      const track = this.stream.getAudioTracks()[0]
      if (this.closed) return
      if (this.context.state !== 'running') throw new Error('No se ha podido activar el audio después del permiso. Pulsa Escuchar de nuevo.')
      if (!track || track.readyState === 'ended') throw new Error('El micrófono se ha desconectado durante el inicio.')
      this.active = true
      track.onended = () => this.stopWithReason('El micrófono se ha desconectado.')
      this.context.onstatechange = () => { if (this.active && this.context.state !== 'running') this.stopWithReason('El navegador ha suspendido el audio. Vuelve a pulsar Escuchar.') }
      this.pageHandler = () => this.stop()
      window.addEventListener('pagehide', this.pageHandler)
      await this.lockScreen()
      if (this.closed) return
      this.callbacks.onStarted?.({ sampleRate: this.context.sampleRate, settings: track.getSettings() })
    } catch (error) { await this.stop(); throw error }
  }
  async lockScreen() {
    if (!navigator.wakeLock?.request) return
    try { this.wakeLock = await navigator.wakeLock.request('screen'); if (this.closed) await this.wakeLock.release() } catch { /* screen lock is optional */ }
  }
  stopWithReason(reason) { void this.stop(); this.callbacks.onStopped?.(reason) }
  async stop() {
    if (this.closed) return
    this.closed = true; this.active = false
    window.removeEventListener('pagehide', this.pageHandler)
    if (this.capture) { this.capture.port.onmessage = null; this.capture.port.close(); this.capture.disconnect() }
    this.input?.disconnect()
    this.stream?.getTracks().forEach(t => { t.onended = null; t.stop() })
    if (this.context) { this.context.onstatechange = null; try { await this.context.close() } catch { /* closed */ } }
    try { await this.wakeLock?.release() } catch { /* already released */ }
  }
}

// Plays samples through the speaker (at the context's own rate, which the
// caller should have used to encode). Returns { stop(), done } and reports
// progress 0..1 about four times a second. The screen is kept awake: a Martin
// M1 lasts almost two minutes.
export function playSamples(samples, { sampleRate, onProgress } = {}) {
  const Audio = window.AudioContext || window.webkitAudioContext
  if (!Audio) throw new Error('Este navegador no puede reproducir audio generado.')
  const context = sampleRate ? new Audio({ sampleRate }) : new Audio()
  let source = null, timer = null, wakeLock = null, finished = false, resolveDone
  const done = new Promise(resolve => { resolveDone = resolve })
  const end = stopped => {
    if (finished) return
    finished = true
    clearInterval(timer)
    try { source?.stop() } catch { /* not started */ }
    void context.close().catch(() => {})
    void wakeLock?.release().catch(() => {})
    onProgress?.(stopped ? null : 1)
    resolveDone({ stopped })
  }
  const start = async () => {
    try {
      const buffer = context.createBuffer(1, samples.length, context.sampleRate)
      buffer.copyToChannel(samples, 0)
      source = context.createBufferSource(); source.buffer = buffer; source.connect(context.destination)
      source.onended = () => end(false)
      await context.resume()
      try { if (navigator.wakeLock?.request) wakeLock = await navigator.wakeLock.request('screen') } catch { /* optional */ }
      if (finished) return
      const t0 = context.currentTime, duration = buffer.duration
      source.start()
      timer = setInterval(() => onProgress?.(Math.min(1, (context.currentTime - t0) / duration)), 250)
    } catch (error) { end(true); throw error }
  }
  const started = start()
  return { stop: () => end(true), done, started, sampleRate: context.sampleRate }
}

// Sample rate the speaker will use, so the image can be encoded at that rate
// and no resampling touches the tones.
export function outputSampleRate() {
  const Audio = window.AudioContext || window.webkitAudioContext
  if (!Audio) return 48000
  const context = new Audio(); const rate = context.sampleRate
  void context.close().catch(() => {})
  return rate
}

// Decodes a recording (WAV, MP3, OGG… whatever the browser can open) in slices
// so a long file does not freeze the page. Uses the file's own sample rate.
export async function decodeSstvFile(file, onProgress) {
  const Audio = window.AudioContext || window.webkitAudioContext
  const context = new Audio()
  let buffer
  try { buffer = await context.decodeAudioData(await file.arrayBuffer()) }
  catch { throw new Error('El navegador no puede leer ese archivo de audio.') }
  finally { void context.close() }
  const samples = buffer.getChannelData(0)
  const rx = new SstvReceiver(buffer.sampleRate)
  const images = []
  let current = null
  const take = events => {
    for (const e of events) {
      if (e.type === 'start') { current = { mode: e.mode, name: e.name, width: e.width, height: e.height, offsetHz: e.offsetHz, rgba: rx.image, lines: 0, complete: false, time: rx.n / buffer.sampleRate }; images.push(current) }
      else if (e.type === 'rows' && current) current.lines = e.y1
      else if (e.type === 'end' && current) { current.complete = e.complete; current.snrDb = e.snrDb; current = null }
    }
  }
  const slice = buffer.sampleRate * 2
  for (let i = 0; i < samples.length; i += slice) {
    take(rx.push(samples.subarray(i, i + slice)))
    onProgress?.(Math.min(1, (i + slice) / samples.length))
    await new Promise(resolve => setTimeout(resolve, 0))
  }
  take(rx.finish())
  return { images, duration: buffer.duration, sampleRate: buffer.sampleRate, channels: buffer.numberOfChannels }
}
