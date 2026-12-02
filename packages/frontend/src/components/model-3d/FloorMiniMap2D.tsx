import React, { useMemo } from 'react';
import type { Floor, Room } from '@ai-floor-planner/core';
import type { WalkthroughTelemetryMessage } from '@ai-floor-planner/interop/bridge';

export interface FloorMiniMap2DProps {
  floor?: Floor;
  isolatedUnitId?: string | null;
  activeRoomId?: string | null;
  walkthroughTelemetry?: WalkthroughTelemetryMessage | null;
  walkthroughActive?: boolean;
  onJumpToRoom?: (room: Room) => void;
}

function getRoomColor(roomType: string, isActive: boolean, dimmed: boolean): { fill: string; stroke: string } {
  if (dimmed) return { fill: 'rgba(148, 163, 184, 0.16)', stroke: 'rgba(148, 163, 184, 0.35)' };
  if (isActive) return { fill: 'rgba(14, 165, 233, 0.42)', stroke: '#38BDF8' };
  const t = (roomType || '').toLowerCase();
  if (t.includes('kitchen') || t.includes('bath') || t.includes('toilet') || t.includes('wc')) {
    return { fill: 'rgba(56, 189, 248, 0.22)', stroke: 'rgba(125, 211, 252, 0.65)' };
  }
  if (t.includes('living') || t.includes('dining') || t.includes('hall')) {
    return { fill: 'rgba(245, 158, 11, 0.22)', stroke: 'rgba(252, 211, 77, 0.68)' };
  }
  if (t.includes('bed')) {
    return { fill: 'rgba(52, 211, 153, 0.2)', stroke: 'rgba(110, 231, 183, 0.62)' };
  }
  return { fill: 'rgba(226, 232, 240, 0.18)', stroke: 'rgba(203, 213, 225, 0.5)' };
}

export const FloorMiniMap2D: React.FC<FloorMiniMap2DProps> = ({
  floor,
  isolatedUnitId,
  activeRoomId,
  walkthroughTelemetry,
  walkthroughActive,
  onJumpToRoom,
}) => {
  const layout = useMemo(() => {
    const rooms = (floor?.rooms ?? []).filter((r) => r && r.spaceUse !== 'VOID');
    if (rooms.length === 0) return null;

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    const polys = rooms.map((r) => {
      const pts: Array<[number, number]> =
        r.boundary?.points && r.boundary.points.length >= 3
          ? r.boundary.points.map((p) => [p.x / 1000, p.y / 1000])
          : [
              [r.x / 1000, r.y / 1000],
              [(r.x + r.width) / 1000, r.y / 1000],
              [(r.x + r.width) / 1000, (r.y + r.height) / 1000],
              [r.x / 1000, (r.y + r.height) / 1000],
            ];
      let sx = 0;
      let sz = 0;
      for (const [px, pz] of pts) {
        minX = Math.min(minX, px);
        maxX = Math.max(maxX, px);
        minZ = Math.min(minZ, pz);
        maxZ = Math.max(maxZ, pz);
        sx += px;
        sz += pz;
      }
      return {
        room: r,
        pts,
        cx: sx / pts.length,
        cz: sz / pts.length,
      };
    });

    const pad = 0.8;
    minX -= pad;
    maxX += pad;
    minZ -= pad;
    maxZ += pad;
    const w = Math.max(4, maxX - minX);
    const d = Math.max(4, maxZ - minZ);
    return { polys, minX, minZ, w, d };
  }, [floor]);

  if (!layout) return null;

  const currentActiveRoomId = walkthroughTelemetry?.active ? walkthroughTelemetry.currentRoomId : activeRoomId;

  // Compute live camera dot + rotating 62° FOV cone polygon in SVG coordinates (meters)
  let fovPointsStr: string | null = null;
  let camDot: { x: number; z: number } | null = null;
  if (walkthroughActive && walkthroughTelemetry) {
    const cx = walkthroughTelemetry.x;
    const cz = walkthroughTelemetry.z;
    const yaw = walkthroughTelemetry.yawRad;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    const coneLen = Math.max(1.8, Math.min(layout.w, layout.d) * 0.26);
    const halfSpread = coneLen * Math.tan((31 * Math.PI) / 180);
    const tipLx = cx + fx * coneLen - rx * halfSpread;
    const tipLz = cz + fz * coneLen - rz * halfSpread;
    const tipRx = cx + fx * coneLen + rx * halfSpread;
    const tipRz = cz + fz * coneLen + rz * halfSpread;
    camDot = { x: cx, z: cz };
    fovPointsStr = `${cx.toFixed(2)},${cz.toFixed(2)} ${tipLx.toFixed(2)},${tipLz.toFixed(2)} ${tipRx.toFixed(2)},${tipRz.toFixed(2)}`;
  }

  return (
    <div
      data-testid="3d-floor-minimap"
      className="pointer-events-auto rounded-xl bg-[#131820]/90 border border-white/15 backdrop-blur-md shadow-2xl p-2 text-slate-100 select-none w-[178px]"
    >
      <div className="flex items-center justify-between text-[10px] font-semibold text-slate-300 mb-1 px-0.5">
        <span className="truncate">{floor?.name || 'Floor Plan'}</span>
        <span className="text-[9px] text-sky-400 uppercase tracking-wider">2D Map</span>
      </div>

      <svg
        viewBox={`${layout.minX.toFixed(2)} ${layout.minZ.toFixed(2)} ${layout.w.toFixed(2)} ${layout.d.toFixed(2)}`}
        className="w-full h-[112px] rounded-lg bg-slate-950/70 border border-white/10"
        preserveAspectRatio="xMidYMid meet"
      >
        {layout.polys.map(({ room, pts, cx, cz }) => {
          const isCurrent = Boolean(
            currentActiveRoomId &&
              (room.id === currentActiveRoomId || `zone_${room.id}` === currentActiveRoomId),
          );
          const dimmed = Boolean(isolatedUnitId && room.unitId && room.unitId !== isolatedUnitId);
          const { fill, stroke } = getRoomColor(room.type, isCurrent, dimmed);
          const pointsAttr = pts.map(([x, z]) => `${x.toFixed(2)},${z.toFixed(2)}`).join(' ');
          const shortName = (room.name || '').replace(/\s+/g, ' ').slice(0, 10);
          return (
            <g
              key={room.id}
              data-testid={`minimap-room-${room.id}`}
              onClick={() => onJumpToRoom?.(room)}
              className="cursor-pointer"
            >
              <polygon
                points={pointsAttr}
                fill={fill}
                stroke={stroke}
                strokeWidth={Math.max(0.08, layout.w * 0.008)}
              />
              <text
                x={cx}
                y={cz}
                textAnchor="middle"
                dominantBaseline="middle"
                fill={dimmed ? '#64748B' : '#E2E8F0'}
                fontSize={Math.max(0.45, Math.min(0.85, layout.w * 0.042))}
                fontWeight={isCurrent ? '700' : '500'}
              >
                {shortName}
              </text>
            </g>
          );
        })}

        {fovPointsStr && camDot && (
          <g data-testid="minimap-camera-fov">
            <polygon points={fovPointsStr} fill="rgba(56, 189, 248, 0.36)" stroke="#38BDF8" strokeWidth={0.08} />
            <circle cx={camDot.x} cy={camDot.z} r={Math.max(0.24, layout.w * 0.02)} fill="#F59E0B" stroke="#FFFFFF" strokeWidth={0.08} />
          </g>
        )}
      </svg>

      <div className="mt-1 text-[9px] text-slate-400 flex items-center justify-between px-0.5">
        <span>{walkthroughActive ? 'Click room to jump' : `${layout.polys.length} rooms`}</span>
        {walkthroughTelemetry?.active && walkthroughTelemetry.currentRoomName && (
          <span className="text-sky-300 font-medium truncate max-w-[82px]">
            {walkthroughTelemetry.currentRoomName}
          </span>
        )}
      </div>
    </div>
  );
};
