import { useEffect, useRef, useState } from 'react'
import katex from 'katex'
import content from '../content/uniformidad-domo.html?raw'
import detector1 from '../assets/domo/detector1.png'
import detector2 from '../assets/domo/detector2.png'
import perfil1 from '../assets/domo/perfil1.png'
import { parseDICOM } from '../utils/dicomParser'
import { analyzeDetector, findCamera, LIMITS } from '../utils/domeUniformity'
import 'katex/dist/katex.min.css'
import '../styles/gamma-qc.css'
import '../styles/uniformidad-domo.css'

const images = { detector1, detector2, perfil1 }
const METRICS = [['iuCfov', 'IU CFOV'], ['iuUfov', 'IU UFOV'], ['duCfov', 'DU CFOV'], ['duUfov', 'DU UFOV']]
const fmt = (value) => value.toFixed(2)

function FloodImage({ result, data, window: span, label }) {
  const ref = useRef(null)
  useEffect(() => {
    const canvas = ref.current
    canvas.width = result.w
    canvas.height = result.h
    const valid = [...data].filter(Number.isFinite)
    const mean = valid.reduce((s, v) => s + v, 0) / valid.length
    const image = canvas.getContext('2d').createImageData(result.w, result.h)
    data.forEach((v, i) => {
      if (!Number.isFinite(v)) return
      const t = Math.max(0, Math.min(1, (v / mean - 1 + span) / (2 * span)))
      image.data.set([255 * t, 255 * Math.min(1, 1.6 * t), 255 * (0.35 + 0.65 * (1 - Math.abs(2 * t - 1))), 255], 4 * i)
    })
    canvas.getContext('2d').putImageData(image, 0, 0)
  }, [result, data, span])
  return (
    <figure>
      <canvas ref={ref} className="domo-flood" aria-label={label} />
      <figcaption>{label} (escala ±{Math.round(span * 100)} % de la media)</figcaption>
    </figure>
  )
}

const METHODS = [
  ['custom', 'Tu distancia, cos³', '#bf616a'],
  ['customOblique', 'Tu distancia, cos³ + oblicuidad', '#5e81ac'],
  ['customConsole', 'Tu distancia, como la consola', '#8fbcbb'],
  ['distance', 'Distancia fija, centro por imagen', '#d08770'],
  ['raw', 'Sin corregir', '#8a8f98'],
  ['fit', 'cos³ en todo el campo', '#88c0d0'],
  ['oblique', 'cos³ + oblicuidad', '#b48ead'],
  ['console', 'Parecido a la consola', '#ebcb8b'],
  ['camera', 'Geometría fija de la cámara', '#a3be8c']
]
const present = (head) => METHODS.filter(([key]) => head.methods[key])

function Legend({ items }) {
  return <p className="domo-legend">{items.map(([key, label, color]) => <span key={key}><i style={{ background: color }} />{label}</span>)}</p>
}

function Bars({ head }) {
  const methods = present(head).filter(([key]) => key !== 'raw')
  return (
    <div className="domo-pair">
      {METRICS.map(([metric, label]) => {
        const top = Math.max(LIMITS[metric], ...methods.map(([key]) => head.methods[key].values[metric])) * 1.18
        const Y = (v) => 130 - 115 * v / top
        const step = 280 / methods.length
        return (
          <figure key={metric}>
            <svg viewBox="0 0 300 140" className="domo-profile" role="img" aria-label={`${label} por método`}>
              {methods.map(([key, name, color], i) => {
                const v = head.methods[key].values[metric]
                return (
                  <g key={key}>
                    <rect x={12 + i * step} y={Y(v)} width={step * 0.7} height={130 - Y(v)} fill={color}><title>{name}</title></rect>
                    <text x={12 + i * step + step * 0.35} y={Y(v) - 4} textAnchor="middle">{fmt(v)}</text>
                  </g>
                )
              })}
              <line x1="0" x2="300" y1={Y(LIMITS[metric])} y2={Y(LIMITS[metric])} className="domo-limit" />
            </svg>
            <figcaption>{label} (%), línea roja: {LIMITS[metric]} %</figcaption>
          </figure>
        )
      })}
    </div>
  )
}

function Lines({ series, xLabels, caption }) {
  const all = series.flatMap((s) => s.points.map((p) => p[1]))
  const xs = series.flatMap((s) => s.points.map((p) => p[0]))
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...all) * 0.95, Math.max(...all) * 1.05]
  const X = (x) => 30 + 560 * (x - x0) / (x1 - x0 || 1)
  const Y = (y) => 190 - 180 * (y - y0) / (y1 - y0 || 1)
  return (
    <figure>
      <svg viewBox="0 0 600 214" className="domo-profile" role="img" aria-label={caption}>
        {series.map((s) => (s.dots
          ? s.points.map(([x, y]) => <circle key={`${s.key}-${x}`} cx={X(x)} cy={Y(y)} r="2.5" />)
          : <polyline key={s.key} style={{ stroke: s.color }} points={s.points.map(([x, y]) => `${X(x)},${Y(y)}`).join(' ')} />))}
        <text x="0" y="12">{y1.toFixed(1)}</text>
        <text x="0" y="190">{y0.toFixed(1)}</text>
        {xLabels && <><text x="30" y="208">{xLabels[0]}</text><text x="590" y="208" textAnchor="end">{xLabels[1]}</text></>}
      </svg>
      <figcaption>{caption}</figcaption>
    </figure>
  )
}

function Profile({ head }) {
  const methods = present(head).filter(([key]) => key !== 'raw')
  const series = [
    { key: 'counts', dots: true, points: head.profile.map((p) => [p.x, p.counts]) },
    ...methods.map(([key, , color]) => ({ key, color, points: head.profile.map((p) => [p.x, head.methods[key].curve(p.x, p.y)]) }))
  ]
  return (
    <>
      <Lines series={series} caption="Perfil horizontal central: cuentas (puntos) y domo de cada método (líneas); x en mm" />
      <Legend items={methods} />
    </>
  )
}

function Trend({ files }) {
  const [metric, setMetric] = useState('iuCfov')
  const [detector, setDetector] = useState(0)
  const cameras = [...new Set(files.map((f) => f.camera))]
  const [camera, setCamera] = useState(cameras[0])
  const chosen = files.filter((f) => f.camera === (cameras.includes(camera) ? camera : cameras[0]) && f.heads[detector] && f.date)
    .sort((a, b) => a.date.localeCompare(b.date))
  const day = (d) => Date.UTC(d.slice(0, 4), d.slice(4, 6) - 1, d.slice(6, 8)) / 86400000
  const methods = chosen.length ? present(chosen[0].heads[detector]).filter(([key]) => key !== 'raw' && chosen.every((f) => f.heads[detector].methods[key])) : []
  const show = (d) => `${d.slice(6, 8)}/${d.slice(4, 6)}/${d.slice(0, 4)}`
  return (
    <div className="calc-card domo-card">
      <h2>Evolución</h2>
      <div className="domo-pair">
        <label className="gamma-field"><span>Cámara</span><select className="dark-select" value={camera} onChange={(e) => setCamera(e.target.value)}>{cameras.map((c) => <option key={c} value={c}>{c}</option>)}</select></label>
        <label className="gamma-field"><span>Detector</span><select className="dark-select" value={detector} onChange={(e) => setDetector(Number(e.target.value))}><option value={0}>1</option><option value={1}>2</option></select></label>
        <label className="gamma-field"><span>Índice</span><select className="dark-select" value={metric} onChange={(e) => setMetric(e.target.value)}>{METRICS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      </div>
      {chosen.length > 1 && methods.length
        ? <><Lines series={methods.map(([key, , color]) => ({ key, color, points: chosen.map((f) => [day(f.date), f.heads[detector].methods[key].values[metric]]) }))} xLabels={[show(chosen[0].date), show(chosen.at(-1).date)]} caption="Índice (%) por fecha y método" /><Legend items={methods} /></>
        : <p className="domo-note">Carga al menos dos días de la misma cámara para ver la evolución.</p>}
    </div>
  )
}

async function analyzeFile(buffer, name, customMm) {
  const dicom = parseDICOM(buffer)
  if (!dicom.pixelSpacing) throw new Error('El DICOM no declara el tamaño de píxel.')
  if (dicom.rows < 256) throw new Error('No parece el flood: la matriz es demasiado pequeña.')
  const camera = await findCamera(dicom.stationName)
  const heads = dicom.frames.map((frame, index) => {
    const detector = dicom.frameInfo[index]?.detectorNumber ?? index + 1
    return { detector, ...analyzeDetector(frame, dicom.rows, dicom.cols, dicom.pixelSpacing[0], camera?.heads[detector - 1], camera?.distances[detector - 1], customMm[detector - 1] ?? null) }
  })
  return { name, heads, camera: camera?.label ?? 'No reconocida', date: dicom.studyDate }
}

function exportCsv(files) {
  const rows = [['fichero', 'fecha', 'camara', 'detector', 'metodo', ...METRICS.map(([, label]) => label), 'd_mm', 'x0_mm', 'y0_mm', 'cuentas']]
  files.forEach(({ name, date, camera, heads }) => heads.forEach((head) => present(head).forEach(([key, label]) => {
    const { values, fit } = head.methods[key]
    rows.push([name.replaceAll(';', '_'), date, camera, head.detector, label, ...METRICS.map(([m]) => fmt(values[m])),
      fit ? fmt(fit.distance) : '', fit ? fmt(fit.x0) : '', fit ? fmt(fit.y0) : '', head.counts])
  })))
  const url = URL.createObjectURL(new Blob([rows.map((row) => row.join(';')).join('\n')], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'uniformidad-diaria.csv'
  link.click()
  URL.revokeObjectURL(url)
}

function Explanation() {
  const ref = useRef(null)
  useEffect(() => {
    const body = ref.current
    // Contenido propio y estático del repositorio: no pasa por aquí ningún dato externo.
    body.innerHTML = content
    body.querySelectorAll('img[data-img]').forEach((img) => { img.src = images[img.dataset.img] })
    body.querySelectorAll('.tex').forEach((el) => katex.render(el.textContent, el, { displayMode: true, throwOnError: false }))
    return () => { body.innerHTML = '' }
  }, [])
  return <div ref={ref} />
}

export default function UniformidadDomo() {
  const [files, setFiles] = useState([])
  const [selected, setSelected] = useState(0)
  const [errors, setErrors] = useState([])
  const [busy, setBusy] = useState(false)
  const [distances, setDistances] = useState(['', ''])
  const [loaded, setLoaded] = useState([])

  const load = async (list) => {
    if (!list?.length) return
    const customMm = distances.map((d) => (d === '' ? null : Number(d)))
    if (customMm.some((d) => d !== null && !(d >= 100 && d <= 3000))) {
      setErrors(['La distancia debe estar entre 100 y 3000 mm.'])
      return
    }
    setLoaded(list)
    setBusy(true)
    const done = []
    const failed = []
    for (const file of list) {
      try {
        const buffer = await file.arrayBuffer()
        await new Promise((resolve) => setTimeout(resolve, 0))
        done.push(await analyzeFile(buffer, file.name, customMm))
      } catch (error) {
        failed.push(`${file.name}: ${error.message}`)
      }
    }
    setFiles(done)
    setSelected(0)
    setErrors(failed)
    setBusy(false)
  }

  const current = files[selected]

  return (
    <div className="page-body gamma-qc">
      <div className="page-header">
        <div className="page-icon"><i className="bi bi-brightness-high"></i></div>
        <h1 className="page-title">Uniformidad diaria con corrección del domo</h1>
        <p className="page-subtitle">Carga el flood diario: el fichero se analiza en tu navegador y no se envía a ningún sitio</p>
      </div>

      <div className="calc-card domo-card">
        <p className="domo-note">Distancia fuente-cristal concreta (mm), opcional, una por detector. El centro se ajusta en cada imagen.</p>
        <div className="domo-pair">
          {distances.map((value, i) => (
            <label key={i} className="gamma-field">
              <span>Detector {i + 1}</span>
              <input className="dark-input" type="number" min="100" max="3000" step="1" placeholder="p. ej. 377" value={value} onChange={(e) => setDistances(distances.map((d, k) => (k === i ? e.target.value : d)))} />
            </label>
          ))}
        </div>
        {loaded.length > 0 && <div className="gamma-actions"><button type="button" disabled={busy} onClick={() => load(loaded)}>Recalcular con esta distancia</button></div>}
      </div>

      <label className="gamma-upload calc-card">
        <i className="bi bi-file-medical"></i>
        <span className="gamma-upload-action">{busy ? 'Analizando…' : 'Elegir ficheros DICOM'}</span>
        <span>Flood intrínseco con fuente puntual cercana (1024 × 1024). Puedes elegir varios días a la vez.</span>
        <input type="file" multiple className="gamma-upload-input" disabled={busy} onChange={(e) => load([...e.target.files])} />
      </label>

      {errors.map((error) => <p key={error} className="gamma-validation fail">{error}</p>)}

      {current && (
        <>
          <div className="calc-card domo-card">
            <h2>{current.name} · {current.camera}</h2>
            {files.length > 1 && (
              <label className="gamma-field"><span>Fichero</span>
                <select className="dark-select" value={selected} onChange={(e) => setSelected(Number(e.target.value))}>
                  {files.map((f, i) => <option key={`${f.name}-${i}`} value={i}>{f.name} · {f.camera} · {f.date}</option>)}
                </select>
              </label>
            )}
            <div className="gamma-table-scroll">
              <table>
                <thead><tr><th>Detector</th><th>Método</th>{METRICS.map(([key, label]) => <th key={key}>{label}</th>)}<th>d / x / y (mm)</th></tr></thead>
                <tbody>
                  {current.heads.flatMap((head) => present(head).map(([key, label]) => {
                    const { values, fit } = head.methods[key]
                    return (
                      <tr key={`${head.detector}-${key}`}>
                        <td>{head.detector}</td>
                        <td>{label}</td>
                        {METRICS.map(([m]) => <td key={m} className={key !== 'raw' && values[m] > LIMITS[m] ? 'domo-over' : undefined}>{fmt(values[m])}</td>)}
                        <td>{fit ? `${fit.distance.toFixed(0)} / ${fit.x0.toFixed(1)} / ${fit.y0.toFixed(1)}` : '—'}</td>
                      </tr>
                    )
                  }))}
                </tbody>
              </table>
            </div>
            <p className="domo-note">Valores en %. En rojo, por encima de 5 % (IU) o 3 % (DU), niveles orientativos. «Distancia fija», «Parecido a la consola» y «Geometría fija» se eligieron mirando las cifras de la consola: la imitan, no son su algoritmo. La distancia y la geometría fijas solo aparecen si se reconoce la cámara. Ningún método detecta bien gradientes lineales cuando ajusta el centro.</p>
            <div className="gamma-actions"><button type="button" onClick={() => exportCsv(files)}>Exportar CSV (todos)</button></div>
          </div>

          {current.heads.map((head) => (
            <div key={head.detector} className="calc-card domo-card">
              <h2>Detector {head.detector}</h2>
              <Bars head={head} />
              <Profile head={head} />
              <div className="domo-pair">
                {present(head).map(([key, label]) => <FloodImage key={key} result={head} data={head.methods[key].smooth} window={key === 'raw' ? 0.3 : 0.1} label={label} />)}
              </div>
              <p className="domo-note">Cuentas: {(head.counts / 1e6).toFixed(1)} millones.</p>
            </div>
          ))}

          <Trend files={files} />
        </>
      )}

      <details className="domo-help">
        <summary>Cómo se calcula (con un ejemplo)</summary>
        <Explanation />
      </details>
    </div>
  )
}
