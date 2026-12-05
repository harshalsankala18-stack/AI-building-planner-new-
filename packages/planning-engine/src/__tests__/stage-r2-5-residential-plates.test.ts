import { describe, expect, it } from 'vitest';
import { DEFAULT_SITE_AMENITIES, DEFAULT_STILT_AMENITIES, DEFAULT_TERRACE_AMENITIES, Direction,
  type BuildingShape, type MultiSheetApartmentConfig } from '@ai-floor-planner/core';
import { galleryDepthVarianceMm, polygonIntersectionArea } from '@ai-floor-planner/geometry-engine';
import { solveMultiSheetApartmentProject } from '../apartment/multi-sheet-apartment-solver';

const shapes: BuildingShape[] = ['rectangular','h_shape','u_shape','t_shape','l_shape','cruciform_plus','curved_arc',
  'triangle_wedge','y_shape_triwing','c_shape_courtyard','o_shape_donut','butterfly_pinwheel','s_shape_serpentine'];

describe('R2.5 residential plates', () => {
  it.each([...shapes.map(shape => ({shape, flats:(shape === 'y_shape_triwing' ? 3 : 4) as 1|2|3|4|5|6})),
    {shape:'y_shape_triwing' as const, flats:4 as const},{shape:'y_shape_triwing' as const, flats:6 as const}])(
    'keeps the $shape $flats-flat plan lit and clear of shafts', ({shape,flats}) => {
      const cfg: MultiSheetApartmentConfig = {
        buildingShape:shape, plotWidthMm:shape === 'triangle_wedge' ? 53000 : 46000,
        plotDepthMm:shape === 'triangle_wedge' ? 48000 : 40000,
        setbacksMm:{left:2000,right:2000,front:1000,rear:1000}, roadWidthMm:12000,
        roadAccessSides:[Direction.North], flatsPerFloor:flats, numTypicalFloors:2, areaMode:'auto_built_up',
        lotAllotmentMode:'STATUTORY_SETBACK_100_PERCENT', jurisdiction:'generic_maharashtra',
        verticalStackType:'STILT_PLUS_N', parkingMode:'STILT_ONLY', siteAmenities:DEFAULT_SITE_AMENITIES,
        stiltAmenities:DEFAULT_STILT_AMENITIES, terraceAmenities:DEFAULT_TERRACE_AMENITIES,
        includeSeparateDining:false, includeStudyRoom:false, interFlatOtsMode:'compact_ots',
        balconyGeometry:shape === 'y_shape_triwing' ? 'curved_arc' : 'straight',
        units:Array.from({length:flats}, (_,i)=>({unitIndex:i+1,bhkType:'2BHK',hasUtilityBalcony:true})),
      };
      const {building, validationReport} = solveMultiSheetApartmentProject(cfg);
      expect(building.qualityScore?.totalScore, building.qualityScore?.issues.join('\n')).toBeGreaterThanOrEqual(85);
      expect(validationReport?.errors.filter(e=>e.code === 'ANNOTATION_COLLISION' && !e.autoCorrected)).toEqual([]);
      const floors=building.floors.filter(f=>f.floorUse==='RESIDENTIAL');
      expect(floors.length).toBe(2);
      for (const floor of floors) {
        expect(galleryDepthVarianceMm(floor)).toBeLessThanOrEqual(50);
        const living=floor.rooms.filter(r=>r.unitId && r.type==='living');
        expect(living.length).toBe(flats);
        for (const room of living) {
          expect(room.ventilation?.wfrPct).toBeGreaterThanOrEqual(16);
          expect(room.ventilation?.operablePct).toBeGreaterThanOrEqual(8);
          for (const shaft of floor.rooms.filter(r=>r.openToSky && r.tags?.includes('shaft:interflat'))) {
            expect(polygonIntersectionArea(room.boundary,shaft.boundary)).toBeLessThan(1);
          }
        }
        const walls=new Map(floor.walls.map(w=>[w.id,w]));
        for (const opening of [...floor.windows,...floor.doors]) {
          const host=walls.get(opening.wallId)!;
          expect(host).toBeDefined();
          const ax=host.endPoint.x-host.startPoint.x, ay=host.endPoint.y-host.startPoint.y, len=Math.hypot(ax,ay);
          const x=opening.position.x-host.startPoint.x, y=opening.position.y-host.startPoint.y;
          const station=(ax*x+ay*y)/len;
          expect(Math.abs(x*ay-y*ax)/len).toBeLessThan(0.001);
          expect(Math.min(station,len-station)-opening.width/2).toBeGreaterThanOrEqual(149.999);
        }
      }
    });
});
