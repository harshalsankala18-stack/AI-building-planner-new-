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
  rectToPolygon,
  RoomType,
  WallType,
  type Building,
} from "@ai-floor-planner/core";
import { projectBuildingScene } from "@ai-floor-planner/projection-3d";
import { handleExportRoute } from "../api/export-routes.js";
import { BlenderRunner, resolveBlenderExecutable } from "../blender/blender-runner.js";
import {
  BlenderExportService,
  verifyBlenderArtifact,
} from "../services/blender-export-service.js";

function createTwoFloorFurnishedBuilding(): Building {
  const base = createBuilding({
    projectId: "proj-backend-furn-prev",
    name: "Furnished Preview Building",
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

  return {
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
}

function makeMinimalGlb(): Buffer {
  const j = Buffer.from(
    JSON.stringify({
      asset: { version: "2.0" },
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0, extras: { sourceEntityId: "w", floorId: "f", canonicalRevision: 1 } }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    }),
  );
  const pad = (4 - (j.length % 4)) % 4;
  const jsonChunk = Buffer.concat([j, Buffer.alloc(pad, 0x20)]);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + jsonChunk.length, 8);
  const c0 = Buffer.alloc(8);
  c0.writeUInt32LE(jsonChunk.length, 0);
  c0.writeUInt32LE(0x4e4f534a, 4);
  return Buffer.concat([header, c0, jsonChunk]);
}

let blenderExecutable: string | undefined;
try {
  blenderExecutable = resolveBlenderExecutable();
} catch {
  // Skipped explicitly when Blender executable is not present
}

describe("Work Package 3: Optional Blender furnished floor previews", () => {
  it("reports SKIPPED_UNFURNISHED on empty floors and PARTIAL with verified models when an optional preview fails", async () => {
    const fullBuilding = createTwoFloorFurnishedBuilding();
    // Make First Floor unfurnished; keep Ground Floor furnished (simulating preview render error on Floor 0)
    const partialBuilding: Building = {
      ...fullBuilding,
      floors: [
        fullBuilding.floors[0]!,
        { ...fullBuilding.floors[1]!, furniture: [] },
      ],
      furniture: [...(fullBuilding.floors[0]!.furniture ?? [])],
    };
    const scene = projectBuildingScene(partialBuilding);
    const outRoot = fs.mkdtempSync(path.join(os.tmpdir(), "argon-prev-partial-"));
    try {
      const runner = new BlenderRunner(process.execPath);
      vi.spyOn(runner, "run").mockImplementation(async (scriptPath: string) => {
        const jobDir = path.dirname(scriptPath);
        const minimalGlb = makeMinimalGlb();
        fs.writeFileSync(path.join(jobDir, "building_full_assembly.blend"), Buffer.from("BLENDER17_TEST_PAYLOAD_000000000000"));
        fs.writeFileSync(path.join(jobDir, "building_full_assembly.glb"), minimalGlb);
        for (const fl of scene.floors) {
          fs.writeFileSync(path.join(jobDir, fl.fileName), minimalGlb);
        }
        const receipt = {
          buildingId: partialBuilding.id,
          canonicalRevision: partialBuilding.version,
          blenderVersion: "5.2.5 LTS",
          objectCount: scene.meshes.length,
          furnitureCount: scene.furniture.length,
          furnitureItems: scene.furniture.map((item) => ({
            id: item.id,
            sourceEntityId: item.sourceEntityId,
            floorId: item.floorId,
          })),
          previewResults: [
            {
              floorId: partialBuilding.floors[0]!.id,
              floorName: partialBuilding.floors[0]!.name,
              furnitureCount: 3,
              status: "FAILED",
              reason: "Simulated optional Cycles failure",
            },
            {
              floorId: partialBuilding.floors[1]!.id,
              floorName: partialBuilding.floors[1]!.name,
              furnitureCount: 0,
              status: "SKIPPED_UNFURNISHED",
              reason: "Floor has no furniture items to render.",
            },
          ],
        };
        fs.writeFileSync(path.join(jobDir, "blender-receipt.json"), JSON.stringify(receipt));
        return {
          executable: process.execPath,
          stdout: `ARGON_BLENDER_COMPLETE ${JSON.stringify(receipt)}\n`,
          stderr: "",
          exitCode: 0 as const,
        };
      });

      const service = new BlenderExportService(outRoot, runner, process.execPath);
      const manifest = await service.exportBuilding(partialBuilding, { renderPreviews: true });
      expect(manifest.overallStatus).toBe("PARTIAL");
      expect(manifest.files.every((f) => f.verification?.isValid)).toBe(true);
      expect(manifest.previews).toHaveLength(2);
      expect(manifest.previews![0]).toMatchObject({
        floorId: partialBuilding.floors[0]!.id,
        floorLevel: 0,
        status: "FAILED",
        reason: "Simulated optional Cycles failure",
      });
      expect(manifest.previews![1]).toMatchObject({
        floorId: partialBuilding.floors[1]!.id,
        floorLevel: 1,
        status: "SKIPPED_UNFURNISHED",
      });
    } finally {
      fs.rmSync(outRoot, { recursive: true, force: true });
    }
  });

  it.skipIf(!blenderExecutable)(
    "renders two framed furnished floor PNG previews via POST /api/v1/export/blender-package while preserving model verification",
    async () => {
      const building = createTwoFloorFurnishedBuilding();
      const beforeHash = canonicalBuildingHash(building);
      const outRoot = fs.mkdtempSync(path.join(os.tmpdir(), "argon-native-prev-out-"));
      const service = new BlenderExportService(
        outRoot,
        new BlenderRunner(blenderExecutable, 300_000),
        blenderExecutable,
      );
      const server = createServer((req, res) => {
        void handleExportRoute(
          req,
          res,
          new URL(req.url!, "http://127.0.0.1"),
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
          { blenderService: service },
        );
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const port = (server.address() as { port: number }).port;
      const base = `http://127.0.0.1:${port}`;
      try {
        const res = await fetch(`${base}/api/v1/export/blender-package`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            building,
            options: { expectedRevision: building.version, renderPreviews: true },
          }),
        });
        expect(res.status).toBe(200);
        const manifest = (await res.json()) as Awaited<ReturnType<BlenderExportService["exportBuilding"]>>;
        expect(manifest.overallStatus).toBe("SUCCESS");
        expect(manifest.revision).toBe(building.version);
        expect(manifest.revisionHash).toBe(beforeHash);
        expect(manifest.files).toHaveLength(4);
        expect(manifest.previews).toHaveLength(2);

        for (const f of manifest.files) {
          const dl = await fetch(base + f.downloadUrl);
          expect(dl.status).toBe(200);
          const buf = Buffer.from(await dl.arrayBuffer());
          expect(createHash("sha256").update(buf).digest("hex")).toBe(f.sha256);
          verifyBlenderArtifact(buf, f.fileType);
        }

        for (const prev of manifest.previews!) {
          expect(prev.status).toBe("READY");
          expect(prev.downloadUrl).toBeTruthy();
          const dl = await fetch(base + prev.downloadUrl!);
          expect(dl.status).toBe(200);
          expect(dl.headers.get("content-type")).toBe("image/png");
          const png = Buffer.from(await dl.arrayBuffer());
          expect(png.subarray(0, 8)).toEqual(
            Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
          );
          expect(createHash("sha256").update(png).digest("hex")).toBe(prev.sha256);
        }
      } finally {
        await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
        fs.rmSync(outRoot, { recursive: true, force: true });
      }
    },
    360_000,
  );
});
