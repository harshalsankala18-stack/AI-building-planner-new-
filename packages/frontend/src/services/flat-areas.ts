import { AreaInputError, areaRequirements, checkApartmentFeasibility, type UnitAreaInput } from '@ai-floor-planner/core';
import { resolveIntakePlot } from './intake-plot';
import type { WizardState } from '../stores/useStudioStore';

/** Keys identify a particular apartment within its BHK group when another group is edited. */
export function apartmentInputs(wizard: WizardState) {
  return (['1BHK','2BHK','3BHK','4BHK'] as const).flatMap(type =>
    Array.from({ length: wizard.bhkCounts[type] }, (_, i) => {
      const areaId = type + '-' + (i + 1);
      const input: UnitAreaInput = {
        priority: 'mandatory', targetCarpetSqFt: wizard.bhkCarpetAreas[type],
        ...wizard.targetsByFlat?.[areaId], areaId,
      };
      return { type, input };
    }));
}

export function areaInputIssue(wizard: WizardState): string | undefined {
  const mode = wizard.areaMode;
  if (mode !== 'specified_unit_areas' && mode !== 'custom_rera') return;
  const isRectangular = !wizard.buildingShape || wizard.buildingShape === 'rectangular';
  const curvedArcAllowed = wizard.balconyGeometry === 'curved_arc' && isRectangular;
  if (
    mode === 'specified_unit_areas' &&
    wizard.balconyGeometry &&
    wizard.balconyGeometry !== 'straight' &&
    !curvedArcAllowed
  ) {
    return `Exact per-apartment areas support straight balconies, or curved_arc balconies on rectangular plans (selected "${wizard.balconyGeometry}" with "${wizard.buildingShape ?? 'rectangular'}"). Choose straight balconies or switch to automatic sizing.`;
  }
  if (mode === 'custom_rera' && !(Number(wizard.customAreaConfig?.targetCarpetAreaSqft) > 0)) {
    return 'Enter the required carpet area per apartment.';
  }
  const entries = apartmentInputs(wizard);
  if (entries.length !== wizard.flatsPerFloor) return;
  try {
    const units = entries.map(({ type, input }, i) => ({
      unitIndex: i + 1, bhkType: type, hasUtilityBalcony: wizard.includeUtilityBalcony ?? true,
      ...(mode === 'specified_unit_areas' ? input : { areaId: input.areaId }),
    }));
    const customAreaConfig = mode === 'custom_rera' ? wizard.customAreaConfig : undefined;
    const brief = areaRequirements({ areaContractVersion: 1, areaMode: mode, units, customAreaConfig,
      efficiency: wizard.efficiency,
      flatsPerFloor: wizard.flatsPerFloor, numTypicalFloors: wizard.floorsCount })!;
    const site = resolveIntakePlot(wizard);
    // A whole ft² is 2,322,576 / 25 mm². For whole-foot targets the
    // integer-mm polygon grid can represent only multiples of 25 ft².
    const strict = wizard.sizingStrategy !== 'max_utilization' &&
      (wizard.sizingStrategy !== 'optimized_range' || wizard.sizingTolerancePct === 0);
    if (mode === 'specified_unit_areas' && strict) {
      for (const { input } of entries) {
        const area = input.targetCarpetSqFt;
        if (input.priority !== 'mandatory' || typeof area !== 'number' ||
          !Number.isSafeInteger(area) || area <= 0 || area % 25 === 0) continue;
        const lower = Math.floor(area / 25) * 25;
        const options = lower > 0 ? `${lower} or ${lower + 25}` : '25';
        return `${input.areaId} · The current drawing grid cannot produce exactly ${area} sq ft. Nearby grid values include ${options} sq ft. Edit the target or choose a permitted range. Your entry has been kept.`;
      }
    }
    return checkApartmentFeasibility({ ...site, customAreaConfig, areaMode: mode,
      lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT' }, brief).conflicts[0]?.message;
  } catch (error) {
    if (error instanceof AreaInputError) {
      return error.message.replace(/units\[(\d+)\]/, (_, i) => entries[Number(i)]?.input.areaId ?? 'Flat');
    }
    if (error instanceof RangeError) return error.message;
    throw error;
  }
}
