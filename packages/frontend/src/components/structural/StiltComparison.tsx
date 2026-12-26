import { useEffect, useRef, useState } from 'react';

type Outcome = {
  grade:string;
  strategy:string;
  failedJoints:number;
  joints:number;
  longestSpanMm:number;
  spanScreen?:{id:string;floor:string;widthMm:number;depthMm:number;spanDepthDc:number};
  maxDc:number;
  crossings:number;
  twinGapMm2:number;
  riseMm:number;
  roofMm:number;
  treadMm:number;
  review:string[];
  vertical:{
    stairs:{minimumModelGapMm:number|null}[];
    lifts:unknown[];
    liftBeamContacts:number;
    review:string[];
    levels:{plinthHeightMm:number|null};
  };
  windowChanges:{openingId:string;oldWidthMm:number;oldHeightMm:number;widthMm:number;heightMm:number;sillMm:number}[];
  parking: { cars:{marked:number}; twoWheelers:{marked:number}; coordination:{belowBeamMm:number} };
  areas:{floorId:string; request:{unitIndex:number}; measuredMm2:{targetCarpetSqFt:number}; breakdown:{clearInteriorMm2:number}}[];
};
type VerticalSummary = { stairIssues:string[]; blockedStackCrossings:number; stackCrossings:number; liftBeamContacts:number };
type Comparison = {
  verticalReview?:{ before?:VerticalSummary; after?:VerticalSummary; exactFlats?:number; issues:string[]; review?:string[] };
  sourceRevisionHash?:string;
  status:'REVIEW_REQUIRED'|'BLOCKED';
  baseline?: Pick<Outcome,'grade'|'failedJoints'|'joints'|'longestSpanMm'|'maxDc'|'crossings'>;
  originalTwinGapMm2?:number;
  originalRoofMm?:number;
  originalRiseMm?:number;
  originalTreadMm?:number;
  conflicts?:Array<{openingId:string;beamId?:string;shortfallMm:number}>;
  selected?:Outcome;
  stats?:{screened:number; analysed:number};
  issues?:string[];
  rejected?:Record<string,number>;
};

const feet = (area:number) => (area/92903.04).toLocaleString('en-IN',{maximumFractionDigits:3});

export function StiltComparison({ compare, revision, sourceHash }: {
  sourceHash?:string;
  compare:(grades:boolean, heights:boolean, signal:AbortSignal, windows:boolean)=>Promise<Response>;
  revision:string;
}) {
  const [grades,setGrades] = useState(false);
  const [heights,setHeights] = useState(false);
  const [windows,setWindows] = useState(false);
  const [data,setData] = useState<Comparison>();
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const current = useRef<AbortController | null>(null);
  useEffect(() => {
    setGrades(false);
    setHeights(false);
    setWindows(false);
    setData(undefined);
    setError('');
    setBusy(false);
    return () => current.current?.abort();
  },[revision]);
  const start = async () => {
    current.current?.abort();
    const request = new AbortController();
    current.current = request;
    setError('');
    setData(undefined);
    setBusy(true);
    try {
      const response = await compare(grades,heights,request.signal,windows);
      const value = await response.json() as Comparison & {error?:{message?:string}};
      if (!response.ok || !['REVIEW_REQUIRED','BLOCKED'].includes(value.status)) {
        throw new Error(value.error?.message ?? 'Stilt comparison unavailable. Reload the current revision.');
      }
      if (sourceHash && value.sourceRevisionHash !== sourceHash) throw new Error('The comparison belongs to a different revision.');
      if (!request.signal.aborted) setData(value);
    } catch (e) {
      if (!request.signal.aborted) setError(e instanceof Error ? e.message : 'Comparison failed.');
    } finally {
      if (!request.signal.aborted) setBusy(false);
    }
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'stilt-comparison.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url),1000);
  };
  const vertical = data?.verticalReview;
  const best = data?.selected;
  const initial = data?.baseline;
  const gaps = best?.vertical.stairs.flatMap(s=>s.minimumModelGapMm==null?[]:[s.minimumModelGapMm]) ?? [];
  return <section className="my-2 space-y-2 rounded border border-[#D8D1C6] bg-white p-3 text-xs leading-relaxed" data-testid="stilt-study">
    <h4 className="font-semibold">Compare stilt layouts</h4>
    <p>Keep apartment areas, clear interiors and parking. The comparison leaves this project unchanged.</p>
    <label className="flex items-center gap-2"><input type="checkbox" checked={grades} disabled={busy}
      onChange={e => { setData(undefined); setGrades(e.target.checked); }} /> Include an M60 concrete trial</label>
    <label className="flex items-center gap-2"><input type="checkbox" checked={windows} disabled={busy}
      onChange={e => { setData(undefined); setWindows(e.target.checked); }} /> Try resizing windows at the original floor heights</label>
    <p>Keep sill heights and preserve opening area per room and window type. Daylight and ventilation need review.</p>
    <label className="flex items-center gap-2"><input type="checkbox" checked={heights} disabled={busy}
      onChange={e => { setData(undefined); setHeights(e.target.checked); }} /> Test taller residential floors to clear openings</label>
    <button type="button" onClick={start} disabled={busy} className="rounded bg-[#20483E] px-3 py-2 font-medium text-white disabled:opacity-60">
      {busy ? 'Checking alternatives…' : 'Compare supports'}
    </button>
    {error && <p role="alert" className="text-red-800">{error}</p>}
    {data && <div aria-live="polite" className="space-y-2">
      {vertical && <div className="space-y-1 rounded border border-[#D8D1C6] p-2" data-testid="vertical-review">
        <h5 className="font-semibold">Stairs and service shafts · Read-only trial</h5>
        {vertical.before && vertical.after && <>
          <p>Stair issues {vertical.before.stairIssues.length} → {vertical.after.stairIssues.length}. Blocked stack crossings {vertical.before.blockedStackCrossings} → {vertical.after.blockedStackCrossings} of {vertical.after.stackCrossings}.</p>
          <p>All {vertical.exactFlats} flat areas and parking unchanged. {vertical.after.liftBeamContacts} lift and beam contacts.</p>
        </>}
        {vertical.issues.map(issue => <p className="text-red-800" key={issue}>{issue}</p>)}
        <p>Separate from the support trials. Delivery remains blocked.</p>
      </div>}
      {data.stats && <p>{data.stats.screened} grids screened · {data.stats.analysed} trials checked</p>}
      {!!data.conflicts?.length && <details className="text-red-800">
        <summary className="cursor-pointer">{data.conflicts.length} opening conflicts in the original</summary>
        {data.conflicts.map((c,i)=><p key={i} className="break-all">{c.beamId} · {c.openingId} · {c.shortfallMm} mm</p>)}
      </details>}
      {data.issues?.map((msg,i) => <p key={i} className="text-red-800">{msg}</p>)}
      {data.status==='BLOCKED' && <p className="font-semibold text-red-800">Blocked. No changes saved.</p>}
      {best && initial && <>
        <p className="font-semibold text-amber-900">{best.strategy} · Professional review required</p>
        <table className="w-full text-left tabular-nums">
          <thead><tr><th>Check</th><th>Original</th><th>Trial</th></tr></thead>
          <tbody>
            <tr><td>Concrete</td><td>{initial.grade}</td><td>{best.grade}</td></tr>
            <tr><td>Storey (mm)</td><td>{data.originalRiseMm}</td><td>{best.riseMm}</td></tr>
            <tr><td>Roof level (mm)</td><td>{data.originalRoofMm}</td><td>{best.roofMm}</td></tr>
            <tr><td>Stair tread (mm)</td><td>{data.originalTreadMm?.toFixed(1)}</td><td>{best.treadMm?.toFixed(1)}</td></tr>
            <tr><td>Max D/C</td><td>{initial.maxDc}</td><td>{best.maxDc}</td></tr>
            <tr><td>Failed joints</td><td>{initial.failedJoints}/{initial.joints}</td><td>{best.failedJoints}/{best.joints}</td></tr>
            <tr><td>Crossings</td><td>{initial.crossings}</td><td>{best.crossings}</td></tr>
            <tr><td>Longest span (mm)</td><td>{initial.longestSpanMm}</td><td>{best.longestSpanMm}</td></tr>
            <tr><td>Largest clear area gap for equal carpets (sq ft)</td><td>{feet(data.originalTwinGapMm2 ?? 0)}</td><td>{feet(best.twinGapMm2)}</td></tr>
          </tbody>
        </table>
        {best.review.map(msg=><p key={msg} className="text-amber-900">{msg}</p>)}
        {best.spanScreen && <p>Longest member {best.spanScreen.id} on {best.spanScreen.floor} · {best.spanScreen.widthMm} × {best.spanScreen.depthMm} mm.
          {' '}Span/depth screen {best.spanScreen.spanDepthDc}. Serviceability unverified.</p>}
        <details>
          <summary className="cursor-pointer">{best.windowChanges.length} window changes · width × height in mm</summary>
          {best.windowChanges.map(w=><p key={w.openingId} className="break-all">{w.openingId} · {w.oldWidthMm} × {w.oldHeightMm} → {w.widthMm} × {w.heightMm} · sill {w.sillMm}</p>)}
        </details>
        <p>{best.vertical.liftBeamContacts} beam overlaps with lift outlines across {best.vertical.lifts.length} lift enclosures.</p>
        <details>
          <summary className="cursor-pointer">Stairs, lifts and site levels</summary>
          <p>Modelled stair gaps available for {gaps.length} of {best.vertical.stairs.length} runs.
            {gaps.length>0 && <> Smallest model gap {Math.floor(Math.min(...gaps))} mm.</>}</p>
          <p>Plinth above ground {best.vertical.levels.plinthHeightMm==null?'unknown':best.vertical.levels.plinthHeightMm+' mm'}</p>
          {best.vertical.review.map(msg=><p key={msg}>{msg}</p>)}
        </details>
        <p className="font-semibold">Delivery blocked pending review. No changes saved.</p>
        <p>{best.parking.cars.marked} cars · {best.parking.twoWheelers.marked} two-wheelers · {best.parking.coordination.belowBeamMm} mm headroom</p>
        <details><summary className="cursor-pointer">Check {best.areas.length} apartments</summary>
          {best.areas.map(r=><p key={r.floorId+'-'+r.request.unitIndex}>{r.floorId} · Flat {r.request.unitIndex} · {feet(r.measuredMm2.targetCarpetSqFt)} sq ft carpet · {feet(r.breakdown.clearInteriorMm2)} sq ft clear</p>)}
        </details>
      </>}
      {!!data.rejected && <details><summary className="cursor-pointer">Rejected trials</summary>
        {Object.entries(data.rejected).map(([reason,count])=><p key={reason}>{reason} ({count})</p>)}
      </details>}
      <button type="button" className="underline" onClick={download}>Download comparison JSON</button>
    </div>}
  </section>;
}
