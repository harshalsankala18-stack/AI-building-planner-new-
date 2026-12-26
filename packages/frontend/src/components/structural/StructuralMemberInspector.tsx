import { useState } from 'react';
import { MemberDiagramPanel } from './MemberDiagramPanel';
import type { Structural3DConcreteElement } from './Structural3DRebarViewer';
import {
  BeamSiteCadSvg,
  ColumnSiteCadSvg,
  SlabDualSectionCadSvg,
  type BeamDetailingUi,
  type ColumnDetailingUi,
  type SlabDetailingUi,
} from './StructuralCadDrawings';

export type InspectorTabId = 'overview' | 'section' | 'forces' | 'knowhow';

export interface PourabilityInfo {
  status: 'PASS' | 'CONGESTED';
  clearSpacingMm: number;
  minRequiredMm: number;
  aggregateSizeMm: number;
  note: string;
}

export interface KnowHowInfo {
  summary: string;
  governingClause: string;
  siteCheckpoints: readonly string[];
}

export interface CrossSectionSpec {
  kind: 'COLUMN' | 'BEAM' | 'SLAB' | 'SHEAR_WALL' | 'FOOTING';
  widthMm: number;
  depthMm: number;
  coverMm: number;
  longitudinalLabel: string;
  transverseLabel: string;
  topBars?: { count: number; diaMm: number };
  bottomBars?: { count: number; diaMm: number };
  cornerBars?: { count: number; diaMm: number };
  meshSpacingMm?: number;
  boundaryBars?: { count: number; diaMm: number };
  columnDetailing?: ColumnDetailingUi;
  beamDetailing?: BeamDetailingUi;
  slabDetailing?: SlabDetailingUi;
}

export interface ColumnFailureSimulationState {
  removedColumnId: string;
  redistributedAxialKn: number;
  baselineMaxDc: number;
  simulatedMaxDc: number;
  collapseRisk: 'STABLE' | 'LOCAL_OVERLOAD' | 'PROGRESSIVE_COLLAPSE';
  newlyFailingMembers: ReadonlyArray<{
    id: string;
    tag: string;
    type: 'COLUMN' | 'BEAM' | 'SHEAR_WALL';
    dcBefore: number;
    dcAfter: number;
  }>;
  updatedMemberDcMap: Readonly<Record<string, number>>;
  summaryNote: string;
}

export interface PmCurvePointUi {
  pKn: number;
  mKnM: number;
  strainState: string;
}

export interface InspectorColumnItem {
  id: string;
  tag: string;
  columnType?: string;
  shapeProfile?: string;
  floorIndex: number;
  floorName: string;
  widthMm: number;
  depthMm: number;
  puKn: number;
  muxKnM: number;
  muyKnM: number;
  dcRatio: number;
  bars: string;
  ties: string;
  steelRatioPct: number;
  steelCoreAreaMm2?: number;
  puzKn?: number;
  breslerAlphaN?: number;
  pmCurve?: readonly PmCurvePointUi[];
  demandPoint?: { pKn: number; mKnM: number };
  governingCase: string;
  status: string;
  pourability?: PourabilityInfo;
  crackWidthMm?: number;
  knowHow?: KnowHowInfo;
  crossSection?: CrossSectionSpec;
  columnDetailing?: ColumnDetailingUi;
  columnGroupId?: 'CG1' | 'CG2' | 'CG3';
  flushFace?: 'N' | 'S' | 'E' | 'W' | 'CENTER';
  stepFromBelowMm?: number;
  offsetTerminationMode?: string;
}

export interface InspectorBeamItem {
  id: string;
  tag: string;
  floorIndex: number;
  floorName: string;
  spanM: number;
  widthMm: number;
  depthMm: number;
  vuKn: number;
  muKnM: number;
  dcRatio: number;
  flexureDc?: number;
  shearDc?: number;
  deflectionDc?: number;
  topBottomBars: string;
  stirrups: string;
  governingCase: string;
  status: string;
  pourability?: PourabilityInfo;
  deflectionRatioLd?: number;
  allowableLd?: number;
  crackWidthMm?: number;
  knowHow?: KnowHowInfo;
  crossSection?: CrossSectionSpec;
  beamDetailing?: BeamDetailingUi;
}

export interface InspectorSlabItem {
  id: string;
  tag: string;
  floorIndex: number;
  floorName: string;
  panelType: 'TWO_WAY' | 'ONE_WAY';
  xMinMm?: number;
  xMaxMm?: number;
  yMinMm?: number;
  yMaxMm?: number;
  lxM: number;
  lyM: number;
  aspectRatio: number;
  thicknessMm: number;
  areaM2: number;
  selfWeightKnM2: number;
  floorFinishKnM2: number;
  liveLoadKnM2: number;
  factoredUdlKnM2: number;
  alphaX: number;
  alphaY: number;
  muxKnMPerM: number;
  muyKnMPerM: number;
  effectiveDepthMm: number;
  mainBarX: string;
  distBarY: string;
  topSupportSteel: string;
  punchingShearDc: number;
  deflectionRatioLd: number;
  allowableLd: number;
  crackWidthMm: number;
  concreteM3: number;
  steelKg: number;
  dcRatio: number;
  status: string;
  pourability: PourabilityInfo;
  knowHow: KnowHowInfo;
  crossSection: CrossSectionSpec;
  slabDetailing?: SlabDetailingUi;
}

export interface InspectorShearWallItem {
  id: string;
  tag: string;
  coreId: string;
  coreType: string;
  coreShape: string;
  openingSide?: string;
  floorIndex: number;
  floorName: string;
  lengthMm: number;
  thicknessMm: number;
  heightMm?: number;
  puKn: number;
  vuKn: number;
  muKnM: number;
  dcRatio: number;
  lateralShearSharePct?: number;
  verticalCurtain: string;
  horizontalCurtain: string;
  boundaryElementBars: string;
  boundaryHoops: string;
  boundaryConfinementRequired: boolean;
  status: string;
  pourability?: PourabilityInfo;
  crackWidthMm?: number;
  knowHow?: KnowHowInfo;
  crossSection?: CrossSectionSpec;
}

export interface InspectorFootingItem {
  footingId: string;
  columnTag: string;
  footingType?: string;
  lengthM: number;
  widthM: number;
  depthMm: number;
  rebar: string;
  bearingPressureKpa: number;
  sbcKnM2: number;
  bearingRatio: number;
  punchingShearDc?: number;
  serviceLoadKn: number;
  pourability?: PourabilityInfo;
  crackWidthMm?: number;
  knowHow?: KnowHowInfo;
  crossSection?: CrossSectionSpec;
  footingProfile?: 'stepped' | 'uniform' | 'sloped';
  slopedHaunch?: {
    baseEdgeMm: number;
    pedestalTopMm: number;
    slopeDropMm: number;
    topPadWidthMm: number;
    topPadLengthMm: number;
    concreteSavedVsUniformPct: number;
  };
  profileQuantities?: {
    pccM3: number;
    excavationM3: number;
    concreteM3: number;
    formworkM2: number;
    steelKg: number;
  };
  steppedPedestal?: {
    baseThicknessMm: number;
    pedestalDropMm: number;
    pedestalWidthMm: number;
    pedestalLengthMm: number;
    overhangXMm: number;
    overhangYMm: number;
    overhangDiffMm: number;
    pccThicknessMm: number;
    pccMix: string;
    pccProjectionMm: number;
    foundingDepthMm: number;
    edgeHookMm: number;
    starterDowelLengthMm: number;
    concreteSavedVsFlatPct: number;
  };
}

interface CrossSectionSvgProps {
  spec: CrossSectionSpec;
  spanM?: number;
  columnMeta?: {
    columnGroupId?: 'CG1' | 'CG2' | 'CG3';
    flushFace?: 'N' | 'S' | 'E' | 'W' | 'CENTER';
    stepFromBelowMm?: number;
  };
  footingPedestal?: InspectorFootingItem['steppedPedestal'];
  footingProfile?: InspectorFootingItem['footingProfile'];
  footingSlopedHaunch?: InspectorFootingItem['slopedHaunch'];
  footingProfileQuantities?: InspectorFootingItem['profileQuantities'];
}

function RebarCrossSectionSvg({
  spec,
  spanM = 4.2,
  columnMeta,
  footingPedestal,
  footingProfile,
  footingSlopedHaunch,
  footingProfileQuantities,
}: CrossSectionSvgProps) {
  const vbW = 280;
  const vbH = 220;
  const maxDrawW = 176;
  const maxDrawH = 148;

  if (spec.kind === 'COLUMN') {
    const mergedColDetail = spec.columnDetailing
      ? { ...spec.columnDetailing, ...columnMeta }
      : undefined;
    return (
      <ColumnSiteCadSvg
        widthMm={spec.widthMm}
        depthMm={spec.depthMm}
        coverMm={spec.coverMm}
        columnDetailing={mergedColDetail}
      />
    );
  }

  if (spec.kind === 'BEAM') {
    return (
      <BeamSiteCadSvg
        widthMm={spec.widthMm}
        depthMm={spec.depthMm}
        coverMm={spec.coverMm}
        spanM={spanM}
        beamDetailing={spec.beamDetailing}
      />
    );
  }

  if (spec.kind === 'SLAB') {
    return (
      <SlabDualSectionCadSvg
        thicknessMm={spec.depthMm}
        coverMm={spec.coverMm}
        slabDetailing={spec.slabDetailing}
      />
    );
  }

  if (spec.kind === 'FOOTING') {
    const fVbW = 320;
    const fVbH = 204;
    const ped = footingPedestal;
    const profile: 'stepped' | 'uniform' | 'sloped' =
      footingProfile ?? (ped ? 'stepped' : footingSlopedHaunch ? 'sloped' : 'uniform');
    const edgeHook = ped?.edgeHookMm ?? 150;
    const pccMm = ped?.pccThicknessMm ?? 125;
    const pccMix = ped?.pccMix ?? '1:2:4';
    const ohX = ped?.overhangXMm ?? Math.round((spec.widthMm - 450) / 2);
    const ohY = ped?.overhangYMm ?? ohX;
    const dTotal = spec.depthMm;
    const profileTitle =
      profile === 'uniform'
        ? `Uniform Flat Footing · ${spec.widthMm}×${dTotal}mm`
        : profile === 'sloped'
          ? `Sloped Haunched Footing · ${spec.widthMm}×${dTotal}mm`
          : `Stepped Pedestal Footing · ${spec.widthMm}×${dTotal}mm (Equal Overhang ${ohX}/${ohY}mm)`;
    const bodySvg =
      profile === 'uniform' ? (
        <rect x={40} y={108} width={240} height={40} fill="#E2E8F0" stroke="#1E293B" strokeWidth={1.6} />
      ) : profile === 'sloped' ? (
        <polygon points="40,148 280,148 280,130 198,96 122,96 40,130" fill="#E2E8F0" stroke="#1E293B" strokeWidth={1.6} />
      ) : (
        <path d="M40,148 L280,148 L280,122 L212,122 L212,96 L108,96 L108,122 L40,122 Z" fill="#E2E8F0" stroke="#1E293B" strokeWidth={1.6} />
      );
    const economyLabel =
      profile === 'uniform'
        ? 'Uniform 1-pour slab'
        : profile === 'sloped'
          ? `-${footingSlopedHaunch?.concreteSavedVsUniformPct ?? 14}% Concrete vs Flat`
          : ped
            ? `-${ped.concreteSavedVsFlatPct}% Concrete vs Flat`
            : 'Stepped Economy';
    const footerSpec =
      profile === 'uniform'
        ? `Uniform Depth ${dTotal}mm${footingProfileQuantities ? ` · ${footingProfileQuantities.concreteM3} m³ RCC / ${footingProfileQuantities.formworkM2} m² Form` : ''} · ${spec.longitudinalLabel}`
        : profile === 'sloped'
          ? `Edge ${footingSlopedHaunch?.baseEdgeMm ?? 250}mm -> ${footingSlopedHaunch?.pedestalTopMm ?? dTotal}mm${footingProfileQuantities ? ` · ${footingProfileQuantities.concreteM3} m³ RCC / ${footingProfileQuantities.formworkM2} m² Form` : ''} · ${spec.longitudinalLabel}`
          : `Pedestal ${ped?.pedestalLengthMm ?? 650}×${ped?.pedestalWidthMm ?? 650}mm (+${ped?.pedestalDropMm ?? 150} drop) · ${spec.longitudinalLabel}`;

    return (
      <svg data-testid="inspector-cross-section-svg" viewBox={`0 0 ${fVbW} ${fVbH}`} className="w-full h-52 rounded-lg border border-[#DDD6CC] bg-[#FAF8F5]">
        <text x={fVbW / 2} y={16} textAnchor="middle" fontSize={9.3} fontWeight={700} fill="#0F172A">
          {profileTitle}
        </text>
        {/* PCC Blinding Course (+100mm projection each side) */}
        <rect x={28} y={148} width={264} height={14} fill="#CBD5E1" stroke="#475569" strokeWidth={1.1} />
        {/* Profiled Concrete Pad + Pedestal */}
        {bodySvg}
        {/* Column Neck */}
        <rect x={134} y={32} width={52} height={profile === 'uniform' ? 76 : 64} fill="#E2E8F0" stroke="#1E293B" strokeWidth={1.5} />
        {/* Bottom mesh + vertical L-hooks up at pad perimeter */}
        <polyline points="48,118 48,142 272,142 272,118" fill="none" stroke="#0284C7" strokeWidth={2.4} />
        {[64, 96, 128, 160, 192, 224, 256].map((bx, i) => (
          <circle key={`fm-${i}`} cx={bx} cy={137} r={2.8} fill="#0F172A" stroke="#38BDF8" strokeWidth={1.1} />
        ))}
        {/* 46d Column Starter Dowels + 3 confining ties inside pad/pedestal */}
        <polyline points="142,26 142,138 102,138" fill="none" stroke="#D97706" strokeWidth={2.4} />
        <polyline points="178,26 178,138 218,138" fill="none" stroke="#D97706" strokeWidth={2.4} />
        {[104, 114, 124].map(y => (
          <line key={`pt-${y}`} x1={138} y1={y} x2={182} y2={y} stroke="#059669" strokeWidth={1.6} />
        ))}
        <text x={54} y={114} fontSize={7.6} fontWeight={700} fill="#0369A1">{edgeHook}mm Hook</text>
        <text x={200} y={54} fontSize={7.8} fontWeight={700} fill="#B45309">
          Starters ≥ 46d ({ped?.starterDowelLengthMm ?? 740}mm) + 300mm L
        </text>
        <text x={200} y={68} fontSize={7.6} fill="#047857" fontWeight={600}>
          Founding ≥ {ped?.foundingDepthMm ?? 1500}mm · {economyLabel}
        </text>
        <text x={fVbW / 2} y={178} textAnchor="middle" fontSize={8.2} fill="#334155" fontWeight={600}>
          {pccMm}mm PCC ({pccMix}) + {ped?.pccProjectionMm ?? 100}mm Proj · Clear Cover {spec.coverMm}mm
        </text>
        <text x={fVbW / 2} y={193} textAnchor="middle" fontSize={7.8} fill="#475569">
          {footerSpec}
        </text>
      </svg>
    );
  }

  if (spec.kind === 'SHEAR_WALL') {
    const drawW = 216;
    const drawH = 54;
    const x0 = (vbW - drawW) / 2;
    const y0 = (vbH - drawH) / 2;
    const boundaryW = 38;
    const pitchPts = [0, 1, 2, 3, 4, 5, 6].map(i => x0 + boundaryW + 10 + (i * (drawW - boundaryW * 2 - 20)) / 6);

    return (
      <svg data-testid="inspector-cross-section-svg" viewBox={`0 0 ${vbW} ${vbH}`} className="w-full h-48 rounded-lg border border-slate-200 bg-[#FAF8F5]">
        <rect x={x0} y={y0} width={drawW} height={drawH} rx={2} fill="#F1E7D8" stroke="#92400E" strokeWidth={1.8} />
        <rect x={x0 + 5} y={y0 + 6} width={boundaryW - 4} height={drawH - 12} fill="none" stroke="#DC2626" strokeWidth={1.4} strokeDasharray="3 2" />
        <rect x={x0 + drawW - boundaryW - 1} y={y0 + 6} width={boundaryW - 4} height={drawH - 12} fill="none" stroke="#DC2626" strokeWidth={1.4} strokeDasharray="3 2" />
        {[x0 + 11, x0 + 23, x0 + 34, x0 + drawW - 34, x0 + drawW - 23, x0 + drawW - 11].map((bx, i) => (
          <g key={`bd-${i}`}>
            <circle cx={bx} cy={y0 + 11} r={3.2} fill="#B91C1C" />
            <circle cx={bx} cy={y0 + drawH - 11} r={3.2} fill="#B91C1C" />
          </g>
        ))}
        {pitchPts.map((px, i) => (
          <g key={`wb-${i}`}>
            <circle cx={px} cy={y0 + 12} r={2.3} fill="#0369A1" />
            <circle cx={px} cy={y0 + drawH - 12} r={2.3} fill="#0369A1" />
          </g>
        ))}
        <text x={vbW / 2} y={y0 - 12} textAnchor="middle" fontSize={10} fontWeight={700} fill="#1E293B">
          {spec.widthMm}mm Wall × t={spec.depthMm}mm (2-Layer Curtain + Boundary)
        </text>
        <text x={vbW / 2} y={y0 + drawH + 20} textAnchor="middle" fontSize={9} fill="#475569">
          IS 13920 Boundary Zones Highlighted Red · Cover {spec.coverMm}mm
        </text>
      </svg>
    );
  }

  const ratio = spec.widthMm / Math.max(100, spec.depthMm);
  const drawH = ratio > 1.1 ? Math.round(maxDrawW / ratio) : maxDrawH;
  const drawW = ratio > 1.1 ? maxDrawW : Math.min(maxDrawW, Math.round(maxDrawH * ratio));
  const x0 = (vbW - drawW) / 2;
  const y0 = (vbH - drawH) / 2;
  const covPx = Math.max(10, Math.min(18, (spec.coverMm / Math.max(spec.widthMm, spec.depthMm)) * Math.max(drawW, drawH)));

  const topCount = Math.max(2, Math.min(6, spec.topBars?.count ?? (spec.kind === 'COLUMN' ? 4 : 3)));
  const botCount = Math.max(2, Math.min(6, spec.bottomBars?.count ?? (spec.kind === 'COLUMN' ? 4 : 3)));
  const spreadX = (n: number) =>
    Array.from({ length: n }, (_, i) => x0 + covPx + 4 + (i * Math.max(1, drawW - (covPx + 4) * 2)) / Math.max(1, n - 1));

  return (
    <svg data-testid="inspector-cross-section-svg" viewBox={`0 0 ${vbW} ${vbH}`} className="w-full h-48 rounded-lg border border-slate-200 bg-[#FAF8F5]">
      <rect x={x0} y={y0} width={drawW} height={drawH} rx={3} fill="#E2E8F0" stroke="#334155" strokeWidth={1.8} />
      <rect
        x={x0 + covPx}
        y={y0 + covPx}
        width={drawW - covPx * 2}
        height={drawH - covPx * 2}
        rx={3}
        fill="none"
        stroke="#D97706"
        strokeWidth={1.8}
      />
      {/* 135-deg seismic hook indicator */}
      <line x1={x0 + covPx + 2} y1={y0 + covPx + 2} x2={x0 + covPx + 11} y2={y0 + covPx + 11} stroke="#D97706" strokeWidth={2} />
      {spreadX(topCount).map((bx, i) => (
        <circle key={`t-${i}`} cx={bx} cy={y0 + covPx + 4} r={3.6} fill="#0F172A" stroke="#38BDF8" strokeWidth={1.3} />
      ))}
      {spreadX(botCount).map((bx, i) => (
        <circle key={`b-${i}`} cx={bx} cy={y0 + drawH - covPx - 4} r={3.6} fill="#0F172A" stroke="#38BDF8" strokeWidth={1.3} />
      ))}
      {spec.kind === 'COLUMN' && (spec.cornerBars?.count ?? 0) > 6 && (
        <>
          <circle cx={x0 + covPx + 4} cy={y0 + drawH / 2} r={3.3} fill="#0F172A" stroke="#38BDF8" strokeWidth={1.2} />
          <circle cx={x0 + drawW - covPx - 4} cy={y0 + drawH / 2} r={3.3} fill="#0F172A" stroke="#38BDF8" strokeWidth={1.2} />
        </>
      )}
      <text x={vbW / 2} y={y0 - 10} textAnchor="middle" fontSize={10} fontWeight={700} fill="#1E293B">
        {spec.widthMm}mm (b) × {spec.depthMm}mm (D)
      </text>
      <text x={vbW / 2} y={y0 + drawH + 17} textAnchor="middle" fontSize={9} fill="#475569">
        Clear Cover: {spec.coverMm}mm · 135 deg Ductile Hooks
      </text>
    </svg>
  );
}

export interface StructuralMemberInspectorProps {
  element: Structural3DConcreteElement;
  columns: readonly InspectorColumnItem[];
  beams: readonly InspectorBeamItem[];
  slabs: readonly InspectorSlabItem[];
  shearWalls: readonly InspectorShearWallItem[];
  footings: readonly InspectorFootingItem[];
  columnFailureSim?: ColumnFailureSimulationState | null;
  simulatingFailure?: boolean;
  onSimulateColumnFailure?: (columnId: string) => void;
  onResetColumnFailure?: () => void;
  diagramEndpoint: string;
  loadCaseId: string;
  isolateCage?: boolean;
  onToggleIsolateCage?: () => void;
  onClose: () => void;
}

export function StructuralMemberInspector({
  element,
  columns,
  beams,
  slabs,
  shearWalls,
  footings,
  columnFailureSim,
  simulatingFailure = false,
  onSimulateColumnFailure,
  onResetColumnFailure,
  diagramEndpoint,
  loadCaseId,
  isolateCage = false,
  onToggleIsolateCage,
  onClose,
}: StructuralMemberInspectorProps) {
  const [tab, setTab] = useState<InspectorTabId>('overview');

  const col = element.memberType === 'COLUMN' ? columns.find(c => c.id === element.id) : undefined;
  const beam = element.memberType === 'BEAM' ? beams.find(b => b.id === element.id) : undefined;
  const slab = element.memberType === 'SLAB' ? slabs.find(s => s.id === element.id) : undefined;
  const wall = element.memberType === 'SHEAR_WALL' ? shearWalls.find(w => w.id === element.id) : undefined;
  const footing = element.memberType === 'FOOTING' ? footings.find(f => f.footingId === element.id) : undefined;

  const pourability: PourabilityInfo =
    col?.pourability ??
    beam?.pourability ??
    slab?.pourability ??
    wall?.pourability ??
    footing?.pourability ?? {
      status: 'PASS',
      clearSpacingMm: 65,
      minRequiredMm: 25,
      aggregateSizeMm: 20,
      note: 'Clear spacing meets IS 456 Cl. 26.3.2 minimum aggregate clearance (25mm).',
    };

  const knowHow: KnowHowInfo =
    col?.knowHow ??
    beam?.knowHow ??
    slab?.knowHow ??
    wall?.knowHow ??
    footing?.knowHow ?? {
      summary: element.summary,
      governingClause: 'IS 456:2000 & IS 13920:2016',
      siteCheckpoints: ['Verify cover blocks, steel diameter, and bar spacing prior to concrete pour.'],
    };

  const crossSection: CrossSectionSpec =
    col?.crossSection ??
    beam?.crossSection ??
    slab?.crossSection ??
    wall?.crossSection ??
    footing?.crossSection ?? {
      kind: element.memberType,
      widthMm: 300,
      depthMm: 450,
      coverMm: 40,
      longitudinalLabel: element.summary,
      transverseLabel: 'IS 456 / IS 13920 Ductile Transverse Links',
    };

  const isRemovedCol = columnFailureSim?.removedColumnId === element.id;
  const simDc = columnFailureSim?.updatedMemberDcMap?.[element.id];
  const displayDc = isRemovedCol ? (col?.dcRatio ?? element.dcRatio) : (simDc ?? col?.dcRatio ?? beam?.dcRatio ?? slab?.dcRatio ?? wall?.dcRatio ?? footing?.bearingRatio ?? element.dcRatio);
  const dcTone = isRemovedCol
    ? 'bg-rose-100 text-rose-800 border-rose-300'
    : displayDc > 0.95 ? 'bg-red-100 text-red-700 border-red-200' : displayDc >= 0.7 ? 'bg-amber-100 text-amber-800 border-amber-200' : 'bg-emerald-100 text-emerald-700 border-emerald-200';

  return (
    <aside
      data-testid="structural-member-inspector"
      className="pointer-events-auto flex flex-col w-[380px] sm:w-[410px] max-w-[calc(100vw-24px)] max-h-[calc(100%-132px)] rounded-xl border border-[#DDD6CC] bg-white/95 shadow-2xl backdrop-blur-md overflow-hidden"
    >
      <div className="flex items-start justify-between gap-2 px-4 py-3 border-b border-[#EAE4DB] bg-[#FAF8F4]">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="rounded bg-[#181D23] px-1.5 py-0.5 text-[10px] font-bold tracking-wider text-amber-300 uppercase">
              {element.memberType.replace('_', ' ')}
            </span>
            <span className="font-mono text-sm font-bold text-[#181D23] truncate">{element.id}</span>
            <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold tabular-nums ${dcTone}`}>
              {isRemovedCol ? 'REMOVED' : `D/C ${displayDc.toFixed(3)}`}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-[#525866] truncate">
            {element.storyName} · {element.summary}
          </p>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {onToggleIsolateCage && (
            <button
              type="button"
              data-testid="inspector-isolate-cage-btn"
              aria-pressed={isolateCage}
              onClick={onToggleIsolateCage}
              className={`rounded-md border px-2 py-1 text-[10px] font-bold transition ${
                isolateCage
                  ? 'border-amber-500 bg-amber-500 text-white'
                  : 'border-[#DDD6CC] bg-white text-[#181D23] hover:bg-amber-50'
              }`}
              title="Isolate selected member 3D rebar cage"
            >
              {isolateCage ? 'Full Frame' : 'Isolate Cage'}
            </button>
          )}
          <button
            type="button"
            data-testid="structural-inspector-close-btn"
            onClick={onClose}
            className="rounded-md px-2 py-1 text-xs font-bold text-[#525866] hover:bg-slate-200/70 hover:text-[#181D23]"
            title="Close Inspector"
          >
            ×
          </button>
        </div>
      </div>

      <div className="grid grid-cols-4 border-b border-[#EAE4DB] bg-[#F7F5F0] text-[10.5px] font-semibold">
        {([
          ['overview', 'Overview'],
          ['section', 'Cross-Section'],
          ['forces', 'Forces & Checks'],
          ['knowhow', 'Know-How'],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            data-testid={`inspector-tab-${id}`}
            onClick={() => setTab(id)}
            className={`py-2 px-1 text-center transition border-b-2 ${
              tab === id
                ? 'border-[#B45309] bg-white text-[#92400E]'
                : 'border-transparent text-[#525866] hover:text-[#181D23]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-3.5 space-y-3 text-xs text-[#181D23]">
        {tab === 'overview' && (
          <>
            <div className="rounded-lg border border-[#EAE4DB] bg-[#FAF8F5] p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-[#525866]">Utilization D/C Ratio</span>
                <span className="font-mono font-bold tabular-nums">{(displayDc * 100).toFixed(1)}%</span>
              </div>
              <div className="h-2 w-full rounded-full bg-slate-200 overflow-hidden">
                <div
                  className={`h-full transition-all ${displayDc > 0.95 ? 'bg-red-500' : displayDc >= 0.7 ? 'bg-amber-500' : 'bg-emerald-500'}`}
                  style={{ width: `${Math.min(100, Math.round(displayDc * 100))}%` }}
                />
              </div>
              <div className="grid grid-cols-2 gap-2 pt-1 text-[11px]">
                <div className="rounded bg-white px-2.5 py-1.5 border border-[#EAE4DB]">
                  <span className="block text-[10px] text-[#525866]">Main Reinforcement</span>
                  <span className="font-mono font-semibold">{crossSection.longitudinalLabel}</span>
                </div>
                <div className="rounded bg-white px-2.5 py-1.5 border border-[#EAE4DB]">
                  <span className="block text-[10px] text-[#525866]">Shear / Confinement</span>
                  <span className="font-mono font-semibold">{crossSection.transverseLabel}</span>
                </div>
              </div>
            </div>

            <div
              data-testid="inspector-pourability-card"
              className={`rounded-lg border p-3 ${
                pourability.status === 'PASS'
                  ? 'border-emerald-200 bg-emerald-50/70'
                  : 'border-amber-300 bg-amber-50'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-bold text-[11px] uppercase tracking-wide">
                  Rebar Congestion & Pourability
                </span>
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                    pourability.status === 'PASS'
                      ? 'bg-emerald-600 text-white'
                      : 'bg-amber-600 text-white'
                  }`}
                >
                  {pourability.status}
                </span>
              </div>
              <p className="mt-1.5 text-[11px] font-mono">
                Clear Bar Gap: <strong>{pourability.clearSpacingMm} mm</strong> (Min required: {pourability.minRequiredMm} mm for {pourability.aggregateSizeMm} mm MSA)
              </p>
              <p className="mt-1 text-[11px] text-[#334155] leading-relaxed">{pourability.note}</p>
            </div>

            {col?.pmCurve && col.pmCurve.length > 1 && (() => {
              const pts = col.pmCurve;
              const dem = col.demandPoint ?? { pKn: col.puKn, mKnM: Math.hypot(col.muxKnM, col.muyKnM) };
              const maxM = Math.max(25, ...pts.map(pt => pt.mKnM), dem.mKnM * 1.15);
              const maxP = Math.max(200, ...pts.map(pt => pt.pKn), dem.pKn * 1.15);
              const minP = Math.min(0, ...pts.map(pt => pt.pKn));
              const pRange = Math.max(100, maxP - minP);
              const w = 300;
              const h = 158;
              const padL = 36;
              const padR = 14;
              const padT = 14;
              const padB = 22;
              const toX = (m: number) => padL + ((m / maxM) * (w - padL - padR));
              const toY = (p: number) => padT + (((maxP - p) / pRange) * (h - padT - padB));
              const lineStr = pts.map(pt => `${toX(pt.mKnM).toFixed(1)},${toY(pt.pKn).toFixed(1)}`).join(' ');
              const polyStr = `${toX(0).toFixed(1)},${toY(pts[0]!.pKn).toFixed(1)} ${lineStr} ${toX(0).toFixed(1)},${toY(pts[pts.length - 1]!.pKn).toFixed(1)}`;
              const dx = toX(dem.mKnM);
              const dy = toY(dem.pKn);
              const safe = col.dcRatio <= 1.0;
              return (
                <div data-testid="structural-pm-interaction-chart" className="rounded-lg border border-[#EAE4DB] bg-[#FAF8F5] p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between text-[10.5px]">
                    <span className="font-bold uppercase tracking-wider text-[#525866]">
                      Live P-M Interaction Envelope (IS 456 Cl. 39.6)
                    </span>
                    <span className={`font-mono font-bold px-1.5 py-0.5 rounded ${safe ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'}`}>
                      {safe ? 'INSIDE SAFE ZONE' : 'EXCEEDS CAPACITY'}
                    </span>
                  </div>
                  <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-36 bg-white rounded border border-[#E2DDD5]">
                    <line x1={padL} y1={toY(0)} x2={w - padR} y2={toY(0)} stroke="#CBD5E1" strokeDasharray="3 2" />
                    <line x1={padL} y1={padT} x2={padL} y2={h - padB} stroke="#64748B" strokeWidth={1.2} />
                    <polygon points={polyStr} fill="#10B981" fillOpacity={0.14} />
                    <polyline points={lineStr} fill="none" stroke="#059669" strokeWidth={2.2} />
                    <circle cx={dx} cy={dy} r={4.5} fill={safe ? '#B45309' : '#DC2626'} stroke="#FFFFFF" strokeWidth={1.5} />
                    <text x={Math.min(w - 55, dx + 6)} y={Math.max(20, dy - 5)} fontSize={8.5} fontWeight={700} fill="#1E293B">
                      Demand ({Math.round(dem.pKn)}kN, {Math.round(dem.mKnM)}kNm)
                    </text>
                    <text x={w / 2} y={h - 5} textAnchor="middle" fontSize={8.5} fill="#475569">
                      Moment Mu (kN·m) · αn={col.breslerAlphaN ?? 1.2}
                    </text>
                    <text x={6} y={padT + 8} fontSize={8} fill="#475569">{Math.round(maxP)} kN</text>
                  </svg>
                </div>
              );
            })()}

            {element.memberType === 'COLUMN' && onSimulateColumnFailure && (
              <div className="rounded-lg border border-rose-200 bg-rose-50/70 p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-[11px] text-rose-900">
                    Progressive Collapse ("What-If") Stress Test
                  </span>
                </div>
                <p className="text-[11px] text-rose-800 leading-relaxed">
                  Temporarily remove stiffness of {element.id} without editing the project to test load redistribution on transfer beams and neighboring columns.
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    data-testid="simulate-column-failure-btn"
                    disabled={simulatingFailure}
                    onClick={() => onSimulateColumnFailure(element.id)}
                    className="flex-1 rounded-md bg-rose-700 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-rose-800 disabled:opacity-50"
                  >
                    {simulatingFailure ? 'Solving Redistribution...' : 'Simulate Column Failure (What-If)'}
                  </button>
                  {columnFailureSim && onResetColumnFailure && (
                    <button
                      type="button"
                      data-testid="reset-column-failure-btn"
                      onClick={onResetColumnFailure}
                      className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#181D23] hover:bg-slate-100"
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>
            )}
          </>
        )}

        {tab === 'section' && (
          <div className="space-y-3">
            <RebarCrossSectionSvg
              spec={crossSection}
              spanM={beam?.spanM ?? slab?.lxM ?? 4.2}
              columnMeta={col ? { columnGroupId: col.columnGroupId, flushFace: col.flushFace, stepFromBelowMm: col.stepFromBelowMm } : undefined}
              footingPedestal={footing?.steppedPedestal}
              footingProfile={footing?.footingProfile}
              footingSlopedHaunch={footing?.slopedHaunch}
              footingProfileQuantities={footing?.profileQuantities}
            />
            <div className="rounded-lg border border-[#EAE4DB] bg-[#FAF8F5] p-3 space-y-1.5 text-[11px]">
              <div className="flex justify-between">
                <span className="text-[#525866]">Dimensions</span>
                <span className="font-mono font-semibold">{crossSection.widthMm} × {crossSection.depthMm} mm</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#525866]">Nominal Clear Cover</span>
                <span className="font-mono font-semibold">{crossSection.coverMm} mm</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#525866] shrink-0">Main Bars</span>
                <span className="font-mono font-semibold text-right">{crossSection.longitudinalLabel}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#525866] shrink-0">Stirrups / Mesh</span>
                <span className="font-mono font-semibold text-right">{crossSection.transverseLabel}</span>
              </div>
            </div>
          </div>
        )}

        {tab === 'forces' && (
          <div className="space-y-3">
            {col && (
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div className="rounded border border-[#EAE4DB] p-2"><span className="block text-[#525866]">Axial Pu</span><strong className="font-mono">{col.puKn.toFixed(1)} kN</strong></div>
                <div className="rounded border border-[#EAE4DB] p-2"><span className="block text-[#525866]">Biaxial Mux / Muy</span><strong className="font-mono">{col.muxKnM.toFixed(1)} / {col.muyKnM.toFixed(1)} kN·m</strong></div>
                <div className="rounded border border-[#EAE4DB] p-2"><span className="block text-[#525866]">Steel % (pt)</span><strong className="font-mono">{col.steelRatioPct}%</strong></div>
                <div className="rounded border border-[#EAE4DB] p-2"><span className="block text-[#525866]">Crack Width (w_cr)</span><strong className="font-mono">{(col.crackWidthMm ?? 0.12).toFixed(3)} / 0.30 mm</strong></div>
              </div>
            )}

            {beam && (
              <>
                <div className="grid grid-cols-2 gap-2 text-[11px]">
                  <div className="rounded border border-[#EAE4DB] p-2"><span className="block text-[#525866]">Shear Vu / Moment Mu</span><strong className="font-mono">{beam.vuKn.toFixed(1)} kN / {beam.muKnM.toFixed(1)} kN·m</strong></div>
                  <div className="rounded border border-[#EAE4DB] p-2"><span className="block text-[#525866]">L/d Deflection Check</span><strong className="font-mono">{beam.deflectionRatioLd ?? '—'} ≤ {beam.allowableLd ?? 26}</strong></div>
                  <div className="rounded border border-[#EAE4DB] p-2"><span className="block text-[#525866]">Flexure / Shear D/C</span><strong className="font-mono">{(beam.flexureDc ?? beam.dcRatio).toFixed(2)} / {(beam.shearDc ?? 0.4).toFixed(2)}</strong></div>
                  <div className="rounded border border-[#EAE4DB] p-2"><span className="block text-[#525866]">Crack Width</span><strong className="font-mono">{(beam.crackWidthMm ?? 0.14).toFixed(3)} / 0.30 mm</strong></div>
                </div>
                {(beam.beamDetailing?.ptSpec ?? crossSection.beamDetailing?.ptSpec)?.enabled && (() => {
                  const pt = (beam.beamDetailing?.ptSpec ?? crossSection.beamDetailing?.ptSpec)!;
                  return (
                    <div data-testid="inspector-pt-fiber-card" className="rounded-lg border border-purple-200 bg-purple-50/80 p-2.5 text-[10.5px] space-y-1">
                      <div className="flex items-center justify-between font-bold text-purple-900">
                        <span>IS 1343:2012 Post-Tensioned Strands</span>
                        <span className="rounded bg-purple-600 px-1.5 py-0.5 text-[9.5px] text-white">{pt.stressesPass ? 'STRESS PASS' : 'CHECK'}</span>
                      </div>
                      <p className="font-mono text-purple-950">{pt.strandCount}-Ø{pt.strandDiaMm}mm ({pt.fpuMpa} MPa) · Pi={pt.jackingForceKn} kN · Balanced {pt.balancedLoadPct}% DL</p>
                      <p className="font-mono text-purple-800">Transfer σt/σb: {pt.transferStressTopMpa}/{pt.transferStressBotMpa} MPa · Service σt/σb: {pt.serviceStressTopMpa}/{pt.serviceStressBotMpa} MPa</p>
                    </div>
                  );
                })()}
                <MemberDiagramPanel
                  endpoint={diagramEndpoint}
                  loadCaseId={loadCaseId}
                  members={beams.map(b => ({ id: b.id }))}
                  selectedMemberId={beam.id}
                />
              </>
            )}

            {slab && (
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div className="rounded border border-[#EAE4DB] p-2"><span className="block text-[#525866]">Panel Type / Span</span><strong className="font-mono">{slab.panelType} ({slab.lxM}×{slab.lyM}m)</strong></div>
                <div className="rounded border border-[#EAE4DB] p-2"><span className="block text-[#525866]">Factored Load wu</span><strong className="font-mono">{slab.factoredUdlKnM2.toFixed(2)} kN/m²</strong></div>
                <div className="rounded border border-[#EAE4DB] p-2"><span className="block text-[#525866]">Mux / Muy (α={slab.alphaX})</span><strong className="font-mono">{slab.muxKnMPerM} / {slab.muyKnMPerM} kN·m/m</strong></div>
                <div className="rounded border border-[#EAE4DB] p-2"><span className="block text-[#525866]">L/d vs Allowable</span><strong className="font-mono">{slab.deflectionRatioLd} ≤ {slab.allowableLd}</strong></div>
                <div className="rounded border border-[#EAE4DB] p-2"><span className="block text-[#525866]">Punching Shear D/C</span><strong className="font-mono">{slab.punchingShearDc.toFixed(3)}</strong></div>
                <div className="rounded border border-[#EAE4DB] p-2"><span className="block text-[#525866]">Crack Width (Annex F)</span><strong className="font-mono">{slab.crackWidthMm.toFixed(3)} / 0.30 mm</strong></div>
                <div className="rounded border border-[#EAE4DB] p-2 col-span-2">
                  <span className="block text-[#525866]">Top L/4 Negative Hogging Mat & BOQ</span>
                  <strong className="font-mono">{slab.topSupportSteel} · {slab.concreteM3} m³ Concrete · {slab.steelKg} kg Steel</strong>
                </div>
              </div>
            )}

            {wall && (
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div className="rounded border border-[#EAE4DB] p-2"><span className="block text-[#525866]">Core / Shape</span><strong className="font-mono">{wall.coreId} ({wall.coreShape})</strong></div>
                <div className="rounded border border-[#EAE4DB] p-2"><span className="block text-[#525866]">Pu / Vu</span><strong className="font-mono">{wall.puKn.toFixed(0)} kN / {wall.vuKn.toFixed(0)} kN</strong></div>
                <div className="rounded border border-[#EAE4DB] p-2"><span className="block text-[#525866]">Lateral Share</span><strong className="font-mono">{wall.lateralShearSharePct ?? 65}% Base Shear</strong></div>
                <div className="rounded border border-[#EAE4DB] p-2"><span className="block text-[#525866]">Boundary Confinement</span><strong className="font-mono">{wall.boundaryConfinementRequired ? 'REQUIRED (IS 13920)' : 'Nominal'}</strong></div>
              </div>
            )}

            {footing && (
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div className="rounded border border-[#EAE4DB] p-2"><span className="block text-[#525866]">Size & Depth</span><strong className="font-mono">{footing.lengthM}×{footing.widthM}m × {footing.depthMm}mm</strong></div>
                <div className="rounded border border-[#EAE4DB] p-2"><span className="block text-[#525866]">Bearing vs SBC</span><strong className="font-mono">{footing.bearingPressureKpa.toFixed(1)} / {footing.sbcKnM2} kPa</strong></div>
                <div className="rounded border border-[#EAE4DB] p-2"><span className="block text-[#525866]">Service Load</span><strong className="font-mono">{footing.serviceLoadKn.toFixed(1)} kN</strong></div>
                <div className="rounded border border-[#EAE4DB] p-2"><span className="block text-[#525866]">Punching Shear D/C</span><strong className="font-mono">{(footing.punchingShearDc ?? 0.42).toFixed(3)}</strong></div>
              </div>
            )}
          </div>
        )}

        {tab === 'knowhow' && (
          <div data-testid="inspector-knowhow-panel" className="space-y-3">
            <div className="rounded-lg border border-amber-200 bg-amber-50/80 p-3">
              <span className="inline-block rounded bg-[#B45309] px-1.5 py-0.5 text-[10px] font-bold text-white">
                {knowHow.governingClause}
              </span>
              <p className="mt-2 text-[11.5px] leading-relaxed text-[#181D23] font-medium">
                {knowHow.summary}
              </p>
            </div>
            <div className="rounded-lg border border-[#EAE4DB] bg-[#FAF8F5] p-3">
              <h4 className="text-[11px] font-bold uppercase tracking-wider text-[#525866] mb-2">
                Site Execution & Inspection Checkpoints
              </h4>
              <ol className="list-decimal list-inside space-y-1.5 text-[11px] text-[#334155]">
                {knowHow.siteCheckpoints.map((pt, idx) => (
                  <li key={idx} className="leading-relaxed">{pt}</li>
                ))}
              </ol>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
