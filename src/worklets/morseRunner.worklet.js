/*
 * AudioWorkletProcessor for Morse Runner web simulator.
 * Pulls 512-sample blocks at 11025 Hz from the main thread and linearly resamples
 * to the AudioContext sampleRate with zero clicks.
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

const SOURCE_RATE = 11025
const RING_SIZE = 16384
const RING_MASK = RING_SIZE - 1
const LOW_WATER = 1024

class MorseRunnerProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.ring = new Float32Array(RING_SIZE)
    this.readIdx = 0
    this.writeIdx = 0
    this.available = 0
    this.frac = 0
    this.prevSample = 0
    this.step = SOURCE_RATE / sampleRate
    this.pendingNeed = false

    this.port.onmessage = (event) => {
      const msg = event.data
      if (!msg) return
      if (msg.type === 'block' && msg.samples) {
        const samples = msg.samples
        for (let i = 0; i < samples.length; i++) {
          if (this.available < RING_SIZE - 1) {
            this.ring[this.writeIdx] = samples[i]
            this.writeIdx = (this.writeIdx + 1) & RING_MASK
            this.available += 1
          }
        }
        this.pendingNeed = false
      } else if (msg.type === 'reset') {
        this.readIdx = 0
        this.writeIdx = 0
        this.available = 0
        this.frac = 0
        this.prevSample = 0
        this.pendingNeed = false
      }
    }
  }

  process(_inputs, outputs) {
    const out = outputs[0]?.[0]
    if (!out) return true

    for (let i = 0; i < out.length; i++) {
      while (this.frac >= 1) {
        if (this.available > 0) {
          this.prevSample = this.ring[this.readIdx]
          this.readIdx = (this.readIdx + 1) & RING_MASK
          this.available -= 1
        } else {
          this.prevSample = 0
        }
        this.frac -= 1
      }
      const nextSample = this.available > 0 ? this.ring[this.readIdx] : this.prevSample
      out[i] = this.prevSample + (nextSample - this.prevSample) * this.frac
      this.frac += this.step
    }

    if (this.available < LOW_WATER && !this.pendingNeed) {
      this.pendingNeed = true
      this.port.postMessage({ type: 'need' })
    }
    return true
  }
}

registerProcessor('morse-runner-processor', MorseRunnerProcessor)
