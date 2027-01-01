import { SstvReceiver } from './sstvModem.js'

// Live decoding, run inside a Web Worker so that header searches and line
// decoding can never stall the audio thread (which would drop microphone
// samples and tear the picture). Pure: `post(message, transfer)` is injected.
export function createDecodeSession(sampleRate, post, { blindSync = true } = {}) {
  const rx = new SstvReceiver(sampleRate, { blindSync, reportUnknownVis: true })
  let y0 = -1, y1 = -1, width = 0, buffer = null, sinceRows = 0, sinceStats = 0

  function flushRows() {
    if (y0 < 0 || !buffer) return
    const w = width * 4, rgba = new Uint8ClampedArray(buffer, y0 * w, (y1 - y0) * w).slice()
    post({ type: 'rows', y0, y1, rgba }, [rgba.buffer])
    y0 = y1 = -1; sinceRows = 0
  }

  function emit(events) {
    for (const e of events) {
      if (e.type === 'rows') {
        if (y0 < 0) y0 = e.y0
        y1 = e.y1; buffer = e.rgba.buffer
      } else {
        if (e.type === 'end' || e.type === 'lost') flushRows()
        if (e.type === 'start') { y0 = y1 = -1; width = e.width }
        post(e)
      }
    }
  }

  function push(samples) {
    if (y0 >= 0) sinceRows += samples.length
    emit(rx.push(samples))
    if (y0 >= 0 && sinceRows >= sampleRate / 4) flushRows()
    sinceStats += samples.length
    if (sinceStats >= sampleRate / 10) {
      sinceStats = 0
      post({
        type: 'stats',
        bandDb: 10 * Math.log10(Math.max(1e-10, rx.level * 2)),
        freqHz: rx.lastFreqHz || 0,
        state: rx.state,
        line: rx.lineIndex,
        mode: rx.mode?.id || null,
        snrDb: rx.shownSnrDb
      })
    }
  }

  function handle(data) {
    if (!data) return
    if (data.type === 'pcm') push(data.samples)
    else if (data.type === 'force' && data.mode) {
      flushRows()
      emit(rx.forceStart(data.mode, { offsetHz: data.offsetHz || 0 }))
      flushRows()
    } else if (data.type === 'blindSync') rx.blindSync = Boolean(data.enabled)
    else if (data.type === 'flush') { flushRows(); post({ type: 'flushed' }) }
  }

  return { handle }
}
