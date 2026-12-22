// Assertions for src/utils/transmissionLines.js (curso de líneas de transmisión).
//
// A wrong matching network still prints plausible component values, so every
// solution is checked by rebuilding the circuit and requiring the target
// impedance. Reference figures are the ones quoted in the course text.
import assert from 'node:assert/strict'
import {
  add, inv, swr, dipoleImpedance, solveLNetwork, lSections, binomialSections,
  broadbandSwr, microstripEeff, microstripZ0, microstripWidth,
} from '../src/utils/transmissionLines.js'

let n = 0
const t = (name, fn) => { fn(); n++; console.log('ok', name) }
const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b} ± ${tol}`)

t('L networks reach the target impedance', () => {
  for (const ZL of [[100, 50], [200, 0], [10, -80], [60, -80], [25, 50], [400, 200]]) {
    for (const Zt of [[50, 0], [25, 25], [120, -40]]) {
      const solutions = solveLNetwork(ZL, Zt)
      assert.ok(solutions.length >= 2, `no solution ${ZL} -> ${Zt}`)
      for (const { t: type, B, X } of solutions) {
        const Zin = type === 'p'
          ? add(inv(add(inv(ZL), [0, B])), [0, X])
          : inv(add(inv(add(ZL, [0, X])), [0, B]))
        near(Zin[0], Zt[0], 1e-6)
        near(Zin[1], Zt[1], 1e-6)
      }
    }
  }
})

t('course example 100 + j50 at 145 MHz: 15.1 pF and 67.2 nH', () => {
  const w = 2 * Math.PI * 145e6
  const [first] = solveLNetwork([100, 50], [50, 0])
  near(first.B / w * 1e12, 15.1, 0.05)
  near(first.X / w * 1e9, 67.2, 0.05)
})

t('SWR of resistive loads', () => {
  near(swr([100, 0]), 2, 1e-12)
  near(swr([25, 0]), 2, 1e-12)
})

t('broadband transformers are matched at f0 and widen with N', () => {
  for (const type of ['L', 'T']) {
    for (let N = 1; N <= 4; N++) near(broadbandSwr(type, 200, N, 1), 1, 1e-9)
    assert.ok(broadbandSwr(type, 200, 3, 1.2) < broadbandSwr(type, 200, 1, 1.2))
  }
  near(lSections(200, 2).Q, 1, 1e-12)
  near(binomialSections(200, 1)[1], 100, 1e-9)
  near(binomialSections(200, 2)[2], 141.42, 0.01)
})

t('half-wave dipole is close to 73 + j42.5 ohm', () => {
  const [R, X] = dipoleImpedance(299.792458 / 2, 50)
  near(R, 73.1, 0.2)
  near(X, 42.5, 0.5)
})

t('microstrip: 50 ohm on 1.6 mm FR-4 is about 3.06 mm, synthesis inverts analysis', () => {
  const u = microstripWidth(50, 4.4)
  near(u * 1.6, 3.06, 0.02)
  near(microstripEeff(4.4, u), 3.33, 0.01)
  for (const er of [2.2, 3.55, 4.4, 9.8]) {
    for (const Z of [20, 30, 50, 75, 100, 130]) near(microstripZ0(er, microstripWidth(Z, er)) / Z, 1, 0.02)
  }
})

console.log(`${n} transmission-line checks passed`)
