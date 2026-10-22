// Declared barrier shielding. The unshielded results never read these layers; the shielded results
// attenuate each contribution along the ray that crosses them, with the NCRP 147 Archer fits
// (shieldingTransmission.js). `ncrp` is the fit material a layer maps to; null means NCRP 147 gives no
// transmission data for it (brick: no fit or equivalence, p. 17), so a shielded result that crosses
// such a layer stays pending instead of assuming an equivalent material.
export const SHIELDING_MATERIALS = Object.freeze([
  { id: 'lead', label: 'Plomo', short: 'Pb', ncrp: 'lead' },
  // The NCRP 147 concrete fits assume standard-weight concrete, 2.4 g/cm³ (p. 20).
  { id: 'concrete', label: 'Hormigón', short: 'Hormigón', ncrp: 'concrete' },
  { id: 'brick', label: 'Ladrillo', short: 'Ladrillo', ncrp: null },
  { id: 'gypsum', label: 'Yeso laminado', short: 'Yeso', ncrp: 'gypsum' },
  { id: 'steel', label: 'Acero', short: 'Acero', ncrp: 'steel' },
  // Lead glass is specified by its certified lead equivalence (NCRP 147 p. 20): the declared mm ARE mm Pb.
  { id: 'leaded-glass', label: 'Vidrio plomado', short: 'Vidrio Pb', ncrp: 'lead', thicknessMeaning: 'lead-equivalent' },
  { id: 'plate-glass', label: 'Vidrio sin plomo', short: 'Vidrio', ncrp: 'plate-glass' },
  { id: 'wood', label: 'Madera', short: 'Madera', ncrp: 'wood' },
  { id: 'other', label: 'Otro material', short: 'Otro', ncrp: null },
].map(Object.freeze))

export const getShieldingMaterial = id => SHIELDING_MATERIALS.find(material => material.id === id)

// Thickness starts blank: the tool never assumes a barrier's construction.
export const newShieldingLayer = (id, { material = 'lead', thickness_mm = '', groupId } = {}) =>
  ({ id, material, thickness_mm, ...(groupId ? { groupId } : {}) })

const validThickness = value => value !== '' && value != null && Number.isFinite(Number(value)) && Number(value) > 0

export function shieldingSummary(layers = []) {
  if (!layers.length) return ''
  return layers.map(layer => {
    const name = getShieldingMaterial(layer.material)?.short ?? 'Material'
    return validThickness(layer.thickness_mm)
      ? `${name} ${Number(layer.thickness_mm).toLocaleString('es-ES', { maximumFractionDigits: 2 })} mm`
      : `${name} · espesor pendiente`
  }).join(' + ')
}

const mapWalls = (scene, predicate, update) =>
  ({ ...scene, walls: scene.walls.map(wall => predicate(wall) ? update(wall) : wall) })

/** Adds one layer to every listed wall. `makeId` gives each copy its own id;
 * a shared `groupId` lets a room edit the layer it added to all its walls. */
export function addShieldingLayer(scene, wallIds, layer, makeId) {
  const ids = new Set(wallIds)
  return mapWalls(scene, wall => ids.has(wall.id), wall =>
    ({ ...wall, shielding: [...(wall.shielding || []), newShieldingLayer(makeId(), layer)] }))
}

/** A per-wall edit detaches the layer from its room group, so a later room-wide
 * edit cannot overwrite a value the user changed on that wall. */
export function updateShieldingLayer(scene, wallId, layerId, patch) {
  return mapWalls(scene, wall => wall.id === wallId, wall => ({ ...wall,
    shielding: (wall.shielding || []).map(layer => {
      if (layer.id !== layerId) return layer
      const { groupId: _detached, ...rest } = layer
      return { ...rest, ...patch }
    }) }))
}

export const removeShieldingLayer = (scene, wallId, layerId) =>
  mapWalls(scene, wall => wall.id === wallId, wall =>
    ({ ...wall, shielding: (wall.shielding || []).filter(layer => layer.id !== layerId) }))

export const updateShieldingGroup = (scene, groupId, patch) =>
  mapWalls(scene, wall => (wall.shielding || []).some(layer => layer.groupId === groupId), wall =>
    ({ ...wall, shielding: wall.shielding.map(layer => layer.groupId === groupId ? { ...layer, ...patch } : layer) }))

export const removeShieldingGroup = (scene, groupId) =>
  mapWalls(scene, wall => (wall.shielding || []).some(layer => layer.groupId === groupId), wall =>
    ({ ...wall, shielding: wall.shielding.filter(layer => layer.groupId !== groupId) }))

/** Room-wide layers still shared by at least one of the room's walls. */
export function roomShieldingGroups(scene, roomId) {
  const walls = scene.walls.filter(wall => wall.roomId === roomId)
  const groups = new Map()
  for (const wall of walls) for (const layer of wall.shielding || []) {
    if (!layer.groupId) continue
    const group = groups.get(layer.groupId) || { groupId: layer.groupId, layer, wallCount: 0 }
    group.wallCount++
    groups.set(layer.groupId, group)
  }
  return { wallCount: walls.length, groups: [...groups.values()] }
}

export const shieldedWallCount = scene => scene.walls.filter(wall => wall.shielding?.length).length
