// Assertions for src/utils/bandPlan.js (2 m / 70 cm band plan, IARU R1 / URE).
//
// A band-plan table fails silently: a wrong boundary or a channel number off by
// one still renders, and the operator calls on the wrong frequency. These checks
// pin the 12.5 kHz channel arithmetic by hand-written values, the contiguity of
// the segments (no gap and no overlap from band edge to band edge), and that
// every quick-reference frequency falls in the segment it claims.

import assert from 'node:assert/strict'
import {
  MHz, BANDS, SEGMENTS, QUICK, channelName, parseChannel, parseFrequency,
  simplexChannels, repeaterChannels, segmentAt, lookup, formatMHz,
} from '../src/utils/bandPlan.js'

let n = 0
const t = (name, fn) => { fn(); n++; console.log('ok', name) }

t('channel names (12.5 kHz)', () => {
  assert.equal(channelName(MHz(145.500)), 'V40')
  assert.equal(channelName(MHz(145.375)), 'V30')
  assert.equal(channelName(MHz(145.2125)), 'V17')
  assert.equal(channelName(MHz(145.5625)), 'V45')
  assert.equal(channelName(MHz(433.500)), 'U280')
  assert.equal(channelName(MHz(433.450)), 'U276')
  assert.equal(channelName(MHz(433.400)), 'U272')
  assert.equal(channelName(MHz(434.600)), 'U368')
  assert.equal(channelName(MHz(145.506)), null)
})

t('channel parsing', () => {
  assert.equal(parseChannel('v40').hz, MHz(145.5))
  assert.equal(parseChannel('U280').hz, MHz(433.5))
  const rv = parseChannel('RV48')
  assert.equal(rv.hz, MHz(145.6)); assert.equal(rv.repeater, true)
  assert.equal(parseChannel('X12'), null)
})

t('frequency parsing', () => {
  assert.equal(parseFrequency('145,500'), MHz(145.5))
  assert.equal(parseFrequency('433.45 MHz'), MHz(433.45))
  assert.equal(parseFrequency('145500'), MHz(145.5))
  assert.equal(parseFrequency('abc'), null)
  assert.equal(formatMHz(MHz(144.4905)), '144,4905')
  assert.equal(formatMHz(MHz(145.2375)), '145,2375')
})

t('segments are contiguous and inside the band', () => {
  for (const id of ['vhf', 'uhf']) {
    const segs = SEGMENTS[id]
    for (const s of segs) {
      assert.ok(s.from < s.to, `${id} ${s.from}`)
      assert.ok(s.from >= BANDS[id].start && s.to <= BANDS[id].end)
    }
    for (let i = 1; i < segs.length; i++) {
      assert.ok(segs[i].from >= segs[i - 1].to, `${id} overlap at ${segs[i].from}`)
    }
    assert.equal(segs[0].from, BANDS[id].start)
    assert.equal(segs.at(-1).to, BANDS[id].end)
  }
})

t('key frequencies land in the right segment', () => {
  assert.equal(segmentAt(MHz(145.500)).kind, 'simplex')
  assert.equal(segmentAt(MHz(145.375)).kind, 'simplex')
  assert.equal(segmentAt(MHz(144.800)).kind, 'digital')
  assert.equal(segmentAt(MHz(144.300)).kind, 'ssb')
  assert.equal(segmentAt(MHz(144.174)).kind, 'ssb')
  assert.equal(segmentAt(MHz(144.450)).kind, 'beacon')
  assert.equal(segmentAt(MHz(145.600)).kind, 'rptout')
  assert.equal(segmentAt(MHz(145.000)).kind, 'rptin')
  assert.equal(segmentAt(MHz(144.975)).kind, 'rptin')
  assert.equal(segmentAt(MHz(145.575)).kind, 'rptout') // RV46 (handbook V10.03 y URE)
  assert.equal(segmentAt(MHz(144.492)).kind, 'beacon')
  assert.equal(segmentAt(MHz(438.650)).kind, 'national')
  assert.equal(segmentAt(MHz(145.800)).kind, 'sat')
  assert.equal(segmentAt(MHz(433.500)).kind, 'simplex')
  assert.equal(segmentAt(MHz(433.450)).kind, 'simplex')
  assert.equal(segmentAt(MHz(433.000)).kind, 'rptin')
  assert.equal(segmentAt(MHz(434.600)).kind, 'rptout')
  assert.equal(segmentAt(MHz(432.200)).kind, 'ssb')
  assert.equal(segmentAt(MHz(432.450)).kind, 'beacon')
})

t('every point lies inside its own segment', () => {
  for (const id of ['vhf', 'uhf']) for (const s of SEGMENTS[id]) for (const p of s.points) {
    // Rangos del plan que cruzan un límite (144,110–144,160, 144,975 DV) se toleran por su inicio o fin.
    const inside = (hz) => hz >= s.from && hz <= s.to
    assert.ok(inside(p.hz) || (p.to != null && inside(p.to)), `${p.label} ${formatMHz(p.hz)} outside ${formatMHz(s.from)}`)
  }
})

t('quick reference: FM/DV calling are simplex channels', () => {
  for (const id of ['vhf', 'uhf']) for (const q of QUICK[id]) {
    assert.ok(segmentAt(q.hz), q.label)
    if (q.tag === 'FM' || q.tag === 'DV') {
      const ch = simplexChannels(id).find((c) => c.hz === q.hz)
      assert.equal(ch?.status, 'call', q.label)
    }
  }
})

t('simplex lists', () => {
  const v = simplexChannels('vhf')
  assert.equal(v[0].name, 'V17'); assert.equal(v.at(-1).name, 'V45'); assert.equal(v.length, 29)
  for (const g of [145.2375, 145.2875, 145.3375, 145.300]) assert.equal(v.find((c) => c.hz === MHz(g)).status, 'avoid')
  const u = simplexChannels('uhf')
  assert.equal(u[0].name, 'U272'); assert.equal(u.at(-1).name, 'U286'); assert.equal(u.length, 15)
  // URE e IARU: símplex de 70 cm cada 25 kHz; los intermedios no son canales del plan.
  assert.equal(u.find((c) => c.name === 'U273').status, 'offgrid')
  assert.equal(u.find((c) => c.name === 'U274').status, 'free')
  assert.equal(u.filter((c) => c.status !== 'offgrid').length, 8)
  for (const c of [...v, ...u]) assert.equal(segmentAt(c.hz).kind, 'simplex', c.name)
})

t('repeater pairs', () => {
  const v = repeaterChannels('vhf')
  const rv48 = v.find((r) => r.name === 'RV48')
  assert.equal(rv48.out, MHz(145.6)); assert.equal(rv48.in, MHz(145.0))
  assert.equal(v.at(-1).name, 'RV63'); assert.equal(v.at(-1).in, MHz(145.1875))
  assert.equal(v[0].name, 'RV46'); assert.equal(v[0].in, MHz(144.975))
  const u = repeaterChannels('uhf')
  const ru = u.filter((r) => r.group === 'ru16')
  assert.equal(ru[0].name, 'RU368'); assert.equal(ru[0].in, MHz(433.0))
  for (const r of [...v, ...ru]) {
    assert.equal(segmentAt(r.out).kind, 'rptout', r.name)
    assert.equal(segmentAt(r.in).kind, 'rptin', r.name)
  }
  // España, −7,6 MHz: analógicos 438,650–439,425 ← 431,050–431,825; digitales 438,200–438,525 ← 430,600–430,925.
  const an = u.filter((r) => r.group === 'ru76a')
  assert.equal(an[0].name, 'RU692'); assert.equal(an[0].in, MHz(431.050))
  assert.equal(an.at(-1).out, MHz(439.425)); assert.equal(an.at(-1).in, MHz(431.825))
  const dg = u.filter((r) => r.group === 'ru76d')
  assert.equal(dg[0].in, MHz(430.600)); assert.equal(dg.at(-1).in, MHz(430.925))
})

t('IARU V10.03 segments with Spanish national use', () => {
  // Handbook V10.03: 144,000–144,025 satélites, 144,025–144,100 CW, 144,150–144,400 CW/SSB/MGM.
  assert.equal(segmentAt(MHz(144.010)).kind, 'sat')
  assert.equal(segmentAt(MHz(144.050)).kind, 'cw')
  assert.equal(segmentAt(MHz(144.370)).from, MHz(144.150))
  assert.equal(segmentAt(MHz(144.9625)).kind, 'digital')
  // 432,000–432,400 un solo segmento de 2700 Hz; ATV analógica retirada de 430–440.
  assert.equal(segmentAt(MHz(432.010)).bw, 2700)
  assert.equal(segmentAt(MHz(432.010)).to, MHz(432.400))
  assert.equal(SEGMENTS.uhf.some((sg) => /\bATV/.test(sg.modes)), false)
  // Repetidores IARU 433/434 cada 12,5 kHz: RU368–RU399.
  const ru = repeaterChannels('uhf').filter((r) => r.group === 'ru16')
  assert.equal(ru.length, 32); assert.equal(ru.at(-1).name, 'RU399'); assert.equal(ru.at(-1).in, MHz(433.3875))
  // Anchos de la URE en los bloques FM/DV canalizados de 70 cm.
  for (const f of [433.000, 433.450, 434.700]) assert.equal(segmentAt(MHz(f)).bw, 12000, String(f))
  // Usos nacionales URE marcados como tales.
  const pts = SEGMENTS.vhf.flatMap((sg) => sg.points)
  assert.equal(pts.find((p) => p.hz === MHz(145.300)).ure, true)
  assert.equal(pts.find((p) => p.hz === MHz(145.375)).ure, undefined)
})

t('lookup warnings', () => {
  // URE: sin FM en 144,000–144,500 y 432,000–432,500, pero sí en 432,600 (entradas de repetidor).
  assert.ok(lookup('432.2').warnings.some((w) => w.includes('432,000–432,500')))
  assert.equal(lookup('432.6').warnings.some((w) => w.includes('FM')), false)
  assert.ok(lookup('144.3').warnings.some((w) => w.includes('144,000–144,500')))
  assert.ok(lookup('145.650').warnings.some((w) => w.includes('símplex')))
  assert.ok(lookup('145.575').warnings.some((w) => w.includes('RV46')))
  assert.ok(lookup('438.800').warnings.some((w) => w.includes('RU704')))
  assert.ok(lookup('433.4125').warnings.some((w) => w.includes('25 kHz')))
  assert.equal(lookup('RV56').warnings.some((w) => w.includes('símplex')), false)
  assert.ok(lookup('144.45').warnings.some((w) => w.includes('balizas')))
  assert.ok(lookup('144.001').warnings.some((w) => w.includes('144,0025')))
  assert.ok(lookup('150').error)
  assert.equal(lookup('V40').simplex.status, 'call')
})

console.log(`\n${n} band-plan checks passed`)
