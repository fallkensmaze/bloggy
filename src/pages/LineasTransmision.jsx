import { useEffect, useRef } from 'react'
import renderMathInElement from 'katex/contrib/auto-render'
import content from '../content/lineas-transmision.html?raw'
import { mountTransmissionLineWidgets } from '../utils/transmissionLineWidgets'
import '../styles/cursos.css'

const SECTIONS = [...content.matchAll(/<h2 id="(lt-\d+)">([^<]*)<\/h2>/g)].map(([, id, title]) => ({ id, title }))

export default function LineasTransmision() {
  const bodyRef = useRef(null)

  useEffect(() => {
    const body = bodyRef.current
    // Contenido propio y estático del repositorio: no pasa por aquí ningún dato externo.
    body.innerHTML = content
    renderMathInElement(body, {
      delimiters: [
        { left: '$$', right: '$$', display: true },
        { left: '$', right: '$', display: false },
      ],
    })
    const unmount = mountTransmissionLineWidgets(body)
    return () => { unmount(); body.innerHTML = '' }
  }, [])

  const goTo = (id) => bodyRef.current?.querySelector(`#${id}`)?.scrollIntoView({ behavior: 'smooth' })

  return (
    <div className="lt-course">
      <header>
        <h1>Líneas de transmisión</h1>
        <p className="lt-intro">Del cable como onda a la adaptación y la microtira, en {SECTIONS.length} bloques. Cada uno empieza con un recuadro «En cristiano» sin fórmulas; después vienen las ecuaciones, los ejemplos y las calculadoras.</p>
      </header>
      <details className="lt-index">
        <summary>Índice</summary>
        <ol>
          {SECTIONS.map(({ id, title }) => (
            <li key={id}><button type="button" onClick={() => goTo(id)}>{title}</button></li>
          ))}
        </ol>
      </details>
      <div ref={bodyRef} />
    </div>
  )
}
