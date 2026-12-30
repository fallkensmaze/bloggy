import { createCwSession, decodeWhole } from '../utils/cwDecodeSession.js'

// En directo el audio llega del AudioWorklet por un MessagePort, sin pasar por
// la página. Las grabaciones se decodifican enteras con un solo mensaje.
let session = null
const post = message => self.postMessage(message)

self.onmessage = ({ data }) => {
  if (data?.type === 'init') {
    session = createCwSession(data.sampleRate, post, { options: data.options })
    data.port.onmessage = event => session.handle(event.data)
  } else if (data?.type === 'decode') {
    try { decodeWhole(data.samples, data.sampleRate, post, { options: data.options, viewRows: data.viewRows }) }
    catch (error) { post({ type: 'error', message: error.message }) }
  } else session?.handle(data)
}
