import { allocateCsnWorkload, applyCsnPreset, applyCsnOccupancy, editCsnParameter, getCsnPreset } from '../../utils/shieldingCsnPresets';
import { shieldedWallCount, shieldingSummary } from '../../utils/shieldingBarriers';
import { ARCHER_CHECK_KVPS, transmissionFit } from '../../utils/shieldingTransmission';
import React, { useEffect, useRef } from 'react';
import { DesignGoalSelector, PreshieldingSelector, SizingMaterialSelector, SizingResult } from './ShieldingSizing';
import { applyDesignGoal } from '../../utils/shieldingSizing';
import { NcrpPresetSelector, NcrpOccupancySelector, CsnPresetSelector, CsnOccupancySelector, applyNcrpPresetNamed, pointEquipmentInfo } from './ShieldingDefaults';
import { allocateNcrpPatients, applyNcrpOccupancy, configurationGeometry, ctGroupSecondaryPerProcedure, editNcrpCtGroup, editNcrpParameter, getNcrpPreset, ncrpPresetLabel } from '../../utils/shieldingPresets';

const CSN_FIELDS = [
  ['output_mGy_m2_per_mA_min', 'Rendimiento primario', 'mGy·m²/(mA·min)'],
  ['scatter_fraction', 'Fracción de dispersión', 'adimensional'],
  ['reference_field_area_cm2', 'Área de referencia de esa fracción', 'cm²'],
  ['field_area_cm2', 'Área real del campo en el paciente', 'cm²'],
  ['largest_field_side_m', 'Lado mayor del campo en el paciente', 'm'],
  ['leakage_mGy_m2_per_mA_min', 'Rendimiento efectivo de fuga', 'mGy·m²/(mA·min)'],
];
const NCRP_FIELDS = [
  ['patients_per_week', 'Pacientes de esta configuración', 'pacientes/semana'],
  ['primary_mGy_per_patient_at_1m', 'K¹ primaria a 1 m', 'mGy/paciente'],
  ['secondary_mGy_per_patient_at_1m', 'K¹ secundaria total a 1 m', 'mGy/paciente'],
];
// Equipment without a beam in the plan has no primary coefficient: the primary is intercepted or aimed at the floor.
const NCRP_POINT_FIELDS = NCRP_FIELDS.filter(([key]) => key !== 'primary_mGy_per_patient_at_1m');
// NCRP 147 §5.6.1, one block per procedure group (head, body).
const CT_GROUP_FIELDS = [
  ['procedures_per_week', 'Exploraciones/semana', ''],
  ['dlp_mGy_cm', 'DLP', 'mGy·cm'],
  ['kappa_per_cm', 'κ', 'cm⁻¹'],
  ['scatter_factor', 'Factor de dispersión', 'adimensional'],
  ['contrast_fraction', 'Fracción repetida con contraste', '0–1'],
];
const CSN_POINT_HINT = 'CSN pendiente: este taller no modela TC, mamografía, escopia ni haz vertical con la Guía CSN 5.11.';
// NCRP 147 Figs. A.2 and A.3 draw CT transmission for two tube potentials; 140 kVp is the more transmissive one.
const CT_TRANSMISSIONS = [['ct-140', '140 kVp (conservador)'], ['ct-120', '120 kVp']];
const CONTRIBUTION_LABELS = { primary: 'Primaria', secondary: 'Secundaria', scatter: 'Dispersa', leakage: 'Fuga' };
const PATH_ORIGINS = { focus: 'Foco → punto', patient: 'Paciente → punto', equipment: 'Equipo → punto' };
const metres = value => new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 }).format(value);
const scientific = new Intl.NumberFormat('es-ES', { maximumSignificantDigits: 4, notation: 'scientific' });
const millimetres = new Intl.NumberFormat('es-ES', { maximumSignificantDigits: 3 });
// B and the lead equivalent are shown exactly as the evaluator returned them; nothing is recomputed here.
const transmissionText = value => value === 1 ? '1' : Number.isFinite(value) && value > 0 ? scientific.format(value) : 'pendiente';
const leadEquivalentText = value => Number.isFinite(value) && value > 0 ? `${millimetres.format(value)} mm Pb` : null;
// Attribution of the Archer row a scene names, without the page of its lead entry ("NCRP 147, tabla B.1, «Chest Room»").
const fitSource = (kind, row) => {
  const source = typeof row === 'string' && row ? transmissionFit(kind, row, 'lead')?.source : null;
  return source ? source.replace(/, p\. \d+$/, '') : null;
};
const kvpOf = value => ARCHER_CHECK_KVPS.includes(Number(value)) ? Number(value) : null;

function NumberField({ label, unit, value, onChange, max, context }) {
  return <label className="shielding-field">
    <span>{label} <small>{unit}</small></span>
    <input aria-label={context ? `${label} · ${context}` : label} type="number" min="0" max={max} step="any" inputMode="decimal" value={value ?? ''}
      placeholder="Sin definir" onChange={event => onChange(event.target.value)} />
  </label>;
}

function dose(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'Pendiente';
  if (value === 0) return '0';
  return new Intl.NumberFormat('es-ES', { maximumSignificantDigits: 4,
    notation: value < 0.001 || value >= 10000 ? 'scientific' : 'standard' }).format(value);
}

// A profile total is shown only while every member holds a valid non-negative count.
const validCount = n => (typeof n === 'number' || (typeof n === 'string' && n.trim() !== '')) && Number.isFinite(Number(n)) && Number(n) >= 0;
const sumOrPending = counts => counts.every(validCount) ? dose(counts.reduce((sum, n) => sum + Number(n), 0)) : 'pendiente';

const countLabel = count => `${count} ${count === 1 ? 'dato' : 'datos'}`;

function ComponentList({ source, components, total = true }) {
  return <dl>
    {components.map(([key, label]) => <React.Fragment key={key}>
      <dt>{label}</dt><dd>{dose(source[key])}</dd>
    </React.Fragment>)}
    {total && <>
      <dt><strong>Total con ocupación T</strong></dt>
      <dd><strong>{dose(source.total_mGy_per_week)}</strong></dd>
    </>}
  </dl>;
}

// The straight paths of one configuration: what each contribution crosses, its lead equivalent and its transmission B.
function PathList({ paths }) {
  if (!Array.isArray(paths) || !paths.length) return null;
  return <ul className="shielding-paths" aria-label="Trayectorias y transmisión">
    {paths.map((path, index) => {
      const barriers = Array.isArray(path.barriers) ? path.barriers : [];
      const equivalent = leadEquivalentText(path.leadEquivalent_mm);
      const notes = [].concat(path.notes ?? []).filter(note => typeof note === 'string' && note);
      return <li key={index}>
        <strong>{CONTRIBUTION_LABELS[path.role] ?? path.role} · {PATH_ORIGINS[path.from] ?? path.from}</strong>
        {': '}{barriers.length ? barriers.map(barrier => `«${barrier.name}» ${shieldingSummary(barrier.layers) || 'sin blindaje'}`).join(' · ') : 'sin barreras con blindaje en el trayecto'}
        {Number.isFinite(path.transmission)
          ? <> · {equivalent ? `equivalente en plomo ${equivalent} · ` : ''}<span className="shielding-b">B = {transmissionText(path.transmission)}</span></>
          : ' · transmisión pendiente'}
        {notes.map((note, noteIndex) => <small className="shielding-path-note" key={noteIndex}>{note}</small>)}
      </li>;
    })}
  </ul>;
}

// Result of one configuration with its layers; a beam's secondary keeps the larger transmission of its two paths.
function ShieldedDetail({ detail, components, title }) {
  const shielded = detail.shielded;
  const secondaryPaths = (shielded.paths ?? []).filter(path => path.role === 'secondary');
  return <div className="shielding-detail-shielded">
    <p className="shielding-detail-title">{title}</p>
    <ComponentList source={shielded} components={components} total={false} />
    <PathList paths={shielded.paths} />
    {secondaryPaths.length > 1 && <p className="shielding-help">La secundaria usa la mayor transmisión de sus dos trayectorias (foco y paciente), la opción conservadora
      {Number.isFinite(shielded.transmission?.secondary) ? `: B = ${transmissionText(shielded.transmission.secondary)}` : ''}.</p>}
  </div>;
}

/** `shieldedView` is null while no barrier declares layers; otherwise `{ title, caption }` for the column with them. */
function MethodResult({ method, title, components, hint, describePoint, shieldedView }) {
  if (!method) return null;
  const shielded = shieldedView && method.shielded ? method.shielded : null;
  return <div className="shielding-method-result">
    <h4>{title}</h4>
    <div className={`shielding-columns${shielded ? ' has-shielded' : ''}`}>
      <section className="shielding-column shielding-column--unshielded" aria-label={`${title} · sin blindaje`}>
        {shielded && <h5>Sin blindaje</h5>}
        <ComponentList source={method} components={components} />
      </section>
      {shielded && <section className="shielding-column shielding-column--shielded" aria-label={`${title} · ${shieldedView.title}`}>
        <h5>{shieldedView.title}</h5>
        <ComponentList source={shielded} components={components} />
        {shieldedView.caption && <p className="shielding-column-caption">{shieldedView.caption}</p>}
        {method.status !== 'complete'
          ? <p className="shielding-column-caption">Pendiente: completa primero el resultado sin blindaje.</p>
          : !!shielded.errors.length && <details className="shielding-shielded-errors">
            <summary>Revisar {countLabel(shielded.errors.length)}</summary>
            <ul>{shielded.errors.map((error, index) => <li key={index}>{error}</li>)}</ul>
          </details>}
        {!!shielded.warnings.length && <div className="shielding-shielded-notes">
          <strong>Notas del cálculo</strong>
          <ul>{shielded.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>
        </div>}
      </section>}
    </div>
    <SizingResult sizing={method.sizing} title={title} />
    {hint && <p className="shielding-result-hint">{hint}</p>}
    {!!method.errors.length && <details className="shielding-missing-data">
      <summary>Revisar {countLabel(method.errors.length)}</summary>
      <ul>{method.errors.map((error, index) => <li key={index}>{error}</li>)}</ul>
    </details>}
    {!!method.details.length && <details className="shielding-calculation-detail">
      <summary>Ver por orientación</summary>
      {method.details.map((detail, index) => <div key={detail.configurationId ?? index}>
        <strong>{detail.name || `Orientación ${index + 1}`}</strong>
        {detail.geometry === 'point' ? describePoint?.(detail) : <p>{detail.primaryApplies === true ? 'Con exposición primaria en planta.' :
          detail.primaryApplies === false ? 'Fuera del haz primario en planta.' : 'Primaria sin evaluar o configuración sin carga.'}</p>}
        <ComponentList source={detail} components={components} total={false} />
        {shielded && detail.shielded && <ShieldedDetail detail={detail} components={components} title={shieldedView.title} />}
      </div>)}
    </details>}
  </div>;
}

/** UI-only adapter. All scene changes stay in the parent's transient state. */
export default function ShieldingCalculationPanel({ scene, onChangeScene, results, onCalculate }) {
  const configurations = scene.configurations || [];
  const points = scene.points || [];
  const updateConfiguration = (index, method, field, value) => onChangeScene({ ...scene,
    configurations: configurations.map((configuration, current) => current !== index ? configuration :
      { ...configuration, [method]: method === 'ncrp' ? editNcrpParameter(configuration.ncrp, field, value) :
        editCsnParameter(configuration.csn, field, value) }) });
  // Edits of one CT procedure group; editNcrpCtGroup sets the manual-workload and confirmation flags.
  const updateCtGroup = (index, groupId, field, value) => onChangeScene({ ...scene,
    configurations: configurations.map((configuration, current) => current !== index ? configuration :
      { ...configuration, ncrp: editNcrpCtGroup(configuration.ncrp, groupId, field, value) }) });
  const updatePoint = (index, field, value) => onChangeScene({ ...scene,
    points: points.map((point, current) => current === index ? { ...point, [field]: value,
      ...(field === 'ncrp_occupancy' ? { ncrp_occupancy_type: 'manual' } : {}),
      ...(field === 'csn_occupancy' ? { csn_occupancy_type: 'manual' } : {}),
      ...(field === 'design_goal_mGy_per_week' ? { design_goal_type: 'manual' } : {}) } : point) });
  const profileIds = [...new Set(configurations.map(c => c.ncrp?.preset_id).filter(id => getNcrpPreset(id)))];
  const csnPreset = getCsnPreset(scene.csnPresetId);
  const beamCount = configurations.filter(c => configurationGeometry(c) === 'beam').length;
  const equipmentCount = configurations.length - beamCount;
  const placed = [beamCount > 0 && `${beamCount} ${beamCount === 1 ? 'orientación' : 'orientaciones'} del equipo`,
    equipmentCount > 0 && `${equipmentCount} ${equipmentCount === 1 ? 'equipo' : 'equipos'} sin haz en planta`].filter(Boolean).join(' · ');
  const readiness = [
    [scene.calibrated, scene.calibrated ? 'Escala en metros' : 'Calibra el plano'],
    [configurations.length > 0, configurations.length ? placed : 'Dibuja una orientación (E) o coloca un equipo sin haz en planta (T)'],
    [points.length > 0, points.length ? `${points.length} ${points.length === 1 ? 'punto' : 'puntos'} de cálculo` : 'Coloca un punto de cálculo (P)'],
  ];
  // Result details of equipment without a beam in the plan: distance, the primary note and each CT group's share.
  const primaryNote = detail => pointEquipmentInfo(configurations.find(c => c.id === detail.configurationId)?.ncrp?.preset_id).note;
  const describeNcrpPoint = detail => {
    const note = primaryNote(detail);
    return <>
      <p>Equipo sin haz en planta: solo secundaria desde su posición{Number.isFinite(detail.secondaryDistance_m) ? ` (d = ${metres(detail.secondaryDistance_m)} m)` : ''}.</p>
      {note && <p>{note}</p>}
      {Array.isArray(detail.groups) && <ul className="shielding-ct-contributions">{detail.groups.map(group => <li key={group.id}>
        {group.label}: {dose(group.secondary_mGy_per_week)} mGy/semana · {dose(group.procedures_per_week)} exploraciones/semana × K¹ {dose(group.secondary_mGy_per_procedure_at_1m)} mGy a 1 m</li>)}</ul>}
    </>;
  };
  const describeCsnPoint = () => <p>Equipo sin haz en planta: la Guía CSN 5.11 no se modela en este taller y su método queda pendiente.</p>;
  const ready = readiness.every(([done]) => done);
  const declaredBarriers = shieldedWallCount(scene);
  // The column with layers appears only when the calculated scene declared some; results always belong to their scene.
  const shieldedResults = (results?.shielding?.declaredBarrierCount ?? 0) > 0;
  const csnKvps = point => [...new Set((point.csn?.details ?? []).map(detail => detail.shielded?.kvp).filter(Number.isFinite))];
  const csnShieldedView = point => {
    const kvps = csnKvps(point);
    return { title: `Comprobación Archer · ${kvps.length ? `${kvps.join(' / ')} kVp` : 'kVp sin definir'}`,
      caption: 'Ajustes de NCRP 147 (tabla A.1) a la tensión del perfil; la fuga usa la exponencial a 150 kVp. No son los gráficos de GS 5.11.' };
  };
  const ncrpShieldedView = { title: 'Con blindaje', caption: 'Ajustes de Archer de NCRP 147: tabla B.1 (primaria), tabla C.1 (secundaria) y figs. A.2–A.3 (TC).' };
  const resultsRef = useRef(null);
  useEffect(() => {
    if (results) resultsRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, [results]);

  return <section className="shielding-calculation-panel" aria-label="Cálculos CSN y NCRP">
    <div className="shielding-calculation-scope">
      <strong>En planta · Sin blindaje y con blindaje declarado</strong>
      <p>Muestra el kerma en cada punto sin barreras y, si declaras capas en ellas, también con ellas.
        Las capas atenúan con los ajustes de Archer de NCRP 147 (equivalente en plomo por capa), sin paciente,
        receptor de imagen ni suelo ni techo. Además calcula el espesor que falta en cada punto para llegar a su
        objetivo de diseño P. No evalúa la conformidad de la instalación.</p>
      {declaredBarriers > 0
        ? <p>El blindaje declarado en {declaredBarriers} {declaredBarriers === 1 ? 'barrera' : 'barreras'} se aplica al resultado con blindaje.</p>
        : <p>Sin capas declaradas en las barreras: solo se calcula el resultado sin blindaje.</p>}
    </div>
    <ul className="shielding-readiness" aria-label="Datos para calcular">
      {readiness.map(([done, label]) => <li key={label} className={done ? 'done' : ''}>{label}</li>)}
      <li className="done">NCRP 147 · valores de referencia cargados, T = 1</li>
      <li className={csnPreset ? 'done' : 'optional'}>{csnPreset ? `CSN 5.11 · ${csnPreset.label}` : 'CSN 5.11 · elige un perfil para calcularlo (opcional)'}</li>
    </ul>
    <CsnPresetSelector scene={scene} onApply={presetId => onChangeScene(applyCsnPreset(scene, presetId))} />
    <SizingMaterialSelector value={scene.sizingMaterial} onChange={sizingMaterial => onChangeScene({ ...scene, sizingMaterial })} />
    <button className="shielding-calculate-button" type="button" onClick={onCalculate}
      disabled={!ready}>Calcular CSN y NCRP</button>
    {!ready && <p className="shielding-help">Para calcular falta: {readiness.filter(([done]) => !done).map(([, label]) => label).join(' · ')}.</p>}
    <details className="shielding-calculation-inputs">
      <summary>Editar parámetros y valores CSN / NCRP</summary>
      <p className="shielding-help">Las orientaciones del mismo perfil se reparten por igual su N de referencia.
        Es un reparto inicial de la aplicación, editable, no un factor U tabulado. Bucky y otras direcciones
        son perfiles complementarios: cada uno usa N de la sala sin repetir la secundaria de sala completa.</p>
      {equipmentCount > 0 && <p className="shielding-help">El equipo sin haz en planta (TC, mamografía, escopia, haz vertical) solo aporta
        secundaria desde su posición. Un tubo vertical y otro horizontal del mismo perfil R&amp;F comparten su N de referencia.</p>}
      {profileIds.map(id => {
        const preset = getNcrpPreset(id);
        const members = configurations.filter(c => c.ncrp?.preset_id === id);
        const label = members.every(c => configurationGeometry(c) === 'point') ? ncrpPresetLabel(preset, 'point') : preset.label;
        const manual = members.some(c => c.ncrp.patients_mode === 'manual') && ' · incluye valores manuales; revisa la carga total del perfil.';
        if (preset.model === 'ct-dlp') {
          // CT counts procedures per group, so a profile total is one sum per group rather than one N.
          const groupIds = [...new Set(members.flatMap(c => (c.ncrp.ct_groups ?? []).map(group => group?.id)))];
          const sums = groupIds.map(groupId => {
            const groups = members.map(c => (c.ncrp.ct_groups ?? []).find(group => group?.id === groupId));
            return `${groups.find(Boolean)?.label ?? groupId} = ${sumOrPending(groups.map(group => group?.procedures_per_week))}`;
          });
          return <p className="shielding-profile-total" key={id}>{label}: suma {sums.join(' · ')} exploraciones/semana{manual}</p>;
        }
        return <p className="shielding-profile-total" key={id}>{label}: suma N = {sumOrPending(members.map(c => c.ncrp.patients_per_week))} pacientes/semana{manual}</p>;
      })}
      <NumberField label="Carga total del equipo · CSN" unit="mA·min/semana" value={scene.csnTotalWorkload}
        onChange={value => onChangeScene({ ...scene, csnTotalWorkload: value, csnWorkloadModified: true })} />
      <p className="shielding-help">Esta carga se reparte con el porcentaje de cada orientación.
        NCRP usa sus propios pacientes por orientación; no se les aplica ese porcentaje.</p>
      {!configurations.length && <p>Añade una orientación (E) o un equipo sin haz en planta (T) sobre el plano.</p>}
      {configurations.map((configuration, index) => {
        const point = configurationGeometry(configuration) === 'point';
        const ct = point && configuration.ncrp?.model === 'ct-dlp';
        return <details className="shielding-config-data"
        key={configuration.id ?? index} open={configurations.length === 1}>
        <summary>{configuration.name || `${point ? 'Equipo' : 'Orientación'} ${index + 1}`} · coeficientes</summary>
        <NcrpPresetSelector configuration={configuration}
          onApply={presetId => onChangeScene(applyNcrpPresetNamed(scene, configuration.id, presetId))} />
        {!configuration.patient && <p className="shielding-help">{point ? 'Falta colocar el equipo en el plano.' : 'Falta colocar la entrada del haz en el paciente en esta orientación.'}</p>}
        {point ? <p className="shielding-help">CSN 5.11 no se aplica a este equipo en el taller: no modela TC, mamografía, escopia ni haz vertical
          y su método queda pendiente. El equipo no recibe porcentaje de carga CSN.</p> : <details className="shielding-method-inputs">
          <summary>Guía CSN · carga y rendimientos</summary>
          <p className="shielding-help">Distribución direccional declarada, que sustituye al U tabulado.
            Introduce rendimientos en kerma a la tensión de trabajo. La fuga efectiva debe incluir
            la corrección que corresponda; no se añade ningún factor implícito.</p>
          {configuration.csn?.coefficients_modified && <p className="shielding-help">Parámetros personalizados desde el perfil CSN seleccionado.</p>}
          <NumberField label="Carga CSN de esta orientación" unit="% del total del equipo" max="100" context={configuration.name}
            value={configuration.usePercent} onChange={value => onChangeScene({ ...scene,
              configurations: configurations.map((c, i) => i === index ? { ...c, usePercent: value, usePercentMode: 'manual' } : c) })} />
          {getCsnPreset(scene.csnPresetId) && <label className="shielding-checkbox">
            <input type="checkbox" aria-label={`Reparto automático CSN · ${configuration.name}`}
              checked={configuration.usePercentMode === 'automatic'} onChange={event => onChangeScene(allocateCsnWorkload({ ...scene,
                configurations: configurations.map((c, i) => i === index ? { ...c, usePercentMode: event.target.checked ? 'automatic' : 'manual' } : c) }))} />
            <span>Repartir por igual la carga CSN entre las orientaciones. Revisa que la suma sea 100 % si hay porcentajes manuales.</span>
          </label>}
          {getCsnPreset(configuration.csn?.preset_id) && <>
            <p className="shielding-help">Fuga L = límite × f / Qh. Editar Qh, f o el límite recalcula L;
              editar L directamente activa un rendimiento de fuga manual.</p>
            {[
              ['qh_mA_min_per_hour', 'Carga máxima en una hora Qh', 'mA·min/h'],
              ['leakage_factor', 'Factor de corrección de fuga f', 'adimensional'],
              ['leakage_limit_mGy_per_hour_at_1m', 'Límite de fuga a 1 m', 'mGy/h'],
            ].map(([key, label, unit]) => <NumberField key={key} label={label} unit={unit} context={configuration.name}
              max={key === 'leakage_factor' ? 1 : undefined} value={configuration.csn?.[key]}
              onChange={value => updateConfiguration(index, 'csn', key, value)} />)}
            <p className="shielding-help">{configuration.csn.leakage_mode === 'manual' ? 'L manual: Qh, f y el límite mostrados no se aplican hasta editarlos.' : 'L calculado a partir de Qh, f y el límite mostrados.'}</p>
          </>}
          {CSN_FIELDS.map(([key, label, unit]) => <NumberField key={key} label={label} unit={unit}
            context={configuration.name} max={key === 'scatter_fraction' ? 1 : undefined} value={configuration.csn?.[key]}
            onChange={value => updateConfiguration(index, 'csn', key, value)} />)}
          <label className="shielding-field"><span>Tensión de la comprobación Archer <small>kVp</small></span>
            <select aria-label={`Tensión de la comprobación Archer (kVp) · ${configuration.name}`} value={kvpOf(configuration.csn?.kvp) ?? ''}
              onChange={event => updateConfiguration(index, 'csn', 'kvp', event.target.value === '' ? '' : Number(event.target.value))}>
              {kvpOf(configuration.csn?.kvp) === null && <option value="">Sin definir (comprobación pendiente)</option>}
              {ARCHER_CHECK_KVPS.map(kvp => <option key={kvp} value={kvp}>{kvp} kVp</option>)}
            </select></label>
          <p className="shielding-help">El perfil CSN fija esta tensión; con datos manuales, elígela. Solo escoge el ajuste de la tabla A.1 de
            NCRP 147 para el resultado con blindaje (una comprobación, no los gráficos de GS 5.11) y no cambia ningún rendimiento CSN.</p>
          <label className="shielding-field"><span>Procedencia y condiciones CSN</span>
            <textarea rows="2" value={configuration.csn?.provenance ?? ''}
              placeholder="Referencia, fecha, tensión y condiciones de medida o cálculo"
              onChange={event => updateConfiguration(index, 'csn', 'provenance', event.target.value)} /></label>
        </details>}
        <details className="shielding-method-inputs" open>
          <summary>NCRP 147 · {ct ? 'exploraciones y perfil' : 'pacientes y perfil'}</summary>
          {ct ? <p className="shielding-help">Método DLP de NCRP 147 §5.6.1. K¹ secundaria por exploración a 1 m del isocentro = factor de
            dispersión × κ × DLP × (1 + fracción repetida con contraste); el factor es 1 para cabeza (ec. 5.10a) y 1,2 para cuerpo (ec. 5.10b).
            Los valores iniciales son el ejemplo de NCRP, no la carga de un centro: sustituye las exploraciones y los DLP por los de tus protocolos.
            Al editar las exploraciones, tu valor queda fijo aunque añadas o borres otros TC.</p>
            : <p className="shielding-help">K¹ secundaria incluye dispersión y fuga; se precarga el valor mayor de las
            direcciones tabuladas. N corresponde a {point ? 'este equipo' : 'esta orientación'}, después del reparto inicial del perfil.
            Al editar N, tu valor queda fijo aunque añadas o borres {point ? 'otros equipos' : 'otras orientaciones'}.</p>}
          {ct ? (configuration.ncrp.ct_groups ?? []).map((group, groupIndex) => {
            const label = group?.label || `Grupo ${groupIndex + 1}`;
            const k1 = ctGroupSecondaryPerProcedure(group);
            return <fieldset className="shielding-ct-group" key={group?.id ?? groupIndex}>
              <legend>{label}</legend>
              {CT_GROUP_FIELDS.map(([key, fieldLabel, unit]) => <NumberField key={key} label={fieldLabel} unit={unit}
                max={key === 'contrast_fraction' ? 1 : undefined} context={`${label} · ${configuration.name}`} value={group?.[key]}
                onChange={value => updateCtGroup(index, group?.id, key, value)} />)}
              <p className="shielding-ct-k1">K¹ secundaria por exploración a 1 m: <strong>{k1 === null ? 'Pendiente' : `${dose(k1)} mGy`}</strong></p>
            </fieldset>;
          }) : (point ? NCRP_POINT_FIELDS : NCRP_FIELDS).map(([key, label, unit]) => <NumberField key={key} label={label} unit={unit}
            context={configuration.name} value={configuration.ncrp?.[key]} onChange={value => updateConfiguration(index, 'ncrp', key, value)} />)}
          {!point && <PreshieldingSelector configuration={configuration} onChange={preshielding => onChangeScene({ ...scene,
            configurations: configurations.map((c, i) => i === index ? { ...c, preshielding } : c) })} />}
          {ct && <>
            <label className="shielding-field"><span>Transmisión de TC</span>
              <select aria-label={`Transmisión de TC · ${configuration.name}`} value={configuration.ncrp?.transmission_secondary ?? ''}
                onChange={event => updateConfiguration(index, 'ncrp', 'transmission_secondary', event.target.value)}>
                {!CT_TRANSMISSIONS.some(([id]) => id === configuration.ncrp?.transmission_secondary) && <option value="">Sin definir (resultado con blindaje pendiente)</option>}
                {CT_TRANSMISSIONS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select></label>
            <p className="shielding-help">Curvas de las figs. A.2 y A.3 de NCRP 147; solo hay transmisión de TC para plomo y hormigón.</p>
          </>}
          {(fitSource('primary', configuration.ncrp?.transmission_primary) || fitSource('secondary', configuration.ncrp?.transmission_secondary)) && <p className="shielding-help shielding-fit-source">
            Ajuste con blindaje{fitSource('primary', configuration.ncrp?.transmission_primary) ? ` · primaria: ${fitSource('primary', configuration.ncrp.transmission_primary)}` : ''}
            {fitSource('secondary', configuration.ncrp?.transmission_secondary) ? ` · secundaria: ${fitSource('secondary', configuration.ncrp.transmission_secondary)}` : ''}.
            Cambiar o restaurar el perfil NCRP lo actualiza; editar los coeficientes no.</p>}
          {getNcrpPreset(configuration.ncrp?.preset_id) && <label className="shielding-checkbox">
            <input type="checkbox" aria-label={`Reparto automático NCRP · ${configuration.name}`}
              checked={configuration.ncrp.patients_mode === 'automatic'}
              onChange={event => onChangeScene(allocateNcrpPatients({ ...scene, configurations: configurations.map((c, i) =>
                i === index ? { ...c, ncrp: { ...c.ncrp, patients_mode: event.target.checked ? 'automatic' : 'manual' } } : c) }))} />
            <span>{ct ? 'Repartir automáticamente las exploraciones de referencia entre los TC de este perfil.'
              : point ? 'Repartir automáticamente N de referencia entre los equipos y orientaciones de este perfil.'
              : 'Repartir automáticamente N de referencia entre las orientaciones de este perfil.'}</span>
          </label>}
          <label className="shielding-field"><span>Perfil NCRP</span>
            <input type="text" value={configuration.ncrp?.profile ?? ''} placeholder="Distribución de carga y condiciones aplicables"
              onChange={event => updateConfiguration(index, 'ncrp', 'profile', event.target.value)} /></label>
          <label className="shielding-field"><span>Procedencia NCRP</span>
            <textarea rows="2" value={configuration.ncrp?.provenance ?? ''} placeholder="Referencia exacta, edición y condiciones del perfil"
              onChange={event => updateConfiguration(index, 'ncrp', 'provenance', event.target.value)} /></label>
          <label className="shielding-checkbox">
            <input type="checkbox" aria-label={`Confirmar envolvente secundaria NCRP · ${configuration.name}`}
              checked={configuration.ncrp?.secondary_envelope_confirmed === true}
              onChange={event => updateConfiguration(index, 'ncrp', 'secondary_envelope_confirmed', event.target.checked)} />
            <span>{ct ? 'Usar κ como secundaria isótropa (dispersión más una pequeña fuga) a 1 m del isocentro. Activo de inicio para los valores de NCRP; al editar κ o el factor de dispersión hay que confirmarlo de nuevo.'
              : 'Usar K¹ secundaria como envolvente de dispersión y fuga para las direcciones evaluadas. Activo de inicio para el perfil tabulado; al editar K¹ secundaria hay que revisar esta opción.'}</span>
          </label>
          {point && pointEquipmentInfo(configuration.ncrp?.preset_id).note && <p className="shielding-help">{pointEquipmentInfo(configuration.ncrp?.preset_id).note}</p>}
          <p className="shielding-help">{point ? 'La distancia secundaria se mide desde la posición del equipo (isocentro, mama o paciente) hasta el punto.'
            : 'La distancia secundaria será la menor entre foco–punto y paciente–punto, conforme a la opción conservadora de NCRP 147 §4.1.7.3.'}</p>
        </details>
      </details>;
      })}
      <details className="shielding-point-data">
        <summary>Ocupación y objetivo de diseño de los puntos</summary>
        {!points.length && <p>Coloca un punto sobre el plano para evaluarlo.</p>}
        {points.map((point, index) => <fieldset key={point.id ?? index}>
          <legend>{point.name || `Punto ${index + 1}`}</legend>
          <CsnOccupancySelector point={point} onChange={type => onChangeScene({ ...scene,
            points: points.map((p, i) => i === index ? applyCsnOccupancy(p, type) : p) })} />
          <NcrpOccupancySelector point={point} onChange={type => onChangeScene({ ...scene,
            points: points.map((p, i) => i === index ? applyNcrpOccupancy(p, type) : p) })} />
          <NumberField label="Ocupación T · CSN" unit="fracción, mayor que 0 y hasta 1" max="1"
            context={point.name} value={point.csn_occupancy} onChange={value => updatePoint(index, 'csn_occupancy', value)} />
          <NumberField label="Ocupación T · NCRP" unit="fracción, mayor que 0 y hasta 1" max="1"
            context={point.name} value={point.ncrp_occupancy} onChange={value => updatePoint(index, 'ncrp_occupancy', value)} />
          <DesignGoalSelector point={point} onChange={type => onChangeScene({ ...scene,
            points: points.map((p, i) => i === index ? applyDesignGoal(p, type) : p) })} />
          <NumberField label="Objetivo de diseño P" unit="mGy/semana" context={point.name} value={point.design_goal_mGy_per_week}
            onChange={value => updatePoint(index, 'design_goal_mGy_per_week', value)} />
        </fieldset>)}
      </details>
      <p className="shielding-help">Perfiles NCRP 147: radiografía (tablas 4.1, 4.3, 4.5 y 4.7), escopia de telemando y mamografía
        (tablas 4.3 y 4.7, solo secundaria) y TC (§5.6.1, método DLP). Los cambios permanecen solo en esta pestaña.</p>
    </details>
    {results && <div className="shielding-calculation-results" aria-live="polite" ref={resultsRef}>
      <h3>Resultados · mGy/semana con ocupación T</h3>
      {shieldedResults
        ? <p className="shielding-result-hint shielding-model">Con blindaje: {results.shielding.model}. Cada contribución se multiplica por la transmisión de las capas que cruza su trayectoria.</p>
        : <p className="shielding-result-hint shielding-no-layers">Ninguna barrera tiene capas declaradas: solo se muestra el resultado sin blindaje. Declara capas en una pared, puerta, ventana o barrera para ver el resultado con blindaje.</p>}
      {results.points.map(point => <section className="shielding-point-result" key={point.pointId}>
        <h3>{point.name}</h3>
        <div className={`shielding-method-comparison${shieldedResults ? ' has-shielded' : ''}`}>
          <MethodResult method={point.ncrp} title="NCRP 147" describePoint={describeNcrpPoint} shieldedView={shieldedResults ? ncrpShieldedView : null} components={[
            ['primary_mGy_per_week', 'Primaria'], ['secondary_mGy_per_week', 'Dispersa + fuga']]} />
          <MethodResult method={point.csn} title="CSN · dirección declarada" describePoint={describeCsnPoint} shieldedView={shieldedResults ? csnShieldedView(point) : null}
            hint={equipmentCount > 0 ? CSN_POINT_HINT : csnPreset ? null : 'Sin perfil CSN: selecciona uno arriba o introduce los datos en «Editar parámetros».'} components={[
            ['primary_mGy_per_week', 'Primaria'], ['scatter_mGy_per_week', 'Dispersa'], ['leakage_mGy_per_week', 'Fuga']]} />
        </div>
      </section>)}
      <details className="shielding-calculation-limitations"><summary>Alcance de esta evaluación</summary>
        <ul>{results.limitations.map(text => <li key={text}>{text}</li>)}</ul>
      </details>
    </div>}
  </section>;
}
