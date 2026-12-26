import {
  effectiveParcelSetbacks,
  validateAndNormalizeParcel,
  canonicalGeometryHash,
  type Building,
  type MultiSheetApartmentConfig,
} from '@ai-floor-planner/core';
import {
  computeParcelBuildableRegions,
  findRigidPlacementForPolygonsInParcel,
} from '@ai-floor-planner/geometry-engine';
import {
  applyRigidTransformToBuilding,placeInInscribedSpan,
  floorFootprintPolygons,
  verifyApartmentOwnershipConsistency,
  verifyBuildingInParcel,
  withAreaAssessment,
  evaluateDesign,
  evaluateUDCPRCompliance,
} from '@ai-floor-planner/planning-engine';

export function prepareLocalSite(input: MultiSheetApartmentConfig) {
  const raw =
    input.parcel ??
    input.siteParcel ??
    (input.plotBoundary && {
      outerMm: input.plotBoundary.points,
      northVectorXY: (input as { northVectorXY?: [number, number] }).northVectorXY,
    });
  if (!raw) return undefined;
  const checked = validateAndNormalizeParcel(raw, {
    declaredPlotAreaSqm: input.regulatoryContext?.plotAreaSqm,
    declaredPlotWidthMm: input.plotWidthMm,
    declaredPlotDepthMm: input.plotDepthMm,
    defaultSetbacks: input.setbacksMm,
    defaultRoadFacing: input.roadAccessSides?.[0],
    defaultRoadWidthMm: input.roadWidthMm,
  });
  const parcel = checked.parcel;
  if (!checked.valid || !parcel)
    throw new Error(checked.issues.map((i) => i.message).join(' ') || 'Invalid site boundary.');
  const buildable = computeParcelBuildableRegions(parcel);
  if (buildable.empty) throw new Error('No buildable region remains after setbacks and exclusions.');
  const config = {
    ...input,
    plotWidthMm: parcel.bboxMm.width,
    plotDepthMm: parcel.bboxMm.height,
    setbacksMm: effectiveParcelSetbacks(parcel, input.setbacksMm),
  };
  return { config, parcel, buildable };
}

// No network fallback. Never offer an unplaced rectangular draft for a surveyed site.
export function placeLocalSite(source: Building, site: NonNullable<ReturnType<typeof prepareLocalSite>>,span?:Parameters<typeof placeInInscribedSpan>[3]) {
  const { parcel, buildable } = site;
  const check = (placed: Building) => {
    if (
      !verifyBuildingInParcel(placed, parcel).allInside ||
      !verifyApartmentOwnershipConsistency(placed).consistent
    )
      return;
    const building = withAreaAssessment(placed);
    const validation = evaluateDesign(building);
    if (!validation.geometryHealthy) return;
    const udcprReport = evaluateUDCPRCompliance(building);
    if (udcprReport.status === 'VIOLATION') return;
    return {
      building,
      udcprReport,
      regulatoryStatus: udcprReport.status,
      validationReport: {
        ...validation,
        isValid: true,
        issues: validation.warnings,
        geometryHash: canonicalGeometryHash(building),
      },
    };
  };
  if(span){
    const transformed=placeInInscribedSpan(source,parcel,buildable.regions,span);
    const result=transformed&&check(transformed);
    if(!result||result.building.metadata.areaAssessment?.status==='BLOCKED')
      throw Error('No verified adaptive placement in this region.');
    return result;
  }
  if (
    parcel.isAxisAlignedRectangle &&
    parcel.bboxMm.x === 0 &&
    parcel.bboxMm.y === 0 &&
    Math.abs(parcel.northAngleDeg) <= 0.01
  ) {
    const zero = { x: 0, y: 0 };
    const attached = check(applyRigidTransformToBuilding(source, parcel, buildable.regions, zero, 0, zero));
    if (attached) return attached;
  }
  const fit = findRigidPlacementForPolygonsInParcel(
    source.floors.flatMap((f) => floorFootprintPolygons(f)),
    parcel,
    buildable.regions,
    { allowRotation: true, requireRoadAccess: true },
  );
  if (fit) {
    const candidate = check(
      applyRigidTransformToBuilding(
        source,
        parcel,
        buildable.regions,
        fit.pivotMm,
        fit.angleRad,
        fit.translateMm,
      ),
    );
    if (candidate) return candidate;
  }
  throw new Error(
    'No verified placement was found in the checked survey regions. Review the setbacks or building programme.',
  );
}
