import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { evaluateShielding, OPENING_REPLACEMENT_DISTANCE_M, OPENING_REPLACEMENT_ANGLE_DEG } from '../src/utils/shieldingCalculations.js';
import { emptyScene, scaleScene } from '../src/utils/shieldingScene.js';
import { TRANSMISSION_FITS, TRANSMISSION_MODEL, ARCHER_CHECK_KVPS, FIT_MATERIALS, archerTransmission, archerThickness,
  transmissionFit, layeredTransmission, leakageTransmission } from '../src/utils/shieldingTransmission.js';
import { SHIELDING_MATERIALS, getShieldingMaterial } from '../src/utils/shieldingBarriers.js';
import { NCRP_PRESETS, createShieldingConfiguration, createShieldingPoint, allocateNcrpPatients, applyNcrpPreset,
  createNcrpParameters, editNcrpParameter } from '../src/utils/shieldingPresets.js';
import { CSN_PRESETS, createCsnParameters, applyCsnPreset, editCsnParameter } from '../src/utils/shieldingCsnPresets.js';

// Shielded kerma = unshielded kerma × the Archer transmission (NCRP 147 Appendix A) of the layers declared on
// the barriers each ray crosses. Every expected number below is typed from the printed report or computed here
// from fitting parameters typed here with their table and PRINTED page; none of it is obtained by calling the
// module under test. Geometry is synthetic.
let checks = 0;
function section(name, fn) { fn(); checks += 1; console.log(`ok ${checks} - ${name}`); }
const near = (actual, expected, tolerance = 1e-12, note = '') => assert.ok(
  Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance * Math.abs(expected),
  `${note} ${actual} != ${expected} (relative ${Math.abs(actual - expected) / Math.abs(expected)})`.trim());
const within = (actual, expected, tolerance, note = '') => assert.ok(
  Math.abs(actual - expected) <= tolerance * Math.abs(expected), `${note} ${actual} is not within ${tolerance * 100} % of ${expected}`.trim());

// Eq. A.2 and A.3 (NCRP 147 printed p. 117), written out here so that the oracles never call the module.
const archer = ([alpha, beta, gamma], x) => ((1 + beta / alpha) * Math.exp(alpha * gamma * x) - beta / alpha) ** (-1 / gamma);
const inverse = ([alpha, beta, gamma], transmission) => Math.log((transmission ** -gamma + beta / alpha) / (1 + beta / alpha)) / (alpha * gamma);

// [α (mm⁻¹), β (mm⁻¹), γ] typed from the printed rows.
const PRINTED = {
  A1_100_PB: [2.500, 1.528e1, 7.557e-1], // Table A.1, 100 kVp, lead, p. 119
  A1_125_PB: [2.219, 7.923, 5.386e-1], // Table A.1, 125 kVp, lead, p. 119
  A1_150_PB: [1.757, 5.177, 3.156e-1], // Table A.1, 150 kVp, lead, p. 119
  B1_BUCKY_PB: [2.264, 1.308e1, 5.600e-1], // Table B.1, Rad Room (chest bucky), lead, p. 133
  B1_BUCKY_CONCRETE: [3.552e-2, 1.177e-1, 6.007e-1], // Table B.1, Rad Room (chest bucky), concrete, p. 133
  B1_CHEST_PB: [2.283, 1.074e1, 6.370e-1], // Table B.1, Chest Room, lead, p. 133
  B1_FLOOR_PB: [2.651, 1.656e1, 4.585e-1], // Table B.1, Rad Room (floor or other barriers), lead, p. 133
  B1_FLOOR_CONCRETE: [3.994e-2, 1.448e-1, 4.231e-1], // Table B.1, Rad Room (floor or other barriers), concrete, p. 133
  B1_FLOOR_GYPSUM: [1.679e-2, 6.124e-2, 7.356e-1], // Table B.1, Rad Room (floor or other barriers), gypsum, p. 133
  C1_BUCKY_PB: [2.256, 1.380e1, 8.837e-1], // Table C.1, Rad Room (chest bucky), lead, p. 147
  C1_BUCKY_CONCRETE: [3.560e-2, 1.079e-1, 7.705e-1], // Table C.1, Rad Room (chest bucky), concrete, p. 147
  C1_CHEST_PB: [2.288, 9.848, 1.054], // Table C.1, Chest Room, lead, p. 147
  C1_CHEST_CONCRETE: [3.640e-2, 6.590e-2, 7.543e-1], // Table C.1, Chest Room, concrete, p. 147
  C1_RFRAD_CONCRETE: [3.560e-2, 1.114e-1, 6.620e-1], // Table C.1, Rad Tube (R&F room), concrete, p. 147
  C1_FLUORO_PB: [2.322, 1.291e1, 7.575e-1], // Table C.1, Fluoroscopy Tube (R&F room), lead, p. 147
  C1_MAMMO_PB: [2.991e1, 1.844e2, 3.550e-1], // Table C.1, Mammography Room, lead, p. 147
  C1_MAMMO_GYPSUM: [8.830e-2, 7.526e-1, 3.786e-1], // Table C.1, Mammography Room, gypsum, p. 147
  C1_MAMMO_WOOD: [1.888e-2, 4.172e-2, 2.903e-1], // Table C.1, Mammography Room, wood, p. 148
  CT120_PB: [2.246, 5.73, 0.547], // Fig. A.2 inset, 120 kVp, p. 123
  CT140_PB: [2.009, 3.99, 0.342], // Fig. A.2 inset, 140 kVp, p. 123
  CT120_CONCRETE: [0.0383, 0.0142, 0.658], // Fig. A.3 inset, 120 kVp, p. 124
  CT140_CONCRETE: [0.0336, 0.0122, 0.519], // Fig. A.3 inset, 140 kVp, p. 124
};
// Where each typed row lives in the module's table.
const LOCATION = {
  A1_100_PB: ['kvp', '100', 'lead'], A1_125_PB: ['kvp', '125', 'lead'], A1_150_PB: ['kvp', '150', 'lead'],
  B1_BUCKY_PB: ['primary', 'rad-chest-bucky', 'lead'], B1_BUCKY_CONCRETE: ['primary', 'rad-chest-bucky', 'concrete'],
  B1_CHEST_PB: ['primary', 'chest-room', 'lead'], B1_FLOOR_PB: ['primary', 'rad-floor-other', 'lead'],
  B1_FLOOR_CONCRETE: ['primary', 'rad-floor-other', 'concrete'], B1_FLOOR_GYPSUM: ['primary', 'rad-floor-other', 'gypsum'],
  C1_BUCKY_PB: ['secondary', 'rad-chest-bucky', 'lead'], C1_BUCKY_CONCRETE: ['secondary', 'rad-chest-bucky', 'concrete'],
  C1_CHEST_PB: ['secondary', 'chest-room', 'lead'], C1_CHEST_CONCRETE: ['secondary', 'chest-room', 'concrete'],
  C1_RFRAD_CONCRETE: ['secondary', 'rf-rad-tube', 'concrete'],
  C1_FLUORO_PB: ['secondary', 'rf-fluoro-tube', 'lead'], C1_MAMMO_PB: ['secondary', 'mammography', 'lead'],
  C1_MAMMO_GYPSUM: ['secondary', 'mammography', 'gypsum'], C1_MAMMO_WOOD: ['secondary', 'mammography', 'wood'],
  CT120_PB: ['secondary', 'ct-120', 'lead'], CT140_PB: ['secondary', 'ct-140', 'lead'],
  CT120_CONCRETE: ['secondary', 'ct-120', 'concrete'], CT140_CONCRETE: ['secondary', 'ct-140', 'concrete'],
};
const fitOf = name => transmissionFit(...LOCATION[name]);

// ----------------------------------------------------------------------------------------------------------
// The model and the table
// ----------------------------------------------------------------------------------------------------------

section('Archer eq. A.2/A.3: B(0) = 1, strictly decreasing inside the plotted range, B in (0, 1] and x(B(x)) = x for every embedded fit', () => {
  let fits = 0;
  for (const [kind, rows] of Object.entries(TRANSMISSION_FITS)) {
    for (const [row, materials] of Object.entries(rows)) {
      for (const [material, fit] of Object.entries(materials)) {
        const where = `${kind}/${row}/${material}`;
        fits += 1;
        assert.equal(archerTransmission(fit, 0), 1, `${where}: B(0)`);
        let previous = 1;
        for (let step = 1; step <= 600; step += 1) {
          const transmission = archerTransmission(fit, fit.xMax * step / 600);
          assert.ok(transmission > 0 && transmission <= 1, `${where}: B in (0, 1] at step ${step}: ${transmission}`);
          assert.ok(transmission < previous, `${where}: B must strictly decrease, step ${step}: ${previous} -> ${transmission}`);
          previous = transmission;
        }
        // Near zero thickness too, where a naive form loses digits.
        previous = 1;
        for (let x = 1e-6; x < fit.xMax; x *= 3) {
          const transmission = archerTransmission(fit, x);
          assert.ok(transmission < previous && transmission < 1, `${where}: B decreases from the first micron (x = ${x})`);
          previous = transmission;
        }
        for (const fraction of [1e-4, 1e-3, 1e-2, 0.1, 0.3, 0.6, 1]) {
          const x = fit.xMax * fraction;
          const transmission = archerTransmission(fit, x);
          near(transmission, archer([fit.alpha, fit.beta, fit.gamma], x), 1e-12, `${where}: B(${x}) as printed`);
          near(archerThickness(fit, transmission), x, 1e-9, `${where}: x(B(${x}))`);
        }
      }
    }
  }
  assert.equal(fits, 82, 'every embedded fit was checked');
});

section('Archer functions refuse what is not physical instead of returning a number', () => {
  const fit = fitOf('B1_BUCKY_PB');
  for (const bad of [-1, NaN, Infinity, '1', null, undefined]) assert.throws(() => archerTransmission(fit, bad), RangeError, `x = ${bad}`);
  for (const bad of [0, -0.1, 1.0000001, NaN, Infinity, '0.5', null]) assert.throws(() => archerThickness(fit, bad), RangeError, `B = ${bad}`);
  for (const bad of [null, {}, { alpha: 0, beta: 1, gamma: 1 }, { alpha: 1, beta: 1, gamma: 0 }, { alpha: 1, beta: -1, gamma: 1 }, { alpha: NaN, beta: 1, gamma: 1 }]) {
    assert.throws(() => archerTransmission(bad, 1), RangeError);
    assert.throws(() => archerThickness(bad, 0.5), RangeError);
  }
  assert.equal(archerThickness(fit, 1), 0);
  assert.ok(Object.is(archerThickness(fit, 1), 0), 'x(1) is +0, never -0');
});

section('table structure: only the rows the profiles use, six materials each, CT only lead and concrete', () => {
  assert.deepEqual(Object.keys(TRANSMISSION_FITS), ['primary', 'secondary', 'kvp']);
  assert.deepEqual(FIT_MATERIALS, ['lead', 'concrete', 'gypsum', 'steel', 'plate-glass', 'wood']);
  assert.deepEqual(Object.keys(TRANSMISSION_FITS.primary), ['rad-chest-bucky', 'rad-floor-other', 'chest-room', 'rf-rad-tube']);
  assert.deepEqual(Object.keys(TRANSMISSION_FITS.secondary),
    ['rad-chest-bucky', 'rad-floor-other', 'chest-room', 'rf-rad-tube', 'rf-fluoro-tube', 'mammography', 'ct-120', 'ct-140']);
  assert.deepEqual(Object.keys(TRANSMISSION_FITS.kvp), ['100', '125', '150']);
  assert.deepEqual([...ARCHER_CHECK_KVPS], [100, 125, 150]);
  assert.deepEqual(CSN_PRESETS.map(preset => preset.kvp), [...ARCHER_CHECK_KVPS], 'every CSN profile has an Archer row');
  for (const [kind, rows] of Object.entries(TRANSMISSION_FITS)) {
    for (const [row, materials] of Object.entries(rows)) {
      assert.deepEqual(Object.keys(materials), row.startsWith('ct-') ? ['lead', 'concrete'] : [...FIT_MATERIALS], `${kind}/${row}`);
    }
  }
  assert.equal(transmissionFit('primary', 'ct-140', 'lead'), null, 'CT is a secondary-radiation curve');
  for (const material of ['gypsum', 'steel', 'plate-glass', 'wood']) assert.equal(transmissionFit('secondary', 'ct-140', material), null, `no CT fit for ${material}`);
  for (const absent of [['primary', 'rf-fluoro-tube', 'lead'], ['primary', 'mammography', 'lead'], ['primary', 'unknown', 'lead'],
    ['secondary', 'rad-chest-bucky', 'brick'], ['secondary', 'rad-chest-bucky', 'leaded-glass'], ['nope', '100', 'lead'], ['kvp', '110', 'lead'],
    ['kvp', 'toString', 'lead'], ['kvp', '100', 'constructor'], ['__proto__', '100', 'lead'], ['kvp', undefined, 'lead']]) {
    assert.equal(transmissionFit(...absent), null, absent.join('/'));
  }
  assert.deepEqual(transmissionFit('kvp', 100, 'lead'), transmissionFit('kvp', '100', 'lead'), 'a kVp may be a number or a string');
  assert.deepEqual(Object.keys(fitOf('A1_100_PB')).sort(), ['alpha', 'beta', 'gamma', 'source', 'tMin', 'xMax']);
  // Reference data is frozen all the way down and the lookup hands out copies.
  assert.ok(Object.isFrozen(TRANSMISSION_FITS) && Object.isFrozen(TRANSMISSION_FITS.primary['chest-room'].lead));
  assert.throws(() => { TRANSMISSION_FITS.primary['chest-room'].lead.alpha = 1; }, TypeError);
  assert.throws(() => { TRANSMISSION_FITS.kvp['100'].extra = {}; }, TypeError);
  const copy = fitOf('A1_100_PB'); copy.alpha = 99;
  assert.equal(fitOf('A1_100_PB').alpha, 2.5);
  assert.equal(TRANSMISSION_MODEL, 'Archer, NCRP 147 (tablas B.1, C.1, A.1; figs. A.2–A.3)');
});

section('the rows behind the worked examples carry exactly the printed digits', () => {
  for (const [name, printed] of Object.entries(PRINTED)) {
    const fit = fitOf(name);
    assert.ok(fit, `${name} is embedded`);
    assert.deepEqual([fit.alpha, fit.beta, fit.gamma], printed, name);
  }
  // Oddities of the print, kept as printed rather than "corrected".
  assert.equal(transmissionFit('secondary', 'mammography', 'concrete').beta, 1.8411, 'Table C.1 prints 1.8411 with five digits');
  assert.equal(transmissionFit('primary', 'chest-room', 'wood').beta, -9.800e-4, 'negative β of Table B.1');
  assert.equal(transmissionFit('secondary', 'chest-room', 'wood').beta, -8.100e-4, 'negative β of Table C.1');
  assert.equal(transmissionFit('kvp', 125, 'wood').beta, -1.214e-3);
  assert.equal(transmissionFit('kvp', 150, 'wood').beta, -1.752e-3);
});

section('plotted extents per figure family and material (x_max mm, T_min) and the printed attribution of every row', () => {
  // Figs. B.2–B.6 (pp. 128–132) for primary beams and for Table A.1; Figs. C.2–C.7 (pp. 141–146); A.2 (p. 123) and A.3 (p. 124).
  // There is no primary figure for wood: the secondary wood extent (Fig. C.7) stands in for it.
  const primary = { lead: [3, 1e-6], concrete: [200, 1e-5], gypsum: [300, 2e-3], steel: [30, 1e-6], 'plate-glass': [200, 1e-5], wood: [200, 1e-3] };
  const secondary = { lead: [3, 1e-6], concrete: [300, 1e-6], gypsum: [200, 1e-6], steel: [30, 1e-5], 'plate-glass': [200, 1e-5], wood: [200, 1e-3] };
  const ct = { lead: [3, 1e-4], concrete: [300, 1e-5] };
  for (const [kind, rows] of Object.entries(TRANSMISSION_FITS)) {
    for (const [row, materials] of Object.entries(rows)) {
      for (const [material, fit] of Object.entries(materials)) {
        const expected = row.startsWith('ct-') ? ct[material] : kind === 'secondary' ? secondary[material] : primary[material];
        assert.deepEqual([fit.xMax, fit.tMin], expected, `${kind}/${row}/${material}`);
        assert.match(fit.source, /^NCRP 147, /);
      }
    }
  }
  const page = (kind, row, material) => Number(transmissionFit(kind, row, material).source.match(/p\. (\d+)$/)[1]);
  for (const row of Object.keys(TRANSMISSION_FITS.primary)) {
    for (const material of ['lead', 'concrete', 'gypsum']) assert.equal(page('primary', row, material), 133);
    for (const material of ['steel', 'plate-glass', 'wood']) assert.equal(page('primary', row, material), 134);
  }
  for (const row of ['rad-chest-bucky', 'rad-floor-other', 'chest-room', 'rf-rad-tube', 'rf-fluoro-tube', 'mammography']) {
    for (const material of ['lead', 'concrete', 'gypsum']) assert.equal(page('secondary', row, material), 147);
    for (const material of ['steel', 'plate-glass', 'wood']) assert.equal(page('secondary', row, material), 148);
  }
  for (const row of ['100', '125', '150']) for (const material of ['lead', 'concrete', 'gypsum']) assert.equal(page('kvp', row, material), 119);
  assert.deepEqual(['steel', 'plate-glass', 'wood'].map(material => page('kvp', '100', material)), [120, 120, 120]);
  for (const row of ['125', '150']) assert.deepEqual(['steel', 'plate-glass', 'wood'].map(material => page('kvp', row, material)), [121, 121, 121]);
  assert.match(transmissionFit('primary', 'rad-chest-bucky', 'lead').source, /tabla B\.1, «Rad Room \(chest bucky\)»/);
  assert.match(transmissionFit('secondary', 'mammography', 'wood').source, /tabla C\.1, «Mammography Room»/);
  assert.match(transmissionFit('kvp', 100, 'lead').source, /tabla A\.1, 100 kVp/);
  assert.match(transmissionFit('secondary', 'ct-140', 'lead').source, /fig\. A\.2.*TC 140 kVp, p\. 123$/);
  assert.match(transmissionFit('secondary', 'ct-120', 'concrete').source, /fig\. A\.3.*TC 120 kVp, p\. 124$/);
});

section('the embedded table is the one verified against the printed pages', () => {
  // Every row was compared digit by digit with the text layer of printed pp. 133–134 (B.1), 147–148 (C.1) and
  // 119–121 (A.1), and the CT insets with page images. This hash only detects an edit: after a deliberate change,
  // repeat that comparison before updating it.
  const hash = createHash('sha256').update(JSON.stringify(TRANSMISSION_FITS)).digest('hex');
  assert.equal(hash, 'd47ad78558ea466b7ff951ffbf37aec34e368d67825411a1ee3f709370e101c0',
    'the NCRP 147 table changed: re-verify its digits against the printed pages before updating this hash');
});

// ----------------------------------------------------------------------------------------------------------
// NCRP's own worked examples (transmission.md §9): thickness for a required transmission, or the reverse.
// `calc` is the Archer value in double precision from the printed row (tight); `book` is what NCRP prints.
// ----------------------------------------------------------------------------------------------------------

section('NCRP worked examples: required B → thickness (and thickness → B) with the printed rows', () => {
  const examples = [
    // Book-computed with eq. A.3 or 4.8/4.10 and the same fit: 3 % in thickness.
    { id: 'E21', page: 109, row: 'A1_100_PB', B: 1.25e-3, calc: 1.655760, book: 1.66, tolerance: 0.03 }, // survey, chest-bucky wall, 100 kVp
    { id: 'E02', page: 73, row: 'B1_CHEST_PB', B: 5e-4, calc: 2.157099, book: 2.2, tolerance: 0.03 }, // dedicated chest unit, primary, total x + x_pre
    { id: 'E03', page: 74, row: 'C1_CHEST_PB', B: 0.1089, calc: 0.421422, book: 0.42, tolerance: 0.03 }, // dedicated chest unit, secondary
    { id: 'E23', page: 110, row: 'A1_100_PB', B: 1.375e-2, calc: 0.789939, book: 0.8, tolerance: 0.03 }, // survey beyond the chest bucky
    // Read by the authors from the figures (about 2 significant digits): 5 % in thickness.
    { id: 'E04', page: 76, row: 'B1_FLOOR_CONCRETE', B: 5.172e-4, calc: 106.9722, book: 107, tolerance: 0.05 }, // radiographic floor, primary
    { id: 'E07', page: 79, row: 'B1_BUCKY_PB', B: 2.174e-3, calc: 1.333647, book: 1.3, tolerance: 0.05 }, // chest-bucky wall, primary
    { id: 'E08', page: 80, row: 'C1_BUCKY_PB', B: 9.035e-2, calc: 0.356465, book: 0.35, tolerance: 0.05 }, // chest-bucky wall, secondary
    { id: 'E11', page: 83, row: 'B1_FLOOR_PB', B: 2.680e-3, calc: 0.889123, book: 0.9, tolerance: 0.05 }, // cross-table wall, primary
    { id: 'E15', page: 88, row: 'C1_RFRAD_CONCRETE', B: 1.525e-2, calc: 64.93551, book: 65, tolerance: 0.05 }, // R&F floor (the book's quick method; its graph reading is 62)
    { id: 'E17', page: 93, row: 'C1_MAMMO_GYPSUM', B: 1.633e-2, calc: 9.928343, book: 9.8, tolerance: 0.05 }, // mammography wall
    { id: 'E18', page: 93, row: 'C1_MAMMO_WOOD', B: 0.1307, calc: 40.84259, book: 41, tolerance: 0.05 }, // mammography corridor door, wood
    { id: 'E20 (120 kVp)', page: 100, row: 'CT120_PB', B: 3.903e-3, calc: 1.532049, book: 1.5, tolerance: 0.05 }, // CT, DLP method
    { id: 'E20 (140 kVp)', page: 100, row: 'CT140_PB', B: 3.903e-3, calc: 1.548038, book: 1.5, tolerance: 0.05 },
    { id: 'E19 (120 kVp)', page: 97, row: 'CT120_PB', B: 6.471e-3, calc: 1.334824, book: 1.3, tolerance: 0.05 }, // CT, CTDI method
    { id: 'E19 (140 kVp)', page: 97, row: 'CT140_PB', B: 6.471e-3, calc: 1.358126, book: 1.3, tolerance: 0.05 },
  ];
  for (const { id, page, row, B, calc, book, tolerance } of examples) {
    const thickness = archerThickness(fitOf(row), B);
    near(thickness, calc, 1e-6, `${id} (printed p. ${page}) against the Archer value`);
    within(thickness, book, tolerance, `${id} (printed p. ${page}) against the book`);
    near(archer(PRINTED[row], thickness), B, 1e-9, `${id}: the test-local inverse closes the loop`);
  }
  // E22 (p. 109): chest-bucky wall of 1.66 mm Pb, Table B.1 gives B = 9.3e-4, hence N ≈ 120 patients/week.
  const transmission = archerTransmission(fitOf('B1_BUCKY_PB'), 1.66);
  near(transmission, 9.308114e-4, 1e-6, 'E22 against the Archer value');
  within(transmission, 9.3e-4, 0.03, 'E22 against the book');
  // The book computed E21 and E23 with eq. A.3 and the Table A.1 100 kVp lead row: rounded, they are the printed 1.66 mm and 0.8 mm.
  assert.equal(Math.round(archerThickness(fitOf('A1_100_PB'), 1.25e-3) * 100) / 100, 1.66);
  assert.equal(Math.round(archerThickness(fitOf('A1_100_PB'), 1.40e-2) * 10) / 10, 0.8);
});

section('owner\'s CT sheet: lead thickness (mm Pb) of the CT 140 kVp curve for eight required transmissions', () => {
  // METODOLOGIA §9 of the owner's tool; B is rounded to three digits, hence ±0.003 mm.
  for (const [B, millimetres] of [[2.75e-3, 1.684], [1.74e-3, 1.868], [4.34e-4, 2.453], [8.72e-4, 2.154],
    [3.69e-3, 1.569], [5.50e-4, 2.351], [4.23e-4, 2.465], [1.38e-4, 2.964]]) {
    const thickness = archerThickness(fitOf('CT140_PB'), B);
    assert.ok(Math.abs(thickness - millimetres) <= 0.003, `B = ${B}: ${thickness} mm vs ${millimetres} mm`);
  }
});

// ----------------------------------------------------------------------------------------------------------
// layeredTransmission and leakageTransmission: stacks of layers along one ray
// ----------------------------------------------------------------------------------------------------------

section('layeredTransmission: no layers is exactly 1, one lead layer is the lead fit, invalid input is null', () => {
  const none = layeredTransmission('primary', 'rad-chest-bucky', []);
  assert.deepEqual(none, { transmission: 1, leadEquivalent_mm: 0, clamped: false, floored: false });
  const lead = layeredTransmission('primary', 'rad-chest-bucky', [{ material: 'lead', thickness_mm: 1 }]);
  assert.equal(lead.leadEquivalent_mm, 1);
  near(lead.transmission, 0.005564953003432704, 1e-12); // Python, double precision: B.1 chest bucky lead at 1 mm
  near(lead.transmission, archer(PRINTED.B1_BUCKY_PB, 1), 1e-12);
  assert.equal(lead.clamped || lead.floored, false);
  for (const bad of [
    ['primary', 'unknown-row', [{ material: 'lead', thickness_mm: 1 }]],
    ['nope', 'rad-chest-bucky', [{ material: 'lead', thickness_mm: 1 }]],
    ['primary', 'rad-chest-bucky', [{ material: 'brick', thickness_mm: 1 }]],
    ['secondary', 'ct-140', [{ material: 'gypsum', thickness_mm: 10 }]],
    ['primary', 'rad-chest-bucky', [{ material: 'lead', thickness_mm: 0 }]],
    ['primary', 'rad-chest-bucky', [{ material: 'lead', thickness_mm: -1 }]],
    ['primary', 'rad-chest-bucky', [{ material: 'lead', thickness_mm: '1' }]],
    ['primary', 'rad-chest-bucky', [{ material: 'lead', thickness_mm: NaN }]],
    ['primary', 'rad-chest-bucky', [null]],
    ['primary', 'rad-chest-bucky', 'lead'],
    ['primary', 'rad-chest-bucky', undefined],
  ]) assert.equal(layeredTransmission(...bad), null, JSON.stringify(bad));
});

section('layeredTransmission: several materials add as lead equivalents, never as a product of transmissions', () => {
  // Lead 1 mm + concrete 50 mm, Table B.1 Rad Room (chest bucky). Oracle written out with the inverse of eq. A.3:
  // e(concrete) = x_lead(B_concrete(50)); E = 1 + e; B = B_lead(E). Python gives E = 1.555763451411101, B = 0.0012138419272049313.
  const layers = [{ material: 'lead', thickness_mm: 1 }, { material: 'concrete', thickness_mm: 50 }];
  const result = layeredTransmission('primary', 'rad-chest-bucky', layers);
  const equivalent = 1 + inverse(PRINTED.B1_BUCKY_PB, archer(PRINTED.B1_BUCKY_CONCRETE, 50));
  near(result.leadEquivalent_mm, equivalent, 1e-12);
  near(result.leadEquivalent_mm, 1.555763451411101, 1e-12);
  near(result.transmission, archer(PRINTED.B1_BUCKY_PB, equivalent), 1e-12);
  near(result.transmission, 0.0012138419272049313, 1e-12);
  const naive = archer(PRINTED.B1_BUCKY_PB, 1) * archer(PRINTED.B1_BUCKY_CONCRETE, 50);
  assert.ok(result.transmission > 8 * naive, `the product of transmissions (${naive}) understates ${result.transmission} by far more than 8×`);
  assert.equal(result.clamped || result.floored, false);
  // The secondary rows of the same room: Python gives E = 1.626692323276758, B = 0.00287427754554303.
  const secondary = layeredTransmission('secondary', 'rad-chest-bucky', layers);
  near(secondary.leadEquivalent_mm, 1.626692323276758, 1e-12);
  near(secondary.transmission, 0.00287427754554303, 1e-12);
  // The order of the layers is irrelevant.
  near(layeredTransmission('primary', 'rad-chest-bucky', [...layers].reverse()).transmission, result.transmission, 1e-14);
  // A lead layer and a lead-equivalent layer (leaded glass is mapped to lead before this function) add as thicknesses.
  near(layeredTransmission('primary', 'rad-chest-bucky', [{ material: 'lead', thickness_mm: 1 }, { material: 'lead', thickness_mm: 0.5 }]).transmission,
    archer(PRINTED.B1_BUCKY_PB, 1.5), 1e-12);
});

section('layeredTransmission: layers of ONE material add and use that material\'s own fit as printed', () => {
  // Two concrete layers are one concrete barrier: B(50 + 50) of the concrete fit. Python: 0.002947744053627591 (B.1) and
  // 0.004967671642606291 (C.1 chest bucky). Converting each layer to lead first would understate B (steel by up to a factor 2).
  const stack = [{ material: 'concrete', thickness_mm: 50 }, { material: 'concrete', thickness_mm: 50 }];
  const primary = layeredTransmission('primary', 'rad-chest-bucky', stack);
  near(primary.transmission, 0.002947744053627591, 1e-12);
  near(primary.transmission, archer(PRINTED.B1_BUCKY_CONCRETE, 100), 1e-12);
  assert.ok(primary.transmission > archer(PRINTED.B1_BUCKY_CONCRETE, 50) ** 2, 'more than the product of the two halves');
  near(layeredTransmission('secondary', 'rad-chest-bucky', stack).transmission, 0.004967671642606291, 1e-12);
  assert.equal(layeredTransmission('primary', 'rad-chest-bucky', [{ material: 'concrete', thickness_mm: 100 }]).transmission, primary.transmission);
  // The lead equivalent of a single non-lead material is informational: the lead thickness with the same B.
  near(primary.leadEquivalent_mm, inverse(PRINTED.B1_BUCKY_PB, primary.transmission), 1e-12);
  // A thick single barrier that is inside its own plotted range is NOT flagged because of the lead scale:
  // 300 mm of concrete is the end of Fig. C.3 and is worth far more than the 3 mm Pb of the lead axis.
  const thick = layeredTransmission('secondary', 'chest-room', [{ material: 'concrete', thickness_mm: 300 }]);
  near(thick.transmission, archer(PRINTED.C1_CHEST_CONCRETE, 300), 1e-12);
  assert.equal(thick.clamped || thick.floored, false);
  assert.ok(thick.leadEquivalent_mm > 3, 'informational lead equivalent beyond the 3 mm of the lead axis');
});

section('layeredTransmission: x_max and T_min are conservative limits and are reported, never exceeded silently', () => {
  // Lead beyond the 3 mm of Figs. B.2/C.2 is clamped to 3 mm.
  const thick = layeredTransmission('primary', 'rad-chest-bucky', [{ material: 'lead', thickness_mm: 5 }]);
  assert.deepEqual([thick.clamped, thick.floored, thick.leadEquivalent_mm], [true, false, 3]);
  near(thick.transmission, 3.8116359310690995e-5, 1e-12);
  // The same total split in two layers of the same material is clamped identically.
  near(layeredTransmission('primary', 'rad-chest-bucky', [{ material: 'lead', thickness_mm: 2 }, { material: 'lead', thickness_mm: 3 }]).transmission, thick.transmission, 1e-14);
  // T_min: the mammography curves of Table C.1 leave the plot at about 0.28 mm Pb (T = 1e-6), so 1 mm Pb is floored at 1e-6.
  const mammography = layeredTransmission('secondary', 'mammography', [{ material: 'lead', thickness_mm: 1 }]);
  assert.deepEqual([mammography.transmission, mammography.clamped, mammography.floored, mammography.leadEquivalent_mm], [1e-6, false, true, 1]);
  assert.ok(archer(PRINTED.C1_MAMMO_PB, 1) < 1e-14, 'the fit itself would give far less');
  // A single material has its OWN plotted floor too: gypsum at 300 mm (Fig. B.4 ends at 2e-3) in a primary beam.
  const gypsum = layeredTransmission('primary', 'rad-floor-other', [{ material: 'gypsum', thickness_mm: 300 }]);
  assert.deepEqual([gypsum.transmission, gypsum.clamped, gypsum.floored], [2e-3, false, true]);
  // Mixed stack beyond the lead axis: lead 2 + concrete 250 mm in a secondary beam → E above 3 mm Pb → clamped at 3 mm Pb.
  const mixed = layeredTransmission('secondary', 'chest-room', [{ material: 'lead', thickness_mm: 2 }, { material: 'concrete', thickness_mm: 250 }]);
  assert.deepEqual([mixed.clamped, mixed.leadEquivalent_mm], [true, 3]);
  near(mixed.transmission, archer(PRINTED.C1_CHEST_PB, 3), 1e-12);
  // A MIXED stack applies the own plotted floor of each material before converting it to lead: 300 mm of gypsum in a primary beam
  // (Fig. B.4 ends at 2e-3, the fit alone would give 8.3e-4) next to 0.5 mm Pb, Table B.1 Rad Room (floor or other barriers).
  assert.ok(archer(PRINTED.B1_FLOOR_GYPSUM, 300) < 2e-3);
  const own = layeredTransmission('primary', 'rad-floor-other', [{ material: 'lead', thickness_mm: 0.5 }, { material: 'gypsum', thickness_mm: 300 }]);
  const gypsumEquivalent = 0.5 + inverse(PRINTED.B1_FLOOR_PB, 2e-3);
  near(own.leadEquivalent_mm, gypsumEquivalent, 1e-11);
  near(own.transmission, archer(PRINTED.B1_FLOOR_PB, gypsumEquivalent), 1e-11);
  assert.deepEqual([own.floored, own.clamped], [true, false]);
  // The final transmission is floored too: the mammography lead curve is below 1e-6 beyond 0.28 mm, so lead + gypsum cannot go lower.
  const soft = layeredTransmission('secondary', 'mammography', [{ material: 'lead', thickness_mm: 0.5 }, { material: 'gypsum', thickness_mm: 20 }]);
  assert.deepEqual([soft.transmission, soft.floored, soft.clamped], [1e-6, true, false]);
  assert.ok(soft.leadEquivalent_mm > 0.5 && soft.leadEquivalent_mm < 3);
  // CT: concrete 250 mm has an own floor (1e-5) below the lead axis floor (1e-4): the lead scale floors it.
  const ct = layeredTransmission('secondary', 'ct-140', [{ material: 'lead', thickness_mm: 0.5 }, { material: 'concrete', thickness_mm: 280 }]);
  assert.equal(ct.floored, true);
  assert.ok(ct.transmission >= 1e-4);
});

section('leakageTransmission: exp(−α x) with α of Table A.1 at 150 kVp (eq. C.8, p. 139), per material, floored at 1e-6', () => {
  // Lead: α = 1.757 mm⁻¹ (p. 119). 0.5 mm gives exp(−0.8785) = 0.4154055529132823.
  const lead = leakageTransmission([{ material: 'lead', thickness_mm: 0.5 }]);
  near(lead.transmission, Math.exp(-1.757 * 0.5), 1e-12);
  near(lead.transmission, 0.4154055529132823, 1e-12);
  assert.deepEqual([lead.clamped, lead.floored], [false, false]);
  // Lead 1 mm + concrete 100 mm (α = 3.243e-2 mm⁻¹, p. 119): exponents add.
  near(leakageTransmission([{ material: 'lead', thickness_mm: 1 }, { material: 'concrete', thickness_mm: 100 }]).transmission,
    Math.exp(-(1.757 * 1 + 3.243e-2 * 100)), 1e-12);
  // Layers of one material add before the plotted limit applies (concrete x_max 200 mm for a primary-type figure).
  const clamped = leakageTransmission([{ material: 'concrete', thickness_mm: 150 }, { material: 'concrete', thickness_mm: 150 }]);
  assert.equal(clamped.clamped, true);
  near(clamped.transmission, Math.exp(-3.243e-2 * 200), 1e-12);
  // Every material at its limit reaches the floor.
  const floored = leakageTransmission([{ material: 'lead', thickness_mm: 3 }, { material: 'concrete', thickness_mm: 200 }, { material: 'steel', thickness_mm: 30 },
    { material: 'gypsum', thickness_mm: 300 }, { material: 'plate-glass', thickness_mm: 200 }, { material: 'wood', thickness_mm: 200 }]);
  assert.deepEqual([floored.transmission, floored.floored], [1e-6, true]);
  assert.equal(leakageTransmission([{ material: 'brick', thickness_mm: 5 }]), null);
  assert.equal(leakageTransmission([{ material: 'lead', thickness_mm: 0 }]), null);
  assert.deepEqual(leakageTransmission([]), { transmission: 1, clamped: false, floored: false });
});

// ----------------------------------------------------------------------------------------------------------
// Scenes. Walls are drawn explicitly; the expected values are unshielded × B computed above from typed fits.
// ----------------------------------------------------------------------------------------------------------

const beam = (id, presetId, source = { x: 0, y: 0 }, target = { x: 1, y: 0 }) => createShieldingConfiguration({ id, name: id, source, target, ncrpPresetId: presetId });
const equipment = (id, presetId, x = 0, y = 0) => createShieldingConfiguration({ id, name: id, geometry: 'point', position: { x, y }, ncrpPresetId: presetId });
const spot = (x, y, id = 'p') => createShieldingPoint({ id, name: id.toUpperCase(), x, y });
const layer = (material, thickness_mm, id = `${material}-${thickness_mm}`) => ({ id, material, thickness_mm });
const wall = (id, name, [x1, y1], [x2, y2], shielding, kind = 'wall') => ({ id, name, kind, start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, ...(shielding ? { shielding } : {}) });
const opening = (kind, id, name, a, b, shielding) => wall(id, name, a, b, shielding, kind);
const build = (configurations, points, walls = []) => ({ ...allocateNcrpPatients({ ...emptyScene(), configurations, points }), walls });
const result = (scene, index = 0) => evaluateShielding(scene).points[index];
const ncrp = scene => result(scene).ncrp;
const csn = scene => result(scene).csn;
const withConfiguration = (scene, id, patch) => ({ ...scene, configurations: scene.configurations.map(c => c.id === id ? { ...c, ...patch } : c) });
// The unshielded part of a result: the sizing, like the shielded part, reads the declared layers on purpose.
const withoutShielded = value => Array.isArray(value) ? value.map(withoutShielded)
  : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'shielded' && key !== 'sizing').map(([key, item]) => [key, withoutShielded(item)])) : value;
const PENDING = 'Resultado sin blindaje pendiente.';
const CLAMPED = 'Espesor por encima del rango representado por NCRP 147: se usa x_max (conservador).';
const FLOORED = 'Transmisión por debajo del mínimo representado: se usa T_min (conservador).';
const COINCIDENT = 'Varias barreras con blindaje se cruzan en el mismo punto de la trayectoria (¿paredes superpuestas, o una puerta o ventana que no es paralela a su pared?): se suman todas sus capas.';
const NOTE = (openingName, wallName) => `Vano de «${openingName}»: sustituye a «${wallName}» en este cruce.`;
const BRICK = name => `NCRP 147 no da transmisión para ladrillo/otro material («${name}»): decláralo con un material de NCRP equivalente.`;

// Bucky orientation: focus (0,0), patient entrance (1,0), calculation point (3,0), a wall across the beam at x = 2.
const buckyScene = shielding => build([beam('b', 'rad-bucky')], [spot(3, 0)], [wall('w1', 'Pared 1', [2, -2], [2, 2], shielding)]);

section('presets and materials feed the engine: NCRP row ids, CSN kVp and the material → fit mapping', () => {
  const rows = { 'rad-bucky': ['rad-chest-bucky', 'rad-chest-bucky'], 'rad-other': ['rad-floor-other', 'rad-floor-other'],
    chest: ['chest-room', 'chest-room'], 'rf-radiographic': ['rf-rad-tube', 'rf-rad-tube'] };
  for (const [id, [primary, secondary]] of Object.entries(rows)) {
    const data = createNcrpParameters(id, 'beam');
    assert.deepEqual([data.transmission_primary, data.transmission_secondary], [primary, secondary], id);
    assert.ok(transmissionFit('primary', primary, 'lead') && transmissionFit('secondary', secondary, 'lead'), `${id}: both rows exist in the table`);
  }
  // As point equipment the primary beam is an explicit zero, so only the secondary row is read; the tubes aimed at the floor
  // still carry their primary id (unused), the primary-less profiles (fluoroscopy, mammography, CT) have none.
  for (const [id, primary, secondary] of [['rad-other', 'rad-floor-other', 'rad-floor-other'], ['rf-radiographic', 'rf-rad-tube', 'rf-rad-tube'],
    ['rf-fluoroscopy', undefined, 'rf-fluoro-tube'], ['mammography', undefined, 'mammography'], ['ct', undefined, 'ct-140']]) {
    const data = createNcrpParameters(id, 'point');
    assert.equal(data.transmission_secondary, secondary, `${id} as point equipment`);
    assert.equal(data.transmission_primary, primary, `${id} as point equipment: primary id`);
    assert.equal(Object.hasOwn(data, 'transmission_primary'), primary !== undefined, id);
  }
  for (const preset of NCRP_PRESETS) assert.ok(transmissionFit('secondary', preset.transmission.secondary, 'lead'), `${preset.id} secondary row exists`);
  // Editing coefficients does not touch the rows; restoring or changing the profile writes them again.
  let data = createNcrpParameters('rad-bucky', 'beam');
  data = editNcrpParameter(data, 'secondary_mGy_per_patient_at_1m', '0.01');
  data = editNcrpParameter(data, 'primary_mGy_per_patient_at_1m', '4');
  data = editNcrpParameter(data, 'profile', 'Perfil propio');
  assert.deepEqual([data.transmission_primary, data.transmission_secondary, data.coefficients_modified], ['rad-chest-bucky', 'rad-chest-bucky', true]);
  const ct = equipment('t', 'ct');
  const selected = editNcrpParameter(ct.ncrp, 'transmission_secondary', 'ct-120');
  assert.deepEqual([selected.transmission_secondary, selected.coefficients_modified], ['ct-120', false], 'choosing the CT curve is not a coefficient edit');
  const scene = build([ct], [spot(3, 0)]);
  assert.equal(withConfiguration(scene, 't', { ncrp: selected }).configurations[0].ncrp.transmission_secondary, 'ct-120');
  assert.equal(applyNcrpPreset(withConfiguration(scene, 't', { ncrp: selected }), 't', 'ct').configurations[0].ncrp.transmission_secondary, 'ct-140', 'restoring the profile restores the row');
  const bucky = build([beam('b', 'rad-bucky')], [spot(3, 0)]);
  assert.equal(applyNcrpPreset(bucky, 'b', 'chest').configurations[0].ncrp.transmission_primary, 'chest-room', 'changing the profile changes the rows');
  assert.equal(applyNcrpPreset(bucky, 'b', 'rf-radiographic').configurations[0].ncrp.transmission_secondary, 'rf-rad-tube');
  // CSN: the profile voltage is the Archer row.
  for (const [id, kvp] of [['radiography-100', 100], ['radiography-125', 125], ['radiography-150', 150]]) {
    assert.equal(createCsnParameters(id).kvp, kvp, id);
    assert.equal(applyCsnPreset(bucky, id).configurations[0].csn.kvp, kvp, `${id} applied to a scene`);
  }
  const edited = editCsnParameter(createCsnParameters('radiography-100'), 'kvp', 125);
  assert.deepEqual([edited.kvp, edited.coefficients_modified], [125, false], 'the voltage of manual data is editable and is not a GS 5.11 coefficient edit');
  assert.equal(editCsnParameter(createCsnParameters('radiography-100'), 'output_mGy_m2_per_mA_min', '12').coefficients_modified, true, 'other edits still mark the profile as modified');
  assert.equal(editCsnParameter(editCsnParameter(createCsnParameters('radiography-100'), 'scatter_fraction', '0.003'), 'kvp', 150).coefficients_modified, true, 'a profile that was already modified stays so');
  // Barrier materials.
  assert.deepEqual(SHIELDING_MATERIALS.map(material => [material.id, material.ncrp]), [['lead', 'lead'], ['concrete', 'concrete'], ['brick', null],
    ['gypsum', 'gypsum'], ['steel', 'steel'], ['leaded-glass', 'lead'], ['plate-glass', 'plate-glass'], ['wood', 'wood'], ['other', null]]);
  assert.equal(getShieldingMaterial('plate-glass').label, 'Vidrio sin plomo');
  assert.equal(getShieldingMaterial('wood').label, 'Madera');
  assert.equal(getShieldingMaterial('leaded-glass').thicknessMeaning, 'lead-equivalent');
  for (const material of SHIELDING_MATERIALS) if (material.id !== 'leaded-glass') assert.equal(material.thicknessMeaning, undefined, material.id);
  for (const material of SHIELDING_MATERIALS) if (material.ncrp) assert.ok(FIT_MATERIALS.includes(material.ncrp), `${material.id} maps to a fit material`);
  assert.ok(Object.isFrozen(SHIELDING_MATERIALS) && SHIELDING_MATERIALS.every(Object.isFrozen));
});

section('bucky orientation with a lead wall in the beam: primary (Table B.1) and secondary (Table C.1) are attenuated', () => {
  const scene = buckyScene([layer('lead', '1.5')]);
  const output = ncrp(scene);
  assert.equal(output.status, 'complete');
  // Unshielded (NCRP 147 Tables 4.3/4.5/4.7): 120 × 2.3 / 3² and 120 × 0.0073 / 2², T = 1.
  near(output.primary_mGy_per_week, 92 / 3);
  near(output.secondary_mGy_per_week, 0.219);
  const detail = output.details[0].shielded;
  assert.deepEqual([detail.status, detail.errors, detail.warnings], ['complete', [], []]);
  // B.1 Rad Room (chest bucky) lead at 1.5 mm: 0.0014017577391051876; C.1 Rad Room (chest bucky) lead: 0.003868887190585906.
  near(detail.transmission.primary, archer(PRINTED.B1_BUCKY_PB, 1.5), 1e-12);
  near(detail.transmission.primary, 0.0014017577391051876, 1e-12);
  near(detail.transmission.secondary, archer(PRINTED.C1_BUCKY_PB, 1.5), 1e-12);
  near(detail.transmission.secondary, 0.003868887190585906, 1e-12);
  near(detail.primary_mGy_per_week, 92 / 3 * 0.0014017577391051876, 1e-12);
  near(detail.secondary_mGy_per_week, 0.219 * 0.003868887190585906, 1e-12);
  assert.deepEqual(detail.rows, { primary: 'rad-chest-bucky', secondary: 'rad-chest-bucky' });
  // Three paths: the primary from the focus, and the secondary from the focus and from the patient, all crossing the same wall.
  assert.deepEqual(detail.paths.map(p => [p.role, p.from]), [['primary', 'focus'], ['secondary', 'focus'], ['secondary', 'patient']]);
  for (const path of detail.paths) {
    assert.deepEqual(path.barriers, [{ barrierId: 'w1', name: 'Pared 1', layers: [{ material: 'lead', thickness_mm: 1.5 }] }]);
    assert.equal(path.leadEquivalent_mm, 1.5);
  }
  assert.deepEqual(detail.paths.map(p => p.transmission), [detail.transmission.primary, detail.transmission.secondary, detail.transmission.secondary]);
  // The method aggregate adds the details; the unshielded numbers and statuses are exactly those of the same scene without the wall.
  const method = output.shielded;
  assert.deepEqual([method.status, method.errors, method.warnings], ['complete', [], []]);
  near(method.primary_mGy_per_week, detail.primary_mGy_per_week, 1e-14);
  near(method.secondary_mGy_per_week, detail.secondary_mGy_per_week, 1e-14);
  near(method.total_mGy_per_week, method.primary_mGy_per_week + method.secondary_mGy_per_week, 1e-14);
  assert.deepEqual(withoutShielded(evaluateShielding(scene).points), withoutShielded(evaluateShielding(buckyScene(undefined)).points));
  assert.equal(evaluateShielding(scene).scope, 'planar_unshielded');
  assert.deepEqual(evaluateShielding(scene).shielding, { declaredBarrierCount: 1, model: TRANSMISSION_MODEL });
  assert.equal(evaluateShielding(scene).status, 'incomplete', 'the overall status is the unshielded one: CSN has no data here');
  // Thickness may be a numeric string (an input field) or a number.
  near(ncrp(buckyScene([layer('lead', 1.5)])).details[0].shielded.primary_mGy_per_week, detail.primary_mGy_per_week, 1e-15);
});

section('the secondary radiation keeps the LARGER transmission of its two paths (focus → point and patient → point)', () => {
  // Point (3,3) is 45° off a beam that is only ±6.7° wide: no primary. Wall A (x = 2, y 0.8–1.9) crosses only the patient → point
  // ray (at (2,1.5)); wall B (x = 1, y 0.5–1.5) crosses only the focus → point ray (at (1,1)).
  const scene = (thicknessA, thicknessB) => build([beam('b', 'rad-bucky')], [spot(3, 3)], [
    wall('wa', 'Pared A', [2, 0.8], [2, 1.9], thicknessA ? [layer('lead', thicknessA)] : undefined),
    wall('wb', 'Pared B', [1, 0.5], [1, 1.5], thicknessB ? [layer('lead', thicknessB)] : undefined)]);
  const thin = archer(PRINTED.C1_BUCKY_PB, 1);
  const thick = archer(PRINTED.C1_BUCKY_PB, 2);
  near(thin, 0.013090384254179287, 1e-12);
  assert.ok(thick < thin);
  for (const [a, b] of [['1', '2'], ['2', '1']]) {
    const output = ncrp(scene(a, b));
    const detail = output.details[0].shielded;
    assert.equal(detail.status, 'complete');
    near(detail.transmission.secondary, thin, 1e-12, `${a}/${b}`);
    near(detail.secondary_mGy_per_week, output.secondary_mGy_per_week * thin, 1e-12);
    const secondary = detail.paths.filter(p => p.role === 'secondary');
    assert.deepEqual(secondary.map(p => p.from), ['focus', 'patient']);
    assert.deepEqual(secondary.map(p => p.barriers.map(barrier => barrier.name)), [['Pared B'], ['Pared A']]);
    near(secondary[0].transmission, archer(PRINTED.C1_BUCKY_PB, Number(b)), 1e-12);
    near(secondary[1].transmission, archer(PRINTED.C1_BUCKY_PB, Number(a)), 1e-12);
  }
  // The primary is an exact zero outside the beam: no path, no transmission, no error even though it would cross walls.
  const output = ncrp(scene('1', '2'));
  assert.equal(output.primary_mGy_per_week, 0);
  const detail = output.details[0].shielded;
  assert.deepEqual([detail.primary_mGy_per_week, detail.transmission.primary], [0, null]);
  assert.equal(detail.paths.some(p => p.role === 'primary'), false);
  // Only one of the two paths crossing a wall: the clear path has B = 1, so nothing is gained.
  for (const only of [scene('1', undefined), scene(undefined, '2')]) {
    const clear = ncrp(only);
    assert.equal(clear.details[0].shielded.transmission.secondary, 1);
    assert.equal(clear.details[0].shielded.secondary_mGy_per_week, clear.secondary_mGy_per_week);
  }
});

section('point equipment: fluoroscopy, mammography (gypsum) and CT (lead, concrete; 120 against 140 kVp) through one ray', () => {
  // Fluoroscopy at (0,0), point (2,0), wall x = 1 with 0.5 mm Pb: K = 20 × 0.46 / 2² = 2.3; Table C.1 Fluoroscopy Tube lead.
  const fluoroscopy = ncrp(build([equipment('f', 'rf-fluoroscopy')], [spot(2, 0)], [wall('w1', 'Pared 1', [1, -1], [1, 1], [layer('lead', 0.5)])]));
  near(fluoroscopy.secondary_mGy_per_week, 2.3);
  const f = fluoroscopy.details[0].shielded;
  near(f.transmission.secondary, 0.04633338074969707, 1e-12);
  near(f.transmission.secondary, archer(PRINTED.C1_FLUORO_PB, 0.5), 1e-12);
  near(f.secondary_mGy_per_week, 2.3 * 0.04633338074969707, 1e-12);
  assert.deepEqual([f.primary_mGy_per_week, f.transmission.primary], [0, null], 'the primary of point equipment is an explicit zero');
  assert.deepEqual(f.paths.map(p => [p.role, p.from]), [['secondary', 'equipment']]);
  assert.deepEqual(f.rows, { primary: null, secondary: 'rf-fluoro-tube' });
  near(fluoroscopy.shielded.total_mGy_per_week, 2.3 * 0.04633338074969707, 1e-12);

  // Mammography: equipment (1,1), point (1.9,2.2), d = 1.5 m, K = 80 × 0.036 / 1.5² = 1.28; a gypsum wall of 30 mm halfway (x = 1.45).
  const mammography = ncrp(build([equipment('m', 'mammography', 1, 1)], [spot(1.9, 2.2)], [wall('w1', 'Tabique', [1.45, 1], [1.45, 2.2], [layer('gypsum', 30)])]));
  near(mammography.secondary_mGy_per_week, 1.28);
  near(mammography.details[0].shielded.transmission.secondary, 0.0005257187848277499, 1e-12);
  near(mammography.details[0].shielded.transmission.secondary, archer(PRINTED.C1_MAMMO_GYPSUM, 30), 1e-12);
  near(mammography.details[0].shielded.secondary_mGy_per_week, 1.28 * 0.0005257187848277499, 1e-12);

  // CT at (0,0), point (3,0): (150 × 0.2772 + 30 × 0.1512) / 3² = 5.124. Lead 1.5 mm at x = 1.5. 140 kVp by default, 120 kVp selectable.
  const ctScene = shielding => build([equipment('t', 'ct')], [spot(3, 0)], [wall('w1', 'Pared 1', [1.5, -2], [1.5, 2], shielding)]);
  const ct140 = ncrp(ctScene([layer('lead', 1.5)]));
  near(ct140.secondary_mGy_per_week, 5.124);
  near(ct140.details[0].shielded.transmission.secondary, 0.00442664704259372, 1e-12);
  near(ct140.details[0].shielded.secondary_mGy_per_week, 5.124 * archer(PRINTED.CT140_PB, 1.5), 1e-12);
  assert.equal(ct140.details[0].shielded.rows.secondary, 'ct-140');
  const scene120 = withConfiguration(ctScene([layer('lead', 1.5)]), 't', { ncrp: editNcrpParameter(equipment('t', 'ct').ncrp, 'transmission_secondary', 'ct-120') });
  const ct120 = ncrp(scene120);
  near(ct120.secondary_mGy_per_week, 5.124);
  near(ct120.details[0].shielded.transmission.secondary, 0.004232388408248958, 1e-12);
  near(ct120.details[0].shielded.transmission.secondary, archer(PRINTED.CT120_PB, 1.5), 1e-12);
  assert.ok(ct120.details[0].shielded.transmission.secondary < ct140.details[0].shielded.transmission.secondary, '120 kVp is less transmissive than the default 140 kVp');
  // Concrete is the other CT material: 200 mm, Fig. A.3 (p. 124).
  const concrete = ncrp(ctScene([layer('concrete', 200)]));
  near(concrete.details[0].shielded.transmission.secondary, 0.0006748087984019304, 1e-12);
  near(concrete.details[0].shielded.transmission.secondary, archer(PRINTED.CT140_CONCRETE, 200), 1e-12);
  assert.deepEqual([concrete.details[0].shielded.warnings], [[]]);
  // R&F tube aimed at the floor (rf-radiographic as point equipment) uses the Rad Tube row.
  const vertical = ncrp(build([equipment('v', 'rf-radiographic')], [spot(2, 0)], [wall('w1', 'Pared 1', [1, -1], [1, 1], [layer('concrete', 100)])]));
  near(vertical.details[0].shielded.transmission.secondary, archer([3.560e-2, 1.114e-1, 6.620e-1], 100), 1e-12);
  assert.equal(vertical.details[0].shielded.primary_mGy_per_week, 0);
});

section('composite barriers: lead + concrete add as lead equivalents (larger than the naive product), in one wall or in series', () => {
  const layers = [layer('lead', '1'), layer('concrete', '50')];
  const oneWall = ncrp(buckyScene(layers)).details[0].shielded;
  const equivalentPrimary = 1 + inverse(PRINTED.B1_BUCKY_PB, archer(PRINTED.B1_BUCKY_CONCRETE, 50));
  near(oneWall.transmission.primary, archer(PRINTED.B1_BUCKY_PB, equivalentPrimary), 1e-11);
  near(oneWall.transmission.primary, 0.0012138419272049313, 1e-11);
  near(oneWall.transmission.secondary, 0.00287427754554303, 1e-11);
  near(oneWall.paths[0].leadEquivalent_mm, 1.555763451411101, 1e-11);
  near(oneWall.paths[1].leadEquivalent_mm, 1.626692323276758, 1e-11);
  assert.ok(oneWall.transmission.primary > 8 * archer(PRINTED.B1_BUCKY_PB, 1) * archer(PRINTED.B1_BUCKY_CONCRETE, 50), 'larger than the naive product');
  assert.ok(oneWall.transmission.secondary > 5 * archer(PRINTED.C1_BUCKY_PB, 1) * archer(PRINTED.C1_BUCKY_CONCRETE, 50));
  assert.deepEqual(oneWall.paths[0].barriers[0].layers, [{ material: 'lead', thickness_mm: 1 }, { material: 'concrete', thickness_mm: 50 }]);
  // The same layers on two barriers crossed in series (x = 2 and x = 2.5) give the same transmission.
  const series = build([beam('b', 'rad-bucky')], [spot(3, 0)], [wall('w1', 'Plomo', [2, -2], [2, 2], [layer('lead', 1)]), wall('w2', 'Hormigón', [2.5, -2], [2.5, 2], [layer('concrete', 50)])]);
  const seriesDetail = ncrp(series).details[0].shielded;
  near(seriesDetail.transmission.primary, oneWall.transmission.primary, 1e-12);
  assert.deepEqual(seriesDetail.paths[0].barriers.map(b => b.name), ['Plomo', 'Hormigón']);
  // Two concrete layers are one concrete barrier of 100 mm (its own fit, not two lead equivalents).
  const doubled = ncrp(buckyScene([layer('concrete', 50, 'c1'), layer('concrete', 50, 'c2')])).details[0].shielded;
  near(doubled.transmission.primary, 0.002947744053627591, 1e-12);
  near(doubled.transmission.secondary, 0.004967671642606291, 1e-12);
  assert.ok(doubled.transmission.primary > archer(PRINTED.B1_BUCKY_CONCRETE, 50) ** 2);
});

section('leaded glass behaves exactly like lead of the declared thickness (mm Pb)', () => {
  const lead = ncrp(buckyScene([layer('lead', '1.2')])).details[0].shielded;
  const glass = ncrp(buckyScene([layer('leaded-glass', '1.2')])).details[0].shielded;
  assert.deepEqual({ ...glass, paths: undefined }, { ...lead, paths: undefined });
  assert.equal(glass.paths[0].barriers[0].layers[0].material, 'leaded-glass', 'the declared material is reported');
  assert.equal(glass.paths[0].leadEquivalent_mm, 1.2);
  const mixed = ncrp(buckyScene([layer('lead', '1'), layer('leaded-glass', '0.5')])).details[0].shielded;
  near(mixed.transmission.primary, archer(PRINTED.B1_BUCKY_PB, 1.5), 1e-12);
  // Leaded glass beside concrete is a mixed stack of lead and concrete.
  const withConcrete = ncrp(buckyScene([layer('leaded-glass', '1'), layer('concrete', '50')])).details[0].shielded;
  near(withConcrete.transmission.primary, 0.0012138419272049313, 1e-11);
});

section('missing or unusable layer data leaves ONLY the shielded result pending, with the right message; unshielded stays complete', () => {
  const unshielded = ncrp(buckyScene(undefined));
  for (const [shielding, message] of [
    [[layer('lead', '')], 'Espesor pendiente en «Pared 1»'],
    [[layer('lead', '0')], 'Espesor pendiente en «Pared 1»'],
    [[layer('lead', -2)], 'Espesor pendiente en «Pared 1»'],
    [[layer('lead', 'abc')], 'Espesor pendiente en «Pared 1»'],
    [[layer('lead', null)], 'Espesor pendiente en «Pared 1»'],
    [[layer('lead', Infinity)], 'Espesor pendiente en «Pared 1»'],
    [[layer('brick', '200')], BRICK('Pared 1')],
    [[layer('other', '10')], BRICK('Pared 1')],
    [[layer('unknown-material', '10')], BRICK('Pared 1')],
    [[layer('lead', '1'), layer('brick', '200')], BRICK('Pared 1')],
  ]) {
    const output = ncrp(buckyScene(shielding));
    const tag = `${shielding[0].material} ${shielding[0].thickness_mm}`;
    assert.equal(output.status, 'complete', `${tag}: unshielded stays complete`);
    assert.deepEqual(withoutShielded(output), withoutShielded(unshielded), `${tag}: unshielded numbers untouched`);
    const detail = output.details[0].shielded;
    assert.equal(detail.status, 'incomplete', tag);
    assert.deepEqual(detail.errors, [message], tag);
    assert.deepEqual([detail.primary_mGy_per_week, detail.secondary_mGy_per_week, detail.transmission.primary, detail.transmission.secondary], [null, null, null, null], tag);
    assert.ok(detail.paths.every(path => path.transmission === null && path.leadEquivalent_mm === null), `${tag}: no path claims a transmission`);
    assert.equal(output.shielded.status, 'incomplete');
    assert.deepEqual([output.shielded.primary_mGy_per_week, output.shielded.secondary_mGy_per_week, output.shielded.total_mGy_per_week], [null, null, null]);
    assert.deepEqual(output.shielded.errors, [`b: ${message}`]);
  }
  // The blank thickness is reported with its barrier, and the overall (unshielded) status is not affected by it.
  assert.equal(evaluateShielding(buckyScene([layer('lead', '')])).shielding.declaredBarrierCount, 1);
  // CT: NCRP gives transmission data for lead and concrete only.
  const ctScene = material => build([equipment('t', 'ct')], [spot(3, 0)], [wall('w1', 'Pared 1', [1.5, -2], [1.5, 2], [layer(material, 20)])]);
  for (const material of ['gypsum', 'steel', 'plate-glass', 'wood']) {
    const output = ncrp(ctScene(material));
    assert.equal(output.status, 'complete');
    assert.deepEqual(output.details[0].shielded.errors, ['NCRP 147 solo da transmisión de TC para plomo y hormigón («Pared 1»).'], material);
    assert.equal(output.shielded.total_mGy_per_week, null);
  }
  for (const material of ['lead', 'concrete']) assert.equal(ncrp(ctScene(material)).details[0].shielded.status, 'complete', material);
  // The same materials are fine for a radiographic room (Tables B.1 and C.1 have all six).
  for (const material of ['gypsum', 'steel', 'plate-glass', 'wood']) assert.equal(ncrp(buckyScene([layer(material, 10)])).details[0].shielded.status, 'complete', material);
  // Several problems on one wall are all listed, once each.
  const many = ncrp(buckyScene([layer('lead', ''), layer('brick', '100')])).details[0].shielded;
  assert.deepEqual(many.errors, ['Espesor pendiente en «Pared 1»', BRICK('Pared 1')]);
  // A barrier without a usable geometry stops every path that needs one, and says which barrier.
  const bad = buckyScene([layer('lead', 1)]);
  bad.walls.push(wall('w2', 'Pared rota', [5, 5], [5, 5], [layer('lead', 1)]));
  assert.deepEqual(ncrp(bad).details[0].shielded.errors, ['La barrera «Pared rota» necesita dos extremos distintos y finitos.']);
  assert.equal(ncrp(bad).status, 'complete');
  // A wall that declares no layer is never traced, so even a degenerate one is irrelevant.
  const harmless = buckyScene([layer('lead', 1)]);
  harmless.walls.push(wall('w2', 'Línea', [5, 5], [5, 5]), { id: 'w3', name: 'Sin extremos', kind: 'wall', shielding: [] });
  assert.equal(ncrp(harmless).details[0].shielded.status, 'complete');
});

section('a path that touches an end of a layered barrier, runs along it, or starts or ends on it is pending with a message naming it', () => {
  const point = 'El punto de cálculo está sobre «Pared 1»: sitúalo al otro lado; NCRP 147 §4.1.2 lo coloca al menos 0,3 m detrás de la barrera.';
  const end = 'La trayectoria pasa por el extremo de «Pared 1» o a lo largo de ella; mueve ligeramente el punto.';
  const cases = [
    // Calculation point on the barrier line (t = 1): the barrier x = 2 and the point (2,0).
    { scene: build([equipment('t', 'ct')], [spot(2, 0)], [wall('w1', 'Pared 1', [2, -2], [2, 2], [layer('lead', 1)])]), message: point, label: 'point on the wall' },
    // Equipment on the barrier (t = 0).
    { scene: build([equipment('t', 'ct', 0, 0)], [spot(3, 0)], [wall('w1', 'Pared 1', [0, -2], [0, 2], [layer('lead', 1)])]),
      message: 'El equipo está sobre «Pared 1»: colócalo a un lado de la barrera.', label: 'equipment on the wall' },
    // Focus on the barrier.
    { scene: build([beam('b', 'rad-bucky', { x: 0, y: 0 }, { x: 1, y: 0 })], [spot(3, 0)], [wall('w1', 'Pared 1', [0, -2], [0, 2], [layer('lead', 1)])]),
      message: 'El foco está sobre «Pared 1»: colócalo a un lado de la barrera.', label: 'focus on the wall' },
    // Patient entrance on the barrier, point off the beam so only the secondary ray is involved.
    { scene: build([beam('b', 'rad-bucky', { x: 0, y: 0 }, { x: 1, y: 0 })], [spot(3, 3)], [wall('w1', 'Pared 1', [1, -2], [1, 2], [layer('lead', 1)])]),
      message: 'La entrada al paciente está sobre «Pared 1»: colócala a un lado de la barrera.', label: 'patient entrance on the wall' },
    // The ray passes exactly through an end of the barrier.
    { scene: build([equipment('t', 'ct')], [spot(3, 0)], [wall('w1', 'Pared 1', [2, 0], [2, 2], [layer('lead', 1)])]), message: end, label: 'through the end of the wall' },
    // The ray runs along the barrier.
    { scene: build([equipment('t', 'ct')], [spot(3, 0)], [wall('w1', 'Pared 1', [1, 0], [2, 0], [layer('lead', 1)])]), message: end, label: 'along the wall' },
  ];
  for (const { scene, message, label } of cases) {
    const output = ncrp(scene);
    assert.equal(output.status, 'complete', `${label}: the unshielded result does not depend on the drawing`);
    const detail = output.details[0].shielded;
    assert.equal(detail.status, 'incomplete', label);
    assert.ok(detail.errors.includes(message), `${label}: ${JSON.stringify(detail.errors)}`);
    assert.equal(output.shielded.total_mGy_per_week, null, label);
    // The same drawing with no layer on the barrier is not a problem: nothing attenuates and B = 1.
    for (const none of [undefined, []]) {
      const free = ncrp({ ...scene, walls: scene.walls.map(w => ({ ...w, ...(none ? { shielding: none } : { shielding: undefined }) })) });
      assert.equal(free.details[0].shielded.status, 'complete', `${label}: a barrier without layers is irrelevant`);
      assert.deepEqual(free.details[0].shielded.errors, []);
      assert.equal(free.shielded.total_mGy_per_week, free.total_mGy_per_week);
    }
  }
  // Two layered barriers that meet at a corner the ray passes through are both named.
  const corner = ncrp(build([equipment('t', 'ct')], [spot(3, 0)], [wall('w1', 'Pared 1', [2, 0], [2, 2], [layer('lead', 1)]), wall('w2', 'Pared 2', [2, 0], [4, 0], [layer('lead', 1)])]));
  assert.equal(corner.details[0].shielded.errors.length, 2);
});

section('x_max and T_min: reported as conservative warnings, and the shielded result stays complete', () => {
  // 5 mm Pb exceeds the 3 mm of the lead axis (Figs. B.2 and C.2).
  const clamped = ncrp(buckyScene([layer('lead', 5)]));
  const detail = clamped.details[0].shielded;
  assert.deepEqual([detail.status, detail.errors, detail.warnings], ['complete', [], [CLAMPED]]);
  near(detail.transmission.primary, archer(PRINTED.B1_BUCKY_PB, 3), 1e-12);
  near(detail.transmission.secondary, archer(PRINTED.C1_BUCKY_PB, 3), 1e-12);
  assert.equal(detail.paths[0].leadEquivalent_mm, 3);
  assert.deepEqual(clamped.shielded.warnings, [`b: ${CLAMPED}`]);
  assert.equal(clamped.shielded.status, 'complete');
  // Exactly at the limit is inside the range.
  assert.deepEqual(ncrp(buckyScene([layer('lead', 3)])).details[0].shielded.warnings, []);
  // Mammography: any lead beyond 0.28 mm is below the 1e-6 of Fig. C.2, so B is floored there.
  const mammography = ncrp(build([equipment('m', 'mammography', 1, 1)], [spot(1.9, 2.2)], [wall('w1', 'Pared 1', [1.45, 1], [1.45, 2.2], [layer('lead', 1)])]));
  const floored = mammography.details[0].shielded;
  assert.deepEqual([floored.status, floored.errors, floored.warnings, floored.transmission.secondary], ['complete', [], [FLOORED], 1e-6]);
  near(floored.secondary_mGy_per_week, 1.28 * 1e-6, 1e-12);
  assert.equal(floored.paths[0].leadEquivalent_mm, 1);
  // Both limits at once: lead 5 mm + concrete beyond the plotted thickness of a CT curve.
  const both = ncrp(build([equipment('t', 'ct')], [spot(3, 0)], [wall('w1', 'Pared 1', [1.5, -2], [1.5, 2], [layer('lead', 5), layer('concrete', 400)])])).details[0].shielded;
  assert.equal(both.status, 'complete');
  assert.deepEqual(both.warnings.sort(), [CLAMPED, FLOORED].sort());
  assert.ok(both.transmission.secondary >= 1e-4 && both.transmission.secondary <= archer(PRINTED.CT140_PB, 3) * 1.0000001);
});

section('barriers without layers, empty drawings and exact zero contributions: shielded = unshielded, and zero needs no path', () => {
  const plain = buckyScene(undefined);
  const detail = ncrp(plain).details[0].shielded;
  assert.deepEqual([detail.status, detail.errors, detail.warnings, detail.transmission], ['complete', [], [], { primary: 1, secondary: 1 }]);
  assert.deepEqual([detail.primary_mGy_per_week, detail.secondary_mGy_per_week], [ncrp(plain).primary_mGy_per_week, ncrp(plain).secondary_mGy_per_week]);
  for (const path of detail.paths) assert.deepEqual([path.barriers, path.leadEquivalent_mm, path.transmission], [[], 0, 1]);
  assert.equal(ncrp(plain).shielded.total_mGy_per_week, ncrp(plain).total_mGy_per_week);
  assert.deepEqual(evaluateShielding(plain).shielding, { declaredBarrierCount: 0, model: TRANSMISSION_MODEL });
  assert.equal(evaluateShielding({ ...plain, walls: undefined }).shielding.declaredBarrierCount, 0, 'a scene without a wall list is fine');
  assert.equal(evaluateShielding({ ...plain, walls: [wall('w1', 'A', [2, -2], [2, 2], []), wall('w2', 'B', [2.5, -2], [2.5, 2], [layer('lead', 1)])] }).shielding.declaredBarrierCount, 1);
  // Zero workload: explicit zeros, no paths, and no complaint even if a blank barrier lies on every ray.
  const idle = withConfiguration(buckyScene([layer('lead', '')]), 'b', { ncrp: editNcrpParameter(beam('b', 'rad-bucky').ncrp, 'patients_per_week', '0') });
  const zero = ncrp(idle);
  assert.equal(zero.status, 'complete');
  assert.deepEqual([zero.details[0].shielded.status, zero.details[0].shielded.primary_mGy_per_week, zero.details[0].shielded.secondary_mGy_per_week,
    zero.details[0].shielded.paths, zero.details[0].shielded.errors], ['complete', 0, 0, [], []]);
  assert.deepEqual(zero.details[0].shielded.transmission, { primary: null, secondary: null });
  assert.deepEqual([zero.shielded.status, zero.shielded.total_mGy_per_week], ['complete', 0]);
  // An idle point-equipment workload too, and a zero N does not even need a transmission row.
  const idleCt = ncrp(build([equipment('t', 'ct')], [spot(3, 0)], [wall('w1', 'Pared 1', [1.5, -2], [1.5, 2], [layer('brick', '')])]));
  assert.equal(idleCt.details[0].shielded.status, 'incomplete');
  const noRow = withConfiguration(plain, 'b', { ncrp: { ...beam('b', 'rad-bucky').ncrp, patients_per_week: 0, transmission_primary: undefined, transmission_secondary: undefined } });
  assert.equal(ncrp(noRow).details[0].shielded.status, 'complete');
  // A missing or unknown NCRP row makes the contribution pending, even with no layer on the way: B = 1 never comes from a missing table.
  const stripped = (patch) => withConfiguration(plain, 'b', { ncrp: { ...beam('b', 'rad-bucky').ncrp, ...patch } });
  const noPrimary = ncrp(stripped({ transmission_primary: undefined })).details[0].shielded;
  assert.equal(noPrimary.status, 'incomplete');
  assert.deepEqual(noPrimary.errors, ['Falta la fila de transmisión primaria de NCRP 147 en este perfil: restaura el perfil NCRP.']);
  assert.equal(noPrimary.secondary_mGy_per_week, ncrp(plain).secondary_mGy_per_week, 'the secondary, which has its row, is still attenuated');
  const noSecondary = ncrp(stripped({ transmission_secondary: '   ' })).details[0].shielded;
  assert.deepEqual(noSecondary.errors, ['Falta la fila de transmisión secundaria de NCRP 147 en este perfil: restaura el perfil NCRP.']);
  const unknown = ncrp(stripped({ transmission_secondary: 'ct-140', transmission_primary: 'nope' })).details[0].shielded;
  assert.deepEqual(unknown.errors, ['La fila de transmisión «nope» no existe en NCRP 147: restaura el perfil NCRP.']);
  assert.equal(ncrp(stripped({ transmission_primary: 'rf-fluoro-tube' })).details[0].shielded.status, 'incomplete', 'a Table C.1-only row is not a primary row');
  // Manual NCRP data with no rows at all (as in the older fixtures) is complete unshielded and pending shielded.
  const manual = withConfiguration(plain, 'b', { ncrp: { ...beam('b', 'rad-bucky').ncrp, transmission_primary: undefined, transmission_secondary: undefined } });
  assert.equal(ncrp(manual).status, 'complete');
  assert.equal(ncrp(manual).shielded.status, 'incomplete');
});

section('the shielded method result needs a complete unshielded method and every detail complete', () => {
  // Two orientations: b1 crosses a lead wall, b2 a brick wall. Walls: lead x = 2 (y 0.5–1.8) is crossed only by b1's rays,
  // brick x = 2 (y 3–4.2) only by b2's rays; the point is (3, 2.5).
  const scene = build([beam('b1', 'rad-bucky', { x: 0, y: 0 }, { x: 1, y: 0 }), beam('b2', 'rad-bucky', { x: 0, y: 5 }, { x: 1, y: 5 })], [spot(3, 2.5)], [
    wall('w1', 'Plomo 1', [2, 0.5], [2, 1.8], [layer('lead', 1)]), wall('w2', 'Ladrillo 1', [2, 3], [2, 4.2], [layer('brick', 200)])]);
  const output = ncrp(scene);
  assert.equal(output.status, 'complete');
  assert.deepEqual(output.details.map(d => d.shielded.status), ['complete', 'incomplete']);
  assert.deepEqual(output.details[1].shielded.errors, [BRICK('Ladrillo 1')]);
  assert.deepEqual([output.shielded.status, output.shielded.primary_mGy_per_week, output.shielded.secondary_mGy_per_week, output.shielded.total_mGy_per_week], ['incomplete', null, null, null]);
  assert.deepEqual(output.shielded.errors, [`b2: ${BRICK('Ladrillo 1')}`]);
  // b1's own shielded values are complete and attenuated; b2's are not invented.
  assert.equal(typeof output.details[0].shielded.primary_mGy_per_week, 'number');
  assert.equal(output.details[1].shielded.secondary_mGy_per_week, null);
  assert.equal(output.details[1].primaryApplies, false);
  assert.equal(output.details[1].shielded.primary_mGy_per_week, 0, 'b2 has no primary at this point: an exact zero needs no path, so only its secondary is pending');
  // Replace the brick by concrete: now everything is complete and the method adds both details.
  const fixed = { ...scene, walls: [scene.walls[0], { ...scene.walls[1], shielding: [layer('concrete', 200)] }] };
  const done = ncrp(fixed);
  assert.equal(done.shielded.status, 'complete');
  near(done.shielded.total_mGy_per_week, done.details.reduce((sum, d) => sum + d.shielded.primary_mGy_per_week + d.shielded.secondary_mGy_per_week, 0), 1e-14);
  // A point whose unshielded NCRP result is incomplete (blank occupancy) is pending shielded too, with the reason.
  const blank = { ...scene, points: [{ ...scene.points[0], ncrp_occupancy: '' }] };
  const pending = ncrp(blank);
  assert.equal(pending.status, 'incomplete');
  assert.equal(pending.shielded.status, 'incomplete');
  assert.deepEqual(pending.shielded.errors, [`b1: ${PENDING}`, `b2: ${PENDING}`]);
  assert.deepEqual(pending.details.map(d => d.shielded.errors), [[PENDING], [PENDING]]);
  assert.equal(pending.shielded.total_mGy_per_week, null);
  // The unshielded method can be incomplete although every detail is complete: here the two orientations are each finite but
  // their primaries (2.3 × 5e305 / 0.1² = 1.15e308 each) overflow when added. The shielded values (a lead wall at x = 0.05
  // between focus and point) would add up fine, but without a complete unshielded method they are not offered.
  const huge = { ...scene };
  huge.configurations = scene.configurations.map(c => ({ ...c, source: { x: 0, y: 0 }, target: { x: 1, y: 0 }, patient: { x: 1, y: 0 },
    ncrp: editNcrpParameter(c.ncrp, 'patients_per_week', 5e305) }));
  huge.points = [spot(0.1, 0)];
  huge.walls = [wall('w1', 'Pared 1', [0.05, -1], [0.05, 1], [layer('lead', 1)])];
  const overflow = ncrp(huge);
  assert.deepEqual(overflow.details.map(d => d.status), ['complete', 'complete']);
  assert.equal(overflow.status, 'incomplete');
  assert.deepEqual(overflow.details.map(d => d.shielded.status), ['complete', 'complete']);
  assert.ok(overflow.details.every(d => d.shielded.primary_mGy_per_week > 1e305), 'each shielded detail is a finite number');
  assert.deepEqual([overflow.shielded.status, overflow.shielded.total_mGy_per_week, overflow.shielded.primary_mGy_per_week], ['incomplete', null, null]);
  assert.deepEqual(overflow.shielded.errors, [PENDING]);
  // No configuration at all: nothing to attenuate, and the reason is stated.
  const empty = ncrp({ ...scene, configurations: [] });
  assert.deepEqual([empty.shielded.status, empty.shielded.total_mGy_per_week, empty.shielded.errors], ['incomplete', null, [PENDING]]);
  // The shielded totals of a scene with several points are per point.
  const two = { ...fixed, points: [spot(3, 2.5, 'p1'), spot(3.5, 2.5, 'p2')] };
  const both = evaluateShielding(two).points;
  assert.deepEqual(both.map(p => p.ncrp.shielded.status), ['complete', 'complete']);
  assert.notEqual(both[0].ncrp.shielded.total_mGy_per_week, both[1].ncrp.shielded.total_mGy_per_week);
});

section('two layered walls drawn over each other: both layers add, with a warning (what the opening rule does not resolve)', () => {
  const scene = build([equipment('t', 'ct')], [spot(3, 0)], [wall('w1', 'Pared 1', [2, -2], [2, 2], [layer('lead', 1)]), wall('w2', 'Pared 2', [2, -0.5], [2, 0.5], [layer('lead', 0.5)])]);
  const detail = ncrp(scene).details[0].shielded;
  assert.equal(detail.status, 'complete');
  near(detail.transmission.secondary, archer(PRINTED.CT140_PB, 1.5), 1e-12);
  assert.deepEqual(detail.warnings, [COINCIDENT]);
  assert.deepEqual(detail.paths[0].notes, [], 'a wall never replaces a wall');
  // Barriers crossed at different places do not warn.
  const apart = build([equipment('t', 'ct')], [spot(3, 0)], [wall('w1', 'Pared 1', [1, -2], [1, 2], [layer('lead', 1)]), wall('w2', 'Pared 2', [2, -2], [2, 2], [layer('lead', 0.5)])]);
  assert.deepEqual(ncrp(apart).details[0].shielded.warnings, []);
});

// ----------------------------------------------------------------------------------------------------------
// Doors and windows are separate segments drawn near their wall: "una puerta o ventana sustituye a la pared en su vano".
// One CT ray (0,0) → (3,0) across a lead wall at x = 2 (default curve: CT 140 kVp lead, Fig. A.2 inset, p. 123).
// ----------------------------------------------------------------------------------------------------------

const ray = (walls, [x1, y1] = [0, 0], [x2, y2] = [3, 0]) => build([equipment('t', 'ct', x1, y1)], [spot(x2, y2)], walls);
const lead = x => archer(PRINTED.CT140_PB, x);
const shieldedOf = scene => ncrp(scene).details[0].shielded;
const leadWall = thickness => wall('w1', 'Pared 1', [2, -2], [2, 2], [layer('lead', thickness)]);
// A door of 1 m centred on the wall line at x = 2 + offset and rotated by `degrees` from the wall direction about (2 + offset, 0).
const doorAt = (offset, degrees = 0, shielding, kind = 'door', name = 'Puerta 1') => {
  const r = degrees * Math.PI / 180;
  return opening(kind, 'o1', name, [2 + offset - 0.5 * Math.sin(r), -0.5 * Math.cos(r)], [2 + offset + 0.5 * Math.sin(r), 0.5 * Math.cos(r)], shielding);
};

section('a door or window over a layered wall replaces it in its opening: unshielded without layers, its own layers otherwise', () => {
  near(shieldedOf(ray([leadWall(1)])).transmission.secondary, lead(1), 1e-12);
  assert.equal(OPENING_REPLACEMENT_DISTANCE_M, 0.2);
  assert.equal(OPENING_REPLACEMENT_ANGLE_DEG, 10);
  // A door (or window) without layers over the lead wall on the ray: B = 1, so shielded = unshielded; the unshielded result is untouched.
  for (const [kind, name, shielding] of [['door', 'Puerta 1', undefined], ['window', 'Ventana 1', []]]) {
    const scene = ray([leadWall(1), doorAt(0, 0, shielding, kind, name)]);
    const output = ncrp(scene);
    const detail = output.details[0].shielded;
    assert.equal(output.status, 'complete');
    assert.deepEqual(withoutShielded(result(scene)), withoutShielded(result(ray([leadWall(1)]))), `${name}: the unshielded result does not depend on the drawing`);
    assert.deepEqual([detail.status, detail.errors, detail.warnings], ['complete', [], []], name);
    assert.equal(detail.transmission.secondary, 1, name);
    assert.equal(detail.secondary_mGy_per_week, output.secondary_mGy_per_week, `${name}: shielded = unshielded`);
    assert.deepEqual(detail.paths.map(path => path.notes), [[NOTE(name, 'Pared 1')]], name);
    // The opening that replaced the wall is listed, empty; the wall it replaced is not.
    assert.deepEqual(detail.paths[0].barriers, [{ barrierId: 'o1', name, layers: [] }], name);
    assert.deepEqual([detail.paths[0].leadEquivalent_mm, detail.paths[0].transmission], [0, 1], name);
    assert.equal(output.shielded.total_mGy_per_week, output.total_mGy_per_week, name);
  }
  // A door with its own layers: only those apply, 2 mm Pb, not the wall's 1 mm and not 3 mm.
  const door2 = shieldedOf(ray([leadWall(1), doorAt(0, 0, [layer('lead', 2)])]));
  near(door2.transmission.secondary, lead(2), 1e-12);
  assert.ok(Math.abs(door2.transmission.secondary / lead(3) - 1) > 0.01 && Math.abs(door2.transmission.secondary / lead(1) - 1) > 0.01);
  assert.deepEqual(door2.paths[0].barriers, [{ barrierId: 'o1', name: 'Puerta 1', layers: [{ material: 'lead', thickness_mm: 2 }] }]);
  assert.deepEqual(door2.paths[0].notes, [NOTE('Puerta 1', 'Pared 1')]);
  assert.deepEqual(door2.warnings, [], 'no coincident-crossing warning for what the rule resolves');
  // Also when the door is thinner than the wall: the opening is what it is.
  near(shieldedOf(ray([leadWall(3), doorAt(0, 0, [layer('lead', 0.5)])])).transmission.secondary, lead(0.5), 1e-12);
  // The layers of the replaced wall do not apply, so a blank wall thickness is no problem there; a blank door thickness is.
  const blankWall = shieldedOf(ray([wall('w1', 'Pared 1', [2, -2], [2, 2], [layer('lead', '')]), doorAt(0)]));
  assert.deepEqual([blankWall.status, blankWall.errors, blankWall.transmission.secondary], ['complete', [], 1]);
  assert.deepEqual(shieldedOf(ray([leadWall(1), doorAt(0, 0, [layer('lead', '')])])).errors, ['Espesor pendiente en «Puerta 1»']);
  // A wall with no `kind` is a wall; two walls within the tolerance, drawn as the two faces of a thick wall, are both opened.
  const bare = { ...leadWall(1) }; delete bare.kind;
  assert.equal(shieldedOf(ray([bare, doorAt(0)])).transmission.secondary, 1);
  const thick = shieldedOf(ray([leadWall(1), wall('w2', 'Pared 2', [2.15, -2], [2.15, 2], [layer('lead', 1)]), doorAt(0.08)]));
  assert.equal(thick.transmission.secondary, 1);
  assert.deepEqual(thick.paths[0].notes, [NOTE('Puerta 1', 'Pared 1'), NOTE('Puerta 1', 'Pared 2')]);
  // Two openings (doors and windows never replace each other) at the same place stack, with the coincident warning.
  const twin = shieldedOf(ray([leadWall(1), doorAt(0, 0, [layer('lead', 0.5)]), opening('window', 'o2', 'Ventana 1', [2, -0.5], [2, 0.5], [layer('lead', 0.5)])]));
  near(twin.transmission.secondary, lead(1), 1e-12);
  assert.deepEqual(twin.warnings, [COINCIDENT]);
});

section('an opening replaces the wall only within 0.20 m along the ray and parallel within 10°', () => {
  // Distance: a door drawn 5 cm or 19 cm off the wall line, on either side, and parallel, still replaces; 21 cm off does not.
  for (const [offset, replaces] of [[0, true], [0.05, true], [-0.05, true], [0.19, true], [-0.19, true], [0.21, false], [-0.21, false], [0.5, false]]) {
    const detail = shieldedOf(ray([leadWall(1), doorAt(offset)]));
    assert.equal(detail.status, 'complete', `offset ${offset}`);
    if (replaces) {
      assert.equal(detail.transmission.secondary, 1, `offset ${offset}`);
      assert.deepEqual(detail.paths[0].notes, [NOTE('Puerta 1', 'Pared 1')], `offset ${offset}`);
    } else {
      near(detail.transmission.secondary, lead(1), 1e-12, `offset ${offset}`);
      assert.deepEqual(detail.paths[0].notes, [], `offset ${offset}`);
      assert.deepEqual(detail.paths[0].barriers.map(barrier => barrier.name), ['Pared 1'], 'an unlayered opening that opens nothing is not listed');
    }
  }
  // Angle: a door rotated 9° about the crossing still replaces; 11° and more do not (the wall counts, and a layered door counts too).
  for (const [degrees, replaces] of [[0, true], [5, true], [9, true], [11, false], [30, false], [60, false]]) {
    const unlayered = shieldedOf(ray([leadWall(1), doorAt(0, degrees)]));
    if (replaces) assert.equal(unlayered.transmission.secondary, 1, `${degrees}°`);
    else {
      near(unlayered.transmission.secondary, lead(1), 1e-12, `${degrees}°`);
      assert.deepEqual([unlayered.paths[0].notes, unlayered.warnings], [[], []], `${degrees}°: nothing is opened and a door without layers adds nothing`);
    }
    const layered = shieldedOf(ray([leadWall(1), doorAt(0, degrees, [layer('lead', 0.5)])]));
    if (replaces) near(layered.transmission.secondary, lead(0.5), 1e-12, `${degrees}°`);
    else {
      // Both count: lead 1 + lead 0.5 add as one lead barrier. They cross at the same point, which the rule does not resolve: warning.
      near(layered.transmission.secondary, lead(1.5), 1e-12, `${degrees}°`);
      assert.deepEqual([layered.paths[0].notes, layered.warnings], [[], [COINCIDENT]], `${degrees}°`);
    }
  }
  // The distance is measured ALONG THE RAY: a door 5 cm off the wall replaces for a ray that crosses both at 30° (0.10 m apart)
  // but not for a ray that grazes them at 10° (0.29 m apart).
  for (const [degrees, replaces] of [[30, true], [10, false]]) {
    const r = degrees * Math.PI / 180;
    // The ray goes through the door at (2.05, 0), 0.5 m after its start, and 1 m long.
    const from = [2.05 - 0.5 * Math.sin(r), -0.5 * Math.cos(r)];
    const to = [from[0] + Math.sin(r), from[1] + Math.cos(r)];
    const detail = shieldedOf(ray([leadWall(1), doorAt(0.05)], from, to));
    assert.equal(detail.status, 'complete', `${degrees}°`);
    if (replaces) assert.equal(detail.transmission.secondary, 1, `${degrees}° ray`);
    else near(detail.transmission.secondary, lead(1), 1e-12, `${degrees}° ray`);
  }
});

section('what the opening rule leaves alone: perpendicular walls at a corner, rays that miss the opening, touched ends', () => {
  // A wall perpendicular to the door, crossed 11 cm further along the ray (a corner): it still counts; the wall under the door does not.
  // Ray (1,-0.5) → (3,0.5): it crosses the door and the wall at (2,0) and the perpendicular wall y = 0.05 at (2.1, 0.05).
  const corner = shieldedOf(ray([leadWall(1), wall('w2', 'Pared 2', [2, 0.05], [4, 0.05], [layer('lead', 0.5)]), doorAt(0)], [1, -0.5], [3, 0.5]));
  assert.equal(corner.status, 'complete');
  near(corner.transmission.secondary, lead(0.5), 1e-12);
  assert.deepEqual(corner.paths[0].notes, [NOTE('Puerta 1', 'Pared 1')]);
  assert.deepEqual(corner.paths[0].barriers, [{ barrierId: 'o1', name: 'Puerta 1', layers: [] }, { barrierId: 'w2', name: 'Pared 2', layers: [{ material: 'lead', thickness_mm: 0.5 }] }]);
  // Another layered wall through the very same point but 30° off (not parallel) counts alone, and the door without layers adds nothing: no warning.
  const slanted = wall('w2', 'Pared 2', [2 - 0.25, -0.4330127018922193], [2 + 0.25, 0.4330127018922193], [layer('lead', 0.5)]);
  const through = shieldedOf(ray([leadWall(1), slanted, doorAt(0)]));
  near(through.transmission.secondary, lead(0.5), 1e-12);
  assert.deepEqual([through.paths[0].notes, through.warnings], [[NOTE('Puerta 1', 'Pared 1')], []]);
  assert.deepEqual(through.paths[0].barriers.map(barrier => barrier.name).sort(), ['Pared 2', 'Puerta 1']);
  // A ray that crosses the wall away from the door, or the opening 0.5 m along the ray from the wall: the wall counts, the door is not listed.
  for (const scene of [ray([leadWall(1), doorAt(0)], [0, 1], [3, 1]), ray([leadWall(1), doorAt(0.5)]), ray([leadWall(1), doorAt(0, 0, undefined, 'window', 'Ventana 1')], [0, 1.2], [3, 1.2])]) {
    const detail = shieldedOf(scene);
    near(detail.transmission.secondary, lead(1), 1e-12);
    assert.deepEqual([detail.paths[0].notes, detail.paths[0].barriers.map(barrier => barrier.name), detail.warnings], [[], ['Pared 1'], []]);
  }
  // A layered opening that the path touches at its end is pending, like any layered barrier; an unlayered one is when it could open a wall that counts.
  const end = name => `La trayectoria pasa por el extremo de «${name}» o a lo largo de ella; mueve ligeramente el punto.`;
  const touching = (shielding, from = [2, 0], to = [2, 1]) => shieldedOf(ray([leadWall(1), opening('door', 'o1', 'Puerta 1', from, to, shielding)]));
  assert.deepEqual(touching([layer('lead', 1)]).errors, [end('Puerta 1')]);
  assert.deepEqual([touching(undefined).status, touching(undefined).errors], ['incomplete', [end('Puerta 1')]]);
  assert.deepEqual([touching([]).status, touching([]).errors], ['incomplete', [end('Puerta 1')]]);
  // Touched but nothing to open: 0.5 m away along the ray, or 45° to the wall. The wall counts and the result is complete.
  for (const [from, to] of [[[2.5, 0], [2.5, 1]], [[2.05, 0], [2.55, 0.5]]]) {
    const detail = touching(undefined, from, to);
    assert.equal(detail.status, 'complete', JSON.stringify(from));
    near(detail.transmission.secondary, lead(1), 1e-12);
  }
  // Openings matter only next to a layered wall: with no layered wall they are never traced (not even a touched or invalid one).
  const lonely = shieldedOf(ray([opening('door', 'o1', 'Puerta 1', [2, 0], [2, 1]), opening('window', 'o2', 'Ventana 1', [2, 2], [2, 2])]));
  assert.deepEqual([lonely.status, lonely.transmission.secondary, lonely.paths[0].barriers, lonely.paths[0].notes], ['complete', 1, [], []]);
  // An invalid (zero-length) opening without layers is ignored; with layers it is an error, as for any barrier.
  assert.equal(shieldedOf(ray([leadWall(1), opening('door', 'o1', 'Puerta 1', [2, 0], [2, 0])])).status, 'complete');
  assert.match(shieldedOf(ray([leadWall(1), opening('door', 'o1', 'Puerta 1', [2, 0], [2, 0], [layer('lead', 1)])])).errors[0], /necesita dos extremos distintos y finitos/);
  // Declared barriers count only what has layers.
  assert.equal(evaluateShielding(ray([leadWall(1), doorAt(0), opening('window', 'o2', 'Ventana 1', [2, 1], [2, 1.5], [])])).shielding.declaredBarrierCount, 1);
  assert.equal(evaluateShielding(ray([leadWall(1), doorAt(0, 0, [layer('lead', 1)])])).shielding.declaredBarrierCount, 2);
});

// ----------------------------------------------------------------------------------------------------------
// CSN: an "Archer check" with NCRP's data at the profile voltage, not the graphs of GS 5.11
// ----------------------------------------------------------------------------------------------------------

const csnBase = (walls, preset = 'radiography-100', point = spot(3, 0)) => applyCsnPreset(build([beam('b', 'rad-bucky')], [point], walls), preset);

section('CSN Archer check: primary and scatter use Table A.1 at the profile kVp, leakage the exponential with α(150 kVp)', () => {
  // Unshielded (csn presets suite): focus-point 3 m, focus-patient 1 m, patient-point 2 m, 20 cm field, T = 1.
  const wallAt = shielding => [wall('w1', 'Pared 1', [2, -2], [2, 2], shielding)];
  for (const [preset, A1, primary, scatter, leakage] of [
    ['radiography-100', PRINTED.A1_100_PB, 1600 / 9, 0.8, 160 / 2700],
    ['radiography-125', PRINTED.A1_125_PB, 1200 / 9, 0.6, 80 / 2160],
    ['radiography-150', PRINTED.A1_150_PB, 800 / 9, 0.4, 40 / 1800],
  ]) {
    const output = csn(csnBase(wallAt([layer('lead', '0.5')]), preset));
    assert.equal(output.status, 'complete', preset);
    near(output.primary_mGy_per_week, primary);
    near(output.scatter_mGy_per_week, scatter);
    near(output.leakage_mGy_per_week, leakage);
    const detail = output.details[0].shielded;
    assert.deepEqual([detail.status, detail.errors, detail.warnings], ['complete', [], []], preset);
    const transmission = archer(A1, 0.5);
    const exponential = Math.exp(-1.757 * 0.5); // Table A.1, 150 kVp, lead α = 1.757 mm⁻¹ (p. 119), for every profile
    near(detail.transmission.primary, transmission, 1e-12, preset);
    near(detail.transmission.scatter, transmission, 1e-12, preset);
    near(detail.transmission.leakage, exponential, 1e-12, preset);
    near(detail.primary_mGy_per_week, primary * transmission, 1e-12, preset);
    near(detail.scatter_mGy_per_week, scatter * transmission, 1e-12, preset);
    near(detail.leakage_mGy_per_week, leakage * exponential, 1e-12, preset);
    assert.equal(detail.kvp, Number(preset.slice(-3)));
    assert.deepEqual(detail.paths.map(p => [p.role, p.from]), [['primary', 'focus'], ['scatter', 'patient'], ['leakage', 'focus']], preset);
    assert.deepEqual(detail.paths.map(p => p.leadEquivalent_mm), [0.5, 0.5, null], 'the exponential has no lead equivalent');
    near(output.shielded.total_mGy_per_week, detail.primary_mGy_per_week + detail.scatter_mGy_per_week + detail.leakage_mGy_per_week, 1e-14, preset);
  }
  // Table A.1 at 100 kVp lead, 0.5 mm: Python gives 0.036596222950773194; at 125 and 150 kVp 0.05568715491337684 and 0.07540948820826389.
  near(csn(csnBase(wallAt([layer('lead', 0.5)]), 'radiography-100')).details[0].shielded.transmission.primary, 0.036596222950773194, 1e-12);
  near(csn(csnBase(wallAt([layer('lead', 0.5)]), 'radiography-125')).details[0].shielded.transmission.primary, 0.05568715491337684, 1e-12);
  near(csn(csnBase(wallAt([layer('lead', 0.5)]), 'radiography-150')).details[0].shielded.transmission.primary, 0.07540948820826389, 1e-12);
  // The CSN unshielded numbers are exactly those of the same scene without walls.
  assert.deepEqual(withoutShielded(csn(csnBase(wallAt([layer('lead', 1)])))), withoutShielded(csn(csnBase(wallAt(undefined)))));
});

section('CSN paths: the scatter leaves the patient, the leakage and primary the focus; each is attenuated only by what its own ray crosses', () => {
  // Point (3,3) is out of the beam (primary 0). Wall A crosses only the patient → point ray, wall B only the focus → point ray.
  const scene = (a, b) => csnBase([wall('wa', 'Pared A', [2, 0.8], [2, 1.9], a ? [layer('lead', a)] : undefined), wall('wb', 'Pared B', [1, 0.5], [1, 1.5], b ? [layer('lead', b)] : undefined)], 'radiography-100', spot(3, 3));
  const onlyA = csn(scene(1, undefined));
  assert.equal(onlyA.primary_mGy_per_week, 0);
  assert.deepEqual([onlyA.details[0].shielded.primary_mGy_per_week, onlyA.details[0].shielded.transmission.primary], [0, null]);
  near(onlyA.details[0].shielded.transmission.scatter, archer(PRINTED.A1_100_PB, 1), 1e-12);
  assert.equal(onlyA.details[0].shielded.transmission.leakage, 1);
  assert.equal(onlyA.details[0].shielded.leakage_mGy_per_week, onlyA.leakage_mGy_per_week);
  const onlyB = csn(scene(undefined, 2));
  assert.equal(onlyB.details[0].shielded.transmission.scatter, 1);
  near(onlyB.details[0].shielded.transmission.leakage, Math.exp(-1.757 * 2), 1e-12);
  near(onlyB.details[0].shielded.leakage_mGy_per_week, onlyB.leakage_mGy_per_week * Math.exp(-1.757 * 2), 1e-12);
  // A composite wall, CSN: lead + concrete through Table A.1 at 100 kVp as lead equivalents; leakage adds the exponents.
  const composite = csn(csnBase([wall('w1', 'Pared 1', [2, -2], [2, 2], [layer('lead', 1), layer('concrete', 50)])])).details[0].shielded;
  const concrete100 = [3.925e-2, 8.567e-2, 4.273e-1]; // Table A.1, 100 kVp, concrete, p. 119
  const equivalent = 1 + inverse(PRINTED.A1_100_PB, archer(concrete100, 50));
  near(composite.transmission.primary, archer(PRINTED.A1_100_PB, equivalent), 1e-11);
  near(composite.transmission.leakage, Math.exp(-(1.757 * 1 + 3.243e-2 * 50)), 1e-12);
});

section('CSN: a window over the lead wall opens it for primary, scatter and leakage alike', () => {
  const walls = windowShielding => [wall('w1', 'Pared 1', [2, -2], [2, 2], [layer('lead', 1)]),
    opening('window', 'o1', 'Ventana 1', [2, -0.5], [2, 0.5], windowShielding)];
  const open = csn(csnBase(walls(undefined)));
  const detail = open.details[0].shielded;
  assert.equal(open.status, 'complete');
  assert.deepEqual([detail.status, detail.errors, detail.warnings], ['complete', [], []]);
  assert.deepEqual(detail.transmission, { primary: 1, scatter: 1, leakage: 1 });
  assert.deepEqual([detail.primary_mGy_per_week, detail.scatter_mGy_per_week, detail.leakage_mGy_per_week],
    [open.primary_mGy_per_week, open.scatter_mGy_per_week, open.leakage_mGy_per_week]);
  assert.deepEqual(detail.paths.map(path => path.notes), [[NOTE('Ventana 1', 'Pared 1')], [NOTE('Ventana 1', 'Pared 1')], [NOTE('Ventana 1', 'Pared 1')]]);
  // With its own 0.5 mm Pb the window decides: Table A.1 at 100 kVp for primary and scatter, the exponential for leakage.
  const glazed = csn(csnBase(walls([layer('lead', 0.5)]))).details[0].shielded;
  near(glazed.transmission.primary, archer(PRINTED.A1_100_PB, 0.5), 1e-12);
  near(glazed.transmission.scatter, archer(PRINTED.A1_100_PB, 0.5), 1e-12);
  near(glazed.transmission.leakage, Math.exp(-1.757 * 0.5), 1e-12);
});

section('CSN needs a supported kVp: manual data without one leaves only CSN shielded pending; NCRP is unaffected', () => {
  const wallAt = [wall('w1', 'Pared 1', [2, -2], [2, 2], [layer('lead', 1)])];
  const scene = csnBase(wallAt);
  const message = 'La comprobación Archer necesita 100, 125 o 150 kVp.';
  for (const kvp of [undefined, '', null, 90, 110, 200, 'abc', true, NaN, ' ']) {
    const manual = withConfiguration(scene, 'b', { csn: { ...scene.configurations[0].csn, kvp } });
    const output = csn(manual);
    assert.equal(output.status, 'complete', `kvp ${kvp}: the unshielded CSN result is complete`);
    const detail = output.details[0].shielded;
    assert.equal(detail.status, 'incomplete', `kvp ${kvp}`);
    assert.ok(detail.errors.includes(message), `kvp ${kvp}: ${JSON.stringify(detail.errors)}`);
    assert.equal(detail.kvp, null);
    assert.equal(output.shielded.total_mGy_per_week, null);
    assert.ok(output.shielded.errors.includes(`b: ${message}`));
    assert.equal(ncrp(manual).shielded.status, 'complete', 'NCRP is independent of the CSN voltage');
    assert.deepEqual(withoutShielded(result(manual)), withoutShielded(result(scene)), 'unshielded results do not depend on the kVp');
  }
  // Numeric strings (an input field) and the three supported values are accepted.
  for (const kvp of ['100', 100, '125', 125, ' 150 ', 150]) {
    const manual = withConfiguration(scene, 'b', { csn: { ...scene.configurations[0].csn, kvp } });
    assert.equal(csn(manual).details[0].shielded.status, 'complete', `kvp ${kvp}`);
    assert.equal(csn(manual).details[0].shielded.kvp, Number(String(kvp).trim()));
  }
  // The voltage selects the row: 125 kVp on a profile whose coefficients are those of 100 kVp.
  const at125 = withConfiguration(scene, 'b', { csn: { ...scene.configurations[0].csn, kvp: 125 } });
  near(csn(at125).details[0].shielded.transmission.primary, archer(PRINTED.A1_125_PB, 1), 1e-12);
  // An idle CSN orientation (0 %) is an explicit zero and needs neither a voltage nor any path.
  const idle = withConfiguration(scene, 'b', { usePercent: 0, csn: {} });
  const zero = { ...idle, configurations: [idle.configurations[0], { ...beam('c', 'rad-bucky'), usePercent: 100, usePercentMode: 'manual', csn: createCsnParameters('radiography-100') }] };
  assert.equal(csn(zero).details[0].shielded.status, 'complete');
  assert.deepEqual([csn(zero).details[0].shielded.primary_mGy_per_week, csn(zero).details[0].shielded.scatter_mGy_per_week, csn(zero).details[0].shielded.leakage_mGy_per_week], [0, 0, 0]);
  // With no CSN profile at all (the default drawing), CSN is pending unshielded and shielded.
  const bare = build([beam('b', 'rad-bucky')], [spot(3, 0)], wallAt);
  assert.equal(csn(bare).status, 'incomplete');
  assert.equal(csn(bare).shielded.status, 'incomplete');
  assert.deepEqual(csn(bare).details[0].shielded.errors, [PENDING]);
});

section('CSN point equipment stays pending, unchanged, and its shielded part is pending too; NCRP shielded is complete', () => {
  const CSN_POINT_MESSAGE = 'CSN 5.11: este taller no modela equipos sin haz en planta (TC, mamografía, escopia o haz vertical); el método CSN queda pendiente.';
  const scene = build([equipment('f', 'rf-fluoroscopy')], [spot(2, 0)], [wall('w1', 'Pared 1', [1, -1], [1, 1], [layer('lead', 0.5)])]);
  const output = csn(scene);
  assert.equal(output.status, 'incomplete');
  assert.deepEqual(output.errors, [`f: ${CSN_POINT_MESSAGE}`]);
  assert.deepEqual(withoutShielded(output.details[0]), { configurationId: 'f', name: 'f', geometry: 'point', primaryApplies: null,
    primary_mGy_per_week: null, scatter_mGy_per_week: null, leakage_mGy_per_week: null, errors: [CSN_POINT_MESSAGE], status: 'incomplete' });
  assert.deepEqual([output.details[0].shielded.status, output.details[0].shielded.errors], ['incomplete', [PENDING]]);
  assert.equal(output.shielded.status, 'incomplete');
  assert.equal(output.shielded.total_mGy_per_week, null);
  assert.equal(ncrp(scene).shielded.status, 'complete');
  assert.equal(evaluateShielding(scene).status, 'incomplete');
});

// ----------------------------------------------------------------------------------------------------------
// Regression
// ----------------------------------------------------------------------------------------------------------

section('evaluation is pure, scaling keeps the layers and the transmissions, and a rigid motion of the scene changes nothing', () => {
  const scene = csnBase([wall('w1', 'Pared 1', [2, -2], [2, 2], [layer('lead', '1'), layer('concrete', 50)]), wall('w2', 'Ladrillo', [9, 9], [9, 10], [layer('brick', 3)])]);
  const snapshot = JSON.stringify(scene);
  const before = evaluateShielding(scene);
  assert.equal(JSON.stringify(scene), snapshot, 'the evaluator does not mutate the scene');
  assert.deepEqual(evaluateShielding(scene), before, 'and is deterministic');
  const doubled = scaleScene(scene, 2);
  assert.deepEqual(doubled.walls.map(w => w.shielding), scene.walls.map(w => w.shielding), 'scaling moves barriers, never millimetres of material');
  assert.equal(JSON.stringify(scene), snapshot);
  const scaled = evaluateShielding(doubled).points[0];
  for (const method of ['ncrp', 'csn']) {
    const b = before.points[0][method].details[0].shielded, a = scaled[method].details[0].shielded;
    assert.deepEqual(a.transmission, b.transmission, `${method}: B does not depend on the scale`);
    assert.deepEqual(a.paths.map(p => p.leadEquivalent_mm), b.paths.map(p => p.leadEquivalent_mm));
    assert.deepEqual(a.status, b.status);
  }
  assert.ok(scaled.ncrp.shielded.total_mGy_per_week < before.points[0].ncrp.shielded.total_mGy_per_week, 'twice the distance, a quarter of the kerma');
  const move = p => p && ({ ...p, x: 7 - p.y, y: -4 + p.x });
  const moved = { ...scene, points: scene.points.map(move), walls: scene.walls.map(w => ({ ...w, start: move(w.start), end: move(w.end) })),
    configurations: scene.configurations.map(c => ({ ...c, source: move(c.source), target: move(c.target), patient: move(c.patient) })) };
  const after = evaluateShielding(moved).points[0];
  for (const method of ['ncrp', 'csn']) {
    near(after[method].shielded.total_mGy_per_week, before.points[0][method].shielded.total_mGy_per_week, 1e-11, method);
    near(after[method].total_mGy_per_week, before.points[0][method].total_mGy_per_week, 1e-11, method);
  }
});

section('limitations describe the shielded result, the reference result and the CSN check; unshielded fields are untouched', () => {
  const output = evaluateShielding(buckyScene([layer('lead', 1)]));
  assert.equal(output.scope, 'planar_unshielded');
  assert.equal(output.unit, 'mGy/semana');
  assert.equal(output.occupancyApplied, true);
  const [first, second, csnLine, ncrpLine] = output.limitations;
  assert.match(first, /resultado sin blindaje es la referencia y no cambia/);
  assert.match(first, /ajustes de Archer de NCRP 147/);
  assert.match(first, /equivalentes en plomo/);
  assert.match(first, /sin atenuación del paciente ni del receptor de imagen, sin preblindaje x_pre, sin suelo ni techo/);
  assert.match(first, /limitado al espesor y a la transmisión representados/);
  assert.doesNotMatch(first, /no atenúan/);
  assert.match(second, /No evalúa suelo, techo/);
  assert.match(csnLine, /comprobación de Archer con los ajustes de NCRP 147 a la tensión del perfil \(100, 125 o 150 kVp\), no los gráficos de GS 5\.11/);
  assert.match(ncrpLine, /^NCRP: pacientes propios/);
  assert.ok(output.limitations.some(text => /TC .*plomo y hormigón/.test(text)));
  assert.match(output.limitations.at(-1), /^Puertas y ventanas: en su vano sustituyen a la pared con blindaje .* a menos de 0,20 m y paralela a menos de 10° \(criterio de la aplicación, no de NCRP\)/);
  assert.match(output.limitations.at(-1), /sin capas declaradas, el vano se considera sin blindaje\.$/);
  assert.equal(output.limitations.length, 8);
  assert.equal(Object.hasOwn(output.points[0].ncrp, 'complies'), false, 'still no conformity verdict');
  assert.deepEqual(Object.keys(output.points[0].ncrp.shielded), ['status', 'errors', 'warnings', 'primary_mGy_per_week', 'secondary_mGy_per_week', 'total_mGy_per_week']);
  assert.deepEqual(Object.keys(output.points[0].csn.shielded), ['status', 'errors', 'warnings', 'primary_mGy_per_week', 'scatter_mGy_per_week', 'leakage_mGy_per_week', 'total_mGy_per_week']);
  assert.deepEqual(Object.keys(output.points[0].ncrp.details[0].shielded),
    ['status', 'errors', 'warnings', 'transmission', 'paths', 'primary_mGy_per_week', 'secondary_mGy_per_week', 'rows']);
  assert.deepEqual(Object.keys(output.points[0].ncrp.details[0].shielded.paths[0]), ['role', 'from', 'barriers', 'leadEquivalent_mm', 'transmission', 'notes']);
  assert.deepEqual(Object.keys(output.points[0].csn.details[0].shielded),
    ['status', 'errors', 'warnings', 'transmission', 'paths', 'primary_mGy_per_week', 'scatter_mGy_per_week', 'leakage_mGy_per_week', 'kvp']);
  // Positions given as numeric strings (as an input field produces them) trace like numbers.
  const strings = buckyScene([layer('lead', 1)]);
  strings.points = [{ ...strings.points[0], x: '3', y: '0' }];
  strings.configurations = strings.configurations.map(c => ({ ...c, source: { x: '0', y: '0' }, patient: { x: '1', y: '0' } }));
  assert.deepEqual(ncrp(strings).shielded, ncrp(buckyScene([layer('lead', 1)])).shielded);
});

console.log(`${checks} shielding transmission checks passed (Archer fits of NCRP 147, worked-example oracles, lead-equivalent barriers, CSN Archer check).`);
