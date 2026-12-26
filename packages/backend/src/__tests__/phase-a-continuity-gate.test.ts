import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SITE_AMENITIES,
  DEFAULT_STILT_AMENITIES,
  DEFAULT_TERRACE_AMENITIES,
  Direction,
  RoomType,
  canonicalBuildingHash,
  canonicalGeometryHash,
  type Building,
  type Floor,
  type Point,
  type Room,
  type Wall,
} from '@ai-floor-planner/core';
import { solveMultiSheetApartmentProject, synthesizeMepEngineering } from '@ai-floor-planner/planning-engine';
import { extractTruthfulProjectStatus } from '../services/project-status.js';
import { geometryReport } from '../services/geometry-report.js';
import { ArtifactRegistry } from '../services/artifact-registry.js';
import { LocalProjectRepository } from '../persistence/project-repository.js';
import { evaluateVerticalOpeningContinuity } from '../services/vertical-continuity-check.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function rectPoly(x: number, y: number, w: number, h: number): { points: Point[] } {
  return {
    points: [
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
    ],
  };
}

function makeWall(id: string, x1: number, y1: number, x2: number, y2: number, roomIds: string[], wallUse: Wall['wallUse'] = 'INTERNAL_PARTITION'): Wall {
  return {
    id,
    startPoint: { x: x1, y: y1 },
    endPoint: { x: x2, y: y2 },
    thickness: wallUse === 'EXTERNAL' ? 230 : wallUse === 'SHAFT' ? 100 : 115,
    type: wallUse === 'EXTERNAL' ? 'external' : 'internal',
    wallUse,
    roomIds,
  };
}

function makeRoom(
  floorId: string,
  id: string,
  type: RoomType,
  x: number,
  y: number,
  w: number,
  h: number,
  extra: Partial<Room> = {},
): Room {
  return {
    id: `${floorId}::${id}`,
    name: id,
    type,
    x,
    y,
    width: w,
    height: h,
    area: w * h,
    boundary: rectPoly(x, y, w, h),
    ...extra,
  };
}

function makeAuditReplicaBuilding(): Building {
  const mkResFloor = (floorId: string, level: number, name: string): Floor => ({
    id: floorId,
    level,
    name,
    floorUse: 'RESIDENTIAL',
    elevation: level * 3000,
    ceilingHeight: 2800,
    boundary: rectPoly(0, 0, 24000, 34000),
    rooms: [
      makeRoom(floorId, 'apt-room:flat_01__bath_duct', RoomType.ServiceShaft, 8820, 5500, 2990, 740, {
        architecturalRole: 'SERVICE_SHAFT',
        spaceUse: 'SERVICE',
        unitId: 'flat_01',
      }),
      makeRoom(floorId, 'apt-room:flat_01__master_bath', RoomType.Bathroom, 8820, 6240, 1500, 2550, {
        unitId: 'flat_01',
      }),
      makeRoom(floorId, 'apt-room:flat_01__common_bath', RoomType.Bathroom, 10320, 6240, 1490, 2550, {
        unitId: 'flat_01',
      }),
    ],
    walls: [
      makeWall(`${floorId}::w_ext`, 0, 0, 24000, 0, [`${floorId}::apt-room:flat_01__bath_duct`], 'EXTERNAL'),
    ],
    doors: [],
    windows: [],
    stairs: [],
    columns: [],
    beams: [],
    voidBoundaries: [],
    architecture: {
      slab: {
        id: `${floorId}::slab`,
        floorId,
        thicknessMm: 150,
        outline: rectPoly(0, 0, 24000, 34000).points,
        cutouts: [],
      },
      rooms: [],
      walls: [],
      openings: [],
      furniture: [],
    },
  });

  const stiltFloor: Floor = {
    id: 'floor_stilt_00',
    level: 0,
    name: 'STILT PARKING',
    floorUse: 'STILT_PARKING',
    elevation: 0,
    ceilingHeight: 2800,
    boundary: rectPoly(0, 0, 24000, 34000),
    rooms: [
      makeRoom('floor_stilt_00', 'stilt__lobby', RoomType.Foyer, 1000, 1000, 22000, 32000),
    ],
    walls: [],
    doors: [],
    windows: [],
    stairs: [],
    columns: [],
    beams: [],
    voidBoundaries: [],
  };

  const typ1 = mkResFloor('floor_typical_01', 1, '1ST FLOOR');
  const typ2 = mkResFloor('floor_level_02', 2, '2ND FLOOR');

  const building: Building = {
    id: 'bldg_audit_replica',
    projectId: 'proj_audit_replica',
    name: 'Audit Replica QA',
    version: 3,
    createdAt: '2026-12-08T00:00:00.000Z',
    updatedAt: '2026-12-08T00:00:00.000Z',
    site: {
      plotWidth: 30,
      plotDepth: 40,
      plotArea: 1200,
      plotBoundary: rectPoly(0, 0, 30000, 40000),
      setbacks: { front: 3000, rear: 3000, left: 3000, right: 3000 },
      facing: Direction.South,
    },
    floors: [stiltFloor, typ1, typ2],
    mepEngineering: {
      schemaVersion: 'RH-MEP-3.0',
      status: 'COORDINATION_PROPOSAL_NOT_CERTIFIED',
      floors: [],
      verticalStacks: [
        {
          id: 'stack_1_8820_6240',
          position: { x: 9270, y: 6540 }, // inside master_bath (y=6240..6840), NOT inside bath_duct (y=5500..6240)
          widthMm: 900,
          depthMm: 600,
          floorIds: ['floor_stilt_00', 'floor_typical_01'],
          terminatesAtStiltCollector: true,
        },
        {
          id: 'stack_2_10320_6240',
          position: { x: 10770, y: 6540 }, // inside common_bath, also obstructed
          widthMm: 900,
          depthMm: 600,
          floorIds: ['floor_stilt_00', 'floor_typical_01'],
          terminatesAtStiltCollector: true,
        },
      ],
      summary: {
        distributionBoards: 0,
        fans: 0,
        downlights: 0,
        switchboards: 0,
        sockets16A: 0,
        geysers: 0,
        acIndoorUnits: 0,
        plumbingShafts: 2,
        floorTraps: 0,
        fireRisers: 0,
        smokeDetectors: 0,
        heatDetectors: 0,
        exitSigns: 0,
        sprinklers: 0,
        pipeRuns: 0,
        ceilingZones: 0,
        cantileverBeams: 0,
      },
    },
    metadata: {
      projectId: 'proj_audit_replica',
      complianceStatus: 'ASSESSED',
      complianceReport: {
        score: 100,
        passed: true,
        redConflictCount: 0,
        hardRejected: false,
        violations: [],
      },
    } as any,
  };
  (building.metadata as any).complianceReport.canonicalHash = canonicalGeometryHash(building);
  return building;
}

describe('Phase A — Truthful Continuity Gate & Generator Cutout Alignment', () => {
  it('reproduces false pass: fails overall status when stacks are obstructed despite complianceScore=100, and exposes affected stack details', () => {
    const obstructed = makeAuditReplicaBuilding();
    const geom = geometryReport(obstructed);
    expect(geom.status).toBe('INTERNAL ENGINEERING GATE FAILED');
    expect(geom.verticalContinuity.status).toBe('OBSTRUCTED');

    const truth = extractTruthfulProjectStatus(obstructed, 'COMPLIANT');
    // Stored architectural score must NOT be rewritten/faked; overall status/gate MUST fail.
    expect(truth.complianceScore).toBe(100);
    expect(truth.status).toBe('ENGINEERING_GATE_FAILED');
    expect((truth as any).engineeringStatus).toBe('FAILED');
    expect((truth as any).engineeringGate).toMatchObject({
      projectId: 'proj_audit_replica',
      revision: 3,
      revisionHash: canonicalGeometryHash(obstructed),
      overallStatus: 'FAILED',
      verified: false,
      exportReady: false,
      constructionReady: false,
      obstructedCount: 2,
    });
    expect((truth as any).engineeringGate.failingCrossings[0]).toMatchObject({
      id: 'stack_1_8820_6240',
      floorPair: [0, 1],
      requiredAreaMm2: 540000,
      providedAreaMm2: 0,
    });
  });

  it('keeps overall gate FAILED when only stack_1_8820_6240 is fixed (partial) or given a wrong-location cutout (negative control), and passes only when all stacks clear', () => {
    const base = makeAuditReplicaBuilding();

    // 1) Wrong-location opening negative control: still obstructed for stack_1 and overall
    const wrongCutout: Building = structuredClone(base);
    wrongCutout.floors[1]!.voidBoundaries = [rectPoly(15000, 15000, 900, 600)];
    const wrongGate = (extractTruthfulProjectStatus(wrongCutout) as any).engineeringGate;
    expect(wrongGate.overallStatus).toBe('FAILED');
    expect(wrongGate.failingCrossings.some((c: any) => c.id === 'stack_1_8820_6240' && c.status === 'OBSTRUCTED')).toBe(true);

    // 2) Exact fix for stack_1_8820_6240 ONLY: stack_1 clears, overall stays FAILED because stack_2 is still obstructed
    const partialCutout: Building = structuredClone(base);
    partialCutout.floors[1]!.voidBoundaries = [rectPoly(8820, 6240, 900, 600)];
    const partialGate = (extractTruthfulProjectStatus(partialCutout) as any).engineeringGate;
    expect(partialGate.failingCrossings.some((c: any) => c.id === 'stack_1_8820_6240')).toBe(false);
    expect(partialGate.failingCrossings.some((c: any) => c.id === 'stack_2_10320_6240')).toBe(true);
    expect(partialGate.obstructedCount).toBe(1);
    expect(partialGate.overallStatus).toBe('FAILED');

    // 3) Both stacks aligned inside flat_01__bath_duct -> overall PASSED
    const allClear: Building = structuredClone(base);
    allClear.mepEngineering = {
      ...allClear.mepEngineering!,
      verticalStacks: [
        { ...allClear.mepEngineering!.verticalStacks[0]!, position: { x: 9270, y: 5800 } },
        { ...allClear.mepEngineering!.verticalStacks[1]!, position: { x: 10770, y: 5800 } },
      ],
    };
    const clearTruth = extractTruthfulProjectStatus(allClear) as any;
    expect(clearTruth.engineeringStatus).toBe('PASSED');
    expect(clearTruth.engineeringGate.overallStatus).toBe('PASSED');
    expect(clearTruth.engineeringGate.verified).toBe(true);
    expect(clearTruth.engineeringGate.exportReady).toBe(true);
    expect(clearTruth.engineeringGate.constructionReady).toBe(false);
    expect(clearTruth.engineeringGate.failingCrossings).toHaveLength(0);
  });

  it('keeps diagnostic artifacts downloadable with failure metadata while withholding verified/construction-ready gate', async () => {
    const obstructed = makeAuditReplicaBuilding();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase-a-art-'));
    try {
      const registry = new ArtifactRegistry(tmpDir);
      const res = await registry.generate(obstructed, 'dxf', { exportScope: 'all_floors' });
      expect(res.data.length).toBeGreaterThan(0);
      expect((res.descriptor.metadata as any)?.engineeringStatus).toBe('FAILED');
      expect((res.descriptor.metadata as any)?.constructionReady).toBe(false);
      expect((res.descriptor.metadata as any)?.revisionHash).toBe(canonicalGeometryHash(obstructed));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('newly generated regular-plot project places vertical stacks inside usable slab cutouts across all traversed levels with zero obstructions', () => {
    const res = solveMultiSheetApartmentProject({
      projectId: 'phase_a_regular_plot',
      projectName: 'Phase A Regular 30x40',
      structuralLayoutMode: 'PROVISIONAL_EXISTING_PROFILE',
      plotWidthMm: 30000,
      plotDepthMm: 40000,
      roadWidthMm: 12000,
      roadAccessSides: [Direction.South],
      lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
      jurisdiction: 'pune_pmc',
      verticalStackType: 'STILT_PLUS_N',
      numTypicalFloors: 2,
      floorToFloorHeightMm: 3000,
      stiltHeightMm: 3000,
      flatsPerFloor: 4,
      units: [
        { unitIndex: 1, bhkType: '2BHK', hasUtilityBalcony: true },
        { unitIndex: 2, bhkType: '2BHK', hasUtilityBalcony: true },
        { unitIndex: 3, bhkType: '2BHK', hasUtilityBalcony: true },
        { unitIndex: 4, bhkType: '2BHK', hasUtilityBalcony: true },
      ],
      siteAmenities: DEFAULT_SITE_AMENITIES,
      stiltAmenities: DEFAULT_STILT_AMENITIES,
      terraceAmenities: DEFAULT_TERRACE_AMENITIES,
      parkingMode: 'STILT_AND_SURFACE',
      visitorParkingPercent: 10,
      setbacksMm: { front: 3000, rear: 3000, left: 3000, right: 3000 },
    });

    const b = synthesizeMepEngineering ? { ...res.building, mepEngineering: synthesizeMepEngineering(res.building) } : res.building;
    const vc = evaluateVerticalOpeningContinuity(b);
    expect(vc.checkedCrossingCount).toBeGreaterThan(0);
    expect(vc.obstructedCount).toBe(0);
    expect(vc.missingOpeningCount).toBe(0);
    expect(vc.status).toBe('VERIFIED_CLEAR');
    expect(vc.verified).toBe(true);
    // Repeated typical floor level 2 must also be included in stack floorIds
    for (const s of b.mepEngineering!.verticalStacks) {
      expect(s.floorIds).toContain('floor_level_02');
    }
    const hash = canonicalBuildingHash(b);
    expect(hash.length).toBeGreaterThan(16);
  });

  it('recomputes engineering gate when a legacy head.json summary omits or holds a stale green status over an obstructed revision', async () => {
    const obstructed = makeAuditReplicaBuilding();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase-a-repo-'));
    try {
      const repo = new LocalProjectRepository(tmpDir);
      await repo.commitProjectRevision(obstructed.projectId, {
        building: obstructed,
        expectedBaseRevision: 0,
        source: 'manual',
      });
      // Inject an older green head.json summary without engineeringStatus
      const headPath = path.join(tmpDir, 'canonical-buildings', obstructed.projectId, 'head.json');
      const head = JSON.parse(fs.readFileSync(headPath, 'utf8'));
      head.status = 'COMPLIANT';
      head.summary = {
        id: obstructed.projectId,
        name: obstructed.name,
        updatedAt: obstructed.updatedAt,
        plotWidth: 30,
        plotDepth: 40,
        floorCount: 3,
        roomCount: 7,
        flatCount: 1,
        complianceScore: 100,
        complianceStatus: 'ASSESSED',
        category: 'residential',
        status: 'COMPLIANT',
        revision: 1,
        canonicalHash: head.canonicalHash,
      };
      fs.writeFileSync(headPath, JSON.stringify(head, null, 2));

      const freshRepo = new LocalProjectRepository(tmpDir);
      const list = await freshRepo.listProjects();
      const card = list.find((p) => p.id === obstructed.projectId)!;
      expect(card.engineeringStatus).toBe('FAILED');
      expect(card.status).toBe('ENGINEERING_GATE_FAILED');
      expect(card.complianceScore).toBe(100);
      expect(card.engineeringGate?.failingCrossings.some((c) => c.id === 'stack_1_8820_6240')).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
