import { createDecodeSession } from '../utils/sstvDecodeSession.js'

// Audio arrives straight from the capture worklet through a MessagePort, so it
// never waits on the main thread. Control messages come from the page.
let session = null
const post = (message, transfer = []) => self.postMessage(message, transfer)

self.onmessage = ({ data }) => {
  if (data?.type === 'init') {
    session = createDecodeSession(data.sampleRate, post, { blindSync: data.blindSync })
    data.port.onmessage = event => session.handle(event.data)
  } else session?.handle(data)
}
