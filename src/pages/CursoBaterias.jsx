import { useEffect, useRef, useState } from 'react'
import katex from 'katex'
import content from '../content/baterias.html?raw'
import { mountBatteryWidgets } from '../utils/batteryWidgets'
import 'katex/dist/katex.min.css'
import '../styles/cursos.css'
import '../styles/baterias.css'

export default function CursoBaterias() {
  const bodyRef = useRef(null)
  const [sections, setSections] = useState([])

  useEffect(() => {
    const body = bodyRef.current
    // Contenido propio y estático del repositorio: no pasa por aquí ningún dato externo.
    body.innerHTML = content
    body.querySelectorAll('.tex, .tx').forEach((el) => {
      katex.render(el.textContent, el, { displayMode: el.classList.contains('tex'), throwOnError: false })
    })
    setSections([...body.querySelectorAll('section[id]')].map((s) => ({ id: s.id, title: s.querySelector('h2').textContent })))
    const unmount = mountBatteryWidgets(body)
    return () => { unmount(); body.innerHTML = '' }
  }, [])

  const goTo = (id) => bodyRef.current?.querySelector(`#${id}`)?.scrollIntoView({ behavior: 'smooth' })

  return (
    <div className="lt-course bat-course">
      <header>
        <h1>Baterías en serie y en paralelo</h1>
        <p className="lt-intro">De cero a experto: qué pasa dentro de una celda, cómo se suman, qué ocurre si no son iguales, BMS, diodos, balanceo y seguridad. Con dibujos, once simuladores y las matemáticas al final.</p>
      </header>
      <details className="lt-index">
        <summary>Índice</summary>
        <ol>
          {sections.map(({ id, title }) => (
            <li key={id}><button type="button" onClick={() => goTo(id)}>{title}</button></li>
          ))}
        </ol>
      </details>
      <div ref={bodyRef} />
    </div>
  )
}
