import { useEffect, useRef, useState } from 'react'
import katex from 'katex'
import content from '../content/uniformidad-domo.html?raw'
import detector1 from '../assets/domo/detector1.png'
import detector2 from '../assets/domo/detector2.png'
import perfil1 from '../assets/domo/perfil1.png'
import { parseDICOM } from '../utils/dicomParser'
import { analyzeDetector, LIMITS } from '../utils/domeUniformity'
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

function Profile({ points }) {
  const xs = points.map((p) => p.x)
  const ys = points.flatMap((p) => [p.counts, p.model])
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const X = (x) => 10 + 580 * (x - x0) / (x1 - x0)
  const Y = (y) => 190 - 180 * (y - y0) / (y1 - y0)
  return (
    <figure>
      <svg viewBox="0 0 600 200" className="domo-profile" role="img" aria-label="Perfil horizontal central">
        {points.map((p) => <circle key={p.x} cx={X(p.x)} cy={Y(p.counts)} r="2.5" />)}
        <polyline points={points.map((p) => `${X(p.x)},${Y(p.model)}`).join(' ')} />
      </svg>
      <figcaption>Perfil horizontal por el centro: cuentas (puntos) y domo ajustado (línea)</figcaption>
    </figure>
  )
}

function analyzeFile(buffer, name) {
  const dicom = parseDICOM(buffer)
  if (!dicom.pixelSpacing) throw new Error('El DICOM no declara el tamaño de píxel.')
  if (dicom.rows < 256) throw new Error('No parece el flood: la matriz es demasiado pequeña.')
  const heads = dicom.frames.map((frame, index) => ({
    detector: dicom.frameInfo[index]?.detectorNumber ?? index + 1,
    ...analyzeDetector(frame, dicom.rows, dicom.cols, dicom.pixelSpacing[0])
  }))
  return { name, heads }
}

function exportCsv(files, mode) {
  const rows = [['fichero', 'calculo', 'detector', ...METRICS.map(([, label]) => label), 'd_mm', 'x0_mm', 'y0_mm', 'cuentas']]
  files.forEach(({ name, heads }) => heads.forEach((head) => {
    const used = mode === 'console' && head.consoleLike
    const { values } = used ? head.consoleLike : head.corrected
    const { fit } = used ? head.consoleLike : head
    rows.push([
      name.replaceAll(';', '_'), used ? 'parecido a consola' : 'ajuste UFOV', head.detector, ...METRICS.map(([key]) => fmt(values[key])),
      fmt(fit.distance), fmt(fit.x0), fmt(fit.y0), head.counts
    ])
  }))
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

  const load = async (list) => {
    if (!list?.length) return
    setBusy(true)
    const done = []
    const failed = []
    for (const file of list) {
      try {
        const buffer = await file.arrayBuffer()
        await new Promise((resolve) => setTimeout(resolve, 0))
        done.push(analyzeFile(buffer, file.name))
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
  const [mode, setMode] = useState('fit')

  return (
    <div className="page-body gamma-qc">
      <div className="page-header">
        <div className="page-icon"><i className="bi bi-brightness-high"></i></div>
        <h1 className="page-title">Uniformidad diaria con corrección del domo</h1>
        <p className="page-subtitle">Carga el flood diario: el fichero se analiza en tu navegador y no se envía a ningún sitio</p>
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
            <h2>Valores (%)</h2>
            <label className="gamma-field">
              <span>Cálculo</span>
              <select className="dark-select" value={mode} onChange={(e) => setMode(e.target.value)}>
                <option value="fit">Ajuste en todo el campo útil</option>
                <option value="console">Parecido a la consola</option>
              </select>
            </label>
            {mode === 'console' && <p className="domo-note">Receta empírica elegida mirando las cifras de la consola: la imita, no es su algoritmo. Si la imagen no es de 1024 × 1024 se muestra el ajuste normal. Las imágenes y el perfil de abajo son siempre los del ajuste en todo el campo.</p>}
            <div className="gamma-table-scroll">
              <table>
                <thead><tr><th>Fichero</th><th>Detector</th>{METRICS.map(([key, label]) => <th key={key}>{label}</th>)}<th>d (mm)</th></tr></thead>
                <tbody>
                  {files.flatMap((file, index) => file.heads.map((head) => {
                    const values = (mode === 'console' && head.consoleLike ? head.consoleLike : head.corrected).values
                    const fit = (mode === 'console' && head.consoleLike ? head.consoleLike : head).fit
                    return (
                    <tr key={`${index}-${head.detector}`} className={index === selected ? 'gamma-selected' : undefined}>
                      <td><button type="button" className="gamma-file-button" onClick={() => setSelected(index)}>{file.name}</button></td>
                      <td>{head.detector}</td>
                      {METRICS.map(([key]) => (
                        <td key={key} className={values[key] > LIMITS[key] ? 'domo-over' : undefined}>
                          {fmt(values[key])}
                          <small>sin corregir {fmt(head.raw.values[key])}</small>
                        </td>
                      ))}
                      <td>{fit.distance.toFixed(0)}</td>
                    </tr>
                    )
                  }))}
                </tbody>
              </table>
            </div>
            <p className="domo-note">En rojo, por encima de 5 % (IU) o 3 % (DU). Son niveles orientativos: la consola usa otra corrección y sus cifras no coinciden con estas. Este método no detecta gradientes lineales.</p>
            <div className="gamma-actions"><button type="button" onClick={() => exportCsv(files, mode)}>Exportar CSV</button></div>
          </div>

          {current.heads.map((head) => (
            <div key={head.detector} className="calc-card domo-card">
              <h2>Detector {head.detector}: {current.name}</h2>
              <div className="domo-pair">
                <FloodImage result={head} data={head.raw.smooth} window={0.3} label="Sin corregir" />
                <FloodImage result={head} data={head.corrected.smooth} window={0.1} label="Corregida" />
              </div>
              <Profile points={head.profile} />
              <p className="domo-note">Centro del domo: x = {head.fit.x0.toFixed(1)} mm, y = {head.fit.y0.toFixed(1)} mm. Cuentas: {(head.counts / 1e6).toFixed(1)} millones.</p>
            </div>
          ))}
        </>
      )}

      <details className="domo-help">
        <summary>Cómo se calcula (con un ejemplo)</summary>
        <Explanation />
      </details>
    </div>
  )
}
