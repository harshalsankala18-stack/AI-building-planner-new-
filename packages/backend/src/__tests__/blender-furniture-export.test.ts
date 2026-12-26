import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { describe, expect, it, vi } from "vitest";
import {
  canonicalBuildingHash,
  createBuilding,
  createFurnitureItem,
  createRoom,
  createWall,
  KNOWN_FURNITURE_GLB_KINDS,
  rectToPolygon,
  RoomType,
  WallType,
  type Building,
  type CanonicalFurnitureItem,
} from "@ai-floor-planner/core";
import { handleExportRoute } from "../api/export-routes.js";
import { BlenderRunner, resolveBlenderExecutable } from "../blender/blender-runner.js";
import {
  BlenderExportService,
  resolveFurnitureAssetsDirectory,
  resolveSceneFurnitureAssetMap,
  verifyBlenderArtifact,
} from "../services/blender-export-service.js";
import { projectBuildingScene } from "@ai-floor-planner/projection-3d";

function createTwoFloorFurnishedBuilding(): {
  building: Building;
  items: CanonicalFurnitureItem[];
} {
  const base = createBuilding({
    projectId: "proj-backend-furn-e2e",
    name: "Furnished Two Floor Building",
    site: { plotWidth: 14000, plotDepth: 14000 },
    floors: [
      {
        buildingId: "",
        level: 0,
        name: "Ground Floor",
        floorHeight: 3000,
        boundary: rectToPolygon(0, 0, 9000, 9000),
      },
      {
        buildingId: "",
        level: 1,
        name: "First Floor",
        floorHeight: 3000,
        boundary: rectToPolygon(0, 0, 9000, 9000),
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
    width: 9000,
    height: 9000,
  });
  const r1 = createRoom({
    floorId: f1.id,
    type: RoomType.Bedroom,
    name: "Upper Bedroom",
    x: 0,
    y: 0,
    width: 9000,
    height: 9000,
  });

  const chair1 = createFurnitureItem({
    id: "furn_chair_1",
    floorId: f0.id,
    roomId: r0.id,
    kind: "armchair",
    type: "chair",
    xMm: 1000,
    yMm: 1200,
    widthMm: 820,
    depthMm: 820,
    heightMm: 780,
    elevationMm: 0,
    rotationDeg: 0,
    furnitureFinish: "cognac_leather",
  });
  const chair2 = createFurnitureItem({
    id: "furn_chair_2",
    floorId: f0.id,
    roomId: r0.id,
    kind: "armchair",
    type: "chair",
    xMm: 3000,
    yMm: 1200,
    widthMm: 820,
    depthMm: 820,
    heightMm: 780,
    elevationMm: 0,
    rotationDeg: 45,
    furnitureFinish: "warm_linen",
  });
  const sofa = createFurnitureItem({
    id: "furn_sofa_rot",
    floorId: f0.id,
    roomId: r0.id,
    kind: "sofa_3seater",
    type: "sofa",
    xMm: 5200,
    yMm: 2200,
    widthMm: 850,
    depthMm: 2100,
    heightMm: 820,
    elevationMm: 0,
    rotationDeg: 90,
    furnitureFinish: "charcoal_boucle",
  });
  const bed = createFurnitureItem({
    id: "furn_bed_upper",
    floorId: f1.id,
    roomId: r1.id,
    kind: "bed_queen",
    type: "bed",
    xMm: 2400,
    yMm: 2600,
    widthMm: 1680,
    depthMm: 2050,
    heightMm: 1080,
    elevationMm: 50,
    rotationDeg: 180,
    furnitureFinish: "sage_velvet",
  });

  const building: Building = {
    ...base,
    version: 4,
    floors: [
      {
        ...f0,
        rooms: [r0],
        walls: [
          createWall({
            floorId: f0.id,
            startPoint: { x: 0, y: 0 },
            endPoint: { x: 9000, y: 0 },
            thickness: 200,
            type: WallType.External,
            roomIds: [r0.id],
          }),
        ],
        furniture: [chair1, chair2, sofa],
      },
      {
        ...f1,
        rooms: [r1],
        walls: [
          createWall({
            floorId: f1.id,
            startPoint: { x: 0, y: 0 },
            endPoint: { x: 9000, y: 0 },
            thickness: 200,
            type: WallType.External,
            roomIds: [r1.id],
          }),
        ],
        furniture: [bed],
      },
    ],
    furniture: [chair1, chair2, sofa, bed],
  };

  return { building, items: [chair1, chair2, sofa, bed] };
}

let blenderExecutable: string | undefined;
try {
  blenderExecutable = resolveBlenderExecutable();
} catch {
  // Handled by explicit it.skipIf(!blenderExecutable) below
}

describe("Phase 4 backend Blender furniture integration", () => {
  it("resolves all 27 catalog furniture GLBs in both development checkout and packaged dist-server bundle", () => {
    const devDir = resolveFurnitureAssetsDirectory();
    expect(devDir).not.toBeNull();
    for (const kind of KNOWN_FURNITURE_GLB_KINDS) {
      expect(fs.existsSync(path.join(devDir!, `${kind}.glb`))).toBe(true);
    }

    const distAssetsDir = path.resolve(
      __dirname,
      "../../dist-server/assets/furniture",
    );
    expect(fs.existsSync(distAssetsDir)).toBe(true);
    for (const kind of KNOWN_FURNITURE_GLB_KINDS) {
      expect(fs.existsSync(path.join(distAssetsDir, `${kind}.glb`))).toBe(true);
    }
  });

  it("flags unavailable GLB assets in manifest warnings while preserving canonical building and revision", async () => {
    const { building } = createTwoFloorFurnishedBuilding();
    const beforeHash = canonicalBuildingHash(building);
    const scene = projectBuildingScene(building);

    // Explicit missing directory triggers identifiable FURNITURE_ASSET_UNAVAILABLE warnings
    const emptyAssetDir = fs.mkdtempSync(path.join(os.tmpdir(), "argon-empty-furn-"));
    const outRoot = fs.mkdtempSync(path.join(os.tmpdir(), "argon-furn-svc-"));
    try {
      const { missingWarnings } = resolveSceneFurnitureAssetMap(scene, emptyAssetDir);
      expect(missingWarnings.length).toBeGreaterThanOrEqual(3);
      expect(missingWarnings.some((w) => w.includes("FURNITURE_ASSET_UNAVAILABLE") && w.includes("armchair.glb"))).toBe(true);

      const runner = new BlenderRunner(process.execPath);
      vi.spyOn(runner, "run").mockImplementation(async (scriptPath: string) => {
        const script = fs.readFileSync(scriptPath, "utf8");
        expect(script).toContain("FURNITURE_ASSET_DIR");
        expect(script).toContain("furn_chair_1");
        expect(script).toContain("furn_sofa_rot");
        expect(script).toContain("furn_bed_upper");

        const jobDir = path.dirname(scriptPath);
        const minimalGlb = Buffer.from(
          (() => {
            const j = Buffer.from(
              JSON.stringify({
                asset: { version: "2.0" },
                scenes: [{ nodes: [0] }],
                nodes: [{ name: "root", mesh: 0 }],
                meshes: [{ name: "m", primitives: [] }],
              }),
            );
            const padded = Buffer.concat([j, Buffer.alloc((4 - (j.length % 4)) % 4, 0x20)]);
            const header = Buffer.alloc(20);
            header.writeUInt32LE(0x46546c67, 0);
            header.writeUInt32LE(2, 4);
            header.writeUInt32LE(20 + padded.length, 8);
            header.writeUInt32LE(padded.length, 12);
            header.writeUInt32LE(0x4e4f534a, 16);
            return Buffer.concat([header, padded]);
          })(),
        );
        fs.writeFileSync(path.join(jobDir, "building_full_assembly.blend"), Buffer.concat([Buffer.from("BLENDER17"), Buffer.alloc(32)]));
        fs.writeFileSync(path.join(jobDir, "building_full_assembly.glb"), minimalGlb);
        for (const fl of scene.floors) {
          fs.writeFileSync(path.join(jobDir, fl.fileName), minimalGlb);
        }
        fs.writeFileSync(
          path.join(jobDir, "blender-receipt.json"),
          JSON.stringify({
            buildingId: building.id,
            canonicalRevision: building.version,
            objectCount: scene.meshes.length,
            furnitureCount: scene.furniture.length,
            furnitureItems: scene.furniture.map((f) => ({
              id: f.id,
              sourceEntityId: f.sourceEntityId,
              floorId: f.floorId,
              assetId: f.assetId,
              requestedAsset: f.requestedAsset,
            })),
            unavailableFurnitureAssets: [
              {
                sourceEntityId: "furn_chair_1",
                floorId: building.floors[0]!.id,
                requestedAsset: "armchair",
                assetId: "armchair",
                reason: "GLB_FILE_NOT_FOUND",
              },
            ],
          }),
        );
        return { executable: process.execPath, stdout: "ARGON_BLENDER_COMPLETE {}", stderr: "", exitCode: 0 };
      });

      const service = new BlenderExportService(outRoot, runner, process.execPath, emptyAssetDir);
      const manifest = await service.exportBuilding(building, { expectedRevision: building.version });
      expect(manifest.revision).toBe(4);
      expect(manifest.revisionHash).toBe(beforeHash);
      expect(manifest.warnings.some((w) => w.includes("FURNITURE_ASSET_UNAVAILABLE") && w.includes("furn_chair_1"))).toBe(true);
      expect(canonicalBuildingHash(building)).toBe(beforeHash);
    } finally {
      fs.rmSync(emptyAssetDir, { recursive: true, force: true });
      fs.rmSync(outRoot, { recursive: true, force: true });
    }
  });

  it("rejects furnished jobs when receipt omits furnitureCount and publishes no manifest", async () => {
    const { building } = createTwoFloorFurnishedBuilding();
    const scene = projectBuildingScene(building);
    const outRoot = fs.mkdtempSync(path.join(os.tmpdir(), "argon-furn-missing-cnt-"));
    try {
      const runner = new BlenderRunner(process.execPath);
      vi.spyOn(runner, "run").mockImplementation(async (scriptPath: string) => {
        const jobDir = path.dirname(scriptPath);
        const minimalGlb = Buffer.from(
          (() => {
            const j = Buffer.from(
              JSON.stringify({
                asset: { version: "2.0" },
                scenes: [{ nodes: [0] }],
                nodes: [{ name: "root", mesh: 0 }],
                meshes: [{ name: "m", primitives: [] }],
              }),
            );
            const padded = Buffer.concat([j, Buffer.alloc((4 - (j.length % 4)) % 4, 0x20)]);
            const header = Buffer.alloc(20);
            header.writeUInt32LE(0x46546c67, 0);
            header.writeUInt32LE(2, 4);
            header.writeUInt32LE(20 + padded.length, 8);
            header.writeUInt32LE(padded.length, 12);
            header.writeUInt32LE(0x4e4f534a, 16);
            return Buffer.concat([header, padded]);
          })(),
        );
        fs.writeFileSync(path.join(jobDir, "building_full_assembly.blend"), Buffer.concat([Buffer.from("BLENDER17"), Buffer.alloc(32)]));
        fs.writeFileSync(path.join(jobDir, "building_full_assembly.glb"), minimalGlb);
        for (const fl of scene.floors) fs.writeFileSync(path.join(jobDir, fl.fileName), minimalGlb);
        fs.writeFileSync(
          path.join(jobDir, "blender-receipt.json"),
          JSON.stringify({
            buildingId: building.id,
            canonicalRevision: building.version,
            objectCount: scene.meshes.length,
            // Intentionally omit furnitureCount & furnitureItems
          }),
        );
        return { executable: process.execPath, stdout: "ARGON_BLENDER_COMPLETE {}", stderr: "", exitCode: 0 };
      });

      const service = new BlenderExportService(outRoot, runner, process.execPath);
      await expect(service.exportBuilding(building, { expectedRevision: building.version })).rejects.toMatchObject({
        code: "BLENDER_RENDER_ERROR",
      });
      expect(fs.readdirSync(outRoot)).toEqual([]);
    } finally {
      fs.rmSync(outRoot, { recursive: true, force: true });
    }
  });

  it("rejects furnished jobs when furnitureCount matches but receipt IDs have one duplicate and one missing ID", async () => {
    const { building } = createTwoFloorFurnishedBuilding();
    const scene = projectBuildingScene(building);
    const outRoot = fs.mkdtempSync(path.join(os.tmpdir(), "argon-furn-dup-id-"));
    try {
      const runner = new BlenderRunner(process.execPath);
      vi.spyOn(runner, "run").mockImplementation(async (scriptPath: string) => {
        const jobDir = path.dirname(scriptPath);
        const minimalGlb = Buffer.from(
          (() => {
            const j = Buffer.from(
              JSON.stringify({
                asset: { version: "2.0" },
                scenes: [{ nodes: [0] }],
                nodes: [{ name: "root", mesh: 0 }],
                meshes: [{ name: "m", primitives: [] }],
              }),
            );
            const padded = Buffer.concat([j, Buffer.alloc((4 - (j.length % 4)) % 4, 0x20)]);
            const header = Buffer.alloc(20);
            header.writeUInt32LE(0x46546c67, 0);
            header.writeUInt32LE(2, 4);
            header.writeUInt32LE(20 + padded.length, 8);
            header.writeUInt32LE(padded.length, 12);
            header.writeUInt32LE(0x4e4f534a, 16);
            return Buffer.concat([header, padded]);
          })(),
        );
        fs.writeFileSync(path.join(jobDir, "building_full_assembly.blend"), Buffer.concat([Buffer.from("BLENDER17"), Buffer.alloc(32)]));
        fs.writeFileSync(path.join(jobDir, "building_full_assembly.glb"), minimalGlb);
        for (const fl of scene.floors) fs.writeFileSync(path.join(jobDir, fl.fileName), minimalGlb);
        // Same count (4), but furn_chair_1 duplicated twice and furn_chair_2 omitted
        const corruptedItems = [
          scene.furniture[0]!,
          scene.furniture[0]!,
          scene.furniture[2]!,
          scene.furniture[3]!,
        ].map((f) => ({ id: f.id, sourceEntityId: f.sourceEntityId, floorId: f.floorId }));
        fs.writeFileSync(
          path.join(jobDir, "blender-receipt.json"),
          JSON.stringify({
            buildingId: building.id,
            canonicalRevision: building.version,
            objectCount: scene.meshes.length,
            furnitureCount: scene.furniture.length,
            furnitureItems: corruptedItems,
          }),
        );
        return { executable: process.execPath, stdout: "ARGON_BLENDER_COMPLETE {}", stderr: "", exitCode: 0 };
      });

      const service = new BlenderExportService(outRoot, runner, process.execPath);
      await expect(service.exportBuilding(building, { expectedRevision: building.version })).rejects.toMatchObject({
        code: "BLENDER_RENDER_ERROR",
      });
      expect(fs.readdirSync(outRoot)).toEqual([]);
    } finally {
      fs.rmSync(outRoot, { recursive: true, force: true });
    }
  });

  it("preserves valid exports for buildings with no furniture", async () => {
    const base = createBuilding({
      projectId: "proj-unfurnished-ok",
      name: "Unfurnished Valid Building",
      site: { plotWidth: 10000, plotDepth: 10000 },
      floors: [
        { buildingId: "", level: 0, name: "Ground", floorHeight: 3000, boundary: rectToPolygon(0, 0, 6000, 6000) },
      ],
    });
    const scene = projectBuildingScene(base);
    expect(scene.furniture).toHaveLength(0);
    const outRoot = fs.mkdtempSync(path.join(os.tmpdir(), "argon-unfurnished-ok-"));
    try {
      const runner = new BlenderRunner(process.execPath);
      vi.spyOn(runner, "run").mockImplementation(async (scriptPath: string) => {
        const jobDir = path.dirname(scriptPath);
        const minimalGlb = Buffer.from(
          (() => {
            const j = Buffer.from(
              JSON.stringify({
                asset: { version: "2.0" },
                scenes: [{ nodes: [0] }],
                nodes: [{ name: "root", mesh: 0 }],
                meshes: [{ name: "m", primitives: [] }],
              }),
            );
            const padded = Buffer.concat([j, Buffer.alloc((4 - (j.length % 4)) % 4, 0x20)]);
            const header = Buffer.alloc(20);
            header.writeUInt32LE(0x46546c67, 0);
            header.writeUInt32LE(2, 4);
            header.writeUInt32LE(20 + padded.length, 8);
            header.writeUInt32LE(padded.length, 12);
            header.writeUInt32LE(0x4e4f534a, 16);
            return Buffer.concat([header, padded]);
          })(),
        );
        fs.writeFileSync(path.join(jobDir, "building_full_assembly.blend"), Buffer.concat([Buffer.from("BLENDER17"), Buffer.alloc(32)]));
        fs.writeFileSync(path.join(jobDir, "building_full_assembly.glb"), minimalGlb);
        for (const fl of scene.floors) fs.writeFileSync(path.join(jobDir, fl.fileName), minimalGlb);
        fs.writeFileSync(
          path.join(jobDir, "blender-receipt.json"),
          JSON.stringify({
            buildingId: base.id,
            canonicalRevision: base.version,
            objectCount: scene.meshes.length,
          }),
        );
        return { executable: process.execPath, stdout: "ARGON_BLENDER_COMPLETE {}", stderr: "", exitCode: 0 };
      });

      const service = new BlenderExportService(outRoot, runner, process.execPath);
      const manifest = await service.exportBuilding(base, { expectedRevision: base.version });
      expect(manifest.overallStatus).toBe("SUCCESS");
      expect(manifest.files.length).toBeGreaterThanOrEqual(3);
    } finally {
      fs.rmSync(outRoot, { recursive: true, force: true });
    }
  });

  it("preserves two-floor furniture in /api/v1/export/glb and /api/v1/export/blender-script HTTP routes", async () => {
    const { building } = createTwoFloorFurnishedBuilding();
    const server = createServer((req, res) => {
      void handleExportRoute(
        req,
        res,
        new URL(req.url!, "http://localhost"),
        async (request) => {
          const chunks: Buffer[] = [];
          for await (const c of request) chunks.push(Buffer.from(c));
          return Buffer.concat(chunks).toString();
        },
        (response, status, body) => {
          response.writeHead(status, { "Content-Type": "application/json" });
          response.end(JSON.stringify(body));
        },
        {},
      );
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;
    try {
      const glbRes = await fetch(`${base}/api/v1/export/glb`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ building }),
      });
      expect(glbRes.status).toBe(200);
      const glbBuf = Buffer.from(await glbRes.arrayBuffer());
      verifyBlenderArtifact(glbBuf, "GLTF");
      const gltf = JSON.parse(glbBuf.subarray(20, 20 + glbBuf.readUInt32LE(12)).toString("utf8"));
      const furnNodes = gltf.nodes.filter((n: { extras?: { kind?: string } }) => n.extras?.kind === "furniture");
      expect(furnNodes).toHaveLength(4);
      expect(furnNodes.filter((n: { extras: { assetId: string } }) => n.extras.assetId === "armchair")).toHaveLength(2);

      const scriptRes = await fetch(`${base}/api/v1/export/blender-script`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ building }),
      });
      expect(scriptRes.status).toBe(200);
      const scriptText = await scriptRes.text();
      expect(scriptText).toContain("import_scene.gltf");
      expect(scriptText).toContain("furn_bed_upper");

      if (!blenderExecutable) {
        const pkgRes = await fetch(`${base}/api/v1/export/blender-package`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ building }),
        });
        expect(pkgRes.status).toBe(503);
        const errBody = (await pkgRes.json()) as { error: { code: string } };
        expect(errBody.error.code).toBe("BLENDER_NOT_FOUND");
      }
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((e) => (e ? reject(e) : resolve())),
      );
    }
  });

  it.skipIf(!blenderExecutable)(
    "BLENDER_BINARY_NOT_FOUND when unavailable; otherwise exports native .blend, whole/per-floor GLBs with PBR furniture and camera render via /api/v1/export/blender-package",
    async () => {
      const { building, items } = createTwoFloorFurnishedBuilding();
      const canonicalHashBefore = canonicalBuildingHash(building);
      const expectedRev = building.version;
      const f0Id = building.floors[0]!.id;
      const f1Id = building.floors[1]!.id;

      const disposableOutRoot = fs.mkdtempSync(path.join(os.tmpdir(), "argon-phase4-native-out-"));
      const disposableDownloadDir = fs.mkdtempSync(path.join(os.tmpdir(), "argon-phase4-downloads-"));
      const disposableService = new BlenderExportService(disposableOutRoot, new BlenderRunner(blenderExecutable, 300_000), blenderExecutable);

      const server = createServer((req, res) => {
        void handleExportRoute(
          req,
          res,
          new URL(req.url!, "http://localhost"),
          async (request) => {
            const chunks: Buffer[] = [];
            for await (const c of request) chunks.push(Buffer.from(c));
            return Buffer.concat(chunks).toString();
          },
          (response, status, body) => {
            response.writeHead(status, { "Content-Type": "application/json" });
            response.end(JSON.stringify(body));
          },
          {},
          { blenderService: disposableService },
        );
      });

      const inspectNativeGlb = (glbBytes: Buffer) => {
        const jsonLen = glbBytes.readUInt32LE(12);
        const gltf = JSON.parse(glbBytes.subarray(20, 20 + jsonLen).toString("utf8"));
        const binStart = 20 + jsonLen + 8;
        const binBuf = glbBytes.subarray(binStart);
        const parentNode = gltf.nodes.find((n: { name?: string }) => n.name === "Canonical Building (mm)");
        const parentScale: [number, number, number] = parentNode?.scale ?? [1, 1, 1];

        const applyQuat = (v: [number, number, number], q: [number, number, number, number]): [number, number, number] => {
          const [vx, vy, vz] = v;
          const [qx, qy, qz, qw] = q;
          const ix = qw * vx + qy * vz - qz * vy;
          const iy = qw * vy + qz * vx - qx * vz;
          const iz = qw * vz + qx * vy - qy * vx;
          const iw = -qx * vx - qy * vy - qz * vz;
          return [
            ix * qw + iw * -qx + iy * -qz - iz * -qy,
            iy * qw + iw * -qy + iz * -qx - ix * -qz,
            iz * qw + iw * -qz + ix * -qy - iy * -qx,
          ];
        };

        const furnNodes = (gltf.nodes as Array<Record<string, unknown>>).filter(
          (n) => (n.extras as { kind?: string } | undefined)?.kind === "furniture",
        );

        return furnNodes.map((node) => {
          const extras = node.extras as Record<string, unknown>;
          const mesh = gltf.meshes[node.mesh as number] as {
            primitives: Array<{ attributes: { POSITION: number }; material?: number }>;
          };
          const t = (node.translation as [number, number, number] | undefined) ?? [0, 0, 0];
          const q = (node.rotation as [number, number, number, number] | undefined) ?? [0, 0, 0, 1];
          const s = (node.scale as [number, number, number] | undefined) ?? [1, 1, 1];

          let vertexCount = 0;
          const worldVertsCanonMm: Array<[number, number, number]> = [];
          const matSpecs: Array<{ name: string; baseColorFactor?: number[]; roughnessFactor?: number }> = [];

          for (const prim of mesh.primitives) {
            if (typeof prim.material === "number") {
              const mat = gltf.materials[prim.material];
              matSpecs.push({
                name: mat.name,
                baseColorFactor: mat.pbrMetallicRoughness?.baseColorFactor,
                roughnessFactor: mat.pbrMetallicRoughness?.roughnessFactor,
              });
            }
            const acc = gltf.accessors[prim.attributes.POSITION];
            const bv = gltf.bufferViews[acc.bufferView];
            const byteOffset = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
            const stride = bv.byteStride ?? 12;
            vertexCount += acc.count as number;
            for (let i = 0; i < acc.count; i++) {
              const pOff = byteOffset + i * stride;
              const lx = binBuf.readFloatLE(pOff) * s[0];
              const ly = binBuf.readFloatLE(pOff + 4) * s[1];
              const lz = binBuf.readFloatLE(pOff + 8) * s[2];
              const rx = applyQuat([lx, ly, lz], q);
              const wxM = (rx[0] + t[0]) * parentScale[0];
              const wyM = (rx[1] + t[1]) * parentScale[1];
              const wzM = (rx[2] + t[2]) * parentScale[2];
              // Y-up meters -> Canonical Z-up mm
              worldVertsCanonMm.push([wxM * 1000, -wzM * 1000, wyM * 1000]);
            }
          }

          const minX = Math.min(...worldVertsCanonMm.map((v) => v[0]));
          const maxX = Math.max(...worldVertsCanonMm.map((v) => v[0]));
          const minY = Math.min(...worldVertsCanonMm.map((v) => v[1]));
          const maxY = Math.max(...worldVertsCanonMm.map((v) => v[1]));
          const minZ = Math.min(...worldVertsCanonMm.map((v) => v[2]));
          const maxZ = Math.max(...worldVertsCanonMm.map((v) => v[2]));

          // Asymmetric backrest direction check (upper 35% height centroid relative to geometric bbox center)
          const hSpan = maxZ - minZ;
          const upperVerts = worldVertsCanonMm.filter((v) => v[2] >= minZ + hSpan * 0.65);
          const bboxCenterX = (minX + maxX) / 2;
          const upperMeanX = upperVerts.reduce((acc, v) => acc + v[0], 0) / upperVerts.length;

          return {
            sourceEntityId: extras.sourceEntityId as string,
            floorId: extras.floorId as string,
            assetId: extras.assetId as string,
            canonicalRevision: extras.canonicalRevision as number,
            primitiveCount: mesh.primitives.length,
            vertexCount,
            materials: matSpecs,
            centerMm: [bboxCenterX, (minY + maxY) / 2, (minZ + maxZ) / 2],
            baseElevationMm: minZ,
            dimensionsMm: [maxX - minX, maxY - minY, maxZ - minZ],
            backrestOffsetXMm: upperMeanX - bboxCenterX,
          };
        });
      };

      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const port = (server.address() as { port: number }).port;
      const base = `http://127.0.0.1:${port}`;
      try {
        const pkgRes = await fetch(`${base}/api/v1/export/blender-package`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ building, options: { expectedRevision: expectedRev } }),
        });
        expect(pkgRes.status).toBe(200);
        const manifest = (await pkgRes.json()) as {
          jobId: string;
          revision: number;
          revisionHash: string;
          files: Array<{ fileName: string; fileType: "BLEND" | "GLTF"; downloadUrl: string; sha256: string; metadata?: { floorId?: string } }>;
          execution: { furnitureCount: number; blenderVersion: string };
        };
        expect(manifest.revision).toBe(expectedRev);
        expect(manifest.revisionHash).toBe(canonicalHashBefore);
        expect(manifest.execution.furnitureCount).toBe(items.length);
        expect(canonicalBuildingHash(building)).toBe(canonicalHashBefore);

        const downloaded = new Map<string, Buffer>();
        for (const desc of manifest.files) {
          const dlRes = await fetch(base + desc.downloadUrl);
          expect(dlRes.status).toBe(200);
          const bytes = Buffer.from(await dlRes.arrayBuffer());
          expect(createHash("sha256").update(bytes).digest("hex")).toBe(desc.sha256);
          verifyBlenderArtifact(bytes, desc.fileType);
          fs.writeFileSync(path.join(disposableDownloadDir, desc.fileName), bytes);
          downloaded.set(desc.fileName, bytes);
        }

        const fullInspection = inspectNativeGlb(downloaded.get("building_full_assembly.glb")!);
        const f0Inspection = inspectNativeGlb(downloaded.get("floor_0_residential.glb")!);
        const f1Inspection = inspectNativeGlb(downloaded.get("floor_1_residential.glb")!);

        expect(fullInspection).toHaveLength(4);
        expect(fullInspection.filter((i) => i.assetId === "armchair")).toHaveLength(2);
        expect(f0Inspection).toHaveLength(3);
        expect(f0Inspection.filter((i) => i.assetId === "armchair")).toHaveLength(2);
        expect(f0Inspection.some((i) => i.sourceEntityId === "furn_bed_upper")).toBe(false);
        expect(f1Inspection).toHaveLength(1);
        expect(f1Inspection[0]!.sourceEntityId).toBe("furn_bed_upper");

        for (const entry of fullInspection) {
          // Real multi-primitive GLB meshes (cannot be passed by an 8-vert / 1-primitive proxy box)
          expect(entry.vertexCount).toBeGreaterThan(24);
          expect(entry.primitiveCount).toBeGreaterThanOrEqual(2);
          expect(entry.canonicalRevision).toBe(expectedRev);
        }

        const glbSofa = fullInspection.find((i) => i.sourceEntityId === "furn_sofa_rot")!;
        expect(glbSofa.centerMm[0]).toBeCloseTo(5625, 0);
        expect(glbSofa.centerMm[1]).toBeCloseTo(3250, 0);
        expect(glbSofa.baseElevationMm).toBeCloseTo(0, 0);
        expect(glbSofa.dimensionsMm[0]).toBeCloseTo(850, 0);
        expect(glbSofa.dimensionsMm[1]).toBeCloseTo(2100, 0);
        expect(glbSofa.dimensionsMm[2]).toBeCloseTo(820, 0);
        // Rotated 90deg facing +X -> backrest upper geometry shifts negative X relative to sofa center
        expect(glbSofa.backrestOffsetXMm).toBeLessThan(-100);

        const glbBed = f1Inspection[0]!;
        expect(glbBed.floorId).toBe(f1Id);
        expect(glbBed.centerMm[0]).toBeCloseTo(3240, 0);
        expect(glbBed.centerMm[1]).toBeCloseTo(3625, 0);
        expect(glbBed.baseElevationMm).toBeCloseTo(3050, 0);

        // Fresh headless Blender process reopening downloaded .blend & rendering furnished camera PNG
        const blendPath = path.join(disposableDownloadDir, "building_full_assembly.blend");
        const pngPath = path.join(disposableDownloadDir, "furnished-camera-view.png");
        const reportPath = path.join(disposableDownloadDir, "reopen-inspection.json");
        const inspectPyPath = path.join(disposableDownloadDir, "inspect-reopen.py");
        fs.writeFileSync(
          inspectPyPath,
          `
import bpy, json
from mathutils import Vector

bpy.ops.wm.open_mainfile(filepath=${JSON.stringify(blendPath)})
results = []
for obj in bpy.data.objects:
    if obj.get('kind') != 'furniture':
        continue
    verts = [obj.matrix_world @ v.co for v in obj.data.vertices]
    xs, ys, zs = [v.x for v in verts], [v.y for v in verts], [v.z for v in verts]
    min_x, max_x = min(xs), max(xs)
    min_y, max_y = min(ys), max(ys)
    min_z, max_z = min(zs), max(zs)
    upper = [v for v in verts if v.z >= min_z + (max_z - min_z) * 0.65]
    bbox_cx = (min_x + max_x) / 2
    up_mx = sum(v.x for v in upper) / len(upper)
    col_names = [c.name for c in obj.users_collection]
    mats = []
    for m in obj.data.materials:
        if m is None:
            continue
        p = m.node_tree.nodes.get('Principled BSDF') if m.use_nodes else None
        col = tuple(p.inputs['Base Color'].default_value)[:3] if p else None
        mats.append({'name': m.name, 'baseColor': list(col) if col else None})
    results.append({
        'sourceEntityId': obj.get('sourceEntityId'),
        'floorId': obj.get('floorId'),
        'assetId': obj.get('assetId'),
        'collections': col_names,
        'vertexCount': len(obj.data.vertices),
        'materialCount': len(mats),
        'materials': mats,
        'centerMm': [bbox_cx, (min_y + max_y) / 2, (min_z + max_z) / 2],
        'baseElevationMm': min_z,
        'dimensionsMm': [max_x - min_x, max_y - min_y, max_z - min_z],
        'backrestOffsetXMm': up_mx - bbox_cx,
    })

# Render Floor 0 living room items cleanly (chairs + rotated sofa)
for obj in bpy.data.objects:
    if obj.get('floorId') == ${JSON.stringify(f1Id)}:
        obj.hide_render = True
cam_data = bpy.data.cameras.new('FurnishedVerifyCam')
cam_data.lens = 28
cam_data.clip_end = 50000
cam = bpy.data.objects.new('FurnishedVerifyCam', cam_data)
bpy.context.scene.collection.objects.link(cam)
target = Vector((3600, 2200, 500))
cam.location = Vector((1200, 5200, 2400))
cam.rotation_euler = (target - cam.location).to_track_quat('-Z', 'Y').to_euler()
bpy.context.scene.camera = cam
bpy.context.scene.render.resolution_x = 800
bpy.context.scene.render.resolution_y = 600
if bpy.context.scene.render.engine == 'CYCLES':
    bpy.context.scene.cycles.samples = 16
bpy.context.scene.render.filepath = ${JSON.stringify(pngPath)}
bpy.ops.render.render(write_still=True)

# Unhide Floor 1 and render upper-floor view showing bed grounded at 3050 mm
for obj in bpy.data.objects:
    if obj.get('floorId') == ${JSON.stringify(f1Id)}:
        obj.hide_render = False
upper_cam_target = Vector((3240, 3625, 3450))
cam.location = Vector((1100, 6600, 5200))
cam.rotation_euler = (upper_cam_target - cam.location).to_track_quat('-Z', 'Y').to_euler()
bpy.context.scene.render.filepath = ${JSON.stringify(path.join(disposableDownloadDir, "furnished-upper-floor-view.png"))}
bpy.ops.render.render(write_still=True)

with open(${JSON.stringify(reportPath)}, 'w', encoding='utf-8') as f:
    json.dump({'blenderVersion': bpy.app.version_string, 'items': results}, f, indent=2)
print('ARGON_BLENDER_COMPLETE ' + json.dumps({'reopenedCount': len(results)}), flush=True)
`,
          "utf8",
        );

        await new BlenderRunner(blenderExecutable, 300_000).run(inspectPyPath);
        const pngBytes = fs.readFileSync(pngPath);
        expect(pngBytes.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
        const upperPngPath = path.join(disposableDownloadDir, "furnished-upper-floor-view.png");
        expect(fs.readFileSync(upperPngPath).subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

        // Retain review copies outside disposable temp dirs while preserving temp cleanup in finally
        const reviewCopyDir = path.resolve(
          process.env.BLENDER_REVIEW_COPY_DIR ??
            path.resolve(__dirname, "../../../../output/blender-export/artifacts/phase4-review"),
        );
        fs.mkdirSync(reviewCopyDir, { recursive: true });
        fs.copyFileSync(pngPath, path.join(reviewCopyDir, "furnished-camera-view.png"));
        fs.copyFileSync(upperPngPath, path.join(reviewCopyDir, "furnished-upper-floor-view.png"));
        fs.copyFileSync(reportPath, path.join(reviewCopyDir, "reopen-inspection.json"));

        const reopen = JSON.parse(fs.readFileSync(reportPath, "utf8")) as {
          blenderVersion: string;
          items: Array<{
            sourceEntityId: string;
            floorId: string;
            assetId: string;
            vertexCount: number;
            materialCount: number;
            centerMm: number[];
            baseElevationMm: number;
            dimensionsMm: number[];
            backrestOffsetXMm: number;
          }>;
        };
        expect(reopen.items).toHaveLength(4);
        const blendSofa = reopen.items.find((i) => i.sourceEntityId === "furn_sofa_rot")!;
        expect(blendSofa.vertexCount).toBeGreaterThan(24);
        expect(blendSofa.materialCount).toBeGreaterThanOrEqual(2);
        expect(blendSofa.backrestOffsetXMm).toBeLessThan(-100);
        const blendBed = reopen.items.find((i) => i.sourceEntityId === "furn_bed_upper")!;
        expect(blendBed.floorId).toBe(f1Id);
        expect(blendBed.baseElevationMm).toBeCloseTo(3050, 0);
      } finally {
        await new Promise<void>((resolve, reject) =>
          server.close((e) => (e ? reject(e) : resolve())),
        );
        fs.rmSync(disposableOutRoot, { recursive: true, force: true });
        fs.rmSync(disposableDownloadDir, { recursive: true, force: true });
      }
    },
    360_000,
  );
});
