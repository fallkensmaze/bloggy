import assert from 'node:assert/strict';
import { evaluateShielding } from '../src/utils/shieldingCalculations.js';
import { emptyScene, newHistory, commitScene, undoScene, redoScene, removeEntity, scaleScene } from '../src/utils/shieldingScene.js';
import { NCRP_PRESETS, NCRP_POINT_PRIMARY_NOTES, DEFAULT_POINT_NCRP_PRESET, getNcrpPreset, createNcrpParameters,
  createShieldingConfiguration, createShieldingPoint, allocateNcrpPatients, applyNcrpPreset, editNcrpParameter,
  editNcrpCtGroup, configurationGeometry, ncrpPresetsForGeometry, ncrpPresetLabel,
  ctGroupSecondaryPerProcedure } from '../src/utils/shieldingPresets.js';
import { applyCsnPreset, allocateCsnWorkload } from '../src/utils/shieldingCsnPresets.js';

// NCRP 147 modalities with no primary beam in the plan: R&F fluoroscopy, mammography, CT (DLP method)
// and a radiographic tube aimed at the floor. Every expected value below is written as arithmetic
// from the printed report (Tables 4.3 and 4.7, §5.6.1 and its worked example), never obtained by
// calling the helper under test. Geometry is synthetic.
const CSN_POINT_MESSAGE = 'CSN 5.11: este taller no modela equipos sin haz en planta (TC, mamografía, escopia o haz vertical); el método CSN queda pendiente.';
let checks = 0;
function section(name, fn) { fn(); checks += 1; console.log(`ok ${checks} - ${name}`); }
const near = (actual, expected, note = '') => assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) < 1e-10, `${note} ${actual} != ${expected}`.trim());
const deepFreeze = value => { if (value && typeof value === 'object') { Object.values(value).forEach(deepFreeze); Object.freeze(value); } return value; };

const equipment = (id, presetId, x = 0, y = 0) => createShieldingConfiguration({ id, name: id, geometry: 'point', position: { x, y }, ncrpPresetId: presetId });
const beam = (id, presetId, source = { x: 0, y: 0 }, target = { x: 1, y: 0 }) => createShieldingConfiguration({ id, name: id, source, target, ncrpPresetId: presetId });
const spot = (x, y, id = 'p') => createShieldingPoint({ id, name: id.toUpperCase(), x, y });
const build = (configurations, points) => allocateNcrpPatients({ ...emptyScene(), configurations, points });
const withConfiguration = (scene, id, patch) => ({ ...scene, configurations: scene.configurations.map(c => c.id === id ? { ...c, ...patch } : c) });
const result = (scene, index = 0) => evaluateShielding(scene).points[index];
const ncrp = scene => result(scene).ncrp;
const csn = scene => result(scene).csn;
const detailOf = (output, id) => output.details.find(d => d.configurationId === id);
const groupOf = (detail, id) => detail.groups.find(g => g.id === id);
const incomplete = output => { assert.equal(output.status, 'incomplete'); assert.equal(output.total_mGy_per_week, null); assert.ok(output.errors.length > 0); };

section('profile table: the original four are unchanged and the three point-only profiles carry the printed values', () => {
  assert.deepEqual(NCRP_PRESETS.map(p => p.id), ['rad-bucky', 'rad-other', 'chest', 'rf-radiographic', 'rf-fluoroscopy', 'mammography', 'ct']);
  assert.deepEqual(NCRP_PRESETS.map(p => p.modality), ['radiography', 'radiography', 'radiography', 'radiography', 'fluoroscopy', 'mammography', 'ct']);
  assert.deepEqual(NCRP_PRESETS.map(p => [...p.geometries]),
    [['beam'], ['beam', 'point'], ['beam'], ['beam', 'point'], ['point'], ['point'], ['point']]);
  // Tables 4.3, 4.5 and 4.7 values of the original radiography profiles (N, primary, secondary).
  for (const [id, patients, primary, secondary] of [
    ['rad-bucky', 120, 2.3, 0.0073], ['rad-other', 120, 5.2, 0.033], ['chest', 200, 1.2, 0.0036], ['rf-radiographic', 25, 5.9, 0.04],
  ]) {
    const preset = getNcrpPreset(id);
    assert.deepEqual([preset.patients, preset.primary, preset.secondary], [patients, primary, secondary]);
    assert.equal(typeof preset.fieldWidth, 'number', `${id} keeps its drawn-beam aperture width`);
  }
  // Table 4.3 average N (printed p. 40); Table 4.7 (pp. 46–47) takes the larger of leakage + side scatter
  // and leakage + forward/backscatter, in mGy per patient at 1 m: fluoroscopy 3.2e-1 vs 4.6e-1.
  const fluoroscopy = getNcrpPreset('rf-fluoroscopy');
  assert.deepEqual([fluoroscopy.profile, fluoroscopy.patients, fluoroscopy.primary, fluoroscopy.secondary, fluoroscopy.fieldArea, fluoroscopy.referenceDistance],
    ['Fluoroscopy Tube (R&F room)', 20, null, Math.max(3.2e-1, 4.6e-1), 730, 0.8]);
  // Mammography: N = 80 (Table 4.3, average; busy is 160) and K¹sec = 3.6e-2 mGy/patient at 1 m from the isocentre for a
  // four-view exam (Table 4.7 note f, p. 47; §5.5, p. 92). The 4.9e-2 row of Table 4.7 is referred to the tube and patient,
  // so neither it nor its 720 cm² at 0.58 m field is kept.
  const mammography = getNcrpPreset('mammography');
  assert.deepEqual([mammography.profile, mammography.patients, mammography.primary, mammography.secondary],
    ['Mammography Room', 80, null, 3.6e-2]);
  for (const absent of ['fieldArea', 'referenceDistance']) assert.equal(Object.hasOwn(mammography, absent), false, `mammography has no ${absent}`);
  for (const id of ['rf-fluoroscopy', 'mammography', 'ct']) assert.equal(Object.hasOwn(getNcrpPreset(id), 'fieldWidth'), false, `${id} has no drawn aperture`);
  const ct = getNcrpPreset('ct');
  assert.deepEqual([ct.profile, ct.model, ct.patients], ['CT, método DLP (NCRP 147 §5.6.1)', 'ct-dlp', null]);
  // §5.6.1 worked example: 150 body + 30 head procedures/week, DLP 550 and 1,200 mGy·cm, 40 % with contrast;
  // κ_head = 9e-5 and κ_body = 3e-4 cm⁻¹ (eqs. 5.5a/b); the 1.2 of eq. 5.10b is the body scatter factor.
  assert.deepEqual(ct.ctGroups, {
    head: { label: 'Cabeza', procedures: 30, dlp: 1200, kappa: 9e-5, scatterFactor: 1, contrastFraction: 0.4 },
    body: { label: 'Cuerpo', procedures: 150, dlp: 550, kappa: 3e-4, scatterFactor: 1.2, contrastFraction: 0.4 },
  });
  assert.deepEqual(NCRP_PRESETS.map(p => p.pointPrimary), [undefined, 'vertical', undefined, 'vertical', 'intercepted', 'intercepted', 'intercepted']);
  // Reference data is frozen all the way down.
  assert.ok(Object.isFrozen(NCRP_PRESETS) && NCRP_PRESETS.every(p => Object.isFrozen(p) && Object.isFrozen(p.geometries)));
  assert.ok(Object.isFrozen(ct.ctGroups) && Object.isFrozen(ct.ctGroups.head));
  assert.throws(() => { ct.ctGroups.head.dlp = 1; }, TypeError);
  assert.throws(() => { NCRP_PRESETS.push({}); }, TypeError);
});

section('geometry helpers, labels and primary-beam notes', () => {
  assert.equal(DEFAULT_POINT_NCRP_PRESET, 'ct');
  assert.equal(configurationGeometry({ geometry: 'point' }), 'point');
  for (const absent of [{}, { geometry: 'beam' }, { geometry: 'other' }, undefined, null]) assert.equal(configurationGeometry(absent), 'beam');
  assert.deepEqual(ncrpPresetsForGeometry('beam').map(p => p.id), ['rad-bucky', 'rad-other', 'chest', 'rf-radiographic']);
  assert.deepEqual(ncrpPresetsForGeometry('point').map(p => p.id), ['rad-other', 'rf-radiographic', 'rf-fluoroscopy', 'mammography', 'ct']);
  assert.deepEqual(ncrpPresetsForGeometry('volume'), []);
  const label = (id, geometry) => ncrpPresetLabel(getNcrpPreset(id), geometry);
  assert.equal(label('rad-other', 'beam'), 'Radiología general · otras direcciones');
  assert.equal(label('rad-other', 'point'), 'Radiología general · mesa, haz vertical');
  assert.equal(label('rf-radiographic', 'beam'), 'Sala R&F · tubo radiográfico');
  assert.equal(label('rf-radiographic', 'point'), 'Telemando / R&F · grafía con haz vertical');
  assert.equal(label('rf-fluoroscopy', 'point'), 'Telemando / R&F · escopia');
  assert.equal(label('mammography', 'point'), 'Mamógrafo');
  assert.equal(label('ct', 'point'), 'TC · método DLP (cabeza y cuerpo)');
  assert.equal(label('rad-bucky', 'beam'), 'Radiología general · bucky mural');
  assert.deepEqual(NCRP_POINT_PRIMARY_NOTES, {
    intercepted: 'Primaria interceptada por el receptor de imagen o el gantry (NCRP 147): solo se evalúa la radiación secundaria.',
    vertical: 'Haz vertical hacia la mesa y el suelo: la primaria no llega a puntos en planta y el suelo no se evalúa.',
  });
});

section('createNcrpParameters: the beam object is unchanged and point/CT objects have their own shapes', () => {
  assert.deepEqual(createNcrpParameters(), {
    preset_id: 'rad-bucky', coefficients_modified: false, patients_mode: 'automatic',
    patients_per_week: 120, primary_mGy_per_patient_at_1m: 2.3, secondary_mGy_per_patient_at_1m: 0.0073,
    profile: 'Rad Room (chest bucky)',
    provenance: 'NCRP 147 (2004), tablas 4.3, 4.5 y 4.7, pp. 40, 43 y 46–47. Rad Room (chest bucky). ' +
      'N típico de actividad media; campo 1535 cm² a 1.83 m. Secundaria total de avance/retrodispersión. Sin preblindaje.',
    secondary_envelope_confirmed: true,
    // NCRP 147 Table B.1 / C.1 rows that attenuate the profile (shieldingTransmission.js).
    transmission_primary: 'rad-chest-bucky', transmission_secondary: 'rad-chest-bucky',
  });
  assert.deepEqual(createNcrpParameters('rf-radiographic', 'beam'), createNcrpParameters('rf-radiographic'));
  const common = ['coefficients_modified', 'patients_mode', 'preset_id', 'profile', 'provenance', 'secondary_envelope_confirmed', 'transmission_secondary'];

  for (const [id, patients, secondary, profile] of [
    ['rf-fluoroscopy', 20, 0.46, 'Fluoroscopy Tube (R&F room)'], ['mammography', 80, 0.036, 'Mammography Room'],
    ['rad-other', 120, 0.033, 'Rad Room (floor or other barriers)'], ['rf-radiographic', 25, 0.04, 'Rad Tube (R&F room)'],
  ]) {
    const data = createNcrpParameters(id, 'point');
    // A profile with a primary row (a tube aimed at the floor) also carries its Table B.1 id; it is never read for point equipment.
    const rows = getNcrpPreset(id).transmission.primary ? ['transmission_primary'] : [];
    assert.deepEqual(Object.keys(data).sort(), [...common, ...rows, 'patients_per_week', 'secondary_mGy_per_patient_at_1m'].sort());
    assert.equal(Object.hasOwn(data, 'primary_mGy_per_patient_at_1m'), false, `${id} as point has no primary coefficient`);
    assert.deepEqual([data.preset_id, data.patients_per_week, data.secondary_mGy_per_patient_at_1m, data.profile], [id, patients, secondary, profile]);
    assert.deepEqual([data.coefficients_modified, data.patients_mode, data.secondary_envelope_confirmed], [false, 'automatic', true]);
    assert.ok(data.provenance.includes(profile));
    assert.ok(data.provenance.includes(NCRP_POINT_PRIMARY_NOTES[getNcrpPreset(id).pointPrimary]), `${id} cites its primary-beam note`);
    assert.match(data.provenance, /Sin preblindaje\.$/);
    if (id === 'mammography') continue;
    assert.match(data.provenance, /tablas 4\.3 y 4\.7, pp\. 40 y 46–47/);
    assert.match(data.provenance, /fuga \+ avance\/retrodispersión/);
  }
  assert.match(createNcrpParameters('rf-fluoroscopy', 'point').provenance, /730 cm² a 0,8 m/);
  assert.doesNotMatch(createNcrpParameters('rf-fluoroscopy', 'point').provenance, /isocentro/);
  // Mammography: isocentre-referred K¹sec for a four-view exam (Table 4.7 note f, p. 47; §5.5, p. 92); the tube-and-patient
  // row of Table 4.7 is named as the generic alternative and its field is not offered as a reference field.
  const mammographyText = createNcrpParameters('mammography', 'point').provenance;
  for (const text of [/tabla 4\.3 \(p\. 40\), tabla 4\.7 nota f \(p\. 47\) y §5\.5 \(p\. 92\)/, /N = 80 pacientes\/semana, típico de actividad media \(160 en actividad alta\)/,
    /K¹sec = 3,6 × 10⁻² mGy\/paciente a 1 m del isocentro del mamógrafo, válido para todas las barreras/,
    /exploración estándar de cuatro proyecciones \(2 CC \+ 2 MLO\)/, /conservador también para equipos modernos/,
    /La tabla 4\.7 da 4,9 × 10⁻² referido al tubo y al paciente, la alternativa genérica/]) {
    assert.match(mammographyText, text);
  }
  assert.doesNotMatch(mammographyText, /720 cm²|0,58 m|campo/, 'no reference field for the isocentre-referred value');
  assert.doesNotMatch(mammographyText, /fuga \+ avance\/retrodispersión/, 'not the generic Table 4.7 wording');

  const data = createNcrpParameters('ct', 'point');
  assert.deepEqual(Object.keys(data).sort(), [...common, 'ct_groups', 'model'].sort());
  for (const absent of ['patients_per_week', 'primary_mGy_per_patient_at_1m', 'secondary_mGy_per_patient_at_1m']) assert.equal(Object.hasOwn(data, absent), false);
  assert.equal(data.model, 'ct-dlp');
  assert.equal(data.profile, 'CT, método DLP (NCRP 147 §5.6.1)');
  assert.deepEqual(data.ct_groups, [
    { id: 'head', label: 'Cabeza', procedures_per_week: 30, dlp_mGy_cm: 1200, kappa_per_cm: 9e-5, scatter_factor: 1, contrast_fraction: 0.4 },
    { id: 'body', label: 'Cuerpo', procedures_per_week: 150, dlp_mGy_cm: 550, kappa_per_cm: 3e-4, scatter_factor: 1.2, contrast_fraction: 0.4 },
  ]);
  assert.deepEqual([data.coefficients_modified, data.patients_mode, data.secondary_envelope_confirmed], [false, 'automatic', true]);
  for (const text of [/§5\.6\.1/, /ecs\. 5\.5a y 5\.5b, p\. 96/, /ec\. 5\.10a/, /ec\. 5\.10b\), p\. 98/, /40 % \(×1,4\), p\. 99/,
    /150 procedimientos de cuerpo/, /550 \(media de cuerpo\) y 1200 mGy·cm \(cabeza\), tabla 5\.2 \(p\. 99\)/,
    /ejemplo de NCRP \(pp\. 99–100\), no la carga de ningún centro/, /introduce los DLP de tus protocolos/]) {
    assert.match(data.provenance, text);
  }
  assert.ok(data.provenance.includes(NCRP_POINT_PRIMARY_NOTES.intercepted));
  // Each call returns fresh objects: editing one profile never leaks into the next.
  data.ct_groups[0].dlp_mGy_cm = 1;
  assert.equal(createNcrpParameters('ct', 'point').ct_groups[0].dlp_mGy_cm, 1200);

  assert.throws(() => createNcrpParameters('nope'), /Perfil NCRP desconocido\./);
  assert.throws(() => createNcrpParameters('nope', 'point'), /Perfil NCRP desconocido\./);
  for (const [id, geometry] of [['ct', 'beam'], ['mammography', 'beam'], ['rf-fluoroscopy', 'beam'],
    ['rad-bucky', 'point'], ['chest', 'point'], ['ct', 'volume'], ['rad-other', 'volume']]) {
    assert.throws(() => createNcrpParameters(id, geometry), /Perfil NCRP no disponible para esta geometría\./, `${id} / ${geometry}`);
  }
  assert.throws(() => createNcrpParameters('ct'), /no disponible para esta geometría/, 'the default geometry is beam');
});

section('createShieldingConfiguration: point equipment shape and beam compatibility', () => {
  const unit = createShieldingConfiguration({ id: 'u', name: 'TC 1', geometry: 'point', position: { x: 2, y: 3 }, csnPresetId: 'radiography-100' });
  assert.deepEqual(Object.keys(unit).sort(), ['apertureDeg', 'apertureMode', 'csn', 'geometry', 'id', 'name', 'ncrp', 'patient',
    'patientFollowsTarget', 'source', 'target', 'usePercent', 'usePercentMode']);
  assert.deepEqual([unit.id, unit.name, unit.geometry, unit.source, unit.target, unit.patient, unit.patientFollowsTarget,
    unit.apertureDeg, unit.apertureMode, unit.usePercent, unit.usePercentMode],
  ['u', 'TC 1', 'point', null, null, { x: 2, y: 3 }, false, null, 'none', '', 'not_applicable']);
  assert.deepEqual(unit.csn, {}, 'an active CSN profile never reaches point equipment');
  assert.equal(unit.ncrp.preset_id, 'ct', 'the default point profile is CT');
  assert.equal(configurationGeometry(unit), 'point');
  const position = { x: 7, y: 8 };
  assert.notEqual(createShieldingConfiguration({ id: 'u', name: 'u', geometry: 'point', position }).patient, position, 'the position is copied');
  assert.equal(createShieldingConfiguration({ id: 'u', name: 'u', geometry: 'point' }).patient, null, 'no position stays unplaced');
  for (const id of ['rf-fluoroscopy', 'mammography', 'rad-other', 'rf-radiographic', 'ct']) {
    assert.equal(equipment('e', id).ncrp.preset_id, id);
    assert.deepEqual(equipment('e', id).ncrp, createNcrpParameters(id, 'point'));
  }
  assert.throws(() => equipment('e', 'rad-bucky'), /no disponible para esta geometría/);
  assert.throws(() => equipment('e', 'chest'), /no disponible para esta geometría/);
  assert.throws(() => equipment('e', 'nope'), /desconocido/);

  // Drawn beams: default profile and aperture are the same as before the new modalities existed.
  const bucky = beam('b');
  assert.equal(bucky.ncrp.preset_id, 'rad-bucky');
  assert.equal(configurationGeometry(bucky), 'beam');
  assert.deepEqual([bucky.source, bucky.target, bucky.patient, bucky.patientFollowsTarget, bucky.apertureMode, bucky.usePercentMode, bucky.usePercent],
    [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 0 }, true, 'preset', 'automatic', '']);
  near(bucky.apertureDeg, 2 * Math.atan(0.43 / (2 * 1.83)) * 180 / Math.PI);
  const chest = beam('c', 'chest');
  assert.equal(chest.ncrp.preset_id, 'chest');
  near(chest.apertureDeg, 2 * Math.atan(0.43 / (2 * 2)) * 180 / Math.PI);
  near(beam('r', 'rad-other').apertureDeg, 2 * Math.atan(Math.sqrt(0.1) / 2) * 180 / Math.PI);
  assert.equal(createShieldingConfiguration({ id: 'x', name: 'x', source: { x: 0, y: 0 }, target: { x: 1, y: 0 }, csnPresetId: 'radiography-125' }).csn.preset_id, 'radiography-125');
  for (const id of ['ct', 'mammography', 'rf-fluoroscopy']) assert.throws(() => beam('b', id), /Perfil NCRP no disponible para esta geometría\./);
  assert.throws(() => beam('b', 'nope'), /Perfil NCRP desconocido\./);
  assert.throws(() => createShieldingConfiguration({ id: 'x', name: 'x', source: { x: 0, y: 0 }, target: { x: 1, y: 0 }, geometry: 'volume' }), /no disponible/);
});

section('fluoroscopy point: secondary only, T = 1, CSN pending with exactly the point message', () => {
  // Equipment at (0,0), point at (2,0), d = 2 m. Table 4.3: N = 20 patients/week (average);
  // Table 4.7: K¹sec = 0.46 mGy/patient (leakage + forward/backscatter). K = 20 × 0.46 / 2² = 9.2 / 4 = 2.3 mGy/week.
  const scene = { ...build([equipment('f', 'rf-fluoroscopy')], [spot(2, 0)]), csnTotalWorkload: 160 };
  scene.points = [{ ...scene.points[0], csn_occupancy: 1, csn_occupancy_type: 'full' }];
  const output = ncrp(scene);
  assert.equal(output.status, 'complete');
  assert.deepEqual(output.errors, []);
  near(output.secondary_mGy_per_week, 2.3);
  assert.equal(output.primary_mGy_per_week, 0, 'the primary beam is an explicit zero');
  near(output.total_mGy_per_week, 2.3);
  const detail = output.details[0];
  assert.deepEqual(Object.keys(detail).sort(), ['configurationId', 'errors', 'geometry', 'name', 'patients_per_week', 'primaryApplies',
    'primary_mGy_per_week', 'secondaryDistance_m', 'secondary_mGy_per_week', 'shielded', 'status']);
  assert.deepEqual([detail.configurationId, detail.name, detail.geometry, detail.primaryApplies, detail.primary_mGy_per_week,
    detail.patients_per_week, detail.secondaryDistance_m, detail.status, detail.errors], ['f', 'f', 'point', false, 0, 20, 2, 'complete', []]);
  near(detail.secondary_mGy_per_week, 2.3);

  // Every CSN input of the scene is valid, so the only reason CSN stays pending is the point equipment.
  assert.equal(csn(scene).status, 'incomplete');
  assert.equal(csn(scene).total_mGy_per_week, null);
  assert.deepEqual(csn(scene).errors, [`f: ${CSN_POINT_MESSAGE}`]);
  assert.ok(!csn(scene).errors.some(error => /100 %/.test(error)), 'no percentage-sum error without beams');
  // The unshielded CSN detail is exactly what it was; the shielded part (test-shielding-transmission.mjs) is pending as well.
  const { shielded: csnShielded, ...csnUnshielded } = csn(scene).details[0];
  assert.deepEqual(csnUnshielded, { configurationId: 'f', name: 'f', geometry: 'point', primaryApplies: null,
    primary_mGy_per_week: null, scatter_mGy_per_week: null, leakage_mGy_per_week: null, errors: [CSN_POINT_MESSAGE], status: 'incomplete' });
  assert.equal(csnShielded.status, 'incomplete');
  assert.equal(evaluateShielding(scene).status, 'incomplete', 'the overall status waits for CSN');
  // The CSN percentage and coefficients of point equipment are never read.
  const noisy = withConfiguration(scene, 'f', { usePercent: 'abc', usePercentMode: 'manual', csn: { output_mGy_m2_per_mA_min: 'x' } });
  assert.deepEqual(csn(noisy).errors, [`f: ${CSN_POINT_MESSAGE}`]);
  near(ncrp(noisy).total_mGy_per_week, 2.3);
  // With point equipment only, CSN asks for no workload or occupancy it could never use.
  const bare = { ...scene, csnTotalWorkload: '', points: [{ ...scene.points[0], csn_occupancy: '', csn_occupancy_type: 'unset' }] };
  assert.deepEqual(csn(bare).errors, [`f: ${CSN_POINT_MESSAGE}`]);
  // A drawn beam beside it still needs both, because its own CSN detail is evaluated.
  const mixedBare = { ...bare, configurations: [...bare.configurations, beam('b', 'rad-bucky')] };
  assert.ok(csn(mixedBare).errors.includes('Carga total CSN (mA·min/semana): introduce un número positivo.'));
  assert.ok(csn(mixedBare).errors.includes('Ocupación T CSN del punto: introduce un número positivo, como máximo 1.'));

  // Occupancy T = 0.2 scales this method only: 0.2 × 2.3 = 0.46.
  const occupied = { ...scene, points: [{ ...scene.points[0], ncrp_occupancy: 0.2 }] };
  near(ncrp(occupied).total_mGy_per_week, 0.46);
  // Doubling N doubles the result; N = 0 is an explicit zero, not a missing value.
  near(ncrp(withConfiguration(scene, 'f', { ncrp: editNcrpParameter(scene.configurations[0].ncrp, 'patients_per_week', '40') })).total_mGy_per_week, 4.6);
  const idle = ncrp(withConfiguration(scene, 'f', { ncrp: editNcrpParameter(scene.configurations[0].ncrp, 'patients_per_week', '0') }));
  assert.equal(idle.status, 'complete');
  assert.equal(idle.total_mGy_per_week, 0);
  assert.equal(idle.secondary_mGy_per_week, 0);
  assert.equal(idle.details[0].patients_per_week, 0);
});

section('mammography point at 1.5 m: 80 patients × 0.036 mGy at 1 m from the isocentre', () => {
  // Equipment (isocentre) at (1,1), point at (1.9, 2.2): Δ = (0.9, 1.2), d = 1.5 m (0.81 + 1.44 = 2.25).
  // Table 4.3: N = 80; §5.5 / Table 4.7 note f: K¹sec = 3.6e-2 mGy/patient. K = 80 × 0.036 / 2.25 = 2.88 / 2.25 = 1.28.
  const scene = build([equipment('m', 'mammography', 1, 1)], [spot(1.9, 2.2)]);
  assert.equal(ncrp(scene).status, 'complete');
  near(ncrp(scene).secondary_mGy_per_week, 2.88 / 2.25);
  near(ncrp(scene).secondary_mGy_per_week, 1.28);
  assert.equal(ncrp(scene).primary_mGy_per_week, 0, 'the image receptor stops the primary beam');
  near(ncrp(scene).total_mGy_per_week, 1.28);
  near(ncrp(scene).details[0].secondaryDistance_m, 1.5);
  assert.equal(ncrp(scene).details[0].patients_per_week, 80);

  // NCRP 147 §5.5 worked example (printed pp. 92–93): 150 patients/week, isocentre 2.1 m from the occupied area, T = 1:
  // K = 3.6e-2 × 150 / 2.1² = 5.4 / 4.41 = 1.2244897959...; the report prints 1.2 mGy/week.
  const example = build([equipment('m', 'mammography', 0, 0)], [spot(2.1, 0)]);
  const busy = withConfiguration(example, 'm', { ncrp: editNcrpParameter(example.configurations[0].ncrp, 'patients_per_week', 150) });
  assert.equal(ncrp(busy).status, 'complete', 'N is editable and the secondary stays confirmed');
  near(ncrp(busy).total_mGy_per_week, 5.4 / 4.41);
  near(ncrp(busy).total_mGy_per_week, 1.2244897959183674);
  const printed = 1.2;
  assert.ok(Math.abs(ncrp(busy).total_mGy_per_week - printed) < 0.05, 'matches the 1.2 mGy/week printed by NCRP within its rounding');
  assert.equal(busy.configurations[0].ncrp.patients_mode, 'manual');
  // The generic Table 4.7 row (4.9e-2, referred to the tube and patient) would give 150 × 0.049 / 4.41 = 1.667, far from the worked example.
  assert.ok(Math.abs(150 * 0.049 / 4.41 - printed) > 0.4);
  // The busy-practice N of Table 4.3 (160) scales linearly: 160 × 0.036 / 4.41.
  const busiest = withConfiguration(example, 'm', { ncrp: editNcrpParameter(example.configurations[0].ncrp, 'patients_per_week', '160') });
  near(ncrp(busiest).total_mGy_per_week, 5.76 / 4.41);
});

section('CT with the default NCRP worked example at 3 m', () => {
  // Body: K¹ = 1.2 × 3e-4 cm⁻¹ × 550 mGy·cm × 1.4 = 0.2772 mGy/procedure (NCRP prints 0.28).
  // Head: K¹ = 9e-5 cm⁻¹ × 1,200 mGy·cm × 1.4 = 0.1512 mGy/procedure (NCRP prints 0.15).
  // Week at 3 m: (150 × 0.2772 + 30 × 0.1512) / 3² = (41.58 + 4.536) / 9 = 46.116 / 9 = 5.124 mGy/week.
  const scene = build([equipment('t', 'ct')], [spot(3, 0)]);
  const output = ncrp(scene);
  assert.equal(output.status, 'complete');
  near(output.total_mGy_per_week, 5.124);
  near(output.secondary_mGy_per_week, 5.124);
  assert.equal(output.primary_mGy_per_week, 0);
  // NCRP rounds the per-procedure values first, (150 × 0.28 + 30 × 0.15) / 9 = 5.17, and prints 5.2.
  const printed = 5.2;
  assert.ok(Math.abs(output.total_mGy_per_week - printed) < 0.1, 'within rounding of the published 5.2 mGy/week');
  assert.equal(Math.round((150 * 0.28 + 30 * 0.15) / 9 * 10) / 10, printed);
  const detail = output.details[0];
  assert.deepEqual(Object.keys(detail).sort(), ['configurationId', 'errors', 'geometry', 'groups', 'name', 'primaryApplies',
    'primary_mGy_per_week', 'secondaryDistance_m', 'secondary_mGy_per_week', 'shielded', 'status']);
  assert.deepEqual([detail.geometry, detail.primaryApplies, detail.secondaryDistance_m, detail.status, detail.errors], ['point', false, 3, 'complete', []]);
  assert.deepEqual(detail.groups.map(g => [g.id, g.label, g.procedures_per_week]), [['head', 'Cabeza', 30], ['body', 'Cuerpo', 150]]);
  for (const row of detail.groups) {
    assert.deepEqual(Object.keys(row).sort(), ['id', 'label', 'procedures_per_week', 'secondary_mGy_per_procedure_at_1m', 'secondary_mGy_per_week']);
  }
  const head = groupOf(detail, 'head'), body = groupOf(detail, 'body');
  near(head.secondary_mGy_per_procedure_at_1m, 0.1512);
  near(body.secondary_mGy_per_procedure_at_1m, 0.2772);
  assert.equal(Math.round(head.secondary_mGy_per_procedure_at_1m * 100) / 100, 0.15, 'NCRP prints 0.15 mGy/procedure');
  assert.equal(Math.round(body.secondary_mGy_per_procedure_at_1m * 100) / 100, 0.28, 'NCRP prints 0.28 mGy/procedure');
  near(head.secondary_mGy_per_week, 30 * 0.1512 / 9);
  near(body.secondary_mGy_per_week, 150 * 0.2772 / 9);
  near(head.secondary_mGy_per_week, 0.504);
  near(body.secondary_mGy_per_week, 4.62);
  near(head.secondary_mGy_per_week + body.secondary_mGy_per_week, output.total_mGy_per_week);
  assert.equal(csn(scene).status, 'incomplete');
  assert.ok(csn(scene).errors.some(error => error.endsWith(CSN_POINT_MESSAGE)));

  // T = 0.2 scales every group and the total by 0.2: 5.124 × 0.2 = 1.0248.
  const occupied = { ...scene, points: [{ ...scene.points[0], ncrp_occupancy: 0.2 }] };
  near(ncrp(occupied).total_mGy_per_week, 1.0248);
  near(groupOf(ncrp(occupied).details[0], 'body').secondary_mGy_per_week, 0.924);
  near(groupOf(ncrp(occupied).details[0], 'body').secondary_mGy_per_procedure_at_1m, 0.2772, 'per procedure at 1 m excludes T and distance:');
  // Inverse square: 6 m gives a quarter, 1 m gives 9 times.
  near(ncrp(build([equipment('t', 'ct')], [spot(0, 6)])).total_mGy_per_week, 5.124 / 4);
  near(ncrp(build([equipment('t', 'ct')], [spot(1, 0)])).total_mGy_per_week, 46.116);
  // Without repeats with contrast (fraction 0) the DLP is not scaled:
  // body 1.2 × 3e-4 × 550 = 0.198; head 9e-5 × 1200 = 0.108; (150 × 0.198 + 30 × 0.108) / 9 = (29.7 + 3.24) / 9 = 3.66.
  const plain = withConfiguration(scene, 't', { ncrp: ['head', 'body'].reduce((data, id) => editNcrpCtGroup(data, id, 'contrast_fraction', 0), scene.configurations[0].ncrp) });
  near(ncrp(plain).total_mGy_per_week, 3.66);
});

section('telemando: fluoroscopy tube, vertical and horizontal radiographic tubes share N correctly', () => {
  // R&F room with the table at (1,0): fluoroscopy tube and a radiographic tube aimed at the floor (both point equipment)
  // plus a horizontal radiographic beam from (0,0) towards +x with the patient at (1,0).
  const scene = build([equipment('fluoro', 'rf-fluoroscopy', 1, 0), equipment('vertical', 'rf-radiographic', 1, 0),
    beam('horizontal', 'rf-radiographic')], [spot(4, 0, 'hit'), spot(1, 3, 'off')]);
  // Table 4.3: Rad Tube N = 25 shared by two orientations = 12.5 each; Fluoroscopy Tube N = 20 on its own.
  assert.deepEqual(scene.configurations.map(c => c.ncrp.patients_per_week), [20, 12.5, 12.5]);
  // Point (4,0): d_table = 3 m for both point tubes; the horizontal beam has d_fq = 4, d_pq = 3, so d_sec = 3.
  const fluoroscopy = 20 * 0.46 / 9;        // 9.2 / 9
  const verticalSecondary = 12.5 * 0.04 / 9;  // 0.5 / 9
  const horizontalSecondary = 12.5 * 0.04 / 9;
  const horizontalPrimary = 12.5 * 5.9 / 16;  // Table 4.5 Kp¹ = 5.9, d_fq = 4: 73.75 / 16 = 4.609375
  let output = ncrp(scene);
  assert.equal(output.status, 'complete');
  near(output.primary_mGy_per_week, 4.609375);
  near(output.primary_mGy_per_week, horizontalPrimary);
  near(output.secondary_mGy_per_week, fluoroscopy + verticalSecondary + horizontalSecondary);
  near(output.secondary_mGy_per_week, 10.2 / 9);
  near(output.total_mGy_per_week, 4.609375 + 10.2 / 9);
  assert.equal(detailOf(output, 'vertical').primary_mGy_per_week, 0, 'the vertical tube never reaches the plan');
  assert.equal(detailOf(output, 'vertical').primaryApplies, false);
  assert.equal(detailOf(output, 'horizontal').primaryApplies, true, 'the same point is inside the horizontal beam');
  near(detailOf(output, 'horizontal').primary_mGy_per_week, 4.609375);
  near(detailOf(output, 'horizontal').secondary_mGy_per_week, horizontalSecondary);
  assert.equal(detailOf(output, 'horizontal').geometry, undefined, 'drawn beams keep the original detail shape');
  // Point (1,3): off the horizontal beam (71.6° from its axis, half aperture about 9°), still 3 m from the table
  // and, for the beam, d_fq = √10 > d_pq = 3, so every secondary term uses 3 m.
  output = result(scene, 1).ncrp;
  assert.equal(output.status, 'complete');
  assert.equal(output.primary_mGy_per_week, 0);
  assert.equal(detailOf(output, 'horizontal').primaryApplies, false);
  near(output.total_mGy_per_week, 10.2 / 9);
  // Dropping the horizontal tube returns its share of N to the vertical one: 25 patients.
  const alone = allocateNcrpPatients(removeEntity(scene, 'configuration', 'horizontal'));
  assert.deepEqual(alone.configurations.map(c => c.ncrp.patients_per_week), [20, 25]);
  near(ncrp(alone).total_mGy_per_week, 20 * 0.46 / 9 + 25 * 0.04 / 9);
});

section('radiography tube aimed at the floor (rad-other as point equipment)', () => {
  // Equipment at (0,0): 120 patients × 0.033 mGy = 3.96 mGy at 1 m; /2² = 0.99 and /3² = 0.44. Primary is zero.
  const scene = build([equipment('table', 'rad-other')], [spot(2, 0), spot(0, 3, 'q')]);
  near(result(scene, 0).ncrp.total_mGy_per_week, 0.99);
  near(result(scene, 1).ncrp.secondary_mGy_per_week, 0.44);
  assert.equal(ncrp(scene).primary_mGy_per_week, 0);
  assert.equal(result(scene, 1).ncrp.primary_mGy_per_week, 0);
  // The same profile as a horizontal beam does reach (3,0): 120 × 5.2 / 3² = 624 / 9 = 208 / 3.
  const horizontal = build([beam('wall', 'rad-other')], [spot(3, 0)]);
  near(ncrp(horizontal).primary_mGy_per_week, 208 / 3);
  // A beam and a point of the same profile split the room's N: 60 + 60.
  const both = build([beam('wall', 'rad-other'), equipment('table', 'rad-other', 0, 5)], [spot(3, 0)]);
  assert.deepEqual(both.configurations.map(c => c.ncrp.patients_per_week), [60, 60]);
});

section('profiles that do not fit the configuration geometry are refused', () => {
  const scene = build([beam('b', 'rad-bucky'), equipment('t', 'ct'), equipment('m', 'mammography'), equipment('r', 'rad-other')], [spot(5, 5)]);
  assert.throws(() => applyNcrpPreset(scene, 'b', 'ct'), /Perfil NCRP no disponible para esta geometría\./);
  assert.throws(() => applyNcrpPreset(scene, 'b', 'mammography'), /no disponible para esta geometría/);
  assert.throws(() => applyNcrpPreset(scene, 'b', 'rf-fluoroscopy'), /no disponible para esta geometría/);
  assert.throws(() => applyNcrpPreset(scene, 't', 'rad-bucky'), /no disponible para esta geometría/);
  assert.throws(() => applyNcrpPreset(scene, 'm', 'chest'), /no disponible para esta geometría/);
  assert.throws(() => applyNcrpPreset(scene, 't', 'nope'), /Perfil NCRP desconocido\./);
  assert.throws(() => createNcrpParameters('ct', 'beam'), /no disponible para esta geometría/);
  // Compatible swaps work in both directions and never invent an aperture for point equipment.
  const swapped = applyNcrpPreset(scene, 'r', 'rf-radiographic');
  const table = swapped.configurations.find(c => c.id === 'r');
  assert.equal(table.ncrp.preset_id, 'rf-radiographic');
  assert.deepEqual([table.apertureDeg, table.apertureMode, table.source, table.target, table.patient], [null, 'none', null, null, { x: 0, y: 0 }]);
  assert.equal(Object.hasOwn(table.ncrp, 'primary_mGy_per_patient_at_1m'), false);
  const toBeam = applyNcrpPreset(scene, 'b', 'rad-other');
  near(toBeam.configurations[0].apertureDeg, 2 * Math.atan(Math.sqrt(0.1) / 2) * 180 / Math.PI);
  assert.equal(toBeam.configurations[0].ncrp.primary_mGy_per_patient_at_1m, 5.2);
  // A manual beam aperture still survives a profile change, as before.
  const manual = applyNcrpPreset(withConfiguration(scene, 'b', { apertureMode: 'manual', apertureDeg: '30' }), 'b', 'chest');
  assert.equal(manual.configurations[0].apertureDeg, '30');
  // The room's N is divided among point and beam configurations of the same profile.
  assert.deepEqual(applyNcrpPreset(scene, 'b', 'rad-other').configurations.filter(c => c.ncrp.preset_id === 'rad-other').map(c => c.ncrp.patients_per_week), [60, 60]);
});

section('missing or invalid data stays missing (no filling, no zero)', () => {
  const fluoroscopy = (mutate) => { const scene = build([equipment('f', 'rf-fluoroscopy')], [spot(2, 0)]); mutate(scene.configurations[0], scene); return scene; };
  const edited = (field, value, confirmed = true) => c => { c.ncrp = { ...editNcrpParameter(c.ncrp, field, value), secondary_envelope_confirmed: confirmed }; };
  const invalid = [
    ['blank N', edited('patients_per_week', ''), /Pacientes\/semana/],
    ['blank-with-spaces N', edited('patients_per_week', '  '), /Pacientes\/semana/],
    ['boolean N', edited('patients_per_week', true), /Pacientes\/semana/],
    ['null N', edited('patients_per_week', null), /Pacientes\/semana/],
    ['negative N', edited('patients_per_week', -1), /Pacientes\/semana/],
    ['Infinity N', edited('patients_per_week', 'Infinity'), /Pacientes\/semana/],
    ['blank K¹sec', edited('secondary_mGy_per_patient_at_1m', ''), /K¹ secundaria/],
    ['zero K¹sec', edited('secondary_mGy_per_patient_at_1m', 0), /K¹ secundaria/],
    ['boolean K¹sec', edited('secondary_mGy_per_patient_at_1m', true), /K¹ secundaria/],
    ['unconfirmed envelope', edited('patients_per_week', 20, false), /Confirma que/],
    ['blank profile', edited('profile', ''), /Perfil NCRP/],
    ['blank provenance', edited('provenance', '  '), /Procedencia NCRP/],
    ['missing ncrp data', c => { delete c.ncrp; }, /Pacientes\/semana/],
    ['missing equipment position', c => { c.patient = null; }, /Posición del equipo o isocentro/],
    ['empty equipment position', c => { c.patient = {}; }, /Posición del equipo o isocentro X/],
    ['blank coordinate', c => { c.patient = { x: '', y: 0 }; }, /Posición del equipo o isocentro X/],
    ['non-finite coordinate', c => { c.patient = { x: 0, y: NaN }; }, /Posición del equipo o isocentro Y/],
    ['uncalibrated scene', (c, scene) => { scene.calibrated = false; }, /Calibra el plano/],
  ];
  for (const [name, mutate, message] of invalid) {
    const output = ncrp(fluoroscopy(mutate));
    incomplete(output);
    assert.ok(output.errors.some(error => message.test(error)), `${name}: ${output.errors.join(' | ')}`);
    assert.equal(output.details[0].secondary_mGy_per_week, null, `${name} reports no secondary`);
  }
  // The calculation point on the equipment position is singular.
  const singular = ncrp(build([equipment('f', 'rf-fluoroscopy', 2, 0)], [spot(2, 0)]));
  incomplete(singular);
  assert.ok(singular.errors.some(error => /Distancia equipo-punto/.test(error)));
  // No calculation point or an unreadable one never gives a number.
  assert.equal(evaluateShielding(build([equipment('f', 'rf-fluoroscopy')], [])).points.length, 0);
  incomplete(ncrp(build([equipment('f', 'rf-fluoroscopy')], [{ ...spot(2, 0), x: '' }])));
  incomplete(ncrp(build([equipment('f', 'rf-fluoroscopy')], [{ ...spot(2, 0), ncrp_occupancy: '' }])));

  // CT: each input of each group must be a finite valid number, even when that group has no procedures.
  const ct = (mutate) => { const scene = build([equipment('t', 'ct')], [spot(3, 0)]); mutate(scene.configurations[0]); return scene; };
  const group = (id, field, value, confirmed = true) => c => { c.ncrp = { ...editNcrpCtGroup(c.ncrp, id, field, value), secondary_envelope_confirmed: confirmed }; };
  const invalidCt = [
    ['blank body DLP', group('body', 'dlp_mGy_cm', ''), /Cuerpo: DLP por procedimiento/],
    ['blank head DLP', group('head', 'dlp_mGy_cm', ' '), /Cabeza: DLP por procedimiento/],
    ['zero DLP', group('body', 'dlp_mGy_cm', 0), /Cuerpo: DLP por procedimiento/],
    ['boolean DLP', group('body', 'dlp_mGy_cm', true), /Cuerpo: DLP por procedimiento/],
    ['blank body κ', group('body', 'kappa_per_cm', ''), /Cuerpo: κ/],
    ['blank head κ', group('head', 'kappa_per_cm', ''), /Cabeza: κ/],
    ['negative κ', group('head', 'kappa_per_cm', -9e-5), /Cabeza: κ/],
    ['blank scatter factor', group('body', 'scatter_factor', ''), /Cuerpo: factor de dispersión/],
    ['zero scatter factor', group('head', 'scatter_factor', 0), /Cabeza: factor de dispersión/],
    ['blank contrast fraction', group('body', 'contrast_fraction', ''), /Cuerpo: fracción repetida con contraste/],
    ['contrast fraction 1.5', group('body', 'contrast_fraction', 1.5), /Cuerpo: fracción repetida con contraste/],
    ['contrast fraction -0.1', group('head', 'contrast_fraction', -0.1), /Cabeza: fracción repetida con contraste/],
    ['boolean contrast fraction', group('head', 'contrast_fraction', true), /Cabeza: fracción repetida con contraste/],
    ['blank procedures', group('body', 'procedures_per_week', ''), /Cuerpo: procedimientos\/semana/],
    ['boolean procedures', group('head', 'procedures_per_week', true), /Cabeza: procedimientos\/semana/],
    ['negative procedures', group('head', 'procedures_per_week', -2), /Cabeza: procedimientos\/semana/],
    ['empty ct_groups', c => { c.ncrp = { ...c.ncrp, ct_groups: [] }; }, /TC: faltan los grupos de exploraciones\./],
    ['missing ct_groups', c => { const { ct_groups, ...rest } = c.ncrp; c.ncrp = rest; }, /TC: faltan los grupos de exploraciones\./],
    ['ct_groups not an array', c => { c.ncrp = { ...c.ncrp, ct_groups: 'head' }; }, /TC: faltan los grupos de exploraciones\./],
    ['unconfirmed envelope', c => { c.ncrp = { ...c.ncrp, secondary_envelope_confirmed: false }; }, /Confirma que κ y el factor de dispersión/],
    ['blank profile', c => { c.ncrp = { ...c.ncrp, profile: '' }; }, /Perfil NCRP/],
    ['blank provenance', c => { c.ncrp = { ...c.ncrp, provenance: '' }; }, /Procedencia NCRP/],
    ['missing isocentre', c => { c.patient = null; }, /Posición del equipo o isocentro/],
  ];
  for (const [name, mutate, message] of invalidCt) {
    const output = ncrp(ct(mutate));
    incomplete(output);
    assert.ok(output.errors.some(error => message.test(error)), `${name}: ${output.errors.join(' | ')}`);
    assert.equal(output.details[0].groups, null, `${name} reports no group breakdown`);
  }
  // A group with zero procedures still needs valid numbers: a blank DLP must not hide behind N = 0,
  // neither next to a busy group nor when every group is idle (that would be a zero built on a blank).
  const hiddenBlank = ct(c => { c.ncrp = editNcrpCtGroup(editNcrpCtGroup(c.ncrp, 'head', 'procedures_per_week', 0), 'head', 'dlp_mGy_cm', ''); });
  incomplete(ncrp(hiddenBlank));
  assert.ok(ncrp(hiddenBlank).errors.some(error => /Cabeza: DLP por procedimiento/.test(error)));
  const idleBlank = ct(c => {
    c.ncrp = ['head', 'body'].reduce((data, id) => editNcrpCtGroup(data, id, 'procedures_per_week', 0), c.ncrp);
    c.ncrp = editNcrpCtGroup(c.ncrp, 'body', 'kappa_per_cm', '');
    c.ncrp = { ...c.ncrp, secondary_envelope_confirmed: true };
  });
  incomplete(ncrp(idleBlank));
  assert.ok(ncrp(idleBlank).errors.some(error => /Cuerpo: κ/.test(error)));
  assert.notEqual(ncrp(idleBlank).details[0].secondary_mGy_per_week, 0, 'an idle workload with a blank coefficient is not an explicit zero');
  // The isocentre on the calculation point is singular for CT as well.
  const singularCt = ncrp(build([equipment('t', 'ct', 3, 0)], [spot(3, 0)]));
  incomplete(singularCt);
  assert.ok(singularCt.errors.some(error => /Distancia equipo-punto/.test(error)));
});

section('ctGroupSecondaryPerProcedure: live value with the evaluator rules', () => {
  const [head, body] = createNcrpParameters('ct', 'point').ct_groups;
  near(ctGroupSecondaryPerProcedure(head), 9e-5 * 1200 * 1.4);
  near(ctGroupSecondaryPerProcedure(body), 1.2 * 3e-4 * 550 * 1.4);
  near(ctGroupSecondaryPerProcedure(body), 0.2772);
  near(ctGroupSecondaryPerProcedure({ ...body, contrast_fraction: 0 }), 0.198);
  near(ctGroupSecondaryPerProcedure({ ...body, contrast_fraction: '1', dlp_mGy_cm: '500' }), 1.2 * 3e-4 * 500 * 2);
  // Strings typed in the form count; procedures_per_week is not part of the per-procedure value.
  near(ctGroupSecondaryPerProcedure({ ...head, procedures_per_week: '', kappa_per_cm: '9e-5' }), 0.1512);
  for (const [field, value] of [['dlp_mGy_cm', ''], ['dlp_mGy_cm', '  '], ['dlp_mGy_cm', true], ['dlp_mGy_cm', null], ['dlp_mGy_cm', undefined],
    ['dlp_mGy_cm', 0], ['dlp_mGy_cm', -1], ['dlp_mGy_cm', 'abc'], ['dlp_mGy_cm', Infinity], ['dlp_mGy_cm', NaN],
    ['kappa_per_cm', ''], ['kappa_per_cm', 0], ['kappa_per_cm', false], ['scatter_factor', ''], ['scatter_factor', 0], ['scatter_factor', -1.2],
    ['contrast_fraction', ''], ['contrast_fraction', 1.5], ['contrast_fraction', -0.1], ['contrast_fraction', true]]) {
    assert.equal(ctGroupSecondaryPerProcedure({ ...body, [field]: value }), null, `${field} = ${String(value)}`);
  }
  // Overflow and underflow never become a number or a zero.
  assert.equal(ctGroupSecondaryPerProcedure({ ...body, dlp_mGy_cm: 1e308, scatter_factor: 1e10 }), null);
  assert.equal(ctGroupSecondaryPerProcedure({ ...body, kappa_per_cm: 5e-324, dlp_mGy_cm: 1e-10, scatter_factor: 1 }), null);
  assert.equal(ctGroupSecondaryPerProcedure(undefined), null);
  assert.equal(ctGroupSecondaryPerProcedure(null), null);
  assert.equal(ctGroupSecondaryPerProcedure({}), null);
  // The live display and the evaluator agree on the value they would show.
  const scene = build([equipment('t', 'ct')], [spot(1, 0)]);
  const bodyDetail = groupOf(ncrp(scene).details[0], 'body');
  assert.equal(bodyDetail.secondary_mGy_per_procedure_at_1m, ctGroupSecondaryPerProcedure(body));
});

section('CT edits: manual workload, coefficient flags and applicability confirmation', () => {
  const data = createNcrpParameters('ct', 'point');
  const snapshot = JSON.stringify(data);
  const flags = next => [next.patients_mode, next.coefficients_modified, next.secondary_envelope_confirmed];
  assert.deepEqual(flags(data), ['automatic', false, true]);
  let next = editNcrpCtGroup(data, 'body', 'procedures_per_week', '120');
  assert.deepEqual(flags(next), ['manual', false, true]);
  assert.equal(next.ct_groups[1].procedures_per_week, '120');
  assert.equal(JSON.stringify(data), snapshot, 'the input data is never mutated');
  assert.notEqual(next.ct_groups, data.ct_groups, 'the group array is copied');
  assert.equal(next.ct_groups[0], data.ct_groups[0], 'untouched groups keep their identity');
  assert.deepEqual(flags(editNcrpCtGroup(data, 'head', 'dlp_mGy_cm', '1300')), ['automatic', true, true]);
  assert.deepEqual(flags(editNcrpCtGroup(data, 'head', 'contrast_fraction', '0.2')), ['automatic', true, true]);
  assert.deepEqual(flags(editNcrpCtGroup(data, 'body', 'kappa_per_cm', '4e-4')), ['automatic', true, false]);
  assert.deepEqual(flags(editNcrpCtGroup(data, 'body', 'scatter_factor', '1.3')), ['automatic', true, false]);
  assert.deepEqual(flags(editNcrpCtGroup(data, 'body', 'label', 'Tórax')), ['automatic', false, true]);
  assert.equal(editNcrpCtGroup(data, 'neck', 'dlp_mGy_cm', '500'), data, 'an unknown group leaves the data untouched');
  assert.deepEqual(editNcrpCtGroup(undefined, 'body', 'dlp_mGy_cm', '500'), {});
  assert.equal(editNcrpCtGroup({ preset_id: 'ct' }, 'body', 'dlp_mGy_cm', '500').dlp_mGy_cm, undefined);

  // A manual workload survives re-allocation, including when another CT unit is drawn.
  let scene = build([equipment('t1', 'ct')], [spot(3, 0)]);
  scene = withConfiguration(scene, 't1', { ncrp: editNcrpCtGroup(scene.configurations[0].ncrp, 'body', 'procedures_per_week', '120') });
  const added = allocateNcrpPatients({ ...scene, configurations: [...scene.configurations, equipment('t2', 'ct', 0, 9)] });
  assert.deepEqual(added.configurations[0].ncrp.ct_groups.map(g => g.procedures_per_week), [30, '120'], 'manual data is kept verbatim');
  assert.deepEqual(added.configurations[1].ncrp.ct_groups.map(g => g.procedures_per_week), [15, 75], 'the new unit takes its share');
  assert.equal(added.configurations[0], scene.configurations[0], 'a manual configuration keeps its identity');
  // (120 × 0.2772 + 30 × 0.1512) / 9 = (33.264 + 4.536) / 9 = 4.2
  near(ncrp(scene).total_mGy_per_week, 37.8 / 9);

  // κ edit: incomplete until the applicability is confirmed again.
  // Body K¹ = 1.2 × 4e-4 × 550 × 1.4 = 0.3696; week = (150 × 0.3696 + 30 × 0.1512) / 9 = 59.976 / 9 = 6.664.
  scene = build([equipment('t1', 'ct')], [spot(3, 0)]);
  scene = withConfiguration(scene, 't1', { ncrp: editNcrpCtGroup(scene.configurations[0].ncrp, 'body', 'kappa_per_cm', '4e-4') });
  incomplete(ncrp(scene));
  assert.ok(ncrp(scene).errors.some(error => /Confirma que κ y el factor de dispersión/.test(error)));
  scene = withConfiguration(scene, 't1', { ncrp: { ...scene.configurations[0].ncrp, secondary_envelope_confirmed: true } });
  assert.equal(ncrp(scene).status, 'complete');
  near(ncrp(scene).total_mGy_per_week, 6.664);
  near(groupOf(ncrp(scene).details[0], 'body').secondary_mGy_per_procedure_at_1m, 0.3696);
  // A DLP edit does not need confirmation: body DLP 600 → K¹ = 1.2 × 3e-4 × 600 × 1.4 = 0.3024; (45.36 + 4.536) / 9 = 5.544.
  scene = build([equipment('t1', 'ct')], [spot(3, 0)]);
  scene = withConfiguration(scene, 't1', { ncrp: editNcrpCtGroup(scene.configurations[0].ncrp, 'body', 'dlp_mGy_cm', '600') });
  near(ncrp(scene).total_mGy_per_week, 49.896 / 9);
  near(ncrp(scene).total_mGy_per_week, 5.544);
  assert.equal(scene.configurations[0].ncrp.coefficients_modified, true);

  // Two CT units with automatic data split every group: 15 head + 75 body each, same total as one unit.
  scene = build([equipment('t1', 'ct', 0, 0), equipment('t2', 'ct', 0, 0)], [spot(3, 0)]);
  for (const c of scene.configurations) assert.deepEqual(c.ncrp.ct_groups.map(g => g.procedures_per_week), [15, 75]);
  near(ncrp(scene).total_mGy_per_week, 5.124);
  near(detailOf(ncrp(scene), 't1').secondary_mGy_per_week, 5.124 / 2);
  // Removing a unit gives the whole workload back to the remaining one.
  const back = allocateNcrpPatients(removeEntity(scene, 'configuration', 't2'));
  assert.deepEqual(back.configurations[0].ncrp.ct_groups.map(g => g.procedures_per_week), [30, 150]);
  near(ncrp(back).total_mGy_per_week, 5.124);
  // Allocation is idempotent and keeps identities.
  const again = allocateNcrpPatients(scene);
  scene.configurations.forEach((c, i) => assert.equal(again.configurations[i], c));

  // All procedures at zero: an explicit zero with the per-procedure values still reported.
  scene = build([equipment('t1', 'ct')], [spot(3, 0)]);
  const zero = ['head', 'body'].reduce((value, id) => editNcrpCtGroup(value, id, 'procedures_per_week', '0'), scene.configurations[0].ncrp);
  scene = withConfiguration(scene, 't1', { ncrp: zero });
  assert.equal(ncrp(scene).status, 'complete');
  assert.equal(ncrp(scene).total_mGy_per_week, 0);
  assert.equal(ncrp(scene).details[0].secondary_mGy_per_week, 0);
  assert.equal(ncrp(scene).details[0].primary_mGy_per_week, 0);
  assert.deepEqual(ncrp(scene).details[0].groups.map(g => [g.id, g.procedures_per_week, g.secondary_mGy_per_week]), [['head', 0, 0], ['body', 0, 0]]);
  near(groupOf(ncrp(scene).details[0], 'body').secondary_mGy_per_procedure_at_1m, 0.2772);
  // Like every zero workload, it does not look at the geometry.
  const zeroAtIsocentre = withConfiguration(scene, 't1', { patient: { x: 3, y: 0 } });
  assert.equal(ncrp(zeroAtIsocentre).total_mGy_per_week, 0);
  // One idle group leaves the other one: head idle → body only, 150 × 0.2772 / 9 = 4.62.
  scene = build([equipment('t1', 'ct')], [spot(3, 0)]);
  scene = withConfiguration(scene, 't1', { ncrp: editNcrpCtGroup(scene.configurations[0].ncrp, 'head', 'procedures_per_week', '0') });
  near(ncrp(scene).total_mGy_per_week, 4.62);
  assert.equal(groupOf(ncrp(scene).details[0], 'head').secondary_mGy_per_week, 0);
  near(groupOf(ncrp(scene).details[0], 'body').secondary_mGy_per_week, 4.62);
  // Workload entered as text counts like a number.
  scene = withConfiguration(scene, 't1', { ncrp: editNcrpCtGroup(scene.configurations[0].ncrp, 'head', 'procedures_per_week', ' 30 ') });
  near(ncrp(scene).total_mGy_per_week, 5.124);
});

section('CSN: only drawn beams share the workload; point equipment keeps empty CSN data', () => {
  const mixed = build([beam('a', 'rad-bucky'), beam('b', 'rad-bucky'), equipment('f', 'rf-fluoroscopy', 0, 5)], [spot(3, 0)]);
  const loaded = applyCsnPreset(mixed, 'radiography-100');
  assert.deepEqual(loaded.configurations.map(c => c.usePercent), [50, 50, '']);
  const unit = loaded.configurations[2];
  assert.deepEqual(unit.csn, {});
  assert.equal(unit.usePercent, '');
  assert.equal(unit.usePercentMode, 'not_applicable');
  assert.deepEqual(unit, mixed.configurations[2], 'applying a CSN profile does not touch point equipment');
  assert.equal(loaded.configurations[0].csn.preset_id, 'radiography-100');
  assert.equal(loaded.csnTotalWorkload, 160);
  // More point equipment never changes the beam shares; fewer beams do.
  const more = allocateCsnWorkload({ ...loaded, configurations: [...loaded.configurations, equipment('t', 'ct', 9, 9)] });
  assert.deepEqual(more.configurations.map(c => c.usePercent), [50, 50, '', '']);
  assert.deepEqual(allocateCsnWorkload(removeEntity(loaded, 'configuration', 'b')).configurations.map(c => c.usePercent), [100, '']);
  // Even a point carrying a stale 'automatic' mode (it is not one the editor creates) is neither counted nor given a share.
  const stale = allocateCsnWorkload({ ...loaded, configurations: loaded.configurations.map(c => c.id === 'f' ? { ...c, usePercentMode: 'automatic' } : c) });
  assert.deepEqual(stale.configurations.map(c => c.usePercent), [50, 50, '']);
  // Without any beam there is nothing to allocate and the scene comes back untouched.
  const pointsOnly = { ...applyCsnPreset(build([equipment('f', 'rf-fluoroscopy')], [spot(2, 0)]), 'radiography-125') };
  assert.deepEqual(pointsOnly.configurations[0].csn, {});
  assert.equal(pointsOnly.configurations[0].usePercent, '');
  // Manual percentages survive as before; the point's own percentage is never normalised.
  const manual = allocateCsnWorkload({ ...loaded, configurations: loaded.configurations.map(c => c.id === 'a' ? { ...c, usePercent: 70, usePercentMode: 'manual' } : c) });
  assert.deepEqual(manual.configurations.map(c => c.usePercent), [70, 50, '']);

  // The beams of the mixed scene give the same CSN numbers as a beam-only scene; the point only keeps the total pending.
  // d_fq = 3, d_fp = 1, d_pq = 2; W = 160 mA·min/week, G = 10 mGy·m²/(mA·min), 50 % each, T = 1:
  // primary 160 × 0.5 × 10 / 9 = 800 / 9 per beam; scatter 0.4 per beam; leakage (1 / 300) × 80 / 9 = 80 / 2700 per beam.
  const output = csn(loaded);
  assert.equal(output.status, 'incomplete');
  assert.equal(output.total_mGy_per_week, null);
  assert.deepEqual(output.errors, [`f: ${CSN_POINT_MESSAGE}`]);
  for (const id of ['a', 'b']) {
    const detail = detailOf(output, id);
    assert.equal(detail.status, 'complete');
    near(detail.primary_mGy_per_week, 800 / 9);
    near(detail.scatter_mGy_per_week, 0.4);
    near(detail.leakage_mGy_per_week, 80 / 2700);
  }
  assert.equal(detailOf(output, 'f').status, 'incomplete');
  const beamsOnly = applyCsnPreset(removeEntity(mixed, 'configuration', 'f'), 'radiography-100');
  assert.equal(csn(beamsOnly).status, 'complete');
  near(csn(beamsOnly).primary_mGy_per_week, 1600 / 9);
  near(csn(beamsOnly).scatter_mGy_per_week, 0.8);
  near(csn(beamsOnly).leakage_mGy_per_week, 160 / 2700);

  // The 100 % rule counts beams only: 60 + 30 is rejected with or without a point, 60 + 40 is accepted.
  const percent = (a, b) => ({ ...loaded, configurations: loaded.configurations.map(c => c.id === 'a' ? { ...c, usePercent: a } : c.id === 'b' ? { ...c, usePercent: b } : c) });
  assert.ok(csn(percent(60, 30)).errors.includes('Los porcentajes de carga CSN deben sumar 100 %.'));
  assert.ok(!csn(percent(60, 40)).errors.some(error => /sumar 100/.test(error)));
  // A point carrying a stray percentage is ignored, and so is its absence.
  assert.ok(!csn(withConfiguration(percent(60, 40), 'f', { usePercent: 25 })).errors.some(error => /sumar 100|% de carga CSN/.test(error)));
  // No beams at all: the sum check is skipped (an empty scene only asks for a configuration).
  assert.ok(!csn(build([equipment('f', 'rf-fluoroscopy')], [spot(2, 0)])).errors.some(error => /sumar 100/.test(error)));
  const empty = evaluateShielding({ ...emptyScene(), points: [spot(2, 0)] }).points[0].csn;
  assert.ok(!empty.errors.some(error => /sumar 100/.test(error)));
  assert.ok(empty.errors.includes('Añade al menos una configuración de trabajo.'));
});

section('point configurations ignore every beam-only field', () => {
  const clean = build([equipment('f', 'rf-fluoroscopy')], [spot(2, 0)]);
  const expected = ncrp(clean).total_mGy_per_week;
  for (const noise of [
    { source: { x: NaN, y: 'a' }, target: { x: Infinity, y: 0 }, apertureDeg: 'wide' },
    { source: { x: 2, y: 0 }, target: { x: 2, y: 0 }, apertureDeg: -3 },
    { apertureDeg: 400, apertureMode: 'manual', patientFollowsTarget: true },
  ]) near(ncrp(withConfiguration(clean, 'f', noise)).total_mGy_per_week, expected);
  // A primary coefficient left in the data is never read either.
  const stray = withConfiguration(clean, 'f', { ncrp: { ...clean.configurations[0].ncrp, primary_mGy_per_patient_at_1m: 'x' } });
  near(ncrp(stray).total_mGy_per_week, expected);
  assert.equal(ncrp(stray).primary_mGy_per_week, 0);
});

section('numeric hygiene: overflow and underflow never become a false zero', () => {
  // Every case isolates its numeric cause: the applicability is re-confirmed after κ / scatter-factor edits,
  // and the error text must name the range problem, so none of them can pass for another reason.
  const range = 'el cálculo queda fuera del rango numérico representable';
  const rejected = (output, message) => {
    incomplete(output);
    assert.ok(output.errors.some(error => error.includes(message)), `${message} in: ${output.errors.join(' | ')}`);
  };
  const ct = patch => {
    const scene = build([equipment('t', 'ct')], [spot(3, 0)]);
    return withConfiguration(scene, 't', { ncrp: { ...patch(scene.configurations[0].ncrp), secondary_envelope_confirmed: true } });
  };
  // Per-procedure overflow: 1e10 × 3e-4 × 1e308 × 1.4 is not representable.
  rejected(ncrp(ct(d => editNcrpCtGroup(editNcrpCtGroup(d, 'body', 'dlp_mGy_cm', '1e308'), 'body', 'scatter_factor', '1e10'))),
    `Cuerpo: K¹ secundaria por procedimiento: ${range}`);
  // Per-procedure underflow: 1 × 5e-324 × 1e-10 × 1.4 rounds to zero.
  rejected(ncrp(ct(d => editNcrpCtGroup(editNcrpCtGroup(d, 'head', 'kappa_per_cm', '5e-324'), 'head', 'dlp_mGy_cm', '1e-10'))),
    `Cabeza: K¹ secundaria por procedimiento: ${range}`);
  // Weekly underflow of a group that does have procedures: N = 5e-324 × K¹ = 0.2772 is 1.4e-324, which rounds to zero.
  rejected(ncrp(ct(d => editNcrpCtGroup(d, 'body', 'procedures_per_week', '5e-324'))), `Cuerpo: secundaria semanal: ${range}`);
  // Weekly overflow: N = 1e308 × K¹ = 1.2 × 3e-4 × 1e10 × 1.4 = 5.04e6.
  rejected(ncrp(ct(d => editNcrpCtGroup(editNcrpCtGroup(d, 'body', 'procedures_per_week', '1e308'), 'body', 'dlp_mGy_cm', '1e10'))),
    `Secundaria NCRP (TC): ${range}`);
  // Distances: d² overflows at 1e200 and underflows at 1e-200, for CT and for per-patient equipment alike.
  for (const x of [1e200, 1e-200]) {
    rejected(ncrp(build([equipment('t', 'ct')], [spot(x, 0)])), `Distancia equipo-punto al cuadrado: ${range}`);
    rejected(ncrp(build([equipment('f', 'rf-fluoroscopy')], [spot(x, 0)])), `Distancia equipo-punto al cuadrado: ${range}`);
  }
  // Per-patient equipment: 1e308 × 20 overflows; 5e-324 × 0.46 and 5e-324 × 1 / 4 round to zero. None is accepted as a result.
  const fluoroscopy = fields => {
    const scene = build([equipment('f', 'rf-fluoroscopy')], [spot(2, 0)]);
    return withConfiguration(scene, 'f', { ncrp: { ...scene.configurations[0].ncrp, ...fields } });
  };
  rejected(ncrp(fluoroscopy({ secondary_mGy_per_patient_at_1m: '1e308' })), `Secundaria NCRP: ${range}`);
  rejected(ncrp(fluoroscopy({ patients_per_week: '5e-324' })), `Secundaria NCRP: ${range}`);
  rejected(ncrp(fluoroscopy({ secondary_mGy_per_patient_at_1m: '5e-324', patients_per_week: '1' })), `Secundaria NCRP: ${range}`);
});

section('rotating and translating a mixed scene preserves every NCRP result', () => {
  const scene = build([equipment('f', 'rf-fluoroscopy', 1, 0), equipment('t', 'ct', 6, 2), equipment('v', 'rf-radiographic', 1, 0),
    beam('h', 'rf-radiographic')], [spot(4, 0, 'p1'), spot(1, 3, 'p2')]);
  const transform = p => p && ({ ...p, x: 7 - p.y, y: -4 + p.x });
  const moved = { ...scene, points: scene.points.map(transform),
    configurations: scene.configurations.map(c => ({ ...c, source: transform(c.source), target: transform(c.target), patient: transform(c.patient) })) };
  for (const index of [0, 1]) {
    near(result(moved, index).ncrp.total_mGy_per_week, result(scene, index).ncrp.total_mGy_per_week);
    near(result(moved, index).ncrp.primary_mGy_per_week, result(scene, index).ncrp.primary_mGy_per_week);
  }
  assert.equal(result(scene, 0).ncrp.status, 'complete');
});

section('beam behaviour is unchanged when point equipment is present', () => {
  // Existing oracle: rad-bucky, N = 120, primary 120 × 2.3 / 3² = 92 / 3, secondary 120 × 0.0073 / 2² = 0.219 at (3,0).
  const beamOnly = build([beam('a')], [spot(3, 0)]);
  near(ncrp(beamOnly).primary_mGy_per_week, 92 / 3);
  near(ncrp(beamOnly).secondary_mGy_per_week, 0.219);
  // Fluoroscopy at (3,2): d = 2, adds 20 × 0.46 / 4 = 2.3 mGy/week of secondary and no primary.
  const mixed = build([beam('a'), equipment('f', 'rf-fluoroscopy', 3, 2)], [spot(3, 0)]);
  assert.deepEqual(ncrp(mixed).details[0], ncrp(beamOnly).details[0], 'the beam detail is identical, field by field');
  assert.equal(Object.hasOwn(ncrp(mixed).details[0], 'geometry'), false);
  near(ncrp(mixed).primary_mGy_per_week, 92 / 3);
  near(ncrp(mixed).secondary_mGy_per_week, 0.219 + 2.3);
  near(ncrp(mixed).total_mGy_per_week, 92 / 3 + 0.219 + 2.3);
  // Same with a CSN profile: the beam's CSN detail is the beam-only one; only the total stays pending.
  const csnBeamOnly = applyCsnPreset(beamOnly, 'radiography-100');
  const csnMixed = applyCsnPreset(mixed, 'radiography-100');
  assert.deepEqual(csn(csnMixed).details[0], csn(csnBeamOnly).details[0]);
  assert.equal(csn(csnBeamOnly).status, 'complete');
  assert.equal(csn(csnMixed).status, 'incomplete');
  // A scene with no point equipment evaluates exactly as before: same limits and scope.
  const output = evaluateShielding(beamOnly);
  assert.equal(output.scope, 'planar_unshielded');
  assert.equal(output.unit, 'mGy/semana');
  assert.ok(output.limitations.slice(0, 5).every(text => typeof text === 'string'));
  assert.match(output.limitations[0], /sin blindaje/);
  assert.match(output.limitations[2], /CSN: distribución direccional declarada/);
  assert.match(output.limitations[5], /Equipos sin haz en planta \(TC, mamografía, escopia o tubo con haz vertical\): solo se evalúa la radiación secundaria/);
  assert.match(output.limitations[5], /interceptada por el receptor de imagen o el gantry o dirigida al suelo/);
  assert.match(output.limitations[6], /TC \(NCRP 147 §5\.6\.1, método DLP\): kerma secundario isótropo a 1 m del isocentro/);
  assert.match(output.limitations[6], /autoprotección del gantry/);
  assert.match(output.limitations[6], /mapas de isodosis del fabricante/);
  // The eighth line states the rule for doors and windows (test-shielding-transmission.mjs).
  assert.match(output.limitations[7], /^Puertas y ventanas: /);
  assert.equal(output.limitations.length, 8);
});

section('scaling, undo/redo and immutability with point equipment', () => {
  const scene = build([equipment('f', 'rf-fluoroscopy', 1, 2), beam('a')], [spot(5, 6)]);
  const doubled = scaleScene(scene, 2);
  assert.deepEqual(doubled.configurations[0].patient, { x: 2, y: 4 });
  assert.equal(doubled.configurations[0].source, null);
  assert.equal(doubled.configurations[0].target, null);
  assert.equal(doubled.configurations[0].apertureDeg, null);
  assert.equal(doubled.configurations[0].geometry, 'point');
  assert.deepEqual(doubled.configurations[1].source, { x: 0, y: 0 });
  assert.deepEqual(doubled.configurations[1].target, { x: 2, y: 0 });
  assert.deepEqual(doubled.points[0].x, 10);
  // Twice the distances, a quarter of the secondary kerma of the point equipment alone.
  const alone = build([equipment('f', 'rf-fluoroscopy', 1, 2)], [spot(5, 6)]);
  near(ncrp(scaleScene(alone, 2)).total_mGy_per_week, ncrp(alone).total_mGy_per_week / 4);
  // d = |(1,2) − (5,6)| = √32; K = 20 × 0.46 / 32 = 0.2875.
  near(ncrp(alone).total_mGy_per_week, 9.2 / 32);

  // Profile change as an undoable step: the position and the point nature survive both directions.
  const station = build([equipment('f', 'rf-fluoroscopy', 1, 2)], [spot(5, 6)]);
  const swapped = applyNcrpPreset(station, 'f', 'mammography');
  assert.equal(swapped.configurations[0].ncrp.preset_id, 'mammography');
  assert.equal(swapped.configurations[0].ncrp.patients_per_week, 80, 'the new profile restores its automatic allocation');
  assert.deepEqual(swapped.configurations[0].patient, { x: 1, y: 2 });
  assert.equal(swapped.configurations[0].geometry, 'point');
  assert.equal(swapped.configurations[0].apertureMode, 'none');
  assert.equal(swapped.configurations[0].apertureDeg, null);
  let history = commitScene(newHistory(station), swapped);
  assert.equal(history.past.length, 1);
  assert.equal(undoScene(history).present.configurations[0].ncrp.preset_id, 'rf-fluoroscopy');
  assert.equal(redoScene(undoScene(history)).present.configurations[0].ncrp.preset_id, 'mammography');
  assert.equal(redoScene(undoScene(history)).present.configurations[0].ncrp.patients_per_week, 80);
  const toCt = applyNcrpPreset(swapped, 'f', 'ct');
  history = commitScene(history, toCt);
  assert.deepEqual(toCt.configurations[0].ncrp.ct_groups.map(g => g.procedures_per_week), [30, 150]);
  assert.equal(undoScene(undoScene(history)).present.configurations[0].ncrp.preset_id, 'rf-fluoroscopy');
  assert.equal(history.present.configurations[0].ncrp.preset_id, 'ct');
  // Restoring the same profile resets the data, as for drawn beams.
  const edited = withConfiguration(station, 'f', { ncrp: editNcrpParameter(station.configurations[0].ncrp, 'patients_per_week', '5') });
  assert.equal(applyNcrpPreset(edited, 'f', 'rf-fluoroscopy').configurations[0].ncrp.patients_per_week, 20);

  // Nothing in the module mutates its input: run every helper over a deep-frozen scene.
  const frozen = deepFreeze(JSON.parse(JSON.stringify(build([equipment('t', 'ct'), equipment('m', 'mammography', 3, 0), beam('a', 'rad-bucky'),
    beam('b', 'rad-other')], [spot(5, 4)]))));
  const before = JSON.stringify(frozen);
  allocateNcrpPatients(frozen);
  applyNcrpPreset(frozen, 'm', 'rf-fluoroscopy');
  applyNcrpPreset(frozen, 'a', 'chest');
  applyNcrpPreset(frozen, 't', 'ct');
  applyCsnPreset(frozen, 'radiography-125');
  allocateCsnWorkload({ ...frozen, csnPresetId: 'radiography-100' });
  scaleScene(frozen, 2);
  evaluateShielding(frozen);
  editNcrpCtGroup(frozen.configurations[0].ncrp, 'body', 'dlp_mGy_cm', '600');
  editNcrpCtGroup(frozen.configurations[0].ncrp, 'neck', 'dlp_mGy_cm', '600');
  editNcrpParameter(frozen.configurations[1].ncrp, 'patients_per_week', '10');
  ctGroupSecondaryPerProcedure(frozen.configurations[0].ncrp.ct_groups[0]);
  assert.equal(JSON.stringify(frozen), before);
});

console.log(`${checks} shielding modality checks passed (CT DLP, mammography, R&F fluoroscopy and vertical-beam point equipment; independent arithmetic oracles).`);
