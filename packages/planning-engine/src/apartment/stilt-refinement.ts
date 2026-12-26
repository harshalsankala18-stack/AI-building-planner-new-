import { isPhysicalBoundary, type Building, type Column } from '@ai-floor-planner/core';
import {
  columnFootprint, measureFlatAreaComponents, polygonBoundingBox, structuralPlates, supportsBeam, supportsColumn,
} from '@ai-floor-planner/geometry-engine';
import { checkStiltFit } from './coordinated-frame';
import { fitStiltWindows } from './stilt-windows';

type Axis = 'x' | 'y';
type Move = { axis: Axis; fromMm: number; deltaMm: number };
type Resize = { post: Column; dw: number; dd: number };
const axes: Axis[] = ['x', 'y'];
const same = (a: Column, b: Column) => a.position.x === b.position.x && a.position.y === b.position.y;
const projection = (b: Building) => [...measureFlatAreaComponents(b.floors[1]!,true).components.values()]
  .map(c => c.columnProjection.value());

// An unchanged opening can use its entire wall slot. If a post touches a
// jamb, move the supporting line away, never narrow the opening to make room.
function touchingJamb(b: Building) {
  for (const f of b.floors) for (const w of f.windows) {
    const wall=f.walls.find(v=>v.id===w.wallId)!;
    const along = wall.startPoint.y===wall.endPoint.y ? 'x' : 'y';
    const across = along==='x' ? 'y' : 'x';
    for (const c of f.columns) {
      const box=polygonBoundingBox(columnFootprint(c));
      const length=along==='x' ? box.width : box.height;
      const depth=along==='x' ? box.height : box.width;
      if (box[across]>w.position[across]+wall.thickness/2 ||
          box[across]+depth<w.position[across]-wall.thickness/2) continue;
      if (box[along]===w.position[along]+w.width/2 || box[along]+length===w.position[along]-w.width/2) {
        const move:Move={axis:along,fromMm:c.position[along],deltaMm:c.position[along]>w.position[along]?25:-25};
        return {post:c,move};
      }
    }
  }
}

export function hasStiltJambContact(b: Building) {
  return !!touchingJamb(b);
}

// Move a whole line on every level. Keep actual beam sections, identities and
// connectivity. Never bridge a void, create a new joint or shorten a stack.
function revise(b: Building, plates: ReturnType<typeof structuralPlates>, move?: Move,
                resize?: Resize): Building | undefined {
  const floors = [];
  for (const [i,f] of b.floors.entries()) {
    const columns = f.columns.map(c => {
      const resized = resize && same(c,resize.post)
        ? {...c, width:c.width+resize.dw, depth:c.depth+resize.dd} : c;
      return move && c.position[move.axis] === move.fromMm
        ? {...resized, position:{...c.position,[move.axis]:move.fromMm+move.deltaMm}} : resized;
    });
    const frame = plates[i]!.frame;
    const plate = i === 0 ? [...frame,...plates[1]!.frame] : frame;
    const points = new Map(columns.map(c => [c.id,c.position]));
    const prior = new Map(f.columns.map(c => [c.id,c.position]));
    if (points.size !== columns.length) return;
    for (const [j,c] of columns.entries()) {
      if (c.position === f.columns[j]!.position) continue;
      if (!supportsColumn(frame,c.position) || columns.some(o => o !== c &&
          Math.hypot(c.position.x-o.position.x,c.position.y-o.position.y)<1350)) return;
    }
    const beams = [];
    for (const m of f.beams ?? []) {
      const a = m.startColumnId && points.get(m.startColumnId);
      const z = m.endColumnId && points.get(m.endColumnId);
      if (!a || !z || (a.x !== z.x && a.y !== z.y)) return;
      const start = prior.get(m.startColumnId!), end = prior.get(m.endColumnId!);
      if (!start || !end || start.x!==m.startPoint.x || start.y!==m.startPoint.y ||
          end.x!==m.endPoint.x || end.y!==m.endPoint.y) return;
      const spanMm = Math.hypot(a.x-z.x,a.y-z.y);
      if (!spanMm || !supportsBeam(plate,a,z)) return;
      beams.push({...m,startPoint:a,endPoint:z,spanMm:Math.round(spanMm)});
    }
    floors.push({...f,columns,beams});
  }
  return {...b,floors,beams:floors.flatMap(f=>f.beams)};
}

/** Last, bounded attempt on a solved but rejected fixed-height candidate.
 * Projection on the first residential floor is a search heuristic only.
 * The caller must freshly assess all levels, parking, verticals and the frame.
 */
export function refineStiltGrid(source: Building, seed: Building, weak: readonly Column[]) {
  if (!weak.length || weak.length > 4 || seed.floors[0]?.floorUse!=='STILT_PARKING' ||
      seed.floors[1]?.floorUse!=='RESIDENTIAL' || source.floors.length !== seed.floors.length ||
      seed.floors.some((f,i)=>f.id!==source.floors[i]!.id ||
        f.floorHeight!==source.floors[i]!.floorHeight || f.elevationMm!==source.floors[i]!.elevationMm)) return;
  const plates = structuralPlates(seed.floors,seed.site.plotBoundary.points);
  const limit = projection(source);
  const maxSpan = Math.max(...source.floors.flatMap(f=>(f.beams ?? []).map(m=>
    Math.hypot(m.startPoint.x-m.endPoint.x,m.startPoint.y-m.endPoint.y))));
  const moves: Move[] = [];
  const moved = (axis:Axis,from:number) => moves.some(m=>m.axis===axis && m.fromMm+m.deltaMm===from);

  function fit(b:Building, move?:Move, resize?:Resize) {
    // Start at the user's original apertures on every attempt. A width
    // allocated to the previous frame may now be in a column's footprint.
    const raw = revise(b,plates,move,resize);
    if (!raw || raw.beams?.some(m=>Math.hypot(m.startPoint.x-m.endPoint.x,m.startPoint.y-m.endPoint.y)>maxSpan)) return;
    const fitted = fitStiltWindows({...raw,floors:raw.floors.map((f,i)=>({...f,windows:source.floors[i]!.windows}))},
      {reserveGap:true});
    if (fitted && !checkStiltFit(fitted).length) return fitted;
  }

  let current = seed;
  for (const stack of weak) {
    const post = current.floors[0]!.columns.find(c=>c.id===stack.id);
    if (!post) return;
    // Prefer the original centre. If a larger section collides with an
    // opening, try the smallest displacement of the entire supporting line.
    const choices: (Move | undefined)[] = [undefined];
    for (const axis of axes) for (const deltaMm of [25,-25]) {
      const fromMm = post.position[axis];
      if (!moved(axis,fromMm)) choices.push({axis,fromMm,deltaMm});
    }
    let next: Building | undefined;
    for (const move of choices) {
      for (const [dw,dd] of [[50,50],[50,0],[0,50]] as const) {
        next = fit(current,move,{post,dw,dd});
        if (next) break;
      }
      if (next) {
        if (move) moves.push(move);
        break;
      }
    }
    if (!next) return;
    current = next;
  }

  const affected = new Set(weak.map(c=>c.id));
  for (let step=0;step<2;step++) {
    const contact = touchingJamb(current);
    if (!contact) break;
    const {post,move}=contact;
    if (!current.floors[0]!.columns.some(c=>same(c,post)) || moved(move.axis,move.fromMm)) return;
    const next=fit(current,move);
    if (!next) return;
    moves.push(move);
    current=next;
  }
  if (touchingJamb(current)) return;

  // Recover space only on the affected lines and their immediate neighbours.
  // Never trade one apartment's usable area for another's.
  const stilt = current.floors[0]!;
  for (const c of stilt.columns) {
    if (axes.some(axis=>moved(axis,c.position[axis]))) affected.add(c.id);
  }
  const near = new Set(affected);
  for (const m of stilt.beams ?? []) {
    if (!m.startColumnId || !m.endColumnId) return;
    if (affected.has(m.startColumnId) || affected.has(m.endColumnId)) {
      near.add(m.startColumnId);
      near.add(m.endColumnId);
    }
  }
  const walls = current.floors[1]!.walls.filter(isPhysicalBoundary);
  let measured = projection(current);
  const deficit = (v:number[])=>v.reduce((sum,x,i)=>sum+Math.max(0,x-limit[i]!),0);
  const tried = new Set<string>();
  const firstRecovery = moves.length;
  for (const axis of axes) for (const c of stilt.columns) {
    if (!deficit(measured)) break;
    const fromMm = c.position[axis], key = axis+fromMm;
    if (!near.has(c.id) || moved(axis,fromMm) || tried.has(key)) continue;
    tried.add(key);
    const offsets = walls.filter(w=>w.startPoint[axis]===w.endPoint[axis])
      .map(w=>w.startPoint[axis]-fromMm).filter(d=>Math.abs(d)<=150);
    let best: { building: Building; move: Move; areas: number[] } | undefined;
    for (const deltaMm of [25,-25,50,-50,75,-75,100,-100]) {
      if (!offsets.some(d=>Math.sign(deltaMm)===Math.sign(d) && Math.abs(deltaMm)<=Math.abs(d))) continue;
      const move = {axis,fromMm,deltaMm};
      const trial = fit(current,move);
      if (!trial || touchingJamb(trial)) continue;
      const areas = projection(trial);
      const gain = (v:number[]) => v.reduce((sum,x,i)=>sum+(measured[i]!>limit[i]! ? measured[i]!-x : 0),0);
      if (areas.some((v,i)=>v>measured[i]!) || gain(areas)<=gain(best?.areas ?? measured)) continue;
      best = {building:trial,move,areas};
    }
    if (best) {
      current = best.building;
      moves.push(best.move);
      measured = best.areas;
    }
  }
  if (deficit(measured)) return;
  // A later line can recover more than an earlier one. Remove redundant
  // displacements before spending another analysis on the whole building.
  for (let i=moves.length-1;i>=firstRecovery;i--) {
    const {axis,fromMm,deltaMm} = moves[i]!;
    const undo = fit(current,{axis,fromMm:fromMm+deltaMm,deltaMm:-deltaMm});
    if (!undo || deficit(projection(undo)) || touchingJamb(undo)) continue;
    current = undo;
    moves.splice(i,1);
  }
  if (!moves.length) return;
  return {building:current,moves};
}
