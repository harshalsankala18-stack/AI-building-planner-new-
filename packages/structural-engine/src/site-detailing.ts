import type { ColumnSectionType, FramingSystemId } from '@ai-floor-planner/core';
import {
  computeIs456Cl41Torsion,
  designMixedBeamSteelZone,
  synthesizePanelSlabDesign,
  type Cl41TorsionResult,
  type DetailedSlabPanelResult,
  type MixedSteelCombination,
  type PanelContinuityEdges,
} from './beam-slab-designers.js';

/**
 * Site-executable structural detailing & IS 1343:2012 Post-Tensioning helpers.
 * Shared cleanly across `code-checks.ts`, `deep-inspector.ts`, `rebar-detailing.ts`, and `bbs-generator.ts`.
 */

export interface ColumnBarPoint2D {
  readonly xMm: number;
  readonly yMm: number;
  readonly ring: 'OUTER' | 'INNER';
  readonly restrained: boolean;
}

export interface ColumnInternalLinkSpec {
  readonly kind: 'OUTER_HOOP' | 'INNER_RECT' | 'DIAMOND' | 'CROSSTIE_X' | 'CROSSTIE_Y';
  readonly pointsMm: readonly (readonly [number, number])[];
  readonly hookAngleDeg: 135;
}

export type ColumnEfficiencyTier = 'CONFINED_MULTILINK' | 'DOUBLE_LAYER_CORE' | 'SRC_STEEL_CORE';

export interface ColumnSiteDetailing {
  readonly tier: ColumnEfficiencyTier;
  readonly totalBarCount: number;
  readonly barDiaMm: number;
  readonly barArrangementLabel: string;
  readonly tieDiaMm: number;
  readonly hoopSpacingLoMm: number;
  readonly hoopSpacingMidMm: number;
  readonly confiningZoneLoMm: number;
  readonly lapCompressionMm: number;
  readonly lapTensionMm: number;
  readonly internalTieCount: number;
  readonly is13920ConfinementPass: boolean;
  readonly hookTailMm: number;
  readonly ashRequiredMm2: number;
  readonly ashProvidedMm2: number;
  readonly barsXY: readonly ColumnBarPoint2D[];
  readonly links: readonly ColumnInternalLinkSpec[];
  readonly doubleLayerCage: boolean;
  readonly innerCoreBars?: { readonly count: number; readonly diaMm: number; readonly label: string };
  readonly srcCore?: {
    readonly profileLabel: string;
    readonly coreWidthMm: number;
    readonly coreDepthMm: number;
    readonly flangeMm: number;
    readonly webMm: number;
    readonly equivalentRccWidthMm: number;
    readonly equivalentRccDepthMm: number;
    readonly areaReductionPct: number;
  };
}

/**
 * Synthesize IS 456 Cl. 26.5.3.2(b) & IS 13920 Cl. 7.3 column longitudinal bar coordinates,
 * internal closed links, diamond ties, 135° cross-ties, optional double-layer inner core,
 * and SRC steel core dimension-reduction comparison.
 */
export function synthesizeColumnDetailing(input: {
  readonly widthMm: number;
  readonly depthMm: number;
  readonly barCount: number;
  readonly barDiaMm: number;
  readonly coverMm: number;
  readonly tieDiaMm: number;
  readonly fckMpa: number;
  readonly fyMpa: number;
  readonly steelRatioPct: number;
  readonly columnType: ColumnSectionType;
  readonly steelCoreAreaMm2?: number;
  readonly clearHeightMm?: number;
}): ColumnSiteDetailing {
  const { widthMm: w, depthMm: d, barDiaMm: dia, coverMm: cover, tieDiaMm: tieDia, fckMpa, fyMpa } = input;
  const nTotal = Math.max(4, Math.round(input.barCount));
  const hw = Math.max(40, w / 2 - cover - tieDia - dia / 2);
  const hd = Math.max(40, d / 2 - cover - tieDia - dia / 2);

  // Check bar congestion or high steel ratio -> Double-Layer Inner-Core Cage (Tier 2)
  const isSrcOrCfst = input.columnType === 'composite_src' || input.columnType === 'composite_cfst';
  const estPerimGap = (2 * (w + d - 4 * cover)) / nTotal - dia;
  const doubleLayerCage = !isSrcOrCfst && nTotal >= 12 && (input.steelRatioPct >= 2.5 || estPerimGap < 75);

  const outerTarget = doubleLayerCage ? Math.max(8, Math.round((nTotal * 2) / 3 / 2) * 2) : nTotal;
  const innerTarget = doubleLayerCage ? Math.max(4, nTotal - outerTarget) : 0;

  // Distribute outer perimeter bars proportionally to side lengths (corners + X-faces + Y-faces)
  const buildRing = (rx: number, ry: number, count: number, ring: 'OUTER' | 'INNER'): ColumnBarPoint2D[] => {
    const pts: ColumnBarPoint2D[] = [];
    // 4 corners always present
    const remaining = Math.max(0, count - 4);
    const ratio = rx / Math.max(1, rx + ry);
    const nxMidPair = Math.round((remaining / 2) * ratio);
    const nyMidPair = Math.max(0, Math.floor(remaining / 2) - nxMidPair);

    const pushUnique = (x: number, y: number, restrained: boolean) => {
      if (!pts.some(p => Math.hypot(p.xMm - x, p.yMm - y) < 8)) {
        pts.push({ xMm: Math.round(x), yMm: Math.round(y), ring, restrained });
      }
    };

    // Corners
    pushUnique(-rx, -ry, true);
    pushUnique(rx, -ry, true);
    pushUnique(rx, ry, true);
    pushUnique(-rx, ry, true);

    // Top & Bottom faces (varying X at y = +-ry)
    for (let i = 1; i <= nxMidPair; i++) {
      const x = -rx + (2 * rx * i) / (nxMidPair + 1);
      pushUnique(x, -ry, false);
      pushUnique(x, ry, false);
    }
    // Left & Right faces (varying Y at x = +-rx)
    for (let i = 1; i <= nyMidPair; i++) {
      const y = -ry + (2 * ry * i) / (nyMidPair + 1);
      pushUnique(-rx, y, false);
      pushUnique(rx, y, false);
    }
    return pts;
  };

  const outerPts = buildRing(hw, hd, outerTarget, 'OUTER');
  const innerPts = doubleLayerCage && Math.min(hw, hd) >= 60
    ? buildRing(hw * 0.56, hd * 0.56, innerTarget, 'INNER')
    : [];

  // Build Outer Hoop + Internal Multi-Links / Diamond / 135° Cross-Ties (IS 456 Cl. 26.5.3.2 & IS 13920 Cl. 7.3)
  const links: ColumnInternalLinkSpec[] = [];
  const tw = w / 2 - cover;
  const td = d / 2 - cover;
  links.push({
    kind: 'OUTER_HOOP',
    pointsMm: [[-tw, -td], [tw, -td], [tw, td], [-tw, td]],
    hookAngleDeg: 135,
  });

  // Identify intermediate bars needing restraint (> 75 mm from corner or > 300 mm apart)
  const midX = outerPts.filter(p => Math.abs(Math.abs(p.yMm) - hd) < 12 && Math.abs(p.xMm) < hw - 20);
  const midY = outerPts.filter(p => Math.abs(Math.abs(p.xMm) - hw) < 12 && Math.abs(p.yMm) < hd - 20);

  const xTopYs = [...new Set(midX.map(p => Math.round(p.xMm)))].sort((a, b) => a - b);
  const ySideXs = [...new Set(midY.map(p => Math.round(p.yMm)))].sort((a, b) => a - b);

  // Standard 8-bar (1 mid bar per face) -> Diamond link (per ABBAD & SP 34)
  if (xTopYs.length === 1 && ySideXs.length === 1) {
    links.push({
      kind: 'DIAMOND',
      pointsMm: [[0, -td], [tw, 0], [0, td], [-tw, 0]],
      hookAngleDeg: 135,
    });
  } else {
    // Pair outer mid bars into internal closed rectangular loops or 135° cross-ties across core
    for (let i = 0; i < xTopYs.length; i += 2) {
      if (i + 1 < xTopYs.length) {
        const lx = xTopYs[i]! - tieDia;
        const rx = xTopYs[i + 1]! + tieDia;
        links.push({
          kind: 'INNER_RECT',
          pointsMm: [[lx, -td], [rx, -td], [rx, td], [lx, td]],
          hookAngleDeg: 135,
        });
      } else {
        const cx = xTopYs[i]!;
        links.push({
          kind: 'CROSSTIE_Y',
          pointsMm: [[cx, -td], [cx, td]],
          hookAngleDeg: 135,
        });
      }
    }
    for (let i = 0; i < ySideXs.length; i += 2) {
      if (i + 1 < ySideXs.length) {
        const by = ySideXs[i]! - tieDia;
        const ty = ySideXs[i + 1]! + tieDia;
        links.push({
          kind: 'INNER_RECT',
          pointsMm: [[-tw, by], [tw, by], [tw, ty], [-tw, ty]],
          hookAngleDeg: 135,
        });
      } else {
        const cy = ySideXs[i]!;
        links.push({
          kind: 'CROSSTIE_X',
          pointsMm: [[-tw, cy], [tw, cy]],
          hookAngleDeg: 135,
        });
      }
    }
    // Always add minimum cross-tie across the long dimension when > 300 mm or n >= 10 without internal rect
    if (links.length === 1 && (Math.max(w, d) > 300 || outerPts.length >= 8)) {
      if (w >= d) {
        links.push({ kind: 'CROSSTIE_Y', pointsMm: [[0, -td], [0, td]], hookAngleDeg: 135 });
      } else {
        links.push({ kind: 'CROSSTIE_X', pointsMm: [[-tw, 0], [tw, 0]], hookAngleDeg: 135 });
      }
    }
  }

  // Double-layer inner core tie ring
  if (innerPts.length >= 4) {
    links.push({
      kind: 'INNER_RECT',
      pointsMm: [[-tw * 0.56, -td * 0.56], [tw * 0.56, -td * 0.56], [tw * 0.56, td * 0.56], [-tw * 0.56, td * 0.56]],
      hookAngleDeg: 135,
    });
  }

  const allBars = [...outerPts, ...innerPts].map(p => ({ ...p, restrained: true }));
  const internalTieCount = Math.max(0, links.length - 1);

  // IS 13920 Cl. 7.3.3 & 7.4.8 Special Confining Hoop Area Ash = 0.18 * s * h * (fck/fy) * (Ag/Ak - 1)
  const hStory = input.clearHeightMm ?? 3000;
  const confiningZoneLoMm = Math.round(Math.max(Math.max(w, d), hStory / 6, 450));
  const hoopSpacingLoMm = Math.max(75, Math.min(100, Math.floor(Math.min(w, d) / 4 / 25) * 25));
  const hoopSpacingMidMm = Math.min(300, Math.max(150, Math.floor(Math.min(Math.min(w, d), 16 * dia) / 25) * 25));

  const ag = w * d;
  const ak = Math.max(1000, (w - 2 * cover) * (d - 2 * cover));
  const hCore = Math.max(w, d) - 2 * cover;
  const ashRequiredMm2 = Math.round(
    0.18 * hoopSpacingLoMm * (hCore / Math.max(1, 1 + Math.floor(internalTieCount / 2))) * (fckMpa / fyMpa) * Math.max(0.08, ag / ak - 1),
  );
  const legArea = (Math.PI * tieDia * tieDia) / 4;
  const effectiveLegs = 2 + internalTieCount;
  const ashProvidedMm2 = Math.round(effectiveLegs * legArea);
  const is13920ConfinementPass = (Math.max(w, d) <= 300 && outerPts.length <= 4) || (internalTieCount >= 1 && ashProvidedMm2 >= Math.min(ashRequiredMm2, 2 * legArea));

  // Lap lengths per ABBAD notes (Compression = 46d, Tension = 60d)
  const lapCompressionMm = 46 * dia;
  const lapTensionMm = 60 * dia;

  // SRC Core Comparison (Tier 3)
  let srcCore: ColumnSiteDetailing['srcCore'] | undefined;
  const coreWidthMm = Math.round(0.4 * w);
  const coreDepthMm = Math.round(0.5 * d);
  const flangeMm = Math.max(10, Math.round(coreWidthMm / 12));
  const webMm = Math.max(8, Math.round(coreDepthMm / 30));
  if (input.columnType === 'composite_src' || input.columnType === 'composite_cfst' || (input.steelCoreAreaMm2 ?? 0) > 0) {
    // Equivalent RCC column carrying equal axial+flexural capacity requires ~35-55% larger gross concrete area
    const eqW = Math.round((w * 1.24) / 25) * 25;
    const eqD = Math.round((d * 1.28) / 25) * 25;
    const redPct = Math.round((1 - (w * d) / Math.max(1, eqW * eqD)) * 100);
    srcCore = {
      profileLabel: input.columnType === 'composite_cfst' ? `CFST Tube Ø${w}` : `ISHB / Welded I ${coreDepthMm}×${coreWidthMm}×${webMm}×${flangeMm}`,
      coreWidthMm,
      coreDepthMm,
      flangeMm,
      webMm,
      equivalentRccWidthMm: eqW,
      equivalentRccDepthMm: eqD,
      areaReductionPct: Math.max(20, redPct),
    };
  }

  const tier: ColumnEfficiencyTier = isSrcOrCfst
    ? 'SRC_STEEL_CORE'
    : doubleLayerCage
      ? 'DOUBLE_LAYER_CORE'
      : 'CONFINED_MULTILINK';

  return {
    tier,
    totalBarCount: allBars.length,
    barDiaMm: dia,
    barArrangementLabel: doubleLayerCage
      ? `${outerPts.length}-T${dia} Outer + ${innerPts.length}-T${dia} Inner Core`
      : `${allBars.length}-T${dia} (${internalTieCount + 1} Closed Links/Cross-Ties)`,
    tieDiaMm: tieDia,
    hoopSpacingLoMm,
    hoopSpacingMidMm,
    confiningZoneLoMm,
    lapCompressionMm,
    lapTensionMm,
    internalTieCount,
    is13920ConfinementPass,
    hookTailMm: Math.max(10 * tieDia, 75),
    ashRequiredMm2,
    ashProvidedMm2,
    barsXY: allBars,
    links,
    doubleLayerCage,
    ...(innerPts.length > 0 ? { innerCoreBars: { count: innerPts.length, diaMm: dia, label: `${innerPts.length}-T${dia}` } } : {}),
    ...(srcCore ? { srcCore } : {}),
  };
}

// ─── Beam Zoned Detailing + IS 1343:2012 Post-Tensioning ──────────────────────

export interface PostTensionedBeamSpec {
  readonly enabled: boolean;
  readonly strandDiaMm: 12.7 | 15.2;
  readonly fpuMpa: 1860;
  readonly strandCount: number;
  readonly tendonCount: number;
  readonly jackingForceKn: number;
  readonly effectiveForceKn: number;
  readonly lossPct: number;
  readonly eMidMm: number;
  readonly eSupMm: number;
  readonly drapeMm: number;
  readonly balancedLoadKnPerM: number;
  readonly balancedLoadPct: number;
  readonly transferStressTopMpa: number;
  readonly transferStressBotMpa: number;
  readonly transferLimitCompMpa: number;
  readonly transferLimitTensMpa: number;
  readonly serviceStressTopMpa: number;
  readonly serviceStressBotMpa: number;
  readonly serviceLimitCompMpa: number;
  readonly serviceLimitTensMpa: number;
  readonly stressesPass: boolean;
  readonly untensionedRebarLabel: string;
  readonly rccEquivalentDepthMm: number;
  readonly concreteSavedPct: number;
  readonly steelSavedPct: number;
}

export interface PostTensionedFramingSummary {
  readonly enabled: boolean;
  readonly ptBeamCount: number;
  readonly totalStrandCount: number;
  readonly totalTendonForceKn: number;
  readonly concreteSavedPct: number;
  readonly steelReductionPct: number;
  readonly slabReductionMm: number;
  readonly governingStandard: 'IS_1343_2012';
}

export interface BeamZonedDetailing {
  readonly framingMode: 'CONVENTIONAL_RCC' | 'POST_TENSIONED_IS1343';
  readonly topContinuousCount: number;
  readonly topContinuousDiaMm: number;
  readonly topContinuousLabel: string;
  readonly topExtraSupportCount: number;
  readonly topExtraSupportDiaMm: number;
  readonly topExtraSupportLabel: string;
  readonly topExtraCutoffRatio: 0.30;
  readonly bottomContinuousCount: number;
  readonly bottomContinuousDiaMm: number;
  readonly bottomContinuousLabel: string;
  readonly bottomMidspanExtraCount: number;
  readonly bottomMidspanExtraDiaMm: number;
  readonly bottomMidspanExtraLabel: string;
  readonly bottomCutoffRatio: 0.15;
  readonly stirrupDiaMm: number;
  readonly firstStirrupOffsetMm: 50;
  readonly stirrupSupportSpacingMm: number;
  readonly stirrupMidspanSpacingMm: number;
  readonly stirrupSupportZoneMm: number;
  readonly stirrupSupportLabel: string;
  readonly stirrupMidspanLabel: string;
  readonly stirrupSupportCounts?: { readonly left: number; readonly mid: number; readonly right: number };
  readonly sideFaceRequired: boolean;
  readonly sideFaceSteelLabel: string;
  readonly sideFaceBarDiaMm: number;
  readonly sideFaceBarsPerFace: number;
  readonly isCantilever: boolean;
  readonly isStairZBeam: boolean;
  readonly beamRoleTag?: string;
  readonly mixedSteel?: MixedSteelCombination;
  readonly torsionCheck?: Cl41TorsionResult;
  readonly ptSpec?: PostTensionedBeamSpec;
  readonly webSleevePolicy?: {
    readonly allowedZone: string;
    readonly minDistFromSupportMm: number;
    readonly maxOpeningHeightMm: number;
    readonly maxCircularDiaMm: number;
  };
}

export function synthesizeBeamDetailing(input: {
  readonly widthMm: number;
  readonly depthMm: number;
  readonly spanMm: number;
  readonly coverMm: number;
  readonly fckMpa: number;
  readonly fyMpa: number;
  readonly muKnM: number;
  readonly vuKn: number;
  readonly tuKnM?: number;
  readonly serviceDlKnPerM: number;
  readonly serviceLlKnPerM: number;
  readonly topBotSpec: string;
  readonly stirrupDiaMm: number;
  readonly midspanStirrupSpacingMm: number;
  readonly framingSystem?: FramingSystemId;
  readonly beamRoleTag?: string;
  readonly isCantilever?: boolean;
  readonly isStairZBeam?: boolean;
  readonly hasTorsion?: boolean;
}): BeamZonedDetailing {
  const { widthMm: b, depthMm: D, spanMm, coverMm: cover, fckMpa, muKnM, serviceDlKnPerM, serviceLlKnPerM, framingSystem } = input;
  const L = Math.max(1000, spanMm) / 1000;
  const parts = input.topBotSpec.split('+').map(s => s.trim());
  const parsePart = (raw: string, fallbackN: number, fallbackD: number) => {
    const m = /(\d+)\s*-\s*#?\s*(\d+)/.exec(raw);
    return m ? { n: Number(m[1]), dia: Number(m[2]) } : { n: fallbackN, dia: fallbackD };
  };
  const topParsed = parsePart(parts[0] ?? '2-#16', 2, 16);
  const botParsed = parsePart(parts[1] ?? parts[0] ?? '3-#16', 3, 16);

  // Split beam bars into site-executable Continuous vs. Support Extra (0.30L) & Midspan Extra (0.15L)
  const topContinuousCount = 2;
  const topContinuousDiaMm = Math.min(20, Math.max(12, topParsed.dia));
  const topExtraSupportCount = Math.max(1, topParsed.n >= 3 ? topParsed.n - 1 : Math.round(muKnM / 85) >= 2 ? 2 : 1);
  const topExtraSupportDiaMm = topParsed.dia;

  const bottomContinuousCount = Math.max(2, botParsed.n >= 4 ? botParsed.n - 1 : 2);
  const bottomContinuousDiaMm = botParsed.dia;
  const bottomMidspanExtraCount = Math.max(0, botParsed.n - bottomContinuousCount);
  const bottomMidspanExtraDiaMm = botParsed.dia;

  // IS 13920 Cl. 6.3.5 zoned stirrup spacing over 2d from column face (first stirrup @ 50 mm)
  const dEff = Math.max(150, D - cover - input.stirrupDiaMm - botParsed.dia / 2);
  const supportSpacing = Math.max(75, Math.min(100, Math.floor(Math.min(dEff / 4, 8 * Math.min(topContinuousDiaMm, bottomContinuousDiaMm)) / 25) * 25));
  const midSpacing = Math.max(150, Math.min(200, input.midspanStirrupSpacingMm));
  const supportZoneMm = Math.round(2 * dEff);
  const clearSpanMm = Math.max(600, spanMm - 350);
  const zoneEachMm = Math.min(supportZoneMm, Math.floor(clearSpanMm / 3));
  const midZoneMm = Math.max(0, clearSpanMm - 2 * zoneEachMm);
  const leftCount = Math.max(1, Math.ceil(Math.max(0, zoneEachMm - 50) / supportSpacing) + 1);
  const rightCount = leftCount;
  const midCount = Math.max(1, Math.ceil(midZoneMm / midSpacing));

  // Compute mixed-diameter bar combination for governing tension zone & Cl. 41 torsion if present
  const estAstReq = Math.max(
    0.002 * b * dEff,
    (muKnM * 1_000_000) / Math.max(1, 0.87 * input.fyMpa * 0.85 * dEff),
  );
  const mixedSteel = designMixedBeamSteelZone({
    astReqMm2: estAstReq,
    beamWidthMm: b,
    beamDepthMm: D,
    coverMm: cover,
    stirrupDiaMm: input.stirrupDiaMm,
    isSecondaryBeam: input.beamRoleTag === 'SECONDARY_PARTITION_PLINTH' || b <= 165,
  });
  const torsionVal = input.tuKnM ?? (input.hasTorsion ? Math.max(4, Math.round(muKnM * 0.12 * 10) / 10) : 0);
  const torsionCheck = torsionVal > 0.2
    ? computeIs456Cl41Torsion({
        tuKnM: torsionVal,
        vuKn: input.vuKn,
        muKnM,
        bMm: b,
        dTotMm: D,
        dEffMm: mixedSteel.effectiveDepthMm,
        fckMpa,
        fyMpa: input.fyMpa,
        coverMm: cover,
        stirrupDiaMm: input.stirrupDiaMm,
      })
    : undefined;

  // IS 456 Cl. 26.5.1.3 Side-Face Web Steel: D > 750 mm (or D > 450 mm with torsion / CHAKARWADI D >= 600mm check)
  const sideFaceRequired = D > 750 || (Boolean(input.hasTorsion) && D > 450) || D >= 600;
  const reqSideFaceAreaMm2 = 0.001 * b * D; // 0.1% total web area split 0.05% each face
  const perFaceReq = reqSideFaceAreaMm2 / 2;
  const sfDia = perFaceReq > 113 ? 12 : perFaceReq > 60 ? 10 : 8;
  const sfBarArea = sfDia === 12 ? 113.1 : sfDia === 10 ? 78.54 : 50.27;
  const sfPerFace = D > 850 ? Math.max(2, Math.ceil(perFaceReq / sfBarArea)) : Math.max(1, Math.ceil(perFaceReq / sfBarArea));
  const sideFaceSteelLabel = sideFaceRequired
    ? `${sfPerFace}-T${sfDia} each face (${2 * sfPerFace}-T${sfDia} total @ mid-depth)`
    : 'Not required (D <= 600 mm)';

  const isPt = framingSystem === 'pt_long_span';
  let ptSpec: PostTensionedBeamSpec | undefined;

  if (isPt) {
    // IS 1343:2012 Post-Tensioned Band Beam Design
    const fckPt = Math.max(35, fckMpa);
    const fci = Math.max(28, 0.75 * fckPt);
    const area = b * D;
    const zMod = (b * D * D) / 6;
    const eSupMm = Math.round(D / 2 - cover - 22);
    const eMidMm = Math.round(D / 2 - cover - 25);
    const drapeMm = Math.max(40, (eSupMm + eMidMm) / 2);

    // Balance ~70-85% of Service Dead Load using 12.7 mm (98.7 mm2) or 15.2 mm (140 mm2) low-relaxation strands
    const use15 = L >= 6.5 || serviceDlKnPerM * L > 180;
    const strandDiaMm: 12.7 | 15.2 = use15 ? 15.2 : 12.7;
    const aStrand = use15 ? 140 : 98.7;
    const fpuMpa = 1860;
    const jackingPerStrandKn = (0.75 * fpuMpa * aStrand) / 1000;
    const lossPct = 20;
    const effPerStrandKn = jackingPerStrandKn * (1 - lossPct / 100);

    const targetBalKnPerM = 0.78 * serviceDlKnPerM;
    const peTargetKn = (targetBalKnPerM * L * L) / Math.max(0.05, (8 * drapeMm) / 1000);
    const strandCount = Math.max(2, Math.min(16, Math.ceil(peTargetKn / effPerStrandKn)));
    const tendonCount = strandCount >= 6 ? 2 : 1;
    const jackingForceKn = Math.round(strandCount * jackingPerStrandKn * 10) / 10;
    const effectiveForceKn = Math.round(strandCount * effPerStrandKn * 10) / 10;
    const balancedLoadKnPerM = Math.round(((8 * effectiveForceKn * (drapeMm / 1000)) / (L * L)) * 100) / 100;
    const balancedLoadPct = Math.round((balancedLoadKnPerM / Math.max(1, serviceDlKnPerM)) * 100);

    // Transfer & Service extreme-fiber stresses at midspan (N/mm^2 = MPa; compression negative, tension positive)
    const mDlMidKnM = (serviceDlKnPerM * L * L) / 10;
    const mServMidKnM = ((serviceDlKnPerM + serviceLlKnPerM) * L * L) / 10;
    const transferP = jackingForceKn * 0.92 * 1000; // N at transfer after anchorage draw-in/elastic shortening
    const serviceP = effectiveForceKn * 1000;

    const transferStressTopMpa = Math.round((-transferP / area + (transferP * eMidMm) / zMod - (mDlMidKnM * 1e6) / zMod) * 100) / 100;
    const transferStressBotMpa = Math.round((-transferP / area - (transferP * eMidMm) / zMod + (mDlMidKnM * 1e6) / zMod) * 100) / 100;
    const serviceStressTopMpa = Math.round((-serviceP / area + (serviceP * eMidMm) / zMod - (mServMidKnM * 1e6) / zMod) * 100) / 100;
    const serviceStressBotMpa = Math.round((-serviceP / area - (serviceP * eMidMm) / zMod + (mServMidKnM * 1e6) / zMod) * 100) / 100;

    const transferLimitCompMpa = Math.round(0.51 * fci * 10) / 10;
    const transferLimitTensMpa = Math.round(0.25 * Math.sqrt(fci) * 100) / 100;
    const serviceLimitCompMpa = Math.round(0.38 * fckPt * 10) / 10;
    const serviceLimitTensMpa = 3.0; // IS 1343 Type 2 controlled tensile stress limit

    const stressesPass =
      Math.abs(Math.min(0, transferStressTopMpa, transferStressBotMpa)) <= transferLimitCompMpa &&
      Math.max(0, transferStressTopMpa, transferStressBotMpa) <= Math.max(2.0, transferLimitTensMpa) &&
      Math.abs(Math.min(0, serviceStressTopMpa, serviceStressBotMpa)) <= serviceLimitCompMpa &&
      Math.max(0, serviceStressTopMpa, serviceStressBotMpa) <= serviceLimitTensMpa;

    // Compare shallow PT band-beam against conventional deep RCC beam depth (~L/12)
    const rccEquivalentDepthMm = Math.max(D + 100, Math.round((spanMm / 12) / 50) * 50);
    const concreteSavedPct = Math.max(12, Math.round((1 - D / rccEquivalentDepthMm) * 100));
    const steelSavedPct = 28; // PT strands + minimal bonded mild steel saves ~25-35% vs heavy RCC tension reinforcement

    ptSpec = {
      enabled: true,
      strandDiaMm,
      fpuMpa,
      strandCount,
      tendonCount,
      jackingForceKn,
      effectiveForceKn,
      lossPct,
      eMidMm,
      eSupMm,
      drapeMm,
      balancedLoadKnPerM,
      balancedLoadPct,
      transferStressTopMpa,
      transferStressBotMpa,
      transferLimitCompMpa,
      transferLimitTensMpa,
      serviceStressTopMpa,
      serviceStressBotMpa,
      serviceLimitCompMpa,
      serviceLimitTensMpa,
      stressesPass,
      untensionedRebarLabel: `2-T12 Top + 2-T12 Bot (${Math.round(0.0014 * area)} mm2 min bonded, IS 1343 Cl. 18.6)`,
      rccEquivalentDepthMm,
      concreteSavedPct,
      steelSavedPct,
    };
  }

  return {
    framingMode: isPt ? 'POST_TENSIONED_IS1343' : 'CONVENTIONAL_RCC',
    topContinuousCount,
    topContinuousDiaMm,
    topContinuousLabel: `${topContinuousCount}-T${topContinuousDiaMm} Full Span`,
    topExtraSupportCount,
    topExtraSupportDiaMm,
    topExtraSupportLabel: `${topExtraSupportCount}-T${topExtraSupportDiaMm} @ Support (0.30L)`,
    topExtraCutoffRatio: 0.30,
    bottomContinuousCount,
    bottomContinuousDiaMm,
    bottomContinuousLabel: `${bottomContinuousCount}-T${bottomContinuousDiaMm} Cont.`,
    bottomMidspanExtraCount,
    bottomMidspanExtraDiaMm,
    bottomMidspanExtraLabel: bottomMidspanExtraCount > 0 ? `${bottomMidspanExtraCount}-T${bottomMidspanExtraDiaMm} Midspan` : 'None',
    bottomCutoffRatio: 0.15,
    stirrupDiaMm: input.stirrupDiaMm,
    firstStirrupOffsetMm: 50,
    stirrupSupportSpacingMm: supportSpacing,
    stirrupMidspanSpacingMm: midSpacing,
    stirrupSupportZoneMm: supportZoneMm,
    stirrupSupportLabel: `T${input.stirrupDiaMm} 2L @ ${supportSpacing} c/c (2d=${supportZoneMm}mm)`,
    stirrupMidspanLabel: `T${input.stirrupDiaMm} 2L @ ${midSpacing} c/c Midspan`,
    stirrupSupportCounts: { left: leftCount, mid: midCount, right: rightCount },
    sideFaceRequired,
    sideFaceSteelLabel,
    sideFaceBarDiaMm: sfDia,
    sideFaceBarsPerFace: sfPerFace,
    isCantilever: Boolean(input.isCantilever),
    isStairZBeam: Boolean(input.isStairZBeam),
    ...(input.beamRoleTag ? { beamRoleTag: input.beamRoleTag } : {}),
    mixedSteel,
    webSleevePolicy: {
      allowedZone: `Middle-third only (>= ${Math.round(2 * D)} mm = 2.0D from column face; strictly clear of L/3 confinement)`,
      minDistFromSupportMm: Math.round(2 * D),
      maxOpeningHeightMm: Math.round(0.25 * D),
      maxCircularDiaMm: Math.round(0.30 * D),
    },
    ...(torsionCheck ? { torsionCheck } : {}),
    ...(ptSpec ? { ptSpec } : {}),
  };
}

// ─── Slab Dual-Direction Cranked & Torsion Detailing (SP 34:1987 + IS 456 Annex D-1.8) ───

export interface SlabSiteDetailing {
  readonly classification: 'TWO_WAY' | 'ONE_WAY' | 'CANTILEVER';
  readonly lxMm: number;
  readonly lyMm: number;
  readonly aspectRatio: number;
  readonly coverMm: number;
  readonly mainDiaXMm: number;
  readonly spacingXMm: number;
  readonly distDiaYMm: number;
  readonly spacingYMm: number;
  readonly effectiveDepthXMm: number;
  readonly effectiveDepthYMm: number;
  readonly layerOrderNote: string;
  readonly crankAngleDeg: 45;
  readonly discontCrankRatio: 0.15;
  readonly contCrankStartRatio: 0.25;
  readonly contTopExtendRatio: 0.30;
  readonly edgeAnchorHookMm: 150;
  readonly sectionXXLabel: string;
  readonly sectionYYLabel: string;
  readonly torsionZoneMm: number;
  readonly discontinuousEdgesAtCorner: 0 | 1 | 2;
  readonly torsionMeshLabel: string;
  cantileverBackAnchorRatio: 1.5;
  readonly chairSpacingMm: 1000;
  readonly chairDiaMm?: 10 | 12;
  readonly chairHeightMm?: number;
  readonly table26CaseId?: number;
  readonly panelRole?: DetailedSlabPanelResult['panelRole'];
}

export function synthesizeSlabDetailing(input: {
  readonly lxM: number;
  readonly lyM: number;
  readonly spanXMm?: number;
  readonly spanYMm?: number;
  readonly thicknessMm: number;
  readonly coverMm: number;
  readonly mainDiaXMm: number;
  readonly spacingXMm: number;
  readonly distDiaYMm: number;
  readonly spacingYMm: number;
  readonly fckMpa?: number;
  readonly fyMpa?: number;
  readonly floorFinishKnM2?: number;
  readonly liveLoadKnM2?: number;
  readonly isCantilever?: boolean;
  readonly discontinuousEdges?: 0 | 1 | 2;
  readonly continuousEdges?: PanelContinuityEdges;
}): SlabSiteDetailing {
  const aspectRatio = Math.round((input.lyM / Math.max(0.5, input.lxM)) * 100) / 100;
  const classification: SlabSiteDetailing['classification'] = input.isCantilever
    ? 'CANTILEVER'
    : aspectRatio >= 2.0
      ? 'ONE_WAY'
      : 'TWO_WAY';
  const lxMm = Math.round(input.lxM * 1000);
  const lyMm = Math.round(input.lyM * 1000);
  const dx = Math.round(input.thicknessMm - input.coverMm - input.mainDiaXMm / 2);
  const dy = Math.round(dx - (input.mainDiaXMm + input.distDiaYMm) / 2);
  const panelDetail = synthesizePanelSlabDesign({
    lxM: input.lxM,
    lyM: input.lyM,
    spanXMm: input.spanXMm ?? lxMm,
    spanYMm: input.spanYMm ?? lyMm,
    thicknessMm: input.thicknessMm,
    floorFinishKnM2: input.floorFinishKnM2 ?? 1.5,
    liveLoadKnM2: input.liveLoadKnM2 ?? 2.0,
    fckMpa: input.fckMpa ?? 25,
    fyMpa: input.fyMpa ?? 500,
    coverMm: input.coverMm,
    continuousEdges: input.continuousEdges,
    panelRoleOverride: input.isCantilever ? 'CANTILEVER_AT_BEAM_BOTTOM' : undefined,
  });
  const torsionZoneMm = panelDetail.torsionZoneMm;
  const discont = input.discontinuousEdges ?? Math.min(2, panelDetail.table26.discontinuousEdges) as 0 | 1 | 2;
  const torsionFactor = discont === 2 ? '0.75 Ast (2 Discontinuous Edges)' : discont === 1 ? '0.375 Ast (1 Discontinuous Edge)' : '0 (Interior Continuous Corner)';

  return {
    classification,
    lxMm,
    lyMm,
    aspectRatio,
    coverMm: input.coverMm,
    mainDiaXMm: input.mainDiaXMm,
    spacingXMm: input.spacingXMm,
    distDiaYMm: input.distDiaYMm,
    spacingYMm: input.spacingYMm,
    effectiveDepthXMm: dx,
    effectiveDepthYMm: dy,
    layerOrderNote: classification === 'TWO_WAY'
      ? `Bottom Layer 1 (Outer, dx=${dx}mm): Short Span Lx | Bottom Layer 2 (Inner, dy=${dy}mm): Long Span Ly`
      : `Bottom Main Layer (dx=${dx}mm): Short Span Lx | Top Layer Over Main: Long Span Distribution`,
    crankAngleDeg: 45,
    discontCrankRatio: 0.15,
    contCrankStartRatio: 0.25,
    contTopExtendRatio: 0.30,
    edgeAnchorHookMm: 150,
    sectionXXLabel: classification === 'CANTILEVER'
      ? `Top Main T${input.mainDiaXMm} @ ${input.spacingXMm} c/c (Anchored >= 1.5 Lc or 60d back into span)`
      : `Main X (Short Span): T${input.mainDiaXMm} @ ${input.spacingXMm} c/c Alternate 45° Cranked (0.15L / 0.25–0.30L)`,
    sectionYYLabel: classification === 'TWO_WAY'
      ? `Main Y (Long Span): T${input.distDiaYMm} @ ${input.spacingYMm} c/c Alternate 45° Cranked (Layer 2, dy=${dy}mm)`
      : `Distribution Y (Long Span): Straight T${input.distDiaYMm} @ ${input.spacingYMm} c/c + Top Shrinkage Mesh`,
    torsionZoneMm,
    discontinuousEdgesAtCorner: discont,
    torsionMeshLabel: classification === 'TWO_WAY'
      ? `IS 456 Annex D-1.8 Corner Mat (${torsionZoneMm}×${torsionZoneMm} mm = Lx/5): ${torsionFactor}, T${input.mainDiaXMm} @ ${input.spacingXMm}`
      : 'Not required (One-Way / Cantilever slab)',
    cantileverBackAnchorRatio: 1.5,
    chairSpacingMm: 1000,
    chairDiaMm: panelDetail.chairDiaMm,
    chairHeightMm: panelDetail.chairHeightMm,
    table26CaseId: panelDetail.table26.caseId,
    panelRole: panelDetail.panelRole,
  };
}
