// Only copies microphone samples to the decoding Web Worker (through
// `decoder`, a MessagePort) and relays its messages back to the page, so the
// audio thread never stalls. Control messages travel the same way, in order.
class RadioCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.chunk = new Float32Array(2048); this.at = 0; this.decoder = null
    this.port.onmessage = ({ data }) => {
      if (data.type === 'decoder') {
        this.decoder = data.port
        this.decoder.onmessage = event => this.port.postMessage(event.data)
      } else {
        this.flush()
        this.decoder?.postMessage(data)
      }
    }
  }
  flush() {
    if (!this.at) return
    const samples = this.chunk.slice(0, this.at)
    this.decoder?.postMessage({ type: 'pcm', samples }, [samples.buffer])
    this.at = 0
  }
  process(inputs) {
    const samples = inputs[0]?.[0]
    if (!samples?.length) return true
    for (let i = 0; i < samples.length; i++) {
      this.chunk[this.at++] = samples[i]
      if (this.at === this.chunk.length) this.flush()
    }
    // The capture node emits silence. Microphone monitoring is never connected
    // to speakers, preventing an audio feedback loop.
    return true
  }
}
registerProcessor('radio-audio-capture', RadioCaptureProcessor)
