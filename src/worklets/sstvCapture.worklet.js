import { SstvReceiver } from '../utils/sstvModem.js'

// Decodes SSTV at the context's native rate: no resampling, no recording, and
// nothing is played back, so the microphone never reaches the speakers.
// Received rows are sent in batches (every 250 ms or at the end of an image),
// copied out of the receiver's image and transferred, never per 128 samples.
class SstvCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.rx = new SstvReceiver(sampleRate)
    this.count = 0; this.power = 0; this.clips = 0
    this.y0 = -1; this.y1 = -1; this.sinceRows = 0
  }
  flushRows() {
    if (this.y0 < 0) return
    const w = this.width * 4, rgba = new Uint8ClampedArray(this.buffer, this.y0 * w, (this.y1 - this.y0) * w).slice()
    this.port.postMessage({ type: 'rows', y0: this.y0, y1: this.y1, rgba }, [rgba.buffer])
    this.y0 = this.y1 = -1; this.sinceRows = 0
  }
  process(inputs) {
    const samples = inputs[0]?.[0]
    if (!samples?.length) return true
    for (let i = 0; i < samples.length; i++) { const x = samples[i]; this.power += x * x; if (x > 0.98 || x < -0.98) this.clips++ }
    this.count += samples.length; this.sinceRows += samples.length
    const events = this.rx.push(samples)
    for (let i = 0; i < events.length; i++) {
      const e = events[i]
      // The rows' own buffer, not rx.image: a later start would replace that.
      if (e.type === 'rows') { if (this.y0 < 0) this.y0 = e.y0; this.y1 = e.y1; this.buffer = e.rgba.buffer }
      else {
        if (e.type === 'end' || e.type === 'lost') this.flushRows()
        if (e.type === 'start') { this.y0 = this.y1 = -1; this.width = e.width }
        this.port.postMessage(e)
      }
    }
    if (this.sinceRows >= sampleRate / 4) this.flushRows()
    if (this.count >= sampleRate / 10) {
      this.port.postMessage({ type: 'level', db: 10 * Math.log10(Math.max(1e-10, this.power / this.count)),
        clipping: this.clips > this.count * 0.01, state: this.rx.state, line: this.rx.lineIndex, mode: this.rx.mode?.id || null, snrDb: this.rx.snrDb })
      this.count = 0; this.power = 0; this.clips = 0
    }
    return true
  }
}
registerProcessor('sstv-capture', SstvCaptureProcessor)
