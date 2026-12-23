import { useEffect, useRef } from 'react'
import katex from 'katex'
import content from '../content/uniformidad-domo.html?raw'
import detector1 from '../assets/domo/detector1.png'
import detector2 from '../assets/domo/detector2.png'
import perfil1 from '../assets/domo/perfil1.png'
import 'katex/dist/katex.min.css'
import '../styles/gamma-qc.css'
import '../styles/uniformidad-domo.css'

const images = { detector1, detector2, perfil1 }

export default function UniformidadDomo() {
  const bodyRef = useRef(null)

  useEffect(() => {
    const body = bodyRef.current
    // Contenido propio y estático del repositorio: no pasa por aquí ningún dato externo.
    body.innerHTML = content
    body.querySelectorAll('img[data-img]').forEach((img) => { img.src = images[img.dataset.img] })
    body.querySelectorAll('.tex').forEach((el) => {
      katex.render(el.textContent, el, { displayMode: true, throwOnError: false })
    })
    return () => { body.innerHTML = '' }
  }, [])

  return (
    <div className="page-body gamma-qc">
      <div className="page-header">
        <div className="page-icon"><i className="bi bi-brightness-high"></i></div>
        <h1 className="page-title">Uniformidad con corrección del domo</h1>
        <p className="page-subtitle">De una imagen diaria a las cifras de uniformidad, y qué aporta la oblicuidad del fotón</p>
      </div>
      <div ref={bodyRef} />
    </div>
  )
}
