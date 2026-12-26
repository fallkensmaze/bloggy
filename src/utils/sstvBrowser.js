import captureUrl from '../worklets/sstvCapture.worklet.js?worker&url'
import { AudioRingRecorder, SSTV_MODES, SstvReceiver } from './sstvModem.js'

export { AudioRingRecorder }

const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v

// Chunked async re-decoder for the browser UI: yields every ~0.5 s of audio so
// re-decoding a 2-minute Martin/PD120 buffer updates progress smoothly.
export async function redecodeSstvAudioAsync(samples, sampleRate, {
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
  const slice = Math.max(4096, Math.round(sampleRate * 0.5))
  let lastYield = performance.now()
  for (let i = 0; i < sub.length; i += slice) {
    take(rx.push(sub.subarray(i, i + slice)))
    if (forcePending && images.length === 0 && (i + slice >= Math.min(sub.length, Math.round(2.2 * sampleRate)))) {
      forcePending = false
      take(rx.forceStart(forced, { offsetHz: offsetHz ?? 0 }))
    }
    onProgress?.(Math.min(1, (i + slice) / Math.max(1, sub.length)))
    if (performance.now() - lastYield > 24) {
      await new Promise(resolve => setTimeout(resolve, 0))
      lastYield = performance.now()
    }
  }
  if (forcePending && images.length === 0 && sub.length > 0) {
    take(rx.forceStart(forced, { offsetHz: offsetHz ?? 0, atSample: 0 }))
  }
  take(rx.finish())
  return { images, unknownVis }
}

const MAX_RECORD_SECONDS = 165 // covers PD120 (127 s) and Martin M1 (115 s) with margin

// The microphone is decoded inside an AudioWorklet; nothing is uploaded anywhere.
export class BrowserSstvReceiver {
  constructor({ deviceId = '', blindSync = true, channel = 'auto' } = {}, callbacks = {}) {
    this.deviceId = deviceId
    this.blindSync = blindSync
    this.channel = channel
    this.callbacks = callbacks
    this.closed = false
    this.active = false
    this.recorder = null
    this.analyser = null
    this.fftData = null
  }

  async start() {
    const Audio = window.AudioContext || window.webkitAudioContext
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw new Error('El micrófono necesita HTTPS o localhost.')
    if (!Audio || !window.AudioWorkletNode) throw new Error('Este navegador no ofrece AudioWorklet. Prueba un navegador actualizado.')
    // 'balanced' avoids mobile AudioWorklet buffer underruns that slant SSTV lines.
    this.context = new Audio({ latencyHint: 'balanced' })
    try {
      await this.context.resume()
      // Disable every OS voice-processing filter: echo cancellation, noise
      // suppression, AGC and iOS voiceIsolation eat sustained SSTV tones.
      const open = deviceId => navigator.mediaDevices.getUserMedia({
        video: false,
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          voiceIsolation: false,
          ...(deviceId ? { deviceId: { exact: deviceId } } : {})
        }
      })
      try {
        this.stream = await open(this.deviceId)
      } catch (error) {
        // A remembered microphone may be unplugged, or its id rotated (iOS).
        if (!this.deviceId || !['OverconstrainedError', 'NotFoundError'].includes(error.name)) throw error
        this.deviceId = ''
        this.stream = await open('')
        this.callbacks.onDeviceMissing?.()
      }
      if (this.closed) { this.stream.getTracks().forEach(t => t.stop()); return }
      await this.context.audioWorklet.addModule(captureUrl)
      if (this.closed) return

      this.recorder = new AudioRingRecorder(this.context.sampleRate, MAX_RECORD_SECONDS)
      this.capture = new AudioWorkletNode(this.context, 'sstv-capture', {
        channelCount: 2,
        channelCountMode: 'max',
        channelInterpretation: 'discrete',
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1]
      })
      this.capture.onprocessorerror = () => this.stopWithReason('El procesador de audio ha fallado. Vuelve a iniciar la escucha.')
      this.input = this.context.createMediaStreamSource(this.stream)

      // Parallel AnalyserNode for the 900–2600 Hz waterfall (never connected to destination).
      this.analyser = this.context.createAnalyser()
      this.analyser.fftSize = 2048
      this.analyser.smoothingTimeConstant = 0.2
      this.fftData = new Uint8Array(this.analyser.frequencyBinCount)
      this.input.connect(this.analyser)

      // The worklet outputs silence; connected only so the graph keeps pulling audio.
      this.input.connect(this.capture).connect(this.context.destination)

      this.decoder = new Worker(new URL('../workers/sstvDecoder.worker.js', import.meta.url), { type: 'module' })
      this.decoder.onerror = () => this.stopWithReason('El decodificador ha fallado. Vuelve a iniciar la escucha.')
      const link = new MessageChannel()
      this.decoder.postMessage({ type: 'init', sampleRate: this.context.sampleRate, blindSync: this.blindSync, port: link.port2 }, [link.port2])
      this.capture.port.postMessage({ type: 'decoder', port: link.port1 }, [link.port1])
      if (this.channel !== 'auto') this.capture.port.postMessage({ type: 'channel', value: this.channel })

      let stats = { bandDb: -100, freqHz: 0, state: 'idle', line: 0, mode: null, snrDb: null }
      this.capture.port.onmessage = ({ data }) => {
        if (data.type === 'pcm') this.recorder?.push(data.samples)
        else if (data.type === 'level' && this.active) this.callbacks.onLevel?.({ ...stats, ...data })
      }
      this.decoder.onmessage = ({ data }) => {
        if (!this.active && data?.type !== 'rows' && data?.type !== 'flushed') return
        if (data.type === 'stats') stats = data
        else if (data.type === 'start') this.callbacks.onImageStart?.(data)
        else if (data.type === 'rows') this.callbacks.onRows?.(data)
        else if (data.type === 'lost') this.callbacks.onLost?.(data)
        else if (data.type === 'end') this.callbacks.onImageEnd?.(data)
        else if (data.type === 'vis_unknown') this.callbacks.onUnknownVis?.(data)
        else if (data.type === 'flushed') this._onFlushed?.()
      }

      await this.context.resume()
      const track = this.stream.getAudioTracks()[0]
      if (this.closed) return
      if (this.context.state !== 'running') throw new Error('No se ha podido activar el audio después del permiso. Pulsa Escuchar de nuevo.')
      if (!track || track.readyState === 'ended') throw new Error('El micrófono se ha desconectado durante el inicio.')
      this.active = true
      track.onended = () => this.stopWithReason('El micrófono se ha desconectado.')
      this.context.onstatechange = () => {
        if (this.active && this.context.state !== 'running') this.stopWithReason('El navegador ha suspendido el audio. Vuelve a pulsar Escuchar.')
      }
      this.pageHandler = () => this.stop()
      this.visHandler = () => { if (document.visibilityState === 'visible' && this.active) void this.lockScreen() }
      window.addEventListener('pagehide', this.pageHandler)
      document.addEventListener('visibilitychange', this.visHandler)
      await this.lockScreen()
      if (this.closed) return
      this.callbacks.onStarted?.({ sampleRate: this.context.sampleRate, settings: track.getSettings() })
    } catch (error) { await this.stop(); throw error }
  }

  forceStart(modeId, offsetHz = 0) {
    if (this.active && this.decoder) this.decoder.postMessage({ type: 'force', mode: modeId, offsetHz })
  }

  setBlindSync(enabled) {
    this.blindSync = Boolean(enabled)
    this.decoder?.postMessage({ type: 'blindSync', enabled: this.blindSync })
  }

  setChannel(channel) {
    this.channel = channel
    if (this.capture) this.capture.port.postMessage({ type: 'channel', value: channel })
  }

  // Reads 0..255 spectrum bins covering [minHz, maxHz] for the live waterfall.
  readSpectrum(minHz = 900, maxHz = 2600) {
    if (!this.active || !this.analyser || !this.fftData || !this.context) return null
    this.analyser.getByteFrequencyData(this.fftData)
    const binHz = this.context.sampleRate / this.analyser.fftSize
    const i0 = Math.max(0, Math.floor(minHz / binHz))
    const i1 = Math.min(this.fftData.length - 1, Math.ceil(maxHz / binHz))
    return { bins: this.fftData.subarray(i0, i1 + 1), minHz: i0 * binHz, maxHz: i1 * binHz }
  }

  getRecordedAudio() {
    if (!this.recorder || this.recorder.length === 0) return null
    return { samples: this.recorder.snapshot(), sampleRate: this.recorder.sampleRate, origin: 'micrófono' }
  }

  async lockScreen() {
    if (!navigator.wakeLock?.request) return
    try { this.wakeLock = await navigator.wakeLock.request('screen'); if (this.closed) await this.wakeLock.release() } catch { /* screen lock is optional */ }
  }

  stopWithReason(reason) { void this.stop().then(() => this.callbacks.onStopped?.(reason)) }

  async stop() {
    if (this.closed) return
    this.closed = true
    window.removeEventListener('pagehide', this.pageHandler)
    document.removeEventListener('visibilitychange', this.visHandler)
    if (this.capture && this.active) {
      await new Promise(resolve => {
        // The decoder may still be catching up on a slow phone.
        const timer = setTimeout(resolve, 1500)
        this._onFlushed = () => { clearTimeout(timer); resolve() }
        try { this.capture.port.postMessage({ type: 'flush' }) } catch { clearTimeout(timer); resolve() }
      })
    }
    this.active = false
    this._onFlushed = null
    if (this.capture) { this.capture.port.onmessage = null; this.capture.port.close(); this.capture.disconnect() }
    if (this.decoder) { this.decoder.onmessage = null; this.decoder.terminate() }
    this.analyser?.disconnect()
    this.input?.disconnect()
    this.stream?.getTracks().forEach(t => { t.onended = null; t.stop() })
    if (this.context) { this.context.onstatechange = null; try { await this.context.close() } catch { /* closed */ } }
    try { await this.wakeLock?.release() } catch { /* already released */ }
  }
}

// Plays samples (or generates them at the single opened AudioContext's native
// rate via a factory `(sampleRate) => Float32Array`) with a clean fade-out stop.
export function playSamples(samplesOrFactory, { sampleRate, onProgress } = {}) {
  const Audio = window.AudioContext || window.webkitAudioContext
  if (!Audio) throw new Error('Este navegador no puede reproducir audio generado.')
  const context = sampleRate ? new Audio({ sampleRate }) : new Audio()
  const actualRate = context.sampleRate
  const samples = typeof samplesOrFactory === 'function' ? samplesOrFactory(actualRate) : samplesOrFactory
  const bufRate = typeof samplesOrFactory === 'function' ? actualRate : (sampleRate || actualRate)
  let source = null, gain = null, timer = null, wakeLock = null, finished = false, resolveDone
  const done = new Promise(resolve => { resolveDone = resolve })
  const end = (stopped, smooth = false) => {
    if (finished) return
    finished = true
    clearInterval(timer)
    context.onstatechange = null
    const cleanup = () => {
      try { source?.stop() } catch { /* not started */ }
      void context.close().catch(() => {})
      void wakeLock?.release().catch(() => {})
      onProgress?.(stopped ? null : 1)
      resolveDone({ stopped })
    }
    if (smooth && gain && context.state === 'running') {
      try {
        gain.gain.setValueAtTime(gain.gain.value, context.currentTime)
        gain.gain.linearRampToValueAtTime(0, context.currentTime + 0.015)
        setTimeout(cleanup, 20)
        return
      } catch { /* fall through */ }
    }
    cleanup()
  }
  const start = async () => {
    try {
      const buffer = context.createBuffer(1, samples.length, bufRate)
      buffer.copyToChannel(samples, 0)
      gain = context.createGain()
      source = context.createBufferSource(); source.buffer = buffer
      source.connect(gain).connect(context.destination)
      source.onended = () => end(false)
      await context.resume()
      try { if (navigator.wakeLock?.request) wakeLock = await navigator.wakeLock.request('screen') } catch { /* optional */ }
      if (finished) return
      context.onstatechange = () => { if (!finished && context.state !== 'running') end(true) }
      const t0 = context.currentTime, duration = buffer.duration
      source.start()
      timer = setInterval(() => onProgress?.(Math.min(1, (context.currentTime - t0) / duration)), 250)
    } catch (error) { end(true); throw error }
  }
  const started = start()
  return { stop: () => end(true, true), done, started, sampleRate: actualRate, duration: samples.length / bufRate }
}

export function outputSampleRate() {
  const Audio = window.AudioContext || window.webkitAudioContext
  if (!Audio) return 48000
  const context = new Audio(); const rate = context.sampleRate
  void context.close().catch(() => {})
  return rate
}

// Picks the strongest mono signal from a decoded multi-channel AudioBuffer and
// normalizes ultra-quiet recordings so the silence gate never clips valid tones.
function extractBestChannel(buffer) {
  const nCh = buffer.numberOfChannels
  let best = buffer.getChannelData(0), bestRms = 0
  for (let c = 0; c < nCh; c++) {
    const ch = buffer.getChannelData(c)
    let sum = 0
    const step = Math.max(1, Math.floor(ch.length / 60000))
    let cnt = 0
    for (let i = 0; i < ch.length; i += step) { sum += ch[i] * ch[i]; cnt++ }
    const rms = Math.sqrt(sum / Math.max(1, cnt))
    if (c === 0 || rms > bestRms * 1.15) { best = ch; bestRms = rms }
  }
  let peak = 0
  for (let i = 0; i < best.length; i++) { const a = Math.abs(best[i]); if (a > peak) peak = a }
  const out = new Float32Array(best.length)
  const scale = peak > 1e-6 && peak < 0.08 ? Math.min(20, 0.5 / peak) : 1
  for (let i = 0; i < best.length; i++) out[i] = best[i] * scale
  return out
}

// Decodes a recording (WAV, MP3, M4A, OGG, WEBM…) at 48 kHz via OfflineAudioContext
// without opening audio hardware, and returns both decoded images and raw PCM
// so the user can re-decode with slant/phase/mode adjustments if needed.
export async function decodeSstvFile(file, onProgress) {
  const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext
  const Audio = window.AudioContext || window.webkitAudioContext
  if (!Offline && !Audio) throw new Error('Este navegador no soporta decodificación WebAudio.')
  const decoder = Offline ? new Offline(1, 1, 48000) : new Audio()
  let buffer
  try {
    buffer = await decoder.decodeAudioData(await file.arrayBuffer())
  } catch {
    const ext = (file.name || '').split('.').pop()?.toLowerCase()
    const hint = (ext === 'ogg' || ext === 'opus') ? ' (Safari/iOS no abre .ogg/.opus directamente; conviértelo a WAV o M4A)' : ''
    throw new Error(`El navegador no puede leer ese archivo de audio${hint}.`)
  } finally {
    if (!Offline && decoder.close) void decoder.close().catch(() => {})
  }
  const samples = extractBestChannel(buffer)
  const sampleRate = buffer.sampleRate
  const res = await redecodeSstvAudioAsync(samples, sampleRate, {
    modeId: 'auto',
    blindSync: true,
    onProgress
  })
  return { images: res.images, unknownVis: res.unknownVis, samples, duration: buffer.duration, sampleRate, channels: buffer.numberOfChannels }
}
