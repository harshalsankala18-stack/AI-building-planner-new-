import * as THREE from 'three';
import type {
  Building,
  ExteriorFacadeConfig,
  Floor,
  Point,
  Wall,
  Window as CanonicalWindow,
} from '@ai-floor-planner/core';
import { WallType } from '@ai-floor-planner/core';
import {
  createConcreteSlabTexture,
  createDefaultExteriorFacadeConfig,
  createStuccoBumpTexture,
  createTimberLouverTexture,
} from './ExteriorFacadeTextures';

export interface ExteriorBuildingBounds {
  readonly widthM: number;
  readonly depthM: number;
  readonly heightM: number;
  readonly radiusM: number;
  readonly floorCount: number;
}

export interface BuiltExteriorBuilding {
  readonly group: THREE.Group;
  readonly bounds: ExteriorBuildingBounds;
  readonly dispose: () => void;
}

function getFloorBoundaryPoints(floor: Floor): Point[] {
  if (floor.boundary?.points && floor.boundary.points.length >= 3) {
    return [...floor.boundary.points];
  }
  const built = floor.rooms.filter(
    r => r.architecturalRole !== 'OPEN_TO_SKY_VOID' && !r.tags?.includes('recess:perimeter'),
  );
  const src = built.length > 0 ? built : floor.rooms;
  if (src.length === 0) {
    return [
      { x: 0, y: 0 },
      { x: 18000, y: 0 },
      { x: 18000, y: 14000 },
      { x: 0, y: 14000 },
    ];
  }
  const minX = Math.min(...src.map(r => r.x));
  const maxX = Math.max(...src.map(r => r.x + r.width));
  const minY = Math.min(...src.map(r => r.y));
  const maxY = Math.max(...src.map(r => r.y + r.height));
  return [
    { x: minX, y: minY },
    { x: maxX, y: minY },
    { x: maxX, y: maxY },
    { x: minX, y: maxY },
  ];
}

function computeBuildingCenterMm(building: Building): { cx: number; cy: number; minX: number; maxX: number; minY: number; maxY: number } {
  const pts: Point[] = [];
  for (const fl of building.floors) {
    pts.push(...getFloorBoundaryPoints(fl));
  }
  if (pts.length === 0) {
    return { cx: 10000, cy: 10000, minX: 0, maxX: 20000, minY: 0, maxY: 20000 };
  }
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
    // Shape is in XY and extruded +Z, then rotated -PI/2 on X => local Y becomes -worldZ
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
  const ux = dx / len;
  const uy = dy / len;
  const n1 = { nx: -uy, ny: ux };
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
    if (!pointInPoly2D(probeOpp.x, probeOpp.y, boundaryPts)) {
      return { nx: -n1.nx, ny: -n1.ny };
    }
  }
  return n1;
}

/**
 * Self-contained 1:1m exterior building builder centered at (0, 0, 0) ground plinth y=0.
 * Zero React/DOM dependencies (besides HTML5 Canvas for offline PBR textures if document exists),
 * engineered specifically to drop directly into MapLibre 3D CustomLayer in Part 2.
 */
export function buildExteriorBuildingGroup(
  building: Building,
  overrideConfig?: Partial<ExteriorFacadeConfig>,
): BuiltExteriorBuilding {
  const config = createDefaultExteriorFacadeConfig({
    ...(building.metadata?.exteriorFacadeConfig ?? {}),
    ...(overrideConfig ?? {}),
  });
  const isSketchUp = config.renderMode === 'sketchup_clean';
  const isDusk = config.lightingPreset === 'dusk';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];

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

  // Offline procedural maps
  const hasDoc = typeof document !== 'undefined';
  const stuccoBump = hasDoc && !isSketchUp ? trackTex(createStuccoBumpTexture(3)) : null;
  const slabTex = hasDoc && !isSketchUp ? trackTex(createConcreteSlabTexture(config.slabTrimColor)) : null;
  const louverTex = hasDoc && !isSketchUp ? trackTex(createTimberLouverTexture(config.accentBandColor)) : null;

  const primaryWallMat = trackMat(
    isSketchUp
      ? new THREE.MeshStandardMaterial({ color: config.primaryWallColor, roughness: 0.92, metalness: 0.0 })
      : new THREE.MeshStandardMaterial({
          color: config.primaryWallColor,
          roughness: 0.84,
          metalness: 0.04,
          ...(stuccoBump ? { bumpMap: stuccoBump, bumpScale: 0.014 } : {}),
        }),
  );

  const accentMat = trackMat(
    isSketchUp
      ? new THREE.MeshStandardMaterial({ color: config.accentBandColor, roughness: 0.88, metalness: 0.0 })
      : new THREE.MeshStandardMaterial({
          color: config.accentBandColor,
          ...(louverTex ? { map: louverTex } : {}),
          roughness: 0.62,
          metalness: 0.08,
        }),
  );

  const slabMat = trackMat(
    isSketchUp
      ? new THREE.MeshStandardMaterial({ color: config.slabTrimColor, roughness: 0.9, metalness: 0.0 })
      : new THREE.MeshStandardMaterial({
          color: config.slabTrimColor,
          ...(slabTex ? { map: slabTex } : {}),
          roughness: 0.78,
          metalness: 0.05,
        }),
  );

  const parapetMat = trackMat(
    isSketchUp
      ? new THREE.MeshStandardMaterial({ color: config.roofParapetColor, roughness: 0.9, metalness: 0.0 })
      : new THREE.MeshStandardMaterial({
          color: config.roofParapetColor,
          roughness: 0.82,
          metalness: 0.04,
          ...(stuccoBump ? { bumpMap: stuccoBump, bumpScale: 0.01 } : {}),
        }),
  );

  const mullionMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: config.mullionColor,
      roughness: isSketchUp ? 0.85 : 0.34,
      metalness: isSketchUp ? 0.0 : 0.65,
    }),
  );

  const glassMat = trackMat(
    isSketchUp
      ? new THREE.MeshStandardMaterial({
          color: config.glassTint,
          transparent: true,
          opacity: 0.62,
          roughness: 0.25,
          metalness: 0.05,
          side: THREE.DoubleSide,
        })
      : new THREE.MeshPhysicalMaterial({
          color: config.glassTint,
          roughness: 0.07,
          metalness: 0.14,
          clearcoat: 1.0,
          clearcoatRoughness: 0.06,
          reflectivity: 0.92,
          envMapIntensity: 1.45,
          transparent: true,
          opacity: 0.76,
          side: THREE.DoubleSide,
        }),
  );

  const balconyGlassMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: config.glassTint,
      roughness: 0.1,
      metalness: 0.1,
      transparent: true,
      opacity: 0.44,
      side: THREE.DoubleSide,
    }),
  );

  const interiorBackingMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: isDusk ? '#FFCE8A' : '#1F242D',
      emissive: isDusk ? '#FFB454' : '#000000',
      emissiveIntensity: isDusk ? 1.15 : 0.0,
      roughness: 0.9,
      side: THREE.DoubleSide,
    }),
  );

  const plinthGraniteMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.82, metalness: 0.06 }),
  );
  const landscapingGrassMat = trackMat(
    new THREE.MeshStandardMaterial({ color: isSketchUp ? '#CBD5E1' : '#658C58', roughness: 0.92 }),
  );
  const treeFoliageMat = trackMat(
    new THREE.MeshStandardMaterial({ color: isSketchUp ? '#94A3B8' : '#3E6B3E', roughness: 0.86 }),
  );
  const treeTrunkMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#5C4033', roughness: 0.9 }),
  );
  const solarMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#1E3A5F', roughness: 0.22, metalness: 0.55 }),
  );

  const edgeLineMat = trackMat(
    new THREE.LineBasicMaterial({
      color: isSketchUp ? '#1E293B' : '#334155',
      transparent: true,
      opacity: isSketchUp ? 0.92 : 0.35,
    }),
  );

  const root = new THREE.Group();
  root.name = 'exterior-building-root';

  const addMesh = (
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    pos: [number, number, number],
    rot?: [number, number, number],
    castShadow = true,
    addEdges = isSketchUp,
  ) => {
    const mesh = new THREE.Mesh(trackGeo(geo), mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    if (rot) mesh.rotation.set(rot[0], rot[1], rot[2]);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    parent.add(mesh);
    if (addEdges) {
      const edges = new THREE.LineSegments(trackGeo(new THREE.EdgesGeometry(geo, 18)), edgeLineMat);
      edges.position.copy(mesh.position);
      edges.rotation.copy(mesh.rotation);
      parent.add(edges);
    }
    return mesh;
  };

  const { cx, cy, minX, maxX, minY, maxY } = computeBuildingCenterMm(building);
  const toM = (p: Point): [number, number] => [(p.x - cx) / 1000, (p.y - cy) / 1000];
  const footprintWidthM = Math.max(8, (maxX - minX) / 1000);
  const footprintDepthM = Math.max(8, (maxY - minY) / 1000);

  // Order floors vertically cleanly: Stilt -> Residential sorted by level -> Roof
  const stiltFloors = building.floors.filter(f => f.floorUse === 'STILT_PARKING');
  const residentialFloors = building.floors
    .filter(f => f.floorUse !== 'STILT_PARKING' && f.floorUse !== 'ROOF')
    .sort((a, b) => a.level - b.level);
  const roofFloors = building.floors.filter(f => f.floorUse === 'ROOF');
  const orderedFloors = [...stiltFloors, ...residentialFloors, ...roofFloors];

  let currentBaseYM = 0.25; // Raised 250mm architectural stone plinth above site y=0

  // Ground Plinth & Site Driveway / Landscaping around (0,0,0)
  const siteW = Math.max(footprintWidthM + 7.5, (building.site?.plotWidth ?? 0) / 1000);
  const siteD = Math.max(footprintDepthM + 7.5, (building.site?.plotDepth ?? 0) / 1000);

  addMesh(
    root,
    new THREE.BoxGeometry(siteW, 0.08, siteD),
    trackMat(new THREE.MeshStandardMaterial({ color: isSketchUp ? '#F1F5F9' : '#D6D2C9', roughness: 0.94 })),
    [0, -0.04, 0],
    undefined,
    false,
    isSketchUp,
  );

  // Raised plinth platform beneath footprint
  addMesh(
    root,
    new THREE.BoxGeometry(footprintWidthM + 0.7, 0.25, footprintDepthM + 0.7),
    plinthGraniteMat,
    [0, 0.125, 0],
    undefined,
    true,
    isSketchUp,
  );

  // Perimeter landscaping + minimalist trees (100% procedural geometries)
  if (config.showGroundLandscaping) {
    const lawnGroup = new THREE.Group();
    const borderOffsetZ = footprintDepthM / 2 + 2.2;
    const planterStrip = new THREE.BoxGeometry(footprintWidthM + 3.2, 0.12, 1.3);
    addMesh(lawnGroup, planterStrip, landscapingGrassMat, [0, 0.06, -borderOffsetZ], undefined, false, false);
    addMesh(lawnGroup, planterStrip.clone(), landscapingGrassMat, [0, 0.06, borderOffsetZ], undefined, false, false);

    const cornerX = siteW / 2 - 1.25;
    const cornerZ = siteD / 2 - 1.25;
    const treePositions: Array<[number, number]> = [
      [-cornerX, -cornerZ],
      [cornerX, -cornerZ],
      [-cornerX, cornerZ],
      [cornerX, cornerZ],
    ];
    for (const [tx, tz] of treePositions) {
      addMesh(lawnGroup, new THREE.CylinderGeometry(0.11, 0.14, 1.8, 8), treeTrunkMat, [tx, 0.9, tz], undefined, true, false);
      addMesh(lawnGroup, new THREE.IcosahedronGeometry(1.15, 1), treeFoliageMat, [tx, 2.55, tz], undefined, true, isSketchUp);
      addMesh(lawnGroup, new THREE.IcosahedronGeometry(0.85, 1), treeFoliageMat, [tx + 0.4, 2.2, tz - 0.3], undefined, true, isSketchUp);
    }
    root.add(lawnGroup);
  }

  for (let floorIdx = 0; floorIdx < orderedFloors.length; floorIdx++) {
    const floor = orderedFloors[floorIdx]!;
    const floorHM = Math.max(2.75, (floor.floorHeight || 3000) / 1000);
    const slabThickM = 0.22;
    const isStilt = floor.floorUse === 'STILT_PARKING';
    const isRoof = floor.floorUse === 'ROOF';
    const boundaryPts = getFloorBoundaryPoints(floor);

    const floorGroup = new THREE.Group();
    floorGroup.name = `ext-floor-${floor.level}`;
    root.add(floorGroup);

    // 1. Extruded Floor Slab / Trim Band (supporting concave shapes & courtyard holes!)
    const slabShape = makeShapeFromPoints(boundaryPts, cx, cy, 1.006);
    const voidRooms = floor.rooms.filter(
      r => r.architecturalRole === 'OPEN_TO_SKY_VOID' || r.tags?.includes('recess:perimeter'),
    );
    for (const vr of voidRooms) {
      const holePts = vr.boundary?.points?.length
        ? vr.boundary.points
        : [
            { x: vr.x, y: vr.y },
            { x: vr.x + vr.width, y: vr.y },
            { x: vr.x + vr.width, y: vr.y + vr.height },
            { x: vr.x, y: vr.y + vr.height },
          ];
      if (holePts.length >= 3) {
        slabShape.holes.push(makeShapeFromPoints(holePts, cx, cy, 0.98));
      }
    }

    const slabGeo = new THREE.ExtrudeGeometry(slabShape, {
      depth: slabThickM,
      bevelEnabled: false,
      curveSegments: 12,
    });
    slabGeo.rotateX(-Math.PI / 2);
    addMesh(floorGroup, slabGeo, slabMat, [0, currentBaseYM, 0], undefined, true, isSketchUp);

    if (isRoof) {
      // Rooftop Parapet Band (1.05m above terrace slab)
      const parapetHM = 1.05;
      for (let i = 0; i < boundaryPts.length; i++) {
        const p1 = toM(boundaryPts[i]!);
        const p2 = toM(boundaryPts[(i + 1) % boundaryPts.length]!);
        const dx = p2[0] - p1[0];
        const dz = p2[1] - p1[1];
        const segLen = Math.hypot(dx, dz);
        if (segLen < 0.2) continue;
        const angle = Math.atan2(-dz, dx);
        addMesh(
          floorGroup,
          new THREE.BoxGeometry(segLen + 0.08, parapetHM, 0.18),
          parapetMat,
          [(p1[0] + p2[0]) / 2, currentBaseYM + slabThickM + parapetHM / 2, (p1[1] + p2[1]) / 2],
          [0, angle, 0],
          true,
          isSketchUp,
        );
        // Dark coping drip cap
        addMesh(
          floorGroup,
          new THREE.BoxGeometry(segLen + 0.1, 0.06, 0.24),
          accentMat,
          [(p1[0] + p2[0]) / 2, currentBaseYM + slabThickM + parapetHM + 0.03, (p1[1] + p2[1]) / 2],
          [0, angle, 0],
          true,
          false,
        );
      }

      if (config.showTerraceFeatures) {
        const refFloor = residentialFloors[residentialFloors.length - 1] ?? floor;
        const stairRooms = refFloor.rooms.filter(
          r => r.type === 'staircase' || /stair|lift|elevator|lobby/i.test(r.name),
        );
        const coreRoom = stairRooms[0];
        const coreX = coreRoom ? (coreRoom.x + coreRoom.width / 2 - cx) / 1000 : 0;
        const coreZ = coreRoom ? (coreRoom.y + coreRoom.height / 2 - cy) / 1000 : -1.2;

        // Stair Headroom / Mumty Cabin
        addMesh(
          floorGroup,
          new THREE.BoxGeometry(3.4, 2.75, 4.2),
          primaryWallMat,
          [coreX, currentBaseYM + slabThickM + 1.375, coreZ],
          undefined,
          true,
          true,
        );
        // LMR Lift Overrun Cap
        addMesh(
          floorGroup,
          new THREE.BoxGeometry(2.8, 3.3, 2.8),
          accentMat,
          [coreX + 2.4, currentBaseYM + slabThickM + 1.65, coreZ],
          undefined,
          true,
          true,
        );
        // Overhead Water Tank (OHT) on piers
        addMesh(
          floorGroup,
          new THREE.BoxGeometry(3.0, 0.85, 2.2),
          slabMat,
          [coreX, currentBaseYM + slabThickM + 2.75 + 0.425, coreZ],
          undefined,
          true,
          true,
        );
        addMesh(
          floorGroup,
          new THREE.BoxGeometry(2.6, 1.5, 1.9),
          parapetMat,
          [coreX, currentBaseYM + slabThickM + 2.75 + 0.85 + 0.75, coreZ],
          undefined,
          true,
          true,
        );
        // Rooftop Solar PV Panel Array
        const solarX = coreX - 4.2;
        const solarZ = coreZ + 2.5;
        for (let row = 0; row < 2; row++) {
          for (let col = 0; col < 3; col++) {
            addMesh(
              floorGroup,
              new THREE.BoxGeometry(1.65, 0.05, 1.05),
              solarMat,
              [solarX + col * 1.85, currentBaseYM + slabThickM + 0.65, solarZ + row * 1.4],
              [0.32, 0, 0],
              true,
              false,
            );
          }
        }
      }
      currentBaseYM += slabThickM + 1.2;
      continue;
    }

    if (isStilt) {
      // Stilt Level: Open Perimeter Columns + Double-Framed Glass Entrance Lobby
      const colPts = floor.columns.length > 0
        ? floor.columns.map(c => ({ x: c.position.x, y: c.position.y, w: c.width / 1000, d: c.depth / 1000 }))
        : [
            { x: minX + 400, y: minY + 400, w: 0.45, d: 0.45 },
            { x: maxX - 400, y: minY + 400, w: 0.45, d: 0.45 },
            { x: minX + 400, y: maxY - 400, w: 0.45, d: 0.45 },
            { x: maxX - 400, y: maxY - 400, w: 0.45, d: 0.45 },
            { x: cx, y: minY + 400, w: 0.45, d: 0.45 },
            { x: cx, y: maxY - 400, w: 0.45, d: 0.45 },
          ];

      for (const c of colPts) {
        const [colX, colZ] = toM(c);
        addMesh(
          floorGroup,
          new THREE.BoxGeometry(Math.max(0.32, c.w), floorHM, Math.max(0.32, c.d)),
          primaryWallMat,
          [colX, currentBaseYM + floorHM / 2, colZ],
          undefined,
          true,
          isSketchUp,
        );
      }

      // Grand Stilt Entrance Lobby Enclosure near center core
      addMesh(
        floorGroup,
        new THREE.BoxGeometry(4.4, floorHM - 0.2, 3.8),
        glassMat,
        [0, currentBaseYM + floorHM / 2, 0],
        undefined,
        true,
        isSketchUp,
      );
      addMesh(
        floorGroup,
        new THREE.BoxGeometry(4.8, 0.24, 1.8),
        accentMat,
        [0, currentBaseYM + floorHM - 0.15, footprintDepthM / 2 - 0.2],
        undefined,
        true,
        true,
      );

      currentBaseYM += floorHM;
      continue;
    }

    // 2. Typical Residential Storey: Exterior Wall Piers + Sill/Lintel Spandrels + 3-Part Windows + Corner Windows + Balconies
    const clearWallH = floorHM - slabThickM;
    const extWalls = floor.walls.filter(
      w =>
        w.wallUse === 'EXTERNAL' ||
        w.type === WallType.External ||
        ((w.roomIds?.length ?? 0) <= 1 && w.wallUse !== 'BALCONY' && w.wallUse !== 'PARAPET' && w.wallUse !== 'SHAFT'),
    );

    const renderedCornerWinGroups = new Set<string>();
    const floorTopBackdropPlaced = new Set<string>();

    for (const wall of extWalls) {
      const dxMm = wall.endPoint.x - wall.startPoint.x;
      const dyMm = wall.endPoint.y - wall.startPoint.y;
      const wallLenMm = Math.hypot(dxMm, dyMm);
      if (wallLenMm < 250) continue;

      const ux = dxMm / wallLenMm;
      const uy = dyMm / wallLenMm;
      const wallThickM = Math.max(0.18, (wall.thickness || 230) / 1000);
      const { nx, ny } = computeFloorOutsideNormal(wall, floor, boundaryPts);
      const angleY = Math.atan2(-uy, ux);

      // Collect windows + exterior doors hosted on this wall
      const wallWins = floor.windows.filter(w => w.wallId === wall.id);
      const wallDoors = floor.doors.filter(d => d.wallId === wall.id && d.placement === 'exterior');

      type OpeningSpan = {
        startMm: number;
        endMm: number;
        sillM: number;
        lintelM: number;
        kind: 'window' | 'corner_window' | 'door';
        win?: CanonicalWindow;
      };
      const spans: OpeningSpan[] = [];

      for (const win of wallWins) {
        const proj = (win.position.x - wall.startPoint.x) * ux + (win.position.y - wall.startPoint.y) * uy;
        const wMm = Math.max(450, win.width || 1200);
        const s0 = Math.max(0, proj - wMm / 2);
        const s1 = Math.min(wallLenMm, proj + wMm / 2);
        if (s1 - s0 < 250) continue;
        const sillM = Math.max(0.12, (win.sillHeight ?? 900) / 1000);
        const winH = Math.min(clearWallH - sillM - 0.15, Math.max(0.6, (win.height ?? 1350) / 1000));
        spans.push({
          startMm: s0,
          endMm: s1,
          sillM,
          lintelM: sillM + winH,
          kind: win.kind === 'corner_window' ? 'corner_window' : 'window',
          win,
        });
      }

      for (const dr of wallDoors) {
        const proj = (dr.position.x - wall.startPoint.x) * ux + (dr.position.y - wall.startPoint.y) * uy;
        const wMm = Math.max(800, dr.width || 1200);
        const s0 = Math.max(60, proj - wMm / 2);
        const s1 = Math.min(wallLenMm - 60, proj + wMm / 2);
        if (s1 - s0 < 400) continue;
        spans.push({
          startMm: s0,
          endMm: s1,
          sillM: 0.02,
          lintelM: Math.min(clearWallH - 0.12, 2.2),
          kind: 'door',
        });
      }

      spans.sort((a, b) => a.startMm - b.startMm);

      const buildWallSegment = (s0Mm: number, s1Mm: number, yBotM: number, yTopM: number) => {
        const lenM = (s1Mm - s0Mm) / 1000;
        const hM = yTopM - yBotM;
        if (lenM < 0.04 || hM < 0.04) return;
        const midMm = (s0Mm + s1Mm) / 2;
        const mx = (wall.startPoint.x + ux * midMm - cx) / 1000;
        const mz = (wall.startPoint.y + uy * midMm - cy) / 1000;
        addMesh(
          floorGroup,
          new THREE.BoxGeometry(lenM, hM, wallThickM),
          primaryWallMat,
          [mx, currentBaseYM + slabThickM + yBotM + hM / 2, mz],
          [0, angleY, 0],
          true,
          isSketchUp,
        );
      };

      let cursorMm = 0;
      for (const sp of spans) {
        if (sp.startMm > cursorMm + 40) {
          buildWallSegment(cursorMm, sp.startMm, 0, clearWallH);
        }
        // Sill apron below window + Lintel beam above opening
        if (sp.sillM > 0.08) buildWallSegment(sp.startMm, sp.endMm, 0, sp.sillM);
        if (clearWallH - sp.lintelM > 0.08) buildWallSegment(sp.startMm, sp.endMm, sp.lintelM, clearWallH);

        // Recessed Window / Exterior Balcony Door Assembly (recessed 60mm inward into wall cavity)
        const midMm = (sp.startMm + sp.endMm) / 2;
        const spanM = (sp.endMm - sp.startMm) / 1000;
        const winHM = sp.lintelM - sp.sillM;
        const wx = (wall.startPoint.x + ux * midMm - cx) / 1000;
        const wz = (wall.startPoint.y + uy * midMm - cy) / 1000;
        const wy = currentBaseYM + slabThickM + sp.sillM + winHM / 2;

        if (sp.kind === 'corner_window' && sp.win?.cornerPoint && sp.win.legAEnd && sp.win.legBEnd) {
          const gKey = sp.win.curveGroupId ?? sp.win.id;
          if (!renderedCornerWinGroups.has(gKey)) {
            renderedCornerWinGroups.add(gKey);
            const [cpx, cpz] = toM(sp.win.cornerPoint);
            const [ax, az] = toM(sp.win.legAEnd);
            const [bx, bz] = toM(sp.win.legBEnd);
            const style = sp.win.cornerStyle ?? 'wrap_around_90';
            const dAx = ax - cpx;
            const dAz = az - cpz;
            const dBx = bx - cpx;
            const dBz = bz - cpz;
            const lenAM = Math.hypot(dAx, dAz);
            const lenBM = Math.hypot(dBx, dBz);
            const uAx = lenAM > 0 ? dAx / lenAM : 1;
            const uAz = lenAM > 0 ? dAz / lenAM : 0;
            const uBx = lenBM > 0 ? dBx / lenBM : 0;
            const uBz = lenBM > 0 ? dBz / lenBM : 1;
            const angA = Math.atan2(-uAz, uAx);
            const angB = Math.atan2(-uBz, uBx);

            if (style === 'curved_corner') {
              const arcR = Math.min(lenAM * 0.65, lenBM * 0.65, (sp.win.curveRadiusMm ?? 950) / 1000);
              const segs = 10;
              const centerArcX = cpx + (uAx + uBx) * arcR;
              const centerArcZ = cpz + (uAz + uBz) * arcR;
              const a0 = Math.atan2(cpz + uAz * arcR - centerArcZ, cpx + uAx * arcR - centerArcX);
              const a1 = Math.atan2(cpz + uBz * arcR - centerArcZ, cpx + uBx * arcR - centerArcX);
              let dAng = a1 - a0;
              while (dAng > Math.PI) dAng -= Math.PI * 2;
              while (dAng < -Math.PI) dAng += Math.PI * 2;

              // Tangent straight glazing legs beyond curve radius
              if (lenAM > arcR + 0.1) {
                const rest = lenAM - arcR;
                addMesh(floorGroup, new THREE.BoxGeometry(rest, winHM, 0.045), glassMat, [cpx + uAx * (arcR + rest / 2), wy, cpz + uAz * (arcR + rest / 2)], [0, angA, 0], false, false);
                addMesh(floorGroup, new THREE.BoxGeometry(rest, 0.055, 0.08), mullionMat, [cpx + uAx * (arcR + rest / 2), currentBaseYM + slabThickM + sp.sillM + 0.03, cpz + uAz * (arcR + rest / 2)], [0, angA, 0], false, false);
                addMesh(floorGroup, new THREE.BoxGeometry(rest, 0.055, 0.08), mullionMat, [cpx + uAx * (arcR + rest / 2), currentBaseYM + slabThickM + sp.lintelM - 0.03, cpz + uAz * (arcR + rest / 2)], [0, angA, 0], false, false);
              }
              if (lenBM > arcR + 0.1) {
                const rest = lenBM - arcR;
                addMesh(floorGroup, new THREE.BoxGeometry(rest, winHM, 0.045), glassMat, [cpx + uBx * (arcR + rest / 2), wy, cpz + uBz * (arcR + rest / 2)], [0, angB, 0], false, false);
                addMesh(floorGroup, new THREE.BoxGeometry(rest, 0.055, 0.08), mullionMat, [cpx + uBx * (arcR + rest / 2), currentBaseYM + slabThickM + sp.sillM + 0.03, cpz + uBz * (arcR + rest / 2)], [0, angB, 0], false, false);
                addMesh(floorGroup, new THREE.BoxGeometry(rest, 0.055, 0.08), mullionMat, [cpx + uBx * (arcR + rest / 2), currentBaseYM + slabThickM + sp.lintelM - 0.03, cpz + uBz * (arcR + rest / 2)], [0, angB, 0], false, false);
              }

              // Swept Curved Glass Panes
              for (let k = 0; k < segs; k++) {
                const tA = a0 + (dAng * k) / segs;
                const tB = a0 + (dAng * (k + 1)) / segs;
                const p0x = centerArcX + Math.cos(tA) * arcR;
                const p0z = centerArcZ + Math.sin(tA) * arcR;
                const p1x = centerArcX + Math.cos(tB) * arcR;
                const p1z = centerArcZ + Math.sin(tB) * arcR;
                const segW = Math.hypot(p1x - p0x, p1z - p0z);
                const segAng = Math.atan2(-(p1z - p0z), p1x - p0x);
                addMesh(floorGroup, new THREE.BoxGeometry(segW + 0.02, winHM, 0.04), glassMat, [(p0x + p1x) / 2, wy, (p0z + p1z) / 2], [0, segAng, 0], false, false);
              }
            } else {
              // wrap_around_90 or projecting_bay: crisp mitered dual glazing legs meeting at slim corner mullion
              const bayPush = style === 'projecting_bay' ? 0.28 : 0.0;
              const legOffsetX = -(uAx + uBx) * bayPush;
              const legOffsetZ = -(uAz + uBz) * bayPush;

              addMesh(
                floorGroup,
                new THREE.BoxGeometry(lenAM, winHM, 0.045),
                glassMat,
                [(cpx + ax) / 2 + legOffsetX, wy, (cpz + az) / 2 + legOffsetZ],
                [0, angA, 0],
                false,
                false,
              );
              addMesh(
                floorGroup,
                new THREE.BoxGeometry(lenBM, winHM, 0.045),
                glassMat,
                [(cpx + bx) / 2 + legOffsetX, wy, (cpz + bz) / 2 + legOffsetZ],
                [0, angB, 0],
                false,
                false,
              );
              // Top & bottom aluminum rails + slim 60mm corner post
              addMesh(floorGroup, new THREE.BoxGeometry(lenAM, 0.06, 0.09), mullionMat, [(cpx + ax) / 2 + legOffsetX, currentBaseYM + slabThickM + sp.sillM + 0.03, (cpz + az) / 2 + legOffsetZ], [0, angA, 0], true, false);
              addMesh(floorGroup, new THREE.BoxGeometry(lenAM, 0.06, 0.09), mullionMat, [(cpx + ax) / 2 + legOffsetX, currentBaseYM + slabThickM + sp.lintelM - 0.03, (cpz + az) / 2 + legOffsetZ], [0, angA, 0], true, false);
              addMesh(floorGroup, new THREE.BoxGeometry(lenBM, 0.06, 0.09), mullionMat, [(cpx + bx) / 2 + legOffsetX, currentBaseYM + slabThickM + sp.sillM + 0.03, (cpz + bz) / 2 + legOffsetZ], [0, angB, 0], true, false);
              addMesh(floorGroup, new THREE.BoxGeometry(lenBM, 0.06, 0.09), mullionMat, [(cpx + bx) / 2 + legOffsetX, currentBaseYM + slabThickM + sp.lintelM - 0.03, (cpz + bz) / 2 + legOffsetZ], [0, angB, 0], true, false);
              addMesh(floorGroup, new THREE.BoxGeometry(0.065, winHM, 0.065), mullionMat, [cpx + legOffsetX, wy, cpz + legOffsetZ], undefined, true, isSketchUp);
            }
          }
        } else {
          // Standard recessed window / sliding glazing door
          addMesh(floorGroup, new THREE.BoxGeometry(spanM - 0.04, winHM - 0.04, 0.035), glassMat, [wx, wy, wz], [0, angleY, 0], false, false);
          // Warm interior backing glow plane slightly behind glass
          if (!floorTopBackdropPlaced.has(`${wall.id}_${Math.round(midMm)}`)) {
            floorTopBackdropPlaced.add(`${wall.id}_${Math.round(midMm)}`);
            const backX = wx - (nx * 0.08);
            const backZ = wz - (ny * 0.08);
            addMesh(floorGroup, new THREE.BoxGeometry(spanM - 0.1, winHM - 0.1, 0.02), interiorBackingMat, [backX, wy, backZ], [0, angleY, 0], false, false);
          }
          // Outer aluminum frame perimeter + center mullion + sill stone lip
          addMesh(floorGroup, new THREE.BoxGeometry(spanM, 0.055, 0.11), mullionMat, [wx, currentBaseYM + slabThickM + sp.lintelM - 0.028, wz], [0, angleY, 0], true, false);
          addMesh(floorGroup, new THREE.BoxGeometry(spanM + 0.06, 0.055, wallThickM + 0.06), slabMat, [wx, currentBaseYM + slabThickM + sp.sillM + 0.02, wz], [0, angleY, 0], true, isSketchUp);
          addMesh(floorGroup, new THREE.BoxGeometry(0.045, winHM, 0.09), mullionMat, [wx, wy, wz], [0, angleY, 0], false, false);

          // Weathering concrete chajja sunshade projecting 550mm outward above window
          if (config.showChajjas && sp.kind !== 'door') {
            const chajjaProj = 0.52;
            const chX = wx + (nx * (wallThickM / 2 + chajjaProj / 2));
            const chZ = wz + (ny * (wallThickM / 2 + chajjaProj / 2));
            addMesh(
              floorGroup,
              new THREE.BoxGeometry(spanM + 0.24, 0.075, chajjaProj),
              slabMat,
              [chX, currentBaseYM + slabThickM + sp.lintelM + 0.05, chZ],
              [0, angleY, 0],
              true,
              isSketchUp,
            );
          }
        }
        cursorMm = Math.max(cursorMm, sp.endMm);
      }

      if (wallLenMm > cursorMm + 40) {
        buildWallSegment(cursorMm, wallLenMm, 0, clearWallH);
      }
    }

    // 3. Projecting Balconies & Tempered Glass Railings + Facade Accent Louvers
    const balconies = floor.rooms.filter(r => r.type === 'balcony' || r.type === 'utility');
    for (const bal of balconies) {
      const bxM = (bal.x + bal.width / 2 - cx) / 1000;
      const bzM = (bal.y + bal.height / 2 - cy) / 1000;
      const bwM = Math.max(1.0, bal.width / 1000);
      const bdM = Math.max(0.9, bal.height / 1000);

      // Balustrade perimeter glass + dark cap rail
      addMesh(floorGroup, new THREE.BoxGeometry(bwM, 0.05, bdM), accentMat, [bxM, currentBaseYM + 0.025, bzM], undefined, false, false);
      const railY = currentBaseYM + slabThickM + 0.52;
      const topY = currentBaseYM + slabThickM + 1.05;
      addMesh(floorGroup, new THREE.BoxGeometry(bwM, 1.02, 0.03), balconyGlassMat, [bxM, railY, bzM + bdM / 2 - 0.04], undefined, false, false);
      addMesh(floorGroup, new THREE.BoxGeometry(bwM, 1.02, 0.03), balconyGlassMat, [bxM, railY, bzM - bdM / 2 + 0.04], undefined, false, false);
      addMesh(floorGroup, new THREE.BoxGeometry(bwM, 0.05, 0.06), mullionMat, [bxM, topY, bzM + bdM / 2 - 0.04], undefined, true, isSketchUp);
      addMesh(floorGroup, new THREE.BoxGeometry(bwM, 0.05, 0.06), mullionMat, [bxM, topY, bzM - bdM / 2 + 0.04], undefined, true, isSketchUp);

      if (config.showFacadeLouvers) {
        for (let s = -1; s <= 1; s++) {
          addMesh(
            floorGroup,
            new THREE.BoxGeometry(0.06, clearWallH, 0.24),
            accentMat,
            [bxM + s * (bwM * 0.42), currentBaseYM + slabThickM + clearWallH / 2, bzM],
            undefined,
            true,
            isSketchUp,
          );
        }
      }
    }

    currentBaseYM += floorHM;
  }

  // Final Roof Floor Slab Cap
  if (orderedFloors.length > 0 && roofFloors.length === 0) {
    const topPts = getFloorBoundaryPoints(orderedFloors[orderedFloors.length - 1]!);
    const capGeo = new THREE.ExtrudeGeometry(makeShapeFromPoints(topPts, cx, cy, 1.008), {
      depth: 0.22,
      bevelEnabled: false,
      curveSegments: 12,
    });
    capGeo.rotateX(-Math.PI / 2);
    addMesh(root, capGeo, slabMat, [0, currentBaseYM, 0], undefined, true, true);
    currentBaseYM += 0.22;
  }

  const totalHeightM = Math.round(currentBaseYM * 10) / 10;
  const radiusM = Math.hypot(footprintWidthM / 2, footprintDepthM / 2);

  return {
    group: root,
    bounds: {
      widthM: Math.round(footprintWidthM * 10) / 10,
      depthM: Math.round(footprintDepthM * 10) / 10,
      heightM: totalHeightM,
      radiusM: Math.round(radiusM * 10) / 10,
      floorCount: orderedFloors.length,
    },
    dispose: () => {
      geometries.forEach(g => g.dispose());
      materials.forEach(m => m.dispose());
      textures.forEach(t => t.dispose());
    },
  };
}
