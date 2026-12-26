import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils";
import type { Building } from "../types/building";

/** A deferred exact plan can be drawn before a frame is selected. An
 * explicit later frame takes precedence over the generation-time tag. */
export function hasDeferredApartmentFrame(building: Building): boolean {
  return building.metadata?.tags?.includes('STRUCTURAL_DESIGN_DEFERRED') === true &&
    building.metadata?.areaAssessment?.outcome === 'EXACT' &&
    !building.beams?.length &&
    building.floors.every(f => !f.columns?.length && !f.beams?.length);
}

/** Stable bytes for revision fingerprints across browser and backend runtimes. */
export function canonicalRevisionJson(building: Building): string {
  const sorted = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(sorted)
      : value && typeof value === "object"
        ? Object.fromEntries(
            Object.entries(value)
              .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
              .map(([key, item]) => [key, sorted(item)]),
          )
        : value;
  return JSON.stringify(sorted(building));
}

export function canonicalBuildingHash(building: Building): string {
  return stableValueHash(building);
}

/**
 * Deterministic hash of architectural/structural geometry only, ignoring volatile
 * revision timestamps, version counters, edit provenance, and compliance/project status fields.
 */
export function canonicalGeometryHash(building: Building): string {
  const metadata = (building.metadata ?? {}) as unknown as Record<string, unknown>;
  const strippedMetadata = Object.fromEntries(
    Object.entries(metadata)
      .filter(
        ([key]) =>
          key !== 'lastEditedBy' &&
          key !== 'last3dSyncAt' &&
          key !== 'complianceReport' &&
          key !== 'revisionHistory' &&
          key !== 'projectStatus' &&
          key !== 'sceneSettings' &&
          key !== 'generationBrief' &&
          key !== 'scoreProvenance' &&
          key !== 'validationReport' &&
          key !== 'udcprReport' &&
          key !== 'regulatoryStatus' &&
          key !== 'structuralAssessment' &&
          key !== 'structuralReport' &&
          key !== 'qualityScore' &&
          key !== 'projectId',
      )
      .map(([key, value]) => {
        if (key === 'areaAssessment' && value && typeof value === 'object' && !Array.isArray(value)) {
          // Only strip the volatile revision counter incremented on save; retain
          // all measured rows, statuses, parking, and reconciliation fields so
          // any substantive area change invalidates cached assessments.
          const { revision: _areaRev, ...areaRest } = value as Record<string, unknown>;
          return [key, areaRest];
        }
        if (key === 'generationProvenance' && value && typeof value === 'object' && !Array.isArray(value)) {
          // Strip only the volatile wall-clock timestamp; retain outcome/provider/model/fallbackReason/note.
          const { recordedAt: _recordedAt, ...provRest } = value as Record<string, unknown>;
          return [key, provRest];
        }
        if (key === 'spaceStrategy' && value && typeof value === 'object' && !Array.isArray(value)) {
          // Strip only volatile measured runtime timings; retain strategy decisions, families, and budgets.
          const { latencyMs: _lat, aiLatencyMs: _aiLat, timings: _timings, ...strategyRest } = value as Record<string, unknown>;
          return [key, strategyRest];
        }
        return [key, value];
      }),
  );
  const {
    version: _version,
    projectId: _projectId,
    updatedAt: _updatedAt,
    createdAt: _createdAt,
    qualityScore: _qualityScore,
    ...rest
  } = building as Building & Record<string, unknown>;
  return stableValueHash({
    ...rest,
    metadata: strippedMetadata,
  });
}

export function stableValueHash(value: unknown): string {
  return bytesToHex(
    sha256(utf8ToBytes(canonicalRevisionJson(value as Building))),
  );
}
