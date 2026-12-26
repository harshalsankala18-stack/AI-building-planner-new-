import { AreaFraction, SQUARE_FOOT } from './area-arithmetic';
import { AreaInputError, areaRequirements, type AreaRequirements } from './area-requirements';
import { resolveDefaultSetbacks, setbackEnvelope } from './models/setback-envelope';
import type { MultiSheetApartmentConfig as Config } from './types/multi-sheet-apartment';

export type AreaSite = Pick<Config, 'plotWidthMm' | 'plotDepthMm' | 'setbacksMm' | 'lotAllotmentMode' |
  'areaMode' | 'customAreaConfig'>;

export interface AreaConflict {
  readonly code: 'AREA_EXCEEDS_PLOT' | 'AREA_EXCEEDS_ENVELOPE' | 'AREA_LOADING_CONFLICT' | 'AREA_IMPLIED_BUILT_UP';
  readonly areaIds: readonly string[];
  readonly message: string;
}

export interface AreaFeasibility {
  /** A necessary-condition test only. No claim of geometric feasibility. */
  readonly status: 'INFEASIBLE' | 'NO_CONFLICT_FOUND';
  readonly conflicts: readonly AreaConflict[];
  readonly lockedSuperToBuiltRatio?: string;
  readonly minimumNonVoidMm2: number;
  readonly availableMm2: number;
}

function effectiveSetbacks(site: AreaSite) {
  const { plotWidthMm: width, plotDepthMm: depth } = site;
  if (!(Number.isFinite(width) && Number.isFinite(depth) && width > 0 && depth > 0 && Number.isFinite(width * depth))) {
    throw new AreaInputError('plot', 'Supply finite positive plot dimensions in millimetres.');
  }
  if (site.lotAllotmentMode === 'FULL_LOT_100_PERCENT') return { left: 0, right: 0, front: 0, rear: 0 };
  const base = site.setbacksMm ?? resolveDefaultSetbacks(width, depth);
  const custom = site.areaMode === 'custom_rera' ? site.customAreaConfig?.setbacksMm : undefined;
  const result = { left: custom?.left ?? base.left, right: custom?.right ?? base.right,
    front: custom?.front ?? base.front, rear: custom?.rear ?? base.rear };
  for (const [side, length] of Object.entries(result)) {
    if (!Number.isFinite(length) || length < 0) {
      throw new AreaInputError('setbacksMm.' + side, 'Use non-negative setback dimensions in millimetres.');
    }
  }
  return result;
}

export function apartmentEnvelope(site: AreaSite) {
  return setbackEnvelope(site.plotWidthMm, site.plotDepthMm, effectiveSetbacks(site));
}

const exact = AreaFraction.of;
const zero = exact(0);
const sqft = (amount: AreaFraction) => amount.div(SQUARE_FOOT).value().toLocaleString('en-IN', { maximumFractionDigits: 6 });

/** All flats share a single proportional pool on each floor. For each locked pair
 * S/B fixes the multiplier k. A super-only target then implies B=S/k >= C.
 * A missing S contributes at least k*B (or k*C). With no fixed pair k >= 1.
 * Only prove contradictions. Do not assume core sizes, coverage or room efficiencies.
 */
export function checkApartmentFeasibility(
  site: AreaSite, requirements: AreaRequirements,
): AreaFeasibility {
  const sb = effectiveSetbacks(site);
  const width = exact(site.plotWidthMm), depth = exact(site.plotDepthMm);
  const w = width.sub(exact(sb.left)).sub(exact(sb.right));
  const h = depth.sub(exact(sb.front)).sub(exact(sb.rear));
  const capacity = w.compare(zero) > 0 && h.compare(zero) > 0 ? w.mul(h) : zero;
  const locked = requirements.units.filter(u => u.priority === 'mandatory' && u.targetCarpetSqFt !== undefined);
  const conflicts: AreaConflict[] = [];
  let pair: { id: string; ratio: AreaFraction } | undefined;
  for (const unit of locked) {
    if (unit.targetBuiltUpSqFt === undefined || unit.targetSuperBuiltUpSqFt === undefined) continue;
    const ratio = exact(unit.targetSuperBuiltUpSqFt).div(exact(unit.targetBuiltUpSqFt));
    if (!pair) pair = { id: unit.areaId, ratio };
    else if (ratio.compare(pair.ratio) !== 0) {
      conflicts.push({
        code: 'AREA_LOADING_CONFLICT', areaIds: [pair.id, unit.areaId],
        message: pair.id + ' and ' + unit.areaId + ' require different super built-up / built-up ratios (' +
          pair.ratio.fraction() + ' and ' + ratio.fraction() + '). Review their targets. One floor uses one proportional common share.',
      });
    }
  }
  const k = pair?.ratio ?? exact(1);
  let minimum = zero;
  for (const unit of locked) {
    const carpet = exact(unit.targetCarpetSqFt!);
    const built = unit.targetBuiltUpSqFt === undefined ? carpet : exact(unit.targetBuiltUpSqFt);
    const gross = unit.targetSuperBuiltUpSqFt === undefined ? k.mul(built) : exact(unit.targetSuperBuiltUpSqFt);
    if (pair && unit.targetBuiltUpSqFt === undefined && gross.compare(k.mul(carpet)) < 0) {
      conflicts.push({
        code: 'AREA_IMPLIED_BUILT_UP', areaIds: [pair.id, unit.areaId],
        message: unit.areaId + ' would have only ' + gross.div(k).fraction() + ' ft² built-up under ' + pair.id +
          '’s common share ratio, below its ' + unit.targetCarpetSqFt + ' ft² carpet. Review the super built-up target.',
      });
    }
    minimum = minimum.add(gross.mul(SQUARE_FOOT));
  }
  if (locked.length && !conflicts.length && minimum.compare(capacity) > 0) {
    const exceedsPlot = minimum.compare(width.mul(depth)) > 0;
    conflicts.push({
      code: exceedsPlot ? 'AREA_EXCEEDS_PLOT' : 'AREA_EXCEEDS_ENVELOPE',
      areaIds: locked.map(u => u.areaId),
      message: 'Mandatory requirements need at least ' + sqft(minimum) + ' ft² per floor. The available envelope has ' +
        sqft(capacity) + ' ft² before other deductions. Review the mix or plot dimensions.',
    });
  }
  return { status: conflicts.length ? 'INFEASIBLE' : 'NO_CONFLICT_FOUND', conflicts,
    lockedSuperToBuiltRatio: pair?.ratio.fraction(), minimumNonVoidMm2: minimum.value(), availableMm2: capacity.value() };
}

export class AreaFeasibilityError extends Error {
  constructor(readonly evidence: AreaFeasibility) { super(evidence.conflicts[0]!.message); }
}

export function requireAreaFeasibility(config: Config, requirements = areaRequirements(config)) {
  if (!requirements || requirements.mode === 'auto_built_up') return;
  const evidence = checkApartmentFeasibility(config, requirements);
  if (evidence.status === 'INFEASIBLE') throw new AreaFeasibilityError(evidence);
  return evidence;
}
