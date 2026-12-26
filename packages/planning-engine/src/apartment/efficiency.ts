import {
  AreaFraction, SQUARE_FOOT, isPhysicalBoundary, type AreaRequirements, type FloorBudget,
  type Building, type ParkingEvidence, type ParkingCount, type ParkingSchedule,
} from '@ai-floor-planner/core';
import { measureMarkedParking, measureStiltCoordination } from '@ai-floor-planner/geometry-engine';
import { apartmentParkingDemand } from '../compliance/rules/entitlements';
import { openingConflicts } from './coordinated-frame';

const hundred = AreaFraction.of(100);
const squareFeet = (mm2:AreaFraction) => mm2.div(SQUARE_FOOT).value();

export function floorBudget(floorId:string, carpet:AreaFraction, built:AreaFraction,
  common:AreaFraction, outdoor:AreaFraction, req:AreaRequirements): FloorBudget {
  const gross = built.add(common);
  const max = req.efficiency?.maxLoadingPct;
  const target = req.units.reduce((sum,u)=>sum.add(AreaFraction.of(u.targetCarpetSqFt ?? 0)),AreaFraction.of(0));
  const cap = max === undefined ? undefined : target.mul(SQUARE_FOOT).mul(hundred.add(AreaFraction.of(max))).div(hundred);
  const over = cap && gross.compare(cap)>0;
  return {
    floorId, carpetSqFt:squareFeet(carpet), outdoorSqFt:squareFeet(outdoor),
    otherPrivateSqFt:squareFeet(built.sub(carpet).sub(outdoor)), builtUpSqFt:squareFeet(built),
    commonSqFt:squareFeet(common), superBuiltUpSqFt:squareFeet(gross),
    loadingPct:gross.sub(carpet).mul(hundred).div(carpet).value(),
    efficiencyPct:carpet.mul(hundred).div(gross).value(),
    maxLoadingPct:max ?? null, budgetSqFt:cap ? squareFeet(cap) : null,
    excessSqFt:cap ? Math.max(0,squareFeet(gross.sub(cap))) : null,
    status:!cap ? 'MEASURED' : over ? 'OVER_LIMIT' : 'WITHIN_LIMIT',
  };
}

/** A door to the exterior alone does not connect a foyer to the core.
 * Check explicit indoor links only. A linked graph still needs a clear-width
 * and accessible route assessment from the site entrance. */
function reviewStiltAccess(building:Building, floorId:string, review:string[]) {
  const floor=building.floors.find(f=>f.id===floorId);
  if (!floor) return;
  const indoor=new Set(floor.rooms.filter(r=>r.type!=='parking').map(r=>r.id));
  const links=[
    ...floor.doors.map(d=>d.connectsRooms),
    ...floor.walls.filter(w=>!isPhysicalBoundary(w)).map(w=>w.roomIds),
  ].map(ids=>ids.filter(id=>indoor.has(id))).filter(ids=>ids.length>1);
  const reached=new Set(floor.rooms.filter(r=>r.type==='foyer').map(r=>r.id));
  if(reached.size) {
    for (const id of reached) for(const link of links) if(link.includes(id)) {
      for(const to of link) reached.add(to);
    }
    const missing=floor.rooms.filter(r=>(r.type==='lift'||r.type==='staircase') && !reached.has(r.id));
    if(missing.length) review.push('No continuous indoor link from the entrance foyer to '+
      missing.map(r=>r.name).join(', ')+'. Review the pedestrian layout.');
  }
  review.push('Accessible pedestrian routes and emergency vehicle access remain unverified.');
}

/** Count marked geometry separately from unverified vehicle operation.
 * An explicit project minimum survives even if the authority is unknown. */
export function parkingEvidence(building:Building, req:AreaRequirements, areas:number[]): ParkingEvidence {
  const c = building.regulatoryContext ?? {};
  const p = measureMarkedParking(building,req.parkingMode);
  const coordination = req.parkingMode==='STILT_ONLY' && building.metadata.tags?.includes('PROVISIONAL_EXISTING_PROFILE')
    ? measureStiltCoordination(building,p) : undefined;
  const demand = apartmentParkingDemand(areas,c);
  const count = (base:number|null, required:number|null, minimum:number, marked:number): ParkingCount => {
    const requested = req.visitorParkingPercent;
    const builderMinimum = base === null || requested === undefined ? minimum :
      Math.max(minimum, Math.ceil(AreaFraction.of(base).mul(hundred.add(AreaFraction.of(requested))).div(hundred).value()));
    const deficit = Math.max(required ?? 0,builderMinimum)-marked;
    return {required,builderMinimum,marked,shortfall:required===null && deficit<=0 ? null : Math.max(0,deficit)};
  };
  const cars = count(demand.carBase,demand.requiredCars,req.efficiency?.minimumCars ?? 0,p.cars);
  const twoWheelers = count(demand.bikeBase,demand.requiredBikes,req.efficiency?.minimumTwoWheelers ?? 0,p.bikes);
  const visitors = (base:number|null,n:number|null) => base===null || n===null ? null : Math.max(0,n-Math.ceil(base));
  const review:string[] = [];
  if (cars.required===null || twoWheelers.required===null) review.push('Demand needs measured flats and compatible authority, congestion zone and parking category.');
  if (!c.amendmentApplicabilityReviewed) review.push('Local amendments need review.');
  if (req.parkingMode==='MECHANICAL_STACK') review.push('Only physical bays counted. Equipment capacity needs review.');
  if (!p.drivewayWidthMm || !c.drivewayFlow) review.push('Verify driveway geometry and flow.');
  if (p.connectedIds.length!==p.markedIds.length) review.push('Some bays lack a measured straight approach to a gate-connected aisle.');
  if (p.excludedIds.length) review.push('Surface bays excluded under stilt-only policy.');
  if(coordination){
    review.push(...coordination.issues);
    review.push('Provisional frame. Verify member sizes, services, soffits and the actual vehicle route.');
    const heads=openingConflicts(building).filter(c=>c.beamId);
    if (heads.length) review.push(`Beam conflicts at ${new Set(heads.map(h=>h.openingId)).size} opening heads. Maximum shortfall ${Math.max(...heads.map(h=>h.shortfallMm))} mm. Resolve before delivery.`);
    reviewStiltAccess(building,coordination.floorId,review);
    if(coordination.bays.some(r=>r.gateTrial?.entry==='REVERSE'))review.push('Some trial paths require reversing through a gate. Review traffic direction and provide a turning area.');
    if(coordination.bays.some(r=>r.rearAxlePath&&!r.gateTrial))review.push('Some local turns have no verified connection to a gate.');
    if(coordination.access?.crossing.length)review.push('The entrance walk crosses a vehicle aisle. Verify conflicts, finished levels, slopes and door operation.');
    if(coordination.access?.turning?.spaces.some(s=>!s.clear))review.push('A foyer or lobby centre lacks a verified clear turning square. Check an alternative turning position.');
    if(coordination.access?.emergency.approaches.some(t=>!t.clear))review.push('An emergency vehicle trial is obstructed. Check gate and driveway alternatives.');
    if(coordination.bays.some(r=>r.reverseEntry==='NO_CLEAR_ARC'))review.push('One or more cars need a different turn or a revised layout.');
  } else review.push('Vehicle turns, pedestrian access, structure and beam headroom require verification.');
  return { mode:req.parkingMode, coordination, cars,twoWheelers, review, invalidIds:p.invalid,excludedIds:p.excludedIds,
    surfaceCars:p.surfaceCars,markedIds:p.markedIds,connectedIds:p.connectedIds,driveWidthMm:p.drivewayWidthMm,
    visitorCars:visitors(demand.carBase,demand.requiredCars),
    visitorTwoWheelers:visitors(demand.bikeBase,demand.requiredBikes),
    status:p.invalid.length || p.driveConflicts ? 'CONFLICT' :
      cars.shortfall || twoWheelers.shortfall ? 'SHORTFALL' : 'NOT_VERIFIED' };
}

export function measuredSchedule(p:ParkingEvidence): ParkingSchedule {
  const demand = (v:ParkingCount) => v.required===null ? null : Math.max(v.required,v.builderMinimum);
  return { evidence:p, requiredCarStalls:demand(p.cars),requiredTwoWheelerStalls:demand(p.twoWheelers),
    providedCarStalls:p.cars.marked,providedTwoWheelerStalls:p.twoWheelers.marked,
    visitorCarStalls:p.visitorCars,visitorTwoWheelerStalls:p.visitorTwoWheelers,
    stiltCarStalls:p.cars.marked-p.surfaceCars, surfaceCarStalls:p.surfaceCars,stackParkingMultiplier:1 };
}
