import { Direction, type MultiSheetApartmentConfig, type SiteZone, type Polygon } from '@ai-floor-planner/core';
import { apartmentParkingDemand } from '../compliance/rules/entitlements';
import type { Box2D } from '../interpretation/space-filling-snapper';

const lane = 6000;
// Site layout and bay approaches must agree on where the rear service drive begins.
export const rearServices = { dgW:5000, ugwtW:4000, stpW:4000, owcW:3000, rwhW:3000 };
const rearDriveX = Object.values(rearServices).reduce((sum,w)=>sum+w,0);
export function perimeterParking(c: MultiSheetApartmentConfig, e: Box2D) {
  return c.parkingMode === 'STILT_ONLY' && c.verticalStackType === 'STILT_PLUS_N' &&
    c.roadAccessSides?.[0] === Direction.North && c.lotAllotmentMode !== 'FULL_LOT_100_PERCENT' &&
    e.x >= lane && e.x + e.w + lane <= c.plotWidthMm && e.y >= lane &&
    e.y + e.h + lane + 3000 <= c.plotDepthMm && c.plotWidthMm > 24000 &&
    (c.plotDepthMm-e.y-e.h-lane) * (c.plotWidthMm-14400) >= lane * e.h;
}

/** Front cross-aisle links both sides. Move the garden to the remaining
 * frontage only when it fits. No regulatory ROS or swept-path claim. */
export function stiltOnlySite(zones: SiteZone[], c: MultiSheetApartmentConfig, e: Box2D,
  rect: (x:number,y:number,w:number,h:number)=>Polygon, perimeter: boolean, entranceAxis?:number) {
  if (c.parkingMode !== 'STILT_ONLY') return;
  if (!perimeter) {
    for (const [i,z] of zones.entries()) {
      if (z.kind === 'parking' || z.kind === 'vehicle_circulation' && z.id.includes('driveway')) {
        const xs = z.boundary.points.map(p => p.x);
        const ys = z.boundary.points.map(p => p.y);
        const minDim = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
        zones[i] = {
          ...z,
          kind: 'vehicle_circulation',
          name: 'Vehicle forecourt for review',
          ...(minDim >= 3000 ? { regulatoryUse: 'DRIVEWAY' as const } : {}),
          reviewStatus: 'UNREVIEWED',
        };
      }
    }
    return;
  }
  const w = c.plotWidthMm, front = e.y+e.h, remaining = c.plotDepthMm-front-lane;
  const keep = zones.filter(z => z.id === 'site_zone_bldg_plinth' || z.kind === 'service' ||
    z.kind === 'pedestrian_circulation' || z.id === 'site_zone_rear_service_road');
  zones.length = 0;
  for (const z of keep) zones.push(z.id === 'site_zone_rear_service_road'
    ? {...z, regulatoryUse:'DRIVEWAY',reviewStatus:'UNREVIEWED'} : z);
  function zone(id:string,x:number,y:number,width:number,h:number,garden=false) {
    zones.push({ id:'site_zone_'+id, kind:garden?'garden':'vehicle_circulation',
      name:garden?'Proposed landscaped garden':id.replaceAll('_',' '),
      ...(garden?{}:{regulatoryUse:'DRIVEWAY' as const}), boundary:rect(x,y,width,h),
      area:width*h,accessLinks:garden?[]:['road_main'],source:'GENERATED',reviewStatus:'UNREVIEWED' });
  }
  zone('west_drive',0,e.y,e.x,e.h);
  const keepGreen = Math.max(0,w-e.x-e.w-lane);
  zone('east_drive',e.x+e.w,e.y,lane,e.h);
  if (keepGreen) zone('east_garden',w-keepGreen,e.y,keepGreen,e.h,true);
  zone('cross_aisle',2400,front,w-2400,lane);
  const west=entranceAxis===undefined ? 2400 : Math.max(2400,e.x-lane);
  const east=entranceAxis===undefined ? w-lane : e.x+e.w;
  if(west>2400)zone('west_edge',2400,front+lane,west-2400,remaining,true);
  zone('main_entry_gate',west,front+lane,lane,remaining);
  if(entranceAxis!==undefined && entranceAxis>west+lane+900 && entranceAxis<east-900){
    const start=entranceAxis-900;
    zone('landscape',west+lane,front+lane,start-west-lane,remaining,true);
    zones.push({id:'site_zone_north_walk',kind:'pedestrian_circulation',name:'Entrance walk to crossing',
      boundary:rect(start,front+lane,1800,remaining),area:1800*remaining,
      accessLinks:['acc_walk_entry','site_zone_cross_aisle'],source:'GENERATED',reviewStatus:'UNREVIEWED'});
    zone('east_landscape',start+1800,front+lane,east-start-1800,remaining,true);
  }else zone('landscape',west+lane,front+lane,east-west-lane,remaining,true);
  zone('main_exit_gate',east,front+lane,lane,remaining);
  if(east+lane<w)zone('east_edge',east+lane,front+lane,w-east-lane,remaining,true);
}

export type ParkingCell = Box2D & { kind: 'car' | 'bike' | 'access' };
type Ends = { front: boolean; back: boolean };
const alignedEnds = (b:Box2D, core:Box2D): Ends => ({
  front:b.y+b.h===core.y+core.h, back:b.y===core.y && b.x>=rearDriveX,
});
// A projecting wing need not end flush with the core. Only count a full
// exposed end if neither the core nor another wing blocks its approach.
function exposedEnds(b:Box2D, boxes:readonly Box2D[], core:Box2D): Ends {
  const obstacles = [...boxes,core].filter(r=>r!==b && r.x<b.x+b.w && r.x+r.w>b.x);
  return {
    front: !obstacles.some(r=>r.y+r.h>b.y+b.h),
    back: b.x>=rearDriveX && !obstacles.some(r=>r.y<b.y),
  };
}
/** Pack perpendicular car bays facing the side drive, with cycles facing
 * the front or rear aisle. Every residual strip remains explicit. */
export function frontageCells(b: Box2D, core: Box2D, amenity: number, replaceCars = 0, reservePost=false,
  {front,back}=alignedEnds(b,core)): ParkingCell[] {
  const west = b.x < core.x;
  const cells: ParkingCell[] = [];
  const put = (x:number,y:number,w:number,h:number,kind:ParkingCell['kind']='access') => {
    if (w>0 && h>0) cells.push({x:west?b.x+x:b.x+b.w-x-w,y:b.y+amenity+y,w,h,kind});
  };
  const height = b.h - amenity, span = height - 700;
  if (span < 5000 || b.w < 6000) return [];
  const cars = Math.max(1,Math.floor(span/2500)-replaceCars);
  const extra = Math.floor((span-2500*cars)/1000);
  put(0,0,350,height);
  put(350,0,5000,350);
  let y = 350;
  for (let i=0;i<cars;i++,y+=2500) put(350,y,5000,2500,'car');
  for (let i=0;i<extra;i++,y+=1000) {
    put(350,y,2000,1000,'bike');
    put(2350,y,3000,1000);
  }
  put(350,y,5000,height-y);
  const bikeCount = !amenity && (front || back) ? Math.floor((b.w-5700)/1000) : 0;
  if (bikeCount) {
    const start = front ? height-2350 : 350;
    put(5350,0,b.w-5350,start);
    // Move residual frontage between two full-sized groups. A structural
    // post may use this strip only after window and approach tests.
    const gap=reservePost && bikeCount>=6 && b.w-5350-1000*bikeCount>=850 ? 500 : 0;
    const split=Math.floor(bikeCount/2);
    if(gap)put(5350+split*1000,start,gap,2000);
    for (let i=0;i<bikeCount;i++) put(5350+1000*i+(i>=split?gap:0),start,1000,2000,'bike');
    put(5350+1000*bikeCount+gap,start,b.w-5350-1000*bikeCount-gap,2000);
    put(5350,start+2000,b.w-5350,height-start-2000);
  } else put(5350,0,b.w-5350,height);
  return cells;
}

/** Explore exchanging car positions for a row of two-wheelers, subject to
 * the same target mix used for selecting and materialising this candidate. */
export function parkingGoals(c:MultiSheetApartmentConfig) {
  const targets = (c.units ?? []).map(u=> (u.targetCarpetSqFt ?? 0)*92903.04);
  const demand = apartmentParkingDemand(Array.from({length:c.numTypicalFloors},()=>targets).flat(),c.regulatoryContext ?? {});
  const visitor = c.visitorParkingPercent;
  const goal = (n:number|null,base:number|null,minimum=0) =>
    Math.max(n ?? 0, minimum, base && visitor ? Math.ceil(base*(100+visitor)/100) : 0);
  return {
    cars:goal(demand.requiredCars,demand.carBase,c.efficiency?.minimumCars),
    bikes:goal(demand.requiredBikes,demand.bikeBase,c.efficiency?.minimumTwoWheelers),
  };
}

export function stiltRows(boxes: readonly Box2D[],core: Box2D, {bikes,cars}: ReturnType<typeof parkingGoals>,
  reservePost=false, wing=false) {
  const ends = boxes.map(b=>wing ? exposedEnds(b,boxes,core) : alignedEnds(b,core));
  const choices = boxes.map((b,i) => {
    const amenity = i===0 ? Math.min(4200,b.h-5750) : 0;
    return [0,1,2,3].map(n=>frontageCells(b,core,amenity,n,reservePost,ends[i]));
  });
  const indices = choices.map(()=>0);
  const selected = () => choices.map((v,i)=>v[indices[i]!]!);
  const count = (cells:ParkingCell[],k: ParkingCell['kind'])=>cells.filter(c=>c.kind===k).length;
  for (;;) {
    const all = selected().flat();
    if (count(all,'bike')>=bikes || count(all,'car')<=cars) break;
    let best = -1, gain = 0;
    choices.forEach((group,i)=>{
      const j = indices[i]!, next = group[j+1];
      if (!next) return;
      const delta = count(next,'bike')-count(group[j]!,'bike');
      if (delta>gain) { gain=delta; best=i; }
    });
    if (best<0) break;
    indices[best] = indices[best]! + 1;
  }
  const rows = selected();
  let missing = bikes - count(rows.flat(),'bike');
  if (missing<=0 && count(rows.flat(),'car')>=cars) return rows;
  // A long wing may face both aisles. Split only the open inner strip on
  // its exposed rear edge, keeping the service yards and the amenity wing clear.
  const rear = Math.min(...boxes.map(b=>b.y));
  for (let i=1; i<boxes.length && missing>0; i++) {
    const b = boxes[i]!, row = rows[i]!;
    if (b.y!==rear) continue;
    const inner = b.x<core.x ? b.x+5350 : b.x;
    const index = row.findIndex(c=>c.kind==='access' && c.y===rear &&
      c.x===inner && c.w===b.w-5350 && c.h>=2350+1800);
    if (index<0) continue;
    const strip = row[index]!;
    const start = Math.max(strip.x+350,rearDriveX);
    const end = strip.x+strip.w;
    const n = Math.min(missing,Math.floor((end-350-start)/1000));
    if (n<=0) continue;
    const cells: ParkingCell[] = [
      {...strip,h:350},
      {...strip,y:rear+350,w:start-strip.x,h:2000},
      {...strip,y:rear+350,x:start+1000*n,w:end-start-1000*n,h:2000},
      {...strip,y:rear+2350,h:strip.h-2350},
    ];
    for (let k=0;k<n;k++) cells.push({x:start+1000*k,y:rear+350,w:1000,h:2000,kind:'bike'});
    row.splice(index,1,...cells);
    missing -= n;
  }
  if (missing<=0 && count(rows.flat(),'car')>=cars) return rows;
  return fitCorners(rows,boxes,core,cars,bikes,ends);
}

// Canonical coordinates run from the side drive (x=0) towards the core.
// The second driveway is at the top of the local box. Reserve a perimeter
// strip, enumerate full-sized bays, and leave all unused space as circulation.
type Corner = { sideCars:number; sideBikes:number; endCars:number; endBikes:number; opposite:number };
const margin = 200;
function cornerOptions(b:Box2D,{front,back}:Ends) {
  const best=new Map<number,Corner>();
  if (!front && !back) return best;
  const w=b.w-2*margin, h=b.h-2*margin;
  if (w<5000+1800 || h<5000+1800) return best;
  for (let sideCars=0;sideCars*2500<=h;sideCars++) {
    const sideFree=h-sideCars*2500;
    for (let sideBikes=0;sideBikes*1000<=sideFree;sideBikes++) {
      const endFree=sideFree-sideBikes*1000;
      // Depth occupied on the side within the last 5 m and last 2 m.
      const depth = (d:number) => sideCars && sideFree<d ? 5000 : sideBikes && endFree<d ? 2000 : 0;
      const carStart=depth(5000), bikeStart=depth(2000);
      for (let endCars=0;endCars*2500<=w-carStart;endCars++) {
        const endBikes=Math.floor((w-endCars*2500-bikeStart)/1000);
        const opposite=front && back && h>=8800 ? Math.floor((w-5000)/1000) : 0;
        const total=sideCars+endCars, old=best.get(total);
        if (!old || old.sideBikes+old.endBikes+old.opposite<sideBikes+endBikes+opposite) {
          best.set(total,{sideCars,sideBikes,endCars,endBikes,opposite});
        }
      }
    }
  }
  return best;
}

function cornerCells(b:Box2D,core:Box2D,c:Corner,bikeLimit:number,front:boolean):ParkingCell[] {
  const west=b.x<core.x;
  const cells:ParkingCell[]=[];
  function park(x:number,y:number,w:number,h:number,kind:'car'|'bike') {
    if (kind==='bike' && bikeLimit--<=0) return;
    cells.push({x:west?b.x+x:b.x+b.w-x-w,y:front?b.y+y:b.y+b.h-y-h,w,h,kind});
  }
  let y=margin, x=b.w-margin;
  for(let i=0;i<c.sideCars;i++,y+=2500) park(margin,y,5000,2500,'car');
  for(let i=0;i<c.sideBikes;i++,y+=1000) park(margin,y,2000,1000,'bike');
  for(let i=0;i<c.endCars;i++,x-=2500) park(x-2500,b.h-margin-5000,2500,5000,'car');
  for(let i=0;i<c.endBikes;i++,x-=1000) park(x-1000,b.h-margin-2000,1000,2000,'bike');
  for(let i=0;i<c.opposite;i++) park(margin+5000+i*1000,margin,1000,2000,'bike');
  // Tile the complement without splitting any stall. The approach check
  // runs independently against walls, columns, adjacent bays and the site.
  const bays=[...cells];
  const xs=[...new Set([b.x,b.x+b.w,...bays.flatMap(p=>[p.x,p.x+p.w])])].sort((a,d)=>a-d);
  for (let i=1;i<xs.length;i++) {
    const left=xs[i-1]!,right=xs[i]!;
    let from=b.y;
    const fill=(to:number)=>{
      if (to>from) cells.push({x:left,y:from,w:right-left,h:to-from,kind:'access'});
    };
    for(const p of bays.filter(p=>p.x<right && p.x+p.w>left).sort((a,d)=>a.y-d.y)) {
      fill(p.y);
      from=p.y+p.h;
    }
    fill(b.y+b.h);
  }
  return cells;
}

// Use the fewest changed wings that meet both counts. Never consume the
// amenity wing, or replace the measured fallback with an infeasible option.
function fitCorners(rows:ParkingCell[][],boxes:readonly Box2D[],core:Box2D,cars:number,bikes:number,ends:Ends[]) {
  type Choice={cars:number;bikes:number;corner?:Corner};
  const options:Choice[][]=rows.map((row,i)=>{
    const current:Choice={cars:row.filter(r=>r.kind==='car').length,bikes:row.filter(r=>r.kind==='bike').length};
    const opts=[current];
    if (i && row.length) for(const [n,corner] of cornerOptions(boxes[i]!,ends[i]!)) {
      const capacity=corner.endBikes+corner.sideBikes+corner.opposite;
      if (n>current.cars || capacity>current.bikes) opts.push({cars:n,bikes:capacity,corner});
    }
    return opts;
  });
  let best:Choice[]=[], score=Infinity;
  const trial:Choice[]=[];
  function choose(i:number,n:number,m:number,changes:number) {
    if (changes*10000>=score) return;
    if (i===options.length) {
      if (n<cars || m<bikes) return;
      const cost=changes*10000+(n-cars)*100+m-bikes;
      if (cost<score) {score=cost;best=[...trial];}
      return;
    }
    for(const o of options[i]!) {
      trial[i]=o;
      choose(i+1,n+o.cars,m+o.bikes,changes+Number(!!o.corner));
    }
  }
  choose(0,0,0,0);
  let needed=bikes-best.reduce((s,o)=>s+(o.corner?0:o.bikes),0);
  for(const [i,o] of best.entries()) {
    if (!o.corner) continue;
    rows[i]=cornerCells(boxes[i]!,core,o.corner,needed,ends[i]!.front);
    needed-=o.bikes;
  }
  return rows;
}
