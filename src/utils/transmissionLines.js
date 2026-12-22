// Cálculos puros del curso de líneas de transmisión (sin DOM).
// Complejos como [re, im]. Impedancias en ohmios y referencia de 50 Ω.

const C0 = 299792458
const Z_REF = 50

export const add = (p, q) => [p[0] + q[0], p[1] + q[1]]
export const mul = (p, q) => [p[0] * q[0] - p[1] * q[1], p[0] * q[1] + p[1] * q[0]]
export const inv = (p) => {
  const d = p[0] * p[0] + p[1] * p[1]
  return [p[0] / d, -p[1] / d]
}
export const div = (p, q) => mul(p, inv(q))
export const reflection = (z) => div(add(z, [-Z_REF, 0]), add(z, [Z_REF, 0]))
export const swr = (z) => {
  const m = Math.hypot(...reflection(z))
  return (1 + m) / (1 - m)
}

// Seno y coseno integrales por serie; válido para los argumentos pequeños de un dipolo ~λ/2.
function sineCosineIntegrals(x) {
  let si = 0
  let ci = 0.5772156649 + Math.log(x)
  let t = 1
  for (let k = 1; k < 80; k++) {
    t *= x / k
    if (k % 2) si += (k % 4 === 1 ? 1 : -1) * t / k
    else ci += (k % 4 === 0 ? 1 : -1) * t / k
  }
  return [si, ci]
}

// Método de la fem inducida: dipolo en espacio libre alimentado en el centro.
export function dipoleImpedance(freqMHz, armCm, radiusM = 0.003) {
  const k = 2 * Math.PI * freqMHz * 1e6 / C0
  const L = 2 * armCm / 100
  const kl = k * L
  const [s1, c1] = sineCosineIntegrals(kl)
  const [s2, c2] = sineCosineIntegrals(2 * kl)
  const c3 = sineCosineIntegrals(2 * k * radiusM * radiusM / L)[1]
  const S = Math.sin(kl)
  const C = Math.cos(kl)
  const g = 0.5772156649
  const q = Math.sin(kl / 2) ** 2
  const R = 60 * (g + Math.log(kl) - c1 + 0.5 * S * (s2 - 2 * s1) + 0.5 * C * (g + Math.log(kl / 2) + c2 - 2 * c1))
  const X = 30 * (2 * s1 + C * (2 * s1 - s2) - S * (2 * c1 - c2 - c3))
  return [R / q, X / q]
}

// Redes en L que transforman ZL en Zt. t: 'p' = paralelo junto a la carga, 's' = serie.
// B en siemens, X en ohmios, Zm = impedancia en el nodo intermedio.
export function solveLNetwork(ZL, Zt) {
  const out = []
  const [G, Bl] = inv(ZL)
  const [Rt, Xt] = Zt
  if (G <= 1 / Rt + 1e-12) {
    for (const sign of [1, -1]) {
      const Bp = sign * Math.sqrt(Math.max(0, G / Rt - G * G))
      const Zm = inv([G, Bp])
      out.push({ t: 'p', B: Bp - Bl, X: Xt - Zm[1], Zm })
    }
  }
  const [Gt, Bt] = inv(Zt)
  const [R, X] = ZL
  if (R <= 1 / Gt + 1e-12) {
    for (const sign of [1, -1]) {
      const Xp = sign * Math.sqrt(Math.max(0, R / Gt - R * R))
      const Ym = inv([R, Xp])
      out.push({ t: 's', B: Bt - Ym[1], X: Xp - X, Zm: [R, Xp] })
    }
  }
  return out.filter((o, i) => !out.slice(0, i).some((p) => p.t === o.t && Math.abs(p.B - o.B) < 1e-9))
}

// N redes en L en cascada con resistencias intermedias en progresión geométrica (RL > 50 Ω).
export function lSections(RL, N) {
  const ratio = Math.pow(RL / Z_REF, 1 / N)
  return { Q: Math.sqrt(ratio - 1), R: Array.from({ length: N + 1 }, (_, k) => Z_REF * Math.pow(ratio, k)) }
}

// Impedancias del transformador λ/4 binomial; el elemento 0 es la línea de 50 Ω.
export function binomialSections(RL, N) {
  const Z = [Z_REF]
  let coef = 1
  for (let k = 0; k < N; k++) {
    Z.push(Z[k] * Math.exp(coef / 2 ** N * Math.log(RL / Z_REF)))
    coef = coef * (N - k) / (k + 1)
  }
  return Z
}

// ROE a la entrada para u = f/f0. type: 'L' = redes en L, 'T' = tramos λ/4.
export function broadbandSwr(type, RL, N, u) {
  let Z = [RL, 0]
  if (type === 'L') {
    const { Q, R } = lSections(RL, N)
    for (let k = N; k >= 1; k--) Z = add(inv(add(inv(Z), [0, Q / R[k] * u])), [0, Q * R[k - 1] * u])
  } else {
    const sections = binomialSections(RL, N)
    const t = Math.tan(Math.PI / 2 * u)
    for (let k = N; k >= 1; k--) {
      const Zk = sections[k]
      Z = mul([Zk, 0], div(add(Z, [0, Zk * t]), add([Zk, 0], mul([0, t], Z))))
    }
  }
  return swr(Z)
}

// Microtira (Hammerstad): u = W/h. Ignora el grosor del cobre y la dispersión.
export function microstripEeff(er, u) {
  let e = (er + 1) / 2 + (er - 1) / 2 / Math.sqrt(1 + 12 / u)
  if (u < 1) e += (er - 1) / 2 * 0.04 * (1 - u) ** 2
  return e
}

export function microstripZ0(er, u) {
  const root = Math.sqrt(microstripEeff(er, u))
  return u <= 1
    ? 60 / root * Math.log(8 / u + u / 4)
    : 120 * Math.PI / (root * (u + 1.393 + 0.667 * Math.log(u + 1.444)))
}

// Síntesis: W/h para una Z0 dada.
export function microstripWidth(Z0, er) {
  const A = Z0 / 60 * Math.sqrt((er + 1) / 2) + (er - 1) / (er + 1) * (0.23 + 0.11 / er)
  const narrow = 8 * Math.exp(A) / (Math.exp(2 * A) - 2)
  if (narrow > 0 && narrow <= 2) return narrow
  const B = 377 * Math.PI / (2 * Z0 * Math.sqrt(er))
  return 2 / Math.PI * (B - 1 - Math.log(2 * B - 1) + (er - 1) / (2 * er) * (Math.log(B - 1) + 0.39 - 0.61 / er))
}
