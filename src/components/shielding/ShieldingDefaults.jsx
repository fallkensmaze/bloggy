import { CSN_PRESETS, CSN_OCCUPANCIES, CSN_REFERENCE_URL, getCsnPreset } from '../../utils/shieldingCsnPresets';
import { NCRP_OCCUPANCIES, NCRP_POINT_PRIMARY_NOTES, NCRP_REFERENCE_URL, applyNcrpPreset, configurationGeometry, getNcrpPreset, ncrpPresetLabel, ncrpPresetsForGeometry } from '../../utils/shieldingPresets';

// Equipment without a primary beam in the plan (CT, mammography, fluoroscopy, tube aimed at the floor).
// Names and badges are keyed by profile because two radiography profiles share one modality; a profile
// the table does not know falls back to its modality, then to a neutral label.
const POINT_BY_PRESET = {
  ct: { name: 'TC', badge: 'TC' },
  mammography: { name: 'Mamógrafo', badge: 'MG' },
  'rf-fluoroscopy': { name: 'Escopia', badge: 'RF' },
  'rf-radiographic': { name: 'Grafía vertical', badge: 'RX↓' },
  'rad-other': { name: 'Mesa vertical', badge: 'RX↓' },
};
const POINT_BY_MODALITY = {
  ct: { name: 'TC', badge: 'TC' }, mammography: { name: 'Mamógrafo', badge: 'MG' },
  fluoroscopy: { name: 'Escopia', badge: 'RF' }, radiography: { name: 'Equipo vertical', badge: 'RX↓' },
};
const MODALITY_LABELS = { ct: 'TC', mammography: 'Mamografía', fluoroscopy: 'Escopia', radiography: 'Radiografía · haz vertical' };

/** Display facts of point equipment, from its NCRP profile id: base name, canvas badge, modality and primary note. */
export function pointEquipmentInfo(presetId) {
  const preset = getNcrpPreset(presetId);
  const known = POINT_BY_PRESET[preset?.id] ?? POINT_BY_MODALITY[preset?.modality] ?? { name: 'Equipo', badge: 'RX' };
  return { ...known, modality: MODALITY_LABELS[preset?.modality] ?? 'Sin haz en planta', ct: preset?.model === 'ct-dlp',
    note: NCRP_POINT_PRIMARY_NOTES[preset?.pointPrimary] ?? null };
}

// 'TC 1', 'TC 2'...: the first number not taken by another configuration, so deleting one never repeats a name.
export function equipmentName(base, configurations) {
  const used = new Set(configurations.map(configuration => configuration.name));
  let number = 1;
  while (used.has(`${base} ${number}`)) number++;
  return `${base} ${number}`;
}

/** applyNcrpPreset, renaming point equipment that still carries the automatic name of its previous type
 * ('TC 1' becomes 'Mamógrafo 1'); a name the user typed is kept. */
export function applyNcrpPresetNamed(scene, configurationId, presetId) {
  const next = applyNcrpPreset(scene, configurationId, presetId);
  const current = scene.configurations.find(configuration => configuration.id === configurationId);
  if (configurationGeometry(current) !== 'point') return next;
  const previous = pointEquipmentInfo(current.ncrp?.preset_id).name;
  const base = pointEquipmentInfo(presetId).name;
  const automatic = new RegExp(`^${previous.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\d+$`);
  if (previous === base || !automatic.test(current.name ?? '')) return next;
  const name = equipmentName(base, next.configurations.filter(configuration => configuration.id !== configurationId));
  return { ...next, configurations: next.configurations.map(configuration => configuration.id === configurationId ? { ...configuration, name } : configuration) };
}

// A number that is not there prints nothing rather than "undefined" or "NaN".
const spanish = (value, options) => Number.isFinite(value) ? value.toLocaleString('es-ES', options) : '';
const SUPERSCRIPT = { '-': '⁻', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };
// 0.036 -> "3,6·10⁻²", the way the guide prints the mammography reference.
function scientific(value) {
  const exponent = Math.floor(Math.log10(value));
  const mantissa = Number((value / 10 ** exponent).toPrecision(3));
  return `${spanish(mantissa)}·10${[...String(exponent)].map(character => SUPERSCRIPT[character]).join('')}`;
}
const RF_PROFILES = ['rf-fluoroscopy', 'rf-radiographic'];
const RF_NOTE = 'NCRP 147 §5.4 supone un tubo de escopia bajo la mesa. Con el tubo sobre la mesa, revisa si K¹ secundaria sigue siendo aplicable: la dispersión hacia paredes y techo a la altura del operador puede ser mayor.';

// Reference line under the selector. Every number comes from the profile and a missing field is left out,
// so nothing prints "undefined": CT has no N, and mammography keeps no reference field.
function referenceText(preset, geometry) {
  if (geometry !== 'point') {
    return `Referencia: ${preset.patients} pacientes/semana, actividad media. Campo de referencia: ${preset.fieldArea} cm² a ${preset.referenceDistance} m.`;
  }
  if (preset.model === 'ct-dlp') {
    const { body, head } = preset.ctGroups ?? {};
    if (![body?.procedures, head?.procedures, body?.dlp, head?.dlp].every(Number.isFinite)) return 'Ejemplo NCRP 147 §5.6.1. Sustitúyelo por los protocolos y la actividad del centro.';
    const grouped = value => spanish(value, { useGrouping: 'always' });
    const contrast = body.contrastFraction === head.contrastFraction ? `, ${spanish(body.contrastFraction * 100)} % con y sin contraste` : '';
    return `Ejemplo NCRP 147 §5.6.1: ${grouped(body.procedures)} exploraciones de cuerpo y ${grouped(head.procedures)} de cabeza por semana, ` +
      `DLP ${grouped(body.dlp)} y ${grouped(head.dlp)} mGy·cm${contrast}. Sustitúyelos por los protocolos y la actividad del centro.`;
  }
  const fluoroscopy = preset.modality === 'fluoroscopy';
  const hasField = Number.isFinite(preset.fieldArea) && Number.isFinite(preset.referenceDistance);
  const field = fluoroscopy && hasField
    ? `, campo ${spanish(preset.fieldArea)} cm² a ${spanish(preset.referenceDistance, { minimumFractionDigits: 2 })} m (intensificador de ${spanish(2 * Math.sqrt(preset.fieldArea / Math.PI), { maximumFractionDigits: 1 })} cm)` : '';
  const source = preset.modality === 'mammography'
    ? `${Number.isFinite(preset.secondary) && preset.secondary > 0 ? `${scientific(preset.secondary)} mGy/paciente a 1 m del isocentro` : 'a 1 m del isocentro'} para todas las barreras (tabla 4.7 nota f y §5.5, cuatro proyecciones)`
    : `tabla 4.7${fluoroscopy ? field : ' del perfil'}`;
  const workload = Number.isFinite(preset.patients) ? `Referencia: ${spanish(preset.patients)} pacientes/semana (tabla 4.3). ` : '';
  return `${workload}K¹ secundaria: ${source}.`;
}

export function NcrpPresetSelector({ configuration, onApply }) {
  const geometry = configurationGeometry(configuration);
  const preset = getNcrpPreset(configuration.ncrp?.preset_id);
  // Only profiles valid for this geometry are offered: a point-only profile on a drawn beam would be refused.
  const options = ncrpPresetsForGeometry(geometry);
  const usable = preset && options.some(item => item.id === preset.id);
  const counted = geometry === 'point' && preset?.model === 'ct-dlp' ? 'exploraciones' : 'pacientes';
  return <div className="shielding-preset">
    <label className="shielding-field"><span>Valores iniciales NCRP 147</span>
      <select aria-label={`Perfil inicial NCRP · ${configuration.name}`} value={usable ? preset.id : ''}
        onChange={event => onApply(event.target.value)}>
        {!usable && <option value="">Datos manuales</option>}
        {options.map(item => <option value={item.id} key={item.id}>{ncrpPresetLabel(item, geometry)}</option>)}
      </select>
    </label>
    {usable && <>
      <p className="shielding-help">{configuration.ncrp.coefficients_modified ? 'Coeficientes personalizados desde este perfil.' : 'Coeficientes NCRP precargados y editables.'}
        {' '}{referenceText(preset, geometry)}</p>
      {geometry === 'point' && RF_PROFILES.includes(preset.id) && <p className="shielding-help">{RF_NOTE}</p>}
      <button type="button" className="sh-text-button" onClick={() => onApply(preset.id)}>Restaurar valores NCRP</button>
    </>}
    <p className="shielding-help">Cambiar o restaurar el perfil carga sus coeficientes y su reparto inicial de {counted}.
      {' '}<a href={NCRP_REFERENCE_URL} target="_blank" rel="noreferrer">Referencia NCRP 147</a></p>
  </div>;
}

export function NcrpOccupancySelector({ point, onChange }) {
  return <label className="shielding-field"><span>Uso del espacio · NCRP</span>
    <select aria-label={`Uso del espacio NCRP · ${point.name}`} value={point.ncrp_occupancy_type || 'manual'}
      onChange={event => onChange(event.target.value)}>
      {NCRP_OCCUPANCIES.map(item => <option key={item.id} value={item.id}>{item.label} · T = {item.value}</option>)}
      <option value="manual">Ocupación personalizada</option>
    </select>
  </label>;
}

export function CsnPresetSelector({ scene, onApply }) {
  const preset = getCsnPreset(scene.csnPresetId);
  const modified = scene.csnWorkloadModified || scene.configurations.some(c => c.csn?.coefficients_modified);
  return <div className="shielding-preset">
    <label className="shielding-field"><span>Valores iniciales CSN 5.11 · equipo completo</span>
      <select aria-label="Perfil inicial CSN 5.11" value={preset?.id ?? ''} onChange={event => onApply(event.target.value)}>
        {!preset && <option value="">Seleccionar perfil CSN (datos manuales)</option>}
        {CSN_PRESETS.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
      </select>
    </label>
    {preset && <>
      <p className="shielding-help">{modified ? 'Parámetros CSN personalizados desde este perfil.' : 'Valores CSN cargados y editables.'}
        {' '}Referencia: W = {preset.workload} mA·min/semana; G ≈ {preset.output} mGy·m²/(mA·min); Qh = {preset.qh} mA·min/h.
        {' '}Hipótesis: G aproximado con mSv/mGy ≈ 1 y campo supuesto de 20 × 20 cm.</p>
      <button type="button" className="sh-text-button" onClick={() => onApply(preset.id)}>Restaurar valores CSN</button>
    </>}
    <details className="shielding-preset-notes">
      <summary>Qué carga el perfil CSN y sus hipótesis</summary>
      <p className="shielding-help">Carga W y los coeficientes CSN de todas las orientaciones de este equipo.
        Las ocupaciones y los porcentajes manuales se conservan. Los porcentajes automáticos se reparten por igual.
        El equipo sin haz en planta (TC, mamografía, escopia, haz vertical) queda fuera: este taller no le aplica la guía.
        {' '}<a href={CSN_REFERENCE_URL} target="_blank" rel="noreferrer">Guía CSN 5.11 · 1990</a></p>
      <p className="shielding-help">G es una lectura aproximada de la figura 1 para 2 mm Al y tensión constante,
        con equivalencia numérica aproximada mSv/mGy = 1 indicada por la guía para radiodiagnóstico.
        Campo inicial supuesto: 20 × 20 cm; revisa el campo real y la apertura dibujada.
        Fuga: límite 1 mGy/h a 1 m, f = 1 conservador. Puedes editar Qh, f y el límite en Resultados.</p>
      <p className="shielding-help">Con blindaje declarado, la tensión del perfil (100, 125 o 150 kVp) elige la fila de la tabla A.1 de NCRP 147
        de la comprobación Archer; no se usan los gráficos de transmisión de GS 5.11.</p>
    </details>
  </div>;
}

export function CsnOccupancySelector({ point, onChange }) {
  return <label className="shielding-field"><span>Uso del espacio · CSN 5.11</span>
    <select aria-label={`Uso del espacio CSN · ${point.name}`} value={point.csn_occupancy_type || 'manual'}
      onChange={event => onChange(event.target.value)}>
      {point.csn_occupancy_type === 'unset' && <option value="unset">Sin definir</option>}
      {CSN_OCCUPANCIES.map(item => <option key={item.id} value={item.id}>{item.label} · T = {item.value}</option>)}
      <option value="manual">Ocupación personalizada</option>
    </select>
  </label>;
}
