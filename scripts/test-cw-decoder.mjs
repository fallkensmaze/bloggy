// Decodificador CW con señales sintéticas. S/R siempre en 2500 Hz, con la llave
// pulsada. El audio pasa entero por CwDecoder, sin decirle tono ni velocidad.
import assert from 'node:assert/strict'
import { CwDecoder, Decimator, UNKNOWN_CHAR, charForPattern, charsToText, decodeCw, settleSpaces } from '../src/utils/cwDecoder.js'
import { createCwSession } from '../src/utils/cwDecodeSession.js'
import { bandpass, synthCw, synthNoise } from '../src/utils/cwSignal.js'
import { MORSE_TABLE } from '../src/utils/morse.js'

const TEXT = 'CQ CQ DE EA4XYZ EA4XYZ PSE K = UR RST 579 IN MADRID, NAME ANA 73'
const SEEDS = [17, 34, 51]
let passed = 0
function test(name, fn) { const t = performance.now(); fn(); passed++; console.log(`  ok  ${name} (${((performance.now() - t) / 1000).toFixed(1)} s)`) }

// Acierto = 1 − distancia de edición / longitud: también castiga letras de más.
function accuracy(sent, got) {
  const row = Array.from({ length: got.length + 1 }, (_, i) => i)
  for (let i = 1; i <= sent.length; i++) {
    let diag = row[0]; row[0] = i
    for (let j = 1; j <= got.length; j++) { const up = row[j]; row[j] = Math.min(up + 1, row[j - 1] + 1, diag + (sent[i - 1] !== got[j - 1])); diag = up }
  }
  return 100 * (1 - row[got.length] / sent.length)
}
function run(signal, options = {}, seeds = SEEDS) {
  const results = seeds.map(seed => decodeCw(synthCw(TEXT, { wpm: 20, ...signal, seed }), signal.sampleRate || 8000, options))
  return { results, mean: results.reduce((s, r) => s + accuracy(TEXT, r.text), 0) / results.length }
}
const line = (name, mean) => console.log(`      ${name.padEnd(46)} ${mean.toFixed(1).padStart(5)} %`)
function expect(name, signal, options, min) {
  const r = run(signal, options); line(name, r.mean)
  assert.ok(r.mean >= min, `${name}: ${r.mean.toFixed(1)} % < ${min} % · «${r.results[0].text}»`)
  return r
}

console.log('Decodificador CW')

test('la tabla se lee al revés y lo desconocido se marca', () => {
  for (const [ch, p] of Object.entries(MORSE_TABLE)) assert.equal(charForPattern(p), ch)
  assert.equal(charForPattern('...-.-'), '<SK>'); assert.equal(charForPattern('--.--'), 'Ñ'); assert.equal(charForPattern('.-.-.-.-'), UNKNOWN_CHAR)
})

test('el diezmado no depende de cómo se trocee el audio', () => {
  const x = synthNoise(0.5, { sampleRate: 44100 }), whole = new Decimator(44100).push(x), d = new Decimator(44100), parts = []
  for (let i = 0, n = 1; i < x.length; i += n, n = n * 7 % 997 + 1) parts.push(...d.push(x.subarray(i, i + n)))
  assert.equal(parts.length, whole.length)
  assert.ok(whole.every((v, i) => Math.abs(v - parts[i]) < 1e-6))
})

test('acierto por velocidad y S/R, con tono y velocidad automáticos', () => {
  const snrs = [20, 10, 3, 0, -3, -6, -9]
  // Límite exigido por casilla; null = se enseña, pero por debajo del umbral físico.
  const min = { 5: [99, 99, 99, 99, 99, 98, 95], 8: [99, 99, 99, 99, 99, 98, 95], 12: [99, 99, 99, 99, 99, 98, 90], 20: [99, 99, 99, 99, 99, 95, null], 30: [99, 99, 99, 99, 97, 85, null], 40: [99, 99, 99, 98, 94, null, null], 50: [99, 99, 98, 98, 94, null, null] }
  console.log(`      WPM ${snrs.map(s => `${s} dB`.padStart(8)).join('')}`)
  const low = []
  for (const [wpm, limits] of Object.entries(min)) {
    const cells = snrs.map((snrDb, i) => {
      const { mean, results } = run({ wpm: Number(wpm), snrDb }, {}, wpm < 10 ? SEEDS.slice(0, 1) : SEEDS)
      if (limits[i] !== null && mean < limits[i]) low.push(`${wpm} WPM a ${snrDb} dB: ${mean.toFixed(1)} < ${limits[i]}`)
      if (snrDb >= 0) for (const r of results) {
        assert.ok(Math.abs(r.wpm / wpm - 1) < 0.06, `${wpm} WPM leídos como ${r.wpm}`)
        assert.ok(Math.abs(r.tone - 650) < 3, `tono ${r.tone}`)
        if (snrDb <= 20) assert.ok(Math.abs(r.snrDb - snrDb) < 3.5, `S/R ${snrDb} medida como ${r.snrDb}`)
      }
      return mean.toFixed(1).padStart(8)
    })
    console.log(`      ${wpm.padStart(3)} ${cells.join('')}`)
  }
  assert.deepEqual(low, [])
})

test('frecuencias de muestreo y tonos distintos', () => {
  for (const [sampleRate, tone] of [[8000, 400], [11025, 1000], [16000, 300], [44100, 850], [48000, 1500]]) expect(`${sampleRate} Hz, tono de ${tone} Hz, 10 dB`, { sampleRate, tone, snrDb: 10 }, {}, 98)
})

test('deriva del tono', () => {
  for (const [wpm, driftHz] of [[20, 40], [25, -60], [12, 40]]) {
    const { results } = expect(`${wpm} WPM, ${driftHz} Hz de deriva, 5 dB`, { wpm, driftHz, snrDb: 5 }, {}, 98)
    for (const r of results) assert.ok(Math.abs(r.tone - 650 - driftHz) < 6, `tono final ${r.tone}`)
  }
})

test('ritmo manual irregular', () => {
  expect('manipulación ±12 %, 10 dB', { wpm: 18, jitter: 0.12, snrDb: 10 }, {}, 96)
  expect('manipulación ±20 %, 10 dB', { wpm: 18, jitter: 0.2, snrDb: 10 }, {}, 88)
  expect('rayas largas (3,8) y ±10 %, 10 dB', { wpm: 18, jitter: 0.1, dashRatio: 3.8, snrDb: 10 }, {}, 96)
  expect('Farnsworth 20/10 WPM, 10 dB', { wpm: 20, effWpm: 10, snrDb: 10 }, {}, 98)
})

test('desvanecimiento (QSB)', () => {
  expect('10 dB cada 10 s, S/R 12 dB', { snrDb: 12, qsbDb: 10, qsbHz: 0.1 }, {}, 98)
  expect('10 dB cada segundo, S/R 12 dB', { snrDb: 12, qsbDb: 10, qsbHz: 1 }, {}, 95)
  expect('20 dB cada 10 s, S/R 12 dB (valle a −8)', { snrDb: 12, qsbDb: 20, qsbHz: 0.1 }, {}, 78)
  expect('20 dB cada 3 s, S/R 12 dB (valle a −8)', { snrDb: 12, qsbDb: 20, qsbHz: 0.3 }, {}, 85)
  line('20 dB cada segundo, S/R 12 dB (solo informa)', run({ snrDb: 12, qsbDb: 20, qsbHz: 1 }).mean)
})

test('otra estación cerca, con el tono elegido a mano', () => {
  const other = 'TEST DE F5ABC F5ABC TEST TEST QRL QRL DE F5ABC F5ABC'
  for (const [offsetHz, db] of [[60, 0], [100, 0], [-100, 6], [200, 15]]) expect(`a ${offsetHz} Hz y ${db} dB más, S/R 10 dB`, { snrDb: 10, qrm: [{ text: other, wpm: 26, offsetHz, db }] }, { tone: 650 }, 97)
  // Y en automático copia una de las dos, no una mezcla.
  const auto = decodeCw(synthCw(TEXT, { snrDb: 10, qrm: [{ text: other, wpm: 26, offsetHz: 200, db: -6 }] }), 8000)
  assert.ok(accuracy(TEXT, auto.text) > 97, auto.text)
})

test('impulsos sumados antes del filtro, con y sin blanker', () => {
  for (const bandLimit of [false, true]) for (const [rate, amplitude] of [[20, 30], [40, 40]]) {
    const signal = { sampleRate: 48000, snrDb: 6, bandLimit, impulses: { rate, amplitude } }
    const name = `${rate}/s, ×${amplitude}, ${bandLimit ? 'audio 300-2700 Hz' : 'banda completa'}`
    const off = run(signal, { blanker: false }), on = run(signal, { blanker: true })
    line(`${name}, sin blanker`, off.mean); line(`${name}, con blanker`, on.mean)
    assert.ok(on.mean >= 95, `con blanker ${on.mean}`); assert.ok(on.mean > off.mean, 'el blanker tiene que mejorar')
  }
  expect('sin impulsos, blanker puesto, 0 dB', { snrDb: 0 }, { blanker: true }, 98)
  expect('sin impulsos, blanker puesto, −6 dB', { snrDb: -6 }, { blanker: true }, 93)
})

test('solo ruido: no se inventa texto', () => {
  let letters = 0, minutes = 0
  for (let seed = 1; seed <= 10; seed++) for (const options of [{}, { tone: 600 }, { blanker: true }]) {
    letters += decodeCw(synthNoise(60, { seed: seed + 100, bandLimit: seed % 2 === 0 }), 8000, options).chars.length; minutes++
  }
  console.log(`      ${letters} letras en ${minutes} minutos de ruido`)
  assert.ok(letters <= 6, `${letters} letras inventadas`)
  assert.equal(decodeCw(new Float32Array(80000), 8000).text, '', 'silencio digital')
  const carrier = synthNoise(30, { seed: 3, rms: 0.02 }).map((v, i) => v + 0.3 * Math.sin(2 * Math.PI * 700 * i / 8000))
  assert.equal(decodeCw(carrier, 8000).text, '', 'portadora fija'); assert.equal(decodeCw(carrier, 8000, { tone: 700 }).text, '', 'portadora fija sintonizada')
})

const join = (...parts) => { const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length } return out }

test('la señal llega tarde, cambia de tono y de velocidad', () => {
  const late = decodeCw(join(synthNoise(25, { seed: 5, rms: 0.05 }), synthCw(TEXT, { snrDb: 6, tone: 930, seed: 4, peak: 0.4 })), 8000)
  assert.ok(accuracy(TEXT, late.text) > 95, late.text); assert.ok(Math.abs(late.tone - 930) < 3)
  const speed = decodeCw(join(synthCw('CQ CQ DE EA1AAA EA1AAA K', { wpm: 15, snrDb: 10, seed: 1 }), synthCw('EA1AAA DE EA2BBB EA2BBB UR 599 599 K', { wpm: 30, snrDb: 10, seed: 2 })), 8000)
  assert.ok(accuracy('CQ CQ DE EA1AAA EA1AAA K EA1AAA DE EA2BBB EA2BBB UR 599 599 K', speed.text) >= 90, speed.text)
  const moved = decodeCw(join(synthCw('CQ DE EA1AAA EA1AAA K', { tone: 600, snrDb: 10, seed: 1 }), synthNoise(14, { seed: 9, rms: 0.1 }), synthCw('CQ DE EA3CCC EA3CCC K', { tone: 1000, snrDb: 10, seed: 2 })), 8000)
  assert.ok(moved.text.includes('EA1AAA K') && moved.text.includes('EA3CCC K'), moved.text)
})

test('tono y velocidad manuales, y cambios sobre la marcha', () => {
  expect('20 WPM fijados, tono fijado, −6 dB', { snrDb: -6 }, { tone: 650, wpm: 20 }, 95)
  const x = synthCw(TEXT, { snrDb: 10, seed: 3 }), rx = new CwDecoder(8000, { tone: 1200 }), chars = []
  for (let i = 0; i < x.length; i += 2000) { if (i === 80000) rx.set({ tone: 650 }); chars.push(...rx.push(x.subarray(i, i + 2000)).chars) }
  chars.push(...rx.finish().chars)
  assert.ok(accuracy(TEXT, charsToText(chars)) > 95, `lo ya oído se recupera al sintonizar: ${charsToText(chars)}`)
})

test('con mala señal abundan las letras dudosas; con buena, no hay', () => {
  let doubt = 0, total = 0, clean = 0, cleanDoubt = 0
  for (const seed of SEEDS) {
    for (const c of decodeCw(synthCw(TEXT, { snrDb: -10, seed }), 8000).chars) { total++; if (c.conf < 0.4) doubt++ }
    for (const c of decodeCw(synthCw(TEXT, { snrDb: 10, seed }), 8000).chars) { clean++; if (c.conf < 0.4) cleanDoubt++ }
  }
  console.log(`      dudosas: ${(100 * doubt / total).toFixed(0)} % a −10 dB, ${(100 * cleanDoubt / clean).toFixed(0)} % a 10 dB`)
  assert.ok(doubt / total > 0.3 && cleanDoubt / clean < 0.03)
})

// Trozos de 0,25 s, con un gancho para cambiar ajustes a mitad.
function live(x, options = {}, onStep = null) {
  const rx = new CwDecoder(8000, options), chars = []
  for (let i = 0; i < x.length; i += 2000) { onStep?.(rx, i / 8000); chars.push(...rx.push(x.subarray(i, i + 2000)).chars) }
  chars.push(...rx.finish().chars)
  return charsToText(chars)
}
function mix(seconds, rms, ...parts) {
  const out = synthNoise(seconds, { seed: 1, rms })
  for (const { text, at, gain, ...o } of parts) synthCw(text, { peak: 1, lead: 0, trail: 0, ...o }).forEach((v, i) => { const k = Math.round(at * 8000) + i; if (k < out.length) out[k] += gain * v })
  return out
}

test('receptor con filtro CW de 250 Hz', () => {
  const narrow = x => bandpass(x, 8000, 525, 775, 25)
  for (const wpm of [12, 20, 35]) for (const snrDb of [10, 0]) for (const blanker of [false, true]) {
    const got = decodeCw(narrow(synthCw(TEXT, { wpm, snrDb, seed: 1 })), 8000, { blanker })
    assert.ok(accuracy(TEXT, got.text) > 95, `${wpm} WPM, ${snrDb} dB, blanker ${blanker}: ${got.text}`)
  }
  let letters = 0
  for (let seed = 1; seed <= 4; seed++) for (const options of [{}, { blanker: true }, { tone: 650 }]) letters += decodeCw(narrow(synthNoise(60, { seed: seed + 200 })), 8000, options).chars.length
  console.log(`      ${letters} letras en 12 minutos de ruido filtrado`)
  assert.ok(letters <= 6, `${letters} letras inventadas`)
})

test('contesta una estación 26 dB más floja en el mismo tono', () => {
  for (const pause of [1, 3]) {
    const a = 'CQ CQ DE EA1BIG EA1BIG K', b = 'EA1BIG DE EA2LOW EA2LOW UR 599 K', at = synthCw(a, { peak: 1, lead: 0, trail: 0 }).length / 8000 + 0.6
    assert.equal(live(mix(45, 0.013, { text: a, at: 0.6, gain: 0.9 }, { text: b, at: at + pause, gain: 0.045 })), `${a} ${b}`)
  }
})

test('enganchado a algo flojo, pasa a la señal clara aunque acabe de escribir', () => {
  const x = mix(20, 0.05, { text: 'CQ CQ DE EA2BIG EA2BIG K', at: 8, gain: 0.4, tone: 900 }), rx = new CwDecoder(8000)
  rx.channel = rx.makeChannel(600, 0)
  for (let i = 0; i < 8000 * 14; i += 2000) { rx.channel.open = true; rx.doneSec = rx.seconds - 1; rx.lastSearch = rx.seconds; rx.push(x.subarray(i, i + 2000)) }
  assert.ok(Math.abs(rx.channel.tone - 600) < 40)
  rx.doneSec = rx.seconds - 1; rx.channel.pick.evidence = 35; rx.reconsider()
  assert.ok(Math.abs(rx.channel.tone - 900) < 4, `sigue en ${rx.channel.tone}`)
})

test('sintonizar a mano con 10-25 Hz de error', () => {
  for (const wpm of [5, 12, 25]) for (const off of [-20, 10, 15, 25]) assert.equal(live(synthCw('CQ DE EA4XYZ K', { wpm, snrDb: 10 }), { tone: 650 + off }), 'CQ DE EA4XYZ K', `${wpm} WPM, ${off} Hz`)
})

test('cambiar ajustes en directo no estropea letras', () => {
  const text = 'CQ CQ DE EA4XYZ EA4XYZ K', x = synthCw(text, { snrDb: 15 })
  for (const [key, value, options] of [['blanker', false, { blanker: true }], ['blanker', true, {}], ['sensitivity', 1.6, {}], ['sensitivity', 0.6, {}]]) {
    for (let at = 5; at < 12; at += 0.75) assert.equal(live(x, options, (rx, t) => { if (t === at) rx.set({ [key]: value }) }), text, `${key}=${value} a los ${at} s`)
  }
})

test('una muestra NaN o infinita no lo inutiliza', () => {
  for (const bad of [NaN, Infinity, -Infinity]) { const x = synthCw('CQ CQ DE EA4XYZ K', { snrDb: 15 }); x[30000] = bad; assert.equal(live(x), 'CQ CQ DE EA4XYZ K') }
})

test('lo rechazado como ruido no altera el ritmo aprendido', () => {
  const rx = new CwDecoder(8000, { tone: 650 }), x = synthCw('CQ CQ DE EA4XYZ', { snrDb: 15 })
  rx.push(x)
  const ch = rx.channel, units = JSON.stringify(ch.units), gaps = JSON.stringify(ch.gaps)
  ch.isNoise = () => true
  for (let i = 0; i < 5; i++) ch.read(true)
  assert.equal(JSON.stringify(ch.units), units); assert.equal(JSON.stringify(ch.gaps), gaps)
})

test('mensajes cortos', () => {
  for (const text of ['CQ', 'SOS', 'TU 73', 'R R']) assert.equal(decodeCw(synthCw(text, { snrDb: 15 }), 8000).text, text)
})

test('prosignos y espacios', () => {
  const r = decodeCw(synthCw('TNX FER QSO <AR> <SK>', { snrDb: 15 }), 8000)
  assert.equal(r.text, 'TNX FER QSO + <SK>'); assert.equal(charsToText(r.chars, { prosigns: true }), 'TNX FER QSO <AR> <SK>')
  assert.equal(settleSpaces(r.chars).length, r.chars.length)
})

test('la sesión del Worker entrega lo mismo que la decodificación directa', () => {
  const x = synthCw('CQ DE EA4XYZ K', { sampleRate: 48000, snrDb: 10 }), chars = []
  let rows = 0, scope = 0, flushed = false
  const session = createCwSession(48000, m => { if (m.type === 'flushed') flushed = true; else { chars.push(...m.chars); rows += m.rows.length; scope += m.scope.length } })
  for (let i = 0; i < x.length; i += 2048) session.handle({ type: 'pcm', samples: x.slice(i, i + 2048) })
  session.handle({ type: 'flush' })
  assert.equal(charsToText(chars), 'CQ DE EA4XYZ K'); assert.ok(flushed && rows > 100 && scope > 500, `${rows} filas, ${scope} puntos`)
})

test('va sobrado de tiempo real, también buscando en vano', () => {
  const idle = bandpass(synthNoise(40, { seed: 201 }), 8000, 525, 775, 25)
  for (const [name, x, rate] of [['copiando', synthCw(TEXT, { sampleRate: 48000, snrDb: 0 }), 48000], ['solo ruido estrecho', idle, 8000]]) {
    const t = performance.now(); decodeCw(x, rate, { blanker: true })
    const speed = x.length / rate / ((performance.now() - t) / 1000)
    console.log(`      ${name}: ${speed.toFixed(0)}× tiempo real`); assert.ok(speed > 5)
  }
})

console.log(`\nCW: ${passed} pruebas superadas`)
