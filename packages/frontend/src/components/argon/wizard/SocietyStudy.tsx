import { useMemo, useState } from 'react';
import { validateAndNormalizeParcel, type BuildingShape, INDIAN_FLOOR_PLATES } from '@ai-floor-planner/core';
import {
  studySurfaceParking,
  societyOptions,
  type TowerBrief,
  estimateSocietyCapacity,
  freezeSocietyStudy,
  verifySocietyStudy,
} from '@ai-floor-planner/planning-engine';
import { useStudioStore } from '../../../stores/useStudioStore';

const shapes = [
  'rectangular',
  'curved_arc',
  'h_shape',
  'u_shape',
  'l_shape',
  't_shape',
  'cruciform_plus',
  ...Object.keys(INDIAN_FLOOR_PLATES),
];
export function SocietyStudy() {
  const { wizard: w, updateWizard } = useStudioStore();
  const pattern = w.studyPattern;
  const [capacity, setCapacity] = useState<{
    source: string;
    value: ReturnType<typeof estimateSocietyCapacity>;
  }>();
  const saved = w.studyCheckpoint;
  type Snapshot = { studyCars: number; studyPattern?: string; studyTowers: TowerBrief[] };
  const [undo, setUndo] = useState<Snapshot[]>([]);
  const [redo, setRedo] = useState<Snapshot[]>([]);
  const [paths, setPaths] = useState(true);
  const [drives, setDrives] = useState(true);
  const W = w.plotWidthM * 1000,
    H = w.plotDepthM * 1000;
  const parcel = useMemo(
    () =>
      validateAndNormalizeParcel(
        w.parcel ?? {
          outerMm: [
            [0, 0],
            [W, 0],
            [W, H],
            [0, H],
          ],
          edges: [0, 1, 2, 3].map((i) => {
            const front = ['North', 'East', 'South', 'West'].indexOf(w.roadFacing);
            const pos = (i + 4 - front) % 4;
            return {
              start: i,
              end: (i + 1) % 4,
              role: pos === 0 ? ('primaryRoad' as const) : ('other' as const),
              setbackMm:
                1000 *
                [
                  w.frontSetbackM,
                  w.rightSetbackM ?? w.sideSetbackM,
                  w.rearSetbackM,
                  w.leftSetbackM ?? w.sideSetbackM,
                ][pos]!,
              roadWidthMm: pos === 0 ? w.roadWidthM * 1000 : null,
            };
          }),
        },
      ).parcel,
    [w, W, H],
  );
  const count = w.studyTowers?.length ?? 3;
  const template = (i: number): TowerBrief => ({
    id: String.fromCharCode(65 + i),
    shape: w.buildingShape,
    storeys: w.floorsCount,
    homesPerFloor: w.flatsPerFloor,
    widthMm: 32000,
    depthMm: 25000,
  });
  const rows = Array.from({ length: count }, (_, i) => w.studyTowers?.[i] ?? template(i));
  const options = parcel ? societyOptions(parcel, rows) : [];
  const current = options.find((s) => s.pattern === pattern) ?? options[0];
  const cars = w.studyCars ?? 0;
  const validCars = Number.isInteger(cars) && cars >= 0 && cars <= 500;
  const parking =
    current && parcel && validCars && cars ? studySurfaceParking(parcel, current, cars) : undefined;
  const snap: Snapshot = { studyCars: cars, studyPattern: current?.pattern, studyTowers: rows };
  const locked = rows.some((r) => r.locked);
  function commit(next: Snapshot) {
    setUndo([...undo.slice(-39), snap]);
    setRedo([]);
    updateWizard(next);
  }
  const change = (i: number, patch: Partial<TowerBrief>) => {
    if (rows[i]?.locked && patch.locked !== false) return;
    commit({ ...snap, studyTowers: rows.map((r, j) => (i === j ? { ...r, ...patch } : r)) });
  };
  const b = parcel?.bboxMm;
  const capacitySource = JSON.stringify([parcel, rows[0]]);
  const compatible = useMemo(() => !!(parcel && saved && verifySocietyStudy(parcel, saved)), [parcel, saved]);
  const changed =
    saved &&
    ((saved.surfaceParking?.requested ?? 0) !== cars ||
      saved.plan.pattern !== current?.pattern ||
      JSON.stringify(saved.programme) !== JSON.stringify(rows));
  const action = 'rounded border border-argon-border px-2.5 py-2 font-medium disabled:opacity-50';
  function download() {
    if (!compatible || !saved) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(saved, null, 2)], { type: 'application/json' }));
    a.download = 'argon4-society-study.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  const xy = (points: readonly { x: number; y: number }[]) => points.map((p) => p.x + ',' + p.y).join(' ');
  return (
    <section className="space-y-3 rounded-xl border border-argon-border p-4 text-xs">
      <h3 className="font-semibold text-sm">Society massing study</h3>
      <p>
        Reserve envelopes and compare gate approaches. These studies stay in this wizard. Generate still
        creates a single building. Lobbies, parking, fire and step-free access are unverified.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={action}
          disabled={!parcel || !rows[0]}
          onClick={() =>
            parcel &&
            rows[0] &&
            setCapacity({ source: capacitySource, value: estimateSocietyCapacity(parcel, rows[0]) })
          }
        >
          Estimate with A
        </button>
        <button
          type="button"
          className={action}
          disabled={!validCars || !parcel || current?.status !== 'NOT_VERIFIED'}
          onClick={() => {
            if (!parcel || !current) return;
            const studyCheckpoint = freezeSocietyStudy(parcel, rows, current, cars);
            if (studyCheckpoint) updateWizard({ ...snap, studyCheckpoint });
          }}
        >
          Save study locally
        </button>
        <button
          type="button"
          className={action}
          disabled={!compatible || locked || !changed}
          onClick={() =>
            saved &&
            commit({
              studyCars: saved.surfaceParking?.requested ?? 0,
              studyPattern: saved.plan.pattern,
              studyTowers: saved.programme,
            })
          }
        >
          Restore saved study
        </button>
        <button type="button" className={action} disabled={!compatible} onClick={download}>
          Export saved JSON
        </button>
      </div>
      {capacity?.source === capacitySource && (
        <p role="status">
          {capacity.value
            ? 'Largest fit found for 1–12 copies of A at default offsets · ' +
              capacity.value.count +
              ' buildings · ' +
              capacity.value.plan.homes +
              ' homes · ' +
              capacity.value.plan.pattern
            : 'No complete approach layout found for 1–12 copies of A.'}{' '}
          Your building count is unchanged.
        </p>
      )}
      {saved && (
        <p role="status">
          {!compatible
            ? 'Saved study needs review. Its parcel or route checks have changed.'
            : (changed ? 'Unsaved edits · ' : 'Saved in this wizard · ') +
              saved.plan.pattern +
              ' · ' +
              saved.plan.homes +
              ' homes · ' +
              saved.plan.routes.length +
              ' approaches'}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <label>
          Surface car target for the whole site{' '}
          <input
            type="number"
            min={0}
            max={500}
            step={1}
            value={cars}
            className="w-20 rounded border border-argon-border bg-argon-bg p-1"
            onChange={(e) => commit({ ...snap, studyCars: Number(e.target.value) })}
          />
        </label>
        {!validCars && <span role="alert">Enter a whole number from 0 to 500.</span>}
        {parking && (
          <span role="status">
            {parking.bays.length} of {cars} bays drawn · {parking.shortfall} unplaced
            {parking.searchLimited ? ' · search limit reached' : ''} ·{' '}
            {parking.status === 'BLOCKED' ? 'Parking blocked' : 'Unverified'}
          </span>
        )}
      </div>
      {parking && (
        <p>
          Gold rectangles reserve 2.5 × 5 m beside a driveway. Demand, turning movements and accessible spaces
          still need review. These spaces are excluded from verified capacity.
        </p>
      )}
      <label>
        Number of buildings{' '}
        <select
          className="bg-argon-bg"
          disabled={locked}
          value={count}
          onChange={(e) =>
            commit({
              ...snap,
              studyTowers: Array.from({ length: Number(e.target.value) }, (_, i) => rows[i] ?? template(i)),
            })
          }
        >
          {Array.from({ length: 12 }, (_, i) => (
            <option key={i} value={i + 1}>
              {i + 1}
            </option>
          ))}
        </select>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={!undo.length}
          onClick={() => {
            setRedo([...redo, snap]);
            updateWizard(undo.at(-1)!);
            setUndo(undo.slice(0, -1));
          }}
        >
          Undo study
        </button>
        <button
          type="button"
          disabled={!redo.length}
          onClick={() => {
            setUndo([...undo, snap]);
            updateWizard(redo.at(-1)!);
            setRedo(redo.slice(0, -1));
          }}
        >
          Redo study
        </button>
        <label>
          <input type="checkbox" checked={paths} onChange={(e) => setPaths(e.target.checked)} /> Walking
          routes
        </label>
        <label>
          <input type="checkbox" checked={drives} onChange={(e) => setDrives(e.target.checked)} /> Driveways
        </label>
      </div>
      <p>
        Offsets follow the road edge and the inward direction. Locking a row holds its settings and the layout
        grid for this plot.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-left">
          <thead>
            <tr>
              {[
                'ID',
                'Shape',
                'Levels',
                'Flats / level',
                'Width m',
                'Depth m',
                'Along m',
                'Inward m',
                'Lock',
              ].map((k) => (
                <th key={k}>{k}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.id}>
                <td>{r.id}</td>
                <td>
                  <select
                    className="bg-argon-bg"
                    aria-label={'Shape ' + r.id}
                    disabled={r.locked}
                    value={r.shape}
                    onChange={(e) => change(i, { shape: e.target.value as BuildingShape })}
                  >
                    {shapes.map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </td>
                {(['storeys', 'homesPerFloor', 'widthMm', 'depthMm'] as const).map((k) => {
                  const scale = k.endsWith('Mm') ? 1000 : 1;
                  return (
                    <td key={k}>
                      <input
                        type="number"
                        aria-label={r.id + ' ' + k}
                        disabled={r.locked}
                        min={1}
                        step={scale === 1 ? 1 : 0.1}
                        className="w-16 bg-argon-bg p-1"
                        value={r[k] / scale}
                        onChange={(e) => change(i, { [k]: Math.round(scale * Number(e.target.value)) })}
                      />
                    </td>
                  );
                })}
                {(['offsetXmm', 'offsetYmm'] as const).map((key) => (
                  <td key={key}>
                    <input
                      type="number"
                      className="w-16 bg-argon-bg p-1"
                      aria-label={r.id + ' ' + key}
                      disabled={r.locked}
                      step={0.1}
                      value={(r[key] ?? 0) / 1000}
                      onChange={(e) => change(i, { [key]: Math.round(1000 * Number(e.target.value)) })}
                    />
                  </td>
                ))}
                <td>
                  <input
                    type="checkbox"
                    aria-label={'Lock building ' + r.id}
                    checked={!!r.locked}
                    onChange={(e) => change(i, { locked: e.target.checked })}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap gap-2">
        {options.map((s) => (
          <button
            key={s.pattern}
            type="button"
            aria-pressed={s === current}
            className="rounded border px-2 py-1 aria-pressed:bg-argon-btn aria-pressed:text-white"
            disabled={locked}
            onClick={() => commit({ ...snap, studyPattern: s.pattern })}
          >
            {s.pattern} · {s.reasons.length ? 'blocked' : s.homes + ' homes'}
          </button>
        ))}
      </div>
      {parcel && b && current ? (
        <>
          <svg
            className="w-full h-72 rounded-lg bg-white"
            aria-label="Society placement and planned approaches"
            viewBox={[b.x - 5000, b.y - 5000, b.width + 10000, b.height + 10000].join(' ')}
          >
            <polygon points={xy(parcel.outerMm)} stroke="#436254" strokeWidth={400} fill="#e8f0e5" />
            {[...parcel.holeRingsMm, ...parcel.exclusions.map((ex) => ex.ringMm)].map((p, i) => (
              <polygon key={i} points={xy(p)} fill="#e8b3a1" />
            ))}
            {current.routes
              .filter((r) => (r.mode === 'driveway' ? drives : paths))
              .map((r, i) => (
                <polyline
                  key={i}
                  points={xy(r.path)}
                  stroke={r.mode === 'driveway' ? '#94a3b8' : '#007963'}
                  strokeWidth={r.widthMm}
                  fill="none"
                />
              ))}
            {current.routes
              .filter((r) => (r.mode === 'driveway' ? drives : paths))
              .map((route, i) => (
                <g key={'arrival-' + i}>
                  {route.arrival.map((area, j) => (
                    <polygon
                      key={j}
                      points={xy(area.points)}
                      fill={route.mode === 'driveway' ? '#94a3b8' : '#007963'}
                    />
                  ))}
                </g>
              ))}
            {parking?.bays.map((bay) => (
              <polygon
                key={bay.id}
                data-bay={bay.id}
                points={xy(bay.boundary.points)}
                fill="#e9aa43"
                stroke="#815217"
                strokeWidth={90}
              >
                <title>
                  {bay.id} · Drive to {bay.drivewayTo}
                </title>
              </polygon>
            ))}
            {current.towers.map((t) => (
              <g key={t.id}>
                <polygon points={xy(t.footprint.points)} fill="#28465d" />
                {t.courts.map((c, i) => (
                  <polygon key={i} points={xy(c.points)} fill="#e8f0e5" />
                ))}
                <text
                  x={t.center.x}
                  y={t.center.y}
                  fill="white"
                  textAnchor="middle"
                  fontSize={Math.min(t.widthMm, t.depthMm) / 4}
                >
                  {t.id}
                </text>
              </g>
            ))}
          </svg>
          <p>
            Programme {current.homes} homes · {current.coverageM2.toFixed(1)} m² schematic coverage · Green
            walking routes {(current.walkingMm / 1000).toFixed(1)} m · Grey drives
          </p>
          {current.reasons.map((reason, i) => (
            <p key={i} role="alert">
              {reason}
            </p>
          ))}
        </>
      ) : (
        <p>Correct the plot boundary to compare site options.</p>
      )}
    </section>
  );
}
