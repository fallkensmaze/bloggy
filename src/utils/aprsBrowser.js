import captureUrl from '../worklets/aprsCapture.worklet.js?worker&url'
import { AfskDemodulator } from './aprsModem.js'
import { openMicrophone, holdScreen } from './micCapture.js'

// Receive only: the microphone is demodulated inside an AudioWorklet and
// nothing is uploaded, recorded or forwarded to APRS-IS.
export class BrowserAprsReceiver {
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
      // Browser voice processing distorts AFSK: echo cancellation and noise
      // suppression treat the tones as noise and AGC pumps between frames.
      const mic = await openMicrophone(this.deviceId, { channelCount: { ideal: 1 } })
      this.stream = mic.stream
      if (mic.missing) this.callbacks.onDeviceMissing?.()
      if (this.closed) { this.stream.getTracks().forEach(t => t.stop()); return }
      await this.context.audioWorklet.addModule(captureUrl)
      if (this.closed) return
      this.capture = new AudioWorkletNode(this.context, 'aprs-capture', { channelCount: 1, channelCountMode: 'explicit',
        numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] })
      this.capture.onprocessorerror = () => this.stopWithReason('El procesador de audio ha fallado. Vuelve a iniciar la escucha.')
      this.input = this.context.createMediaStreamSource(this.stream)
      // The worklet outputs silence; it is connected only so the graph keeps pulling audio.
      // Rumble and CTCSS sub-tones picked up acoustically can drown the AFSK.
      this.highpass = this.context.createBiquadFilter(); this.highpass.type = 'highpass'; this.highpass.frequency.value = 500
      this.input.connect(this.highpass).connect(this.capture).connect(this.context.destination)
      this.capture.port.onmessage = ({ data }) => {
        if (!this.active) return
        if (data.type === 'level') this.callbacks.onLevel?.(data)
        else if (data.type === 'frame') this.callbacks.onFrame?.({ bytes: data.bytes, twists: data.twists, receivedAt: Date.now() })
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
      this.releaseScreen = holdScreen(() => this.active)
      if (this.closed) return
      this.callbacks.onStarted?.({ sampleRate: this.context.sampleRate, settings: track.getSettings() })
    } catch (error) { await this.stop(); throw error }
  }
  stopWithReason(reason) { void this.stop(); this.callbacks.onStopped?.(reason) }
  async stop() {
    if (this.closed) return
    this.closed = true; this.active = false
    window.removeEventListener('pagehide', this.pageHandler)
    if (this.capture) { this.capture.port.onmessage = null; this.capture.port.close(); this.capture.disconnect() }
    this.input?.disconnect(); this.highpass?.disconnect()
    this.stream?.getTracks().forEach(t => { t.onended = null; t.stop() })
    if (this.context) { this.context.onstatechange = null; try { await this.context.close() } catch { /* closed */ } }
    this.releaseScreen?.()
  }
}

// Decodes a recording (WAV, MP3, OGG… whatever the browser can open) in slices
// so a long file does not freeze the page. Uses the file's own sample rate.
export async function decodeAudioFile(file, onProgress) {
  const Audio = window.AudioContext || window.webkitAudioContext
  const context = new Audio()
  let buffer
  try { buffer = await context.decodeAudioData(await file.arrayBuffer()) }
  catch { throw new Error('El navegador no puede leer ese archivo de audio.') }
  finally { void context.close() }
  // Use the channel that actually carries the signal.
  const energy = c => { const d = buffer.getChannelData(c); let s = 0; for (let i = 0; i < d.length; i += 7) s += d[i] * d[i]; return s }
  let channel = 0
  for (let c = 1; c < buffer.numberOfChannels; c++) if (energy(c) > 2 * energy(channel)) channel = c
  const samples = buffer.getChannelData(channel)
  const demod = new AfskDemodulator(buffer.sampleRate)
  const frames = []
  const slice = buffer.sampleRate * 5
  for (let i = 0; i < samples.length; i += slice) {
    frames.push(...demod.push(samples.subarray(i, i + slice)))
    onProgress?.(Math.min(1, (i + slice) / samples.length))
    await new Promise(resolve => setTimeout(resolve, 0))
  }
  frames.push(...demod.finish())
  return { frames, duration: buffer.duration, sampleRate: buffer.sampleRate, channels: buffer.numberOfChannels, channel }
}
