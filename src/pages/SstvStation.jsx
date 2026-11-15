import { useEffect, useRef, useState } from 'react'
import { BrowserSstvReceiver, decodeSstvFile, outputSampleRate, playSamples } from '../utils/sstvBrowser'
import { HEADER_SECONDS, SSTV_MODES, SstvReceiver, encodeSstv, encodeWav } from '../utils/sstvModem'
import '../styles/sstv.css'

const SETTINGS_KEY = 'sstv_station_settings_v1'
const MAX_GALLERY = 24
const IDLE_LEVEL = { db: -100, clipping: false, state: 'idle', line: 0, mode: null, snrDb: null }
const MODE_LIST = Object.values(SSTV_MODES)
const seconds = mode => HEADER_SECONDS + mode.height * mode.lineMs / 1000
const STATE_LABELS = { idle: 'Esperando cabecera VIS', vis: 'Leyendo cabecera VIS', image: 'Recibiendo imagen' }
// Signal-to-noise ratio estimated by the receiver (dB in a 3 kHz band). It is
// within about 1 dB below 10 dB, reads low above (13–14 dB for a true 15 dB)
// and saturates near 18–22 dB on a clean signal.
function snrText(db) {
  if (!Number.isFinite(db)) return '—'
  const label = db >= 14 ? 'buena' : db >= 8 ? 'aceptable' : db >= 3 ? 'con ruido' : 'muy débil'
  return `${db >= 18 ? '≥ 18' : db.toFixed(0)} dB · ${label}`
}

function loadSettings() {
  const base = { deviceId: '', mode: 'robot36', fit: 'crop', text: '' }
  try { return { ...base, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') } } catch { return base }
}
function stampName(prefix, ext) { return `${prefix}-${new Date().toISOString().slice(0, 19).replace(/:/g, '')}.${ext}` }
function downloadBlob(name, blob) {
  const url = URL.createObjectURL(blob); const a = document.createElement('a')
  a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
}
function downloadUrl(name, url) { const a = document.createElement('a'); a.href = url; a.download = name; a.click() }

// Built-in test card: colour bars, grey ramp and a disc, so the page can send
// and self-test without any image of the user's.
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

// Draws the source into the mode's frame: 'crop' fills it and cuts the excess,
// 'bars' fits it whole with black bars. Optional text goes on top.
function renderFrame(canvas, source, mode, fit, text) {
  canvas.width = mode.width; canvas.height = mode.height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, mode.width, mode.height)
  if (source) {
    const sw = source.naturalWidth || source.width, sh = source.naturalHeight || source.height
    const scale = (fit === 'crop' ? Math.max : Math.min)(mode.width / sw, mode.height / sh)
    const dw = sw * scale, dh = sh * scale
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(source, (mode.width - dw) / 2, (mode.height - dh) / 2, dw, dh)
  } else drawTestCard(ctx, mode.width, mode.height)
  const label = text.trim()
  if (label) {
    const size = Math.round(mode.height / 9)
    ctx.font = `bold ${size}px sans-serif`; ctx.textBaseline = 'top'; ctx.lineJoin = 'round'
    ctx.lineWidth = Math.max(3, size / 6); ctx.strokeStyle = '#000'; ctx.fillStyle = '#fff'
    ctx.strokeText(label, 8, 8, mode.width - 16); ctx.fillText(label, 8, 8, mode.width - 16)
  }
  return ctx.getImageData(0, 0, mode.width, mode.height)
}

function lumaError(a, b) {
  let e = 0
  for (let i = 0; i < a.length; i += 4) e += Math.abs((0.299 * a[i] + 0.587 * a[i + 1] + 0.114 * a[i + 2]) - (0.299 * b[i] + 0.587 * b[i + 1] + 0.114 * b[i + 2]))
  return e / (a.length / 4)
}

export default function SstvStation() {
  const [settings, setSettings] = useState(loadSettings)
  const [active, setActive] = useState(false); const [starting, setStarting] = useState(false)
  const [level, setLevel] = useState(IDLE_LEVEL)
  const [devices, setDevices] = useState([]); const [capture, setCapture] = useState(null)
  const [current, setCurrent] = useState(null) // { name, width, height, lines, complete, offsetHz }
  const [gallery, setGallery] = useState([])
  const [error, setError] = useState(''); const [notice, setNotice] = useState('')
  const [fileProgress, setFileProgress] = useState(null); const [testing, setTesting] = useState(false)
  const [source, setSource] = useState(null); const [sourceName, setSourceName] = useState('')
  const [playing, setPlaying] = useState(null) // progress 0..1 while sending
  const controller = useRef(null); const mounted = useRef(true); const nextId = useRef(1)
  const rxCanvas = useRef(null); const previewCanvas = useRef(null); const player = useRef(null); const currentRef = useRef(null)
  const mode = SSTV_MODES[settings.mode] || SSTV_MODES.robot36

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; void controller.current?.stop(); player.current?.stop() }
  }, [])
  useEffect(() => { if (previewCanvas.current) renderFrame(previewCanvas.current, source, mode, settings.fit, settings.text) }, [source, mode, settings.fit, settings.text])
  useEffect(() => () => { if (source?.src?.startsWith('blob:')) URL.revokeObjectURL(source.src) }, [source])

  function change(key, value) {
    setSettings(s => { const next = { ...s, [key]: value }; try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(next)) } catch { /* preferences optional */ } return next })
  }

  // ---- Receive -------------------------------------------------------------
  function beginImage({ name, width, height, offsetHz }) {
    const canvas = rxCanvas.current
    if (canvas) { canvas.width = width; canvas.height = height; const ctx = canvas.getContext('2d'); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, width, height) }
    currentRef.current = { name, width, height, lines: 0, complete: false, offsetHz, snrDb: null, startedAt: Date.now() }
    setCurrent({ ...currentRef.current })
  }
  function drawRows({ y0, y1, rgba }) {
    const canvas = rxCanvas.current, cur = currentRef.current
    if (!canvas || !cur) return
    canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(rgba), cur.width, y1 - y0), 0, y0)
    cur.lines = y1; setCurrent({ ...cur })
  }
  function finishImage({ complete, snrDb }, origin) {
    const canvas = rxCanvas.current, cur = currentRef.current
    if (!cur) return
    cur.complete = complete; if (Number.isFinite(snrDb)) cur.snrDb = snrDb
    setCurrent({ ...cur }); currentRef.current = null
    if (canvas && cur.lines > 0) addToGallery(canvas.toDataURL('image/png'), cur, origin)
  }
  function addToGallery(url, info, origin) {
    setGallery(list => [{ id: nextId.current++, url, name: info.name, lines: info.lines, height: info.height, complete: info.complete, snrDb: info.snrDb, at: Date.now(), origin }, ...list].slice(0, MAX_GALLERY))
  }

  async function start() {
    setError(''); setNotice(''); setStarting(true); setCapture(null)
    let session
    const mine = () => mounted.current && controller.current === session
    try {
      session = new BrowserSstvReceiver({ deviceId: settings.deviceId }, {
        onLevel: v => { if (mine()) setLevel(v) },
        onImageStart: v => { if (mine()) beginImage(v) },
        onRows: v => { if (mine()) drawRows(v) },
        onLost: () => { if (mine()) setNotice('Se ha perdido la sincronía: la imagen queda incompleta.') },
        onImageEnd: v => { if (mine()) finishImage(v, 'micrófono') },
        onStarted: v => { if (mine()) setCapture(v) },
        onStopped: reason => { if (mine()) { setActive(false); setStarting(false); setNotice(reason) } }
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
    await controller.current?.stop(); controller.current = null
    if (currentRef.current) finishImage({ complete: false }, 'micrófono')
    setActive(false); setStarting(false); setLevel(IDLE_LEVEL)
  }

  async function decodeFile(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setError(''); setNotice(''); setFileProgress(0)
    try {
      const result = await decodeSstvFile(file, p => { if (mounted.current) setFileProgress(p) })
      if (!mounted.current) return
      for (const img of result.images) {
        beginImage(img)
        drawRows({ y0: 0, y1: img.height, rgba: img.rgba })
        currentRef.current.lines = img.lines
        finishImage({ complete: img.complete, snrDb: img.snrDb }, `${file.name} · ${img.time.toFixed(1)} s`)
      }
      const n = result.images.length
      setNotice(`${file.name}: ${result.duration.toFixed(1)} s a ${result.sampleRate} Hz${result.channels > 1 ? ' (canal izquierdo)' : ''} · ${n ? `${n} imagen${n === 1 ? '' : 'es'} (${result.images.map(i => `${i.name}${i.complete ? '' : ', incompleta'}`).join('; ')})` : 'ninguna cabecera SSTV reconocida'}.`)
    } catch (e) { if (mounted.current) setError(e.message) } finally { if (mounted.current) setFileProgress(null) }
  }

  // Encodes the built-in test card, decodes it in memory and compares: proves
  // the modem in this browser without microphone or speaker.
  function selfTest() {
    setError(''); setNotice(''); setTesting(true)
    setTimeout(() => {
      try {
        const rate = capture?.sampleRate || 48000
        const card = renderFrame(document.createElement('canvas'), null, mode, 'crop', '')
        const t = performance.now()
        const audio = encodeSstv(card, mode.id, { sampleRate: rate })
        const rx = new SstvReceiver(rate)
        let info = null, done = false
        let snrDb = null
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
    if (rxCanvas.current) downloadUrl(stampName('sstv', 'png'), rxCanvas.current.toDataURL('image/png'))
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
      const rate = outputSampleRate()
      const audio = encodeSstv(frameData(), mode.id, { sampleRate: rate, amplitude: 0.6 })
      const p = playSamples(audio, { onProgress: v => { if (mounted.current) setPlaying(v) } })
      player.current = p; setPlaying(0)
      await p.started
      const { stopped } = await p.done
      if (player.current === p) player.current = null
      if (mounted.current) { setPlaying(null); setNotice(stopped ? 'Emisión detenida.' : `Emitido ${mode.name} (${(audio.length / rate).toFixed(1)} s).`) }
    } catch (e) { player.current = null; if (mounted.current) { setPlaying(null); setError(e.message) } }
  }
  function stopSending() { player.current?.stop() }
  function downloadWav() {
    const rate = 48000
    const audio = encodeSstv(frameData(), mode.id, { sampleRate: rate, amplitude: 0.6 })
    downloadBlob(stampName(`sstv-${mode.id}`, 'wav'), new Blob([encodeWav(audio, rate)], { type: 'audio/wav' }))
  }

  const bar = Math.max(0, Math.min(100, (level.db + 80) / 80 * 100))
  const locked = active || starting
  const rxMode = level.mode ? SSTV_MODES[level.mode] : null
  const state = !active ? (starting ? 'Esperando permiso del micrófono…' : 'Detenido') : STATE_LABELS[level.state] || 'Escuchando'
  const liveSnr = current && !current.complete && currentRef.current && active ? level.snrDb : current?.snrDb

  return <div className="sstv-page">
    <header><p className="sstv-eyebrow">Radioafición · SSTV · Robot 36 y Martin M1</p><h1>Estación SSTV</h1>
      <p>Recibe y envía imágenes por televisión de barrido lento (SSTV) con el audio del dispositivo: el micrófono o un cable desde el receptor para recibir,
        el altavoz o un cable hacia el transmisor para enviar. Todo el procesado ocurre en tu navegador: las imágenes no se suben a ningún sitio.</p></header>
    {error && <p className="sstv-alert sstv-error" role="alert">{error}</p>}
    {notice && <p className="sstv-alert" role="status">{notice}</p>}

    <section className="sstv-panel"><h2>Recibir</h2>
      <div className="sstv-settings">
        <label>Micrófono<select disabled={locked} value={settings.deviceId} onChange={e => change('deviceId', e.target.value)}><option value="">Entrada predeterminada</option>
          {devices.filter(d => d.deviceId !== 'default').map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `Micrófono ${i + 1}`}</option>)}</select></label>
        <div className="sstv-console" aria-label="Estado de la recepción">
          <div><span className={`sstv-dot ${active ? level.state === 'image' ? 'sstv-rx' : 'sstv-on' : ''}`} /><strong aria-live="polite">{state}</strong>
            <p className="sstv-hint">{capture ? `${capture.sampleRate} Hz · ${capture.settings?.echoCancellation ? 'cancelación de eco ACTIVA (puede impedir la decodificación)' : 'sin procesado de voz'}` : 'Pulsa Escuchar para abrir el micrófono.'}</p></div>
          <div><div className="sstv-meter"><div style={{ width: `${bar}%` }} className={level.clipping ? 'sstv-clipping' : ''} /></div>
            <p className="sstv-hint">{level.db > -99 ? `${level.db.toFixed(0)} dBFS` : 'Sin señal'}{level.clipping ? ' · Saturación: baja el volumen.' : ''}</p></div>
        </div>
      </div>
      <div className="sstv-actions">
        {locked ? <button type="button" className="sstv-stop" onClick={stop}><i className="bi bi-stop-circle" /> Detener</button>
          : <button type="button" className="sstv-primary" onClick={start}><i className="bi bi-mic" /> Escuchar</button>}
        <button type="button" disabled={testing} onClick={selfTest}><i className="bi bi-check2-circle" /> {testing ? 'Probando…' : 'Autoprueba'}</button>
        <label className="sstv-file"><i className="bi bi-file-earmark-music" /> {fileProgress === null ? 'Decodificar grabación…' : `Decodificando ${(fileProgress * 100).toFixed(0)} %`}
          <input type="file" accept="audio/*,.wav" disabled={fileProgress !== null} onChange={decodeFile} /></label>
        <button type="button" disabled={!current} onClick={saveCurrent}><i className="bi bi-download" /> Guardar PNG</button>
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
      <p className="sstv-hint">Modos reconocidos por su cabecera VIS: Robot 36 Color (36 s) y Martin M1 (1 min 55 s). Con un cable, ajusta el volumen del receptor para que el medidor quede
        entre −30 y −10 dBFS sin saturar. La desintonía de hasta ±150 Hz se mide en la cabecera y se corrige; la inclinación por error de reloj se corrige siguiendo los pulsos de sincronía.
        Con señal débil el receptor promedia cada píxel con sus vecinos: la imagen sale menos nítida pero con menos ruido de color.</p>
      <details className="sstv-tips"><summary>Consejos para recibir de móvil a móvil por el aire</summary>
        <ul>
          <li>Volumen del móvil que emite al 70-80 %: más alto distorsiona el altavoz.</li>
          <li>Altavoz y micrófono a 20-30 cm, de frente.</li>
          <li>Habitación en silencio: voces, ventiladores y la tele se cuelan como ruido de color.</li>
          <li>Sin funda ni dedos tapando el altavoz o el micrófono.</li>
          <li>Desactiva en el móvil que emite las mejoras de audio (ecualizador, «sonido envolvente», Dolby y similares).</li>
          <li>Mira «Señal/ruido»: desde unos 14 dB la imagen sale bastante limpia; por debajo de 8 dB, acerca los móviles o reduce el ruido.</li>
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
            <button type="button" onClick={() => downloadUrl(stampName('sstv', 'png'), g.url)}><i className="bi bi-download" /> PNG</button></figcaption>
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
            {MODE_LIST.map(m => <option key={m.id} value={m.id}>{m.name} · {m.width}×{m.height} · {seconds(m).toFixed(0)} s</option>)}</select></label>
          <label>Ajuste<select disabled={playing !== null} value={settings.fit} onChange={e => change('fit', e.target.value)}>
            <option value="crop">Recortar para llenar el cuadro</option><option value="bars">Imagen entera con barras negras</option></select></label>
          <label>Texto o indicativo (opcional)<input maxLength={24} placeholder="EA0XXX" value={settings.text} disabled={playing !== null} onChange={e => change('text', e.target.value)} />
            <small>Se superpone arriba a la izquierda. Solo se guarda en este navegador.</small></label>
        </div>
        <div className="sstv-preview"><canvas ref={previewCanvas} className="sstv-canvas" width={mode.width} height={mode.height} aria-label="Vista previa de la imagen a enviar" />
          <small>{mode.width}×{mode.height} · {seconds(mode).toFixed(1)} s de audio</small></div>
      </div>
      <div className="sstv-actions">
        {playing !== null ? <button type="button" className="sstv-stop" onClick={stopSending}><i className="bi bi-stop-circle" /> Parar</button>
          : <button type="button" className="sstv-primary" onClick={send}><i className="bi bi-volume-up" /> Emitir por el altavoz</button>}
        <button type="button" disabled={playing !== null} onClick={downloadWav}><i className="bi bi-file-earmark-arrow-down" /> Descargar WAV</button>
        {playing !== null && <div className="sstv-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(playing * 100)}>
          <div style={{ width: `${playing * 100}%` }} /><span>{(playing * seconds(mode)).toFixed(0)} / {seconds(mode).toFixed(0)} s</span></div>}
      </div>
      <p className="sstv-hint">Con altavoz y micrófono, acerca los dispositivos en una habitación tranquila; el eco y el ruido degradan la imagen. Por cable, el nivel de salida debe ser
        el justo para que la emisora no sature. El WAV (48 kHz, 16 bits) sirve para emitir desde otro programa o para probar el receptor con «Decodificar grabación».</p>
    </section>
  </div>
}
