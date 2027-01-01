import React from 'react'
import { createRoot } from 'react-dom/client'
import CwDecoderPage from '../src/pages/CwDecoder.jsx'
import { synthCw } from '../src/utils/cwSignal.js'
import { encodeWav } from '../src/utils/sstvModem.js'
import '../src/styles.css'

const assert = (ok, message) => { if (!ok) throw new Error(message) }
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(fn, label, ms = 20000) {
  const end = Date.now() + ms
  while (Date.now() < end) { if (fn()) return; await pause(50) }
  throw new Error(`Tiempo agotado: ${label} · texto «${text()}» · ${document.querySelector('.cwd-state')?.textContent} · ${document.querySelector('.cwd-alert')?.textContent ?? ''}`)
}
const button = label => [...document.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(label))
const text = () => document.querySelector('.cwd-text')?.textContent ?? ''
const fact = id => document.querySelector(`[data-testid="${id}"]`).textContent
async function click(label) { await until(() => button(label) && !button(label).disabled, `botón ${label}`); button(label).click(); await pause(50) }
const idle = () => document.querySelector('.cwd-state').textContent === 'Parado'
const isTone = hz => Math.abs(parseFloat(fact('cw-tone')) - hz) <= 4
const check = label => [...document.querySelectorAll('.cwd-check')].find(l => l.textContent.includes(label)).querySelector('input')
const colours = canvas => { const d = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data, s = new Set(); for (let i = 0; i < d.length; i += 4) s.add(d[i] << 16 | d[i + 1] << 8 | d[i + 2]); return s.size }
const done = []

// Captura los ficheros que la página ofrece para guardar.
const saved = []
const createUrl = URL.createObjectURL.bind(URL)
URL.createObjectURL = blob => { if (blob.type.startsWith('audio') || blob.type.startsWith('text')) saved.push(blob); return createUrl(blob) }
HTMLAnchorElement.prototype.click = function () { /* sin diálogo de descarga */ }

async function run() {
  localStorage.clear()
  createRoot(document.getElementById('root')).render(<React.StrictMode><CwDecoderPage /></React.StrictMode>)
  await until(() => button('Escuchar'), 'la página se monta')

  // WAV mono de 44,1 kHz por el selector de archivos.
  const wav = encodeWav(synthCw('CQ CQ DE EA4TEST EA4TEST K', { sampleRate: 44100, wpm: 22, tone: 810, snrDb: 10 }), 44100)
  const input = document.querySelector('.cwd-file input'), transfer = new DataTransfer()
  transfer.items.add(new File([wav], 'prueba.wav', { type: 'audio/wav' }))
  input.files = transfer.files; input.dispatchEvent(new Event('change', { bubbles: true }))
  await until(() => idle() && text().includes('CQ CQ DE EA4TEST EA4TEST K'), 'fichero WAV')
  assert(isTone(810), `tono ${fact('cw-tone')}`); assert(/^2[123] WPM/.test(fact('cw-wpm')), fact('cw-wpm'))
  assert(colours(document.querySelector('.cwd-waterfall canvas')) > 50, 'la cascada está vacía')
  done.push('fichero')

  // Un clic en la cascada fija el tono y vuelve a decodificar.
  const wf = document.querySelector('.cwd-waterfall canvas'), box = wf.getBoundingClientRect()
  const at = hz => wf.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: box.left + (hz - 150) / 1750 * box.width, clientY: box.top + 5 }))
  at(1400); await pause(200)
  await until(() => idle(), 'decodificar en 1400 Hz'); assert(!text().includes('EA4'), `lejos del tono: ${text()}`)
  assert(!check('Tono automático').checked, 'el clic debe pasar a manual')
  at(812); await pause(200)
  await until(() => idle() && text().includes('DE EA4TEST'), 'clic sobre la señal')
  check('Tono automático').click(); done.push('clic en la cascada')

  await click('Guardar WAV'); assert(saved.at(-1).size > 100000, 'WAV vacío')
  await click('Guardar TXT'); assert((await saved.at(-1).text()).includes('EA4TEST'), 'TXT')
  await click('Borrar'); assert(!text().includes('EA4'), 'borrar'); done.push('guardar y borrar')

  // Señal de prueba reproducida: AudioContext → worklet → Worker, en tiempo real.
  document.querySelector('.cwd-test').open = true
  await click('Generar y decodificar')
  await until(() => idle() && text().includes('DE EA0XXX EA0XXX PSE K'), 'señal de prueba')
  check('Oír con filtro').click()
  await click('Reproducir y decodificar')
  await until(() => text().includes('CQ CQ DE'), 'reproducción en directo', 25000)
  assert(colours(document.querySelector('.cwd-scope')) > 3, 'el osciloscopio está vacío')
  await until(() => idle() && text().includes('EA0XXX PSE K'), 'fin de la reproducción', 25000)
  check('Oír con filtro').click(); done.push('reproducción en directo')

  // Micrófono: se sustituye por una señal sintética; la captura es la real.
  let stream, source, micContext
  navigator.mediaDevices.getUserMedia = async constraints => {
    assert(constraints.audio.noiseSuppression === false, 'el micrófono debe abrirse sin procesado')
    micContext = new AudioContext(); await micContext.resume()
    const x = synthCw('VVV VVV DE EA7MIC EA7MIC AR', { sampleRate: 48000, wpm: 25, tone: 600, snrDb: 8 }), buffer = micContext.createBuffer(1, x.length, 48000)
    buffer.copyToChannel(x, 0); source = micContext.createBufferSource(); source.buffer = buffer
    const out = micContext.createMediaStreamDestination(); source.connect(out); source.start(); stream = out.stream
    return stream
  }
  await click('Escuchar')
  await until(() => text().includes('DE EA7MIC EA7MIC'), 'micrófono simulado', 25000)
  const before = saved.length
  await click('Guardar WAV'); assert(saved.length === before + 1 && saved.at(-1).size > 100000, 'WAV de lo escuchado'); assert(!idle(), 'guardar no corta la escucha')
  await click('Detener'); await until(idle, 'parar')
  assert(stream.getTracks().every(t => t.readyState === 'ended'), 'el micrófono sigue abierto')
  await micContext.close()
  await until(() => document.body.textContent.includes('Escuchado a las'), 'lo escuchado queda cargado')
  await click('Decodificar entero'); await until(() => idle() && text().includes('EA7MIC'), 'decodificar la grabación')
  done.push('micrófono simulado y WAV de lo escuchado')

  assert(document.documentElement.scrollWidth <= window.innerWidth, `se desborda a lo ancho: ${document.documentElement.scrollWidth} > ${window.innerWidth}`)
  for (const b of document.querySelectorAll('.cwd-page button')) assert(b.getBoundingClientRect().height >= 38, `botón pequeño: ${b.textContent}`)
  done.push(`ancho ${window.innerWidth} px`)
}

run().then(() => { document.getElementById('cw-result').textContent = `PASS ${done.join(' · ')}` },
  error => { document.getElementById('cw-result').textContent = `FAIL ${error.message} (hechas: ${done.join(', ')})` })
