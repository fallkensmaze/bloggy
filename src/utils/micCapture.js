// Shared by the pages that listen to the microphone.

// Opens the chosen microphone without any voice processing. A remembered device
// may be unplugged or have a rotated id (iOS): fall back to the default one.
export async function openMicrophone(deviceId, extra = {}) {
  const open = id => navigator.mediaDevices.getUserMedia({ video: false, audio: {
    echoCancellation: false, noiseSuppression: false, autoGainControl: false, voiceIsolation: false, ...extra,
    ...(id ? { deviceId: { exact: id } } : {})
  } })
  try { return { stream: await open(deviceId), missing: false } }
  catch (error) {
    if (!deviceId || !['OverconstrainedError', 'NotFoundError'].includes(error.name)) throw error
    return { stream: await open(''), missing: true }
  }
}

export function microphoneError(error) {
  if (error.name === 'NotAllowedError') return 'Permite el micrófono en el navegador y vuelve a intentarlo.'
  if (error.name === 'NotFoundError') return 'No se encuentra un micrófono. Conecta uno o elige otra entrada.'
  return error.message || `No se ha podido abrir el micrófono (${error.name}).`
}

// Keeps the screen on while `isActive()`; the browser drops the lock whenever
// the page is hidden, so it is asked for again on return.
export function holdScreen(isActive) {
  let lock = null, released = false
  const acquire = async () => {
    if (released || !isActive() || !navigator.wakeLock?.request) return
    try { lock = await navigator.wakeLock.request('screen'); if (released) await lock.release() } catch { /* optional */ }
  }
  const onVisible = () => { if (document.visibilityState === 'visible') void acquire() }
  document.addEventListener('visibilitychange', onVisible)
  void acquire()
  return () => {
    released = true
    document.removeEventListener('visibilitychange', onVisible)
    void lock?.release().catch(() => {})
  }
}
