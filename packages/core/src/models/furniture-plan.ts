import type { CanonicalFurnitureItem } from '../types/furniture';

// Cardinal placements store the plan footprint. Oblique placements store
// local dimensions. Recover the symbol axes before rotating about its centre.
export function localFurnitureSize(
  item: Pick<CanonicalFurnitureItem, 'widthMm' | 'depthMm' | 'rotationDeg'>,
) {
  const { widthMm, depthMm, rotationDeg } = item;
  return Math.abs((rotationDeg ?? 0) % 180) === 90
    ? { width: depthMm, depth: widthMm }
    : { width: widthMm, depth: depthMm };
}
