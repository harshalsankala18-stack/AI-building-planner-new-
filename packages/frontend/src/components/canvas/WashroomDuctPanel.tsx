import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { RenderLayer, type Building, type Floor, type Point, type Room } from '@ai-floor-planner/core';
import { describeWashroomDucts, type WashroomDuct } from '@ai-floor-planner/planning-engine';
import { fitToView, renderFloor, worldToScreen } from '@ai-floor-planner/renderer';

type PanelProps = {
  building: Building;
  floor: Floor;
  onSwitchFloor?: (id: string) => void;
};

const labels = { adjacent: 'Adjacent duct', remote: 'Remote stack', unresolved: 'Unresolved' };
const width = 720, height = 410;

// Keep the CAD drawing and the highlighted geometry in the same viewport.
// Only draw the stored soil pipe when its actual endpoint is the assigned stack.
function DetailPlan({ building, floor, bath, duct, connection }: PanelProps & {
  bath: Room;
  duct?: Room;
  connection: WashroomDuct;
}) {
  const { position, stackId, widthMm, depthMm } = connection;
  const pipe = position && stackId ? building.mepEngineering?.floors.find(f => f.floorId === floor.id)
    ?.runs.find(r => {
      const end = r.points.at(-1);
      return r.kind === 'SP' && r.roomId === bath.id && end !== undefined &&
        end.x === position.x && end.y === position.y;
    }) : undefined;
  const points = [...bath.boundary.points, ...(duct?.boundary.points ?? []), ...(pipe?.points ?? [])];
  const xs = points.map(p => p.x), ys = points.map(p => p.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  const transform = fitToView({ x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y }, width, height, 54);
  const project = (path: readonly Point[]) => path.map(p => {
    const screen = worldToScreen(p, transform);
    return screen.x + ',' + screen.y;
  }).join(' ');
  const center = position && worldToScreen(position, transform);
  const svg = renderFloor(floor, building, transform, width, height, {
    showGrid: false, showDimensions: false, showRoomAreas: false, showRoomLabels: false,
    showNorthArrow: false, showScaleBar: false, showTitleBlock: false,
    layers: {
      [RenderLayer.Plot]: false, [RenderLayer.SiteZones]: false, [RenderLayer.Beams]: false,
      [RenderLayer.Columns]: false, [RenderLayer.Openings]: true, [RenderLayer.Walls]: true,
      [RenderLayer.Rooms]: true, [RenderLayer.Furniture]: true,
    },
  });
  return (
    <figure className="min-w-0">
      <div className="relative overflow-hidden rounded-md border border-argon-border bg-white"
        style={{ aspectRatio: width / height }}>
        <div aria-hidden className="absolute inset-0 [&>svg]:h-full [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: svg }} />
        <svg className="absolute inset-0 h-full w-full" viewBox={`0 0 ${width} ${height}`} role="img"
          aria-label={bath.name + ' · ' + labels[connection.status]}>
          <polygon data-bath-id={bath.id} points={project(bath.boundary.points)}
            stroke="#0369a1" strokeWidth={3} fill="#0ea5e9" fillOpacity={0.14} />
          {duct && <polygon data-duct-id={duct.id} points={project(duct.boundary.points)}
            stroke="#92400e" strokeWidth={3} fill="#f59e0b" fillOpacity={0.25} />}
          {pipe && <polyline data-soil-pipe-id={pipe.id} points={project(pipe.points)}
            stroke="#7e22ce" strokeWidth={3} fill="none" />}
          {stackId && center && widthMm && depthMm && <rect data-stack-id={stackId}
            x={center.x - widthMm * transform.scale / 2} y={center.y - depthMm * transform.scale / 2}
            width={widthMm * transform.scale} height={depthMm * transform.scale}
            stroke="#166534" strokeWidth={2.5} fill="#16a34a" fillOpacity={0.32} />}
        </svg>
      </div>
      <figcaption className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-medium">
        <span className="text-sky-800">■ Washroom</span>
        {duct && <span className="text-amber-800">■ Duct</span>}
        {stackId && <span className="text-green-800">■ Stack {widthMm} × {depthMm} mm</span>}
        {pipe && <span className="text-purple-800">━ Soil pipe</span>}
      </figcaption>
    </figure>
  );
}

export function WashroomDuctPanel({ building, floor, onSwitchFloor }: PanelProps) {
  const [selectedId, select] = useState('');
  const connections = useMemo(() => describeWashroomDucts(building, floor), [building, floor]);
  const rooms = new Map(floor.rooms.map(r => [r.id, r]));
  const index = Math.max(0, connections.findIndex(c => c.bathId === selectedId));
  const current = connections[index];
  const bath = current && rooms.get(current.bathId);
  const duct = current?.ductId ? rooms.get(current.ductId) : undefined;
  return (
    <section aria-label="Washroom duct details"
      className="absolute inset-0 z-30 cursor-default select-text overflow-auto bg-argon-bg px-4 pb-5 pt-14 text-xs text-argon-text">
      <div className="mx-auto max-w-4xl space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold">Washroom ducts</h2>
          {onSwitchFloor ? <select aria-label="Duct plan floor" value={floor.id} onChange={e => onSwitchFloor(e.target.value)}
            className="max-w-full rounded border border-argon-border px-2 py-1.5">
            {building.floors.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select> : <span>{floor.name}</span>}
        </div>
        {onSwitchFloor && floor.floorUse !== 'RESIDENTIAL' && building.floors.some(f => f.floorUse === 'RESIDENTIAL') &&
          <p className="text-argon-muted">Choose a residential floor above to inspect the flats.</p>}
        {current && bath ? <>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-argon-muted" aria-label="Washroom counts">
            {(['adjacent', 'remote', 'unresolved'] as const).map(status => (
              <span key={status}>{labels[status]} <strong>{connections.filter(c => c.status === status).length}</strong></span>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <select aria-label="Washroom" className="min-w-0 flex-1 rounded border border-argon-border px-2 py-2 font-semibold"
              value={bath.id} onChange={e => select(e.target.value)}>
              {connections.map((c, i) => <option key={c.bathId} value={c.bathId}>
                {i + 1}. {rooms.get(c.bathId)?.name} · {labels[c.status]}
              </option>)}
            </select>
            <button type="button" aria-label="Previous washroom" disabled={index === 0}
              className="rounded border border-argon-border bg-white p-2" onClick={() => select(connections[index - 1]!.bathId)}>
              <ChevronLeft size={15} />
            </button>
            <button type="button" aria-label="Next washroom" disabled={index === connections.length - 1}
              className="rounded border border-argon-border bg-white p-2" onClick={() => select(connections[index + 1]!.bathId)}>
              <ChevronRight size={15} />
            </button>
          </div>
          <p role="status" data-duct-status={current.status}>
            <strong className={current.status === 'adjacent' ? 'text-green-800' : 'text-amber-900'}>{labels[current.status]}</strong>
            {' · '}{current.status === 'unresolved'
              ? duct ? 'An adjacent duct exists. Its stack connection could not be verified.'
                : 'No verified stack connection or adjacent service duct on this revision.'
              : current.status === 'remote' ? 'The soil pipe reaches a stack away from this washroom.'
                : 'The soil pipe reaches a stack in the adjoining duct.'}
          </p>
          <DetailPlan building={building} floor={floor} bath={bath} duct={duct} connection={current} />
          {duct && <p>{duct.name} · {duct.width} × {duct.height} mm</p>}
          <p className="text-argon-muted">Read-only coordination view. Stack positions and pipe routes require engineering review.</p>
        </> : <p>No washrooms found on this floor.</p>}
      </div>
    </section>
  );
}
