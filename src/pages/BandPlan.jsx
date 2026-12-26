import { useMemo, useState } from 'react'
import {
  BANDS, SEGMENTS, QUICK, KIND_LABELS,
  formatMHz, channelName, simplexChannels, repeaterGroups, lookup, ALLOCATION,
} from '../utils/bandPlan'
import { readChoice } from '../utils/localSettings'
import '../styles/bandplan.css'

const BAND_KEY = 'bandplan_band'
const VIEWS = [
  { id: 'quick', label: 'Referencia rápida' },
  { id: 'plan', label: 'Plan de bandas' },
  { id: 'simplex', label: 'Canales símplex' },
  { id: 'rpt', label: 'Repetidores' },
]
const STATUS = {
  call: { label: 'Llamada', cls: 'bp-st--call' },
  avoid: { label: 'Evitar', cls: 'bp-st--avoid' },
  free: { label: 'Libre', cls: 'bp-st--free' },
  offgrid: { label: 'Intermedio', cls: 'bp-st--offgrid' },
}

function Freq({ hz, decimals }) {
  return <span className="bp-freq">{formatMHz(hz, decimals)}</span>
}

function Lookup() {
  const [q, setQ] = useState('')
  const r = useMemo(() => (q.trim() ? lookup(q) : null), [q])
  return (
    <section className="bp-card bp-lookup">
      <label htmlFor="bp-q">Buscar frecuencia o canal</label>
      <input
        id="bp-q" value={q} onChange={(e) => setQ(e.target.value)}
        placeholder="145,500 · 433.45 · V40 · U276 · RV56" autoComplete="off" inputMode="text"
      />
      {r && (r.error ? <p className="bp-muted">{r.error}{r.hz ? ` (${formatMHz(r.hz)} MHz)` : ''}</p> : (
        <div className="bp-result">
          <div className="bp-result-head">
            <Freq hz={r.hz} /> MHz
            {r.channel && <span className="bp-chip">{r.channel}</span>}
            <span className="bp-chip bp-chip--band">{r.band.label}</span>
          </div>
          {r.segment && (
            <p><strong>{r.segment.use}</strong> · {r.segment.modes} · ancho máx. {r.segment.bw == null ? 'sin límite' : r.segment.bw >= 1000 ? `${r.segment.bw / 1000} kHz` : `${r.segment.bw} Hz`}
              {' '}(<Freq hz={r.segment.shownFrom ?? r.segment.from} />–<Freq hz={r.segment.shownTo ?? r.segment.to} />)</p>
          )}
          {r.points.length > 0 && <p>Uso: {r.points.map((p) => p.label).join(' · ')}</p>}
          {r.simplex && <p>Canal símplex: <span className={`bp-st ${STATUS[r.simplex.status].cls}`}>{STATUS[r.simplex.status].label}</span> {r.simplex.note}</p>}
          {r.repeater && <p>Repetidor {r.repeater.name}: salida <Freq hz={r.repeater.out} />, entrada <Freq hz={r.repeater.in} /> MHz</p>}
          {r.warnings.map((w) => <p key={w} className="bp-warn">⚠ {w}</p>)}
        </div>
      ))}
    </section>
  )
}

function BandBar({ bandId }) {
  const band = BANDS[bandId]
  const span = band.end - band.start
  return (
    <div className="bp-bar" aria-hidden="true">
      {SEGMENTS[bandId].map((s) => (
        <div
          key={s.from} className={`bp-bar-seg bp-k--${s.kind}`}
          style={{ left: `${((s.from - band.start) / span) * 100}%`, width: `${((s.to - s.from) / span) * 100}%` }}
          title={`${formatMHz(s.from)}–${formatMHz(s.to)} · ${s.use}`}
        />
      ))}
    </div>
  )
}

function QuickView({ bandId }) {
  return (
    <div className="bp-quick">
      {QUICK[bandId].map((q) => (
        <div key={q.label} className="bp-card bp-qcard">
          <div className="bp-qtag">{q.tag}</div>
          <div className="bp-qfreq"><Freq hz={q.hz} /> <small>MHz</small></div>
          <div className="bp-qlabel">{q.label} {channelName(q.hz) && <span className="bp-chip">{channelName(q.hz)}</span>}</div>
          {q.note && <p className="bp-muted">{q.note}</p>}
          {!q.official && <p className="bp-custom">Costumbre operativa, no asignación oficial</p>}
        </div>
      ))}
    </div>
  )
}

function PlanView({ bandId }) {
  const [filter, setFilter] = useState('all')
  const kinds = [...new Set(SEGMENTS[bandId].map((s) => s.kind))]
  const rows = SEGMENTS[bandId].filter((s) => filter === 'all' || s.kind === filter)
  return (
    <>
      <div className="bp-chips">
        <button className={`bp-btn ${filter === 'all' ? 'bp-btn--on' : ''}`} onClick={() => setFilter('all')}>Todo</button>
        {kinds.map((k) => (
          <button key={k} className={`bp-btn ${filter === k ? 'bp-btn--on' : ''}`} onClick={() => setFilter(k)}>
            <i className={`bp-dot bp-k--${k}`} />{KIND_LABELS[k]}
          </button>
        ))}
      </div>
      <div className="bp-table-wrap">
        <table className="bp-table">
          <thead><tr><th>Rango (MHz)</th><th>Ancho</th><th>Modos</th><th>Uso y frecuencias</th></tr></thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.from}>
                <td className="bp-nowrap"><i className={`bp-dot bp-k--${s.kind}`} /><Freq hz={s.shownFrom ?? s.from} />–<Freq hz={s.shownTo ?? s.to} /></td>
                <td className="bp-nowrap">{s.bw == null ? 'Sin límite' : s.bw >= 1000 ? `${s.bw / 1000} kHz` : `${s.bw} Hz`}{s.bwNote && <div className="bp-bwnote">{s.bwNote}</div>}</td>
                <td>{s.modes}</td>
                <td>
                  <strong>{s.use}</strong>
                  {s.note && <div className="bp-segnote">{s.note}</div>}
                  {s.points.length > 0 && (
                    <ul className="bp-points">
                      {s.points.map((p) => (
                        <li key={p.hz + p.label}>
                          <Freq hz={p.hz} />{p.to != null && <>–<Freq hz={p.to} /></>} {p.label}
                          {p.dial && <span className="bp-tag">dial USB</span>}
                          {p.custom && <span className="bp-tag bp-tag--custom">uso habitual</span>}
                          {p.ure && <span className="bp-tag bp-tag--ure">URE</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}

function SimplexView({ bandId }) {
  const ch = simplexChannels(bandId)
  return (
    <>
      <p className="bp-muted">
        Canales de 12,5 kHz. {bandId === 'vhf'
          ? 'Por encima de 145,5625 empiezan las salidas de repetidores (145,575, RV46): no usar para símplex.'
          : 'El plan define los símplex de 70 cm cada 25 kHz; los intermedios de 12,5 kHz se muestran atenuados. 433,400 (U272) es SSTV.'}
      </p>
      <div className="bp-grid">
        {ch.map((c) => (
          <div key={c.hz} className={`bp-ch ${STATUS[c.status].cls}`}>
            <span className="bp-ch-name">{c.name}</span>
            <Freq hz={c.hz} decimals={4} />
            <span className="bp-ch-note">{c.note || STATUS[c.status].label}</span>
          </div>
        ))}
      </div>
    </>
  )
}

function RepeaterView({ bandId }) {
  const groups = repeaterGroups(bandId)
  return (
    <>
      <p className="bp-muted">La entrada (TX) es más baja que la salida (RX). El nombre RV/RU usa la frecuencia de salida. Todos los canales de repetidor admiten FM o voz digital.</p>
      <div className="bp-rpt-groups">
        {groups.map((g) => (
          <div key={g.id} className="bp-table-wrap">
            <h3 className="bp-h3">{g.label}</h3>
            <table className="bp-table bp-table--compact">
              <thead><tr><th>Canal</th><th>Salida (RX)</th><th>Entrada (TX)</th></tr></thead>
              <tbody>
                {g.rows.map((r) => (
                  <tr key={r.out}>
                    <td>{r.name}</td><td><Freq hz={r.out} decimals={4} /></td><td><Freq hz={r.in} decimals={4} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    </>
  )
}

export default function BandPlan() {
  const [bandId, setBandId] = useState(() => readChoice(BAND_KEY, ['vhf', 'uhf'], 'vhf'))
  const [view, setView] = useState('quick')
  const pickBand = (id) => { setBandId(id); try { localStorage.setItem(BAND_KEY, id) } catch { /* almacenamiento bloqueado */ } }

  return (
    <div className="bp-page">
      <header>
        <h1>Plan de bandas 2 m y 70 cm</h1>
        <p className="bp-muted">Plan IARU Región 1 vigente (handbook V10.03, 2026) con la normativa española de la URE. Llamadas FM y voz digital, SOTA, APRS, FT8, canales símplex y repetidores.</p>
      </header>

      <Lookup />

      <div className="bp-tabs" role="tablist">
        {Object.values(BANDS).map((b) => (
          <button key={b.id} role="tab" aria-selected={bandId === b.id} className={`bp-tab ${bandId === b.id ? 'bp-tab--on' : ''}`} onClick={() => pickBand(b.id)}>
            {b.label} <small>{b.name}</small>
          </button>
        ))}
      </div>
      <BandBar bandId={bandId} />
      <p className="bp-muted bp-alloc">España: {ALLOCATION[bandId]}</p>
      <div className="bp-chips bp-views">
        {VIEWS.map((v) => (
          <button key={v.id} className={`bp-btn ${view === v.id ? 'bp-btn--on' : ''}`} onClick={() => setView(v.id)}>{v.label}</button>
        ))}
      </div>

      {view === 'quick' && <QuickView bandId={bandId} />}
      {view === 'plan' && <PlanView key={bandId} bandId={bandId} />}
      {view === 'simplex' && <SimplexView bandId={bandId} />}
      {view === 'rpt' && <RepeaterView bandId={bandId} />}

      <section className="bp-card bp-notes">
        <h2>Notas</h2>
        <ul>
          <li>FT8, MSK144, JS8Call, Q65 y WSPR se indican como frecuencia de <em>dial</em> en USB: la señal queda unos cientos de hercios o kilohercios por encima.</li>
          <li>SOTA no tiene canal oficial en 2 m ni en 70 cm. El handbook IARU R1 pide expresamente no usar las frecuencias de llamada para actividades como SOTA: se llama y se opera la activación en un símplex libre.</li>
          <li>Los segmentos 430–432 y 438–440 MHz dependen del plan nacional; en España los repetidores de 70 cm usan desplazamiento de −7,6 MHz.</li>
          <li>Desde el 1 de enero de 2021 la ATV analógica no está permitida en 430–440 MHz; la DATV de banda estrecha puede usar 436–438 MHz.</li>
          <li>Fuentes: VHF Managers Handbook IARU R1 V10.03 (febrero de 2026), el plan vigente que la URE aplica como sección española de la IARU, y página «Bandas atribuidas» de la URE (contenido de 2018, editada en 2024) para la atribución, las potencias, la prohibición de FM y la subdivisión española de 430–432 y 438–440 MHz. La etiqueta «URE» marca usos nacionales que no están en el handbook.</li>
          <li>Las marcas «uso habitual» son costumbre de software o de la comunidad, no asignaciones del plan.</li>
          <li>Consulta de estudio. Ante cualquier discrepancia prevalece el plan vigente de la IARU R1 / URE y la normativa (CNAF).</li>
        </ul>
      </section>
    </div>
  )
}
