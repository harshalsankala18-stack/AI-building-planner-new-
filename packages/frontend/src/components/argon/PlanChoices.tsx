import { useRef, useState } from 'react';
import { residentialGraph, changed, type Building } from '@ai-floor-planner/core';

const number = (v: number | null | undefined) =>
  v == null || !Number.isFinite(v)
    ? '—'
    : v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export interface Choice {
  building: Building;
  hash: string;
  label: string;
  warnings: string[];
  regulatory: string;
  apply: () => void;
}
export interface ChoiceBatch {
  items: Choice[];
  pending: boolean;
  interrupted?: boolean;
  saving?: boolean;
  reasons: string[];
  more: (pinned: string[]) => void;
}

/** The worker provides complete, coordinated buildings. This view only projects them. */
export function PlanChoices({ batch, back }: { batch: ChoiceBatch; back: () => void }) {
  const [expanded, setExpanded] = useState<string>();
  const [dimensions, setDimensions] = useState(false);
  const drag = useRef<{ id: number; x: number; y: number; left: number; top: number }>();
  const focused = batch.items.find((item) => item.hash === expanded);
  const [index, setIndex] = useState(-1);
  const [zoom, setZoom] = useState(1);
  const [pins, setPins] = useState<string[]>([]);
  const floors = batch.items[0]?.building.floors ?? [];
  const picked =
    index < 0
      ? Math.max(
          0,
          floors.findIndex((f) => f.apartmentUnits?.length),
        )
      : index;
  const points = batch.items.flatMap((item) => item.building.floors[picked]?.boundary.points ?? []);
  const xs = points.map((p) => p.x),
    ys = points.map((p) => p.y);
  const x = Math.min(...xs) - 1200,
    y = Math.min(...ys) - 1200;
  const box = [x, y, Math.max(...xs) - x + 1200, Math.max(...ys) - y + 1200].join(' ');
  return (
    <div
      className="fixed inset-0 z-[200] overflow-auto bg-argon-bg p-5 text-argon-text"
      role="dialog"
      aria-label="Compare designs"
    >
      <div className="mx-auto max-w-6xl space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="mr-auto text-xl font-semibold">Compare floor plans · {batch.items.length} of 4</h2>
          <button disabled={batch.saving} onClick={back}>
            {batch.pending ? 'Cancel search' : 'Back to brief'}
          </button>
          <button
            disabled={batch.saving || batch.pending || pins.length === 4}
            className="rounded-lg border px-3 py-2 disabled:opacity-50"
            onClick={() => batch.more(pins)}
          >
            {batch.items.length ? 'Replace unpinned' : 'Retry within brief'}
          </button>
        </div>
        <p role="status" aria-live="polite">
          {batch.saving
            ? 'Saving the selected revision…'
            : batch.pending
              ? 'Searching for four plans…'
              : batch.interrupted
                ? 'Comparison interrupted. Review the notes below. Available plans remain selectable.'
              : batch.items.length < 4
                ? 'Search stopped with fewer than four qualifying plans. Review the checks below.'
                : 'Four layouts available for review.'}
        </p>
        <p className="text-xs">
          Same scale · S = stair · L = lift · Orange rings show door changes from A. Plans can share room boundaries.
        </p>
        {batch.reasons.length > 0 && (
          <details open={!batch.pending}>
            <summary>{batch.reasons.length} comparison notes</summary>
            {Array.from(new Set(batch.reasons)).map((m) => (
              <p key={m}>
                {m} · {batch.reasons.filter((r) => r === m).length}×
              </p>
            ))}
          </details>
        )}
        {batch.items.length > 1 && (
          <details>
            <summary>Compare apartment access</summary>
            {batch.items.flatMap((item, i) =>
              batch.items.slice(0, i).map((other, j) => {
                const n = changed(residentialGraph(item.building), residentialGraph(other.building));
                return (
                  <p key={i + '-' + j}>
                    {String.fromCharCode(65 + j)} / {String.fromCharCode(65 + i)} · {n} changed apartments
                    across distinct residential layouts
                  </p>
                );
              }),
            )}
          </details>
        )}
        {floors.length > 0 && (
          <div className="flex flex-wrap gap-4 items-center">
            <select
              aria-label="Floor"
              className="bg-argon-bg"
              value={picked}
              onChange={(e) => setIndex(Number(e.target.value))}
            >
              {floors.map((f, i) => (
                <option key={f.id} value={i}>
                  {f.name}
                </option>
              ))}
            </select>
            <label>
              Zoom{' '}
              <input
                type="range"
                min="1"
                max="3"
                step=".25"
                value={zoom}
                onChange={(e) => setZoom(Number(e.target.value))}
              />
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={dimensions} onChange={(e) => setDimensions(e.target.checked)} />
              Room spans
            </label>
            <button onClick={() => setZoom(1)}>Fit</button>
            {zoom > 1 && <span className="text-xs">Drag to pan</span>}
            {focused && (
              <button className="rounded-lg border px-3 py-2" onClick={() => setExpanded(undefined)}>
                Compare all
              </button>
            )}
          </div>
        )}
        {!focused && (
          <nav aria-label="Plan slots" className="sticky top-0 z-10 flex bg-argon-bg md:hidden">
            {['A', 'B', 'C', 'D'].map((s) => (
              <button
                className="flex-1 rounded border p-3"
                key={s}
                onClick={() => document.getElementById('slot-' + s)?.scrollIntoView({ block: 'center' })}
              >
                {s}
              </button>
            ))}
          </nav>
        )}
        <div className={focused ? 'grid grid-cols-1' : 'grid grid-cols-1 gap-4 md:grid-cols-2'}>
          {Array.from({ length: 4 }, (_, i) => batch.items[i]).map((item, i) => {
            const slot = String.fromCharCode(65 + i);
            if (!item)
              return focused ? null : (
                <section
                  key={slot}
                  id={'slot-' + slot}
                  data-plan-slot={slot}
                  className="min-h-52 rounded-xl border border-dashed border-argon-border p-4"
                >
                  <strong>{slot}</strong>
                  <p className="my-12 text-center text-sm">
                    {batch.pending ? 'Waiting for a verified plan' : 'No qualifying plan'}
                  </p>
                </section>
              );
            const b = item.building,
              f = b.floors[picked];
            if (!f || (focused && item !== focused)) return null;
            const reference=batch.items[0]?.building.floors[picked];
            const changes=new Set<string>();
            if(i>0 && reference){
              const before=new Map(reference.doors.map(d=>[d.id,d]));
              for(const d of f.doors){
                const old=before.get(d.id);
                if(!old || old.type!==d.type || [...d.connectsRooms].sort().join('|')!==[...old.connectsRooms].sort().join('|'))changes.add(d.id);
              }
            }
            const graph = residentialGraph(b);
            const accessCount = (key: string) =>
              graph.filter((g) => g.adjacency.split('|').includes(key)).length;
            const budget = b.metadata.areaAssessment?.floorBudgets?.find((entry) => entry.floorId === f.id);
            const corridor = f.rooms
              .filter((r) => r.type === 'corridor' && !r.openToSky)
              .reduce((sum, r) => sum + r.area, 0);
            const spans = f.rooms.map((r) => {
              const xs = r.boundary.points.map((p) => p.x),
                ys = r.boundary.points.map((p) => p.y);
              return {
                room: r,
                w: Math.max(...xs) - Math.min(...xs),
                h: Math.max(...ys) - Math.min(...ys),
                x: (Math.max(...xs) + Math.min(...xs)) / 2,
                y: (Math.max(...ys) + Math.min(...ys)) / 2,
              };
            });
            const rows = b.metadata.areaAssessment?.rows.filter((r) => r.floorId === f.id) ?? [];
            const pinned = pins.includes(item.hash);
            const stalls = b.floors.flatMap((floor) =>
              floor.rooms.filter(
                (room) => room.type === 'parking' && room.architecturalRole === 'PARKING_BAY',
              ),
            );
            const tagged = (kind: string) =>
              stalls.filter((r) => r.tags?.includes('parking:kind:' + kind)).length;
            const cars = b.metadata.areaAssessment?.parking?.cars.marked;
            const parkingNote = cars == null ? 'Floor markings only' : 'Parking assessment';
            return (
              <section
                id={'slot-' + slot}
                data-plan-slot={slot}
                className="min-w-0 rounded-xl border border-argon-border p-4"
                key={item.hash}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong>
                    {String.fromCharCode(65 + i)} · {item.label}
                  </strong>
                  <p className="basis-full text-xs">
                    {accessCount('kitchen-living')} with kitchen access from living ·{' '}
                    {accessCount('bedroom-living')} with bedroom access from living
                  </p>
                  {!focused && (
                    <button
                      className="ml-auto rounded-lg border px-2 py-1 text-sm"
                      onClick={() => setExpanded(item.hash)}
                    >
                      Enlarge
                    </button>
                  )}
                  <button
                    disabled={batch.saving || batch.pending}
                    aria-pressed={pinned}
                    onClick={() =>
                      setPins(pinned ? pins.filter((h) => h !== item.hash) : [...pins, item.hash])
                    }
                  >
                    {pinned ? 'Unpin' : 'Pin'}
                  </button>
                </div>
                <div
                  className={`my-3 overflow-auto rounded-lg bg-white ${focused ? 'h-[62vh]' : 'h-64'} ${zoom > 1 ? 'cursor-grab active:cursor-grabbing' : ''}`}
                  style={{ touchAction: zoom > 1 ? 'none' : 'auto' }}
                  onPointerDown={(e) => {
                    if (zoom <= 1 || e.button !== 0) return;
                    e.currentTarget.setPointerCapture(e.pointerId);
                    drag.current = {
                      id: e.pointerId,
                      x: e.clientX,
                      y: e.clientY,
                      left: e.currentTarget.scrollLeft,
                      top: e.currentTarget.scrollTop,
                    };
                  }}
                  onPointerMove={(e) => {
                    const start = drag.current;
                    if (!start || start.id !== e.pointerId || !e.currentTarget.hasPointerCapture(e.pointerId))
                      return;
                    e.currentTarget.scrollTo(
                      start.left + start.x - e.clientX,
                      start.top + start.y - e.clientY,
                    );
                  }}
                  onLostPointerCapture={() => {
                    drag.current = undefined;
                  }}
                >
                  <svg viewBox={box} width={zoom * 100 + '%'} height={zoom * 100 + '%'} aria-label={f.name}>
                    {f.rooms.map((r) => (
                      <polygon
                        key={r.id}
                        points={r.boundary.points.map((p) => p.x + ',' + p.y).join(' ')}
                        stroke="#334155"
                        strokeWidth={65}
                        fill={
                          r.type === 'staircase'
                            ? '#263f59'
                            : r.type === 'lift'
                              ? '#096b61'
                              : r.openToSky
                                ? 'white'
                                : r.unitId
                                  ? (['#9ed5e5', '#add5c3', '#f9cf95', '#efab79', '#cab6ea', '#e3d292'][
                                      f.apartmentUnits?.findIndex((u) => u.id === r.unitId) ?? 0
                                    ] ?? '#cbd5e1')
                                  : '#dae2eb'
                        }
                      />
                    ))}
                    {f.rooms
                      .filter((r) => r.type === 'staircase' || r.type === 'lift')
                      .map((r) => (
                        <text
                          key={r.id + '-label'}
                          x={r.x + r.width / 2}
                          y={r.y + r.height / 2}
                          fill="white"
                          textAnchor="middle"
                          dominantBaseline="middle"
                          fontWeight="bold"
                          fontSize={1150}
                        >
                          {r.type === 'lift' ? 'L' : 'S'}
                        </text>
                      ))}
                    {f.doors.map((d) => (
                      <g key={d.id}>
                        {changes.has(d.id)&&<circle cx={d.position.x} cy={d.position.y} r={410} fill="none" stroke="#b74408" strokeWidth={135}/>}
                        <circle cx={d.position.x} cy={d.position.y} r={165} fill="#0e516a" />
                      </g>
                    ))}
                    {dimensions &&
                      spans
                        .filter(
                          ({ room, w, h }) =>
                            room.unitId &&
                            !room.openToSky &&
                            w >= 2700 &&
                            h >= 2100 &&
                            room.boundary.points.length === 4,
                        )
                        .map(({ room, w, h, x, y }) => (
                          <text
                            key={room.id + '-span'}
                            x={x}
                            y={y}
                            textAnchor="middle"
                            dominantBaseline="middle"
                            fontSize={Math.min(390, w / 7.5)}
                            fill="#142b40"
                            stroke="white"
                            strokeWidth="70"
                            paintOrder="stroke"
                          >
                            {Math.round(w)} × {Math.round(h)}
                          </text>
                        ))}
                  </svg>
                </div>
                {dimensions && (
                  <p className="mb-2 text-xs">
                    Overall width × depth in mm along the plan axes. Clear usable spans can be smaller,
                    especially in angled rooms.
                  </p>
                )}
                {budget && (
                  <div className="my-3 rounded-lg border border-argon-border p-2 text-sm">
                    <strong>Floor total · {number(budget.carpetSqFt)} ft² carpet</strong>
                    <p>
                      {number(budget.builtUpSqFt)} ft² built-up · {number(budget.superBuiltUpSqFt)} ft² super
                      built-up
                    </p>
                    <p>
                      {number(budget.commonSqFt)} ft² common · {number(budget.loadingPct)}% loading
                    </p>
                    <p>{number(corridor / 92903.04)} ft² labelled corridors</p>
                  </div>
                )}
                {rows.map((r) => (
                  <p key={r.unitId} className="text-xs">
                    {r.unitId} · Carpet / built-up / super built-up{' '}
                    {[
                      r.measuredMm2.targetCarpetSqFt,
                      r.measuredMm2.targetBuiltUpSqFt,
                      r.measuredMm2.targetSuperBuiltUpSqFt,
                    ]
                      .map((a) => (a == null ? '—' : (a / 92903.04).toFixed(2)))
                      .join(' / ')}{' '}
                    ft²
                  </p>
                ))}
                <p className="text-xs my-2">
                  {parkingNote} · {cars ?? tagged('CAR_STALL')} marked cars · {tagged('BIKE_STALL')} marked
                  two-wheelers · {b.metadata.areaAssessment?.parking?.status ?? 'NOT_VERIFIED'}
                </p>
                <p className="text-xs">
                  Design score {b.qualityScore?.totalScore}/100 · Regulatory check · {item.regulatory}
                </p>
                {item.warnings.length > 0 && (
                  <details>
                    <summary>Design warnings · {item.warnings.length} categories</summary>
                    {item.warnings.map((issue) => (
                      <p key={issue} className="text-xs">
                        {issue.replaceAll('_', ' ')}
                      </p>
                    ))}
                  </details>
                )}
                <details>
                  <summary>Room schedule · {f.rooms.length}</summary>
                  {spans.map(({ room: r, w, h }) => (
                    <p key={r.id}>
                      {r.name} · {(r.area / 1e6).toFixed(2)} m²
                      {dimensions && ` · ${Math.round(w)} × ${Math.round(h)} mm`}
                    </p>
                  ))}
                </details>
                <button
                  className="mt-2 rounded-lg bg-argon-btn px-4 py-2 font-semibold text-white"
                  disabled={batch.saving || batch.pending}
                  onClick={item.apply}
                >
                  Use this plan
                </button>
              </section>
            );
          })}
        </div>
        <p className="text-sm">
          Drafts for comparison. Parking, structure and statutory approval require separate verification.
          Automated checks provide engineering design assistance and require verification by a licensed
          Architect/Engineer before municipal submission.
        </p>
      </div>
    </div>
  );
}
