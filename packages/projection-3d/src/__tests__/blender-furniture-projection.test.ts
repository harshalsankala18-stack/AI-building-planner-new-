import { describe, expect, it } from "vitest";
import {
  createBuilding,
  createFurnitureItem,
  createRoom,
  createWall,
  rectToPolygon,
  resolveFurnitureAsset,
  resolveFurnitureMaterialSpec,
  RoomType,
  WallType,
  type Building,
  type CanonicalFurnitureItem,
} from "@ai-floor-planner/core";
import { projectBuildingScene, createThreeBuildingScene } from "../building-scene-projector";
import { generateBlenderScript } from "../blender/blender-script-generator";
import { exportBuildingToGlb } from "../glb-exporter";

function createTwoFloorFurnishedFixture(): {
  building: Building;
  expectedItems: CanonicalFurnitureItem[];
  floor0Id: string;
  floor1Id: string;
} {
  const base = createBuilding({
    projectId: "proj-phase4-furn",
    name: "Two-Floor Furnished Fixture",
    site: { plotWidth: 12000, plotDepth: 12000 },
    floors: [
      {
        buildingId: "",
        level: 0,
        name: "Ground Floor",
        floorHeight: 3000,
        boundary: rectToPolygon(0, 0, 8000, 8000),
      },
      {
        buildingId: "",
        level: 1,
        name: "First Floor",
        floorHeight: 3000,
        boundary: rectToPolygon(0, 0, 8000, 8000),
      },
    ],
  });
  const f0 = base.floors[0]!;
  const f1 = { ...base.floors[1]!, elevationMm: 3000 };
  const r0 = createRoom({
    floorId: f0.id,
    type: RoomType.Living,
    name: "Living Room",
    x: 0,
    y: 0,
    width: 8000,
    height: 8000,
  });
  const r1 = createRoom({
    floorId: f1.id,
    type: RoomType.Bedroom,
    name: "Master Bedroom",
    x: 0,
    y: 0,
    width: 8000,
    height: 8000,
  });

  const chair1 = createFurnitureItem({
    id: "furn_armchair_1",
    floorId: f0.id,
    roomId: r0.id,
    kind: "armchair",
    type: "chair",
    category: "furniture",
    mountType: "floor",
    xMm: 1000,
    yMm: 1200,
    widthMm: 820,
    depthMm: 820,
    heightMm: 780,
    elevationMm: 0,
    rotationDeg: 0,
    furnitureFinish: "cognac_leather",
    color: "#9B5B34",
  });
  const chair2 = createFurnitureItem({
    id: "furn_armchair_2",
    floorId: f0.id,
    roomId: r0.id,
    kind: "armchair",
    type: "chair",
    category: "furniture",
    mountType: "floor",
    xMm: 3200,
    yMm: 1200,
    widthMm: 820,
    depthMm: 820,
    heightMm: 780,
    elevationMm: 0,
    rotationDeg: 45,
    furnitureFinish: "warm_linen",
  });
  // Pre-swapped 90deg AABB matching interior-furnishing-engine (local sofa_3seater 2100x850)
  const sofaRot = createFurnitureItem({
    id: "furn_sofa_rot",
    floorId: f0.id,
    roomId: r0.id,
    kind: "sofa_3seater",
    type: "sofa",
    category: "furniture",
    mountType: "floor",
    xMm: 5400,
    yMm: 2200,
    widthMm: 850,
    depthMm: 2100,
    heightMm: 820,
    elevationMm: 0,
    rotationDeg: 90,
    furnitureFinish: "charcoal_boucle",
  });
  const bedUpper = createFurnitureItem({
    id: "furn_bed_upper",
    floorId: f1.id,
    roomId: r1.id,
    kind: "bed_queen",
    type: "bed",
    category: "furniture",
    mountType: "floor",
    xMm: 2200,
    yMm: 2600,
    widthMm: 1680,
    depthMm: 2050,
    heightMm: 1080,
    elevationMm: 50,
    rotationDeg: 180,
    furnitureFinish: "sage_velvet",
  });
  // Building-only item with no floorId (linked via roomId to floor 1)
  const sideTableUpperOnly = createFurnitureItem({
    id: "furn_side_upper_bldg_only",
    roomId: r1.id,
    kind: "side_table",
    type: "table",
    category: "furniture",
    mountType: "floor",
    xMm: 1500,
    yMm: 2700,
    widthMm: 480,
    depthMm: 470,
    heightMm: 620,
    elevationMm: 0,
    rotationDeg: 0,
    furnitureFinish: "natural_oak",
  });

  const building: Building = {
    ...base,
    version: 3,
    floors: [
      {
        ...f0,
        rooms: [r0],
        walls: [
          createWall({
            floorId: f0.id,
            startPoint: { x: 0, y: 0 },
            endPoint: { x: 8000, y: 0 },
            thickness: 200,
            type: WallType.External,
            roomIds: [r0.id],
          }),
        ],
        furniture: [chair1, chair2, sofaRot],
      },
      {
        ...f1,
        rooms: [r1],
        walls: [
          createWall({
            floorId: f1.id,
            startPoint: { x: 0, y: 0 },
            endPoint: { x: 8000, y: 0 },
            thickness: 200,
            type: WallType.External,
            roomIds: [r1.id],
          }),
        ],
        furniture: [bedUpper],
      },
    ],
    // Mirror floor furniture onto building.furniture (as apartment solver does) plus one building-only item
    furniture: [chair1, chair2, sofaRot, bedUpper, sideTableUpperOnly],
  };

  return {
    building,
    expectedItems: [chair1, chair2, sofaRot, bedUpper, sideTableUpperOnly],
    floor0Id: f0.id,
    floor1Id: f1.id,
  };
}

describe("Phase 4 furniture projection and Blender script generation", () => {
  it("deduplicates floor and building furniture while preserving identity, floor, elevation, unrotated dimensions, rotation, and materials", () => {
    const { building, expectedItems, floor0Id, floor1Id } = createTwoFloorFurnishedFixture();
    const snapshotBefore = JSON.stringify(building);

    const scene = projectBuildingScene(building);

    expect(JSON.stringify(building)).toBe(snapshotBefore);
    expect(scene.canonicalRevision).toBe(3);
    expect(scene.furniture).toHaveLength(expectedItems.length);
    expect(scene.furniture.map((f) => f.sourceEntityId)).toEqual(expectedItems.map((i) => i.id));
    expect(scene.furniture.filter((f) => f.assetId === "armchair")).toHaveLength(2);

    const sofa = scene.furniture.find((f) => f.sourceEntityId === "furn_sofa_rot")!;
    expect(sofa.floorId).toBe(floor0Id);
    expect(sofa.assetId).toBe("sofa_3seater");
    expect(sofa.rotationDeg).toBe(90);
    // Unswapped to canonical local sofa_3seater width/depth around exact plan center
    expect(sofa.dimensionsMm).toEqual({ width: 2100, depth: 850, height: 820 });
    expect(sofa.centerMm).toEqual({ x: 5400 + 850 / 2, y: 2200 + 2100 / 2, z: 0 });
    expect(sofa.material?.finishId).toBe("charcoal_boucle");
    expect(sofa.material?.hex).toBe("#3B4048");

    const bed = scene.furniture.find((f) => f.sourceEntityId === "furn_bed_upper")!;
    expect(bed.floorId).toBe(floor1Id);
    expect(bed.floorElevationMm).toBe(3000);
    expect(bed.elevationMm).toBe(50);
    expect(bed.centerMm).toEqual({ x: 2200 + 1680 / 2, y: 2600 + 2050 / 2, z: 3050 });
    expect(bed.rotationDeg).toBe(180);
    expect(bed.material?.finishId).toBe("sage_velvet");

    const upperBuildingOnly = scene.furniture.find((f) => f.sourceEntityId === "furn_side_upper_bldg_only")!;
    expect(upperBuildingOnly.floorId).toBe(floor1Id);
    expect(upperBuildingOnly.centerMm.z).toBe(3000);

    // Three.js scene includes all 5 furniture meshes under their owning level groups
    const threeRoot = createThreeBuildingScene(scene);
    const f0Group = threeRoot.children.find((c) => c.name === floor0Id)!;
    const f1Group = threeRoot.children.find((c) => c.name === floor1Id)!;
    expect(f0Group.children.filter((c) => c.userData.kind === "furniture")).toHaveLength(3);
    expect(f1Group.children.filter((c) => c.userData.kind === "furniture")).toHaveLength(2);
  });

  it("embeds furniture GLB nodes with mm-to-m Y-up coordinates, rotations, dimensions, materials, and extras in exported GLB", () => {
    const { building, floor0Id, floor1Id } = createTwoFloorFurnishedFixture();
    const glb = exportBuildingToGlb(building);
    const buf = Buffer.from(glb);
    expect(buf.readUInt32LE(0)).toBe(0x46546c67);
    const gltf = JSON.parse(buf.subarray(20, 20 + buf.readUInt32LE(12)).toString("utf8"));

    const furnNodes = gltf.nodes.filter((n: { extras?: { kind?: string } }) => n.extras?.kind === "furniture");
    expect(furnNodes).toHaveLength(5);

    const sofaNode = furnNodes.find((n: { extras: { sourceEntityId: string } }) => n.extras.sourceEntityId === "furn_sofa_rot");
    expect(sofaNode.extras.floorId).toBe(floor0Id);
    expect(sofaNode.extras.canonicalRevision).toBe(3);
    expect(sofaNode.extras.assetId).toBe("sofa_3seater");
    expect(sofaNode.translation).toEqual([5.825, 0, -3.25]);
    const rotRad = (-90 * Math.PI) / 180;
    expect(sofaNode.rotation[1]).toBeCloseTo(Math.sin(rotRad / 2), 6);
    expect(sofaNode.rotation[3]).toBeCloseTo(Math.cos(rotRad / 2), 6);

    const bedNode = furnNodes.find((n: { extras: { sourceEntityId: string } }) => n.extras.sourceEntityId === "furn_bed_upper");
    expect(bedNode.extras.floorId).toBe(floor1Id);
    expect(bedNode.translation[1]).toBeCloseTo(3.05, 6);
    const bedMesh = gltf.meshes[bedNode.mesh];
    const posAcc = gltf.accessors[bedMesh.primitives[0].attributes.POSITION];
    expect(posAcc.max[0] - posAcc.min[0]).toBeCloseTo(1.68, 4);
    expect(posAcc.max[1] - posAcc.min[1]).toBeCloseTo(1.08, 4);
    expect(posAcc.max[2] - posAcc.min[2]).toBeCloseTo(2.05, 4);
    const bedMat = gltf.materials[bedMesh.primitives[0].material];
    expect(bedMat.name).toBe("MAT_Furn_sage_velvet");
  });

  it("marks unavailable furniture assets explicitly in warnings, projection, GLB, and Blender script", () => {
    expect(resolveFurnitureAsset({ kind: "grand_piano", type: "table" })).toEqual({
      assetId: null,
      requestedAsset: "grand_piano",
      available: false,
      matchedVia: "unavailable",
    });
    expect(resolveFurnitureMaterialSpec({ furnitureFinish: "cognac_leather" })?.hex).toBe("#9B5B34");

    const { building } = createTwoFloorFurnishedFixture();
    const missingItem = createFurnitureItem({
      id: "furn_missing_piano",
      floorId: building.floors[0]!.id,
      roomId: building.floors[0]!.rooms[0]!.id,
      kind: "grand_piano",
      type: "table",
      xMm: 1000,
      yMm: 4500,
      widthMm: 1500,
      depthMm: 1600,
      heightMm: 1000,
      rotationDeg: 0,
    });
    const withMissing: Building = {
      ...building,
      floors: [
        { ...building.floors[0]!, furniture: [...(building.floors[0]!.furniture ?? []), missingItem] },
        building.floors[1]!,
      ],
    };

    const scene = projectBuildingScene(withMissing);
    const projectedMissing = scene.furniture.find((f) => f.sourceEntityId === "furn_missing_piano")!;
    expect(projectedMissing.assetAvailable).toBe(false);
    expect(projectedMissing.assetId).toBeNull();
    expect(projectedMissing.requestedAsset).toBe("grand_piano");
    expect(projectedMissing.provenance).toBe("UNAVAILABLE_ASSET_PROXY");
    expect(scene.warnings.some((w) => w.includes("FURNITURE_ASSET_UNAVAILABLE") && w.includes("furn_missing_piano") && w.includes("grand_piano"))).toBe(true);

    const script = generateBlenderScript(scene, "C:/tmp/out", { furnitureAssetDir: "C:/assets/furniture" });
    expect(script).toContain("import_scene.gltf");
    expect(script).toContain("MAT_Furniture_Unavailable");
    expect(script).toContain("unavailable_furniture_assets");
    expect(script).toContain("furn_missing_piano");

    const glb = exportBuildingToGlb(withMissing);
    const buf = Buffer.from(glb);
    const gltf = JSON.parse(buf.subarray(20, 20 + buf.readUInt32LE(12)).toString("utf8"));
    const node = gltf.nodes.find((n: { extras?: { sourceEntityId?: string } }) => n.extras?.sourceEntityId === "furn_missing_piano");
    expect(node.extras.assetStatus).toBe("UNAVAILABLE");
    expect(node.extras.requestedAsset).toBe("grand_piano");
    expect(node.extras.provenance).toBe("UNAVAILABLE_ASSET_PROXY");
  });
});
