/**
 * In-memory kerma in a declared horizontal plane: unshielded (the reference, never changed by drawn
 * barriers) and, next to it, shielded through the layers declared on the barriers each ray crosses.
 *
 * CSN equations: WEB_BLINDAJES/METODOLOGIA_ES.md §§4, 5.1, 5.2, implemented in
 * csn_{primary,scatter,leakage}_barrier.py. The source coefficients are already in
 * mGy·m²/(mA·min), not mSv; no dose-to-kerma conversion happens here. Declared beam
 * directions replace tabulated U, and each workload share is applied exactly once.
 *
 * NCRP 147 §§4.1.7.3, 4.2.2: Kp¹*N/dp² and Ksec¹*N/dsec². Integrated secondary
 * includes leakage. We explicitly use min(focus-point,patient-point) for dsec,
 * an allowed conservative distance in §4.1.7.3. Manual Ksec must be confirmed as
 * an envelope for all evaluated directions; no angle table is inferred.
 * https://www.aapm.org/pubs/protected_files/NCRP/NCRP_Report_147_AAPM.pdf
 *
 * NCRP point equipment (configuration.geometry === 'point'): fluoroscopy, mammography, CT and
 * a radiographic tube aimed at the floor. The primary beam is intercepted by the image receptor
 * or the gantry (or points down), so it is never added in the plan and only the secondary
 * Ksec¹*N/d² from the declared equipment position is evaluated (Tables 4.3 and 4.7, printed
 * pp. 40 and 46–47; mammography takes its K¹sec at 1 m from the isocentre from §5.5, printed
 * p. 92, whose own example is 150 patients/week at 2.1 m = 1.2 mGy/week). CT follows the §5.6.1
 * DLP method (printed pp. 96–100): per procedure group
 * K¹ = scatter factor*κ*DLP*(1 + fraction repeated with contrast) in mGy at 1 m from the
 * isocentre (eq. 5.10a for the head with factor 1, eq. 5.10b for the body with factor 1.2),
 * and the weekly secondary is T*Σ(N_g*K¹_g)/d². No source, direction, aperture or primary
 * coefficient is read for these configurations, and the CSN method does not model them.
 *
 * Shielded results (`shielded`, added to every detail and to every method of every point). Each
 * unshielded contribution that is not exactly zero is multiplied by the transmission B of the layers
 * its own straight path crosses, with the Archer fits of NCRP 147 (shieldingTransmission.js):
 *   NCRP beam primary: focus → point, Table B.1 row `ncrp.transmission_primary`;
 *   NCRP beam secondary: focus → point AND patient → point, Table C.1 row `ncrp.transmission_secondary`,
 *     keeping the LARGER transmission (the two paths may cross different barriers);
 *   NCRP point equipment: position → point, secondary row only;
 *   CSN "Archer check": primary and leakage focus → point, scatter patient → point, with Table A.1 at the
 *     profile `kvp` (scatter transmits like the primary beam, pp. 116, 137, 140) and, for leakage, the
 *     exponential of eq. C.8 (p. 139). It is a check with NCRP's data, not the GS 5.11 graphs.
 * A door or window replaces, on a path, the layered wall it opens (crossing within
 * OPENING_REPLACEMENT_DISTANCE_M along the ray, parallel within OPENING_REPLACEMENT_ANGLE_DEG): only the
 * opening's own layers apply there, none meaning an unshielded opening, and `path.notes` says so.
 * A path that touches the end or runs along a barrier with declared layers, a blank thickness, a
 * material NCRP has no fit for, or a missing transmission row leave that result pending: a shielded
 * number is never computed from an assumption. No patient or receptor attenuation, no preshielding
 * (x_pre, Table 4.6, p. 44) and no floor or ceiling are applied: conservative omissions.
 *
 * Sizing (`sizing`, added to every method of every point; shieldingSizing.js). Once a method's shielded result is
 * complete, the additional thickness of `scene.sizingMaterial` that brings its total, with occupancy, down to the point's
 * design goal P (`point.design_goal_mGy_per_week`) is solved on EVERY path of every non-zero contribution, on top of its
 * declared layers, each contribution through its own row (eqs. C.16 and C.17, pp. 144–146). Only the NCRP primary of a
 * drawn beam may add the preshielding its orientation declares (`configuration.preshielding`, Table 4.6, p. 44); the
 * shielded result never does. The barriers listed for a sizing are every drawn one its paths cross, layered or not,
 * after the opening rule: that list changes no number.
 *
 * Explicit scene inputs can come from shieldingPresets.js or user edits. This
 * evaluator never fills or resets missing inputs and does not infer clinical data.
 */

import { traceBarriers } from './shieldingGeometry.js';
import { getShieldingMaterial } from './shieldingBarriers.js';
import { ARCHER_CHECK_KVPS, TRANSMISSION_MODEL, layeredTransmission, leakageTransmission, transmissionFit } from './shieldingTransmission.js';
import { NCRP_DESIGN_GOALS, pathFit, preshieldingLayer, requiredThickness } from './shieldingSizing.js';

const PERCENT_TOTAL = 100;
const PERCENT_SUM_TOLERANCE = 1e-8; // arithmetic tolerance, percentage points
const SCATTER_FAR_FIELD_RATIO = 5; // CSN §5.1 strict distance condition
const SQUARE_METRES_TO_SQUARE_CENTIMETRES = 10000;
const CSN_POINT_MESSAGE = 'CSN 5.11: este taller no modela equipos sin haz en planta (TC, mamografía, escopia o haz vertical); el método CSN queda pendiente.';
const NCRP_ENVELOPE_MESSAGE = 'Confirma que K¹ secundaria incluye dispersión y fuga y es una envolvente válida para todas las direcciones y condiciones evaluadas.';
const NCRP_CT_ENVELOPE_MESSAGE = 'Confirma que κ y el factor de dispersión del TC incluyen dispersión y fuga y son una envolvente válida para los equipos y condiciones evaluados.';
const TRACE_TOLERANCE_M = 1e-9; // the distance tolerance of shieldingGeometry.js, used to tell "on a barrier" from "behind it"
const COINCIDENT_CROSSING_M = 1e-6; // two barriers crossed this close together are the same place on the path
// A door or window is drawn as a segment of its own near the wall it opens (two free clicks, no snapping), so it lies
// close to the wall line, not exactly on it. Application rule, NOT an NCRP one: on a path, a door or window replaces a
// layered wall whose crossing is within OPENING_REPLACEMENT_DISTANCE_M of the opening's crossing (measured along the
// ray) and whose direction is within OPENING_REPLACEMENT_ANGLE_DEG of parallel to the opening. Only the opening's own
// layers apply there; with none, that opening is unshielded, which is the conservative reading of an opening.
export const OPENING_REPLACEMENT_DISTANCE_M = 0.2;
export const OPENING_REPLACEMENT_ANGLE_DEG = 10;
const CSN_KVP_MESSAGE = 'La comprobación Archer necesita 100, 125 o 150 kVp.';
const SHIELDED_PENDING_MESSAGE = 'Resultado sin blindaje pendiente.';
const TRACE_MESSAGE = 'No se pudo trazar la trayectoria hasta las barreras con blindaje.';
const LAYERS_MESSAGE = 'No se pudo calcular la transmisión de las capas declaradas.';
const COINCIDENT_MESSAGE = 'Varias barreras con blindaje se cruzan en el mismo punto de la trayectoria (¿paredes superpuestas, o una puerta o ventana que no es paralela a su pared?): se suman todas sus capas.';
const CLAMPED_MESSAGE = 'Espesor por encima del rango representado por NCRP 147: se usa x_max (conservador).';
const FLOORED_MESSAGE = 'Transmisión por debajo del mínimo representado: se usa T_min (conservador).';
const SIZING_PENDING_MESSAGE = 'Dimensionamiento pendiente: falta el resultado con blindaje de este método.';
const SIZING_MATERIAL_MESSAGE = 'Elige el material del espesor adicional entre los que tienen transmisión en NCRP 147.';
const SIZING_GOAL_LABEL = 'Objetivo de diseño P del punto (mGy/semana)';
const SIZING_RANGE_MESSAGE = 'P no se alcanza dentro del rango representado por NCRP 147 (x_max y T_min de cada ajuste): no se extrapola.';
const SIZING_LIMIT_MESSAGE = 'Con el espesor calculado, alguna trayectoria llega al límite representado (x_max o T_min) y lo usa (conservador).';
const SIZING_EQUIVALENCE_MESSAGE = 'Hay materiales distintos en una trayectoria: el espesor adicional se combina sumando equivalentes en plomo (práctica del propietario, no un método de NCRP).';
const PRESHIELDING_LEAD_MESSAGE = 'La tabla 4.6 da x_pre en plomo, hormigón y acero: para este material se usa su valor en plomo, combinado por equivalente en plomo.';
const ON_BARRIER_MESSAGES = {
  focus: name => `El foco está sobre «${name}»: colócalo a un lado de la barrera.`,
  patient: name => `La entrada al paciente está sobre «${name}»: colócala a un lado de la barrera.`,
  equipment: name => `El equipo está sobre «${name}»: colócalo a un lado de la barrera.`,
};
const LIMITATIONS = Object.freeze([
  'Evaluación en planta. El resultado sin blindaje es la referencia y no cambia; el resultado con blindaje atenúa cada contribución con las capas declaradas en las barreras que cruza su trayectoria, mediante los ajustes de Archer de NCRP 147 (varios materiales se combinan sumando equivalentes en plomo; sin atenuación del paciente ni del receptor de imagen, sin preblindaje x_pre, sin suelo ni techo) y limitado al espesor y a la transmisión representados en sus figuras.',
  'No evalúa suelo, techo, alturas ni conformidad de una instalación. El espesor necesario es un dimensionamiento por punto: el mismo espesor adicional en todas las trayectorias que llegan al punto, hasta su objetivo P y sin extrapolar fuera del rango representado.',
  'CSN: distribución direccional declarada de la carga; sustituye al U tabulado de la guía. No es la evaluación de barreras con U tabulado. Con blindaje es una comprobación de Archer con los ajustes de NCRP 147 a la tensión del perfil (100, 125 o 150 kVp), no los gráficos de GS 5.11; la fuga se atenúa con la exponencial de la capa hemirreductora asintótica a 150 kVp.',
  'NCRP: pacientes propios por configuración, sin aplicarles el porcentaje CSN; secundaria integrada con distancia mínima foco/paciente y coeficiente envolvente declarado.',
  'Resultados de kerma en aire, ponderados por ocupación T. No se convierten a dosis efectiva ni a mSv.',
  'Equipos sin haz en planta (TC, mamografía, escopia o tubo con haz vertical): solo se evalúa la radiación secundaria desde la posición declarada del equipo; la primaria, interceptada por el receptor de imagen o el gantry o dirigida al suelo, no se evalúa.',
  'TC (NCRP 147 §5.6.1, método DLP): kerma secundario isótropo a 1 m del isocentro; no se modelan la autoprotección del gantry ni los mapas de isodosis del fabricante. Con blindaje, NCRP 147 solo da transmisión de TC para plomo y hormigón (figs. A.2 y A.3).',
  'Puertas y ventanas: en su vano sustituyen a la pared con blindaje que cruza la misma trayectoria a menos de 0,20 m y paralela a menos de 10° (criterio de la aplicación, no de NCRP); solo valen las capas de la propia puerta o ventana y, sin capas declaradas, el vano se considera sin blindaje.',
]);

function readNumber(value, label, errors, { min = 0, max = Infinity, allowZero = false } = {}) {
  const allowedType = typeof value === 'number' || (typeof value === 'string' && value.trim() !== '');
  // Number(''), Number(null) and Number(true) must never supply missing physics.
  const number = allowedType ? Number(value) : NaN;
  if (!Number.isFinite(number) || number < min || (!allowZero && number === min) || number > max) {
    errors.push(`${label}: introduce un número ${allowZero ? 'no negativo' : 'positivo'}${max < Infinity ? `, como máximo ${max}` : ''}.`);
    return null;
  }
  return number;
}

function readCoordinate(value, label, errors) {
  const allowedType = typeof value === 'number' || (typeof value === 'string' && value.trim() !== '');
  const number = allowedType ? Number(value) : NaN;
  if (!Number.isFinite(number)) {
    errors.push(`${label}: falta una coordenada finita en metros.`);
    return null;
  }
  return number;
}

function readPosition(value, label, errors) {
  if (!value || typeof value !== 'object') {
    errors.push(`${label}: coloca su posición en el plano.`);
    return null;
  }
  const x = readCoordinate(value.x, `${label} X`, errors);
  const y = readCoordinate(value.y, `${label} Y`, errors);
  return x === null || y === null ? null : { x, y };
}

function requireText(value, label, errors) {
  if (typeof value !== 'string' || value.trim() === '') errors.push(`${label}: indica la referencia y las condiciones de los datos.`);
}

function distance(a, b) {
  return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : null;
}

function positiveDistance(value, label, errors) {
  if (value === null) return null;
  if (!Number.isFinite(value) || value <= 0) {
    errors.push(`${label}: las posiciones deben ser distintas y su distancia finita.`);
    return null;
  }
  return value;
}

function insideBeam(source, target, point, fullApertureDeg) {
  const beamAngle = Math.atan2(target.y - source.y, target.x - source.x);
  const pointAngle = Math.atan2(point.y - source.y, point.x - source.x);
  const difference = Math.abs(Math.atan2(Math.sin(pointAngle - beamAngle), Math.cos(pointAngle - beamAngle)));
  // Boundary points are included; tolerance only accommodates floating arithmetic.
  return difference <= fullApertureDeg * Math.PI / 360 + 1e-12;
}

function geometry(configuration, point) {
  const errors = [];
  const source = readPosition(configuration.source, 'Foco', errors);
  const target = readPosition(configuration.target, 'Dirección del haz', errors);
  const patient = readPosition(configuration.patient, 'Entrada del haz en el paciente', errors);
  const location = readPosition(point, 'Punto de cálculo', errors);
  const aperture = readNumber(configuration.apertureDeg, 'Apertura completa del haz en planta (°)', errors, { max: 179.999 });
  const directionDistance = positiveDistance(distance(source, target), 'Dirección del haz', errors);
  const sourceDistance_m = positiveDistance(distance(source, location), 'Distancia foco-punto', errors);
  const patientDistance_m = positiveDistance(distance(patient, location), 'Distancia paciente-punto', errors);
  const sourcePatientDistance_m = positiveDistance(distance(source, patient), 'Distancia foco-paciente', errors);
  const beamReady = source && target && aperture !== null && directionDistance !== null;
  const primaryApplies = beamReady && location && sourceDistance_m !== null
    ? insideBeam(source, target, location, aperture) : null;
  if (beamReady && patient && sourcePatientDistance_m !== null && !insideBeam(source, target, patient, aperture)) {
    errors.push('El punto de entrada al paciente debe estar dentro del haz declarado.');
  }
  return { errors, primaryApplies, sourceDistance_m, patientDistance_m, sourcePatientDistance_m };
}

// Equipment whose primary beam does not travel in the plan. An absent geometry is a drawn beam.
function isPointConfiguration(configuration) {
  return configuration?.geometry === 'point';
}

// Point equipment is one position: no source, direction, aperture or patient entrance is read.
function pointGeometry(configuration, point) {
  const errors = [];
  const equipment = readPosition(configuration.patient, 'Posición del equipo o isocentro', errors);
  const location = readPosition(point, 'Punto de cálculo', errors);
  const equipmentDistance_m = positiveDistance(distance(equipment, location), 'Distancia equipo-punto', errors);
  return { errors, equipmentDistance_m };
}

function safeResult(value, label, errors, allowZero = true) {
  if (!Number.isFinite(value) || value < 0 || (!allowZero && value === 0)) {
    errors.push(`${label}: el cálculo queda fuera del rango numérico representable.`);
    return null;
  }
  return value;
}

function squaredDistance(value, label, errors) {
  return value === null ? null : safeResult(value ** 2, label, errors, false);
}

function csnConfiguration(configuration, point, totalWorkload, occupancy, commonErrors) {
  const errors = [...commonErrors];
  const percent = readNumber(configuration.usePercent, '% de carga CSN', errors, { allowZero: true, max: 100 });
  const detail = { configurationId: configuration.id, name: configuration.name, primaryApplies: null,
    primary_mGy_per_week: null, scatter_mGy_per_week: null, leakage_mGy_per_week: null, errors };
  if (percent === 0 && !errors.length) {
    return { ...detail, status: 'complete', workload_mA_min_per_week: 0,
      primary_mGy_per_week: 0, scatter_mGy_per_week: 0, leakage_mGy_per_week: 0 };
  }
  const geo = geometry(configuration, point);
  errors.push(...geo.errors);
  Object.assign(detail, { ...geo, errors });
  const data = configuration.csn || {};
  const output = readNumber(data.output_mGy_m2_per_mA_min, 'Rendimiento CSN (mGy·m²/mA·min)', errors);
  const scatter = readNumber(data.scatter_fraction, 'Fracción dispersa CSN', errors, { max: 1 });
  const referenceArea = readNumber(data.reference_field_area_cm2, 'Área de referencia de la fracción dispersa (cm²)', errors);
  const fieldArea = readNumber(data.field_area_cm2, 'Área del campo sobre el paciente (cm²)', errors);
  const largestSide = readNumber(data.largest_field_side_m, 'Lado mayor del campo sobre el paciente (m)', errors);
  const leakage = readNumber(data.leakage_mGy_m2_per_mA_min, 'Rendimiento efectivo de fuga (mGy·m²/mA·min)', errors);
  requireText(data.provenance, 'Procedencia CSN', errors);
  if (fieldArea !== null && largestSide !== null && fieldArea > largestSide ** 2 * SQUARE_METRES_TO_SQUARE_CENTIMETRES * (1 + 1e-12)) {
    errors.push('El área del campo no puede superar el cuadrado de su lado mayor.');
  }
  if (largestSide !== null && geo.patientDistance_m !== null && geo.patientDistance_m <= SCATTER_FAR_FIELD_RATIO * largestSide) {
    errors.push('Dispersión CSN: la distancia paciente-punto debe superar cinco veces el lado mayor del campo.');
  }
  const sourceDistanceSquared = squaredDistance(geo.sourceDistance_m, 'Distancia foco-punto al cuadrado', errors);
  const patientDistanceSquared = squaredDistance(geo.patientDistance_m, 'Distancia paciente-punto al cuadrado', errors);
  const sourcePatientDistanceSquared = squaredDistance(geo.sourcePatientDistance_m, 'Distancia foco-paciente al cuadrado', errors);
  const scatterDenominator = patientDistanceSquared !== null && sourcePatientDistanceSquared !== null
    ? safeResult(patientDistanceSquared * sourcePatientDistanceSquared, 'Denominador de dispersión CSN', errors, false) : null;
  if (!errors.length) {
    const workload = safeResult(totalWorkload * percent / PERCENT_TOTAL, 'Carga de la orientación CSN', errors, false);
    if (workload === null) { detail.status = 'incomplete'; return detail; }
    detail.workload_mA_min_per_week = workload;
    detail.primary_mGy_per_week = safeResult(geo.primaryApplies ? output * workload * occupancy / sourceDistanceSquared : 0, 'Primaria CSN', errors, !geo.primaryApplies);
    detail.scatter_mGy_per_week = safeResult(output * workload * scatter * (fieldArea / referenceArea) * occupancy /
      scatterDenominator, 'Dispersión CSN', errors, false);
    detail.leakage_mGy_per_week = safeResult(leakage * workload * occupancy / sourceDistanceSquared, 'Fuga CSN', errors, false);
  }
  detail.status = errors.length ? 'incomplete' : 'complete';
  return detail;
}

// The CSN method is not modelled for equipment without a primary beam in the plan. Its percentage
// and coefficients are never read: the configuration only explains why CSN stays pending.
function csnPointConfiguration(configuration, commonErrors) {
  return { configurationId: configuration.id, name: configuration.name, geometry: 'point', primaryApplies: null,
    primary_mGy_per_week: null, scatter_mGy_per_week: null, leakage_mGy_per_week: null,
    errors: [...commonErrors, CSN_POINT_MESSAGE], status: 'incomplete' };
}

function ncrpConfiguration(configuration, point, occupancy, commonErrors) {
  if (isPointConfiguration(configuration)) return ncrpPointConfiguration(configuration, point, occupancy, commonErrors);
  const errors = [...commonErrors];
  const data = configuration.ncrp || {};
  const patients = readNumber(data.patients_per_week, 'Pacientes/semana propios de esta configuración NCRP', errors, { allowZero: true });
  const detail = { configurationId: configuration.id, name: configuration.name, primaryApplies: null,
    primary_mGy_per_week: null, secondary_mGy_per_week: null, errors };
  if (patients === 0 && !errors.length) {
    return { ...detail, status: 'complete', patients_per_week: 0, primary_mGy_per_week: 0, secondary_mGy_per_week: 0 };
  }
  const geo = geometry(configuration, point);
  errors.push(...geo.errors);
  Object.assign(detail, { ...geo, errors });
  const primary = readNumber(data.primary_mGy_per_patient_at_1m, 'K¹ primaria NCRP (mGy/paciente a 1 m)', errors);
  const secondary = readNumber(data.secondary_mGy_per_patient_at_1m, 'K¹ secundaria NCRP (mGy/paciente a 1 m)', errors);
  requireText(data.profile, 'Perfil NCRP', errors);
  requireText(data.provenance, 'Procedencia NCRP', errors);
  if (data.secondary_envelope_confirmed !== true) errors.push(NCRP_ENVELOPE_MESSAGE);
  const sourceDistanceSquared = squaredDistance(geo.sourceDistance_m, 'Distancia foco-punto al cuadrado', errors);
  const patientDistanceSquared = squaredDistance(geo.patientDistance_m, 'Distancia paciente-punto al cuadrado', errors);
  if (!errors.length) {
    const secondaryDistance = Math.min(geo.sourceDistance_m, geo.patientDistance_m);
    detail.patients_per_week = patients;
    detail.secondaryDistance_m = secondaryDistance;
    detail.primary_mGy_per_week = safeResult(geo.primaryApplies ? primary * patients * occupancy / sourceDistanceSquared : 0, 'Primaria NCRP', errors, !geo.primaryApplies);
    detail.secondary_mGy_per_week = safeResult(secondary * patients * occupancy / Math.min(sourceDistanceSquared, patientDistanceSquared), 'Secundaria NCRP', errors, false);
  }
  detail.status = errors.length ? 'incomplete' : 'complete';
  return detail;
}

// NCRP 147 §5.6.1: one entry per procedure group (head, body), each with its own workload and DLP.
// Every group must hold valid numbers even when its workload is zero, because a later edit of
// that workload must not meet an unnoticed blank. Returns null when the groups are missing.
function readCtGroups(data, errors) {
  if (!Array.isArray(data.ct_groups) || !data.ct_groups.length) {
    errors.push('TC: faltan los grupos de exploraciones.');
    return null;
  }
  return data.ct_groups.map((item, index) => {
    const group = item && typeof item === 'object' ? item : {};
    const label = typeof group.label === 'string' && group.label.trim() !== '' ? group.label.trim() : `Grupo ${index + 1}`;
    const procedures = readNumber(group.procedures_per_week, `${label}: procedimientos/semana`, errors, { allowZero: true });
    const dlp = readNumber(group.dlp_mGy_cm, `${label}: DLP por procedimiento (mGy·cm)`, errors);
    const kappa = readNumber(group.kappa_per_cm, `${label}: κ (cm⁻¹)`, errors);
    const scatterFactor = readNumber(group.scatter_factor, `${label}: factor de dispersión del método DLP`, errors);
    const contrast = readNumber(group.contrast_fraction, `${label}: fracción repetida con contraste`, errors, { allowZero: true, max: 1 });
    // Eq. 5.10a/b with the DLP multiplied by (1 + fraction repeated with contrast), mGy/procedure at 1 m.
    const perProcedure = [dlp, kappa, scatterFactor, contrast].every(value => value !== null)
      ? safeResult(scatterFactor * kappa * dlp * (1 + contrast), `${label}: K¹ secundaria por procedimiento`, errors, false) : null;
    return { id: group.id, label, procedures, perProcedure };
  });
}

// Secondary radiation from one position: a patient on a table or breast support, or a CT isocentre.
// The primary beam is intercepted by the receptor or gantry (or aimed at the floor), so it is an
// explicit zero and never needs source, direction, aperture or primary coefficient.
function ncrpPointConfiguration(configuration, point, occupancy, commonErrors) {
  const errors = [...commonErrors];
  const data = configuration.ncrp || {};
  const ct = data.model === 'ct-dlp';
  const detail = { configurationId: configuration.id, name: configuration.name, geometry: 'point', primaryApplies: false,
    primary_mGy_per_week: null, secondary_mGy_per_week: null, errors, ...(ct ? { groups: null } : {}) };
  const groups = ct ? readCtGroups(data, errors) : null;
  const patients = ct ? null : readNumber(data.patients_per_week, 'Pacientes/semana propios de esta configuración NCRP', errors, { allowZero: true });
  // An explicit zero workload is a result of its own and needs neither geometry nor attribution.
  if (!errors.length && (ct ? groups.every(group => group.procedures === 0) : patients === 0)) {
    return { ...detail, status: 'complete', primary_mGy_per_week: 0, secondary_mGy_per_week: 0,
      ...(ct ? { groups: groups.map(group => ({ id: group.id, label: group.label, procedures_per_week: 0,
        secondary_mGy_per_procedure_at_1m: group.perProcedure, secondary_mGy_per_week: 0 })) } : { patients_per_week: 0 }) };
  }
  const geo = pointGeometry(configuration, point);
  errors.push(...geo.errors);
  const secondary = ct ? null : readNumber(data.secondary_mGy_per_patient_at_1m, 'K¹ secundaria NCRP (mGy/paciente a 1 m)', errors);
  requireText(data.profile, 'Perfil NCRP', errors);
  requireText(data.provenance, 'Procedencia NCRP', errors);
  if (data.secondary_envelope_confirmed !== true) errors.push(ct ? NCRP_CT_ENVELOPE_MESSAGE : NCRP_ENVELOPE_MESSAGE);
  const distanceSquared = squaredDistance(geo.equipmentDistance_m, 'Distancia equipo-punto al cuadrado', errors);
  if (!errors.length) {
    detail.secondaryDistance_m = geo.equipmentDistance_m;
    detail.primary_mGy_per_week = 0;
    if (ct) {
      // K¹_week = Σ N_g·K¹_g in mGy/week at 1 m; each group's own weekly share carries T and 1/d² as well.
      const weekly = groups.map(group => group.procedures * group.perProcedure);
      detail.secondary_mGy_per_week = safeResult(weekly.reduce((sum, value) => sum + value, 0) * occupancy / distanceSquared, 'Secundaria NCRP (TC)', errors, false);
      const rows = groups.map((group, index) => ({ id: group.id, label: group.label, procedures_per_week: group.procedures,
        secondary_mGy_per_procedure_at_1m: group.perProcedure,
        secondary_mGy_per_week: safeResult(weekly[index] * occupancy / distanceSquared, `${group.label}: secundaria semanal`, errors, group.procedures === 0) }));
      if (!errors.length) detail.groups = rows;
    } else {
      detail.patients_per_week = patients;
      detail.secondary_mGy_per_week = safeResult(secondary * patients * occupancy / distanceSquared, 'Secundaria NCRP', errors, false);
    }
  }
  detail.status = errors.length ? 'incomplete' : 'complete';
  return detail;
}

function aggregate(details, components, errors) {
  const allErrors = [...errors, ...details.flatMap(detail => detail.errors.map(error => `${detail.name || 'Configuración'}: ${error}`))];
  const output = { status: 'incomplete', errors: [...new Set(allErrors)], details, total_mGy_per_week: null };
  for (const component of components) {
    output[component] = details.length && details.every(d => d.status === 'complete' && d[component] !== null)
      ? safeResult(details.reduce((sum, d) => sum + d[component], 0), component, output.errors) : null;
  }
  if (!output.errors.length && details.length && components.every(component => output[component] !== null)) {
    output.total_mGy_per_week = safeResult(components.reduce((sum, component) => sum + output[component], 0), 'Total', output.errors);
    output.status = output.errors.length ? 'incomplete' : 'complete';
  }
  return output;
}

// ---- Shielded results: every unshielded contribution times the transmission of its own path(s) ----

const unique = list => [...new Set(list)];
const textOrNull = value => typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
const isFinitePoint = value => Boolean(value) && typeof value === 'object' && Number.isFinite(value.x) && Number.isFinite(value.y);

function barrierName(wall) {
  return typeof wall.name === 'string' && wall.name.trim() !== '' ? wall.name.trim() : String(wall.id ?? 'barrera');
}

// Same rule as readNumber for a layer thickness in mm: blanks, booleans, zero and negatives are not a thickness.
function readThickness(value) {
  const allowedType = typeof value === 'number' || (typeof value === 'string' && value.trim() !== '');
  const number = allowedType ? Number(value) : NaN;
  return Number.isFinite(number) && number > 0 ? number : null;
}

function readKvp(value) {
  const allowedType = typeof value === 'number' || (typeof value === 'string' && value.trim() !== '');
  const number = allowedType ? Number(value) : NaN;
  return ARCHER_CHECK_KVPS.includes(number) ? number : null;
}

const hasLayers = wall => Boolean(wall) && Array.isArray(wall.shielding) && wall.shielding.length > 0;
const isOpening = wall => wall.kind === 'door' || wall.kind === 'window';
const validSegment = wall => isFinitePoint(wall.start) && isFinitePoint(wall.end) && distance(wall.start, wall.end) > TRACE_TOLERANCE_M;

// Barriers that declare layers can change a transmission, and so can a door or window with none, because it replaces the
// layered wall it opens. Unlayered openings are traced only when some layered wall exists, and only if they are valid
// segments; every other barrier without layers is never traced.
function shieldingContext(scene) {
  const walls = Array.isArray(scene.walls) ? scene.walls : [];
  const layered = walls.filter(hasLayers);
  const geometryErrors = layered.filter(wall => !validSegment(wall))
    .map(wall => `La barrera «${barrierName(wall)}» necesita dos extremos distintos y finitos.`);
  const openings = layered.some(wall => !isOpening(wall))
    ? walls.filter(wall => wall && isOpening(wall) && !hasLayers(wall) && validSegment(wall)) : [];
  return { traced: [...layered, ...openings], geometryErrors, declaredBarrierCount: layered.length };
}

function touchingMessage(hit, length, from, name) {
  if (length - hit.distanceM <= TRACE_TOLERANCE_M) {
    return `El punto de cálculo está sobre «${name}»: sitúalo al otro lado; NCRP 147 §4.1.2 lo coloca al menos 0,3 m detrás de la barrera.`;
  }
  if (hit.distanceM <= TRACE_TOLERANCE_M) return ON_BARRIER_MESSAGES[from](name);
  return `La trayectoria pasa por el extremo de «${name}» o a lo largo de ella; mueve ligeramente el punto.`;
}

// Whether a crossed (or touched) opening replaces a crossed wall: crossings close along the ray and walls running parallel to it.
function opensWall(opening, wall) {
  if (Math.abs(opening.hit.distanceM - wall.hit.distanceM) > OPENING_REPLACEMENT_DISTANCE_M + TRACE_TOLERANCE_M) return false;
  const a = opening.wall, b = wall.wall;
  const ax = a.end.x - a.start.x, ay = a.end.y - a.start.y, bx = b.end.x - b.start.x, by = b.end.y - b.start.y;
  // Angle between the two lines, 0° to 90°: a segment has no preferred direction.
  const angle = Math.atan2(Math.abs(ax * by - ay * bx), Math.abs(ax * bx + ay * by)) * 180 / Math.PI;
  return angle <= OPENING_REPLACEMENT_ANGLE_DEG + 1e-9;
}

// The barriers whose layers apply on the straight path position → location, in order. A path that touches an end of a
// layered barrier or runs along it is ambiguous and is reported, never guessed. A door or window replaces the layered
// walls it opens (OPENING_REPLACEMENT_*): they are left out and a note says so.
function tracePath(position, location, from, context) {
  let hits;
  try {
    // Barriers go in by index, so two walls that share an id can never be confused.
    hits = traceBarriers(position, location, context.traced.map((wall, index) => ({ id: index, start: wall.start, end: wall.end })));
  } catch {
    return { applying: [], notes: [], errors: [TRACE_MESSAGE], coincident: false };
  }
  const length = Math.hypot(location.x - position.x, location.y - position.y);
  const crossed = [];
  const touched = [];
  const errors = [];
  for (const hit of hits) {
    const wall = context.traced[hit.barrierId];
    if (hit.kind === 'crossing') crossed.push({ wall, hit });
    else if (hasLayers(wall)) errors.push(touchingMessage(hit, length, from, barrierName(wall)));
    else touched.push({ wall, hit });
  }
  const notes = [];
  const replaced = new Set();
  const replacing = new Set();
  const walls = crossed.filter(item => !isOpening(item.wall));
  for (const opening of crossed.filter(item => isOpening(item.wall))) {
    for (const wall of walls) {
      if (!opensWall(opening, wall)) continue;
      replaced.add(wall.wall);
      replacing.add(opening.wall);
      notes.push(`Vano de «${barrierName(opening.wall)}»: sustituye a «${barrierName(wall.wall)}» en este cruce.`);
    }
  }
  // An unlayered opening whose end the path touches may or may not be crossed: if it could replace a wall that counts, that is ambiguous.
  for (const item of touched) {
    if (walls.some(wall => !replaced.has(wall.wall) && opensWall(item, wall))) errors.push(touchingMessage(item.hit, length, from, barrierName(item.wall)));
  }
  const applying = crossed.filter(item => replacing.has(item.wall) || (hasLayers(item.wall) && !replaced.has(item.wall)));
  const counted = applying.filter(item => hasLayers(item.wall));
  const coincident = counted.some((item, index) => index > 0 && item.hit.distanceM - counted[index - 1].hit.distanceM <= COINCIDENT_CROSSING_M);
  return { applying, notes, errors, coincident };
}

// A model that cannot be resolved (no kVp, no or unknown NCRP row) leaves its contribution pending even when
// no layer is crossed: B = 1 must come from an empty path, never from a missing table.
function modelErrors(model, role) {
  if (model.type === 'leakage') return [];
  if (model.kind === 'kvp') return model.row === null ? [CSN_KVP_MESSAGE] : [];
  const label = role === 'primary' ? 'primaria' : 'secundaria';
  if (typeof model.row !== 'string') return [`Falta la fila de transmisión ${label} de NCRP 147 en este perfil: restaura el perfil NCRP.`];
  if (!transmissionFit(model.kind, model.row, 'lead')) return [`La fila de transmisión «${model.row}» no existe en NCRP 147: restaura el perfil NCRP.`];
  return [];
}

const materialFit = (model, material) => model.type === 'leakage'
  ? transmissionFit('kvp', 150, material) : transmissionFit(model.kind, model.row, material);

const missingFitMessage = (model, name) => model.type === 'archer' && typeof model.row === 'string' && model.row.startsWith('ct-')
  ? `NCRP 147 solo da transmisión de TC para plomo y hormigón («${name}»).`
  : `NCRP 147 no da transmisión de este material para esta fila («${name}»).`;

/**
 * One straight path of one contribution through the declared barriers. `model` is
 * `{ type: 'archer', kind, row }` (NCRP fits) or `{ type: 'leakage' }` (exponential at 150 kVp).
 * Returns the path (always listing the barriers it crosses), its errors and its warnings and, when it has a
 * transmission, the fit-material `layers` behind it, which the sizing reuses.
 */
function evaluatePath(spec, location, context) {
  const { role, from, position, model } = spec;
  const path = { role, from, barriers: [], leadEquivalent_mm: null, transmission: null, notes: [] };
  const errors = [...modelErrors(model, role), ...context.geometryErrors];
  const warnings = [];
  const layers = [];
  if (!errors.length) {
    const trace = tracePath(position, location, from, context);
    errors.push(...trace.errors);
    path.notes = trace.notes;
    if (trace.coincident) warnings.push(COINCIDENT_MESSAGE);
    for (const { wall } of trace.applying) {
      const name = barrierName(wall);
      const barrier = { barrierId: wall.id, name, layers: [] };
      // An opening that replaced a wall may declare no layers: it is listed, empty, and attenuates nothing.
      for (const layer of Array.isArray(wall.shielding) ? wall.shielding : []) {
        const thickness = readThickness(layer?.thickness_mm);
        const material = getShieldingMaterial(layer?.material);
        barrier.layers.push({ material: layer?.material ?? null, thickness_mm: thickness });
        if (thickness === null) errors.push(`Espesor pendiente en «${name}»`);
        if (!material?.ncrp) errors.push(`NCRP 147 no da transmisión para ladrillo/otro material («${name}»): decláralo con un material de NCRP equivalente.`);
        else if (!materialFit(model, material.ncrp)) errors.push(missingFitMessage(model, name));
        else if (thickness !== null) layers.push({ material: material.ncrp, thickness_mm: thickness });
      }
      path.barriers.push(barrier);
    }
  }
  if (errors.length) return { path, errors: unique(errors), warnings };
  // No declared layer on the path: nothing attenuates, so B is exactly 1.
  if (!layers.length) return { path: { ...path, leadEquivalent_mm: model.type === 'leakage' ? null : 0, transmission: 1 }, errors, warnings, layers };
  const result = model.type === 'leakage' ? leakageTransmission(layers) : layeredTransmission(model.kind, model.row, layers);
  if (!result) return { path, errors: [LAYERS_MESSAGE], warnings };
  if (result.clamped) warnings.push(CLAMPED_MESSAGE);
  if (result.floored) warnings.push(FLOORED_MESSAGE);
  return { path: { ...path, leadEquivalent_mm: result.leadEquivalent_mm ?? null, transmission: result.transmission }, errors, warnings, layers };
}

// One unshielded contribution times the transmission of its path(s); an exact zero needs no path and stays zero.
// A complete result also carries its sizing `term`: the unshielded value (T applied) and, per path, its model and layers.
function shieldContribution({ key, label, value, paths }, location, context) {
  if (value === 0) return { key, value: 0, transmission: null, paths: [], errors: [], warnings: [] };
  const evaluated = paths.map(spec => evaluatePath(spec, location, context));
  const errors = unique(evaluated.flatMap(item => item.errors));
  const result = { key, value: null, transmission: null, paths: evaluated.map(item => item.path), errors, warnings: unique(evaluated.flatMap(item => item.warnings)) };
  if (errors.length) return result;
  if (!evaluated.length) { errors.push(LAYERS_MESSAGE); return result; }
  // The path with the most transmission governs: the two paths of a secondary beam may cross different barriers.
  const transmission = Math.max(...evaluated.map(item => item.path.transmission));
  const shielded = safeResult(value * transmission, label, errors, false);
  if (shielded === null) return result;
  const term = { key, value, paths: paths.map((spec, index) => ({ from: spec.from, position: spec.position, model: spec.model, layers: evaluated[index].layers })) };
  return { ...result, value: shielded, transmission, term };
}

// The public shielded part of one detail, and the sizing terms of its complete contributions.
function shieldedDetail(contributions, location, context, extra) {
  const shielded = { status: 'incomplete', errors: [], warnings: [], transmission: {}, paths: [] };
  const results = contributions.map(contribution => shieldContribution(contribution, location, context));
  for (const item of results) {
    shielded.transmission[item.key] = item.transmission;
    shielded.paths.push(...item.paths);
    shielded.errors.push(...item.errors);
    shielded.warnings.push(...item.warnings);
  }
  for (const item of results) shielded[`${item.key}_mGy_per_week`] = item.value;
  shielded.errors = unique(shielded.errors);
  shielded.warnings = unique(shielded.warnings);
  if (!shielded.errors.length && results.every(item => item.value !== null)) shielded.status = 'complete';
  return { shielded: { ...shielded, ...extra }, terms: results.flatMap(item => item.term ? [item.term] : []) };
}

// Nothing is attenuated from a value that is missing.
function pendingShielded(keys, extra) {
  return { status: 'incomplete', errors: [SHIELDED_PENDING_MESSAGE], warnings: [],
    transmission: Object.fromEntries(keys.map(key => [key, null])), paths: [],
    ...Object.fromEntries(keys.map(key => [`${key}_mGy_per_week`, null])), ...extra };
}

function shieldNcrpDetail(configuration, detail, location, context) {
  const data = configuration.ncrp || {};
  const rows = { primary: textOrNull(data.transmission_primary), secondary: textOrNull(data.transmission_secondary) };
  if (detail.status !== 'complete') return { shielded: pendingShielded(['primary', 'secondary'], { rows }), terms: [] };
  const point = isPointConfiguration(configuration);
  const scratch = [];
  const source = point ? null : readPosition(configuration.source, 'Foco', scratch);
  const patient = readPosition(configuration.patient, point ? 'Posición del equipo' : 'Entrada del haz en el paciente', scratch);
  const archer = (kind, role, from, position) => ({ role, from, position, model: { type: 'archer', kind, row: rows[kind] } });
  return shieldedDetail([
    { key: 'primary', label: 'Primaria NCRP con blindaje', value: detail.primary_mGy_per_week,
      // Point equipment has an explicit zero primary: no path.
      paths: point ? [] : [archer('primary', 'primary', 'focus', source)] },
    { key: 'secondary', label: 'Secundaria NCRP con blindaje', value: detail.secondary_mGy_per_week,
      paths: point ? [archer('secondary', 'secondary', 'equipment', patient)]
        : [archer('secondary', 'secondary', 'focus', source), archer('secondary', 'secondary', 'patient', patient)] },
  ], location, context, { rows });
}

function shieldCsnDetail(configuration, detail, location, context) {
  const kvp = readKvp((configuration.csn || {}).kvp);
  if (detail.status !== 'complete') return { shielded: pendingShielded(['primary', 'scatter', 'leakage'], { kvp }), terms: [] };
  const scratch = [];
  const source = readPosition(configuration.source, 'Foco', scratch);
  const patient = readPosition(configuration.patient, 'Entrada del haz en el paciente', scratch);
  const archer = (role, from, position) => ({ role, from, position, model: { type: 'archer', kind: 'kvp', row: kvp } });
  return shieldedDetail([
    { key: 'primary', label: 'Primaria CSN con blindaje', value: detail.primary_mGy_per_week, paths: [archer('primary', 'focus', source)] },
    // Scatter transmits like the primary beam at the same kVp (NCRP 147 pp. 116, 137, 140), from the patient.
    { key: 'scatter', label: 'Dispersión CSN con blindaje', value: detail.scatter_mGy_per_week, paths: [archer('scatter', 'patient', patient)] },
    // Leakage: exponential of eq. C.8 (p. 139) with the asymptotic HVL at 150 kVp, from the focus.
    { key: 'leakage', label: 'Fuga CSN con blindaje', value: detail.leakage_mGy_per_week,
      paths: [{ role: 'leakage', from: 'focus', position: source, model: { type: 'leakage' } }] },
  ], location, context, { kvp });
}

// Complete only when the unshielded method is complete and so is the shielded part of every detail.
function aggregateShielded(method, components) {
  const prefixed = (detail, list) => list.map(text => `${detail.name || 'Configuración'}: ${text}`);
  const errors = unique(method.details.flatMap(detail => prefixed(detail, detail.shielded.errors)));
  const warnings = unique(method.details.flatMap(detail => prefixed(detail, detail.shielded.warnings)));
  const ready = method.status === 'complete' && method.details.length > 0 && method.details.every(detail => detail.shielded.status === 'complete');
  if (!ready && !errors.length) errors.push(SHIELDED_PENDING_MESSAGE);
  const output = { status: 'incomplete', errors, warnings };
  for (const component of components) {
    output[component] = ready ? safeResult(method.details.reduce((sum, detail) => sum + detail.shielded[component], 0), component, errors) : null;
  }
  output.total_mGy_per_week = ready && components.every(component => output[component] !== null)
    ? safeResult(components.reduce((sum, component) => sum + output[component], 0), 'Total', errors) : null;
  if (output.total_mGy_per_week !== null && !errors.length) output.status = 'complete';
  return output;
}

// The details with their shielded part, and the sizing terms of the method, each with its configuration.
function withShielded(details, configurations, location, shield, context) {
  const terms = [];
  const shielded = details.map((detail, index) => {
    const result = shield(configurations[index], detail, location, context);
    for (const term of result.terms) terms.push({ ...term, configuration: configurations[index], name: detail.name || 'Configuración' });
    return { ...detail, shielded: result.shielded };
  });
  return { details: shielded, terms };
}

// ---- Sizing: the additional thickness of one material, on every path, that meets the point's design goal P ----

// The material of the added thickness, for the whole scene: one with an NCRP 147 fit (brick and "other" have none).
function readSizingMaterial(scene) {
  const material = getShieldingMaterial(scene.sizingMaterial);
  return material?.ncrp ? { material: material.id, fitMaterial: material.ncrp, errors: [] }
    : { material: null, fitMaterial: null, errors: [SIZING_MATERIAL_MESSAGE] };
}

// The goal of one point. Its type is reported only while it matches the tabulated value; any other value is manual.
function readDesignGoal(point) {
  const errors = [];
  const goal = readNumber(point.design_goal_mGy_per_week, SIZING_GOAL_LABEL, errors);
  const tabulated = NCRP_DESIGN_GOALS.find(item => item.id === point.design_goal_type);
  const goalType = goal === null ? null : tabulated && tabulated.value === goal ? tabulated.id : 'manual';
  return { goal, goalType, errors };
}

// Every drawn barrier, layered or not, that one straight path crosses, after the opening rule: where the added thickness
// goes. Informational only, it changes no number; null when the path cannot be traced.
function crossedBarriers(position, location, walls) {
  const valid = walls.filter(wall => wall && validSegment(wall));
  let hits;
  try {
    hits = traceBarriers(position, location, valid.map((wall, index) => ({ id: index, start: wall.start, end: wall.end })));
  } catch {
    return null;
  }
  const crossed = hits.filter(hit => hit.kind === 'crossing').map(hit => ({ wall: valid[hit.barrierId], hit }));
  const plain = crossed.filter(item => !isOpening(item.wall));
  const replaced = new Set();
  for (const opening of crossed.filter(item => isOpening(item.wall))) {
    for (const item of plain) if (opensWall(opening, item)) replaced.add(item.wall);
  }
  return crossed.filter(item => !replaced.has(item.wall)).map(item => item.wall);
}

const SIZING_LABELS = { primary: 'primaria', secondary: 'secundaria', scatter: 'dispersa', leakage: 'fuga' };

/**
 * Sizing of one method at one point. `terms` come from withShielded; `shielded` is the method's shielded aggregate,
 * which must be complete. Only the NCRP primary of a drawn beam adds the x_pre its configuration declares.
 */
function sizeMethod(method, terms, shielded, inputs, location, walls) {
  const output = { status: 'incomplete', material: inputs.material, goal_mGy_per_week: inputs.goal, goal_type: inputs.goalType,
    additional_mm: null, initial_mGy_per_week: null, achieved_mGy_per_week: null, limit_mm: null,
    contributions: [], barriers: [], pathCount: 0, unbarredPathCount: 0, errors: [...inputs.errors], warnings: [] };
  // The reasons are repeated here because, without declared layers, the shielded column is not shown.
  if (shielded.status !== 'complete') output.errors.push(SIZING_PENDING_MESSAGE, ...shielded.errors);
  if (output.errors.length) {
    output.errors = unique(output.errors);
    return output;
  }
  const material = inputs.fitMaterial;
  const solverTerms = [];
  const crossings = new Map();
  for (const term of terms) {
    const label = `${term.name} · ${SIZING_LABELS[term.key] ?? term.key}`;
    const pre = method === 'ncrp' && term.key === 'primary' ? preshieldingLayer(term.configuration.preshielding, material) : null;
    if (pre === undefined) output.errors.push(`${label}: preblindaje desconocido; elige ninguno, receptor o lateral (tabla 4.6).`);
    if (pre?.inLead) output.warnings.push(PRESHIELDING_LEAD_MESSAGE);
    const extra = pre ? [{ material: pre.material, thickness_mm: pre.thickness_mm }] : [];
    for (const path of term.paths) {
      if (!pathFit(path.model, material)) {
        output.errors.push(typeof path.model.row === 'string' && path.model.row.startsWith('ct-')
          ? `${label}: NCRP 147 solo da transmisión de TC para plomo y hormigón; dimensiona con plomo, vidrio plomado u hormigón.`
          : `${label}: NCRP 147 no da transmisión de este material para la fila «${path.model.row}».`);
      }
      if (path.model.type === 'archer' && [...path.layers, ...extra].some(layer => layer.material !== material)) output.warnings.push(SIZING_EQUIVALENCE_MESSAGE);
      output.pathCount += 1;
      const barriers = crossedBarriers(path.position, location, walls);
      if (barriers && !barriers.length) output.unbarredPathCount += 1;
      for (const wall of barriers ?? []) {
        const entry = crossings.get(wall) ?? { barrierId: wall.id ?? null, name: barrierName(wall), paths: 0 };
        entry.paths += 1;
        crossings.set(wall, entry);
      }
    }
    solverTerms.push({ value: term.value, paths: term.paths.map(path => ({ model: path.model, layers: [...path.layers, ...extra] })) });
    output.contributions.push({ configurationId: term.configuration.id ?? null, name: term.name, key: term.key,
      unshielded_mGy_per_week: term.value, preshielding: pre ? { option: pre.option, material: pre.material, thickness_mm: pre.thickness_mm } : null,
      transmission: null, sized_mGy_per_week: null });
  }
  output.barriers = [...crossings.values()];
  output.errors = unique(output.errors);
  output.warnings = unique(output.warnings);
  if (output.errors.length) return output;
  const solution = requiredThickness(solverTerms, inputs.goal, material);
  if (solution.status === 'incomplete') {
    output.errors.push(...solution.errors);
    return output;
  }
  Object.assign(output, { status: solution.status, additional_mm: solution.additional_mm, initial_mGy_per_week: solution.initial_mGy_per_week,
    achieved_mGy_per_week: solution.achieved_mGy_per_week, limit_mm: solution.limit_mm });
  solution.terms.forEach((part, index) => {
    output.contributions[index].transmission = part.transmission;
    output.contributions[index].sized_mGy_per_week = output.contributions[index].unshielded_mGy_per_week * part.transmission;
  });
  if (solution.status === 'out_of_range') output.warnings.push(SIZING_RANGE_MESSAGE);
  else if (solution.terms.some(part => part.clamped || part.floored)) output.warnings.push(SIZING_LIMIT_MESSAGE);
  return output;
}

/** Every component returned is in mGy/week with the point's method-specific T applied. */
export function evaluateShielding(scene = {}) {
  const configurations = Array.isArray(scene.configurations) ? scene.configurations : [];
  const points = Array.isArray(scene.points) ? scene.points : [];
  const commonErrors = [];
  if (scene.calibrated !== true) commonErrors.push('Calibra el plano o declara sus dimensiones antes de calcular.');
  if (!configurations.length) commonErrors.push('Añade al menos una configuración de trabajo.');
  const csnErrors = [...commonErrors];
  // Only drawn beams share the CSN workload; point equipment has no percentage to validate.
  const beamConfigurations = configurations.filter(c => !isPointConfiguration(c));
  // With point equipment only, CSN cannot be evaluated: no CSN input is requested, the point message says why.
  const csnInputs = !configurations.length || beamConfigurations.length > 0;
  const workload = csnInputs ? readNumber(scene.csnTotalWorkload, 'Carga total CSN (mA·min/semana)', csnErrors) : null;
  const percentages = beamConfigurations.map(c => readNumber(c.usePercent, `${c.name || 'Configuración'}: % de carga CSN`, csnErrors, { allowZero: true, max: 100 }));
  if (beamConfigurations.length && percentages.every(p => p !== null) && Math.abs(percentages.reduce((sum, p) => sum + p, 0) - PERCENT_TOTAL) > PERCENT_SUM_TOLERANCE) {
    csnErrors.push('Los porcentajes de carga CSN deben sumar 100 %.');
  }
  const shielding = shieldingContext(scene);
  const walls = Array.isArray(scene.walls) ? scene.walls : [];
  const sizingMaterial = readSizingMaterial(scene);
  const csnComponents = ['primary_mGy_per_week', 'scatter_mGy_per_week', 'leakage_mGy_per_week'];
  const ncrpComponents = ['primary_mGy_per_week', 'secondary_mGy_per_week'];
  const results = points.map(point => {
    const csnPointErrors = [...csnErrors];
    const ncrpPointErrors = [...commonErrors];
    const csnOccupancy = csnInputs ? readNumber(point.csn_occupancy, 'Ocupación T CSN del punto', csnPointErrors, { max: 1 }) : null;
    const ncrpOccupancy = readNumber(point.ncrp_occupancy, 'Ocupación T NCRP del punto', ncrpPointErrors, { max: 1 });
    const csnDetails = configurations.map(c => isPointConfiguration(c) ? csnPointConfiguration(c, csnPointErrors)
      : csnConfiguration(c, point, workload, csnOccupancy, csnPointErrors));
    const ncrpDetails = configurations.map(c => ncrpConfiguration(c, point, ncrpOccupancy, ncrpPointErrors));
    // The shielded part is read only from complete unshielded details, which guarantees valid positions.
    const location = readPosition(point, 'Punto de cálculo', []);
    const csnShielded = withShielded(csnDetails, configurations, location, shieldCsnDetail, shielding);
    const ncrpShielded = withShielded(ncrpDetails, configurations, location, shieldNcrpDetail, shielding);
    const csn = aggregate(csnShielded.details, csnComponents, csnPointErrors);
    const ncrp = aggregate(ncrpShielded.details, ncrpComponents, ncrpPointErrors);
    const csnTotal = aggregateShielded(csn, csnComponents);
    const ncrpTotal = aggregateShielded(ncrp, ncrpComponents);
    const goal = readDesignGoal(point);
    const inputs = { ...sizingMaterial, ...goal, errors: [...sizingMaterial.errors, ...goal.errors] };
    return { pointId: point.id, name: point.name,
      csn: { ...csn, shielded: csnTotal, sizing: sizeMethod('csn', csnShielded.terms, csnTotal, inputs, location, walls) },
      ncrp: { ...ncrp, shielded: ncrpTotal, sizing: sizeMethod('ncrp', ncrpShielded.terms, ncrpTotal, inputs, location, walls) } };
  });
  return { scope: 'planar_unshielded', unit: 'mGy/semana', occupancyApplied: true,
    status: results.length && results.every(p => p.csn.status === 'complete' && p.ncrp.status === 'complete') ? 'complete' : 'incomplete',
    limitations: [...LIMITATIONS], errors: points.length ? [] : ['Coloca al menos un punto de cálculo.'], points: results,
    shielding: { declaredBarrierCount: shielding.declaredBarrierCount, model: TRANSMISSION_MODEL } };
}
