/*
 * Web Audio bridge connecting ContestEngine (11025 Hz blocks) to MorseRunnerProcessor AudioWorklet.
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import workletUrl from '../../worklets/morseRunner.worklet.js?worker&url'

export class MorseRunnerAudioBridge {
  constructor(engine, onTick) {
    this.engine = engine
    this.onTick = onTick
    this.ctx = null
    this.node = null
    this.gainNode = null
    this.active = false
  }

  async start(volume = 0.8) {
    if (this.active) return
    const AudioCtx = window.AudioContext || window.webkitAudioContext
    const ctx = new AudioCtx()
    this.ctx = ctx
    // Resume inside the tap: iOS refuses it after an await.
    const resumed = ctx.resume()
    resumed?.catch(() => {})
    await ctx.audioWorklet.addModule(workletUrl)
    await resumed
    if (this.ctx !== ctx) return // stopped while loading

    this.node = new AudioWorkletNode(this.ctx, 'morse-runner-processor', {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [1]
    })

    this.gainNode = this.ctx.createGain()
    this.gainNode.gain.value = Math.max(0, Math.min(1.5, volume))
    this.node.connect(this.gainNode)
    this.gainNode.connect(this.ctx.destination)

    this.active = true
    this.node.port.onmessage = (event) => {
      if (!this.active) return
      if (event.data?.type === 'need') {
        this._pushBlocks(2)
      }
    }

    // Prime the ring buffer with 3 blocks (~140 ms)
    this._pushBlocks(3)
  }

  _pushBlocks(count) {
    if (!this.active || !this.node) return
    for (let i = 0; i < count; i++) {
      const samples = this.engine.getAudioBlock()
      this.node.port.postMessage({ type: 'block', samples }, [samples.buffer])
    }
    if (this.onTick) {
      this.onTick(this.engine.getStats(), this.engine.qsoList)
    }
    if (!this.engine.running) {
      this.stop()
    }
  }

  setVolume(volume) {
    if (this.gainNode && this.ctx) {
      this.gainNode.gain.setTargetAtTime(Math.max(0, Math.min(1.5, volume)), this.ctx.currentTime, 0.02)
    }
  }

  async stop() {
    this.active = false
    if (this.node) {
      try {
        this.node.port.postMessage({ type: 'reset' })
        this.node.disconnect()
      } catch {
        // ignore cleanup errors
      }
      this.node = null
    }
    if (this.gainNode) {
      try {
        this.gainNode.disconnect()
      } catch {
        // ignore
      }
      this.gainNode = null
    }
    if (this.ctx) {
      try {
        await this.ctx.close()
      } catch {
        // ignore
      }
      this.ctx = null
    }
  }
}
