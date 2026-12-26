import type { DerivedBuildingFrame } from './building-to-frame.js';
import type {
  BeamDesignResult,
  ColumnDesignResult,
  FootingDesignResult,
} from './code-checks.js';
import type { SlabDesignResult } from './deep-inspector.js';
import type { SpecialLoadPathsSummary } from './special-load-paths.js';
import type { PostTensionedBandBeamResult } from './pt/post-tensioned-designer.js';

export interface CenterlineFootingRow {
  readonly columnTag: string;
  readonly groupTag: 'CG1' | 'CG2' | 'CG3' | 'CG4' | 'CG5';
  readonly xMm: number;
  readonly yMm: number;
  readonly colWidthMm: number;
  readonly colDepthMm: number;
  readonly flushFace: 'N' | 'S' | 'E' | 'W' | 'CENTER';
  readonly footingId: string;
  readonly footingLengthMm: number;
  readonly footingWidthMm: number;
  readonly baseThicknessMm: number;
  readonly pedestalDropMm: number;
  readonly pedestalWidthMm: number;
  readonly pedestalLengthMm: number;
  readonly overhangXMm: number;
  readonly overhangYMm: number;
  readonly pccThicknessMm: 125;
  readonly pccProjectionMm: 100;
  readonly foundingDepthMm: number;
  readonly edgeHookMm: 150;
  readonly starterDowelMm: number;
  readonly bottomMeshSpec: string;
}

export interface PlinthAndFloorBeamScheduleRow {
  readonly beamId: string;
  readonly beamTag: string;
  readonly storyName: string;
  readonly floorIndex: number;
  readonly beamRole: string;
  readonly widthMm: number;
  readonly depthMm: number;
  readonly spanMm: number;
  readonly topContinuousSpec: string;
  readonly topExtraLeftSpec: string;
  readonly topExtraRightSpec: string;
  readonly topExtraCutoffMm: number;
  readonly bottomContinuousSpec: string;
  readonly bottomMidspanExtraSpec: string;
  readonly bottomCutoffMm: number;
  readonly sideFaceWebSpec: string;
  readonly stirrupSupportSpec: string;
  readonly stirrupMidspanSpec: string;
  readonly firstStirrupOffsetMm: 50;
  readonly stirrupZoneCounts: string;
  readonly ptTendonSpec?: string;
}

export interface SlabAndStaircaseScheduleRow {
  readonly panelId: string;
  readonly panelTag: string;
  readonly storyName: string;
  readonly panelRole: string;
  readonly table26CaseId: number;
  readonly thicknessMm: number;
  readonly clearCoverMm: number;
  readonly lxMm: number;
  readonly lyMm: number;
  readonly dxMm: number;
  readonly dyMm: number;
  readonly shortSpanSteel: string;
  readonly longSpanSteel: string;
  readonly crankSpec: string;
  readonly torsionCornerMatSpec: string;
  readonly barChairSpec: string;
}

export interface CoverTableEntry {
  readonly element: 'Footing' | 'Column' | 'Beam' | 'Slab' | 'Staircase' | 'ShearWall';
  readonly normalCoverMm: number;
  readonly severeExposureCoverMm: number;
  readonly codeClause: string;
}

export interface DeshutteringScheduleRow {
  readonly formworkPart: string;
  readonly minimumStrippingPeriod: string;
  readonly conditionNote: string;
  readonly codeClause: 'IS_456_CL_11_3';
}

export interface ConsultantDrawingPack {
  readonly schemaVersion: '1.0';
  readonly generatedStandard: 'IS_456_2000_IS_13920_2016_IS_1893_2016';
  readonly seismicSummary: {
    readonly seismicZone: string;
    readonly minConcreteGrade: string;
    readonly ductileSteelGrade: string;
    readonly minStirrupDiaMm: number;
    readonly hookAngleDeg: 135;
  };
  readonly centerlineAndFootingSheet: {
    readonly xGridMm: readonly number[];
    readonly yGridMm: readonly number[];
    readonly sbcKnM2: number;
    readonly septicOrWaterTankMinClearanceMm: 500;
    readonly rows: readonly CenterlineFootingRow[];
  };
  readonly plinthAndFloorBeamSheet: {
    readonly declaredFloorIndex: number;
    readonly declaredStoryName: string;
    readonly declaredElevationMm: number;
    readonly totalBeams: number;
    readonly secondaryPlinthCount: number;
    readonly ptBeamCount: number;
    readonly ptSummary?: PostTensionedBandBeamResult;
    readonly rows: readonly PlinthAndFloorBeamScheduleRow[];
  };
  readonly slabAndStaircaseSheet: {
    readonly totalPanels: number;
    readonly staircaseZBeam: SpecialLoadPathsSummary['staircaseZBeam'];
    readonly foldedStaircase: SpecialLoadPathsSummary['foldedStaircase'];
    readonly floatingColumns: SpecialLoadPathsSummary['floatingColumns'];
    readonly rows: readonly SlabAndStaircaseScheduleRow[];
  };
  readonly jointsAndGeneralNotesSheet: {
    readonly coverTable: readonly CoverTableEntry[];
    readonly deshutteringSchedule: readonly DeshutteringScheduleRow[];
    readonly lapAndDevelopmentLengths: {
      readonly tensionMultiplierD: 60;
      readonly compressionMultiplierD: 46;
      readonly cantileverBackAnchorMinRatio: 1.5;
      readonly maxLapPctAtSection: 50;
      readonly bendDeductions: '90deg=2d, 45deg=1d, 135deg=3d (IS 2502)';
    };
    readonly generalNotes: readonly string[];
  };
}

export function buildConsultantDrawingPack(input: {
  readonly derived: DerivedBuildingFrame;
  readonly columns: readonly ColumnDesignResult[];
  readonly beams: readonly BeamDesignResult[];
  readonly slabs: readonly SlabDesignResult[];
  readonly footings: readonly FootingDesignResult[];
  readonly specialLoadPaths: SpecialLoadPathsSummary;
  readonly ptComparison?: PostTensionedBandBeamResult;
}): ConsultantDrawingPack {
  const { derived, columns, beams, slabs, footings, specialLoadPaths, ptComparison } = input;

  const baseCols = columns.filter(c => c.floorIndex === 0);
  const uniqSorted = (vals: number[]) =>
    [...new Set(vals.map(v => Math.round(v)))].sort((a, b) => a - b);

  const centerlineRows: CenterlineFootingRow[] = footings.map(ftg => {
    const col = baseCols.find(c => c.tag === ftg.columnTag) ?? baseCols[0];
    const lMm = Math.round(ftg.lengthM * 1000);
    const bMm = Math.round(ftg.widthM * 1000);
    const ped = ftg.steppedPedestal;
    const baseThick = ped?.baseThicknessMm ?? ftg.depthMm;
    const pedDrop = ped?.pedestalDropMm ?? 0;
    const pedW = ped?.pedestalWidthMm ?? (col ? col.widthMm + 200 : 500);
    const pedL = ped?.pedestalLengthMm ?? (col ? col.depthMm + 200 : 600);
    const dia = col?.longitudinalBarDiameterMm ?? 16;

    return {
      columnTag: ftg.columnTag,
      groupTag: col?.columnGroupId ?? 'CG2',
      xMm: Math.round(ftg.xMm),
      yMm: Math.round(ftg.yMm),
      colWidthMm: col?.widthMm ?? 300,
      colDepthMm: col?.depthMm ?? 450,
      flushFace: col?.flushFace ?? 'CENTER',
      footingId: ftg.footingId,
      footingLengthMm: lMm,
      footingWidthMm: bMm,
      baseThicknessMm: baseThick,
      pedestalDropMm: pedDrop,
      pedestalWidthMm: pedW,
      pedestalLengthMm: pedL,
      overhangXMm: ped?.overhangXMm ?? Math.round((bMm - (col?.widthMm ?? 300)) / 2),
      overhangYMm: ped?.overhangYMm ?? Math.round((lMm - (col?.depthMm ?? 450)) / 2),
      pccThicknessMm: 125,
      pccProjectionMm: 100,
      foundingDepthMm: ped?.foundingDepthMm ?? 1500,
      edgeHookMm: 150,
      starterDowelMm: ped?.starterDowelLengthMm ?? (46 * dia + 300),
      bottomMeshSpec: ftg.rebar,
    };
  });

  const beamRows: PlinthAndFloorBeamScheduleRow[] = beams.map(b => {
    const spanMm = Math.round(b.spanM * 1000);
    const det = b.crossSection.beamDetailing;
    const mixedLbl = det?.mixedSteel?.layeredSplit
      ? `${det.mixedSteel.layer1Label} [L1] + ${det.mixedSteel.layer2Label ?? ''} [L2, ${det.mixedSteel.spacerMm}mm sp]`
      : det?.bottomContinuousLabel ?? b.topBottomBars;
    return {
      beamId: b.id,
      beamTag: b.tag,
      storyName: b.floorName,
      floorIndex: b.floorIndex,
      beamRole: b.beamRole ?? 'PRIMARY_FRAME',
      widthMm: b.widthMm,
      depthMm: b.depthMm,
      spanMm,
      topContinuousSpec: det?.topContinuousLabel ?? '2-T12 Full Span',
      topExtraLeftSpec: det?.topExtraSupportLabel ?? '1-T16 @ L/3',
      topExtraRightSpec: det?.topExtraSupportLabel ?? '1-T16 @ L/3',
      topExtraCutoffMm: Math.round(0.30 * spanMm),
      bottomContinuousSpec: mixedLbl,
      bottomMidspanExtraSpec: det?.bottomMidspanExtraLabel ?? 'None',
      bottomCutoffMm: Math.round(0.15 * spanMm),
      sideFaceWebSpec: det?.sideFaceSteelLabel ?? 'Not required',
      stirrupSupportSpec: det?.stirrupSupportLabel ?? b.stirrups,
      stirrupMidspanSpec: det?.stirrupMidspanLabel ?? b.stirrups,
      firstStirrupOffsetMm: 50,
      stirrupZoneCounts: det?.stirrupSupportCounts
        ? `${det.stirrupSupportCounts.left}L / ${det.stirrupSupportCounts.mid}M / ${det.stirrupSupportCounts.right}R`
        : 'Uniform',
      ...(det?.ptSpec?.enabled
        ? {
            ptTendonSpec: `${det.ptSpec.strandCount}-Ø${det.ptSpec.strandDiaMm}mm (${det.ptSpec.balancedLoadPct}% DL bal, Pe=${det.ptSpec.effectiveForceKn}kN)`,
          }
        : {}),
    };
  });

  const slabRows: SlabAndStaircaseScheduleRow[] = slabs.map(s => {
    const det = s.crossSection.slabDetailing;
    const chairDia = det?.chairDiaMm ?? 10;
    const chairH = det?.chairHeightMm ?? Math.max(50, s.thicknessMm - 60);
    return {
      panelId: s.id,
      panelTag: s.tag,
      storyName: s.floorName,
      panelRole: det?.panelRole ?? s.panelType,
      table26CaseId: det?.table26CaseId ?? 4,
      thicknessMm: s.thicknessMm,
      clearCoverMm: det?.coverMm ?? 20,
      lxMm: Math.round(s.lxM * 1000),
      lyMm: Math.round(s.lyM * 1000),
      dxMm: det?.effectiveDepthXMm ?? s.thicknessMm - 25,
      dyMm: det?.effectiveDepthYMm ?? s.thicknessMm - 34,
      shortSpanSteel: s.mainBarX,
      longSpanSteel: s.distBarY,
      crankSpec: '45° alternate cranks: 0.15L discont / 0.25–0.30L cont, 150mm L-hooks',
      torsionCornerMatSpec: det?.torsionMeshLabel ?? 'Lx/5 corner mat per IS 456 Annex D-1.8',
      barChairSpec: `T${chairDia} @ 1000x1000 c/c (H=${chairH}mm)`,
    };
  });

  const minConc = derived.levels.length >= 10 || derived.seismicZone === 'V' ? 'M30' : 'M25';
  const declaredFloorIndex = Math.min(1, Math.max(0, derived.levels.length - 1));
  const declaredLevel = derived.levels.find(l => l.storyIndex === declaredFloorIndex) ?? derived.levels[0];
  const declaredStoryName = declaredLevel?.storyName ?? `Level ${declaredFloorIndex + 1}`;
  const declaredElevationMm = declaredLevel?.levelElevationMm ?? 0;

  return {
    schemaVersion: '1.0',
    generatedStandard: 'IS_456_2000_IS_13920_2016_IS_1893_2016',
    seismicSummary: {
      seismicZone: derived.seismicZone,
      minConcreteGrade: minConc,
      ductileSteelGrade: derived.steelGrade === 'Fe550' ? 'Fe550D (>= 14.5% elong)' : 'Fe500D (>= 14.5% elong)',
      minStirrupDiaMm: 8,
      hookAngleDeg: 135,
    },
    centerlineAndFootingSheet: {
      xGridMm: uniqSorted(baseCols.map(c => c.xMm)),
      yGridMm: uniqSorted(baseCols.map(c => c.yMm)),
      sbcKnM2: derived.sbcKnM2,
      septicOrWaterTankMinClearanceMm: 500,
      rows: centerlineRows,
    },
    plinthAndFloorBeamSheet: {
      declaredFloorIndex,
      declaredStoryName,
      declaredElevationMm,
      totalBeams: beams.length,
      secondaryPlinthCount: beams.filter(b => b.beamRole === 'SECONDARY_PARTITION_PLINTH').length,
      ptBeamCount: beamRows.filter(r => Boolean(r.ptTendonSpec)).length,
      ...(ptComparison ? { ptSummary: ptComparison } : {}),
      rows: beamRows,
    },
    slabAndStaircaseSheet: {
      totalPanels: slabs.length,
      staircaseZBeam: specialLoadPaths.staircaseZBeam,
      foldedStaircase: specialLoadPaths.foldedStaircase,
      floatingColumns: specialLoadPaths.floatingColumns,
      rows: slabRows,
    },
    jointsAndGeneralNotesSheet: {
      coverTable: [
        { element: 'Footing', normalCoverMm: 50, severeExposureCoverMm: 75, codeClause: 'IS 456 Cl. 26.4.2.2' },
        { element: 'Column', normalCoverMm: 40, severeExposureCoverMm: 45, codeClause: 'IS 456 Cl. 26.4.2.1' },
        { element: 'Beam', normalCoverMm: 25, severeExposureCoverMm: 45, codeClause: 'IS 456 Table 16' },
        { element: 'Slab', normalCoverMm: 20, severeExposureCoverMm: 30, codeClause: 'IS 456 Table 16' },
        { element: 'Staircase', normalCoverMm: 20, severeExposureCoverMm: 30, codeClause: 'IS 456 Table 16' },
        { element: 'ShearWall', normalCoverMm: 30, severeExposureCoverMm: 40, codeClause: 'IS 13920 Cl. 10' },
      ],
      deshutteringSchedule: [
        { formworkPart: 'Walls, Columns & Vertical Beam Sides', minimumStrippingPeriod: '16–24 Hours', conditionNote: 'Ambient temperature >= 15°C', codeClause: 'IS_456_CL_11_3' },
        { formworkPart: 'Slab Soffit Formwork (Props Left Standing)', minimumStrippingPeriod: '3 Days', conditionNote: 'Re-prop immediately after panel removal', codeClause: 'IS_456_CL_11_3' },
        { formworkPart: 'Beam Soffit Formwork (Props Left Standing)', minimumStrippingPeriod: '7 Days', conditionNote: 'Keep props tight under midspan', codeClause: 'IS_456_CL_11_3' },
        { formworkPart: 'Slab Props (Span <= 4.5 m / > 4.5 m)', minimumStrippingPeriod: '7 Days / 14 Days', conditionNote: 'Wait 14 days for spans > 4.5 m', codeClause: 'IS_456_CL_11_3' },
        { formworkPart: 'Beam & Cantilever Props (<= 6 m / > 6 m)', minimumStrippingPeriod: '14 Days / 21 Days', conditionNote: 'Cantilevers stay propped until back-span slab cures', codeClause: 'IS_456_CL_11_3' },
      ],
      lapAndDevelopmentLengths: {
        tensionMultiplierD: 60,
        compressionMultiplierD: 46,
        cantileverBackAnchorMinRatio: 1.5,
        maxLapPctAtSection: 50,
        bendDeductions: '90deg=2d, 45deg=1d, 135deg=3d (IS 2502)',
      },
      generalNotes: [
        'All concrete in seismic frame Zones III–V shall be >= M25 (>= M30 for >= 10 stories) with ductile Fe500D/Fe550D rebar (elongation >= 14.5%).',
        'All beam and column transverse stirrups/links shall be >= 8 mm closed hoops with 135-deg seismic hooks (tail >= max(10d, 75 mm)).',
        'First beam stirrup starts at 50 mm from column face; maintain confining 2d spacing at both ends per IS 13920 Cl. 6.3.5.',
        'Footings rest on >= 125 mm PCC (1:2:4) projecting 100 mm beyond concrete pad with minimum 500 mm clearance from septic/underground tanks.',
        'Discontinuous beam/slab/footing bars terminate with >= 150 mm standard L-hooks; stagger all bar laps >= 1.3 Ld apart.',
      ],
    },
  };
}
