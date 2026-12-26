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
// Base: VHF Managers Handbook IARU R1 V10.03 (febrero de 2026), el plan vigente
// que la URE, como sección española de la IARU, aplica. La página «Bandas
// atribuidas» de la URE (contenido de 2018) se usa para lo nacional: atribución,
// potencias, prohibición de FM y subdivisión española de 430–432 y 438–440 MHz.
//   bw: anchura máxima (−6 dB) en Hz; null = sin límite en el plan. En 70 cm
//     el handbook no fija límite en la mayoría de filas y la URE sí: rige la URE
//     (norma nacional) y bwNote lo indica.
//   Los topes de fila mostrados llegan al último canal citado (431,9875, 432,9875);
//     el handbook rotula esos bordes como 431,975 y 432,975.
//   shownFrom/shownTo: límites tal como se publican cuando los internos se ajustan
//     para que los segmentos sean contiguos (la búsqueda usa from/to).
//   dial: frecuencia de dial en USB (modos digitales).
//   ure: uso nacional publicado por la URE que no figura en el handbook IARU.
//   custom: costumbre del software o de la comunidad, no asignación del plan.

const P = (f, label, extra = {}) => ({ hz: MHz(f), label, ...extra })
const R = (a, b, label, extra = {}) => ({ hz: MHz(a), to: MHz(b), label, ...extra })

export const SEGMENTS = {
  vhf: [
    {
      from: MHz(144.000), to: MHz(144.025), bw: 2700, modes: 'Todos los modos',
      use: 'Satélites: solo bajadas', kind: 'sat',
      note: 'No transmitir por debajo de 144,0025 (banda de guarda).',
      points: [],
    },
    {
      from: MHz(144.025), to: MHz(144.100), bw: 500, modes: 'CW',
      use: 'Telegrafía exclusiva', kind: 'cw',
      points: [P(144.050, 'Centro de actividad CW'), P(144.100, 'Meteor scatter CW (random)')],
    },
    {
      from: MHz(144.100), to: MHz(144.150), bw: 500, modes: 'CW, MGM',
      use: 'Telegrafía y MGM', kind: 'cw',
      note: '144,100–144,110 sigue siendo solo CW (nota a del handbook: telegrafía exclusiva 144,000–144,110); MGM a partir de 144,110.',
      points: [
        R(144.110, 144.160, 'EME en CW y MGM'),
        P(144.116, 'Q65 EME', { dial: true, custom: true }),
        P(144.120, 'JT65 EME', { dial: true, custom: true }),
        P(144.138, 'Centro de actividad PSK31', { ure: true }),
      ],
    },
    {
      from: MHz(144.150), to: MHz(144.400), bw: 2700, modes: 'CW, SSB, MGM',
      use: 'Telegrafía, SSB y MGM', kind: 'ssb',
      points: [
        R(144.160, 144.180, 'Segmento MGM alternativo', { ure: true }),
        P(144.170, 'Llamada MGM alternativa', { ure: true }),
        P(144.174, 'FT8', { dial: true, custom: true }),
        P(144.178, 'JS8Call', { dial: true, custom: true }),
        R(144.195, 144.205, 'Meteor scatter SSB (random)', { ure: true }),
        P(144.300, 'Centro de actividad SSB'),
        R(144.360, 144.399, 'Meteor scatter MGM', { ure: true }),
        P(144.360, 'MSK144', { dial: true, custom: true }),
        P(144.370, 'Llamada meteor scatter MGM (FSK441/MSK144)'),
      ],
    },
    {
      from: MHz(144.400), to: MHz(144.491), shownTo: MHz(144.490), bw: 500, modes: 'CW, MGM',
      use: 'Balizas en exclusiva', kind: 'beacon', points: [],
    },
    {
      from: MHz(144.491), to: MHz(144.500), shownTo: MHz(144.493), bw: 500, modes: 'MGM',
      use: 'Balizas personales de señal débil (MGM)', kind: 'beacon',
      points: [P(144.492, 'Balizas WSPR ± 500 Hz (dial USB habitual 144,489)')],
    },
    {
      from: MHz(144.500), to: MHz(144.794), bw: 20000, modes: 'Todos los modos',
      use: 'Todos los modos (sin estaciones desatendidas salvo transpondedores y ARDF)', kind: 'all',
      points: [
        P(144.500, 'Centro de modos de imagen (SSTV, fax)'),
        P(144.525, 'Apoyo ATV en SSB', { ure: true }),
        P(144.600, 'Centro de datos (MGM, RTTY)'),
        R(144.630, 144.690, 'Transpondedores lineales (uso nacional)', { ure: true }),
        P(144.700, 'Llamada FAX', { ure: true }),
        P(144.750, 'Apoyo ATV'),
        R(144.500, 144.900, 'Balizas ARDF de baja potencia (solo durante competiciones)'),
      ],
    },
    {
      from: MHz(144.794), to: MHz(144.9695), shownTo: MHz(144.9625), bw: 12000, modes: 'MGM',
      use: 'Comunicaciones digitales', kind: 'digital',
      note: 'La página de la URE (2018) extiende este segmento hasta 144,9695.',
      points: [
        P(144.800, 'APRS'),
        R(144.8125, 144.8625, 'Pasarelas DV a Internet (144,8125 · 144,825 · 144,8375 · 144,850 · 144,8625)'),
      ],
    },
    {
      from: MHz(144.9695), to: MHz(145.194), shownFrom: MHz(144.975), bw: 12000, modes: 'FM, voz digital',
      use: 'Entradas de repetidores en exclusiva (−600 kHz)', kind: 'rptin',
      points: [R(144.975, 145.1875, 'Entradas RV46–RV63')],
    },
    {
      from: MHz(145.194), to: MHz(145.206), bw: 12000, modes: 'FM, voz digital',
      use: 'Comunicaciones espaciales', kind: 'sat',
      points: [P(145.200, 'Naves tripuladas: símplex o subida del dúplex 145,800/145,200')],
    },
    {
      from: MHz(145.206), to: MHz(145.56875), shownTo: MHz(145.5625), bw: 12000, modes: 'FM, voz digital',
      use: 'Símplex FM y voz digital (V17–V45)', kind: 'simplex',
      note: 'Solo símplex. La voz digital debe comprobar que no hay FM en el canal.',
      points: [
        P(145.2375, 'Pasarela Internet FM'), P(145.2875, 'Pasarela Internet FM'),
        P(145.300, 'RTTY local', { ure: true }), P(145.3375, 'Pasarela Internet FM'),
        P(145.375, 'Llamada voz digital'), P(145.500, 'Llamada FM'),
      ],
    },
    {
      from: MHz(145.56875), to: MHz(145.794), shownFrom: MHz(145.575), shownTo: MHz(145.7935), bw: 12000, modes: 'FM, voz digital',
      use: 'Salidas de repetidores en exclusiva', kind: 'rptout',
      points: [R(145.575, 145.7875, 'Salidas RV46–RV63')],
    },
    {
      from: MHz(145.794), to: MHz(145.806), bw: 12000, modes: 'FM, voz digital',
      use: 'Comunicaciones espaciales', kind: 'sat',
      points: [P(145.800, 'Bajada ISS (dúplex 145,800 / 145,200)')],
    },
    {
      from: MHz(145.806), to: MHz(146.000), bw: 12000, modes: 'Todos los modos',
      use: 'Satélites en exclusiva', kind: 'sat',
      points: [P(145.825, 'APRS de la ISS y satélites', { custom: true })],
    },
  ],
  uhf: [
    {
      from: MHz(430.000), to: MHz(432.000), shownTo: MHz(431.9875), bw: 20000, bwNote: 'URE (IARU: sin límite)',  modes: 'Todos los modos',
      use: 'Plan subregional / nacional (España: URE)', kind: 'national',
      points: [
        R(430.400, 430.575, 'Enlaces de comunicaciones digitales'),
        R(430.600, 430.925, 'Entradas repetidores digitales (salidas 438,200–438,525)'),
        R(430.925, 431.025, 'Canales multimodo'),
        R(431.050, 431.825, 'Entradas repetidores analógicos España (−7,6 MHz; IARU hasta 431,9875)', { ure: true }),
      ],
    },
    {
      from: MHz(432.000), to: MHz(432.400), bw: 2700, modes: 'Todos los modos (banda estrecha)',
      use: 'Banda estrecha: CW, SSB, MGM, EME y meteor scatter', kind: 'ssb',
      note: 'Sin FM en 432,000–432,500 (URE) y sin canales de repetidor en 432,000–432,600 (IARU).',
      points: [
        R(432.000, 432.025, 'Rebote lunar (EME) en CW', { ure: true }),
        P(432.050, 'Centro de actividad CW'),
        P(432.065, 'Q65/JT65 EME', { dial: true, custom: true }),
        P(432.088, 'Centro de actividad PSK31', { ure: true }),
        P(432.174, 'FT8', { dial: true, custom: true }),
        P(432.200, 'Centro de actividad SSB'),
        P(432.300, 'WSPR', { dial: true, custom: true }),
        P(432.350, 'Apoyo para microondas'),
        P(432.360, 'MSK144', { dial: true, custom: true }),
        P(432.370, 'Centro de actividad meteor scatter'),
      ],
    },
    {
      from: MHz(432.400), to: MHz(432.491), shownTo: MHz(432.490), bw: 500, modes: 'CW, MGM',
      use: 'Balizas en exclusiva', kind: 'beacon', points: [],
    },
    {
      from: MHz(432.491), to: MHz(432.500), shownTo: MHz(432.493), bw: 500, modes: 'MGM',
      use: 'MGM experimental', kind: 'beacon', points: [],
    },
    {
      from: MHz(432.500), to: MHz(432.994), shownTo: MHz(432.9875), bw: 12000, bwNote: 'URE (IARU: sin límite)',  modes: 'Todos los modos',
      use: 'Todos los modos', kind: 'all',
      points: [
        P(432.500, 'Nueva frecuencia APRS'),
        P(432.600, 'RTTY (ASK/PSK)', { ure: true }), P(432.700, 'FAX (ASK)', { ure: true }),
        R(432.600, 432.9875, 'Entradas repetidores, 25 kHz, desplazamiento 2 MHz'),
        R(432.500, 432.800, 'Transpondedores lineales (uso nacional)'),
      ],
    },
    {
      from: MHz(432.994), to: MHz(433.394), shownFrom: MHz(433.000), shownTo: MHz(433.3875), bw: 12000, bwNote: 'URE (IARU: sin límite)',  modes: 'FM, voz digital',
      use: 'Entradas de repetidores (12,5 kHz, salida = entrada + 1,6 MHz)', kind: 'rptin',
      note: 'La página de la URE (2018) aún indica canales de 25 kHz.',
      points: [R(433.000, 433.3875, 'Entradas RU368–RU399')],
    },
    {
      from: MHz(433.394), to: MHz(433.5875), shownFrom: MHz(433.400), shownTo: MHz(433.575), bw: 12000, bwNote: 'URE (IARU: sin límite)',  modes: 'FM, voz digital',
      use: 'Símplex FM y voz digital, canales de 25 kHz', kind: 'simplex',
      points: [P(433.400, 'SSTV (FM/AFSK)'), P(433.450, 'Llamada voz digital'), P(433.500, 'Llamada FM')],
    },
    {
      from: MHz(433.5875), to: MHz(434.000), shownFrom: MHz(433.600), bw: 20000, bwNote: 'URE (IARU: sin límite)',  modes: 'Todos los modos',
      use: 'Todos los modos', kind: 'all',
      points: [
        P(433.600, 'RTTY (AFSK/FM)', { ure: true }), R(433.625, 433.775, 'Comunicaciones digitales'),
        P(433.700, 'FAX (FM/AFSK)', { ure: true }), P(433.800, 'APRS, solo si no se puede usar 144,800', { ure: true }),
        R(433.950, 434.050, 'Pasarelas Internet FM símplex (433,950 · 433,9625 · 433,975 · 433,9875 · 434,0125 · 434,025 · 434,0375 · 434,050)'),
      ],
    },
    {
      from: MHz(434.000), to: MHz(434.594), shownTo: MHz(434.5875), bw: 12000, bwNote: 'URE (IARU: sin límite)',  modes: 'Todos los modos',
      use: 'Todos los modos (ATV analógica prohibida desde 2021)', kind: 'all',
      points: [
        P(434.000, 'Centro de experimentos digitales; LoRa y datos hasta 125 kHz'),
        R(434.450, 434.575, 'Comunicaciones digitales (por excepción)'),
      ],
    },
    {
      from: MHz(434.594), to: MHz(435.000), shownFrom: MHz(434.600), shownTo: MHz(434.9875), bw: 12000, bwNote: 'URE (IARU: sin límite)',  modes: 'FM, voz digital',
      use: 'Salidas de repetidores (12,5 kHz, −1,6 MHz)', kind: 'rptout',
      points: [R(434.600, 434.9875, 'Salidas RU368–RU399')],
    },
    {
      from: MHz(435.000), to: MHz(436.000), bw: null, modes: 'Satélites',
      use: 'Servicio de satélites', kind: 'sat', points: [],
    },
    {
      from: MHz(436.000), to: MHz(438.000), bw: null, modes: 'Satélites, DATV',
      use: 'Satélites y televisión digital (prioridad de los satélites)', kind: 'sat',
      points: [P(437.000, 'Centro de actividad DATV / datos')],
    },
    {
      from: MHz(438.000), to: MHz(440.000), bw: null, modes: 'Todos los modos',
      use: 'Plan subregional / nacional (España: URE)', kind: 'national',
      points: [
        R(438.025, 438.175, 'Comunicaciones digitales'),
        R(438.200, 438.525, 'Salidas repetidores digitales (−7,6 MHz)'),
        R(438.550, 438.625, 'Canales multimodo'),
        R(438.650, 439.425, 'Salidas repetidores analógicos España (−7,6 MHz; IARU hasta 439,5875)', { ure: true }),
        R(439.800, 439.975, 'Enlaces de comunicaciones digitales'),
        P(439.9875, 'POCSAG (uso nacional)'),
      ],
    },
  ],
}

export const KIND_LABELS = {
  cw: 'CW / banda estrecha', ssb: 'SSB / MGM', beacon: 'Balizas', all: 'Todos los modos',
  digital: 'Digital (APRS)', rptin: 'Entrada repetidores', rptout: 'Salida repetidores',
  simplex: 'Símplex FM/DV', sat: 'Satélites / espacio', national: 'Plan nacional',
}

// Atribución en España (URE / CNAF).
export const ALLOCATION = {
  vhf: 'Título primario. 600 W; hasta 1000 W para EME o meteor scatter fuera de entornos urbanos. Sin FM en 144,000–144,500.',
  uhf: 'Título primario, compartida con radiolocalización e ICM. 300 W; hasta 1000 W para EME o MS fuera de entornos urbanos. Sin FM en 432,000–432,500. 433,050–434,790 es banda ICM: hay que aceptar sus interferencias. ATV analógica no permitida desde 2021 (IARU).',
}

// ── Frecuencias clave (referencia rápida) ─────────────────────────────────────
// official: true cuando lo fija el plan IARU R1 / URE; false si es costumbre.
export const QUICK = {
  vhf: [
    { hz: MHz(145.500), label: 'Llamada FM', note: 'V40 (antiguo S20). Solo para llamar: tras el contacto, QSY a un símplex libre.', official: true, tag: 'FM' },
    { hz: MHz(145.375), label: 'Llamada voz digital', note: 'V30. DMR, D-STAR, C4FM… en símplex.', official: true, tag: 'DV' },
    { hz: MHz(145.500), label: 'SOTA (FM)', note: 'Sin canal oficial. El plan IARU pide no usar las frecuencias de llamada para actividades como SOTA: llamar y operar la activación en un símplex libre anunciado en SOTAwatch.', official: false, tag: 'SOTA' },
    { hz: MHz(144.300), label: 'Llamada SSB', note: 'También útil en SOTA con equipo multimodo (QSY tras el contacto).', official: true, tag: 'SSB' },
    { hz: MHz(144.050), label: 'Llamada CW', note: '', official: true, tag: 'CW' },
    { hz: MHz(144.174), label: 'FT8', note: 'Dial USB. Costumbre de WSJT-X, dentro del segmento de banda estrecha.', official: false, tag: 'MGM' },
    { hz: MHz(144.370), label: 'Llamada meteor scatter', note: 'Llamada MGM MS (FSK441/MSK144); MSK144 se usa habitualmente con dial en 144,360.', official: true, tag: 'MGM' },
    { hz: MHz(144.800), label: 'APRS', note: 'Red APRS europea (AFSK 1200).', official: true, tag: 'APRS' },
    { hz: MHz(145.800), label: 'ISS bajada', note: 'Dúplex 145,800 / 145,200. APRS de la ISS en 145,825.', official: true, tag: 'SAT' },
  ],
  uhf: [
    { hz: MHz(433.500), label: 'Llamada FM', note: 'U280 (antiguo SU20).', official: true, tag: 'FM' },
    { hz: MHz(433.450), label: 'Llamada voz digital', note: 'U276. DMR, D-STAR, C4FM… en símplex.', official: true, tag: 'DV' },
    { hz: MHz(433.500), label: 'SOTA (FM)', note: 'Sin canal oficial: llamar y operar en un símplex libre (433,425 · 433,475 · 433,525 · 433,550 · 433,575).', official: false, tag: 'SOTA' },
    { hz: MHz(432.200), label: 'Centro SSB', note: '', official: true, tag: 'SSB' },
    { hz: MHz(432.050), label: 'Centro CW', note: '', official: true, tag: 'CW' },
    { hz: MHz(432.174), label: 'FT8', note: 'Dial USB. Costumbre de WSJT-X.', official: false, tag: 'MGM' },
    { hz: MHz(433.400), label: 'SSTV (FM)', note: 'U272: no usar para voz.', official: true, tag: 'SSTV' },
    { hz: MHz(432.500), label: 'APRS 70 cm', note: 'Nueva frecuencia APRS de IARU R1. La URE admite 433,800 solo si no se puede usar 144,800.', official: true, tag: 'APRS' },
  ],
}

// ── Canales símplex con su estado ─────────────────────────────────────────────
// En 70 cm la URE y la IARU definen canales símplex de 25 kHz (433,400–433,575):
// los intermedios de 12,5 kHz (U273, U275…) no son canales del plan.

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
    const offGrid = bandId === 'uhf' && (hz - MHz(433.400)) % 25000 !== 0
    out.push({
      hz, name: channelName(hz),
      status: flag?.status ?? (offGrid ? 'offgrid' : 'free'),
      note: flag?.note ?? (offGrid ? 'Intermedio: el plan usa 25 kHz' : ''),
    })
  }
  return out
}

// Grupos de repetidores: salida, entrada y nombre RV/RU (por la salida).
const RPT_GROUPS = {
  vhf: [
    { id: 'rv', label: 'Repetidores 2 m (−600 kHz)', from: MHz(145.575), to: MHz(145.7875), shift: -600000 },
  ],
  uhf: [
    { id: 'ru16', label: 'Repetidores IARU R1 (−1,6 MHz)', from: MHz(434.600), to: MHz(434.9875), shift: -1600000 },
    { id: 'ru76a', label: 'Repetidores analógicos España (−7,6 MHz)', from: MHz(438.650), to: MHz(439.425), shift: -7600000 },
    { id: 'ru76d', label: 'Repetidores digitales España (−7,6 MHz)', from: MHz(438.200), to: MHz(438.525), shift: -7600000 },
  ],
}

export function repeaterGroups(bandId) {
  const step = BANDS[bandId].step
  return RPT_GROUPS[bandId].map((g) => {
    const rows = []
    for (let hz = g.from; hz <= g.to; hz += step) {
      rows.push({ out: hz, in: hz + g.shift, name: 'R' + channelName(hz) })
    }
    return { ...g, rows }
  })
}

export function repeaterChannels(bandId) {
  return repeaterGroups(bandId).flatMap((g) => g.rows.map((r) => ({ ...r, group: g.id })))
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

const isRepeaterOutput = (bandId, hz) => repeaterChannels(bandId).find((r) => r.out === hz) ?? null

// Describe una frecuencia o canal escrito por el usuario.
export function lookup(text) {
  const ch = parseChannel(text)
  const hz = ch?.hz ?? parseFrequency(text)
  if (hz == null) return { error: 'Escribe una frecuencia (145,500) o un canal (V40, U280, RV48).' }
  const band = bandOf(hz)
  if (!band) return { hz, error: 'Fuera de 144–146 y 430–440 MHz.' }
  const result = {
    hz, band, segment: segmentAt(hz), points: pointsNear(hz),
    channel: channelName(hz), simplex: null, repeater: null, warnings: [],
  }
  const rpt = isRepeaterOutput(band.id, hz)
  if (rpt) result.repeater = rpt
  else if (ch?.repeater) result.warnings.push(`${ch.name} no es un canal de repetidor del plan.`)
  const inputOf = repeaterChannels(band.id).find((r) => r.in === hz)
  if (inputOf && !ch?.repeater) result.warnings.push(`Entrada del repetidor ${inputOf.name} (salida ${formatMHz(inputOf.out)} MHz): no usar para símplex.`)
  const simplex = simplexChannels(band.id).find((c) => c.hz === hz)
  if (simplex) result.simplex = simplex
  if (result.channel == null && result.segment && ['simplex', 'rptin', 'rptout'].includes(result.segment.kind)) {
    result.warnings.push('No coincide con la rejilla de 12,5 kHz.')
  }
  if ((band.id === 'vhf' && hz < MHz(144.5)) || (band.id === 'uhf' && hz >= MHz(432) && hz < MHz(432.5))) {
    result.warnings.push(`No se permite FM en ${band.id === 'vhf' ? '144,000–144,500' : '432,000–432,500'} MHz (normativa URE).`)
  }
  if (hz < MHz(144.0025)) result.warnings.push('No transmitir por debajo de 144,0025 MHz.')
  if (result.segment?.kind === 'beacon') result.warnings.push('Segmento de balizas: no transmitir en él.')
  if (rpt && !ch?.repeater) result.warnings.push(`Salida del repetidor ${rpt.name}: no usar para símplex.`)
  else if (result.segment?.kind === 'rptout' && !ch?.repeater) result.warnings.push('Salida de repetidores: no usar para símplex.')
  if (result.segment?.kind === 'sat' && result.segment.use.includes('exclusiva')) result.warnings.push('Exclusivo de satélites.')
  if (simplex?.status === 'offgrid') result.warnings.push('Canal intermedio: el plan define los símplex de 70 cm cada 25 kHz.')
  if (hz >= MHz(433.05) && hz <= MHz(434.79)) result.warnings.push('Banda ICM 433,05–434,79 MHz: hay que aceptar interferencias de dispositivos de corto alcance.')
  return result
}
