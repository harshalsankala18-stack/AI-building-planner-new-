import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { canonicalBuildingHash, canonicalGeometryHash, type Building } from '@ai-floor-planner/core';
import { handleProjectGeneration } from '../api/generation-routes.js';
import { verifiedExportAreas } from '../services/verified-export-areas.js';
import { createBackendServer } from '../server.js';
import { resolveServiceConfig } from '../env.js';
import {
  LocalProjectRepository,
  RevisionConflictError,
  SupabaseProjectRepository,
} from '../persistence/project-repository.js';
import { createDemoSession } from '../api/auth-routes.js';
import { getStoredProjectBuilding } from '../api/pascal-scene-routes.js';
import { createMockCanonicalBuilding } from '../__fixtures__/canonical-building.js';

function makeBuilding(projectId: string, wallIntX: number, complianceScore?: number): Building {
  const base = createMockCanonicalBuilding();
  const floor0 = base.floors[0]!;
  const walls = floor0.walls.map(w => w.id !== 'wall-int-1' ? w : {
    ...w, startPoint: { ...w.startPoint, x: wallIntX }, endPoint: { ...w.endPoint, x: wallIntX },
  });

  return {
    ...base,
    floors: [{ ...floor0, walls }, ...base.floors.slice(1)],
    projectId,
    name: `Project ${projectId}`,
    version: 1,
    metadata: {
      ...base.metadata,
      projectId,
      ...(complianceScore !== undefined
        ? {
            complianceReport: {
              score: complianceScore,
              passed: complianceScore >= 70,
              redConflictCount: 0,
              hardRejected: false,
              violations: [],
              categoryBreakdown: {
                redConflicts: 0,
                bedroomProportions: 0,
                circulationHierarchy: 0,
                balconyPartitioning: 0,
                envelopeUtilization: 0,
                groundAndStairCompleteness: 0,
              },
            },
          }
        : {}),
    } as any,
  };
}

describe('Phase 2 Backend Project Revision & Consistency Reliability (Before-Fix Failures)', () => {
  let tempDir: string;
  let repository: LocalProjectRepository;
  let server: Server;
  let baseUrl = '';

  const startServerWithRepo = async (repo: LocalProjectRepository) => {
    const config = resolveServiceConfig();
    const srv = createBackendServer({ gemini: null, briefInterpreterKind: 'local-stub', config, repository: repo });
    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
    return { srv, url };
  };

  beforeAll(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'argon-phase2-rev-'));
  });

  beforeEach(async () => {
    fs.rmSync(tempDir, { recursive: true, force: true });
    fs.mkdirSync(tempDir, { recursive: true });
    repository = new LocalProjectRepository(tempDir);
    const started = await startServerWithRepo(repository);
    server = started.srv;
    baseUrl = started.url;
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('recalculates exact apartment measurements after version stamping and retains immutable older evidence', async () => {
    const projectId = 'revision-test';
    const generated = await handleProjectGeneration({ seed: 1, config: {
      projectId, projectName: 'Revision test', plotWidthMm: 48000, plotDepthMm: 54000,
      roadWidthMm: 12000, roadAccessSides: ['north'], buildingShape: 'rectangular',
      jurisdiction: 'generic_maharashtra', lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
      setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
      verticalStackType: 'STILT_PLUS_N', parkingMode: 'STILT_ONLY', stiltHeightMm: 3150,
      structuralLayoutMode: 'PROVISIONAL_EXISTING_PROFILE', flatsPerFloor: 2, numTypicalFloors: 4,
      areaContractVersion: 1, areaMode: 'specified_unit_areas', includeSeparateDining: false,
      units: [850, 1250].map((targetCarpetSqFt, index) => ({
        unitIndex: index + 1, areaId: 'flat-' + index, targetCarpetSqFt, hasUtilityBalcony: true,
        bhkType: index === 0 ? '2BHK' : '3BHK',
      })),
    } }, { gemini: null });
    expect(generated.status).toBe(200);
    const building = (generated.json as { building: Building }).building;
    const legacy = { ...building, floors: building.floors.map(f => ({ ...f, buildingId: projectId })) };
    const first = await repository.commitProjectRevision(projectId, { building: legacy, source: 'generation' });
    expect(first.building.floors.every(f => f.buildingId === first.building.id)).toBe(true);
    const baseline = verifiedExportAreas(first.building)!;
    expect(baseline.rows).toHaveLength(8);
    const stale = structuredClone(first.building);
    Object.assign(stale.metadata.areaAssessment!.rows[0]!.measuredMm2, { targetCarpetSqFt: 0 });
    expect(() => verifiedExportAreas(stale)).toThrow(/recalculate/i);
    const saved = await repository.commitProjectRevision(projectId, {
      building: stale, source: 'manual_save', expectedBaseRevision: 1, sceneSettings: { shadows: true },
    });
    expect(saved.canonicalHash).toBe(canonicalBuildingHash(saved.building));
    expect(verifiedExportAreas(saved.building)).toMatchObject({ revision: 2, outcome: 'EXACT', rows: baseline.rows });
    expect(saved.building.metadata.reraAreaStatement).toEqual(first.building.metadata.reraAreaStatement);
    expect((await repository.getProjectSnapshot(projectId, 1))!.building.metadata.areaAssessment!.revision).toBe(1);
    expect(() => verifiedExportAreas({ ...saved.building, version: 3 })).toThrow(/recalculate/i);
  }, 30_000);

  it('returns null / 404 for unknown projects and unknown revisions without inventing mock buildings', async () => {
    const snap = await repository.getProjectSnapshot('proj-does-not-exist-999');
    expect(snap).toBeNull();

    const res = await fetch(`${baseUrl}/api/projects/proj-does-not-exist-999/pascal-scene`);
    expect(res.status).toBe(404);

    const revRes = await fetch(`${baseUrl}/api/projects/proj-does-not-exist-999/canonical?revision=1`);
    expect(revRes.status).toBe(404);
  });

  it('preserves immutable revisions A and B separately across repository restarts', async () => {
    const pid = 'proj_immutable_test';
    const bA = makeBuilding(pid, 10000);
    const putA = await fetch(`${baseUrl}/api/projects/${pid}/canonical`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ building: bA, expectedBaseRevision: 0, source: 'manual' }),
    });
    expect(putA.status).toBe(200);
    const dataA = (await putA.json()) as any;
    expect(dataA.revision).toBe(1);

    const bB = makeBuilding(pid, 10800);
    const putB = await fetch(`${baseUrl}/api/projects/${pid}/canonical`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ building: { ...bB, version: 2 }, expectedBaseRevision: 1, source: '2d_edit' }),
    });
    expect(putB.status).toBe(200);
    const dataB = (await putB.json()) as any;
    expect(dataB.revision).toBe(2);

    // Simulate backend restart by closing server & constructing fresh LocalProjectRepository from same tempDir
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const restartedRepo = new LocalProjectRepository(tempDir);
    const restarted = await startServerWithRepo(restartedRepo);
    server = restarted.srv;
    baseUrl = restarted.url;

    const snapA = await restartedRepo.getProjectSnapshot(pid, 1);
    const snapB = await restartedRepo.getProjectSnapshot(pid, 2);
    const snapLatest = await restartedRepo.getProjectSnapshot(pid);

    expect(snapA).not.toBeNull();
    expect(snapB).not.toBeNull();
    expect(snapLatest).not.toBeNull();
    expect(snapA!.building.floors[0]!.walls.find((w) => w.id === 'wall-int-1')!.startPoint.x).toBe(10000);
    expect(snapB!.building.floors[0]!.walls.find((w) => w.id === 'wall-int-1')!.startPoint.x).toBe(10800);
    expect(snapLatest!.building.floors[0]!.walls.find((w) => w.id === 'wall-int-1')!.startPoint.x).toBe(10800);

    // Unknown future revision 99 must return null
    expect(await restartedRepo.getProjectSnapshot(pid, 99)).toBeNull();
  });

  it('rejects stale 2D/3D concurrent saves with 409 conflict and preserves winner state', async () => {
    const pid = 'proj_conflict_race';
    const b1 = makeBuilding(pid, 10000);
    const seedRes = await fetch(`${baseUrl}/api/projects/${pid}/canonical`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ building: b1, expectedBaseRevision: 0 }),
    });
    expect(seedRes.status).toBe(200);

    // Client 1 saves a 2D edit from base revision 1 -> wins rev 2
    const b2 = makeBuilding(pid, 10400);
    const winRes = await fetch(`${baseUrl}/api/projects/${pid}/canonical`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ building: b2, expectedBaseRevision: 1 }),
    });
    expect(winRes.status).toBe(200);

    // Client 2 attempts stale 3D save from base revision 1 -> must receive 409 REVISION_CONFLICT
    const sceneRes = await fetch(`${baseUrl}/api/projects/${pid}/pascal-scene`);
    const scenePayload = (await sceneRes.json()) as any;
    const staleScene = structuredClone(scenePayload.scene);
    const wallKey = Object.keys(staleScene.nodes).find((k) => k.includes('wall-int-1') || staleScene.nodes[k]?.metadata?.canonicalId === 'wall-int-1')!;
    staleScene.nodes[wallKey].start = [11.2, staleScene.nodes[wallKey].start[1]];
    staleScene.nodes[wallKey].end = [11.2, staleScene.nodes[wallKey].end[1]];

    const conflictRes = await fetch(`${baseUrl}/api/projects/${pid}/pascal-scene`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scene: staleScene,
        expectedBaseRevision: 1,
        saveMode: 'autosave',
      }),
    });
    expect(conflictRes.status).toBe(409);
    const conflictData = (await conflictRes.json()) as any;
    expect(conflictData.error?.code).toBe('REVISION_CONFLICT');
    expect(conflictData.currentRevision).toBe(2);

    // Winner's canonical geometry must still be untouched (x = 10400)
    const head = await repository.getProjectSnapshot(pid);
    expect(head!.versionNumber).toBe(2);
    expect(head!.building.floors[0]!.walls.find((w) => w.id === 'wall-int-1')!.startPoint.x).toBe(10400);
  });

  it('rejects unsupported/invalid 3D scene edits instead of returning 200 success', async () => {
    const pid = 'proj_invalid_3d';
    const b1 = makeBuilding(pid, 10000);
    await fetch(`${baseUrl}/api/projects/${pid}/canonical`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ building: b1, expectedBaseRevision: 0 }),
    });
    const sceneRes = await fetch(`${baseUrl}/api/projects/${pid}/pascal-scene`);
    const scenePayload = (await sceneRes.json()) as any;
    const badScene = structuredClone(scenePayload.scene);
    const wallKey = Object.keys(badScene.nodes).find((k) => k.includes('wall-int-1') || badScene.nodes[k]?.metadata?.canonicalId === 'wall-int-1')!;
    // Degenerate zero-length wall must be rejected
    badScene.nodes[wallKey].end = [...badScene.nodes[wallKey].start];

    const putBad = await fetch(`${baseUrl}/api/projects/${pid}/pascal-scene`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scene: badScene, expectedBaseRevision: 1 }),
    });
    expect(putBad.status).toBe(422);
  });

  it('reports truthful complianceScore (null if unassessed, preserving 0) and never defaults status to APPROVED or 94', async () => {
    const pidZero = 'proj_score_zero';
    const pidUnassessed = 'proj_score_none';
    const bZero = makeBuilding(pidZero, 10000, 0);
    const bUnassessed = makeBuilding(pidUnassessed, 10000);

    await repository.saveProjectSnapshot(pidZero, { building: bZero, versionNumber: 1 });
    await repository.saveProjectSnapshot(pidUnassessed, { building: bUnassessed, versionNumber: 1 });

    const listRes = await fetch(`${baseUrl}/api/projects`);
    expect(listRes.status).toBe(200);
    const listData = (await listRes.json()) as any;
    const zeroCard = listData.projects.find((p: any) => p.id === pidZero);
    const noneCard = listData.projects.find((p: any) => p.id === pidUnassessed);

    expect(zeroCard).toBeDefined();
    expect(zeroCard.complianceScore).toBe(0);
    expect(zeroCard.status).not.toBe('APPROVED');

    expect(noneCard).toBeDefined();
    expect(noneCard.complianceScore).toBeNull();
    expect(noneCard.complianceStatus).toBe('UNASSESSED');
    expect(noneCard.status).not.toBe('APPROVED');
  });

  it('preserves legacy single-snapshot files as rev 1 without inventing history and commits rev 2 immutably', async () => {
    const pid = 'proj_legacy_single';
    const legacyBuilding = makeBuilding(pid, 10000);
    const legacyFile = path.join(repository.snapshotsDir, `${pid}.json`);
    fs.writeFileSync(legacyFile, JSON.stringify(legacyBuilding, null, 2), 'utf8');

    const baseline = await repository.getProjectSnapshot(pid);
    expect(baseline).not.toBeNull();
    expect(baseline!.versionNumber).toBe(1);
    expect(baseline!.isLegacy).toBe(true);
    expect(baseline!.building.floors[0]!.walls.find((w) => w.id === 'wall-int-1')!.startPoint.x).toBe(10000);
    expect(await repository.getProjectSnapshot(pid, 2)).toBeNull();

    // Commit rev 2 on top of legacy rev 1
    const updated = makeBuilding(pid, 10600);
    const commitRes = await repository.commitProjectRevision(pid, {
      building: updated,
      expectedBaseRevision: 1,
      source: '2d_edit',
    });
    expect(commitRes.versionNumber).toBe(2);
    expect(commitRes.baseVersionNumber).toBe(1);

    const rev1After = await repository.getProjectSnapshot(pid, 1);
    const rev2After = await repository.getProjectSnapshot(pid, 2);
    expect(rev1After!.building.floors[0]!.walls.find((w) => w.id === 'wall-int-1')!.startPoint.x).toBe(10000);
    expect(rev2After!.building.floors[0]!.walls.find((w) => w.id === 'wall-int-1')!.startPoint.x).toBe(10600);
  });

  it('allows only one winner when two repository commits race from the same base revision and replays idempotently', async () => {
    const pid = 'proj_repo_race';
    const base = makeBuilding(pid, 10000);
    const seed = await repository.commitProjectRevision(pid, {
      building: base,
      expectedBaseRevision: 0,
      source: 'manual',
    });
    expect(seed.versionNumber).toBe(1);

    const raceA = makeBuilding(pid, 10300);
    const raceB = makeBuilding(pid, 10900);

    const results = await Promise.allSettled([
      repository.commitProjectRevision(pid, {
        building: raceA,
        expectedBaseRevision: 1,
        idempotencyKey: 'idem-race-a',
        source: '2d_edit',
      }),
      repository.commitProjectRevision(pid, {
        building: raceB,
        expectedBaseRevision: 1,
        idempotencyKey: 'idem-race-b',
        source: '3d_edit',
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]!.reason).toBeInstanceOf(RevisionConflictError);
    expect((rejected[0]!.reason as RevisionConflictError).currentRevision).toBe(2);

    // Idempotent retry after lost response for the winning commit must NOT create revision 3
    const winningKey =
      (fulfilled[0] as PromiseFulfilledResult<any>).value.building.floors[0]!.walls.find((w: any) => w.id === 'wall-int-1')!.startPoint.x === 10300
        ? 'idem-race-a'
        : 'idem-race-b';
    const replay = await repository.commitProjectRevision(pid, {
      building: winningKey === 'idem-race-a' ? raceA : raceB,
      expectedBaseRevision: 1,
      idempotencyKey: winningKey,
      source: '2d_edit',
    });
    expect(replay.idempotentReplay).toBe(true);
    expect(replay.versionNumber).toBe(2);
    expect((await repository.listProjectRevisions(pid)).map((r) => r.revision)).toEqual([1, 2]);
  });

  it('recovers cleanly from partial failure between scene staging and canonical commit across restart', async () => {
    const pid = 'proj_partial_fail';
    const b1 = makeBuilding(pid, 10000);
    const put1 = await fetch(`${baseUrl}/api/projects/${pid}/canonical`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ building: b1, expectedBaseRevision: 0 }),
    });
    expect(put1.status).toBe(200);
    const hash1 = canonicalBuildingHash((await put1.json() as any).building);

    // Inject failure right after scene staging before canonical commit
    repository.setFaultHook({
      beforeCanonicalCommit: () => {
        throw new Error('Simulated disk/power failure before canonical commit');
      },
    });

    const sceneRes = await fetch(`${baseUrl}/api/projects/${pid}/pascal-scene`);
    const scenePayload = (await sceneRes.json()) as any;
    const editedScene = structuredClone(scenePayload.scene);
    const wallKey = Object.keys(editedScene.nodes).find((k) => k.includes('wall-int-1') || editedScene.nodes[k]?.metadata?.canonicalId === 'wall-int-1')!;
    editedScene.nodes[wallKey].start = [11.5, editedScene.nodes[wallKey].start[1]];
    editedScene.nodes[wallKey].end = [11.5, editedScene.nodes[wallKey].end[1]];

    const failedPut = await fetch(`${baseUrl}/api/projects/${pid}/pascal-scene`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scene: editedScene,
        expectedBaseRevision: 1,
        idempotencyKey: 'idem-fail-1',
      }),
    });
    expect(failedPut.status).toBe(500);

    // Recreate repository after crash/restart without faultHook
    const recoveredRepo = new LocalProjectRepository(tempDir);
    const head = await recoveredRepo.getProjectSnapshot(pid);
    expect(head).not.toBeNull();
    expect(head!.versionNumber).toBe(1);
    expect(head!.canonicalHash).toBe(hash1);
    expect(head!.building.floors[0]!.walls.find((w) => w.id === 'wall-int-1')!.startPoint.x).toBe(10000);
    expect(await recoveredRepo.getProjectSnapshot(pid, 2)).toBeNull();
  });

  it('saves scene-only settings bound to baseRevision without changing canonical geometry or bumping revision, and blocks locked 3D edits', async () => {
    const pid = 'proj_scene_settings';
    const b1 = makeBuilding(pid, 10000);
    await fetch(`${baseUrl}/api/projects/${pid}/canonical`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ building: b1, expectedBaseRevision: 0 }),
    });
    const beforeGeomHash = canonicalGeometryHash((await repository.getProjectSnapshot(pid))!.building);

    const sceneRes = await fetch(`${baseUrl}/api/projects/${pid}/pascal-scene`);
    const sceneData = (await sceneRes.json()) as any;

    const settingsRes = await fetch(`${baseUrl}/api/projects/${pid}/pascal-scene`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scene: sceneData.scene,
        expectedBaseRevision: 1,
        saveMode: 'scene_settings',
        sceneSettings: { lightingPreset: 'evening', wallMode: 'up' },
      }),
    });
    expect(settingsRes.status).toBe(200);
    const settingsBody = (await settingsRes.json()) as any;
    expect(settingsBody.kind).toBe('scene_settings');
    expect(settingsBody.revision).toBe(1);
    expect(settingsBody.sceneBaseRevision).toBe(1);
    expect(canonicalGeometryHash((await repository.getProjectSnapshot(pid))!.building)).toBe(beforeGeomHash);

    // Locked room wall mutation in 3D must be rejected with 422
    const lockedScene = structuredClone(sceneData.scene);
    const wallKey = Object.keys(lockedScene.nodes).find((k) => k.includes('wall-int-1') || lockedScene.nodes[k]?.metadata?.canonicalId === 'wall-int-1')!;
    lockedScene.nodes[wallKey].start = [11.1, lockedScene.nodes[wallKey].start[1]];
    lockedScene.nodes[wallKey].end = [11.1, lockedScene.nodes[wallKey].end[1]];
    const lockedRes = await fetch(`${baseUrl}/api/projects/${pid}/pascal-scene`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scene: lockedScene,
        expectedBaseRevision: 1,
        lockedRoomIds: ['room-1'],
      }),
    });
    expect(lockedRes.status).toBe(422);
  });

  it('executes SupabaseProjectRepository RPC optimistic-locking and idempotency contracts cleanly', async () => {
    const rpcMock = vi.fn();
    const selectChain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    const fakeClient = {
      rpc: rpcMock,
      from: vi.fn(() => selectChain),
    } as any;

    const supaRepo = new SupabaseProjectRepository({
      supabaseUrl: 'https://example.supabase.co',
      supabaseServiceRoleKey: 'service-role-test',
      client: fakeClient,
    });

    // Missing project snapshot returns null explicitly
    expect(await supaRepo.getProjectSnapshot('00000000-0000-0000-0000-000000000001')).toBeNull();

    const b = makeBuilding('00000000-0000-0000-0000-000000000001', 10000);
    rpcMock.mockResolvedValueOnce({
      data: {
        status: 'committed',
        versionNumber: 2,
        baseVersionNumber: 1,
        canonicalHash: canonicalBuildingHash(b),
        building: { ...b, version: 2 },
      },
      error: null,
    });
    const committed = await supaRepo.commitProjectRevision(b.projectId, {
      building: b,
      expectedBaseRevision: 1,
      idempotencyKey: 'supa-k1',
    });
    expect(committed.versionNumber).toBe(2);
    expect(committed.idempotentReplay).toBe(false);
    expect(rpcMock).toHaveBeenCalledWith('commit_project_revision', expect.objectContaining({
      p_expected_base_version: 1,
      p_idempotency_key: 'supa-k1',
    }));

    rpcMock.mockResolvedValueOnce({
      data: { status: 'conflict', currentRevision: 2, currentHash: 'abc' },
      error: null,
    });
    await expect(
      supaRepo.commitProjectRevision(b.projectId, { building: b, expectedBaseRevision: 1 }),
    ).rejects.toBeInstanceOf(RevisionConflictError);

    rpcMock.mockResolvedValueOnce({
      data: { status: 'idempotent_replay', versionNumber: 2, baseVersionNumber: 1, canonicalHash: 'abc', building: { ...b, version: 2 } },
      error: null,
    });
    const replay = await supaRepo.commitProjectRevision(b.projectId, {
      building: b,
      expectedBaseRevision: 1,
      idempotencyKey: 'supa-k1',
    });
    expect(replay.idempotentReplay).toBe(true);
    expect(replay.versionNumber).toBe(2);
  });

  it('rejects stale structural floor optimization, missing-base writes, concurrent first saves, and key reuse with different geometry', async () => {
    const authToken = createDemoSession().token;
    const pid = 'proj_stale_opt_guard';
    const b1 = makeBuilding(pid, 10000);

    // 1. Concurrent first saves from base 0 -> exactly one wins Rev 1, loser gets 409
    const firstRace = await Promise.all([
      fetch(`${baseUrl}/api/projects/${pid}/canonical`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ building: makeBuilding(pid, 10000), expectedBaseRevision: 0, idempotencyKey: 'first-a' }),
      }),
      fetch(`${baseUrl}/api/projects/${pid}/canonical`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ building: makeBuilding(pid, 10100), expectedBaseRevision: 0, idempotencyKey: 'first-b' }),
      }),
    ]);
    const statuses = firstRace.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 409]);

    // Ensure clean head on a fresh project for stale optimization & missing-base tests
    const optPid = 'proj_stale_structural_opt';
    const seedRes = await fetch(`${baseUrl}/api/projects/${optPid}/canonical`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ building: b1, expectedBaseRevision: 0, idempotencyKey: 'opt-seed-1' }),
    });
    expect(seedRes.status).toBe(200);

    // Commit Rev 2 (wall 10750) cleanly while optimization thinks base is Rev 1
    const b2 = makeBuilding(optPid, 10750);
    const rev2Res = await fetch(`${baseUrl}/api/projects/${optPid}/canonical`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ building: b2, expectedBaseRevision: 1, idempotencyKey: 'opt-rev-2', source: '2d_edit' }),
    });
    expect(rev2Res.status).toBe(200);

    // 2. Stale structural optimize-floors based on Rev 1 -> MUST reject 409 and preserve Rev 2 durably & in-memory
    const staleOptRes = await fetch(`${baseUrl}/api/projects/${optPid}/structural/optimize-floors`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        targetFloorCount: 3,
        expectedBaseRevision: 1,
        building: { ...b1, projectId: optPid },
      }),
    });
    expect(staleOptRes.status).toBe(409);
    const staleOptBody = (await staleOptRes.json()) as any;
    expect(staleOptBody.currentRevision).toBe(2);

    const headAfterStale = await repository.getProjectSnapshot(optPid);
    expect(headAfterStale!.versionNumber).toBe(2);
    expect(headAfterStale!.building.floors[0]!.walls.find((w) => w.id === 'wall-int-1')!.startPoint.x).toBe(10750);
    expect(getStoredProjectBuilding(optPid)?.floors[0]!.walls.find((w) => w.id === 'wall-int-1')!.startPoint.x).toBe(10750);

    // 3. Reusing the same idempotencyKey for a DIFFERENT change MUST return 409 (never silently replay)
    const keyReuseRes = await fetch(`${baseUrl}/api/projects/${optPid}/canonical`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        building: makeBuilding(optPid, 11999),
        expectedBaseRevision: 2,
        idempotencyKey: 'opt-rev-2',
        source: '2d_edit',
      }),
    });
    expect(keyReuseRes.status).toBe(409);

    // 4. Omitting expectedBaseRevision on existing project updates MUST be rejected across all write routes
    const sceneRes = await fetch(`${baseUrl}/api/projects/${optPid}/pascal-scene`);
    const scenePayload = (await sceneRes.json()) as any;

    const missingCanonical = await fetch(`${baseUrl}/api/projects/${optPid}/canonical`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ building: makeBuilding(optPid, 10888), source: 'manual' }),
    });
    expect(missingCanonical.status).toBe(409);

    const missingSceneSettings = await fetch(`${baseUrl}/api/projects/${optPid}/pascal-scene`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scene: scenePayload.scene, saveMode: 'scene_settings', sceneSettings: { lightingPreset: 'dusk' } }),
    });
    expect(missingSceneSettings.status).toBe(409);

    const staleSceneSettings = await fetch(`${baseUrl}/api/projects/${optPid}/pascal-scene`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scene: scenePayload.scene, expectedBaseRevision: 1, saveMode: 'scene_settings', sceneSettings: { lightingPreset: 'dusk' } }),
    });
    expect(staleSceneSettings.status).toBe(409);

    const missingReset = await fetch(`${baseUrl}/api/projects/${optPid}/pascal-scene/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ building: b2 }),
    });
    expect(missingReset.status).toBe(409);

    const missingSync = await fetch(`${baseUrl}/api/projects/${optPid}/sync-from-2d`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ building: b2 }),
    });
    expect(missingSync.status).toBe(409);

    const missingInteriorOpt = await fetch(`${baseUrl}/api/projects/${optPid}/interior/auto-optimize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ building: b2 }),
    });
    expect(missingInteriorOpt.status).toBe(409);

    const missingAutoSolve = await fetch(`${baseUrl}/api/projects/${optPid}/auto-solve-structure`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ building: b2 }),
    });
    expect(missingAutoSolve.status).toBe(409);

    const missingStructuralOpt = await fetch(`${baseUrl}/api/projects/${optPid}/structural/optimize-floors`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        targetFloorCount: 3,
        building: { ...b2, projectId: optPid },
      }),
    });
    expect(missingStructuralOpt.status).toBe(409);

    // 5. Async race: start long-running optimize-floors from Rev 1, immediately save 2D Rev 2 before optimize commits
    const racePid = 'proj_async_opt_race';
    const rSeed = await fetch(`${baseUrl}/api/projects/${racePid}/canonical`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ building: makeBuilding(racePid, 10000), expectedBaseRevision: 0, idempotencyKey: 'race-seed-1' }),
    });
    expect(rSeed.status).toBe(200);
    // Force this specific interleaving even when the optimizer finishes before
    // Node accepts the second HTTP request. Both writes use the real repository.
    let reachedCommit!: () => void;
    let releaseCommit!: () => void;
    const optimizerReady = new Promise<void>(resolve => { reachedCommit = resolve; });
    const editSaved = new Promise<void>(resolve => { releaseCommit = resolve; });
    const commit = repository.commitProjectRevision.bind(repository);
    const barrier = vi.spyOn(repository, 'commitProjectRevision').mockImplementation(async (id, input) => {
      if (id === racePid && input.source === 'floor_optimizer') {
        reachedCommit();
        await editSaved;
      }
      return commit(id, input);
    });
    const raceOptPromise = fetch(`${baseUrl}/api/projects/${racePid}/structural/optimize-floors`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        targetFloorCount: 3,
        expectedBaseRevision: 1,
        building: makeBuilding(racePid, 10000),
      }),
    });
    let race2dRes: Response;
    try {
      await Promise.race([optimizerReady, raceOptPromise.then(res => {
        throw new Error(`Optimizer returned HTTP ${res.status} before reaching the repository`);
      })]);
      race2dRes = await fetch(`${baseUrl}/api/projects/${racePid}/canonical`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          building: makeBuilding(racePid, 10900),
          expectedBaseRevision: 1,
          idempotencyKey: 'race-2d-rev2',
          source: '2d_edit',
        }),
      });
    } finally {
      releaseCommit();
      barrier.mockRestore();
    }
    const raceOptRes = await raceOptPromise;
    expect(race2dRes.status).toBe(200);
    expect(raceOptRes.status).toBe(409);
    const raceHead = await repository.getProjectSnapshot(racePid);
    expect(raceHead!.versionNumber).toBe(2);
    expect(raceHead!.building.floors[0]!.walls.find((w) => w.id === 'wall-int-1')!.startPoint.x).toBe(10900);
    expect(getStoredProjectBuilding(racePid)?.floors[0]!.walls.find((w) => w.id === 'wall-int-1')!.startPoint.x).toBe(10900);
  });

  it('SupabaseProjectRepository sends stamped canonical hashes, normalizes sources, handles proj_ IDs, and maps conflict codes', async () => {
    const rpcCalls: Array<{ fn: string; params: Record<string, any> }> = [];
    let nextRpcResponse: Record<string, any> = {};

    const mockClient = {
      rpc: vi.fn(async (fn: string, params: Record<string, any>) => {
        rpcCalls.push({ fn, params });
        return { data: nextRpcResponse, error: null };
      }),
      from: vi.fn(() => {
        const chain: any = {
          select: () => chain,
          eq: () => chain,
          order: () => chain,
          limit: () => chain,
          maybeSingle: async () => ({ data: null, error: null }),
        };
        return chain;
      }),
    };

    const supabaseRepo = new SupabaseProjectRepository({
      client: mockClient as any, supabaseUrl: '', supabaseServiceRoleKey: '',
    });
    const building = makeBuilding('proj_supabase_contract', 10300);

    nextRpcResponse = {
      status: 'committed',
      versionNumber: 1,
      baseVersionNumber: 0,
      savedAt: '2026-12-07T00:00:00.000Z',
    };
    const commitRes = await supabaseRepo.commitProjectRevision('proj_supabase_contract', {
      building,
      expectedBaseRevision: 0,
      source: '2d',
      idempotencyKey: 'supa-key-1',
    });
    expect(commitRes.versionNumber).toBe(1);
    expect(rpcCalls[0]!.fn).toBe('commit_project_revision');
    const rpcParams = rpcCalls[0]!.params;
    expect(rpcParams.p_project_id).toBe('proj_supabase_contract');
    expect(rpcParams.p_source).toBe('2d_edit');
    expect(rpcParams.p_canonical_building.version).toBe(1);
    expect(typeof rpcParams.p_canonical_building.updatedAt).toBe('string');
    expect(rpcParams.p_canonical_hash).toBe(canonicalBuildingHash(rpcParams.p_canonical_building));
    expect(rpcParams.p_geometry_hash).toBe(canonicalGeometryHash(rpcParams.p_canonical_building));

    nextRpcResponse = {
      status: 'missing_base_revision',
      currentRevision: 3,
      currentHash: 'hash_3',
    };
    await expect(
      supabaseRepo.commitProjectRevision('proj_supabase_contract', {
        building,
        source: 'unknown_ui_action',
      }),
    ).rejects.toMatchObject({
      code: 'MISSING_BASE_REVISION',
      currentRevision: 3,
    });
    expect(rpcCalls[1]!.params.p_source).toBe('manual');

    nextRpcResponse = {
      status: 'idempotency_conflict',
      currentRevision: 3,
      currentHash: 'hash_3',
    };
    await expect(
      supabaseRepo.commitProjectRevision('proj_supabase_contract', {
        building,
        expectedBaseRevision: 3,
        idempotencyKey: 'reused-key',
      }),
    ).rejects.toMatchObject({
      code: 'IDEMPOTENCY_CONFLICT',
      currentRevision: 3,
    });
  });

  it('003_project_revision_hardening.sql satisfies SQL schema, security definer, TEXT id, and concurrency contracts', () => {
    const migrationPath = path.resolve(
      __dirname,
      '../../../../supabase/migrations/003_project_revision_hardening.sql',
    );
    const sql = fs.readFileSync(migrationPath, 'utf8');
    expect(sql).toContain('ALTER COLUMN id TYPE TEXT');
    expect(sql).toContain('ALTER COLUMN project_id TYPE TEXT');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS geometry_hash TEXT');
    expect(sql).toContain('SECURITY DEFINER');
    expect(sql).toContain('SET search_path = public, pg_temp');
    expect(sql).toContain('REVOKE ALL ON FUNCTION commit_project_revision');
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION commit_project_revision');
    expect(sql).toContain('REVOKE ALL ON FUNCTION save_pascal_scene_settings');
    expect(sql).toContain('FOR UPDATE');
    expect(sql).toContain('pg_advisory_xact_lock');
    expect(sql).toContain("'idempotency_conflict'");
    expect(sql).toContain("'missing_base_revision'");
    expect(sql).toContain('audit_project_revision_history');
    for (const src of ['floor_optimizer', 'interior_optimize', 'parametric_edit', 'parametric_undo', 'auto_solve_structure', 'cad_flush', 'conflict_reapply']) {
      expect(sql).toContain(`'${src}'`);
    }
  });

  it('LocalProjectRepository.listProjects persists _summary-index.json, skips it on reload, invalidates stale mtimes, and prunes deleted projects', async () => {
    const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vanto-repo-list-cache-'));
    try {
      const repo1 = new LocalProjectRepository(cacheDir);
      const b1 = makeBuilding('proj_list_v1', 10100);
      await repo1.commitProjectRevision('proj_list_v1', {
        building: b1,
        expectedBaseRevision: 0,
        source: 'seed',
      });

      const legacyPath = path.join(cacheDir, 'canonical-buildings', 'proj_legacy_cache.json');
      const legacyB = { ...makeBuilding('proj_legacy_cache', 10200), name: 'Legacy V1' };
      fs.writeFileSync(legacyPath, JSON.stringify({ building: legacyB }), 'utf8');

      const list1 = await repo1.listProjects();
      expect(list1.map((p) => p.id).sort()).toEqual(['proj_legacy_cache', 'proj_list_v1']);
      expect(fs.existsSync(path.join(cacheDir, 'canonical-buildings', '_summary-index.json'))).toBe(true);

      // Update legacy file (ensure different size + mtime) and reload in a fresh repository instance
      const legacyUpdated = { ...legacyB, name: 'Legacy V2 Updated' };
      fs.writeFileSync(legacyPath, JSON.stringify({ building: legacyUpdated }), 'utf8');
      const future = new Date(Date.now() + 5000);
      fs.utimesSync(legacyPath, future, future);

      const repo2 = new LocalProjectRepository(cacheDir);
      const list2 = await repo2.listProjects();
      expect(list2.map((p) => p.id).sort()).toEqual(['proj_legacy_cache', 'proj_list_v1']);
      expect(list2.find((p) => p.id === 'proj_legacy_cache')?.name).toBe('Legacy V2 Updated');

      await repo2.deleteProject('proj_list_v1');
      const list3 = await repo2.listProjects();
      expect(list3.map((p) => p.id)).toEqual(['proj_legacy_cache']);
    } finally {
      fs.rmSync(cacheDir, { recursive: true, force: true });
    }
  });
});
