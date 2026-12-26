import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Compass,
  PenTool,
  Redo2,
  RotateCcw,
  Ruler,
  Trash2,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import {
  importBearingTraverse,
  importDxfParcel,
  importGeoJsonParcel,
  importSurveyCsv,
  validateAndNormalizeParcel,
  type BearingLeg,
  type CanonicalParcelEdgeInput,
  type CanonicalParcelInput,
  type ParcelEdgeRole,
  type ParcelUnit,
  type Point,
} from '@ai-floor-planner/core';
import { computeParcelBuildableRegions } from '@ai-floor-planner/geometry-engine';

export type PlotEditorTab = 'rectangle' | 'draw' | 'survey' | 'import';

interface PlotEditorModalProps {
  readonly isOpen: boolean;
  readonly initialParcel?: CanonicalParcelInput;
  readonly initialWidthM: number;
  readonly initialDepthM: number;
  readonly initialSetbacksM: { front: number; rear: number; left: number; right: number };
  readonly onClose: () => void;
  readonly onApply: (parcel: CanonicalParcelInput | undefined, derived: { widthM: number; depthM: number; areaM2: number }) => void;
}

const SQFT_PER_M2 = 10.7639104167;

export const PlotEditorModal: React.FC<PlotEditorModalProps> = ({
  isOpen,
  initialParcel,
  initialWidthM,
  initialDepthM,
  initialSetbacksM,
  onClose,
  onApply,
}) => {
  const [tab, setTab] = useState<PlotEditorTab>(initialParcel ? 'draw' : 'rectangle');
  const [unit, setUnit] = useState<ParcelUnit>('m');
  const [orthoSnap, setOrthoSnap] = useState(true);

  const initialPts: Point[] = useMemo(() => {
    if (initialParcel?.outerMm?.length) {
      return initialParcel.outerMm.map((p) => (Array.isArray(p) ? { x: Number(p[0]), y: Number(p[1]) } : { x: p.x, y: p.y }));
    }
    const w = Math.max(1000, initialWidthM * 1000);
    const d = Math.max(1000, initialDepthM * 1000);
    return [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: d }, { x: 0, y: d }];
  }, [initialParcel, initialWidthM, initialDepthM]);

  type Edge = { id?: string; role: ParcelEdgeRole; setbackMm: number; roadWidthMm: number | null };
  type Draft = { points: Point[]; edges: Edge[]; survey: CanonicalParcelInput; north: number; confirmed: boolean };
  const plain = ():Edge => ({role:'other',setbackMm:2000,roadWidthMm:null});
  const base = useMemo<Draft>(() => {
    const n = initialParcel?.northVectorXY;
    const north = n ? Math.atan2('x' in n ? n.x : n[0], 'y' in n ? n.y : n[1])*180/Math.PI : 0;
    const edges = initialPts.map((_,i)=>{
      const j=(i+1)%initialPts.length;
      const e=initialParcel?.edges?.find(v=>(v.start===i && v.end===j)||(v.start===j && v.end===i));
      if (e) return {id:e.id,role:e.role??'other',setbackMm:e.setbackMm??e.testSetbackMm??2000,roadWidthMm:e.roadWidthMm??null};
      if(initialParcel) return plain();
      const m=[initialSetbacksM.rear,initialSetbacksM.right,initialSetbacksM.front,initialSetbacksM.left];
      return {...plain(),role:i===2?'primaryRoad' as const:'other' as const,setbackMm:m[i]!*1000, roadWidthMm:i===2?12000:null};
    });
    return {points:initialPts,edges,survey:initialParcel??{outerMm:initialPts,source:'quick_rectangle'},north,confirmed:!!initialParcel};
  },[initialParcel,initialPts,initialSetbacksM]);
  const [history,setHistory]=useState<Draft[]>([base]);
  const [histIdx,setHistIdx]=useState(0);
  const draft=history[histIdx]!;
  const {points:pts,edges:edgeMeta,north:northDeg}=draft;

  const [rectW, setRectW] = useState(String(initialWidthM));
  const [rectD, setRectD] = useState(String(initialDepthM));
  const [surveyLegs, setSurveyLegs] = useState<BearingLeg[]>([
    { length: initialWidthM, bearingDeg: 90 },
    { length: initialDepthM, bearingDeg: 0 },
    { length: initialWidthM, bearingDeg: 270 },
    { length: initialDepthM, bearingDeg: 180 },
  ]);
  const [importKind, setImportKind] = useState<'csv' | 'geojson' | 'dxf'>('csv');
  const [importText, setImportText] = useState('');
  const [importFallbackUnit, setImportFallbackUnit] = useState<ParcelUnit | ''>('');
  const [importCandidateIdx, setImportCandidateIdx] = useState<number>();
  const [importNotice, setImportNotice] = useState<string[]>([]);
  const [importHasError, setImportHasError] = useState(false);

  const [showSetbacks, setShowSetbacks] = useState(true);
  const pushDraft=(next:Draft)=>{
    setHistory([...history.slice(0,histIdx+1),next]);
    setHistIdx(histIdx+1);
    // A draft edit does not resolve an invalid or pending import.
  };
  const setNorthDeg=(north:number)=>pushDraft({...draft,north,confirmed:false});
  const setEdgeMeta=(update:(prev:Edge[])=>Edge[])=>pushDraft({...draft,edges:update(edgeMeta),confirmed:false});
  const pushPts=(next:Point[])=>{
    const edges=next.map((p,i)=>{
      const j=pts.indexOf(p);
      return j>=0 && pts[(j+1)%pts.length]===next[(i+1)%next.length] ? edgeMeta[j]! : plain();
    });
    pushDraft({...draft,points:next,edges,confirmed:false});
  };
  const replaceSurvey=(res:ReturnType<typeof importSurveyCsv>)=>{
    if (!res.parcel) return;
    const {source,units,crs,surveyCoordinates,originMm,holeRingsMm}=res.parcel;
    pushDraft({points:[...res.verticesMm], edges:res.verticesMm.map(plain),north:0,confirmed:false,
      survey:{outerMm:res.verticesMm,source,units,crs,surveyCoordinates,originMm,holeRingsMm,exclusions:[]}});
    setUnit(res.unit);
  };

  const canUndo = histIdx > 0;
  const canRedo = histIdx < history.length - 1;

  const builtEdges: CanonicalParcelEdgeInput[] = useMemo(
    () =>
      pts.map((_, i) => {
        const m = edgeMeta[i] ?? { role: 'other', setbackMm: 2000, roadWidthMm: null };
        return {
          id: m.id ?? 'edge-'+i,
          start: i,
          end: (i + 1) % pts.length,
          role: m.role,
          roadWidthMm: m.roadWidthMm,
          setbackMm: m.setbackMm,
        };
      }),
    [pts, edgeMeta],
  );

  const northRad = (northDeg * Math.PI) / 180;
  const parcelCandidate: CanonicalParcelInput = useMemo(
    () => ({
      ...draft.survey,
      version: 'B14-1',
      outerMm: pts,
      edges: builtEdges,
      northVectorXY: { x: Math.sin(northRad), y: Math.cos(northRad) },
      units: draft.survey.units ?? unit,
    }),
    [pts, draft.survey, builtEdges, northRad, unit],
  );

  const validation = useMemo(() => validateAndNormalizeParcel(parcelCandidate), [parcelCandidate]);
  const buildable = useMemo(() => {
    if (!validation.valid || !validation.parcel) return null;
    try {
      return computeParcelBuildableRegions(validation.parcel);
    } catch {
      return null;
    }
  }, [validation]);

  if (!isOpen) return null;

  const scaleToUnit = unit === 'mm' ? 1 : unit === 'ft' ? 1 / 304.8 : 1 / 1000;
  const fmtLen = (mm: number) => `${(mm * scaleToUnit).toFixed(unit === 'mm' ? 0 : 2)} ${unit}`;

  // SVG viewport math (auto-fit parcel + 15% padding)
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const minX = Math.min(...(xs.length ? xs : [0]));
  const maxX = Math.max(...(xs.length ? xs : [20000]));
  const minY = Math.min(...(ys.length ? ys : [0]));
  const maxY = Math.max(...(ys.length ? ys : [20000]));
  const pad = Math.max(maxX - minX, maxY - minY, 10000) * 0.16;
  const vbW = maxX - minX + 2 * pad;
  const vbH = maxY - minY + 2 * pad;
  const toSvg = (p: Point) => ({ x: p.x - minX + pad, y: maxY - p.y + pad });
  const fromSvgClient = (svg: SVGSVGElement, clientX: number, clientY: number): Point => {
    const transform=svg.getScreenCTM();
    if(!transform) throw new Error('Plot preview is unavailable');
    const {x:sx,y:sy}=new DOMPoint(clientX,clientY).matrixTransform(transform.inverse());
    let x = Math.round((sx + minX - pad) / 500) * 500;
    let y = Math.round((maxY - (sy - pad)) / 500) * 500;
    if (orthoSnap && pts.length > 0) {
      const prev = pts[pts.length - 1]!;
      if (Math.abs(x - prev.x) < 1500) x = prev.x;
      if (Math.abs(y - prev.y) < 1500) y = prev.y;
    }
    return { x, y };
  };

  const handleCanvasClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (tab !== 'draw') return;
    const pt = fromSvgClient(e.currentTarget, e.clientX, e.clientY);
    pushPts([...pts, pt]);

  };

  const runSurveyTraverse = () => {
    const res = importBearingTraverse(surveyLegs, unit);
    setImportNotice([...res.errors, ...res.warnings]);
    setImportHasError(!res.ok || res.errors.length > 0);
    if (res.ok && res.verticesMm.length >= 3) {
      replaceSurvey(res);
      if (res.warnings.length > 0) setImportNotice([...res.warnings]);
    }
  };

  const runImportParse = () => {
    if(importKind==='csv' && !importFallbackUnit){setImportHasError(true);setImportNotice(['Select the CSV coordinate unit.']);return;}
    const res =
      importKind === 'csv'
        ? importSurveyCsv(importText, importFallbackUnit || undefined)
        : importKind === 'geojson'
          ? importGeoJsonParcel(importText, importCandidateIdx)
          : importDxfParcel(importText, { fallbackUnit: importFallbackUnit || undefined, selectedIndex: importCandidateIdx });
    setImportNotice([...res.errors, ...res.warnings]);
    setImportHasError(!res.ok || res.errors.length > 0);
    if (res.ok && res.verticesMm.length >= 3) {
      replaceSurvey(res);
      if (res.warnings.length > 0) setImportNotice([...res.warnings]);
    }
  };

  const applyQuickRect = () => {
    const w = Math.max(1, Number(rectW)) * 1000;
    const d = Math.max(1, Number(rectD)) * 1000;
    const points = [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: d }, { x: 0, y: d }];
    pushDraft({points, survey:{outerMm:points,source:"quick_rectangle",units:"m"},north:0,confirmed:false,edges:[
      { role: 'other', setbackMm: initialSetbacksM.rear * 1000, roadWidthMm: null },
      { role: 'other', setbackMm: initialSetbacksM.right * 1000, roadWidthMm: null },
      { role: 'primaryRoad', setbackMm: initialSetbacksM.front * 1000, roadWidthMm: 12000 },
      { role: 'other', setbackMm: initialSetbacksM.left * 1000, roadWidthMm: null },
    ]});
  };

  const offendingEdges = new Set(validation.issues.map((i) => i.edgeId).filter(Boolean));
  const canApply = validation.valid && validation.parcel !== undefined && !!buildable && !buildable.empty && !importHasError &&
    draft.confirmed && edgeMeta.filter(e=>e.role==='primaryRoad').length===1 &&
    edgeMeta.every(e=>!e.role.includes('Road') || (e.roadWidthMm??0)>0);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Interactive Plot Editor"
      data-testid="plot-editor-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-3 sm:p-5"
    >
      <div className="flex flex-col w-full max-w-6xl max-h-[92vh] rounded-2xl border border-argon-border bg-argon-bg text-argon-text shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 border-b border-argon-border bg-argon-surface">
          <div className="flex items-center gap-2.5">
            <PenTool className="w-4 h-4 text-argon-btn" />
            <h2 className="text-sm font-bold">Plot Geometry Editor</h2>
            <span className="text-[11px] text-argon-muted">Canonical mm · local survey draft</span>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex rounded-lg border border-argon-border overflow-hidden text-[11px]">
              {(['mm', 'm', 'ft'] as ParcelUnit[]).map((u) => (
                <button
                  key={u}
                  type="button"
                  onClick={() => setUnit(u)}
                  className={`px-2.5 py-1 font-semibold ${unit === u ? 'bg-argon-btn text-white' : 'text-argon-muted hover:text-argon-text'}`}
                >
                  {u}
                </button>
              ))}
            </div>
            <button type="button" onClick={onClose} aria-label="Close plot editor" className="p-1.5 rounded hover:bg-argon-border/40">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Mode Tabs */}
        <div className="flex flex-wrap items-center gap-1.5 px-5 py-2 border-b border-argon-border/60 bg-argon-surface/50">
          {([
            ['rectangle', 'Quick Rectangle', Ruler],
            ['draw', 'Draw My Plot', PenTool],
            ['survey', 'Enter Survey Measurements', Compass],
            ['import', 'Import Plot', Upload],
          ] as const).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              data-testid={`plot-tab-${id}`}
              onClick={() => setTab(id)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                tab === id ? 'bg-argon-btn text-slate-950' : 'bg-argon-bg border border-argon-border text-argon-muted hover:text-argon-text'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{label}</span>
            </button>
          ))}
          <div className="ml-auto flex items-center gap-1.5">
            <button type="button" disabled={!canUndo} onClick={() => setHistIdx((i) => Math.max(0, i - 1))} title="Undo" className="p-1.5 rounded border border-argon-border disabled:opacity-40">
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button type="button" disabled={!canRedo} onClick={() => setHistIdx((i) => Math.min(history.length - 1, i + 1))} title="Redo" className="p-1.5 rounded border border-argon-border disabled:opacity-40">
              <Redo2 className="w-3.5 h-3.5" />
            </button>
            <button type="button" onClick={() => { pushDraft(base); setImportNotice([]); setImportHasError(false); setImportText(""); }} title="Reset" className="p-1.5 rounded border border-argon-border">
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Main Body: Large Drafting Canvas + Concise Side Panel */}
        <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 min-h-0 overflow-hidden">
          <div className="lg:col-span-8 flex flex-col bg-slate-950/90 p-3 min-h-[320px]">
            <div className="flex items-center justify-between text-[11px] font-medium text-slate-200 mb-2">
              <div className="flex items-center gap-3">
                <label className="flex items-center gap-1 cursor-pointer">
                  <input type="checkbox" checked={showSetbacks} onChange={(e) => setShowSetbacks(e.target.checked)} />
                  Show setbacks
                </label>
                {tab === 'draw' && (
                  <label className="flex items-center gap-1 cursor-pointer">
                    <input type="checkbox" checked={orthoSnap} onChange={(e) => setOrthoSnap(e.target.checked)} />
                    Snap 500 mm / ortho
                  </label>
                )}
              </div>
              <span>{tab === 'draw' ? 'Click canvas to place vertices' : 'Live canonical preview'}</span>
            </div>

            <svg
              viewBox={`0 0 ${vbW} ${vbH}`}
              onClick={handleCanvasClick}
              data-testid="plot-editor-svg"
              className="w-full h-full flex-1 rounded-xl border border-argon-border/70 bg-slate-900 select-none cursor-crosshair"
            >
              {/* Buildable Envelope Regions */}
              {showSetbacks &&
                buildable?.regions.map((reg) => {
                  const d =
                    `M ${reg.outerMm.map((p) => { const s = toSvg(p); return `${s.x},${s.y}`; }).join(' L ')} Z ` +
                    reg.holeRingsMm.map((hr) => `M ${hr.map((p) => { const s = toSvg(p); return `${s.x},${s.y}`; }).join(' L ')} Z`).join(' ');
                  return (
                    <path
                      key={reg.id}
                      d={d}
                      fillRule="evenodd"
                      fill={reg.hasRoadAccess ? 'rgba(16,185,129,0.22)' : 'rgba(245,158,11,0.18)'}
                      stroke={reg.hasRoadAccess ? '#10b981' : '#f59e0b'}
                      strokeDasharray={`${pad * 0.08} ${pad * 0.06}`}
                      strokeWidth={vbW * 0.003}
                    />
                  );
                })}

              {validation.parcel?.holeRingsMm.map((ring,i)=><polygon key={'hole-'+i} fill="#6f3442" stroke="#fb7185" strokeWidth={vbW*.002}
                points={ring.map(toSvg).map(p=>p.x+','+p.y).join(' ')}/>)}
              {/* Parcel Edges */}
              {pts.map((a, i) => {
                const b = pts[(i + 1) % pts.length]!;
                const sa = toSvg(a);
                const sb = toSvg(b);
                const m = edgeMeta[i];
                const isOffending = offendingEdges.has(`E${i}`);
                const color = isOffending
                  ? '#f43f5e'
                  : m?.role === 'primaryRoad'
                    ? '#f59e0b'
                    : m?.role === 'secondaryRoad'
                      ? '#38bdf8'
                      : '#cbd5e1';
                const len = Math.hypot(b.x - a.x, b.y - a.y);
                return (
                  <g key={`edge_${i}`}>
                    <line x1={sa.x} y1={sa.y} x2={sb.x} y2={sb.y} stroke={color} strokeWidth={vbW * (m?.role?.includes('Road') ? 0.007 : 0.004)} />
                    <text
                      x={(sa.x + sb.x) / 2}
                      y={(sa.y + sb.y) / 2 - vbW * 0.012}
                      fill={color}
                      fontSize={vbW * 0.022}
                      textAnchor="middle"
                    >
                      E{i} {fmtLen(len)}
                    </text>
                  </g>
                );
              })}

              {/* Vertices */}
              {pts.map((p, i) => {
                const s = toSvg(p);
                return (
                  <circle key={`v_${i}`} cx={s.x} cy={s.y} r={vbW * 0.009} fill="#f8fafc" stroke="#0f172a" strokeWidth={vbW * 0.002} />
                );
              })}

              {/* North Arrow */}
              <g transform={`translate(${vbW - pad * 0.55}, ${pad * 0.55}) rotate(${northDeg})`}>
                <line x1={0} y1={pad * 0.2} x2={0} y2={-pad * 0.2} stroke="#f59e0b" strokeWidth={vbW * 0.004} />
                <polygon points={`0,${-pad * 0.28} ${-pad * 0.08},${-pad * 0.12} ${pad * 0.08},${-pad * 0.12}`} fill="#f59e0b" />
                <text x={0} y={-pad * 0.34} fill="#f59e0b" fontSize={vbW * 0.024} textAnchor="middle">N</text>
              </g>
            </svg>
          </div>

          {/* Right Concise Panel */}
          <div className="lg:col-span-4 border-l border-argon-border bg-argon-surface p-4 overflow-y-auto space-y-4 text-xs">
            {/* Live Readout */}
            <div className="rounded-xl border border-argon-border bg-argon-bg p-3 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-argon-text">Live Parcel Summary</span>
                {canApply ? (
                  <span className="flex items-center gap-1 text-emerald-400 font-semibold"><CheckCircle2 className="w-3.5 h-3.5" /> Valid</span>
                ) : (
                  <span className="flex items-center gap-1 text-rose-400 font-semibold"><AlertTriangle className="w-3.5 h-3.5" /> Needs Fix</span>
                )}
              </div>
              {validation.parcel ? (
                <div className="grid grid-cols-2 gap-1.5 text-[11px] pt-1">
                  <div>Gross: <b>{validation.parcel.outerAreaM2.toFixed(1)} m²</b></div>
                  <div>Net: <b>{validation.parcel.netParcelAreaM2.toFixed(1)} m²</b></div>
                  <div>Net sq ft: <b>{(validation.parcel.netParcelAreaM2 * SQFT_PER_M2).toFixed(0)}</b></div>
                  <div>Perimeter: <b>{fmtLen(validation.parcel.perimeterMm)}</b></div>
                  <div>Buildable: <b>{buildable ? `${buildable.totalBuildableAreaM2.toFixed(1)} m²` : '0 m²'}</b></div>
                  <div>Regions: <b>{buildable?.regions.length ?? 0}</b></div>
                </div>
              ) : (
                <div className="text-[11px] text-rose-300">Resolve boundary issues below before applying.</div>
              )}
              {validation.valid && !buildable && <p role="alert">Buildable area could not be computed. Check edges and setbacks.</p>}
              {buildable?.empty && (
                <div className="mt-1 rounded bg-rose-100 border border-rose-500 p-2 text-[11px] font-medium text-rose-950">
                  Setbacks consume the entire parcel (deficit: {buildable.minDeficitMm.toFixed(0)} mm on edges {buildable.limitingEdgeIds.join(', ')}).
                </div>
              )}
              {validation.issues.map((iss, i) => (
                <div key={i} className="rounded bg-rose-100 border border-rose-500 p-2 text-[11px] font-medium text-rose-950">
                  <b>{iss.code}</b>: {iss.message}
                </div>
              ))}
            </div>

            {/* Tab Controls */}
            {tab === 'rectangle' && (
              <div className="space-y-2.5">
                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="text-[11px] text-argon-muted">Width (m)</span>
                    <input value={rectW} onChange={(e) => setRectW(e.target.value)} type="number" className="w-full rounded border border-argon-border bg-argon-bg px-2 py-1" />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-argon-muted">Depth (m)</span>
                    <input value={rectD} onChange={(e) => setRectD(e.target.value)} type="number" className="w-full rounded border border-argon-border bg-argon-bg px-2 py-1" />
                  </label>
                </div>
                <button type="button" onClick={applyQuickRect} className="w-full rounded-lg bg-argon-btn text-white font-semibold py-1.5">
                  Update Rectangle
                </button>
              </div>
            )}

            {tab === 'draw' && (
              <div className="space-y-2">
                <div className="font-semibold">Vertices ({pts.length})</div>
                <div className="max-h-40 overflow-y-auto space-y-1">
                  {pts.map((p, i) => (
                    <div key={i} className="flex items-center justify-between gap-2 rounded bg-argon-bg px-2 py-1 text-[11px]">
                      <span>V{i}: ({fmtLen(p.x)}, {fmtLen(p.y)})</span>
                      <button
                        type="button"
                        aria-label={`Delete vertex V${i}`}
                        disabled={pts.length <= 3}
                        onClick={() => pushPts(pts.filter((_, idx) => idx !== i))}
                        className="text-rose-400 disabled:opacity-30"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {tab === 'survey' && (
              <div className="space-y-2">
                <div className="font-semibold">Bearings &amp; Distances ({unit})</div>
                {surveyLegs.map((leg, i) => (
                  <div key={i} className="grid grid-cols-5 gap-1 items-center">
                    <span className="text-[11px] text-argon-muted">L{i + 1}</span>
                    <input
                      type="number"
                      value={leg.length}
                      onChange={(e) => setSurveyLegs((ls) => ls.map((l, idx) => (idx === i ? { ...l, length: Number(e.target.value) } : l)))}
                      className="col-span-2 rounded border border-argon-border bg-argon-bg px-1.5 py-1"
                    />
                    <input
                      type="number"
                      value={leg.bearingDeg}
                      onChange={(e) => setSurveyLegs((ls) => ls.map((l, idx) => (idx === i ? { ...l, bearingDeg: Number(e.target.value) } : l)))}
                      className="col-span-2 rounded border border-argon-border bg-argon-bg px-1.5 py-1"
                    />
                  </div>
                ))}
                <div className="flex gap-2">
                  <button type="button" onClick={() => setSurveyLegs((ls) => [...ls, { length: 10, bearingDeg: 0 }])} className="flex-1 rounded border border-argon-border py-1">+ Leg</button>
                  <button type="button" onClick={runSurveyTraverse} className="flex-1 rounded bg-argon-btn text-white font-semibold py-1">Compute</button>
                </div>
              </div>
            )}

            {tab === 'import' && (
              <div className="space-y-2">
                <div className="flex gap-1.5">
                  {(['csv', 'geojson', 'dxf'] as const).map((k) => (
                    <button key={k} type="button" onClick={() => {setImportKind(k);setImportHasError(true);}} className={`flex-1 rounded py-1 font-semibold uppercase border ${importKind === k ? 'bg-argon-btn text-white border-argon-btn' : 'border-argon-border text-argon-muted'}`}>
                      {k}
                    </button>
                  ))}
                </div>
                <textarea
                  value={importText}
                  onChange={(e) => {setImportText(e.target.value); setImportHasError(true);}}
                  placeholder={importKind === 'csv' ? 'id,x,y\nP1,0,0\nP2,48,0\nP3,30,54\nP4,0,54' : `Paste ${importKind.toUpperCase()} content here...`}
                  className="w-full h-24 rounded border border-argon-border bg-argon-bg p-2 text-[11px] font-mono"
                />
                <div className="flex items-center gap-2">
                  <select value={importFallbackUnit} onChange={(e) => {setImportFallbackUnit(e.target.value as ParcelUnit);setImportHasError(true);}} className="rounded border border-argon-border bg-argon-bg px-2 py-1 text-[11px]">
                    <option value="">Declare units</option>
                    <option value="mm">mm</option>
                    <option value="m">m</option>
                    <option value="ft">ft</option>
                  </select>
                  <input type="number" min={0} value={importCandidateIdx ?? ''} onChange={(e) => {setImportCandidateIdx(e.target.value===''?undefined:Number(e.target.value));setImportHasError(true);}} title="Boundary index" className="w-16 rounded border border-argon-border bg-argon-bg px-2 py-1 text-[11px]" />
                  <button type="button" onClick={runImportParse} className="flex-1 rounded bg-argon-btn text-white font-semibold py-1">Parse Offline</button>
                </div>
              </div>
            )}

            {importNotice.length > 0 && (
              <div className="space-y-1">
                {importNotice.map((msg, i) => (
                  <div
                    key={i}
                    className={`rounded border p-2 text-[11px] font-medium ${
                      importHasError
                        ? 'bg-rose-100 border-rose-500 text-rose-950'
                        : 'bg-amber-100 border-amber-500 text-amber-950'
                    }`}
                  >
                    {msg}
                  </div>
                ))}
              </div>
            )}

            {importHasError && <div role="alert" className="text-xs">
              Finish importing the survey or discard the pending import before applying this boundary.
              <button type="button" className="underline ml-2" onClick={()=>{
                setImportHasError(false); setImportNotice([]); setImportText(''); setImportCandidateIdx(undefined);
              }}>Discard pending import</button>
            </div>}
            {/* North Angle */}
            <label className="flex items-center justify-between gap-2 text-[11px]">
              <span className="text-argon-muted">North rotation (°)</span>
              <input type="number" value={northDeg} onChange={(e) => setNorthDeg(Number(e.target.value))} className="w-20 rounded border border-argon-border bg-argon-bg px-2 py-1" />
            </label>

            {/* Per-edge Road & Setback Controls */}
            <div className="space-y-1.5">
              <div className="font-semibold">Edges &amp; Setbacks (m)</div>
              <p>Select one primary road. Check north, road widths and setbacks after editing.</p>
              <label><input type="checkbox" checked={draft.confirmed} onChange={e=>pushDraft({...draft,confirmed:e.target.checked})}/> I confirm the frontage and north direction</label>
              <div className="max-h-36 overflow-y-auto space-y-1">
                {pts.map((_, i) => {
                  const m = edgeMeta[i] ?? { role: 'other' as ParcelEdgeRole, setbackMm: 2000, roadWidthMm: null };
                  return (
                    <div key={i} className="grid grid-cols-12 gap-1 items-center text-[11px]">
                      <span className="col-span-2 font-semibold">E{i}</span>
                      <select
                        value={m.role}
                        onChange={(e) =>
                          setEdgeMeta((prev) =>
                            prev.map((x, idx) =>
                              idx === i ? { ...x, role: e.target.value as ParcelEdgeRole, roadWidthMm: e.target.value.includes('Road') ? 12000 : null } : x,
                            ),
                          )
                        }
                        className="col-span-6 rounded border border-argon-border bg-argon-bg px-1 py-0.5"
                      >
                        <option value="shared">Shared</option>
                        <option value="easement">Easement</option>
                        <option value="other">Side/Rear</option>
                        <option value="primaryRoad">Primary Road</option>
                        <option value="secondaryRoad">Secondary Road</option>
                      </select>
                      <input
                        type="number"
                        step="0.5"
                        value={m.setbackMm / 1000}
                        onChange={(e) =>
                          setEdgeMeta((prev) => prev.map((x, idx) => (idx === i ? { ...x, setbackMm: Math.max(0, Number(e.target.value)) * 1000 } : x)))
                        }
                        className="col-span-4 rounded border border-argon-border bg-argon-bg px-1 py-0.5"
                      />
                      {m.role.includes('Road') && <label className="col-span-12">Road width (m)
                        <input aria-label={'Road width E'+i} type="number" min="0" step="0.1" value={(m.roadWidthMm??0)/1000}
                          onChange={e=>setEdgeMeta(prev=>prev.map((v,j)=>j===i?{...v,roadWidthMm:1000*Number(e.target.value)}:v))}/>
                      </label>}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 border-t border-argon-border bg-argon-surface">
          <button
            type="button"
            onClick={() => {
              onApply(undefined, { widthM: initialWidthM, depthM: initialDepthM, areaM2: initialWidthM * initialDepthM });
              onClose();
            }}
            className="text-xs text-argon-muted hover:text-argon-text underline"
          >
            Use standard rectangle instead
          </button>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className="px-4 py-1.5 rounded-lg border border-argon-border text-xs font-semibold">
              Cancel
            </button>
            <button
              type="button"
              data-testid="plot-editor-apply"
              disabled={!canApply}
              onClick={() => {
                if (!validation.parcel) return;
                onApply(parcelCandidate, {
                  widthM: validation.parcel.bboxMm.width / 1000,
                  depthM: validation.parcel.bboxMm.height / 1000,
                  areaM2: validation.parcel.netParcelAreaM2,
                });
                onClose();
              }}
              className="px-4 py-1.5 rounded-lg bg-argon-btn text-white text-xs font-bold disabled:opacity-40"
            >
              Apply Plot Boundary
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
