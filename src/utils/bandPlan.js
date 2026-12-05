// Plan de bandas de 2 m y 70 cm (IARU Región 1 / URE) y canalización de 12,5 kHz.
//
// Todas las frecuencias se guardan en hercios enteros: 144,4905 MHz o 145,2375 MHz
// no tienen representación exacta en coma flotante y una comparación de límites
// con MHz decimales puede clasificar mal una frecuencia justo en el borde.
// Módulo puro (sin APIs del navegador): lo comparten la página y la suite de Node.

export const MHz = (v) => Math.round(v * 1e6)

export function formatMHz(hz, decimals) {
  const mhz = hz / 1e6
  // Mínimo de decimales (3 a 5) que representa la frecuencia sin redondear.
  const d = decimals ?? (hz % 1000 === 0 ? 3 : hz % 100 === 0 ? 4 : 5)
  return mhz.toFixed(d).replace('.', ',')
}

// Acepta "145,500", "145.5", "145500" (kHz), "145500000" (Hz) o un nombre de canal.
export function parseFrequency(text) {
  if (text == null) return null
  const s = String(text).trim().replace(/\s*mhz$/i, '').replace(',', '.')
  if (!/^\d+(\.\d+)?$/.test(s)) return null
  const v = Number(s)
  if (!Number.isFinite(v) || v <= 0) return null
  if (v < 1000) return MHz(v)
  if (v < 1e6) return Math.round(v * 1e3)
  return Math.round(v)
}

// ── Canalización IARU R1 (12,5 kHz) ───────────────────────────────────────────
// Vnn  = 145,000 + nn × 12,5 kHz   (V40 = 145,500)
// Unnn = 430,000 + nnn × 12,5 kHz  (U280 = 433,500)
// RVnn / RUnnn designan el repetidor por su frecuencia de SALIDA.
export const BANDS = {
  vhf: {
    id: 'vhf', label: '2 m', name: 'VHF 144–146 MHz',
    start: MHz(144), end: MHz(146),
    channelPrefix: 'V', channelBase: MHz(145), step: 12500,
    repeaterShift: -600000,
  },
  uhf: {
    id: 'uhf', label: '70 cm', name: 'UHF 430–440 MHz',
    start: MHz(430), end: MHz(440),
    channelPrefix: 'U', channelBase: MHz(430), step: 12500,
    repeaterShift: -1600000,
  },
}

export function bandOf(hz) {
  return Object.values(BANDS).find((b) => hz >= b.start && hz <= b.end) ?? null
}

export function channelNumber(hz) {
  const band = bandOf(hz)
  if (!band) return null
  const n = (hz - band.channelBase) / band.step
  return Number.isInteger(n) && n >= 0 ? n : null
}

export function channelName(hz) {
  const band = bandOf(hz)
  const n = channelNumber(hz)
  if (!band || n == null) return null
  return band.channelPrefix + String(n).padStart(band.id === 'vhf' ? 2 : 3, '0')
}

// "V40", "u280", "RV48", "RU368" → { hz, band, repeater }
export function parseChannel(text) {
  const m = /^\s*(R?)([VU])\s*(\d{1,3})\s*$/i.exec(String(text ?? ''))
  if (!m) return null
  const repeater = m[1] !== ''
  const band = m[2].toUpperCase() === 'V' ? BANDS.vhf : BANDS.uhf
  const hz = band.channelBase + Number(m[3]) * band.step
  if (hz < band.start || hz > band.end) return null
  return { hz, band, repeater, name: `${repeater ? 'R' : ''}${band.channelPrefix}${m[3].padStart(band.id === 'vhf' ? 2 : 3, '0')}` }
}

// ── Segmentos ─────────────────────────────────────────────────────────────────
// bw: anchura máxima de banda (−6 dB) en Hz. points: usos puntuales (frecuencia
// central o de dial en USB donde se indica). Los límites siguen el VHF Managers
// Handbook de IARU R1 y el plan publicado por la URE.

const P = (f, label, extra = {}) => ({ hz: MHz(f), label, ...extra })
const R = (a, b, label, extra = {}) => ({ hz: MHz(a), to: MHz(b), label, ...extra })

export const SEGMENTS = {
  vhf: [
    {
      from: MHz(144.000), to: MHz(144.025), bw: 2700, modes: 'Todos los modos',
      use: 'Bajada de satélites en exclusiva', kind: 'sat', points: [],
    },
    {
      from: MHz(144.025), to: MHz(144.100), bw: 500, modes: 'CW',
      use: 'CW, EME y meteor scatter', kind: 'cw',
      points: [P(144.050, 'Llamada CW'), P(144.100, 'MS CW sin cita previa (random)')],
    },
    {
      from: MHz(144.100), to: MHz(144.150), bw: 500, modes: 'CW, MGM',
      use: 'CW y modos digitales de banda estrecha, EME', kind: 'cw',
      points: [R(144.110, 144.160, 'EME CW y MGM'), P(144.116, 'Q65 EME (dial habitual WSJT-X)', { dial: true, custom: true }), P(144.120, 'JT65 EME (dial habitual)', { dial: true, custom: true }), P(144.138, 'PSK31')],
    },
    {
      from: MHz(144.150), to: MHz(144.400), bw: 2700, modes: 'CW, SSB, MGM',
      use: 'Banda estrecha: SSB, MGM y meteor scatter', kind: 'ssb',
      points: [
        R(144.150, 144.160, 'EME SSB'),
        R(144.160, 144.180, 'Segmento MGM'),
        P(144.178, 'JS8Call (lista de frecuencias de JS8Call)', { dial: true, custom: true }),
        P(144.174, 'FT8', { dial: true }),
        R(144.195, 144.205, 'MS SSB sin cita previa'),
        P(144.300, 'Llamada SSB'),
        P(144.360, 'MSK144 (meteor scatter)', { dial: true }),
        P(144.370, 'FSK441 (MS)', { dial: true }),
      ],
    },
    {
      from: MHz(144.400), to: MHz(144.491), bw: 500, modes: 'CW, MGM',
      use: 'Balizas en exclusiva', kind: 'beacon',
      points: [P(144.489, 'WSPR (dial USB; señal 144,4905 ± 100 Hz)', { dial: true })],
    },
    {
      from: MHz(144.500), to: MHz(144.794), bw: 20000, modes: 'Todos los modos',
      use: 'Todos los modos', kind: 'all',
      points: [
        P(144.500, 'SSTV'), P(144.525, 'Coordinación ATV (SSB)'), P(144.600, 'Datos / RTTY'),
        R(144.630, 144.660, 'Transpondedores lineales: entrada'),
        R(144.660, 144.690, 'Transpondedores lineales: salida'),
        P(144.700, 'Fax'), P(144.750, 'Coordinación ATV'),
      ],
    },
    {
      from: MHz(144.794), to: MHz(144.9695), bw: 12000, modes: 'MGM',
      use: 'Comunicaciones digitales (radiopaquete, APRS)', kind: 'digital',
      points: [P(144.800, 'APRS')],
    },
    {
      from: MHz(144.9695), to: MHz(145.194), bw: 12000, modes: 'FM, voz digital',
      use: 'Entradas de repetidores (desplazamiento −600 kHz)', kind: 'rptin',
      points: [R(144.975, 144.9875, 'Entradas repetidores DV (salidas 145,575 / 145,5875)'), R(145.000, 145.1875, 'Entradas RV48–RV63')],
    },
    {
      from: MHz(145.194), to: MHz(145.206), bw: 12000, modes: 'FM, voz digital',
      use: 'Comunicaciones espaciales', kind: 'sat',
      points: [P(145.200, 'Subida ISS (voz) / símplex espacial')],
    },
    {
      from: MHz(145.206), to: MHz(145.5935), bw: 12000, modes: 'FM, voz digital',
      use: 'Símplex FM y voz digital (V17–V45); V46–V47 salidas DV', kind: 'simplex',
      points: [
        P(145.2375, 'Pasarela Internet FM'), P(145.2875, 'Pasarela Internet FM'),
        P(145.300, 'RTTY local'), P(145.3375, 'Pasarela Internet FM'),
        P(145.375, 'Llamada voz digital (DV)'), P(145.500, 'Llamada FM / móviles'),
        R(145.575, 145.5875, 'Salidas repetidores DV (entradas 144,975 / 144,9875)'),
      ],
    },
    {
      from: MHz(145.5935), to: MHz(145.794), bw: 12000, modes: 'FM, voz digital',
      use: 'Salidas de repetidores', kind: 'rptout',
      points: [R(145.600, 145.7875, 'Salidas RV48–RV63')],
    },
    {
      from: MHz(145.794), to: MHz(145.806), bw: 12000, modes: 'FM, voz digital',
      use: 'Comunicaciones espaciales', kind: 'sat',
      points: [P(145.800, 'Bajada ISS (voz)')],
    },
    {
      from: MHz(145.806), to: MHz(146.000), bw: 12000, modes: 'Todos los modos',
      use: 'Satélites en exclusiva', kind: 'sat',
      points: [P(145.825, 'Digipetidor APRS de la ISS y satélites')],
    },
  ],
  uhf: [
    {
      from: MHz(430.000), to: MHz(432.000), bw: 20000, modes: 'Todos los modos',
      use: 'Plan subregional / nacional', kind: 'national',
      points: [
        R(430.400, 430.575, 'Enlaces digitales (URE)'),
        R(430.600, 430.925, 'Repetidores digitales (URE)'),
        R(430.925, 431.025, 'Canales multimodo (URE)'),
      ],
    },
    {
      from: MHz(432.000), to: MHz(432.025), bw: 500, modes: 'CW',
      use: 'Rebote lunar (EME) en exclusiva', kind: 'cw', points: [],
    },
    {
      from: MHz(432.025), to: MHz(432.100), bw: 500, modes: 'CW, MGM',
      use: 'CW y modos digitales de banda estrecha', kind: 'cw',
      points: [P(432.050, 'Centro de actividad CW'), P(432.065, 'Q65/JT65 EME', { dial: true }), P(432.088, 'PSK31')],
    },
    {
      from: MHz(432.100), to: MHz(432.400), bw: 2700, modes: 'CW, SSB, MGM',
      use: 'Banda estrecha: SSB y MGM', kind: 'ssb',
      points: [
        P(432.174, 'FT8', { dial: true }), P(432.200, 'Centro de actividad SSB'),
        P(432.300, 'WSPR', { dial: true }), P(432.350, 'Coordinación microondas'),
        P(432.360, 'MSK144', { dial: true }), P(432.370, 'FSK441 (MS)', { dial: true }),
      ],
    },
    {
      from: MHz(432.400), to: MHz(432.490), bw: 500, modes: 'CW, MGM',
      use: 'Balizas en exclusiva', kind: 'beacon', points: [],
    },
    {
      from: MHz(432.500), to: MHz(432.994), bw: 12000, modes: 'Todos los modos',
      use: 'Todos los modos (sin FM de voz)', kind: 'all',
      points: [
        P(432.500, 'APRS (asignación IARU R1)'),
        R(432.500, 432.600, 'Transpondedores lineales: entrada'),
        R(432.600, 432.800, 'Transpondedores lineales: salida'),
        P(432.600, 'RTTY'), P(432.700, 'Fax'),
      ],
    },
    {
      from: MHz(432.994), to: MHz(433.381), bw: 12000, modes: 'FM, voz digital',
      use: 'Entradas de repetidores (RU368–RU398: salida = entrada + 1,6 MHz)', kind: 'rptin',
      points: [R(433.000, 433.375, 'Entradas repetidores')],
    },
    {
      from: MHz(433.394), to: MHz(433.581), bw: 12000, modes: 'FM, voz digital',
      use: 'Símplex FM y voz digital (U272–U286)', kind: 'simplex',
      points: [P(433.400, 'SSTV (FM/AFSK)'), P(433.450, 'Llamada voz digital (DV)'), P(433.500, 'Llamada FM / móviles')],
    },
    {
      from: MHz(433.600), to: MHz(434.000), bw: 20000, modes: 'Todos los modos',
      use: 'Todos los modos', kind: 'all',
      points: [
        P(433.600, 'RTTY (AFSK/FM)'), R(433.625, 433.775, 'Comunicaciones digitales'),
        P(433.700, 'Fax'), P(433.800, 'APRS (uso en algunos países)'),
      ],
    },
    {
      from: MHz(434.000), to: MHz(434.594), bw: 20000, modes: 'Todos los modos, ATV',
      use: 'ATV; excepcionalmente canales digitales (banda ISM 433,05–434,79: interferencias)', kind: 'atv',
      points: [P(434.000, 'Centro de experimentos digitales'), R(434.450, 434.5475, 'Canales digitales (excepcional)')],
    },
    {
      from: MHz(434.594), to: MHz(434.981), bw: 12000, modes: 'ATV, FM, voz digital',
      use: 'Salidas de repetidores (RU368–RU398)', kind: 'rptout',
      points: [R(434.600, 434.975, 'Salidas repetidores')],
    },
    {
      from: MHz(435.000), to: MHz(438.000), bw: 20000, modes: 'Satélites, ATV',
      use: 'Satélites (prioridad sobre ATV)', kind: 'sat', points: [],
    },
    {
      from: MHz(438.000), to: MHz(440.000), bw: 20000, modes: 'Todos los modos, ATV',
      use: 'Plan subregional / nacional', kind: 'national',
      points: [
        R(438.025, 438.175, 'Comunicaciones digitales (URE)'),
        R(438.200, 438.525, 'Repetidores digitales (URE)'),
        R(438.550, 438.625, 'Multimodo (URE)'),
        R(439.800, 439.975, 'Enlaces digitales (URE)'),
        P(439.9875, 'POCSAG (URE)'),
      ],
    },
  ],
}

export const KIND_LABELS = {
  cw: 'CW / banda estrecha', ssb: 'SSB / MGM', beacon: 'Balizas', all: 'Todos los modos',
  digital: 'Digital (APRS)', rptin: 'Entrada repetidores', rptout: 'Salida repetidores',
  simplex: 'Símplex FM/DV', sat: 'Satélites / espacio', atv: 'ATV', national: 'Plan nacional',
}

// ── Frecuencias clave (referencia rápida) ─────────────────────────────────────
// official: true cuando lo fija el plan IARU R1 / URE; false si es costumbre.
export const QUICK = {
  vhf: [
    { hz: MHz(145.500), label: 'Llamada FM', note: 'V40 (antiguo S20). Llamar y hacer QSY a un símplex libre.', official: true, tag: 'FM' },
    { hz: MHz(145.375), label: 'Llamada voz digital', note: 'V30. DMR, D-STAR, C4FM… en símplex.', official: true, tag: 'DV' },
    { hz: MHz(145.500), label: 'SOTA (FM)', note: 'Sin canal oficial: se llama en 145,500 y se pasa a un símplex libre; se anuncia en SOTAwatch.', official: false, tag: 'SOTA' },
    { hz: MHz(144.300), label: 'Llamada SSB', note: 'Centro de actividad SSB; también en SOTA con equipo multimodo.', official: true, tag: 'SSB' },
    { hz: MHz(144.050), label: 'Llamada CW', note: '', official: true, tag: 'CW' },
    { hz: MHz(144.174), label: 'FT8', note: 'Frecuencia de dial en USB.', official: true, tag: 'MGM' },
    { hz: MHz(144.360), label: 'MSK144', note: 'Meteor scatter, dial USB.', official: true, tag: 'MGM' },
    { hz: MHz(144.800), label: 'APRS', note: 'Red APRS europea (AFSK 1200).', official: true, tag: 'APRS' },
    { hz: MHz(145.800), label: 'ISS bajada', note: 'Voz y SSTV de ARISS; APRS de la ISS en 145,825.', official: true, tag: 'SAT' },
  ],
  uhf: [
    { hz: MHz(433.500), label: 'Llamada FM', note: 'U280 (antiguo SU20).', official: true, tag: 'FM' },
    { hz: MHz(433.450), label: 'Llamada voz digital', note: 'U276. DMR, D-STAR, C4FM… en símplex.', official: true, tag: 'DV' },
    { hz: MHz(433.500), label: 'SOTA (FM)', note: 'Sin canal oficial: se llama en 433,500 y se pasa a un símplex libre.', official: false, tag: 'SOTA' },
    { hz: MHz(432.200), label: 'Centro SSB', note: '', official: true, tag: 'SSB' },
    { hz: MHz(432.050), label: 'Centro CW', note: '', official: true, tag: 'CW' },
    { hz: MHz(432.174), label: 'FT8', note: 'Frecuencia de dial en USB.', official: true, tag: 'MGM' },
    { hz: MHz(433.400), label: 'SSTV (FM)', note: 'U272: no usar para voz.', official: true, tag: 'SSTV' },
    { hz: MHz(433.800), label: 'APRS', note: 'Uso habitual en varios países de R1; IARU R1 añadió 432,500. Comprueba la red local.', official: false, tag: 'APRS' },
  ],
}

// ── Canales símplex con su estado ─────────────────────────────────────────────

const SIMPLEX_RANGE = {
  vhf: [MHz(145.2125), MHz(145.5625)],
  uhf: [MHz(433.400), MHz(433.575)],
}

const SIMPLEX_FLAGS = {
  [MHz(145.2375)]: { status: 'avoid', note: 'Pasarela Internet FM' },
  [MHz(145.2875)]: { status: 'avoid', note: 'Pasarela Internet FM' },
  [MHz(145.3375)]: { status: 'avoid', note: 'Pasarela Internet FM' },
  [MHz(145.300)]: { status: 'avoid', note: 'RTTY local' },
  [MHz(145.375)]: { status: 'call', note: 'Llamada voz digital' },
  [MHz(145.500)]: { status: 'call', note: 'Llamada FM' },
  [MHz(433.400)]: { status: 'avoid', note: 'SSTV' },
  [MHz(433.450)]: { status: 'call', note: 'Llamada voz digital' },
  [MHz(433.500)]: { status: 'call', note: 'Llamada FM' },
}

export function simplexChannels(bandId) {
  const band = BANDS[bandId]
  const [a, b] = SIMPLEX_RANGE[bandId]
  const out = []
  for (let hz = a; hz <= b; hz += band.step) {
    const flag = SIMPLEX_FLAGS[hz]
    out.push({ hz, name: channelName(hz), status: flag?.status ?? 'free', note: flag?.note ?? '' })
  }
  return out
}

// Pares de repetidor: salida, entrada y nombre RV/RU.
export function repeaterChannels(bandId) {
  const band = BANDS[bandId]
  const [a, b] = bandId === 'vhf' ? [MHz(145.575), MHz(145.7875)] : [MHz(434.600), MHz(434.975)]
  const out = []
  for (let hz = a; hz <= b; hz += band.step) {
    out.push({ out: hz, in: hz + band.repeaterShift, name: 'R' + channelName(hz), dv: bandId === 'vhf' && hz < MHz(145.600) })
  }
  return out
}

// ── Búsqueda ──────────────────────────────────────────────────────────────────

export function segmentAt(hz) {
  const band = bandOf(hz)
  if (!band) return null
  const segs = SEGMENTS[band.id]
  // Los límites compartidos pertenecen al segmento superior, salvo el final de banda.
  return segs.find((s) => hz >= s.from && hz < s.to) ?? (hz === band.end ? segs[segs.length - 1] : null)
}

export function pointsNear(hz, toleranceHz = 0) {
  const band = bandOf(hz)
  if (!band) return []
  return SEGMENTS[band.id].flatMap((s) => s.points).filter((p) =>
    p.to != null ? hz >= p.hz - toleranceHz && hz <= p.to + toleranceHz : Math.abs(p.hz - hz) <= toleranceHz)
}

// Describe una frecuencia o canal escrito por el usuario.
export function lookup(text) {
  const ch = parseChannel(text)
  let hz = ch?.hz ?? parseFrequency(text)
  if (hz == null) return { error: 'Escribe una frecuencia (145,500) o un canal (V40, U280, RV48).' }
  const band = bandOf(hz)
  if (!band) return { hz, error: 'Fuera de 144–146 y 430–440 MHz.' }
  const result = {
    hz, band, segment: segmentAt(hz), points: pointsNear(hz),
    channel: channelName(hz), simplex: null, repeater: null, warnings: [],
  }
  if (ch?.repeater) {
    result.repeater = { name: ch.name, out: hz, in: hz + band.repeaterShift }
  }
  const simplex = simplexChannels(band.id).find((c) => c.hz === hz)
  if (simplex) result.simplex = simplex
  if (result.channel == null && result.segment && ['simplex', 'rptin', 'rptout'].includes(result.segment.kind)) {
    result.warnings.push('No coincide con la rejilla de 12,5 kHz.')
  }
  if (band.id === 'uhf' && hz >= MHz(432) && hz < MHz(433)) {
    result.warnings.push('Entre 432 y 433 MHz no se usa FM de voz: segmento de banda estrecha y todos los modos.')
  }
  if (result.segment?.kind === 'beacon') result.warnings.push('Segmento exclusivo de balizas: no transmitir.')
  if ((result.segment?.kind === 'rptout' || (band.id === 'vhf' && hz > MHz(145.5625) && hz < MHz(145.5935))) && !ch?.repeater) result.warnings.push('Salida de repetidores: no usar para símplex.')
  if (result.segment?.kind === 'sat' && result.segment.use.includes('exclusiva')) result.warnings.push('Exclusivo de satélites.')
  if (hz >= MHz(433.05) && hz <= MHz(434.79)) result.warnings.push('Dentro de la banda ISM 433,05–434,79 MHz: posibles interferencias de dispositivos de corto alcance.')
  return result
}
