import {
  auditPlanHeights, stableValueHash, type Building, type Floor, type GenerationControlState, type Polygon,
} from '@ai-floor-planner/core';
import { canonicalStairSolids, polygonBoundingBox, proposeArchitecturalStair } from '@ai-floor-planner/geometry-engine';
import { coreObstructed, stairModelIssues } from '../generator/stair-coordination';
import { coordinateArchitecturalStairs } from '../pipeline/architectural-connections';

const box = polygonBoundingBox;
type Box = ReturnType<typeof box>;
const overlaps = (a:Box,b:Box) => a.x<b.x+b.width-1e-6 && a.x+a.width>b.x+1e-6 &&
  a.y<b.y+b.height-1e-6 && a.y+a.height>b.y+1e-6;
const same = (a:number,b:number) => Math.abs(a-b)<1e-6;
function beams(f:Floor) {
  return (f.beams??[]).map(m=>{
    const p=m.startPoint,q=m.endPoint;
    const dx=p.x===q.x ? m.widthMm/2 : 0, dy=p.y===q.y ? m.widthMm/2 : 0;
    return {id:m.id,soffit:f.floorHeight-m.depthMm,x:Math.min(p.x,q.x)-dx,y:Math.min(p.y,q.y)-dy,
      width:Math.abs(q.x-p.x)+2*dx,height:Math.abs(q.y-p.y)+2*dy};
  });
}
const shortSide=(p:Polygon)=>Math.min(box(p).width,box(p).height);
const polygonKey=(p:Polygon)=>p.points.map(v=>v.x+'/'+v.y).sort().join('|');
const arrivalMismatch=(id:string)=>id+' roof arrival differs from its incoming staircase.';

/** Geometry screening for the orthogonal stilt comparison only. Stair solids
 * share the projection's thickness convention. No inference about finished
 * headroom, shaft size, lift equipment or local authority approval. */
export function auditStiltVertical(b:Building, source:Building=b) {
  const levels=auditPlanHeights(b);
  const issues=[...levels.errors,...stairModelIssues(b)];
  const stairs: {floorId:string;id:string;risers:number;riserMm:number;treadMm:number;
    widthMm:number;landingMm:number;minimumModelGapMm:number|null;governingId:string|null}[]=[];
  const lifts: {floorId:string;roomId:string;widthMm:number;depthMm:number;entryWidthsMm:number[];
    beamOverlaps:string[]}[]=[];
  const keySet=(f:Floor)=>f.rooms.filter(r=>r.type==='lift').map(r=>polygonKey(r.boundary)).sort();
  const base=keySet(b.floors[0]!);
  const review=new Set(levels.review);
  for (const [index,f] of b.floors.entries()) {
    const above=b.floors[index+1];
    if (f.floorUse==='ROOF') continue;
    if (!above || !same((above.elevationMm??NaN)-(f.elevationMm??NaN),f.floorHeight)) {
      issues.push(f.id+' has an unconfirmed rise to the next floor.');
      continue;
    }
    const frame=beams(f);
    if (JSON.stringify(base)!==JSON.stringify(keySet(f))) issues.push(f.id+' lift enclosures do not align.');
    for (const r of f.rooms.filter(r=>r.type==='lift')) {
      const enclosure=box(r.boundary);
      const beamOverlaps=frame.filter(m=>overlaps(enclosure,m)).map(m=>m.id);
      const entryWidthsMm=f.doors.filter(d=>d.connectsRooms.includes(r.id)).map(d=>d.width);
      if (!entryWidthsMm.some(w=>w>0)) issues.push(r.id+' has no modelled lift entrance.');
      lifts.push({floorId:f.id,roomId:r.id,widthMm:enclosure.width,depthMm:enclosure.height,entryWidthsMm,beamOverlaps});
    }
    for (const s of f.stairs) {
      const old=source.floors[index]?.stairs.find(v=>v.id===s.id);
      const c=f.canonicalStaircases?.find(v=>v.id===s.id);
      if (!old || !c?.floorLanding || !c.flightRiserCounts || !f.architecture ||
          !s.verticalCoreId || s.connectsFloors[0]!==f.level || s.connectsFloors[1]!==above.level) {
        issues.push(s.id+' is missing aligned canonical flights or landings.');
        continue;
      }
      const landingMm=Math.min(shortSide(c.midLanding),shortSide(c.floorLanding));
      if (!(c.clearWidthMm>0 && c.clearWidthMm>=old.landingWidth && landingMm>=c.clearWidthMm &&
          s.treadDepth>=old.treadDepth && s.treadDepth>=230 && s.riserHeight>0 && s.riserHeight<=175 &&
          c.riserCount===s.riserCount && same(c.treadWidthMm,s.treadDepth) &&
          same(s.riserHeight*s.riserCount,f.floorHeight))) {
        issues.push(s.id+' fails the stair rise, tread or landing check.');
      }
      for (const [i,flight] of [c.flight1,c.flight2].entries()) {
        const a=box(flight),run=(c.flightRiserCounts[i]!-1)*c.treadWidthMm;
        if (!(same(a.width,c.clearWidthMm)&&same(a.height,run) ||
              same(a.height,c.clearWidthMm)&&same(a.width,run))) issues.push(s.id+' flight dimensions disagree with the steps.');
      }
      const peer=above.stairs.find(v=>v.verticalCoreId===s.verticalCoreId);
      const upper=above.canonicalStaircases?.find(v=>v.id===peer?.id);
      if (!upper || !peer) issues.push(s.id+' has no corresponding stair above.');
      else if (above.floorUse==='ROOF' && (
        peer.connectsFloors[0]!==f.level || peer.connectsFloors[1]!==above.level ||
        peer.riserCount!==s.riserCount || !same(peer.riserHeight,s.riserHeight) ||
        !same(peer.treadDepth,s.treadDepth) || !same(peer.landingWidth,s.landingWidth) ||
        upper.riserCount!==c.riserCount || !same(upper.clearWidthMm,c.clearWidthMm) ||
        !same(upper.treadWidthMm,c.treadWidthMm) || !upper.floorLanding ||
        upper.flightRiserCounts?.[0]!==c.flightRiserCounts[0] || upper.flightRiserCounts?.[1]!==c.flightRiserCounts[1] ||
        polygonKey(upper.flight1)!==polygonKey(c.flight1) || polygonKey(upper.flight2)!==polygonKey(c.flight2) ||
        polygonKey(upper.midLanding)!==polygonKey(c.midLanding) || polygonKey(upper.floorLanding)!==polygonKey(c.floorLanding)
      )) issues.push(arrivalMismatch(s.id));
      const projected=upper && above.floorUse!=='ROOF'
        ? canonicalStairSolids(upper,above.floorHeight,above.slabThicknessMm).map(v=>({
          ...box(v.boundary),id:v.sourceId,soffit:f.floorHeight+v.bottom})) : [];
      let minimumModelGapMm:number|null=null,governingId:string|null=null;
      for (const z of canonicalStairSolids(c,f.floorHeight,f.slabThicknessMm)) {
        const footprint=box(z.boundary);
        for (const obstruction of [...frame,...projected]) {
          if (!overlaps(footprint,obstruction)) continue;
          const gap=obstruction.soffit-z.top;
          if (minimumModelGapMm===null || gap<minimumModelGapMm) {
            minimumModelGapMm=gap;
            governingId=obstruction.id;
          }
        }
      }
      if (minimumModelGapMm!==null && !(minimumModelGapMm>0 &&
          minimumModelGapMm>=Math.max(c.headroomMm??0,s.headroomMm??0))) issues.push(s.id+' has a stair obstruction or shortfall.');
      stairs.push({floorId:f.id,id:s.id,risers:s.riserCount,riserMm:s.riserHeight,treadMm:s.treadDepth,
        widthMm:c.clearWidthMm,landingMm,minimumModelGapMm,governingId});
    }
  }
  const liftBeamContacts=lifts.reduce((n,r)=>n+r.beamOverlaps.length,0);
  if (liftBeamContacts) review.add('Beams overlap lift enclosure outlines. Resolve clear shaft dimensions with wall and beam details.');
  review.add('Confirm lift pits, headroom, equipment, roof enclosure, fire access and city requirements.');
  review.add('Check finished stair headroom, soffits, handrails and landings. Missing overhead geometry is unknown.');
  if (levels.floors.some(f=>f.slabAssumed)) review.add('Missing thicknesses use the 150 mm projection assumption.');
  return {status:issues.length?'BLOCKED' as const:'REVIEW_REQUIRED' as const,issues:[...new Set(issues)],
    stairs,lifts,liftBeamContacts,levels,review:[...review]};
}

interface RoofStairReview {
  status: 'REVIEW_REQUIRED' | 'BLOCKED' | 'UNCHANGED';
  candidate?: Building;
  repairedStairIds: string[];
  issues: string[];
  review: string[];
}

const identical = (a: unknown, b: unknown) => stableValueHash(a) === stableValueHash(b);

/**
 * Explicit comparison only. The old apartment generator solved the last flight twice,
 * once at each wall thickness. Reproduce BOTH stored designs before offering the
 * incoming flight as the roof depiction. Never run on load or change a saved revision.
 */
export function reviewRoofStairArrivals(source: Building, locks?: GenerationControlState): RoofStairReview {
  const review = new Set<string>();
  const blocked = (...issues: string[]): RoofStairReview => ({
    status: 'BLOCKED', issues, review: [...review], repairedStairIds: [],
  });
  try {
    const roof = source.floors.at(-1), lower = source.floors.at(-2);
    if (!lower || !roof || roof.floorUse !== 'ROOF' || !roof.stairs.length ||
        source.floors.filter(f => f.floorUse === 'ROOF').length !== 1 ||
        new Set(source.floors.map(f => f.id)).size !== source.floors.length) {
      return blocked('A unique roof and incoming floor with modelled stairs are required.');
    }
    const before = auditStiltVertical(source);
    before.review.forEach(note => review.add(note));
    const records = source.floors.flatMap(f => f.canonicalStaircases ?? []);
    if (new Set(records.map(s => s.id)).size !== records.length ||
        !identical(records, source.canonicalStaircases ?? []) ||
        source.floors.some(f => f.stairs.length !== f.canonicalStaircases?.length ||
          new Set(f.stairs.map(s => s.verticalCoreId)).size !== f.stairs.length ||
          f.stairs.some((s, i) => !s.verticalCoreId || s.floorId !== f.id ||
            f.canonicalStaircases?.[i]?.id !== s.id || f.canonicalStaircases[i]?.floorId !== f.id))) {
      return blocked('Stair identities, cores or floor and building canonical records disagree.');
    }
    if (!before.issues.length) return {status: 'UNCHANGED', repairedStairIds: [], issues: [], review: [...review]};
    const eligible = new Set(lower.stairs.map(s => arrivalMismatch(s.id)));
    if (before.issues.some(issue => !eligible.has(issue))) return blocked(...before.issues);
    if (lower.floorUse !== 'RESIDENTIAL' || source.metadata.areaAssessment?.outcome !== 'EXACT' ||
        lower.stairs.length !== roof.stairs.length) {
      return blocked('Only aligned, generated exact apartment stair arrivals can be compared.');
    }

    // A detached replay is a reference, never the output. It must leave every
    // floor, opening and stair unchanged except the identified roof records.
    const target = 1500;
    const replay = coordinateArchitecturalStairs(structuredClone(source), target);
    const proposed = replay.floors.at(-1)!;
    const repairedStairIds: string[] = [];
    for (const [index, f] of source.floors.entries()) {
      const expected = replay.floors[index]!;
      if (!identical(f.doors, expected.doors) || !identical(f.walls, expected.walls) ||
          f.stairs.length !== expected.stairs.length || f.stairs.length !== roof.stairs.length) {
        return blocked(f.id + ' would require changes to access, enclosures or core count.');
      }
      for (const [i, stair] of f.stairs.entries()) {
        const rooms = f.rooms.filter(r => r.id + ':stair' === stair.id);
        const room = rooms[0];
        if (rooms.length !== 1 || !room || room.floorId !== f.id || room.type !== 'staircase' ||
            room.rotation !== 0 || room.locked || locks?.lockedFloorIds.includes(f.id) ||
            locks?.protectedCoreIds.includes(stair.verticalCoreId!) ||
            locks?.lockedEntityIds.some(id => id === stair.id || id === room.id) ||
            coreObstructed(f, room, 75)) {
          return blocked(stair.id + ' has a protected, obstructed or unrecognised stair enclosure.');
        }
        const doors = f.doors.filter(d => d.connectsRooms.includes(room.id));
        const door = doors[0];
        const walls = f.walls.filter(w => w.id === door?.wallId);
        const host = walls[0];
        const destination = f.rooms.find(r => r.id === door?.connectsRooms[1]);
        if (doors.length !== 1 || !door || walls.length !== 1 || !host || !destination ||
            host.thickness !== (f === roof ? 100 : 150) || door.width !== (f === roof ? 1050 : 1200) ||
            door.type !== (f === roof ? 'single' : 'open_passage') || door.height !== 2100) {
          return blocked(stair.id + ' does not match the generated access and wall detail.');
        }
        if (destination.architecturalRole === 'ROOF_EQUIPMENT_ZONE') {
          review.add(door.id + ' opens into a roof equipment zone. Verify a clear route to the terrace.');
        }
        const canonical = f.canonicalStaircases![i]!;
        const solved = expected.canonicalStaircases![i]!;
        const model = expected.stairs[i]!;
        if (identical(canonical, solved) && identical(stair, model)) continue;
        if (f !== roof || room.architecturalRole !== 'STAIR_MUMTY') {
          return blocked(stair.id + ' differs from the generated incoming staircase.');
        }
        const legacy = proposeArchitecturalStair(room, host, lower.floorHeight, stair.id, target, 175, door.position);
        if (!identical(canonical, legacy) || !identical(stair, {
          ...model, landingWidth: legacy.clearWidthMm, treadDepth: legacy.treadWidthMm,
        })) return blocked(stair.id + ' is not an exact reproduction of the legacy roof calculation.');
        repairedStairIds.push(stair.id);
      }
    }
    if (repairedStairIds.length !== before.issues.length) return blocked(...before.issues);
    const floors = source.floors.map(f => f === roof
      ? {...f, stairs: proposed.stairs, canonicalStaircases: proposed.canonicalStaircases} : f);
    const candidate = structuredClone({...source, floors, canonicalStaircases: floors.flatMap(f => f.canonicalStaircases!)});
    const after = auditStiltVertical(candidate, source);
    if (after.issues.length) return blocked(...after.issues);
    return {status: 'REVIEW_REQUIRED', candidate, repairedStairIds, issues: [], review: [...review]};
  } catch {
    return blocked('Incomplete or invalid stair geometry prevented an exact comparison.');
  }
}
