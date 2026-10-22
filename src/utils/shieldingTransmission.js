/**
 * Broad-beam x-ray transmission through barrier materials: the Archer et al. (1983) model with the
 * fitting parameters of NCRP Report No. 147 (2004). Pure functions and reference data; no scene,
 * geometry or React. Page numbers are the PRINTED ones.
 *
 *   B(x)  = [(1 + β/α)·e^(αγx) − β/α]^(−1/γ)                        eq. A.2, p. 117
 *   x(B)  = ln{[B^(−γ) + β/α] / (1 + β/α)} / (αγ)                    eq. A.3, p. 117
 *
 * x is in mm, α and β in mm⁻¹ and γ is dimensionless (headers of Tables A.1, B.1, C.1 and of the CT
 * insets). For large x the model tends to exp(−αx): the asymptotic half-value layer is ln2/α (p. 117).
 *
 * Only the rows this workshop uses are embedded, each with its table and page; nothing is rounded or
 * "fixed". Their digits were compared with the text layer of the printed pages (B.1 pp. 133–134,
 * C.1 pp. 147–148, A.1 pp. 119–121) and with images of those pages and of the CT insets.
 *   primary     Table B.1 (pp. 133–134), clinical workload distributions, for primary barriers
 *   secondary   Table C.1 (pp. 147–148), the same distributions plus the fluoroscopy tube and the
 *               mammography room, scatter + leakage; and the CT scanners of Figs. A.2 (lead, p. 123)
 *               and A.3 (concrete, p. 124), whose fits are printed in an inset, not in a table
 *   kvp         Table A.1 (pp. 119–121), primary beam at one tube potential (100, 125 and 150 kVp)
 * Rad Room (all barriers), Cardiac and Peripheral Angiography, and the rows below 100 kVp of C.1 are
 * not used by any profile of the workshop and are not embedded.
 *
 * Every fit is valid only inside the curves plotted in the figures (Table C.1 note a, p. 148): `xMax`
 * is the largest thickness and `tMin` the lowest transmission on those axes, read from the printed axes
 * (Fig. B.4, gypsum, ends at the "2" tick below 10⁻², i.e. 2e-3). Callers must clamp to them; nothing
 * here extrapolates.
 * NCRP gives no fit for lead acrylic, no CT fit for materials other than lead and concrete, and no
 * rule for barriers of several materials (it only adds equivalent thicknesses of the SAME material
 * in its surveys, pp. 110–111): `layeredTransmission` below is the owner's lead-equivalence
 * practice, not an NCRP method.
 */

export const TRANSMISSION_MODEL = 'Archer, NCRP 147 (tablas B.1, C.1, A.1; figs. A.2–A.3)';

/** Tube potentials of Table A.1 that the CSN "Archer check" can use. */
export const ARCHER_CHECK_KVPS = Object.freeze([100, 125, 150]);

export const FIT_MATERIALS = Object.freeze(['lead', 'concrete', 'gypsum', 'steel', 'plate-glass', 'wood']);

// [x_max (mm), T_min] of the plotted curves, by figure family and material.
// Primary beams, Figs. B.2–B.6 (pp. 128–132): lead, concrete, gypsum, steel, plate glass. There is no
// primary-beam figure for wood although Tables A.1 and B.1 list wood fits: the extent of the secondary
// wood curve (Fig. C.7, p. 146) is used instead.
const EXTENT_PRIMARY = {
  lead: [3.0, 1e-6], concrete: [200, 1e-5], gypsum: [300, 2e-3], steel: [30, 1e-6], 'plate-glass': [200, 1e-5], wood: [200, 1e-3],
};
// Secondary radiation, Figs. C.2–C.7 (pp. 141–146).
const EXTENT_SECONDARY = {
  lead: [3.0, 1e-6], concrete: [300, 1e-6], gypsum: [200, 1e-6], steel: [30, 1e-5], 'plate-glass': [200, 1e-5], wood: [200, 1e-3],
};
// CT secondary radiation: Fig. A.2 lead (p. 123), Fig. A.3 concrete (p. 124).
const EXTENT_CT = { lead: [3.0, 1e-4], concrete: [300, 1e-5] };

// Each row is [α (mm⁻¹), β (mm⁻¹), γ] per material, copied digit for digit from the printed table.

// Table B.1, fitting parameters for broad PRIMARY beams (lead, concrete, gypsum: p. 133; steel, plate glass, wood: p. 134).
const TABLE_B1 = {
  'rad-chest-bucky': { label: 'Rad Room (chest bucky)',
    lead: [2.264, 1.308e1, 5.600e-1],
    concrete: [3.552e-2, 1.177e-1, 6.007e-1],
    gypsum: [1.278e-2, 4.848e-2, 8.609e-1],
    steel: [2.179e-1, 2.677, 7.209e-1],
    'plate-glass': [3.762e-2, 9.751e-2, 7.867e-1],
    wood: [7.142e-3, 3.080e-4, 1.617],
  },
  'rad-floor-other': { label: 'Rad Room (floor or other barriers)',
    lead: [2.651, 1.656e1, 4.585e-1],
    concrete: [3.994e-2, 1.448e-1, 4.231e-1],
    gypsum: [1.679e-2, 6.124e-2, 7.356e-1],
    steel: [2.535e-1, 2.740, 4.297e-1],
    'plate-glass': [4.361e-2, 1.082e-1, 5.463e-1],
    wood: [7.915e-3, 8.800e-4, 9.790e-1],
  },
  // Chest Room wood is printed with a NEGATIVE β and γ = 8.083e-2; checked against the page image, kept as printed.
  'chest-room': { label: 'Chest Room',
    lead: [2.283, 1.074e1, 6.370e-1],
    concrete: [3.622e-2, 7.766e-2, 5.404e-1],
    gypsum: [1.286e-2, 3.505e-2, 9.356e-1],
    steel: [2.500e-1, 1.989, 7.721e-1],
    'plate-glass': [3.866e-2, 7.721e-2, 9.843e-1],
    wood: [7.650e-3, -9.800e-4, 8.083e-2],
  },
  'rf-rad-tube': { label: 'Rad Tube (R&F room)',
    lead: [2.295, 1.300e1, 5.573e-1],
    concrete: [3.549e-2, 1.164e-1, 5.774e-1],
    gypsum: [1.300e-2, 4.778e-2, 8.485e-1],
    steel: [2.126e-1, 2.568, 6.788e-1],
    'plate-glass': [3.778e-2, 9.365e-2, 7.483e-1],
    wood: [7.162e-3, 4.110e-4, 1.541],
  },
};

// Table C.1, fitting parameters of the broad-beam SECONDARY transmission (scatter + leakage)
// (lead, concrete, gypsum: p. 147; steel, plate glass, wood: p. 148).
const TABLE_C1 = {
  'rad-chest-bucky': { label: 'Rad Room (chest bucky)',
    lead: [2.256, 1.380e1, 8.837e-1],
    concrete: [3.560e-2, 1.079e-1, 7.705e-1],
    gypsum: [1.270e-2, 4.450e-2, 1.049],
    steel: [2.211e-1, 2.836, 1.123],
    'plate-glass': [3.749e-2, 8.710e-2, 9.086e-1],
    wood: [7.058e-3, 2.290e-4, 1.875],
  },
  'rad-floor-other': { label: 'Rad Room (floor or other barriers)',
    lead: [2.513, 1.734e1, 4.994e-1],
    concrete: [3.920e-2, 1.464e-1, 4.486e-1],
    gypsum: [1.640e-2, 6.080e-2, 7.472e-1],
    steel: [2.440e-1, 3.012, 5.019e-1],
    'plate-glass': [4.299e-2, 1.070e-1, 5.538e-1],
    wood: [7.887e-3, 8.770e-4, 9.800e-1],
  },
  // Chest Room wood is printed with a NEGATIVE β (as in Table B.1); kept as printed.
  'chest-room': { label: 'Chest Room',
    lead: [2.288, 9.848, 1.054],
    concrete: [3.640e-2, 6.590e-2, 7.543e-1],
    gypsum: [1.300e-2, 2.970e-2, 1.195],
    steel: [2.518e-1, 1.829, 1.273],
    'plate-glass': [3.866e-2, 6.270e-2, 1.128],
    wood: [7.485e-3, -8.100e-4, 9.459e-2],
  },
  'rf-rad-tube': { label: 'Rad Tube (R&F room)',
    lead: [2.272, 1.360e1, 7.184e-1],
    concrete: [3.560e-2, 1.114e-1, 6.620e-1],
    gypsum: [1.290e-2, 4.570e-2, 9.355e-1],
    steel: [2.149e-1, 2.695, 8.768e-1],
    'plate-glass': [3.762e-2, 8.857e-2, 8.087e-1],
    wood: [7.102e-3, 3.450e-4, 1.698],
  },
  'rf-fluoro-tube': { label: 'Fluoroscopy Tube (R&F room)',
    lead: [2.322, 1.291e1, 7.575e-1],
    concrete: [3.630e-2, 9.360e-2, 5.955e-1],
    gypsum: [1.330e-2, 4.100e-2, 9.566e-1],
    steel: [2.331e-1, 2.213, 8.051e-1],
    'plate-glass': [3.886e-2, 8.091e-2, 8.520e-1],
    wood: [7.057e-3, 4.220e-4, 1.664],
  },
  // Molybdenum-anode tube (note b, p. 148). The concrete β is printed "1.8411" with five digits, no
  // exponent, confirmed on a 300 dpi page image; probably a stray trailing 1 for 1.841. Kept as printed.
  mammography: { label: 'Mammography Room',
    lead: [2.991e1, 1.844e2, 3.550e-1],
    concrete: [2.539e-1, 1.8411, 3.924e-1],
    gypsum: [8.830e-2, 7.526e-1, 3.786e-1],
    steel: [5.798, 4.412e1, 4.124e-1],
    'plate-glass': [2.404e-1, 1.709, 3.918e-1],
    wood: [1.888e-2, 4.172e-2, 2.903e-1],
  },
};

// CT scanners: insets "Fitting parameters to Equation A.2" of Fig. A.2 (lead, p. 123) and Fig. A.3
// (concrete, p. 124); data of Simpkin (1991). 3–4 significant digits are all that is printed.
const TABLE_CT = {
  'ct-120': { label: 'TC 120 kVp',
    lead: [2.246, 5.73, 0.547],
    concrete: [0.0383, 0.0142, 0.658],
  },
  'ct-140': { label: 'TC 140 kVp',
    lead: [2.009, 3.99, 0.342],
    concrete: [0.0336, 0.0122, 0.519],
  },
};

// Table A.1, primary beam at one tungsten-anode tube potential (lead, concrete, gypsum: p. 119;
// steel, plate glass, wood: p. 120 at 100 kVp and p. 121 at 125 and 150 kVp). These are the CSN "Archer check".
// Wood has NEGATIVE β at 125 and 150 kVp (erratic wood rows from 110 kVp up); kept as printed.
const TABLE_A1 = {
  100: { label: '100 kVp',
    lead: [2.500, 1.528e1, 7.557e-1],
    concrete: [3.925e-2, 8.567e-2, 4.273e-1],
    gypsum: [1.466e-2, 4.171e-2, 8.939e-1],
    steel: [3.415e-1, 2.420, 7.645e-1],
    'plate-glass': [4.278e-2, 9.466e-2, 9.791e-1],
    wood: [7.230e-3, 9.343e-4, 1.309],
  },
  125: { label: '125 kVp',
    lead: [2.219, 7.923, 5.386e-1],
    concrete: [3.502e-2, 7.113e-2, 6.974e-1],
    gypsum: [1.192e-2, 2.863e-2, 9.684e-1],
    steel: [2.130e-1, 1.677, 8.217e-1],
    'plate-glass': [3.652e-2, 6.304e-2, 1.031],
    wood: [6.584e-3, -1.214e-3, 1.192],
  },
  150: { label: '150 kVp',
    lead: [1.757, 5.177, 3.156e-1],
    concrete: [3.243e-2, 8.599e-2, 1.467],
    gypsum: [1.030e-2, 2.198e-2, 1.013],
    steel: [1.501e-1, 1.132, 8.566e-1],
    'plate-glass': [3.266e-2, 4.491e-2, 1.073],
    wood: [6.020e-3, -1.752e-3, 1.483],
  },
};

const GROUP_ONE = new Set(['lead', 'concrete', 'gypsum']);

// Printed page of each material group, as a function of the row.
const pageB1 = (_row, material) => GROUP_ONE.has(material) ? 133 : 134;
const pageC1 = (_row, material) => GROUP_ONE.has(material) ? 147 : 148;
const pageA1 = (kvp, material) => GROUP_ONE.has(material) ? 119 : kvp === '100' ? 120 : 121;
const pageCt = (_row, material) => material === 'lead' ? 123 : 124;

function buildKind(table, { extent, source, page }) {
  const rows = {};
  for (const [rowId, row] of Object.entries(table)) {
    rows[rowId] = {};
    for (const material of FIT_MATERIALS) {
      if (!Object.hasOwn(row, material)) continue;
      const [alpha, beta, gamma] = row[material];
      const [xMax, tMin] = extent(rowId, material);
      rows[rowId][material] = { alpha, beta, gamma, xMax, tMin, source: source(rowId, row.label, page(rowId, material)) };
    }
  }
  return rows;
}

const freezeDeep = value => {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freezeDeep);
    Object.freeze(value);
  }
  return value;
};

/**
 * Frozen reference data: `TRANSMISSION_FITS[kind][rowId][material]` is
 * `{ alpha, beta, gamma, xMax, tMin, source }`. kinds: 'primary' (Table B.1), 'secondary' (Table C.1
 * and the CT insets 'ct-120', 'ct-140') and 'kvp' (Table A.1 at '100', '125', '150' kVp).
 */
export const TRANSMISSION_FITS = freezeDeep({
  primary: buildKind(TABLE_B1, {
    extent: (_row, material) => EXTENT_PRIMARY[material],
    source: (_row, label, page) => `NCRP 147, tabla B.1, «${label}», p. ${page}`,
    page: pageB1,
  }),
  secondary: {
    ...buildKind(TABLE_C1, {
      extent: (_row, material) => EXTENT_SECONDARY[material],
      source: (_row, label, page) => `NCRP 147, tabla C.1, «${label}», p. ${page}`,
      page: pageC1,
    }),
    ...buildKind(TABLE_CT, {
      extent: (_row, material) => EXTENT_CT[material],
      source: (_row, label, page) => `NCRP 147, fig. A.${page === 123 ? 2 : 3} (recuadro de parámetros), ${label}, p. ${page}`,
      page: pageCt,
    }),
  },
  // Single-kVp primary rows use the primary-beam extents (Figs. B.2–B.6).
  kvp: buildKind(TABLE_A1, {
    extent: (_row, material) => EXTENT_PRIMARY[material],
    source: (_row, label, page) => `NCRP 147, tabla A.1, ${label}, p. ${page}`,
    page: pageA1,
  }),
});

/** The fit of one row and material, or null: unknown kind, row or material (CT has only lead and concrete). */
export function transmissionFit(kind, rowId, material) {
  if (!Object.hasOwn(TRANSMISSION_FITS, kind)) return null;
  const rows = TRANSMISSION_FITS[kind];
  const key = String(rowId);
  if (!Object.hasOwn(rows, key) || !Object.hasOwn(rows[key], material)) return null;
  const { alpha, beta, gamma, xMax, tMin, source } = rows[key][material];
  return { alpha, beta, gamma, xMax, tMin, source };
}

function assertFit(fit) {
  const { alpha, beta, gamma } = fit ?? {};
  if (!(Number.isFinite(alpha) && alpha > 0 && Number.isFinite(gamma) && gamma > 0 && Number.isFinite(beta) && 1 + beta / alpha > 0)) {
    throw new RangeError('Ajuste de transmisión no válido: α y γ deben ser positivos y 1 + β/α mayor que cero.');
  }
}

/**
 * Broad-beam transmission B(x) of eq. A.2, with x in mm. Written as 1 + (1 + β/α)·expm1(αγx), which is
 * the same expression as in the report but exactly 1 at x = 0, free of cancellation near it and, because
 * 1 + β/α > 0, never above 1. Callers clamp x to the fit's `xMax`: this function does not extrapolate or refuse.
 */
export function archerTransmission(fit, x) {
  assertFit(fit);
  if (typeof x !== 'number' || !Number.isFinite(x) || x < 0) throw new RangeError('El espesor debe ser un número finito no negativo (mm).');
  if (x === 0) return 1;
  const ratio = fit.beta / fit.alpha;
  return (1 + (1 + ratio) * Math.expm1(fit.alpha * fit.gamma * x)) ** (-1 / fit.gamma);
}

/**
 * Thickness in mm that gives transmission B, eq. A.3: ln{[B^(−γ) + β/α] / (1 + β/α)} / (αγ),
 * evaluated with log1p/expm1 so that B close to 1 gives x close to 0 without cancellation.
 */
export function archerThickness(fit, transmission) {
  assertFit(fit);
  if (typeof transmission !== 'number' || !(transmission > 0 && transmission <= 1)) throw new RangeError('La transmisión debe estar en el intervalo (0, 1].');
  const ratio = fit.beta / fit.alpha;
  const thickness = Math.log1p(Math.expm1(-fit.gamma * Math.log(transmission)) / (1 + ratio)) / (fit.alpha * fit.gamma);
  return thickness === 0 ? 0 : thickness;
}

const validLayers = layers => Array.isArray(layers) && layers.every(layer =>
  layer && typeof layer.material === 'string' && typeof layer.thickness_mm === 'number' && Number.isFinite(layer.thickness_mm) && layer.thickness_mm > 0);

// Thickness per fit material: layers of one material add, as NCRP's surveys do (pp. 110–111).
function thicknessByMaterial(layers) {
  const groups = new Map();
  for (const layer of layers) groups.set(layer.material, (groups.get(layer.material) ?? 0) + layer.thickness_mm);
  return groups;
}

/**
 * Transmission of the layers one ray crosses, for one contribution whose fits are the row `row` of
 * `kind`. NCRP 147 has no rule for barriers of several materials (it only adds equivalent thicknesses
 * of the SAME material, pp. 110–111), and transmissions must never be multiplied: for one material
 * B(x1)·B(x2) can be an order of magnitude below B(x1 + x2) because the beam hardens.
 *   - one fit material (any number of layers, leaded glass counts as lead): thicknesses add and the
 *     fit of that material applies as printed, B = max(B(min(x, x_max)), T_min).
 *   - several materials: the owner's lead-equivalence practice, which is NOT an NCRP method.
 *       1. each material: x' = min(x, x_max); B_m = max(B_m(x'), T_min of m); e_m = lead thickness
 *          with max(B_m, T_min of lead); lead is its own equivalent, e = x'
 *       2. E = Σ e_m, limited to the lead x_max
 *       3. B = max(B_lead(E), T_min of lead)
 *   - no layers: exactly 1.
 * `layers` are `{ material, thickness_mm }` with fit materials (FIT_MATERIALS) and a positive thickness.
 * `clamped` and `floored` say that a plotted limit was reached (conservative: less thickness, more
 * transmission). `leadEquivalent_mm` is the lead thickness with the same transmission on the row's lead
 * curve; for a thick single non-lead material it may exceed the lead x_max, and is then informational.
 * Returns null, never a guess, when a fit or a layer is missing or invalid.
 */
export function layeredTransmission(kind, row, layers) {
  const lead = transmissionFit(kind, row, 'lead');
  if (!lead || !validLayers(layers)) return null;
  const groups = thicknessByMaterial(layers);
  if (!groups.size) return { transmission: 1, leadEquivalent_mm: 0, clamped: false, floored: false };
  let clamped = false;
  let floored = false;
  if (groups.size === 1) {
    const [[material, thickness]] = groups;
    const fit = transmissionFit(kind, row, material);
    if (!fit) return null;
    const x = Math.min(thickness, fit.xMax);
    const raw = archerTransmission(fit, x);
    const transmission = Math.max(raw, fit.tMin);
    return { transmission, leadEquivalent_mm: material === 'lead' ? x : archerThickness(lead, Math.max(transmission, lead.tMin)),
      clamped: x < thickness, floored: raw < fit.tMin };
  }
  let total = 0;
  for (const [material, thickness] of groups) {
    const fit = transmissionFit(kind, row, material);
    if (!fit) return null;
    const x = Math.min(thickness, fit.xMax);
    if (x < thickness) clamped = true;
    if (material === 'lead') { total += x; continue; }
    const raw = archerTransmission(fit, x);
    const own = Math.max(raw, fit.tMin);
    const onLead = Math.max(own, lead.tMin);
    if (onLead > raw) floored = true;
    total += archerThickness(lead, onLead);
  }
  const equivalent = Math.min(total, lead.xMax);
  if (equivalent < total) clamped = true;
  const raw = archerTransmission(lead, equivalent);
  if (raw < lead.tMin) floored = true;
  return { transmission: Math.max(raw, lead.tMin), leadEquivalent_mm: equivalent, clamped, floored };
}

/**
 * Leakage radiation through the same kind of stack (eq. C.8, p. 139): a pure exponential with the
 * asymptotic half-value layer of the barrier material at the leakage technique, ln2/α with α of
 * Table A.1 at 150 kVp (Table 4.7 caption, p. 46). Conservative, because the tube housing hardens
 * leakage more than the primary beam. B = max(exp(−Σ α_m·min(x_m, x_max,m)), T_min of lead), with
 * x_m the total thickness of material m.
 */
export function leakageTransmission(layers) {
  const lead = transmissionFit('kvp', 150, 'lead');
  if (!lead || !validLayers(layers)) return null;
  let clamped = false;
  let exponent = 0;
  for (const [material, thickness] of thicknessByMaterial(layers)) {
    const fit = transmissionFit('kvp', 150, material);
    if (!fit) return null;
    const x = Math.min(thickness, fit.xMax);
    if (x < thickness) clamped = true;
    exponent += fit.alpha * x;
  }
  const raw = Math.exp(-exponent);
  return { transmission: Math.max(raw, lead.tMin), clamped, floored: raw < lead.tMin };
}
