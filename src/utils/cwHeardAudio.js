import { Decimator } from './cwDecoder.js'

/** Lo que se conserva de una escucha por micrófono; lo anterior se descarta. */
export const HEARD_MAX_SECONDS = 600

// Últimos minutos de audio en memoria, para guardarlos o volver a decodificarlos.
// Es lo mismo que recibe el decodificador: sin filtro de escucha ni cambio de nivel.
export class HeardAudio {
  constructor(sampleRate, maxSeconds = HEARD_MAX_SECONDS) {
    // A 16-24 kHz sobra para CW y ocupa un tercio, que en un móvil importa.
    this.decimator = new Decimator(sampleRate, 16000)
    this.sampleRate = this.decimator.rate
    this.limit = Math.round(maxSeconds * this.sampleRate)
    this.chunks = []
    this.length = 0
  }

  get seconds() { return Math.min(this.length, this.limit) / this.sampleRate }

  push(samples) {
    const x = this.decimator.push(samples)
    this.chunks.push(x); this.length += x.length
    while (this.length - this.chunks[0].length >= this.limit) this.length -= this.chunks.shift().length
  }

  audio() {
    const samples = new Float32Array(Math.min(this.length, this.limit))
    let at = samples.length - this.length          // negativo: sobra del trozo más antiguo
    for (const c of this.chunks) {
      if (at < 0) samples.set(c.subarray(-at), 0); else samples.set(c, at)
      at += c.length
    }
    return { samples, sampleRate: this.sampleRate }
  }
}
