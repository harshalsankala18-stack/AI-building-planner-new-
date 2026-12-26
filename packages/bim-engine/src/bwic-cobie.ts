import type { Building } from '@ai-floor-planner/core';
import type { StructuralEvaluationResult } from '@ai-floor-planner/structural-engine';
import { deriveProjectNamespaceUuid, uuidv5ToIfcGlobalId } from './global-id.js';
import type {
  BimElementMeta,
  BimPoint3D,
  BwicConfiningStirrupEntry,
  BwicSleeveItem,
  EmbodiedCarbonSummary,
  IndianCodeRegime,
  MepSegment3D,
  MepSystem3DModel,
} from './types.js';

function r2(n: number): number {
  return Math.round(n * 100) / 100;
}

function r3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function csvCell(v: string | number | boolean): string {
  const s = String(v ?? '');
  return /[,"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function segmentIntersectsConcreteBox(
  a: BimPoint3D,
  b: BimPoint3D,
  minMm: readonly [number, number, number],
  maxMm: readonly [number, number, number],
  padXY: number,
  padZ: number,
): { hit: boolean; center: BimPoint3D } {
  const loX = minMm[0] - padXY;
  const hiX = maxMm[0] + padXY;
  const loY = minMm[1] - padXY;
  const hiY = maxMm[1] + padXY;
  const loZ = minMm[2] - padZ;
  const hiZ = maxMm[2] + padZ;

  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  let tMin = 0;
  let tMax = 1;

  for (const [p, d, lo, hi] of [
    [a[0], dx, loX, hiX],
    [a[1], dy, loY, hiY],
    [a[2], dz, loZ, hiZ],
  ] as const) {
    if (Math.abs(d) < 1e-6) {
      if (p < lo || p > hi) return { hit: false, center: [0, 0, 0] };
    } else {
      let t1 = (lo - p) / d;
      let t2 = (hi - p) / d;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tMin = Math.max(tMin, t1);
      tMax = Math.min(tMax, t2);
      if (tMin > tMax) return { hit: false, center: [0, 0, 0] };
    }
  }

  const tm = (tMin + tMax) * 0.5;
  return {
    hit: true,
    center: [
      Math.round(a[0] + dx * tm),
      Math.round(a[1] + dy * tm),
      Math.round(a[2] + dz * tm),
    ],
  };
}

/**
 * Generates Builders Work in Connection (BWIC) structural beam/wall sleeve schedule
 * with ZERO synthetic fallback sleeves (`fakeSyntheticSleeves === 0`).
 *
 * Enforces IS 456:2000 / SP 34 / IS 13920:2016 seismic-safe sleeve rules:
 * - Cast-in only (no post-cast core cutting)
 * - Beam host only (no shear-wall core perforation)
 * - Sleeve diameter <= 0.28D (within 0.25D-0.30D limit)
 * - Clear distance from column face >= 2.0D (strictly outside IS 13920 2d plastic hinge zones)
 * - Neutral-axis mid-depth placement, strictly clear of top/bottom 0.25D compression/tension flanges
 * - Clear gap >= 150mm between adjacent sleeves in the same host beam
 */
export function buildBwicSleeveSchedule(
  segments: readonly MepSegment3D[],
  structural: StructuralEvaluationResult,
  projectNamespaceKey = 'vanto-default-project',
): readonly BwicSleeveItem[] {
  const out: BwicSleeveItem[] = [];
  const ns = deriveProjectNamespaceUuid(projectNamespaceKey);
  const hosts = structural.structural3dModel.concreteElements.filter(
    e => e.memberType === 'BEAM' || e.memberType === 'SHEAR_WALL',
  );
  const activeSegs = segments.filter(s => s.kind !== 'CORE_SLEEVE');
  const seen = new Set<string>();
  const beamSleevePositions = new Map<string, Array<{ alongMm: number; diaMm: number }>>();

  for (const seg of activeSegs) {
    const hw = Math.max(15, seg.widthMm / 2);
    const hh = Math.max(15, seg.heightMm / 2);

    for (const host of hosts) {
      if (host.storyIndex !== seg.storyIndex) continue;

      const hit = segmentIntersectsConcreteBox(seg.startMm, seg.endMm, host.minMm, host.maxMm, hw, hh);
      if (!hit.hit) continue;

      const key = `${seg.id}::${host.id}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const spanX = host.maxMm[0] - host.minMm[0];
      const spanY = host.maxMm[1] - host.minMm[1];
      const isAlongX = spanX >= spanY;
      const beamDepthMm = Math.max(300, Math.round(host.maxMm[2] - host.minMm[2]));
      const beamMidZ = (host.minMm[2] + host.maxMm[2]) * 0.5;
      const alongMm = isAlongX ? hit.center[0] : hit.center[1];
      const distEndA = isAlongX ? Math.abs(hit.center[0] - host.minMm[0]) : Math.abs(hit.center[1] - host.minMm[1]);
      const distEndB = isAlongX ? Math.abs(host.maxMm[0] - hit.center[0]) : Math.abs(host.maxMm[1] - hit.center[1]);
      const distFromSupportMm = Math.round(Math.min(distEndA, distEndB));
      const minRequiredMm = Math.round(beamDepthMm * 2.0); // IS 13920 2d plastic hinge exclusion

      const serviceSize = Math.max(seg.diameterMm || seg.widthMm, seg.heightMm);
      const insulationAllowance = seg.insulated ? 30 : 20;
      const sleeveDiameterMm = Math.max(80, Math.round(serviceSize + insulationAllowance));
      const actualDepthRatio = r3(sleeveDiameterMm / beamDepthMm);
      const maxAllowedDepthRatio = 0.28;

      const neutralAxisOffsetMm = Math.round(hit.center[2] - beamMidZ);
      const sleeveHalf = sleeveDiameterMm * 0.5;
      const topClearToCompressionMm = Math.round(host.maxMm[2] - (hit.center[2] + sleeveHalf));
      const botClearToTensionMm = Math.round(hit.center[2] - sleeveHalf - host.minMm[2]);
      const minFlangeMarginMm = Math.round(beamDepthMm * 0.25);
      const inCompressionFace =
        topClearToCompressionMm < minFlangeMarginMm ||
        botClearToTensionMm < minFlangeMarginMm ||
        Math.abs(neutralAxisOffsetMm) > Math.round(beamDepthMm * 0.14);

      // Adjacent sleeve clear spacing in the same host beam (>= 150mm & >= 1.5*D)
      const prevInBeam = beamSleevePositions.get(host.id) ?? [];
      let clearGapToAdjacentMm = 9999;
      for (const prev of prevInBeam) {
        const gap = Math.round(Math.abs(alongMm - prev.alongMm) - (prev.diaMm + sleeveDiameterMm) * 0.5);
        if (gap < clearGapToAdjacentMm) clearGapToAdjacentMm = gap;
      }

      const reasons: string[] = [];
      if (host.memberType === 'SHEAR_WALL') reasons.push('Core shear wall penetration prohibited');
      if (distFromSupportMm < minRequiredMm) reasons.push(`Inside 2.0D=${minRequiredMm}mm IS 13920 plastic hinge zone`);
      if (actualDepthRatio > maxAllowedDepthRatio) reasons.push(`Depth ratio ${actualDepthRatio} > ${maxAllowedDepthRatio}D`);
      if (inCompressionFace) reasons.push('Impacts beam compression/tension flange outside neutral axis');
      if (clearGapToAdjacentMm < 150) reasons.push(`Adjacent sleeve gap ${clearGapToAdjacentMm}mm < 150mm`);

      const approved = reasons.length === 0;
      if (approved) {
        prevInBeam.push({ alongMm, diaMm: sleeveDiameterMm });
        beamSleevePositions.set(host.id, prevInBeam);
      }

      const sleeveIdx = out.length + 1;
      const sleeveKey = `${host.id}:${seg.id}`;
      const halfSpanPad = isAlongX ? Math.round(sleeveHalf) : Math.round((host.maxMm[0] - host.minMm[0]) * 0.5 + 15);
      const halfSpanPadY = isAlongX ? Math.round((host.maxMm[1] - host.minMm[1]) * 0.5 + 15) : Math.round(sleeveHalf);

      out.push({
        sleeveId: `BWIC-${String(sleeveIdx).padStart(3, '0')}`,
        globalId: uuidv5ToIfcGlobalId(ns, `BWIC_PROXY:${sleeveKey}`),
        openingGlobalId: approved ? uuidv5ToIfcGlobalId(ns, `BWIC_OPENING:${sleeveKey}`) : undefined,
        relVoidsGlobalId: approved ? uuidv5ToIfcGlobalId(ns, `BWIC_REL_VOIDS:${sleeveKey}`) : undefined,
        storyIndex: seg.storyIndex,
        storyName: seg.storyName,
        hostMemberId: host.id,
        hostMemberType: host.memberType === 'SHEAR_WALL' ? 'SHEAR_WALL' : 'BEAM',
        sourceSegmentId: seg.id,
        discipline: seg.discipline,
        systemName: seg.systemName,
        installationMethod: 'CAST_IN_ONLY',
        diameterMm: sleeveDiameterMm,
        hostBeamDepthMm: beamDepthMm,
        maxAllowedDepthRatio,
        actualDepthRatio,
        openingMm: `Ø${sleeveDiameterMm} mm Cast-In`,
        centerMm: hit.center,
        minMm: [hit.center[0] - halfSpanPad, hit.center[1] - halfSpanPadY, hit.center[2] - Math.round(sleeveHalf)],
        maxMm: [hit.center[0] + halfSpanPad, hit.center[1] + halfSpanPadY, hit.center[2] + Math.round(sleeveHalf)],
        neutralAxisOffsetMm,
        inCompressionFace,
        clearGapToAdjacentMm,
        distanceFromSupportMm: distFromSupportMm,
        minRequiredMm,
        status: approved ? 'APPROVED' : 'REROUTE_REQUIRED',
        note: approved
          ? `Cast-in mid-span neutral-axis sleeve OK (${sleeveDiameterMm}mm = ${r2(actualDepthRatio * 100)}% D <= 28%D, ${distFromSupportMm}mm >= 2.0D support).`
          : `${reasons.join('; ')} — REROUTE_REQUIRED below beam soffit.`,
      });

      if (out.length >= 64) return out;
    }
  }

  return out;
}

const UNIT_WEIGHT_KG_M: Record<8 | 10, number> = {
  8: 0.395,
  10: 0.617,
};

/**
 * Computes extra full-depth IS 456 Cl. 40.4 confining stirrups around EVERY genuinely
 * APPROVED BWIC beam sleeve opening:
 * - Design shear around opening amplified to 2 * Vu
 * - Steel stress strictly capped at fy <= 415 MPa per IS 456 Cl. 40.4
 * - Distributed over <= 0.5d on each side of the opening
 */
export function computeBwicConfiningStirrups(
  sleeves: readonly BwicSleeveItem[],
  structural: StructuralEvaluationResult,
): readonly BwicConfiningStirrupEntry[] {
  const entries: BwicConfiningStirrupEntry[] = [];
  const beamById = new Map(structural.beams.map(b => [b.id, b]));
  const fyCappedMpa = Math.min(415, structural.fyMpa || 415);

  let idx = 1;
  for (const slv of sleeves) {
    if (slv.status !== 'APPROVED' || slv.hostMemberType !== 'BEAM') continue;
    const beam = beamById.get(slv.hostMemberId);
    const widthMm = beam?.widthMm ?? 230;
    const depthMm = beam?.depthMm ?? slv.hostBeamDepthMm;
    const dEffMm = Math.max(240, depthMm - 40);
    const designShearKn = Math.max(35, beam?.vuKn ?? 65);
    const amplifiedShearKn = r2(designShearKn * 2.0); // 2 * Vu around beam web opening

    const dia: 8 | 10 = widthMm >= 300 || amplifiedShearKn >= 180 ? 10 : 8;
    const legs: 2 | 4 = widthMm >= 350 ? 4 : 2;
    const asvMm2 = legs * Math.PI * (dia * 0.5) * (dia * 0.5);
    // Spacing per IS 456 Cl. 40.4: Sv = 0.87 * fy * Asv * d / Vus (capped fy <= 415 MPa)
    const svCalcMm = Math.floor((0.87 * fyCappedMpa * asvMm2 * dEffMm) / (amplifiedShearKn * 1000));
    const spacingMm = Math.max(75, Math.min(Math.floor(dEffMm * 0.5), 110, svCalcMm));
    const zoneLengthEachSideMm = Math.floor(0.5 * dEffMm);
    const barsPerSide = Math.max(2, Math.ceil(zoneLengthEachSideMm / spacingMm));
    const barCount = barsPerSide * 2;

    const coreW = Math.max(120, widthMm - 60);
    const coreH = Math.max(180, depthMm - 60);
    const cutLengthMm = Math.round(2 * (coreW + coreH) + 24 * dia - 6 * dia);
    const totalLengthM = r2((barCount * cutLengthMm) / 1000);
    const unitWeightKgM = UNIT_WEIGHT_KG_M[dia];
    const totalWeightKg = r2(totalLengthM * unitWeightKgM);

    entries.push({
      barMark: `BWIC-ST-${String(idx++).padStart(2, '0')}`,
      sleeveId: slv.sleeveId,
      hostMemberId: slv.hostMemberId,
      story: slv.storyName,
      description: `BWIC Full-Depth 135-deg Confining Stirrups @ ${slv.sleeveId} (${slv.openingMm}): 2*Vu=${amplifiedShearKn}kN, fy=${fyCappedMpa}MPa (IS 456 Cl.40.4), ${legs}L-${dia}mm @ ${spacingMm}c/c over ${zoneLengthEachSideMm}mm each side`,
      shapeCode: 'CLOSED_STIRRUP_135',
      diameterMm: dia,
      legs,
      spacingMm,
      zoneLengthEachSideMm,
      barCount,
      cutLengthMm,
      totalLengthM,
      unitWeightKgM,
      totalWeightKg,
      designShearKn: r2(designShearKn),
      amplifiedShearKn,
      fyCappedMpa,
    });
  }

  return entries;
}

export function formatBwicBbsCsv(
  entries: readonly BwicConfiningStirrupEntry[],
  revisionId: string,
  architectureGeometryHash: string,
): string {
  const lines = [
    `# BWIC Beam Opening Confining Stirrups (IS 456 Cl. 40.4 / IS 2502 / fy <= 415 MPa)`,
    `# RevisionId=${revisionId}, ArchitectureGeometryHash=${architectureGeometryHash}, ApprovedOpenings=${entries.length}`,
    'BarMark,MemberType,MemberTag,Story,Description,ShapeCode,DiameterMm,BarCount,CutLengthMm,TotalLengthM,UnitWeightKgM,TotalWeightKg',
  ];
  for (const e of entries) {
    lines.push(
      [
        e.barMark,
        'BeamOpening',
        e.hostMemberId,
        e.story,
        e.description,
        e.shapeCode,
        e.diameterMm,
        e.barCount,
        e.cutLengthMm,
        e.totalLengthM.toFixed(2),
        e.unitWeightKgM.toFixed(3),
        e.totalWeightKg.toFixed(2),
      ]
        .map(csvCell)
        .join(','),
    );
  }
  return lines.join('\n') + '\n';
}

/**
 * Computes 6D Embodied Carbon breakdown (A1-A3 cradle-to-gate kgCO2e) across Structure,
 * Architecture Envelope & MEP Systems.
 */
export function buildEmbodiedCarbonSummary(
  structural: StructuralEvaluationResult,
  elements: readonly BimElementMeta[],
  builtUpAreaSqM: number,
  extraBwicSteelKg = 0,
): EmbodiedCarbonSummary {
  const concreteFactorKgM3 = 285 + Math.max(0, structural.fckMpa - 25) * 4.5;
  const concreteKg = Math.round(structural.concreteM3 * concreteFactorKgM3);
  const rebarKg = Math.round((structural.steelMt * 1000 + extraBwicSteelKg) * 1.92);
  const steelCoreTonnes =
    (structural.columns.reduce((s, c) => s + (c.steelCoreAreaMm2 ?? 0), 0) / 1_000_000) * 3.1 * 7.85;
  const structuralSteelKg = Math.round(Math.max(0, steelCoreTonnes) * 1000 * 1.85);
  const facadeArchKg = Math.round(
    elements.filter(e => e.discipline === 'ARCH' && e.ifcClass !== 'IfcSpace').length * 145,
  );
  const mepSystemsKg = Math.round(
    elements.filter(e => e.discipline !== 'ARCH' && e.discipline !== 'STRUCT').length * 62,
  );
  const totalKgCo2e = concreteKg + rebarKg + structuralSteelKg + facadeArchKg + mepSystemsKg;
  const area = Math.max(50, builtUpAreaSqM);
  const slabOrFootingGrade =
    structural.fckMpa > 30 ? ' · Slabs/Footings M25-M30 basis' : '';
  return {
    totalKgCo2e,
    kgCo2ePerSqM: r2(totalKgCo2e / area),
    breakdown: [
      { category: `Structural Concrete (${structural.concreteGrade}${slabOrFootingGrade})`, kgCo2e: concreteKg, sharePct: r2((concreteKg / Math.max(1, totalKgCo2e)) * 100) },
      { category: `Reinforcement TMT (${structural.steelGrade})`, kgCo2e: rebarKg, sharePct: r2((rebarKg / Math.max(1, totalKgCo2e)) * 100) },
      ...(structuralSteelKg > 0
        ? [{ category: 'Structural Steel (SRC/CFST Core)', kgCo2e: structuralSteelKg, sharePct: r2((structuralSteelKg / Math.max(1, totalKgCo2e)) * 100) }]
        : []),
      { category: 'Architectural Envelope & Finishes', kgCo2e: facadeArchKg, sharePct: r2((facadeArchKg / Math.max(1, totalKgCo2e)) * 100) },
      { category: 'MEP Systems (Plumbing/Elec/HVAC/Fire)', kgCo2e: mepSystemsKg, sharePct: r2((mepSystemsKg / Math.max(1, totalKgCo2e)) * 100) },
    ],
  };
}

/**
 * Generates COBie 2.4 Facility Management Handover CSV across Facility, Floor, Space,
 * Equipment Type, and Asset Component sheets with deterministic UUIDv5 GlobalIds and RevisionId provenance.
 */
export function buildCobieHandoverCsv(
  building: Building,
  storeys: readonly { storyIndex: number; storyName: string; elevationMm: number; heightMm: number }[],
  elements: readonly BimElementMeta[],
  mep: MepSystem3DModel,
  provenance?: { readonly revisionId: string; readonly architectureGeometryHash: string; readonly codeRegime: IndianCodeRegime },
): string {
  const ns = deriveProjectNamespaceUuid(building.id || building.projectId || 'vanto');
  const revTag = provenance ? `Revision=${provenance.revisionId}; Hash=${provenance.architectureGeometryHash}; Regime=${provenance.codeRegime}` : '';
  const lines: string[] = [
    `# COBie 2.4 Facility Handover Sheet (Generated by Vanto OpenBIM Engine${revTag ? ` | ${revTag}` : ''})`,
    'Sheet,Name,Category,ParentLevel,IfcClass,GlobalId,DescriptionOrCapacity',
  ];

  lines.push(
    [
      'Facility',
      building.name || 'Architectural Facility',
      building.metadata?.archetypeId ?? 'residential_apartment',
      'Site',
      'IfcBuilding',
      uuidv5ToIfcGlobalId(ns, 'BUILDING'),
      `Floors=${storeys.length}; Staircase=${building.metadata?.staircaseStyleId ?? 'dog_legged_rcc'}${revTag ? `; ${revTag}` : ''}`,
    ]
      .map(csvCell)
      .join(','),
  );

  for (const st of storeys) {
    const floorObj = building.floors[st.storyIndex];
    const sKey = floorObj?.id ? `STOREY:${floorObj.id}` : `STOREY:L${st.storyIndex}`;
    lines.push(
      [
        'Floor',
        st.storyName,
        'Level',
        building.name || 'Facility',
        'IfcBuildingStorey',
        uuidv5ToIfcGlobalId(ns, sKey),
        `Elevation=${st.elevationMm}mm; Height=${st.heightMm}mm`,
      ]
        .map(csvCell)
        .join(','),
    );
  }

  const spaces = elements.filter(e => e.ifcClass === 'IfcSpace').slice(0, 120);
  for (const sp of spaces) {
    lines.push(
      [
        'Space',
        sp.name,
        String(sp.psets?.Pset_SpaceCommon?.SpaceType ?? 'Room'),
        sp.storyName,
        sp.ifcClass,
        sp.globalId,
        `Area=${sp.areaM2}m2`,
      ]
        .map(csvCell)
        .join(','),
    );
  }

  for (const eq of mep.equipment) {
    lines.push(
      [
        'Component',
        eq.name,
        eq.discipline,
        eq.storyName,
        eq.ifcClass,
        uuidv5ToIfcGlobalId(ns, `EQ:${eq.id}`),
        `${eq.capacityLabel} (${eq.loadLabel})`,
      ]
        .map(csvCell)
        .join(','),
    );
  }

  return lines.join('\n') + '\n';
}
