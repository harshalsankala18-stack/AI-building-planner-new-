// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addRoom,
  canonicalBuildingHash,
  createBuilding,
  RoomType,
  type BlenderExportManifest,
  type Building,
} from '@ai-floor-planner/core';
import type { EditorContextValue } from '../stores/editor-store';
import { ExportCenterWorkspace } from '../components/argon/ExportCenterWorkspace';
import { resetBlenderExportStoreForTests } from '../services/blender-export-store';

vi.mock('../services/export-client', () => ({
  requestVerifiedExport: vi.fn(),
  downloadVerifiedExport: vi.fn(),
  fetchVerifiedBytes: vi.fn(),
}));

async function flushUi(ms = 10): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, ms));
    await Promise.resolve();
  });
}

describe('Work Package 2 & 3: ExportCenterWorkspace Blender package & previews', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    resetBlenderExportStoreForTests();
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    resetBlenderExportStoreForTests();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('renders assembly and duplicate-named floor GLBs with level/provenance without hardcoded Windows path', async () => {
    const building = createBuilding({
      projectId: 'proj-multi-dup',
      name: 'Duplicate Floor Tower',
      site: { plotWidth: 12000, plotDepth: 12000 },
      floors: [
        { buildingId: '', level: 0, name: 'Ground Podium', floorHeight: 3000 },
        { buildingId: '', level: 1, name: 'Typical Floor', floorHeight: 3000 },
        { buildingId: '', level: 2, name: 'Typical Floor', floorHeight: 3000 },
      ],
    });
    const f0 = building.floors[0]!;
    const f1 = building.floors[1]!;
    const f2 = building.floors[2]!;
    const buildingWithRev: Building = {
      ...building,
      version: 3,
    };
    const revHash = canonicalBuildingHash(buildingWithRev);

    const manifest: BlenderExportManifest = {
      buildingId: building.id,
      projectId: building.projectId,
      revision: 3,
      revisionHash: revHash,
      generatedAt: '2026-12-08T08:00:00.000Z',
      overallStatus: 'SUCCESS',
      jobId: '11111111-1111-4111-8111-111111111111',
      units: 'mm',
      glbUnits: 'm',
      warnings: [],
      disclaimer: 'Verified',
      execution: { blenderVersion: '5.2.5 LTS' },
      files: [
        {
          fileId: 'file-blend',
          fileName: 'building_full_assembly.blend',
          fileType: 'BLEND',
          discipline: 'ARCHITECTURAL',
          title: 'Complete building assembly',
          mimeType: 'application/x-blender',
          sizeBytes: 2500000,
          sha256: 'a'.repeat(64),
          scope: 'complete_project',
          metadata: { units: 'mm' },
          downloadUrl: '/api/v1/export/blender/download/11111111-1111-4111-8111-111111111111/building_full_assembly.blend',
        },
        {
          fileId: 'file-full-glb',
          fileName: 'building_full_assembly.glb',
          fileType: 'GLTF',
          discipline: 'ARCHITECTURAL',
          title: 'Complete building assembly',
          mimeType: 'model/gltf-binary',
          sizeBytes: 800000,
          sha256: 'b'.repeat(64),
          scope: 'complete_project',
          metadata: { units: 'm' },
          downloadUrl: '/api/v1/export/blender/download/11111111-1111-4111-8111-111111111111/building_full_assembly.glb',
        },
        {
          fileId: 'file-f0',
          fileName: 'floor_0_podium.glb',
          fileType: 'GLTF',
          discipline: 'ARCHITECTURAL',
          title: 'Ground Podium',
          mimeType: 'model/gltf-binary',
          sizeBytes: 300000,
          sha256: 'c'.repeat(64),
          scope: 'current_floor',
          metadata: { floorId: f0.id, floorLevel: 0, units: 'm' },
          downloadUrl: '/api/v1/export/blender/download/11111111-1111-4111-8111-111111111111/floor_0_podium.glb',
        },
        {
          fileId: 'file-f1',
          fileName: 'floor_1_typical.glb',
          fileType: 'GLTF',
          discipline: 'ARCHITECTURAL',
          title: 'Typical Floor',
          mimeType: 'model/gltf-binary',
          sizeBytes: 250000,
          sha256: 'd'.repeat(64),
          scope: 'current_floor',
          metadata: { floorId: f1.id, floorLevel: 1, units: 'm' },
          downloadUrl: '/api/v1/export/blender/download/11111111-1111-4111-8111-111111111111/floor_1_typical.glb',
        },
        {
          fileId: 'file-f2',
          fileName: 'floor_2_typical.glb',
          fileType: 'GLTF',
          discipline: 'ARCHITECTURAL',
          title: 'Typical Floor',
          mimeType: 'model/gltf-binary',
          sizeBytes: 250000,
          sha256: 'e'.repeat(64),
          scope: 'current_floor',
          metadata: { floorId: f2.id, floorLevel: 2, units: 'm' },
          downloadUrl: '/api/v1/export/blender/download/11111111-1111-4111-8111-111111111111/floor_2_typical.glb',
        },
      ],
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url === '/api/v1/export/blender-package') {
          return new Response(JSON.stringify(manifest), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({}), { status: 404 });
      }),
    );

    await act(async () => {
      root.render(
        <ExportCenterWorkspace
          expectedProjectId={buildingWithRev.projectId}
          editor={{ building: buildingWithRev, syncState: 'synced', serverRevision: 3, serverCanonicalHash: revHash } as unknown as EditorContextValue}
        />,
      );
    });

    expect(host.textContent).not.toContain('C:\\Program Files\\Blender Foundation');

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="blender-generate-package-btn"]')?.click();
    });
    await flushUi(20);

    expect(host.querySelector('[data-testid="blender-status-badge"]')?.textContent).toBe('VERIFIED');
    expect(host.querySelector('[data-testid="blender-version-label"]')?.textContent).toContain('5.2.5 LTS');
    expect(host.querySelector('[data-testid="blender-job-id"]')?.textContent).toBe(manifest.jobId);
    expect(host.querySelectorAll('[data-testid="blender-floor-glb-list"] li')).toHaveLength(3);
    expect(host.textContent).toContain('Typical Floor (Level 1)');
    expect(host.textContent).toContain('Typical Floor (Level 2)');
    expect(
      host.querySelector<HTMLAnchorElement>('[data-testid="blender-download-blend-link"]')?.getAttribute('href'),
    ).toBe(manifest.files[0]!.downloadUrl);
    expect(
      host.querySelector<HTMLAnchorElement>('[data-testid="blender-download-floor-floor_2_typical.glb"]')?.getAttribute('href'),
    ).toBe(manifest.files[4]!.downloadUrl);
  });

  it('isolates in-flight Project A export from Project B, flags unsaved post-export edits, and handles preview inspect/skip/fail + retry', async () => {
    const bA = createBuilding({
      projectId: 'proj-a',
      name: 'Project A',
      site: { plotWidth: 10000, plotDepth: 10000 },
      floors: [{ buildingId: '', level: 0, name: 'Ground Floor', floorHeight: 3000 }],
    });
    const bB = createBuilding({
      projectId: 'proj-b',
      name: 'Project B',
      site: { plotWidth: 12000, plotDepth: 12000 },
      floors: [{ buildingId: '', level: 0, name: 'Ground Floor', floorHeight: 3000 }],
    });

    let resolveA!: (res: Response) => void;
    const delayedA = new Promise<Response>((resolve) => {
      resolveA = resolve;
    });
    let bCallCount = 0;

    const manifestA: BlenderExportManifest = {
      buildingId: bA.id,
      projectId: bA.projectId,
      revision: bA.version,
      revisionHash: canonicalBuildingHash(bA),
      generatedAt: '2026-12-08T08:05:00.000Z',
      overallStatus: 'SUCCESS',
      jobId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      units: 'mm',
      glbUnits: 'm',
      warnings: [],
      disclaimer: 'Verified',
      execution: { blenderVersion: '5.2.5 LTS' },
      files: [
        {
          fileId: 'a-blend',
          fileName: 'building_full_assembly.blend',
          fileType: 'BLEND',
          discipline: 'ARCHITECTURAL',
          title: 'Complete building assembly',
          mimeType: 'application/x-blender',
          sizeBytes: 1000,
          sha256: 'a'.repeat(64),
          scope: 'complete_project',
          downloadUrl: '/api/v1/export/blender/download/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/building_full_assembly.blend',
        },
      ],
    };

    const manifestBPartial: BlenderExportManifest = {
      buildingId: bB.id,
      projectId: bB.projectId,
      revision: bB.version,
      revisionHash: canonicalBuildingHash(bB),
      generatedAt: '2026-12-08T08:06:00.000Z',
      overallStatus: 'PARTIAL',
      jobId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      units: 'mm',
      glbUnits: 'm',
      warnings: [],
      disclaimer: 'Verified',
      execution: { blenderVersion: '5.2.5 LTS' },
      files: [
        {
          fileId: 'b-blend',
          fileName: 'building_full_assembly.blend',
          fileType: 'BLEND',
          discipline: 'ARCHITECTURAL',
          title: 'Complete building assembly',
          mimeType: 'application/x-blender',
          sizeBytes: 1200,
          sha256: 'b'.repeat(64),
          scope: 'complete_project',
          downloadUrl: '/api/v1/export/blender/download/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/building_full_assembly.blend',
        },
      ],
      previews: [
        {
          previewId: 'prev-0',
          floorId: bB.floors[0]!.id,
          floorName: bB.floors[0]!.name,
          floorLevel: 0,
          elevationMm: 0,
          scope: 'floor_furnished',
          status: 'READY',
          fileName: 'preview_floor_0.png',
          mimeType: 'image/png',
          sizeBytes: 5000,
          sha256: 'c'.repeat(64),
          buildingId: bB.id,
          revision: bB.version,
          revisionHash: canonicalBuildingHash(bB),
          furnitureCount: 2,
          downloadUrl: '/api/v1/export/blender/download/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/preview_floor_0.png',
        },
        {
          previewId: 'prev-1',
          floorId: 'f1',
          floorName: 'Empty Roof',
          floorLevel: 1,
          elevationMm: 3000,
          scope: 'floor_furnished',
          status: 'SKIPPED_UNFURNISHED',
          reason: 'Floor has no furniture items to render.',
          buildingId: bB.id,
          revision: bB.version,
          revisionHash: canonicalBuildingHash(bB),
          furnitureCount: 0,
        },
        {
          previewId: 'prev-2',
          floorId: 'f2',
          floorName: 'Upper Suite',
          floorLevel: 2,
          elevationMm: 6000,
          scope: 'floor_furnished',
          status: 'FAILED',
          reason: 'Camera render crashed cleanly',
          buildingId: bB.id,
          revision: bB.version,
          revisionHash: canonicalBuildingHash(bB),
          furnitureCount: 1,
        },
      ],
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url === '/api/v1/export/blender-package') {
          const parsed = JSON.parse(String(init?.body ?? '{}')) as { building: Building };
          if (parsed.building.projectId === 'proj-a') return delayedA;
          bCallCount++;
          if (bCallCount === 1) {
            return new Response(
              JSON.stringify({ error: { code: 'BLENDER_RENDER_ERROR', message: 'Transient Blender failure' } }),
              { status: 500, headers: { 'Content-Type': 'application/json' } },
            );
          }
          return new Response(JSON.stringify(manifestBPartial), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({}), { status: 404 });
      }),
    );

    // 1. Start export on Project A (remains in-flight)
    await act(async () => {
      root.render(
        <ExportCenterWorkspace
          expectedProjectId="proj-a"
          editor={{ building: bA, syncState: 'synced' } as unknown as EditorContextValue}
        />,
      );
    });
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="blender-generate-package-btn"]')?.click();
    });
    await flushUi();
    expect(host.querySelector('[data-testid="blender-status-badge"]')?.textContent).toBe('GENERATING');

    // 2. Switch to Project B while A is pending, then resolve A
    await act(async () => {
      root.render(
        <ExportCenterWorkspace
          expectedProjectId="proj-b"
          editor={{ building: bB, syncState: 'synced' } as unknown as EditorContextValue}
        />,
      );
    });
    expect(host.querySelector('[data-testid="blender-status-badge"]')?.textContent).toBe('IDLE');
    await act(async () => {
      resolveA(new Response(JSON.stringify(manifestA), { status: 200 }));
      await Promise.resolve();
    });
    await flushUi(20);
    // Project B MUST NOT receive Project A's job links
    expect(host.querySelector('[data-testid="blender-status-badge"]')?.textContent).toBe('IDLE');
    expect(host.querySelector('[data-testid="blender-job-id"]')).toBeNull();

    // 3. Exercise failed request on B, then Retry
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="blender-generate-previews-btn"]')?.click();
    });
    await flushUi(20);
    expect(host.querySelector('[data-testid="blender-status-badge"]')?.textContent).toBe('FAILED');
    expect(host.querySelector('[data-testid="blender-error-alert"]')?.textContent).toContain('Transient Blender failure');

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="blender-generate-previews-btn"]')?.click();
    });
    await flushUi(20);
    expect(host.querySelector('[data-testid="blender-status-badge"]')?.textContent).toBe('PARTIAL');
    expect(host.querySelector('[data-testid="blender-download-blend-link"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="blender-preview-status-level-0"]')?.textContent).toBe('READY');
    expect(host.querySelector('[data-testid="blender-preview-status-level-1"]')?.textContent).toBe('SKIPPED_UNFURNISHED');
    expect(host.querySelector('[data-testid="blender-preview-status-level-2"]')?.textContent).toBe('FAILED');

    // Open full-size preview modal for floor 0
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="blender-inspect-preview-level-0"]')?.click();
    });
    await flushUi();
    expect(host.querySelector('[data-testid="blender-preview-modal"]')).not.toBeNull();
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="blender-preview-modal-close"]')?.click();
    });

    // 4. Make an unsaved local edit on B (server version stays 1) -> stale banner appears keeping exported revision explicit
    const bBEdited = addRoom(bB, bB.floors[0]!.id, {
      floorId: bB.floors[0]!.id,
      type: RoomType.Bedroom,
      name: 'Unsaved Extension',
      x: 0,
      y: 0,
      width: 3000,
      height: 3000,
    });
    await act(async () => {
      root.render(
        <ExportCenterWorkspace
          expectedProjectId="proj-b"
          editor={{
            building: bBEdited,
            syncState: 'local_draft',
            serverRevision: bB.version,
            serverCanonicalHash: manifestBPartial.revisionHash,
          } as unknown as EditorContextValue}
        />,
      );
    });
    expect(host.querySelector('[data-testid="blender-stale-banner"]')?.textContent).toContain('unsaved local edits');
    expect(host.querySelector('[data-testid="blender-stale-banner"]')?.textContent).toContain(`Revision ${manifestBPartial.revision}`);

    // 5. Switch back to A -> A's completed result remained associated with A
    await act(async () => {
      root.render(
        <ExportCenterWorkspace
          expectedProjectId="proj-a"
          editor={{ building: bA, syncState: 'synced' } as unknown as EditorContextValue}
        />,
      );
    });
    expect(host.querySelector('[data-testid="blender-status-badge"]')?.textContent).toBe('VERIFIED');
    expect(host.querySelector('[data-testid="blender-job-id"]')?.textContent).toBe(manifestA.jobId);
  });
});
