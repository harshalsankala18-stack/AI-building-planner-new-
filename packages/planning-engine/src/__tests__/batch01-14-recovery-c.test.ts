import fs from 'node:fs';
import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { Building } from '@ai-floor-planner/core';
import { measureMarkedParking } from '@ai-floor-planner/geometry-engine';
import {
  auditBuildingServiceRoutes,
  describeWashroomDucts,
} from '../index';
import { serviceStackSites } from '../mep/service-stack-placement';

const REPLAY_DIR =
  'D:/AI-FLOOR-PLANNER-SAAS-main/outputs/Batch-01-14-Recovery-C-20261226-0128/data/replay24';

function loadReplay(name: string): Building {
  const gz = fs.readFileSync(`${REPLAY_DIR}/${name}.json.gz`);
  const j = JSON.parse(zlib.gunzipSync(gz).toString('utf8'));
  return j.building as Building;
}

function clone(v: unknown): any {
  return JSON.parse(JSON.stringify(v));
}

describe('Batch 01.14 Recovery C — Gate A rotated ducts & negative controls', () => {
  for (const name of ['P04', 'P14']) {
    it(`${name}: serviceStackSites & describeWashroomDucts resolve 100% of baths cleanly`, () => {
      const b = loadReplay(name);
      const levels = b.floors
        .filter((f) => f.level >= 0 && f.floorUse !== 'ROOF' && !/TERRACE|ROOF/i.test(f.name))
        .sort((a, c) => a.level - c.level);
      const stacks = b.mepEngineering!.verticalStacks!;
      const sites = serviceStackSites(b, levels, stacks.length);
      expect(sites.length).toBe(stacks.length);

      for (const st of stacks) {
        const hit = sites.find(
          (s) =>
            Math.hypot(s.x + s.w / 2 - st.position.x, s.y + s.h / 2 - st.position.y) <= 1e-3 &&
            Math.abs(s.w - st.widthMm) <= 1e-3 &&
            Math.abs(s.h - st.depthMm) <= 1e-3,
        );
        expect(hit, `Expected world-space site for ${st.id}`).toBeDefined();
      }

      const audit = auditBuildingServiceRoutes(b);
      expect(audit.status).toBe('PASS');
      expect(audit.unresolvedBaths).toBe(0);
      expect(audit.endpointMismatches).toBe(0);
      expect(audit.conflictingPipes).toBe(0);
    });
  }

  for (const shiftMm of [1, 10, 100, 450]) {
    it(`P04 negative control: ${shiftMm} mm world stack displacement fails strictly`, () => {
      const b = clone(loadReplay('P04'));
      const st = b.mepEngineering!.verticalStacks![0]!;
      st.position.x += shiftMm;
      const f1 = b.floors.find((f: any) => f.level === 1)!;
      const ducts = describeWashroomDucts(b, f1);
      expect(ducts.some((d) => d.status === 'unresolved')).toBe(true);
      expect(auditBuildingServiceRoutes(b).status).toBe('FAIL');
    });
  }

  it('P04 negative control: swapped stack widthMm/depthMm fails strictly', () => {
    const b = clone(loadReplay('P04'));
    const st = b.mepEngineering!.verticalStacks![0]!;
    const tmp = st.widthMm;
    st.widthMm = st.depthMm;
    st.depthMm = tmp;
    expect(auditBuildingServiceRoutes(b).status).toBe('FAIL');
  });

  it('P04 negative control: missing stilt collector termination fails strictly', () => {
    const b = clone(loadReplay('P04'));
    const st = b.mepEngineering!.verticalStacks![0]!;
    st.terminatesAtStiltCollector = false;
    expect(auditBuildingServiceRoutes(b).status).toBe('FAIL');
  });

  it('P14 negative control: wrong shaft:serves ownership tag fails strictly', () => {
    const b = clone(loadReplay('P14'));
    for (const fl of b.floors) {
      for (const r of fl.rooms) {
        if (r.architecturalRole === 'SERVICE_SHAFT' && !r.unitId) {
          r.tags = [...(r.tags ?? []).filter((t: string) => !t.startsWith('shaft:serves:')), 'shaft:serves:wrong_unit_99'];
        }
      }
    }
    expect(auditBuildingServiceRoutes(b).status).toBe('FAIL');
  });

  it('P04 negative control: removing upper-floor void cutout fails strictly', () => {
    const b = clone(loadReplay('P04'));
    const f2 = b.floors.find((f: any) => f.level === 2)!;
    f2.voidBoundaries = [];
    for (const r of f2.rooms) {
      if (r.architecturalRole === 'SERVICE_SHAFT' && !r.unitId) {
        r.architecturalRole = undefined;
        r.type = 'storage';
      }
    }
    const ducts = describeWashroomDucts(b, f2);
    expect(ducts.some((d) => d.status === 'unresolved')).toBe(true);
    expect(auditBuildingServiceRoutes(b).status).toBe('FAIL');
  });
});

describe('Batch 01.14 Recovery C — Gate B access & oriented parking connectivity', () => {
  it('P13 uses explicit SHARED_BIDIRECTIONAL_GATE inside 7,000 mm stem with zero overlap', () => {
    const b = loadReplay('P13');
    const alloc = (b.metadata as any).accessAllocation;
    expect(alloc?.mode).toBe('SHARED_BIDIRECTIONAL_GATE');
    expect(alloc?.separateEntryExitFeasible).toBe(false);
    expect(alloc?.securityCabinPlacement).toBe('INTERIOR_STEM_OFFSET');
    const shared = (b.site.accessPoints ?? []).find((a) => a.id === 'acc_main_shared_gate');
    expect(shared).toBeDefined();
    expect(shared!.width).toBe(5000);
    expect(shared!.position.x - shared!.width / 2).toBeGreaterThanOrEqual(25000 + 300);
    expect(shared!.position.x + shared!.width / 2).toBeLessThanOrEqual(32000 - 300);
    const pm = measureMarkedParking(b);
    expect(pm.markedIds.length).toBe(32);
    expect(pm.connectedIds.length).toBe(32);
  });

  it('P14 rotated parking negative control: disconnecting driveway zones drops connected count to 0', () => {
    const b = clone(loadReplay('P14'));
    const ok = measureMarkedParking(b);
    expect(ok.connectedIds.length).toBe(32);
    b.site.siteZones = (b.site.siteZones ?? []).filter((z: any) => z.regulatoryUse !== 'DRIVEWAY');
    const broken = measureMarkedParking(b);
    expect(broken.connectedIds.length).toBe(0);
  });

  it('P10 rotated parking negative control: removing gate connector disconnects all 32 bays', () => {
    const b = clone(loadReplay('P10'));
    const ok = measureMarkedParking(b);
    expect(ok.connectedIds.length).toBe(32);
    b.site.siteZones = (b.site.siteZones ?? []).filter((z: any) => !z.id.includes('gate_conn'));
    const broken = measureMarkedParking(b);
    expect(broken.connectedIds.length).toBe(0);
  });
});
