import { useState } from 'react';
import { AREA_FIELDS, MM2_PER_SQ_FT, type AreaAssessment } from '@ai-floor-planner/core';

const labels = ['Carpet', 'Built-up', 'Super built-up'];
function StiltReport({frame:f}:{frame:import('@ai-floor-planner/core').StiltCoordination}) {
  const turns=f.bays.filter(r=>r.reverseEntry==='LEFT'||r.reverseEntry==='RIGHT');
  const gates=turns.flatMap(r=>r.gateTrial?[r.gateTrial]:[]);
  const access=f.access;
  return <div className="space-y-1 border-t border-slate-700 pt-2">
    <strong className="text-amber-200">Provisional frame · {f.status.replaceAll('_',' ')}</strong>
    <p>{f.columns} stilt columns · {f.beams} overhead beams · longest span {f.longestSpanMm??'unknown'} mm</p>
    <p>Storey {f.storeyMm??'unknown'} mm · deepest beam {f.beamDepthMm??'unknown'} mm</p>
    <p>Below beams {f.belowBeamMm??'unknown'} mm · minimum {f.requiredMm} mm · gap {f.shortfallMm??'unknown'} mm</p>
    <p>{turns.length} local reverse turns clear for the {f.trialCar.lengthMm} × {f.trialCar.widthMm} mm example car.</p>
    {access && <>
      <p>{access.walks.filter(w=>w.clear).length} of {access.walks.length} lift and stair routes clear for a {access.walkWidthMm} mm test width. Review the driveway crossing, gradients and door swings.</p>
      {access.turning && <p>{access.turning.spaces.filter(s=>s.clear).length} of {access.turning.spaces.length} foyer and lobby centres clear for a {access.turning.sideMm} mm test square before door swings.</p>}
      {access.approach && <p>Gate to entrance {access.approach.runMm} mm · {access.approach.groundToStiltMm===null?'Ground level unknown':'Stilt minus finished ground '+access.approach.groundToStiltMm+' mm'} · Gradient unverified.</p>}
      <p>{gates.length} gate-to-bay trials · {gates.filter(g=>g.entry==='REVERSE').length} need reverse entry at the gate. Return uses the same opening. Street turns and traffic direction need review.</p>
      <p>{access.emergency.approaches.filter(a=>a.clear).length} straight emergency vehicle approaches. Full fire access remains unverified.</p>
    </>}
    {f.issues.map(s=><p key={s} className="text-amber-200">{s}</p>)}
    <details><summary className="cursor-pointer">Bay and approach details</summary>
      <div className="max-h-32 overflow-auto">{f.bays.map(r=><p key={r.id}>{r.id} · {r.belowBeamMm===null?'No measured beam above':r.belowBeamMm+' mm'} · {r.reverseEntry.replaceAll('_',' ')}
        {r.gateTrial?' · '+r.gateTrial.gateId+' · '+r.gateTrial.entry:r.rearAxlePath?' · Gate path unverified':''}</p>)}</div>
    </details>
  </div>;
}
function display(n: number) {
  return n.toLocaleString('en-IN', { maximumFractionDigits: 5 });
}

const quantity = (mm2: number | null) => mm2 === null ? 'Unknown' : display(mm2 / MM2_PER_SQ_FT);

/** Read-only projection of the rejected model. Never load a rejected revision into the editor. */
export function DraftFloor({ building }: { building: import('@ai-floor-planner/core').Building }) {
  const floors = building.floors.filter(f => f.floorUse === 'RESIDENTIAL');
  const [index, setIndex] = useState(0);
  const floor = floors[index];
  if (!floor?.boundary.points.length) return null;
  const points = floor.boundary.points;
  const x = Math.min(...points.map(p => p.x));
  const y = Math.min(...points.map(p => p.y));
  const w = Math.max(...points.map(p => p.x)) - x;
  const h = Math.max(...points.map(p => p.y)) - y;
  const palette = ['#28627b','#685782','#276756','#8f5b38','#545d99','#984961'];
  return <div className="mx-4 mt-3 flex items-center gap-4 rounded-lg bg-slate-950 p-2">
    <svg role="img" aria-label="Draft room boundaries" className="h-40 w-1/2" viewBox={[x-100,y-100,w+200,h+200].join(' ')}>
      {floor.rooms.map(room => {
        const i = Number(room.unitId?.replace('flat_', '')) - 1;
        return <polygon key={room.id} points={room.boundary.points.map(p => p.x + ',' + p.y).join(' ')}
          stroke="#dbeafe" strokeWidth={Math.max(w,h)/360} fill={palette[i] ?? '#334155'}>
          <title>{room.name}</title>
        </polygon>;
      })}
    </svg>
    <div className="space-y-2 text-xs">
      <select aria-label="Draft floor" className="max-w-full rounded bg-slate-800 p-2" value={index} onChange={e=>setIndex(Number(e.target.value))}>
        {floors.map((f,i) => <option value={i} key={f.id}>{f.name.replaceAll('_',' ')}</option>)}
      </select>
      <div className="flex flex-wrap gap-2">{floor.apartmentUnits?.map(u => {
        const i = Number(u.id.replace('flat_','')) - 1;
        return <span className="rounded px-2 py-1" key={u.id} style={{backgroundColor:palette[i]}}>
          {String.fromCharCode(65+i)} · {u.unitType}</span>;
      })}</div>
      <p className="text-slate-400">Room boundaries · review only</p>
    </div>
  </div>;
}

export function ApartmentAreaReport({ report }: { report: AreaAssessment }) {
  return <section data-testid="apartment-area-report" className="space-y-3 p-4 text-slate-100">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h3 className="font-semibold">Apartment areas · sq ft</h3>
      <strong className={report.status === 'BLOCKED' ? 'text-rose-300' : 'text-sky-200'}>Area check · {report.status}</strong>
    </div>
    {report.outcome === 'NOT_VERIFIED' && <p className="text-xs text-amber-200">Measurement evidence is incomplete. Quantities below are provisional.</p>}
    {report.outcome === 'SEARCH_EXHAUSTED' && <p className="text-xs text-amber-200">This search found no exact fit. Other layouts may still work.</p>}
    <p className="text-xs text-slate-300">Each cell shows requested → measured and the signed difference. Exact checks use full precision. A dash means no target was set.</p>
    {report.issues.length > 0 && <ul className="text-xs text-amber-200">{report.issues.map((issue,i) => <li key={i}>{issue}</li>)}</ul>}
    {!!report.floorBudgets?.length && <details className="rounded-lg border border-slate-700 text-xs">
      <summary className="cursor-pointer p-3 font-medium text-sky-200">Floor loading · {display(report.floorBudgets[0]!.loadingPct)}% on the first measured floor</summary>
      <div className="max-h-48 space-y-2 overflow-auto px-3 pb-3 tabular-nums">
        {report.floorBudgets.map(b=><div key={b.floorId}>
          <p>{b.floorId} · {display(b.loadingPct)}% loading · {display(b.efficiencyPct)}% carpet efficiency</p>
          <p className="text-slate-300">Common {display(b.commonSqFt)} · Outdoor {display(b.outdoorSqFt)} · Other private {display(b.otherPrivateSqFt)} sq ft</p>
          {b.budgetSqFt!==null && <p className={b.status==='OVER_LIMIT'?'text-amber-200':'text-emerald-300'}>
            {b.maxLoadingPct}% limit · {display(b.budgetSqFt)} sq ft budget · {b.status==='OVER_LIMIT' ? display(b.excessSqFt!)+' sq ft over' : 'Within limit'}
          </p>}
        </div>)}
      </div>
    </details>}
    {report.parking && <div className="space-y-1 rounded-lg border border-slate-700 p-3 text-xs tabular-nums">
      <strong className="text-amber-200">Parking · {report.parking.status.replaceAll('_',' ')}</strong>
      {[report.parking.cars,report.parking.twoWheelers].map((p,i)=><p key={i}>
        {i?'Two-wheelers':'Cars'} · {p.marked} marked · Rule demand {p.required ?? 'unknown'} · Builder minimum {p.builderMinimum} · Gap {p.shortfall ?? 'unknown'}
      </p>)}
      <p>{report.parking.connectedIds.length} of {report.parking.markedIds.length} bays have a measured straight approach.</p>
      {report.parking.coordination && <StiltReport frame={report.parking.coordination}/>}
      <p className="text-slate-300">{report.parking.review.join(' ')}</p>
    </div>}
    <div className="max-h-[44vh] overflow-auto">
      <table className="w-full text-right text-xs tabular-nums">
        <thead className="sticky top-0 bg-slate-800"><tr><th className="p-2 text-left">Floor / flat</th>
          {labels.map(label => <th key={label} className="p-2">{label}</th>)}<th className="p-2">Result</th></tr></thead>
        <tbody>{report.rows.map((row,i) => <tr key={i} className="border-b border-slate-700">
          <th className="whitespace-nowrap p-2 text-left">{row.level} / {String.fromCharCode(64 + row.request.unitIndex)}
            <span className="block font-normal text-slate-400">{row.request.bhkType} · {row.request.priority}</span></th>
          {AREA_FIELDS.map(field => {
            const actual = row.measuredMm2[field];
            const delta = row.differencesSqFt[field];
            const measured = actual === null ? undefined : actual / MM2_PER_SQ_FT;
            return <td key={field} className="whitespace-nowrap p-2" title={measured?.toString()}>
              {row.request[field] ?? '—'} → {measured === undefined ? 'Unknown' : display(measured)}
              {delta !== undefined && <span className={delta === 0 ? 'block text-emerald-300' : 'block text-amber-200'}>
                {delta > 0 ? '+' : ''}{delta !== 0 && Math.abs(delta) < 0.00001 ? delta.toExponential(3) : display(delta)}
              </span>}
            </td>;
          })}
          <td className="p-2">{row.status}
            {!!row.measuredMm2.targetCarpetSqFt && !!row.measuredMm2.targetSuperBuiltUpSqFt &&
              <span className="block whitespace-nowrap text-slate-400">{display(100*(row.measuredMm2.targetSuperBuiltUpSqFt/row.measuredMm2.targetCarpetSqFt-1))}% loading</span>}
          </td>
        </tr>)}</tbody>
      </table>
    </div>
    {report.floors && report.floors.length > 0 && <details className="rounded-lg border border-slate-700 text-xs">
      <summary className="cursor-pointer p-3 font-medium text-sky-200">How each area was measured · {report.floors.length} floors</summary>
      <div className="max-h-64 space-y-3 overflow-auto px-3 pb-3">
        {report.floors.map(floor => <div key={floor.floorId} className="space-y-1 leading-relaxed">
          <p className="font-semibold">Floor {floor.level} · {floor.verified ? 'Measurements reconciled' : 'Review required'}</p>
          <p>Gross {quantity(floor.grossMm2)} · Voids {quantity(floor.voidMm2)} · Apartments {quantity(floor.builtUpMm2)} ·
            Common {quantity(floor.commonPoolMm2)} · Allocated {quantity(floor.attributedCommonMm2)} sq ft</p>
          <p className="text-slate-400">Residual {floor.deltaMm2} mm² · Unassigned {floor.unassignedMm2} mm² ·
            Overlap {floor.overlapMm2} mm² · Room / void conflict {floor.roomVoidOverlapMm2} mm²</p>
          {report.rows.filter(row => row.floorId === floor.floorId).map(row => {
            const b = row.breakdown;
            if (!b) return null;
            return <p key={row.unitId} className="border-t border-slate-700 pt-1 text-slate-200">
              <strong>{String.fromCharCode(64 + row.request.unitIndex)} · {row.request.areaId}</strong> ·
              Interior {quantity(b.usableInteriorMm2)} · Partitions {quantity(b.internalPartitionsMm2)} ·
              {b.clearInteriorMm2 != null && <span className="text-amber-200">
                {' '}Column projection {quantity(b.columnProjectionMm2 ?? null)} · Clear interior {quantity(b.clearInteriorMm2)} sq ft ·{' '}
              </span>}
              Outdoor {quantity(row.exclusiveOutdoorMm2)} · Boundary {quantity(b.boundaryMm2)} ·
              Excluded void {quantity(b.excludedVoidMm2)} · Common share {quantity(b.allocatedCommonMm2)} sq ft
            </p>;
          })}
        </div>)}
      </div>
    </details>}
    <p className="text-xs text-slate-400">Carpet includes internal partitions. Built-up excludes net voids inside apartment boundaries. Super built-up allocates the remaining non-void floor area in proportion to built-up area. These are planning measurements. Professional review is required.</p>
  </section>;
}
