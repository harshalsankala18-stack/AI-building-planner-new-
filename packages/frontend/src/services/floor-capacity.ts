import {
  Direction, evaluatePlotShapeFeasibility, feasibilityFootprint,
  type BuildingShape, type MultiSheetApartmentConfig,
} from '@ai-floor-planner/core';
import type { BhkType, WizardState } from '../stores/useStudioStore';
import { apartmentInputs } from './flat-areas';
import { resolveIntakePlot } from './intake-plot';

export const profiles = [
  { label: 'Current shape', shape: undefined, note: 'Keep the selected outline.' },
  { label: 'Maximum use', shape: 'rectangular', note: 'Use a compact block within the setbacks.' },
  { label: 'Open courtyard', shape: 'o_shape_donut', note: 'Keep an open centre for light and air.' },
  { label: 'Creative', shape: 'butterfly_pinwheel', note: 'Arrange wings around a shared landing.' },
] as const;
export type Programme = BhkType | 'mix';
export type CapacityResult = {
  count: WizardState['flatsPerFloor'];
  carpet: number;
  common: number;
  court: number;
  loading: number;
  builtUp: number;
  floorArea: number;
  parkingReview: boolean;
};
export type FitRequest = { fitCandidates: MultiSheetApartmentConfig[] };
export type FitReply = { fit: CapacityResult | null; message?: string };

const sqFt = 92903.04;
const area = (p: { points: readonly {x: number; y: number}[] }) => Math.abs(
  p.points.reduce((total, a, i) => {
    const b = p.points[(i+1)%p.points.length]!;
    return total + a.x*b.y - a.y*b.x;
  }, 0),
) / 2;
const counts = [6,5,4,3,2,1] as const;

// Keep saved per-flat overrides. A change in the mix never renumbers another
// BHK group and never silently converts a fixed carpet into a sizing hint.
export function capacityPatch(w: WizardState, shape: BuildingShape, programme: Programme, count: WizardState['flatsPerFloor']): Partial<WizardState> {
  const bhkCounts = programme === 'mix' ? w.bhkCounts : {
    '1BHK': 0, '2BHK': 0, '3BHK': 0, '4BHK': 0, [programme]: count,
  };
  return { buildingShape: shape, flatsPerFloor: count, bhkCounts,
    areaMode: w.areaMode === 'custom_rera' ? 'custom_rera' : 'specified_unit_areas' };
}

export function estimateCapacity(wizard: WizardState, shape: BuildingShape, programme: Programme) {
  const plot = resolveIntakePlot(wizard);
  const box = plot.envelope;
  const manual = wizard.areaMode === 'custom_rera' ? wizard.customAreaConfig : undefined;
  const proposedLoading = manual?.loadingFactorPct ?? wizard.efficiency?.maxLoadingPct ?? 55;
  const loading = Number.isFinite(proposedLoading) && proposedLoading >= 0 ? proposedLoading : 55;
  const site = plot.plotWidthMm * plot.plotDepthMm;
  const heading = ['North','East','South','West'].indexOf(wizard.roadFacing)*90;
  // Compare each count separately. Some footprint families change with
  // apartment count, so dividing the lot by one flat size is insufficient.
  const trials = counts.flatMap(count => {
    if (box.w<=0 || box.h<=0 || !Number.isFinite(box.w*box.h)) return [];
    if (programme === 'mix' && count !== wizard.flatsPerFloor) return [];
    const candidate = {...wizard,...capacityPatch(wizard,shape,programme,count)};
    const flats = apartmentInputs(candidate);
    const targets = flats.map(f=>manual?.targetCarpetAreaSqft ?? f.input.targetCarpetSqFt);
    if (flats.length!==count || targets.some(n=>!n || !Number.isFinite(n) || n<=0)) return [];
    const footprint = feasibilityFootprint(shape,box,heading,count,flats.some(f=>parseInt(f.type)>=3));
    const court = footprint.courts.reduce((n,p)=>n+area(p),0);
    const usable = Math.max(0,Math.min(area(footprint.outline)-court,
      site*(manual?.maxGroundCoveragePct ?? 100)/100,
      manual?.permissibleFsi ? site*manual.permissibleFsi/Math.max(1,wizard.floorsCount) : Infinity));
    const carpet = targets.reduce<number>((sum,t)=>sum+t!,0);
    const preflight = evaluatePlotShapeFeasibility({...plot, flatsPerFloor:count,buildingShape:shape,
      units:flats.map(f=>({bhkType:f.type})), includeSeparateDining:wizard.includeSeparateDining,
      includeStudyRoom:wizard.includeStudyRoom,roadAccessSides:[Direction[wizard.roadFacing]]});
    return [{count,carpet, court:court/sqFt, floorArea:usable/sqFt, feasible:preflight.feasible,
      fits:preflight.feasible && carpet*sqFt*(1+loading/100)<=usable}];
  });
  return { loading, site:site/sqFt, envelope:Math.max(0,box.w)*Math.max(0,box.h)/sqFt,
    estimate:trials.find(t=>t.fits), footprint:trials.find(t=>t.fits) ?? trials[0],
    // The measured rectangular search supports one to four units. The
    // measured wings use four. Only full plan generation can confirm fit.
    checks:trials.filter(t=>t.feasible && (shape==='rectangular'?t.count<=4:t.count===4)).map(t=>t.count) };
}
