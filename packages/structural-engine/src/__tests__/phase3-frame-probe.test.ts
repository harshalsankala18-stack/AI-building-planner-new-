import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { ColumnShape, Direction, WallType, createBuilding, type Building } from '@ai-floor-planner/core';
import { deriveUnifiedStructuralFrame, occupiedColumnGrid } from '@ai-floor-planner/geometry-engine';
import { buildingToFrame, evaluateFrameConnectivity } from '../index.js';
import { createAuditC24BenchmarkBuilding } from './fixtures/audit-c24-fixture.js';

function findProperCrossings(
  beams: readonly { id: string; x1: number; y1: number; x2: number; y2: number; startNode: string; endNode: string }[],
) {
  const out: Array<{ b1: string; b2: string; ix: number; iy: number; b1Nodes: [string, string]; b2Nodes: [string, string] }> = [];
  const orient = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) =>
    (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  for (let i = 0; i < beams.length; i++) {
    const a = beams[i]!;
    for (let j = i + 1; j < beams.length; j++) {
      const b = beams[j]!;
      if (a.startNode === b.startNode || a.startNode === b.endNode || a.endNode === b.startNode || a.endNode === b.endNode) continue;
      const d1 = orient(a.x1, a.y1, a.x2, a.y2, b.x1, b.y1);
      const d2 = orient(a.x1, a.y1, a.x2, a.y2, b.x2, b.y2);
      const d3 = orient(b.x1, b.y1, b.x2, b.y2, a.x1, a.y1);
      const d4 = orient(b.x1, b.y1, b.x2, b.y2, a.x2, a.y2);
      if (((d1 > 100 && d2 < -100) || (d1 < -100 && d2 > 100)) && ((d3 > 100 && d4 < -100) || (d3 < -100 && d4 > 100))) {
        const t = orient(b.x1, b.y1, b.x2, b.y2, a.x1, a.y1) / (orient(b.x1, b.y1, b.x2, b.y2, a.x1, a.y1) - orient(b.x1, b.y1, b.x2, b.y2, a.x2, a.y2));
        out.push({
          b1: a.id,
          b2: b.id,
          ix: Math.round(a.x1 + t * (a.x2 - a.x1)),
          iy: Math.round(a.y1 + t * (a.y2 - a.y1)),
          b1Nodes: [a.startNode, a.endNode],
          b2Nodes: [b.startNode, b.endNode],
        });
      }
    }
  }
  return out;
}

// Independent, synthetic reproduction. A detached column on the same plate
// cannot acquire an extra support just because an orthogonal bridge fits.
function detachedStation(): Building {
  const points = [{x:0,y:0},{x:12000,y:0},{x:12000,y:12000},{x:0,y:12000}];
  const b = createBuilding({
    projectId:'support-test', name:'Detached station',
    site:{plotWidth:12000,plotDepth:12000,roadFacing:Direction.South},
    floors:[{buildingId:'support-test',level:0,floorHeight:3000,name:'Ground',
      floorUse:'RESIDENTIAL',boundary:{points}}],
  });
  const floor = b.floors[0]!;
  const walls = points.flatMap((p,i)=>{
    const q=points[(i+1)%4]!;
    const at=(k:number)=>({x:p.x+(q.x-p.x)*k/5,y:p.y+(q.y-p.y)*k/5});
    return Array.from({length:5},(_,j)=>({id:'edge-'+i+'-'+j,floorId:floor.id,
      startPoint:at(j),endPoint:at(j+1),type:WallType.External,thickness:230,roomIds:[],
      hasOpening:false,loadBearing:false}));
  });
  const columns = [[0,0],[5000,0],[5000,5000],[0,5000],[9500,9500]].map(([x,y],i)=>({
    id:'post-'+i,floorId:floor.id,position:{x:x!,y:y!},width:300,depth:450,
    shape:ColumnShape.Rectangular,isStructural:true,
  }));
  const beams = columns.slice(0,4).map((c,i)=>({
    id:'span-'+i,floorId:floor.id,startPoint:c.position,endPoint:columns[(i+1)%4]!.position,
    widthMm:230,depthMm:450,type:'PRIMARY' as const,spanMm:5000,
  }));
  // Include a short cantilever to exercise the non-aligned input path.
  return {...b,floors:[{...floor,walls,columns,beams:[...beams,{...beams[0]!,id:'stub',
    type:'CANTILEVER',spanMm:800,endPoint:{x:800,y:0}}]}]};
}

describe('Phase 3 Structural Frame Probe', () => {
  it('preserves the isolated station and does not invent a connecting column',()=>{
    const b=detachedStation(), u=deriveUnifiedStructuralFrame(b), d=buildingToFrame(b);
    expect(u.cols).toHaveLength(5);
    expect(u.floors[0]!.beams).toHaveLength(4);
    expect(d.columns).toHaveLength(5);
    const audit=evaluateFrameConnectivity(d);
    expect(audit.status).toBe('FAIL');
    expect(audit.isolatedColumns).toHaveLength(1);
    expect(audit.floors[0]!.componentSizes).toEqual([4,1]);
  });
  it('keeps a deliberately missing span missing on an aligned supplied floor',()=>{
    const b=detachedStation(), f=b.floors[0]!;
    const partial={...b,floors:[{...f,columns:f.columns.slice(0,4),beams:f.beams!.slice(0,2)}]};
    const d=buildingToFrame(partial);
    expect(d.beams).toHaveLength(2);
    expect(evaluateFrameConnectivity(d).isolatedColumns).toHaveLength(1);
  });
  it('inspects disp-41d0ff02 and C24 frame topology, isolated columns, and beam crossings', () => {
    const isoRoot = path.join(process.env.TEMP || 'C:/Temp', 'afp-audit-iso', 'output', 'canonical-buildings');
    const p41 = path.join(isoRoot, 'disp-41d0ff02', 'revisions', 'v1.json');
    // Keep the historical probe when available. A clean checkout has no
    // private project files and runs a deterministic negative control.
    const historical=fs.existsSync(p41);
    const b41 = historical ? JSON.parse(fs.readFileSync(p41, 'utf8')).building as Building : detachedStation();

    const derived = buildingToFrame(b41);
    const conn = evaluateFrameConnectivity(derived);
    const sorted = [...b41.floors].sort((a, b) => a.level - b.level);
    const grid = occupiedColumnGrid(sorted, sorted[0]!.boundary.points);
    // Negative control: disp-41d0ff02 has genuine disconnected upper setbacks (C40/C41) and MUST stay FAILED.
    expect(conn.connected).toBe(false);
    expect(conn.isolatedColumns.length).toBeGreaterThan(0);
    if(historical){
      expect(conn.floors[1]!.isolatedColumnTags).toEqual(expect.arrayContaining(['C40','C41']));
      expect(conn.affectedFloors).toContain(1);
      expect(conn.unresolvedLoadPath).toContain('C40');
    }

    // Also inspect C24 fixture: positive benchmark remains intact (conn: true, C24 connected).
    const c24 = createAuditC24BenchmarkBuilding();
    const d24 = buildingToFrame(c24);
    const conn24 = evaluateFrameConnectivity(d24);
    expect(conn24.connected).toBe(true);
    const c24Col0 = d24.columns.find(c => c.tag === 'C24' && c.floorIndex === 0);
    const c24El0 = c24Col0 ? d24.frame.elements.find(e => e.id === c24Col0.id) : undefined;
    expect(c24El0).toBeDefined();
    const crossings=d24.levels.flatMap((_,i)=>findProperCrossings(d24.beams.filter(m=>m.floorIndex===i)
      .map(m=>({id:m.id,x1:m.startMm[0],y1:m.startMm[1],x2:m.endMm[0],y2:m.endMm[1],
        startNode:m.startNodeId,endNode:m.endNodeId}))));
    expect(conn24.supportPaths.crossingsWithoutNode.length).toBeGreaterThan(0);
    expect(conn24.supportPaths.crossingsWithoutNode.map(p=>[p.first,p.second])).toEqual(crossings.map(p=>[p.b1,p.b2]));
    expect(grid.cols.length).toBeGreaterThan(0);
  });
  it('rejects a broken vertical chain even when horizontal components remain connected',()=>{
    const d=buildingToFrame(createAuditC24BenchmarkBuilding());
    const post=d.columns.find(c=>c.floorIndex===1 && d.columns.some(t=>t.startNodeId===c.endNodeId))!;
    const shifted={...d,frame:{...d.frame,elements:d.frame.elements.map(m=>
      m.id===post.id?{...m,start:post.baseNodeId}:m)}};
    const audit=evaluateFrameConnectivity(shifted);
    expect(audit.floors[1]!.componentCount).toBe(1);
    expect(audit.connected).toBe(false);
    expect(audit.affectedFloors).toEqual(expect.arrayContaining([1,2]));
    expect(audit.supportPaths.issues[0]!.memberId).toBe(post.id);
    expect(audit.supportPaths.rootedColumns).toBeLessThan(d.columns.length);
  });
  it('rejects an unrestrained base, a missing node and a stale beam endpoint',()=>{
    const d=buildingToFrame(createAuditC24BenchmarkBuilding());
    const base=d.columns[0]!.baseNodeId, beam=d.beams[0]!;
    const released={...d,frame:{...d.frame,nodes:d.frame.nodes.map(n=>n.id!==base?n:
      {...n,restraints:[true,true,false,true,true,true] as const})}};
    expect(evaluateFrameConnectivity(released).unresolvedLoadPath).toContain('unrestrained');
    const missing={...d,frame:{...d.frame,nodes:d.frame.nodes.filter(n=>n.id!==base)}};
    expect(evaluateFrameConnectivity(missing).connected).toBe(false);
    const stale={...d,beams:[{...beam,startMm:[beam.startMm[0]+1,beam.startMm[1]] as const},...d.beams.slice(1)]};
    expect(evaluateFrameConnectivity(stale).unresolvedLoadPath).toContain(beam.id);
  });
});
