import { useEffect, useMemo, useRef, useState } from 'react'
import { LiveCwReceiver, decodeClip, readAudioFile } from '../utils/cwBrowser'
import { HEARD_MAX_SECONDS } from '../utils/cwHeardAudio'
import { CW_MAX_WPM, CW_MIN_WPM, SNR_REF_HZ, UNKNOWN_CHAR, charsToText, glyph, settleSpaces } from '../utils/cwDecoder'
import { VIEW_MAX_HZ, VIEW_MIN_HZ } from '../utils/cwDecodeSession'
import { cwDuration, synthCw } from '../utils/cwSignal'
import { encodeWav } from '../utils/sstvModem'
import { microphoneError } from '../utils/micCapture'
import { prettyMorse } from '../utils/morse'
import { readJson, writeValue } from '../utils/localSettings'
import '../styles/cw-decoder.css'

const SETTINGS_KEY = 'cw_decoder_settings_v1'
const MAX_CHARS = 12000
const DOUBT = 0.4
const SCOPE_SECONDS = 6
const WF_ROWS = 160
const MARKS = [300, 600, 900, 1200, 1500, 1800]
const SENSITIVITY = { baja: 0.6, normal: 1, alta: 1.6 }
const DEFAULTS = {
  deviceId: '', autoTone: true, tone: 650, autoWpm: true, wpm: 20, blanker: false, sensitivity: 'normal', prosigns: false,
  monitor: false, width: 300, volume: 0.5,
}
const TEST_DEFAULTS = {
  text: 'CQ CQ DE EA0XXX EA0XXX PSE K', wpm: 20, tone: 700, snrDb: 6, jitter: 0, qsbDb: 0, qrm: false, impulses: false,
}

const num = (v, lo, hi, fallback) => Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback

function loadSettings() {
  const s = { ...DEFAULTS, ...readJson(SETTINGS_KEY, {}) }
  return {
    ...s, tone: num(s.tone, 200, 1800, 650), wpm: num(s.wpm, CW_MIN_WPM, CW_MAX_WPM, 20), width: num(s.width, 100, 600, 300), volume: num(s.volume, 0, 1, 0.5),
    sensitivity: s.sensitivity in SENSITIVITY ? s.sensitivity : 'normal',
    monitor: false, // la escucha nunca se abre sola: con altavoz se acopla
  }
}

const decoderOptions = s => ({
  tone: s.autoTone ? null : s.tone, wpm: s.autoWpm ? null : s.wpm, blanker: s.blanker, sensitivity: SENSITIVITY[s.sensitivity],
})

function waterfallRgb(v) {
  if (v < 90) return [10 + v * 0.15, 16 + v * 0.4, 30 + v * 0.9]
  if (v < 180) { const t = (v - 90) / 90; return [24 + 60 * t, 52 + 150 * t, 111 + 100 * t] }
  const t = (v - 180) / 75
  return [84 + 171 * t, 202 + 40 * t, 211 - 60 * t]
}

function download(name, data, type) {
  const url = URL.createObjectURL(new Blob([data], { type })), a = document.createElement('a')
  a.href = url; a.download = name; a.click()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}
const clock = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
const stamp = () => new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true } catch {
    const area = document.createElement('textarea')
    area.value = text; area.readOnly = true; area.style.position = 'fixed'; area.style.opacity = '0'
    document.body.append(area); area.select(); area.setSelectionRange(0, text.length)
    const ok = document.execCommand('copy')
    area.remove()
    return ok
  }
}

// Agrupa letras seguidas del mismo tipo para no crear un elemento por letra.
function toRuns(chars, prosigns) {
  const runs = []
  chars.forEach((c, i) => {
    const text = glyph(c, prosigns), kind = c.conf < DOUBT || c.ch === UNKNOWN_CHAR ? 'doubt' : text.length > 1 ? 'prosign' : 'plain'
    const last = runs[runs.length - 1], lead = c.space && i > 0 ? ' ' : ''
    if (kind === 'plain' && last?.kind === 'plain') last.text += lead + text
    else {
      if (lead) { if (last?.kind === 'plain') last.text += ' '; else runs.push({ kind: 'plain', text: ' ' }) }
      runs.push({ kind, text, pattern: c.pattern })
    }
  })
  return runs
}

// Aplica cada valor válido mientras se escribe (o con las flechas) y, al salir,
// vuelve al tono vigente si lo escrito no vale.
function ToneInput({ value, disabled, onChange }) {
  const [draft, setDraft] = useState(String(value))
  useEffect(() => setDraft(String(value)), [value])
  return <input type="number" inputMode="numeric" min={200} max={1800} step={10} disabled={disabled} value={draft}
    onChange={e => {
      setDraft(e.target.value)
      const hz = Math.round(Number(e.target.value))
      if (e.target.value && hz >= 200 && hz <= 1800) onChange(hz)
    }}
    onBlur={() => setDraft(String(value))} />
}

export default function CwDecoderPage() {
  const [settings, setSettings] = useState(loadSettings)
  const [test, setTest] = useState(TEST_DEFAULTS)
  const [mode, setMode] = useState('idle')      // idle | loading | starting | mic | play | file
  const [chars, setChars] = useState([]); const [tail, setTail] = useState([])
  const [status, setStatus] = useState(null); const [level, setLevel] = useState(null)
  const [clip, setClip] = useState(null)        // { samples, sampleRate, label }
  const [progress, setProgress] = useState(0)
  const [heardSeconds, setHeardSeconds] = useState(0)
  const [devices, setDevices] = useState([]); const [capture, setCapture] = useState(null)
  const [error, setError] = useState(''); const [notice, setNotice] = useState('')
  const live = useRef(null); const job = useRef(null); const mounted = useRef(true)
  const settingsRef = useRef(settings)
  const waterfall = useRef(null); const scope = useRef(null); const points = useRef([]); const textBox = useRef(null); const joinNext = useRef(false); const loading = useRef(null)
  const running = mode !== 'idle'
  const listening = mode === 'mic' || mode === 'play'
  const shown = useMemo(() => settleSpaces(chars), [chars])
  const runs = useMemo(() => toRuns(shown, settings.prosigns), [shown, settings.prosigns])
  const text = useMemo(() => charsToText(shown, { prosigns: settings.prosigns }), [shown, settings.prosigns])
  const tailText = (tail.length && tail[0].space && chars.length ? ' ' : '') + charsToText(tail, settings)
  const tone = status?.tone ?? (settings.autoTone ? null : settings.tone)

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; void live.current?.stop(); job.current?.cancel() }
  }, [])
  useEffect(() => { const el = textBox.current; if (el) el.scrollTop = el.scrollHeight }, [chars, tail])
  useEffect(() => { if (tone) live.current?.setMonitor({ tone }) }, [tone])

  // ── Ajustes ───────────────────────────────────────────────────────────────
  function change(changes) {
    const previous = settingsRef.current, next = { ...previous, ...changes }
    settingsRef.current = next
    setSettings(next)
    writeValue(SETTINGS_KEY, next)
    const before = decoderOptions(previous), after = decoderOptions(next), diff = {}
    for (const k of Object.keys(after)) if (after[k] !== before[k]) diff[k] = after[k]
    if (Object.keys(diff).length) live.current?.set(diff)
    if ('monitor' in changes || 'width' in changes || 'volume' in changes) live.current?.setMonitor({ on: next.monitor, width: next.width, volume: next.volume })
  }

  function tuneTo(hz) {
    const value = Math.round(num(hz, 200, 1800, 650))
    change({ autoTone: false, tone: value })
    if (clip && !running) void decodeWhole(clip)
  }
  function clickWaterfall(e) {
    const box = e.currentTarget.getBoundingClientRect()
    tuneTo(VIEW_MIN_HZ + (e.clientX - box.left) / box.width * (VIEW_MAX_HZ - VIEW_MIN_HZ))
  }

  // ── Dibujo ────────────────────────────────────────────────────────────────
  function drawRows({ rows, binHz, minHz }) {
    const canvas = waterfall.current
    if (!canvas || !rows.length) return
    const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height, n = Math.min(rows.length, H)
    if (n < H) ctx.drawImage(canvas, 0, n, W, H - n, 0, 0, W, H - n)
    const image = ctx.createImageData(W, n)
    rows.slice(-n).forEach((row, y) => {
      for (let x = 0; x < W; x++) {
        const k = Math.round((VIEW_MIN_HZ + x / (W - 1) * (VIEW_MAX_HZ - VIEW_MIN_HZ) - minHz) / binHz)
        const [r, g, b] = waterfallRgb(row[Math.min(row.length - 1, Math.max(0, k))]), i = (y * W + x) * 4
        image.data[i] = r; image.data[i + 1] = g; image.data[i + 2] = b; image.data[i + 3] = 255
      }
    })
    ctx.putImageData(image, 0, H - n)
  }
  function drawScope(fresh) {
    const canvas = scope.current
    if (!canvas) return
    const list = points.current
    list.push(...fresh)
    const end = list.length ? list[list.length - 1][0] : 0
    while (list.length && list[0][0] < end - SCOPE_SECONDS) list.shift()
    const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height
    ctx.fillStyle = '#0a101c'; ctx.fillRect(0, 0, W, H)
    if (list.length < 2) return
    let top = 1e-6
    for (const p of list) top = Math.max(top, p[1], p[2] * 1.3)
    const X = t => W - (end - t) / SCOPE_SECONDS * W, Y = v => H - 12 - v / top * (H - 20)
    ctx.fillStyle = '#a3be8c'
    for (let i = 1; i < list.length; i++) if (list[i][3]) ctx.fillRect(X(list[i - 1][0]), H - 7, Math.max(1, X(list[i][0]) - X(list[i - 1][0]) + 0.5), 5)
    for (const [k, color] of [[1, '#88c0d0'], [2, '#ebcb8b']]) {
      ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.beginPath()
      list.forEach((p, i) => { if (i && p[0] - list[i - 1][0] < 0.1) ctx.lineTo(X(p[0]), Y(p[k])); else ctx.moveTo(X(p[0]), Y(p[k])) })
      ctx.stroke()
    }
  }

  function onUpdate(data) {
    if (!mounted.current) return
    drawRows(data)
    if (data.scope.length) drawScope(data.scope)
    if (data.chars.length && joinNext.current) { data.chars[0].space = true; joinNext.current = false }
    if (data.chars.length) setChars(list => [...list, ...data.chars].slice(-MAX_CHARS))
    setTail(data.tail)
    setStatus(data.status)
  }

  // ── Fuentes ───────────────────────────────────────────────────────────────
  // Lo nuevo empieza palabra: no se pega a lo que ya hubiera escrito.
  function fresh(clear) {
    setError(''); setNotice(''); setTail([]); setStatus(null); setLevel(null); setHeardSeconds(0)
    points.current = []; joinNext.current = true
    if (clear) setChars([])
    waterfall.current?.getContext('2d').clearRect(0, 0, waterfall.current.width, waterfall.current.height)
    drawScope([])
  }

  async function listen(source) {
    if (live.current || job.current || loading.current) return
    fresh(source !== 'mic'); setMode('starting'); setCapture(null)
    const s = settingsRef.current
    const mine = () => mounted.current && live.current === session
    const session = new LiveCwReceiver({
      source, deviceId: s.deviceId, options: decoderOptions(s),
      monitor: { on: s.monitor, tone: s.tone, width: s.width, volume: s.volume },
    }, {
      onUpdate: data => { if (mine()) { onUpdate(data); setHeardSeconds(Math.floor(session.heardSeconds)) } },
      onLevel: data => { if (mine()) setLevel(data) },
      onStarted: data => { if (mine()) setCapture(data) },
      onDeviceMissing: () => { if (mine()) { change({ deviceId: '' }); setNotice('El micrófono guardado ya no está: se usa la entrada predeterminada.') } },
      onStopped: reason => { if (mine()) { keepHeard(session); live.current = null; setMode('idle'); setNotice(reason) } },
    })
    live.current = session
    try {
      await session.start()
      if (!mine() || session.closed) return
      setMode(source === 'mic' ? 'mic' : 'play')
      if (source === 'mic') {
        try { const all = await navigator.mediaDevices.enumerateDevices(); if (mounted.current) setDevices(all.filter(d => d.kind === 'audioinput' && d.deviceId !== 'default')) } catch { /* vale la predeterminada */ }
      }
    } catch (e) { if (mine()) { live.current = null; setError(microphoneError(e)); setMode('idle') } }
  }

  async function stop() {
    if (loading.current) { loading.current = null; setMode('idle'); return }
    if (job.current) { job.current.cancel(); return }
    const session = live.current
    await session?.stop()
    if (!mounted.current || live.current !== session) return
    keepHeard(session)
    live.current = null; setMode('idle')
  }

  async function decodeWhole(audio) {
    if (live.current || job.current || loading.current) return
    fresh(true); setMode('file'); setProgress(0)
    const task = decodeClip(audio, { options: decoderOptions(settingsRef.current), viewRows: WF_ROWS }, {
      onUpdate: data => { if (job.current === task) onUpdate(data) }, onProgress: v => { if (mounted.current) setProgress(v) },
    })
    job.current = task
    try {
      const complete = await task.done
      if (mounted.current && !complete) setNotice('Decodificación cancelada.')
    } catch (e) { if (mounted.current) setError(e.message) }
    finally { job.current = null; if (mounted.current) setMode('idle') }
  }

  async function openFile(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const token = loading.current = {}
    setError(''); setNotice(''); setMode('loading')
    try {
      const audio = await readAudioFile(file)
      if (!mounted.current || loading.current !== token) return
      loading.current = null
      setClip(audio); await decodeWhole(audio)
    } catch (e) {
      if (!mounted.current || loading.current !== token) return
      loading.current = null; setError(e.message); setMode('idle')
    }
  }

  // ── Audio escuchado ───────────────────────────────────────────────────────
  function heardClip(session) {
    const audio = session?.heardAudio()
    return audio && { ...audio, label: `Escuchado a las ${new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}` }
  }
  // Al parar, lo escuchado queda cargado. Un toque accidental no pisa lo que hubiera.
  function keepHeard(session) {
    if (session?.heardSeconds >= 1) setClip(heardClip(session))
  }
  function saveWav(audio) {
    if (audio) download(`cw-${stamp()}.wav`, encodeWav(audio.samples, audio.sampleRate), 'audio/wav')
  }

  // ── Señal de prueba ───────────────────────────────────────────────────────
  const testSeconds = cwDuration(test.text, { wpm: num(test.wpm, CW_MIN_WPM, CW_MAX_WPM, 20) })
  function makeTest() {
    const wpm = num(test.wpm, CW_MIN_WPM, CW_MAX_WPM, 20)
    const samples = synthCw(test.text, {
      sampleRate: 16000, wpm, tone: num(test.tone, 300, 1500, 700), snrDb: num(test.snrDb, -15, 40, 6), bandLimit: true,
      jitter: test.jitter, qsbDb: test.qsbDb, qsbHz: 0.25, seed: Math.floor(Math.random() * 1e9),
      qrm: test.qrm ? [{ text: 'VVV TEST TEST DE QRM QRM VVV TEST', wpm: 24, offsetHz: 150, db: 0 }] : [],
      impulses: test.impulses ? { rate: 20, amplitude: 25 } : null,
    })
    const audio = { samples, sampleRate: 16000, label: `Señal de prueba · ${wpm} WPM · ${test.snrDb} dB` }
    setClip(audio)
    return audio
  }
  const changeTest = changes => setTest(t => ({ ...t, ...changes }))

  // ── Vista ─────────────────────────────────────────────────────────────────
  const state = mode === 'loading' ? 'Leyendo el archivo…' : mode === 'starting' ? 'Abriendo el audio…' : mode === 'file' ? `Decodificando ${Math.round(progress * 100)} %`
    : listening ? status?.locked ? 'Copiando' : settings.autoTone ? 'Buscando señal…' : 'Esperando señal en ese tono…' : 'Parado'
  const processed = capture?.settings && ['echoCancellation', 'noiseSuppression', 'autoGainControl', 'voiceIsolation'].some(k => capture.settings[k])
  const meter = level ? Math.min(100, Math.max(0, (level.db + 70) / 70 * 100)) : 0

  return <div className="cwd-page">
    <header><p className="cwd-eyebrow">Radioafición · CW</p><h1>Decodificador Morse</h1>
      <p>Lee telegrafía desde el micrófono, un cable del receptor o una grabación. Busca el tono y la velocidad sin ayuda. Todo ocurre en tu navegador: el audio no sale de tu equipo.</p></header>
    {error && <p className="cwd-alert cwd-error" role="alert">{error}</p>}
    {notice && <p className="cwd-alert" role="status">{notice}</p>}

    <section className="cwd-panel">
      <div className="cwd-actions">
        {running ? <button type="button" className="cwd-stop" onClick={stop}><i className="bi bi-stop-circle" /> Detener</button>
          : <button type="button" className="cwd-primary" onClick={() => listen('mic')}><i className="bi bi-mic" /> Escuchar</button>}
        <label className={`cwd-file ${running ? 'cwd-off' : ''}`}><i className="bi bi-file-earmark-music" /> Abrir audio…
          <input type="file" accept="audio/*,.wav,.mp3,.m4a,.ogg,.opus,.webm,.aac,.flac" disabled={running} onChange={openFile} /></label>
        <button type="button" disabled={mode === 'mic' ? !heardSeconds : !clip} onClick={() => saveWav(mode === 'mic' ? heardClip(live.current) : clip)}>
          <i className="bi bi-download" /> Guardar WAV{mode === 'mic' && heardSeconds > 0 ? ` · ${clock(heardSeconds)}` : ''}</button>
        <span className="cwd-state"><span className={`cwd-dot ${status?.locked && running ? 'cwd-rx' : running ? 'cwd-on' : ''}`} /><span aria-live="polite">{state}</span></span>
      </div>
      {mode === 'mic' && <div className="cwd-meter" title="Nivel de entrada"><div style={{ width: `${meter}%` }} className={level?.clipping ? 'cwd-clip' : ''} /></div>}
      {mode === 'mic' && <p className="cwd-hint">«Guardar WAV» descarga lo escuchado sin dejar de escuchar{heardSeconds >= HEARD_MAX_SECONDS ? `: solo los últimos ${HEARD_MAX_SECONDS / 60} minutos` : ` (como mucho, los últimos ${HEARD_MAX_SECONDS / 60} minutos)`}.</p>}
      {mode === 'mic' && level?.clipping && <p className="cwd-hint">La entrada satura: baja el volumen del receptor.</p>}
      {processed && listening && <p className="cwd-hint">El sistema está procesando el micrófono (supresión de ruido o ganancia automática) y puede comerse los tonos.</p>}

      <dl className="cwd-facts">
        <div><dt>Tono</dt><dd data-testid="cw-tone">{tone ? `${Math.round(tone)} Hz` : '—'}</dd></div>
        <div><dt>Velocidad</dt><dd data-testid="cw-wpm">{status?.wpm ? `${Math.round(status.wpm)} WPM` : '—'}</dd></div>
        <div title={`Potencia del tono frente al ruido en ${SNR_REF_HZ} Hz`}><dt>Señal/ruido</dt><dd>{Number.isFinite(status?.snrDb) ? `${status.snrDb >= 40 ? '> 40' : Math.round(status.snrDb)} dB` : '—'}</dd></div>
        {settings.blanker && <div><dt>Borrado</dt><dd>{((status?.blanked ?? 0) * 100).toFixed(1)} %</dd></div>}
      </dl>

      <div className="cwd-text" ref={textBox} role="log" aria-label="Texto decodificado" tabIndex={0}>
        {runs.map((r, i) => r.kind === 'plain' ? <span key={i}>{r.text}</span>
          : <span key={i} className={`cwd-${r.kind}`} title={r.kind === 'doubt' ? `Dudosa: ${prettyMorse(r.pattern)}` : prettyMorse(r.pattern)}>{r.text}</span>)}
        {tailText && <span className="cwd-tail">{tailText}</span>}
        {!runs.length && !tailText && <span className="cwd-empty">El texto aparecerá aquí.</span>}
      </div>
      <div className="cwd-actions">
        <button type="button" disabled={!text} onClick={async () => setNotice(await copyText(text) ? 'Texto copiado.' : 'El navegador no deja copiar: selecciónalo a mano.')}><i className="bi bi-clipboard" /> Copiar</button>
        <button type="button" disabled={!text} onClick={() => download(`cw-${stamp()}.txt`, text, 'text/plain;charset=utf-8')}><i className="bi bi-download" /> Guardar TXT</button>
        <button type="button" disabled={!text && !tailText} onClick={() => { setChars([]); setTail([]) }}><i className="bi bi-eraser" /> Borrar</button>
        <label className="cwd-check"><input type="checkbox" checked={settings.prosigns} onChange={e => change({ prosigns: e.target.checked })} /> Prosignos en vez de signos (&lt;AR&gt; por +)</label>
      </div>
      <p className="cwd-hint"><span className="cwd-doubt">Subrayado</span>: letra dudosa. <span className="cwd-tail">Atenuado</span>: aún puede cambiar. {UNKNOWN_CHAR}: no es ninguna letra Morse.</p>
    </section>

    <section className="cwd-panel">
      <div className="cwd-head"><h2>Sintonía</h2><small>Toca la cascada para elegir un tono</small></div>
      <div className="cwd-waterfall">
        <canvas ref={waterfall} width={440} height={WF_ROWS} onClick={clickWaterfall} aria-label="Cascada de frecuencias; el tono también se puede escribir abajo" />
        {tone && <span className="cwd-cursor" style={{ left: `${(tone - VIEW_MIN_HZ) / (VIEW_MAX_HZ - VIEW_MIN_HZ) * 100}%` }} />}
      </div>
      <div className="cwd-axis" aria-hidden="true">{MARKS.map(hz => <span key={hz} style={{ left: `${(hz - VIEW_MIN_HZ) / (VIEW_MAX_HZ - VIEW_MIN_HZ) * 100}%` }}>{hz}</span>)}</div>
      <canvas ref={scope} className="cwd-scope" width={880} height={110} aria-label="Envolvente del tono y umbral" />
      <p className="cwd-hint"><span className="cwd-key cwd-key-env" /> envolvente <span className="cwd-key cwd-key-thr" /> umbral <span className="cwd-key cwd-key-on" /> llave pulsada · últimos {SCOPE_SECONDS} s, solo en directo o al reproducir</p>

      <div className="cwd-grid">
        <div className="cwd-field"><label className="cwd-check"><input type="checkbox" checked={settings.autoTone} onChange={e => change({ autoTone: e.target.checked, ...(!e.target.checked && tone ? { tone: Math.round(tone) } : {}) })} /> Tono automático</label>
          <label>Tono (Hz)<ToneInput value={settings.tone} disabled={settings.autoTone} onChange={tone => change({ tone })} /></label></div>
        <div className="cwd-field"><label className="cwd-check"><input type="checkbox" checked={settings.autoWpm} onChange={e => change({ autoWpm: e.target.checked, ...(!e.target.checked && status?.wpm ? { wpm: Math.round(status.wpm) } : {}) })} /> Velocidad automática</label>
          <label><span>Velocidad: {settings.wpm} WPM</span><input type="range" min={CW_MIN_WPM} max={CW_MAX_WPM} disabled={settings.autoWpm} value={settings.wpm} onChange={e => change({ wpm: Number(e.target.value) })} /></label></div>
        <div className="cwd-field"><label className="cwd-check"><input type="checkbox" checked={settings.blanker} onChange={e => change({ blanker: e.target.checked })} /> Borrar impulsos (chasquidos)</label>
          <label>Sensibilidad<select value={settings.sensitivity} onChange={e => change({ sensitivity: e.target.value })}>
            <option value="baja">Baja: solo señales claras</option><option value="normal">Normal</option><option value="alta">Alta: puede inventar letras</option></select></label></div>
        <div className="cwd-field"><label className="cwd-check"><input type="checkbox" checked={settings.monitor} onChange={e => change({ monitor: e.target.checked })} /> Oír con filtro pasabanda</label>
          <label><span>Ancho: {settings.width} Hz</span><input type="range" min={100} max={600} step={50} value={settings.width} onChange={e => change({ width: Number(e.target.value) })} /></label>
          <label><span>Volumen</span><input type="range" min={0} max={1} step={0.05} value={settings.volume} onChange={e => change({ volume: Number(e.target.value) })} /></label></div>
        <div className="cwd-field"><label>Micrófono<select disabled={running} value={settings.deviceId} onChange={e => change({ deviceId: e.target.value })}>
          <option value="">Entrada predeterminada</option>{devices.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `Micrófono ${i + 1}`}</option>)}</select></label></div>
      </div>
      {settings.monitor && <p className="cwd-hint">Con el micrófono abierto usa auriculares: por el altavoz se acopla.</p>}
    </section>

    {clip && <section className="cwd-panel" aria-label="Audio cargado">
      <div className="cwd-head"><h2>Audio cargado</h2><small>{clip.label} · {(clip.samples.length / clip.sampleRate).toFixed(1)} s</small></div>
      <div className="cwd-actions">
        <button type="button" disabled={running} onClick={() => decodeWhole(clip)}><i className="bi bi-lightning" /> Decodificar entero</button>
        <button type="button" disabled={running} onClick={() => listen(clip)}><i className="bi bi-play" /> Reproducir y decodificar</button>
        <button type="button" onClick={() => saveWav(clip)}><i className="bi bi-download" /> Guardar WAV</button>
      </div>
      <p className="cwd-hint">Los ajustes de arriba valen también aquí: cámbialos y vuelve a decodificar. Para oírlo mientras se reproduce, activa «Oír con filtro pasabanda».</p>
    </section>}

    <details className="cwd-panel cwd-test"><summary>Señal de prueba</summary>
      <p className="cwd-hint">Genera Morse con defectos para ver cómo responde el decodificador. La S/R es la del tono frente al ruido en {SNR_REF_HZ} Hz.</p>
      <div className="cwd-grid">
        <label className="cwd-wide">Texto<input maxLength={200} value={test.text} onChange={e => changeTest({ text: e.target.value })} /></label>
        <label><span>Velocidad: {test.wpm} WPM</span><input type="range" min={CW_MIN_WPM} max={CW_MAX_WPM} value={test.wpm} onChange={e => changeTest({ wpm: Number(e.target.value) })} /></label>
        <label><span>Tono: {test.tone} Hz</span><input type="range" min={300} max={1500} step={10} value={test.tone} onChange={e => changeTest({ tone: Number(e.target.value) })} /></label>
        <label><span>Señal/ruido: {test.snrDb} dB</span><input type="range" min={-12} max={30} value={test.snrDb} onChange={e => changeTest({ snrDb: Number(e.target.value) })} /></label>
        <label><span>Ritmo irregular: {Math.round(test.jitter * 100)} %</span><input type="range" min={0} max={0.25} step={0.01} value={test.jitter} onChange={e => changeTest({ jitter: Number(e.target.value) })} /></label>
        <label><span>Desvanecimiento (QSB): {test.qsbDb} dB</span><input type="range" min={0} max={25} value={test.qsbDb} onChange={e => changeTest({ qsbDb: Number(e.target.value) })} /></label>
        <label className="cwd-check"><input type="checkbox" checked={test.qrm} onChange={e => changeTest({ qrm: e.target.checked })} /> Otra estación a 150 Hz</label>
        <label className="cwd-check"><input type="checkbox" checked={test.impulses} onChange={e => changeTest({ impulses: e.target.checked })} /> Chasquidos</label>
      </div>
      <div className="cwd-actions">
        <button type="button" className="cwd-primary" disabled={running || !test.text.trim() || testSeconds > 300} onClick={() => decodeWhole(makeTest())}>Generar y decodificar</button>
        <button type="button" disabled={running || !test.text.trim() || testSeconds > 300} onClick={() => listen(makeTest())}>Generar y reproducir</button>
        <small className="cwd-hint">{testSeconds > 300 ? 'Demasiado largo: acorta el texto o sube la velocidad.' : `${testSeconds.toFixed(0)} s de audio`}</small>
      </div>
    </details>
  </div>
}
