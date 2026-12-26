import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  canonicalGeometryHash,
  RoomType,
  type Building,
  type Floor,
  type Point,
  type Room,
} from '@ai-floor-planner/core';
import {
  STATUTORY_DISCLAIMER,
  extractTruthfulProjectStatus,
  markComplianceStaleIfAssessed,
} from '../services/project-status.js';
import { LocalProjectRepository } from '../persistence/project-repository.js';

function rect(x: number, y: number, w: number, h: number): { points: Point[] } {
  return { points: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }] };
}

function makeBaseBuilding(id = 'p0-0-test', name = 'P0.0 Probe'): Building {
  const floorId = 'floor_typical_01';
  const rooms: Room[] = [
    {
      id: `${floorId}::living`,
      name: 'Living Room',
      type: RoomType.LIVING,
      boundary: rect(0, 0, 5000, 4000),
      area: 20,
      doors: [],
      windows: [],
    },
    {
      id: `${floorId}::stair`,
      name: 'Staircase',
      type: RoomType.STAIRCASE,
      boundary: rect(5000, 0, 3400, 5400),
      area: 18.36,
      doors: [],
      windows: [],
    },
  ];
  const floor: Floor = {
    id: floorId,
    name: 'Typical Floor 1',
    level: 1,
    elevation: 3000,
    height: 3000,
    rooms,
    walls: [],
    columns: [],
    beams: [],
    slabs: [],
    boundary: rect(0, 0, 10000, 8000),
  } as unknown as Floor;
  const base: Building = {
    projectId: id,
    name,
    version: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    floors: [floor],
    metadata: {
      plotWidth: 12000,
      plotDepth: 12000,
    },
    qualityScore: {
      totalScore: 96,
      grade: 'A+',
      pillars: [
        { id: 'spatial', label: 'Spatial Logic & Entry Flow', score: 25, maxScore: 25, details: [] },
        { id: 'proportions', label: 'Proportions & Space Efficiency', score: 20, maxScore: 20, details: [] },
        { id: 'daylight', label: 'Daylight, Cross-Ventilation & Wet Ducts', score: 20, maxScore: 20, details: [] },
        { id: 'code', label: 'Code, Circulation, Structure & Fire Egress', score: 16, maxScore: 20, details: [] },
        { id: 'furnishing', label: 'Architectural Furnishing & Alignment', score: 15, maxScore: 15, details: [] },
      ],
      issues: [],
      strengths: [],
    },
  } as unknown as Building;
  const hash = canonicalGeometryHash(base);
  return {
    ...base,
    metadata: {
      ...base.metadata,
      complianceReport: { score: 100, canonicalHash: hash, assessedCanonicalHash: hash, stale: false },
      validationReport: { isValid: true, issues: [], geometryHash: hash },
      scoreProvenance: { geometryHash: hash, stale: false },
    },
  } as unknown as Building;
}

describe('P0.0 truthful multi-domain scoring and engineering status', () => {
  it('1. separates architectural quality (96) from internal compliance score (100)', () => {
    const b = makeBaseBuilding();
    const s = extractTruthfulProjectStatus(b);
    expect(s.assessments.architecturalQuality.score).toBe(96);
    expect(s.assessments.architecturalQuality.componentTotal).toBe(96);
    expect(s.assessments.architecturalQuality.totalMatchesComponents).toBe(true);
    expect(s.complianceScore).toBe(100);
    expect(s.assessments.professionalReview.disclaimer).toBe(STATUTORY_DISCLAIMER);

    // Tampered reported total (100) vs pillar sum (96) must expose mismatch & use component sum
    const tampered: Building = {
      ...b,
      qualityScore: { ...b.qualityScore!, totalScore: 100 },
    } as Building;
    const st = extractTruthfulProjectStatus(tampered);
    expect(st.assessments.architecturalQuality.score).toBe(96);
    expect(st.assessments.architecturalQuality.totalMatchesComponents).toBe(false);
    expect(st.assessments.deliveryEligibility.status).toBe('BLOCKED');
  });

  it('2. missing regulatory assessment stays UNASSESSED and prevents ELIGIBLE_FOR_REVIEW', () => {
    const b = makeBaseBuilding();
    const s = extractTruthfulProjectStatus(b, 'RELEASED');
    expect(s.assessments.regulatoryCompliance.status).toBe('UNASSESSED');
    expect(s.assessments.deliveryEligibility.status).not.toBe('ELIGIBLE_FOR_REVIEW');
    expect(s.status).not.toBe('RELEASED');
    expect(s.assessments.professionalReview.status).toBe('PROFESSIONAL_REVIEW_REQUIRED');
  });

  it('3. missing structural calculation stays NOT_VERIFIED even when vertical continuity passes', () => {
    const b = makeBaseBuilding();
    const s = extractTruthfulProjectStatus(b);
    expect(s.assessments.structuralAdequacy.status).toBe('NOT_VERIFIED');
    expect(s.assessments.verticalContinuity.scope).toBe('SLAB_OPENING_CONTINUITY_ONLY');
    expect(s.assessments.deliveryEligibility.status).not.toBe('ELIGIBLE_FOR_REVIEW');
  });

  it('4. passed vertical continuity with failed structural adequacy blocks delivery', () => {
    const b = makeBaseBuilding();
    const hash = canonicalGeometryHash(b);
    const failedStruct: Building = {
      ...b,
      metadata: {
        ...b.metadata,
        structuralAssessment: { overallStatus: 'FAIL', geometryHash: hash },
        udcprReport: { status: 'VERIFIED', rulesChecked: [], geometryHash: hash },
        regulatoryStatus: 'VERIFIED',
      },
    } as unknown as Building;
    const s = extractTruthfulProjectStatus(failedStruct, 'REVIEWED');
    expect(s.assessments.structuralAdequacy.status).toBe('FAIL');
    expect(s.assessments.deliveryEligibility.status).toBe('BLOCKED');
    expect(s.assessments.deliveryEligibility.blockers.some(m => /structural/i.test(m))).toBe(true);
    expect(s.status).toBe('REVIEW_REQUIRED');
  });

  it('5. changed geometry marks prior assessments STALE and blocks delivery', () => {
    const b = makeBaseBuilding();
    const mutated: Building = {
      ...b,
      floors: [
        {
          ...b.floors[0]!,
          rooms: [
            { ...b.floors[0]!.rooms[0]!, boundary: rect(0, 0, 6200, 4000) },
            b.floors[0]!.rooms[1]!,
          ],
        },
      ],
    } as Building;
    const s = extractTruthfulProjectStatus(markComplianceStaleIfAssessed(mutated));
    expect(s.complianceStatus).toBe('STALE');
    expect(s.assessments.architecturalQuality.status).toBe('STALE');
    expect(s.assessments.geometryValidation.status).toBe('STALE');
    expect(s.assessments.deliveryEligibility.status).toBe('BLOCKED');
  });

  it('6. failed parking with high architectural score (96) blocks delivery', () => {
    const b = makeBaseBuilding();
    const withParkingFail: Building = {
      ...b,
      metadata: {
        ...b.metadata,
        areaAssessment: {
          status: 'VERIFIED',
          parking: {
            markedIds: ['P-01'],
            invalidIds: ['P-01'],
            connectedIds: [],
            cars: { required: 4, provided: 0, shortfall: 4 },
            twoWheelers: { required: 4, provided: 0, shortfall: 4 },
          },
        },
      },
    } as unknown as Building;
    const s = extractTruthfulProjectStatus(withParkingFail);
    expect(s.assessments.architecturalQuality.score).toBe(96);
    expect(s.assessments.parkingValidity.status).toBe('FAIL');
    expect(s.assessments.deliveryEligibility.status).toBe('BLOCKED');
  });

  it('7. private balcony reused as refuge with high architectural score blocks delivery', () => {
    const b = makeBaseBuilding();
    const withBadRefuge: Building = {
      ...b,
      floors: [
        {
          ...b.floors[0]!,
          floorUse: 'REFUGE',
          rooms: [
            ...b.floors[0]!.rooms,
            {
              id: 'floor_refuge::balc',
              name: 'Refuge Balcony',
              type: RoomType.BALCONY,
              unitId: 'flat_01',
              boundary: rect(0, 4000, 3000, 3500),
              area: 10.5,
              doors: [],
              windows: [],
              tags: ['refuge:terrace', 'refuge:requires_dedicated_common_access'],
            },
          ],
        },
      ],
    } as unknown as Building;
    const s = extractTruthfulProjectStatus(withBadRefuge);
    expect(s.assessments.architecturalQuality.score).toBe(96);
    expect(s.assessments.fireSafetyAndRefuge.status).toBe('FAIL');
    expect(s.assessments.fireSafetyAndRefuge.privateBalconyRefugeIds).toContain('floor_refuge::balc');
    expect(s.assessments.deliveryEligibility.status).toBe('BLOCKED');
  });

  it('8. draft save and reload preserves exact assessment provenance', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plancraft-p0-0-'));
    try {
      const repo = new LocalProjectRepository(tmpDir);
      const b = makeBaseBuilding('p0-0-save', 'Saved Draft Probe');
      await repo.commitProjectRevision(b.projectId, {
        building: b,
        expectedBaseRevision: 0,
        source: 'manual_save',
      });
      const reloaded = await repo.getProjectSnapshot(b.projectId);
      const s = extractTruthfulProjectStatus(reloaded?.building);
      expect(s.assessments.architecturalQuality.score).toBe(96);
      expect(s.complianceScore).toBe(100);
      expect(s.assessments.regulatoryCompliance.status).toBe('UNASSESSED');
      expect(s.assessments.deliveryEligibility.status).toBe('NOT_VERIFIED');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('9. revision switching preserves distinct per-revision assessments', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plancraft-p0-0-rev-'));
    try {
      const repo = new LocalProjectRepository(tmpDir);
      const rev1 = makeBaseBuilding('p0-0-rev', 'Revision Probe');
      await repo.commitProjectRevision(rev1.projectId, {
        building: rev1,
        expectedBaseRevision: 0,
        source: 'manual_save',
      });
      const rev2Base: Building = {
        ...rev1,
        version: 2,
        qualityScore: {
          ...rev1.qualityScore!,
          totalScore: 80,
          pillars: rev1.qualityScore!.pillars.map((p, i) => (i === 3 ? { ...p, score: 0 } : p)),
        },
        metadata: {
          ...rev1.metadata,
          udcprReport: {
            status: 'VIOLATION',
            rulesChecked: [{ id: 'parking.cars', status: 'VIOLATION', description: 'Shortfall' }],
            geometryHash: canonicalGeometryHash(rev1),
          },
          regulatoryStatus: 'VIOLATION',
        },
      } as unknown as Building;
      await repo.commitProjectRevision(rev2Base.projectId, {
        building: rev2Base,
        expectedBaseRevision: 1,
        source: 'manual_save',
      });
      const s1 = extractTruthfulProjectStatus((await repo.getProjectSnapshot(rev1.projectId, 1))?.building);
      const s2 = extractTruthfulProjectStatus((await repo.getProjectSnapshot(rev1.projectId, 2))?.building);
      expect(s1.assessments.architecturalQuality.score).toBe(96);
      expect(s1.assessments.regulatoryCompliance.status).toBe('UNASSESSED');
      expect(s2.assessments.architecturalQuality.score).toBe(80);
      expect(s2.assessments.regulatoryCompliance.status).toBe('VIOLATION');
      expect(s2.assessments.deliveryEligibility.status).toBe('BLOCKED');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('10. unresolved delivery blocker overrides RELEASED status and keeps blocker visible', () => {
    const b = makeBaseBuilding();
    const withAreaBlock: Building = {
      ...b,
      metadata: {
        ...b.metadata,
        areaAssessment: { status: 'BLOCKED', outcome: 'NO_EXACT_FIT' },
      },
    } as unknown as Building;
    const s = extractTruthfulProjectStatus(withAreaBlock, 'RELEASED');
    expect(s.assessments.deliveryEligibility.status).toBe('BLOCKED');
    expect(s.assessments.deliveryEligibility.blockers.some(m => /area/i.test(m))).toBe(true);
    expect(s.status).toBe('REVIEW_REQUIRED');
    expect(s.assessments.professionalReview.status).toBe('PROFESSIONAL_REVIEW_REQUIRED');
  });

  it('11. no-edit revision save preserves geometryHash and assessment freshness while wall/opening/area edits invalidate it', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plancraft-p0-0-hash-'));
    try {
      const base = makeBaseBuilding('p0-0-hash', 'Hash Freshness Probe');
      const withArea: Building = {
        ...base,
        metadata: {
          ...base.metadata,
          areaAssessment: {
            version: 1,
            revision: 1,
            outcome: 'EXACT',
            status: 'EXACT',
            rows: [{ unitId: 'flat_01', floorId: 'floor_typical_01', measuredMm2: { targetCarpetSqFt: 78_967_584 } }],
          },
        },
      } as unknown as Building;
      const hashRev1 = canonicalGeometryHash(withArea);
      const stamped: Building = {
        ...withArea,
        metadata: {
          ...withArea.metadata,
          complianceReport: { score: 100, canonicalHash: hashRev1, assessedCanonicalHash: hashRev1, stale: false },
          validationReport: { isValid: true, issues: [], geometryHash: hashRev1 },
          scoreProvenance: { geometryHash: hashRev1, stale: false },
          udcprReport: { status: 'NOT_VERIFIED', rulesChecked: [], geometryHash: hashRev1 },
          regulatoryStatus: 'NOT_VERIFIED',
        },
      } as unknown as Building;

      // No-edit save bumps version & areaAssessment.revision only -> must NOT become STALE or BLOCKED
      const noEditRev2: Building = {
        ...stamped,
        version: 2,
        updatedAt: '2026-01-02T00:00:00.000Z',
        metadata: {
          ...stamped.metadata,
          areaAssessment: { ...(stamped.metadata as any).areaAssessment, revision: 2 },
        },
      } as unknown as Building;
      expect(canonicalGeometryHash(noEditRev2)).toBe(hashRev1);
      const sNoEdit = extractTruthfulProjectStatus(noEditRev2);
      expect(sNoEdit.complianceStatus).toBe('ASSESSED');
      expect(sNoEdit.assessments.architecturalQuality.status).toBe('ASSESSED');
      expect(sNoEdit.assessments.geometryValidation.status).toBe('PASS');
      expect(sNoEdit.assessments.regulatoryCompliance.status).toBe('NOT_VERIFIED');
      expect(sNoEdit.assessments.deliveryEligibility.status).toBe('NOT_VERIFIED');

      // Changed wall -> MUST invalidate hash and mark assessments STALE
      const changedWall: Building = {
        ...stamped,
        floors: [{
          ...stamped.floors[0]!,
          walls: [{ id: 'w1', startPoint: { x: 0, y: 0 }, endPoint: { x: 5000, y: 0 }, thickness: 230 }],
        }],
      } as unknown as Building;
      expect(canonicalGeometryHash(changedWall)).not.toBe(hashRev1);
      expect(extractTruthfulProjectStatus(changedWall).complianceStatus).toBe('STALE');

      // Changed opening -> MUST invalidate hash and mark assessments STALE
      const changedOpening: Building = {
        ...stamped,
        floors: [{
          ...stamped.floors[0]!,
          doors: [{ id: 'd1', wallId: 'w1', position: { x: 1000, y: 0 }, width: 900, height: 2100 }],
        }],
      } as unknown as Building;
      expect(canonicalGeometryHash(changedOpening)).not.toBe(hashRev1);
      expect(extractTruthfulProjectStatus(changedOpening).complianceStatus).toBe('STALE');

      // Changed areaAssessment measured row -> MUST invalidate hash and mark assessments STALE
      const changedArea: Building = {
        ...stamped,
        metadata: {
          ...stamped.metadata,
          areaAssessment: {
            ...(stamped.metadata as any).areaAssessment,
            rows: [{ unitId: 'flat_01', floorId: 'floor_typical_01', measuredMm2: { targetCarpetSqFt: 78_967_583 } }],
          },
        },
      } as unknown as Building;
      expect(canonicalGeometryHash(changedArea)).not.toBe(hashRev1);
      expect(extractTruthfulProjectStatus(changedArea).complianceStatus).toBe('STALE');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
