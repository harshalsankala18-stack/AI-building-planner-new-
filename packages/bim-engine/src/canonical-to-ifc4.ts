import { getStaircaseStyle, type Building } from '@ai-floor-planner/core';
import type { StructuralEvaluationResult } from '@ai-floor-planner/structural-engine';
import { computeModelStats, openModel } from '@ifc-lite/sdk/headless';
import { verifyIfcWithIfcLite } from './ifc-verify.js';
export { verifyIfcWithIfcLite } from './ifc-verify.js';
import { deriveProjectNamespaceUuid, uuidv5ToIfcGlobalId } from './global-id.js';
import type {
  BimCurrencyCode,
  BimElementMeta,
  BimPoint3D,
  Boq5dLineItem,
  BwicSleeveItem,
  IfcDistributionPortMeta,
  IfcDistributionSystemMeta,
  IfcRelConnectsPortsMeta,
  IfcVerificationReport,
  ImportedIfcElement,
  ImportedIfcModel,
  IndianCodeRegime,
  MepSystem3DModel,
} from './types.js';

const SOLVER_PORT_URL = process.env.STRUCTURAL_SOLVER_URL || 'http://127.0.0.1:8100';

function r3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function r2(n: number): number {
  return Math.round(n * 100) / 100;
}

function boxMetrics(minMm: BimPoint3D, maxMm: BimPoint3D) {
  const dx = Math.max(0.01, (maxMm[0] - minMm[0]) / 1000);
  const dy = Math.max(0.01, (maxMm[1] - minMm[1]) / 1000);
  const dz = Math.max(0.01, (maxMm[2] - minMm[2]) / 1000);
  return {
    volumeM3: Math.max(0.001, r3(dx * dy * dz)),
    areaM2: Math.max(0.001, r3(Math.max(dx * dy, Math.max(dx, dy) * dz))),
    lengthM: r3(Math.max(dx, dy, dz)),
  };
}

type SlabFootprint = NonNullable<BimElementMeta['footprintMm']>;

/** A clipped slab may be several disjoint solids. Its bounding box is never a quantity. */
function slabMetrics(plate: SlabFootprint, depthMm: number, id: string) {
  const invalid = () => new Error(`Invalid structural footprint or depth for slab ${id}`);
  if (!plate.length || !Number.isFinite(depthMm) || depthMm <= 0) throw invalid();
  let netMm2 = 0;
  for (const polygon of plate) {
    let componentMm2 = 0;
    for (const [index, ring] of polygon.entries()) {
      if (ring.length < 3) throw invalid();
      const [ox, oy] = ring[0]!;
      let twiceArea = 0;
      for (const [i, [x, y]] of ring.entries()) {
        const [u, v] = ring[(i + 1) % ring.length]!;
        twiceArea += (x - ox) * (v - oy) - (y - oy) * (u - ox);
      }
      if (!Number.isFinite(twiceArea) || !twiceArea) throw invalid();
      componentMm2 += (index === 0 ? 1 : -1) * Math.abs(twiceArea) / 2;
    }
    if (componentMm2 <= 0) throw invalid();
    netMm2 += componentMm2;
  }
  return { areaM2: netMm2 / 1e6, volumeM3: netMm2 * depthMm / 1e9 };
}

function buildStoryMap(building: Building, structural: StructuralEvaluationResult) {
  return building.floors.map((floor, fi) => {
    const st = structural.stories[fi];
    const topMm = st ? Math.round(st.elevationM * 1000) : (fi + 1) * (floor.floorHeight || 3000);
    const prevTopMm =
      fi > 0 && structural.stories[fi - 1]
        ? Math.round(structural.stories[fi - 1]!.elevationM * 1000)
        : fi * (floor.floorHeight || 3000);
    return {
      storyIndex: fi,
      storyId: floor.id || `L${floor.level}`,
      storyName: floor.name || `Level ${fi + 1}`,
      baseMm: prevTopMm,
      topMm,
      heightMm: Math.max(2400, topMm - prevTopMm),
    };
  });
}

/**
 * Extracts unified multi-discipline BIM elements (Architecture + Structure + MEP + Fire + Approved BWIC Voids)
 * using deterministic UUIDv5 22-char IFC4 GlobalIds keyed strictly by stable entity identity
 * (never mutable thickness, offset, coordinate, or total floor count).
 */
export function collectFederatedBimElements(
  building: Building,
  structural: StructuralEvaluationResult,
  mep: MepSystem3DModel,
  approvedSleeves: readonly BwicSleeveItem[] = [],
): readonly BimElementMeta[] {
  const elements: BimElementMeta[] = [];
  const stories = buildStoryMap(building, structural);
  const projectNs = deriveProjectNamespaceUuid(building.id || building.projectId || 'vanto');

  // 1. Structural RCC & Composite Elements (Columns, Beams, Shear Walls, Slabs, Footings, Bored Piles)
  for (const el of structural.structural3dModel.concreteElements) {
    const isPile = el.memberType === 'FOOTING' && el.foundationKind === 'PILE';
    const ifcClass =
      el.memberType === 'COLUMN'
        ? 'IfcColumn'
        : el.memberType === 'BEAM'
          ? 'IfcBeam'
          : el.memberType === 'SHEAR_WALL'
            ? 'IfcWall'
            : el.memberType === 'SLAB'
              ? 'IfcSlab'
              : isPile
                ? 'IfcPile'
                : 'IfcFooting';

    const psetName =
      ifcClass === 'IfcColumn'
        ? 'Pset_ColumnCommon'
        : ifcClass === 'IfcBeam'
          ? 'Pset_BeamCommon'
          : ifcClass === 'IfcWall'
            ? 'Pset_WallCommon'
            : ifcClass === 'IfcSlab'
              ? 'Pset_SlabCommon'
              : ifcClass === 'IfcPile'
                ? 'Pset_PileCommon'
                : 'Pset_FootingCommon';

    const m = boxMetrics(el.minMm, el.maxMm);
    const footprintMm = el.memberType === 'SLAB' ? el.footprintMm : undefined;
    if (footprintMm) Object.assign(m, slabMetrics(footprintMm, el.maxMm[2] - el.minMm[2], el.id));
    const shapeProfile = isPile ? 'CIRCLE' : (el.columnShapeProfile ?? 'RECT');
    elements.push({
      id: el.id,
      globalId: uuidv5ToIfcGlobalId(projectNs, `STRUCT:${el.memberType}:${el.id}`),
      ifcClass,
      discipline: 'STRUCT',
      name: `${el.memberType} ${el.id}`,
      storyIndex: el.storyIndex,
      storyName: el.storyName,
      minMm: el.minMm,
      maxMm: el.maxMm,
      ...(footprintMm ? { footprintMm } : {}),
      ...m,
      material:
        el.columnShapeProfile === 'CFST' || el.columnShapeProfile === 'SRC_I'
          ? `${structural.concreteGrade} + Structural Steel (${structural.columnType})`
          : `${structural.concreteGrade} RCC (${structural.steelGrade})`,
      psets: {
        [psetName]: {
          Reference: el.id,
          IsExternal: el.memberType === 'SHEAR_WALL',
          LoadBearing: true,
          Status: el.status,
          DcRatio: el.dcRatio,
          ShapeProfile: shapeProfile,
          ColumnSectionType: structural.columnType,
          FramingSystem: structural.framingSystem,
          FoundationSystem: structural.foundationSummary?.selectedType ?? 'isolated_pad',
          Summary: el.summary,
        },
        Qto_StructuralQuantities: {
          NetVolumeM3: m.volumeM3,
          ConcreteGrade: structural.concreteGrade,
        },
      },
    });
  }

  // 2. Architectural Elements (Walls, Doors, Windows, Stairs, Spaces) — keyed stably by floor.id + entity.id
  for (let fi = 0; fi < building.floors.length; fi++) {
    const floor = building.floors[fi]!;
    const st = stories[fi]!;
    const fKey = floor.id || `L${floor.level}`;

    for (const wall of floor.walls) {
      const halfT = Math.max(50, (wall.thickness || 150) / 2);
      const minX = Math.min(wall.startPoint.x, wall.endPoint.x) - halfT;
      const maxX = Math.max(wall.startPoint.x, wall.endPoint.x) + halfT;
      const minY = Math.min(wall.startPoint.y, wall.endPoint.y) - halfT;
      const maxY = Math.max(wall.startPoint.y, wall.endPoint.y) + halfT;
      const h = wall.heightMm ?? st.heightMm;
      const minMm: BimPoint3D = [Math.round(minX), Math.round(minY), st.baseMm];
      const maxMm: BimPoint3D = [Math.round(maxX), Math.round(maxY), st.baseMm + h];
      const m = boxMetrics(minMm, maxMm);
      const lenM = r2(Math.hypot(wall.endPoint.x - wall.startPoint.x, wall.endPoint.y - wall.startPoint.y) / 1000);
      const wallRoleLabel =
        wall.wallUse === 'EXTERNAL' || wall.type === 'external'
          ? 'Exterior Wall'
          : wall.loadBearing
            ? 'Load-Bearing Wall'
            : 'Interior Partition Wall';
      elements.push({
        id: wall.id,
        globalId: uuidv5ToIfcGlobalId(projectNs, `WALL:${fKey}:${wall.id}`),
        ifcClass: 'IfcWall',
        discipline: 'ARCH',
        name: `${wallRoleLabel} (${Math.round(wall.thickness || 150)}mm · ${lenM}m · ${st.storyName})`,
        storyIndex: fi,
        storyName: st.storyName,
        minMm,
        maxMm,
        volumeM3: m.volumeM3,
        areaM2: r2(lenM * (h / 1000)),
        lengthM: lenM,
        material: wall.material || 'AAC Block / Clay Brick Masonry',
        psets: {
          Pset_WallCommon: {
            Reference: wall.id,
            IsExternal: wall.wallUse === 'EXTERNAL' || String(wall.type).toUpperCase().includes('EXT'),
            LoadBearing: Boolean(wall.loadBearing),
            WallUse: wall.wallUse ?? 'INTERNAL_PARTITION',
            ThicknessMm: wall.thickness,
          },
        },
      });
    }

    for (const door of floor.doors) {
      const w = door.widthMm ?? door.width ?? 900;
      const h = door.heightMm ?? door.height ?? 2100;
      const minMm: BimPoint3D = [Math.round(door.position.x - w / 2), Math.round(door.position.y - 75), st.baseMm];
      const maxMm: BimPoint3D = [Math.round(door.position.x + w / 2), Math.round(door.position.y + 75), st.baseMm + h];
      const m = boxMetrics(minMm, maxMm);
      elements.push({
        id: door.id,
        globalId: uuidv5ToIfcGlobalId(projectNs, `DOOR:${fKey}:${door.id}`),
        ifcClass: 'IfcDoor',
        discipline: 'ARCH',
        name: `Door ${door.id} (${Math.round(w)}x${Math.round(h)})`,
        storyIndex: fi,
        storyName: st.storyName,
        minMm,
        maxMm,
        ...m,
        material: door.materialId || 'Teak / Flush Timber',
        psets: {
          Pset_DoorCommon: {
            Reference: door.id,
            IsExternal: door.placement === 'exterior',
            WidthMm: w,
            HeightMm: h,
            FireRating:
              String(door.type).toUpperCase().includes('ENTRY') || String(door.type).toUpperCase().includes('MAIN')
                ? '60 min'
                : 'None',
          },
        },
      });
    }

    for (const win of floor.windows) {
      const w = win.widthMm ?? win.width ?? 1500;
      const h = win.heightMm ?? win.height ?? 1200;
      const sill = win.sillHeightMm ?? win.sillHeight ?? 900;
      const minMm: BimPoint3D = [Math.round(win.position.x - w / 2), Math.round(win.position.y - 60), st.baseMm + sill];
      const maxMm: BimPoint3D = [Math.round(win.position.x + w / 2), Math.round(win.position.y + 60), st.baseMm + sill + h];
      const m = boxMetrics(minMm, maxMm);
      elements.push({
        id: win.id,
        globalId: uuidv5ToIfcGlobalId(projectNs, `WIN:${fKey}:${win.id}`),
        ifcClass: 'IfcWindow',
        discipline: 'ARCH',
        name: `Window ${win.id} (${Math.round(w)}x${Math.round(h)})`,
        storyIndex: fi,
        storyName: st.storyName,
        minMm,
        maxMm,
        ...m,
        material: win.materialId || 'UPVC Double Glazed',
        psets: {
          Pset_WindowCommon: {
            Reference: win.id,
            IsExternal: true,
            WidthMm: w,
            HeightMm: h,
            SillHeightMm: sill,
          },
        },
      });
    }

    const stairStyle = getStaircaseStyle(building.metadata?.staircaseStyleId);
    for (const stair of floor.stairs ?? []) {
      const sw = Math.max(900, stair.width || 1500);
      const sl = Math.max(1800, stair.length || 3600);
      const sMin: BimPoint3D = [Math.round(stair.x), Math.round(stair.y), st.baseMm];
      const sMax: BimPoint3D = [Math.round(stair.x + sw), Math.round(stair.y + sl), st.baseMm + st.heightMm];
      const sm = boxMetrics(sMin, sMax);
      elements.push({
        id: `${stair.id}_flight`,
        globalId: uuidv5ToIfcGlobalId(projectNs, `STAIR:${fKey}:${stair.id}`),
        ifcClass: 'IfcStairFlight',
        discipline: 'ARCH',
        name: `${stairStyle.shortName} Flight (${floor.name})`,
        storyIndex: fi,
        storyName: st.storyName,
        minMm: sMin,
        maxMm: sMax,
        ...sm,
        material: stairStyle.isSteelStringer ? 'Structural Steel + Oak/Glass Treads' : `${structural.concreteGrade} RCC Stair Flight`,
        psets: {
          Pset_StairFlightCommon: {
            Reference: stair.id,
            PredefinedType: stairStyle.ifcStairType,
            StaircaseStyle: stairStyle.id,
            NumberOfRiser: stair.riserCount || Math.round(st.heightMm / stairStyle.defaultRiserMm),
            TreadLengthMm: stair.treadDepth || stairStyle.defaultTreadMm,
            RiserHeightMm: stair.riserHeight || stairStyle.defaultRiserMm,
            WaistSlabMm: structural.staircaseDesign?.waistSlabMm ?? 180,
          },
        },
      });
      elements.push({
        id: `${stair.id}_railing`,
        globalId: uuidv5ToIfcGlobalId(projectNs, `RAIL:${fKey}:${stair.id}`),
        ifcClass: 'IfcRailing',
        discipline: 'ARCH',
        name: `${stairStyle.shortName} Balustrade`,
        storyIndex: fi,
        storyName: st.storyName,
        minMm: [sMin[0], sMin[1], st.baseMm + st.heightMm * 0.3],
        maxMm: [sMin[0] + 60, sMax[1], st.baseMm + st.heightMm + 1000],
        volumeM3: r3(0.06 * (sl / 1000) * 1.0),
        areaM2: r3((sl / 1000) * 1.0),
        lengthM: r3(sl / 1000),
        material: 'Toughened Laminated Glass & Brushed SS Handrail',
        psets: {
          Pset_RailingCommon: {
            Reference: `${stair.id}_railing`,
            HeightMm: 1050,
            IsExternal: false,
          },
        },
      });
    }

    for (const room of floor.rooms) {
      const minMm: BimPoint3D = [Math.round(room.x), Math.round(room.y), st.baseMm];
      const maxMm: BimPoint3D = [Math.round(room.x + room.width), Math.round(room.y + room.height), st.baseMm + st.heightMm];
      const areaM2 = r2(room.area > 1000 ? room.area / 1_000_000 : room.area);
      const rawBoundary = (room as { boundary?: { points?: ReadonlyArray<{ x: number; y: number }> } }).boundary?.points;
      const polygonMm =
        Array.isArray(rawBoundary) && rawBoundary.length >= 3
          ? rawBoundary.map(pt => [Math.round(pt.x), Math.round(pt.y)] as const)
          : undefined;
      elements.push({
        id: room.id,
        globalId: uuidv5ToIfcGlobalId(projectNs, `SPACE:${fKey}:${room.id}`),
        ifcClass: 'IfcSpace',
        discipline: 'ARCH',
        name: room.name || room.type,
        storyIndex: fi,
        storyName: st.storyName,
        minMm,
        maxMm,
        ...(polygonMm ? { polygonMm } : {}),
        volumeM3: r2(areaM2 * (st.heightMm / 1000)),
        areaM2,
        lengthM: r2(Math.max(room.width, room.height) / 1000),
        material: 'Conditioned / Habitable Interior Space',
        psets: {
          Pset_SpaceCommon: {
            Reference: room.id,
            SpaceType: room.type,
            NetPlannedAreaM2: areaM2,
            UnitId: room.unitId ?? `UNIT-L${fi + 1}`,
          },
        },
      });
    }
  }

  // 3. MEP Distribution Segments (human-readable names + Psets)
  for (const seg of mep.segments) {
    const hw = Math.max(15, seg.widthMm / 2);
    const hh = Math.max(15, seg.heightMm / 2);
    const minMm: BimPoint3D = [
      Math.round(Math.min(seg.startMm[0], seg.endMm[0]) - hw),
      Math.round(Math.min(seg.startMm[1], seg.endMm[1]) - hw),
      Math.round(Math.min(seg.startMm[2], seg.endMm[2]) - hh),
    ];
    const maxMm: BimPoint3D = [
      Math.round(Math.max(seg.startMm[0], seg.endMm[0]) + hw),
      Math.round(Math.max(seg.startMm[1], seg.endMm[1]) + hw),
      Math.round(Math.max(seg.startMm[2], seg.endMm[2]) + hh),
    ];
    const m = boxMetrics(minMm, maxMm);
    const runLengthM = r2(
      Math.hypot(
        seg.endMm[0] - seg.startMm[0],
        seg.endMm[1] - seg.startMm[1],
        seg.endMm[2] - seg.startMm[2],
      ) / 1000,
    );

    const psetName =
      seg.ifcClass === 'IfcDuctSegment'
        ? 'Pset_DuctSegmentTypeCommon'
        : seg.ifcClass === 'IfcCableCarrierSegment'
          ? 'Pset_CableCarrierSegmentTypeCommon'
          : 'Pset_PipeSegmentTypeCommon';

    elements.push({
      id: seg.id,
      globalId: uuidv5ToIfcGlobalId(projectNs, `MEP:${seg.id}`),
      ifcClass: seg.ifcClass,
      discipline: seg.discipline,
      name: seg.humanLabel || `${seg.tag} · ${seg.systemName}`,
      storyIndex: seg.storyIndex,
      storyName: seg.storyName,
      minMm,
      maxMm,
      segmentAxis: {
        startMm: seg.startMm,
        endMm: seg.endMm,
        widthMm: seg.widthMm,
        heightMm: seg.heightMm,
        diameterMm: seg.diameterMm,
      },
      volumeM3: m.volumeM3,
      areaM2: m.areaM2,
      lengthM: runLengthM,
      material:
        seg.discipline === 'PLUMBING'
          ? seg.kind.startsWith('CWS')
            ? 'CPVC PN20'
            : 'uPVC SWR Class-B'
          : seg.discipline === 'ELECTRICAL'
            ? seg.kind === 'ELEC_ELV_CONDUIT'
              ? 'LSZH Partitioned ELV Conduit'
              : 'FRLS PVC / Galvanized Trunking'
            : seg.discipline === 'HVAC'
              ? 'Insulated Copper / GI Sheet'
              : 'MS Heavy Class C Pipe',
      psets: {
        [psetName]: {
          Tag: seg.tag,
          System: seg.systemName,
          DiameterMm: seg.diameterMm,
          LengthM: runLengthM,
          Flow: seg.flowLabel ?? 'Standard Design Flow',
          Slope: seg.slopeRatio ? `1:${Math.round(1 / seg.slopeRatio)}` : '0',
          PlenumTier: seg.plenumTier ?? 5,
          ShaftFireRatingMin: seg.shaftFireRatingMin ?? 0,
          Rerouted: Boolean(seg.rerouted),
        },
        // Match the shared IDS property set emitted by the native writer.
        Pset_VantoMepCommon: {
          ElementId: seg.id,
          Discipline: seg.discipline,
          System: seg.systemName,
        },
      },
    });
  }

  // 4. MEP Equipment Nodes
  for (const eq of mep.equipment) {
    const m = boxMetrics(eq.minMm, eq.maxMm);
    elements.push({
      id: eq.id,
      globalId: uuidv5ToIfcGlobalId(projectNs, `EQ:${eq.id}`),
      ifcClass: eq.ifcClass,
      discipline: eq.discipline,
      name: eq.humanLabel || `${eq.tag} · ${eq.name}`,
      storyIndex: eq.storyIndex,
      storyName: eq.storyName,
      minMm: eq.minMm,
      maxMm: eq.maxMm,
      ...m,
      material: `${eq.discipline} Engineered Equipment`,
      psets: {
        Pset_EquipmentCommon: {
          Tag: eq.tag,
          Kind: eq.kind,
          Capacity: eq.capacityLabel,
          DesignLoad: eq.loadLabel,
        },
      },
    });
  }

  // 5. Verified APPROVED BWIC Provision-For-Void Proxies (never synthetic/unapproved)
  for (const slv of approvedSleeves) {
    if (slv.status !== 'APPROVED') continue;
    const m = boxMetrics(slv.minMm, slv.maxMm);
    elements.push({
      id: slv.sleeveId,
      globalId: slv.globalId,
      ifcClass: 'IfcBuildingElementProxy',
      predefinedType: 'PROVISIONFORVOID',
      discipline: slv.discipline,
      name: `${slv.storyName} · Approved Beam Sleeve Ø${slv.diameterMm} (${slv.hostMemberId})`,
      storyIndex: slv.storyIndex,
      storyName: slv.storyName,
      minMm: slv.minMm,
      maxMm: slv.maxMm,
      ...m,
      material: 'Cast-In MS Puddle Sleeve (IS 456 Cl. 40.4 Confined)',
      psets: {
        Pset_BuildingElementProxyProvisionForVoid: {
          OpeningId: slv.sleeveId,
          Discipline: slv.discipline,
          Dimensions: `${slv.diameterMm}x${slv.diameterMm}mm`,
          Status: slv.status,
          Installation: slv.installationMethod,
          HostBeamId: slv.hostMemberId,
          SupportClearanceMm: slv.distanceFromSupportMm,
        },
      },
    });
  }

  return elements;
}

function escapeStepStr(s: string): string {
  return s.replace(/'/g, "''").replace(/[\r\n]+/g, ' ');
}

function ifcStepValue(v: string | number | boolean): string {
  if (typeof v === 'boolean') return `IFCBOOLEAN(${v ? '.T.' : '.F.'})`;
  if (typeof v === 'number') return Number.isInteger(v) ? `IFCINTEGER(${v})` : `IFCREAL(${v.toFixed(4)})`;
  return `IFCLABEL('${escapeStepStr(String(v))}')`;
}

export interface SerializeIfc4Options {
  readonly projectKey?: string;
  readonly revisionId?: string;
  readonly architectureGeometryHash?: string;
  readonly codeRegime?: IndianCodeRegime;
  readonly currency?: BimCurrencyCode;
  readonly boqItems?: readonly Boq5dLineItem[];
  readonly crsName?: string;
  readonly eastingsM?: number;
  readonly northingsM?: number;
  readonly orthogonalHeightM?: number;
  readonly approvedSleeves?: readonly BwicSleeveItem[];
  readonly distributionSystems?: readonly IfcDistributionSystemMeta[];
  readonly distributionPorts?: readonly IfcDistributionPortMeta[];
  readonly portConnections?: readonly IfcRelConnectsPortsMeta[];
}

/**
 * Pure TypeScript deterministic semantic IFC4 STEP compiler (offline parity & exact GlobalId preservation).
 * Includes real `IfcOpeningElement`/`IfcRelVoidsElement` for approved sleeves and
 * `IfcDistributionSystem`/`IfcDistributionPort` (`SOURCE -> SINK` + `IfcRelConnectsPorts`).
 */
export function serializeBimToIfc4Step(
  projectName: string,
  buildingName: string,
  storeys: readonly { storyIndex: number; storyName: string; elevationMm: number }[],
  elements: readonly BimElementMeta[],
  opts: SerializeIfc4Options = {},
): { ifcStepContent: string; entityCount: number } {
  const lines: string[] = [];
  let eid = 10;
  const nextId = () => `#${eid++}`;

  const projectNs = deriveProjectNamespaceUuid(opts.projectKey || projectName);
  const projectGuid = uuidv5ToIfcGlobalId(projectNs, 'PROJECT');
  const siteGuid = uuidv5ToIfcGlobalId(projectNs, 'SITE');
  const bldgGuid = uuidv5ToIfcGlobalId(projectNs, 'BUILDING');

  lines.push('ISO-10303-21;');
  lines.push('HEADER;');
  lines.push(`FILE_DESCRIPTION(('ViewDefinition [ReferenceView_V1.2]'),'2;1');`);
  lines.push(
    `FILE_NAME('${escapeStepStr(buildingName)}.ifc','2026-01-01T00:00:00',('BIM Coordinator'),('Vanto OpenBIM Studio'),'IfcOpenShell-Parity-TS','Vanto BIM Engine ${opts.revisionId ?? '1.0'}','${opts.codeRegime ?? 'NBC_2016'}');`,
  );
  lines.push(`FILE_SCHEMA(('IFC4'));`);
  lines.push('ENDSEC;');
  lines.push('DATA;');

  const currency = opts.currency ?? 'INR';
  const crsName = opts.crsName ?? 'EPSG:32643';
  const xsAll = elements.flatMap(e => [e.minMm[0], e.maxMm[0]]);
  const ysAll = elements.flatMap(e => [e.minMm[1], e.maxMm[1]]);
  const centerXMm = xsAll.length > 0 ? (Math.min(...xsAll) + Math.max(...xsAll)) / 2 : 0;
  const centerYMm = ysAll.length > 0 ? (Math.min(...ysAll) + Math.max(...ysAll)) / 2 : 0;
  const eastingsM = opts.eastingsM ?? 285400 + centerXMm / 1000;
  const northingsM = opts.northingsM ?? 2108200 + centerYMm / 1000;
  const orthogonalHeightM = opts.orthogonalHeightM ?? 560;

  const idPerson = nextId();
  const idOrg = nextId();
  const idPersonOrg = nextId();
  const idApp = nextId();
  const idOwner = nextId();
  lines.push(`${idPerson}=IFCPERSON($,'Coordinator','BIM',$,$,$,$,$);`);
  lines.push(`${idOrg}=IFCORGANIZATION($,'Vanto OpenBIM Studio',$,$,$);`);
  lines.push(`${idPersonOrg}=IFCPERSONANDORGANIZATION(${idPerson},${idOrg},$);`);
  lines.push(`${idApp}=IFCAPPLICATION(${idOrg},'1.0','Vanto OpenBIM & MEP Studio','VantoBIM');`);
  lines.push(`${idOwner}=IFCOWNERHISTORY(${idPersonOrg},${idApp},$,.NOCHANGE.,$,$,$,0);`);

  const idOrigin = nextId();
  const idDirZ = nextId();
  const idDirX = nextId();
  const idAxis3D = nextId();
  const idCtx = nextId();
  const idSubCtx = nextId();
  const idLenUnit = nextId();
  const idAreaUnit = nextId();
  const idVolUnit = nextId();
  const idMoneyUnit = nextId();
  const idUnitAssign = nextId();
  const idProjCrs = nextId();
  const idMapConv = nextId();

  lines.push(`${idOrigin}=IFCCARTESIANPOINT((0.,0.,0.));`);
  lines.push(`${idDirZ}=IFCDIRECTION((0.,0.,1.));`);
  lines.push(`${idDirX}=IFCDIRECTION((1.,0.,0.));`);
  lines.push(`${idAxis3D}=IFCAXIS2PLACEMENT3D(${idOrigin},${idDirZ},${idDirX});`);
  lines.push(`${idCtx}=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,${idAxis3D},$);`);
  lines.push(`${idSubCtx}=IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,${idCtx},$,.MODEL_VIEW.,$);`);
  lines.push(`${idLenUnit}=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);`);
  lines.push(`${idAreaUnit}=IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.);`);
  lines.push(`${idVolUnit}=IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.);`);
  lines.push(`${idMoneyUnit}=IFCMONETARYUNIT('${currency}');`);
  lines.push(`${idUnitAssign}=IFCUNITASSIGNMENT((${idLenUnit},${idAreaUnit},${idVolUnit},${idMoneyUnit}));`);
  lines.push(`${idProjCrs}=IFCPROJECTEDCRS('${crsName}','WGS 84 / UTM Zone 43N','WGS84','WGS84','Transverse Mercator','43N',$);`);
  lines.push(`${idMapConv}=IFCMAPCONVERSION(${idCtx},${idProjCrs},${eastingsM.toFixed(3)},${northingsM.toFixed(3)},${orthogonalHeightM.toFixed(3)},1.,0.,1.);`);

  const idProject = nextId();
  const idSitePlace = nextId();
  const idSite = nextId();
  const idBldgPlace = nextId();
  const idBuilding = nextId();

  lines.push(`${idProject}=IFCPROJECT('${projectGuid}',${idOwner},'${escapeStepStr(projectName)}',$,$,$,$,(${idCtx}),${idUnitAssign});`);
  lines.push(`${idSitePlace}=IFCLOCALPLACEMENT($,${idAxis3D});`);
  lines.push(`${idSite}=IFCSITE('${siteGuid}',${idOwner},'Project Site',$,$,${idSitePlace},$,$,.ELEMENT.,$,$,$,$,$);`);
  lines.push(`${idBldgPlace}=IFCLOCALPLACEMENT(${idSitePlace},${idAxis3D});`);
  lines.push(`${idBuilding}=IFCBUILDING('${bldgGuid}',${idOwner},'${escapeStepStr(buildingName)}',$,$,${idBldgPlace},$,$,.ELEMENT.,$,$,$);`);
  lines.push(`${nextId()}=IFCRELAGGREGATES('${uuidv5ToIfcGlobalId(projectNs, 'REL_PROJ_SITE')}',${idOwner},$,$,${idProject},(${idSite}));`);
  lines.push(`${nextId()}=IFCRELAGGREGATES('${uuidv5ToIfcGlobalId(projectNs, 'REL_SITE_BLDG')}',${idOwner},$,$,${idSite},(${idBuilding}));`);

  if (opts.revisionId || opts.architectureGeometryHash || opts.codeRegime) {
    const pv1 = nextId();
    const pv2 = nextId();
    const pv3 = nextId();
    const psetProj = nextId();
    lines.push(`${pv1}=IFCPROPERTYSINGLEVALUE('RevisionId',$,${ifcStepValue(opts.revisionId ?? 'REV-1')},$);`);
    lines.push(`${pv2}=IFCPROPERTYSINGLEVALUE('ArchitectureGeometryHash',$,${ifcStepValue(opts.architectureGeometryHash ?? '')},$);`);
    lines.push(`${pv3}=IFCPROPERTYSINGLEVALUE('CodeRegime',$,${ifcStepValue(opts.codeRegime ?? 'NBC_2016')},$);`);
    lines.push(`${psetProj}=IFCPROPERTYSET('${uuidv5ToIfcGlobalId(projectNs, 'PSET_PROJ_PROV')}',${idOwner},'Pset_VantoProjectProvenance',$,(${pv1},${pv2},${pv3}));`);
    lines.push(`${nextId()}=IFCRELDEFINESBYPROPERTIES('${uuidv5ToIfcGlobalId(projectNs, 'REL_PSET_PROJ_PROV')}',${idOwner},$,$,(${idProject}),${psetProj});`);
  }

  const storeyEntityIds = new Map<number, string>();
  const storeyProducts = new Map<number, string[]>();

  for (const st of storeys) {
    const pt = nextId();
    const ax = nextId();
    const lp = nextId();
    const sEnt = nextId();
    lines.push(`${pt}=IFCCARTESIANPOINT((0.,0.,${st.elevationMm.toFixed(1)}));`);
    lines.push(`${ax}=IFCAXIS2PLACEMENT3D(${pt},${idDirZ},${idDirX});`);
    lines.push(`${lp}=IFCLOCALPLACEMENT(${idBldgPlace},${ax});`);
    lines.push(`${sEnt}=IFCBUILDINGSTOREY('${uuidv5ToIfcGlobalId(projectNs, `STOREY:L${st.storyIndex}`)}',${idOwner},'${escapeStepStr(st.storyName)}',$,$,${lp},$,$,.ELEMENT.,${st.elevationMm.toFixed(1)});`);
    storeyEntityIds.set(st.storyIndex, sEnt);
    storeyProducts.set(st.storyIndex, []);
  }

  const allStoreyIds = Array.from(storeyEntityIds.values());
  if (allStoreyIds.length > 0) {
    lines.push(`${nextId()}=IFCRELAGGREGATES('${uuidv5ToIfcGlobalId(projectNs, 'REL_BLDG_STOREYS')}',${idOwner},$,$,${idBuilding},(${allStoreyIds.join(',')}));`);
  }

  const p2dOrigin = nextId();
  const p2dAxis = nextId();
  lines.push(`${p2dOrigin}=IFCCARTESIANPOINT((0.,0.));`);
  lines.push(`${p2dAxis}=IFCAXIS2PLACEMENT2D(${p2dOrigin},$);`);

  const productRefByElementId = new Map<string, string>();
  const productPlacementByElementId = new Map<string, string>();
  const spaceProductRefs: { ref: string; storyIndex: number; id: string }[] = [];

  for (const el of elements) {
    const dx = Math.max(10, el.maxMm[0] - el.minMm[0]);
    const dy = Math.max(10, el.maxMm[1] - el.minMm[1]);
    const dz = el.footprintMm ? el.maxMm[2] - el.minMm[2] : Math.max(10, el.maxMm[2] - el.minMm[2]);
    const quantities = el.footprintMm ? slabMetrics(el.footprintMm, dz, el.id) : el;
    const cx = (el.minMm[0] + el.maxMm[0]) / 2 - centerXMm;
    const cy = (el.minMm[1] + el.maxMm[1]) / 2 - centerYMm;
    const cz = el.minMm[2];

    const pt3 = nextId();
    const ax3 = nextId();
    const lp = nextId();
    const rect = nextId();
    const ext = nextId();
    const rep = nextId();
    const shape = nextId();
    const prod = nextId();

    const precision = el.footprintMm ? 6 : 1;
    lines.push(`${pt3}=IFCCARTESIANPOINT((${cx.toFixed(precision)},${cy.toFixed(precision)},${cz.toFixed(precision)}));`);
    lines.push(`${ax3}=IFCAXIS2PLACEMENT3D(${pt3},${idDirZ},${idDirX});`);
    lines.push(`${lp}=IFCLOCALPLACEMENT(${idBldgPlace},${ax3});`);
    const psetVals = Object.values(el.psets)[0];
    const shapeProf = typeof psetVals?.ShapeProfile === 'string' ? psetVals.ShapeProfile : 'RECT';
    const closedCurve = (ring: NonNullable<BimElementMeta['polygonMm']>) => {
      const [x0, y0] = ring[0]!;
      const [x1, y1] = ring[ring.length - 1]!;
      const vertices = x0 === x1 && y0 === y1 ? ring.slice(0, -1) : ring;
      const polyPtIds = vertices.map(([px, py]) => {
        const pid = nextId();
        lines.push(`${pid}=IFCCARTESIANPOINT((${(px - centerXMm - cx).toFixed(precision)},${(py - centerYMm - cy).toFixed(precision)}));`);
        return pid;
      });
      polyPtIds.push(polyPtIds[0]!);
      const pline = nextId();
      lines.push(`${pline}=IFCPOLYLINE((${polyPtIds.join(',')}));`);
      return pline;
    };
    const solids = [ext];
    if (el.footprintMm) {
      for (const [i, polygon] of el.footprintMm.entries()) {
        const [outer, ...holes] = polygon.map(closedCurve);
        const profile = i === 0 ? rect : nextId();
        lines.push(holes.length
          ? `${profile}=IFCARBITRARYPROFILEDEFWITHVOIDS(.AREA.,$,${outer},(${holes.join(',')}));`
          : `${profile}=IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,${outer});`);
        if (i > 0) {
          const solid = nextId();
          lines.push(`${solid}=IFCEXTRUDEDAREASOLID(${profile},${idAxis3D},${idDirZ},${dz.toFixed(precision)});`);
          solids.push(solid);
        }
      }
    } else if (el.polygonMm && el.polygonMm.length >= 3) {
      lines.push(`${rect}=IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,${closedCurve(el.polygonMm)});`);
    } else if (el.ifcClass === 'IfcPile' || shapeProf === 'CIRCLE' || shapeProf === 'CFST') {
      const rad = Math.max(25, Math.max(dx, dy) * 0.5);
      lines.push(`${rect}=IFCCIRCLEPROFILEDEF(.AREA.,$,${p2dAxis},${rad.toFixed(1)});`);
    } else if (shapeProf === 'L_SHAPE') {
      const legT = Math.min(dx, dy, 250);
      lines.push(`${rect}=IFCLSHAPEPROFILEDEF(.AREA.,$,${p2dAxis},${dy.toFixed(1)},${dx.toFixed(1)},${legT.toFixed(1)},$,$,$);`);
    } else {
      lines.push(`${rect}=IFCRECTANGLEPROFILEDEF(.AREA.,$,${p2dAxis},${dx.toFixed(1)},${dy.toFixed(1)});`);
    }
    lines.push(`${ext}=IFCEXTRUDEDAREASOLID(${rect},${idAxis3D},${idDirZ},${dz.toFixed(precision)});`);
    lines.push(`${rep}=IFCSHAPEREPRESENTATION(${idSubCtx},'Body','SweptSolid',(${solids.join(',')}));`);
    lines.push(`${shape}=IFCPRODUCTDEFINITIONSHAPE($,$,(${rep}));`);

    const stepClass = el.ifcClass.toUpperCase();
    if (stepClass === 'IFCBUILDINGELEMENTPROXY' && el.predefinedType) {
      lines.push(
        `${prod}=IFCBUILDINGELEMENTPROXY('${el.globalId}',${idOwner},'${escapeStepStr(el.name)}','${escapeStepStr(el.discipline)}','${escapeStepStr(el.material)}',${lp},${shape},'${escapeStepStr(el.id)}',.${el.predefinedType}.);`,
      );
    } else {
      lines.push(
        `${prod}=${stepClass}('${el.globalId}',${idOwner},'${escapeStepStr(el.name)}','${escapeStepStr(el.discipline)}','${escapeStepStr(el.material)}',${lp},${shape},'${escapeStepStr(el.id)}');`,
      );
    }

    productRefByElementId.set(el.id, prod);
    productPlacementByElementId.set(el.id, lp);
    if (el.ifcClass === 'IfcSpace') {
      spaceProductRefs.push({ ref: prod, storyIndex: el.storyIndex, id: el.id });
    }

    // Emit Qto_*BaseQuantities for IFC4 Reference View 1.2 compliance
    const qtoName =
      el.ifcClass === 'IfcWall'
        ? 'Qto_WallBaseQuantities'
        : el.ifcClass === 'IfcSlab'
          ? 'Qto_SlabBaseQuantities'
          : el.ifcClass === 'IfcColumn'
            ? 'Qto_ColumnBaseQuantities'
            : el.ifcClass === 'IfcBeam'
              ? 'Qto_BeamBaseQuantities'
              : 'Qto_SpaceBaseQuantities';
    const qVol = nextId();
    const qArea = nextId();
    const qLen = nextId();
    const qSet = nextId();
    lines.push(`${qVol}=IFCQUANTITYVOLUME('NetVolume',$,$,${quantities.volumeM3.toFixed(el.footprintMm ? 10 : 4)},$);`);
    lines.push(`${qArea}=IFCQUANTITYAREA('NetArea',$,$,${quantities.areaM2.toFixed(el.footprintMm ? 10 : 4)},$);`);
    lines.push(`${qLen}=IFCQUANTITYLENGTH('Length',$,$,${el.lengthM.toFixed(4)},$);`);
    lines.push(`${qSet}=IFCELEMENTQUANTITY('${uuidv5ToIfcGlobalId(projectNs, `QTO:${el.id}`)}',${idOwner},'${qtoName}',$,'Vanto RV1.2 Qto',(${qVol},${qArea},${qLen}));`);
    lines.push(`${nextId()}=IFCRELDEFINESBYPROPERTIES('${uuidv5ToIfcGlobalId(projectNs, `RELQ:${el.id}`)}',${idOwner},$,$,(${prod}),${qSet});`);

    const bucket = storeyProducts.get(el.storyIndex) ?? storeyProducts.get(0);
    if (bucket && el.ifcClass !== 'IfcSpace') bucket.push(prod);

    for (const [psetName, pObj] of Object.entries(el.psets)) {
      const propRefs: string[] = [];
      for (const [k, v] of Object.entries(pObj)) {
        const pid = nextId();
        lines.push(`${pid}=IFCPROPERTYSINGLEVALUE('${escapeStepStr(k)}',$,${ifcStepValue(v)},$);`);
        propRefs.push(pid);
      }
      if (propRefs.length > 0) {
        const psetId = nextId();
        lines.push(`${psetId}=IFCPROPERTYSET('${uuidv5ToIfcGlobalId(projectNs, `PS:${el.id}:${psetName}`)}',${idOwner},'${escapeStepStr(psetName)}',$,(${propRefs.join(',')}));`);
        lines.push(`${nextId()}=IFCRELDEFINESBYPROPERTIES('${uuidv5ToIfcGlobalId(projectNs, `RELP:${el.id}:${psetName}`)}',${idOwner},$,$,(${prod}),${psetId});`);
      }
    }
  }

  for (const [sIdx, prodRefs] of storeyProducts.entries()) {
    const sEnt = storeyEntityIds.get(sIdx);
    // Spaces are spatial children, never contained physical products (IFC4 WR31 / WR41).
    const spaces = spaceProductRefs.filter(space => space.storyIndex === sIdx).map(space => space.ref);
    if (sEnt && spaces.length) {
      lines.push(`${nextId()}=IFCRELAGGREGATES('${uuidv5ToIfcGlobalId(projectNs, `REL_STOREY_SPACES:${sIdx}`)}',${idOwner},$,$,${sEnt},(${spaces.join(',')}));`);
    }
    if (sEnt && prodRefs.length > 0) {
      lines.push(`${nextId()}=IFCRELCONTAINEDINSPATIALSTRUCTURE('${uuidv5ToIfcGlobalId(projectNs, `CONTAIN:${sIdx}`)}',${idOwner},$,$,(${prodRefs.join(',')}),${sEnt});`);
    }
  }

  // Real IfcOpeningElement + IfcRelVoidsElement for genuinely APPROVED BWIC beam sleeves
  for (const slv of opts.approvedSleeves ?? []) {
    if (slv.status !== 'APPROVED') continue;
    const hostRef = productRefByElementId.get(slv.hostMemberId);
    if (!hostRef) continue;
    const dx = Math.max(50, slv.maxMm[0] - slv.minMm[0]);
    const dy = Math.max(50, slv.maxMm[1] - slv.minMm[1]);
    const dz = Math.max(50, slv.maxMm[2] - slv.minMm[2]);
    const cx = (slv.minMm[0] + slv.maxMm[0]) / 2 - centerXMm;
    const cy = (slv.minMm[1] + slv.maxMm[1]) / 2 - centerYMm;
    const cz = slv.minMm[2];
    const pt = nextId();
    const ax = nextId();
    const lp = nextId();
    const prof = nextId();
    const ext = nextId();
    const rep = nextId();
    const shape = nextId();
    const opId = nextId();
    lines.push(`${pt}=IFCCARTESIANPOINT((${cx.toFixed(1)},${cy.toFixed(1)},${cz.toFixed(1)}));`);
    lines.push(`${ax}=IFCAXIS2PLACEMENT3D(${pt},${idDirZ},${idDirX});`);
    lines.push(`${lp}=IFCLOCALPLACEMENT(${idBldgPlace},${ax});`);
    lines.push(`${prof}=IFCRECTANGLEPROFILEDEF(.AREA.,$,${p2dAxis},${dx.toFixed(1)},${dy.toFixed(1)});`);
    lines.push(`${ext}=IFCEXTRUDEDAREASOLID(${prof},${idAxis3D},${idDirZ},${dz.toFixed(1)});`);
    lines.push(`${rep}=IFCSHAPEREPRESENTATION(${idSubCtx},'Body','SweptSolid',(${ext}));`);
    lines.push(`${shape}=IFCPRODUCTDEFINITIONSHAPE($,$,(${rep}));`);
    const opGuid = slv.openingGlobalId || uuidv5ToIfcGlobalId(projectNs, `OP:${slv.sleeveId}`);
    const relGuid = slv.relVoidsGlobalId || uuidv5ToIfcGlobalId(projectNs, `RELV:${slv.sleeveId}`);
    lines.push(`${opId}=IFCOPENINGELEMENT('${opGuid}',${idOwner},'BWIC Opening ${escapeStepStr(slv.sleeveId)}',$,$,${lp},${shape},'${escapeStepStr(slv.sleeveId)}',.OPENING.);`);
    lines.push(`${nextId()}=IFCRELVOIDSELEMENT('${relGuid}',${idOwner},$,$,${hostRef},${opId});`);
  }

  // Real IfcDistributionSystem + IfcRelAssignsToGroup
  for (const sys of opts.distributionSystems ?? []) {
    const memberRefs = sys.memberIds.map(id => productRefByElementId.get(id)).filter((r): r is string => Boolean(r));
    const sysRef = nextId();
    lines.push(`${sysRef}=IFCDISTRIBUTIONSYSTEM('${sys.globalId}',${idOwner},'${escapeStepStr(sys.name)}',$,'${sys.discipline}',$,.${sys.predefinedType}.);`);
    if (memberRefs.length > 0) {
      lines.push(`${nextId()}=IFCRELASSIGNSTOGROUP('${uuidv5ToIfcGlobalId(projectNs, `RELSYS:${sys.id}`)}',${idOwner},$,$,(${memberRefs.join(',')}),$,${sysRef});`);
    }
  }

  // Real IfcDistributionPort (SOURCE / SINK) + IfcRelNests + IfcRelConnectsPorts
  const portRefById = new Map<string, string>();
  const portsByOwner = new Map<string, string[]>();
  for (const port of opts.distributionPorts ?? []) {
    const ownerRef = productRefByElementId.get(port.ownerElementId);
    if (!ownerRef) continue;
    const ownerLp = productPlacementByElementId.get(port.ownerElementId) ?? idBldgPlace;
    const pRef = nextId();
    lines.push(`${pRef}=IFCDISTRIBUTIONPORT('${port.globalId}',${idOwner},'${escapeStepStr(port.id)}',$,'${port.systemType}',${ownerLp},$,.${port.flowDirection}.,$);`);
    portRefById.set(port.id, pRef);
    const list = portsByOwner.get(ownerRef) ?? [];
    list.push(pRef);
    portsByOwner.set(ownerRef, list);
  }

  for (const [ownerRef, pRefs] of portsByOwner.entries()) {
    lines.push(`${nextId()}=IFCRELNESTS('${uuidv5ToIfcGlobalId(projectNs, `RELN:${ownerRef}`)}',${idOwner},$,$,${ownerRef},(${pRefs.join(',')}));`);
  }

  for (const conn of opts.portConnections ?? []) {
    const srcRef = portRefById.get(conn.sourcePortId);
    const snkRef = portRefById.get(conn.sinkPortId);
    if (!srcRef || !snkRef) continue;
    lines.push(`${nextId()}=IFCRELCONNECTSPORTS('${conn.globalId}',${idOwner},$,$,${srcRef},${snkRef},$);`);
  }

  // Real IfcRelSpaceBoundary linking IfcSpace to bounding walls/slabs on matching story
  const wallOrSlabByStory = new Map<number, string>();
  for (const el of elements) {
    if ((el.ifcClass === 'IfcWall' || el.ifcClass === 'IfcSlab') && !wallOrSlabByStory.has(el.storyIndex)) {
      const ref = productRefByElementId.get(el.id);
      if (ref) wallOrSlabByStory.set(el.storyIndex, ref);
    }
  }
  for (const sp of spaceProductRefs) {
    const bndRef = wallOrSlabByStory.get(sp.storyIndex);
    if (bndRef) {
      lines.push(
        `${nextId()}=IFCRELSPACEBOUNDARY('${uuidv5ToIfcGlobalId(projectNs, `RELBND:${sp.id}`)}',${idOwner},'Thermal Envelope',$,${sp.ref},${bndRef},$,.PHYSICAL.,.INTERNAL.);`,
      );
    }
  }

  // Native IFC4 5D Cost Schedule + CostItems + CostQuantities + CostValue readable by @ifc-lite/sdk bim.cost
  if (opts.boqItems && opts.boqItems.length > 0) {
    const costSchedRef = nextId();
    lines.push(`${costSchedRef}=IFCCOSTSCHEDULE('${uuidv5ToIfcGlobalId(projectNs, 'COSTSCHED')}',${idOwner},'Vanto 5D BOQ Schedule','5D Quantity & Cost',$,$,.ESTIMATE.,$,$,$);`);
    const costItemRefs: string[] = [];
    for (const item of opts.boqItems) {
      const qtyRef = nextId();
      const valRef = nextId();
      const itemRef = nextId();
      const qVal = (Math.round(item.quantity * 100) / 100).toFixed(2);
      const uVal = (Math.round(item.unitRate * 100) / 100).toFixed(2);
      lines.push(`${qtyRef}=IFCQUANTITYCOUNT('${escapeStepStr(item.itemCode)} Qty','${escapeStepStr(item.unit)}',$,${qVal},$);`);
      lines.push(`${valRef}=IFCCOSTVALUE('${escapeStepStr(item.itemCode)} Rate',$,IFCMONETARYMEASURE(${uVal}),$,$,$,$,$,$,$);`);
      lines.push(`${itemRef}=IFCCOSTITEM('${uuidv5ToIfcGlobalId(projectNs, `CITEM:${item.itemCode}`)}',${idOwner},'${escapeStepStr(item.description)}',$,'${escapeStepStr(item.discipline)}','${escapeStepStr(item.itemCode)}',$,(${valRef}),(${qtyRef}));`);
      costItemRefs.push(itemRef);
    }
    lines.push(`${nextId()}=IFCRELASSIGNSTOCONTROL('${uuidv5ToIfcGlobalId(projectNs, 'RELCOSTSCHED')}',${idOwner},$,$,(${costItemRefs.join(',')}),$,${costSchedRef});`);
  }

  lines.push('ENDSEC;');
  lines.push('END-ISO-10303-21;');

  const ifcStepContent = lines.join('\n');
  const entityCount = lines.filter(l => l.startsWith('#')).length;
  return { ifcStepContent, entityCount };
}

function mapClassForPythonIfcOpenShell(ifcClass: string): string {
  if (ifcClass === 'IfcDistributionBoard') return 'IfcElectricDistributionBoard';
  return ifcClass;
}

/** Verifies an IFC4 STEP string using `@ifc-lite/sdk/headless` `openModel()`. */
/**
 * Compiles federated BIM elements into valid IFC4 STEP using Python `IfcOpenShell` (port 8100)
 * when online, falling back seamlessly to our deterministic TypeScript IFC4 compiler,
 * and always verifying completeness via `@ifc-lite/sdk/headless`.
 */
export async function compileIfcWithEngine(
  projectName: string,
  buildingName: string,
  storeys: readonly { storyIndex: number; storyName: string; elevationMm: number; heightMm: number; storyId?: string }[],
  elements: readonly BimElementMeta[],
  useIfcOpenShell = true,
  opts: SerializeIfc4Options = {},
): Promise<{ ifcStepContent: string; report: IfcVerificationReport }> {
  const fallbackClassCounts: Record<string, number> = {};
  for (const el of elements) {
    fallbackClassCounts[el.ifcClass] = (fallbackClassCounts[el.ifcClass] ?? 0) + 1;
  }

  const projectNs = deriveProjectNamespaceUuid(opts.projectKey || projectName);
  let ifcStepContent = '';
  let compilerEngine: IfcVerificationReport['compilerEngine'] = 'typescript-ifc4-fallback';
  let compiledEntities = 0;
  let mvdName = 'ReferenceView_V1.2';
  let geometryKernel = 'typescript-swept-solid';
  let spaceBoundariesCount: number | undefined;
  let originCenteredMaxM: number | undefined;
  const compilerDiagnostics: string[] = [];

  if (useIfcOpenShell) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const resp = await fetch(`${SOLVER_PORT_URL}/bim/compile-ifc`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          projectName,
          siteName: 'Project Site',
          buildingName,
          projectGlobalId: uuidv5ToIfcGlobalId(projectNs, 'PROJECT'),
          siteGlobalId: uuidv5ToIfcGlobalId(projectNs, 'SITE'),
          buildingGlobalId: uuidv5ToIfcGlobalId(projectNs, 'BUILDING'),
          relProjSiteGlobalId: uuidv5ToIfcGlobalId(projectNs, 'REL_PROJ_SITE'),
          relSiteBldgGlobalId: uuidv5ToIfcGlobalId(projectNs, 'REL_SITE_BLDG'),
          relBldgStoreysGlobalId: uuidv5ToIfcGlobalId(projectNs, 'REL_BLDG_STOREYS'),
          revisionId: opts.revisionId,
          codeRegime: opts.codeRegime,
          currency: opts.currency ?? 'INR',
          crsName: opts.crsName ?? 'EPSG:32643',
          eastingsM: opts.eastingsM,
          northingsM: opts.northingsM,
          orthogonalHeightM: opts.orthogonalHeightM,
          boqItems: (opts.boqItems ?? []).map(item => ({
            itemCode: item.itemCode,
            discipline: item.discipline,
            ifcClass: item.ifcClass,
            description: item.description,
            quantity: item.quantity,
            unit: item.unit,
            unitRate: item.unitRate,
            totalCost: item.totalCost,
          })),
          storeys: storeys.map(s => ({
            id: `L${s.storyIndex}`,
            name: s.storyName,
            globalId: uuidv5ToIfcGlobalId(projectNs, `STOREY:${s.storyId || `L${s.storyIndex}`}`),
            elevationMm: s.elevationMm,
            heightMm: s.heightMm,
          })),
          elements: elements.map(el => {
            const firstPsetEntry = Object.entries(el.psets)[0];
            return {
              globalId: el.globalId,
              id: el.id,
              ifcClass: mapClassForPythonIfcOpenShell(el.ifcClass),
              predefinedType: el.predefinedType,
              name: el.name,
              storeyId: `L${el.storyIndex}`,
              discipline: el.discipline,
              system: el.material,
              minMm: el.minMm,
              maxMm: el.maxMm,
              ...(el.polygonMm ? { polygonMm: el.polygonMm } : {}),
              ...(el.footprintMm ? { footprintMm: el.footprintMm } : {}),
              ...(el.segmentAxis ? { segmentAxis: el.segmentAxis } : {}),
              psetName: firstPsetEntry?.[0] ?? 'Pset_ElementCommon',
              properties: firstPsetEntry?.[1] ?? {},
            };
          }),
          openings: (opts.approvedSleeves ?? [])
            .filter(s => s.status === 'APPROVED')
            .map(s => ({
              globalId: s.openingGlobalId,
              relVoidsGlobalId: s.relVoidsGlobalId,
              hostElementId: s.hostMemberId,
              name: `BWIC Opening ${s.sleeveId}`,
              minMm: s.minMm,
              maxMm: s.maxMm,
            })),
          distributionSystems: (opts.distributionSystems ?? []).map(sys => ({
            globalId: sys.globalId,
            id: sys.id,
            name: sys.name,
            predefinedType: sys.predefinedType,
            memberIds: sys.memberIds,
          })),
          distributionPorts: (opts.distributionPorts ?? []).map(p => ({
            globalId: p.globalId,
            id: p.id,
            ownerElementId: p.ownerElementId,
            flowDirection: p.flowDirection,
            systemType: p.systemType,
          })),
          portConnections: (opts.portConnections ?? []).map(c => ({
            globalId: c.globalId,
            id: c.id,
            sourcePortId: c.sourcePortId,
            sinkPortId: c.sinkPortId,
          })),
        }),
        signal: controller.signal,
      });

      if (resp.ok) {
        const payload = (await resp.json()) as {
          ifcText?: string;
          entityCount?: number;
          mvd?: string;
          geometryKernel?: string;
          slabGeometryVersion?: number;
          spaceBoundariesCount?: number;
          originOffsetMm?: [number, number, number];
        };
        // Older sidecars silently ignore clipped footprints and infer unapproved riser holes.
        if (fallbackClassCounts.IfcSlab && payload.slabGeometryVersion !== 1) {
          compilerDiagnostics.push('Native IFC writer lacks canonical slab support. Used TypeScript slab geometry.');
        } else if (typeof payload.ifcText === 'string' && payload.ifcText.includes('ISO-10303-21')) {
          ifcStepContent = payload.ifcText;
          compiledEntities = payload.entityCount ?? 0;
          compilerEngine = 'ifcopenshell';
          if (payload.mvd) mvdName = payload.mvd;
          if (payload.geometryKernel) geometryKernel = payload.geometryKernel;
          if (typeof payload.spaceBoundariesCount === 'number') spaceBoundariesCount = payload.spaceBoundariesCount;
          originCenteredMaxM = 0;
        }
      }
    } catch {
      // Fallback cleanly to deterministic TS IFC4 serializer below
    } finally {
      clearTimeout(timer);
    }
  }

  if (!ifcStepContent) {
    const tsCompiled = serializeBimToIfc4Step(projectName, buildingName, storeys, elements, opts);
    ifcStepContent = tsCompiled.ifcStepContent;
    compiledEntities = tsCompiled.entityCount;
    compilerEngine = 'typescript-ifc4-fallback';
    geometryKernel = 'typescript-extruded-area-solid';
  }

  const verified = await verifyIfcWithIfcLite(ifcStepContent, storeys.length, fallbackClassCounts);

  return {
    ifcStepContent,
    report: {
      compilerEngine,
      schema: verified.schema || 'IFC4',
      mvd: mvdName,
      geometryKernel,
      ...(originCenteredMaxM !== undefined ? { originCenteredMaxM } : {}),
      ifcLiteVerified: verified.verified,
      completeness: verified.completeness,
      entityCount: Math.max(compiledEntities, verified.entityCount),
      storeyCount: verified.storeyCount,
      elementCount: elements.length,
      ...(spaceBoundariesCount !== undefined ? { spaceBoundariesCount } : {}),
      ...(verified.georeference ? { georeference: verified.georeference } : {}),
      ...(verified.exactCostDecimal34 ? { exactCostDecimal34: verified.exactCostDecimal34 } : {}),
      ...(verified.exactCostCurrency ? { exactCostCurrency: verified.exactCostCurrency } : {}),
      classCounts: verified.classCounts,
      diagnostics: [...compilerDiagnostics, ...verified.diagnostics],
    },
  };
}

/**
 * Parses and inspects an external `.ifc` file using Python `IfcOpenShell` (primary, full 3D AABB extraction)
 * or `@ifc-lite/sdk/headless` `openModel()` (offline parity fallback) for round-trip inspection & 3D preview.
 */
export async function parseExternalIfc(fileName: string, ifcText: string): Promise<ImportedIfcModel> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const resp = await fetch(`${SOLVER_PORT_URL}/bim/inspect-ifc`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ifcText }),
      signal: controller.signal,
    });
    if (resp.ok) {
      const data = (await resp.json()) as {
        schema?: string;
        entityCount?: number;
        classCounts?: Record<string, number>;
        storeys?: Array<{ name: string; elevationMm?: number }>;
        elements?: Array<{
          id: string;
          ifcClass: string;
          name: string;
          storey?: string;
          minMm: [number, number, number];
          maxMm: [number, number, number];
          psets?: Record<string, Record<string, string | number | boolean>>;
        }>;
      };
      if (Array.isArray(data.elements)) {
        const elements: ImportedIfcElement[] = data.elements.map((el, idx) => ({
          id: el.id || `IMP-${idx + 1}`,
          expressId: idx + 1,
          ifcClass: el.ifcClass || 'IfcBuildingElementProxy',
          name: el.name || `Imported ${el.ifcClass || 'Element'}`,
          storeyName: el.storey || 'Level 1',
          minMm: el.minMm,
          maxMm: el.maxMm,
          psets: el.psets ?? {},
        }));

        const xs = elements.flatMap(e => [e.minMm[0], e.maxMm[0]]);
        const ys = elements.flatMap(e => [e.minMm[1], e.maxMm[1]]);
        const zs = elements.map(e => e.maxMm[2]);
        return {
          fileName,
          buildingName: fileName.replace(/\.ifc$/i, ''),
          schema: data.schema || 'IFC4',
          engine: 'ifcopenshell',
          entityCount: data.entityCount ?? elements.length,
          storeys: (data.storeys ?? []).map(s => s.name),
          classCounts: data.classCounts ?? {},
          elements,
          boundsMm: {
            minX: xs.length ? Math.min(...xs) : 0,
            maxX: xs.length ? Math.max(...xs) : 12000,
            minY: ys.length ? Math.min(...ys) : 0,
            maxY: ys.length ? Math.max(...ys) : 10000,
            maxZ: zs.length ? Math.max(...zs) : 3500,
          },
        };
      }
    }
  } catch {
    // Fallback cleanly to @ifc-lite/sdk/headless below
  } finally {
    clearTimeout(timer);
  }

  // Offline @ifc-lite/sdk/headless fallback
  let session: Awaited<ReturnType<typeof openModel>> | null = null;
  try {
    session = await openModel(new TextEncoder().encode(ifcText), {
      modelId: 'imported-ifc',
      modelName: fileName,
    });
    const stats = computeModelStats(session.bim, session.store, session.report.scannedRecords);
    const entities = session.bim.query().toArray();
    const spatialNames = new Set(['IFCPROJECT', 'IFCSITE', 'IFCBUILDING', 'IFCBUILDINGSTOREY']);
    const elements: ImportedIfcElement[] = [];

    let cursorIdx = 0;
    for (const ent of entities) {
      if (spatialNames.has(ent.type.toUpperCase())) continue;
      const psetList = session.bim.properties(ent.ref);
      const psets: Record<string, Record<string, string | number | boolean>> = {};
      for (const ps of psetList) {
        const rec: Record<string, string | number | boolean> = {};
        for (const p of ps.properties) {
          if (p.value !== null && p.value !== undefined) rec[p.name] = p.value;
        }
        psets[ps.name] = rec;
      }

      const col = cursorIdx % 6;
      const row = Math.floor(cursorIdx / 6) % 6;
      const lvl = Math.floor(cursorIdx / 36);
      const bx = col * 1800;
      const by = row * 1800;
      const bz = lvl * 3000;
      elements.push({
        id: ent.globalId || `EXP-${ent.ref.expressId}`,
        expressId: ent.ref.expressId,
        ifcClass: ent.type,
        name: ent.name || ent.objectType || `${ent.type} #${ent.ref.expressId}`,
        storeyName: stats.storeys[lvl] || stats.storeys[0] || 'Level 1',
        minMm: [bx, by, bz],
        maxMm: [bx + 900, by + 400, bz + 2600],
        psets,
      });
      cursorIdx++;
    }

    return {
      fileName,
      buildingName: stats.building || fileName.replace(/\.ifc$/i, ''),
      schema: stats.schema || 'IFC4',
      engine: 'ifc-lite-headless',
      entityCount: stats.entityCount || session.report.scannedRecords,
      storeys: stats.storeys,
      classCounts: stats.elements,
      elements,
      boundsMm: {
        minX: 0,
        maxX: Math.max(10800, elements.length > 0 ? Math.max(...elements.map(e => e.maxMm[0])) : 10800),
        minY: 0,
        maxY: Math.max(9600, elements.length > 0 ? Math.max(...elements.map(e => e.maxMm[1])) : 9600),
        maxZ: Math.max(3200, elements.length > 0 ? Math.max(...elements.map(e => e.maxMm[2])) : 3200),
      },
    };
  } finally {
    session?.close();
  }
}
