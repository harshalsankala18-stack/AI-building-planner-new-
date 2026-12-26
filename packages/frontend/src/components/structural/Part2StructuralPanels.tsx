import { useMemo, useState } from 'react';
import { JointPlanElevationCadSvg } from './StructuralCadDrawings';

/* Part 2 PE structural panels: SFD/BMD/AFD + P-M, joint detailing, Maharashtra
 * seismic simulator, foundations summary and least-material comparison pill.
 * All outputs are preliminary and require licensed-engineer review. */

export type SimZone = 'II' | 'III' | 'IV' | 'V';
export type SimDirection = 'EQX' | 'EQY' | 'EQX+0.3EQY';

export interface Part2DiagramStation { xM: number; shearKn: number; momentKnM: number; deflectionMm: number }
export interface Part2BeamDiagram {
  memberId: string; combo: string; spanM: number; wuKnPerM: number; vuLeftKn: number; vuRightKn: number;
  zeroShearXM: number | null; maxSaggingKnM: number; maxSaggingXM: number; maxHoggingLeftKnM: number; maxHoggingRightKnM: number;
  equilibriumErrorPct: number; maxDeflectionMm: number; deflectionLimitMm: number; crackWidthMm: number; crackWidthLimitMm: number;
  stations: Part2DiagramStation[];
}
export interface Part2JointBar { mark: string; description: string; diaMm: number; count: number; bendAngleDeg: number; straightMm: number; tailMm: number; shapeCode: string; cutLengthMm: number }
export interface Part2Joint { id: string; nodeId: string; type: string; storyName: string; columnTag: string; ldMm: number; ldDb: number; bars: Part2JointBar[]; rules: string[] }
export interface Part2SimMember { id: string; kind: 'BEAM' | 'COLUMN' | 'SHEAR_WALL' | 'FOOTING'; storyIndex: number; hingeRatio: number; shearRatio: number; pmRatio: number; punchingRatio: number; governingRatio: number; state: 'ELASTIC' | 'HINGE_FORMING' | 'FAILED'; doubleCurvature: boolean }
export interface Part2SeismicResult {
  scenario: { zone: SimZone; magnitude: number; direction: SimDirection };
  designZone: string; demandScale: number; pgaG: number; members: Part2SimMember[];
  storeys: Array<{ storyIndex: number; storyName: string; displacementMm: number; driftRatio: number; storeyShearKn: number; fails: boolean }>;
  failing: { beams: string[]; columns: string[]; walls: string[]; footings: string[] };
  failingMemberCount: number; hingeCount: number; maxDriftRatio: number; feasible: boolean; verdict: string;
}
export interface FootingProfileComparisonRow {
  profile: 'stepped' | 'uniform' | 'sloped';
  label: string;
  feasible: boolean;
  blockingReasons: string[];
  maxBearingRatio: number;
  maxOneWayShearRatio: number;
  maxPunchingRatio: number;
  maxStepTransitionPunchingRatio: number;
  anchorageOk: boolean;
  boundaryClearanceOk: boolean;
  padOverlapCount: number;
  pccThicknessMm: number;
  concreteM3: number;
  pccM3: number;
  excavationM3: number;
  steelKg: number;
  formworkM2: number;
  concreteSavedVsUniformPct: number;
  totalCrewHours: number;
  materialCostInr: number;
  labourCostInr: number;
  installedCostInr: number;
  costComplete: boolean;
  missingCostInputs: Array<{ field: string; label: string; unit: string; reason: string; fallbackApplied: boolean; fallbackRateInr: number }>;
  locality: string;
  effectiveDate: string;
}

export interface Part2Foundation {
  selectedType: string; autoSelectedType: string; manualOverride: boolean; selectionReason: string; sbcKnM2: number; footprintCoveragePct: number;
  footingProfile?: 'stepped' | 'uniform' | 'sloped';
  settlementVerified?: boolean;
  padOverlapCount?: number;
  footings: Array<{
    tag: string; kind: string; lengthMm: number; widthMm: number; depthMm: number;
    sigmaMaxKpa: number; sigmaMinKpa: number; punchingTauVMpa: number; punchingCapacityMpa: number;
    oneWayShearTauVMpa: number; oneWayShearTauCMpa: number; settlementMm: number | null;
    bottomMesh: { label: string }; pedestalDropMm?: number; footingProfile?: 'stepped' | 'uniform' | 'sloped';
    piles?: unknown[]; status: string;
  }>;
  tieBeams: unknown[]; totalPileCount: number; maxBearingRatio: number; maxPunchingRatio: number; maxSettlementMm: number | null; allPass: boolean;
  raft?: { thicknessMm: number; bottomMesh: { label: string }; topMesh: { label: string } };
  shearWallTermination: Array<{ wallTag: string; terminatesOn: string }>;
  isolatedProfileComparison?: FootingProfileComparisonRow[];
  economics?: {
    costComplete: boolean;
    totalCrewHours?: number;
    materialCostInr: number;
    labourCostInr: number;
    installedCostInr: number;
    excavationM3?: number;
    pccM3?: number;
    concreteM3?: number;
    formworkM2?: number;
    steelKg?: number;
    quantities?: {
      excavationM3: number;
      pccM3: number;
      concreteM3: number;
      formworkM2: number;
      steelKg: number;
    };
    crewHours?: {
      total: number;
    };
    locality: string;
    effectiveDate: string;
    missingInputs: Array<{ field: string; label: string; unit: string; reason: string; fallbackApplied: boolean; fallbackRateInr: number }>;
  };
}
export interface Part2Outputs {
  sync: { architectureGeometryHash: string; activeBuildingStructuralLevelCount: number; structuralStoryCount: number; storyCountDelta: number; synced: boolean; basementCount: number; stiltCount: number; typicalCount: number; refugeCount: number; terraceCount: number };
  foundation: Part2Foundation;
  diagrams: {
    beamId?: string; beamDiagrams: Part2BeamDiagram[]; columnId?: string;
    axial?: { gridTag: string; combo: string; levels: Array<{ storyName: string; elevationM: number; puKn: number; muxKnM: number; muyKnM: number }> };
    biaxial?: { memberId: string; puKn: number; mux1KnM: number; muy1KnM: number; alphaN: number; demand: { muxKnM: number; muyKnM: number }; breslerSum: number; contour: Array<{ muxKnM: number; muyKnM: number }>; pmCurve: Array<{ pKn: number; mKnM: number }> };
  };
  joints: Part2Joint[];
  seismic: Part2SeismicResult;
  zonePresets: Array<{ zone: SimZone; z: number; places: string; designMagnitude: number }>;
  canonical: { foundations: { type: string; sbcKnM2: number; anchorElevationMm: number; items: Array<{ tag: string; kind: string; centreMm: [number, number]; lengthMm: number; widthMm: number; depthMm: number; status: string }>; raft?: { footprintMm?: [number, number][][][]; tag: string; minX: number; maxX: number; minY: number; maxY: number; thicknessMm: number }; piles: Array<{ tag: string; xMm: number; yMm: number; diameterMm: number; lengthMm: number }>; tieBeams: Array<{ tag: string; startMm: [number, number]; endMm: [number, number]; widthMm: number; depthMm: number }> } };
}
export interface Part2LeastMaterialTotals {
  concreteM3: number;
  steelMt: number;
  shutteringM2?: number;
  materialCostInr?: number;
  labourCostInr?: number;
  installedCostInr?: number;
  costInr: number;
  carbonTCo2e: number;
}
export interface Part2LeastMaterial {
  comparisonPill: string; feasible: boolean;
  optimized: { score: number; maxMemberDc: number; minMemberDc: number; membersBelowMinDc: number; membersAtPrescriptiveMinimum: number; maxDriftRatio: number; scwbPassPct: number; softStoreyChecked: boolean; concreteGrade: string; steelGrade: string; shearWallThicknessMm: number; totals: Part2LeastMaterialTotals };
  baseline: { score: number; totals: Part2LeastMaterialTotals };
  deltas: { concretePct: number; steelPct: number; costPct: number; materialCostPct?: number; labourCostPct?: number; installedCostPct?: number; carbonPct: number };
  rateLocality?: string;
  rateEffectiveDate?: string;
  missingCostInputs?: Array<{ field: string; label: string; unit: string; reason: string; fallbackApplied: boolean; fallbackRateInr: number }>;
}

const fmt = (v: number, dp = 1) => (Number.isFinite(v) ? v.toFixed(dp) : '—');

/** Generic SVG line diagram along a member (x in m), shaded about zero. */
function MemberChart({ stations, pick, color, label, unit, invert = false, testId }: { stations: Part2DiagramStation[]; pick: (s: Part2DiagramStation) => number; color: string; label: string; unit: string; invert?: boolean; testId: string }) {
  const W = 520, H = 132, P = 26, y0 = 78, amp = 38;
  const L = stations[stations.length - 1]?.xM ?? 1;
  const vals = stations.map(pick);
  const max = Math.max(1e-6, ...vals.map(Math.abs));
  const sx = (x: number) => P + ((W - 2 * P) * x) / Math.max(1e-6, L);
  const sy = (v: number) => y0 - ((invert ? -1 : 1) * v * amp) / max;
  const path = stations.map((s, i) => `${i ? 'L' : 'M'}${sx(s.xM).toFixed(1)},${sy(pick(s)).toFixed(1)}`).join(' ');
  const area = `M${sx(0)},${y0} ${stations.map(s => `L${sx(s.xM).toFixed(1)},${sy(pick(s)).toFixed(1)}`).join(' ')} L${sx(L)},${y0} Z`;
  const iMax = vals.reduce((bi, v, i) => (Math.abs(v) > Math.abs(vals[bi]!) ? i : bi), 0);
  const peakY = sy(vals[iMax]!);
  const labelY = peakY < y0 ? Math.max(28, peakY - 5) : Math.min(H - 12, peakY + 11);
  const anchor = iMax === 0 ? 'start' : iMax === vals.length - 1 ? 'end' : 'middle';
  return (
    <svg data-testid={testId} viewBox={`0 0 ${W} ${H}`} className="w-full rounded border border-[#E2DDD5] bg-[#FAF9F6]">
      <text x={8} y={14} fontSize={10} fontWeight={700} fill="#334155">{label} ({unit})</text>
      <line x1={P} x2={W - P} y1={y0} y2={y0} stroke="#94A3B8" strokeWidth={1} />
      <path d={area} fill={color} fillOpacity={0.18} />
      <path d={path} fill="none" stroke={color} strokeWidth={2} />
      <text x={sx(stations[iMax]!.xM)} y={labelY} fontSize={9} textAnchor={anchor} fill={color} fontWeight={700}>{fmt(vals[iMax]!)}</text>
      <text x={P} y={H - 4} fontSize={8} fill="#64748B">0</text>
      <text x={W - P} y={H - 4} fontSize={8} fill="#64748B" textAnchor="end">{fmt(L, 2)} m</text>
    </svg>
  );
}

export function SfdBmdPanel({ part2 }: { part2: Part2Outputs }) {
  const diagrams = part2.diagrams.beamDiagrams;
  const [combo, setCombo] = useState(diagrams[0]?.combo ?? '1.5(DL+LL)');
  const d = diagrams.find(x => x.combo === combo) ?? diagrams[0];
  const bi = part2.diagrams.biaxial;
  const ax = part2.diagrams.axial;
  return (
    <div data-testid="structural-sfd-bmd-panel" className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">Governing beam {part2.diagrams.beamId}</span>
        <select data-testid="sfd-bmd-combo-select" value={combo} onChange={e => setCombo(e.target.value)} className="rounded border border-[#E2DDD5] bg-white px-2 py-0.5 text-[11px]">
          {diagrams.map(x => <option key={x.combo} value={x.combo}>{x.combo}</option>)}
        </select>
        <span className="text-[10.5px] text-slate-500">IS 456 Table 18 · IS 1893 Cl. 6.3.4 (incl. 0.9DL ± 1.5EQ)</span>
      </div>
      {d && (
        <>
          <dl data-testid="sfd-bmd-summary" className="grid grid-cols-2 md:grid-cols-4 gap-2 text-[11px]">
            <div className="rounded border border-[#E2DDD5] p-2"><dt className="text-slate-500">VuL / VuR</dt><dd className="font-mono font-bold">{fmt(d.vuLeftKn)} / {fmt(d.vuRightKn)} kN</dd></div>
            <div className="rounded border border-[#E2DDD5] p-2"><dt className="text-slate-500">Zero shear x₀</dt><dd className="font-mono font-bold">{d.zeroShearXM === null ? 'none' : fmt(d.zeroShearXM, 2) + ' m'}</dd></div>
            <div className="rounded border border-[#E2DDD5] p-2"><dt className="text-slate-500">Hogging L / R</dt><dd className="font-mono font-bold">{fmt(d.maxHoggingLeftKnM)} / {fmt(d.maxHoggingRightKnM)} kN·m</dd></div>
            <div className="rounded border border-[#E2DDD5] p-2"><dt className="text-slate-500">Sagging (x)</dt><dd className="font-mono font-bold">{fmt(d.maxSaggingKnM)} kN·m @ {fmt(d.maxSaggingXM, 2)} m</dd></div>
            <div className="rounded border border-[#E2DDD5] p-2"><dt className="text-slate-500">|VuL|+|VuR| vs wL</dt><dd data-testid="sfd-equilibrium" className="font-mono font-bold">{fmt(Math.abs(d.vuLeftKn) + Math.abs(d.vuRightKn))} vs {fmt(d.wuKnPerM * d.spanM)} ({fmt(d.equilibriumErrorPct, 2)}%)</dd></div>
            <div className="rounded border border-[#E2DDD5] p-2"><dt className="text-slate-500">Deflection (long-term)</dt><dd className="font-mono font-bold">{fmt(d.maxDeflectionMm, 2)} ≤ {fmt(d.deflectionLimitMm)} mm (L/250)</dd></div>
            <div className="rounded border border-[#E2DDD5] p-2"><dt className="text-slate-500">Crack width (Annex F)</dt><dd className="font-mono font-bold">{fmt(d.crackWidthMm, 3)} ≤ 0.30 mm</dd></div>
            <div className="rounded border border-[#E2DDD5] p-2"><dt className="text-slate-500">wu / span</dt><dd className="font-mono font-bold">{fmt(d.wuKnPerM, 2)} kN/m · {fmt(d.spanM, 2)} m</dd></div>
          </dl>
          <MemberChart testId="sfd-chart" stations={d.stations} pick={s => s.shearKn} color="#2563EB" label="Shear force diagram (SFD)" unit="kN" />
          <MemberChart testId="bmd-chart" stations={d.stations} pick={s => s.momentKnM} color="#DC2626" label="Bending moment diagram (BMD, sagging +)" unit="kN·m" invert />
          <MemberChart testId="deflection-chart" stations={d.stations} pick={s => s.deflectionMm} color="#0F766E" label="Deflected shape (short-term)" unit="mm" invert />
        </>
      )}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {ax && (
          <svg data-testid="afd-chart" viewBox="0 0 260 220" className="w-full rounded border border-[#E2DDD5] bg-[#FAF9F6]">
            <text x={6} y={12} fontSize={10} fontWeight={700} fill="#334155">AFD — column {ax.gridTag} ({ax.combo})</text>
            {(() => {
              const maxP = Math.max(1, ...ax.levels.map(l => l.puKn));
              const n = ax.levels.length;
              return ax.levels.map((l, i) => {
                const y = 200 - (i * 180) / Math.max(1, n), h = 180 / Math.max(1, n) - 2;
                const w = (180 * l.puKn) / maxP;
                return (
                  <g key={i}>
                    <rect x={40} y={y - h} width={w} height={h} fill="#4F7CAC" fillOpacity={0.75} />
                    <text x={44 + w} y={y - h / 2 + 3} fontSize={8} fill="#1E293B">{fmt(l.puKn, 0)} kN</text>
                    <text x={4} y={y - h / 2 + 3} fontSize={7} fill="#64748B">{l.elevationM.toFixed(1)}m</text>
                  </g>
                );
              });
            })()}
          </svg>
        )}
        {bi && (
          <svg data-testid="biaxial-pm-chart" viewBox="0 0 260 220" className="w-full rounded border border-[#E2DDD5] bg-[#FAF9F6]">
            <text x={6} y={12} fontSize={10} fontWeight={700} fill="#334155">Biaxial P-M (Bresler αn={bi.alphaN}) — {bi.memberId}</text>
            {(() => {
              const mx = Math.max(bi.mux1KnM, bi.demand.muxKnM) * 1.1, my = Math.max(bi.muy1KnM, bi.demand.muyKnM) * 1.1;
              const X = (v: number) => 30 + (210 * v) / mx, Y = (v: number) => 200 - (170 * v) / my;
              const path = bi.contour.map((p, i) => `${i ? 'L' : 'M'}${X(p.muxKnM).toFixed(1)},${Y(p.muyKnM).toFixed(1)}`).join(' ');
              return (
                <g>
                  <line x1={30} y1={200} x2={245} y2={200} stroke="#94A3B8" />
                  <line x1={30} y1={200} x2={30} y2={22} stroke="#94A3B8" />
                  <path d={path} fill="#4F7CAC" fillOpacity={0.12} stroke="#4F7CAC" strokeWidth={2} />
                  <circle cx={X(bi.demand.muxKnM)} cy={Y(bi.demand.muyKnM)} r={4} fill={bi.breslerSum > 1 ? '#DC2626' : '#10B981'} />
                  <text x={34} y={214} fontSize={8} fill="#64748B">Mux (kN·m) · Pu = {fmt(bi.puKn, 0)} kN · Σ = {fmt(bi.breslerSum, 3)}</text>
                </g>
              );
            })()}
          </svg>
        )}
      </div>
    </div>
  );
}

/** Schematic of one bar bend: straight leg + tail at the bend angle. */
function BendSketch({ bar }: { bar: Part2JointBar }) {
  const a = (bar.bendAngleDeg * Math.PI) / 180;
  const L = 120, T = bar.tailMm > 0 ? Math.min(70, 25 + bar.tailMm / 20) : 0;
  const x0 = 20, y0 = 60, x1 = x0 + L, y1 = y0;
  const x2 = x1 + T * Math.cos(Math.PI - a), y2 = y1 + T * Math.sin(Math.PI - a);
  return (
    <svg data-testid={`joint-bend-${bar.mark}`} viewBox="0 0 220 110" className="h-24 w-48 rounded border border-[#E2DDD5] bg-white">
      <polyline points={`${x0},${y0} ${x1},${y1} ${T ? `${x2.toFixed(1)},${y2.toFixed(1)}` : ''}`} fill="none" stroke="#DC2626" strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" />
      <text x={x0} y={y0 - 8} fontSize={9} fill="#334155">{bar.straightMm} mm</text>
      {T ? <text x={x2 + 6} y={y2 + 3} fontSize={9} fill="#334155">{Math.round(bar.tailMm)} mm</text> : null}
      <text x={x1 + 10} y={y1 + 4} fontSize={10} fontWeight={700} fill="#B45309">{bar.bendAngleDeg}°</text>
      <text x={x0} y={104} fontSize={8} fill="#64748B">{bar.shapeCode} · T{bar.diaMm} × {bar.count}</text>
    </svg>
  );
}

export function JointDetailPanel({ joints, onDownloadCsv }: { joints: Part2Joint[]; onDownloadCsv: () => void }) {
  const types = useMemo(() => [...new Set(joints.map(j => j.type))], [joints]);
  const [sel, setSel] = useState(joints[0]?.id ?? '');
  const j = joints.find(x => x.id === sel) ?? joints[0];
  return (
    <div data-testid="structural-joint-detail-panel" className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {types.map(t => {
          const first = joints.find(x => x.type === t)!;
          return (
            <button key={t} type="button" data-testid={`joint-type-${t}`} onClick={() => setSel(first.id)} className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${j?.type === t ? 'border-[#B45309] bg-[#B45309] text-white' : 'border-[#DDD6CC]'}`}>
              {t.replace(/_/g, ' ')}
            </button>
          );
        })}
        <button type="button" data-testid="joint-bbs-download-btn" onClick={onDownloadCsv} className="ml-auto rounded border border-[#DDD6CC] px-2.5 py-1 text-[11px] font-semibold">IS 2502 Joint BBS CSV</button>
      </div>
      {j && (
        <div className="space-y-2.5">
          <div className="text-[11px]"><b>{j.id}</b> · {j.type.replace(/_/g, ' ')} · {j.storyName} · column {j.columnTag} · Ld = {j.ldDb}φ ({j.ldMm} mm)</div>
          <JointPlanElevationCadSvg jointType={j.type} jointId={j.id} ldMm={j.ldMm} ldDb={j.ldDb} columnTag={j.columnTag} />
          <div className="flex flex-wrap gap-2">{j.bars.map(b => <BendSketch key={b.mark} bar={b} />)}</div>
          <ul data-testid="joint-rules" className="list-disc pl-5 text-[11px] text-slate-700 space-y-0.5">{j.rules.map((r, i) => <li key={i}>{r}</li>)}</ul>
          <table data-testid="joint-schedule-table" className="w-full text-left text-[11px] border-collapse">
            <thead><tr className="border-b border-[#EAE4DB]"><th>Mark</th><th>Description</th><th>Shape</th><th>Bend</th><th>Dia</th><th>No.</th><th>Tail</th><th>Cut length</th></tr></thead>
            <tbody>{j.bars.map(b => <tr key={b.mark} className="border-b border-[#F1ECE4]"><td>{b.mark}</td><td>{b.description}</td><td>{b.shapeCode}</td><td>{b.bendAngleDeg}°</td><td>{b.diaMm}</td><td>{b.count}</td><td>{Math.round(b.tailMm)}</td><td>{b.cutLengthMm}</td></tr>)}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function SeismicSimulatorPanel({
  presets, scenario, onScenario, result, busy, onRun, onUpgrade, onSelectMember, onClose, upgradeNote,
}: {
  presets: Part2Outputs['zonePresets'];
  scenario: { zone: SimZone; magnitude: number; direction: SimDirection };
  onScenario: (s: { zone: SimZone; magnitude: number; direction: SimDirection }) => void;
  result: Part2SeismicResult | null;
  busy: boolean;
  onRun: () => void;
  onUpgrade: () => void;
  onSelectMember: (id: string) => void;
  onClose: () => void;
  upgradeNote?: string;
}) {
  const failingIds = result ? [...result.failing.beams, ...result.failing.columns, ...result.failing.walls, ...result.failing.footings] : [];
  return (
    <aside data-testid="structural-seismic-simulator" className="pointer-events-auto absolute left-3 top-[176px] bottom-20 z-30 w-[320px] overflow-y-auto rounded-xl border border-slate-700 bg-slate-950 p-3 text-[11px] text-slate-100 shadow-2xl backdrop-blur-md">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-bold uppercase tracking-wider text-amber-300">Maharashtra Seismic Simulator</h3>
        <button type="button" data-testid="seismic-simulator-close" onClick={onClose} className="rounded px-2 py-0.5 text-slate-300 hover:bg-slate-800">✕</button>
      </div>
      <p className="mt-1 text-[10px] text-slate-400">IS 1893 (Part 1):2016 demand/capacity screening — not a time-history analysis.</p>
      <div className="mt-2 grid grid-cols-2 gap-1.5">
        {presets.map(p => (
          <button key={p.zone} type="button" data-testid={`seismic-zone-${p.zone}`} onClick={() => onScenario({ ...scenario, zone: p.zone, magnitude: Math.max(scenario.magnitude, p.designMagnitude - 0.5) })}
            className={`rounded-lg border px-2 py-1.5 text-left ${scenario.zone === p.zone ? 'border-amber-400 bg-amber-500/20' : 'border-slate-700 hover:bg-slate-800'}`}>
            <div className="font-bold">Zone {p.zone} · Z = {p.z.toFixed(2)}</div>
            <div className="text-[9.5px] text-slate-400">{p.places}</div>
          </button>
        ))}
      </div>
      <label className="mt-2 block">
        <span className="flex justify-between"><span>Event magnitude (label only)</span><b data-testid="seismic-magnitude-value">M {scenario.magnitude.toFixed(1)}</b></span>
        <input data-testid="seismic-magnitude-slider" type="range" min={5} max={8} step={0.1} value={scenario.magnitude} onChange={e => onScenario({ ...scenario, magnitude: Number(e.target.value) })} className="w-full accent-amber-500" />
      </label>
      <label className="mt-1 block">
        <span>Direction</span>
        <select data-testid="seismic-direction-select" value={scenario.direction} onChange={e => onScenario({ ...scenario, direction: e.target.value as SimDirection })} className="mt-0.5 w-full rounded border border-slate-700 bg-slate-900 px-2 py-1">
          <option value="EQX">EQ-X</option>
          <option value="EQY">EQ-Y</option>
          <option value="EQX+0.3EQY">100% X + 30% Y</option>
        </select>
      </label>
      <button type="button" data-testid="seismic-run-btn" disabled={busy} onClick={onRun} className="mt-2 w-full rounded-full bg-amber-500 px-3 py-1.5 font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-50">
        {busy ? 'Simulating…' : 'Run Scenario'}
      </button>
      {result && (
        <div className="mt-3 space-y-2">
          <div data-testid="seismic-feasibility-verdict" data-feasible={String(result.feasible)} data-failing={result.failingMemberCount}
            className={`rounded-lg border p-2 font-bold ${result.feasible ? 'border-emerald-500/70 bg-emerald-500/15 text-emerald-200' : 'border-red-600/80 bg-red-600/20 text-red-200'}`}>
            {result.verdict}
          </div>
          <div className="grid grid-cols-3 gap-1 text-center">
            <div className="rounded bg-slate-900 p-1"><div className="text-slate-400">Demand ×</div><b>{result.demandScale.toFixed(2)}</b></div>
            <div className="rounded bg-slate-900 p-1"><div className="text-slate-400">Hinges</div><b className="text-amber-300">{result.hingeCount}</b></div>
            <div className="rounded bg-slate-900 p-1"><div className="text-slate-400">Fractures</div><b className="text-red-400">{result.failingMemberCount}</b></div>
          </div>
          {failingIds.length > 0 && (
            <div data-testid="seismic-failing-list" className="flex max-h-28 flex-wrap gap-1 overflow-y-auto">
              {failingIds.slice(0, 80).map(id => (
                <button key={id} type="button" data-testid={`seismic-failing-${id}`} onClick={() => onSelectMember(id)} className="rounded border border-red-600/60 px-1.5 py-0.5 font-mono text-[10px] text-red-200 hover:bg-red-600/30">{id}</button>
              ))}
            </div>
          )}
          <button type="button" data-testid="seismic-upgrade-btn" disabled={busy} onClick={onUpgrade} className="w-full rounded-full bg-[#B45309] px-3 py-1.5 font-bold text-white hover:bg-[#92400E] disabled:opacity-50">
            Upgrade Structure for Selected Zone
          </button>
          {upgradeNote ? <p data-testid="seismic-upgrade-note" className="text-[10px] text-slate-300">{upgradeNote}</p> : null}
          <table className="w-full text-[10px]">
            <thead><tr className="text-slate-400"><th className="text-left">Storey</th><th>Δ (mm)</th><th>Drift</th></tr></thead>
            <tbody>{result.storeys.map(s => <tr key={s.storyIndex} className={s.fails ? 'text-red-300' : ''}><td>{s.storyName.replace(/_PLAN$/, '')}</td><td className="text-center">{s.displacementMm.toFixed(1)}</td><td className="text-center">{s.driftRatio.toFixed(4)}</td></tr>)}</tbody>
          </table>
        </div>
      )}
      <p className="mt-2 text-[9.5px] text-slate-500">Preliminary screening — a licensed structural engineer must review and certify.</p>
    </aside>
  );
}

export function FoundationSummary({ foundation, sync }: { foundation: Part2Foundation; sync: Part2Outputs['sync'] }) {
  const econ = foundation.economics;
  const cmp = foundation.isolatedProfileComparison;
  return (
    <div data-testid="structural-foundation-summary" className="space-y-2">
      <div className="flex flex-wrap gap-2 text-[11px]">
        <span data-testid="foundation-type-chip" className="rounded-full bg-[#8B6F47] px-2.5 py-1 font-bold text-white">{foundation.selectedType.replace(/_/g, ' ').toUpperCase()}</span>
        {foundation.footingProfile && (
          <span data-testid="foundation-profile-chip" className="rounded-full border border-[#8B6F47] px-2.5 py-1 font-semibold text-[#8B6F47]">
            Profile: {foundation.footingProfile.toUpperCase()}
          </span>
        )}
        <span className="rounded-full border border-[#DDD6CC] px-2.5 py-1">SBC {foundation.sbcKnM2} kN/m²</span>
        <span className="rounded-full border border-[#DDD6CC] px-2.5 py-1">Bearing {foundation.maxBearingRatio.toFixed(2)} · Punching {foundation.maxPunchingRatio.toFixed(2)} · Settlement {foundation.maxSettlementMm == null ? 'unverified' : fmt(foundation.maxSettlementMm) + ' mm (limit 50 mm)'}</span>
        <span data-testid="structural-sync-chip" className={`rounded-full px-2.5 py-1 font-semibold ${sync.synced ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'}`}>
          Sync {sync.structuralStoryCount}/{sync.activeBuildingStructuralLevelCount} storeys · Δ {sync.storyCountDelta} · #{sync.architectureGeometryHash.slice(0, 8)}
        </span>
      </div>
      <p className="text-[11px] text-slate-600">{foundation.selectionReason}</p>
      {econ && (() => {
        const exc = econ.quantities?.excavationM3 ?? econ.excavationM3 ?? 0;
        const pcc = econ.quantities?.pccM3 ?? econ.pccM3 ?? 0;
        const rcc = econ.quantities?.concreteM3 ?? econ.concreteM3 ?? 0;
        const form = econ.quantities?.formworkM2 ?? econ.formworkM2 ?? 0;
        const stl = econ.quantities?.steelKg ?? econ.steelKg ?? 0;
        const hrs = econ.crewHours?.total ?? econ.totalCrewHours ?? 0;
        return (
          <div data-testid="foundation-economics-summary" className="rounded border border-[#EAE4DB] bg-[#FAF8F4] px-2.5 py-1.5 text-[10.5px] text-slate-700">
            {econ.costComplete ? (
              <>
                <b>Foundation Economics ({econ.locality} · {econ.effectiveDate}):</b> Exc {fmt(exc)} m³ · PCC {fmt(pcc)} m³ · RCC {fmt(rcc)} m³ · Formwork {fmt(form)} m² · Rebar {Math.round(stl)} kg · Crew {fmt(hrs)} hrs · Material ₹{Math.round(econ.materialCostInr).toLocaleString('en-IN')} + Labour ₹{Math.round(econ.labourCostInr).toLocaleString('en-IN')} = <b>Installed ₹{Math.round(econ.installedCostInr).toLocaleString('en-IN')}</b>
              </>
            ) : (
              <span className="text-amber-800">
                <b>Foundation Economics Incomplete ({econ.locality} · {econ.effectiveDate}):</b> Exc {fmt(exc)} m³ · PCC {fmt(pcc)} m³ · RCC {fmt(rcc)} m³ · Formwork {fmt(form)} m² · Missing rates: {econ.missingInputs.map(m => m.label).join(', ')}.
              </span>
            )}
          </div>
        );
      })()}
      {cmp && cmp.length > 0 && (
        <div data-testid="foundation-profile-comparison" className="overflow-x-auto rounded border border-[#EAE4DB] p-2">
          <div className="mb-1 text-[10.5px] font-semibold text-slate-700">Isolated Spread Profile Comparison (Uniform vs Stepped vs Sloped · Same Demands &amp; Rates)</div>
          <table className="w-full text-left text-[10.5px] border-collapse">
            <thead><tr className="border-b border-[#EAE4DB] text-slate-500"><th>Profile</th><th>Checks</th><th>RCC m³</th><th>Steel kg</th><th>Form m²</th><th>Crew hrs</th><th>Material ₹</th><th>Labour ₹</th><th>Installed ₹</th></tr></thead>
            <tbody>
              {cmp.map(row => (
                <tr key={row.profile} className={`border-b border-[#F1ECE4] ${row.profile === foundation.footingProfile ? 'bg-amber-50/70 font-semibold' : ''}`}>
                  <td className="capitalize">{row.profile}{row.concreteSavedVsUniformPct > 0 ? ` (-${row.concreteSavedVsUniformPct}%)` : ''}</td>
                  <td className={row.feasible ? 'text-emerald-700' : 'text-red-700'}>{row.feasible ? 'FEASIBLE' : `BLOCKED (${row.blockingReasons[0] ?? 'check'})`}</td>
                  <td>{fmt(row.concreteM3, 2)}</td>
                  <td>{Math.round(row.steelKg)}</td>
                  <td>{fmt(row.formworkM2, 1)}</td>
                  <td>{fmt(row.totalCrewHours, 1)}</td>
                  <td>{row.costComplete ? `₹${Math.round(row.materialCostInr).toLocaleString('en-IN')}` : 'Missing rate'}</td>
                  <td>{row.costComplete ? `₹${Math.round(row.labourCostInr).toLocaleString('en-IN')}` : 'Missing rate'}</td>
                  <td>{row.costComplete ? `₹${Math.round(row.installedCostInr).toLocaleString('en-IN')}` : 'Incomplete'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {foundation.raft ? <p className="text-[11px]">RAFT-1 {foundation.raft.thicknessMm} mm · bottom {foundation.raft.bottomMesh.label} · top {foundation.raft.topMesh.label}</p> : null}
      <table data-testid="foundation-schedule-table" className="w-full text-left text-[11px] border-collapse">
        <thead><tr className="border-b border-[#EAE4DB]"><th>Tag</th><th>Kind</th><th>L × B × D (mm)</th><th>σmax / σmin</th><th>τv / ks·τc</th><th>Settle</th><th>Mesh</th><th>Status</th></tr></thead>
        <tbody>
          {foundation.footings.slice(0, 80).map(f => (
            <tr key={f.tag} className="border-b border-[#F1ECE4]">
              <td className="font-mono">{f.tag}</td><td>{f.kind}{f.pedestalDropMm ? ` +${f.pedestalDropMm} drop` : ''}{f.piles?.length ? ` · ${f.piles.length} piles` : ''}</td>
              <td>{f.lengthMm} × {f.widthMm} × {f.depthMm}</td><td>{fmt(f.sigmaMaxKpa)} / {fmt(f.sigmaMinKpa)}</td>
              <td>{fmt(f.punchingTauVMpa, 3)} / {fmt(f.punchingCapacityMpa, 3)}</td><td>{f.settlementMm == null ? 'Unverified' : fmt(f.settlementMm) + ' mm'}</td><td>{f.bottomMesh.label}</td>
              <td className={f.status === 'PASS' ? 'text-emerald-700 font-semibold' : 'text-red-700 font-semibold'}>{f.status}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {foundation.shearWallTermination.length ? <p className="text-[11px]">Shear walls {foundation.shearWallTermination.map(w => w.wallTag).join(', ')} terminate on {foundation.shearWallTermination[0]!.terminatesOn}.</p> : null}
    </div>
  );
}

export function LeastMaterialPill({ lm }: { lm: Part2LeastMaterial }) {
  const optInstalled = lm.optimized.totals.installedCostInr ?? lm.optimized.totals.costInr;
  const matInr = lm.optimized.totals.materialCostInr;
  const labInr = lm.optimized.totals.labourCostInr;
  return (
    <div data-testid="least-material-comparison-pill" data-score={lm.optimized.score} data-feasible={String(lm.feasible)}
      className="pointer-events-auto rounded-full border border-emerald-400/60 bg-emerald-500/15 px-3 py-1 text-[11px] font-bold text-emerald-200 shadow-lg backdrop-blur-md">
      ⚡ {lm.comparisonPill} · {lm.optimized.concreteGrade}/{lm.optimized.steelGrade}D · SCWB {lm.optimized.scwbPassPct}% · max D/C {lm.optimized.maxMemberDc.toFixed(2)}
      {' · '}Installed ₹{Math.round(optInstalled).toLocaleString('en-IN')}
      {matInr != null && labInr != null ? ` (Mat ₹${Math.round(matInr).toLocaleString('en-IN')} + Lab ₹${Math.round(labInr).toLocaleString('en-IN')})` : ''}
    </div>
  );
}

export function PtSavingsComparisonPill({
  pt,
  ptComparison,
}: {
  pt: {
    ptBeamCount: number;
    totalStrandCount: number;
    totalTendonForceKn: number;
    concreteSavedPct: number;
    steelReductionPct: number;
    slabReductionMm: number;
  };
  ptComparison?: {
    enabled?: boolean;
    stresses?: { stressesPass: boolean };
    comparisonVsConventionalRcc?: {
      concreteSavingsPct: number;
      steelSavingsPct: number;
      floorDepthReductionMm: number;
    };
  };
}) {
  const cmp = ptComparison?.comparisonVsConventionalRcc;
  const concPct = cmp?.concreteSavingsPct ?? pt.concreteSavedPct;
  const steelPct = cmp?.steelSavingsPct ?? pt.steelReductionPct;
  const depthMm = cmp?.floorDepthReductionMm ?? pt.slabReductionMm;
  const stressPass = ptComparison?.stresses?.stressesPass ?? true;
  return (
    <div
      data-testid="pt-savings-comparison-pill"
      className="pointer-events-auto rounded-full border border-purple-400/60 bg-purple-950/90 px-3 py-1 text-[10.5px] font-bold text-purple-100 shadow-lg backdrop-blur-md whitespace-nowrap"
    >
      PT IS 1343 ({pt.ptBeamCount}B·{pt.totalStrandCount}S) · Concrete -{concPct}% · Steel -{steelPct}% · Depth -{depthMm}mm · Stress {stressPass ? 'PASS' : 'CHECK'}
    </div>
  );
}
