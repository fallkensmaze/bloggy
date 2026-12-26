import { useEffect, useRef, useState } from 'react'
import { BrowserSstvReceiver, decodeSstvFile, playSamples, redecodeSstvAudioAsync } from '../utils/sstvBrowser'
import { SSTV_MODES, SstvReceiver, encodeSstv, encodeWav, estimateSstvSlant, modeDurationSeconds } from '../utils/sstvModem'
import '../styles/sstv.css'

const SETTINGS_KEY = 'sstv_station_settings_v2'
const MAX_GALLERY = 24
const WF_MIN_HZ = 900, WF_MAX_HZ = 2600
const WF_MARKS = [
  { hz: 1200, label: '1200 Sync' },
  { hz: 1500, label: '1500 Negro' },
  { hz: 1900, label: '1900 Líder' },
  { hz: 2300, label: '2300 Blanco' }
]
const IDLE_LEVEL = { db: -100, bandDb: -100, freqHz: 0, clipping: false, state: 'idle', line: 0, mode: null, snrDb: null }
const MODE_LIST = Object.values(SSTV_MODES)
const STATE_LABELS = { idle: 'Esperando señal SSTV', vis: 'Leyendo cabecera VIS', image: 'Recibiendo imagen' }
const DEFAULT_RESCUE = { modeId: 'auto', startSec: 0, slantPpm: 0, phaseMs: 0, offsetHz: 0, useManualOffset: false, lockSlant: false, autoSlant: false }

function snrText(db) {
  if (!Number.isFinite(db)) return '—'
  const label = db >= 14 ? 'buena' : db >= 8 ? 'aceptable' : db >= 3 ? 'con ruido' : 'muy débil'
  return `${db >= 18 ? '≥ 18' : db.toFixed(0)} dB · ${label}`
}

function voiceDspWarning(settings) {
  if (!settings) return null
  const active = []
  if (settings.echoCancellation) active.push('cancelación de eco')
  if (settings.noiseSuppression) active.push('supresión de ruido')
  if (settings.autoGainControl) active.push('control automático de ganancia')
  if (settings.voiceIsolation) active.push('aislamiento de voz')
  return active.length ? `PROCESADO DE VOZ ACTIVO (${active.join(', ')}): puede cortar los tonos SSTV` : null
}

function loadSettings() {
  const base = { deviceId: '', channel: 'auto', blindSync: true, manualMode: 'robot36', mode: 'robot36', fit: 'crop', text: '', txVolume: 0.6, wakePreamble: true }
  try { return { ...base, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') } } catch { return base }
}
function stampName(prefix, ext, at = Date.now()) {
  return `${prefix}-${new Date(at).toISOString().slice(0, 19).replace(/:/g, '')}.${ext}`
}
function downloadBlob(name, blob) {
  const url = URL.createObjectURL(blob); const a = document.createElement('a')
  a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1500)
}
function downloadUrl(name, url) { const a = document.createElement('a'); a.href = url; a.download = name; a.click() }

function drawTestCard(ctx, w, h) {
  const bars = ['#ffffff', '#ffff00', '#00ffff', '#00ff00', '#ff00ff', '#ff0000', '#0000ff', '#000000']
  bars.forEach((c, i) => { ctx.fillStyle = c; ctx.fillRect(Math.round(i * w / 8), 0, Math.ceil(w / 8), Math.round(h * 0.55)) })
  const g = ctx.createLinearGradient(0, 0, w, 0); g.addColorStop(0, '#000'); g.addColorStop(1, '#fff')
  ctx.fillStyle = g; ctx.fillRect(0, Math.round(h * 0.55), w, Math.round(h * 0.2))
  ctx.fillStyle = '#20304a'; ctx.fillRect(0, Math.round(h * 0.75), w, h)
  ctx.fillStyle = '#ffb000'; ctx.beginPath(); ctx.arc(w * 0.78, h * 0.87, h * 0.09, 0, 2 * Math.PI); ctx.fill()
  ctx.fillStyle = '#ffffff'; ctx.font = `bold ${Math.round(h / 12)}px sans-serif`; ctx.textBaseline = 'middle'
  ctx.fillText('SSTV · prueba', w * 0.05, h * 0.87)
}

// Multi-step 2x downscale prevents aliasing/moire when shrinking high-res phone photos to 320x240.
function progressiveDraw(ctx, source, dx, dy, dw, dh) {
  const sw = source.naturalWidth || source.width, sh = source.naturalHeight || source.height
  if (sw <= dw * 2.2 && sh <= dh * 2.2) {
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(source, dx, dy, dw, dh)
    return
  }
  let cur = document.createElement('canvas')
  cur.width = Math.max(Math.round(dw), Math.round(sw / 2))
  cur.height = Math.max(Math.round(dh), Math.round(sh / 2))
  let cctx = cur.getContext('2d')
  cctx.imageSmoothingEnabled = true; cctx.imageSmoothingQuality = 'high'
  cctx.drawImage(source, 0, 0, cur.width, cur.height)
  while (cur.width > dw * 2.2 && cur.height > dh * 2.2) {
    const next = document.createElement('canvas')
    next.width = Math.max(Math.round(dw), Math.round(cur.width / 2))
    next.height = Math.max(Math.round(dh), Math.round(cur.height / 2))
    const nctx = next.getContext('2d')
    nctx.imageSmoothingEnabled = true; nctx.imageSmoothingQuality = 'high'
    nctx.drawImage(cur, 0, 0, next.width, next.height)
    cur = next
  }
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(cur, dx, dy, dw, dh)
}

// Draws the source into the mode's frame with optional callsign banner that
// automatically shrinks font size rather than squashing thin strokes under 1 px.
function renderFrame(canvas, source, mode, fit, text) {
  canvas.width = mode.width; canvas.height = mode.height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, mode.width, mode.height)
  if (source) {
    const sw = source.naturalWidth || source.width, sh = source.naturalHeight || source.height
    const scale = (fit === 'crop' ? Math.max : Math.min)(mode.width / sw, mode.height / sh)
    const dw = sw * scale, dh = sh * scale
    progressiveDraw(ctx, source, (mode.width - dw) / 2, (mode.height - dh) / 2, dw, dh)
  } else drawTestCard(ctx, mode.width, mode.height)
  const label = text.trim()
  if (label) {
    const maxW = mode.width - 20
    let size = Math.round(mode.height / 9.5)
    ctx.font = `bold ${size}px sans-serif`
    while (size > 12 && ctx.measureText(label).width > maxW) {
      size--
      ctx.font = `bold ${size}px sans-serif`
    }
    const tw = Math.min(maxW, ctx.measureText(label).width)
    ctx.fillStyle = 'rgba(0, 0, 0, 0.62)'
    ctx.fillRect(6, 6, tw + 12, size + 8)
    ctx.textBaseline = 'top'; ctx.lineJoin = 'round'
    ctx.lineWidth = Math.max(2.5, size / 7); ctx.strokeStyle = '#000'; ctx.fillStyle = '#fff'
    ctx.strokeText(label, 12, 10); ctx.fillText(label, 12, 10)
  }
  return ctx.getImageData(0, 0, mode.width, mode.height)
}

function lumaError(a, b) {
  let e = 0
  for (let i = 0; i < a.length; i += 4) e += Math.abs((0.299 * a[i] + 0.587 * a[i + 1] + 0.114 * a[i + 2]) - (0.299 * b[i] + 0.587 * b[i + 1] + 0.114 * b[i + 2]))
  return e / (a.length / 4)
}

// Waterfall colour palette: dark navy -> teal -> gold -> hot white.
function waterfallRgb(v) {
  if (v < 64) return [7 + (v >> 2), 14 + (v >> 1), 28 + v]
  if (v < 140) { const t = (v - 64) / 76; return [Math.round(23 + 45 * t), Math.round(46 + 145 * t), Math.round(92 + 115 * t)] }
  if (v < 210) { const t = (v - 140) / 70; return [Math.round(68 + 187 * t), Math.round(191 + 35 * t), Math.round(207 - 125 * t)] }
  const t = (v - 210) / 45
  return [255, Math.round(226 + 29 * t), Math.round(82 + 173 * t)]
}

export default function SstvStation() {
  const [settings, setSettings] = useState(loadSettings)
  const [active, setActive] = useState(false); const [starting, setStarting] = useState(false)
  const [level, setLevel] = useState(IDLE_LEVEL)
  const [devices, setDevices] = useState([]); const [capture, setCapture] = useState(null)
  const [current, setCurrent] = useState(null)
  const [gallery, setGallery] = useState([])
  const [error, setError] = useState(''); const [notice, setNotice] = useState('')
  const [fileProgress, setFileProgress] = useState(null); const [testing, setTesting] = useState(false)
  const [recorded, setRecorded] = useState(null) // { samples, sampleRate, duration, label }
  const [rescue, setRescue] = useState(DEFAULT_RESCUE)
  const [redecoding, setRedecoding] = useState(null)
  const [source, setSource] = useState(null); const [sourceName, setSourceName] = useState('')
  const [playing, setPlaying] = useState(null)
  const controller = useRef(null); const mounted = useRef(true); const nextId = useRef(1)
  const rxCanvas = useRef(null); const wfCanvas = useRef(null); const previewCanvas = useRef(null)
  const player = useRef(null); const currentRef = useRef(null)
  const mode = SSTV_MODES[settings.mode] || SSTV_MODES.robot36
  const manualMode = SSTV_MODES[settings.manualMode] || SSTV_MODES.robot36

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; void controller.current?.stop(); player.current?.stop() }
  }, [])
  useEffect(() => { if (previewCanvas.current) renderFrame(previewCanvas.current, source, mode, settings.fit, settings.text) }, [source, mode, settings.fit, settings.text])
  useEffect(() => () => { if (source?.src?.startsWith('blob:')) URL.revokeObjectURL(source.src) }, [source])

  // Live waterfall animation loop (900–2600 Hz) while listening.
  useEffect(() => {
    if (!active) return
    let timer = null
    const draw = () => {
      const wf = wfCanvas.current, spec = controller.current?.readSpectrum(WF_MIN_HZ, WF_MAX_HZ)
      if (wf && spec?.bins?.length) {
        const ctx = wf.getContext('2d', { willReadFrequently: true })
        const W = wf.width, H = wf.height
        ctx.drawImage(wf, 0, 1, W, H - 1, 0, 0, W, H - 1)
        const row = ctx.createImageData(W, 1), d = row.data, bins = spec.bins
        for (let x = 0; x < W; x++) {
          const hz = WF_MIN_HZ + (x / (W - 1)) * (WF_MAX_HZ - WF_MIN_HZ)
          const idx = Math.min(bins.length - 1, Math.max(0, Math.round((hz - spec.minHz) / Math.max(1, spec.maxHz - spec.minHz) * (bins.length - 1))))
          const [r, g, b] = waterfallRgb(bins[idx])
          const i = x * 4; d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255
        }
        ctx.putImageData(row, 0, H - 1)
        for (const m of WF_MARKS) {
          const x = Math.round((m.hz - WF_MIN_HZ) / (WF_MAX_HZ - WF_MIN_HZ) * (W - 1))
          ctx.fillStyle = 'rgba(255, 255, 255, 0.28)'
          ctx.fillRect(x, H - 1, 1, 1)
        }
      }
    }
    timer = setInterval(draw, 80)
    return () => clearInterval(timer)
  }, [active])

  function change(key, value) {
    setSettings(s => {
      const next = { ...s, [key]: value }
      try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(next)) } catch { /* preferences optional */ }
      return next
    })
    if (key === 'blindSync') controller.current?.setBlindSync(value)
    if (key === 'channel') controller.current?.setChannel(value)
  }

  // ---- Receive -------------------------------------------------------------
  function beginImage({ mode: modeId, name, width, height, offsetHz }) {
    const canvas = rxCanvas.current
    if (canvas) { canvas.width = width; canvas.height = height; const ctx = canvas.getContext('2d'); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, width, height) }
    currentRef.current = { mode: modeId, name, width, height, lines: 0, complete: false, offsetHz, snrDb: null, startedAt: Date.now() }
    setCurrent({ ...currentRef.current })
  }
  function drawRows({ y0, y1, rgba }) {
    const canvas = rxCanvas.current, cur = currentRef.current
    if (!canvas || !cur || y1 <= y0) return
    const clamped = rgba instanceof Uint8ClampedArray ? rgba : new Uint8ClampedArray(rgba)
    canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(clamped), cur.width, y1 - y0), 0, y0)
    cur.lines = y1; setCurrent({ ...cur })
  }
  function snapshotLiveAudio(session = controller.current) {
    const rec = session?.getRecordedAudio?.()
    if (rec && rec.samples.length > 0) {
      setRecorded({ samples: rec.samples, sampleRate: rec.sampleRate, duration: rec.samples.length / rec.sampleRate, label: 'Última escucha por micrófono' })
    }
  }
  function finishImage({ complete, snrDb }, origin) {
    const canvas = rxCanvas.current, cur = currentRef.current
    if (!cur) return
    cur.complete = complete; if (Number.isFinite(snrDb)) cur.snrDb = snrDb
    setCurrent({ ...cur }); currentRef.current = null
    if (canvas && cur.lines > 0) addToGallery(canvas.toDataURL('image/png'), cur, origin)
    if (origin === 'micrófono') snapshotLiveAudio()
  }
  function addToGallery(url, info, origin) {
    setGallery(list => [{ id: nextId.current++, url, mode: info.mode || 'sstv', name: info.name, lines: info.lines, height: info.height, complete: info.complete, snrDb: info.snrDb, at: info.startedAt || Date.now(), origin }, ...list].slice(0, MAX_GALLERY))
  }

  async function start() {
    setError(''); setNotice(''); setStarting(true); setCapture(null)
    let session
    const mine = () => mounted.current && controller.current === session
    try {
      session = new BrowserSstvReceiver({ deviceId: settings.deviceId, blindSync: settings.blindSync, channel: settings.channel }, {
        onLevel: v => { if (mine()) setLevel(v) },
        onImageStart: v => { if (mine()) beginImage(v) },
        onRows: v => { if (mine()) drawRows(v) },
        onLost: () => { if (mine()) setNotice('Se ha perdido la sincronía: la imagen queda incompleta. Puedes ajustarla abajo con Re-decodificar.') },
        onImageEnd: v => { if (mine()) finishImage(v, 'micrófono') },
        onUnknownVis: ({ vis }) => { if (mine()) setNotice(`Detectada cabecera VIS con código ${vis} (0x${vis.toString(16).padStart(2, '0')}) no soportado.`) },
        onStarted: v => { if (mine()) setCapture(v) },
        onDeviceMissing: () => { if (mine()) { change('deviceId', ''); setNotice('El micrófono guardado ya no está disponible: se usa la entrada predeterminada.') } },
        onStopped: reason => {
          if (mine()) {
            snapshotLiveAudio(session)
            if (currentRef.current) finishImage({ complete: false }, 'micrófono')
            setActive(false); setStarting(false); setLevel(IDLE_LEVEL); setNotice(reason)
          }
        }
      })
      controller.current = session; await session.start()
      if (!mounted.current || session.closed || controller.current !== session) return
      setActive(true)
      try { setDevices((await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput')) } catch { /* default mic remains usable */ }
    } catch (e) {
      if (mounted.current && (!session || controller.current === session)) {
        setError(e.name === 'NotAllowedError' ? 'Permite el micrófono en el navegador y vuelve a pulsar Escuchar.' : e.name === 'NotFoundError' ? 'No se encuentra un micrófono. Conecta uno o elige otra entrada.' : e.message)
        setActive(false)
      }
    } finally { if (mounted.current && (!session || controller.current === session)) setStarting(false) }
  }

  async function stop() {
    // Keep the session current until it has flushed, so the last rows are drawn.
    const session = controller.current
    await session?.stop()
    if (controller.current !== session) return
    controller.current = null
    snapshotLiveAudio(session)
    if (currentRef.current) finishImage({ complete: false }, 'micrófono')
    setActive(false); setStarting(false); setLevel(IDLE_LEVEL)
  }

  function forceLiveStart() {
    if (!active || !controller.current) return
    controller.current.forceStart(manualMode.id, 0)
    setNotice(`Inicio manual forzado en ${manualMode.name}.`)
  }

  function presentDecodedImages(images, labelPrefix) {
    let shown = 0
    for (const img of images) {
      if (img.lines <= 0) continue
      beginImage(img)
      drawRows({ y0: 0, y1: img.height, rgba: img.rgba })
      currentRef.current.lines = img.lines
      finishImage({ complete: img.complete, snrDb: img.snrDb }, `${labelPrefix} · ${img.time.toFixed(1)} s`)
      shown++
    }
    return shown
  }

  async function decodeFile(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setError(''); setNotice(''); setFileProgress(0)
    try {
      const result = await decodeSstvFile(file, p => { if (mounted.current) setFileProgress(p) })
      if (!mounted.current) return
      setRecorded({ samples: result.samples, sampleRate: result.sampleRate, duration: result.duration, label: file.name })
      setRescue(DEFAULT_RESCUE)
      const shown = presentDecodedImages(result.images, file.name)
      const visNote = result.unknownVis?.length ? ` (VIS no soportado: ${result.unknownVis.join(', ')})` : ''
      setNotice(`${file.name}: ${result.duration.toFixed(1)} s a ${result.sampleRate} Hz${result.channels > 1 ? ' (mejor canal estéreo)' : ''} · ${shown ? `${shown} imagen${shown === 1 ? '' : 'es'} (${result.images.filter(i => i.lines > 0).map(i => `${i.name}${i.complete ? '' : ', incompleta'}`).join('; ')})` : `ninguna imagen detectada automáticamente${visNote}. Prueba a elegir el modo abajo en «Re-decodificar»`}.`)
    } catch (e) { if (mounted.current) setError(e.message) } finally { if (mounted.current) setFileProgress(null) }
  }

  async function runRedecode(params = rescue, prefix = '') {
    if (!recorded?.samples?.length) return
    setError(''); setNotice(''); setRedecoding(0)
    try {
      const res = await redecodeSstvAudioAsync(recorded.samples, recorded.sampleRate, {
        modeId: params.modeId,
        startSec: params.startSec,
        slantPpm: params.slantPpm,
        phaseMs: params.phaseMs,
        offsetHz: params.useManualOffset ? params.offsetHz : null,
        // A measured slant only corrects the nominal period: syncs keep refining the
        // phase. Locking would start from the VIS alone, about 0.5 ms late.
        lockSlant: params.autoSlant ? false : params.lockSlant || params.slantPpm !== 0,
        blindSync: true,
        onProgress: p => { if (mounted.current) setRedecoding(p) }
      })
      if (!mounted.current) return
      const shown = presentDecodedImages(res.images, `rescate (${recorded.label})`)
      setNotice(prefix + (shown ? `Re-decodificación completada: ${shown} imagen${shown === 1 ? '' : 'es'} recuperada${shown === 1 ? '' : 's'}.`
        : 'No se encontró cabecera ni sincronía con esos parámetros: selecciona un Modo concreto en vez de Automático para forzar la decodificación.'))
    } catch (e) { if (mounted.current) setError(e.message) } finally { if (mounted.current) setRedecoding(null) }
  }

  // Measures the real line period over every sync pulse of the recording,
  // fills the slant (and the mode, if it was automatic) and re-decodes.
  async function autoSlant() {
    if (!recorded?.samples?.length) return
    setError(''); setNotice(''); setRedecoding(0)
    await new Promise(resolve => setTimeout(resolve, 30)) // let the button show it is working
    let est = null
    try { est = estimateSstvSlant(recorded.samples, recorded.sampleRate, { modeId: rescue.modeId, startSec: rescue.startSec }) }
    catch (e) { if (mounted.current) { setError(e.message); setRedecoding(null) } return }
    if (!mounted.current) return
    if (!est) {
      setRedecoding(null)
      setNotice('No se ha encontrado un tren de pulsos de sincronía claro para medir la inclinación. Prueba a elegir el modo o a mover «Inicio en el audio» al principio de la imagen.')
      return
    }
    const ppm = Math.round(est.ppm)
    // Keep the chosen mode (Automático still reads the VIS) but start just before
    // the measured picture, so a long microphone buffer does not force-start on silence.
    const startSec = Math.max(rescue.startSec, Math.floor((est.fromSec - 1.6) / 0.2) * 0.2)
    const next = { ...rescue, startSec, slantPpm: ppm, lockSlant: false, autoSlant: true }
    setRescue(next)
    const prefix = `Inclinación medida: ${ppm > 0 ? '+' : ''}${ppm} ppm en ${SSTV_MODES[est.modeId].name}, con ${est.lines} líneas entre ${est.fromSec.toFixed(1)} y ${est.toSec.toFixed(1)} s (dispersión ${est.residualMs.toFixed(2)} ms). `
    await runRedecode(next, prefix)
  }

  function downloadRecordedWav() {
    if (!recorded?.samples?.length) return
    downloadBlob(stampName('sstv-rx', 'wav'), new Blob([encodeWav(recorded.samples, recorded.sampleRate)], { type: 'audio/wav' }))
  }

  function selfTest() {
    setError(''); setNotice(''); setTesting(true)
    setTimeout(() => {
      try {
        const rate = capture?.sampleRate || 48000
        const card = renderFrame(document.createElement('canvas'), null, mode, 'crop', '')
        const t = performance.now()
        const audio = encodeSstv(card, mode.id, { sampleRate: rate })
        const rx = new SstvReceiver(rate)
        let info = null, done = false, snrDb = null
        const take = events => { for (const e of events) { if (e.type === 'start') info = e; if (e.type === 'end') { done = e.complete; snrDb = e.snrDb } } }
        for (let i = 0; i < audio.length; i += 4096) take(rx.push(audio.subarray(i, i + 4096)))
        take(rx.finish())
        if (!info || !done) { setError('La autoprueba no ha recuperado la imagen.'); return }
        beginImage(info); drawRows({ y0: 0, y1: info.height, rgba: rx.image }); finishImage({ complete: true, snrDb }, 'autoprueba')
        setNotice(`Autoprueba correcta: ${(audio.length / rate).toFixed(1)} s de ${mode.name} a ${rate} Hz decodificados en ${((performance.now() - t) / 1000).toFixed(1)} s, error medio de luminancia ${lumaError(rx.image, card.data).toFixed(1)} de 255.`)
      } catch (e) { setError(e.message) } finally { if (mounted.current) setTesting(false) }
    }, 30)
  }

  function saveCurrent() {
    const canvas = rxCanvas.current
    if (!canvas || !current || current.lines <= 0) return
    const prefix = `sstv-${current.mode || 'rx'}`
    if (canvas.toBlob) {
      canvas.toBlob(blob => { if (blob) downloadBlob(stampName(prefix, 'png', current.startedAt), blob) }, 'image/png')
    } else {
      downloadUrl(stampName(prefix, 'png', current.startedAt), canvas.toDataURL('image/png'))
    }
  }

  // ---- Send ----------------------------------------------------------------
  function chooseImage(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setError('')
    const img = new Image()
    img.onload = () => { if (mounted.current) { setSource(img); setSourceName(file.name) } }
    img.onerror = () => { URL.revokeObjectURL(img.src); if (mounted.current) setError('El navegador no puede abrir esa imagen.') }
    img.src = URL.createObjectURL(file)
  }
  function frameData() { return renderFrame(document.createElement('canvas'), source, mode, settings.fit, settings.text) }
  async function send() {
    setError(''); setNotice('')
    try {
      const frame = frameData()
      const wakeTone = settings.wakePreamble ? 0.35 : 0
      const p = playSamples(rate => encodeSstv(frame, mode.id, {
        sampleRate: rate,
        amplitude: settings.txVolume,
        lead: settings.wakePreamble ? 0.15 : 0.2,
        wakeTone
      }), { onProgress: v => { if (mounted.current) setPlaying(v) } })
      player.current = p; setPlaying(0)
      await p.started
      const { stopped } = await p.done
      if (player.current === p) player.current = null
      if (mounted.current) { setPlaying(null); setNotice(stopped ? 'Emisión detenida.' : `Emitido ${mode.name} (${p.duration.toFixed(1)} s).`) }
    } catch (e) { player.current = null; if (mounted.current) { setPlaying(null); setError(e.message) } }
  }
  function stopSending() { player.current?.stop() }
  function downloadWav() {
    const rate = 48000
    const audio = encodeSstv(frameData(), mode.id, { sampleRate: rate, amplitude: settings.txVolume })
    downloadBlob(stampName(`sstv-${mode.id}`, 'wav'), new Blob([encodeWav(audio, rate)], { type: 'audio/wav' }))
  }

  const bar = Math.max(0, Math.min(100, ((level.bandDb > -99 ? level.bandDb : level.db) + 80) / 80 * 100))
  const locked = active || starting
  const rxMode = level.mode ? SSTV_MODES[level.mode] : null
  const state = !active ? (starting ? 'Esperando permiso del micrófono…' : 'Detenido') : STATE_LABELS[level.state] || 'Escuchando'
  const liveSnr = current && !current.complete && currentRef.current && active ? level.snrDb : current?.snrDb
  const dspWarn = capture ? voiceDspWarning(capture.settings) : null
  const rescueModeObj = rescue.modeId !== 'auto' ? SSTV_MODES[rescue.modeId] : (current?.mode ? SSTV_MODES[current.mode] : SSTV_MODES.robot36)
  const maxPhaseMs = Math.round((rescueModeObj?.lineMs || 250) / 2)
  const txDuration = modeDurationSeconds(mode) + (settings.wakePreamble ? 0.37 : 0)

  return <div className="sstv-page">
    <header><p className="sstv-eyebrow">Radioafición · SSTV · Robot · Martin · Scottie · PD120</p><h1>Estación SSTV</h1>
      <p>Recibe y envía imágenes por televisión de barrido lento (SSTV) con el audio del dispositivo: el micrófono o un cable desde el receptor para recibir,
        el altavoz o un cable hacia el transmisor para enviar. Todo el procesado ocurre en tu navegador: ni el audio ni las imágenes salen de tu equipo.</p></header>
    {error && <p className="sstv-alert sstv-error" role="alert">{error}</p>}
    {notice && <p className="sstv-alert" role="status">{notice}</p>}

    <section className="sstv-panel"><h2>Recibir</h2>
      <div className="sstv-settings">
        <div className="sstv-settings">
          <label>Micrófono<select disabled={locked} value={settings.deviceId} onChange={e => change('deviceId', e.target.value)}><option value="">Entrada predeterminada</option>
            {devices.filter(d => d.deviceId !== 'default').map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `Micrófono ${i + 1}`}</option>)}</select></label>
          <label>Canal de entrada<select value={settings.channel} onChange={e => change('channel', e.target.value)}>
            <option value="auto">Automático (evita cancelación TRRS)</option>
            <option value="left">Solo canal izquierdo (L)</option>
            <option value="right">Solo canal derecho (R)</option></select></label>
        </div>
        <div className="sstv-console" aria-label="Estado de la recepción">
          <div><span className={`sstv-dot ${active ? level.state === 'image' ? 'sstv-rx' : 'sstv-on' : ''}`} /><strong aria-live="polite">{state}</strong>
            <p className="sstv-hint">{capture ? `${capture.sampleRate} Hz · ${dspWarn || 'sin procesado de voz del sistema'}` : 'Pulsa Escuchar para abrir el micrófono.'}</p></div>
          <div><div className="sstv-meter"><div style={{ width: `${bar}%` }} className={level.clipping ? 'sstv-clipping' : ''} /></div>
            <p className="sstv-hint">{level.bandDb > -99 ? `Banda SSTV ${level.bandDb.toFixed(0)} dBFS` : level.db > -99 ? `${level.db.toFixed(0)} dBFS` : 'Sin señal'}
              {active && level.freqHz > 800 ? ` · ${level.freqHz.toFixed(0)} Hz` : ''}{level.clipping ? ' · Saturación: baja el volumen.' : ''}</p></div>
        </div>
      </div>

      <div className="sstv-actions">
        {locked ? <button type="button" className="sstv-stop" onClick={stop}><i className="bi bi-stop-circle" /> Detener</button>
          : <button type="button" className="sstv-primary" onClick={start}><i className="bi bi-mic" /> Escuchar</button>}
        <div className="sstv-inline">
          <select aria-label="Modo para inicio manual" value={manualMode.id} onChange={e => change('manualMode', e.target.value)}>
            {MODE_LIST.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
          <button type="button" disabled={!active} onClick={forceLiveStart} title="Inicia la recepción inmediatamente si te perdiste la cabecera VIS"><i className="bi bi-play-fill" /> Forzar inicio</button>
        </div>
        <label className="sstv-file"><i className="bi bi-file-earmark-music" /> {fileProgress === null ? 'Decodificar grabación…' : `Decodificando ${(fileProgress * 100).toFixed(0)} %`}
          <input type="file" accept="audio/*,.wav,.ogg,.opus,.m4a,.mp3,.webm,.aac" disabled={fileProgress !== null} onChange={decodeFile} /></label>
        <button type="button" disabled={testing} onClick={selfTest}><i className="bi bi-check2-circle" /> {testing ? 'Probando…' : 'Autoprueba'}</button>
        <button type="button" disabled={!current || current.lines <= 0} onClick={saveCurrent}><i className="bi bi-download" /> Guardar PNG</button>
        <label className="sstv-check" title="Detecta el tren periódico de pulsos de 1200 Hz si la transmisión ya había empezado">
          <input type="checkbox" checked={settings.blindSync} onChange={e => change('blindSync', e.target.checked)} />
          Enganche automático sin VIS
        </label>
      </div>

      <div className="sstv-waterfall-wrap">
        <div className="sstv-waterfall-head">
          <span>Cascada espectral en banda SSTV ({WF_MIN_HZ}–{WF_MAX_HZ} Hz)</span>
          <span>Guías: 1200 Hz sync · 1500–2300 Hz vídeo</span>
        </div>
        <canvas ref={wfCanvas} className="sstv-waterfall" width={512} height={78} aria-label="Cascada espectral SSTV" />
        <div className="sstv-waterfall-axis" aria-hidden="true">
          {WF_MARKS.map(m => <span key={m.hz} style={{ left: `${(m.hz - WF_MIN_HZ) / (WF_MAX_HZ - WF_MIN_HZ) * 100}%` }}>{m.label}</span>)}
        </div>
      </div>

      <div className="sstv-receive">
        <canvas ref={rxCanvas} className="sstv-canvas" width={320} height={240} aria-label="Imagen recibida" />
        <dl className="sstv-facts">
          <div><dt>Modo</dt><dd>{current?.name || rxMode?.name || '—'}</dd></div>
          <div><dt>Línea</dt><dd>{current ? `${current.lines} / ${current.height}` : active && level.state === 'image' && rxMode ? `${level.line} / ${rxMode.height}` : '—'}</dd></div>
          <div><dt>Desintonía</dt><dd>{current && Number.isFinite(current.offsetHz) ? `${current.offsetHz > 0 ? '+' : ''}${current.offsetHz.toFixed(0)} Hz` : '—'}</dd></div>
          <div><dt>Estado</dt><dd>{current ? current.complete ? 'Completa' : currentRef.current ? 'En curso' : 'Incompleta' : '—'}</dd></div>
          <div><dt>Señal/ruido</dt><dd title="Relación señal/ruido estimada por el receptor en una banda de 3 kHz">{snrText(liveSnr)}</dd></div>
        </dl>
      </div>

      {recorded && <div className="sstv-rescue">
        <div className="sstv-rescue-head">
          <h3>Rescatar / Re-decodificar audio ({recorded.label} · {recorded.duration.toFixed(1)} s)</h3>
          <div className="sstv-inline">
            <button type="button" onClick={() => setRescue(DEFAULT_RESCUE)}>Restablecer ajustes</button>
            <button type="button" onClick={downloadRecordedWav}><i className="bi bi-file-earmark-arrow-down" /> Descargar WAV recibido</button>
          </div>
        </div>
        <div className="sstv-settings-3">
          <label>Modo de rescate
            <select value={rescue.modeId} onChange={e => setRescue(r => ({ ...r, modeId: e.target.value }))}>
              <option value="auto">Automático (VIS o sincronía)</option>
              {MODE_LIST.map(m => <option key={m.id} value={m.id}>{m.name} ({m.width}×{m.height})</option>)}
            </select>
          </label>
          <label><span className="sstv-label-row"><span>Inicio en el audio</span><span className="sstv-val">{rescue.startSec.toFixed(1)} s</span></span>
            <input type="range" min={0} max={Math.max(0, Number((recorded.duration - 1).toFixed(1)))} step={0.2} value={Math.min(rescue.startSec, Math.max(0, recorded.duration - 1))}
              onChange={e => setRescue(r => ({ ...r, startSec: Number(e.target.value) }))} />
          </label>
          <label><span className="sstv-label-row"><span>Inclinación (slant)</span><span className="sstv-val">{rescue.slantPpm > 0 ? '+' : ''}{rescue.slantPpm} ppm</span></span>
            <input type="range" min={-3000} max={3000} step={10} value={rescue.slantPpm}
              onChange={e => setRescue(r => ({ ...r, slantPpm: Number(e.target.value), autoSlant: false }))} />
          </label>
          <label><span className="sstv-label-row"><span>Fase horizontal</span><span className="sstv-val">{rescue.phaseMs > 0 ? '+' : ''}{rescue.phaseMs.toFixed(1)} ms</span></span>
            <input type="range" min={-maxPhaseMs} max={maxPhaseMs} step={0.5} value={Math.max(-maxPhaseMs, Math.min(maxPhaseMs, rescue.phaseMs))}
              onChange={e => setRescue(r => ({ ...r, phaseMs: Number(e.target.value) }))} />
          </label>
          <label><span className="sstv-label-row"><span>Desintonía manual</span><span className="sstv-val">{rescue.useManualOffset ? `${rescue.offsetHz > 0 ? '+' : ''}${rescue.offsetHz} Hz` : 'Auto'}</span></span>
            <input type="range" min={-250} max={250} step={5} disabled={!rescue.useManualOffset} value={rescue.offsetHz}
              onChange={e => setRescue(r => ({ ...r, offsetHz: Number(e.target.value) }))} />
          </label>
          <div className="sstv-actions" style={{ marginTop: '.2rem' }}>
            <label className="sstv-check"><input type="checkbox" checked={rescue.useManualOffset} onChange={e => setRescue(r => ({ ...r, useManualOffset: e.target.checked }))} /> Fijar desintonía</label>
            <button type="button" disabled={redecoding !== null} onClick={autoSlant} title="Mide el periodo real de línea con todos los pulsos de sincronía de la grabación y re-decodifica con esa inclinación">
              <i className="bi bi-magic" /> Inclinación automática
            </button>
            <button type="button" className="sstv-primary" disabled={redecoding !== null} onClick={() => runRedecode()}>
              <i className="bi bi-arrow-repeat" /> {redecoding === null ? 'Re-decodificar' : `Procesando ${(redecoding * 100).toFixed(0)} %`}
            </button>
          </div>
        </div>
      </div>}

      <p className="sstv-hint">Modos reconocidos automáticamente: Robot 36/72, Martin M1/M2, Scottie S1/S2 y PD 120 (ISS). Si entras con la imagen ya empezada, «Enganche automático sin VIS» o
        «Forzar inicio» enganchan por los pulsos de sincronía de 1200 Hz, y al terminar puedes enderezar la inclinación o centrar la fase con el bloque de rescate.</p>
      <details className="sstv-tips"><summary>Consejos para recibir de móvil a móvil o desde emisora</summary>
        <ul>
          <li>Volumen del dispositivo que emite al 65-80 %: al máximo los micro-altavoces saturan y meten armónicos en la banda de vídeo.</li>
          <li>Altavoz y micrófono a 15-30 cm enfrentados, sin fundas ni dedos tapándolos.</li>
          <li>En iOS desactiva «Aislamiento de voz» en el Centro de Control; en Android desactiva mejoras tipo Dolby / «Sonido claro» si notas que la cascada se apaga tras 1-2 segundos.</li>
          <li>Mira la cascada: debes ver el tono de 1900 Hz al inicio y pulsos regulares en 1200 Hz junto a energía entre 1500 y 2300 Hz.</li>
        </ul>
      </details>
    </section>

    <section className="sstv-panel"><div className="sstv-head"><h2>Recibidas</h2>
      <button type="button" disabled={!gallery.length} onClick={() => setGallery([])}>Vaciar</button></div>
      {gallery.length === 0 ? <p className="sstv-empty">Las imágenes aparecerán aquí al terminar de recibirse. Se pierden al cerrar la página: guarda las que quieras conservar.</p>
        : <div className="sstv-gallery">{gallery.map(g => <figure key={g.id}>
          <img src={g.url} alt={`${g.name} recibida`} />
          <figcaption><strong>{g.name}</strong>{!g.complete && <span className="sstv-badge">incompleta {g.lines}/{g.height}</span>}
            <small>{new Date(g.at).toLocaleTimeString('es-ES')} · {g.origin}{Number.isFinite(g.snrDb) ? ` · S/R ${snrText(g.snrDb)}` : ''}</small>
            <button type="button" onClick={() => downloadUrl(stampName(`sstv-${g.mode}`, 'png', g.at), g.url)}><i className="bi bi-download" /> PNG</button></figcaption>
        </figure>)}</div>}
    </section>

    <section className="sstv-panel"><h2>Enviar</h2>
      <p className="sstv-alert sstv-warning">Esta página solo genera audio: no controla el PTT de la emisora. Para emitir por radio necesitas licencia de radioaficionado,
        una frecuencia y modo permitidos para tu clase, y transmitir tu indicativo.</p>
      <div className="sstv-send">
        <div className="sstv-settings">
          <label>Imagen<span className="sstv-file sstv-pick"><i className="bi bi-image" /> {sourceName || 'Elegir imagen… (sin imagen se envía la carta de ajuste)'}
            <input type="file" accept="image/*" disabled={playing !== null} onChange={chooseImage} /></span></label>
          <label>Modo<select disabled={playing !== null} value={mode.id} onChange={e => change('mode', e.target.value)}>
            {MODE_LIST.map(m => <option key={m.id} value={m.id}>{m.name} · {m.width}×{m.height} · {modeDurationSeconds(m).toFixed(0)} s</option>)}</select></label>
          <label>Ajuste<select disabled={playing !== null} value={settings.fit} onChange={e => change('fit', e.target.value)}>
            <option value="crop">Recortar para llenar el cuadro</option><option value="bars">Imagen entera con barras negras</option></select></label>
          <label>Texto o indicativo (opcional)<input maxLength={24} placeholder="EA0XXX" value={settings.text} disabled={playing !== null} onChange={e => change('text', e.target.value)} />
            <small>Se superpone arriba a la izquierda con fondo contrastado.</small></label>
          <label><span className="sstv-label-row"><span>Nivel de salida de audio</span><span className="sstv-val">{Math.round(settings.txVolume * 100)} %</span></span>
            <input type="range" min={0.1} max={0.95} step={0.05} disabled={playing !== null} value={settings.txVolume} onChange={e => change('txVolume', Number(e.target.value))} /></label>
          <label className="sstv-check"><input type="checkbox" disabled={playing !== null} checked={settings.wakePreamble} onChange={e => change('wakePreamble', e.target.checked)} />
            Preámbulo de despertar (0,35 s) para altavoces Bluetooth / VOX</label>
        </div>
        <div className="sstv-preview"><canvas ref={previewCanvas} className="sstv-canvas" width={mode.width} height={mode.height} aria-label="Vista previa de la imagen a enviar" />
          <small>{mode.width}×{mode.height} · {txDuration.toFixed(1)} s de audio</small></div>
      </div>
      <div className="sstv-actions">
        {playing !== null ? <button type="button" className="sstv-stop" onClick={stopSending}><i className="bi bi-stop-circle" /> Parar</button>
          : <button type="button" className="sstv-primary" onClick={send}><i className="bi bi-volume-up" /> Emitir por el altavoz</button>}
        <button type="button" disabled={playing !== null} onClick={downloadWav}><i className="bi bi-file-earmark-arrow-down" /> Descargar WAV</button>
        {playing !== null && <div className="sstv-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(playing * 100)}>
          <div style={{ width: `${playing * 100}%` }} /><span>{(playing * txDuration).toFixed(0)} / {txDuration.toFixed(0)} s</span></div>}
      </div>
      <p className="sstv-hint">El preámbulo de despertar abre amplificadores Bluetooth, altavoces móviles en ahorro de energía y el VOX de la emisora antes de que empiece la cabecera VIS.</p>
    </section>
  </div>
}
