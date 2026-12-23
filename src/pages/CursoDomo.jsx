import { useEffect, useRef } from 'react'
import katex from 'katex'
import content from '../content/uniformidad-domo.html?raw'
import detector1 from '../assets/domo/detector1.png'
import detector2 from '../assets/domo/detector2.png'
import perfil1 from '../assets/domo/perfil1.png'
import 'katex/dist/katex.min.css'
import '../styles/cursos.css'

const images = { detector1, detector2, perfil1 }

export default function CursoDomo() {
  const bodyRef = useRef(null)

  useEffect(() => {
    const body = bodyRef.current
    // Contenido propio y estático del repositorio: no pasa por aquí ningún dato externo.
    body.innerHTML = content
    body.querySelectorAll('img[data-img]').forEach((img) => {
      img.src = images[img.dataset.img]
      img.style.maxWidth = '100%'
    })
    body.querySelectorAll('.tex').forEach((el) => {
      katex.render(el.textContent, el, { displayMode: true, throwOnError: false })
    })
    return () => { body.innerHTML = '' }
  }, [])

  return (
    <div className="lt-course">
      <header>
        <h1>Uniformidad a partir de una imagen diaria</h1>
        <p className="lt-intro">Del flood sin procesar a las cifras de uniformidad: cómo quitar el domo y qué aporta tener en cuenta la oblicuidad del fotón.</p>
      </header>
      <div ref={bodyRef} />
    </div>
  )
}
