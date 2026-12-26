/*
 * Morse Runner web simulator — React UI.
 * Based on VE3NEA/MorseRunner by Alex Shovkoplyas (MPL-2.0).
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { useEffect, useRef, useState, useCallback } from 'react'
import { ContestEngine, RUN_MODES } from '../utils/morseRunner/contest'
import { MorseRunnerAudioBridge } from '../utils/morseRunner/audioBridge'
import { DEFAULT_CALLSIGNS, parseCallsignFile } from '../utils/morseRunner/callsigns'
import '../styles/morseRunner.css'

const STORAGE_KEY = 'falken_morse_runner_prefs_v1'

function loadPrefs() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    return JSON.parse(raw)
  } catch {
    return {}
  }
}

function savePrefs(prefs) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs))
  } catch {
    // ignore storage errors
  }
}

function formatClock(sec) {
  const s = Math.max(0, Math.floor(sec || 0))
  const hh = String(Math.floor(s / 3600)).padStart(2, '0')
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0')
  const ss = String(s % 60).padStart(2, '0')
  return `${hh}:${mm}:${ss}`
}

export default function MorseRunner() {
  const initial = loadPrefs()
  const [myCall, setMyCall] = useState(initial.myCall || 'EA1ABC')
  const [runMode, setRunMode] = useState(initial.runMode || RUN_MODES.PILEUP)
  const [wpm, setWpm] = useState(initial.wpm ?? 25)
  const [pitch, setPitch] = useState(initial.pitch ?? 600)
  const [bandwidth, setBandwidth] = useState(initial.bandwidth ?? 500)
  const [rit, setRit] = useState(0)
  const [activity, setActivity] = useState(initial.activity ?? 3)
  const [durationMin, setDurationMin] = useState(initial.durationMin ?? 10)
  const [volume, setVolume] = useState(initial.volume ?? 0.8)
  const [qsk, setQsk] = useState(initial.qsk ?? false)
  const [qrn, setQrn] = useState(initial.qrn ?? false)
  const [qrm, setQrm] = useState(initial.qrm ?? false)
  const [qsb, setQsb] = useState(initial.qsb ?? true)
  const [flutter, setFlutter] = useState(initial.flutter ?? false)
  const [lids, setLids] = useState(initial.lids ?? false)
  const [esm, setEsm] = useState(true)

  const [callInput, setCallInput] = useState('')
  const [rstInput, setRstInput] = useState('599')
  const [nrInput, setNrInput] = useState('')
  const [callsignCount, setCallsignCount] = useState(DEFAULT_CALLSIGNS.length)
  const [customListMsg, setCustomListMsg] = useState('')

  const [running, setRunning] = useState(false)
  const [stats, setStats] = useState({
    elapsedSec: 0,
    pileupCount: 0,
    rate: 0,
    isHst: false,
    rawQso: 0,
    rawMult: 0,
    rawScore: 0,
    verQso: 0,
    verMult: 0,
    verScore: 0,
    txActive: false,
    txText: '',
    nextNr: 1,
    peak: 0,
    finished: false
  })
  const [qsos, setQsos] = useState([])

  const engineRef = useRef(null)
  const bridgeRef = useRef(null)
  const callRef = useRef(null)
  const nrRef = useRef(null)

  if (!engineRef.current) {
    engineRef.current = new ContestEngine({
      myCall,
      wpm,
      pitch,
      bandwidth,
      rit,
      activity,
      durationMin,
      runMode,
      qsk,
      qrn,
      qrm,
      qsb,
      flutter,
      lids
    })
  }

  // Persist user preferences & sync engine config
  useEffect(() => {
    savePrefs({ myCall, runMode, wpm, pitch, bandwidth, activity, durationMin, volume, qsk, qrn, qrm, qsb, flutter, lids })
    engineRef.current?.updateConfig({
      myCall,
      runMode,
      wpm,
      pitch,
      bandwidth,
      rit,
      activity,
      durationMin,
      qsk,
      qrn,
      qrm,
      qsb,
      flutter,
      lids
    })
  }, [myCall, runMode, wpm, pitch, bandwidth, rit, activity, durationMin, volume, qsk, qrn, qrm, qsb, flutter, lids])

  useEffect(() => {
    bridgeRef.current?.setVolume(volume)
  }, [volume])

  useEffect(() => {
    return () => {
      engineRef.current?.stop()
      bridgeRef.current?.stop()
    }
  }, [])

  const startingRef = useRef(false)
  const handleStartStop = useCallback(async () => {
    const engine = engineRef.current
    if (startingRef.current) return
    if (running) {
      engine.stop()
      await bridgeRef.current?.stop()
      setRunning(false)
      setStats(engine.getStats())
      return
    }

    engine.start()
    setQsos([])
    setCallInput('')
    setRstInput('599')
    setNrInput('')

    const bridge = new MorseRunnerAudioBridge(engine, (nextStats, nextQsos) => {
      setStats({ ...nextStats })
      setQsos([...nextQsos])
      if (!nextStats.running) {
        setRunning(false)
      }
    })
    bridgeRef.current = bridge
    startingRef.current = true
    try {
      await bridge.start(volume)
    } catch (error) {
      engine.stop()
      await bridge.stop()
      window.alert(`No se ha podido arrancar el audio: ${error.message || error.name}`)
      return
    } finally {
      startingRef.current = false
    }
    setRunning(true)
    setStats(engine.getStats())
    setTimeout(() => callRef.current?.focus(), 50)
  }, [running, volume])

  const wipeFields = useCallback(() => {
    setCallInput('')
    setRstInput('599')
    setNrInput('')
    callRef.current?.focus()
  }, [])

  const sendKey = useCallback(
    (key) => {
      const engine = engineRef.current
      if (!engine || !engine.running) return
      engine.sendOperatorKey(key, callInput)
      setStats(engine.getStats())
    },
    [callInput]
  )

  const handleEnter = useCallback(() => {
    const engine = engineRef.current
    if (!engine || !engine.running) return
    const cleanCall = callInput.trim().toUpperCase()
    const cleanNr = nrInput.trim()

    if (!esm) {
      if (cleanCall.length >= 3 && cleanNr) {
        engine.saveQso(cleanCall, rstInput, cleanNr)
        setQsos([...engine.qsoList])
        setStats(engine.getStats())
        wipeFields()
      }
      return
    }

    // Enter Sends Message (ESM) — classic Morse Runner workflow
    if (!cleanCall) {
      engine.sendOperatorKey('F1')
    } else if (!cleanNr) {
      engine.sendOperatorKey('EXCH', cleanCall)
      nrRef.current?.focus()
    } else {
      const saved = engine.saveQso(cleanCall, rstInput, cleanNr)
      if (saved) {
        engine.sendOperatorKey('TU_CQ', cleanCall)
        setQsos([...engine.qsoList])
        wipeFields()
      }
    }
    setStats(engine.getStats())
  }, [callInput, nrInput, rstInput, esm, wipeFields])

  // Contest keyboard bindings (F1-F8, Esc, Alt+W)
  useEffect(() => {
    const onKeyDown = (e) => {
      if (!running) return
      if (e.key === 'Escape') {
        e.preventDefault()
        engineRef.current?.abortTx()
        setStats(engineRef.current.getStats())
        return
      }
      if (e.altKey && e.key.toLowerCase() === 'w') {
        e.preventDefault()
        wipeFields()
        return
      }
      if (/^F[1-8]$/.test(e.key)) {
        e.preventDefault()
        sendKey(e.key)
        return
      }
      if (e.key === 'PageUp') {
        e.preventDefault()
        setWpm((v) => Math.min(60, v + 2))
      } else if (e.key === 'PageDown') {
        e.preventDefault()
        setWpm((v) => Math.max(10, v - 2))
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [running, sendKey, wipeFields])

  const handleLoadCallsigns = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    try {
      const buf = await file.arrayBuffer()
      const parsed = parseCallsignFile(buf)
      if (parsed.length < 5) {
        setCustomListMsg('El archivo no contiene suficientes indicativos válidos.')
        return
      }
      engineRef.current?.setCallsigns(parsed)
      setCallsignCount(parsed.length)
      setCustomListMsg(`Cargados ${parsed.length} indicativos desde ${file.name}.`)
    } catch {
      setCustomListMsg('No se pudo leer el archivo de indicativos.')
    }
  }

  const meterPct = Math.min(100, Math.round(stats.peak * 115))

  return (
    <div className="mr-page">
      <div className="mr-header">
        <div>
          <h1>
            <i className="bi bi-broadcast"></i> Morse Runner
          </h1>
          <p className="mr-subtitle">
            Simulador de concursos CW y <em>pile-up</em> en tiempo real (DSP con filtro paso banda CW, AGC, QSB, QRN y QRM).
          </p>
        </div>
      </div>

      {/* Top run bar */}
      <div className="mr-status-bar">
        <select
          className="mr-mode-select"
          value={runMode}
          disabled={running}
          onChange={(e) => setRunMode(e.target.value)}
          aria-label="Modo de concurso"
        >
          <option value={RUN_MODES.PILEUP}>Pile-Up</option>
          <option value={RUN_MODES.SINGLE}>Single Calls</option>
          <option value={RUN_MODES.WPX}>WPX Competition</option>
          <option value={RUN_MODES.HST}>HST Competition</option>
        </select>

        <button
          type="button"
          className={`mr-run-btn${running ? ' running' : ''}`}
          onClick={handleStartStop}
        >
          <i className={`bi ${running ? 'bi-stop-fill' : 'bi-play-fill'}`}></i>
          {running ? 'Detener' : 'Arrancar'}
        </button>

        <div className="mr-telemetry">
          <span className="mr-badge" title="Tiempo transcurrido">
            <i className="bi bi-clock"></i> {formatClock(stats.elapsedSec)}
          </span>
          <span className="mr-badge" title="Estaciones llamando">
            Pile-Up: <strong>{stats.pileupCount}</strong>
          </span>
          <span className="mr-badge" title="Ritmo últimos 5 min">
            <strong>{stats.rate}</strong> QSO/h
          </span>
          {stats.txActive && (
            <span className="mr-badge tx" title="Transmitiendo">
              TX: {stats.txText || 'CW'}
            </span>
          )}
          <div className="mr-smeter" title="Nivel de audio RX">
            <div className="mr-smeter-fill" style={{ width: `${meterPct}%` }} />
          </div>
        </div>
      </div>

      <div className="mr-grid">
        {/* Left: QSO Entry + F-keys */}
        <section className="mr-card">
          <h2>
            <span>Consola QSO (NR #{String(stats.nextNr).padStart(3, '0')})</span>
            <label className={`mr-toggle${esm ? ' on' : ''}`} style={{ fontSize: '0.78rem' }}>
              <input type="checkbox" checked={esm} onChange={(e) => setEsm(e.target.checked)} />
              ESM (Enter envía)
            </label>
          </h2>

          <form
            className="mr-entry-row"
            onSubmit={(e) => {
              e.preventDefault()
              handleEnter()
            }}
          >
            <div className="mr-field">
              <label htmlFor="mr-call">Call</label>
              <input
                id="mr-call"
                ref={callRef}
                value={callInput}
                disabled={!running}
                autoComplete="off"
                spellCheck="false"
                placeholder="Indicativo"
                onChange={(e) => setCallInput(e.target.value.toUpperCase().replace(/[^A-Z0-9/?]/g, ''))}
              />
            </div>
            <div className="mr-field">
              <label htmlFor="mr-rst">RST</label>
              <input
                id="mr-rst"
                value={rstInput}
                disabled={!running}
                maxLength={3}
                onChange={(e) => setRstInput(e.target.value.replace(/[^0-9]/g, '').slice(0, 3))}
              />
            </div>
            <div className="mr-field">
              <label htmlFor="mr-nr">NR</label>
              <input
                id="mr-nr"
                ref={nrRef}
                value={nrInput}
                disabled={!running}
                autoComplete="off"
                placeholder="001"
                onChange={(e) => setNrInput(e.target.value.replace(/[^0-9]/g, '').slice(0, 4))}
              />
            </div>
            <button type="submit" className="mr-run-btn" disabled={!running} style={{ height: '44px' }}>
              Enter
            </button>
          </form>

          <div className="mr-fkeys">
            <button type="button" className="mr-fkey" disabled={!running} onClick={() => sendKey('F1')}>
              <strong>F1</strong> CQ
            </button>
            <button type="button" className="mr-fkey" disabled={!running} onClick={() => sendKey('F2')}>
              <strong>F2</strong> 5NN NR
            </button>
            <button type="button" className="mr-fkey" disabled={!running} onClick={() => sendKey('F3')}>
              <strong>F3</strong> TU
            </button>
            <button type="button" className="mr-fkey" disabled={!running} onClick={() => sendKey('F4')}>
              <strong>F4</strong> {myCall}
            </button>
            <button type="button" className="mr-fkey" disabled={!running} onClick={() => sendKey('F5')}>
              <strong>F5</strong> HIS CALL
            </button>
            <button type="button" className="mr-fkey" disabled={!running} onClick={() => sendKey('F6')}>
              <strong>F6</strong> QSO B4
            </button>
            <button type="button" className="mr-fkey" disabled={!running} onClick={() => sendKey('F7')}>
              <strong>F7</strong> ?
            </button>
            <button type="button" className="mr-fkey" disabled={!running} onClick={() => sendKey('F8')}>
              <strong>F8</strong> AGN
            </button>
            <button type="button" className="mr-fkey" disabled={!running} onClick={() => sendKey('EXCH')}>
              <strong>EXCH</strong> CALL+NR
            </button>
            <button type="button" className="mr-fkey" disabled={!running} onClick={() => sendKey('TU_CQ')}>
              <strong>TU+MY</strong> Fin QSO
            </button>
            <button type="button" className="mr-fkey" disabled={!running} onClick={wipeFields}>
              <strong>Alt+W</strong> Limpiar
            </button>
            <button
              type="button"
              className="mr-fkey danger"
              disabled={!running}
              onClick={() => {
                engineRef.current?.abortTx()
                setStats(engineRef.current.getStats())
              }}
            >
              <strong>Esc</strong> Parar TX
            </button>
          </div>
        </section>

        {/* Right: Station & Band Controls */}
        <section className="mr-card">
          <h2>Estación y banda</h2>
          <div className="mr-controls-grid">
            <div className="mr-field">
              <label htmlFor="mr-mycall">Tu indicativo</label>
              <input
                id="mr-mycall"
                value={myCall}
                disabled={running}
                maxLength={12}
                style={{ fontSize: '0.95rem', padding: '6px 10px' }}
                onChange={(e) => setMyCall(e.target.value.toUpperCase().replace(/[^A-Z0-9/]/g, ''))}
              />
            </div>

            <div className="mr-slider-row">
              <header>
                <span>Velocidad (PgUp/Dn)</span>
                <strong>{wpm} WPM</strong>
              </header>
              <input type="range" min={12} max={50} value={wpm} onChange={(e) => setWpm(Number(e.target.value))} />
            </div>

            <div className="mr-slider-row">
              <header>
                <span>Tono (Pitch)</span>
                <strong>{pitch} Hz</strong>
              </header>
              <input type="range" min={350} max={900} step={25} value={pitch} onChange={(e) => setPitch(Number(e.target.value))} />
            </div>

            <div className="mr-slider-row">
              <header>
                <span>Filtro CW (BW)</span>
                <strong>{bandwidth} Hz</strong>
              </header>
              <input type="range" min={100} max={600} step={50} value={bandwidth} onChange={(e) => setBandwidth(Number(e.target.value))} />
            </div>

            <div className="mr-slider-row">
              <header>
                <span>RIT</span>
                <strong>{rit >= 0 ? `+${rit}` : rit} Hz</strong>
              </header>
              <input type="range" min={-500} max={500} step={25} value={rit} onChange={(e) => setRit(Number(e.target.value))} />
            </div>

            <div className="mr-slider-row">
              <header>
                <span>Actividad</span>
                <strong>{activity}</strong>
              </header>
              <input type="range" min={1} max={9} value={activity} onChange={(e) => setActivity(Number(e.target.value))} />
            </div>

            <div className="mr-slider-row">
              <header>
                <span>Volumen RX</span>
                <strong>{Math.round(volume * 100)} %</strong>
              </header>
              <input type="range" min={0} max={1.2} step={0.05} value={volume} onChange={(e) => setVolume(Number(e.target.value))} />
            </div>

            <div className="mr-slider-row">
              <header>
                <span>Duración (WPX/HST)</span>
                <strong>{durationMin} min</strong>
              </header>
              <input
                type="range"
                min={1}
                max={60}
                value={durationMin}
                disabled={running}
                onChange={(e) => setDurationMin(Number(e.target.value))}
              />
            </div>
          </div>

          <div className="mr-toggles">
            {[
              ['QSK', qsk, setQsk],
              ['QRN', qrn, setQrn],
              ['QRM', qrm, setQrm],
              ['QSB', qsb, setQsb],
              ['Flutter', flutter, setFlutter],
              ['Lids', lids, setLids]
            ].map(([label, val, setter]) => (
              <label key={label} className={`mr-toggle${val ? ' on' : ''}`}>
                <input type="checkbox" checked={val} onChange={(e) => setter(e.target.checked)} />
                {label}
              </label>
            ))}
          </div>
        </section>
      </div>

      {/* Bottom: Scoreboard + QSO Log */}
      <div className="mr-grid">
        <section className="mr-card">
          <h2>
            <span>Log de QSOs ({qsos.length})</span>
            {stats.finished && <span className="mr-badge tx">Concurso finalizado</span>}
          </h2>
          <div className="mr-log-wrap">
            <table className="mr-log-table">
              <thead>
                <tr>
                  <th>Tiempo</th>
                  <th>Call</th>
                  <th>Recibido</th>
                  <th>Enviado</th>
                  <th>{stats.isHst ? 'Pts' : 'Pref'}</th>
                  <th>Chk</th>
                </tr>
              </thead>
              <tbody>
                {qsos.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ color: 'var(--text-secondary, #94a3b8)', textAlign: 'center', padding: '18px' }}>
                      Pulsa <strong>Arrancar</strong> y <strong>F1 (CQ)</strong> o <strong>Enter</strong> para empezar.
                    </td>
                  </tr>
                ) : (
                  [...qsos].reverse().map((q) => (
                    <tr key={q.id}>
                      <td>{formatClock(q.timeSec)}</td>
                      <td><strong>{q.call}</strong></td>
                      <td>{q.rst} {String(q.nr).padStart(3, '0')}</td>
                      <td>{q.sentRst} {String(q.sentNr).padStart(3, '0')}</td>
                      <td>{q.pfx}</td>
                      <td>
                        <span className={`mr-chk ${q.err === 'OK' ? 'ok' : 'err'}`} title={q.trueCall ? `Real: ${q.trueCall} ${q.trueRst} ${q.trueNr}` : 'Not in log'}>
                          {q.err}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="mr-card">
          <h2>Puntuación</h2>
          <table className="mr-score-table">
            <thead>
              <tr>
                <th>Métrica</th>
                <th>Bruto (Raw)</th>
                <th>Verificado</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>QSOs</td>
                <td>{stats.rawQso}</td>
                <td><strong>{stats.verQso}</strong></td>
              </tr>
              {!stats.isHst && (
                <tr>
                  <td>Prefijos (Mult)</td>
                  <td>{stats.rawMult}</td>
                  <td><strong>{stats.verMult}</strong></td>
                </tr>
              )}
              <tr>
                <td>Puntos totales</td>
                <td>{stats.rawScore}</td>
                <td><strong>{stats.verScore}</strong></td>
              </tr>
            </tbody>
          </table>

          <div style={{ marginTop: '14px', fontSize: '0.84rem', color: 'var(--text-secondary, #94a3b8)' }}>
            <div>Base activa: <strong>{callsignCount}</strong> indicativos.</div>
            <label className="mr-file-btn" style={{ marginTop: '6px' }}>
              <i className="bi bi-upload"></i> Cargar lista propia (.txt o MASTER.DTA)
              <input type="file" accept=".txt,.dta,.csv" onChange={handleLoadCallsigns} />
            </label>
            {customListMsg && <div style={{ marginTop: '4px' }}>{customListMsg}</div>}
          </div>
        </section>
      </div>

      <footer className="mr-footer-note">
        <span>
          Motor DSP y operadores portados de{' '}
          <a href="https://github.com/VE3NEA/MorseRunner" target="_blank" rel="noreferrer">
            VE3NEA/MorseRunner
          </a>{' '}
          (Alex Shovkoplyas, VE3NEA) bajo licencia MPL-2.0.
        </span>
        <span>Atajos: F1–F8, Enter (ESM), Esc (parar TX), Alt+W (limpiar), PgUp/PgDn (WPM).</span>
      </footer>
    </div>
  )
}
