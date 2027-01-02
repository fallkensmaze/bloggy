import React from 'react';
import { SHIELDING_MATERIALS, getShieldingMaterial } from '../../utils/shieldingBarriers';
import { NCRP_DESIGN_GOALS, NCRP_PRESHIELDING, PRESHIELDING_SOURCE } from '../../utils/shieldingSizing';

const SIZING_MATERIALS = SHIELDING_MATERIALS.filter(material => material.ncrp);
const format = (value, digits = 3) => new Intl.NumberFormat('es-ES', { maximumSignificantDigits: digits,
  notation: value !== 0 && value < 0.001 ? 'scientific' : 'standard' }).format(value);
// A required thickness is rounded UP to the hundredth of a millimetre: never show less than the calculated one.
const thickness = value => new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 }).format(Math.ceil(value * 100 - 1e-6) / 100);
const materialText = id => id === 'lead' ? 'mm de plomo'
  : id === 'leaded-glass' ? 'mm Pb equivalentes, en vidrio plomado'
    : `mm de ${getShieldingMaterial(id)?.label.toLowerCase() ?? 'material'}`;

export function SizingMaterialSelector({ value, onChange }) {
  return <label className="shielding-field shielding-sizing-material"><span>Material del espesor adicional</span>
    <select aria-label="Material del espesor adicional" value={value ?? ''} onChange={event => onChange(event.target.value)}>
      {SIZING_MATERIALS.map(material => <option key={material.id} value={material.id}>{material.label}</option>)}
    </select></label>;
}

export function DesignGoalSelector({ point, onChange }) {
  const type = NCRP_DESIGN_GOALS.some(goal => goal.id === point.design_goal_type) ? point.design_goal_type : 'manual';
  return <label className="shielding-field sh-field"><span>Objetivo de diseño P · zona</span>
    <select aria-label={`Zona del objetivo de diseño · ${point.name}`} value={type} onChange={event => onChange(event.target.value)}>
      {NCRP_DESIGN_GOALS.map(goal => <option key={goal.id} value={goal.id}>{goal.label} · {format(goal.value)} mGy/semana</option>)}
      <option value="manual">Valor manual</option>
    </select></label>;
}

export function PreshieldingSelector({ configuration, onChange }) {
  return <>
    <label className="shielding-field"><span>Preblindaje de la primaria (x_pre)</span>
      <select aria-label={`Preblindaje · ${configuration.name}`} value={configuration.preshielding ?? 'none'} onChange={event => onChange(event.target.value)}>
        {NCRP_PRESHIELDING.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
      </select></label>
    <p className="shielding-help">{PRESHIELDING_SOURCE}. Solo entra en el espesor necesario de la primaria NCRP; el resultado con blindaje no lo usa.</p>
  </>;
}

/** The sizing of one method at one point, exactly as the evaluator returned it; only the display rounds. */
export function SizingResult({ sizing, title }) {
  if (!sizing) return null;
  const { status, material, goal_mGy_per_week: goal } = sizing;
  const noBarrier = sizing.unbarredPathCount;
  return <section className={`shielding-sizing shielding-sizing--${status}`} aria-label={`${title} · espesor necesario`}>
    <h5>Espesor necesario{Number.isFinite(goal) ? ` · P = ${format(goal)} mGy/semana` : ''}</h5>
    {status === 'incomplete' && <details>
      <summary>Dimensionamiento pendiente</summary>
      <ul>{sizing.errors.map(error => <li key={error}>{error}</li>)}</ul>
    </details>}
    {status === 'out_of_range' && <p><strong>P no se alcanza</strong> dentro del rango de NCRP 147: con {thickness(sizing.limit_mm)} {materialText(material)} quedan {format(sizing.achieved_mGy_per_week, 4)} mGy/semana.</p>}
    {status === 'complete' && (sizing.additional_mm === 0
      ? <p><strong>No hace falta añadir blindaje:</strong> con las capas declaradas resultan {format(sizing.achieved_mGy_per_week, 4)} mGy/semana.</p>
      : <>
        <p className="shielding-sizing-value"><strong>+ {thickness(sizing.additional_mm)} {materialText(material)}</strong></p>
        <p>Además de las capas declaradas, en cada trayectoria hasta el punto: de {format(sizing.initial_mGy_per_week, 4)} a {format(sizing.achieved_mGy_per_week, 4)} mGy/semana.</p>
        {!!sizing.barriers.length && <p>Barreras cruzadas: {sizing.barriers.map(barrier => `«${barrier.name}»`).join(', ')}.</p>}
        {noBarrier > 0 && <p className="shielding-sizing-warning">{noBarrier} de {sizing.pathCount} trayectorias no cruzan ninguna barrera dibujada: dibuja dónde irá ese blindaje.</p>}
      </>)}
    {!!sizing.warnings.length && <ul className="shielding-sizing-warning">{sizing.warnings.map(warning => <li key={warning}>{warning}</li>)}</ul>}
  </section>;
}
