import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import ShieldingWorkspace from '../src/components/shielding/ShieldingWorkspace'
import { ShieldingAccess } from '../src/pages/ShieldingPage'
import '../src/styles.css'
import '../src/styles/shielding.css'

const preview = new URLSearchParams(location.search).has('preview')
globalThis.IS_REACT_ACT_ENVIRONMENT = !preview
const root = createRoot(document.getElementById('root'))
const result = document.getElementById('shielding-test-result')
const assert = (condition, message) => { if (!condition) throw new Error(message) }
const render = node => preview ? root.render(<MemoryRouter>{node}</MemoryRouter>) : act(async () => { root.render(<MemoryRouter>{node}</MemoryRouter>) })
const button = label => [...document.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === label || b.textContent.trim() === label)
const click = async label => { const el = button(label); assert(el, `No encuentro botón: ${label}`); assert(!el.disabled, `Botón deshabilitado: ${label}`); await act(async () => el.click()) }
const field = async (label, value) => {
  const el = [...document.querySelectorAll('input')].find(i => i.getAttribute('aria-label') === label)
  assert(el, `No encuentro campo: ${label}`)
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })) })
}
const point = async (x, y) => {
  const svg = document.querySelector('.sh-canvas'), v = svg.viewBox.baseVal
  const world = { x: v.x + x * v.width, y: v.y + y * v.height }
  const matrix = svg.getScreenCTM(), p = new DOMPoint(world.x, world.y).matrixTransform(matrix)
  await act(async () => { svg.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: p.x, clientY: p.y, pointerId: 1, button: 0 })); svg.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: p.x, clientY: p.y, pointerId: 1 })) })
  return world
}
const entityPointer = async (element, from, to = from) => {
  const svg = document.querySelector('.sh-canvas')
  const matrix = svg.getScreenCTM()
  const start = new DOMPoint(from.x, from.y).matrixTransform(matrix)
  const end = new DOMPoint(to.x, to.y).matrixTransform(matrix)
  await act(async () => element.dispatchEvent(new PointerEvent('pointerdown', {
    bubbles: true, clientX: start.x, clientY: start.y, pointerId: 2, button: 0,
  })))
  if (from.x !== to.x || from.y !== to.y) await act(async () => svg.dispatchEvent(new PointerEvent('pointermove', {
    bubbles: true, clientX: end.x, clientY: end.y, pointerId: 2, buttons: 1,
  })))
  await act(async () => svg.dispatchEvent(new PointerEvent('pointerup', {
    bubbles: true, clientX: end.x, clientY: end.y, pointerId: 2, button: 0,
  })))
}
const wallGeometry = id => {
  const group = document.querySelector(`[data-entity="wall"][data-id="${id}"]`)
  const line = group.querySelector('line')
  return { element: line, start: { x: Number(line.getAttribute('x1')), y: Number(line.getAttribute('y1')) },
    end: { x: Number(line.getAttribute('x2')), y: Number(line.getAttribute('y2')) } }
}
const roomVertices = () => [...document.querySelector('[data-entity="room"] polygon').points].map(point => ({ x: point.x, y: point.y }))
const samePoint = (actual, expected, message) => assert(Math.hypot(actual.x - expected.x, actual.y - expected.y) < 1e-6, message)
const wallEditingRegression = async () => {
  const ids = [...document.querySelectorAll('[data-entity="wall"]')].map(el => el.dataset.id)
  const original = ids.map(wallGeometry)
  await entityPointer(original[0].element, original[0].start)
  await click('Eliminar elemento')
  assert(document.querySelectorAll('[data-entity="wall"]').length === 3, 'borrar pared conserva otras tres barreras')
  const polygon = document.querySelector('[data-entity="room"] polygon')
  const vertices = roomVertices()
  const center = { x: (vertices[0].x + vertices[2].x) / 2, y: (vertices[0].y + vertices[2].y) / 2 }
  const shift = { x: .3, y: .25 }
  await entityPointer(polygon, center, { x: center.x + shift.x, y: center.y + shift.y })
  assert(document.querySelectorAll('[data-entity="wall"]').length === 3, 'mover sala no reconstruye la pared eliminada')
  assert(!document.querySelector(`[data-id="${ids[0]}"]`), 'el hueco conserva la identidad de la pared eliminada')
  ids.slice(1).forEach((id, index) => {
    const moved = wallGeometry(id), before = original[index + 1]
    samePoint(moved.start, { x: before.start.x + shift.x, y: before.start.y + shift.y }, 'inicio de arista conserva su posición tras el hueco')
    samePoint(moved.end, { x: before.end.x + shift.x, y: before.end.y + shift.y }, 'final de arista conserva su posición tras el hueco')
  })
  const wall = wallGeometry(ids[2])
  await entityPointer(wall.element, wall.start)
  const handle = document.querySelector(`[data-id="${ids[2]}"] [data-handle="start"]`)
  assert(handle, 'pared seleccionada muestra tirador inicial')
  const destination = { x: wall.start.x + .25, y: wall.start.y + .35 }
  await entityPointer(handle, wall.start, destination)
  samePoint(roomVertices()[2], destination, 'arrastrar extremo actualiza el vértice de la sala')
  samePoint(wallGeometry(ids[2]).start, destination, 'se mueve el extremo seleccionado')
  samePoint(wallGeometry(ids[1]).end, destination, 'la pared vecina permanece conectada')
  await click('Deshacer'); await click('Deshacer'); await click('Deshacer')
  assert(document.querySelectorAll('[data-entity="wall"]').length === 4, 'deshacer restaura también la pared borrada')
}
const until = async (condition, label) => {
  for (let attempt = 0; attempt < 600; attempt++) {
    if (condition()) return
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 25)) })
  }
  throw new Error(`Tiempo agotado: ${label}. ${[...document.querySelectorAll('[role="alert"]')].map(el => el.textContent).join(' ')}`)
}
let currentStage = 'inicio'
const stage = label => { currentStage = label; result.textContent = `RUNNING · ${label}` }
const owner = { loading: false, isAdmin: true, user: { uid: 'synthetic-owner-for-component-test' } }
const access = authState => render(<ShieldingAccess authState={authState} login={async () => {}} />)
const upload = async file => {
  const input = document.querySelector('input[aria-label="Archivo del plano"]')
  assert(input, 'selector local de archivos disponible')
  const transfer = new DataTransfer()
  transfer.items.add(file)
  await act(async () => { input.files = transfer.files; input.dispatchEvent(new Event('change', { bubbles: true })) })
}
const syntheticPng = async () => {
  const canvas = document.createElement('canvas')
  canvas.width = 120; canvas.height = 80
  const context = canvas.getContext('2d')
  context.fillStyle = '#fff'; context.fillRect(0, 0, 120, 80)
  context.strokeStyle = '#333'; context.strokeRect(12, 12, 96, 56)
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
  assert(blob, 'fixture PNG generado por el navegador')
  return new File([blob], 'plano-sintetico.png', { type: 'image/png' })
}
// Valid ASCII-only PDF with two vector pages of different aspect ratios. No
// document downloads, physical data, existing plans, or external dependencies.
const syntheticPdf = () => {
  const first = '0.4 w 10 10 100 60 re S\n'
  const second = '0.4 w 10 10 60 100 re S\n'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 120 80] /Resources << >> /Contents 4 0 R >>',
    `<< /Length ${first.length} >>\nstream\n${first}endstream`,
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 80 120] /Resources << >> /Contents 6 0 R >>',
    `<< /Length ${second.length} >>\nstream\n${second}endstream`,
  ]
  let text = '%PDF-1.4\n'
  const offsets = [0]
  objects.forEach((object, index) => { offsets.push(text.length); text += `${index + 1} 0 obj\n${object}\nendobj\n` })
  const xref = text.length
  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  text += offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')
  text += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new File([text], 'plano-sintetico-dos-paginas.pdf', { type: 'application/pdf' })
}
const calibrate = async realLength => {
  const image = document.querySelector('.sh-canvas-background')
  const originalWidth = Number(image.getAttribute('width'))
  await click('Calibrar escala')
  const start = await point(.2, .35)
  const end = await point(.7, .35)
  await field('Distancia real (m)', String(realLength))
  await click('Aplicar escala')
  assert(document.querySelector('.sh-canvas-scale'), 'la escala métrica aparece después de calibrar')
  const expectedWidth = originalWidth * realLength / Math.hypot(end.x - start.x, end.y - start.y)
  assert(Math.abs(Number(document.querySelector('.sh-canvas-background').getAttribute('width')) - expectedWidth) < 1e-6,
    'la distancia declarada escala el plano, no solo su etiqueta')
}
const assertEmpty = () => {
  assert(!document.querySelector('[data-entity]'), 'el trabajo no sobrevive a la sesión')
  assert(!document.querySelector('.sh-canvas-background'), 'el plano no se recupera después de salir')
}
const calculationInput = label => [...document.querySelectorAll('input')].find(el => el.getAttribute('aria-label') === label)
const selectValue = async (label, value) => {
  const element = [...document.querySelectorAll('select')].find(el => el.getAttribute('aria-label') === label)
  assert(element, `No encuentro selector: ${label}`)
  await act(async () => { element.value = value; element.dispatchEvent(new Event('change', { bubbles: true })) })
}
const ncrpResult = () => [...document.querySelectorAll('.shielding-method-result')].find(el => el.querySelector('h4')?.textContent === 'NCRP 147')
const ncrpTotal = () => ncrpResult()?.querySelector('dd:last-of-type strong')?.textContent
const csnMethodResult = () => [...document.querySelectorAll('.shielding-method-result')].find(el => el.querySelector('h4')?.textContent === 'CSN · dirección declarada')
const toggle = async label => {
  const element = [...document.querySelectorAll('input[type="checkbox"]')].find(el => el.getAttribute('aria-label') === label)
  assert(element, `No encuentro casilla: ${label}`)
  await act(async () => element.click())
}
// Keyboard shortcuts are listened for on the document; the event starts at body so `target.closest` exists.
const key = name => act(async () => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true })) })
const pressed = label => button(label)?.getAttribute('aria-pressed') === 'true'
// Totals are shown in es-ES with at most four significant digits ("5,124", "1,234E-4"). Compare them with a value
// computed explicitly in the test, to half a unit of the last digit shown, instead of trusting any app helper.
const fromSpanish = text => Number(String(text).replace(/\./g, '').replace(',', '.'))
const showsValue = (text, expected, digits = 4) => {
  const shown = fromSpanish(text)
  const unit = 10 ** (Math.floor(Math.log10(Math.abs(expected))) - digits + 1)
  return Number.isFinite(shown) && Math.abs(shown - expected) <= unit / 2 * (1 + 1e-9)
}
const centre = element => ({ x: Number(element.getAttribute('cx')), y: Number(element.getAttribute('cy')) })
const equipmentGroups = () => [...document.querySelectorAll('.sh-point-equipment')]
const equipmentNamed = name => equipmentGroups().find(group => group.querySelector('title').textContent === name)
const equipmentCentre = name => centre(equipmentNamed(name).querySelector('.sh-point-ring'))
const calculationPointCentre = () => centre(document.querySelector('[data-entity="point"] circle'))
const distanceBetween = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
const canvasTotals = () => [...document.querySelectorAll('[data-entity="point"] text')].map(t => t.textContent).filter(t => t.startsWith('NCRP '))
const brokenNumbers = where => {
  assert(!/NaN|undefined|Infinity/.test(document.body.textContent), `${where}: la interfaz no muestra NaN, undefined ni Infinity`)
  assert(!/NaN|undefined/.test(document.querySelector('.sh-canvas').outerHTML), `${where}: el plano no contiene NaN`)
}
const everyStep = async where => {
  for (const step of ['Plano', 'Equipo', 'Resultados']) { await click(step); brokenNumbers(`${where} · ${step}`) }
}
// Exceptions thrown inside event handlers do not fail a check by themselves; collect them (ResizeObserver notices are benign).
const uncaught = []
const collectUncaught = event => { if (!/ResizeObserver/.test(event.message ?? '')) uncaught.push(event.message || String(event.error)) }
const assertNoUncaught = where => assert(!uncaught.length, `${where}: excepciones sin capturar: ${uncaught.join(' | ')}`)
const defaultCalculationRegression = async () => {
  stage('dibujar y calcular con valores NCRP iniciales')
  await click('Orientación del equipo')
  await point(.4, .4); await point(.65, .4)
  assert(document.querySelector('.sh-canvas-beam path'), 'el haz se dibuja sin escribir una apertura')
  assert(document.querySelector('[data-handle="patient"]'), 'el segundo clic coloca el paciente')
  // Dragging the initially linked patient also rotates the direction; no hidden
  // stale target can leave the new patient outside the beam.
  const handle = document.querySelector('[data-handle="patient"]')
  const from = { x: Number(handle.getAttribute('cx')), y: Number(handle.getAttribute('cy')) }
  await entityPointer(handle, from, { x: from.x, y: from.y + .2 })
  const axis = document.querySelector('.sh-canvas-beam line')
  samePoint({ x: Number(axis.getAttribute('x2')), y: Number(axis.getAttribute('y2')) },
    { x: from.x, y: from.y + .2 }, 'mover el paciente enlazado actualiza también la dirección')
  await click('Deshacer')
  await click('Rehacer')
  await click('Deshacer')
  await click('Punto de cálculo'); await point(.8, .4)
  assert(calculationInput('Ocupación NCRP (T)').value === '1', 'T = 1 al crear el punto')
  await click('Resultados'); await click('Calcular CSN y NCRP')
  const total = ncrpTotal()
  assert(total && total !== 'Pendiente', 'NCRP calcula al dibujar, sin entradas numéricas ni confirmaciones')
  assert(!ncrpResult().querySelector('.shielding-missing-data'), 'NCRP está completo con los valores iniciales')
  const canvasResult = [...document.querySelectorAll('[data-entity="point"] text')].map(t => t.textContent).find(t => t.startsWith('NCRP '))
  assert(canvasResult && !canvasResult.startsWith('NCRP —'), 'el total NCRP se ve junto al punto en el plano')
  await click('Punto de cálculo'); await point(.8, .6)
  assert(!document.querySelector('.shielding-calculation-results'), 'añadir un punto invalida el resultado anterior')
  assert(![...document.querySelectorAll('[data-entity="point"] text')].some(t => t.textContent.startsWith('NCRP ')), 'el plano no conserva totales caducados')
  await click('Deshacer'); await click('Calcular CSN y NCRP')
  const selector = document.querySelector('.shielding-calculation-inputs>summary')
  await act(async () => selector.click())
  assert(calculationInput('Pacientes de esta configuración · Orientación 1').value === '120', 'N típico visible')
  await field('Pacientes de esta configuración · Orientación 1', '240')
  assert(!document.querySelector('.shielding-calculation-results'), 'editar un valor invalida el resultado anterior')
  await click('Calcular CSN y NCRP')
  assert(ncrpTotal() !== total && ncrpTotal() !== 'Pendiente', 'N editado cambia el resultado')
  await field('K¹ primaria a 1 m · Orientación 1', '')
  await click('Calcular CSN y NCRP')
  assert(ncrpTotal() === 'Pendiente', 'borrar un valor no lo rellena silenciosamente')
  await click('Restaurar valores NCRP')
  await click('Calcular CSN y NCRP')
  assert(ncrpTotal() === total, 'restaurar el perfil recupera el resultado inicial')
  await selectValue('Uso del espacio NCRP · P1', 'corridor')
  assert(calculationInput('Ocupación T · NCRP · P1').value === '0.2', 'el uso del espacio cambia T')
  await click('Calcular CSN y NCRP')
  assert(ncrpTotal() !== total && ncrpTotal() !== 'Pendiente', 'la ocupación seleccionada entra en el cálculo')
  await selectValue('Perfil inicial NCRP · Orientación 1', 'chest')
  assert(calculationInput('Pacientes de esta configuración · Orientación 1').value === '200', 'cambiar perfil actualiza N')
  assert(calculationInput('K¹ primaria a 1 m · Orientación 1').value === '1.2', 'cambiar perfil actualiza Kp')
  await click('Calcular CSN y NCRP')
  assert(!ncrpResult().querySelector('.shielding-missing-data'), 'el nuevo perfil calcula directamente')
  stage('perfiles CSN, ocupación independiente y fuga editable')
  const csnResult = () => [...document.querySelectorAll('.shielding-method-result')].find(el => el.querySelector('h4')?.textContent === 'CSN · dirección declarada')
  const csnTotal = () => csnResult()?.querySelector('dd:last-of-type strong')?.textContent
  const ncrpBefore = ncrpTotal()
  await selectValue('Perfil inicial CSN 5.11', 'radiography-100')
  assert(!document.querySelector('.shielding-calculation-results'), 'seleccionar CSN invalida resultados')
  assert(calculationInput('Carga total del equipo · CSN').value === '160', 'CSN carga W de tabla 2')
  assert(calculationInput('Carga CSN de esta orientación · Orientación 1').value === '100', 'una orientación recibe toda W')
  assert(calculationInput('Rendimiento primario · Orientación 1').value === '10', 'rendimiento inicial visible')
  await click('Calcular CSN y NCRP')
  const csnInitial = csnTotal()
  assert(csnInitial && csnInitial !== 'Pendiente', 'el perfil completa CSN al dibujar')
  assert(ncrpTotal() === ncrpBefore, 'seleccionar CSN no modifica NCRP')
  await field('Factor de corrección de fuga f · Orientación 1', '0.3')
  assert(calculationInput('Rendimiento efectivo de fuga · Orientación 1').value === '0.001', 'f recalcula L')
  await field('Rendimiento primario · Orientación 1', '')
  await click('Calcular CSN y NCRP')
  assert(csnTotal() === 'Pendiente', 'borrar CSN no restaura un valor supuesto')
  assert(ncrpTotal() === ncrpBefore, 'NCRP sigue completo con CSN pendiente')
  await click('Restaurar valores CSN')
  await click('Calcular CSN y NCRP')
  assert(csnTotal() === csnInitial, 'restaurar CSN recupera el cálculo')
  await selectValue('Uso del espacio CSN · P1', 'partial')
  assert(calculationInput('Ocupación T · CSN · P1').value === '0.25', 'ocupación parcial CSN = 1/4')
  assert(calculationInput('Ocupación T · NCRP · P1').value === '0.2', 'ocupación NCRP sigue independiente')
  await selectValue('Perfil inicial CSN 5.11', 'radiography-125')
  assert(calculationInput('Carga total del equipo · CSN').value === '80', 'cambiar perfil actualiza W')
  assert(calculationInput('Rendimiento primario · Orientación 1').value === '15', 'cambiar perfil actualiza G')
  assert(calculationInput('Ocupación T · CSN · P1').value === '0.25', 'se conserva la ocupación seleccionada')
  await click('Calcular CSN y NCRP')
  assert(csnTotal() !== 'Pendiente', 'el perfil de 125 kVp calcula')
  stage('dimensionamiento: espesor necesario, material, objetivo P y preblindaje')
  const sizing = () => ncrpResult().querySelector('.shielding-sizing')
  const added = () => fromSpanish(sizing().querySelector('.shielding-sizing-value strong')?.textContent.match(/[\d.,]+/)?.[0])
  assert(sizing().textContent.includes('P = 0,02'), 'el punto nace con el objetivo de zona no controlada')
  const inLead = added()
  assert(inLead > 0 && sizing().textContent.includes('mm de plomo'), 'espesor necesario en plomo')
  assert(csnMethodResult().querySelector('.shielding-sizing'), 'CSN también muestra el espesor necesario')
  await selectValue('Preblindaje · Orientación 1', 'receptor')
  assert(!document.querySelector('.shielding-calculation-results'), 'el preblindaje invalida el resultado')
  await click('Calcular CSN y NCRP')
  assert(added() <= inLead, 'el preblindaje nunca aumenta el espesor')
  await selectValue('Zona del objetivo de diseño · P1', 'controlled')
  await click('Calcular CSN y NCRP')
  assert(sizing().textContent.includes('P = 0,1') && (!added() || added() < inLead), 'un objetivo mayor pide menos espesor')
  await selectValue('Material del espesor adicional', 'concrete')
  assert(!document.querySelector('.shielding-calculation-results'), 'cambiar el material invalida el resultado')
  await field('Objetivo de diseño P · P1', '0.001')
  await click('Calcular CSN y NCRP')
  assert(sizing().textContent.includes('mm de hormigón'), 'espesor necesario en hormigón')
  await field('Objetivo de diseño P · P1', '')
  await click('Calcular CSN y NCRP')
  assert(sizing().textContent.includes('Dimensionamiento pendiente') && !sizing().querySelector('.shielding-sizing-value'), 'sin P no hay espesor')
  brokenNumbers('dimensionamiento')
  await access({ loading: false, isAdmin: false, user: null }); await access(owner)
  assertEmpty()
}
const shieldingLabels = () => [...document.querySelectorAll('[data-entity="wall"] text')].map(t => t.textContent).filter(t => /Pb|Hormigón/.test(t))
const barrierRegression = async () => {
  stage('blindaje declarado en sala, pared y barrera')
  await click('Sala rectangular')
  await point(.2, .2); await point(.6, .7)
  await click('Añadir blindaje')
  assert(shieldingLabels().length === 4, 'el blindaje de la sala llega a sus cuatro paredes')
  assert(shieldingLabels().every(t => t.includes('pendiente')), 'el espesor no se supone')
  await field('Espesor (mm) · Sala 1 · capa 1', '2')
  assert(shieldingLabels().every(t => t === 'Pb 2 mm'), 'editar la sala actualiza las cuatro paredes')
  await click('Pared 1')
  await field('Espesor (mm) · Pared 1 · capa 1', '3')
  await click('Sala 1')
  await field('Espesor (mm) · Sala 1 · capa 1', '2.5')
  assert(shieldingLabels().filter(t => t === 'Pb 3 mm').length === 1, 'la pared editada conserva su valor')
  assert(shieldingLabels().filter(t => t === 'Pb 2,5 mm').length === 3, 'el resto sigue a la sala')
  await click('Barrera blindada')
  await field('Espesor (mm) · nueva barrera', '1.5')
  await point(.8, .2); await point(.8, .7)
  assert(shieldingLabels().includes('Pb 1,5 mm'), 'la barrera nace con su capa')
  await click('Deshacer')
  assert(!shieldingLabels().includes('Pb 1,5 mm'), 'la barrera se puede deshacer')
  await access({ loading: false, isAdmin: false, user: null }); await access(owner)
  assertEmpty()
}
// Equipment whose primary beam does not travel in the plan (NCRP 147). Every expected value below is written out as
// NCRP arithmetic on the positions that were actually drawn (read back from the SVG, in scene metres), never from an app helper.
const pointEquipmentRegression = async () => {
  stage('equipo sin haz en planta: herramienta T, TC por el método DLP y CSN pendiente')
  window.addEventListener('error', collectUncaught)
  await click('Equipo sin haz en planta')
  assert(document.querySelector('.sh-canvas--equipment'), 'la herramienta T queda activa con cursor de colocación')
  const kind = [...document.querySelectorAll('select')].find(el => el.getAttribute('aria-label') === 'Tipo de equipo sin haz en planta')
  assert(kind && kind.value === 'ct', 'el equipo sin haz empieza por el TC')
  assert([...kind.options].map(o => o.value).sort().join() === 'ct,mammography,rad-other,rf-fluoroscopy,rf-radiographic,telemando',
    'el selector ofrece los perfiles sin haz y el telemando compuesto')
  await key('Escape')
  assert(pressed('Seleccionar') && !pressed('Equipo sin haz en planta'), 'Esc devuelve a seleccionar')
  await key('t')
  assert(pressed('Equipo sin haz en planta'), 'la tecla T activa la herramienta')
  const spot = await point(.3, .5)
  const ring = document.querySelector('.sh-point-equipment .sh-point-ring')
  assert(ring, 'el TC se dibuja como equipo sin haz en planta')
  samePoint(centre(ring), spot, 'el marcador del TC está donde se pulsó')
  assert(document.querySelector('.sh-point-equipment').dataset.entity === 'configuration', 'el marcador sigue las convenciones de entidad')
  assert(document.querySelector('.sh-point-badge').textContent === 'TC' && document.querySelector('.sh-point-bore'), 'insignia TC y anillo de gantry')
  assert(equipmentGroups().length === 1 && equipmentGroups()[0].querySelector('title').textContent === 'TC 1', 'el primer TC se llama TC 1')
  assert(!document.querySelector('.sh-canvas-beam') && !document.querySelector('[data-handle="source"]') && !document.querySelector('[data-handle="target"]'),
    'sin haz, foco ni dirección para equipo sin haz, aunque sea la configuración activa')
  assert(document.querySelector('[data-handle="patient"]'), 'el equipo seleccionado tiene tirador de posición')
  assert(button('Equipo').getAttribute('aria-current') === 'step', 'colocar el equipo lleva al paso Equipo')
  assert(document.body.textContent.includes('Equipo RX · TC'), 'el inspector muestra la modalidad')
  assert(!calculationInput('Apertura del haz en planta (°)') && !calculationInput('Carga de trabajo (%)'), 'sin apertura ni porcentaje CSN para el equipo sin haz')
  assert(!button('Mover entrada al paciente') && !button('Situar entrada al paciente'), 'sin entrada del haz en el paciente')
  assert(document.body.textContent.includes('Primaria interceptada por el receptor de imagen o el gantry'), 'el inspector explica que la primaria no se evalúa')
  assert(calculationInput('X del equipo (m)') && calculationInput('Y del equipo (m)'), 'la posición del equipo se puede leer y corregir')
  assert(!document.querySelector('.sh-distribution') && document.body.textContent.includes('no entra en el reparto de carga CSN'),
    'el reparto de carga CSN no cuenta el equipo sin haz')
  brokenNumbers('TC sin resultados')
  await click('Punto de cálculo'); await point(.75, .5)
  const target = calculationPointCentre()
  // Fit-to-content frames every position that exists: the equipment's own, since it has no source or target.
  await click('Ajustar plano')
  const framed = document.querySelector('.sh-canvas').viewBox.baseVal
  const fitWidth = Math.max(2, Math.abs(target.x - spot.x)), fitHeight = Math.max(2, Math.abs(target.y - spot.y))
  assert(Math.abs(framed.x - (Math.min(spot.x, target.x) - fitWidth * .12)) < 1e-6 && Math.abs(framed.width - fitWidth * 1.24) < 1e-6
    && Math.abs(framed.y - (Math.min(spot.y, target.y) - fitHeight * .12)) < 1e-6 && Math.abs(framed.height - fitHeight * 1.24) < 1e-6,
    'Ajustar plano encuadra el equipo sin haz y el punto')
  assertNoUncaught('ajustar el plano con equipo sin haz')
  await click('Resultados'); await click('Calcular CSN y NCRP')
  const d = distanceBetween(equipmentCentre('TC 1'), target)
  // NCRP 147 §5.6.1, eq. 5.10: K1 = factor · kappa · DLP · (1 + 0.4) per procedure at 1 m; body 150/week with factor 1.2, head 30/week; T = 1.
  const ct = (150 * 1.2 * 3e-4 * 550 * 1.4 + 30 * 9e-5 * 1200 * 1.4) / d ** 2
  assert(showsValue(ncrpTotal(), ct), `TC: NCRP = (150·1,2·3e-4·550·1,4 + 30·9e-5·1200·1,4) / d² = ${ct} y se muestra ${ncrpTotal()}`)
  assert(ncrpResult().querySelector('dd').textContent === '0', 'la primaria del equipo sin haz es un cero explícito')
  assert(!ncrpResult().querySelector('.shielding-missing-data'), 'el TC con valores de NCRP calcula sin datos pendientes')
  const csn = csnMethodResult()
  assert(csn.querySelector('dd:last-of-type strong').textContent === 'Pendiente', 'CSN queda pendiente con equipo sin haz')
  assert(csn.querySelector('.shielding-missing-data').textContent.includes('este taller no modela equipos sin haz en planta'), 'CSN muestra el motivo del equipo sin haz')
  assert(csn.querySelector('.shielding-result-hint').textContent.includes('no modela TC, mamografía, escopia ni haz vertical'), 'el aviso CSN nombra TC, mamografía, escopia y haz vertical')
  const detail = ncrpResult().querySelector('.shielding-calculation-detail').textContent
  assert(detail.includes('Equipo sin haz en planta: solo secundaria desde su posición'), 'el detalle explica que solo hay secundaria')
  assert(detail.includes(`(d = ${new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 }).format(d)} m)`), 'el detalle da la distancia equipo-punto')
  assert(detail.includes('Primaria interceptada por el receptor de imagen o el gantry'), 'el detalle repite la nota de primaria')
  const body = /Cuerpo: ([\d.,E-]+) mGy\/semana/.exec(detail), head = /Cabeza: ([\d.,E-]+) mGy\/semana/.exec(detail)
  assert(body && head && showsValue(body[1], 150 * 1.2 * 3e-4 * 550 * 1.4 / d ** 2) && showsValue(head[1], 30 * 9e-5 * 1200 * 1.4 / d ** 2),
    'el detalle del TC lista la aportación semanal de cada grupo')
  const canvasTotal = /^NCRP ([\d.,E-]+) /.exec(canvasTotals()[0] ?? '')
  assert(canvasTotal && showsValue(canvasTotal[1], ct, 3), 'el total NCRP del TC se ve junto al punto en el plano')
  await everyStep('TC con resultados')

  stage('equipo sin haz: un punto de cálculo sobre el equipo no da un total')
  // The stored coordinates are the rendered ones: typed back in full precision they make the distance exactly zero.
  const stored = equipmentCentre('TC 1')
  await click('Equipo'); await click('P1')
  // The field shows 7 digits: typing the same text is no change for React and would leave a coordinate ~1e-15 m away.
  await field('X del punto (m)', String(stored.x + 1)); await field('X del punto (m)', String(stored.x))
  await field('Y del punto (m)', String(stored.y + 1)); await field('Y del punto (m)', String(stored.y))
  samePoint(calculationPointCentre(), stored, 'el punto de cálculo queda sobre el equipo')
  await click('Resultados'); await click('Calcular CSN y NCRP')
  assert(ncrpTotal() === 'Pendiente', 'un punto sobre el equipo no produce un total NCRP')
  assert(ncrpResult().querySelector('.shielding-missing-data').textContent.includes('Distancia equipo-punto'), 'se explica que las posiciones deben ser distintas')
  assert(canvasTotals().length === 1 && canvasTotals()[0].startsWith('NCRP — '), 'el plano muestra el total pendiente, no un número')
  brokenNumbers('punto sobre el equipo')
  for (let edit = 0; edit < 4; edit++) await click('Deshacer')
  samePoint(calculationPointCentre(), target, 'deshacer devuelve el punto de cálculo a su sitio')

  stage('TC: DLP vacío queda pendiente, κ exige confirmar de nuevo y restaurar recupera el valor')
  await click('Resultados')
  await act(async () => document.querySelector('.shielding-calculation-inputs>summary').click())
  assert(document.querySelector('.shielding-profile-total').textContent.includes('Cabeza = 30') && document.querySelector('.shielding-profile-total').textContent.includes('Cuerpo = 150'),
    'el total del perfil TC suma las exploraciones por grupo')
  await field('DLP · Cuerpo · TC 1', '')
  assert(!document.querySelector('.shielding-calculation-results'), 'editar el DLP invalida el resultado')
  assert(calculationInput('DLP · Cabeza · TC 1').value === '1200', 'el otro grupo conserva su DLP')
  await click('Calcular CSN y NCRP')
  assert(ncrpTotal() === 'Pendiente', 'borrar el DLP de cuerpo no lo rellena')
  assert(ncrpResult().querySelector('.shielding-missing-data').textContent.includes('Cuerpo: DLP por procedimiento'), 'se señala el DLP que falta')
  assert(document.body.textContent.includes('K¹ secundaria por exploración a 1 m: Pendiente'), 'la K¹ por exploración del grupo vacío queda pendiente')
  await click('Restaurar valores NCRP'); await click('Calcular CSN y NCRP')
  assert(showsValue(ncrpTotal(), ct), 'restaurar el perfil recupera el resultado del TC')
  // Kappa measured by NCRP no longer applies once edited: it must be confirmed again before it computes.
  await field('κ · Cuerpo · TC 1', '0.00033')
  await click('Calcular CSN y NCRP')
  assert(ncrpTotal() === 'Pendiente' && ncrpResult().querySelector('.shielding-missing-data').textContent.includes('Confirma que κ y el factor de dispersión del TC'),
    'editar κ exige confirmar la envolvente de nuevo')
  await toggle('Confirmar envolvente secundaria NCRP · TC 1')
  await click('Calcular CSN y NCRP')
  const editedKappa = (150 * 1.2 * 3.3e-4 * 550 * 1.4 + 30 * 9e-5 * 1200 * 1.4) / d ** 2
  assert(showsValue(ncrpTotal(), editedKappa), 'con κ = 3,3e-4 confirmado, el cuerpo cambia el total')
  await click('Restaurar valores NCRP')
  // Zero head procedures is a valid declaration (manual workload); the automatic share brings the example back.
  await field('Exploraciones/semana · Cabeza · TC 1', '0')
  assert(!document.querySelector('input[aria-label="Reparto automático NCRP · TC 1"]').checked, 'editar las exploraciones pasa a reparto manual')
  await click('Calcular CSN y NCRP')
  assert(showsValue(ncrpTotal(), 150 * 1.2 * 3e-4 * 550 * 1.4 / d ** 2), 'sin exploraciones de cabeza solo cuenta el cuerpo')
  await toggle('Reparto automático NCRP · TC 1')
  assert(calculationInput('Exploraciones/semana · Cabeza · TC 1').value === '30', 'el reparto automático recupera las 30 exploraciones de cabeza')
  await click('Calcular CSN y NCRP')
  assert(showsValue(ncrpTotal(), ct), 'el TC vuelve a su resultado inicial')

  stage('selector NCRP por geometría y mamógrafo')
  const presetSelector = name => [...document.querySelectorAll('select')].find(el => el.getAttribute('aria-label') === `Perfil inicial NCRP · ${name}`)
  assert([...presetSelector('TC 1').options].map(o => o.value).sort().join() === 'ct,mammography,rad-other,rf-fluoroscopy,rf-radiographic',
    'el TC solo ofrece perfiles de equipo sin haz en planta')
  assert(![...presetSelector('TC 1').options].some(o => /bucky|tórax|otras direcciones/.test(o.textContent)), 'ningún perfil de haz dibujado para equipo sin haz')
  await selectValue('Perfil inicial NCRP · TC 1', 'mammography')
  // An automatic name follows the new type, so results never call a mammography unit "TC 1".
  assert(!presetSelector('TC 1') && equipmentGroups()[0].querySelector('title').textContent === 'Mamógrafo 1', 'cambiar el tipo renombra «TC 1» a «Mamógrafo 1»')
  assert(calculationInput('Pacientes de esta configuración · Mamógrafo 1').value === '80', 'el mamógrafo parte de 80 pacientes/semana')
  assert(calculationInput('K¹ secundaria total a 1 m · Mamógrafo 1').value === '0.036', 'K¹ secundaria del mamógrafo a 1 m del isocentro')
  assert(!calculationInput('K¹ primaria a 1 m · Mamógrafo 1') && !calculationInput('DLP · Cuerpo · Mamógrafo 1'), 'sin K¹ primaria ni grupos de TC')
  const help = presetSelector('Mamógrafo 1').closest('.shielding-preset').textContent
  assert(help.includes('Referencia: 80 pacientes/semana (tabla 4.3)') && help.includes('3,6·10⁻²') && !/undefined|NaN/.test(help),
    'el texto de referencia del mamógrafo no muestra campos que no existen')
  await click('Calcular CSN y NCRP')
  // NCRP 147 §5.5 and Table 4.7 note f: 3.6e-2 mGy per patient at 1 m from the isocentre for every barrier, 80 patients/week.
  assert(showsValue(ncrpTotal(), 80 * 0.036 / d ** 2), `mamógrafo: 80 · 0,036 / d² = ${80 * 0.036 / d ** 2} y se muestra ${ncrpTotal()}`)

  stage('equipo sin haz: borrar, deshacer y rehacer')
  await click('Equipo'); await click('Mamógrafo 1')
  await click('Eliminar equipo')
  assert(equipmentGroups().length === 0, 'eliminar el equipo quita su marcador')
  brokenNumbers('tras eliminar el equipo')
  await click('Deshacer')
  assert(equipmentGroups().length === 1 && equipmentGroups()[0].querySelector('.sh-point-badge').textContent === 'MG', 'deshacer devuelve el mamógrafo')
  await click('Rehacer')
  assert(equipmentGroups().length === 0, 'rehacer lo vuelve a quitar')

  stage('telemando compuesto: escopia y grafía vertical en un solo paso')
  await click('Equipo sin haz en planta')
  await selectValue('Tipo de equipo sin haz en planta', 'telemando')
  assert(document.body.textContent.includes('Crea dos equipos en el mismo punto'), 'el telemando compuesto explica lo que crea')
  const telemando = await point(.3, .25)
  assert(equipmentGroups().length === 2, 'un clic crea las dos configuraciones del telemando')
  assert(equipmentGroups().map(group => group.querySelector('title').textContent).sort().join() === 'Escopia 1,Grafía vertical 1', 'nombres por modalidad')
  assert(equipmentGroups().map(group => group.querySelector('.sh-point-badge').textContent).sort().join() === 'RF,RX↓', 'insignias RF y RX↓')
  samePoint(equipmentCentre('Escopia 1'), telemando, 'la escopia está en el punto pulsado')
  samePoint(equipmentCentre('Grafía vertical 1'), telemando, 'la grafía vertical comparte la posición')
  assert(document.querySelectorAll('.sh-point-stack').length === 1 && document.querySelector('.sh-point-stack').textContent === '2', 'una insignia avisa de los dos equipos apilados')
  await click('Resultados'); await click('Calcular CSN y NCRP')
  const d2 = distanceBetween(equipmentCentre('Escopia 1'), calculationPointCentre())
  // NCRP 147 Table 4.3 and 4.7: fluoroscopy tube 20 patients/week × 0.46 mGy; radiographic tube (vertical beam) 25 × 0.04 mGy; T = 1.
  const telemandoTotal = (20 * 0.46 + 25 * 0.04) / d2 ** 2
  assert(showsValue(ncrpTotal(), telemandoTotal), `telemando: (20·0,46 + 25·0,04) / d² = ${telemandoTotal} y se muestra ${ncrpTotal()}`)
  const totals = [...document.querySelectorAll('.shielding-profile-total')].map(el => el.textContent)
  assert(totals.some(text => text.includes('Telemando / R&F · escopia') && text.includes('suma N = 20')), 'perfil de escopia: N = 20')
  assert(totals.some(text => text.includes('Telemando / R&F · grafía con haz vertical') && text.includes('suma N = 25')), 'perfil de grafía vertical: N = 25')
  assert(ncrpResult().querySelector('.shielding-calculation-detail').textContent.includes('Haz vertical hacia la mesa y el suelo'), 'la grafía vertical explica su primaria')
  assert(document.body.textContent.includes('NCRP 147 §5.4 supone un tubo de escopia bajo la mesa'), 'los perfiles R&F advierten de la posición del tubo')
  await everyStep('telemando')
  // A second telemando: names continue the numbering and each profile splits its N between the two rooms.
  await click('Equipo sin haz en planta')
  assert([...document.querySelectorAll('select')].some(el => el.getAttribute('aria-label') === 'Tipo de equipo sin haz en planta'),
    'elegir la herramienta desde Resultados deja a la vista el tipo de equipo')
  await point(.6, .25)
  assert(equipmentGroups().map(group => group.querySelector('title').textContent).sort().join() === 'Escopia 1,Escopia 2,Grafía vertical 1,Grafía vertical 2',
    'el segundo telemando continúa la numeración')
  await click('Resultados'); await click('Calcular CSN y NCRP')
  const d3 = distanceBetween(equipmentCentre('Escopia 2'), calculationPointCentre())
  // Two rooms: fluoroscopy 20/2 = 10 patients and vertical radiography 25/2 = 12.5 patients each, K1 0.46 and 0.04 mGy, T = 1.
  const twoRooms = (10 * 0.46 + 12.5 * 0.04) * (1 / d2 ** 2 + 1 / d3 ** 2)
  assert(showsValue(ncrpTotal(), twoRooms), `dos telemandos: (10·0,46 + 12,5·0,04)·(1/d₁² + 1/d₂²) = ${twoRooms} y se muestra ${ncrpTotal()}`)
  // Deleting one tube hands its N back to the survivors: the lone fluoroscopy tube returns to 20, the two vertical tubes still share 25.
  await click('Equipo'); await click('Escopia 2'); await key('Delete')
  assert(equipmentGroups().length === 3 && !equipmentNamed('Escopia 2') && equipmentNamed('Grafía vertical 2'), 'Supr elimina solo el equipo seleccionado')
  await click('Resultados')
  assert(calculationInput('Pacientes de esta configuración · Escopia 1').value === '20', 'al borrar la otra escopia, la que queda recupera su N completo')
  assert(calculationInput('Pacientes de esta configuración · Grafía vertical 1').value === '12.5', 'las dos grafías verticales siguen repartiendo su N')
  await click('Calcular CSN y NCRP')
  const afterDelete = 20 * 0.46 / d2 ** 2 + 12.5 * 0.04 / d2 ** 2 + 12.5 * 0.04 / d3 ** 2
  assert(showsValue(ncrpTotal(), afterDelete), `tras borrar una escopia: 20·0,46/d₁² + 12,5·0,04/d₁² + 12,5·0,04/d₂² = ${afterDelete} y se muestra ${ncrpTotal()}`)
  await click('Deshacer'); await click('Deshacer')
  assert(equipmentGroups().length === 2 && equipmentNamed('Escopia 1') && !equipmentNamed('Escopia 2'), 'dos Deshacer devuelven la escopia borrada y retiran el segundo telemando')

  stage('telemando: un Deshacer, arrastre del cuerpo y del tirador, y Supr')
  await click('Deshacer')
  assert(equipmentGroups().length === 0, 'un solo Deshacer retira los dos equipos del telemando')
  await click('Rehacer')
  assert(equipmentGroups().length === 2, 'Rehacer devuelve los dos equipos')
  await click('Resultados'); await click('Calcular CSN y NCRP')
  assert(canvasTotals().length === 1 && !canvasTotals()[0].startsWith('NCRP —'), 'el resultado se ve junto al punto antes de mover')
  const start = equipmentCentre('Escopia 1')
  const moved = { x: start.x + .6, y: start.y + .4 }
  await entityPointer(equipmentNamed('Escopia 1').querySelector('.sh-point-ring'), start, moved)
  samePoint(equipmentCentre('Escopia 1'), moved, 'arrastrar el cuerpo mueve el equipo')
  samePoint(equipmentCentre('Grafía vertical 1'), start, 'el otro tubo no se mueve con él')
  assert(canvasTotals().length === 0 && !document.querySelector('.shielding-calculation-results'), 'mover el equipo invalida los resultados')
  assert(!document.querySelector('.sh-canvas-beam') && !document.querySelector('[data-handle="source"]') && !document.querySelector('[data-handle="target"]'),
    'mover el equipo no crea foco, dirección ni haz')
  assert(!document.querySelector('.sh-point-stack'), 'al separarse dejan de apilarse')
  const handle = equipmentNamed('Escopia 1').querySelector('[data-handle="patient"]')
  assert(handle, 'el equipo seleccionado muestra su tirador')
  // Like every other handle, it follows the pointer: grabbing it off-centre still leaves the equipment under the pointer.
  const grabbed = { x: moved.x + .08, y: moved.y - .05 }, moved2 = { x: moved.x - .3, y: moved.y + .5 }
  await entityPointer(handle, grabbed, moved2)
  samePoint(equipmentCentre('Escopia 1'), moved2, 'arrastrar el tirador sitúa el equipo bajo el puntero')
  await click('Calcular CSN y NCRP')
  // The fluoroscopy tube moved, the vertical radiographic tube did not: each keeps its own N × K1 / d².
  const separated = 20 * 0.46 / distanceBetween(moved2, calculationPointCentre()) ** 2 + 25 * 0.04 / distanceBetween(start, calculationPointCentre()) ** 2
  assert(showsValue(ncrpTotal(), separated), `tras mover la escopia: 20·0,46/d₁² + 25·0,04/d₂² = ${separated} y se muestra ${ncrpTotal()}`)
  await click('Equipo')
  await key('Delete')
  assert(equipmentGroups().length === 1 && equipmentNamed('Grafía vertical 1'), 'Supr elimina el equipo seleccionado')
  await click('Deshacer')
  assert(equipmentGroups().length === 2, 'deshacer recupera el equipo eliminado')

  stage('orientación dibujada junto a equipo sin haz: reparto CSN solo entre haces')
  await click('Orientación del equipo')
  await point(.5, .75); await point(.7, .75)
  assert(document.querySelector('.sh-canvas-beam path'), 'la orientación dibujada conserva su haz')
  assert(document.querySelector('[data-entity="configuration"] title') && [...document.querySelectorAll('[data-entity="configuration"] title')].some(t => t.textContent === 'Orientación 1'),
    'la primera orientación dibujada es Orientación 1 aunque ya haya equipo sin haz')
  assert(document.querySelectorAll('.sh-point-equipment').length === 2, 'el equipo sin haz sigue en el plano')
  await selectValue('Perfil inicial CSN 5.11', 'radiography-100')
  assert(document.querySelector('.sh-distribution.is-complete'), 'un solo haz suma el 100 % aunque haya equipo sin haz')
  // Selecting equipment without a beam must not hide the beam of the drawn orientation.
  await entityPointer(equipmentNamed('Escopia 1').querySelector('.sh-point-ring'), equipmentCentre('Escopia 1'))
  assert(document.querySelector('[data-entity="configuration"][data-geometry="point"] [data-handle="patient"]'), 'el equipo sin haz queda seleccionado')
  assert(document.querySelector('.sh-canvas-beam path'), 'seleccionar equipo sin haz no esconde el haz de la orientación dibujada')
  await click('Resultados'); await click('Calcular CSN y NCRP')
  assert(ncrpTotal() !== 'Pendiente', 'NCRP suma orientaciones y equipo sin haz')
  assert(csnMethodResult().querySelector('dd:last-of-type strong').textContent === 'Pendiente', 'CSN sigue pendiente mientras haya equipo sin haz')
  assert(document.querySelector('.shielding-profile-total') && !/undefined|NaN/.test(document.querySelector('.shielding-calculation-inputs').textContent), 'las orientaciones y los equipos conviven en los datos')
  await everyStep('orientación y equipo sin haz')
  assertNoUncaught('equipo sin haz en planta')
  window.removeEventListener('error', collectUncaught)
  await access({ loading: false, isAdmin: false, user: null }); await access(owner)
  assertEmpty()
}
// Point equipment on a plan: drawing waits for calibration, and recalibrating rescales its position.
const pointEquipmentOnPlan = async () => {
  stage('equipo sin haz en planta sobre un plano calibrado y recalibrado')
  uncaught.length = 0
  window.addEventListener('error', collectUncaught)
  await click('Equipo sin haz en planta')
  await selectValue('Tipo de equipo sin haz en planta', 'mammography')
  await point(.4, .3)
  assert(equipmentGroups().length === 1 && equipmentGroups()[0].querySelector('.sh-point-badge').textContent === 'MG', 'el mamógrafo se coloca sobre el plano calibrado')
  await click('Punto de cálculo'); await point(.8, .75)
  await everyStep('mamógrafo sobre plano')
  await click('Calcular CSN y NCRP')
  const before = equipmentCentre('Mamógrafo 1'), widthBefore = Number(document.querySelector('.sh-canvas-background').getAttribute('width'))
  assert(showsValue(ncrpTotal(), 80 * 0.036 / distanceBetween(before, calculationPointCentre()) ** 2), 'el mamógrafo calcula sobre el plano')
  await click('Plano')
  await calibrate(4)
  const ratio = Number(document.querySelector('.sh-canvas-background').getAttribute('width')) / widthBefore
  samePoint(equipmentCentre('Mamógrafo 1'), { x: before.x * ratio, y: before.y * ratio }, 'recalibrar escala también la posición del equipo')
  assert(!document.querySelector('[role="alert"]'), 'recalibrar con equipo sin haz no deja ningún error en pantalla')
  assertNoUncaught('recalibrar con equipo sin haz')
  brokenNumbers('equipo sin haz tras recalibrar')
  await everyStep('equipo sin haz tras recalibrar')
  await click('Calcular CSN y NCRP')
  assert(showsValue(ncrpTotal(), 80 * 0.036 / distanceBetween(equipmentCentre('Mamógrafo 1'), calculationPointCentre()) ** 2), 'el resultado sigue las nuevas medidas')
  await click('Deshacer')
  samePoint(equipmentCentre('Mamógrafo 1'), before, 'deshacer la calibración devuelve la posición del equipo')
  brokenNumbers('equipo sin haz tras deshacer')
  assertNoUncaught('equipo sin haz sobre el plano')
  window.removeEventListener('error', collectUncaught)
}
// ---- Barriers that attenuate: NCRP 147 Archer fits through the layers declared on the barriers each ray crosses ----
// Every expected value is NCRP arithmetic typed here, never an app helper: eq. A.2 (printed p. 117) with the fitting
// parameters [α (mm⁻¹), β (mm⁻¹), γ] printed in the tables, on distances read back from the SVG.
const archer = ([alpha, beta, gamma], x) => ((1 + beta / alpha) * Math.exp(alpha * gamma * x) - beta / alpha) ** (-1 / gamma)
// Eq. A.3 (p. 117): the thickness of that material that transmits B.
const archerThickness = ([alpha, beta, gamma], b) => Math.log((b ** -gamma + beta / alpha) / (1 + beta / alpha)) / (alpha * gamma)
const FIT = {
  primaryLead: [2.264, 13.08, 0.5600], // Table B.1, Rad Room (chest bucky), lead, p. 133
  primaryConcrete: [3.552e-2, 1.177e-1, 6.007e-1], // Table B.1, Rad Room (chest bucky), concrete, p. 133
  secondaryLead: [2.256, 13.80, 0.8837], // Table C.1, Rad Room (chest bucky), lead, p. 147
  secondaryConcrete: [3.560e-2, 1.079e-1, 7.705e-1], // Table C.1, Rad Room (chest bucky), concrete, p. 147
  ct140Lead: [2.009, 3.99, 0.342], // Fig. A.2 inset, CT 140 kVp, lead, p. 123
  ct120Lead: [2.246, 5.73, 0.547], // Fig. A.2 inset, CT 120 kVp, lead, p. 123
  a1Lead100: [2.500, 15.28, 0.7557], // Table A.1, 100 kVp, lead, p. 119
  a1Lead125: [2.219, 7.923, 0.5386], // Table A.1, 125 kVp, lead, p. 119
}
const A1_LEAD_150_ALPHA = 1.757 // Table A.1, 150 kVp, lead, p. 119: leakage is exp(−α·x) with it (eq. C.8, p. 139)
const shieldedOf = method => method?.querySelector('.shielding-column--shielded')
const shieldedValues = method => [...shieldedOf(method).querySelectorAll('dd')].map(dd => dd.textContent)
const shieldedTotal = method => shieldedOf(method)?.querySelector('dd:last-of-type strong')?.textContent
const selectNamed = label => [...document.querySelectorAll('select')].find(el => el.getAttribute('aria-label') === label)
const orientation = (a, b, c) => Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x))
const crossesWall = (from, to, wall) => orientation(from, to, wall.start) * orientation(from, to, wall.end) < 0 && orientation(wall.start, wall.end, from) * orientation(wall.start, wall.end, to) < 0
const wallsCrossedBy = (from, to) => [...document.querySelectorAll('[data-entity="wall"]')]
  .map(group => ({ name: group.querySelector('title').textContent.split(' · ')[0], ...wallGeometry(group.dataset.id) }))
  .filter(wall => crossesWall(from, to, wall)).map(wall => wall.name)
const pathBText = item => /B = ([\d.,E-]+)/.exec(item.textContent)?.[1]
const openInputs = () => act(async () => document.querySelector('.shielding-calculation-inputs>summary').click())
const calculateAgain = async () => { await click('Resultados'); await click('Calcular CSN y NCRP') }
// The room-wide layer of «Sala 1» is edited from the Plano step; the result is recalculated afterwards.
const editRoomLayer = async edit => { await click('Plano'); await click('Sala 1'); await edit(); await calculateAgain() }
const roomLayerMaterial = 'Material · Sala 1 · capa 1'
const roomLayerThickness = 'Espesor (mm) · Sala 1 · capa 1'

// A 4,8 × 4 m room, a chest-bucky orientation inside it aimed at its right wall and a point 2,4 m outside that wall on the beam axis:
// the point is inside the 13,4° beam and both the focus and the patient reach it through that single wall.
const buckyBehindRoom = async () => {
  await click('Sala rectangular'); await point(.2, .2); await point(.6, .7)
  await click('Orientación del equipo'); await point(.4, .4); await point(.52, .4)
  const focus = centre(document.querySelector('[data-handle="source"]')), patient = centre(document.querySelector('[data-handle="patient"]'))
  await click('Punto de cálculo'); await point(.8, .4)
  return { focus, patient, target: calculationPointCentre() }
}
const shieldedBuckyRegression = async () => {
  stage('con blindaje: bucky tras una sala con plomo, valores de Archer, etiqueta del plano y deshacer')
  uncaught.length = 0
  window.addEventListener('error', collectUncaught)
  const { focus, patient, target } = await buckyBehindRoom()
  const df = distanceBetween(focus, target), dp = distanceBetween(patient, target), dfp = distanceBetween(focus, patient)
  assert(dp < df, 'el paciente queda más cerca del punto que el foco')
  // NCRP 147 Table 4.7, Rad Room (chest bucky): K1 primary 2,3 mGy and K1 secondary 7,3e-3 mGy per patient at 1 m, N = 120/week, T = 1;
  // the secondary uses the shorter of the focus and patient distances.
  const primary = 2.3 * 120 / df ** 2, secondary = 0.0073 * 120 / dp ** 2
  const wall = wallsCrossedBy(focus, target)
  assert(wall.length === 1 && wallsCrossedBy(patient, target).join() === wall.join(), 'el foco y el paciente cruzan la misma pared para llegar al punto')

  await click('Resultados'); await click('Calcular CSN y NCRP')
  assert(!shieldedOf(ncrpResult()) && document.querySelector('.shielding-no-layers'), 'sin capas hay una sola columna y un aviso para declararlas')
  assert(showsValue(ncrpTotal(), primary + secondary), `sin blindaje: 2,3·120/d² + 0,0073·120/d² = ${primary + secondary} y se muestra ${ncrpTotal()}`)
  const plainLabel = canvasTotals()[0]
  assert(plainLabel && !plainLabel.includes('blindaje'), 'sin capas la etiqueta del plano no habla de blindaje')
  brokenNumbers('bucky sin capas')

  // Lead 1 mm on the whole room: primary through Table B.1 and secondary through Table C.1, each times the unshielded kerma.
  await click('Plano'); await click('Sala 1'); await click('Añadir blindaje')
  assert(document.body.textContent.includes('atenúa el resultado con blindaje'), 'el editor dice que el blindaje atenúa el resultado con blindaje')
  await field(roomLayerThickness, '1')
  await calculateAgain()
  const bPrimary = archer(FIT.primaryLead, 1), bSecondary = archer(FIT.secondaryLead, 1)
  const ncrp = ncrpResult()
  assert(shieldedOf(ncrp)?.querySelector('h5').textContent === 'Con blindaje' && !document.querySelector('.shielding-no-layers'), 'con capas aparece la columna «Con blindaje»')
  const [shownPrimary, shownSecondary, shownTotal] = shieldedValues(ncrp)
  assert(showsValue(shownPrimary, primary * bPrimary), `primaria con blindaje: ${primary} · B(1 mm Pb) ${bPrimary} = ${primary * bPrimary} y se muestra ${shownPrimary}`)
  assert(showsValue(shownSecondary, secondary * bSecondary), `secundaria con blindaje: ${secondary} · B(1 mm Pb) ${bSecondary} = ${secondary * bSecondary} y se muestra ${shownSecondary}`)
  assert(showsValue(shownTotal, primary * bPrimary + secondary * bSecondary), `total con blindaje ${primary * bPrimary + secondary * bSecondary} y se muestra ${shownTotal}`)
  assert(showsValue(ncrpTotal(), primary + secondary), 'declarar capas no cambia el resultado sin blindaje')
  const paths = [...ncrp.querySelectorAll('.shielding-paths li')]
  assert(paths.length === 3, 'la orientación lista la primaria desde el foco y la secundaria desde el foco y desde el paciente')
  assert(paths[0].textContent.startsWith('Primaria · Foco → punto') && paths[1].textContent.startsWith('Secundaria · Foco → punto')
    && paths[2].textContent.startsWith('Secundaria · Paciente → punto'), 'cada trayectoria dice su contribución y su origen')
  assert(paths.every(item => item.textContent.includes(`«${wall[0]}» Pb 1 mm`) && item.textContent.includes('equivalente en plomo 1 mm Pb')), 'cada trayectoria nombra la pared que cruza, su capa y el equivalente en plomo')
  assert(showsValue(pathBText(paths[0]), bPrimary) && showsValue(pathBText(paths[1]), bSecondary) && showsValue(pathBText(paths[2]), bSecondary), 'B de cada trayectoria')
  assert(ncrp.querySelector('.shielding-calculation-detail').textContent.includes('mayor transmisión de sus dos trayectorias'), 'se explica que la secundaria toma la mayor transmisión de sus dos trayectorias')
  const label = /^NCRP ([\d.,E-]+) · CSN — mGy\/sem · con blindaje$/.exec(canvasTotals()[0] ?? '')
  assert(label && showsValue(label[1], primary * bPrimary + secondary * bSecondary, 3), `la etiqueta del plano muestra el total con blindaje: ${canvasTotals()[0]}`)
  brokenNumbers('bucky con plomo')

  stage('con blindaje: deshacer la capa devuelve la etiqueta sin blindaje y rehacer el resultado')
  await click('Deshacer'); await click('Deshacer')
  assert(!document.querySelector('.shielding-calculation-results') && canvasTotals().length === 0, 'deshacer invalida el resultado y la etiqueta')
  await click('Calcular CSN y NCRP')
  assert(!shieldedOf(ncrpResult()) && canvasTotals()[0] === plainLabel, `sin la capa vuelve la etiqueta sin blindaje: ${canvasTotals()[0]}`)
  await click('Rehacer'); await click('Rehacer')
  await click('Calcular CSN y NCRP')
  assert(showsValue(shieldedTotal(ncrpResult()), primary * bPrimary + secondary * bSecondary), 'rehacer devuelve el resultado con blindaje')

  stage('con blindaje: más de 3 mm de plomo se limita al rango de NCRP 147 y se avisa')
  await editRoomLayer(() => field(roomLayerThickness, '5'))
  const limited = ncrpResult()
  // Lead is plotted up to 3,0 mm (Figs. B.2 and C.2): a thicker wall is limited to it, which is conservative.
  assert(showsValue(shieldedTotal(limited), primary * archer(FIT.primaryLead, 3) + secondary * archer(FIT.secondaryLead, 3)), 'con 5 mm de plomo se usa B(3 mm)')
  assert(shieldedOf(limited).querySelector('.shielding-shielded-notes')?.textContent.includes('se usa x_max (conservador)'), 'la columna con blindaje avisa del límite x_max')
  assert(limited.querySelector('.shielding-paths li').textContent.includes('Pb 5 mm'), 'la trayectoria conserva el espesor declarado')

  stage('con blindaje: espesor en blanco y ladrillo dejan el resultado con blindaje pendiente')
  await editRoomLayer(() => field(roomLayerThickness, ''))
  const blank = ncrpResult()
  assert(shieldedTotal(blank) === 'Pendiente', 'un espesor en blanco no se supone: el total con blindaje queda pendiente')
  assert(shieldedOf(blank).textContent.includes(`Espesor pendiente en «${wall[0]}»`), 'se dice qué barrera tiene el espesor pendiente')
  assert(showsValue(ncrpTotal(), primary + secondary), 'el resultado sin blindaje sigue completo con un espesor en blanco')
  assert(canvasTotals()[0] === 'NCRP — · CSN — mGy/sem · blindaje pendiente', `la etiqueta del plano dice que el blindaje está pendiente: ${canvasTotals()[0]}`)
  await click('Plano'); await click('Sala 1')
  await selectValue(roomLayerMaterial, 'brick'); await field(roomLayerThickness, '100')
  assert(document.querySelector('.sh-layer-note--warning')?.textContent.includes('NCRP 147 no da transmisión para este material'), 'el editor avisa de que el ladrillo no tiene transmisión en NCRP 147')
  await calculateAgain()
  const brick = ncrpResult()
  assert(shieldedTotal(brick) === 'Pendiente' && shieldedOf(brick).textContent.includes('NCRP 147 no da transmisión para ladrillo/otro material'), 'el ladrillo deja el resultado con blindaje pendiente y lo explica')
  assert(showsValue(ncrpTotal(), primary + secondary), 'el resultado sin blindaje sigue completo con ladrillo')

  stage('con blindaje: hormigón, vidrio plomado y materiales del editor')
  await click('Plano'); await click('Sala 1')
  const materials = [...selectNamed(roomLayerMaterial).options].map(option => option.textContent)
  assert(materials.includes('Madera') && materials.includes('Vidrio sin plomo') && materials.includes('Vidrio plomado'), 'el editor ofrece madera y vidrio sin plomo')
  await selectValue(roomLayerMaterial, 'concrete'); await field(roomLayerThickness, '100')
  assert(document.querySelector('.sh-layer-note--hint')?.textContent.includes('densidad normal, 2,4 g/cm³ (NCRP 147)'), 'el hormigón dice su densidad normal')
  await calculateAgain()
  const concreteP = archer(FIT.primaryConcrete, 100), concreteS = archer(FIT.secondaryConcrete, 100)
  const concrete = ncrpResult()
  assert(showsValue(shieldedTotal(concrete), primary * concreteP + secondary * concreteS), 'hormigón de 100 mm: cada contribución con su ajuste de hormigón')
  const concretePaths = [...concrete.querySelectorAll('.shielding-paths li')]
  const leadEquivalent = /equivalente en plomo ([\d.,]+) mm Pb/.exec(concretePaths[0].textContent)?.[1]
  assert(leadEquivalent && showsValue(leadEquivalent, archerThickness(FIT.primaryLead, concreteP), 3), `el equivalente en plomo del hormigón es la inversa de la curva del plomo: ${archerThickness(FIT.primaryLead, concreteP)} y se muestra ${leadEquivalent}`)
  assert(concretePaths[0].textContent.includes('Hormigón 100 mm'), 'la trayectoria nombra el hormigón y su espesor')
  await click('Plano'); await click('Sala 1')
  await selectValue(roomLayerMaterial, 'leaded-glass'); await field(roomLayerThickness, '1')
  assert(calculationInput(roomLayerThickness).closest('label').textContent.includes('Equivalente en plomo (mm Pb)'), 'el vidrio plomado pide la equivalencia en plomo')
  assert(document.querySelector('.sh-layer-note--hint')?.textContent.includes('equivalencia certificada en plomo') && document.querySelector('.sh-layer-note--hint').textContent.includes('p. 20'), 'el vidrio plomado cita NCRP 147 p. 20')
  await calculateAgain()
  assert(showsValue(shieldedTotal(ncrpResult()), primary * bPrimary + secondary * bSecondary), '1 mm Pb de vidrio plomado atenúa como 1 mm de plomo')
  await click('Plano'); await click('Sala 1')
  await selectValue(roomLayerMaterial, 'lead')
  assert(calculationInput(roomLayerThickness).closest('label').textContent.includes('Espesor (mm)') && !document.querySelector('.sh-layer-note'), 'el plomo vuelve a pedir un espesor y no muestra avisos')

  stage('con blindaje: comprobación Archer de CSN a 100 y 125 kVp')
  await click('Resultados')
  await openInputs()
  const fitSource = document.querySelector('.shielding-fit-source')?.textContent ?? ''
  assert(fitSource.includes('primaria: NCRP 147, tabla B.1, «Rad Room (chest bucky)»') && fitSource.includes('secundaria: NCRP 147, tabla C.1, «Rad Room (chest bucky)»'),
    `el perfil dice qué filas de NCRP 147 usa para atenuar: ${fitSource}`)
  const kvpLabel = 'Tensión de la comprobación Archer (kVp) · Orientación 1'
  assert(selectNamed(kvpLabel).value === '' && [...selectNamed(kvpLabel).options].map(option => option.value).join() === ',100,125,150', 'sin perfil CSN la tensión está sin definir y ofrece 100, 125 y 150 kVp')
  await selectValue(kvpLabel, '150')
  assert(selectNamed(kvpLabel).value === '150', 'con datos manuales se puede elegir la tensión')
  await selectValue('Perfil inicial CSN 5.11', 'radiography-100')
  assert(selectNamed(kvpLabel).value === '100', 'el perfil CSN fija su tensión de 100 kVp')
  await click('Calcular CSN y NCRP')
  // CSN GS 5.11, profile 100 kVp: W = 160 mA·min/week (table 2), G = 10 mGy·m²/(mA·min), the whole load on one orientation, T = 1.
  // Scatter a = 0,002 for 400 cm² on a 400 cm² field: G·W·a·T/(d_patient² · d_focus-patient²). Leakage: 1 mGy/h at 1 m with Qh = 300 mA·min/h, f = 1: L = 1/300.
  const csn = { primary: 10 * 160 / df ** 2, scatter: 10 * 160 * 0.002 / (dp ** 2 * dfp ** 2), leakage: (1 / 300) * 160 / df ** 2 }
  const check = csnMethodResult()
  assert(shieldedOf(check).querySelector('h5').textContent === 'Comprobación Archer · 100 kVp' && shieldedOf(check).textContent.includes('No son los gráficos de GS 5.11'), 'la columna de CSN dice que es una comprobación Archer a 100 kVp y no los gráficos de GS 5.11')
  assert(showsValue(csnMethodResult().querySelector('dd:last-of-type strong').textContent, csn.primary + csn.scatter + csn.leakage), 'CSN sin blindaje no cambia')
  const a100 = archer(FIT.a1Lead100, 1), leak = Math.exp(-A1_LEAD_150_ALPHA * 1)
  const [csnPrimary, csnScatter, csnLeakage, csnTotal] = shieldedValues(check)
  assert(showsValue(csnPrimary, csn.primary * a100), `CSN primaria: ${csn.primary} · B(Tabla A.1, 100 kVp, 1 mm Pb) ${a100} = ${csn.primary * a100} y se muestra ${csnPrimary}`)
  assert(showsValue(csnScatter, csn.scatter * a100), `CSN dispersa: ${csn.scatter * a100} y se muestra ${csnScatter}`)
  assert(showsValue(csnLeakage, csn.leakage * leak), `CSN fuga con exp(−α150·x): ${csn.leakage * leak} y se muestra ${csnLeakage}`)
  assert(showsValue(csnTotal, csn.primary * a100 + csn.scatter * a100 + csn.leakage * leak), 'total CSN con blindaje')
  const csnLabel = /^NCRP ([\d.,E-]+) · CSN ([\d.,E-]+) mGy\/sem · con blindaje$/.exec(canvasTotals()[0] ?? '')
  assert(csnLabel && showsValue(csnLabel[2], csn.primary * a100 + csn.scatter * a100 + csn.leakage * leak, 3), `la etiqueta del plano suma CSN con blindaje: ${canvasTotals()[0]}`)
  await selectValue(kvpLabel, '125')
  await click('Calcular CSN y NCRP')
  assert(shieldedOf(csnMethodResult()).querySelector('h5').textContent === 'Comprobación Archer · 125 kVp', 'la columna sigue la tensión elegida')
  assert(showsValue(shieldedValues(csnMethodResult())[0], csn.primary * archer(FIT.a1Lead125, 1)), 'a 125 kVp la primaria usa la fila de 125 kVp de la tabla A.1')
  brokenNumbers('comprobación CSN con blindaje')
  await everyStep('bucky con blindaje')
  assertNoUncaught('bucky con blindaje')
  window.removeEventListener('error', collectUncaught)
  await access({ loading: false, isAdmin: false, user: null }); await access(owner)
  assertEmpty()
}
// A CT in a lead room: NCRP 147 gives its transmission in Figs. A.2 and A.3 (lead and concrete only), for 140 and 120 kVp.
const shieldedCtRegression = async () => {
  stage('con blindaje: TC dentro de una sala con plomo, 140 kVp (conservador) y 120 kVp')
  uncaught.length = 0
  window.addEventListener('error', collectUncaught)
  await click('Sala rectangular'); await point(.2, .2); await point(.6, .7)
  await click('Añadir blindaje'); await field(roomLayerThickness, '2')
  await click('Equipo sin haz en planta'); await point(.4, .45)
  await click('Punto de cálculo'); await point(.8, .45)
  const ct = equipmentCentre('TC 1'), target = calculationPointCentre()
  const wall = wallsCrossedBy(ct, target)
  assert(wall.length === 1, 'el TC llega al punto a través de una sola pared')
  const d = distanceBetween(ct, target)
  // NCRP 147 §5.6.1, eq. 5.10: 150 body procedures (factor 1,2, κ 3e-4, DLP 550) and 30 head (κ 9e-5, DLP 1200), each x 1,4, T = 1.
  const unshielded = (150 * 1.2 * 3e-4 * 550 * 1.4 + 30 * 9e-5 * 1200 * 1.4) / d ** 2
  await click('Resultados'); await click('Calcular CSN y NCRP')
  assert(showsValue(ncrpTotal(), unshielded), `TC sin blindaje: ${unshielded} y se muestra ${ncrpTotal()}`)
  const b140 = archer(FIT.ct140Lead, 2), b120 = archer(FIT.ct120Lead, 2)
  assert(b140 !== b120, 'las dos curvas del TC difieren')
  assert(showsValue(shieldedTotal(ncrpResult()), unshielded * b140), `TC a 140 kVp con 2 mm de plomo: ${unshielded} · ${b140} = ${unshielded * b140} y se muestra ${shieldedTotal(ncrpResult())}`)
  const ctPaths = [...ncrpResult().querySelectorAll('.shielding-paths li')]
  assert(ctPaths.length === 1 && ctPaths[0].textContent.startsWith('Secundaria · Equipo → punto') && ctPaths[0].textContent.includes(`«${wall[0]}» Pb 2 mm`), 'el TC tiene una sola trayectoria, del equipo al punto')
  assert(showsValue(pathBText(ctPaths[0]), b140), 'B de la trayectoria del TC')
  assert(!ncrpResult().querySelector('.shielding-calculation-detail').textContent.includes('mayor transmisión'), 'el TC no tiene dos trayectorias de secundaria')
  assert(shieldedValues(ncrpResult())[0] === '0', 'la primaria del TC con blindaje sigue siendo un cero explícito')
  assert(shieldedTotal(csnMethodResult()) === 'Pendiente', 'CSN con blindaje queda pendiente con un TC')
  const label = /^NCRP ([\d.,E-]+) · CSN — mGy\/sem · con blindaje$/.exec(canvasTotals()[0] ?? '')
  assert(label && showsValue(label[1], unshielded * b140, 3), `la etiqueta del plano muestra el TC con blindaje: ${canvasTotals()[0]}`)

  await openInputs()
  const transmission = selectNamed('Transmisión de TC · TC 1')
  assert(transmission && transmission.value === 'ct-140' && [...transmission.options].map(option => option.textContent).join() === '140 kVp (conservador),120 kVp', 'el TC parte de 140 kVp (conservador) y ofrece 120 kVp')
  assert(document.body.textContent.includes('figs. A.2 y A.3 de NCRP 147') && document.body.textContent.includes('solo hay transmisión de TC para plomo y hormigón'), 'la nota del TC cita las figuras y los materiales')
  assert(document.querySelector('.shielding-fit-source').textContent.includes('secundaria: NCRP 147, fig. A.2 (recuadro de parámetros), TC 140 kVp'), 'el TC dice que usa la curva de 140 kVp de la fig. A.2')
  await selectValue('Transmisión de TC · TC 1', 'ct-120')
  assert(document.querySelector('.shielding-fit-source').textContent.includes('TC 120 kVp'), 'elegir 120 kVp cambia la curva que se declara')
  assert(!document.querySelector('.shielding-calculation-results'), 'cambiar la curva del TC invalida el resultado')
  await click('Calcular CSN y NCRP')
  assert(showsValue(shieldedTotal(ncrpResult()), unshielded * b120), `TC a 120 kVp: ${unshielded * b120} y se muestra ${shieldedTotal(ncrpResult())}`)
  assert(showsValue(pathBText(ncrpResult().querySelector('.shielding-paths li')), b120), 'B de la trayectoria del TC a 120 kVp')
  assert(showsValue(ncrpTotal(), unshielded), 'el TC sin blindaje no depende de la curva')
  await selectValue('Transmisión de TC · TC 1', 'ct-140')
  await click('Calcular CSN y NCRP')
  assert(showsValue(shieldedTotal(ncrpResult()), unshielded * b140), 'volver a 140 kVp devuelve el resultado')

  // NCRP 147 has no CT transmission for gypsum, steel, glass or wood: the shielded result is pending, never a guess.
  await editRoomLayer(() => selectValue(roomLayerMaterial, 'gypsum'))
  assert(shieldedTotal(ncrpResult()) === 'Pendiente' && shieldedOf(ncrpResult()).textContent.includes('NCRP 147 solo da transmisión de TC para plomo y hormigón'), 'el yeso deja el TC con blindaje pendiente y lo explica')
  assert(showsValue(ncrpTotal(), unshielded), 'el TC sin blindaje sigue completo con yeso')

  stage('con blindaje: una puerta dibujada sobre la pared sustituye a la pared en su hueco')
  await editRoomLayer(() => selectValue(roomLayerMaterial, 'lead'))
  assert(showsValue(shieldedTotal(ncrpResult()), unshielded * b140), 'con plomo otra vez, el TC vuelve a su resultado con blindaje')
  // A 1,2 m door drawn on the right wall, around the ray: it replaces the wall in its opening. Without layers of its own it is unshielded.
  await click('Plano'); await click('Puerta'); await point(.6, .375); await point(.6, .525)
  assert(document.body.textContent.includes('La puerta sustituye a la pared en su hueco: declara aquí su propio blindaje; si no, el hueco cuenta como sin blindaje.'), 'el inspector de la puerta explica que sustituye a la pared')
  const door = calculationInput('Nombre').value
  assert(/^Puerta \d+$/.test(door), 'la puerta dibujada queda seleccionada')
  await calculateAgain()
  const opened = ncrpResult()
  assert(showsValue(shieldedTotal(opened), unshielded), `con la puerta sin blindaje el hueco no atenúa: ${unshielded} y se muestra ${shieldedTotal(opened)}`)
  const openedPath = opened.querySelector('.shielding-paths li')
  assert(openedPath.textContent.includes(`«${door}» sin blindaje`) && showsValue(pathBText(openedPath), 1) && !openedPath.textContent.includes(`«${wall[0]}» Pb`), 'la trayectoria cruza la puerta sin blindaje, no la pared')
  assert(openedPath.querySelector('.shielding-path-note')?.textContent === `Vano de «${door}»: sustituye a «${wall[0]}» en este cruce.`, 'la trayectoria explica qué pared sustituye la puerta')
  await click('Plano'); await click(door); await click('Añadir blindaje'); await field(`Espesor (mm) · ${door} · capa 1`, '1')
  await calculateAgain()
  assert(showsValue(shieldedTotal(ncrpResult()), unshielded * archer(FIT.ct140Lead, 1)), 'la puerta con 1 mm de plomo sustituye a los 2 mm de la pared')
  assert(ncrpResult().querySelector('.shielding-paths li').textContent.includes(`«${door}» Pb 1 mm`), 'la trayectoria nombra la puerta y su capa')
  await everyStep('TC con blindaje')
  assertNoUncaught('TC con blindaje')
  window.removeEventListener('error', collectUncaught)
  await access({ loading: false, isAdmin: false, user: null }); await access(owner)
  assertEmpty()
}
try {
  if (preview) {
    await render(<ShieldingWorkspace />)
    result.hidden = true
  } else {
    stage('acceso y editor vacío')
    await access({ loading: true, isAdmin: false, user: null })
    assert(!document.querySelector('.sh-canvas'), 'esperar sesión no monta el editor')
    await access({ loading: false, isAdmin: false, user: null })
    assert(!document.querySelector('.sh-canvas'), 'sin sesión no se monta el editor')
    await access({ loading: false, isAdmin: false, user: { uid: 'other' } })
    assert(!document.querySelector('.sh-canvas'), 'otra cuenta no puede abrir el editor')
    await access(owner)
    assert(document.querySelector('.sh-canvas'), 'lienzo visible')
    assert(!document.querySelector('[data-entity="wall"]'), 'no hay sala física por defecto')
    await defaultCalculationRegression()
    await barrierRegression()
    await shieldedBuckyRegression()
    await shieldedCtRegression()
    await pointEquipmentRegression()
    await click('Sala rectangular')
    await point(.2, .2); await point(.65, .65)
    assert(document.querySelectorAll('[data-entity="wall"]').length >= 4, 'rectángulo crea cuatro paredes')
    const wallLabel = document.querySelector('.sh-canvas-wall text')
    const screenFontPx = Number(wallLabel.getAttribute('font-size')) * wallLabel.getScreenCTM().a
    assert(Math.abs(screenFontPx - 11) < .05, 'las etiquetas conservan 11 px legibles al adaptar el lienzo')
    await click('Deshacer')
    assert(!document.querySelector('[data-entity="wall"]'), 'deshacer recupera escena anterior')
    await click('Rehacer')
    stage('barreras, huecos y vértices compartidos')
    await wallEditingRegression()
    stage('varias orientaciones y contribuciones por punto')
    await click('Orientación del equipo')
    await point(.4, .4); await point(.65, .4)
    await field('Nombre de la orientación', 'Hacia bucky')
    await field('Carga de trabajo (%)', '70')
    await field('Apertura del haz en planta (°)', '30')
    assert(document.querySelector('.sh-canvas-beam path'), 'la apertura escrita debe dibujar el cono del haz')
    assert(document.body.textContent.includes('Hacia bucky'), 'nombre editable')
    assert(!document.querySelector('.sh-distribution.is-complete'), 'un 70 % no se normaliza al 100 %')
    await click('Añadir orientación')
    await point(.4, .4); await point(.4, .65)
    await field('Nombre de la orientación', 'Hacia mesa')
    await field('Carga de trabajo (%)', '30')
    await field('Apertura del haz en planta (°)', '25')
    assert(document.querySelectorAll('[data-entity="configuration"]').length === 2, 'un equipo admite dos orientaciones')
    assert(document.querySelector('.sh-distribution.is-complete'), '70 + 30 completa la distribución declarada')
    await field('Carga de trabajo (%)', '31')
    assert(!document.querySelector('.sh-distribution.is-complete'), '101 % se detecta sin ajuste silencioso')
    await field('Carga de trabajo (%)', '30')
    await click('Punto de cálculo')
    await point(.8, .4)
    assert(document.querySelector('[data-entity="point"]'), 'punto añadido')
    assert(document.querySelector('.sh-state-inside') && document.querySelector('.sh-state-outside'),
      'un punto puede recibir primaria de una orientación y quedar fuera de otra')
    assert(document.body.textContent.includes('Dispersión y fuga se evalúan en todas las orientaciones'),
      'dispersión y fuga permanecen en el análisis de todas las orientaciones')
    await click('Seleccionar')
    await click('Deshacer')
    assert(!document.querySelector('[data-entity="point"]'), 'deshacer el punto no borra la orientación')
    await click('Rehacer')
    await click('Resultados')
    assert(document.body.textContent.includes('NCRP'), 'ambos métodos accesibles juntos')
    await click('Calcular CSN y NCRP')
    assert(document.querySelectorAll('.shielding-method-result').length === 2, 'el único botón evalúa los dos métodos')
    assert(document.querySelector('.shielding-missing-data'), 'datos físicos ausentes se señalan como pendientes')
    stage('pérdida del trabajo al cerrar sesión')
    await access({ loading: false, isAdmin: false, user: null })
    assert(!document.querySelector('.sh-canvas'), 'logout desmonta el editor')
    await access(owner)
    assertEmpty()

    const revoked = []
    const revoke = URL.revokeObjectURL.bind(URL)
    URL.revokeObjectURL = url => { revoked.push(url); revoke(url) }
    try {
      stage('importación PNG real y calibración')
      await upload(await syntheticPng())
      await until(() => document.querySelector('.sh-canvas-background') && !document.querySelector('.sh-busy'), 'abrir PNG')
      const pngUrl = document.querySelector('.sh-canvas-background').getAttribute('href')
      assert(pngUrl.startsWith('blob:'), 'el PNG permanece en un objeto local del navegador')
      assert(!document.querySelector('.sh-canvas-scale'), 'no se asigna una escala física al importar')
      await click('Sala rectangular')
      await point(.2, .2)
      assert(!document.querySelector('[data-entity="wall"]'), 'dibujar espera a la calibración explícita')
      await click('Equipo sin haz en planta'); await point(.3, .3)
      assert(!equipmentGroups().length && document.querySelector('[role="alert"]')?.textContent.includes('Calibra el plano'),
        'el equipo sin haz también espera a la calibración y la pide')
      await calibrate(5)
      await click('Sala rectangular')
      await point(.2, .2); await point(.65, .65)
      assert(document.querySelectorAll('[data-entity="wall"]').length === 4, 'se puede dibujar encima del PNG calibrado')
      await pointEquipmentOnPlan()
      await access({ loading: false, isAdmin: false, user: null })
      assert(revoked.includes(pngUrl), 'logout libera la imagen PNG en memoria')
      await access(owner)
      assertEmpty()

      stage('importación PDF real y selección de página')
      await upload(syntheticPdf())
      await until(() => document.querySelector('[role="dialog"]') && !document.querySelector('.sh-busy'), 'abrir PDF de dos páginas')
      assert(document.querySelector('[role="dialog"]').textContent.includes('2 páginas'), 'PDF reconoce las dos páginas sintéticas')
      await field('Página del PDF', '3')
      await click('Usar esta página')
      await until(() => document.querySelector('[role="dialog"] [role="alert"]'), 'rechazar página fuera del PDF')
      assert(!document.querySelector('.sh-canvas-background'), 'página inválida no genera un plano parcial')
      await field('Página del PDF', '2')
      await click('Usar esta página')
      await until(() => document.querySelector('.sh-canvas-background') && !document.querySelector('[role="dialog"]'), 'renderizar página 2 del PDF')
      const pdfImage = document.querySelector('.sh-canvas-background')
      const pdfUrl = pdfImage.getAttribute('href')
      assert(pdfUrl.startsWith('blob:'), 'la página PDF renderizada permanece local')
      assert(Math.abs(Number(pdfImage.getAttribute('height')) / Number(pdfImage.getAttribute('width')) - 1.5) < 1e-6,
        'se representa la página 2 vertical, no la primera horizontal')
      assert(document.querySelector('.sh-file-name').textContent.includes('página 2'), 'la interfaz identifica la página elegida')
      assert(!document.querySelector('.sh-canvas-scale'), 'un PDF tampoco aporta metros implícitos')
      await calibrate(4)
      await render(<div />)
      assert(revoked.includes(pdfUrl), 'desmontar libera la página PDF rasterizada')
      await access(owner)
      assertEmpty()
    } finally { URL.revokeObjectURL = revoke }
    result.textContent = 'PASS · acceso privado; dibujo y deshacer; dos orientaciones 70/30; primaria por punto; CSN/NCRP juntos; blindaje por capas con ajustes de Archer de NCRP 147 (bucky tras plomo con primaria y secundaria, límite de 3 mm Pb, espesor en blanco y ladrillo pendientes, hormigón, vidrio plomado, TC a 140 y 120 kVp y yeso pendiente, puerta que sustituye a la pared, comprobación CSN a 100 y 125 kVp, etiqueta del plano y deshacer); equipo sin haz en planta (TC por DLP, mamógrafo, telemando compuesto, perfiles por geometría, CSN pendiente, arrastre, deshacer y recalibrado); PNG y PDF reales locales; selección de página; calibración; logout/remontaje sin memoria y liberación de imágenes.'
  }
} catch (e) { result.textContent = `FAIL · (${currentStage}) ${e.stack}` }
