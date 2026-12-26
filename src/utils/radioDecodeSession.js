import { AudioResampler, FskAudioReceiver } from './radioAudioModem.js'
import { SAMPLE_RATE } from './emergencyRadioAudio.js'

// Everything the station does with captured audio, run inside a Web Worker:
// the Viterbi decoding of a long frame takes several audio blocks and, on the
// audio thread, dropped microphone samples. Pure: `post` is injected.
export function createRadioSession(sampleRate, baud, post) {
  const receiver = new FskAudioReceiver(baud)
  const resampler = new AudioResampler(sampleRate)
  let muted = false, count = 0, power = 0, clips = 0, recording = null

  function push(samples) {
    for (const x of samples) { power += x * x; count++; if (Math.abs(x) > 0.98) clips++ }
    if (!muted) {
      const pcm = resampler.push(samples)
      for (const frame of receiver.push(pcm)) post({ type: 'frame', ...frame })
      if (recording) {
        const r = recording, n = Math.min(pcm.length, r.samples.length - r.count)
        r.samples.set(pcm.subarray(0, n), r.count); r.count += n
        if (r.count === r.samples.length) {
          recording = null
          post({ type: 'recording', id: r.id, samples: r.samples, sampleRate: SAMPLE_RATE,
            before: r.before, after: receiver.diagnostics() }, [r.samples.buffer])
        }
      }
    }
    if (count >= sampleRate / 10) {
      post({ type: 'level', db: 10 * Math.log10(Math.max(1e-10, power / count)), clipping: clips > count * 0.01,
        receiving: !muted && receiver.receiving, ...receiver.diagnostics(),
        recordingSeconds: recording ? recording.count / SAMPLE_RATE : null })
      count = 0; power = 0; clips = 0
    }
  }

  function handle(data) {
    if (data.type === 'pcm') push(data.samples)
    else if (data.type === 'mute') { muted = data.value; receiver.reset(); resampler.reset(); recording = null }
    else if (data.type === 'record' && !muted) {
      // Explicit opt-in only: bounded to ten seconds, never a rolling recording.
      recording = { id: data.id, samples: new Float32Array(SAMPLE_RATE * 10), count: 0, before: receiver.diagnostics() }
    } else if (data.type === 'cancel-record') recording = null
  }

  return { handle, get recording() { return recording } }
}
