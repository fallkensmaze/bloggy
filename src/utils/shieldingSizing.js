/**
 * Barrier sizing: the additional thickness of one material that brings the total weekly air kerma at a point, with
 * occupancy, down to the shielding design goal P. NCRP Report No. 147 (2004); page numbers are the PRINTED ones.
 *
 *   K(Δx) = Σ_c K_c · B_c(Δx)                                                          eq. C.16, p. 144
 *
 * K_c is one unshielded contribution with its occupancy T already applied (the primary or the secondary of one
 * configuration, or the primary, scatter and leakage of the CSN check) and B_c its transmission through the layers
 * declared on its path, the optional preshielding x_pre and Δx of the chosen material. A contribution with two paths
 * (the secondary of a drawn beam, from the focus and from the patient) keeps the larger transmission, as the shielded
 * result does. Δx goes on EVERY path: it is the barrier of the point, as in the examples of Section 5.
 *
 * With several contributions, or with x_pre, there is no closed form (pp. 84 and 90). The root is bracketed and found
 * with the exponential interpolation of eq. C.17 (p. 146), x_est = x1 + (x2 − x1)·ln[K1/(P/T)] / ln(K1/K2), written
 * here with K already weighted by T, and a bisection whenever a step does not halve the bracket.
 *
 * Nothing is extrapolated: every transmission comes from layeredTransmission or leakageTransmission, which clamp to the
 * plotted x_max and T_min (conservative: less thickness, more transmission). K does not increase with Δx > 0 and is
 * flat once every path is saturated, so when the largest x_max of the material cannot reach P the result is out of
 * range, never a number. At Δx = 0+ the T_min floor of the lead-equivalent rule can raise B when a second material
 * appears on a path, which is why K(0) is tested on its own before bracketing.
 */

import { FIT_MATERIALS, layeredTransmission, leakageTransmission, transmissionFit } from './shieldingTransmission.js';

// NCRP 147 §1.4 shielding design goals P, in air kerma (printed pp. 4 and 5).
export const NCRP_DESIGN_GOALS = Object.freeze([
  { id: 'uncontrolled', label: 'Zona no controlada', value: 0.02, source: 'NCRP 147 §1.4.2, p. 5' },
  { id: 'controlled', label: 'Zona controlada', value: 0.1, source: 'NCRP 147 §1.4.1, p. 4' },
].map(Object.freeze));

// New points start with the more restrictive goal, as they start with T = 1.
export const DEFAULT_DESIGN_GOAL = 'uncontrolled';
export const DEFAULT_SIZING_MATERIAL = 'lead';

const freezeDeep = value => {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freezeDeep);
    Object.freeze(value);
  }
  return value;
};

// NCRP 147 Table 4.6 (p. 44, Dixon 1994): equivalent thickness, in mm, of the image receptor that intercepts the primary
// beam. §4.1.6.2 leaves its use to the qualified expert, so it is off unless an orientation declares it.
export const NCRP_PRESHIELDING = freezeDeep([
  { id: 'none', label: 'Sin preblindaje' },
  { id: 'receptor', label: 'Receptor en la mesa o bucky mural (rejilla, chasis y soporte)', thickness_mm: { lead: 0.85, concrete: 72, steel: 7 } },
  { id: 'cross-table', label: 'Lateral con mesa (solo rejilla y chasis)', thickness_mm: { lead: 0.3, concrete: 30, steel: 2 } },
]);
export const PRESHIELDING_SOURCE = 'NCRP 147, tabla 4.6, p. 44';

/** The point with a tabulated goal, or with its current value kept as a manual goal for any other type. */
export function applyDesignGoal(point, type) {
  const goal = NCRP_DESIGN_GOALS.find(item => item.id === type);
  return goal ? { ...point, design_goal_type: goal.id, design_goal_mGy_per_week: goal.value } : { ...point, design_goal_type: 'manual' };
}

/**
 * x_pre of one option as a layer: in `fitMaterial` when Table 4.6 gives that material (lead, concrete, steel), otherwise
 * its lead value as a lead layer (`inLead`), which the lead-equivalent rule combines with the rest. null means no
 * preshielding (absent or 'none'); undefined, an option that does not exist.
 */
export function preshieldingLayer(id, fitMaterial) {
  if (id === undefined || id === null || id === 'none') return null;
  const option = NCRP_PRESHIELDING.find(item => item.id === id && item.thickness_mm);
  if (!option) return undefined;
  const material = Object.hasOwn(option.thickness_mm, fitMaterial) ? fitMaterial : 'lead';
  return { option: option.id, material, thickness_mm: option.thickness_mm[material], inLead: material !== fitMaterial };
}

const TOLERANCE_MM = 1e-9;
const MAX_ITERATIONS = 200;

/** The fit of `material` for one path: its NCRP row, or Table A.1 at 150 kVp for leakage (eq. C.8, p. 139). */
export function pathFit(model, material) {
  return model?.type === 'leakage' ? transmissionFit('kvp', 150, material) : transmissionFit(model?.kind, model?.row, material);
}

function pathTransmission(path, material, thickness) {
  const layers = thickness > 0 ? [...path.layers, { material, thickness_mm: thickness }] : path.layers;
  if (!layers.length) return { transmission: 1, clamped: false, floored: false };
  return path.model.type === 'leakage' ? leakageTransmission(layers) : layeredTransmission(path.model.kind, path.model.row, layers);
}

// Every term at one added thickness: the governing (largest) transmission of its paths and the weighted total.
function evaluate(terms, material, thickness) {
  let total = 0;
  const parts = terms.map(term => {
    let governing = null;
    for (const path of term.paths) {
      const result = pathTransmission(path, material, thickness);
      if (!governing || result.transmission > governing.transmission) governing = result;
    }
    total += term.value * governing.transmission;
    return { transmission: governing.transmission, clamped: governing.clamped, floored: governing.floored };
  });
  return { total, parts };
}

const validPath = path => Boolean(path) && Array.isArray(path.layers) && Boolean(path.model)
  && (path.model.type === 'leakage' || path.model.type === 'archer');
const validTerm = term => Boolean(term) && typeof term.value === 'number' && Number.isFinite(term.value) && term.value >= 0
  && Array.isArray(term.paths) && term.paths.length > 0 && term.paths.every(validPath);

function failure(error) {
  return { status: 'incomplete', additional_mm: null, initial_mGy_per_week: null, achieved_mGy_per_week: null, limit_mm: null,
    iterations: 0, terms: [], errors: [error] };
}

/**
 * Smallest added thickness Δx (mm of the fit material `material`) with K(Δx) ≤ `goal`.
 * `terms` are `{ value, paths: [{ model, layers }] }`: `value` in mGy/week with T applied; `model` is
 * `{ type: 'archer', kind, row }` or `{ type: 'leakage' }`; `layers` are the fit-material layers already on that path,
 * x_pre included. Returns `status` 'complete' (Δx, 0 when the declared layers already meet P), 'out_of_range' (P is not
 * reached inside the plotted range; `limit_mm` is the thickness at which every path is saturated and
 * `achieved_mGy_per_week` the total there) or 'incomplete' with `errors`. `terms` in the result are the transmission of
 * every term at Δx (at the limit when out of range), with the x_max/T_min flags of its governing path.
 */
export function requiredThickness(terms, goal, material) {
  if (!(typeof goal === 'number' && Number.isFinite(goal) && goal > 0)) return failure('El objetivo P debe ser un número positivo (mGy/semana).');
  if (!FIT_MATERIALS.includes(material)) return failure('El material del espesor adicional no tiene ajuste en NCRP 147.');
  if (!Array.isArray(terms) || !terms.every(validTerm)) return failure('Contribución no válida para el dimensionamiento.');
  let upper = 0;
  for (const term of terms) {
    for (const path of term.paths) {
      const fit = pathFit(path.model, material);
      // The layers can be read with and without the added material, so no evaluation below can fail.
      if (!fit || !pathTransmission(path, material, 0) || !pathTransmission(path, material, fit.xMax)) {
        return failure('NCRP 147 no da transmisión de este material para alguna trayectoria.');
      }
      upper = Math.max(upper, fit.xMax);
    }
  }
  const at = thickness => evaluate(terms, material, thickness);
  const result = (status, additional, start, reached, limit, iterations) => ({ status, additional_mm: additional,
    initial_mGy_per_week: start.total, achieved_mGy_per_week: reached.total, limit_mm: limit, iterations, terms: reached.parts, errors: [] });
  const start = at(0);
  if (start.total <= goal) return result('complete', 0, start, start, null, 0);
  // Every path carries at least `upper` mm of the material there, beyond its own x_max: K cannot fall any further.
  const limit = at(upper);
  if (limit.total > goal) return result('out_of_range', null, start, limit, upper, 0);
  let low = 0, kLow = start.total, high = upper, best = limit, iterations = 0, bisect = false;
  while (high - low > TOLERANCE_MM && iterations < MAX_ITERATIONS) {
    iterations += 1;
    const width = high - low;
    // Eq. C.17: exponential interpolation between the two bracketing thicknesses.
    let x = bisect ? NaN : low + width * Math.log(kLow / goal) / Math.log(kLow / best.total);
    if (!(x > low && x < high)) x = low + width / 2;
    const trial = at(x);
    if (trial.total > goal) { low = x; kLow = trial.total; } else { high = x; best = trial; }
    bisect = high - low > width / 2;
  }
  // The upper end of the bracket always meets the goal: the conservative side.
  return result('complete', high, start, best, null, iterations);
}
