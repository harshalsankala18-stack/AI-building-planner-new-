import { occupiedColumnGrid } from '@ai-floor-planner/geometry-engine';
import { basementRampEntry, canonicalParkingBays, roofAmenityPads } from '@ai-floor-planner/core';
import { clipPlateSegment, alignFacadeSegment, occupiedFloorPlate, plateRings, plateContains, isOpenVoid } from '@ai-floor-planner/projection-3d';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  getBuildingArchetype,
  hasDeferredApartmentFrame,
  getIndianBuildingStyleById,
  getStaircaseStyle,
  WallType,
  type Building,
  type ExteriorInstructionSpec,
  type ExteriorWallTextureStyle,
  type Floor,
  type IndianBuildingStyleSpec,
  type Point,
  type Wall,
  type Window as CanonicalWindow,
} from '@ai-floor-planner/core';
import {
  buildSiteAmenitiesAndParking,
  type SiteAmenities3DMetrics,
} from '../shared-3d/SiteAmenitiesAndParkingBuilder';
import {
  createConcreteSlabTexture,
  createDefaultExteriorFacadeConfig,
  createFacadeWallBumpTexture,
  createFacadeWallPbrTextures,
  createIlluminatedInteriorTexture,
  createTimberLouverTexture,
  type ExteriorFacadeConfig,
} from './ExteriorFacadeTextures';

export interface ExteriorBuildingBounds {
  readonly widthM: number;
  readonly depthM: number;
  readonly heightM: number;
  readonly frameTopElevationM?: number;
  readonly radiusM: number;
  readonly floorCount: number;
  readonly floorLevels: readonly { readonly id: string; readonly label: string; readonly baseYM: number; readonly topYM: number }[];
}

export interface ExteriorLayerVisibility {
  readonly roof: boolean;
  readonly windows: boolean;
  readonly balconies: boolean;
  readonly louvers: boolean;
  readonly floorLines: boolean;
  readonly interior: boolean;
  readonly stilt: boolean;
  readonly site: boolean;
}

export const DEFAULT_EXTERIOR_LAYERS: ExteriorLayerVisibility = {
  roof: true,
  windows: true,
  balconies: true,
  louvers: true,
  floorLines: true,
  interior: true,
  stilt: true,
  site: true,
};

export interface ExteriorBuildingStats {
  readonly inspectFacade: () => { probes:number; missed:number };
  readonly inspectCourtyards: () => {probes:number; blocked:number};
  readonly carvedBalconyCount: number;
  readonly recessedWindowCount: number;
  readonly cornerWindowCount: number;
  readonly structuralPillarCount: number;
  readonly drawCalls: number;
  readonly lollipopTreeMeshes: 0;
  readonly styleAppliedId?: string;
  readonly archetypeAppliedId?: string;
  readonly staircaseAppliedId?: string;
  readonly columnShapeRendered?: string;
  readonly siteMetrics?: SiteAmenities3DMetrics;
}

export interface ExteriorBuildingOverrides {
  readonly paintOverrides?: Record<string, string>;
  readonly pushPullOffsets?: Record<string, number>;
  readonly exteriorEditSpec?: ExteriorInstructionSpec;
}

export interface BuiltExteriorBuilding {
  readonly group: THREE.Group;
  readonly sectionCapGroup: THREE.Group;
  readonly bounds: ExteriorBuildingBounds;
  readonly stats: ExteriorBuildingStats;
  readonly tagGroups: Readonly<Record<keyof ExteriorLayerVisibility, THREE.Group>>;
  readonly applyVisualStyleAndColors: (cfg: ExteriorFacadeConfig, layers: ExteriorLayerVisibility) => void;
  readonly applyClippingPlanes: (planes: readonly THREE.Plane[], showDatumLines: boolean) => void;
  readonly update?: (elapsedSec: number) => void;
  readonly dispose: () => void;
}

function getFloorBoundaryPoints(floor: Floor): Point[] {
  return floor.boundary.points.length >= 3 ? [...floor.boundary.points] : floor.rooms.flatMap(r => [...r.boundary.points]);
}

function computeBuildingCenterMm(building: Building) {
  const pts: Point[] = [];
  for (const fl of building.floors) pts.push(...getFloorBoundaryPoints(fl));
  if (pts.length === 0) return { cx: 10000, cy: 10000, minX: 0, maxX: 20000, minY: 0, maxY: 20000 };
  const minX = Math.min(...pts.map(p => p.x));
  const maxX = Math.max(...pts.map(p => p.x));
  const minY = Math.min(...pts.map(p => p.y));
  const maxY = Math.max(...pts.map(p => p.y));
  return { cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, minX, maxX, minY, maxY };
}

function makeShapeFromPoints(pts: readonly Point[], cx: number, cy: number, scale = 1): THREE.Shape {
  const shape = new THREE.Shape();
  if (pts.length < 3) return shape;
  const avgX = pts.reduce((s, p) => s + (p.x - cx) / 1000, 0) / pts.length;
  const avgZ = pts.reduce((s, p) => s + (p.y - cy) / 1000, 0) / pts.length;
  pts.forEach((p, i) => {
    const px = avgX + ((p.x - cx) / 1000 - avgX) * scale;
    const py = -(avgZ + ((p.y - cy) / 1000 - avgZ) * scale);
    if (i === 0) shape.moveTo(px, py);
    else shape.lineTo(px, py);
  });
  shape.closePath();
  return shape;
}

function pointInPoly2D(px: number, py: number, poly: readonly Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i]!.x;
    const yi = poly[i]!.y;
    const xj = poly[j]!.x;
    const yj = poly[j]!.y;
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function computeFloorOutsideNormal(wall: Wall, floor: Floor, boundaryPts: readonly Point[]): { nx: number; ny: number } {
  const dx = wall.endPoint.x - wall.startPoint.x;
  const dy = wall.endPoint.y - wall.startPoint.y;
  const len = Math.max(1, Math.hypot(dx, dy));
  const n1 = { nx: -dy / len, ny: dx / len };
  const midX = (wall.startPoint.x + wall.endPoint.x) / 2;
  const midY = (wall.startPoint.y + wall.endPoint.y) / 2;
  const probe = { x: midX + n1.nx * 250, y: midY + n1.ny * 250 };

  const inBuilt = floor.rooms.some(
    r =>
      r.architecturalRole !== 'OPEN_TO_SKY_VOID' &&
      !r.tags?.includes('recess:perimeter') &&
      (r.boundary?.points?.length
        ? pointInPoly2D(probe.x, probe.y, r.boundary.points)
        : probe.x >= r.x && probe.x <= r.x + r.width && probe.y >= r.y && probe.y <= r.y + r.height),
  );
  if (inBuilt) return { nx: -n1.nx, ny: -n1.ny };
  if (pointInPoly2D(probe.x, probe.y, boundaryPts)) {
    const probeOpp = { x: midX - n1.nx * 250, y: midY - n1.ny * 250 };
    if (!pointInPoly2D(probeOpp.x, probeOpp.y, boundaryPts)) return { nx: -n1.nx, ny: -n1.ny };
  }
  return n1;
}

function isOutdoorRoomType(t: string): boolean {
  return t === 'balcony' || t === 'utility' || t === 'terrace' || t === 'verandah';
}

/**
 * True 1:1 Photorealistic + SketchUp-Inspectable 3D Exterior Builder.
 * Centered strictly at (0, 0, 0) with y = 0 ground plinth for Part 2 MapLibre 3D drop-in.
 */
export function buildExteriorBuildingGroup(
  building: Building,
  overrideConfig?: Partial<ExteriorFacadeConfig>,
  overrides?: ExteriorBuildingOverrides,
): BuiltExteriorBuilding {
  const editSpec: ExteriorInstructionSpec | undefined =
    overrides?.exteriorEditSpec ?? building.metadata?.exteriorEditSpec;
  const archetypeSpec = getBuildingArchetype(building.metadata?.archetypeId);
  const staircaseSpec = getStaircaseStyle(building.metadata?.staircaseStyleId);
  const structColType = building.metadata?.structuralPreferences?.columnType ?? archetypeSpec.defaultColumnType;

  const mapFacadeToWallTex = (m?: string): ExteriorWallTextureStyle | undefined => {
    if (!m) return undefined;
    if (m === 'travertine' || m === 'limestone_ashlar') return 'limestone_ashlar';
    if (m === 'exposed_brick' || m === 'terracotta_cladding') return 'exposed_brick';
    if (m === 'board_concrete') return 'arch_concrete';
    if (m === 'smooth_plaster') return 'smooth_stucco';
    if (m === 'unitized_glass_curtain') return 'arch_concrete';
    return undefined;
  };
  const editGlassTintMap: Record<string, string> = {
    solar_blue: '#6EA3C4',
    clear_low_e: '#A8D0E6',
    smoke_grey: '#64748B',
    bronze_tint: '#8D7257',
    emerald_low_e: '#5A9A84',
  };

  const config = createDefaultExteriorFacadeConfig({
    ...(building.metadata?.exteriorFacadeConfig ?? {}),
    ...(overrideConfig ?? {}),
    ...(editSpec
      ? {
          wallTextureStyle: mapFacadeToWallTex(editSpec.facadeMaterial) ?? overrideConfig?.wallTextureStyle,
          primaryWallColor: editSpec.primaryColor,
          accentBandColor: editSpec.accentColor,
          mullionColor: editSpec.frameColor,
          glassTint: editGlassTintMap[editSpec.glassTint] ?? editSpec.glassTint,
          showFacadeLouvers: editSpec.finStyle !== 'none',
          lightingPreset: editSpec.lightingPreset,
        }
      : {}),
  });
  const activeStyle: IndianBuildingStyleSpec | undefined = getIndianBuildingStyleById(
    config.buildingStyleId ?? building.metadata?.buildingStyleId,
  );
  const useCircularColumns =
    editSpec?.podiumColumnShape === 'circular_colonnade' ||
    editSpec?.podiumColumnShape === 'fluted_classical' ||
    structColType === 'circular_spiral_rcc' ||
    structColType === 'composite_cfst';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];
  const edgeSegs: THREE.LineSegments[] = [];
  const architecturalMeshes: THREE.Mesh[] = [];
  const transparentShellMats: THREE.Material[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };
  const trackTex = <T extends THREE.Texture>(t: T): T => {
    textures.push(t);
    return t;
  };

  const hasDoc = typeof document !== 'undefined';
  const wallPbr = hasDoc ? createFacadeWallPbrTextures(config.wallTextureStyle ?? 'limestone_ashlar', 3.5) : null;
  if (wallPbr) {
    trackTex(wallPbr.map);
    trackTex(wallPbr.normalMap);
    trackTex(wallPbr.roughnessMap);
    trackTex(wallPbr.bumpMap);
  }
  const wallBump = wallPbr?.bumpMap ?? (hasDoc ? trackTex(createFacadeWallBumpTexture(config.wallTextureStyle ?? 'limestone_ashlar', 3.5)) : null);
  const slabTex = hasDoc ? trackTex(createConcreteSlabTexture(config.slabTrimColor)) : null;
  const louverTex = hasDoc ? trackTex(createTimberLouverTexture(config.accentBandColor)) : null;
  const interiorTexs = hasDoc
    ? ([0, 1, 2] as const).map((v) => trackTex(createIlluminatedInteriorTexture(v)))
    : [];

  const primaryWallMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: config.primaryWallColor,
      roughness: 0.74,
      metalness: 0.04,
      ...(wallPbr
        ? {
            map: wallPbr.map,
            normalMap: wallPbr.normalMap,
            normalScale: new THREE.Vector2(0.75, 0.75),
            roughnessMap: wallPbr.roughnessMap,
          }
        : wallBump
          ? { bumpMap: wallBump, bumpScale: 0.024 }
          : {}),
    }),
  );
  transparentShellMats.push(primaryWallMat);

  const interiorWallMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#E2E4E8', roughness: 0.88, metalness: 0.02 }),
  );

  const accentMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: config.accentBandColor,
      ...(louverTex ? { map: louverTex } : {}),
      roughness: 0.54,
      metalness: 0.12,
    }),
  );
  transparentShellMats.push(accentMat);

  const slabMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: config.slabTrimColor,
      ...(slabTex ? { map: slabTex } : {}),
      ...(wallPbr ? { normalMap: wallPbr.normalMap, normalScale: new THREE.Vector2(0.22, 0.22) } : {}),
      roughness: 0.72,
      metalness: 0.06,
    }),
  );
  transparentShellMats.push(slabMat);

  const soffitWoodMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#C48A54',
      ...(louverTex ? { map: louverTex } : {}),
      emissive: '#3D220D',
      emissiveIntensity: 0.14,
      roughness: 0.56,
      metalness: 0.05,
    }),
  );

  const parapetMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: config.roofParapetColor,
      roughness: 0.78,
      metalness: 0.04,
      ...(wallPbr
        ? {
            map: wallPbr.map,
            normalMap: wallPbr.normalMap,
            normalScale: new THREE.Vector2(0.45, 0.45),
          }
        : wallBump
          ? { bumpMap: wallBump, bumpScale: 0.012 }
          : {}),
    }),
  );
  transparentShellMats.push(parapetMat);

  const mullionMat = trackMat(
    new THREE.MeshStandardMaterial({ color: config.mullionColor, roughness: 0.28, metalness: 0.74 }),
  );

  const glassMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: config.glassTint,
      roughness: 0.06,
      metalness: 0.12,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      reflectivity: 0.96,
      envMapIntensity: 1.85,
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );

  const balconyGlassMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: config.glassTint,
      roughness: 0.07,
      metalness: 0.08,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      reflectivity: 0.92,
      envMapIntensity: 1.5,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );

  const interiorEmissiveForPreset = (preset: ExteriorFacadeConfig['lightingPreset']) =>
    preset === 'dusk' ? 2.35 : preset === 'golden' ? 1.4 : 0.45;

  const interiorBayMats = ([0, 1, 2] as const).map((idx) =>
    trackMat(
      new THREE.MeshStandardMaterial({
        color: '#FFFFFF',
        ...(interiorTexs[idx] ? { map: interiorTexs[idx], emissiveMap: interiorTexs[idx] } : {}),
        emissive: '#FFB963',
        emissiveIntensity: interiorEmissiveForPreset(config.lightingPreset),
        roughness: 0.75,
        side: THREE.DoubleSide,
      }),
    ),
  );

  const stiltWarmLightMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#FFF2CE',
      emissive: '#FFC978',
      emissiveIntensity: config.lightingPreset === 'dusk' ? 2.1 : 1.1,
      roughness: 0.4,
    }),
  );

  const plinthMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#525B66',
      ...(wallPbr ? { normalMap: wallPbr.normalMap, normalScale: new THREE.Vector2(0.35, 0.35) } : {}),
      roughness: 0.80,
      metalness: 0.08,
    }),
  );
  const planterFoliageMat = trackMat(new THREE.MeshStandardMaterial({ color: '#3F693C', roughness: 0.84 }));
  const planterHighlightMat = trackMat(new THREE.MeshStandardMaterial({ color: '#588549', roughness: 0.80 }));

  const edgeLineMat = trackMat(
    new THREE.LineBasicMaterial({ color: '#1E293B', transparent: true, opacity: 0.88 }),
  );
  const datumLineMat = trackMat(
    new THREE.LineBasicMaterial({ color: '#0284C7', transparent: true, opacity: 0.85 }),
  );

  const root = new THREE.Group();
  root.name = 'exterior-building-root';
  const sectionCapGroup = new THREE.Group();

  const tagGroups: Record<keyof ExteriorLayerVisibility, THREE.Group> = {
    roof: new THREE.Group(),
    windows: new THREE.Group(),
    balconies: new THREE.Group(),
    louvers: new THREE.Group(),
    floorLines: new THREE.Group(),
    interior: new THREE.Group(),
    stilt: new THREE.Group(),
    site: new THREE.Group(),
  };
  Object.entries(tagGroups).forEach(([k, grp]) => {
    grp.name = `layer-${k}`;
    root.add(grp);
  });

  const wallMeshes: THREE.Mesh[] = [];
  const accentMeshes: THREE.Mesh[] = [];
  const slabMeshes: THREE.Mesh[] = [];
  const parapetMeshes: THREE.Mesh[] = [];
  const mullionMeshes: THREE.Mesh[] = [];
  const glassMeshes: THREE.Mesh[] = [];
  const interiorMeshes: THREE.Mesh[] = [];

  const addBox = (
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    pos: [number, number, number],
    rot?: [number, number, number],
    castShadow = true,
    withEdge = true,
  ) => {
    const mesh = new THREE.Mesh(trackGeo(geo), mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    if (rot) mesh.rotation.set(rot[0], rot[1], rot[2]);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    mesh.userData.origMat = mat;
    parent.add(mesh);
    architecturalMeshes.push(mesh);

    if (mat === primaryWallMat) wallMeshes.push(mesh);
    else if (mat === accentMat) accentMeshes.push(mesh);
    else if (mat === slabMat || mat === plinthMat) slabMeshes.push(mesh);
    else if (mat === parapetMat) parapetMeshes.push(mesh);
    else if (mat === mullionMat) mullionMeshes.push(mesh);
    else if (mat === glassMat || mat === balconyGlassMat) glassMeshes.push(mesh);
    else if (mat === interiorWallMat) interiorMeshes.push(mesh);

    if (withEdge) {
      const edges = new THREE.LineSegments(trackGeo(new THREE.EdgesGeometry(geo, 18)), edgeLineMat);
      edges.position.copy(mesh.position);
      edges.rotation.copy(mesh.rotation);
      edges.visible = false;
      parent.add(edges);
      edgeSegs.push(edges);
    }
    return mesh;
  };

  const { cx, cy, minX, maxX, minY, maxY } = computeBuildingCenterMm(building);
  const toM = (p: Point): [number, number] => [(p.x - cx) / 1000, (p.y - cy) / 1000];
  const footprintWidthM = Math.max(8, (maxX - minX) / 1000);
  const footprintDepthM = Math.max(8, (maxY - minY) / 1000);

  const basementFloors = building.floors
    .filter(f => f.floorUse === 'BASEMENT' || f.level < 0)
    .sort((a, b) => a.level - b.level);
  const stiltFloors = building.floors.filter(f => f.floorUse === 'STILT_PARKING');
  const residentialFloors = building.floors
    .filter(f => f.floorUse !== 'STILT_PARKING' && f.floorUse !== 'ROOF' && f.floorUse !== 'BASEMENT' && f.level >= 0)
    .sort((a, b) => a.level - b.level);
  const roofFloors = building.floors.filter(f => f.floorUse === 'ROOF');
  const orderedFloors = [...stiltFloors, ...residentialFloors, ...roofFloors];

  const stories = [...building.floors].sort((a, b) => a.level - b.level);
  const firstOutline = stories[0]?.boundary?.points;
  // Do not generate visual grid members for an architectural-only revision.
  const deferredFrame = hasDeferredApartmentFrame(building);
  const grid = stories.length && !deferredFrame ? occupiedColumnGrid(stories, firstOutline?.length ? firstOutline : building.site.plotBoundary?.points ??
    [{x:minX, y:minY}, {x:maxX, y:minY}, {x:maxX, y:maxY}, {x:minX, y:maxY}]) : undefined;
  const columnsByStory = new Map(stories.map((story, i) => [story.id,
    grid?.cols.filter((_, j) => grid.activeColumns[i]![j]).map(c => ({
      x: c.x, y: c.y, w: c.widthMm / 1000, d: c.depthMm / 1000, orientationDeg: c.orientationDeg ?? 0,
    })) ?? [],
  ]));
  // Raised Granite Site Plinth under built footprint
  const plates = new Map(residentialFloors.map(f => [f.id, occupiedFloorPlate(f)]));
  function plateFor(f: Floor) {
    const supporting = f.floorUse === 'ROOF' ? residentialFloors[residentialFloors.length - 1] : residentialFloors[0];
    let plate = plates.get(f.id);
    if (!plate) {
      plate = occupiedFloorPlate(f, supporting && plates.get(supporting.id));
      plates.set(f.id, plate);
    }
    return plate;
  }
  function slabShapes(f: Floor) {
    return plateFor(f).map(polygon => {
      const [outer, ...holes] = plateRings([polygon]);
      const shape = makeShapeFromPoints(outer!, cx, cy);
      holes.forEach(hole => shape.holes.push(makeShapeFromPoints(hole, cx, cy)));
      return shape;
    });
  }
  const plinthGeo = new THREE.ExtrudeGeometry(orderedFloors[0] ? slabShapes(orderedFloors[0]) : [], {
    depth: 0.25,
    bevelEnabled: false,
    curveSegments: 16,
  });
  plinthGeo.rotateX(-Math.PI / 2);
  addBox(tagGroups.stilt, plinthGeo, plinthMat, [0, 0, 0], undefined, true, true);

  let currentBaseYM = 0.25;
  const facadeProbes: {origin:THREE.Vector3;direction:THREE.Vector3}[]=[];
  let carvedBalconyCount = 0;
  let recessedWindowCount = 0;
  let cornerWindowCount = 0;
  let structuralPillarCount = 0;
  const paintMatCache = new Map<string, THREE.MeshStandardMaterial>();
  const resolveMatForElement = (elemId: string, baseMat: THREE.Material): THREE.Material => {
    const customHex = overrides?.paintOverrides?.[elemId];
    if (!customHex) return baseMat;
    let m = paintMatCache.get(customHex);
    if (!m) {
      m = trackMat(new THREE.MeshStandardMaterial({ color: customHex, roughness: 0.72, metalness: 0.06 }));
      transparentShellMats.push(m);
      paintMatCache.set(customHex, m);
    }
    return m;
  };
  const floorLevels: Array<{ id: string; label: string; baseYM: number; topYM: number }> = [];
  for (const bf of basementFloors) {
    const bH = Math.max(2.8, (bf.floorHeight || 3300) / 1000);
    const bBase = bf.elevationMm !== undefined ? bf.elevationMm / 1000 : bf.level * bH;
    floorLevels.push({
      id: bf.id,
      label: `B${Math.abs(bf.level) || 1}`,
      baseYM: Math.round(bBase * 100) / 100,
      topYM: Math.round((bBase + bH) * 100) / 100,
    });
  }

  for (let floorIdx = 0; floorIdx < orderedFloors.length; floorIdx++) {
    const floor = orderedFloors[floorIdx]!;
    const floorHM = Math.max(2.75, (floor.floorHeight || 3000) / 1000);
    const slabThickM = 0.22;
    const isStilt = floor.floorUse === 'STILT_PARKING';
    const isRoof = floor.floorUse === 'ROOF';
    const plate = plateFor(floor);
    const rings = plateRings(plate);
    const boundaryPts = rings[0] ?? [];
    const supported = (x: number, z: number) => plateContains(plate, x, z);

    const shortLabel = isStilt
      ? 'STILT'
      : isRoof
        ? 'TERRACE'
        : `${Math.max(1, residentialFloors.indexOf(floor) + 1)}F`;
    floorLevels.push({
      id: floor.id,
      label: shortLabel,
      baseYM: Math.round(currentBaseYM * 100) / 100,
      topYM: Math.round((currentBaseYM + floorHM) * 100) / 100,
    });

    // 1. Extruded True-Polygon Floor Slab (carving out ALL courtyard / OTS / perimeter recesses!)
    const shapes = slabShapes(floor);
    const slabGeo = new THREE.ExtrudeGeometry(shapes, { depth: slabThickM, bevelEnabled: false });
    slabGeo.rotateX(-Math.PI / 2);
    const slabTargetGroup = isRoof ? tagGroups.roof : isStilt ? tagGroups.stilt : root;
    addBox(slabTargetGroup, slabGeo, slabMat, [0, currentBaseYM, 0], undefined, true, true);
    if (!isRoof) {
      // Architectural projecting floor cornice overhang band around each residential/stilt slab
      const corniceGeo = new THREE.ExtrudeGeometry(shapes, { depth: 0.065, bevelEnabled: false });
      corniceGeo.rotateX(-Math.PI / 2);
      addBox(slabTargetGroup, corniceGeo, slabMat, [0, currentBaseYM + slabThickM - 0.055, 0], undefined, true, false);
    }

    // SketchUp Datum Floor Line around exact building perimeter
    for (const contour of rings) {
    const datumPts3D = contour.map(p => {
      const [px, pz] = toM(p);
      return new THREE.Vector3(px, currentBaseYM + 0.02, pz);
    });
    if (datumPts3D.length >= 3) {
      datumPts3D.push(datumPts3D[0]!.clone());
      const lineGeo = trackGeo(new THREE.BufferGeometry().setFromPoints(datumPts3D));
      const datumLine = new THREE.Line(lineGeo, datumLineMat);
      tagGroups.floorLines.add(datumLine);
    }

    }
    if (isRoof) {
      const parapetHM = 1.05;
      for (const boundaryPts of rings) for (let i = 0; i < boundaryPts.length; i++) {
        const p1 = toM(boundaryPts[i]!);
        const p2 = toM(boundaryPts[(i + 1) % boundaryPts.length]!);
        const segLen = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
        if (segLen < 0.25) continue;
        const ang = Math.atan2(-(p2[1] - p1[1]), p2[0] - p1[0]);
        addBox(
          tagGroups.roof,
          new THREE.BoxGeometry(segLen + 0.06, parapetHM, 0.16),
          parapetMat,
          [(p1[0] + p2[0]) / 2, currentBaseYM + slabThickM + parapetHM / 2, (p1[1] + p2[1]) / 2],
          [0, ang, 0],
          true,
          true,
        );
        // Dark metallic zinc coping cap
        addBox(
          tagGroups.roof,
          new THREE.BoxGeometry(segLen + 0.08, 0.05, 0.21),
          mullionMat,
          [(p1[0] + p2[0]) / 2, currentBaseYM + slabThickM + parapetHM + 0.025, (p1[1] + p2[1]) / 2],
          [0, ang, 0],
          true,
          false,
        );
      }

      if (config.showTerraceFeatures) {
        for (const room of floor.rooms.filter(r => r.architecturalRole === 'STAIR_MUMTY' || /lift machine|overhead water/i.test(r.name))) {
          if (!room.boundary.points.every(p => supported(p.x, p.y))) continue;
          const shape = makeShapeFromPoints(room.boundary.points, cx, cy);
          const enclosure = new THREE.ExtrudeGeometry(shape, { depth: 2.65, bevelEnabled: false });
          enclosure.rotateX(-Math.PI / 2);
          addBox(tagGroups.roof, enclosure, primaryWallMat, [0,currentBaseYM+slabThickM,0], undefined,true,true);
        }

        // Stage Z3: Archetype & ExteriorInstructionSpec Roof Crown (Helipad / Infinity Pool Pergola / Pitched PEB)
        const activeCrown = editSpec?.roofCrownStyle ?? (
          archetypeSpec.id === 'hospital_healthcare'
            ? 'helipad_crown'
            : archetypeSpec.id === 'luxury_hotel'
              ? 'infinity_pool_deck'
              : archetypeSpec.id === 'industrial_peb_warehouse'
                ? 'pitched_peb'
                : archetypeSpec.id === 'shopping_mall_atrium'
                  ? 'curved_canopy'
                  : 'slatted_pergola'
        );
        const topRing = rings[0] ?? [];
        if (topRing.length >= 3 && supported(cx, cy)) {
          if (activeCrown === 'helipad_crown') {
            addBox(tagGroups.roof, new THREE.CylinderGeometry(3.4, 3.6, 0.22, 16), slabMat, [0, currentBaseYM + slabThickM + 0.14, 0], undefined, true, false);
            addBox(tagGroups.roof, new THREE.CylinderGeometry(2.6, 2.6, 0.04, 24), stiltWarmLightMat, [0, currentBaseYM + slabThickM + 0.27, 0], undefined, false, false);
          } else if (activeCrown === 'infinity_pool_deck') {
            addBox(tagGroups.roof, new THREE.BoxGeometry(Math.min(7.5, footprintWidthM * 0.42), 0.35, Math.min(4.2, footprintDepthM * 0.26)), slabMat, [0, currentBaseYM + slabThickM + 0.18, 0], undefined, true, false);
            addBox(tagGroups.roof, new THREE.BoxGeometry(Math.min(6.8, footprintWidthM * 0.36), 0.08, Math.min(3.4, footprintDepthM * 0.2)), glassMat, [0, currentBaseYM + slabThickM + 0.38, 0], undefined, false, false);
          } else if (activeCrown === 'pitched_peb' || activeCrown === 'curved_canopy') {
            const beamCount = 4;
            for (let bi = 0; bi < beamCount; bi++) {
              const bxOff = -footprintWidthM * 0.28 + (footprintWidthM * 0.56 * bi) / Math.max(1, beamCount - 1);
              addBox(tagGroups.roof, new THREE.BoxGeometry(0.18, 0.95, Math.min(8, footprintDepthM * 0.46)), mullionMat, [bxOff, currentBaseYM + slabThickM + 0.72, 0], undefined, true, false);
            }
          }
        }
      }
      currentBaseYM += slabThickM + 1.15;
      continue;
    }

    if (isStilt) {
      const colPts = columnsByStory.get(floor.id) ?? [];
      for (let cIdx = 0; cIdx < colPts.length; cIdx++) {
        const c = colPts[cIdx]!;
        const [colX, colZ] = toM(c);
        structuralPillarCount++;
        const elemId = `${floor.id}__stilt_col_${cIdx}`;
        const pushExtra = overrides?.pushPullOffsets?.[elemId] ?? 0;
        const pierW = Math.max(0.38, c.w + 0.08 + pushExtra);
        const pierD = Math.max(0.38, c.d + 0.08 + pushExtra);
        const colGeo = useCircularColumns
          ? new THREE.CylinderGeometry(Math.max(pierW, pierD) * 0.5, Math.max(pierW, pierD) * 0.5, floorHM, editSpec?.podiumColumnShape === 'fluted_classical' ? 12 : 20)
          : new THREE.BoxGeometry(pierW, floorHM, pierD);
        const rotY = -((c.orientationDeg ?? 0) * Math.PI) / 180;
        const m = addBox(
          tagGroups.stilt,
          colGeo,
          resolveMatForElement(elemId, primaryWallMat),
          [colX, currentBaseYM + floorHM / 2, colZ],
          rotY ? [0, rotY, 0] : undefined,
          true,
          true,
        );
        m.userData.facadeElementId = elemId;
        m.userData.elementKind = 'column';
        // Architectural stone plinth collar, capital necking & warm colonnade uplight strip
        const collarGeo = useCircularColumns
          ? new THREE.CylinderGeometry(Math.max(pierW, pierD) * 0.56, Math.max(pierW, pierD) * 0.58, 0.34, 20)
          : new THREE.BoxGeometry(pierW + 0.12, 0.34, pierD + 0.12);
        addBox(
          tagGroups.stilt,
          collarGeo,
          plinthMat,
          [colX, currentBaseYM + 0.17, colZ],
          rotY ? [0, rotY, 0] : undefined,
          true,
          false,
        );
        const capGeo = useCircularColumns
          ? new THREE.CylinderGeometry(Math.max(pierW, pierD) * 0.56, Math.max(pierW, pierD) * 0.52, 0.22, 20)
          : new THREE.BoxGeometry(pierW + 0.10, 0.22, pierD + 0.10);
        addBox(
          tagGroups.stilt,
          capGeo,
          slabMat,
          [colX, currentBaseYM + floorHM - slabThickM - 0.11, colZ],
          rotY ? [0, rotY, 0] : undefined,
          false,
          false,
        );
        addBox(
          tagGroups.stilt,
          new THREE.BoxGeometry(pierW + 0.04, 0.06, pierD + 0.04),
          stiltWarmLightMat,
          [colX, currentBaseYM + 0.36, colZ],
          rotY ? [0, rotY, 0] : undefined,
          false,
          false,
        );
      }
      const lobby = floor.rooms.find(r => /lobby|foyer/i.test(r.name));
      if (lobby && supported(lobby.x + lobby.width/2, lobby.y + lobby.height/2)) {
        const lShape = makeShapeFromPoints(lobby.boundary.points, cx, cy);
        const entrance = new THREE.ExtrudeGeometry(lShape, { depth: floorHM - slabThickM, bevelEnabled: false });
        entrance.rotateX(-Math.PI / 2);
        addBox(tagGroups.stilt, entrance, glassMat, [0, currentBaseYM + slabThickM, 0], undefined, false, true);
        const innerGlow = new THREE.ExtrudeGeometry(makeShapeFromPoints(lobby.boundary.points, cx, cy, 0.86), {
          depth: Math.max(1.8, floorHM - slabThickM - 0.35),
          bevelEnabled: false,
        });
        innerGlow.rotateX(-Math.PI / 2);
        addBox(tagGroups.stilt, innerGlow, interiorBayMats[0]!, [0, currentBaseYM + slabThickM + 0.1, 0], undefined, false, false);
      }
      // An unframed parking deck still has real lift and stair enclosures.
      // Use the canonical opening spans below instead of extruding solid boxes.
      if (!deferredFrame) {
        currentBaseYM += floorHM;
        continue;
      }
    }

    // 2. Typical Residential Floor: Real Structural Columns, Beams, Recessed Windows, Carved Balconies & Interior Partitions
    const clearWallH = floorHM - slabThickM;
    const roomById = new Map(floor.rooms.map(r => [r.id, r]));

    // Render perimeter & grid structural columns proud by +36mm + perimeter spandrel beam band across ALL typical floors
    const resCols = columnsByStory.get(floor.id) ?? [];
    for (let cIdx = 0; cIdx < resCols.length; cIdx++) {
      const c = resCols[cIdx]!;
      const [colX, colZ] = toM(c);
      const colId = `${floor.id}__col_${cIdx}`;
      const pushExtra = overrides?.pushPullOffsets?.[colId] ?? 0;
      structuralPillarCount++;
      const rotY = -((c.orientationDeg ?? 0) * Math.PI) / 180;
      const colMesh = addBox(
        root,
        useCircularColumns
          ? new THREE.CylinderGeometry(Math.max(c.w, c.d) * 0.5 + 0.02 + pushExtra * 0.5, Math.max(c.w, c.d) * 0.5 + 0.02 + pushExtra * 0.5, clearWallH, 16)
          : new THREE.BoxGeometry(c.w + 0.036 + pushExtra, clearWallH, c.d + 0.036 + pushExtra),
        resolveMatForElement(colId, slabMat),
        [colX, currentBaseYM + slabThickM + clearWallH / 2, colZ],
        rotY ? [0, rotY, 0] : undefined,
        true,
        true,
      );
      colMesh.userData.facadeElementId = colId;
      colMesh.userData.elementKind = 'column';
    }
    for (const beam of floor.beams ?? []) for (const segment of clipPlateSegment(plate,beam.startPoint,beam.endPoint)) {
      const b = {...beam,...segment};
      const bLenM = Math.hypot(b.endPoint.x - b.startPoint.x, b.endPoint.y - b.startPoint.y) / 1000;
      if (bLenM < 0.4) continue;
      const bAng = Math.atan2(-(b.endPoint.y - b.startPoint.y), b.endPoint.x - b.startPoint.x);
      const bmx = ((b.startPoint.x + b.endPoint.x) / 2 - cx) / 1000;
      const bmz = ((b.startPoint.y + b.endPoint.y) / 2 - cy) / 1000;
      const bH = Math.min(0.45, Math.max(0.24, (b.depthMm || 350) / 1000));
      addBox(
        root,
        new THREE.BoxGeometry(bLenM, bH, Math.max(0.24, (b.widthMm || 230) / 1000 + 0.02)),
        slabMat,
        [bmx, currentBaseYM + floorHM - bH / 2, bmz],
        [0, bAng, 0],
        true,
        false,
      );
    }

    // Probe source edges before clipping. A lost wall still produces a probe.
    if (floor.floorUse==='RESIDENTIAL') for(const wall of floor.walls){
      if(wall.boundaryRole!=='FULL_HEIGHT_WALL' || wall.wallUse!=='EXTERNAL')continue;
      const a=wall.startPoint,b=wall.endPoint,dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy);
      if(len<350)continue;
      const normal=new THREE.Vector3(-dy/len,0,dx/len);
      for(const t of [.15,.5,.85]){
        const center=new THREE.Vector3((a.x+t*dx-cx)/1000,currentBaseYM+slabThickM+clearWallH-.075,(a.y+t*dy-cy)/1000);
        facadeProbes.push({origin:center.clone().addScaledVector(normal,.4),direction:normal.clone().negate()});
      }
    }
    const coreWall = (wall: Wall) => wall.wallUse === 'CORE' && wall.roomIds.some(id => {
      const kind = roomById.get(id)?.type;
      return kind === 'staircase' || kind === 'lift';
    });
    const physical = floor.walls.filter(w => (!isStilt || coreWall(w)) && w.boundaryRole !== 'OPEN_BOUNDARY' &&
      (!w.roomIds.length || w.roomIds.some(id => { const r = roomById.get(id); return r && !isOpenVoid(r); })))
      .flatMap(w => {
        const facade = w.wallUse === 'EXTERNAL' || w.type === WallType.External || w.roomIds.length === 1;
        const host = facade ? alignFacadeSegment(plate, w.startPoint, w.endPoint) : w;
        return clipPlateSegment(plate, host.startPoint, host.endPoint).map(segment => ({...w,...segment}));
      });
    const extWalls = physical.filter(w => (deferredFrame && coreWall(w)) || w.wallUse === 'EXTERNAL' || w.type === WallType.External || (w.roomIds?.length ?? 0) <= 1);
    const intWalls = physical.filter(w => !extWalls.includes(w) && w.wallUse !== 'BALCONY' && w.wallUse !== 'PARAPET');

    // Interior Partitions for SketchUp Section Cut & X-Ray visibility
    for (const iw of intWalls) {
      const dxMm = iw.endPoint.x - iw.startPoint.x;
      const dyMm = iw.endPoint.y - iw.startPoint.y;
      const lenM = Math.hypot(dxMm, dyMm) / 1000;
      if (lenM < 0.2) continue;
      const angY = Math.atan2(-dyMm, dxMm);
      const mx = ((iw.startPoint.x + iw.endPoint.x) / 2 - cx) / 1000;
      const mz = ((iw.startPoint.y + iw.endPoint.y) / 2 - cy) / 1000;
      addBox(tagGroups.interior, new THREE.BoxGeometry(lenM, clearWallH - 0.04, Math.max(0.11, (iw.thickness || 115) / 1000)), interiorWallMat, [mx, currentBaseYM + slabThickM + (clearWallH - 0.04) / 2, mz], [0, angY, 0], false, true);
    }

    const renderedCornerGroups = new Set<string>();
    const balconyIdsProcessed = new Set<string>();

    // Render REAL Open Architectural Balconies (deck + soffit + glass balustrade + planter + recessed sliding doors)
    for (const bal of floor.rooms.filter(r => !isStilt && !isOpenVoid(r) && isOutdoorRoomType(String(r.type).toLowerCase()))) {
      carvedBalconyCount++;
      balconyIdsProcessed.add(bal.id);
      const bxM = (bal.x + bal.width / 2 - cx) / 1000;
      const bzM = (bal.y + bal.height / 2 - cy) / 1000;
      const bwM = Math.max(1.1, bal.width / 1000);
      const outline = makeShapeFromPoints(bal.boundary.points,cx,cy);
      for (const [depth,y,material] of [[.06,currentBaseYM+slabThickM-.05,slabMat],
        [.04,currentBaseYM+floorHM-.05,soffitWoodMat]] as const) {
        const deck=new THREE.ExtrudeGeometry(outline,{depth,bevelEnabled:false});
        deck.rotateX(-Math.PI/2);
        addBox(tagGroups.balconies,deck,material,[0,y,0],undefined,false,true);
      }

      // Frameless Tinted Glass Balustrades (1.05m high) ONLY on exposed exterior sides of balcony!
      const railMidY = currentBaseYM + slabThickM + 0.525;
      const railTopY = currentBaseYM + slabThickM + 1.06;
      const balExtWalls = physical.filter(w => w.roomIds.includes(bal.id) && (w.roomIds.length === 1 || w.wallUse === 'BALCONY' || w.wallUse === 'EXTERNAL'));
      for (const bw of balExtWalls) {
        const isInteriorDoorHost = bw.roomIds.some(rid => rid !== bal.id && !isOutdoorRoomType(String(roomById.get(rid)?.type ?? '')));
        const wLenM = Math.hypot(bw.endPoint.x - bw.startPoint.x, bw.endPoint.y - bw.startPoint.y) / 1000;
        if (wLenM < (bal.balconyCurve && bw.wallCurve === 'arc_chord' ? 0.01 : 0.35)) continue;
        const angY = Math.atan2(-(bw.endPoint.y - bw.startPoint.y), bw.endPoint.x - bw.startPoint.x);
        const mx = ((bw.startPoint.x + bw.endPoint.x) / 2 - cx) / 1000;
        const mz = ((bw.startPoint.y + bw.endPoint.y) / 2 - cy) / 1000;

        if (isInteriorDoorHost) {
          // Recessed full-height sliding glass door connecting Living / Bedroom to Balcony
          const doorW = Math.min(wLenM - 0.16, 2.2);
          if (doorW >= 0.85) {
            recessedWindowCount++;
            addBox(tagGroups.windows, new THREE.BoxGeometry(doorW, 2.35, 0.045), glassMat, [mx, currentBaseYM + slabThickM + 1.18, mz], [0, angY, 0], false, false);
            addBox(tagGroups.windows, new THREE.BoxGeometry(doorW, 0.06, 0.09), mullionMat, [mx, currentBaseYM + slabThickM + 2.35, mz], [0, angY, 0], true, false);
            addBox(tagGroups.windows, new THREE.BoxGeometry(0.05, 2.35, 0.08), mullionMat, [mx, currentBaseYM + slabThickM + 1.18, mz], [0, angY, 0], false, false);
          }
          continue;
        }

        // Exterior balcony frameless glass railing + metallic top rail + stone planter + organic foliage tufts
        addBox(tagGroups.balconies, new THREE.BoxGeometry(wLenM, 1.03, 0.03), balconyGlassMat, [mx, railMidY, mz], [0, angY, 0], false, false);
        addBox(tagGroups.balconies, new THREE.BoxGeometry(wLenM + 0.04, 0.045, 0.055), mullionMat, [mx, railTopY, mz], [0, angY, 0], true, true);
        addBox(tagGroups.balconies, new THREE.BoxGeometry(wLenM * 0.48, 0.24, 0.22), plinthMat, [mx, currentBaseYM + slabThickM + 0.12, mz], [0, angY, 0], true, true);
        const bux = Math.cos(angY);
        const buz = -Math.sin(angY);
        const shrubSpread = Math.max(0.28, wLenM * 0.16);
        for (const [idxShrub, offset] of [-shrubSpread, 0, shrubSpread].entries()) {
          addBox(
            tagGroups.balconies,
            new THREE.IcosahedronGeometry(idxShrub === 1 ? 0.18 : 0.145, 1),
            idxShrub % 2 === 0 ? planterFoliageMat : planterHighlightMat,
            [mx + bux * offset, currentBaseYM + slabThickM + 0.30, mz + buz * offset],
            undefined,
            false,
            false,
          );
        }
      }

      if (config.showFacadeLouvers && bal.type === 'utility') {
        const finCount = Math.max(3, Math.floor(bwM / 0.38));
        addBox(tagGroups.louvers, new THREE.BoxGeometry(bwM * 0.88, 0.04, 0.10), mullionMat, [bxM, currentBaseYM + slabThickM + clearWallH - 0.02, bzM], undefined, true, false);
        addBox(tagGroups.louvers, new THREE.BoxGeometry(bwM * 0.88, 0.04, 0.10), mullionMat, [bxM, currentBaseYM + slabThickM + 0.02, bzM], undefined, false, false);
        for (let k = 0; k < finCount; k++) {
          const lx = bxM - bwM * 0.41 + (bwM * 0.82 * k) / Math.max(1, finCount - 1);
          addBox(tagGroups.louvers, new THREE.BoxGeometry(0.032, clearWallH - 0.04, 0.095), soffitWoodMat, [lx, currentBaseYM + slabThickM + clearWallH / 2, bzM], undefined, true, true);
        }
      }
    }

    // Solid Exterior Wall Segments + Recessed Window Reveals + Warm Interior Bays + Glazed Core Bridge
    let windowBayIdx = 0;
    const isHShapeFloor =
      floor.buildingShape === 'h_shape' ||
      building.metadata?.generationBrief?.buildingShape === 'h_shape' ||
      building.metadata?.generationBrief?.buildingMassingShape === 'H_SHAPE_WING';
    const openCourtyards = floor.rooms.filter(
      (r) => isOpenVoid(r) && r.tags.includes('recess:perimeter'),
    );

    for (const wall of extWalls) {
      // Skip outer walls of open balconies/utility/voids — NEVER wall balconies flush!
      const touchesBalconyOnly =
        wall.roomIds.length > 0 && wall.roomIds.every(rid => balconyIdsProcessed.has(rid) || isOutdoorRoomType(String(roomById.get(rid)?.type ?? '')));
      if (wall.wallUse === 'BALCONY' || wall.wallUse === 'PARAPET' || touchesBalconyOnly) continue;

      const dxMm = wall.endPoint.x - wall.startPoint.x;
      const dyMm = wall.endPoint.y - wall.startPoint.y;
      const wallLenMm = Math.hypot(dxMm, dyMm);
      if (wallLenMm < 250) continue;

      const ux = dxMm / wallLenMm;
      const uy = dyMm / wallLenMm;
      const wallThickM = Math.max(0.2, (wall.thickness || 230) / 1000);
      const { nx, ny } = computeFloorOutsideNormal(wall, floor, boundaryPts);
      const angleY = Math.atan2(-uy, ux);

      const wallWins = floor.windows.filter(w => w.wallId === wall.id);
      const wallDoors = floor.doors.filter(d => d.wallId === wall.id && (d.placement === 'exterior' || (deferredFrame && coreWall(wall))));

      // Check if this wall forms the glazed central bridge across H-Shape open courtyards
      const touchesCoreOnly =
        wall.roomIds.length > 0 &&
        wall.roomIds.every((rid) => {
          const r = roomById.get(rid);
          const t = String(r?.type ?? '').toLowerCase();
          return !r || isOpenVoid(r) || t === 'corridor' || t === 'staircase' || t === 'elevator' || t === 'foyer' || t === 'lobby';
        });
      const wallMidMmX = (wall.startPoint.x + wall.endPoint.x) / 2;
      const wallMidMmY = (wall.startPoint.y + wall.endPoint.y) / 2;
      const bordersCourtyard = openCourtyards.some(
        (c) =>
          wallMidMmX >= c.x - 600 &&
          wallMidMmX <= c.x + c.width + 600 &&
          wallMidMmY >= c.y - 600 &&
          wallMidMmY <= c.y + c.height + 600,
      );
      if (
        isHShapeFloor && !(deferredFrame && coreWall(wall)) &&
        wallDoors.length === 0 &&
        wallLenMm >= 1800 &&
        ((touchesCoreOnly && bordersCourtyard) || (wallWins.length === 0 && (touchesCoreOnly || bordersCourtyard)))
      ) {
        const mx = (wallMidMmX - cx) / 1000;
        const mz = (wallMidMmY - cy) / 1000;
        const wLenM = wallLenMm / 1000;
        const bayW = Math.max(1.2, wLenM - 0.14);
        const bayH = Math.max(2.1, clearWallH - 0.10);
        const wy = currentBaseYM + slabThickM + clearWallH / 2;
        addBox(tagGroups.windows, new THREE.BoxGeometry(bayW - 0.06, bayH - 0.06, 0.02), interiorBayMats[1]!, [mx - nx * 0.11, wy, mz - ny * 0.11], [0, angleY, 0], false, false);
        addBox(tagGroups.windows, new THREE.BoxGeometry(bayW, bayH, 0.04), glassMat, [mx - nx * 0.04, wy, mz - ny * 0.04], [0, angleY, 0], false, false);
        // Horizontal & vertical dark bronze curtain-wall grid mullions
        const vCols = Math.max(2, Math.floor(bayW / 1.15));
        for (let k = 0; k <= vCols; k++) {
          const offset = -bayW / 2 + (bayW * k) / vCols;
          addBox(tagGroups.windows, new THREE.BoxGeometry(0.05, bayH, 0.09), mullionMat, [mx - nx * 0.04 + ux * offset, wy, mz - ny * 0.04 + uy * offset], [0, angleY, 0], true, false);
        }
        for (const hFrac of [0.02, 0.5, 0.98]) {
          addBox(tagGroups.windows, new THREE.BoxGeometry(bayW, 0.055, 0.09), mullionMat, [mx - nx * 0.04, currentBaseYM + slabThickM + bayH * hFrac, mz - ny * 0.04], [0, angleY, 0], true, false);
        }
        // Subtle architectural X-bracing fins inside glass bridge (matching Reference A)
        const braceDiag = Math.hypot(bayW * 0.45, bayH * 0.45);
        const braceAng = Math.atan2(bayH, bayW);
        for (const sign of [-1, 1]) {
          addBox(tagGroups.windows, new THREE.BoxGeometry(braceDiag, 0.032, 0.05), mullionMat, [mx - nx * 0.065, wy, mz - ny * 0.065], [0, angleY, sign * braceAng], false, false);
        }
        continue;
      }

      type OpeningSpan = { startMm: number; endMm: number; sillM: number; lintelM: number; kind: 'window' | 'corner_window' | 'door'; win?: CanonicalWindow };
      const spans: OpeningSpan[] = [];

      for (const win of wallWins) {
        const proj = (win.position.x - wall.startPoint.x) * ux + (win.position.y - wall.startPoint.y) * uy;
        const wMm = Math.max(450, win.width || 1200);
        const s0 = Math.max(0, proj - wMm / 2);
        const s1 = Math.min(wallLenMm, proj + wMm / 2);
        if (s1 - s0 < 250) continue;
        const sillM = Math.max(0.12, (win.sillHeight ?? 900) / 1000);
        const winH = Math.min(clearWallH - sillM - 0.14, Math.max(0.55, (win.height ?? 1400) / 1000));
        spans.push({ startMm: s0, endMm: s1, sillM, lintelM: sillM + winH, kind: win.kind === 'corner_window' ? 'corner_window' : 'window', win });
      }
      for (const dr of wallDoors) {
        const proj = (dr.position.x - wall.startPoint.x) * ux + (dr.position.y - wall.startPoint.y) * uy;
        const wMm = Math.max(800, dr.width || 1200);
        const s0 = Math.max(60, proj - wMm / 2);
        const s1 = Math.min(wallLenMm - 60, proj + wMm / 2);
        if (s1 - s0 < 400) continue;
        spans.push({ startMm: s0, endMm: s1, sillM: 0.02, lintelM: Math.min(clearWallH - 0.12, 2.25), kind: 'door' });
      }
      spans.sort((a, b) => a.startMm - b.startMm);

      const wallSegBaseId = wall.id;
      const pushOffset = overrides?.pushPullOffsets?.[wallSegBaseId] ?? 0;
      const wallEffMat = resolveMatForElement(wallSegBaseId, primaryWallMat);
      const buildSolidSegment = (s0Mm: number, s1Mm: number, yBotM: number, yTopM: number) => {
        const lenM = (s1Mm - s0Mm) / 1000;
        const hM = yTopM - yBotM;
        if (lenM < 0.04 || hM < 0.04) return;
        const midMm = (s0Mm + s1Mm) / 2;
        const mx = (wall.startPoint.x + ux * midMm - cx) / 1000 + nx * (pushOffset * 0.5);
        const mz = (wall.startPoint.y + uy * midMm - cy) / 1000 + ny * (pushOffset * 0.5);
        const segMesh = addBox(
          isStilt ? tagGroups.stilt : root,
          new THREE.BoxGeometry(lenM, hM, Math.max(0.18, wallThickM + pushOffset)),
          wallEffMat,
          [mx, currentBaseYM + slabThickM + yBotM + hM / 2, mz],
          [0, angleY, 0],
          true,
          true,
        );
        segMesh.userData.facadeElementId = wallSegBaseId;
        segMesh.userData.elementKind = 'wall';
      };

      let cursorMm = 0;
      for (const sp of spans) {
        if (sp.startMm > cursorMm + 40) buildSolidSegment(cursorMm, sp.startMm, 0, clearWallH);
        if (sp.sillM > 0.08) buildSolidSegment(sp.startMm, sp.endMm, 0, sp.sillM);
        if (clearWallH - sp.lintelM > 0.08) buildSolidSegment(sp.startMm, sp.endMm, sp.lintelM, clearWallH);

        const midMm = (sp.startMm + sp.endMm) / 2;
        const spanM = (sp.endMm - sp.startMm) / 1000;
        const winHM = sp.lintelM - sp.sillM;
        const wx = (wall.startPoint.x + ux * midMm - cx) / 1000;
        const wz = (wall.startPoint.y + uy * midMm - cy) / 1000;
        const wy = currentBaseYM + slabThickM + sp.sillM + winHM / 2;

        if (sp.kind === 'corner_window' && sp.win?.cornerPoint && sp.win.legAEnd && sp.win.legBEnd) {
          const gKey = sp.win.curveGroupId ?? sp.win.id;
          if (!renderedCornerGroups.has(gKey)) {
            renderedCornerGroups.add(gKey);
            cornerWindowCount++;
            const [cpx, cpz] = toM(sp.win.cornerPoint);
            const [ax, az] = toM(sp.win.legAEnd);
            const [bx, bz] = toM(sp.win.legBEnd);
            const lenAM = Math.hypot(ax - cpx, az - cpz);
            const lenBM = Math.hypot(bx - cpx, bz - cpz);
            const uAx = lenAM > 0 ? (ax - cpx) / lenAM : 1;
            const uAz = lenAM > 0 ? (az - cpz) / lenAM : 0;
            const uBx = lenBM > 0 ? (bx - cpx) / lenBM : 0;
            const uBz = lenBM > 0 ? (bz - cpz) / lenBM : 1;
            const angA = Math.atan2(-uAz, uAx);
            const angB = Math.atan2(-uBz, uBx);
            const push = sp.win.cornerStyle === 'projecting_bay' ? 0.24 : -0.05;
            const ox = -(uAx + uBx) * push;
            const oz = -(uAz + uBz) * push;

            addBox(tagGroups.windows, new THREE.BoxGeometry(lenAM, winHM, 0.04), glassMat, [(cpx + ax) / 2 + ox, wy, (cpz + az) / 2 + oz], [0, angA, 0], false, false);
            addBox(tagGroups.windows, new THREE.BoxGeometry(lenBM, winHM, 0.04), glassMat, [(cpx + bx) / 2 + ox, wy, (cpz + bz) / 2 + oz], [0, angB, 0], false, false);
            addBox(tagGroups.windows, new THREE.BoxGeometry(lenAM, 0.055, 0.085), mullionMat, [(cpx + ax) / 2 + ox, currentBaseYM + slabThickM + sp.sillM + 0.025, (cpz + az) / 2 + oz], [0, angA, 0], true, false);
            addBox(tagGroups.windows, new THREE.BoxGeometry(lenAM, 0.055, 0.085), mullionMat, [(cpx + ax) / 2 + ox, currentBaseYM + slabThickM + sp.lintelM - 0.025, (cpz + az) / 2 + oz], [0, angA, 0], true, false);
            addBox(tagGroups.windows, new THREE.BoxGeometry(lenBM, 0.055, 0.085), mullionMat, [(cpx + bx) / 2 + ox, currentBaseYM + slabThickM + sp.sillM + 0.025, (cpz + bz) / 2 + oz], [0, angB, 0], true, false);
            addBox(tagGroups.windows, new THREE.BoxGeometry(lenBM, 0.055, 0.085), mullionMat, [(cpx + bx) / 2 + ox, currentBaseYM + slabThickM + sp.lintelM - 0.025, (cpz + bz) / 2 + oz], [0, angB, 0], true, false);
            addBox(tagGroups.windows, new THREE.BoxGeometry(0.06, winHM, 0.06), mullionMat, [cpx + ox, wy, cpz + oz], undefined, true, true);
          }
        } else {
          // Real 220mm deep architectural window reveal + illuminated interior bay + anodized bronze mullions + stone sill
          recessedWindowCount++;
          const bayMat = interiorBayMats[(floorIdx + windowBayIdx++) % interiorBayMats.length]!;
          const recessX = wx - nx * 0.11;
          const recessZ = wz - ny * 0.11;
          addBox(tagGroups.windows, new THREE.BoxGeometry(spanM - 0.04, winHM - 0.04, 0.03), glassMat, [recessX, wy, recessZ], [0, angleY, 0], false, false);
          addBox(tagGroups.windows, new THREE.BoxGeometry(spanM - 0.08, winHM - 0.08, 0.015), bayMat, [wx - nx * 0.16, wy, wz - ny * 0.16], [0, angleY, 0], false, false);
          // Frame rails + center vertical & horizontal transoms + crisp stone sill lip
          addBox(tagGroups.windows, new THREE.BoxGeometry(spanM, 0.05, 0.09), mullionMat, [recessX, currentBaseYM + slabThickM + sp.lintelM - 0.025, recessZ], [0, angleY, 0], true, false);
          addBox(tagGroups.windows, new THREE.BoxGeometry(spanM, 0.05, 0.09), mullionMat, [recessX, currentBaseYM + slabThickM + sp.sillM + 0.025, recessZ], [0, angleY, 0], true, false);
          addBox(tagGroups.windows, new THREE.BoxGeometry(spanM, 0.035, 0.08), mullionMat, [recessX, wy + winHM * 0.18, recessZ], [0, angleY, 0], false, false);
          addBox(tagGroups.windows, new THREE.BoxGeometry(0.042, winHM, 0.08), mullionMat, [recessX, wy, recessZ], [0, angleY, 0], false, false);
          addBox(tagGroups.windows, new THREE.BoxGeometry(spanM + 0.05, 0.042, wallThickM + 0.04), slabMat, [wx + nx * 0.01, currentBaseYM + slabThickM + sp.sillM - 0.015, wz + ny * 0.01], [0, angleY, 0], true, true);
          if (config.showChajjas && sp.kind !== 'door') {
            addBox(tagGroups.windows, new THREE.BoxGeometry(spanM + 0.08, 0.045, 0.18), accentMat, [wx + nx * (wallThickM / 2 + 0.07), currentBaseYM + slabThickM + sp.lintelM + 0.03, wz + ny * (wallThickM / 2 + 0.07)], [0, angleY, 0], true, true);
          }
        }
        cursorMm = Math.max(cursorMm, sp.endMm);
      }
      if (wallLenMm > cursorMm + 40) buildSolidSegment(cursorMm, wallLenMm, 0, clearWallH);
    }

    const effectiveFinStyle = editSpec?.finStyle ?? (archetypeSpec.id === 'commercial_it_park' ? 'vertical_bronze_fins' : archetypeSpec.id === 'institutional_campus' ? 'jaali_screens' : undefined);
    const floorResIdx = residentialFloors.indexOf(floor);
    const isRefugeOrSkyGarden =
      floor.rooms.some((r) => r.tags?.includes('refuge-floor')) ||
      ((editSpec?.skyGardenEveryNFloors ?? 0) > 0 && floorResIdx > 0 && floorResIdx % (editSpec!.skyGardenEveryNFloors || 999) === 0);

    if (!isStilt && config.showFacadeLouvers && (activeStyle?.louverStyle !== 'none' || isHShapeFloor || (effectiveFinStyle && effectiveFinStyle !== 'none') || isRefugeOrSkyGarden)) {
      let louverBays = 0;
      const finCap = effectiveFinStyle && effectiveFinStyle !== 'none' ? 8 : 4;
      for (const w of extWalls) {
        if (louverBays >= finCap) break;
        if (!isRefugeOrSkyGarden && floor.windows.some((win) => win.wallId === w.id)) continue;
        const ldx = w.endPoint.x - w.startPoint.x;
        const ldy = w.endPoint.y - w.startPoint.y;
        const wLen = Math.hypot(ldx, ldy);
        if (wLen < 1200) continue;
        const lux = ldx / wLen;
        const luy = ldy / wLen;
        const ang = Math.atan2(-luy, lux);
        const { nx: lnx, ny: lny } = computeFloorOutsideNormal(w, floor, boundaryPts);
        const mx = (w.startPoint.x + w.endPoint.x) / 2;
        const mz = (w.startPoint.y + w.endPoint.y) / 2;
        // Skip walls facing directly into courtyard recesses so louver fins stay flush within solid bays
        if (openCourtyards.some((c) => mx >= c.x - 100 && mx <= c.x + c.width + 100 && mz >= c.y - 100 && mz <= c.y + c.height + 100)) continue;
        louverBays++;
        const screenW = Math.min(2.2, wLen / 1000 - 0.3);
        const fins = Math.max(4, Math.floor(screenW / 0.24));
        const [bx, bz] = toM({ x: mx, y: mz });
        const finMat = effectiveFinStyle === 'vertical_bronze_fins' ? mullionMat : soffitWoodMat;
        if (isRefugeOrSkyGarden) {
          addBox(
            tagGroups.louvers,
            new THREE.BoxGeometry(screenW + 0.12, 0.34, 0.16),
            accentMat,
            [bx + lnx * 0.08, currentBaseYM + slabThickM + 0.2, bz + lny * 0.08],
            [0, ang, 0],
            true,
            false,
          );
        }
        for (let k = 0; k < fins; k++) {
          const offset = -screenW / 2 + (screenW * k) / Math.max(1, fins - 1);
          const waveDepth = effectiveFinStyle === 'parametric_wave_fins' ? 0.12 + 0.08 * Math.sin(k * 0.9 + floorResIdx * 0.5) : 0.12;
          addBox(
            tagGroups.louvers,
            new THREE.BoxGeometry(0.045, clearWallH - 0.08, waveDepth),
            finMat,
            [bx + lux * offset + lnx * 0.06, currentBaseYM + slabThickM + clearWallH / 2, bz + luy * offset + lny * 0.06],
            [0, ang, 0],
            true,
            false,
          );
        }
      }
    }

    currentBaseYM += floorHM;
  }

  if (orderedFloors.length > 0 && roofFloors.length === 0) {
    const topShapes = slabShapes(orderedFloors[orderedFloors.length - 1]!);
    const capGeo = new THREE.ExtrudeGeometry(topShapes, { depth: 0.22, bevelEnabled: false, curveSegments: 16 });
    capGeo.rotateX(-Math.PI / 2);
    addBox(tagGroups.roof, capGeo, slabMat, [0, currentBaseYM, 0], undefined, true, true);
    currentBaseYM += 0.22;
  }

  const totalHeightM = Math.round(currentBaseYM * 10) / 10;
  const radiusM = Math.hypot(footprintWidthM / 2, footprintDepthM / 2);

  const applyVisualStyleAndColors = (cfg: ExteriorFacadeConfig, layers: ExteriorLayerVisibility) => {
    Object.entries(tagGroups).forEach(([k, grp]) => {
      grp.visible = layers[k as keyof ExteriorLayerVisibility];
    });
    tagGroups.windows.visible = layers.windows;
    tagGroups.balconies.visible = layers.balconies && cfg.showFacadeLouvers !== undefined;
    tagGroups.louvers.visible = layers.louvers && cfg.showFacadeLouvers;
    tagGroups.roof.visible = layers.roof && cfg.showTerraceFeatures;
    tagGroups.site.visible = layers.site && cfg.showGroundLandscaping;

    const mode = cfg.renderMode;
    const isHiddenLine = mode === 'sketchup_hidden_line';
    const isShadedEdges = mode === 'sketchup_shaded_edges' || mode === 'sketchup_clean';
    const isXRay = mode === 'sketchup_xray';
    const showEdges = isHiddenLine || isShadedEdges || isXRay;

    edgeSegs.forEach(e => {
      e.visible = showEdges;
    });
    edgeLineMat.opacity = isXRay ? 0.55 : isHiddenLine ? 0.96 : 0.86;

    // Live color update (< 2ms zero geometry rebuild!)
    primaryWallMat.color.set(isHiddenLine ? '#FFFFFF' : cfg.primaryWallColor);
    accentMat.color.set(isHiddenLine ? '#F1F5F9' : cfg.accentBandColor);
    slabMat.color.set(isHiddenLine ? '#F8FAFC' : cfg.slabTrimColor);
    parapetMat.color.set(isHiddenLine ? '#FFFFFF' : cfg.roofParapetColor);
    mullionMat.color.set(isHiddenLine ? '#334155' : cfg.mullionColor);
    glassMat.color.set(isHiddenLine ? '#E2E8F0' : cfg.glassTint);
    balconyGlassMat.color.set(isHiddenLine ? '#E2E8F0' : cfg.glassTint);

    const bayIntensity = isHiddenLine ? 0 : interiorEmissiveForPreset(cfg.lightingPreset);
    for (const bayMat of interiorBayMats) {
      bayMat.emissiveIntensity = bayIntensity;
    }
    stiltWarmLightMat.emissiveIntensity = isHiddenLine ? 0 : cfg.lightingPreset === 'dusk' ? 2.1 : 1.1;

    const shellOpacity = isXRay ? 0.34 : 1.0;
    for (const m of transparentShellMats) {
      m.transparent = isXRay;
      m.opacity = shellOpacity;
      m.depthWrite = !isXRay;
      if ('roughness' in m && typeof (m as THREE.MeshStandardMaterial).roughness === 'number') {
        (m as THREE.MeshStandardMaterial).roughness = isHiddenLine || isShadedEdges ? 0.92 : 0.78;
      }
      m.needsUpdate = true;
    }
    interiorWallMat.transparent = isXRay;
    interiorWallMat.opacity = isXRay ? 0.78 : 1.0;
    interiorWallMat.needsUpdate = true;
  };

  const applyClippingPlanes = (planes: readonly THREE.Plane[], showDatumLines: boolean) => {
    const active = planes.length > 0 ? [...planes] : null;
    for (const m of materials) {
      m.clippingPlanes = active;
      m.clipShadows = true;
      m.needsUpdate = true;
    }
    tagGroups.floorLines.visible = showDatumLines;
  };

  // Batch static meshes & SketchUp edge lines per (group, material, castShadow) for >= 55 FPS WebGL rendering
  const batchedEdgeSegs: THREE.LineSegments[] = [];
  const allContainers: THREE.Object3D[] = [root, ...Object.values(tagGroups)];
  for (const grp of allContainers) {
    const meshBuckets = new Map<string, { mat: THREE.Material; cast: boolean; geos: THREE.BufferGeometry[]; src: THREE.Mesh[] }>();
    const edgeGeos: THREE.BufferGeometry[] = [];
    const srcEdges: THREE.LineSegments[] = [];

    for (const child of grp.children) {
      if (child instanceof THREE.Mesh && child.geometry) {
        const key = `${child.material instanceof THREE.Material ? child.material.uuid : 'm'}:${child.castShadow ? 1 : 0}`;
        let bucket = meshBuckets.get(key);
        if (!bucket) {
          bucket = { mat: child.material as THREE.Material, cast: child.castShadow, geos: [], src: [] };
          meshBuckets.set(key, bucket);
        }
        child.updateMatrix();
        const g = child.geometry.index ? child.geometry.toNonIndexed() : child.geometry.clone();
        // Normalize vertex attributes across Box/Extrude/Cylinder geometries before merge
        for (const attr of Object.keys(g.attributes)) {
          if (attr !== 'position' && attr !== 'normal' && attr !== 'uv') g.deleteAttribute(attr);
        }
        if (!g.getAttribute('normal')) g.computeVertexNormals();
        if (!g.getAttribute('uv')) {
          const count = g.getAttribute('position').count;
          g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
        }
        g.applyMatrix4(child.matrix);
        bucket.geos.push(g);
        bucket.src.push(child);
      } else if (child instanceof THREE.LineSegments && child.material === edgeLineMat) {
        child.updateMatrix();
        const eg = child.geometry.index ? child.geometry.toNonIndexed() : child.geometry.clone();
        for (const attr of Object.keys(eg.attributes)) {
          if (attr !== 'position') eg.deleteAttribute(attr);
        }
        eg.applyMatrix4(child.matrix);
        edgeGeos.push(eg);
        srcEdges.push(child);
      }
    }

    for (const bucket of meshBuckets.values()) {
      if (bucket.geos.length <= 1) {
        bucket.geos.forEach(g => g.dispose());
        continue;
      }
      // Keep individually tagged Push/Pull & Paint elements unmerged if user customized them
      if (bucket.src.some(m => overrides?.paintOverrides?.[m.userData?.facadeElementId] || overrides?.pushPullOffsets?.[m.userData?.facadeElementId])) {
        bucket.geos.forEach(g => g.dispose());
        continue;
      }
      const merged = mergeGeometries(bucket.geos, false);
      bucket.geos.forEach(g => g.dispose());
      if (!merged) continue;
      trackGeo(merged);
      bucket.src.forEach(m => grp.remove(m));
      const mergedMesh = new THREE.Mesh(merged, bucket.mat);
      mergedMesh.castShadow = bucket.cast;
      mergedMesh.receiveShadow = true;
      grp.add(mergedMesh);
    }

    if (edgeGeos.length > 0) {
      const mergedEdges = edgeGeos.length === 1 ? edgeGeos[0]! : mergeGeometries(edgeGeos, false);
      if (edgeGeos.length > 1) edgeGeos.forEach(g => g.dispose());
      if (mergedEdges) {
        trackGeo(mergedEdges);
        srcEdges.forEach(e => grp.remove(e));
        const edgeObj = new THREE.LineSegments(mergedEdges, edgeLineMat);
        edgeObj.visible = false;
        grp.add(edgeObj);
        batchedEdgeSegs.push(edgeObj);
      }
    }
  }
  edgeSegs.length = 0;
  edgeSegs.push(...batchedEdgeSegs);

  // Mount Unified 3D Site, Underground Basement / Mechanized Parking & Society Amenities AFTER batching
  // so animated GLSL caustics ShaderMaterial stays unmerged and ticks cleanly every frame.
  const siteConfig = building.metadata?.siteConfig;
  const basementHeightM = Math.max(2.9, (basementFloors[0]?.floorHeight ?? 3300) / 1000);
  const entry = basementRampEntry(building);
  const builtSite = buildSiteAmenitiesAndParking({
    rampEntry: entry && {...entry,x:entry.x-cx/1000,z:entry.z-cy/1000},
    roofPads: roofAmenityPads(building).map(p=>({...p,x:p.x-cx/1000,z:p.z-cy/1000})),
    parkingBays: canonicalParkingBays(building).map(bay => ({...bay,x:bay.x-cx/1000,z:bay.z-cy/1000})),
    centerX: 0,
    centerZ: 0,
    footprintWidthM,
    footprintDepthM,
    plotWidthM: Math.max(footprintWidthM + 6, (building.site?.plotWidth ?? 0) / 1000),
    plotDepthM: Math.max(footprintDepthM + 6, (building.site?.plotDepth ?? 0) / 1000),
    buildingHeightM: (floorLevels.find(f=>roofFloors.some(roof=>roof.id===f.id))?.baseYM ?? totalHeightM)+.22,
    basementHeightM,
    developmentType: siteConfig?.developmentType ?? 'standalone',
    societyAmenities: siteConfig?.societyAmenities,
    parkingConfig: siteConfig?.parkingConfig,
  });
  tagGroups.site.add(builtSite.group);

  const typical = residentialFloors[0];
  const living = typical?.rooms.filter(room => room.type === 'living')
    .sort((a,b) => b.y+b.height-a.y-a.height)[0];
  const story = floorLevels.find(level => level.id === typical?.id);
  if (living && story) root.userData.filmLivingRoom = {
    x:(living.x+living.width/2-cx)/1000,z:(living.y+living.height/2-cy)/1000,
    y:story.baseYM+.23,width:living.width/1000,depth:living.height/1000,
  };
  const recess = typical?.rooms.find(room => room.tags.includes('recess:perimeter'));
  if (recess) root.userData.courtyardDirection = {
    x:(recess.x+recess.width/2-cx)/footprintWidthM,z:(recess.y+recess.height/2-cy)/footprintDepthM,
  };

  // Initial sync
  applyVisualStyleAndColors(config, DEFAULT_EXTERIOR_LAYERS);

  let buildingMeshCalls = 0;
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh && !obj.name.startsWith('unified-site')) {
      buildingMeshCalls += 1;
    }
  });
  const totalDrawCalls = buildingMeshCalls + (builtSite.metrics.drawCalls ?? 0);

  const structuralFrameHeightM =
    Math.round(
      orderedFloors.reduce((acc, f) => acc + (f.floorHeight && f.floorHeight > 500 ? f.floorHeight : 3000) / 1000, 0) *
        100,
    ) / 100;

  return {
    group: root,
    sectionCapGroup,
    bounds: {
      widthM: Math.round(footprintWidthM * 10) / 10,
      depthM: Math.round(footprintDepthM * 10) / 10,
      heightM: totalHeightM,
      frameTopElevationM: deferredFrame ? undefined : structuralFrameHeightM,
      radiusM: Math.round(radiusM * 10) / 10,
      floorCount: orderedFloors.length + basementFloors.length,
      floorLevels,
    },
    stats: {
      inspectFacade:()=>{
        root.updateMatrixWorld(true);
        const surfaces:THREE.Mesh[]=[];
        for(const group of [root,tagGroups.windows])for(const obj of group.children){
          if(obj instanceof THREE.Mesh && obj.visible)surfaces.push(obj);
        }
        const ray=new THREE.Raycaster();ray.far=.8;
        let missed=0;
        for(const p of facadeProbes){
          ray.set(p.origin,p.direction);
          if(!ray.intersectObjects(surfaces,false).length)missed++;
        }
        return {probes:facadeProbes.length,missed};
      },
      inspectCourtyards: () => {
        const meshes: THREE.Object3D[]=[];
        root.updateMatrixWorld(true);
        root.traverse(obj=>{
          if(!(obj instanceof THREE.Mesh))return;
          for(let p:THREE.Object3D|null=obj;p;p=p.parent)if(p===tagGroups.site || p===sectionCapGroup)return;
          meshes.push(obj);
        });
        const ray=new THREE.Raycaster();
        const typical=residentialFloors[0];
        let probes=0,blocked=0;
        for(const voidRoom of typical?.rooms.filter(r=>isOpenVoid(r) && r.tags.includes('recess:perimeter')) ?? []){
          for(const u of [.15,.5,.85])for(const v of [.15,.5,.85]){
            const point={x:voidRoom.x+u*voidRoom.width,y:voidRoom.y+v*voidRoom.height};
            if(!pointInPoly2D(point.x,point.y,voidRoom.boundary.points))continue;
            const [x,z]=toM(point);ray.set(new THREE.Vector3(x,totalHeightM+3,z),new THREE.Vector3(0,-1,0));ray.far=totalHeightM+2.98;
            probes++;if(ray.intersectObjects(meshes,false).length)blocked++;
          }
        }
        return {probes,blocked};
      },
      carvedBalconyCount,
      recessedWindowCount,
      cornerWindowCount,
      structuralPillarCount,
      drawCalls: totalDrawCalls,
      lollipopTreeMeshes: 0,
      styleAppliedId: activeStyle?.id,
      archetypeAppliedId: archetypeSpec.id,
      staircaseAppliedId: staircaseSpec.id,
      columnShapeRendered: useCircularColumns ? 'circular' : 'rectangular',
      siteMetrics: builtSite.metrics,
    },
    tagGroups,
    applyVisualStyleAndColors,
    applyClippingPlanes,
    update: builtSite.update,
    dispose: () => {
      builtSite.dispose();
      geometries.forEach(g => g.dispose());
      materials.forEach(m => m.dispose());
      textures.forEach(t => t.dispose());
    },
  };
}
