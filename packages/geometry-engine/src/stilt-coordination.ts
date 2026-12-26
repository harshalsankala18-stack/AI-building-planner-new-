import { isPhysicalBoundary, type Building, type Floor, type Polygon, type StiltCoordination } from '@ai-floor-planner/core';
import { columnFootprint } from './structural-plate';
import { beamFootprint } from './hardening-geometry';
import { polygonBoundingBox, polygonIntersectionArea, polygonSignedArea } from './polygon';
import { measureMarkedParking, rectangularBounds } from './regulatory-measurements';
import { wallToPolygon } from './walls';
import { measureStiltAccess, straightGateTrial } from './stilt-access';

type Approach=ReturnType<typeof measureMarkedParking>['approaches'][number];
type Rectangle=NonNullable<ReturnType<typeof rectangularBounds>>;

// Synthetic passenger-car envelope for geometric screening only. No
// manufacturer turning data, operating margin or driver behaviour inferred.
const trialCar={lengthMm:4400,widthMm:1800,rearOverhangMm:900,rearAxleRadiusMm:4100};
const positive=(p:Polygon):Polygon=>polygonSignedArea(p)<0 ? {points:[...p.points].reverse()} : p;
const hit=(subject:Polygon,clip:Polygon)=>polygonIntersectionArea(subject,positive(clip))>=0.001;
const positiveNumber=(v?:number|null):v is number=>Number.isFinite(v) && v!>0;

/** Check the local reverse quarter-turn and straight backing segment.
 * The arc is conservatively enclosed by padded rectangles. Between poses
 * each body point moves at most maxRadius * halfStep from a sampled pose. */
function reverseTrial(b:Building,f:Floor,paths:readonly Approach[]) {
  const plot=rectangularBounds(b.site.plotBoundary);
  const crossZone=b.site.siteZones?.find(z=>z.id==='site_zone_cross_aisle' && z.regulatoryUse==='DRIVEWAY');
  const cross=crossZone && rectangularBounds(crossZone.boundary);
  const obstacles=[
    ...f.columns.map(c=>({id:c.id,p:columnFootprint(c)})),
    ...f.walls.filter(isPhysicalBoundary).map(w=>({id:w.id,p:wallToPolygon(w)})),
    ...f.rooms.filter(r=>r.architecturalRole!=='OPEN_CIRCULATION' && r.architecturalRole!=='VEHICLE_AISLE')
      .map(r=>({id:r.id,p:r.boundary})),
    ...(b.site.siteZones??[]).filter(z=>z.kind!=='vehicle_circulation' && z.id!=='site_zone_bldg_plinth')
      .map(z=>({id:z.id,p:z.boundary})),
  ].map(o=>({...o,box:polygonBoundingBox(o.p)}));
  type Turn=Pick<StiltCoordination['bays'][number],'reverseEntry'|'rearAxlePath'|'gateTrial'>;
  return (id:string,box:Rectangle):Turn=>{
    const approach=paths.find(p=>p.id===id);
    if(!plot || !approach)return {reverseEntry:'NOT_TESTED'};
    const {lane}=approach,across=box.width>box.height;
    const ux=across?(lane.x<box.x?1:-1):0,uy=across?0:(lane.y<box.y?1:-1);
    const length=Math.max(box.width,box.height);
    const x0=box.x+box.width/2-ux*length/2, y0=box.y+box.height/2-uy*length/2;
    const gap=across?Math.max(box.x-lane.maxX,lane.x-box.maxX,0):Math.max(box.y-lane.maxY,lane.y-box.maxY,0);
    const {rearAxleRadiusMm:r,rearOverhangMm:rear,lengthMm,widthMm}=trialCar;
    const front=lengthMm-rear,half=widthMm/2,finalAxle=length-(length-lengthMm)/2-rear;
    const steps=90,step=Math.PI/(2*steps),pad=Math.hypot(r+half,front)*step/2;
    const free=(x:number,y:number,angle:number,lo:number,hi:number,side:number)=>{
      const cs=Math.cos(angle),sn=Math.sin(angle);
      const point=(u:number,v:number)=>{
        const along=x+u*cs-v*sn, lateral=y+u*sn+v*cs;
        return {x:x0+ux*along-uy*lateral,y:y0+uy*along+ux*lateral};
      };
      const rect={points:[point(lo,-side),point(hi,-side),point(hi,side),point(lo,side)]};
      const a=polygonBoundingBox(rect);
      return a.x>=plot.x && a.y>=plot.y && a.x+a.width<=plot.maxX && a.y+a.height<=plot.maxY &&
        !obstacles.some(o=>o.id!==id && o.box.x<a.x+a.width && o.box.x+o.box.width>a.x &&
          o.box.y<a.y+a.height && o.box.y+o.box.height>a.y && hit(o.p,rect));
    };
    function gatePath(path:NonNullable<Turn['rearAxlePath']>):Turn['gateTrial'] {
      if(across)return straightGateTrial(b,f,path,widthMm);
      // A bay facing the cross-aisle needs a second turn between a side
      // drive and the local reversing track. Sweep the whole car along it.
      const first=path[0]!, nose=Math.sign(first.x-path[1]!.x);
      const pose=(x:number,y:number,dx:number,dy:number,reverse:boolean,extra=0)=>{
        const u=(x-x0)*ux+(y-y0)*uy,v=(y-y0)*ux-(x-x0)*uy;
        return free(u,v,Math.atan2(dy*ux-dx*uy,dx*ux+dy*uy),
          -(reverse?front:rear)-pad,(reverse?rear:front)+extra+pad,half+pad);
      };
      for(const reverse of [false,true])for(const g of b.site.accessPoints??[]){
        const dir=reverse?-nose:nose;
        if(!g.id.startsWith('acc_main_'))continue;
        for(const n of [0,1,-1,2,-2,3,-3,4,-4,5,-5,6,-6,7,-7,8,-8]){
          const x=g.position.x+n*250,y=first.y+r,endX=x+dir*r;
          const distance=dir*(first.x-endX);
          if(distance<0 || Math.abs(x-g.position.x)+half>g.width/2 ||
            !pose(endX,first.y,dir,0,reverse,distance))continue;
          const lead=straightGateTrial(b,f,[{x,y},{x,y:y+1}],widthMm);
          if(!lead || lead.gateId!==g.id)continue;
          const arc=[];
          for(let i=0;i<=steps;i++){
            const cs=Math.cos(i*step),sn=Math.sin(i*step);
            const point={x:x+dir*r*(1-cs),y:y-r*sn};
            if(!pose(point.x,point.y,dir*sn,-cs,reverse))break;
            // Keep collision tests at full precision. Only the recorded
            // polyline is quantized to remove browser/Node trig differences.
            if(i%5===0)arc.push({x:Number(point.x.toFixed(8)),y:Number(point.y.toFixed(8))});
          }
          if(arc.length===19)return {gateId:g.id,entry:reverse?'REVERSE':'FORWARD',path:[lead.path[0]!,...arc,...path]};
        }
      }
    }
    let local:Turn|undefined;
    // Try a forward gate approach before a path needing reverse entry.
    for(const sign of ux>0?[-1,1]:[1,-1]){
      // Try offsets in the gate-connected drive, without moving the bay.
      for(const offset of [0,250,-250,500,-500]){
        const finish=offset-gap;
        const ax=x0+ux*(finish-r)-uy*sign*r,ay=y0+uy*(finish-r)+ux*sign*r;
        // A side-drive turn can begin in the adjoining cross-aisle.
        // The complete body sweep and gate connection are still required.
        const inCross=across && cross && cross.y===lane.maxY && ax>=cross.x &&
          ax<=cross.maxX && ay>=cross.y && ay<=cross.maxY;
        if(ax<lane.x || ax>lane.maxX || ay<lane.y || (ay>lane.maxY && !inCross) ||
           !free(0,0,0,finish-front,finalAxle+rear,half)) continue;
        let clear=true;
        for(let i=0;i<=steps;i++){
          const t=i*step;
          if(!free(finish-r*Math.sin(t),sign*r*(1-Math.cos(t)),-sign*t,
            -front-pad,rear+pad,half+pad)){clear=false;break;}
        }
        if(clear){
          // Keep each 5-degree station for independent replay. The test
          // above uses one-degree steps with a continuous coverage bound.
          const rearAxlePath=Array.from({length:19},(_,i)=>{
            const t=(18-i)*Math.PI/36;
            const x=finish-r*Math.sin(t),y=sign*r*(1-Math.cos(t));
            return {x:x0+ux*x-uy*y,y:y0+uy*x+ux*y};
          });
          rearAxlePath.push({x:x0+ux*finalAxle,y:y0+uy*finalAxle});
          const gateTrial=gatePath(rearAxlePath);
          const turn:Turn={reverseEntry:sign>0?'LEFT':'RIGHT',rearAxlePath,gateTrial};
          if(gateTrial)return turn;
          local??=turn;
        }
      }
    }
    return local??{reverseEntry:'NO_CLEAR_ARC'};
  };
}

/** Structural frame storey s joins nodes s and s+1. The scene projector
 * extrudes that storey's beams down from the next level, including the
 * first storey whose historical beam type label is PLINTH. */
export function stiltHeadroom(building:Building,stilt:Floor) {
  const above=building.floors.find(f=>f.level===stilt.level+1);
  const beams=stilt.beams??[];
  const span=Number.isFinite(above?.elevationMm)&&Number.isFinite(stilt.elevationMm)
    ? above!.elevationMm!-stilt.elevationMm!:null;
  const depth=beams.length && beams.every(bm=>positiveNumber(bm.depthMm) && positiveNumber(bm.widthMm) &&
    bm.floorId===stilt.id && [bm.startPoint.x,bm.startPoint.y,bm.endPoint.x,bm.endPoint.y].every(Number.isFinite) &&
    (bm.startPoint.x!==bm.endPoint.x || bm.startPoint.y!==bm.endPoint.y)) ? Math.max(...beams.map(bm=>bm.depthMm)):null;
  const declared=positiveNumber(stilt.parkingClearHeightMm)?stilt.parkingClearHeightMm:undefined;
  const computed=positiveNumber(span)&&depth!==null?span-depth:null;
  const clearance=computed===null?declared??null:Math.min(computed,declared??Infinity);
  return {above,beams,span,depth,computed,clearance,required:2400};
}

function connected(f:Floor) {
  const nodes=new Map(f.columns.map(c=>[c.id,c]));
  if(!nodes.size || nodes.size!==f.columns.length || !f.beams?.length)return false;
  const adj=new Map(f.columns.map(c=>[c.id,new Set<string>()]));
  for(const beam of f.beams) {
    const a=nodes.get(beam.startColumnId??''),d=nodes.get(beam.endColumnId??'');
    if(!a||!d||a===d||a.position.x!==beam.startPoint.x||a.position.y!==beam.startPoint.y||
      d.position.x!==beam.endPoint.x||d.position.y!==beam.endPoint.y)return false;
    adj.get(a.id)!.add(d.id);adj.get(d.id)!.add(a.id);
  }
  const seen=new Set([f.columns[0]!.id]);
  for(const id of seen)for(const next of adj.get(id)!)seen.add(next);
  return seen.size===nodes.size;
}

export function measureStiltCoordination(b:Building,parking=measureMarkedParking(b,'STILT_ONLY')):StiltCoordination|undefined {
  const f=b.floors.find(f=>f.floorUse==='STILT_PARKING');
  if(!f)return;
  const {above,beams,span,depth,computed,clearance,required}=stiltHeadroom(b,f);
  const issues:string[]=[];
  if(computed===null || span!==f.floorHeight)issues.push('Missing or inconsistent stilt levels or beam sections.');
  if(f.columns.some(c=>!positiveNumber(c.width)||!positiveNumber(c.depth)||
      ![c.position.x,c.position.y,c.orientationDeg??0].every(Number.isFinite))){
    issues.push('Invalid column dimensions or placement.');
  }
  if(clearance!==null && clearance<required)issues.push('Stilt headroom falls short by '+(required-clearance)+' mm.');
  const levels=[...b.floors].sort((a,d)=>a.level-d.level);
  const signature=(floor:Floor)=>new Set(floor.columns.map(c=>
    [c.position.x,c.position.y,c.width,c.depth,c.orientationDeg??0].join('/')));
  const base=signature(f);
  for(const level of levels.filter(l=>l.level>=f.level&&!l.isUnframedLevel)){
    if(!connected(level))issues.push('Incomplete or disconnected frame on '+level.id+'.');
    const points=signature(level);
    if(points.size!==level.columns.length || (level.floorUse!=='ROOF' && points.size!==base.size) ||
      [...points].some(key=>!base.has(key)))issues.push('Inconsistent column stack on '+level.id+'.');
  }
  if(!parking.markedIds.length || parking.invalid.length || parking.driveConflicts ||
     parking.connectedIds.length!==parking.markedIds.length)issues.push('A parking stall or its approach is missing or obstructed.');
  const test=reverseTrial(b,f,parking.approaches);
  const access=measureStiltAccess(b,f);
  const northEntry=b.site.siteZones?.some(z=>z.id==='site_zone_north_walk'||z.id==='site_zone_cross_aisle') ||
    b.site.accessPoints?.some(g=>g.id==='acc_walk_entry');
  if(northEntry){
    if(!access.walks.length || access.walks.some(w=>!w.clear))
      issues.push('The entrance route to a lift or stair is missing or obstructed.');
    for(const unit of above?.apartmentUnits??[]){
      const r=polygonBoundingBox(unit.boundary);
      if(!f.columns.some(c=>c.position.x>r.x+500 && c.position.x<r.x+r.width-500 &&
         c.position.y>=r.y && c.position.y<=r.y+r.height))
        issues.push('No support station inside the bounding span of '+unit.id+'.');
    }
  }
  const solids=depth===null?[]:beams.map(bm=>({bm,p:beamFootprint(bm)}));
  const bays=f.rooms.filter(r=>r.type==='parking').map(r=>{
    const path=parking.approaches.find(p=>p.id===r.id)?.path;
    const box=rectangularBounds(r.boundary);
    const over=solids.filter(s=>hit(r.boundary,s.p) || (path&&hit(path,s.p)));
    const below=span!==null&&over.length?span-Math.max(...over.map(s=>s.bm.depthMm)):null;
    const turn=box&&/^C[- ]?\d+/i.test(r.name)?test(r.id,box):{reverseEntry:'NOT_TESTED' as const};
    return {id:r.id,beamIds:over.map(s=>s.bm.id),belowBeamMm:below,...turn};
  });
  return {status:issues.length?'BLOCKED':'REVIEW_REQUIRED',issues,access,trialCar:{...trialCar},
    floorId:f.id,overheadFloorId:above?.id??null,columns:base.size,beams:beams.length,
    deepestBeamIds:beams.filter(bm=>bm.depthMm===depth).map(bm=>bm.id),
    longestSpanMm:depth===null?null:Math.max(...beams.map(bm=>Math.hypot(bm.startPoint.x-bm.endPoint.x,bm.startPoint.y-bm.endPoint.y))),
    storeyMm:span,beamDepthMm:depth,belowBeamMm:clearance,requiredMm:required,
    shortfallMm:clearance===null?null:Math.max(0,required-clearance),bays};
}
