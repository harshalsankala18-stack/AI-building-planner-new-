import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, randomUUID } from "node:crypto";
import {
  validateBuildingSchema,
  canonicalBuildingHash,
  type Building,
  type BlenderFileDescriptor,
  type BlenderExportManifest,
  type BlenderPreviewDescriptor,
} from "@ai-floor-planner/core";
import {
  projectBuildingScene,
  generateBlenderScript,
  type BuildingScene,
  type SceneFurnitureItem,
} from "@ai-floor-planner/projection-3d";
import {
  BlenderRunner,
  resolveBlenderExecutable,
} from "../blender/blender-runner.js";
import { ExportError } from "./export-selection.js";

export type {BlenderFileDescriptor,BlenderExportManifest} from '@ai-floor-planner/core';

export function resolveFurnitureAssetsDirectory(explicitDir?: string): string | null {
  if (explicitDir !== undefined) {
    const resolved = path.resolve(explicitDir);
    return fs.existsSync(resolved) ? resolved : resolved;
  }
  const envDir = process.env.FURNITURE_ASSETS_DIR?.trim();
  if (envDir) {
    return path.resolve(envDir);
  }
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(moduleDir, "assets/furniture"),
    path.resolve(moduleDir, "../assets/furniture"),
    path.resolve(moduleDir, "../../assets/furniture"),
    path.resolve(moduleDir, "../../../pascal-studio/public/assets/furniture"),
    path.resolve(moduleDir, "../../../frontend/dist/pascal-studio/assets/furniture"),
    path.resolve(process.cwd(), "assets/furniture"),
    path.resolve(process.cwd(), "dist-server/assets/furniture"),
    path.resolve(process.cwd(), "packages/backend/dist-server/assets/furniture"),
    path.resolve(process.cwd(), "packages/pascal-studio/public/assets/furniture"),
    path.resolve(process.cwd(), "../pascal-studio/public/assets/furniture"),
    path.resolve(process.cwd(), "../../packages/pascal-studio/public/assets/furniture"),
    path.resolve(process.cwd(), "packages/frontend/dist/pascal-studio/assets/furniture"),
    path.resolve(process.cwd(), "../../packages/frontend/dist/pascal-studio/assets/furniture"),
  ];
  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) continue;
    try {
      const entries = fs.readdirSync(candidate);
      if (entries.some((name) => name.toLowerCase().endsWith(".glb"))) {
        return candidate;
      }
    } catch {
      // Ignore unreadable candidate
    }
  }
  return null;
}

export function resolveSceneFurnitureAssetMap(
  scene: BuildingScene,
  assetDir: string | null,
): { assets: Record<string, string>; missingWarnings: string[] } {
  const assets: Record<string, string> = {};
  const missingWarnings: string[] = [];
  for (const item of scene.furniture ?? []) {
    if (!item.assetId) continue;
    if (assets[item.assetId]) continue;
    const candidate = assetDir ? path.join(assetDir, `${item.assetId}.glb`) : "";
    if (candidate && fs.existsSync(candidate)) {
      assets[item.assetId] = candidate;
    } else {
      missingWarnings.push(
        `FURNITURE_ASSET_UNAVAILABLE: ${item.sourceEntityId} on floor ${item.floorId} (missing "${item.assetId}.glb"${assetDir ? ` in ${assetDir}` : ""})`,
      );
    }
  }
  return { assets, missingWarnings };
}

/** Verify Blender receipt furniture count and reconcile exact sourceEntityId/floorId set against canonical scene. */
export function verifyBlenderFurnitureReceipt(
  receipt: Record<string, unknown>,
  expectedFurniture: readonly SceneFurnitureItem[],
): void {
  if (expectedFurniture.length === 0) {
    if (
      (receipt.furnitureCount !== undefined && receipt.furnitureCount !== 0) ||
      (receipt.furnitureItems !== undefined &&
        (!Array.isArray(receipt.furnitureItems) || receipt.furnitureItems.length !== 0))
    ) {
      throw new ExportError(
        "BLENDER_RENDER_ERROR",
        "Blender furniture receipt does not match unfurnished canonical building",
      );
    }
    return;
  }

  if (
    typeof receipt.furnitureCount !== "number" ||
    !Number.isInteger(receipt.furnitureCount) ||
    receipt.furnitureCount !== expectedFurniture.length
  ) {
    throw new ExportError(
      "BLENDER_RENDER_ERROR",
      `Blender receipt furnitureCount (${String(receipt.furnitureCount)}) does not match canonical snapshot (${expectedFurniture.length})`,
    );
  }

  if (!Array.isArray(receipt.furnitureItems) || receipt.furnitureItems.length !== expectedFurniture.length) {
    throw new ExportError(
      "BLENDER_RENDER_ERROR",
      "Blender receipt furnitureItems missing or count does not match canonical snapshot",
    );
  }

  const expectedFloorById = new Map<string, string>(
    expectedFurniture.map((f) => [f.sourceEntityId, f.floorId]),
  );
  const seenIds = new Set<string>();
  for (const entry of receipt.furnitureItems as Array<Record<string, unknown>>) {
    const sourceId = typeof entry?.sourceEntityId === "string" ? entry.sourceEntityId : "";
    const expectedFloor = sourceId ? expectedFloorById.get(sourceId) : undefined;
    if (!sourceId || !expectedFloor) {
      throw new ExportError(
        "BLENDER_RENDER_ERROR",
        `Blender receipt contains unexpected or missing furniture sourceEntityId "${sourceId}"`,
      );
    }
    if (seenIds.has(sourceId)) {
      throw new ExportError(
        "BLENDER_RENDER_ERROR",
        `Blender receipt contains duplicate furniture sourceEntityId "${sourceId}"`,
      );
    }
    if (typeof entry.floorId === "string" && entry.floorId !== expectedFloor) {
      throw new ExportError(
        "BLENDER_RENDER_ERROR",
        `Blender receipt floor mismatch for furniture "${sourceId}": got "${entry.floorId}", expected "${expectedFloor}"`,
      );
    }
    seenIds.add(sourceId);
  }

  if (seenIds.size !== expectedFloorById.size) {
    throw new ExportError(
      "BLENDER_RENDER_ERROR",
      "Blender receipt is missing canonical furniture item IDs",
    );
  }
}
export function verifyBlenderArtifact(
  bytes: Buffer,
  format: "BLEND" | "GLTF",
): void {
  if (format === "BLEND") {
    // Blender 5 uses the extended BLENDER17 header; older files use BLENDER-vNNN.
    if (bytes.length < 32 || bytes.subarray(0, 7).toString() !== "BLENDER")
      throw new ExportError(
        "BLENDER_RENDER_ERROR",
        "Invalid native BLEND header",
      );
  } else {
    if (
      bytes.length < 20 ||
      bytes.readUInt32LE(0) !== 0x46546c67 ||
      bytes.readUInt32LE(4) !== 2 ||
      bytes.readUInt32LE(8) !== bytes.length ||
      bytes.readUInt32LE(16) !== 0x4e4f534a
    )
      throw new ExportError("BLENDER_RENDER_ERROR", "Invalid GLB header");
    const json = JSON.parse(
      bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString(),
    );
    if (
      json.asset?.version !== "2.0" ||
      !json.meshes?.length ||
      !json.nodes?.length
    )
      throw new ExportError(
        "BLENDER_RENDER_ERROR",
        "GLB contains no building meshes",
      );
  }
}
export class BlenderExportService {
  readonly outputRoot: string;
  constructor(
    outputRoot = path.resolve(process.cwd(), "output/blender-export/artifacts"),
    private readonly runner?: BlenderRunner,
    private readonly executable?: string,
    private readonly furnitureAssetDir?: string,
  ) {
    this.outputRoot = path.resolve(outputRoot);
  }
  async exportBuilding(
    building: Building,
    options: {
      expectedRevision?: number;
      furnitureAssetDir?: string;
      renderPreviewPath?: string;
      renderPreviews?: boolean;
    } = {},
    onOutput?: (chunk: string) => void,
  ): Promise<BlenderExportManifest> {
    const errors = validateBuildingSchema(building);
    if (errors.length)
      throw new ExportError(
        "INVALID_BUILDING",
        errors
          .map((e) => e.path + ": " + e.message)
          .join("; ")
          .slice(0, 2000),
        400,
      );
    if (
      options.expectedRevision !== undefined &&
      options.expectedRevision !== building.version
    )
      throw new ExportError(
        "STALE_REVISION",
        "Requested revision does not match canonical building",
        409,
      );
    resolveBlenderExecutable(this.executable);
    // Snapshot before awaiting child execution: caller edits cannot alter job provenance.
    const snapshot = JSON.parse(JSON.stringify(building)) as Building;
    const revisionHash = canonicalBuildingHash(snapshot);
    let scene;
    try {
      scene = projectBuildingScene(snapshot);
    } catch (e) {
      throw new ExportError(
        "INVALID_GEOMETRY",
        e instanceof Error ? e.message : String(e),
        422,
      );
    }
    const resolvedAssetDir = resolveFurnitureAssetsDirectory(
      options.furnitureAssetDir ?? this.furnitureAssetDir,
    );
    const { assets: furnitureAssets, missingWarnings } = resolveSceneFurnitureAssetMap(
      scene,
      resolvedAssetDir,
    );
    const combinedWarnings = [...new Set([...scene.warnings, ...missingWarnings])];
    fs.mkdirSync(this.outputRoot, { recursive: true });
    const jobId = randomUUID(),
      pending = path.join(this.outputRoot, jobId);
    fs.mkdirSync(pending);
    try {
      const script = path.join(pending, "generate-building.py");
      fs.writeFileSync(
        script,
        generateBlenderScript(scene, pending, {
          furnitureAssetDir: resolvedAssetDir ?? "",
          furnitureAssets,
          renderPreviewPath: options.renderPreviewPath,
          renderPreviews: options.renderPreviews,
        }),
        "utf8",
      );
      const execution = await (
        this.runner ?? new BlenderRunner(this.executable)
      ).run(script, onOutput);
      fs.writeFileSync(
        path.join(pending, "blender.stdout.log"),
        execution.stdout,
      );
      fs.writeFileSync(
        path.join(pending, "blender.stderr.log"),
        execution.stderr,
      );
      const receipt = JSON.parse(
        fs.readFileSync(path.join(pending, "blender-receipt.json"), "utf8"),
      );
      if (
        receipt.buildingId !== snapshot.id ||
        receipt.canonicalRevision !== snapshot.version ||
        receipt.objectCount !== scene.meshes.length
      )
        throw new ExportError(
          "BLENDER_RENDER_ERROR",
          "Blender receipt does not match requested building/revision",
        );
      verifyBlenderFurnitureReceipt(receipt, scene.furniture ?? []);
      const names = [
        "building_full_assembly.blend",
        "building_full_assembly.glb",
        ...scene.floors.map((f) => f.fileName),
      ];
      const files: BlenderFileDescriptor[] = names.map((fileName) => {
        const data = fs.readFileSync(path.join(pending, fileName)),
          fileType = fileName.endsWith(".blend") ? "BLEND" : "GLTF";
        verifyBlenderArtifact(data, fileType);
        const floor = scene.floors.find((f) => f.fileName === fileName);
        const snapshotFloor = floor
          ? snapshot.floors.find((sf) => sf.id === floor.id)
          : undefined;
        return {
          fileId: randomUUID(),
          fileName,
          fileType,
          discipline: "ARCHITECTURAL",
          title: floor?.name ?? "Complete building assembly",
          mimeType:
            fileType === "BLEND"
              ? "application/x-blender"
              : "model/gltf-binary",
          sizeBytes: data.length,
          sha256: createHash("sha256").update(data).digest("hex"),
          buildingId: snapshot.id,
          revision: snapshot.version,
          revisionHash,
          scope: floor ? "current_floor" : "complete_project",
          metadata: {
            floorId: floor?.id,
            ...(snapshotFloor !== undefined ? { floorLevel: snapshotFloor.level } : {}),
            units: fileType === "BLEND" ? "mm" : "m",
          },
          verification: {
            isValid: true,
            errors: [],
            checks: {
              magic: true,
              actualBlenderExecution: true,
              structuralAdequacy: "NOT_VERIFIED",
            },
          },
          downloadUrl: `/api/v1/export/blender/download/${jobId}/${fileName}`,
        };
      });
      const previews: BlenderPreviewDescriptor[] | undefined = options.renderPreviews
        ? scene.floors.map((floor, floorIdx) => {
            const snapshotFloor = snapshot.floors.find((sf) => sf.id === floor.id);
            const floorLevel = snapshotFloor?.level ?? floorIdx;
            const furnitureCount = (scene.furniture ?? []).filter(
              (item) => item.floorId === floor.id,
            ).length;
            const rawPreview = Array.isArray(receipt.previewResults)
              ? (
                  receipt.previewResults as Array<{
                    floorId?: string;
                    status?: string;
                    fileName?: string;
                    reason?: string;
                  }>
                ).find((entry) => entry.floorId === floor.id)
              : undefined;
            if (furnitureCount === 0) {
              return {
                previewId: randomUUID(),
                floorId: floor.id,
                floorName: floor.name,
                floorLevel,
                elevationMm: floor.elevationMm,
                scope: "floor_furnished",
                status: "SKIPPED_UNFURNISHED",
                reason:
                  rawPreview?.reason ??
                  "Floor has no furniture items to render.",
                buildingId: snapshot.id,
                revision: snapshot.version,
                revisionHash,
                furnitureCount: 0,
              };
            }
            const safeFileName =
              rawPreview?.fileName && path.basename(rawPreview.fileName) === rawPreview.fileName
                ? rawPreview.fileName
                : undefined;
            const absPreview = safeFileName ? path.join(pending, safeFileName) : "";
            if (rawPreview?.status === "READY" && safeFileName && fs.existsSync(absPreview)) {
              const pngBytes = fs.readFileSync(absPreview);
              const validPng =
                pngBytes.length >= 64 &&
                pngBytes
                  .subarray(0, 8)
                  .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
              if (validPng) {
                return {
                  previewId: randomUUID(),
                  floorId: floor.id,
                  floorName: floor.name,
                  floorLevel,
                  elevationMm: floor.elevationMm,
                  scope: "floor_furnished",
                  status: "READY",
                  fileName: safeFileName,
                  mimeType: "image/png",
                  sizeBytes: pngBytes.length,
                  sha256: createHash("sha256").update(pngBytes).digest("hex"),
                  buildingId: snapshot.id,
                  revision: snapshot.version,
                  revisionHash,
                  furnitureCount,
                  downloadUrl: `/api/v1/export/blender/download/${jobId}/${safeFileName}`,
                };
              }
            }
            return {
              previewId: randomUUID(),
              floorId: floor.id,
              floorName: floor.name,
              floorLevel,
              elevationMm: floor.elevationMm,
              scope: "floor_furnished",
              status: "FAILED",
              reason:
                rawPreview?.reason ??
                "Preview render failed or produced an invalid PNG artifact.",
              buildingId: snapshot.id,
              revision: snapshot.version,
              revisionHash,
              furnitureCount,
            };
          })
        : undefined;
      const hasFailedPreview = Boolean(previews?.some((p) => p.status === "FAILED"));
      const manifest: BlenderExportManifest = {
        buildingId: snapshot.id,
        projectId: snapshot.projectId,
        revision: snapshot.version,
        revisionHash,
        generatedAt: new Date().toISOString(),
        overallStatus: hasFailedPreview ? "PARTIAL" : "SUCCESS",
        jobId,
        files,
        ...(previews ? { previews } : {}),
        units: "mm",
        glbUnits: "m",
        warnings: [
          ...new Set([
            ...combinedWarnings,
            ...(Array.isArray(receipt.unavailableFurnitureAssets)
              ? (receipt.unavailableFurnitureAssets as Array<{
                  sourceEntityId?: string;
                  floorId?: string;
                  requestedAsset?: string;
                  reason?: string;
                }>).map(
                  (u) =>
                    `FURNITURE_ASSET_UNAVAILABLE: ${u.sourceEntityId ?? "unknown"} on floor ${u.floorId ?? "unknown"} (requested "${u.requestedAsset ?? "unknown"}": ${u.reason ?? "UNAVAILABLE"})`,
                )
              : []),
          ]),
        ],
        disclaimer:
          "Automated checks provide engineering design assistance and require verification by a licensed Architect/Engineer before municipal submission.",
        execution: {
          ...receipt,
          executable: execution.executable,
          exitCode: execution.exitCode,
        },
      };
      fs.writeFileSync(
        path.join(pending, "manifest.json.tmp"),
        JSON.stringify(manifest, null, 2),
      );
      fs.renameSync(
        path.join(pending, "manifest.json.tmp"),
        path.join(pending, "manifest.json"),
      );
      return manifest;
    } catch (e) {
      // Only this freshly created, validated child is eligible for recursive cleanup.
      if (
        path.dirname(pending) === this.outputRoot &&
        path.basename(pending) === jobId
      )
        fs.rmSync(pending, {
          recursive: true,
          force: true,
          maxRetries: 3,
          retryDelay: 200,
        });
      if (e instanceof ExportError) throw e;
      throw new ExportError(
        "BLENDER_RENDER_ERROR",
        e instanceof Error ? e.message : String(e),
      );
    }
  }
  read(
    jobId: string,
    fileName: string,
  ): { data: Buffer; descriptor: BlenderFileDescriptor | BlenderPreviewDescriptor } {
    if (!/^[0-9a-f-]{36}$/.test(jobId) || path.basename(fileName) !== fileName)
      throw new ExportError(
        "ARTIFACT_NOT_FOUND",
        "Unknown Blender artifact",
        404,
      );
    const manifestPath = path.join(this.outputRoot, jobId, "manifest.json");
    if (!fs.existsSync(manifestPath))
      throw new ExportError("ARTIFACT_NOT_FOUND", "Unknown Blender job", 404);
    const manifest = JSON.parse(
      fs.readFileSync(manifestPath, "utf8"),
    ) as BlenderExportManifest;
    const descriptor =
      manifest.files.find((f) => f.fileName === fileName) ??
      manifest.previews?.find(
        (p) => p.status === "READY" && p.fileName === fileName,
      );
    if (!descriptor || !descriptor.fileName || !descriptor.mimeType)
      throw new ExportError(
        "ARTIFACT_NOT_FOUND",
        "Unknown Blender artifact",
        404,
      );
    const data = fs.readFileSync(path.join(this.outputRoot, jobId, fileName));
    if (
      data.length !== descriptor.sizeBytes ||
      createHash("sha256").update(data).digest("hex") !== descriptor.sha256
    )
      throw new ExportError(
        "ARTIFACT_INTEGRITY_ERROR",
        "Stored Blender artifact changed",
        409,
      );
    return { data, descriptor };
  }
}
