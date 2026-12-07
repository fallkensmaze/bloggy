import { SstvReceiver } from '../utils/sstvModem.js'

// Decodes SSTV at the context's native rate: no resampling, and nothing is
// played back, so the microphone never reaches the speakers. Stereo inputs are
// combined safely without out-of-phase TRRS/beamforming cancellation, received
// rows are batched every 250 ms, and local PCM chunks are streamed to the main
// thread's circular RAM buffer so an image can be re-decoded if slanted/missed.
class SstvCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.rx = new SstvReceiver(sampleRate, { blindSync: true, reportUnknownVis: true })
    this.mono = new Float32Array(128)
    this.pcmChunk = new Float32Array(Math.max(1024, Math.round(sampleRate / 4)))
    this.pcmAt = 0
    this.channelMode = 'auto'
    this.pL = 0; this.pR = 0; this.pLR = 0
    this.count = 0; this.power = 0; this.clips = 0
    this.y0 = -1; this.y1 = -1; this.sinceRows = 0

    this.port.onmessage = ({ data }) => {
      if (!data) return
      if (data.type === 'force' && data.mode) {
        this.flushRows()
        this.emitEvents(this.rx.forceStart(data.mode, { offsetHz: data.offsetHz || 0 }))
        this.flushRows()
      } else if (data.type === 'blindSync') {
        this.rx.blindSync = Boolean(data.enabled)
      } else if (data.type === 'channel') {
        this.channelMode = data.value || 'auto'
      } else if (data.type === 'flush') {
        this.flushRows()
        this.flushPcm()
        this.port.postMessage({ type: 'flushed' })
      }
    }
  }

  flushRows() {
    if (this.y0 < 0 || !this.buffer) return
    const w = this.width * 4, rgba = new Uint8ClampedArray(this.buffer, this.y0 * w, (this.y1 - this.y0) * w).slice()
    this.port.postMessage({ type: 'rows', y0: this.y0, y1: this.y1, rgba }, [rgba.buffer])
    this.y0 = this.y1 = -1; this.sinceRows = 0
  }

  flushPcm() {
    if (this.pcmAt <= 0) return
    const out = this.pcmChunk.slice(0, this.pcmAt)
    this.port.postMessage({ type: 'pcm', samples: out }, [out.buffer])
    this.pcmAt = 0
  }

  emitEvents(events) {
    for (let i = 0; i < events.length; i++) {
      const e = events[i]
      if (e.type === 'rows') {
        if (this.y0 < 0) this.y0 = e.y0
        this.y1 = e.y1; this.buffer = e.rgba.buffer
      } else {
        if (e.type === 'end' || e.type === 'lost') this.flushRows()
        if (e.type === 'start') { this.y0 = this.y1 = -1; this.width = e.width }
        this.port.postMessage(e)
      }
    }
  }

  selectMono(chans) {
    const left = chans[0]
    const n = left.length
    if (this.mono.length < n) this.mono = new Float32Array(n)
    if (chans.length < 2 || !chans[1] || this.channelMode === 'left') {
      return left
    }
    const right = chans[1]
    if (this.channelMode === 'right') return right
    let eL = 0, eR = 0, eLR = 0
    for (let i = 0; i < n; i++) {
      const l = left[i], r = right[i]
      eL += l * l; eR += r * r; eLR += l * r
    }
    const a = 0.08
    this.pL += a * (eL / n - this.pL)
    this.pR += a * (eR / n - this.pR)
    this.pLR += a * (eLR / n - this.pLR)

    // Pick dominant channel if one side is dead (>6 dB weaker), or subtract if
    // out-of-phase (R ≈ -L on TRRS adapters) so L + R never cancels the signal.
    if (this.pL > 4 * this.pR) return left
    if (this.pR > 4 * this.pL) return right
    const denom = Math.sqrt(Math.max(1e-16, this.pL * this.pR))
    const sign = this.pLR < -0.2 * denom ? -1 : 1
    const out = this.mono.length === n ? this.mono : this.mono.subarray(0, n)
    for (let i = 0; i < n; i++) out[i] = 0.5 * (left[i] + sign * right[i])
    return out
  }

  process(inputs) {
    const chans = inputs[0]
    if (!chans?.[0]?.length) return true
    const samples = this.selectMono(chans)
    for (let i = 0; i < samples.length; i++) {
      const x = samples[i]
      this.power += x * x
      if (x > 0.98 || x < -0.98) this.clips++
      this.pcmChunk[this.pcmAt++] = x
      if (this.pcmAt >= this.pcmChunk.length) this.flushPcm()
    }
    this.count += samples.length
    if (this.y0 >= 0) this.sinceRows += samples.length
    this.emitEvents(this.rx.push(samples))
    if (this.y0 >= 0 && this.sinceRows >= sampleRate / 4) this.flushRows()
    if (this.count >= sampleRate / 10) {
      const bandDb = 10 * Math.log10(Math.max(1e-10, this.rx.level * 2))
      this.port.postMessage({
        type: 'level',
        db: 10 * Math.log10(Math.max(1e-10, this.power / this.count)),
        bandDb,
        freqHz: this.rx.lastFreqHz || 0,
        clipping: this.clips > this.count * 0.01,
        state: this.rx.state,
        line: this.rx.lineIndex,
        mode: this.rx.mode?.id || null,
        snrDb: this.rx.snrDb
      })
      this.count = 0; this.power = 0; this.clips = 0
    }
    return true
  }
}
registerProcessor('sstv-capture', SstvCaptureProcessor)
