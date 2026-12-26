import { createRadioSession } from '../utils/radioDecodeSession.js'

// Talks only to the capture worklet, through the port received on start.
self.onmessage = ({ data }) => {
  if (data?.type !== 'init') return
  const session = createRadioSession(data.sampleRate, data.baud, (message, transfer = []) => data.port.postMessage(message, transfer))
  data.port.onmessage = event => session.handle(event.data)
}
