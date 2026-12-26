import type { ColumnSectionType, FramingSystemId } from '@ai-floor-planner/core';
import {
  computeInstalledCostBreakdown,
  USD_TO_INR_RATE,
  type MissingCostInput,
  type RateProvenanceEntry,
  type ResolvedInstalledCostSchedule,
} from './installed-cost.js';
import type {
  DerivedBuildingFrame,
  FrameShearWallMeta,
  FrameSlabPanelMeta,
} from './building-to-frame.js';
import {
  checkFlatSlabPunchingShear,
  synthesizePanelSlabDesign,
  type FlatSlabPunchingResult,
} from './beam-slab-designers.js';
import {
  synthesizeBeamDetailing,
  synthesizeColumnDetailing,
  synthesizeSlabDetailing,
  type BeamZonedDetailing,
  type ColumnSiteDetailing,
  type SlabSiteDetailing,
} from './site-detailing.js';

type LocalCheckStatus = 'PASS' | 'WARN' | 'FAIL';

export interface PourabilityCheck {
  readonly status: 'PASS' | 'CONGESTED';
  readonly clearSpacingMm: number;
  readonly minRequiredMm: number;
  readonly aggregateSizeMm: number;
  readonly note: string;
}

export interface MemberKnowHow {
  readonly summary: string;
  readonly governingClause: string;
  readonly siteCheckpoints: readonly string[];
}

export interface CrossSectionSpec {
  readonly kind: 'COLUMN' | 'BEAM' | 'SLAB' | 'SHEAR_WALL' | 'FOOTING';
  readonly widthMm: number;
  readonly depthMm: number;
  readonly coverMm: number;
  readonly longitudinalLabel: string;
  readonly transverseLabel: string;
  readonly topBars?: { readonly count: number; readonly diaMm: number };
  readonly bottomBars?: { readonly count: number; readonly diaMm: number };
  readonly cornerBars?: { readonly count: number; readonly diaMm: number };
  readonly meshSpacingMm?: number;
  readonly boundaryBars?: { readonly count: number; readonly diaMm: number };
  readonly columnDetailing?: ColumnSiteDetailing;
  readonly beamDetailing?: BeamZonedDetailing;
  readonly slabDetailing?: SlabSiteDetailing;
}

export interface SlabDesignResult {
  readonly id: string;
  readonly tag: string;
  readonly floorIndex: number;
  readonly floorName: string;
  readonly panelType: 'TWO_WAY' | 'ONE_WAY';
  readonly lxM: number;
  readonly lyM: number;
  readonly aspectRatio: number;
  readonly thicknessMm: number;
  readonly areaM2: number;
  readonly footprintMm?: FrameSlabPanelMeta['footprintMm'];
  readonly xMinMm: number;
  readonly xMaxMm: number;
  readonly yMinMm: number;
  readonly yMaxMm: number;
  readonly levelElevationMm: number;
  readonly selfWeightKnM2: number;
  readonly floorFinishKnM2: number;
  readonly liveLoadKnM2: number;
  readonly factoredUdlKnM2: number;
  readonly alphaX: number;
  readonly alphaY: number;
  readonly muxKnMPerM: number;
  readonly muyKnMPerM: number;
  readonly effectiveDepthMm: number;
  readonly mainBarX: string;
  readonly distBarY: string;
  readonly topSupportSteel: string;
  readonly punchingShearDc: number;
  readonly deflectionRatioLd: number;
  readonly allowableLd: number;
  readonly crackWidthMm: number;
  readonly concreteM3: number;
  readonly steelKg: number;
  readonly dcRatio: number;
  readonly status: LocalCheckStatus;
  readonly punchingCheck?: FlatSlabPunchingResult;
  readonly sunkenWetDropMm?: number;
  readonly pourability: PourabilityCheck;
  readonly knowHow: MemberKnowHow;
  readonly crossSection: CrossSectionSpec;
  readonly slabDetailing?: SlabSiteDetailing;
}

export interface PourStageSummary {
  readonly stageIndex: number;
  readonly stageName: string;
  readonly floorIndex: number;
  readonly concreteM3: number;
  readonly steelMt: number;
  readonly shutteringM2: number;
  readonly cementBags: number;
  readonly sandM3: number;
  readonly aggregateM3: number;
  readonly materialCostInr: number;
  readonly labourCostInr: number;
  readonly installedCostInr: number;
  readonly estimatedCostInr: number;
  readonly estimatedCostUsd: number;
  readonly embodiedCarbonTonnes: number;
  readonly cumulativeConcreteM3: number;
  readonly cumulativeSteelMt: number;
  readonly cumulativeShutteringM2: number;
  readonly cumulativeMaterialCostInr: number;
  readonly cumulativeLabourCostInr: number;
  readonly cumulativeCostInr: number;
  readonly cumulativeCostUsd: number;
  readonly cumulativeCarbonTonnes: number;
  readonly memberIds: readonly string[];
}

export interface CostAndCarbonSummary {
  readonly currency: 'INR' | 'USD';
  readonly concreteRatePerM3: number;
  readonly steelRatePerMt: number;
  readonly shutteringRatePerM2: number;
  readonly concretePlacementLabourPerM3: number;
  readonly rebarFixingLabourPerMt: number;
  readonly shutteringLabourPerM2: number;
  readonly totalConcreteM3: number;
  readonly totalSteelKg: number;
  readonly totalSteelMt: number;
  readonly totalShutteringM2: number;
  readonly totalCementBags: number;
  readonly totalSandM3: number;
  readonly totalAggregateM3: number;
  readonly concreteMaterialInr: number;
  readonly steelMaterialInr: number;
  readonly shutteringMaterialInr: number;
  readonly materialCostInr: number;
  readonly concretePlacementLabourInr: number;
  readonly rebarFixingLabourInr: number;
  readonly shutteringLabourInr: number;
  readonly labourCostInr: number;
  readonly installedCostInr: number;
  readonly installedCostUsd: number;
  readonly totalCostInr: number;
  readonly totalCostUsd: number;
  readonly materialSharePct: number;
  readonly labourSharePct: number;
  readonly doubleCountingGuard: {
    readonly noOverlapVerified: true;
    readonly materialBasis: 'MATERIAL_SUPPLY_ONLY';
    readonly labourBasis: 'LABOUR_INSTALLATION_ONLY';
    readonly reconciliationDeltaInr: number;
  };
  readonly rateLocality: string;
  readonly rateEffectiveDate: string;
  readonly rateStatus: ResolvedInstalledCostSchedule['status'];
  readonly rateProvenance: readonly RateProvenanceEntry[];
  readonly missingInputs: readonly MissingCostInput[];
  readonly embodiedCarbonTonnes: number;
  readonly concreteCarbonKgPerM3: number;
}

export interface StoryDeformationVector {
  readonly storyIndex: number;
  readonly storyName: string;
  readonly dxMm: number;
  readonly dyMm: number;
  readonly twistRad: number;
  readonly gravitySagMm: number;
}

export interface DeformationModesMap {
  readonly GRAVITY: readonly StoryDeformationVector[];
  readonly EQX: readonly StoryDeformationVector[];
  readonly EQY: readonly StoryDeformationVector[];
  readonly WIND: readonly StoryDeformationVector[];
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

function parseCountDia(spec: string): { count: number; dia: number } {
  const m = /(\d+)\s*-\s*#?\s*(\d+)/.exec(spec);
  return m ? { count: Number(m[1]), dia: Number(m[2]) } : { count: 4, dia: 16 };
}

export function evaluateSlabPanels(
  derived: DerivedBuildingFrame,
  panelMetas: readonly FrameSlabPanelMeta[],
  colReactionsByNode: ReadonlyMap<string, number>,
): SlabDesignResult[] {
  const fck = derived.fckMpa;
  const fy = derived.fyMpa;
  const gammaS = derived.steelDensityKgM3;
  const coverSlab = 20;

  return panelMetas.map(panel => {
    const aspect = r2(panel.lyM / Math.max(0.5, panel.lxM));
    const spanXMm = Math.max(400, panel.xMaxMm - panel.xMinMm);
    const spanYMm = Math.max(400, panel.yMaxMm - panel.yMinMm);
    const panelDesign = synthesizePanelSlabDesign({
      lxM: panel.lxM,
      lyM: panel.lyM,
      spanXMm,
      spanYMm,
      thicknessMm: panel.thicknessMm,
      autoThickness: false,
      floorFinishKnM2: panel.floorFinishKnM2,
      liveLoadKnM2: panel.liveLoadKnM2,
      fckMpa: fck,
      fyMpa: fy,
      coverMm: coverSlab,
      continuousEdges: panel.continuousEdges,
      framingSystem: derived.framingSystem,
    });
    const isTwoWay = panelDesign.panelRole === 'TWO_WAY';
    const alphaX = Math.max(panelDesign.table26.alphaXPos, panelDesign.table26.alphaXNeg);
    const alphaY = Math.max(panelDesign.table26.alphaYPos, panelDesign.table26.alphaYNeg);

    const lxMm = panel.lxM * 1000;
    const mux = r2(alphaX * panel.factoredUdlKnM2 * panel.lxM * panel.lxM);
    const muy = r2((isTwoWay ? alphaY : 0.025) * panel.factoredUdlKnM2 * panel.lxM * panel.lxM);
    const dEff = panelDesign.dxMm;

    const astMin = 0.0012 * 1000 * panel.thicknessMm; // HYSD Fe415/Fe500 IS 456 Cl. 26.5.2.1
    const astReqX = Math.max(astMin, panelDesign.astReqXPosMm2, panelDesign.astReqXNegMm2);
    const astReqY = Math.max(astMin, panelDesign.astReqYPosMm2, panelDesign.astReqYNegMm2);

    const barArea12 = 113.1;
    const barArea10 = 78.54;
    const barArea8 = 50.27;
    const pickBarAndSpacing = (astReq: number) => {
      const dia = astReq > 750 ? 12 : astReq > 480 ? 10 : 8;
      const area = dia === 12 ? barArea12 : dia === 10 ? barArea10 : barArea8;
      const raw = (1000 * area) / Math.max(1, astReq);
      // Floor pitch to standard spacing strictly <= raw so Ast_prov >= Ast_req
      const spacing =
        raw >= 200 ? 200 :
        raw >= 175 ? 175 :
        raw >= 150 ? 150 :
        raw >= 125 ? 125 :
        raw >= 100 ? 100 :
        raw >= 85 ? 85 : 75;
      return { dia, spacing, astProv: (1000 * area) / spacing };
    };
    const mainPick = pickBarAndSpacing(astReqX / 0.90);
    const distPick = pickBarAndSpacing(astReqY / 0.90);
    const mainDia = mainPick.dia;
    const spacingX = mainPick.spacing;
    const astProvX = mainPick.astProv;
    const distDia = distPick.dia;
    const spacingY = distPick.spacing;
    const astProvY = distPick.astProv;

    const flexureDc = Math.max(astReqX / Math.max(1, astProvX), astReqY / Math.max(1, astProvY));

    // IS 456 Cl. 23.2.1 & Fig. 4 L/d check
    const allowableLd = panelDesign.allowableLdRatio;
    const deflectionRatioLd = r1(lxMm / dEff);
    const deflectionDc = deflectionRatioLd / allowableLd;

    // Punching shear around supporting column (IS 456 Cl. 31.6 with perimeter position & unbalanced moment)
    const maxColReactionKn = panel.supportingColumnIds.reduce(
      (best, cid) => Math.max(best, colReactionsByNode.get(cid) ?? 180),
      180,
    );
    const storiesAbove = Math.max(1, derived.levels.length - panel.floorIndex);
    const perFloorColShareKn = maxColReactionKn / storiesAbove;
    const tributaryPanelLoadKn = (panel.factoredUdlKnM2 * panel.areaM2) / 4;
    const isOuterX = panel.xMinMm <= derived.boundsMm.minX + 500 || panel.xMaxMm >= derived.boundsMm.maxX - 500;
    const isOuterY = panel.yMinMm <= derived.boundsMm.minY + 500 || panel.yMaxMm >= derived.boundsMm.maxY - 500;
    const colPos = isOuterX && isOuterY ? 'CORNER' : isOuterX || isOuterY ? 'EDGE' : 'INTERIOR';
    const posColMult = colPos === 'INTERIOR' ? 1.0 : colPos === 'EDGE' ? 0.65 : 0.40;
    const posPanelMult = colPos === 'INTERIOR' ? 3.5 : colPos === 'EDGE' ? 1.85 : 1.0;
    const vPunchKn =
      derived.framingSystem === 'flat_slab_drop'
        ? Math.max(perFloorColShareKn * posColMult, tributaryPanelLoadKn * posPanelMult)
        : Math.min(perFloorColShareKn, tributaryPanelLoadKn);
    const supCol = panel.supportingColumnIds
      .map(cid => derived.columns.find(c => c.id === cid))
      .find(Boolean);
    const colW = supCol ? supCol.widthMm : 450;
    const colD = supCol ? supCol.depthMm : 500;
    const dropExtraMm = derived.framingSystem === 'flat_slab_drop' ? Math.max(125, Math.round(panel.thicknessMm * 0.5)) : 0;
    const punchingCheck = checkFlatSlabPunchingShear({
      vuKn: vPunchKn,
      unbalancedMomentKnM: colPos === 'INTERIOR' ? mux * 0.35 : mux * 0.65,
      colWidthMm: colW,
      colDepthMm: colD,
      slabDepthMm: panel.thicknessMm,
      dropPanelDepthMm: dropExtraMm,
      coverMm: coverSlab,
      fckMpa: fck,
      columnPosition: colPos,
    });
    const punchingShearDc = punchingCheck.reinforcedDcRatio;
    const isSmallWetBay = panel.areaM2 <= 12.0 && /s\d+/i.test(panel.tag) && panel.continuousEdges?.left !== false && panel.continuousEdges?.right !== false;
    const sunkenWetDropMm = isSmallWetBay ? 200 : undefined;

    const crackWidthMm = r3(Math.min(0.28, (spacingX / 150) * flexureDc * 0.14));
    const dcRatio = r3(Math.max(flexureDc, deflectionDc, punchingShearDc));
    const status: LocalCheckStatus = dcRatio > 0.95 ? 'FAIL' : dcRatio >= 0.70 ? 'WARN' : 'PASS';

    const concreteM3 = r2(panel.areaM2 * (panel.thicknessMm / 1000));
    const lenMatX = Math.ceil((panel.yMaxMm - panel.yMinMm) / spacingX) * panel.lxM;
    const lenMatY = Math.ceil((panel.xMaxMm - panel.xMinMm) / spacingY) * panel.lyM;
    const steelKg = Math.round(
      (lenMatX * ((Math.PI * mainDia * mainDia) / 4e6) * gammaS +
        lenMatY * ((Math.PI * distDia * distDia) / 4e6) * gammaS) *
        1.25, // +25% for top negative edge strips & chairs
    );

    const clearSpacingMm = spacingX - mainDia;
    const minRequiredMm = Math.max(mainDia, 25);
    const slabDetailing = synthesizeSlabDetailing({
      lxM: panel.lxM,
      lyM: panel.lyM,
      spanXMm,
      spanYMm,
      thicknessMm: panel.thicknessMm,
      coverMm: coverSlab,
      mainDiaXMm: mainDia,
      spacingXMm: spacingX,
      distDiaYMm: distDia,
      spacingYMm: spacingY,
      fckMpa: fck,
      fyMpa: fy,
      floorFinishKnM2: panel.floorFinishKnM2,
      liveLoadKnM2: panel.liveLoadKnM2,
      continuousEdges: panel.continuousEdges,
      discontinuousEdges:
        (panel.xMinMm <= derived.boundsMm.minX + 500 || panel.xMaxMm >= derived.boundsMm.maxX - 500 ? 1 : 0) +
        (panel.yMinMm <= derived.boundsMm.minY + 500 || panel.yMaxMm >= derived.boundsMm.maxY - 500 ? 1 : 0) as 0 | 1 | 2,
    });

    return {
      id: panel.id,
      tag: panel.tag,
      floorIndex: panel.floorIndex,
      floorName: panel.floorName,
      panelType: isTwoWay ? 'TWO_WAY' : 'ONE_WAY',
      lxM: panel.lxM,
      lyM: panel.lyM,
      aspectRatio: aspect,
      thicknessMm: panel.thicknessMm,
      areaM2: panel.areaM2,
      footprintMm: panel.footprintMm,
      xMinMm: panel.xMinMm,
      xMaxMm: panel.xMaxMm,
      yMinMm: panel.yMinMm,
      yMaxMm: panel.yMaxMm,
      levelElevationMm: panel.levelElevationMm,
      selfWeightKnM2: panel.selfWeightKnM2,
      floorFinishKnM2: panel.floorFinishKnM2,
      liveLoadKnM2: panel.liveLoadKnM2,
      factoredUdlKnM2: panel.factoredUdlKnM2,
      alphaX,
      alphaY,
      muxKnMPerM: mux,
      muyKnMPerM: muy,
      effectiveDepthMm: dEff,
      mainBarX: `#${mainDia} @ ${spacingX} c/c`,
      distBarY: `#${distDia} @ ${spacingY} c/c`,
      topSupportSteel: `#${mainDia} @ ${spacingX} c/c (L/4 Top)`,
      punchingShearDc,
      deflectionRatioLd,
      allowableLd,
      crackWidthMm,
      concreteM3,
      steelKg,
      dcRatio,
      status,
      punchingCheck,
      ...(sunkenWetDropMm ? { sunkenWetDropMm } : {}),
      pourability: {
        status: clearSpacingMm >= minRequiredMm ? 'PASS' : 'CONGESTED',
        clearSpacingMm,
        minRequiredMm,
        aggregateSizeMm: 20,
        note:
          clearSpacingMm >= minRequiredMm
            ? `Bar spacing ${clearSpacingMm} mm clear >= 25 mm (20mm agg.) allows easy concrete compaction.`
            : `Tight spacing ${clearSpacingMm} mm — use 12mm aggregate or larger diameter bar at wider pitch.`,
      },
      knowHow: {
        summary: `${isTwoWay ? 'Two-Way' : 'One-Way'} RCC slab panel (${panel.lxM}m × ${panel.lyM}m, Ly/Lx=${aspect}). Load wu=${panel.factoredUdlKnM2.toFixed(1)} kN/m² produces Mux=${mux} kN·m/m along short span.`,
        governingClause: isTwoWay ? 'IS 456:2000 Annex D Table 26 & Cl. 23.2.1' : 'IS 456:2000 Cl. 22.2 & Cl. 23.2.1',
        siteCheckpoints: [
          `Maintain 20mm PVC cover chairs @ 1.0m grid under bottom mesh.`,
          `Provide #${mainDia} @ ${spacingX} top hogging mats extending L/4 across continuous supports.`,
          `Verify L/d = ${deflectionRatioLd} remains <= allowable ${allowableLd} before striking props.`,
        ],
      },
      crossSection: {
        kind: 'SLAB',
        widthMm: 1000,
        depthMm: panel.thicknessMm,
        coverMm: 20,
        longitudinalLabel: `Bot X: #${mainDia} @ ${spacingX} / Y: #${distDia} @ ${spacingY}`,
        transverseLabel: `Top Edge: #${mainDia} @ ${spacingX} c/c`,
        bottomBars: { count: Math.max(4, Math.floor(1000 / spacingX)), diaMm: mainDia },
        topBars: { count: 4, diaMm: mainDia },
        meshSpacingMm: spacingX,
        slabDetailing,
      },
    };
  });
}

export type {
  BeamZonedDetailing,
  ColumnEfficiencyTier,
  ColumnInternalLinkSpec,
  ColumnSiteDetailing,
  PostTensionedBeamSpec,
  SlabSiteDetailing,
} from './site-detailing.js';

export function buildBeamInspectionData(
  beam: {
    widthMm: number;
    depthMm: number;
    spanM: number;
    vuKn: number;
    muKnM: number;
    flexureDc: number;
    shearDc: number;
    deflectionDc: number;
    topBottomBars: string;
    stirrups: string;
    serviceDlKnPerM?: number;
    serviceLlKnPerM?: number;
    fckMpa?: number;
    fyMpa?: number;
    framingSystem?: FramingSystemId;
    beamRoleTag?: string;
    tuKnM?: number;
    isCantilever?: boolean;
    isStairZBeam?: boolean;
  },
  coverMm: number,
) {
  const [topRaw, botRaw] = beam.topBottomBars.split('+').map(s => s.trim());
  const top = parseCountDia(topRaw ?? '2-#12');
  const bot = parseCountDia(botRaw ?? topRaw ?? '3-#16');
  const maxDia = Math.max(top.dia, bot.dia);
  const stirrupDia = beam.stirrups.includes('10') ? 10 : 8;
  const maxLayerBars = Math.max(top.count, bot.count);
  const clearSpacingMm = Math.round(
    (beam.widthMm - 2 * coverMm - 2 * stirrupDia - maxLayerBars * maxDia) / Math.max(1, maxLayerBars - 1),
  );
  const minRequiredMm = Math.max(maxDia, 25);
  const status: 'PASS' | 'CONGESTED' = clearSpacingMm >= minRequiredMm ? 'PASS' : 'CONGESTED';
  const dEff = Math.max(150, beam.depthMm - coverMm - stirrupDia - maxDia / 2);
  const deflectionRatioLd = r1((beam.spanM * 1000) / dEff);
  const allowableLd = beam.framingSystem === 'pt_long_span' ? 36.0 : 29.9;
  const crackWidthMm = r3(Math.min(0.32, Math.max(0.06, beam.flexureDc * 0.21)));
  const midSpacingMatch = /@\s*(\d+)/.exec(beam.stirrups);
  const beamDetailing = synthesizeBeamDetailing({
    widthMm: beam.widthMm,
    depthMm: beam.depthMm,
    spanMm: Math.round(beam.spanM * 1000),
    coverMm,
    fckMpa: beam.fckMpa ?? 30,
    fyMpa: beam.fyMpa ?? 500,
    muKnM: beam.muKnM,
    vuKn: beam.vuKn,
    tuKnM: beam.tuKnM,
    serviceDlKnPerM: beam.serviceDlKnPerM ?? 14,
    serviceLlKnPerM: beam.serviceLlKnPerM ?? 4,
    topBotSpec: beam.topBottomBars,
    stirrupDiaMm: stirrupDia,
    midspanStirrupSpacingMm: Number(midSpacingMatch?.[1] ?? 150),
    framingSystem: beam.framingSystem,
    beamRoleTag: beam.beamRoleTag,
    isCantilever: beam.isCantilever,
    isStairZBeam: beam.isStairZBeam,
  });

  return {
    pourability: {
      status,
      clearSpacingMm,
      minRequiredMm,
      aggregateSizeMm: 20,
      note:
        status === 'PASS'
          ? `Clear horizontal bar gap ${clearSpacingMm} mm >= ${minRequiredMm} mm permits needle vibrator insertion.`
          : `Bar congestion (${clearSpacingMm} mm < ${minRequiredMm} mm): bundle bars in 2 layers or widen beam web.`,
    },
    deflectionRatioLd,
    allowableLd,
    crackWidthMm,
    knowHow: {
      summary: beamDetailing.ptSpec
        ? `Post-Tensioned Band Beam (${beam.widthMm}×${beam.depthMm}mm, L=${beam.spanM}m) balancing ${beamDetailing.ptSpec.balancedLoadPct}% DL via ${beamDetailing.ptSpec.strandCount}-Ø${beamDetailing.ptSpec.strandDiaMm}mm strands (IS 1343:2012).`
        : `Moment frame beam (${beam.widthMm}×${beam.depthMm}mm, L=${beam.spanM}m) resisting Mu=${beam.muKnM} kN·m and Vu=${beam.vuKn} kN.`,
      governingClause: beamDetailing.ptSpec
        ? 'IS 1343:2012 (Transfer/Service Fiber Stresses) & IS 456 Cl. 26.5.1'
        : 'IS 456:2000 Cl. 26.5.1 & IS 13920:2016 Cl. 6.3 (2d confinement)',
      siteCheckpoints: [
        `Tighten 135° closed seismic stirrups @ ${beamDetailing.stirrupSupportSpacingMm}mm c/c over 2d (${beamDetailing.stirrupSupportZoneMm}mm) from column faces.`,
        beamDetailing.sideFaceRequired
          ? `Provide side-face web steel (${beamDetailing.sideFaceSteelLabel}) per IS 456 Cl. 26.5.1.3.`
          : `Maintain ${coverMm}mm side & soffit mortar/PVC spacers prior to pour.`,
        beamDetailing.ptSpec
          ? `Stress ${beamDetailing.ptSpec.strandCount}-Ø${beamDetailing.ptSpec.strandDiaMm}mm strands to Pi=${beamDetailing.ptSpec.jackingForceKn} kN after transfer strength >= 0.75 fck.`
          : `Curtail top support extra steel at 0.30L (${Math.round(beam.spanM * 300)}mm); avoid splicing top bars near midspan.`,
      ],
    },
    crossSection: {
      kind: 'BEAM' as const,
      widthMm: beam.widthMm,
      depthMm: beam.depthMm,
      coverMm,
      longitudinalLabel: beamDetailing.ptSpec
        ? `${beamDetailing.ptSpec.strandCount}-Ø${beamDetailing.ptSpec.strandDiaMm}mm PT + ${beam.topBottomBars}`
        : beam.topBottomBars,
      transverseLabel: `${beamDetailing.stirrupSupportLabel} / ${beamDetailing.stirrupMidspanSpacingMm} mid`,
      topBars: { count: top.count, diaMm: top.dia },
      bottomBars: { count: bot.count, diaMm: bot.dia },
      beamDetailing,
    },
  };
}

export function buildColumnInspectionData(
  col: {
    widthMm: number;
    depthMm: number;
    puKn: number;
    muxKnM: number;
    muyKnM: number;
    dcRatio: number;
    bars: string;
    ties: string;
    steelRatioPct: number;
    fckMpa?: number;
    fyMpa?: number;
    columnType?: ColumnSectionType;
    steelCoreAreaMm2?: number;
    clearHeightMm?: number;
  },
  coverMm: number,
) {
  const { count, dia } = parseCountDia(col.bars);
  const tieDia = col.ties.includes('10') ? 10 : 8;
  const barsPerFace = Math.max(2, Math.ceil(count / 4) + 1);
  const clearSpacingMm = Math.round(
    (Math.min(col.widthMm, col.depthMm) - 2 * coverMm - 2 * tieDia - barsPerFace * dia) / Math.max(1, barsPerFace - 1),
  );
  const minRequiredMm = Math.max(dia, 25);
  const status: 'PASS' | 'CONGESTED' = clearSpacingMm >= minRequiredMm ? 'PASS' : 'CONGESTED';
  const crackWidthMm = r3(Math.min(0.24, Math.max(0.05, col.dcRatio * 0.16)));
  const columnDetailing = synthesizeColumnDetailing({
    widthMm: col.widthMm,
    depthMm: col.depthMm,
    barCount: count,
    barDiaMm: dia,
    coverMm,
    tieDiaMm: tieDia,
    fckMpa: col.fckMpa ?? 30,
    fyMpa: col.fyMpa ?? 500,
    steelRatioPct: col.steelRatioPct,
    columnType: col.columnType ?? 'rectangular_rcc',
    steelCoreAreaMm2: col.steelCoreAreaMm2,
    clearHeightMm: col.clearHeightMm,
  });

  return {
    pourability: {
      status,
      clearSpacingMm,
      minRequiredMm,
      aggregateSizeMm: 20,
      note:
        status === 'PASS'
          ? `Column bar gap ${clearSpacingMm} mm >= ${minRequiredMm} mm avoids honeycombing around lapping zones.`
          : `Dense column cage (${clearSpacingMm} mm gap) — ${columnDetailing.doubleLayerCage ? 'split into double-layer inner core' : 'stagger lap splices above mid-height'} and vibrate in 450mm lifts.`,
    },
    crackWidthMm,
    knowHow: {
      summary: `Biaxially loaded RCC column (${col.widthMm}×${col.depthMm}mm, ρ=${col.steelRatioPct}%, ${columnDetailing.internalTieCount} internal cross-ties/links) carrying Pu=${col.puKn} kN & biaxial M=(${col.muxKnM}, ${col.muyKnM}) kN·m.`,
      governingClause: 'IS 456:2000 Cl. 26.5.3.2 & IS 13920:2016 Cl. 7.3 (Special Confining Cross-Ties)',
      siteCheckpoints: [
        `Provide ${columnDetailing.internalTieCount} internal closed/135° cross-tie(s) restraining every bar >75mm from corners; Ash=${columnDetailing.ashProvidedMm2} >= ${columnDetailing.ashRequiredMm2} mm².`,
        `Confine lo=${columnDetailing.confiningZoneLoMm}mm at both ends @ ${columnDetailing.hoopSpacingLoMm}mm c/c; stagger 50% mid-height laps (${columnDetailing.lapCompressionMm}mm comp / ${columnDetailing.lapTensionMm}mm tens).`,
        `Continue confining ties cleanly through the beam-column joint core with 135° 10d hooks.`,
      ],
    },
    crossSection: {
      kind: 'COLUMN' as const,
      widthMm: col.widthMm,
      depthMm: col.depthMm,
      coverMm,
      longitudinalLabel: col.bars,
      transverseLabel: col.ties,
      cornerBars: { count, diaMm: dia },
      columnDetailing,
    },
  };
}

export function buildShearWallInspectionData(sw: {
  lengthMm: number;
  thicknessMm: number;
  puKn: number;
  vuKn: number;
  dcRatio: number;
  verticalCurtain: string;
  horizontalCurtain: string;
  boundaryElementBars: string;
  boundaryHoops: string;
}) {
  const bInfo = parseCountDia(sw.boundaryElementBars);
  const spacingMm = sw.verticalCurtain.includes('125') ? 125 : 150;
  const webDia = sw.verticalCurtain.includes('12') ? 12 : 10;
  const clearSpacingMm = spacingMm - webDia;
  const minRequiredMm = 25;

  return {
    pourability: {
      status: (clearSpacingMm >= minRequiredMm ? 'PASS' : 'CONGESTED') as 'PASS' | 'CONGESTED',
      clearSpacingMm,
      minRequiredMm,
      aggregateSizeMm: 20,
      note: `Dual-curtain grid at ${spacingMm}mm pitch provides ${clearSpacingMm} mm tremie/poker clearance.`,
    },
    crackWidthMm: r3(Math.min(0.22, sw.dcRatio * 0.14)),
    knowHow: {
      summary: `Lift-core RCC shear wall (${sw.lengthMm}×${sw.thicknessMm}mm) carrying Vu=${sw.vuKn} kN lateral core shear with confined boundary zones.`,
      governingClause: 'IS 13920:2016 Clause 10 (Special Shear Walls & Boundary Elements)',
      siteCheckpoints: [
        `Keep both orthogonal curtains tied with #8 cross-ties @ 300mm staggered grid.`,
        `Maintain confined boundary element hoops (${sw.boundaryHoops}) at both ends over 0.15 Lw.`,
        `Anchor vertical curtain bars >= Ld into raft/foundation pad.`,
      ],
    },
    crossSection: {
      kind: 'SHEAR_WALL' as const,
      widthMm: sw.lengthMm,
      depthMm: sw.thicknessMm,
      coverMm: 25,
      longitudinalLabel: `${sw.verticalCurtain} | Ends: ${sw.boundaryElementBars}`,
      transverseLabel: `${sw.horizontalCurtain} | ${sw.boundaryHoops}`,
      boundaryBars: { count: bInfo.count, diaMm: bInfo.dia },
      meshSpacingMm: spacingMm,
    },
  };
}

export function buildFootingInspectionData(
  ftg: {
    lengthM: number;
    widthM: number;
    depthMm: number;
    rebar: string;
    bearingPressureKpa: number;
    sbcKnM2: number;
    punchingShearDc: number;
    serviceLoadKn: number;
  },
  coverMm: number,
) {
  const barDia = ftg.rebar.includes('16') ? 16 : 12;
  const clearSpacingMm = 150 - barDia;
  return {
    pourability: {
      status: 'PASS' as const,
      clearSpacingMm,
      minRequiredMm: 25,
      aggregateSizeMm: 20,
      note: `Bottom mat @ 150 c/c gives ${clearSpacingMm} mm clear gap over 75mm M10 PCC bed.`,
    },
    crackWidthMm: r3(Math.min(0.26, (ftg.bearingPressureKpa / Math.max(1, ftg.sbcKnM2)) * 0.18)),
    knowHow: {
      summary: `Isolated pad footing (${ftg.lengthM}×${ftg.widthM}m, D=${ftg.depthMm}mm), bearing pressure ${ftg.bearingPressureKpa} kPa vs SBC ${ftg.sbcKnM2} kPa.`,
      governingClause: 'IS 456:2000 Cl. 34 (Isolated Footings, One-Way & Two-Way Punching)',
      siteCheckpoints: [
        `Pour minimum 75mm M10 PCC blinding layer before setting ${coverMm}mm granite cover blocks.`,
        `Turn up 90° L-hooks (>= 300mm) on all bottom mat ends along both X and Y axes.`,
        `Check punching shear D/C (${ftg.punchingShearDc}) with continuous pedestal starter dowels.`,
      ],
    },
    crossSection: {
      kind: 'FOOTING' as const,
      widthMm: Math.round(ftg.widthM * 1000),
      depthMm: ftg.depthMm,
      coverMm,
      longitudinalLabel: ftg.rebar,
      transverseLabel: `75mm PCC + ${coverMm}mm Cover`,
      bottomBars: { count: Math.max(6, Math.floor((ftg.widthM * 1000) / 150)), diaMm: barDia },
      meshSpacingMm: 150,
    },
  };
}

export function computePourSequenceCostAndCarbon(params: {
  derived: DerivedBuildingFrame;
  columns: readonly { id: string; floorIndex: number; widthMm: number; depthMm: number }[];
  beams: readonly { id: string; floorIndex: number; widthMm: number; depthMm: number; spanM: number }[];
  slabs: readonly SlabDesignResult[];
  shearWalls: readonly FrameShearWallMeta[];
  footings: readonly {
    footingId: string;
    lengthM: number;
    widthM: number;
    depthMm: number;
    profileQuantities?: { concreteM3: number; formworkM2: number };
  }[];
  boq: {
    columnsSteelKg: number;
    beamsSteelKg: number;
    shearWallsSteelKg: number;
    slabsSteelKg: number;
    footingsSteelKg: number;
    footingsConcreteM3?: number;
  };
}): { pourStages: PourStageSummary[]; costAndCarbon: CostAndCarbonSummary } {
  const { derived, columns, beams, slabs, shearWalls, footings, boq } = params;
  const fck = derived.fckMpa;
  const cementBagsPerM3 = fck <= 20 ? 6.5 : fck <= 25 ? 7.2 : fck <= 30 ? 8.0 : fck <= 35 ? 8.6 : fck <= 40 ? 9.2 : 10.0;
  const concreteCarbonKgPerM3 = Math.round(260 + (fck - 20) * 5.2); // 260..416 kg CO2e/m³
  const steelCarbonKgPerMt = 1850; // ~1.85 tCO2e / MT rebar

  const usdRate = USD_TO_INR_RATE;
  const cRateInr = derived.currency === 'USD' ? derived.concreteRatePerM3 * usdRate : derived.concreteRatePerM3;
  const sRateInr = derived.currency === 'USD' ? derived.steelRatePerMt * usdRate : derived.steelRatePerMt;
  const shRateInr = derived.currency === 'USD' ? derived.shutteringRatePerM2 * usdRate : derived.shutteringRatePerM2;
  const schedule: ResolvedInstalledCostSchedule = {
    currency: derived.currency,
    locality: derived.costRateLocality,
    effectiveDate: derived.costRateEffectiveDate,
    status: derived.costRateStatus,
    concreteRatePerM3: cRateInr,
    steelRatePerMt: sRateInr,
    shutteringRatePerM2: shRateInr,
    concretePlacementLabourPerM3: derived.concretePlacementLabourPerM3,
    rebarFixingLabourPerMt: derived.rebarFixingLabourPerMt,
    shutteringLabourPerM2: derived.shutteringLabourPerM2,
    provenance: derived.costRateProvenance,
    missingInputs: derived.costMissingInputs,
  };

  const colVolById = new Map(derived.columns.map(c => [c.id, (c.widthMm / 1000) * (c.depthMm / 1000) * (c.lengthMm / 1000)]));
  const colLenById = new Map(derived.columns.map(c => [c.id, c.lengthMm / 1000]));
  const totalColVol = Math.max(0.01, Array.from(colVolById.values()).reduce((a, b) => a + b, 0));

  const beamVolById = new Map(derived.beams.map(b => [b.id, (b.widthMm / 1000) * (b.depthMm / 1000) * (b.lengthMm / 1000)]));
  const totalBeamVol = Math.max(0.01, Array.from(beamVolById.values()).reduce((a, b) => a + b, 0));

  const swVolById = new Map(shearWalls.map(w => [w.id, (w.lengthMm / 1000) * (w.thicknessMm / 1000) * (w.heightMm / 1000)]));
  const totalSwVol = Math.max(0.01, Array.from(swVolById.values()).reduce((a, b) => a + b, 0));

  const totalSlabVol = Math.max(0.01, slabs.reduce((s, p) => s + p.concreteM3, 0));
  const ftgRawVol = footings.reduce(
    (s, f) => s + (f.profileQuantities?.concreteM3 ?? f.lengthM * f.widthM * (f.depthMm / 1000)),
    0,
  );
  const ftgTotalVol = Math.max(0.01, (boq.footingsConcreteM3 ?? 0) > 0 ? (boq.footingsConcreteM3 ?? 0) : ftgRawVol);

  const stagesDraft: Array<{
    stageIndex: number;
    stageName: string;
    floorIndex: number;
    concreteM3: number;
    steelKg: number;
    shutteringM2: number;
    memberIds: string[];
  }> = [];

  // Stage 0: Foundation & Footings
  const ftgShutter = footings.reduce(
    (s, f) => s + (f.profileQuantities?.formworkM2 ?? 2 * (f.lengthM + f.widthM) * (f.depthMm / 1000)),
    0,
  );
  stagesDraft.push({
    stageIndex: 0,
    stageName: 'Stage 0 · Foundation & Footings',
    floorIndex: -1,
    concreteM3: ftgTotalVol,
    steelKg: boq.footingsSteelKg,
    shutteringM2: ftgShutter,
    memberIds: footings.map(f => f.footingId),
  });

  // Stages 1..N: Story Columns + Lift Core + Beams + Slab Panels
  derived.levels.forEach((lvl, sIdx) => {
    const fCols = columns.filter(c => c.floorIndex === sIdx);
    const fBeams = beams.filter(b => b.floorIndex === sIdx);
    const fSws = shearWalls.filter(w => w.floorIndex === sIdx);
    const fSlabs = slabs.filter(p => p.floorIndex === sIdx);

    const cVol = fCols.reduce((s, c) => s + (colVolById.get(c.id) ?? 0), 0);
    const bVol = fBeams.reduce((s, b) => s + (beamVolById.get(b.id) ?? 0), 0);
    const wVol = fSws.reduce((s, w) => s + (swVolById.get(w.id) ?? 0), 0);
    const slVol = fSlabs.length > 0
      ? fSlabs.reduce((s, p) => s + p.concreteM3, 0)
      : lvl.floorAreaM2 * (lvl.slabThicknessMm / 1000);

    const cSteel = (cVol / totalColVol) * boq.columnsSteelKg;
    const bSteel = (bVol / totalBeamVol) * boq.beamsSteelKg;
    const wSteel = shearWalls.length > 0 ? (wVol / totalSwVol) * boq.shearWallsSteelKg : 0;
    const slSteel = fSlabs.length > 0
      ? (slVol / totalSlabVol) * boq.slabsSteelKg
      : (1 / Math.max(1, derived.levels.length)) * boq.slabsSteelKg;

    const cShutter = fCols.reduce((s, c) => s + 2 * ((c.widthMm + c.depthMm) / 1000) * (colLenById.get(c.id) ?? 3), 0);
    const bShutter = fBeams.reduce((s, b) => s + ((b.widthMm + 2 * b.depthMm) / 1000) * b.spanM, 0);
    const wShutter = fSws.reduce((s, w) => s + 2 * (w.lengthMm / 1000) * (w.heightMm / 1000), 0);
    const slShutter = fSlabs.length > 0 ? fSlabs.reduce((s, p) => s + p.areaM2, 0) : lvl.floorAreaM2;

    stagesDraft.push({
      stageIndex: sIdx + 1,
      stageName: `Stage ${sIdx + 1} · ${lvl.storyName}`,
      floorIndex: sIdx,
      concreteM3: cVol + bVol + wVol + slVol,
      steelKg: cSteel + bSteel + wSteel + slSteel,
      shutteringM2: cShutter + bShutter + wShutter + slShutter,
      memberIds: [
        ...fCols.map(c => c.id),
        ...fBeams.map(b => b.id),
        ...fSws.map(w => w.id),
        ...(fSlabs.length > 0 ? fSlabs.map(p => p.id) : [`SLAB_L${sIdx + 1}`]),
      ],
    });
  });

  let cumConc = 0;
  let cumSteel = 0;
  let cumShut = 0;
  let cumMaterialInr = 0;
  let cumLabourInr = 0;
  let cumCostInr = 0;
  let cumCarbon = 0;
  let totalBags = 0;
  let totalSand = 0;
  let totalAgg = 0;

  const pourStages: PourStageSummary[] = stagesDraft.map(st => {
    const steelMt = st.steelKg / 1000;
    const bags = Math.round(st.concreteM3 * cementBagsPerM3);
    const sand = st.concreteM3 * 0.44;
    const agg = st.concreteM3 * 0.88;
    const stageBreakdown = computeInstalledCostBreakdown({
      concreteM3: st.concreteM3,
      steelMt,
      shutteringM2: st.shutteringM2,
      schedule,
    });
    const carbonT = (st.concreteM3 * concreteCarbonKgPerM3 + steelMt * steelCarbonKgPerMt) / 1000;

    cumConc += st.concreteM3;
    cumSteel += steelMt;
    cumShut += st.shutteringM2;
    cumMaterialInr += stageBreakdown.materialCostInr;
    cumLabourInr += stageBreakdown.labourCostInr;
    cumCostInr += stageBreakdown.installedCostInr;
    cumCarbon += carbonT;
    totalBags += bags;
    totalSand += sand;
    totalAgg += agg;

    return {
      stageIndex: st.stageIndex,
      stageName: st.stageName,
      floorIndex: st.floorIndex,
      concreteM3: r2(st.concreteM3),
      steelMt: r2(steelMt),
      shutteringM2: r1(st.shutteringM2),
      cementBags: bags,
      sandM3: r2(sand),
      aggregateM3: r2(agg),
      materialCostInr: stageBreakdown.materialCostInr,
      labourCostInr: stageBreakdown.labourCostInr,
      installedCostInr: stageBreakdown.installedCostInr,
      estimatedCostInr: stageBreakdown.installedCostInr,
      estimatedCostUsd: stageBreakdown.installedCostUsd,
      embodiedCarbonTonnes: r2(carbonT),
      cumulativeConcreteM3: r2(cumConc),
      cumulativeSteelMt: r2(cumSteel),
      cumulativeShutteringM2: r1(cumShut),
      cumulativeMaterialCostInr: Math.round(cumMaterialInr),
      cumulativeLabourCostInr: Math.round(cumLabourInr),
      cumulativeCostInr: Math.round(cumCostInr),
      cumulativeCostUsd: Math.round(cumCostInr / usdRate),
      cumulativeCarbonTonnes: r2(cumCarbon),
      memberIds: st.memberIds,
    };
  });

  const totalBreakdown = computeInstalledCostBreakdown({
    concreteM3: cumConc,
    steelMt: cumSteel,
    shutteringM2: cumShut,
    schedule,
  });

  return {
    pourStages,
    costAndCarbon: {
      currency: derived.currency,
      concreteRatePerM3: derived.concreteRatePerM3,
      steelRatePerMt: derived.steelRatePerMt,
      shutteringRatePerM2: derived.shutteringRatePerM2,
      concretePlacementLabourPerM3: schedule.concretePlacementLabourPerM3,
      rebarFixingLabourPerMt: schedule.rebarFixingLabourPerMt,
      shutteringLabourPerM2: schedule.shutteringLabourPerM2,
      totalConcreteM3: r2(cumConc),
      totalSteelKg: totalBreakdown.quantities.steelKg,
      totalSteelMt: r2(cumSteel),
      totalShutteringM2: r1(cumShut),
      totalCementBags: totalBags,
      totalSandM3: r2(totalSand),
      totalAggregateM3: r2(totalAgg),
      concreteMaterialInr: totalBreakdown.material.concreteInr,
      steelMaterialInr: totalBreakdown.material.steelInr,
      shutteringMaterialInr: totalBreakdown.material.shutteringInr,
      materialCostInr: totalBreakdown.materialCostInr,
      concretePlacementLabourInr: totalBreakdown.labour.concretePlacementInr,
      rebarFixingLabourInr: totalBreakdown.labour.rebarFixingInr,
      shutteringLabourInr: totalBreakdown.labour.shutteringErectionInr,
      labourCostInr: totalBreakdown.labourCostInr,
      installedCostInr: totalBreakdown.installedCostInr,
      installedCostUsd: totalBreakdown.installedCostUsd,
      totalCostInr: totalBreakdown.installedCostInr,
      totalCostUsd: totalBreakdown.installedCostUsd,
      materialSharePct: totalBreakdown.materialSharePct,
      labourSharePct: totalBreakdown.labourSharePct,
      doubleCountingGuard: totalBreakdown.doubleCountingGuard,
      rateLocality: schedule.locality,
      rateEffectiveDate: schedule.effectiveDate,
      rateStatus: schedule.status,
      rateProvenance: schedule.provenance,
      missingInputs: schedule.missingInputs,
      embodiedCarbonTonnes: r2(cumCarbon),
      concreteCarbonKgPerM3,
    },
  };
}

export function buildDeformationModes(
  derived: DerivedBuildingFrame,
  stories: readonly {
    storyIndex: number;
    storyName: string;
    displacementMm: number;
    torsionRatio: number;
    windForceKn: number;
    lateralForceKn: number;
  }[],
  slabs: readonly SlabDesignResult[],
): DeformationModesMap {
  const [cmx, cmy] = derived.centerOfMassMm;
  const [crx, cry] = derived.centerOfRigidityMm;
  const eccX = cmx - crx;
  const eccY = cmy - cry;
  const spanDiag = Math.max(
    4000,
    Math.hypot(derived.boundsMm.maxX - derived.boundsMm.minX, derived.boundsMm.maxY - derived.boundsMm.minY),
  );
  const twistScaleX = (eccY / spanDiag) * 0.015;
  const twistScaleY = (eccX / spanDiag) * 0.015;

  const avgSlabSag = (storyIdx: number) => {
    const flSlabs = slabs.filter(s => s.floorIndex === storyIdx);
    const maxLx = flSlabs.length ? Math.max(...flSlabs.map(s => s.lxM * 1000)) : 4000;
    const avgDc = flSlabs.length ? flSlabs.reduce((a, b) => a + b.dcRatio, 0) / flSlabs.length : 0.55;
    return r2(Math.min(18, (maxLx / 250) * Math.max(0.35, avgDc)));
  };

  return {
    GRAVITY: stories.map(st => ({
      storyIndex: st.storyIndex,
      storyName: st.storyName,
      dxMm: 0,
      dyMm: 0,
      twistRad: 0,
      gravitySagMm: avgSlabSag(st.storyIndex),
    })),
    EQX: stories.map(st => ({
      storyIndex: st.storyIndex,
      storyName: st.storyName,
      dxMm: st.displacementMm,
      dyMm: r2(st.displacementMm * 0.08 * (st.torsionRatio - 1)),
      twistRad: Number(((st.displacementMm / spanDiag) * 1.4 * Math.sign(twistScaleX || 1) + twistScaleX).toFixed(5)),
      gravitySagMm: r2(avgSlabSag(st.storyIndex) * 0.5),
    })),
    EQY: stories.map(st => ({
      storyIndex: st.storyIndex,
      storyName: st.storyName,
      dxMm: r2(st.displacementMm * 0.08 * (st.torsionRatio - 1)),
      dyMm: st.displacementMm,
      twistRad: Number(((st.displacementMm / spanDiag) * 1.4 * Math.sign(twistScaleY || 1) + twistScaleY).toFixed(5)),
      gravitySagMm: r2(avgSlabSag(st.storyIndex) * 0.5),
    })),
    WIND: stories.map(st => {
      const windRatio = Math.min(1.6, Math.max(0.25, st.windForceKn / Math.max(10, st.lateralForceKn)));
      const wDisp = r2(st.displacementMm * windRatio);
      return {
        storyIndex: st.storyIndex,
        storyName: st.storyName,
        dxMm: wDisp,
        dyMm: r2(wDisp * 0.15),
        twistRad: Number(((wDisp / spanDiag) * 1.1).toFixed(5)),
        gravitySagMm: r2(avgSlabSag(st.storyIndex) * 0.4),
      };
    }),
  };
}
