import { createCsnParameters, getCsnPreset } from './shieldingCsnPresets.js';
import { DEFAULT_DESIGN_GOAL, applyDesignGoal } from './shieldingSizing.js';

// Selected numerical reference data, not a copy of the NCRP tables.
// NCRP 147 (2004), Tables 4.3, 4.5 and 4.7, printed pp. 40, 43, 46–47.
// Secondary = leakage + forward/backscatter (the larger tabulated direction).
// Mammography is the exception: it uses the isocentre-referred K¹sec of Table 4.7 note f (p. 47)
// and §5.5 (printed pp. 91–93), because point equipment is measured from the unit's own position.
// CT uses the dose-length-product method of §5.6.1 (eqs. 5.5a/b and 5.10a/b, printed pp. 96–100)
// instead of a per-patient table entry; its workload is declared per procedure group.
// Each profile also names the NCRP 147 transmission rows that attenuate it (`transmission`, resolved by
// shieldingTransmission.js): Table B.1 for the primary beam and Table C.1 (or the CT insets of Figs. A.2
// and A.3) for the secondary radiation. Those ids travel in the scene data, so the evaluator never
// needs this file.
export const NCRP_REFERENCE_URL = 'https://www.aapm.org/pubs/protected_files/NCRP/NCRP_Report_147_AAPM.pdf';
export const DEFAULT_NCRP_PRESET = 'rad-bucky';
// Default profile for equipment whose primary beam does not travel in the plan.
export const DEFAULT_POINT_NCRP_PRESET = 'ct';

// Presets are reference data: freeze them all the way down so no caller can edit a table entry.
const freezeDeep = value => {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freezeDeep);
    Object.freeze(value);
  }
  return value;
};

/**
 * `geometries` says where a profile can be used. 'beam' is a drawn orientation with a primary
 * beam in the plan; 'point' is equipment whose primary beam is intercepted (fluoroscopy,
 * mammography, CT) or aimed at the floor (`pointPrimary: 'vertical'`), so only its position
 * matters. Secondary values are per patient at 1 m: Fluoroscopy Tube (R&F room) 4.6e-1 from
 * Table 4.7 (L + F/B, field 730 cm² at 0.80 m). Mammography is 3.6e-2 at 1 m from the isocentre
 * for a four-view exam (Table 4.7 note f, p. 47; §5.5, p. 92), not the 4.9e-2 row of Table 4.7,
 * which is referred to the tube and patient (field 720 cm² at 0.58 m): so it keeps no reference field.
 * The CT groups carry NCRP's worked example of §5.6.1 (150 body and 30 head procedures per week,
 * DLP 550 and 1200 mGy·cm, 40 % repeated with contrast): an example, not a site workload.
 * kappa is in cm⁻¹ (eq. 5.5), scatterFactor is the 1.2 of eq. 5.10b for the body and 1 for the head.
 */
export const NCRP_PRESETS = Object.freeze([
  { id: 'rad-bucky', label: 'Radiología general · bucky mural', modality: 'radiography', geometries: ['beam'],
    profile: 'Rad Room (chest bucky)', transmission: { primary: 'rad-chest-bucky', secondary: 'rad-chest-bucky' },
    patients: 120, primary: 2.3, secondary: 0.0073, fieldArea: 1535, referenceDistance: 1.83, fieldWidth: 0.43 },
  { id: 'rad-other', label: 'Radiología general · otras direcciones', modality: 'radiography', geometries: ['beam', 'point'],
    pointPrimary: 'vertical', pointLabel: 'Radiología general · mesa, haz vertical',
    profile: 'Rad Room (floor or other barriers)', transmission: { primary: 'rad-floor-other', secondary: 'rad-floor-other' },
    patients: 120, primary: 5.2, secondary: 0.033, fieldArea: 1000, referenceDistance: 1, fieldWidth: Math.sqrt(0.1) },
  { id: 'chest', label: 'Sala dedicada de tórax', modality: 'radiography', geometries: ['beam'],
    profile: 'Chest Room', transmission: { primary: 'chest-room', secondary: 'chest-room' },
    patients: 200, primary: 1.2, secondary: 0.0036, fieldArea: 1535, referenceDistance: 2, fieldWidth: 0.43 },
  { id: 'rf-radiographic', label: 'Sala R&F · tubo radiográfico', modality: 'radiography', geometries: ['beam', 'point'],
    pointPrimary: 'vertical', pointLabel: 'Telemando / R&F · grafía con haz vertical',
    profile: 'Rad Tube (R&F room)', transmission: { primary: 'rf-rad-tube', secondary: 'rf-rad-tube' },
    patients: 25, primary: 5.9, secondary: 0.04, fieldArea: 1000, referenceDistance: 1, fieldWidth: Math.sqrt(0.1) },
  { id: 'rf-fluoroscopy', label: 'Telemando / R&F · escopia', modality: 'fluoroscopy', geometries: ['point'],
    pointPrimary: 'intercepted', pointLabel: 'Telemando / R&F · escopia',
    profile: 'Fluoroscopy Tube (R&F room)', transmission: { secondary: 'rf-fluoro-tube' },
    patients: 20, primary: null, secondary: 0.46, fieldArea: 730, referenceDistance: 0.8 },
  { id: 'mammography', label: 'Mamógrafo', modality: 'mammography', geometries: ['point'],
    pointPrimary: 'intercepted', pointLabel: 'Mamógrafo',
    profile: 'Mammography Room', transmission: { secondary: 'mammography' },
    patients: 80, primary: null, secondary: 0.036 },
  { id: 'ct', label: 'TC · método DLP (cabeza y cuerpo)', modality: 'ct', geometries: ['point'],
    pointPrimary: 'intercepted', pointLabel: 'TC · método DLP (cabeza y cuerpo)',
    // 140 kVp is the default CT curve: it is more transmissive than 120 kVp (conservative). 'ct-120' can be selected.
    profile: 'CT, método DLP (NCRP 147 §5.6.1)', model: 'ct-dlp', patients: null, transmission: { secondary: 'ct-140' },
    ctGroups: {
      head: { label: 'Cabeza', procedures: 30, dlp: 1200, kappa: 9e-5, scatterFactor: 1, contrastFraction: 0.4 },
      body: { label: 'Cuerpo', procedures: 150, dlp: 550, kappa: 3e-4, scatterFactor: 1.2, contrastFraction: 0.4 },
    } },
].map(freezeDeep));

export const NCRP_POINT_PRIMARY_NOTES = Object.freeze({
  intercepted: 'Primaria interceptada por el receptor de imagen o el gantry (NCRP 147): solo se evalúa la radiación secundaria.',
  vertical: 'Haz vertical hacia la mesa y el suelo: la primaria no llega a puntos en planta y el suelo no se evalúa.',
});

// NCRP 147 Table 4.1, printed p. 31. Unknown use starts conservatively at T = 1.
export const NCRP_OCCUPANCIES = Object.freeze([
  { id: 'full', label: 'Despacho, control, espera atendida o uso desconocido', value: 1 },
  { id: 'examination', label: 'Exploración o tratamiento', value: 0.5 },
  { id: 'corridor', label: 'Pasillo o habitación de pacientes', value: 0.2 },
  { id: 'corridor-door', label: 'Exterior de puerta de pasillo', value: 0.125 },
  { id: 'occasional', label: 'Almacén, aseo público o espera no atendida', value: 0.05 },
  { id: 'transient', label: 'Escalera o tránsito exterior ocasional', value: 0.025 },
].map(Object.freeze));

export const getNcrpPreset = id => NCRP_PRESETS.find(preset => preset.id === id);
export const presetAperture = preset => 2 * Math.atan(preset.fieldWidth / (2 * preset.referenceDistance)) * 180 / Math.PI;

/** An absent `geometry` is a drawn orientation with a primary beam, as before point equipment existed. */
export const configurationGeometry = configuration => configuration?.geometry === 'point' ? 'point' : 'beam';
export const ncrpPresetsForGeometry = geometry => NCRP_PRESETS.filter(preset => preset.geometries.includes(geometry));
export const ncrpPresetLabel = (preset, geometry) => geometry === 'point' ? preset.pointLabel ?? preset.label : preset.label;

// Same rules as the evaluator's readNumber: no blanks, booleans, null or non-finite values.
function validNumber(value, { max = Infinity, allowZero = false } = {}) {
  const allowedType = typeof value === 'number' || (typeof value === 'string' && value.trim() !== '');
  const number = allowedType ? Number(value) : NaN;
  return Number.isFinite(number) && number >= 0 && (allowZero || number > 0) && number <= max ? number : null;
}

/**
 * NCRP 147 eq. 5.10 for one CT group, in mGy per procedure at 1 m from the isocentre:
 * scatter factor × κ × DLP × (1 + fraction repeated with contrast). `null` while any input is
 * blank or invalid, so a live display never shows a number the evaluator would reject.
 * The operation order matches the evaluator, so both give the same double.
 */
export function ctGroupSecondaryPerProcedure(group) {
  const scatter = validNumber(group?.scatter_factor);
  const kappa = validNumber(group?.kappa_per_cm);
  const dlp = validNumber(group?.dlp_mGy_cm);
  const contrast = validNumber(group?.contrast_fraction, { allowZero: true, max: 1 });
  if (scatter === null || kappa === null || dlp === null || contrast === null) return null;
  const value = scatter * kappa * dlp * (1 + contrast);
  return Number.isFinite(value) && value > 0 ? value : null;
}

// Spanish decimal comma for the numbers interpolated into the new provenance texts.
const decimal = value => String(value).replace('.', ',');

function pointProvenance(preset) {
  const note = NCRP_POINT_PRIMARY_NOTES[preset.pointPrimary];
  if (preset.modality === 'mammography') {
    // K¹sec is the isocentre-referred maximum of §5.5, not the Table 4.7 row (tube-and-patient distance).
    return 'NCRP 147 (2004), tabla 4.3 (p. 40), tabla 4.7 nota f (p. 47) y §5.5 (p. 92). ' +
      `${preset.profile}. N = ${preset.patients} pacientes/semana, típico de actividad media (160 en actividad alta). ` +
      'K¹sec = 3,6 × 10⁻² mGy/paciente a 1 m del isocentro del mamógrafo, válido para todas las barreras en una exploración estándar ' +
      'de cuatro proyecciones (2 CC + 2 MLO); NCRP lo considera conservador también para equipos modernos. ' +
      'La tabla 4.7 da 4,9 × 10⁻² referido al tubo y al paciente, la alternativa genérica que aquí no se usa porque ' +
      `la distancia se mide desde la posición declarada del equipo. ${note} Sin preblindaje.`;
  }
  return `NCRP 147 (2004), tablas 4.3 y 4.7, pp. 40 y 46–47. ${preset.profile}. ` +
    `N típico de actividad media; campo ${decimal(preset.fieldArea)} cm² a ${decimal(preset.referenceDistance)} m. ` +
    'K¹sec por paciente a 1 m = fuga + avance/retrodispersión (el mayor de los valores tabulados). ' +
    `${note} Sin preblindaje.`;
}

function createPointParameters(preset) {
  return {
    preset_id: preset.id, coefficients_modified: false, patients_mode: 'automatic',
    patients_per_week: preset.patients,
    secondary_mGy_per_patient_at_1m: preset.secondary,
    profile: preset.profile,
    provenance: pointProvenance(preset),
    secondary_envelope_confirmed: true,
    // The primary beam of point equipment is an explicit zero, so only the secondary row is ever read. A profile that
    // has a primary row (a radiographic tube aimed at the floor) still carries it, so that it is the same set of ids.
    ...(preset.transmission.primary ? { transmission_primary: preset.transmission.primary } : {}),
    transmission_secondary: preset.transmission.secondary,
  };
}

function createCtParameters(preset) {
  return {
    preset_id: preset.id, coefficients_modified: false, patients_mode: 'automatic',
    model: preset.model,
    ct_groups: Object.entries(preset.ctGroups).map(([id, group]) => ({
      id, label: group.label, procedures_per_week: group.procedures, dlp_mGy_cm: group.dlp,
      kappa_per_cm: group.kappa, scatter_factor: group.scatterFactor, contrast_fraction: group.contrastFraction,
    })),
    profile: preset.profile,
    provenance: 'NCRP 147 (2004), §5.6.1, método del producto dosis-longitud (DLP), pp. 96–100. ' +
      'κ cabeza = 9 × 10⁻⁵ cm⁻¹ y κ cuerpo = 3 × 10⁻⁴ cm⁻¹ (ecs. 5.5a y 5.5b, p. 96), medidos en la periferia de los maniquíes FDA ' +
      'e incluyen una pequeña componente de fuga. K¹sec por procedimiento a 1 m del isocentro = κ cabeza · DLP (ec. 5.10a) y ' +
      '1,2 · κ cuerpo · DLP (ec. 5.10b), p. 98. El DLP se multiplica por (1 + fracción de procedimientos repetidos con contraste); ' +
      'sin datos del centro NCRP supone el 40 % (×1,4), p. 99. Los 150 procedimientos de cuerpo, los 30 de cabeza y los DLP de ' +
      '550 (media de cuerpo) y 1200 mGy·cm (cabeza), tabla 5.2 (p. 99), son el ejemplo de NCRP (pp. 99–100), no la carga de ' +
      'ningún centro: introduce los DLP de tus protocolos y el número real de procedimientos. Distribución isótropa a 1 m. ' +
      `${NCRP_POINT_PRIMARY_NOTES[preset.pointPrimary]} Sin preblindaje.`,
    secondary_envelope_confirmed: true,
    transmission_secondary: preset.transmission.secondary,
  };
}

export function createNcrpParameters(id = DEFAULT_NCRP_PRESET, geometry = 'beam') {
  const preset = getNcrpPreset(id);
  if (!preset) throw new Error('Perfil NCRP desconocido.');
  if (!preset.geometries.includes(geometry)) throw new Error('Perfil NCRP no disponible para esta geometría.');
  if (geometry === 'point') return preset.model === 'ct-dlp' ? createCtParameters(preset) : createPointParameters(preset);
  return {
    preset_id: id, coefficients_modified: false, patients_mode: 'automatic',
    patients_per_week: preset.patients,
    primary_mGy_per_patient_at_1m: preset.primary,
    secondary_mGy_per_patient_at_1m: preset.secondary,
    profile: preset.profile,
    provenance: `NCRP 147 (2004), tablas 4.3, 4.5 y 4.7, pp. 40, 43 y 46–47. ${preset.profile}. ` +
      `N típico de actividad media; campo ${preset.fieldArea} cm² a ${preset.referenceDistance} m. ` +
      'Secundaria total de avance/retrodispersión. Sin preblindaje.',
    secondary_envelope_confirmed: true,
    // NCRP 147 rows that attenuate this profile (Table B.1 primary, Table C.1 secondary). Editing the
    // coefficients leaves them alone; restoring or changing the profile writes them again.
    transmission_primary: preset.transmission.primary,
    transmission_secondary: preset.transmission.secondary,
  };
}

/**
 * A 'beam' configuration is a drawn orientation (focus, direction, aperture, patient entrance).
 * A 'point' configuration is equipment whose primary beam does not travel in the plan; its only
 * position is `position`, where the secondary source sits (patient on the table, breast support
 * or CT isocentre). It has no aperture, no CSN data and no CSN workload share.
 * A beam starts without preshielding (`preshielding: 'none'`, NCRP 147 Table 4.6, p. 44): it only ever enters the
 * sizing of its NCRP primary, and it lives on the configuration so that changing the NCRP profile keeps it.
 * Point equipment has no primary in the plan and no preshielding.
 */
export function createShieldingConfiguration({ id, name, source, target, csnPresetId, geometry = 'beam', position, ncrpPresetId }) {
  if (geometry === 'point') {
    return { id, name, geometry: 'point', source: null, target: null, patient: position ? { ...position } : null,
      patientFollowsTarget: false, apertureDeg: null, apertureMode: 'none',
      usePercent: '', usePercentMode: 'not_applicable', csn: {},
      ncrp: createNcrpParameters(ncrpPresetId ?? DEFAULT_POINT_NCRP_PRESET, 'point') };
  }
  const presetId = ncrpPresetId ?? DEFAULT_NCRP_PRESET;
  // Throws for an unknown profile, a point-only profile or an unknown geometry before anything is built.
  const ncrp = createNcrpParameters(presetId, geometry);
  return { id, name, source: { ...source }, target: { ...target }, patient: { ...target },
    patientFollowsTarget: true, apertureDeg: presetAperture(getNcrpPreset(presetId)), apertureMode: 'preset',
    usePercent: '', usePercentMode: 'automatic', csn: getCsnPreset(csnPresetId) ? createCsnParameters(csnPresetId) : {}, ncrp,
    preshielding: 'none' };
}

// Points start with T = 1 and with the uncontrolled-area design goal, 0.02 mGy/week (NCRP 147 §1.4.2, p. 5): both
// the conservative choice, both editable.
export function createShieldingPoint({ id, name, x, y, csnPresetId }) {
  return { id, name, x, y, csn_occupancy: getCsnPreset(csnPresetId) ? 1 : '', csn_occupancy_type: getCsnPreset(csnPresetId) ? 'full' : 'unset', ncrp_occupancy: 1, ncrp_occupancy_type: 'full',
    ...applyDesignGoal({}, DEFAULT_DESIGN_GOAL) };
}

// CT: every group takes its share of the profile's procedures; groups are matched by id.
function allocateCtGroups(configuration, preset, count) {
  const data = configuration.ncrp;
  if (!Array.isArray(data.ct_groups)) return configuration;
  let changed = false;
  const groups = data.ct_groups.map(group => {
    const reference = Object.hasOwn(preset.ctGroups, group?.id) ? preset.ctGroups[group.id] : null;
    if (!reference) return group;
    const procedures = reference.procedures / count;
    if (group.procedures_per_week === procedures) return group;
    changed = true;
    return { ...group, procedures_per_week: procedures };
  });
  return changed ? { ...configuration, ncrp: { ...data, ct_groups: groups } } : configuration;
}

/** Equal initial allocation is an application assumption, NOT an NCRP use factor.
 * The tabulated component profiles (e.g. bucky and other barriers) each use the
 * room's N. Only repeated orientations of the SAME profile divide that N, whether
 * they are drawn beams or point equipment (a vertical and a horizontal tube of the
 * same R&F profile share one N). For CT every procedure group divides its own count.
 * A user-entered N is always kept verbatim, including an intentionally blank input.
 */
export function allocateNcrpPatients(scene) {
  const counts = new Map();
  for (const configuration of scene.configurations) {
    const id = configuration.ncrp?.preset_id;
    if (getNcrpPreset(id)) counts.set(id, (counts.get(id) || 0) + 1);
  }
  return { ...scene, configurations: scene.configurations.map(configuration => {
    const data = configuration.ncrp;
    const preset = getNcrpPreset(data?.preset_id);
    if (!preset || data.patients_mode !== 'automatic') return configuration;
    if (preset.model === 'ct-dlp') return allocateCtGroups(configuration, preset, counts.get(preset.id));
    const patients = preset.patients / counts.get(preset.id);
    return data.patients_per_week === patients ? configuration :
      { ...configuration, ncrp: { ...data, patients_per_week: patients } };
  }) };
}

export function applyNcrpPreset(scene, configurationId, presetId) {
  const preset = getNcrpPreset(presetId);
  if (!preset) throw new Error('Perfil NCRP desconocido.');
  return allocateNcrpPatients({ ...scene, configurations: scene.configurations.map(configuration => {
    if (configuration.id !== configurationId) return configuration;
    const geometry = configurationGeometry(configuration);
    return {
      // Throws when the profile cannot be used with this configuration's geometry.
      ...configuration, ncrp: createNcrpParameters(presetId, geometry),
      // Profile selection changes physics, never the drawn positions or manual aperture.
      // Point equipment has no aperture to refresh.
      ...(geometry === 'beam' && configuration.apertureMode === 'preset' ? { apertureDeg: presetAperture(preset) } : {}),
    };
  }) });
}

export function editNcrpParameter(data = {}, field, value) {
  const next = { ...data, [field]: value };
  if (field === 'patients_per_week') next.patients_mode = 'manual';
  if (['primary_mGy_per_patient_at_1m', 'secondary_mGy_per_patient_at_1m', 'profile', 'provenance'].includes(field)) {
    next.coefficients_modified = true;
  }
  // A new secondary coefficient no longer has the preset's angular applicability.
  if (field === 'secondary_mGy_per_patient_at_1m') next.secondary_envelope_confirmed = false;
  return next;
}

/** Edit one field of one CT procedure group; an unknown group leaves `data` untouched. */
export function editNcrpCtGroup(data = {}, groupId, field, value) {
  if (!Array.isArray(data.ct_groups) || !data.ct_groups.some(group => group?.id === groupId)) return data;
  const next = { ...data, ct_groups: data.ct_groups.map(group => group?.id === groupId ? { ...group, [field]: value } : group) };
  if (field === 'procedures_per_week') next.patients_mode = 'manual';
  if (['dlp_mGy_cm', 'kappa_per_cm', 'scatter_factor', 'contrast_fraction'].includes(field)) next.coefficients_modified = true;
  // A new κ or scatter factor no longer has the applicability NCRP measured it for.
  if (['kappa_per_cm', 'scatter_factor'].includes(field)) next.secondary_envelope_confirmed = false;
  return next;
}

export function applyNcrpOccupancy(point, type) {
  const preset = NCRP_OCCUPANCIES.find(item => item.id === type);
  return preset ? { ...point, ncrp_occupancy_type: type, ncrp_occupancy: preset.value } :
    { ...point, ncrp_occupancy_type: 'manual' };
}
