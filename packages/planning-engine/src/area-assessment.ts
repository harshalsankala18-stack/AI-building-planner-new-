import {
  APARTMENT_AREA_POLICY, AreaFraction, signedAreaDifference, AREA_FIELDS, MM2_PER_SQ_FT, auditPlanHeights,
  type AreaAssessment, type AreaCheck, type AreaRequirements, type Building, type FloorAreaEvidence,
} from '@ai-floor-planner/core';
import { computeReraAreaStatement } from './rera-area-engine';
import { createFlatAreaMeasurer, generateApartmentWalls, measureApartmentAreaLedger } from '@ai-floor-planner/geometry-engine';
import { validateApartmentClosure } from '@ai-floor-planner/constraint-engine';
import { multiExactFamily, isMeasuredFamily } from './apartment/exact-apartment';

import { floorBudget, parkingEvidence } from './apartment/efficiency';

const zero = AreaFraction.of(0);
const reconciled = (a: number, b: number) => Math.abs(a - b) < 0.001;

/** Always remeasure the canonical model. The ledger checks conservation independently
 * of the apartment sweep. No dimensional tolerance is applied to a supplied target.
 */
export function assessAreas(building: Building, requirements: AreaRequirements): AreaAssessment {
  const rows: AreaCheck[] = [];
  const evidence: FloorAreaEvidence[] = [];
  const budgets: ReturnType<typeof floorBudget>[] = [];
  const constructed = isMeasuredFamily(building.metadata?.generationReport?.selectedFamily);
  const issues: string[] = [];
  const floors = building.floors.filter(f => f.floorUse === 'RESIDENTIAL').sort((a,b) => a.level - b.level);
  if (!floors.length || floors.length !== requirements.floors ||
      floors.some(f => !f.id || !Number.isSafeInteger(f.level)) ||
      new Set(floors.map(f => f.id)).size !== floors.length ||
      new Set(floors.map(f => f.level)).size !== floors.length) {
    issues.push('Residential floors differ from the brief.');
  }
  if (!requirements.units.length || new Set(requirements.units.map(u => u.areaId)).size !== requirements.units.length ||
      requirements.units.some((u,i) => u.unitIndex !== i + 1 || !u.areaId ||
        !['mandatory','preferred','flexible'].includes(u.priority) ||
        (requirements.mode !== 'auto_built_up' && u.targetCarpetSqFt === undefined) ||
        AREA_FIELDS.some(k => u[k] !== undefined && (!Number.isFinite(u[k]) || u[k]! <= 0)))) {
    issues.push('Missing or inconsistent apartment requirements.');
  }
  const briefValid = issues.length === 0;
  // Rigid Euclidean placements preserve every wall length, opening, and area exactly.
  // Pull each floor back through the exact inverse rigid transform so the exact
  // rational orthogonal sweep re-measures the actual placed building without IEEE-754
  // rotation artifacts. Any real 1+ mm edit in world space stays un-snapped and fails.
  const ptMeta = (building.metadata as { placementTransform?: { pivotMm: { x: number; y: number }; angleRad: number; translateMm: { x: number; y: number } } } | undefined)?.placementTransform;
  const unplaceFloor = (fl: typeof floors[number]): typeof floors[number] => {
    if (!ptMeta) return fl;
    const { pivotMm, angleRad, translateMm } = ptMeta;
    const c = Math.cos(-angleRad);
    const s = Math.sin(-angleRad);
    const snap = (v: number) => (Math.abs(v - Math.round(v)) < 1e-3 ? Math.round(v) : v);
    const inv = (p: { x: number; y: number }) => {
      const dx = p.x - translateMm.x - pivotMm.x;
      const dy = p.y - translateMm.y - pivotMm.y;
      return {
        x: snap(pivotMm.x + dx * c - dy * s),
        y: snap(pivotMm.y + dx * s + dy * c),
      };
    };
    const invPoly = (poly: { points: readonly { x: number; y: number }[] }) => ({ points: poly.points.map(inv) });
    return {
      ...fl,
      boundary: invPoly(fl.boundary),
      ...(fl.envelopeBoundary ? { envelopeBoundary: invPoly(fl.envelopeBoundary) } : {}),
      ...(fl.voidBoundaries ? { voidBoundaries: fl.voidBoundaries.map(invPoly) } : {}),
      ...(fl.apartmentUnits ? { apartmentUnits: fl.apartmentUnits.map(u => ({ ...u, boundary: invPoly(u.boundary) })) } : {}),
      rooms: fl.rooms.map(r => {
        const boundary = invPoly(r.boundary);
        const xs = boundary.points.map(p => p.x);
        const ys = boundary.points.map(p => p.y);
        const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
        return { ...r, boundary, x: minX, y: minY, width: maxX - minX, height: maxY - minY };
      }),
      walls: fl.walls.map(w => ({ ...w, startPoint: inv(w.startPoint), endPoint: inv(w.endPoint) })),
      doors: fl.doors.map(d => ({ ...d, position: inv(d.position) })),
      windows: fl.windows.map(w => ({ ...w, position: inv(w.position) })),
      stairs: fl.stairs.map(st => ({ ...st, boundary: invPoly(st.boundary) })),
    };
  };
  const measureFlatAreaComponents = createFlatAreaMeasurer();
  for (const rawFloor of floors) {
    const floor = unplaceFloor(rawFloor);
    const start = issues.length;
    const issue = (text: string) => issues.push(floor.name + ' — ' + text);
    let ledger: ReturnType<typeof measureApartmentAreaLedger>;
    let measured: ReturnType<typeof measureFlatAreaComponents>;
    try {
      ledger = measureApartmentAreaLedger(floor);
      measured = measureFlatAreaComponents(floor, constructed);
      if (constructed) {
        // Removing an eligible partition can preserve the carpet total. Check
        // the underlying physical edges as well as the numerical result.
        const expected = generateApartmentWalls(floor.rooms, floor.id, floor.boundary, true);
        // Stair coordination intentionally opens a common landing wall.
        // Compare every edge, but only enforce the dwelling boundary profile here.
        const curvedBalconyIds = new Set(
          floor.rooms
            .filter(r => r.type === 'balcony' && (r.balconyCurve?.arcBulgeMm ?? 0) > 0)
            .map(r => r.id),
        );
        const signature = (w: typeof floor.walls[number]) => {
          const isCurvedParapet =
            w.wallCurve === 'arc_chord' &&
            w.wallUse === 'BALCONY' &&
            w.boundaryRole === 'PARAPET' &&
            w.roomIds.length === 1 &&
            curvedBalconyIds.has(w.roomIds[0]!);
          const isExpectedBalconyEdge =
            w.roomIds.length === 1 && curvedBalconyIds.has(w.roomIds[0]!);
          const edgeKey = [
            `${w.startPoint.x},${w.startPoint.y}`,
            `${w.endPoint.x},${w.endPoint.y}`,
          ].sort();
          return JSON.stringify([
            edgeKey[0], edgeKey[1],
            [...w.roomIds].sort(),
            isCurvedParapet || (curvedBalconyIds.size > 0 && isExpectedBalconyEdge && w.wallUse === 'PARAPET')
              ? 'BALCONY_EDGE'
              : w.wallUse,
            isCurvedParapet || (curvedBalconyIds.size > 0 && isExpectedBalconyEdge && w.unitIds?.length && w.boundaryRole === 'PARAPET')
              ? 'BALCONY_ROLE'
              : (w.unitIds?.length ? w.boundaryRole : undefined),
          ]);
        };
        const actual = new Set(floor.walls.map(signature));
        if (actual.size !== floor.walls.length || expected.length !== actual.size ||
            expected.some(w => !actual.has(signature(w)))) issue('Missing or inconsistent apartment wall geometry.');
        for (const problem of validateApartmentClosure({ ...building, floors:[floor] }).issues) {
          if (problem.severity === 'error') issue(problem.code + ' ' + problem.message);
        }
        for (const room of floor.rooms) {
          if (room.unitId && ['bedroom','living','kitchen','dining','bathroom','study'].includes(room.type) &&
              !floor.windows.some(w => w.roomId === room.id && !w.fixedOnly && w.type !== 'fixed' && w.height > 0)) {
            issue('Missing operable opening for ' + room.name + '.');
          }
        }
      }
    } catch (error) {
      issue('Cannot measure this floor. ' + (error instanceof Error ? error.message : 'Invalid geometry.'));
      continue;
    }
    const units = floor.apartmentUnits ?? [];
    if (units.length !== requirements.units.length || new Set(units.map(u => u.id)).size !== units.length) {
      issue('Apartment count or identity differs from the brief.');
    }
    for (const problem of measured.issues) issue(problem);
    if (!ledger.supported || !reconciled(ledger.delta, 0) || !reconciled(ledger.gross, measured.gross.value()) ||
        !reconciled(ledger.void, measured.voids.value())) issue('Floor area reconciliation failed.');
    if (!(ledger.unassigned < 0.001)) issue('Unassigned floor area.');
    if (!(ledger.overlap < 0.001 && ledger.roomVoidOverlap < 0.001)) issue('Overlapping room or void areas.');
    const needsFullOrthogonal = requirements.units.some(u =>
      u.targetBuiltUpSqFt !== undefined || u.targetSuperBuiltUpSqFt !== undefined);
    const hasCurvedOutdoorBalcony = floor.rooms.some(r => r.type === 'balcony' && (r.balconyCurve?.arcBulgeMm ?? 0) > 0);
    const exactInteriorAllowed = !needsFullOrthogonal && hasCurvedOutdoorBalcony && measured.interiorOrthogonal;
    if (!measured.orthogonal && !exactInteriorAllowed && requirements.units.some(u => u.targetCarpetSqFt !== undefined)) {
      issue('Angled edges are measured numerically. Exact area verification requires an exact intersection calculation.');
    }
    let total = zero;
    for (const [id, c] of measured.components) {
      if (!reconciled(c.boundary.value(), ledger.unitBuiltUp[id]!)) issue('Boundary mismatch for ' + id + '.');
      total = total.add(c.boundary.sub(c.voidInside));
    }
    const pool = measured.gross.sub(measured.voids).sub(total);
    const shareable = total.compare(zero) > 0 && pool.compare(zero) >= 0;
    if (!shareable) issue('Common share cannot be reconciled.');
    let allocated = zero;
    const floorRows: AreaCheck[] = [];
    for (const request of requirements.units) {
      const unitId = 'flat_' + String(request.unitIndex).padStart(2, '0');
      const unit = units.find(u => u.id === unitId);
      // Never match by polygon order, BHK or area. Two 850s can belong to
      // different buyers. An older model may predate the explicit binding.
      const bound = building.metadata?.generationReport?.selectedFamily === multiExactFamily;
      if ((bound || unit?.areaId !== undefined) && unit?.areaId !== request.areaId ||
          (bound || unit?.unitIndex !== undefined) && unit?.unitIndex !== request.unitIndex) {
        issue('Apartment identity differs from the brief for ' + unitId + '.');
      }
      const c = measured.components.get(unitId);
      const carpet = c?.usable.add(c.partitions);
      const built = c?.boundary.sub(c.voidInside);
      const share = built && shareable ? pool.mul(built).div(total) : undefined;
      const gross = share && built?.add(share);
      if (share) allocated = allocated.add(share);
      const values = { targetCarpetSqFt: carpet, targetBuiltUpSqFt: built, targetSuperBuiltUpSqFt: gross };
      const differencesSqFt: AreaCheck['differencesSqFt'] = {};
      let status: AreaCheck['status'] = request.targetCarpetSqFt === undefined ? 'MEASURED' : 'EXACT';
      for (const key of AREA_FIELDS) {
        const target = request[key], value = values[key];
        if (target === undefined || !Number.isFinite(target) || !value) continue;
        const difference = signedAreaDifference(value, target);
        differencesSqFt[key] = difference;
        if (difference !== 0) status = 'MISSED';
      }
      if (!unit || unit.unitType !== request.bhkType || !carpet || !built || !gross ||
          carpet.compare(zero) <= 0 || carpet.compare(built) > 0 || !Number.isFinite(gross.value())) {
        issue(request.areaId + ' has inconsistent ownership, type or measurements.');
      }
      floorRows.push({
        apartmentKey: floor.id + '/' + request.areaId,
        exclusiveOutdoorMm2: c?.outdoor.value() ?? 0, floorId: floor.id, level: floor.level, unitId, request,
        measuredMm2: {
          targetCarpetSqFt: carpet?.value() ?? null, targetBuiltUpSqFt: built?.value() ?? null,
          targetSuperBuiltUpSqFt: gross?.value() ?? null,
        },
        differencesSqFt, status,
        breakdown: {
          boundaryMm2: c?.boundary.value() ?? null, excludedVoidMm2: c?.voidInside.value() ?? null,
          usableInteriorMm2: c?.usable.value() ?? null, internalPartitionsMm2: c?.partitions.value() ?? null,
            ...(constructed && floor.columns?.length && c ? {
              columnProjectionMm2: c.columnProjection.value(),
              clearInteriorMm2: c.usable.sub(c.columnProjection).value(),
            } : {}),
          allocatedCommonMm2: share?.value() ?? null, exactSuperBuiltUpMm2: gross?.fraction() ?? null,
        },
      });
    }
    if (allocated.compare(pool) !== 0) issue('Allocated shares do not equal the floor common pool.');
    const verified = briefValid && issues.length === start;
    if (verified && shareable) {
      let indoor = zero, outdoor = zero;
      for (const c of measured.components.values()) {
        indoor = indoor.add(c.usable).add(c.partitions);
        outdoor = outdoor.add(c.outdoor);
      }
      if (indoor.compare(zero)>0) budgets.push(floorBudget(floor.id,indoor,total,pool,outdoor,requirements));
    }
    evidence.push({
      floorId: floor.id, level: floor.level, geometry: measured.orthogonal ? 'ORTHOGONAL_DECIMAL' : 'PLANAR_NUMERIC',
      grossMm2: ledger.gross, voidMm2: ledger.void, deltaMm2: ledger.delta, unassignedMm2: ledger.unassigned,
      overlapMm2: ledger.overlap, roomVoidOverlapMm2: ledger.roomVoidOverlap,
      builtUpMm2: total.value(), commonPoolMm2: shareable ? pool.value() : null,
      attributedCommonMm2: shareable ? allocated.value() : null, verified,
    });
    for (const row of floorRows) rows.push(verified ? row : { ...row, status: 'UNVERIFIED' });
  }
  const missed = rows.filter(r => r.status === 'MISSED');
  const outcome = issues.length ? 'NOT_VERIFIED' : missed.some(r => r.request.priority === 'mandatory')
    ? 'SEARCH_EXHAUSTED' : missed.length ? 'ADVISORY' : requirements.mode === 'auto_built_up' ? 'AUTOMATIC' : 'EXACT';
  return {
    floorBudgets: budgets,
    ...(constructed || requirements.efficiency ? {parking: parkingEvidence(building, requirements,
      issues.length ? [] : rows.map(r=>r.measuredMm2.targetCarpetSqFt!))} : {}),
    version: 1, revision: building.version, policy: APARTMENT_AREA_POLICY, floors: evidence, rows, issues, outcome,
    status: outcome === 'NOT_VERIFIED' || outcome === 'SEARCH_EXHAUSTED' ? 'BLOCKED' : outcome,
  };
}

/** Applied after final synthesis on both generation paths. The exact carpet
 * verdict remains visible even when a separate delivery constraint fails. */
export function apartmentBudgetFailure(report?: AreaAssessment, req?: AreaRequirements): string | undefined {
  const e = req?.efficiency;
  if (e?.maxLoadingPct !== undefined && e.loadingPriority === 'mandatory' &&
      (report?.floorBudgets?.length !== req?.floors || !report?.floorBudgets?.every(b=>b.status==='WITHIN_LIMIT'))) {
    return 'The mandatory floor loading limit could not be verified or met.';
  }
  const p = report?.parking;
  if (p?.coordination?.status==='BLOCKED') return p.coordination.issues.join(' ');
  if (p?.status === 'SHORTFALL' || p?.status === 'CONFLICT' ||
    (e?.minimumCars ?? 0) > (p?.cars.marked ?? 0) ||
    (e?.minimumTwoWheelers ?? 0) > (p?.twoWheelers.marked ?? 0)) {
    return 'Marked parking is insufficient or obstructed. Review the bay inventory and parking requirements.';
  }
}

export function withAreaAssessment(building: Building, requirements = building.metadata.generationBrief?.areaRequirements): Building {
  if (!requirements) return building;
  const areaAssessment = assessAreas(building, requirements);
  const generationBrief = building.metadata.generationBrief;
  const statement = computeReraAreaStatement(building);
  const flats = areaAssessment.rows.flatMap(row => {
    const m = row.measuredMm2;
    if (!m.targetCarpetSqFt || !m.targetBuiltUpSqFt || !m.targetSuperBuiltUpSqFt) return [];
    const carpet = row.status === 'EXACT'
      ? AreaFraction.of(m.targetCarpetSqFt).div(AreaFraction.of(MM2_PER_SQ_FT)).value()
      : m.targetCarpetSqFt / MM2_PER_SQ_FT;
    const built = m.targetBuiltUpSqFt / MM2_PER_SQ_FT;
    const gross = m.targetSuperBuiltUpSqFt / MM2_PER_SQ_FT;
    const outdoor = row.exclusiveOutdoorMm2 / MM2_PER_SQ_FT;
    return [{
      floorId: row.floorId, unitId: row.unitId, areaId: row.request.areaId, apartmentKey: row.apartmentKey,
      flatNumber: row.level === 0 ? 'G' + String(row.request.unitIndex).padStart(2, '0')
        : String(row.level * 100 + row.request.unitIndex),
      floorLabel: building.floors.find(f => f.id === row.floorId)!.name,
      bhkType: row.request.bhkType, reraCarpetSqft: carpet, reraCarpetSqm: m.targetCarpetSqFt / 1e6,
      builtUpSqft: built, superBuiltUpSqft: gross, exclusiveBalconySqft: outdoor,
      externalWallAllowanceSqft: Math.max(0, built - carpet - outdoor), commonAreaShareSqft: gross - built,
      loadingPct: 100 * (gross / carpet - 1), carpetEfficiencyPct: 100 * carpet / gross,
    }];
  });
  const reraAreaStatement = { ...statement, flats,
    totalReraCarpetSqft: flats.reduce((sum,f) => sum + f.reraCarpetSqft,0),
    totalBuiltUpSqft: flats.reduce((sum,f) => sum + f.builtUpSqft,0),
    totalSuperBuiltUpSqft: flats.reduce((sum,f) => sum + f.superBuiltUpSqft,0),
    averageLoadingPct: flats.reduce((sum,f) => sum + f.loadingPct,0) / Math.max(1,flats.length),
  };
  return { ...building, metadata: { ...building.metadata, areaAssessment, reraAreaStatement,
    heightAudit: auditPlanHeights(building),
    generationBrief: { source: 'DETERMINISTIC', units: requirements.units, ...generationBrief, areaRequirements: requirements },
  } };
}
