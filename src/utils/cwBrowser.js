import captureUrl from '../worklets/sstvCapture.worklet.js?worker&url'
import { Decimator } from './cwDecoder.js'
import { openMicrophone, holdScreen } from './micCapture.js'

// Audio en directo para /decodificador-morse: micrófono o una grabación reproducida. El worklet
// de captura es el de SSTV (solo copia muestras: elige canal, mide nivel y las
// manda al Worker). Nada sale del navegador.

const newWorker = () => new Worker(new URL('../workers/cwDecoder.worker.js', import.meta.url), { type: 'module' })

export class LiveCwReceiver {
  /** source: 'mic' o { samples, sampleRate }. monitor: { on, tone, width, volume } */
  constructor({ source = 'mic', deviceId = '', options = {}, monitor = {} } = {}, callbacks = {}) {
    this.source = source
    this.deviceId = deviceId
    this.options = { ...options }
    this.monitor = { on: false, tone: 650, width: 300, volume: 0.6, ...monitor }
    this.callbacks = callbacks
    this.closed = false
    this.active = false
    this.recording = null
  }

  async start() {
    const Audio = window.AudioContext || window.webkitAudioContext
    const mic = this.source === 'mic'
    if (mic && (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia)) throw new Error('El micrófono necesita HTTPS o localhost.')
    if (!Audio || !window.AudioWorkletNode) throw new Error('Este navegador no ofrece AudioWorklet. Prueba un navegador actualizado.')
    this.context = new Audio({ latencyHint: 'balanced' })
    try {
      await this.context.resume()
      if (this.closed) return
      if (mic) {
        const { stream, missing } = await openMicrophone(this.deviceId)
        this.stream = stream
        if (missing) this.callbacks.onDeviceMissing?.()
        if (this.closed) { stream.getTracks().forEach(t => t.stop()); return }
      }
      await this.context.audioWorklet.addModule(captureUrl)
      if (this.closed) return
      this.capture = new AudioWorkletNode(this.context, 'sstv-capture', {
        channelCount: 2, channelCountMode: 'max', channelInterpretation: 'discrete',
        numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1],
      })
      this.capture.onprocessorerror = () => this.stopWithReason('El procesador de audio ha fallado. Vuelve a empezar.', true)
      if (mic) this.input = this.context.createMediaStreamSource(this.stream)
      else {
        const { samples, sampleRate } = this.source
        const buffer = this.context.createBuffer(1, samples.length, sampleRate)
        buffer.copyToChannel(samples, 0)
        this.input = this.context.createBufferSource()
        this.input.buffer = buffer
        this.input.onended = () => this.stopWithReason('')
      }
      // La salida del worklet es silencio: se conecta para que el grafo corra.
      this.input.connect(this.capture).connect(this.context.destination)

      // Escucha: dos pasabanda en serie, aparte de lo que se decodifica.
      this.filters = [0, 1].map(() => { const f = this.context.createBiquadFilter(); f.type = 'bandpass'; return f })
      this.gain = this.context.createGain()
      this.gain.gain.value = 0
      this.input.connect(this.filters[0]).connect(this.filters[1]).connect(this.gain).connect(this.context.destination)
      this.setMonitor({})

      this.decoder = newWorker()
      this.decoder.onerror = () => this.stopWithReason('El decodificador ha fallado. Vuelve a empezar.', true)
      const link = new MessageChannel()
      this.decoder.postMessage({ type: 'init', sampleRate: this.context.sampleRate, options: this.options, port: link.port2 }, [link.port2])
      this.capture.port.postMessage({ type: 'decoder', port: link.port1 }, [link.port1])
      this.capture.port.onmessage = ({ data }) => {
        if (data.type === 'pcm') this.recording?.push(data.samples)
        else if (data.type === 'level' && this.active) this.callbacks.onLevel?.(data)
      }
      this.decoder.onmessage = ({ data }) => {
        if (data.type === 'update') this.callbacks.onUpdate?.(data)
        else if (data.type === 'flushed') this.onFlushed?.()
      }

      await this.context.resume()
      if (this.closed) return
      if (this.context.state !== 'running') throw new Error('No se ha podido activar el audio. Vuelve a pulsar el botón.')
      const track = this.stream?.getAudioTracks()[0]
      if (mic && (!track || track.readyState === 'ended')) throw new Error('El micrófono se ha desconectado durante el inicio.')
      if (track) track.onended = () => this.stopWithReason('El micrófono se ha desconectado.')
      this.active = true
      this.context.onstatechange = () => {
        if (this.active && this.context.state !== 'running') this.stopWithReason('El navegador ha suspendido el audio. Vuelve a empezar.', true)
      }
      this.pageHandler = () => this.stopWithReason('La escucha se paró al salir de la página.', true)
      window.addEventListener('pagehide', this.pageHandler)
      this.releaseScreen = holdScreen(() => this.active)
      if (!mic) this.input.start()
      this.callbacks.onStarted?.({ sampleRate: this.context.sampleRate, settings: track?.getSettings() ?? null })
    } catch (error) { await this.stop(); throw error }
  }

  set(changes) {
    Object.assign(this.options, changes)     // aún puede estar arrancando
    this.decoder?.postMessage({ type: 'set', changes })
  }

  setMonitor(changes) {
    Object.assign(this.monitor, changes)
    if (!this.gain) return
    const { on, tone, width, volume } = this.monitor, t = this.context.currentTime
    for (const f of this.filters) {
      f.frequency.setTargetAtTime(tone, t, 0.02)
      f.Q.setTargetAtTime(tone / width, t, 0.02)
    }
    this.gain.gain.setTargetAtTime(on ? volume : 0, t, 0.02)
  }

  startRecording(maxSeconds, onFull) {
    // A 16-24 kHz sobra para CW y ocupa un tercio, que en un móvil importa.
    const decimator = new Decimator(this.context.sampleRate, 16000)
    const chunks = [], limit = maxSeconds * decimator.rate
    let length = 0
    this.recording = {
      push: samples => {
        if (length >= limit) return
        const x = decimator.push(samples)
        chunks.push(x); length += x.length
        if (length >= limit) onFull?.()
      },
      result: () => {
        const out = new Float32Array(length)
        let at = 0
        for (const c of chunks) { out.set(c, at); at += c.length }
        return { samples: out, sampleRate: decimator.rate }
      },
    }
  }
  stopRecording() {
    const r = this.recording?.result() ?? null
    this.recording = null
    return r?.samples.length ? r : null
  }

  stopWithReason(reason, abrupt = false) { void this.stop(abrupt).then(() => this.callbacks.onStopped?.(reason)) }

  /** `abrupt`: no esperar al texto pendiente (página que se va, audio caído). */
  stop(abrupt = false) { return this.stopping ||= this.shutdown(abrupt) }

  async shutdown(abrupt) {
    this.closed = true
    // Lo primero, soltar el micrófono: nada de lo que sigue debe retrasarlo.
    this.stream?.getTracks().forEach(t => { t.onended = null; t.stop() })
    window.removeEventListener('pagehide', this.pageHandler)
    if (!abrupt && this.capture && this.active && this.context.state === 'running') {
      // Un móvil lento puede ir por detrás: se le espera un poco.
      await new Promise(resolve => {
        const timer = setTimeout(resolve, 2000)
        this.onFlushed = () => { clearTimeout(timer); resolve() }
        try { this.capture.port.postMessage({ type: 'flush' }) } catch { clearTimeout(timer); resolve() }
      })
    }
    this.active = false
    if (this.capture) { this.capture.port.onmessage = null; this.capture.port.close(); this.capture.disconnect() }
    this.decoder?.terminate()
    if (this.input) { if (this.source !== 'mic') { this.input.onended = null; try { this.input.stop() } catch { /* no llegó a sonar */ } } this.input.disconnect() }
    this.filters?.forEach(f => f.disconnect())
    this.gain?.disconnect()
    if (this.context) { this.context.onstatechange = null; try { await this.context.close() } catch { /* ya cerrado */ } }
    this.releaseScreen?.()
  }
}

/** Decodifica una grabación entera en un Worker. Devuelve { done, cancel }. */
export function decodeClip({ samples, sampleRate }, { options, viewRows }, callbacks = {}) {
  const worker = newWorker()
  let settle
  const done = new Promise((resolve, reject) => {
    settle = resolve
    worker.onerror = () => reject(new Error('El decodificador ha fallado con ese audio.'))
    worker.onmessage = ({ data }) => {
      if (data.type === 'update') callbacks.onUpdate?.(data)
      else if (data.type === 'progress') callbacks.onProgress?.(data.value)
      else if (data.type === 'error') reject(new Error(data.message))
      else if (data.type === 'flushed') resolve(true)
    }
  }).finally(() => worker.terminate())
  worker.postMessage({ type: 'decode', samples, sampleRate, options, viewRows })
  return { done, cancel: () => { worker.onmessage = null; worker.terminate(); settle(false) } }
}

export const MAX_FILE_MB = 150, MAX_FILE_MINUTES = 30

/** Lee WAV, MP3, M4A, OGG… y se queda con el canal de más nivel. */
export async function readAudioFile(file) {
  const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext
  if (!Offline) throw new Error('Este navegador no puede leer archivos de audio.')
  if (file.size > MAX_FILE_MB * 1e6) throw new Error(`El archivo pasa de ${MAX_FILE_MB} MB. Recorta el audio o conviértelo a MP3.`)
  let buffer
  // El navegador remuestrea a 16 kHz al leer: de sobra para CW y un tercio de memoria.
  try { buffer = await new Offline(1, 1, 16000).decodeAudioData(await file.arrayBuffer()) } catch {
    const ios = /\.(ogg|opus)$/i.test(file.name || '') ? ' Safari no abre .ogg ni .opus: conviértelo a WAV o M4A.' : ''
    throw new Error(`El navegador no puede leer ese archivo de audio.${ios}`)
  }
  const seconds = buffer.length / buffer.sampleRate
  if (seconds < 0.2) throw new Error('Ese archivo no contiene audio.')
  if (seconds > MAX_FILE_MINUTES * 60) throw new Error(`El audio dura más de ${MAX_FILE_MINUTES} minutos. Recórtalo antes de abrirlo.`)
  let best = null, power = -1
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const x = buffer.getChannelData(c)
    let p = 0
    for (let i = 0; i < x.length; i += 7) p += x[i] * x[i]
    if (p > power * 1.3) { power = p; best = x }
  }
  return { samples: Float32Array.from(best), sampleRate: buffer.sampleRate, label: file.name }
}
