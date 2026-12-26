import { ColumnShape, isPhysicalBoundary, type Building, type Column, type Floor, type Point } from '@ai-floor-planner/core';
import { coordinateArchitecturalStairs } from '../pipeline/architectural-connections';
import {
  buildFloorKeepOutZones, columnFootprint, columnIntrudesZone, deriveUnifiedStructuralFrame,
  measureMarkedParking, polygonBoundingBox, structuralPlates, supportsColumn, supportsBeam,
  uncoveredResidentialOverlap, wallToPolygon,
} from '@ai-floor-planner/geometry-engine';

function residentialConflicts(floors: readonly Floor[]) {
  const checks = floors.filter(f=>f.floorUse==='RESIDENTIAL').map(f=>({
    walls:f.walls.map(wallToPolygon),
    outdoor:f.rooms.filter(r=>r.type==='balcony'||r.type==='utility'),
  }));
  return (c:Column)=>{
    const footprint=columnFootprint(c);
    return checks.some(({walls,outdoor})=>outdoor.some(r=>
      uncoveredResidentialOverlap(footprint,r.boundary,walls)>=0.001));
  };
}

function blocksOpening(floors:readonly Floor[]) {
  const openings=floors.flatMap(f=>[...f.windows,...f.doors].map(o=>{
    const w=f.walls.find(w=>w.id===o.wallId);
    const across=w && w.startPoint.y===w.endPoint.y;
    return {x:o.position.x,y:o.position.y,dx:across?o.width/2:(w?.thickness??230)/2,
      dy:across?(w?.thickness??230)/2:o.width/2};
  }));
  return (c:Column)=>{
    const box=polygonBoundingBox(columnFootprint(c));
    return openings.some(o=>box.x<o.x+o.dx && box.x+box.width>o.x-o.dx &&
      box.y<o.y+o.dy && box.y+box.height>o.y-o.dy);
  };
}

function withGrid(b:Building,grid:readonly Column[]) {
  return deriveUnifiedStructuralFrame({...b,beams:[],floors:b.floors.map(f=>({...f,beams:[],
    columns:grid.map(c=>({...c,floorId:f.id}))}))},{fixedGrid:true});
}

/** Recheck the final normalized sections. Only change orientation or shift
 * a complete grid line, never reduce the section to hide a collision. */
export function coordinateOutdoorEdges(b:Building) {
  const original=deriveUnifiedStructuralFrame(b);
  const ref=original.floors[0];
  if(!ref || !original.axes.isOrthogonalPlot || Math.abs(original.axes.angleRad)>1e-6) return original;
  const hit=residentialConflicts(b.floors), blocked=blocksOpening(b.floors);
  let grid=[...ref.columns];
  const overlaps=(c:Column,d:Column)=>Math.hypot(c.position.x-d.position.x,c.position.y-d.position.y)<1350;
  if(!grid.some((c,i)=>hit(c)||grid.slice(0,i).some(d=>overlaps(c,d))))return original;
  const plates=structuralPlates(b.floors,b.site.plotBoundary.points);
  const zones=buildFloorKeepOutZones(b.floors);
  const allowed=(c:Column,old:Column)=>!hit(c) && !blocked(c) &&
    plates.every(p=>supportsColumn(p.frame,c.position)===supportsColumn(p.frame,old.position)) &&
    !zones.some(z=>columnIntrudesZone({...c.position,widthMm:c.width,depthMm:c.depth,orientationDeg:c.orientationDeg},z));
  for(const [i] of grid.entries()){
    const c=grid[i]!;
    if(!hit(c)) continue;
    const turned={...c,orientationDeg:((c.orientationDeg??0)+90)%180};
    if(allowed(turned,c)){grid[i]=turned;continue;}
    search: for(let d=50;d<=500;d+=50) for(const axis of ['x','y'] as const) for(const delta of [d,-d]){
      const row=grid.filter(o=>o.position[axis]===c.position[axis]);
      const moved=row.map(o=>({...o,position:{...o.position,[axis]:o.position[axis]+delta}}));
      if(!moved.every((o,j)=>allowed(o,row[j]!) && !grid.some(other=>!row.includes(other) &&
        Math.hypot(other.position.x-o.position.x,other.position.y-o.position.y)<2000))) continue;
      grid=grid.map(o=>moved[row.indexOf(o)]??o);
      break search;
    }
  }
  // The beam generator cannot connect spans below its minimum. Reconcile
  // competing stations across every storey, then check actual connectivity.
  const usable=grid.filter(c=>!hit(c));
  const degree=(c:Column)=>ref.beams.filter(bm=>bm.startColumnId===c.id||bm.endColumnId===c.id).length;
  const priority=[...usable].sort((a,d)=>degree(d)-degree(a));
  for(const spacing of [2000,1350]){
    for(const order of [priority,usable,[...usable].reverse()]){
      const selected:Column[]=[];
      for(const c of order)if(selected.every(d=>Math.hypot(c.position.x-d.position.x,c.position.y-d.position.y)>=spacing))selected.push(c);
      if(selected.length<4)continue;
      const candidate=withGrid(b,usable.filter(c=>selected.includes(c)));
      if(candidate.floors.every((f,i)=>{
        if(!original.floors[i]?.columns.length)return true;
        if(!f.columns.length || f.columns.some(hit))return false;
        const reached=new Set([f.columns[0]!.id]);
        for(const id of reached)for(const bm of f.beams){
          if(bm.startColumnId===id && bm.endColumnId)reached.add(bm.endColumnId);
          if(bm.endColumnId===id && bm.startColumnId)reached.add(bm.startColumnId);
        }
        return reached.size===f.columns.length;
      }))return candidate;
    }
  }
  return original;
}

/** Candidate supports come from the apartment wall axes. Protect parking
 * approaches before selecting a common stack, then derive actual beams. */
export function coordinateStiltFrame(b:Building, parkingFrontage = false) {
  const first=searchStiltFrame(b,false,parkingFrontage);
  if(first.score<1e5 || (!parkingFrontage && b.floors.find(f=>f.floorUse==='RESIDENTIAL')?.apartmentUnits?.length!==2))return first.frame;
  // A short wing may need additional points along a wall to bridge the two
  // sides. Preserve the same proximity, opening and keep-out tests.
  const expanded=searchStiltFrame(b,true,parkingFrontage);
  return expanded.score<first.score?expanded.frame:first.frame;
}

function stiltSearch(b:Building,expanded:boolean, crossingAxes: readonly Point[] = []) {
  const res=b.floors.find(f=>f.floorUse==='RESIDENTIAL')!;
  const stilt=b.floors.find(f=>f.floorUse==='STILT_PARKING')!;
  const bare={...b,floors:b.floors.map(f=>({...f,columns:[]}))};
  const paths=measureMarkedParking(bare,'STILT_ONLY').approaches;
  const amenities=stilt.rooms.filter(r=>['custom','bathroom','foyer'].includes(r.type));
  const reserved=[...stilt.rooms.filter(r=>r.type==='parking'||r.architecturalRole==='VEHICLE_AISLE')
    .map(r=>r.boundary),...paths.map(p=>p.path)].map(polygonBoundingBox);
  const walls=res.walls.filter(isPhysicalBoundary);
  const oppositePair=res.apartmentUnits?.length===2;
  const offsets=expanded?[-150,150,-200,200]:oppositePair?[-150,150]:[];
  const near=oppositePair?150:125;
  const snap=(v:number)=>Math.round(v/50)*50;
  const axes=(axis:'x'|'y')=>[...new Set(walls.flatMap(w=>[w.startPoint[axis],w.endPoint[axis]]
    .flatMap(v=>[v,...offsets.map(offset=>v+offset),snap(v-100),snap(v+100)])))].sort((a,d)=>a-d);
  const xs=axes('x'),ys=axes('y');
  // A wall can also support a terminal column on the near side of a
  // crossing. Keep the normal site, wall and parking checks on these points.
  for (const p of crossingAxes) {
    for (let offset=-1000;offset<=1000;offset+=200) {
      if (!xs.includes(p.x+offset)) xs.push(p.x+offset);
      if (!ys.includes(p.y+offset)) ys.push(p.y+offset);
    }
  }
  for(const strip of stilt.rooms.filter(r=>r.architecturalRole==='OPEN_CIRCULATION' && r.width===500 && r.height===2000)) {
    xs.push(strip.x+strip.width/2);
  }
  const primary=new Set(xs);
  const midpoints=new Set(walls.filter(w=>Math.abs(w.startPoint.x-w.endPoint.x)>4200)
    .map(w=>snap((w.startPoint.x+w.endPoint.x)/2)));
  for(const x of midpoints)if(!primary.has(x))xs.push(x);
  const plates=structuralPlates(b.floors,b.site.plotBoundary.points);
  const zones=buildFloorKeepOutZones([res,stilt]);
  const outdoor=residentialConflicts(b.floors), blocked=blocksOpening(b.floors);
  const options:{c:Column;weight:number}[]=[];
  for (const x of xs) for(const y of ys) {
    const position={x,y};
    if (amenities.some(r=>x>r.x+150 && x<r.x+r.width-150 && y>r.y+150 && y<r.y+r.height-150))continue;
    const on=walls.filter(w=>{
      const a=w.startPoint,d=w.endPoint;
      return x>=Math.min(a.x,d.x)-near && x<=Math.max(a.x,d.x)+near &&
        y>=Math.min(a.y,d.y)-near && y<=Math.max(a.y,d.y)+near;
    });
    if(!on.length || !supportsColumn(plates[1]!.frame,position) || !supportsColumn(plates[0]!.frame,position)) continue;
    const horizontal=on.some(w=>w.startPoint.y===w.endPoint.y);
    for(const orientationDeg of horizontal?[90,0]:[0,90]){
      const c:Column={id:'support-'+x+'-'+y,position,floorId:res.id,width:res.columnWidthMm??300,
        depth:res.columnDepthMm??450,shape:ColumnShape.Rectangular,isStructural:true,orientationDeg};
      const box=polygonBoundingBox(columnFootprint(c));
      if(reserved.some(o=>o.x<box.x+box.width && o.x+o.width>box.x && o.y<box.y+box.height && o.y+o.height>box.y) ||
        blocked(c) || outdoor(c) || zones.some(z=>columnIntrudesZone({x,y,widthMm:c.width,depthMm:c.depth,orientationDeg},z)))continue;
      options.push({c,weight:on.length});
      break;
    }
  }
  // Grow from one support so every new column has a beam path to an
  // existing support. Favor repeated wall axes and shorter clear spans.
  const plate=plates[b.floors.indexOf(res)]!.frame;
  const distance=(a:Point,d:Point)=>Math.hypot(a.x-d.x,a.y-d.y);
  const lobby=stilt.rooms.find(r=>r.architecturalRole==='LIFT_LOBBY');
  const edge=lobby && polygonBoundingBox(lobby.boundary);
  function grow(spacing:number,mid:boolean,wallWeight=3){
    const pool=options.filter(({c:{position:{x}}})=>mid ?
      (!edge || x===edge.x || x===edge.x+edge.width ||
        Math.min(Math.abs(x-edge.x),Math.abs(x-edge.x-edge.width))>=200) : primary.has(x));
    const byX=new Map<number,number>(),byY=new Map<number,number>();
    for(const {c:{position:{x,y}}} of pool){
      byX.set(x,(byX.get(x)??0)+1);byY.set(y,(byY.get(y)??0)+1);
    }
    const trials=pool.map(({c,weight})=>({c,weight:weight*wallWeight+
      (byX.get(c.position.x)!+byY.get(c.position.y)!)/5,free:Infinity,span:Infinity,links:0}));
    const grid:Column[]=[];
    const shared=new Set<number>();
    if(edge && !oppositePair)for(const t of trials){
      const {x,y}=t.c.position;
      if(x===edge.x && trials.some(u=>u.c.position.x===x+edge.width&&u.c.position.y===y)&&
         supportsBeam(plate,{x,y},{x:x+edge.width,y})) shared.add(y);
    }
    while(grid.length<96) {
      let score=-Infinity, pick:Column|undefined;
      for(const t of trials){
        if(t.free<spacing || (grid.length && !t.links)) continue;
        const spine=edge && Math.min(Math.abs(t.c.position.x-edge.x),
          Math.abs(t.c.position.x-edge.x-edge.width))<=(oppositePair?150:0);
        const value=(spine?(shared.has(t.c.position.y)?200:50):0)+t.weight+
          Math.min(t.links,2)*5+Math.min(5500,t.free)/400-Math.max(0,t.span===Infinity?0:t.span-5500)/250;
        if(value>score){score=value;pick=t.c;}
      }
      if(!pick)break;
      grid.push(pick);
      const a=pick.position;
      for(const t of trials){
        const d=t.c.position;
        const length=distance(a,d);
        t.free=Math.min(t.free,length);
        if(t.free<spacing || length>15500 || (a.x!==d.x&&a.y!==d.y) || !supportsBeam(plate,a,d))continue;
        t.links++;
        t.span=Math.min(t.span,length);
      }
    }
    return withGrid(b,grid);
  }
  // Compare the realised beams, including the roof. An unsupported wing
  // must never improve the longest-span score by disappearing from the grid.
  const wings=(res.apartmentUnits??[]).map(u=>polygonBoundingBox(u.boundary));
  function score(frame:ReturnType<typeof grow>){
    const floor=frame.floors[0]!;
    const unsupported=wings.filter(r=>!floor.columns.some(c=>c.position.x>r.x+500 &&
      c.position.x<r.x+r.width-500 && c.position.y>=r.y && c.position.y<=r.y+r.height));
    const disconnected=frame.floors.filter(f=>{
      const root=f.columns[0];
      if(!root || !f.beams.length)return true;
      const seen=new Set([root.id]);
      for(const id of seen)for(const m of f.beams){
        if(m.startColumnId===id && m.endColumnId)seen.add(m.endColumnId);
        if(m.endColumnId===id && m.startColumnId)seen.add(m.startColumnId);
      }
      return seen.size!==f.columns.length;
    });
    return disconnected.length*1e7+unsupported.length*1e5+
      Math.max(0,...floor.beams.map(m=>Math.hypot(m.startPoint.x-m.endPoint.x,m.startPoint.y-m.endPoint.y)))+
      floor.columns.length;
  }
  return {grow,score,options};
}

// Orthogonal members meeting at interiors do not have a joint. Return the
// offending endpoints so the generator can try a different set of stations.
type BeamSegment = { readonly startPoint: Point; readonly endPoint: Point };
export function crossingEnds(frame:{readonly floors: readonly {readonly beams?:readonly BeamSegment[]}[]}) {
  const ends=new Set<string>();
  const between=(n:number,a:number,d:number)=>n>Math.min(a,d) && n<Math.max(a,d);
  for(const f of frame.floors)for(const h of f.beams??[]){
    if(h.startPoint.y!==h.endPoint.y)continue;
    for(const v of f.beams??[]){
      if(v.startPoint.x!==v.endPoint.x ||
          !between(v.startPoint.x,h.startPoint.x,h.endPoint.x) ||
          !between(h.startPoint.y,v.startPoint.y,v.endPoint.y))continue;
      for(const point of [h.startPoint,h.endPoint,v.startPoint,v.endPoint])ends.add(point.x+'/'+point.y);
    }
  }
  return ends;
}

function searchStiltFrame(b:Building,expanded:boolean,parkingFrontage:boolean) {
  const {grow,score:baseScore}=stiltSearch(b,expanded);
  function evaluate(frame:ReturnType<typeof grow>) {
    const score=baseScore(frame);
    if (!parkingFrontage || score>=1e5) return {frame,score};
    const ends=crossingEnds(frame);
    // For equal maximum spans, prefer the more distributed bearing grid.
    const rank=(f:typeof frame,value:number)=>value-2*f.floors[0]!.columns.length;
    if (!ends.size) return {frame,score:rank(frame,score)};
    // Only for new draft grids. Try omitting one optional dead end, never
    // a through support or a roof bearing. Resolve and check all levels again.
    const stilt=frame.floors[0]!;
    const roof=frame.floors.at(-1)!;
    let best={frame,score:score+1e6};
    for(const post of stilt.columns){
      const {x,y}=post.position;
      if(!ends.has(x+'/'+y) || roof.columns.some(c=>c.position.x===x && c.position.y===y) ||
         stilt.beams.filter(m=>m.startColumnId===post.id || m.endColumnId===post.id).length!==1)continue;
      const trial=withGrid(b,stilt.columns.filter(c=>c!==post));
      const value=baseScore(trial);
      if(value>=1e5 || crossingEnds(trial).size)continue;
      if(rank(trial,value)<best.score)best={frame:trial,score:rank(trial,value)};
    }
    return best;
  }
  const candidates=[grow(2000,false),grow(2150,false),grow(2000,true)];
  let best=candidates.map(evaluate).sort((a,b)=>a.score-b.score)[0]!;
  // Some short wings need a different spacing to reach the roof supports.
  // Only expand the search if every initial grid failed a hard check.
  // The geometry validator rejects column centres closer than 2 m.
  const spacings=parkingFrontage ? [2000,2250,2400,2600,2800,3000,3200] : [2000,2250,2400,2600];
  if(expanded && (parkingFrontage || best.score>=1e5))for(const spacing of spacings){
    // Wall junctions alone can seed a grid on only one side of the core.
    // Retry without their ranking bonus. All candidate posts must still
    // lie at real wall stations and pass the same clearance checks.
    for(const mid of [false,true])for(const weight of [3,0]){
      const trial=evaluate(grow(spacing,mid,weight));
      if (!parkingFrontage && weight===0 && crossingEnds(trial.frame).size) continue;
      if(trial.score<best.score)best=trial;
    }
    // In the frontage retry a connected first choice can still have a long
    // unsupported run. Finish this bounded sweep and compare actual spans.
    if(!parkingFrontage && best.score<1e5)break;
  }
  return best;
}

/** Read-only alternatives. Never heal a supplied frame during conversion.
 * Recreate every storey from one candidate grid, including the roof. */
export function* stiltAlternatives(b: Building, crossingMembers: readonly string[]) {
  const stilt = b.floors[0]!;
  const grid = stilt.columns;
  const search = stiltSearch(b, true);
  const seen = new Set<string>();
  type Frame = ReturnType<typeof withGrid>;
  function* emit(frame: Frame, strategy: string) {
    const key = JSON.stringify(frame.floors[0]!.columns.map(c => [c.position.x, c.position.y, c.orientationDeg]));
    if (seen.has(key) || search.score(frame) >= 1e5) return;
    seen.add(key);
    const floors = b.floors.map((f, i) => ({
      ...f, columns: frame.floors[i]!.columns.map((c, k) => ({ ...c, gridReference: c.id.split('_')[0] ?? 'C' + (k+1) })),
      beams: frame.floors[i]!.beams,
    }));
    yield { strategy, building: { ...b, floors, beams: floors.flatMap(f => f.beams) } as Building };
  }
  const links = stilt.beams ?? [];
  const incident = (id: string) => links.filter(m => m.startColumnId === id || m.endColumnId === id);
  // Try relocating a terminal station to another viable wall intersection.
  // Keep the number of supports, screen the whole stack and require a new solve.
  const terminal = grid.filter(c => {
    const beams = incident(c.id);
    return beams.length === 1 && crossingMembers.includes(beams[0]!.id);
  });
  const distance = (a: Column, d: Column) => Math.hypot(a.position.x-d.position.x, a.position.y-d.position.y);
  const choices = terminal.map(c => {
    const fixed = grid.filter(o => o !== c);
    const line = incident(c.id)[0]!;
    const along = line.startPoint.x === line.endPoint.x ? 'x' : 'y';
    const options = search.options.map(o => o.c).filter(o =>
      Math.abs(o.position[along]-c.position[along]) > 150 &&
      fixed.every(d => distance(o,d) >= 1900) &&
      fixed.some(d => (d.position.x === o.position.x || d.position.y === o.position.y) &&
        distance(o,d) < 7500)).sort((a,d) => distance(c,a)-distance(c,d));
    const stations: Column[] = [];
    for (const option of options) {
      if (stations.every(o => distance(o,option) >= 500)) stations.push(option);
      if (stations.length === 16) break;
    }
    return stations;
  });
  for (let rank=0; rank<16; rank++) {
    for (const [i, old] of terminal.entries()) {
      const next = choices[i]![rank];
      if (next) yield* emit(withGrid(b, grid.map(c => c === old ? next : c)), 'Move terminal support');
    }
    if (terminal.length > 1) {
      for (const offset of [0,1,3]) {
        const moved = grid.map(c => {
          const index = terminal.indexOf(c);
          const list = choices[index];
          return list?.[(rank + offset*index) % list.length] ?? c;
        });
        if (moved.every((c,i) => moved.slice(i+1).every(d => distance(c,d) >= 1350))) {
          yield* emit(withGrid(b,moved), 'Coordinate terminal supports');
        }
      }
    }
  }
  // Split a long span only at a viable wall station. The planner projects
  // a real support to the stilt. No implicit beam joint or transfer is used.
  for (const beam of [...links].sort((a,d) => (d.spanMm ?? 0)-(a.spanMm ?? 0)).slice(0,3)) {
    const a = beam.startPoint, z = beam.endPoint;
    const length = Math.hypot(a.x-z.x,a.y-z.y);
    if (length < 7500) continue;
    const mid = (c:Column) => Math.hypot(c.position.x-(a.x+z.x)/2,c.position.y-(a.y+z.y)/2);
    const candidates = search.options.map(t=>t.c).filter(c =>
      (a.x===z.x ? c.position.x===a.x : a.y===z.y && c.position.y===a.y) &&
      mid(c) <= length/2-1900 && grid.every(d => distance(c,d) >= 1900));
    const inserted: Column[] = [];
    for (const post of candidates.sort((c,d) => mid(c)-mid(d))) {
      if (inserted.some(c=>distance(c,post)<400)) continue;
      inserted.push(post);
      yield* emit(withGrid(b,[...grid,post]), 'Split long span at wall station');
      if (inserted.length === 4) break;
    }
  }
  // Compare denser and more widely spaced grids as well as the original.
  const normal = stiltSearch(b,false);
  for (const spacing of [2250, 2400, 2600, 2000, 3000, 2150, 2800, 3200]) {
    for (const pool of [normal,search]) {
      for (const weight of [0,3]) {
        for (const mid of [false,true]) yield* emit(pool.grow(spacing,mid,weight), 'Wall grid ' + spacing + ' mm');
      }
    }
  }
  // Preserve the original grid axis, moving only a terminal support.
  // Do not turn a crossing into an implied bearing or a pin joint.
  for (const old of terminal) {
    const line=incident(old.id)[0]!;
    const across=line.startPoint.x===line.endPoint.x ? 'x' : 'y';
    const along=across==='x' ? 'y' : 'x';
    const crossings=links.filter(m=>m!==line && crossingMembers.includes(m.id) &&
      m.startPoint[along]===m.endPoint[along] &&
      (m.startPoint[across]-old.position[across])*(m.endPoint[across]-old.position[across])<0 &&
      (line.startPoint[along]-m.startPoint[along])*(line.endPoint[along]-m.startPoint[along])<0)
      .map(m=>({...old.position,[along]:m.startPoint[along]}));
    if (!crossings.length) continue;
    const nearby=stiltSearch(b,true,crossings);
    const alternatives=nearby.options.map(o=>o.c).filter(post=>
      post.position[across]===old.position[across] &&
      crossings.some(p=>Math.abs(post.position[along]-p[along])<=1000) &&
      grid.every(c=>c===old || distance(c,post)>=1900));
    for (const next of alternatives.slice(0,16)) {
      yield* emit(withGrid(b,grid.map(c=>c===old?next:c)),'Shift terminal along wall');
    }
  }
}

/** Clearance checks complement the area and parking ledgers. */
export function checkStiltFit(b: Building, only?:Column) {
  const issues: string[] = [];
  const openings = blocksOpening(b.floors);
  const outdoor = residentialConflicts(b.floors);
  const zones = buildFloorKeepOutZones(b.floors);
  const stilt = b.floors[0]!;
  for (const c of only ? [only] : stilt.columns) {
    if (openings(c)) issues.push(c.id + ' overlaps a door or window.');
    if (outdoor(c)) issues.push(c.id + ' intrudes into outdoor or utility space.');
    if (zones.some(z => columnIntrudesZone({ ...c.position, widthMm: c.width, depthMm: c.depth,
      orientationDeg: c.orientationDeg },z))) issues.push(c.id + ' intrudes into a reserved zone.');
  }
  if (!only) for (const hit of openingConflicts(b)) issues.push(hit.message);
  return issues;
}

export function openingConflicts(b: Building) {
  const conflicts: {floorId:string;openingId:string;beamId?:string;shortfallMm:number;message:string}[] = [];
  for (const floor of b.floors) {
    for (const o of [...floor.doors,...floor.windows]) {
      const wall = floor.walls.find(w=>w.id===o.wallId);
      const rise = 'sillHeight' in o ? o.sillHeight : o.sillHeightMm;
      const top = o.height + (rise ?? 0);
      if (!wall || !Number.isFinite(top) || top <= 0 || top > floor.floorHeight) {
        conflicts.push({floorId:floor.id, openingId:o.id, shortfallMm:0,message:'Unverified opening height or wall for ' + o.id});
        continue;
      }
      const horizontal = wall.startPoint.y === wall.endPoint.y;
      const dx = (horizontal ? o.width : wall.thickness)/2;
      const dy = (horizontal ? wall.thickness : o.width)/2;
      for (const m of floor.beams ?? []) {
        if (floor.floorHeight-m.depthMm >= top) continue;
        const xPad = m.startPoint.x === m.endPoint.x ? m.widthMm/2 : 0;
        const yPad = m.startPoint.y === m.endPoint.y ? m.widthMm/2 : 0;
        if (o.position.x+dx > Math.min(m.startPoint.x,m.endPoint.x)-xPad &&
            o.position.x-dx < Math.max(m.startPoint.x,m.endPoint.x)+xPad &&
            o.position.y+dy > Math.min(m.startPoint.y,m.endPoint.y)-yPad &&
            o.position.y-dy < Math.max(m.startPoint.y,m.endPoint.y)+yPad) {
          conflicts.push({floorId:floor.id, openingId:o.id, beamId:m.id,
            shortfallMm:top+m.depthMm-floor.floorHeight,message:m.id+' intersects the head of '+o.id});
        }
      }
    }
  }
  return conflicts;
}

/** Optional vertical feasibility study only. Keep sills, glazing, stilt and
 * apartment geometry fixed. Actual lintel detailing still needs review. */
export function fitStiltHeights(b: Building): Building | undefined {
  const conflicts = openingConflicts(b);
  if (!conflicts.length) return b;
  if (conflicts.some(c => !c.beamId || b.floors.find(f=>f.id===c.floorId)?.floorUse !== 'RESIDENTIAL')) return;
  const extra = Math.max(...conflicts.map(c => c.shortfallMm));
  let shift = 0;
  const floors = b.floors.map(f => {
    const change = f.floorUse === 'RESIDENTIAL' ? extra : 0;
    const elevationMm = (f.elevationMm ?? NaN) + shift;
    shift += change;
    return {...f,elevationMm,floorHeight:f.floorHeight+change};
  });
  const width = Math.max(0,...b.floors.flatMap(f => (f.canonicalStaircases??[]).map(s=>s.clearWidthMm)));
  if (!(width > 0)) return;
  const rebuilt = coordinateArchitecturalStairs({...b,floors},width);
  for (const [i, floor] of rebuilt.floors.entries()) {
    const previous = b.floors[i]!;
    if (previous.doors.length !== floor.doors.length || floor.doors.some((d,k) => {
      const old=previous.doors[k]!;
      return d.id!==old.id || d.position.x!==old.position.x || d.position.y!==old.position.y ||
        d.width!==old.width || d.height!==old.height;
    })) return;
    if (!floor.stairs.length || floor.stairs.length!==previous.stairs.length ||
        floor.stairs.some(s => !(s.treadDepth>0 && s.riserHeight>0 && Number.isInteger(s.riserCount)))) return;
    if (floor.floorUse !== 'ROOF' && floor.stairs.some(s =>
      Math.abs(s.riserHeight*s.riserCount-floor.floorHeight)>1e-6)) return;
  }
  return rebuilt;
}
