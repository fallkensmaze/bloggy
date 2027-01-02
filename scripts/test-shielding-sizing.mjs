import assert from 'node:assert/strict';
import { evaluateShielding } from '../src/utils/shieldingCalculations.js';
import { emptyScene } from '../src/utils/shieldingScene.js';
import { createShieldingConfiguration, createShieldingPoint, allocateNcrpPatients, applyNcrpPreset } from '../src/utils/shieldingPresets.js';
import { NCRP_DESIGN_GOALS, applyDesignGoal, preshieldingLayer, requiredThickness } from '../src/utils/shieldingSizing.js';

// Barrier sizing (NCRP 147). Oracles are computed here from eqs. A.2/A.3 (p. 117) with parameters typed from the
// printed tables; the module's fit table is never used to obtain an expected value. Geometry is synthetic.
let checks = 0;
function section(name, fn) { fn(); checks += 1; console.log(`ok ${checks} - ${name}`); }
const near = (actual, expected, tolerance = 1e-6, note = '') => assert.ok(
  Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance * Math.max(Math.abs(expected), 1e-12), `${note} ${actual} != ${expected}`.trim());
const B = ([a, b, g], x) => ((1 + b / a) * Math.exp(a * g * x) - b / a) ** (-1 / g);
const X = ([a, b, g], t) => Math.log((t ** -g + b / a) / (1 + b / a)) / (a * g);

const BUCKY_PRIMARY_PB = [2.264, 1.308e1, 5.600e-1]; // Table B.1, Rad Room (chest bucky), lead, p. 133
const BUCKY_PRIMARY_CONCRETE = [3.552e-2, 1.177e-1, 6.007e-1]; // Table B.1, same row, concrete
const BUCKY_SECONDARY_PB = [2.256, 1.380e1, 8.837e-1]; // Table C.1, Rad Room (chest bucky), lead, p. 147
const primary = (value, layers = [], material = 'lead') => ({ value, paths: [{ model: { type: 'archer', kind: 'primary', row: 'rad-chest-bucky' }, layers: layers.map(mm => ({ material, thickness_mm: mm })) }] });
const secondary = value => ({ value, paths: [{ model: { type: 'archer', kind: 'secondary', row: 'rad-chest-bucky' }, layers: [] }] });

section('one contribution: the inverse of the Archer fit, minus what the path already has', () => {
  const bare = requiredThickness([primary(2)], 0.02, 'lead');
  assert.equal(bare.status, 'complete');
  near(bare.additional_mm, X(BUCKY_PRIMARY_PB, 0.01));
  near(bare.initial_mGy_per_week, 2);
  assert.ok(bare.achieved_mGy_per_week <= 0.02 && bare.achieved_mGy_per_week > 0.02 * (1 - 1e-6));
  near(requiredThickness([primary(2, [0.5])], 0.02, 'lead').additional_mm, X(BUCKY_PRIMARY_PB, 0.01) - 0.5);
  near(requiredThickness([primary(2)], 0.02, 'concrete').additional_mm, X(BUCKY_PRIMARY_CONCRETE, 0.01));
});

section('several contributions: the total, each through its own fit, meets P and not with less', () => {
  const total = x => 2 * B(BUCKY_PRIMARY_PB, x) + 0.5 * B(BUCKY_SECONDARY_PB, x);
  const { status, additional_mm: dx } = requiredThickness([primary(2), secondary(0.5)], 0.02, 'lead');
  assert.equal(status, 'complete');
  near(total(dx), 0.02, 1e-6);
  assert.ok(total(dx - 1e-4) > 0.02, 'it is the smallest thickness');
});

section('limits: already met is 0, beyond x_max is out of range, bad input is incomplete; never a number by default', () => {
  assert.equal(requiredThickness([primary(0.01)], 0.02, 'lead').additional_mm, 0);
  const far = requiredThickness([primary(1e12)], 0.02, 'lead');
  assert.equal(far.status, 'out_of_range');
  assert.equal(far.additional_mm, null);
  assert.ok(far.limit_mm > 0 && far.achieved_mGy_per_week > 0.02);
  for (const [terms, goal, material] of [[[primary(1)], 0, 'lead'], [[primary(1)], '', 'lead'], [[primary(1)], 0.02, 'brick'], [[{ value: NaN, paths: [] }], 0.02, 'lead']]) {
    const result = requiredThickness(terms, goal, material);
    assert.equal(result.status, 'incomplete');
    assert.equal(result.additional_mm, null);
    assert.ok(result.errors.length);
  }
});

section('design goals (§1.4, pp. 4–5) and preshielding (Table 4.6, p. 44)', () => {
  assert.deepEqual(NCRP_DESIGN_GOALS.map(goal => [goal.id, goal.value]), [['uncontrolled', 0.02], ['controlled', 0.1]]);
  const point = createShieldingPoint({ id: 'p', name: 'P', x: 0, y: 0 });
  assert.equal(point.design_goal_mGy_per_week, 0.02);
  assert.equal(applyDesignGoal(point, 'controlled').design_goal_mGy_per_week, 0.1);
  assert.equal(applyDesignGoal(applyDesignGoal(point, 'controlled'), 'manual').design_goal_mGy_per_week, 0.1);
  assert.equal(preshieldingLayer('none', 'lead'), null);
  assert.equal(preshieldingLayer('unknown', 'lead'), undefined);
  assert.equal(preshieldingLayer('receptor', 'lead').thickness_mm, 0.85);
  assert.equal(preshieldingLayer('receptor', 'concrete').thickness_mm, 72);
  assert.deepEqual([preshieldingLayer('cross-table', 'gypsum').material, preshieldingLayer('cross-table', 'gypsum').thickness_mm], ['lead', 0.3]);
});

// A beam towards a point behind the patient, with the chest-bucky rows on both NCRP contributions.
const scene = ({ material = 'lead', goal, preshielding, layer, preset = 'rad-bucky' } = {}) => {
  const base = createShieldingConfiguration({ id: 'c', name: 'O1', source: { x: 0, y: 0 }, target: { x: 2, y: 0 } });
  const point = { ...createShieldingPoint({ id: 'p', name: 'P1', x: 4, y: 0 }), ...(goal === undefined ? {} : { design_goal_mGy_per_week: goal, design_goal_type: 'manual' }) };
  const walls = [{ id: 'w', name: 'Pared 1', kind: 'wall', start: { x: 3, y: -2 }, end: { x: 3, y: 2 }, ...(layer === undefined ? {} : { shielding: [{ id: 'l', material: 'lead', thickness_mm: layer }] }) }];
  let next = { ...emptyScene(), walls, points: [point], configurations: [base], sizingMaterial: material };
  next = applyNcrpPreset(next, 'c', preset);
  if (preshielding) next = { ...next, configurations: next.configurations.map(c => ({ ...c, preshielding })) };
  return allocateNcrpPatients(next);
};
const ncrp = options => evaluateShielding(scene(options)).points[0].ncrp;

section('in the evaluator: primary and secondary through their own rows, preshielding only in the sizing of the primary', () => {
  const bare = ncrp();
  const { primary_mGy_per_week: Kp, secondary_mGy_per_week: Ks } = bare;
  const total = (x, pre = 0) => Kp * B(BUCKY_PRIMARY_PB, x + pre) + Ks * B(BUCKY_SECONDARY_PB, x);
  assert.ok(Kp > 0 && Ks > 0 && total(0) > 0.02, 'the scene needs shielding');
  assert.equal(bare.sizing.status, 'complete');
  near(total(bare.sizing.additional_mm), 0.02);
  assert.deepEqual(bare.sizing.barriers.map(b => b.name), ['Pared 1']);
  assert.equal(bare.sizing.unbarredPathCount, 0);
  const receptor = ncrp({ preshielding: 'receptor' });
  near(total(receptor.sizing.additional_mm, 0.85), 0.02);
  assert.ok(receptor.sizing.additional_mm < bare.sizing.additional_mm);
  assert.deepEqual(receptor.shielded, bare.shielded, 'the shielded result never uses x_pre');
  const layered = ncrp({ layer: 0.5 });
  near(layered.sizing.additional_mm, bare.sizing.additional_mm - 0.5);
  near(layered.sizing.initial_mGy_per_week, total(0.5));
});

section('in the evaluator: pending and out of range are reported, and other results do not change', () => {
  for (const options of [{ material: 'brick' }, { material: '' }, { goal: '' }, { goal: 0 }, { layer: '' }, { preshielding: 'unknown' }]) {
    const { sizing } = ncrp(options);
    assert.equal(sizing.status, 'incomplete', JSON.stringify(options));
    assert.equal(sizing.additional_mm, null);
    assert.ok(sizing.errors.length, JSON.stringify(options));
  }
  assert.equal(ncrp({ goal: 1e-15 }).sizing.status, 'out_of_range');
  const a = ncrp({ material: 'concrete', goal: 0.1 }), b = ncrp();
  assert.equal(a.total_mGy_per_week, b.total_mGy_per_week);
  assert.deepEqual(a.shielded, b.shielded);
  assert.equal(a.sizing.goal_type, 'manual');
});

console.log(`${checks} shielding sizing checks passed.`);
