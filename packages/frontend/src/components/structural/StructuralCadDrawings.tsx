import { useEffect, useState } from 'react';

export interface ColumnBarPointUi {
  readonly xMm: number;
  readonly yMm: number;
  readonly ring: 'OUTER' | 'INNER';
  readonly restrained: boolean;
}

export interface ColumnLinkUi {
  readonly kind: 'OUTER_HOOP' | 'INNER_RECT' | 'DIAMOND' | 'CROSSTIE_X' | 'CROSSTIE_Y';
  readonly pointsMm: readonly (readonly [number, number])[];
  readonly hookAngleDeg: 135;
}

export interface ColumnDetailingUi {
  readonly tier: 'CONFINED_MULTILINK' | 'DOUBLE_LAYER_CORE' | 'SRC_STEEL_CORE';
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
  readonly hookTailMm?: number;
  readonly ashRequiredMm2: number;
  readonly ashProvidedMm2: number;
  readonly barsXY: readonly ColumnBarPointUi[];
  readonly links: readonly ColumnLinkUi[];
  readonly doubleLayerCage: boolean;
  readonly columnGroupId?: 'CG1' | 'CG2' | 'CG3';
  readonly flushFace?: 'N' | 'S' | 'E' | 'W' | 'CENTER';
  readonly stepFromBelowMm?: number;
  readonly offsetTerminationMode?: string;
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

export interface PostTensionedBeamUi {
  readonly enabled: boolean;
  readonly strandDiaMm: 12.7 | 15.2;
  readonly fpuMpa: number;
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

export interface BeamDetailingUi {
  readonly framingMode: 'CONVENTIONAL_RCC' | 'POST_TENSIONED_IS1343';
  readonly topContinuousCount: number;
  readonly topContinuousDiaMm: number;
  readonly topContinuousLabel: string;
  readonly topExtraSupportCount: number;
  readonly topExtraSupportDiaMm: number;
  readonly topExtraSupportLabel: string;
  readonly topExtraCutoffRatio: number;
  readonly bottomContinuousCount: number;
  readonly bottomContinuousDiaMm: number;
  readonly bottomContinuousLabel: string;
  readonly bottomMidspanExtraCount: number;
  readonly bottomMidspanExtraDiaMm: number;
  readonly bottomMidspanExtraLabel: string;
  readonly bottomCutoffRatio: number;
  readonly stirrupDiaMm: number;
  readonly firstStirrupOffsetMm?: number;
  readonly stirrupSupportSpacingMm: number;
  readonly stirrupMidspanSpacingMm: number;
  readonly stirrupSupportZoneMm: number;
  readonly stirrupSupportLabel: string;
  readonly stirrupMidspanLabel: string;
  readonly stirrupSupportCounts?: { readonly left: number; readonly mid: number; readonly right: number };
  readonly mixedSteel?: {
    readonly primaryLabel: string;
    readonly secondaryLabel?: string;
    readonly layer1Label: string;
    readonly layer2Label?: string;
    readonly spacerBarDiaMm?: number;
  };
  readonly torsionCheck?: {
    readonly cl41Applied: boolean;
    readonly tuKnM?: number;
    readonly status?: string;
  };
  readonly beamRoleTag?: string;
  readonly sideFaceRequired: boolean;
  readonly sideFaceSteelLabel: string;
  readonly sideFaceBarDiaMm: number;
  readonly sideFaceBarsPerFace: number;
  readonly isCantilever: boolean;
  readonly isStairZBeam: boolean;
  readonly ptSpec?: PostTensionedBeamUi;
}

export interface SlabDetailingUi {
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
  readonly crankAngleDeg: number;
  readonly discontCrankRatio: number;
  readonly contCrankStartRatio: number;
  readonly contTopExtendRatio: number;
  readonly edgeAnchorHookMm: number;
  readonly sectionXXLabel: string;
  readonly sectionYYLabel: string;
  readonly torsionZoneMm: number;
  readonly discontinuousEdgesAtCorner: number;
  readonly torsionMeshLabel: string;
  readonly cantileverBackAnchorRatio: number;
  readonly chairSpacingMm: number;
  readonly chairDiaMm?: number;
  readonly chairHeightMm?: number;
  readonly table26CaseId?: number;
  readonly panelRole?: string;
}

export function ColumnSiteCadSvg({
  widthMm,
  depthMm,
  coverMm,
  columnDetailing,
}: {
  widthMm: number;
  depthMm: number;
  coverMm: number;
  columnDetailing?: ColumnDetailingUi;
}) {
  const defaultTier = columnDetailing?.tier ?? 'CONFINED_MULTILINK';
  const [tierView, setTierView] = useState<'CONFINED_MULTILINK' | 'DOUBLE_LAYER_CORE' | 'SRC_STEEL_CORE'>(defaultTier);
  const [cadView, setCadView] = useState<'section' | 'elevation'>('section');

  useEffect(() => {
    setTierView(columnDetailing?.tier ?? 'CONFINED_MULTILINK');
  }, [columnDetailing?.tier, widthMm, depthMm]);

  const w = Math.max(250, widthMm);
  const d = Math.max(250, depthMm);
  const vbW = 320;
  const vbH = 224;
  const scale = Math.min(138 / w, 132 / d);
  const drawW = w * scale;
  const drawH = d * scale;
  const cx = vbW / 2;
  const cy = 104;
  const x0 = cx - drawW / 2;
  const y0 = cy - drawH / 2;
  const px = (xMm: number) => cx + xMm * scale;
  const py = (yMm: number) => cy + yMm * scale;

  // Build bars & links matching selected efficiency tier preview
  const outerBars = (columnDetailing?.barsXY ?? [
    { xMm: -w / 2 + coverMm + 16, yMm: -d / 2 + coverMm + 16, ring: 'OUTER' as const, restrained: true },
    { xMm: 0, yMm: -d / 2 + coverMm + 16, ring: 'OUTER' as const, restrained: true },
    { xMm: w / 2 - coverMm - 16, yMm: -d / 2 + coverMm + 16, ring: 'OUTER' as const, restrained: true },
    { xMm: w / 2 - coverMm - 16, yMm: 0, ring: 'OUTER' as const, restrained: true },
    { xMm: w / 2 - coverMm - 16, yMm: d / 2 - coverMm - 16, ring: 'OUTER' as const, restrained: true },
    { xMm: 0, yMm: d / 2 - coverMm - 16, ring: 'OUTER' as const, restrained: true },
    { xMm: -w / 2 + coverMm + 16, yMm: d / 2 - coverMm - 16, ring: 'OUTER' as const, restrained: true },
    { xMm: -w / 2 + coverMm + 16, yMm: 0, ring: 'OUTER' as const, restrained: true },
  ]);

  const innerPreviewBars: ColumnBarPointUi[] =
    tierView === 'DOUBLE_LAYER_CORE'
      ? (outerBars.some(b => b.ring === 'INNER')
          ? outerBars.filter(b => b.ring === 'INNER')
          : [
              { xMm: -(w / 2 - coverMm - 58), yMm: -(d / 2 - coverMm - 58), ring: 'INNER', restrained: true },
              { xMm: w / 2 - coverMm - 58, yMm: -(d / 2 - coverMm - 58), ring: 'INNER', restrained: true },
              { xMm: w / 2 - coverMm - 58, yMm: d / 2 - coverMm - 58, ring: 'INNER', restrained: true },
              { xMm: -(w / 2 - coverMm - 58), yMm: d / 2 - coverMm - 58, ring: 'INNER', restrained: true },
            ])
      : [];

  const eqSrcW = columnDetailing?.srcCore?.equivalentRccWidthMm ?? Math.round((w * 1.24) / 25) * 25;
  const eqSrcD = columnDetailing?.srcCore?.equivalentRccDepthMm ?? Math.round((d * 1.28) / 25) * 25;
  const srcRedPct = columnDetailing?.srcCore?.areaReductionPct ?? Math.max(24, Math.round((1 - (w * d) / (eqSrcW * eqSrcD)) * 100));

  const links = columnDetailing?.links ?? [
    {
      kind: 'OUTER_HOOP' as const,
      pointsMm: [
        [-w / 2 + coverMm, -d / 2 + coverMm],
        [w / 2 - coverMm, -d / 2 + coverMm],
        [w / 2 - coverMm, d / 2 - coverMm],
        [-w / 2 + coverMm, d / 2 - coverMm],
      ],
      hookAngleDeg: 135 as const,
    },
  ];

  const loMm = columnDetailing?.confiningZoneLoMm ?? Math.max(450, w, d);
  const loSp = columnDetailing?.hoopSpacingLoMm ?? 100;
  const midSp = columnDetailing?.hoopSpacingMidMm ?? 150;
  const lapC = columnDetailing?.lapCompressionMm ?? 46 * 16;

  return (
    <div data-testid="column-site-cad-panel" className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="inline-flex rounded-md border border-[#DDD6CC] bg-[#F7F5F0] p-0.5 text-[10px] font-semibold">
          {([
            ['CONFINED_MULTILINK', 'Multi-Link RC'],
            ['DOUBLE_LAYER_CORE', 'Double-Layer Core'],
            ['SRC_STEEL_CORE', 'SRC Steel Core'],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              data-testid={`column-tier-${id}`}
              onClick={() => setTierView(id)}
              className={`rounded px-2 py-0.5 transition ${tierView === id ? 'bg-[#181D23] text-amber-300' : 'text-[#525866] hover:text-[#181D23]'}`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="inline-flex rounded-md border border-[#DDD6CC] bg-white p-0.5 text-[10px] font-semibold">
          <button
            type="button"
            data-testid="column-cad-section-btn"
            onClick={() => setCadView('section')}
            className={`rounded px-2 py-0.5 ${cadView === 'section' ? 'bg-[#B45309] text-white' : 'text-[#525866]'}`}
          >
            Section
          </button>
          <button
            type="button"
            data-testid="column-cad-elevation-btn"
            onClick={() => setCadView('elevation')}
            className={`rounded px-2 py-0.5 ${cadView === 'elevation' ? 'bg-[#B45309] text-white' : 'text-[#525866]'}`}
          >
            Elevation (lo & Lap)
          </button>
        </div>
      </div>

      {tierView === 'SRC_STEEL_CORE' && (
        <div data-testid="column-src-reduction-pill" className="rounded-md border border-violet-300 bg-violet-50 px-2.5 py-1 text-[10px] font-semibold text-violet-900">
          SRC Composite Efficiency: <strong>-{srcRedPct}% Concrete Footprint</strong> ({eqSrcW}×{eqSrcD}mm RCC eq. → {w}×{d}mm + Rolled Steel I-Core)
        </div>
      )}

      {cadView === 'section' ? (
        <svg data-testid="inspector-cross-section-svg" viewBox={`0 0 ${vbW} ${vbH}`} className="w-full h-52 rounded-lg border border-[#DDD6CC] bg-[#FAF8F5]">
          <rect x={x0} y={y0} width={drawW} height={drawH} rx={3} fill="#E2E8F0" stroke="#1E293B" strokeWidth={1.8} />

          {/* Links, inner closed hoops, diamond links & 135-deg cross-ties */}
          {links.map((lk, idx) => {
            const color = lk.kind === 'OUTER_HOOP' ? '#059669' : lk.kind === 'DIAMOND' ? '#0891B2' : lk.kind === 'INNER_RECT' ? '#D97706' : '#10B981';
            if (lk.kind === 'CROSSTIE_X' || lk.kind === 'CROSSTIE_Y') {
              const p0 = lk.pointsMm[0]!;
              const p1 = lk.pointsMm[1]!;
              return (
                <g key={`lk-${idx}`}>
                  <line x1={px(p0[0])} y1={py(p0[1])} x2={px(p1[0])} y2={py(p1[1])} stroke={color} strokeWidth={1.5} strokeDasharray="4 2" />
                  <circle cx={px(p0[0])} cy={py(p0[1])} r={1.8} fill={color} />
                  <circle cx={px(p1[0])} cy={py(p1[1])} r={1.8} fill={color} />
                </g>
              );
            }
            const ptsStr = lk.pointsMm.map(pt => `${px(pt[0]).toFixed(1)},${py(pt[1]).toFixed(1)}`).join(' ');
            return <polygon key={`lk-${idx}`} points={ptsStr} fill="none" stroke={color} strokeWidth={lk.kind === 'OUTER_HOOP' ? 2 : 1.5} />;
          })}

          {/* 135-deg seismic hook ticks at top-left tie corner + flush face marker */}
          <line x1={x0 + coverMm * scale + 2} y1={y0 + coverMm * scale + 2} x2={x0 + coverMm * scale + 12} y2={y0 + coverMm * scale + 12} stroke="#059669" strokeWidth={2} />
          <text x={x0 + coverMm * scale + 14} y={y0 + coverMm * scale + 15} fontSize={7} fontWeight={700} fill="#047857">
            135° ({columnDetailing?.hookTailMm ?? Math.max(10 * (columnDetailing?.tieDiaMm ?? 8), 75)}mm)
          </text>
          {columnDetailing?.flushFace && columnDetailing.flushFace !== 'CENTER' && (
            <text x={x0 - 6} y={cy} textAnchor="end" fontSize={7.5} fontWeight={700} fill="#B45309">
              FLUSH {columnDetailing.flushFace}
            </text>
          )}
          {columnDetailing?.columnGroupId && (
            <rect x={8} y={8} width={34} height={15} rx={3} fill="#181D23" />
          )}
          {columnDetailing?.columnGroupId && (
            <text x={25} y={18.5} textAnchor="middle" fontSize={8.5} fontWeight={700} fill="#FCD34D">
              {columnDetailing.columnGroupId}
            </text>
          )}

          {/* Embedded Steel I-Section for SRC Steel Core tier */}
          {tierView === 'SRC_STEEL_CORE' && (() => {
            const sw = (columnDetailing?.srcCore?.coreWidthMm ?? w * 0.48) * scale;
            const sd = (columnDetailing?.srcCore?.coreDepthMm ?? d * 0.56) * scale;
            const tf = Math.max(4, (columnDetailing?.srcCore?.flangeMm ?? 18) * scale);
            const tw = Math.max(3.5, (columnDetailing?.srcCore?.webMm ?? 12) * scale);
            return (
              <g>
                <rect x={cx - sw / 2} y={cy - sd / 2} width={sw} height={tf} fill="#7C3AED" stroke="#4C1D95" strokeWidth={0.8} />
                <rect x={cx - tw / 2} y={cy - sd / 2 + tf} width={tw} height={sd - 2 * tf} fill="#7C3AED" stroke="#4C1D95" strokeWidth={0.8} />
                <rect x={cx - sw / 2} y={cy + sd / 2 - tf} width={sw} height={tf} fill="#7C3AED" stroke="#4C1D95" strokeWidth={0.8} />
              </g>
            );
          })()}

          {/* Inner Core ring & ties for Double-Layer Core */}
          {tierView === 'DOUBLE_LAYER_CORE' && innerPreviewBars.length > 0 && (
            <>
              <rect
                x={px(Math.min(...innerPreviewBars.map(b => b.xMm))) - 2}
                y={py(Math.min(...innerPreviewBars.map(b => b.yMm))) - 2}
                width={Math.max(24, (Math.max(...innerPreviewBars.map(b => b.xMm)) - Math.min(...innerPreviewBars.map(b => b.xMm))) * scale + 4)}
                height={Math.max(24, (Math.max(...innerPreviewBars.map(b => b.yMm)) - Math.min(...innerPreviewBars.map(b => b.yMm))) * scale + 4)}
                fill="none"
                stroke="#0284C7"
                strokeWidth={1.6}
                strokeDasharray="3 2"
              />
              {innerPreviewBars.map((b, i) => (
                <circle key={`in-${i}`} cx={px(b.xMm)} cy={py(b.yMm)} r={3.6} fill="#0284C7" stroke="#E0F2FE" strokeWidth={1.2} />
              ))}
            </>
          )}

          {/* Outer Longitudinal Bars */}
          {outerBars.filter(b => b.ring === 'OUTER').map((b, i) => (
            <circle key={`ob-${i}`} cx={px(b.xMm)} cy={py(b.yMm)} r={3.9} fill="#0F172A" stroke="#38BDF8" strokeWidth={1.4} />
          ))}

          {/* Dimensions & Site Annotations */}
          <line x1={x0} y1={y0 + drawH + 14} x2={x0 + drawW} y2={y0 + drawH + 14} stroke="#475569" strokeWidth={1} />
          <text x={cx} y={y0 + drawH + 26} textAnchor="middle" fontSize={9.5} fontWeight={700} fill="#1E293B">
            b = {w} mm × D = {d} mm · Cover {coverMm} mm
          </text>
          <text x={cx} y={18} textAnchor="middle" fontSize={9.5} fontWeight={700} fill="#0F172A">
            {tierView === 'SRC_STEEL_CORE'
              ? (columnDetailing?.srcCore?.profileLabel ?? `SRC Steel Core inside ${w}×${d}mm`)
              : `${columnDetailing?.totalBarCount ?? outerBars.length}-T${columnDetailing?.barDiaMm ?? 16} · ${columnDetailing?.internalTieCount ?? 2} Internal Links/Cross-Ties (135°)`}
          </text>
          <text x={cx} y={vbH - 8} textAnchor="middle" fontSize={8.5} fill="#047857" fontWeight={600}>
            IS 13920: Hoops T{columnDetailing?.tieDiaMm ?? 8} @ {loSp}mm in lo={loMm}mm · {midSp}mm mid · {columnDetailing?.is13920ConfinementPass !== false ? 'Ash PASS' : 'Check Ash'}
          </text>
        </svg>
      ) : (
        <svg data-testid="inspector-cross-section-svg" viewBox={`0 0 ${vbW} ${vbH}`} className="w-full h-52 rounded-lg border border-[#DDD6CC] bg-[#FAF8F5]">
          {/* Floor Slab top & Stepped Pedestal Footing + 125mm PCC base */}
          <rect x={40} y={24} width={240} height={16} fill="#CBD5E1" stroke="#334155" strokeWidth={1.2} />
          <rect x={22} y={204} width={276} height={10} fill="#94A3B8" stroke="#475569" strokeWidth={1} />
          <polygon points="32,204 288,204 288,188 214,174 106,174 32,188" fill="#CBD5E1" stroke="#334155" strokeWidth={1.2} />
          {/* Column Shaft (with optional <=100mm 1:6 upper taper crank) */}
          <rect x={122} y={40} width={76} height={134} fill="#E2E8F0" stroke="#1E293B" strokeWidth={1.6} />
          {/* Longitudinal bars & staggered mid-height lap splice */}
          <line x1={134} y1={22} x2={134} y2={198} stroke="#0284C7" strokeWidth={2.5} />
          <line x1={186} y1={22} x2={186} y2={198} stroke="#0284C7" strokeWidth={2.5} />
          <line x1={139} y1={84} x2={139} y2={126} stroke="#DC2626" strokeWidth={2.2} />
          <line x1={181} y1={102} x2={181} y2={144} stroke="#DC2626" strokeWidth={2.2} />
          {/* Starter dowel 150mm L-foot + 46d lap */}
          <polyline points="134,174 134,198 106,198" fill="none" stroke="#D97706" strokeWidth={2.4} />
          <polyline points="186,174 186,198 214,198" fill="none" stroke="#D97706" strokeWidth={2.4} />
          {/* Closely spaced hoops in upper/lower lo zones */}
          {[46, 54, 62, 70, 78, 146, 154, 162, 170, 178].map(y => (
            <line key={`lo-${y}`} x1={128} y1={y} x2={192} y2={y} stroke="#059669" strokeWidth={1.5} />
          ))}
          {[94, 112, 130].map(y => (
            <line key={`md-${y}`} x1={128} y1={y} x2={192} y2={y} stroke="#10B981" strokeWidth={1.2} strokeDasharray="3 1" />
          ))}
          <text x={204} y={56} fontSize={8.2} fontWeight={700} fill="#047857">Upper lo={loMm}mm (@ {loSp} c/c)</text>
          <text x={204} y={70} fontSize={7.6} fill="#B45309" fontWeight={700}>
            {columnDetailing?.stepFromBelowMm ? `Step -${columnDetailing.stepFromBelowMm}mm (1:6 crank)` : 'Plumb Flush Face · 1:6 Max'}
          </text>
          <text x={204} y={114} fontSize={8.2} fontWeight={700} fill="#B91C1C">Staggered ≤50% Lap ({lapC}mm)</text>
          <text x={204} y={158} fontSize={8.2} fontWeight={700} fill="#047857">Lower lo={loMm}mm (@ {loSp} c/c)</text>
          <text x={98} y={196} textAnchor="end" fontSize={7.8} fill="#B45309" fontWeight={700}>L=150mm Edge Hook</text>
          <text x={294} y={200} textAnchor="end" fontSize={7.4} fill="#334155" fontWeight={700}>125mm PCC</text>
        </svg>
      )}
    </div>
  );
}

export function BeamSiteCadSvg({
  widthMm,
  depthMm,
  coverMm,
  spanM,
  beamDetailing,
}: {
  widthMm: number;
  depthMm: number;
  coverMm: number;
  spanM: number;
  beamDetailing?: BeamDetailingUi;
}) {
  const [beamView, setBeamView] = useState<'support' | 'midspan' | 'elevation'>('elevation');
  const vbW = 340;
  const vbH = 216;
  const pt = beamDetailing?.ptSpec;
  const b = Math.max(200, widthMm);
  const D = Math.max(250, depthMm);

  const renderSection = (mode: 'support' | 'midspan') => {
    const scale = Math.min(138 / b, 134 / D);
    const drawW = b * scale;
    const drawH = D * scale;
    const cx = vbW / 2;
    const cy = 104;
    const x0 = cx - drawW / 2;
    const y0 = cy - drawH / 2;
    const covPx = Math.max(9, Math.min(16, coverMm * scale));
    const nTop = mode === 'support'
      ? (beamDetailing?.topContinuousCount ?? 2) + (beamDetailing?.topExtraSupportCount ?? 1)
      : (beamDetailing?.topContinuousCount ?? 2);
    const nBot = mode === 'midspan'
      ? (beamDetailing?.bottomContinuousCount ?? 2) + (beamDetailing?.bottomMidspanExtraCount ?? 1)
      : (beamDetailing?.bottomContinuousCount ?? 2);
    const topXs = Array.from({ length: nTop }, (_, i) => x0 + covPx + 4 + (i * Math.max(1, drawW - 2 * (covPx + 4))) / Math.max(1, nTop - 1));
    const botXs = Array.from({ length: nBot }, (_, i) => x0 + covPx + 4 + (i * Math.max(1, drawW - 2 * (covPx + 4))) / Math.max(1, nBot - 1));

    const ptY = pt?.enabled
      ? (mode === 'support' ? cy - pt.eSupMm * scale : cy + pt.eMidMm * scale)
      : null;

    return (
      <svg data-testid="inspector-cross-section-svg" viewBox={`0 0 ${vbW} ${vbH}`} className="w-full h-52 rounded-lg border border-[#DDD6CC] bg-[#FAF8F5]">
        <rect x={x0} y={y0} width={drawW} height={drawH} rx={3} fill="#E2E8F0" stroke="#1E293B" strokeWidth={1.8} />
        <rect x={x0 + covPx} y={y0 + covPx} width={drawW - 2 * covPx} height={drawH - 2 * covPx} rx={3} fill="none" stroke="#059669" strokeWidth={2} />
        <line x1={x0 + covPx + 2} y1={y0 + covPx + 2} x2={x0 + covPx + 10} y2={y0 + covPx + 10} stroke="#059669" strokeWidth={2} />

        {/* Top steel (#FF4D4F continuous, #F59E0B support extra) */}
        {topXs.map((bx, i) => {
          const isExtra = mode === 'support' && i > 0 && i < nTop - 1;
          return <circle key={`bt-${i}`} cx={bx} cy={y0 + covPx + 4} r={3.6} fill={isExtra ? '#D97706' : '#DC2626'} stroke="#FFFFFF" strokeWidth={1.1} />;
        })}

        {/* Bottom steel (#0284C7 continuous + Layer 2 w/ 25mm spacer) */}
        {botXs.slice(0, 4).map((bx, i) => (
          <circle key={`bb-${i}`} cx={bx} cy={y0 + drawH - covPx - 4} r={3.8} fill="#0284C7" stroke="#E0F2FE" strokeWidth={1.1} />
        ))}
        {(beamDetailing?.mixedSteel?.layer2Label || nBot > 4) && (
          <>
            <line x1={x0 + covPx + 5} y1={y0 + drawH - covPx - 11} x2={x0 + drawW - covPx - 5} y2={y0 + drawH - covPx - 11} stroke="#64748B" strokeWidth={1.4} strokeDasharray="3 1" />
            {botXs.slice(0, Math.max(2, nBot - 3)).map((bx, i) => (
              <circle key={`bb2-${i}`} cx={bx} cy={y0 + drawH - covPx - 17} r={3.1} fill="#38BDF8" stroke="#0F172A" strokeWidth={1} />
            ))}
          </>
        )}

        {/* Side-face web steel IS 456 Cl. 26.5.1.3 (D >= 600mm) */}
        {(beamDetailing?.sideFaceRequired || D >= 600) && (
          <>
            <circle cx={x0 + covPx + 3} cy={cy - 8} r={2.8} fill="#10B981" stroke="#064E3B" strokeWidth={1} />
            <circle cx={x0 + drawW - covPx - 3} cy={cy - 8} r={2.8} fill="#10B981" stroke="#064E3B" strokeWidth={1} />
            {D >= 800 && (
              <>
                <circle cx={x0 + covPx + 3} cy={cy + 8} r={2.8} fill="#10B981" stroke="#064E3B" strokeWidth={1} />
                <circle cx={x0 + drawW - covPx - 3} cy={cy + 8} r={2.8} fill="#10B981" stroke="#064E3B" strokeWidth={1} />
              </>
            )}
          </>
        )}

        {/* Parabolic PT Duct + Strands (#C084FC) */}
        {ptY !== null && pt && (
          <g>
            <rect x={cx - 16} y={ptY - 5} width={32} height={10} rx={4} fill="#F3E8FF" stroke="#9333EA" strokeWidth={1.6} />
            <circle cx={cx - 7} cy={ptY} r={2.2} fill="#7E22CE" />
            <circle cx={cx} cy={ptY} r={2.2} fill="#7E22CE" />
            <circle cx={cx + 7} cy={ptY} r={2.2} fill="#7E22CE" />
          </g>
        )}

        <text x={cx} y={18} textAnchor="middle" fontSize={9.2} fontWeight={700} fill="#0F172A">
          {mode === 'support' ? 'SUPPORT SEC (0–0.30L)' : 'MIDSPAN SEC (0.15L–0.85L)'} · {b}×{D}mm {beamDetailing?.torsionCheck?.cl41Applied ? '· Cl.41 Torsion' : ''}
        </text>
        <text x={cx} y={y0 + drawH + 17} textAnchor="middle" fontSize={8.4} fill="#334155" fontWeight={600}>
          Top: {beamDetailing?.topContinuousLabel ?? '2-T16'} {mode === 'support' ? `+ ${beamDetailing?.topExtraSupportLabel ?? '1-T16 Extra'}` : ''} · Bot: {beamDetailing?.mixedSteel?.layer1Label ?? beamDetailing?.bottomContinuousLabel ?? '2-T16'}{beamDetailing?.mixedSteel?.layer2Label ? ` + L2 ${beamDetailing.mixedSteel.layer2Label} (25mm spacer)` : ''}
        </text>
        <text x={cx} y={vbH - 8} textAnchor="middle" fontSize={8.1} fill={pt?.enabled ? '#7E22CE' : '#047857'} fontWeight={600}>
          {pt?.enabled
            ? `PT Duct ${pt.strandCount}-Ø${pt.strandDiaMm}mm @ e=${mode === 'support' ? `+${pt.eSupMm}` : `-${pt.eMidMm}`}mm · 1st @50mm`
            : beamDetailing?.sideFaceRequired || D >= 600
              ? `IS 456 Web Side-Face: ${beamDetailing?.sideFaceSteelLabel} · 1st @50mm`
              : `1st Stirrup @${beamDetailing?.firstStirrupOffsetMm ?? 50}mm · ${mode === 'support' ? beamDetailing?.stirrupSupportLabel : beamDetailing?.stirrupMidspanLabel}`}
        </text>
      </svg>
    );
  };

  return (
    <div data-testid="beam-site-cad-panel" className="space-y-2">
      <div className="flex items-center justify-between gap-1.5">
        <div className="inline-flex rounded-md border border-[#DDD6CC] bg-[#F7F5F0] p-0.5 text-[10px] font-semibold">
          {([
            ['elevation', 'Longitudinal Profile'],
            ['support', 'Support Sec'],
            ['midspan', 'Midspan Sec'],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              data-testid={`beam-cad-${id}-btn`}
              onClick={() => setBeamView(id)}
              className={`rounded px-2 py-0.5 transition ${beamView === id ? 'bg-[#181D23] text-amber-300' : 'text-[#525866]'}`}
            >
              {label}
            </button>
          ))}
        </div>
        {pt?.enabled && (
          <span className="rounded bg-purple-100 px-1.5 py-0.5 text-[9.5px] font-bold text-purple-900">
            IS 1343 PT (-{pt.concreteSavedPct}% Conc)
          </span>
        )}
      </div>

      {beamView !== 'elevation' ? (
        renderSection(beamView)
      ) : (
        <svg data-testid="inspector-cross-section-svg" viewBox={`0 0 ${vbW} ${vbH}`} className="w-full h-52 rounded-lg border border-[#DDD6CC] bg-[#FAF8F5]">
          {/* Left & Right Column Supports */}
          <rect x={18} y={24} width={28} height={164} fill="#CBD5E1" stroke="#334155" strokeWidth={1.2} />
          <rect x={294} y={24} width={28} height={164} fill="#CBD5E1" stroke="#334155" strokeWidth={1.2} />
          {/* Beam Elevation Body */}
          <rect x={46} y={56} width={248} height={74} fill="#E2E8F0" stroke="#1E293B" strokeWidth={1.6} />

          {/* 2d Confining zones shaded subtle emerald */}
          <rect x={46} y={56} width={54} height={74} fill="#10B981" fillOpacity={0.12} />
          <rect x={240} y={56} width={54} height={74} fill="#10B981" fillOpacity={0.12} />

          {/* Stirrup zoning verticals */}
          {[52, 60, 68, 76, 84, 92, 100, 124, 152, 188, 216, 240, 248, 256, 264, 272, 280, 288].map((sx, idx) => (
            <line key={`st-${idx}`} x1={sx} y1={60} x2={sx} y2={126} stroke="#059669" strokeWidth={sx <= 100 || sx >= 240 ? 1.5 : 1} />
          ))}

          {/* Top continuous (#DC2626) + Top extra 0.30L (#D97706) + 90-deg column hooks */}
          <polyline points="26,90 26,64 314,64 314,90" fill="none" stroke="#DC2626" strokeWidth={2.3} />
          <line x1={26} y1={72} x2={120} y2={72} stroke="#D97706" strokeWidth={2.4} />
          <line x1={220} y1={72} x2={314} y2={72} stroke="#D97706" strokeWidth={2.4} />

          {/* Bottom continuous (#0284C7) + Midspan cutoff 0.15L */}
          <polyline points="26,98 26,122 314,122 314,98" fill="none" stroke="#0284C7" strokeWidth={2.3} />
          <line x1={82} y1={115} x2={258} y2={115} stroke="#38BDF8" strokeWidth={2} strokeDasharray="5 2" />

          {/* Side-face web steel */}
          {beamDetailing?.sideFaceRequired && (
            <line x1={46} y1={93} x2={294} y2={93} stroke="#10B981" strokeWidth={1.6} strokeDasharray="6 2" />
          )}

          {/* Parabolic Draped PT Tendon (#9333EA) */}
          {pt?.enabled && (
            <path
              d="M 24 68 Q 170 144 316 68"
              fill="none"
              stroke="#9333EA"
              strokeWidth={3}
            />
          )}

          {/* Cutoff & Zoning Callouts */}
          <text x={170} y={20} textAnchor="middle" fontSize={9.5} fontWeight={700} fill="#0F172A">
            {b}×{D}mm Span L = {spanM} m · Top Extra 0.30L ({Math.round(spanM * 300)}mm)
          </text>
          <text x={82} y={48} textAnchor="middle" fontSize={8} fontWeight={700} fill="#B45309">0.30L Cutoff</text>
          <text x={258} y={48} textAnchor="middle" fontSize={8} fontWeight={700} fill="#B45309">0.30L Cutoff</text>
          <text x={73} y={145} textAnchor="middle" fontSize={7.8} fontWeight={700} fill="#047857">
            1st @50 · {beamDetailing?.stirrupSupportCounts ? `${beamDetailing.stirrupSupportCounts.left}L` : '2d'} @{beamDetailing?.stirrupSupportSpacingMm ?? 100}
          </text>
          <text x={170} y={145} textAnchor="middle" fontSize={7.8} fontWeight={700} fill="#0F172A">
            Mid{beamDetailing?.stirrupSupportCounts ? ` (${beamDetailing.stirrupSupportCounts.mid})` : ''} @{beamDetailing?.stirrupMidspanSpacingMm ?? 150}
          </text>
          <text x={267} y={145} textAnchor="middle" fontSize={7.8} fontWeight={700} fill="#047857">
            {beamDetailing?.stirrupSupportCounts ? `${beamDetailing.stirrupSupportCounts.right}R` : '2d'} @{beamDetailing?.stirrupSupportSpacingMm ?? 100}
          </text>
          {beamDetailing?.isCantilever && (
            <text x={274} y={33} textAnchor="middle" fontSize={7.5} fontWeight={700} fill="#DC2626">
              Cantilever ≥1.5Lc + 90° Tip Hook
            </text>
          )}
          <text x={170} y={vbH - 22} textAnchor="middle" fontSize={8.3} fontWeight={600} fill={pt?.enabled ? '#7E22CE' : '#1E293B'}>
            {pt?.enabled
              ? `PT Parabolic Tendon: ${pt.strandCount}-Ø${pt.strandDiaMm}mm · Pi=${pt.jackingForceKn}kN · Bal ${pt.balancedLoadPct}% DL · ${pt.stressesPass ? 'IS 1343 PASS' : 'CHECK STRESS'}`
              : beamDetailing?.sideFaceRequired
                ? `Cl. 26.5.1.3 Side-Face: ${beamDetailing.sideFaceSteelLabel} · ${beamDetailing.torsionCheck?.cl41Applied ? 'Cl.41 Torsion Checked' : 'Zero Torsion'}`
                : `Top: ${beamDetailing?.topContinuousLabel ?? '2-T16'} + ${beamDetailing?.topExtraSupportLabel ?? 'Extra @ Support'}`}
          </text>
          <text x={170} y={vbH - 8} textAnchor="middle" fontSize={7.8} fill="#475569">
            Bot: {beamDetailing?.mixedSteel?.primaryLabel ?? beamDetailing?.bottomContinuousLabel ?? '2-T16'} (0.15L) · 90° Core Hook ≥60d
          </text>
        </svg>
      )}
    </div>
  );
}

export function SlabDualSectionCadSvg({
  thicknessMm,
  coverMm,
  slabDetailing,
}: {
  thicknessMm: number;
  coverMm: number;
  slabDetailing?: SlabDetailingUi;
}) {
  const vbW = 340;
  const vbH = 266;
  const lxM = ((slabDetailing?.lxMm ?? 4200) / 1000).toFixed(2);
  const lyM = ((slabDetailing?.lyMm ?? 5400) / 1000).toFixed(2);
  const isTwoWay = (slabDetailing?.classification ?? 'TWO_WAY') === 'TWO_WAY';
  const mainX = `T${slabDetailing?.mainDiaXMm ?? 8}@${slabDetailing?.spacingXMm ?? 150}`;
  const distY = `T${slabDetailing?.distDiaYMm ?? 8}@${slabDetailing?.spacingYMm ?? 175}`;
  const torsionMm = slabDetailing?.torsionZoneMm ?? 840;

  const chairSpec = `T${slabDetailing?.chairDiaMm ?? 10} @ ${slabDetailing?.chairSpacingMm ?? 1000} c/c (H=${slabDetailing?.chairHeightMm ?? Math.max(70, thicknessMm - 2 * coverMm - 20)}mm)`;
  const table26Badge = `IS 456 Table 26 Case #${slabDetailing?.table26CaseId ?? (isTwoWay ? 4 : 1)}`;

  return (
    <svg data-testid="inspector-cross-section-svg" viewBox={`0 0 ${vbW} ${vbH}`} className="w-full h-64 rounded-lg border border-[#DDD6CC] bg-[#FAF8F5]">
      {/* SECTION X-X (Short Span Lx) */}
      <text x={12} y={15} fontSize={8.8} fontWeight={700} fill="#0F172A">
        SECTION X–X (Lx={lxM}m · dx={slabDetailing?.effectiveDepthXMm ?? thicknessMm - 25}mm · {table26Badge})
      </text>
      <rect x={16} y={24} width={20} height={54} fill="#CBD5E1" stroke="#334155" strokeWidth={1.2} />
      <rect x={304} y={24} width={20} height={54} fill="#CBD5E1" stroke="#334155" strokeWidth={1.2} />
      <rect x={36} y={24} width={268} height={38} fill="#E2E8F0" stroke="#1E293B" strokeWidth={1.4} />
      {/* 45-degree alternate cranked bar profile: support hook -> 0.25L top -> 45 deg drop -> bottom -> 45 deg rise -> support */}
      <polyline points="22,52 22,30 82,30 100,56 240,56 258,30 318,30 318,52" fill="none" stroke="#0284C7" strokeWidth={2.2} />
      {/* Continuous bottom bar */}
      <line x1={26} y1={59} x2={314} y2={59} stroke="#0891B2" strokeWidth={1.8} strokeDasharray="4 2" />
      {/* Chairs at 1000 c/c */}
      <polyline points="62,56 64,31 70,31 72,56" fill="none" stroke="#64748B" strokeWidth={1.2} />
      <polyline points="268,56 270,31 276,31 278,56" fill="none" stroke="#64748B" strokeWidth={1.2} />
      <text x={40} y={74} fontSize={7.1} fill="#B45309" fontWeight={700}>0.15L/0.25L Crank</text>
      <text x={170} y={74} textAnchor="middle" fontSize={7.4} fill="#0369A1" fontWeight={700}>{mainX} Alt. 45° Crank</text>
      <text x={300} y={74} textAnchor="end" fontSize={7.1} fill="#B45309" fontWeight={700}>0.30L Top + Hook</text>

      {/* SECTION Y-Y (Long Span Ly) */}
      <text x={12} y={96} fontSize={9.2} fontWeight={700} fill="#0F172A">
        SECTION Y–Y ({isTwoWay ? `Long Span Ly = ${lyM}m Two-Way Cranked` : `Distribution Y (One-Way) Straight`} · dy={slabDetailing?.effectiveDepthYMm ?? thicknessMm - 33}mm)
      </text>
      <rect x={16} y={104} width={20} height={54} fill="#CBD5E1" stroke="#334155" strokeWidth={1.2} />
      <rect x={304} y={104} width={20} height={54} fill="#CBD5E1" stroke="#334155" strokeWidth={1.2} />
      <rect x={36} y={104} width={268} height={38} fill="#E2E8F0" stroke="#1E293B" strokeWidth={1.4} />
      {isTwoWay ? (
        <polyline points="22,130 22,110 80,110 96,133 244,133 260,110 318,110 318,130" fill="none" stroke="#DC2626" strokeWidth={2.1} />
      ) : (
        <line x1={26} y1={133} x2={314} y2={133} stroke="#059669" strokeWidth={2.2} />
      )}
      {/* Bottom X bar dots visible below Y bar showing dx > dy layering */}
      {[56, 86, 116, 146, 170, 194, 224, 254, 284].map((xDot, i) => (
        <circle key={`ydot-${i}`} cx={xDot} cy={138} r={2.1} fill="#0284C7" />
      ))}
      <text x={170} y={154} textAnchor="middle" fontSize={8} fill="#334155" fontWeight={600}>
        {distY} over Outer Lx Bars · t = {thicknessMm}mm · Clear Cover {coverMm}mm
      </text>

      {/* CORNER TORSION MESH MINI-PLAN (IS 456 Annex D-1.8) & CANTILEVER CALLOUT */}
      <rect x={16} y={168} width={86} height={86} fill="#FFF7ED" stroke="#334155" strokeWidth={1.5} />
      {[28, 42, 56, 70, 84].map((v, i) => (
        <g key={`tm-${i}`}>
          <line x1={20} y1={v + 150} x2={96} y2={v + 150} stroke="#D97706" strokeWidth={1.2} />
          <line x1={v} y1={172} x2={v} y2={248} stroke="#EA580C" strokeWidth={1.2} />
        </g>
      ))}
      <text x={59} y={261} textAnchor="middle" fontSize={7.8} fontWeight={700} fill="#9A3412">
        Lx/5 ({torsionMm}×{torsionMm})
      </text>

      <text x={112} y={182} fontSize={9.2} fontWeight={700} fill="#9A3412">
        IS 456 Annex D-1.8 Corner Torsion Mesh
      </text>
      <text x={112} y={197} fontSize={8.2} fill="#334155">
        Zone: Lx/5 × Lx/5 = {torsionMm} × {torsionMm} mm (Top & Bot Mats)
      </text>
      <text x={112} y={211} fontSize={8.1} fill="#334155">
        Req. Steel: {slabDetailing?.discontinuousEdgesAtCorner === 2 ? '0.75 Ast (2 Discont)' : slabDetailing?.discontinuousEdgesAtCorner === 0 ? '0 Ast (Continuous)' : '0.375 Ast (1 Discont)'}
      </text>
      <text x={112} y={225} fontSize={8.1} fill="#047857" fontWeight={600}>
        {slabDetailing?.panelRole ? `${slabDetailing.panelRole.replace(/_/g, ' ')} · ` : ''}{isTwoWay ? `Two-Way (Ly/Lx=${slabDetailing?.aspectRatio ?? 1.28})` : `One-Way (Ly/Lx=${slabDetailing?.aspectRatio ?? 2.15})`}
      </text>
      <text x={112} y={239} fontSize={7.8} fill="#475569">
        Chairs: {chairSpec} · Cant. @ Beam Bot ≥1.5Lc back
      </text>
    </svg>
  );
}

export function JointPlanElevationCadSvg({
  jointType,
  jointId,
  ldMm,
  ldDb,
  columnTag,
}: {
  jointType: string;
  jointId: string;
  ldMm: number;
  ldDb: number;
  columnTag: string;
}) {
  const vbW = 540;
  const vbH = 196;

  return (
    <svg data-testid={`joint-plan-elevation-${jointId}`} viewBox={`0 0 ${vbW} ${vbH}`} className="w-full h-48 rounded-lg border border-[#DDD6CC] bg-[#FAF8F5]">
      {/* Divider between PLAN (left 220px) and ELEVATION (right 320px) */}
      <line x1={225} y1={10} x2={225} y2={186} stroke="#CBD5E1" strokeWidth={1.2} strokeDasharray="4 3" />
      <text x={112} y={16} textAnchor="middle" fontSize={9.5} fontWeight={700} fill="#0F172A">PLAN VIEW ({jointType.replace(/_/g, ' ')})</text>
      <text x={382} y={16} textAnchor="middle" fontSize={9.5} fontWeight={700} fill="#0F172A">ELEVATION / SECTION DETAIL ({jointId})</text>

      {jointType === 'COLUMN_FOUNDATION' ? (
        <>
          {/* PLAN: Footing Pad + Pedestal + Column Cross-Tie Schematic (ABBAD B53) */}
          <rect x={36} y={32} width={152} height={134} fill="#E2E8F0" stroke="#334155" strokeWidth={1.5} />
          {[48, 68, 88, 108, 128, 148, 168].map((px, i) => (
            <line key={`fpx-${i}`} x1={px} y1={36} x2={px} y2={162} stroke="#0284C7" strokeWidth={1} />
          ))}
          {[44, 64, 84, 104, 124, 144].map((py, i) => (
            <line key={`fpy-${i}`} x1={40} y1={py} x2={184} y2={py} stroke="#0284C7" strokeWidth={1} />
          ))}
          <rect x={82} y={70} width={60} height={58} fill="#CBD5E1" stroke="#0F172A" strokeWidth={1.5} />
          <rect x={92} y={80} width={40} height={38} fill="#F8FAFC" stroke="#059669" strokeWidth={1.5} />
          <polygon points="112,80 132,99 112,118 92,99" fill="none" stroke="#0891B2" strokeWidth={1.2} />
          <text x={112} y={180} textAnchor="middle" fontSize={8} fill="#334155">Footing Mat Mesh + Pedestal {columnTag}</text>

          {/* ELEVATION: Stepped Trapezoidal Footing + Pedestal + 90° L-foot Starter Dowels */}
          <rect x={256} y={154} width={250} height={14} fill="#CBD5E1" stroke="#475569" strokeWidth={1} />
          <polygon points="264,154 500,154 500,136 420,108 344,108 264,136" fill="#E2E8F0" stroke="#1E293B" strokeWidth={1.5} />
          <rect x={358} y={34} width={48} height={74} fill="#E2E8F0" stroke="#1E293B" strokeWidth={1.5} />
          {/* 90 deg L starter dowels resting on bottom mesh */}
          <polyline points="366,28 366,146 312,146" fill="none" stroke="#D97706" strokeWidth={2.5} />
          <polyline points="398,28 398,146 452,146" fill="none" stroke="#D97706" strokeWidth={2.5} />
          {/* Bottom footing mat + 3 confining ties inside foundation */}
          <line x1={270} y1={148} x2={494} y2={148} stroke="#0284C7" strokeWidth={2.2} />
          {[116, 126, 136].map(y => <line key={`ft-${y}`} x1={362} y1={y} x2={402} y2={y} stroke="#059669" strokeWidth={1.6} />)}
          <text x={312} y={139} textAnchor="middle" fontSize={7.6} fontWeight={700} fill="#B45309">150mm Edge Hook + 300 L</text>
          <text x={450} y={76} fontSize={8} fontWeight={700} fill="#0F172A">Starters ≥ 46d / Ld ({ldMm}mm)</text>
          <text x={450} y={90} fontSize={7.8} fill="#047857">125mm PCC (1:2:4) · Depth ≥1500mm</text>
        </>
      ) : jointType === 'CANTILEVER' ? (
        <>
          {/* PLAN + ELEVATION: Cantilever Beam-Column Junction (PATANGE PRAKASH) */}
          <rect x={88} y={66} width={44} height={44} fill="#CBD5E1" stroke="#0F172A" strokeWidth={1.6} />
          <rect x={22} y={74} width={66} height={28} fill="#E2E8F0" stroke="#334155" strokeWidth={1.4} />
          <rect x={132} y={74} width={76} height={28} fill="#FEF3C7" stroke="#D97706" strokeWidth={1.5} />
          <line x1={26} y1={82} x2={204} y2={82} stroke="#DC2626" strokeWidth={2.2} />
          <line x1={26} y1={95} x2={204} y2={95} stroke="#0284C7" strokeWidth={2} />
          <text x={112} y={176} textAnchor="middle" fontSize={7.8} fontWeight={700} fill="#92400E">1.5Lc Back-Span Anchor → Col {columnTag} → Cantilever</text>

          {/* ELEVATION: Top tension main steel continuous >=1.5Lc back + 90-deg tip U-hook + closed ties */}
          <rect x={306} y={24} width={46} height={144} fill="#CBD5E1" stroke="#0F172A" strokeWidth={1.5} />
          <rect x={232} y={62} width={74} height={54} fill="#E2E8F0" stroke="#1E293B" strokeWidth={1.4} />
          <rect x={352} y={62} width={154} height={54} fill="#FEF3C7" stroke="#92400E" strokeWidth={1.5} />
          <polyline points="236,68 498,68 498,108 468,108" fill="none" stroke="#DC2626" strokeWidth={2.6} />
          <polyline points="236,108 492,108" fill="none" stroke="#0284C7" strokeWidth={2.2} />
          {[362, 376, 390, 404, 424, 444, 464, 484].map(sx => (
            <line key={`cs-${sx}`} x1={sx} y1={66} x2={sx} y2={112} stroke="#059669" strokeWidth={sx <= 404 ? 1.7 : 1.2} />
          ))}
          <text x={384} y={48} textAnchor="middle" fontSize={8.2} fontWeight={700} fill="#DC2626">
            Cantilever Top Tension Anchored ≥ max(1.5Lc, 60d) + 90° Tip Hook
          </text>
          <text x={384} y={145} textAnchor="middle" fontSize={8} fontWeight={700} fill="#047857">
            1st Stirrup @50mm · Closed Shear Stirrups T8 @ 100 c/c + Core Ties
          </text>
        </>
      ) : jointType === 'CANTILEVER_SLAB_BOTTOM' ? (
        <>
          {/* PLAN: Balcony Plan + Main Slab + Edge Beam (PATANGE) */}
          <rect x={28} y={40} width={88} height={116} fill="#E2E8F0" stroke="#334155" strokeWidth={1.4} />
          <rect x={116} y={40} width={16} height={116} fill="#94A3B8" stroke="#0F172A" strokeWidth={1.5} />
          <rect x={132} y={40} width={72} height={116} fill="#FEF3C7" stroke="#D97706" strokeWidth={1.4} />
          {[56, 76, 96, 116, 136].map((y, i) => (
            <line key={`cb-${i}`} x1={34} y1={y} x2={198} y2={y} stroke="#DC2626" strokeWidth={1.6} />
          ))}
          <text x={112} y={176} textAnchor="middle" fontSize={8} fontWeight={700} fill="#92400E">Main Slab (1.5 Lc Anchor) → Beam → Dropped Balcony</text>

          {/* ELEVATION: Dropped Cantilever Slab at Beam Bottom (PATANGE PRAKASH FLOOR SLAB PDF) */}
          <rect x={242} y={54} width={132} height={24} fill="#E2E8F0" stroke="#1E293B" strokeWidth={1.4} />
          <rect x={374} y={54} width={34} height={82} fill="#CBD5E1" stroke="#0F172A" strokeWidth={1.6} />
          <rect x={408} y={114} width={104} height={22} fill="#FEF3C7" stroke="#92400E" strokeWidth={1.5} />
          {/* Step-down tension main bar near beam top, cranked cleanly past hanger into dropped cantilever top */}
          <polyline points="248,60 398,60 402,119 504,119 504,132" fill="none" stroke="#DC2626" strokeWidth={2.5} />
          {/* Closed shear hanger stirrup inside beam flange */}
          <rect x={379} y={58} width={24} height={74} fill="none" stroke="#059669" strokeWidth={1.8} />
          <text x={308} y={46} textAnchor="middle" fontSize={8.2} fontWeight={700} fill="#DC2626">Anchored ≥ 1.5 Lc into Back-Span</text>
          <text x={460} y={104} textAnchor="middle" fontSize={8.2} fontWeight={700} fill="#92400E">Sunken Slab @ Beam Soffit</text>
          <text x={450} y={154} textAnchor="middle" fontSize={8} fill="#047857" fontWeight={700}>Closed Hanger Stirrup @ Beam Web + Tip U-Hook</text>
        </>
      ) : jointType === 'STAIR_Z_BEAM' ? (
        <>
          {/* PLAN: Staircase Flight + Z-Beam Plan (ANDHARE Z BEAM SECTION PDF) */}
          <rect x={28} y={44} width={44} height={108} fill="#CBD5E1" stroke="#1E293B" strokeWidth={1.4} />
          <rect x={72} y={44} width={132} height={108} fill="#E2E8F0" stroke="#334155" strokeWidth={1.4} />
          {[88, 104, 120, 136, 152, 168, 184].map((x, i) => (
            <line key={`tr-${i}`} x1={x} y1={44} x2={x} y2={152} stroke="#475569" strokeWidth={1} />
          ))}
          <line x1={38} y1={98} x2={194} y2={98} stroke="#DC2626" strokeWidth={2} markerEnd="url(#arrow)" />
          <text x={112} y={176} textAnchor="middle" fontSize={8} fontWeight={700} fill="#334155">Landing + Inclined Flight Plan (Z-Section)</text>

          {/* ELEVATION: Cranked Z-Beam Section showing Crossed Bars (avoiding re-entrant spall!) */}
          <polygon points="244,58 340,58 430,126 516,126 516,154 416,154 326,86 244,86" fill="#E2E8F0" stroke="#1E293B" strokeWidth={1.6} />
          {/* Upper horizontal bar continuing straight past kink into lower flight bottom compression zone */}
          <polyline points="248,64 342,64 410,115" fill="none" stroke="#DC2626" strokeWidth={2.4} />
          {/* Lower inclined tension bar crossing straight up past kink into landing top */}
          <polyline points="282,48 332,80 510,148" fill="none" stroke="#0284C7" strokeWidth={2.4} />
          {/* Radial kink stirrups */}
          {[326, 336, 412, 422].map((kx, i) => (
            <line key={`zk-${i}`} x1={kx} y1={i < 2 ? 56 : 122} x2={kx - 8} y2={i < 2 ? 88 : 156} stroke="#059669" strokeWidth={1.8} />
          ))}
          <text x={382} y={44} textAnchor="middle" fontSize={8.2} fontWeight={700} fill="#B91C1C">CROSS-OVER BARS AT RE-ENTRANT Z-KINK (≥ Ld={ldMm}mm)</text>
          <text x={382} y={176} textAnchor="middle" fontSize={8} fontWeight={700} fill="#047857">Radial Confining Links 8Ø @ 100 c/c Prevent Cover Burst</text>
        </>
      ) : (
        <>
          {/* PLAN + ELEVATION: Beam-Column Exterior / Interior / Corner / Cantilever Joint (PATANGE / IS 13920) */}
          <rect x={92} y={70} width={44} height={44} fill="#CBD5E1" stroke="#0F172A" strokeWidth={1.6} />
          <rect x={30} y={78} width={62} height={28} fill="#E2E8F0" stroke="#334155" strokeWidth={1.4} />
          {jointType === 'INTERIOR' && <rect x={136} y={78} width={62} height={28} fill="#E2E8F0" stroke="#334155" strokeWidth={1.4} />}
          {(jointType === 'CORNER' || jointType === 'CORNER_ROOF' || jointType === 'INTERIOR') && (
            <rect x={100} y={28} width={28} height={42} fill="#E2E8F0" stroke="#334155" strokeWidth={1.4} />
          )}
          <line x1={34} y1={85} x2={jointType === 'INTERIOR' ? 194 : 130} y2={85} stroke="#DC2626" strokeWidth={2} />
          <line x1={34} y1={99} x2={jointType === 'INTERIOR' ? 194 : 130} y2={99} stroke="#0284C7" strokeWidth={2} />
          <text x={112} y={176} textAnchor="middle" fontSize={8} fontWeight={700} fill="#334155">Core Confined Plan · Col {columnTag}</text>

          {/* ELEVATION */}
          <rect x={280} y={28} width={48} height={140} fill="#CBD5E1" stroke="#0F172A" strokeWidth={1.5} />
          <rect x={328} y={66} width={170} height={54} fill="#E2E8F0" stroke="#1E293B" strokeWidth={1.5} />
          {jointType === 'INTERIOR' && <rect x={236} y={66} width={44} height={54} fill="#E2E8F0" stroke="#1E293B" strokeWidth={1.5} />}
          {/* Top bar hooked 90 deg down into column core (or continuous for INTERIOR) */}
          {jointType === 'INTERIOR' ? (
            <line x1={240} y1={72} x2={492} y2={72} stroke="#DC2626" strokeWidth={2.5} />
          ) : (
            <polyline points="492,72 288,72 288,142" fill="none" stroke="#DC2626" strokeWidth={2.5} />
          )}
          {/* Bottom bar hooked 90 deg up into column core */}
          {jointType === 'INTERIOR' ? (
            <line x1={240} y1={114} x2={492} y2={114} stroke="#0284C7" strokeWidth={2.5} />
          ) : (
            <polyline points="492,114 292,114 292,48" fill="none" stroke="#0284C7" strokeWidth={2.5} />
          )}
          {/* 135 deg hoops through joint core (IS 13920 Cl. 9.1) + 2d beam stirrups */}
          {[70, 82, 94, 106, 118].map(y => (
            <line key={`jh-${y}`} x1={284} y1={y} x2={324} y2={y} stroke="#059669" strokeWidth={1.8} />
          ))}
          {[340, 352, 364, 376, 388, 412, 444, 476].map(sx => (
            <line key={`bs-${sx}`} x1={sx} y1={70} x2={sx} y2={116} stroke="#10B981" strokeWidth={sx <= 390 ? 1.6 : 1.1} />
          ))}
          <text x={392} y={48} textAnchor="middle" fontSize={8.5} fontWeight={700} fill="#B91C1C">
            {jointType === 'INTERIOR' ? `Continuous Top Thru Core · No Splices Inside 2d` : `90° Anchorage Tail ≥ Ld = ${ldDb}φ (${ldMm}mm)`}
          </text>
          <text x={392} y={145} textAnchor="middle" fontSize={8} fontWeight={700} fill="#047857">
            1st Stirrup @50mm from Col Face · Core Hoops @ 100 c/c + 2d Confinement
          </text>
        </>
      )}
    </svg>
  );
}
