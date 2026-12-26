import type { Building, Floor, Window } from '@ai-floor-planner/core';
import { columnFootprint, polygonBoundingBox } from '@ai-floor-planner/geometry-engine';
import { openingConflicts } from './coordinated-frame';

// Match the residential opening generator's jamb allowance. A geometric fit
// at the soffit still needs lintel, support, tolerance and facade review.
const jamb = 150;
const area = (w: Window) => w.width * w.height;
const group = (w: Window) => JSON.stringify([w.roomId,w.type,w.operabilityType,w.fixedOnly,
  w.category,w.leafCount,w.sillHeight]);

/** Expand along the original straight wall, within the current slot. Never
 * change sides, cross another opening or infer a new exterior wall. */
function widen(f: Floor, windows: Window[], w: Window, deficit: number, reserveGap: boolean) {
  const wall = f.walls.find(a=>a.id===w.wallId);
  if (!wall || w.kind==='corner_window' || w.curveGroupId || w.positionReference!=='CENTER') return w;
  const a = wall.startPoint, b = wall.endPoint;
  const along = a.y===b.y ? 'x' : 'y', across = along==='x' ? 'y' : 'x';
  if (a[across]!==b[across] || w.position[across]!==a[across]) return w;
  let lo = Math.min(a[along],b[along])+jamb, hi = Math.max(a[along],b[along])-jamb;
  const centre = w.position[along];
  function exclude(start:number,end:number) {
    if (start>=centre) hi=Math.min(hi,start);
    else if (end<=centre) lo=Math.max(lo,end);
    else hi=lo;
  }
  for (const o of [...windows,...f.doors]) {
    if (o.id!==w.id && o.wallId===wall.id) {
      exclude(o.position[along]-o.width/2-jamb,o.position[along]+o.width/2+jamb);
    }
  }
  const slotStart=lo, slotEnd=hi;
  for (const col of f.columns) {
    const box=polygonBoundingBox(columnFootprint(col));
    const length = along==='x' ? box.width : box.height;
    const depth = along==='x' ? box.height : box.width;
    if (box[across]<a[across]+wall.thickness/2 && box[across]+depth>a[across]-wall.thickness/2) {
      exclude(box[along],box[along]+length);
    }
  }
  const width=Math.min(Math.floor(hi-lo),w.width+Math.ceil(deficit/w.height));
  if (width<=w.width) return w;
  // In a refined grid the previous centre can put the resized frame flush
  // against a post. Share the spare slot width, without taking space from
  // a neighbouring opening or claiming a construction tolerance.
  if (reserveGap && (lo>slotStart || hi<slotEnd)) {
    const allowance=Math.min(jamb,(hi-lo-width)/2);
    if (!(allowance>0)) return w;
    if (lo>slotStart) lo+=allowance;
    if (hi<slotEnd) hi-=allowance;
  }
  const at=Math.max(lo+width/2,Math.min(centre,hi-width/2));
  return {...w,position:{...w.position,[along]:at},width,widthMm:width};
}

/** Opt-in, read-only trial. Conserve rough opening area independently in
 * every room and operating group. This is not a daylight or airflow test. */
export function fitStiltWindows(b: Building, {reserveGap=false} = {}): Building | undefined {
  const hits=openingConflicts(b);
  if (!hits.length) return b;
  const floors: Floor[]=[];
  for (const f of b.floors) {
    const conflicts=hits.filter(h=>h.floorId===f.id);
    if (!conflicts.length) { floors.push(f); continue; }
    if (f.floorUse!=='RESIDENTIAL' || conflicts.some(h=>!h.beamId ||
        !f.windows.some(w=>w.id===h.openingId))) return;
    const windows=[...f.windows];
    const groups=new Set<string>();
    const ids=new Set<string>();
    for (const [i,w] of f.windows.entries()) {
      if (ids.has(w.id) || !Number.isFinite(area(w)) || !(w.width>0 && w.height>0) ||
          (w.widthMm!=null && w.widthMm!==w.width)) return;
      ids.add(w.id);
      const cut=Math.max(0,...conflicts.filter(h=>h.openingId===w.id).map(h=>h.shortfallMm));
      if (!cut) continue;
      const height=w.height-cut;
      if (!(height>0) || w.kind==='corner_window' || w.curveGroupId ||
          w.positionReference!=='CENTER' || !w.roomId || !f.rooms.some(r=>r.id===w.roomId)) return;
      windows[i]={...w,height,heightMm:height};
      groups.add(group(w));
    }
    for (const key of groups) {
      const ids=windows.flatMap((w,i)=>group(w)===key ? [i] : []);
      // Restore each opening first, then use spare capacity of another
      // window of the same type in this room, never a neighbouring room.
      let remaining=0;
      for (const i of ids) {
        const w=windows[i]!, old=f.windows[i]!;
        if (w!==old) windows[i]=widen(f,windows,w,area(old)-area(w),reserveGap);
        remaining+=area(old)-area(windows[i]!);
      }
      for (const i of ids) {
        if (remaining<=0) break;
        const w=windows[i]!;
        windows[i]=widen(f,windows,w,remaining,reserveGap);
        remaining-=area(windows[i]!)-area(w);
      }
      if (!Number.isFinite(remaining) || remaining>0) return;
    }
    // The source audit was computed on the previous window dimensions.
    floors.push({...f,windows,openingAudit:undefined});
  }
  const trial={...b,floors};
  if (openingConflicts(trial).length) return;
  return trial;
}
