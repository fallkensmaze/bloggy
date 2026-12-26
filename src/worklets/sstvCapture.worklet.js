// Captures the microphone at the context's native rate: no resampling, and
// nothing is played back, so it never reaches the speakers. Stereo inputs are
// combined safely without out-of-phase TRRS/beamforming cancellation. This
// thread only copies samples: decoding happens in a Web Worker (through
// `decoder`, a MessagePort), and the page keeps its own copy to re-decode.
class SstvCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.mono = new Float32Array(128)
    this.pcmChunk = new Float32Array(2048)
    this.pcmAt = 0
    this.decoder = null
    this.channelMode = 'auto'
    this.pL = 0; this.pR = 0; this.pLR = 0
    this.count = 0; this.power = 0; this.clips = 0

    this.port.onmessage = ({ data }) => {
      if (!data) return
      if (data.type === 'decoder') {
        this.decoder = data.port
      } else if (data.type === 'channel') {
        this.channelMode = data.value || 'auto'
      } else if (data.type === 'flush') {
        this.flushPcm()
        this.decoder?.postMessage({ type: 'flush' })
      }
    }
  }

  flushPcm() {
    if (this.pcmAt <= 0) return
    const out = this.pcmChunk.slice(0, this.pcmAt)
    this.decoder?.postMessage({ type: 'pcm', samples: out })
    this.port.postMessage({ type: 'pcm', samples: out }, [out.buffer])
    this.pcmAt = 0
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
    if (this.count >= sampleRate / 10) {
      this.port.postMessage({
        type: 'level',
        db: 10 * Math.log10(Math.max(1e-10, this.power / this.count)),
        clipping: this.clips > this.count * 0.01
      })
      this.count = 0; this.power = 0; this.clips = 0
    }
    return true
  }
}
registerProcessor('sstv-capture', SstvCaptureProcessor)
