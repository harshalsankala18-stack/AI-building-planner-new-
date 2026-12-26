import { canonicalStairSolids, mumtyCoverSolids, architecturalSlabCutouts, deriveUnifiedStructuralFrame } from '@ai-floor-planner/geometry-engine';
import {
  hasDeferredApartmentFrame,
  isPhysicalBoundary,
  architecturalWallHeight,
  architecturalSpaceRole,
  resolveFurnitureAsset,
  resolveFurnitureMaterialSpec,
  INTERIOR_CATALOG,
  FURNITURE_STYLE_CATALOG,
  MEP_MATERIALS,
} from '@ai-floor-planner/core';
import { appendMepScene } from './mep-scene-projector';
import type {
  Building,
  CanonicalFurnitureItem,
  Polygon,
  Floor,
  Room,
} from "@ai-floor-planner/core";
import {
  wallToPolygon,
  columnFootprint,
  beamFootprint,
  computeStairSolids,
  pointInPolygon,
  polygonCentroid,
  polygonBoundingBox,
  segmentFootprint as segment,
} from "@ai-floor-planner/geometry-engine";
import polygonClipping, {
  type MultiPolygon,
  type Ring,
} from "polygon-clipping";
import {
  Shape,
  Path,
  Vector2,
  ExtrudeGeometry,
  BoxGeometry,
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshStandardMaterial,
  MeshPhysicalMaterial,
  DoubleSide,
} from "three";

/** Disposable rendering data in canonical millimeters, Z-up. Never a second Building model. */
export interface SceneGeometry {
  vertices: number[][];
  faces: number[][];
}
export interface SceneMesh {
  id: string;
  sourceEntityId: string;
  floorId: string;
  buildingId: string;
  canonicalRevision: number;
  kind: string;
  material: string;
  geometry: SceneGeometry;
  /** Base and cutters reproduce the exact same subtraction in Blender's Boolean modifier. */
  boolean?: { base: SceneGeometry; cutters: SceneGeometry[] };
  provenance: "CANONICAL" | "DERIVED_PRESENTATION";
}
export interface SceneFurnitureMaterial {
  finishId?: string;
  label: string;
  hex: string;
  roughness: number;
  metalness: number;
  isCustomColor: boolean;
}

export interface SceneFurnitureItem {
  id: string;
  sourceEntityId: string;
  floorId: string;
  roomId: string;
  buildingId: string;
  canonicalRevision: number;
  kind: string;
  type: string;
  label: string;
  assetId: string | null;
  requestedAsset: string;
  assetAvailable: boolean;
  mountType: "floor" | "wall" | "ceiling";
  centerMm: { x: number; y: number; z: number };
  dimensionsMm: { width: number; depth: number; height: number };
  rawBoundsMm: { x: number; y: number; width: number; depth: number; height: number };
  floorElevationMm: number;
  elevationMm: number;
  rotationDeg: number;
  scaleFactor: number;
  material?: SceneFurnitureMaterial;
  provenance: "CANONICAL" | "UNAVAILABLE_ASSET_PROXY";
}

export interface BuildingScene {
  buildingId: string;
  canonicalRevision: number;
  units: "mm";
  upAxis: "Z";
  floors: { id: string; name: string; elevationMm: number; fileName: string }[];
  meshes: SceneMesh[];
  furniture: SceneFurnitureItem[];
  warnings: string[];
}
function ring(p: Polygon): Ring {
  return p.points.map((p) => [p.x, p.y]);
}
function shapeGeometry(
  polygons: MultiPolygon,
  bottom: number,
  top: number,
): SceneGeometry {
  if (!(Number.isFinite(bottom) && Number.isFinite(top) && top > bottom))
    throw new Error("Invalid mesh elevation");
  const vertices: number[][] = [],
    faces: number[][] = [];
  for (const polygon of polygons) {
    const contour = polygon[0]!;
    const s = new Shape(contour.map(([x, y]) => new Vector2(x, y)));
    for (const hole of polygon.slice(1))
      s.holes.push(new Path(hole.map(([x, y]) => new Vector2(x, y))));
    const g = new ExtrudeGeometry(s, {
      depth: top - bottom,
      bevelEnabled: false,
      steps: 1,
    });
    const positions = g.getAttribute("position"),
      offset = vertices.length;
    for (let i = 0; i < positions.count; i++)
      vertices.push([
        positions.getX(i),
        positions.getY(i),
        positions.getZ(i) + bottom,
      ]);
    for (let i = 0; i < positions.count; i += 3)
      faces.push([offset + i, offset + i + 1, offset + i + 2]);
    g.dispose();
  }
  return { vertices, faces };
}
function prism(
  p: Polygon,
  bottom: number,
  top: number,
  holes: readonly Polygon[] = [],
): SceneGeometry {
  if (
    p.points.length < 3 ||
    !p.points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
  )
    throw new Error("Invalid canonical polygon");
  return shapeGeometry(
    holes.length
      ? polygonClipping.difference([ring(p)], ...holes.map((h) => [ring(h)]))
      : [[ring(p)]],
    bottom,
    top,
  );
}
const rect = (x: number, y: number, w: number, h: number): Polygon => ({
  points: [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ],
});
const stairsFor = (b: Building, f: Floor) => [
  ...new Map(
    [
      ...(b.canonicalStaircases ?? []).filter((s) => s.floorId === f.id),
      ...(f.canonicalStaircases ?? []),
    ].map((s) => [s.id, s]),
  ).values(),
];

const isBalcony = (room: Room) =>
  room.type === "balcony" ||
  (room.type === "utility" &&
    (room.spaceUse === "OUTDOOR" || room.planningZone === "OUTDOOR"));
const furnitureForFloor = (
  building: Building,
  floor: Floor,
  floorIndex: number,
  allRoomFloorMap: ReadonlyMap<string, string>,
  seenIds: Set<string>,
): CanonicalFurnitureItem[] => {
  const candidates: CanonicalFurnitureItem[] = [
    ...(floor.furniture ?? []),
    ...(building.furniture ?? []).filter((item) => {
      if (item.floorId) return item.floorId === floor.id;
      const roomOwnerFloor = item.roomId ? allRoomFloorMap.get(item.roomId) : undefined;
      if (roomOwnerFloor) return roomOwnerFloor === floor.id;
      return floorIndex === 0;
    }),
  ];
  const unique: CanonicalFurnitureItem[] = [];
  for (const item of candidates) {
    if (!item?.id || seenIds.has(item.id)) continue;
    seenIds.add(item.id);
    unique.push(item);
  }
  return unique;
};

function resolveUnrotatedFurnitureDimensionsMm(
  item: CanonicalFurnitureItem,
  assetId: string | null,
  rawWidthMm: number,
  rawDepthMm: number,
  rawHeightMm: number,
  rotationDeg: number,
): { width: number; depth: number; height: number } {
  const odd90 = Math.abs(Math.round(rotationDeg / 90) % 2) === 1;
  if (!odd90 || Math.abs(rawWidthMm - rawDepthMm) < 1e-3) {
    return { width: rawWidthMm, depth: rawDepthMm, height: rawHeightMm };
  }
  const styleSpec = item.styleId
    ? FURNITURE_STYLE_CATALOG.find((s) => s.id === item.styleId)
    : undefined;
  const catalogSpec = assetId
    ? INTERIOR_CATALOG.find((c) => c.kind === assetId)
    : undefined;
  const refW = styleSpec?.defaultWidthMm ?? catalogSpec?.defaultWidthMm;
  const refD = styleSpec?.defaultDepthMm ?? catalogSpec?.defaultDepthMm;
  if (refW && refD && Math.abs(refW - refD) > 1e-3) {
    const refRatio = refW / refD;
    const directDiff = Math.abs(rawWidthMm / rawDepthMm - refRatio);
    const swappedDiff = Math.abs(rawDepthMm / rawWidthMm - refRatio);
    if (swappedDiff < directDiff) {
      return { width: rawDepthMm, depth: rawWidthMm, height: rawHeightMm };
    }
    return { width: rawWidthMm, depth: rawDepthMm, height: rawHeightMm };
  }
  return { width: rawDepthMm, depth: rawWidthMm, height: rawHeightMm };
}

function finitePositiveOr(value: unknown, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function finiteOr(value: unknown, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function projectBuildingScene(building: Building): BuildingScene {
  if (
    !building.id ||
    !Number.isInteger(building.version) ||
    !building.floors.length
  )
    throw new Error("Canonical building and revision required");
  const floors = [...building.floors].sort((a, b) => a.level - b.level),
    elevations: number[] = [];
  for (let i = 0; i < floors.length; i++) {
    const f = floors[i]!;
    if (!(f.floorHeight > 0 && (f.slabThicknessMm ?? 150) > 0))
      throw new Error("Positive canonical floor/slab dimensions required");
    const z =
      f.elevationMm ??
      (i ? elevations[i - 1]! + floors[i - 1]!.floorHeight : 0);
    if (!Number.isFinite(z) || (i && z <= elevations[i - 1]!))
      throw new Error("Floor elevations must increase");
    elevations.push(z);
  }
  const scene: BuildingScene = {
    buildingId: building.id,
    canonicalRevision: building.version,
    units: "mm",
    upAxis: "Z",
    floors: floors.map((f, i) => ({
      id: f.id,
      name: f.name,
      elevationMm: elevations[i]!,
      fileName: `floor_${i}_${f.floorUse === "ROOF" ? "terrace" : f.floorUse === "STILT_PARKING" ? "stilt" : "residential"}.glb`,
    })),
    meshes: [],
    furniture: [],
    warnings: [],
  };
  // Do not turn an architecture-only revision into a proposed frame
  // just because it contains rooms. Comparisons belong in the study.
  const useUnifiedFrame = !hasDeferredApartmentFrame(building) && building.floors.some(
    (f) =>
      (f.columns?.length ?? 0) >= 4 ||
      (f.beams?.length ?? 0) >= 4 ||
      (f.rooms?.length ?? 0) >= 2,
  );
  const unifiedFrame = useUnifiedFrame ? deriveUnifiedStructuralFrame(building) : undefined;
  const add = (
    f: Floor,
    source: string,
    kind: string,
    material: string,
    p: Polygon,
    bottom: number,
    top: number,
    holes: readonly Polygon[] = [],
    presentation = false,
  ) => {
    const mesh: SceneMesh = {
      id: `${source}:${kind}:${scene.meshes.length}`,
      sourceEntityId: source,
      floorId: f.id,
      buildingId: building.id,
      canonicalRevision: building.version,
      kind,
      material,
      geometry: prism(p, bottom, top, holes),
      provenance: presentation ? "DERIVED_PRESENTATION" : "CANONICAL",
    };
    if (holes.length)
      mesh.boolean = {
        base: prism(p, bottom, top),
        cutters: holes.map((h) => prism(h, bottom - 1, top + 1)),
      };
    if (mesh.geometry.faces.length) scene.meshes.push(mesh);
    return mesh;
  };
  for (let i = 0; i < floors.length; i++) {
    const f = floors[i]!,
      z = elevations[i]!,
      slab = f.slabThicknessMm ?? 150;
    const isBalconyGuard = (w: Floor["walls"][number]) => {
      const adjacent = f.rooms.filter((r) => w.roomIds.includes(r.id));
      return (
        w.wallUse === "BALCONY" ||
        (w.type === "external" &&
          adjacent.length > 0 &&
          adjacent.every(isBalcony))
      );
    };
    const next = elevations[i + 1],
      height = next === undefined ? f.floorHeight : next - z;
    const stairs = stairsFor(building, f);
    const voids = f.architecture ? architecturalSlabCutouts(f) : [
      ...(f.voidBoundaries ?? []),
      ...f.rooms
        .filter(
          (r) =>
            ["lift", "service_shaft", "ots", "staircase"].includes(r.type) ||
            r.openToSky,
        )
        .map((r) => r.boundary),
      ...stairs.map((s) => s.polygon),
      ...f.stairs.map((s) => s.boundary),
    ];
    add(f, f.id, "slab", "MAT_Concrete_Structural", f.boundary, z - slab, z, [
      ...voids,
      ...f.rooms.filter(isBalcony).map((r) => r.boundary),
    ]);
    for (const room of f.rooms) {
      if (
        ["lift", "service_shaft", "ots", "staircase", "garden"].includes(
          room.type,
        ) ||
        room.openToSky
      )
        continue;
      const balcony = isBalcony(room);
      if (balcony)
        add(
          f,
          room.id,
          "balcony-slab",
          "MAT_Concrete_Structural",
          room.boundary,
          z - slab,
          z,
        );
      add(
        f,
        room.id,
        "floor-finish",
        room.type === "bathroom" ? "MAT_Floor_Wet" : "MAT_Floor_Tile",
        room.boundary,
        z,
        z + 8,
        voids,
      );
      if (balcony) {
        // Only exposed edges: never place a railing across the registered access wall.
        for (let j = 0; j < room.boundary.points.length; j++) {
          const a = room.boundary.points[j]!,
            b = room.boundary.points[(j + 1) % room.boundary.points.length]!;
          const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
          const hosted = f.walls.filter(isPhysicalBoundary).some((w) => {
            if (isBalconyGuard(w)) return false;
            const dx = w.endPoint.x - w.startPoint.x,
              dy = w.endPoint.y - w.startPoint.y,
              len = Math.hypot(dx, dy);
            const along =
              ((mid.x - w.startPoint.x) * dx + (mid.y - w.startPoint.y) * dy) /
              (len || 1);
            return (
              len > 0 &&
              along >= -1 &&
              along <= len + 1 &&
              Math.abs(
                (mid.x - w.startPoint.x) * dy - (mid.y - w.startPoint.y) * dx,
              ) /
                len <=
                w.thickness / 2 + 10
            );
          });
          if (hosted) continue;
          add(
            f,
            room.id,
            "railing-top",
            "MAT_Metal_Railing",
            segment(a, b, 45),
            z + 955,
            z + 1000,
            [],
            true,
          );
          const n = Math.max(
            1,
            Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 110),
          );
          for (let k = 0; k <= n; k++) {
            const x = a.x + ((b.x - a.x) * k) / n,
              y = a.y + ((b.y - a.y) * k) / n;
            add(
              f,
              room.id,
              "railing-post",
              "MAT_Metal_Railing",
              rect(x - 10, y - 10, 20, 20),
              z + 8,
              z + 975,
              [],
              true,
            );
          }
        }
      }
    }
    for (const wall of f.walls.filter(isPhysicalBoundary)) {
      const length = Math.hypot(
        wall.endPoint.x - wall.startPoint.x,
        wall.endPoint.y - wall.startPoint.y,
      );
      if (!(length > 0 && wall.thickness > 0))
        throw new Error("Invalid canonical wall");
      const ux = (wall.endPoint.x - wall.startPoint.x) / length,
        uy = (wall.endPoint.y - wall.startPoint.y) / length;
      const point = (along: number, normal = 0) => ({
        x: wall.startPoint.x + ux * along - uy * normal,
        y: wall.startPoint.y + uy * along + ux * normal,
      });
      const exterior = wall.type === "external" || wall.wallUse === "EXTERNAL";
      const wallHeight = wall.boundaryRole ? architecturalWallHeight(wall, height - slab) : isBalconyGuard(wall)
        ? 100
        : wall.wallUse === "PARAPET"
          ? 1000
          : height - slab;
      const material = exterior ? "MAT_Wall_Exterior" : "MAT_Wall_Interior";
      const openings = [
        ...f.doors.map((o) => ({
          ...o,
          isWindow: false,
          sill: o.sillHeightMm ?? 0,
        })),
        ...f.windows.map((o) => ({
          ...o,
          isWindow: true,
          sill: o.sillHeight ?? o.sillHeightMm ?? 0,
        })),
      ].filter((o) => o.wallId === wall.id);
      const cuts: Polygon[] = [];
      const cutters: SceneGeometry[] = [];
      for (const o of openings) {
        const width = o.widthMm ?? o.width,
          h = o.heightMm ?? o.height;
        const centre =
            (o.position.x - wall.startPoint.x) * ux +
            (o.position.y - wall.startPoint.y) * uy,
          start = centre - width / 2,
          end = centre + width / 2;
        if (
          !(
            width > 0 &&
            h > 0 &&
            o.sill >= 0 &&
            start >= -1 &&
            end <= length + 1 &&
            o.sill + h <= wallHeight + 1
          )
        )
          throw new Error(`Opening ${o.id} is outside its canonical wall: interval ${start}..${end} / ${length} mm, head ${o.sill+h} / ${wallHeight} mm`);
        cuts.push(rect(start, o.sill, width, h));
        const footprint = segment(point(start), point(end), wall.thickness + 4);
        cutters.push(prism(footprint, z + o.sill, z + o.sill + h));
        if (o.type === "open_passage") continue;
        const frame = 40;
        for (const [a, b, bottom, top] of [
          [start, start + frame, o.sill, o.sill + h],
          [end - frame, end, o.sill, o.sill + h],
          [start, end, o.sill + h - frame, o.sill + h],
          ...(o.isWindow ? [[start, end, o.sill, o.sill + frame]] : []),
        ] as number[][])
          add(
            f,
            o.id,
            "opening-frame",
            "MAT_Metal_Railing",
            segment(point(a!), point(b!), wall.thickness),
            z + bottom!,
            z + top!,
            [],
            true,
          );
        add(
          f,
          o.id,
          o.isWindow ? "glazing" : "door-leaf",
          o.isWindow ? "MAT_Glass_Aperture" : "MAT_Door",
          segment(
            point(start + frame),
            point(end - frame),
            o.isWindow ? 8 : 35,
          ),
          z + o.sill + (o.isWindow ? frame : 0),
          z + o.sill + h - frame,
          [],
          true,
        );
        if (
          o.isWindow &&
          (exterior || wall.wallUse === "SHAFT") &&
          building.metadata?.generationBrief?.includeWindowChajjas !== false
        ) {
          const probeDist = wall.thickness / 2 + 250;
          const probePos = point(centre, probeDist);
          const isBuiltAt = (pt: { x: number; y: number }) =>
            f.rooms.some(
              (r) =>
                architecturalSpaceRole(r) !== "OPEN_TO_SKY_VOID" &&
                !r.tags?.includes("recess:perimeter") &&
                pointInPolygon(pt, r.boundary),
            );
          const posIsInside = pointInPolygon(probePos, f.boundary) && isBuiltAt(probePos);
          const normal = (posIsInside ? -1 : 1) * (wall.thickness / 2 + 300);
          const chajjaBottom = Math.min(
            Math.max(z + o.sill + h, z + 2100),
            z + Math.max(0, wallHeight - 75),
          );
          add(
            f,
            o.id,
            "chajja",
            "MAT_Concrete_Structural",
            segment(point(start - 150, normal), point(end + 150, normal), 600),
            chajjaBottom,
            chajjaBottom + 75,
            [],
            true,
          );
        }
      }
      // Subtract in wall-local (along, height) plane, then map the triangulated prism into world coordinates.
      const local = prism(
        rect(0, 0, length, wallHeight),
        -wall.thickness / 2,
        wall.thickness / 2,
        cuts,
      );
      local.vertices = local.vertices.map(([along, up, normal]) => {
        const p = point(along!, normal!);
        return [p.x, p.y, z + up!];
      });
      // (along, up, normal) -> world is orientation reversing.
      local.faces = local.faces.map((face) => [...face].reverse());
      const m: SceneMesh = {
        id: wall.id,
        sourceEntityId: wall.id,
        floorId: f.id,
        buildingId: building.id,
        canonicalRevision: building.version,
        kind: "wall",
        material,
        geometry: local,
        provenance: "CANONICAL",
      };
      if (cutters.length)
        m.boolean = {
          base: prism(wallToPolygon(wall), z, z + wallHeight),
          cutters,
        };
      scene.meshes.push(m);
    }
    const unifiedFloor = unifiedFrame?.byFloorId.get(f.id);
    const roofSuperstructureTopZ =
      next === undefined &&
      f.floorUse === 'ROOF' &&
      !f.isUnframedLevel &&
      unifiedFloor &&
      unifiedFloor.columns.length > 0
        ? z + height
        : undefined;
    const frameTopZ = next ?? roofSuperstructureTopZ;
    const colsToProject = unifiedFloor?.columns ?? f.columns;
    for (const col of colsToProject)
      if (frameTopZ !== undefined) {
        const footprint =
          col.shape === "circular"
            ? {
                points: Array.from({ length: 64 }, (_, i) => ({
                  x:
                    col.position.x +
                    (col.width / 2) * Math.cos((i * Math.PI) / 32),
                  y:
                    col.position.y +
                    (col.depth / 2) * Math.sin((i * Math.PI) / 32),
                })),
              }
            : columnFootprint(col);
        add(f, col.id, "S-COLS", "MAT_Concrete_Structural", footprint, z, frameTopZ);
      }
    const builtRooms = f.rooms.filter(
      (r) =>
        !r.tags?.includes("recess:perimeter") &&
        r.architecturalRole !== "OPEN_TO_SKY_VOID" &&
        r.type !== "ots",
    );
    const perimeterRecessVoid = f.rooms.filter((r) =>
      r.tags?.includes("recess:perimeter"),
    );
    const isBeamSupported = (beam: NonNullable<Floor["beams"]>[number]) => {
      const mid = {
        x: (beam.startPoint.x + beam.endPoint.x) / 2,
        y: (beam.startPoint.y + beam.endPoint.y) / 2,
      };
      if (perimeterRecessVoid.some((r) => pointInPolygon(mid, r.boundary))) {
        return false;
      }
      if (!builtRooms.length) return true;
      const len = Math.hypot(
        beam.endPoint.x - beam.startPoint.x,
        beam.endPoint.y - beam.startPoint.y,
      );
      if (len <= 1) return false;
      const nx = -(beam.endPoint.y - beam.startPoint.y) / len;
      const ny = (beam.endPoint.x - beam.startPoint.x) / len;
      const pA = { x: mid.x + nx * 160, y: mid.y + ny * 160 };
      const pB = { x: mid.x - nx * 160, y: mid.y - ny * 160 };
      return builtRooms.some(
        (r) =>
          pointInPolygon(mid, r.boundary) ||
          pointInPolygon(pA, r.boundary) ||
          pointInPolygon(pB, r.boundary),
      );
    };
    const beams = unifiedFloor
      ? [...unifiedFloor.beams]
      : [
          ...new Map(
            [
              ...(building.beams ?? []).filter((b) => b.floorId === f.id),
              ...(f.beams ?? []),
            ].map((b) => [b.id, b]),
          ).values(),
        ].filter(isBeamSupported);
    if (frameTopZ !== undefined)
      for (const beam of beams)
        add(
          f,
          beam.id,
          "S-BEAM",
          "MAT_Concrete_Structural",
          beamFootprint(beam),
          frameTopZ - beam.depthMm,
          frameTopZ,
        );
    for (const stair of stairs) {
      for (const solid of canonicalStairSolids(stair, height, slab).filter(p => next !== undefined || p.top === 0))
        add(f, stair.id, solid.kind, 'MAT_Concrete_Structural', solid.boundary, z + solid.bottom, z + solid.top);
      if (next !== undefined) {
        const midC = polygonCentroid(stair.midLanding);
        const flC = stair.floorLanding
          ? polygonCentroid(stair.floorLanding)
          : polygonCentroid(stair.polygon);
        const f1C = polygonCentroid(stair.flight1);
        const f2C = polygonCentroid(stair.flight2);
        const dx = midC.x - flC.x;
        const dy = midC.y - flC.y;
        const len = Math.hypot(dx, dy);
        if (len > 100) {
          const ux = dx / len;
          const uy = dy / len;
          const f1Box = polygonBoundingBox(stair.flight1);
          const span = Math.abs(ux) > Math.abs(uy) ? f1Box.width : f1Box.height;
          const divC = { x: (f1C.x + f2C.x) / 2, y: (f1C.y + f2C.y) / 2 };
          const halfDiv = Math.max(200, span * 0.48);
          add(
            f,
            stair.id,
            "stair-balustrade",
            "MAT_Concrete_Structural",
            segment(
              { x: divC.x - ux * halfDiv, y: divC.y - uy * halfDiv },
              { x: divC.x + ux * halfDiv, y: divC.y + uy * halfDiv },
              50,
            ),
            z,
            z + 1000,
          );
        }
      }
    }
    for (const solid of mumtyCoverSolids(f)) add(f, solid.sourceId, solid.kind, 'MAT_Concrete_Structural', solid.boundary, z + solid.bottom, z + solid.top);
    if (next !== undefined)
      for (const stair of f.stairs.filter(s => !stairs.some(c => c.id === s.id))) {
        const result = computeStairSolids(stair, height);
        scene.warnings.push(
          ...result.issues.map((issue) => `${stair.id}: ${issue}`),
        );
        for (const solid of result.solids)
          add(
            f,
            stair.id,
            "stair-" + solid.kind,
            "MAT_Concrete_Structural",
            solid.boundary,
            z + solid.bottom,
            z + solid.top,
          );
      }
  }
  appendMepScene(building,scene);

  // Project deduplicated floor-level and building-level furniture onto Z-up mm BuildingScene
  const roomToFloor = new Map<string, string>();
  for (const fl of floors) {
    for (const r of fl.rooms ?? []) roomToFloor.set(r.id, fl.id);
  }
  const seenFurnitureIds = new Set<string>();
  for (let i = 0; i < floors.length; i++) {
    const f = floors[i]!;
    const floorElevMm = elevations[i]!;
    const items = furnitureForFloor(building, f, i, roomToFloor, seenFurnitureIds);
    for (const item of items) {
      const asset = resolveFurnitureAsset(item);
      const rawX = finiteOr(item.xMm, finiteOr(item.positionMm?.x, 0));
      const rawY = finiteOr(item.yMm, finiteOr(item.positionMm?.y, 0));
      const rawW = finitePositiveOr(item.widthMm, finitePositiveOr(item.dimensionsMm?.width, 1000));
      const rawD = finitePositiveOr(item.depthMm, finitePositiveOr(item.dimensionsMm?.depth, 800));
      const rawH = finitePositiveOr(item.heightMm, finitePositiveOr(item.dimensionsMm?.height, 800));
      const rotDeg = finiteOr(item.rotationDeg, 0);
      const scaleFactor = finitePositiveOr(item.scaleFactor, 1);
      const mountType = item.mountType ?? "floor";
      const defaultElevMm = mountType === "ceiling"
        ? Math.max(0, (f.floorHeight ?? 3000) - rawH * scaleFactor)
        : 0;
      const itemElevMm = finiteOr(item.elevationMm, finiteOr(item.positionMm?.z, defaultElevMm));
      const dimsMm = resolveUnrotatedFurnitureDimensionsMm(item, asset.assetId, rawW, rawD, rawH, rotDeg);
      const centerMm = {
        x: rawX + rawW / 2,
        y: rawY + rawD / 2,
        z: floorElevMm + itemElevMm,
      };
      const resolvedMat = resolveFurnitureMaterialSpec(item);
      if (!asset.available) {
        scene.warnings.push(
          `FURNITURE_ASSET_UNAVAILABLE: ${item.id} on floor ${f.id} (requested "${asset.requestedAsset}")`,
        );
      }
      scene.furniture.push({
        id: `furn:${item.id}`,
        sourceEntityId: item.id,
        floorId: f.id,
        roomId: item.roomId ?? "",
        buildingId: building.id,
        canonicalRevision: building.version,
        kind: item.kind ?? item.type,
        type: item.type,
        label: item.label ?? item.kind ?? item.type,
        assetId: asset.assetId,
        requestedAsset: asset.requestedAsset,
        assetAvailable: asset.available,
        mountType,
        centerMm,
        dimensionsMm: dimsMm,
        rawBoundsMm: { x: rawX, y: rawY, width: rawW, depth: rawD, height: rawH },
        floorElevationMm: floorElevMm,
        elevationMm: itemElevMm,
        rotationDeg: rotDeg,
        scaleFactor,
        ...(resolvedMat ? { material: resolvedMat } : {}),
        provenance: asset.available ? "CANONICAL" : "UNAVAILABLE_ASSET_PROXY",
      });
    }
  }

  scene.warnings.push(
    "Architectural projection only; structural adequacy NOT_VERIFIED. Presentation frames, chajjas, finishes and 1000 mm railings are derived defaults requiring professional review.",
  );
  return scene;
}

/** Z-up graph for Three.js consumers. Coordinates remain mm; provenance lives in userData. */
export function createThreeBuildingScene(scene: BuildingScene): Group {
  const group = new Group();
  group.up.set(0, 0, 1);
  group.name = scene.buildingId;
  group.userData = {
    buildingId: scene.buildingId,
    canonicalRevision: scene.canonicalRevision,
    units: scene.units,
  };
  const materials = new Map<string, MeshStandardMaterial>();
  for (const f of scene.floors) {
    const level = new Group();
    level.name = f.id;
    level.userData = { ...f };
    group.add(level);
    for (const node of scene.meshes.filter((n) => n.floorId === f.id)) {
      const geometry = new BufferGeometry();
      geometry.setAttribute(
        "position",
        new Float32BufferAttribute(node.geometry.vertices.flat(), 3),
      );
      geometry.setIndex(node.geometry.faces.flat());
      geometry.computeVertexNormals();
      const mepMaterial=MEP_MATERIALS[node.material as keyof typeof MEP_MATERIALS];
      if(mepMaterial&&!materials.has(node.material))materials.set(node.material,new MeshStandardMaterial({color:mepMaterial.color,roughness:mepMaterial.roughness,metalness:mepMaterial.metalness}));
      if (!materials.has(node.material))
        materials.set(
          node.material,
          node.material === "MAT_Glass_Aperture"
            ? new MeshPhysicalMaterial({
                color: 0xe4f3fa,
                transmission: 1,
                roughness: 0.05,
                ior: 1.52,
                side: DoubleSide,
              })
            : new MeshStandardMaterial({
                color:
                  node.material === "MAT_Concrete_Structural"
                    ? 0x808080
                    : node.material === "MAT_Metal_Railing"
                      ? 0x25282a
                      : node.material === "MAT_Wall_Exterior"
                        ? 0xd8bba3
                        : 0xe8e3da,
                roughness: 0.75,
              }),
        );
      const mesh = new Mesh(geometry, materials.get(node.material));
      mesh.name = node.id;
      const { geometry: _geometry, boolean: _boolean, ...provenance } = node;
      mesh.userData = provenance;
      level.add(mesh);
    }
    for (const item of (scene.furniture ?? []).filter((n) => n.floorId === f.id)) {
      const box = new BoxGeometry(
        item.dimensionsMm.width * item.scaleFactor,
        item.dimensionsMm.depth * item.scaleFactor,
        item.dimensionsMm.height * item.scaleFactor,
      );
      box.translate(0, 0, (item.dimensionsMm.height * item.scaleFactor) / 2);
      const matHex = item.assetAvailable ? (item.material?.hex ?? "#C29B6C") : "#EB4729";
      const matKey = `MAT_Furn_${item.assetAvailable ? (item.material?.finishId ?? matHex) : "Unavailable"}`;
      if (!materials.has(matKey)) {
        materials.set(
          matKey,
          new MeshStandardMaterial({
            color: matHex,
            roughness: item.material?.roughness ?? 0.65,
            metalness: item.material?.metalness ?? 0.05,
          }),
        );
      }
      const mesh = new Mesh(box, materials.get(matKey));
      mesh.name = item.id;
      mesh.position.set(item.centerMm.x, item.centerMm.y, item.centerMm.z);
      mesh.rotation.z = ((180 - item.rotationDeg) * Math.PI) / 180;
      mesh.userData = {
        ...item,
        kind: "furniture",
        furnitureKind: item.kind,
        assetStatus: item.assetAvailable ? "AVAILABLE" : "UNAVAILABLE",
      };
      level.add(mesh);
    }
  }
  return group;
}
