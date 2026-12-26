import React, { useEffect, useMemo, useState } from 'react';
import {
  DOOR_FINISH_CATALOG,
  DOOR_HARDWARE_CATALOG,
  DOOR_STYLE_CATALOG,
  DoorType,
  FURNITURE_CATEGORY_META,
  FURNITURE_STYLE_CATALOG,
  FURNITURE_SWATCH_CATALOG,
  getDefaultFurnitureStyleForKind,
  inferFurnitureCategory,
  SwingDirection,
  WINDOW_FRAME_CATALOG,
  WINDOW_GLASS_CATALOG,
  WINDOW_STYLE_CATALOG,
  WindowType,
  type Building,
  type CanonicalFurnitureItem,
  type Door,
  type DoorSubCategory,
  type FurnitureCategoryId,
  type Room,
  type Window,
} from '@ai-floor-planner/core';
import {
  Check,
  Copy,
  CopyCheck,
  DoorOpen,
  FlipHorizontal2,
  Layers,
  Paintbrush,
  RotateCw,
  Sofa,
  SquareDashedBottom,
  Trash2,
  X,
} from 'lucide-react';
import type { SelectedNodeInfo } from './ElementPropertiesInspector';

export interface InteriorCustomizerPanelProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
  readonly selectedNode: SelectedNodeInfo | null;
  readonly building?: Building;
  readonly activeFloorId?: string;
  readonly lockedRoomIds?: readonly string[];
  readonly onUpdateDoor: (doorId: string, updates: Partial<Door>) => void;
  readonly onUpdateWindow: (winId: string, updates: Partial<Window>) => void;
  readonly onUpdateRoom: (roomId: string, updates: Partial<Room>) => void;
  readonly onUpdateFurniture: (itemId: string, updates: Partial<CanonicalFurnitureItem>) => void;
  readonly onMoveWall?: (wallId: string, dxMm: number, dyMm: number) => void;
  readonly onDuplicateElement?: (elementId: string, elementType: string) => void;
  readonly onBulkApplyDoors: (updates: Partial<Door>) => void;
  readonly onBulkApplyWindows: (updates: Partial<Window>) => void;
  readonly onBulkApplyRoomType: (roomType: string, updates: Partial<Room>) => void;
  readonly onDeleteElement: (elementId: string, elementType: string) => void;
  readonly onSelectElement: (nodeId: string, nodeType: string, nodeData?: any) => void;
  readonly thumbnails?: Record<string, string>;
  readonly onRequestThumbnails?: (category: string) => void;
  readonly onNudgeElement?: (nodeId: string, dxM: number, dzM: number) => void;
  readonly onBulkApplyFurniture?: (kindFilter: string, updates: Partial<CanonicalFurnitureItem>) => void;
}

const FLOOR_SWATCHES = [
  { id: 'italian_marble', label: 'Italian Marble', hex: '#EDE8E0', accent: '#C6BEB2' },
  { id: 'herringbone_oak', label: 'Herringbone Oak', hex: '#C79B67', accent: '#9A6F3E' },
  { id: 'walnut_plank', label: 'Walnut Plank', hex: '#63412D', accent: '#3B261A' },
  { id: 'warm_travertine', label: 'Warm Travertine', hex: '#DDD1BD', accent: '#B8A890' },
  { id: 'slate_ceramic', label: 'Slate Ceramic', hex: '#464C54', accent: '#2D3238' },
  { id: 'terrazzo_lobby', label: 'Terrazzo', hex: '#DCD7CE', accent: '#9B9389' },
  { id: 'teak_deck', label: 'Teak Deck', hex: '#9D6C46', accent: '#6B462B' },
] as const;

const WALL_SWATCHES = [
  { id: 'warm_plaster', label: 'Warm Plaster', hex: '#EFEAE2' },
  { id: 'linen_greige', label: 'Linen Greige', hex: '#DDD5C9' },
  { id: 'sage_accent', label: 'Sage Accent', hex: '#8FA08E' },
  { id: 'terracotta_warm', label: 'Terracotta', hex: '#B76E54' },
  { id: 'fluted_oak', label: 'Fluted Oak', hex: '#B88E62' },
  { id: 'charcoal_modern', label: 'Charcoal', hex: '#343A42' },
] as const;

const DOOR_FILTER_PILLS: ReadonlyArray<{ id: 'all' | DoorSubCategory; label: string }> = [
  { id: 'all', label: 'All (24)' },
  { id: 'hinged', label: 'Hinged' },
  { id: 'double', label: 'Double' },
  { id: 'sliding', label: 'Sliding' },
  { id: 'glass', label: 'Glass' },
  { id: 'folding', label: 'Folding' },
];

export const InteriorCustomizerPanel: React.FC<InteriorCustomizerPanelProps> = ({
  isOpen,
  onClose,
  selectedNode,
  building,
  activeFloorId,
  lockedRoomIds,
  onUpdateDoor,
  onUpdateWindow,
  onUpdateRoom,
  onUpdateFurniture,
  onMoveWall,
  onDuplicateElement,
  onBulkApplyDoors,
  onBulkApplyWindows,
  onBulkApplyRoomType,
  onDeleteElement,
  onSelectElement,
  thumbnails,
  onRequestThumbnails,
  onNudgeElement,
  onBulkApplyFurniture,
}) => {
  const [doorSubFilter, setDoorSubFilter] = useState<'all' | DoorSubCategory>('all');
  const [furnCatTab, setFurnCatTab] = useState<FurnitureCategoryId>('sofa');
  const [wallDxInput, setWallDxInput] = useState<string>('400');
  const [wallDyInput, setWallDyInput] = useState<string>('0');

  const activeFloor = useMemo(
    () => building?.floors.find((f) => f.id === activeFloorId) ?? building?.floors[0],
    [building?.floors, activeFloorId],
  );

  const selectedType = selectedNode?.type || '';
  const selectedId = selectedNode?.id || '';
  const meta = selectedNode?.data?.metadata;
  const rawNodeType = String(selectedNode?.type || '').toLowerCase();
  const canonicalId =
    rawNodeType === 'item' || rawNodeType === 'furniture'
      ? (meta?.canonicalItemId ?? meta?.canonicalId ?? selectedId.replace(/^item_/, ''))
      : rawNodeType === 'door'
        ? (meta?.canonicalDoorId ?? meta?.canonicalId ?? selectedId.replace(/^door_/, ''))
        : rawNodeType === 'window'
          ? (meta?.canonicalWindowId ?? meta?.canonicalId ?? selectedId.replace(/^window_/, ''))
          : rawNodeType === 'wall'
            ? (meta?.canonicalWallId ?? meta?.canonicalId ?? selectedId.replace(/^wall_/, ''))
            : (meta?.canonicalRoomId ?? meta?.canonicalId ?? selectedId.replace(/^(door|window|zone|item|wall)_/, ''));

  const kind: 'door' | 'window' | 'room' | 'furniture' | 'wall' | 'empty' = useMemo(() => {
    if (!selectedNode) return 'empty';
    if (selectedType === 'door' || selectedId.startsWith('door_')) return 'door';
    if (selectedType === 'window' || selectedId.startsWith('window_')) return 'window';
    if (selectedType === 'zone' || selectedType === 'room' || selectedId.startsWith('zone_')) return 'room';
    if (selectedType === 'item' || selectedId.startsWith('item_')) return 'furniture';
    if (selectedType === 'wall' || selectedId.startsWith('wall_')) return 'wall';
    return 'empty';
  }, [selectedNode, selectedType, selectedId]);

  const liveRoom = useMemo(() => {
    if (kind !== 'room' || !activeFloor) return undefined;
    return activeFloor.rooms.find(
      (r) => r.id === canonicalId || `zone_${r.id.replace(/[^a-zA-Z0-9_-]/g, '_')}` === selectedId,
    );
  }, [kind, activeFloor, canonicalId, selectedId]);

  const liveDoor = useMemo(() => {
    if (kind !== 'door' || !activeFloor) return undefined;
    return activeFloor.doors.find(
      (d) => d.id === canonicalId || `door_${d.id.replace(/[^a-zA-Z0-9_-]/g, '_')}` === selectedId,
    );
  }, [kind, activeFloor, canonicalId, selectedId]);

  const liveWindow = useMemo(() => {
    if (kind !== 'window' || !activeFloor) return undefined;
    return activeFloor.windows.find(
      (w) => w.id === canonicalId || `window_${w.id.replace(/[^a-zA-Z0-9_-]/g, '_')}` === selectedId,
    );
  }, [kind, activeFloor, canonicalId, selectedId]);

  const liveItem = useMemo(() => {
    if (kind !== 'furniture' || !activeFloor?.furniture) return undefined;
    return activeFloor.furniture.find(
      (f) => f.id === canonicalId || `item_${f.id.replace(/[^a-zA-Z0-9_-]/g, '_')}` === selectedId,
    );
  }, [kind, activeFloor, canonicalId, selectedId]);

  const liveWall = useMemo(() => {
    if (kind !== 'wall' || !activeFloor?.walls) return undefined;
    return activeFloor.walls.find((w) => {
      const sanitized = w.id.replace(/[^a-zA-Z0-9_-]/g, '_');
      const pId = sanitized.startsWith('wall_') ? sanitized : `wall_${sanitized}`;
      return w.id === canonicalId || pId === selectedId || `wall_${sanitized}` === selectedId;
    });
  }, [kind, activeFloor, canonicalId, selectedId]);

  const wallStartPt =
    selectedNode?.data?.startPoint ??
    (Array.isArray(selectedNode?.data?.start)
      ? {
          x: Math.round(Number(selectedNode.data.start[0]) * 1000),
          y: Math.round(Number(selectedNode.data.start[1]) * 1000),
        }
      : undefined) ??
    liveWall?.startPoint;
  const wallEndPt =
    selectedNode?.data?.endPoint ??
    (Array.isArray(selectedNode?.data?.end)
      ? {
          x: Math.round(Number(selectedNode.data.end[0]) * 1000),
          y: Math.round(Number(selectedNode.data.end[1]) * 1000),
        }
      : undefined) ??
    liveWall?.endPoint;
  const isLockedWall = Boolean(
    liveWall &&
      (liveWall.type === 'external' ||
        String(liveWall.wallUse) === 'EXTERNAL' ||
        String(liveWall.wallUse) === 'EXTERIOR_WALL' ||
        String(liveWall.wallUse) === 'SHEAR_WALL' ||
        liveWall.loadBearing ||
        (liveWall.roomIds ?? []).some((rid) => lockedRoomIds?.includes(rid))),
  );

  useEffect(() => {
    if (kind === 'furniture') {
      const hint = String(
        liveItem?.styleId ||
          liveItem?.kind ||
          selectedNode?.data?.metadata?.styleId ||
          selectedNode?.data?.metadata?.kind ||
          selectedNode?.data?.name ||
          '',
      );
      setFurnCatTab(inferFurnitureCategory(hint));
    }
  }, [kind, liveItem?.styleId, liveItem?.kind, selectedNode?.id]);

  useEffect(() => {
    if (!isOpen || !onRequestThumbnails) return;
    if (kind === 'door') {
      const firstId = DOOR_STYLE_CATALOG[0]?.id ?? '';
      if (!thumbnails?.[firstId]) onRequestThumbnails('door');
    } else if (kind === 'window') {
      const firstId = WINDOW_STYLE_CATALOG[0]?.id ?? '';
      if (!thumbnails?.[firstId]) onRequestThumbnails('window');
    } else if (kind === 'furniture') {
      const firstId = FURNITURE_STYLE_CATALOG.find((s) => s.category === furnCatTab)?.id ?? '';
      if (!thumbnails?.[firstId]) onRequestThumbnails(furnCatTab);
    }
  }, [isOpen, kind, furnCatTab, onRequestThumbnails, thumbnails]);

  if (!isOpen) return null;

  const filteredDoorStyles =
    doorSubFilter === 'all'
      ? DOOR_STYLE_CATALOG
      : DOOR_STYLE_CATALOG.filter((s) => s.subCategory === doorSubFilter);

  const visibleFurnStyles = FURNITURE_STYLE_CATALOG.filter((s) => s.category === furnCatTab);

  const activeLabel =
    kind === 'room'
      ? liveRoom?.name || selectedNode?.data?.name || 'Room Surface'
      : kind === 'door'
        ? `Door · ${liveDoor?.category?.replace(/_/g, ' ') || selectedNode?.data?.name || canonicalId}`
        : kind === 'window'
          ? `Window · ${liveWindow?.category?.replace(/_/g, ' ') || canonicalId}`
          : kind === 'furniture'
            ? liveItem?.label || selectedNode?.data?.name || 'Furniture Element'
            : kind === 'wall'
              ? `Wall · ${liveWall?.id || canonicalId}`
              : 'Click any 3D element to customize';

  return (
    <aside
      data-testid="3d-customizer-panel"
      className="fixed top-[98px] right-3 bottom-20 w-[332px] z-30 rounded-2xl bg-[#161A20]/95 border border-white/15 text-slate-100 shadow-2xl backdrop-blur-xl flex flex-col overflow-hidden"
    >
      {/* Header */}
      <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between bg-white/5">
        <div className="flex items-center gap-2 min-w-0">
          <span className="p-1.5 rounded-lg bg-amber-500/20 text-amber-400">
            {kind === 'door' ? (
              <DoorOpen className="w-4 h-4" />
            ) : kind === 'window' ? (
              <SquareDashedBottom className="w-4 h-4" />
            ) : kind === 'furniture' ? (
              <Sofa className="w-4 h-4" />
            ) : (
              <Paintbrush className="w-4 h-4" />
            )}
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h3 data-testid="customizer-active-label" className="text-xs font-bold truncate text-white">
                {activeLabel}
              </h3>
              <span
                data-testid="customizer-active-kind"
                className="px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/40 text-[9px] font-bold uppercase text-amber-300 shrink-0"
              >
                {kind}
              </span>
            </div>
            <p className="text-[10px] text-slate-400 uppercase tracking-wider">
              {kind === 'room'
                ? 'Floors & Wall Finishes'
                : kind === 'door'
                  ? '24 Door Styles · 10 Finishes · Hardware'
                  : kind === 'window'
                    ? '12 Window Styles · Frames · Glass'
                    : kind === 'furniture'
                      ? '80 Parametric Styles · 12 Swatches'
                      : kind === 'wall'
                        ? 'Structural Check · Live 3D Wall Shift'
                        : 'Interactive 3D Inspector'}
            </p>
          </div>
        </div>
        <button
          type="button"
          data-testid="3d-customizer-close"
          onClick={onClose}
          className="p-1 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white transition cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
        {/* EMPTY PICKING GUIDE + QUICK FLOOR SELECTOR */}
        {kind === 'empty' && (
          <div className="space-y-3">
            <div className="p-3 rounded-xl bg-white/5 border border-white/10 text-xs text-slate-300 leading-relaxed">
              Click any <span className="text-amber-300 font-semibold">Sofa</span>,{' '}
              <span className="text-amber-300 font-semibold">Door</span>,{' '}
              <span className="text-amber-300 font-semibold">Window</span>, or{' '}
              <span className="text-amber-300 font-semibold">Room floor</span> in the 3D canvas to swap styles, colors, and finishes live.
            </div>
            {activeFloor && activeFloor.rooms.length > 0 && (
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-2 flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-sky-400" /> Quick Room Select
                </div>
                <div className="space-y-1 max-h-60 overflow-y-auto pr-1">
                  {activeFloor.rooms.slice(0, 12).map((room) => (
                    <button
                      key={room.id}
                      type="button"
                      onClick={() =>
                        onSelectElement(`zone_${room.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`, 'zone', {
                          id: `zone_${room.id}`,
                          type: 'zone',
                          name: room.name,
                          metadata: { canonicalRoomId: room.id, type: room.type, floorMaterial: room.floorMaterial },
                        })
                      }
                      className="w-full text-left px-2.5 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs flex items-center justify-between transition cursor-pointer"
                    >
                      <span className="truncate font-medium">{room.name}</span>
                      <span className="text-[10px] text-slate-400 capitalize">{String(room.type)}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {activeFloor && activeFloor.walls.length > 0 && (
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-2 flex items-center gap-1.5">
                  <SquareDashedBottom className="w-3.5 h-3.5 text-amber-400" /> Quick Wall Select
                </div>
                <div data-testid="3d-wall-list" className="space-y-1 max-h-52 overflow-y-auto pr-1">
                  {activeFloor.walls.slice(0, 20).map((wall) => {
                    const wallLocked =
                      wall.type === 'external' ||
                      String(wall.wallUse) === 'EXTERNAL' ||
                      String(wall.wallUse) === 'EXTERIOR_WALL' ||
                      String(wall.wallUse) === 'SHEAR_WALL' ||
                      wall.loadBearing ||
                      (wall.roomIds ?? []).some((rid) => lockedRoomIds?.includes(rid));
                    return (
                      <button
                        key={wall.id}
                        type="button"
                        data-testid={`3d-select-wall-${wall.id}`}
                        onClick={() => {
                          const sanitized = wall.id.replace(/[^a-zA-Z0-9_-]/g, '_');
                          const pascalWallId = sanitized.startsWith('wall_') ? sanitized : `wall_${sanitized}`;
                          onSelectElement(pascalWallId, 'wall', {
                            id: pascalWallId,
                            type: 'wall',
                            name: wall.id,
                            startPoint: wall.startPoint,
                            endPoint: wall.endPoint,
                            metadata: { canonicalWallId: wall.id, canonicalId: wall.id, thickness: wall.thickness },
                          });
                        }}
                        className="w-full text-left px-2.5 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs flex items-center justify-between gap-2 transition cursor-pointer"
                      >
                        <span className="truncate font-medium">{wall.id}</span>
                        <span className="text-[10px] text-slate-400 shrink-0">
                          {wallLocked ? 'Locked' : `${wall.thickness}mm`}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* WALL GEOMETRY EDITOR */}
        {kind === 'wall' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Wall Geometry
              </span>
              <button
                type="button"
                data-testid="3d-wall-back-btn"
                onClick={() => onSelectElement('', 'empty', null)}
                className="text-[10px] text-sky-400 hover:text-sky-300 underline cursor-pointer"
              >
                All Walls & Rooms
              </button>
            </div>
            <div
              data-testid="3d-wall-coords-readout"
              className="p-2.5 rounded-xl bg-white/5 border border-white/10 text-[11px] font-mono text-slate-200"
            >
              {wallStartPt && wallEndPt
                ? `(${Math.round(wallStartPt.x)}, ${Math.round(wallStartPt.y)}) -> (${Math.round(wallEndPt.x)}, ${Math.round(wallEndPt.y)}) mm`
                : 'Select a wall from this floor'}
            </div>
            {isLockedWall && (
              <div
                data-testid="3d-wall-lock-warning"
                className="p-2.5 rounded-xl bg-amber-500/15 border border-amber-400/40 text-[11px] text-amber-200 leading-relaxed"
              >
                Structural / perimeter / locked-room wall cannot be shifted in 3D. Select an unlocked interior partition wall.
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1 text-[10px] text-slate-400 font-semibold uppercase">
                Delta X (mm)
                <input
                  data-testid="3d-wall-dx-input"
                  type="number"
                  step={50}
                  value={wallDxInput}
                  disabled={isLockedWall}
                  onChange={(e) => setWallDxInput(e.target.value)}
                  className="rounded-lg bg-white/10 border border-white/15 px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-amber-400 disabled:opacity-50"
                />
              </label>
              <label className="flex flex-col gap-1 text-[10px] text-slate-400 font-semibold uppercase">
                Delta Y (mm)
                <input
                  data-testid="3d-wall-dy-input"
                  type="number"
                  step={50}
                  value={wallDyInput}
                  disabled={isLockedWall}
                  onChange={(e) => setWallDyInput(e.target.value)}
                  className="rounded-lg bg-white/10 border border-white/15 px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-amber-400 disabled:opacity-50"
                />
              </label>
            </div>
            <button
              type="button"
              data-testid="3d-wall-move-apply-btn"
              disabled={isLockedWall || !liveWall || !onMoveWall}
              onClick={() => {
                if (!liveWall || !onMoveWall) return;
                const dxMm = Math.round(Number(wallDxInput) || 0);
                const dyMm = Math.round(Number(wallDyInput) || 0);
                onMoveWall(liveWall.id, dxMm, dyMm);
              }}
              className="w-full py-2 px-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Apply Wall Shift in 3D Scene
            </button>
          </div>
        )}

        {/* ROOM CUSTOMIZER */}
        {kind === 'room' && (
          <>
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-2">Floor Material</div>
              <div className="grid grid-cols-2 gap-1.5">
                {FLOOR_SWATCHES.map((sw) => {
                  const current = liveRoom?.floorMaterial ?? selectedNode?.data?.metadata?.floorMaterial;
                  const active = current === sw.id;
                  return (
                    <button
                      key={sw.id}
                      type="button"
                      data-testid={`room-floor-${sw.id}`}
                      onClick={() => onUpdateRoom(canonicalId, { floorMaterial: sw.id })}
                      className={`flex items-center gap-2 p-2 rounded-xl border text-left transition cursor-pointer ${
                        active
                          ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                          : 'bg-white/5 border-white/10 hover:bg-white/10 text-slate-200'
                      }`}
                    >
                      <span
                        className="w-5 h-5 rounded-full border border-white/30 shrink-0 shadow-inner"
                        style={{ background: `linear-gradient(135deg, ${sw.hex} 0%, ${sw.accent} 100%)` }}
                      />
                      <span className="text-[11px] font-medium leading-tight truncate">{sw.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-2">Wall Finish</div>
              <div className="grid grid-cols-3 gap-2">
                {WALL_SWATCHES.map((sw) => {
                  const current = liveRoom?.wallMaterial ?? selectedNode?.data?.metadata?.wallMaterial;
                  const active = current === sw.id;
                  return (
                    <button
                      key={sw.id}
                      type="button"
                      data-testid={`room-wall-${sw.id}`}
                      onClick={() => onUpdateRoom(canonicalId, { wallMaterial: sw.id })}
                      className={`flex flex-col items-center gap-1.5 p-2 rounded-xl border transition cursor-pointer ${
                        active
                          ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                          : 'bg-white/5 border-white/10 hover:bg-white/10 text-slate-300'
                      }`}
                    >
                      <span
                        className="w-6 h-6 rounded-full border border-white/30 shadow"
                        style={{ backgroundColor: sw.hex }}
                      />
                      <span className="text-[10px] text-center leading-tight">{sw.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              data-testid="room-apply-all-btn"
              onClick={() =>
                onBulkApplyRoomType(String(liveRoom?.type || selectedNode?.data?.metadata?.type || 'living'), {
                  ...(liveRoom?.floorMaterial ? { floorMaterial: liveRoom.floorMaterial } : {}),
                  ...(liveRoom?.wallMaterial ? { wallMaterial: liveRoom.wallMaterial } : {}),
                })
              }
              className="w-full py-2 px-3 rounded-xl bg-sky-600/90 hover:bg-sky-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <CopyCheck className="w-3.5 h-3.5" />
              <span>Apply to All {String(liveRoom?.type || 'Matching').replace(/_/g, ' ')} Rooms</span>
            </button>
          </>
        )}

        {/* DOOR CUSTOMIZER — 24 STYLES + 10 FINISHES + 4 HARDWARE + SWING/OPEN/WIDTH */}
        {kind === 'door' && (
          <>
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Door Styles ({DOOR_STYLE_CATALOG.length})
                </span>
              </div>
              <div className="flex flex-wrap gap-1 mb-2">
                {DOOR_FILTER_PILLS.map((pill) => (
                  <button
                    key={pill.id}
                    type="button"
                    data-testid={`door-filter-${pill.id}`}
                    onClick={() => setDoorSubFilter(pill.id)}
                    className={`px-2 py-0.5 rounded-md text-[10px] font-semibold transition cursor-pointer ${
                      doorSubFilter === pill.id
                        ? 'bg-amber-500 text-slate-950'
                        : 'bg-white/5 hover:bg-white/10 text-slate-300'
                    }`}
                  >
                    {pill.label}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2 max-h-72 overflow-y-auto pr-1">
                {filteredDoorStyles.map((st) => {
                  const cur = liveDoor?.style ?? selectedNode?.data?.metadata?.doorStyle;
                  const active = cur === st.id;
                  const nextCanonicalType =
                    st.defaultPascalType === 'sliding' || st.defaultPascalType === 'pocket'
                      ? DoorType.Sliding
                      : st.defaultPascalType === 'double' || st.defaultPascalType === 'french'
                        ? DoorType.Double
                        : DoorType.Single;
                  const thumbSrc = thumbnails?.[st.id];
                  return (
                    <button
                      key={st.id}
                      type="button"
                      data-testid={`door-style-${st.id}`}
                      onClick={() =>
                        onUpdateDoor(canonicalId, {
                          style: st.id,
                          type: nextCanonicalType,
                          leafCount: st.leafCount,
                        })
                      }
                      className={`p-1.5 rounded-xl border text-left transition cursor-pointer flex flex-col ${
                        active
                          ? 'bg-[#2563EB]/20 border-[#2563EB] text-white font-semibold ring-1 ring-[#60A5FA]/60'
                          : 'bg-white/5 border-white/10 hover:bg-white/10 text-slate-200'
                      }`}
                    >
                      <div className="relative w-full h-[64px] rounded-lg bg-[#F8FAFC] overflow-hidden mb-1 flex items-center justify-center border border-slate-200/70">
                        {thumbSrc ? (
                          <img
                            data-testid={`thumb-${st.id}`}
                            src={thumbSrc}
                            alt={st.label}
                            className="w-full h-full object-contain"
                          />
                        ) : (
                          <span className="text-[9px] text-slate-400">Loading...</span>
                        )}
                        {active && (
                          <span className="absolute top-1 right-1 w-4 h-4 rounded-full bg-[#2563EB] text-white flex items-center justify-center shadow">
                            <Check className="w-2.5 h-2.5" />
                          </span>
                        )}
                      </div>
                      <span className="text-[10px] leading-tight truncate w-full">{st.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                Door Finish ({DOOR_FINISH_CATALOG.length})
              </div>
              <div className="grid grid-cols-5 gap-2">
                {DOOR_FINISH_CATALOG.map((fin) => {
                  const cur = liveDoor?.doorFinish ?? selectedNode?.data?.metadata?.doorFinish;
                  const active = cur === fin.id;
                  return (
                    <button
                      key={fin.id}
                      type="button"
                      data-testid={`door-finish-${fin.id}`}
                      onClick={() => onUpdateDoor(canonicalId, { doorFinish: fin.id, colorHex: fin.hex })}
                      className="flex flex-col items-center gap-1 cursor-pointer group"
                      title={fin.label}
                    >
                      <span
                        className={`w-7 h-7 rounded-full border-2 transition ${
                          active ? 'border-amber-400 scale-110' : 'border-white/25 group-hover:border-white/60'
                        }`}
                        style={{ backgroundColor: fin.hex }}
                      />
                      <span className="text-[9px] text-slate-300 text-center leading-tight line-clamp-1">
                        {fin.label.split(' ').slice(-1)[0]}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-2">Handle Metal (4)</div>
              <div className="grid grid-cols-2 gap-1.5">
                {DOOR_HARDWARE_CATALOG.map((hw) => {
                  const cur = liveDoor?.doorHardware ?? selectedNode?.data?.metadata?.doorHardware;
                  const active = cur === hw.id;
                  return (
                    <button
                      key={hw.id}
                      type="button"
                      data-testid={`door-hardware-${hw.id}`}
                      onClick={() => onUpdateDoor(canonicalId, { doorHardware: hw.id })}
                      className={`p-1.5 rounded-lg border text-[10px] flex items-center gap-1.5 cursor-pointer ${
                        active ? 'bg-amber-500/20 border-amber-400 text-amber-200' : 'bg-white/5 border-white/10 text-slate-300'
                      }`}
                    >
                      <span className="w-3.5 h-3.5 rounded-full border border-white/30 shrink-0" style={{ backgroundColor: hw.hex }} />
                      <span className="truncate">{hw.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Interactive Controls */}
            <div className="space-y-2 pt-1 border-t border-white/10">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  data-testid="door-flip-swing-btn"
                  onClick={() => {
                    const nextFlip = !(liveDoor?.flipSwing ?? Boolean(selectedNode?.data?.metadata?.flipSwing));
                    const nextDir =
                      (liveDoor?.swingDirection ?? SwingDirection.Inward) === SwingDirection.Inward
                        ? SwingDirection.Outward
                        : SwingDirection.Inward;
                    onUpdateDoor(canonicalId, { flipSwing: nextFlip, swingDirection: nextDir });
                  }}
                  className="flex-1 py-1.5 px-2.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <FlipHorizontal2 className="w-3.5 h-3.5 text-sky-400" />
                  <span>Flip Swing</span>
                </button>
                <span className="text-[10px] text-slate-400 font-mono">
                  {liveDoor?.width ?? Math.round((selectedNode?.data?.width ?? 0.9) * 1000)} mm
                </span>
              </div>

              <div>
                <div className="flex justify-between text-[10px] text-slate-400 mb-1">
                  <span>Open Preview Angle</span>
                  <span className="font-mono text-amber-300">
                    {liveDoor?.openAngleDeg ?? Number(selectedNode?.data?.metadata?.openAngleDeg ?? 0)}°
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={90}
                  step={5}
                  value={liveDoor?.openAngleDeg ?? Number(selectedNode?.data?.metadata?.openAngleDeg ?? 0)}
                  onChange={(e) => onUpdateDoor(canonicalId, { openAngleDeg: Number(e.target.value) })}
                  className="w-full accent-amber-400 cursor-pointer"
                />
              </div>

              <div>
                <div className="flex justify-between text-[10px] text-slate-400 mb-1">
                  <span>Door Width (750–2400mm)</span>
                  <span className="font-mono text-sky-300">
                    {liveDoor?.width ?? Math.round((selectedNode?.data?.width ?? 0.95) * 1000)} mm
                  </span>
                </div>
                <input
                  type="range"
                  min={750}
                  max={2400}
                  step={50}
                  value={liveDoor?.width ?? Math.round((selectedNode?.data?.width ?? 0.95) * 1000)}
                  onChange={(e) => onUpdateDoor(canonicalId, { width: Number(e.target.value) })}
                  className="w-full accent-sky-400 cursor-pointer"
                />
              </div>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                data-testid="door-apply-all-btn"
                onClick={() =>
                  onBulkApplyDoors({
                    ...(liveDoor?.style ? { style: liveDoor.style } : {}),
                    ...(liveDoor?.doorFinish ? { doorFinish: liveDoor.doorFinish } : {}),
                    ...(liveDoor?.doorHardware ? { doorHardware: liveDoor.doorHardware } : {}),
                  })
                }
                className="flex-1 py-2 px-3 rounded-xl bg-sky-600/90 hover:bg-sky-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <CopyCheck className="w-3.5 h-3.5" />
                <span>Apply to All Doors</span>
              </button>
              <button
                type="button"
                onClick={() => onDeleteElement(canonicalId, 'door')}
                className="p-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/40 text-rose-300 border border-rose-500/30 cursor-pointer"
                title="Delete Door"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </>
        )}

        {/* WINDOW CUSTOMIZER — 12 STYLES + 6 FRAMES + 4 GLASS TINTS */}
        {kind === 'window' && (
          <>
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                Window Styles ({WINDOW_STYLE_CATALOG.length})
              </div>
              <div className="grid grid-cols-2 gap-2 max-h-72 overflow-y-auto pr-1">
                {WINDOW_STYLE_CATALOG.map((st) => {
                  const cur = liveWindow?.style ?? selectedNode?.data?.metadata?.windowStyle;
                  const active = cur === st.id;
                  const nextType =
                    st.defaultPascalType === 'sliding'
                      ? WindowType.Sliding
                      : st.defaultPascalType === 'louvered'
                        ? WindowType.Ventilator
                        : st.defaultPascalType === 'fixed'
                          ? WindowType.Fixed
                          : WindowType.Casement;
                  const thumbSrc = thumbnails?.[st.id];
                  return (
                    <button
                      key={st.id}
                      type="button"
                      data-testid={`window-style-${st.id}`}
                      onClick={() =>
                        onUpdateWindow(canonicalId, {
                          style: st.id,
                          type: nextType,
                          windowMullions: st.mullions,
                        })
                      }
                      className={`p-1.5 rounded-xl border text-left transition cursor-pointer flex flex-col ${
                        active
                          ? 'bg-[#2563EB]/20 border-[#2563EB] text-white font-semibold ring-1 ring-[#60A5FA]/60'
                          : 'bg-white/5 border-white/10 hover:bg-white/10 text-slate-200'
                      }`}
                    >
                      <div className="relative w-full h-[64px] rounded-lg bg-[#F8FAFC] overflow-hidden mb-1 flex items-center justify-center border border-slate-200/70">
                        {thumbSrc ? (
                          <img
                            data-testid={`thumb-${st.id}`}
                            src={thumbSrc}
                            alt={st.label}
                            className="w-full h-full object-contain"
                          />
                        ) : (
                          <span className="text-[9px] text-slate-400">Loading...</span>
                        )}
                        {active && (
                          <span className="absolute top-1 right-1 w-4 h-4 rounded-full bg-[#2563EB] text-white flex items-center justify-center shadow">
                            <Check className="w-2.5 h-2.5" />
                          </span>
                        )}
                      </div>
                      <span className="text-[10px] leading-tight truncate w-full">{st.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                Frame Finish ({WINDOW_FRAME_CATALOG.length})
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {WINDOW_FRAME_CATALOG.map((fr) => {
                  const cur = liveWindow?.windowFrameFinish ?? selectedNode?.data?.metadata?.windowFrameFinish;
                  const active = cur === fr.id;
                  return (
                    <button
                      key={fr.id}
                      type="button"
                      data-testid={`window-frame-${fr.id}`}
                      onClick={() => onUpdateWindow(canonicalId, { windowFrameFinish: fr.id, colorHex: fr.hex })}
                      className={`flex items-center gap-1.5 p-1.5 rounded-lg border text-[10px] cursor-pointer ${
                        active ? 'bg-amber-500/20 border-amber-400 text-amber-200' : 'bg-white/5 border-white/10 text-slate-300'
                      }`}
                    >
                      <span className="w-3.5 h-3.5 rounded-full border border-white/30 shrink-0" style={{ backgroundColor: fr.hex }} />
                      <span className="truncate">{fr.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                Glass Tint ({WINDOW_GLASS_CATALOG.length})
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {WINDOW_GLASS_CATALOG.map((gl) => {
                  const cur = liveWindow?.windowGlassTint ?? selectedNode?.data?.metadata?.windowGlassTint;
                  const active = cur === gl.id;
                  return (
                    <button
                      key={gl.id}
                      type="button"
                      data-testid={`window-glass-${gl.id}`}
                      onClick={() => onUpdateWindow(canonicalId, { windowGlassTint: gl.id })}
                      className={`flex items-center gap-1.5 p-1.5 rounded-lg border text-[10px] cursor-pointer ${
                        active ? 'bg-amber-500/20 border-amber-400 text-amber-200' : 'bg-white/5 border-white/10 text-slate-300'
                      }`}
                    >
                      <span className="w-3.5 h-3.5 rounded-full border border-white/30 shrink-0" style={{ backgroundColor: gl.hex }} />
                      <span className="truncate">{gl.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="flex justify-between text-[10px] text-slate-400 mb-1">
                <span>Sill Height (100–1200mm)</span>
                <span className="font-mono text-sky-300">
                  {liveWindow?.sillHeight ?? Math.round((selectedNode?.data?.sillHeight ?? 0.9) * 1000)} mm
                </span>
              </div>
              <input
                type="range"
                min={100}
                max={1200}
                step={50}
                value={liveWindow?.sillHeight ?? Math.round((selectedNode?.data?.sillHeight ?? 0.9) * 1000)}
                onChange={(e) => onUpdateWindow(canonicalId, { sillHeight: Number(e.target.value) })}
                className="w-full accent-sky-400 cursor-pointer"
              />
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                data-testid="window-apply-all-btn"
                onClick={() =>
                  onBulkApplyWindows({
                    ...(liveWindow?.style ? { style: liveWindow.style } : {}),
                    ...(liveWindow?.windowFrameFinish ? { windowFrameFinish: liveWindow.windowFrameFinish } : {}),
                    ...(liveWindow?.windowGlassTint ? { windowGlassTint: liveWindow.windowGlassTint } : {}),
                  })
                }
                className="flex-1 py-2 px-3 rounded-xl bg-sky-600/90 hover:bg-sky-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <CopyCheck className="w-3.5 h-3.5" />
                <span>Apply to All Windows</span>
              </button>
              <button
                type="button"
                onClick={() => onDeleteElement(canonicalId, 'window')}
                className="p-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/40 text-rose-300 border border-rose-500/30 cursor-pointer"
                title="Delete Window"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </>
        )}

        {/* FURNITURE CUSTOMIZER — 8 CATEGORIES × 10 STYLES (80 MODELS) + 12 SWATCHES */}
        {kind === 'furniture' && (
          <>
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                Category ({FURNITURE_CATEGORY_META.length}) · {visibleFurnStyles.length} Styles
              </div>
              <div className="flex flex-wrap gap-1 mb-2">
                {FURNITURE_CATEGORY_META.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    data-testid={`furn-cat-${cat.id}`}
                    onClick={() => setFurnCatTab(cat.id)}
                    className={`px-2 py-0.5 rounded-md text-[10px] font-semibold transition cursor-pointer ${
                      furnCatTab === cat.id
                        ? 'bg-amber-500 text-slate-950'
                        : 'bg-white/5 hover:bg-white/10 text-slate-300'
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2 max-h-72 overflow-y-auto pr-1">
                {visibleFurnStyles.map((st) => {
                  const defaultForItem = getDefaultFurnitureStyleForKind(
                    String(liveItem?.kind || selectedNode?.data?.metadata?.kind || ''),
                  ).id;
                  const cur = liveItem?.styleId ?? selectedNode?.data?.metadata?.styleId ?? defaultForItem;
                  const active = cur === st.id;
                  const thumbSrc = thumbnails?.[st.id];
                  return (
                    <button
                      key={st.id}
                      type="button"
                      data-testid={`furniture-style-${st.id}`}
                      onClick={() =>
                        onUpdateFurniture(canonicalId, {
                          styleId: st.id,
                          label: st.label,
                        })
                      }
                      className={`p-1.5 rounded-xl border text-left transition cursor-pointer flex flex-col ${
                        active
                          ? 'bg-[#2563EB]/20 border-[#2563EB] text-white font-semibold ring-1 ring-[#60A5FA]/60'
                          : 'bg-white/5 border-white/10 hover:bg-white/10 text-slate-200'
                      }`}
                    >
                      <div className="relative w-full h-[64px] rounded-lg bg-[#F8FAFC] overflow-hidden mb-1 flex items-center justify-center border border-slate-200/70">
                        {thumbSrc ? (
                          <img
                            data-testid={`thumb-${st.id}`}
                            src={thumbSrc}
                            alt={st.label}
                            className="w-full h-full object-contain"
                          />
                        ) : (
                          <span className="text-[9px] text-slate-400">Loading...</span>
                        )}
                        {active && (
                          <span className="absolute top-1 right-1 w-4 h-4 rounded-full bg-[#2563EB] text-white flex items-center justify-center shadow">
                            <Check className="w-2.5 h-2.5" />
                          </span>
                        )}
                      </div>
                      <span className="text-[10px] leading-tight truncate w-full">{st.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                Upholstery & Finish ({FURNITURE_SWATCH_CATALOG.length})
              </div>
              <div className="grid grid-cols-4 gap-2">
                {FURNITURE_SWATCH_CATALOG.map((fin) => {
                  const cur = liveItem?.furnitureFinish ?? selectedNode?.data?.metadata?.furnitureFinish;
                  const active = cur === fin.id;
                  return (
                    <button
                      key={fin.id}
                      type="button"
                      data-testid={`furniture-swatch-${fin.id}`}
                      onClick={() => onUpdateFurniture(canonicalId, { furnitureFinish: fin.id, color: fin.hex })}
                      className={`flex flex-col items-center gap-1 p-1.5 rounded-lg border cursor-pointer ${
                        active ? 'bg-amber-500/20 border-amber-400 text-amber-200' : 'bg-white/5 border-white/10 text-slate-300'
                      }`}
                      title={fin.label}
                    >
                      <span className="w-5 h-5 rounded-full border border-white/30" style={{ backgroundColor: fin.hex }} />
                      <span className="text-[9px] text-center leading-tight line-clamp-1">{fin.label.split(' ')[0]}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="flex justify-between text-[10px] text-slate-400 mb-1">
                <span>Scale</span>
                <span className="font-mono text-sky-300">
                  {(liveItem?.scaleFactor ?? Number(selectedNode?.data?.metadata?.scaleFactor ?? 1)).toFixed(2)}x
                </span>
              </div>
              <input
                type="range"
                min={0.75}
                max={1.35}
                step={0.05}
                value={liveItem?.scaleFactor ?? Number(selectedNode?.data?.metadata?.scaleFactor ?? 1)}
                onChange={(e) => onUpdateFurniture(canonicalId, { scaleFactor: Number(e.target.value) })}
                className="w-full accent-sky-400 cursor-pointer"
              />
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                data-testid="furn-rotate-90-btn"
                onClick={() =>
                  onUpdateFurniture(canonicalId, {
                    rotationDeg: ((liveItem?.rotationDeg ?? 0) + 90) % 360,
                  })
                }
                className="py-1.5 px-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] flex items-center justify-center gap-1 cursor-pointer"
              >
                <RotateCw className="w-3.5 h-3.5 text-sky-400" />
                <span>90°</span>
              </button>
              <button
                type="button"
                data-testid="furn-duplicate-btn"
                onClick={() => onDuplicateElement?.(canonicalId, 'item')}
                className="py-1.5 px-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] flex items-center justify-center gap-1 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5 text-emerald-400" />
                <span>Duplicate</span>
              </button>
              <button
                type="button"
                data-testid="furn-delete-btn"
                onClick={() => onDeleteElement(canonicalId, 'item')}
                className="py-1.5 px-2 rounded-lg bg-rose-500/20 hover:bg-rose-500/40 border border-rose-500/30 text-rose-200 text-[11px] flex items-center justify-center gap-1 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete</span>
              </button>
            </div>

            {onNudgeElement && selectedNode?.id && (
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/10">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Nudge 10 cm</span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    data-testid="furn-nudge-left"
                    onClick={() => onNudgeElement(selectedNode.id, -0.1, 0)}
                    className="w-7 h-7 rounded-lg bg-white/5 hover:bg-white/15 border border-white/10 text-xs font-bold cursor-pointer"
                    title="Nudge Left 10cm"
                  >
                    ←
                  </button>
                  <button
                    type="button"
                    data-testid="furn-nudge-up"
                    onClick={() => onNudgeElement(selectedNode.id, 0, -0.1)}
                    className="w-7 h-7 rounded-lg bg-white/5 hover:bg-white/15 border border-white/10 text-xs font-bold cursor-pointer"
                    title="Nudge Forward 10cm"
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    data-testid="furn-nudge-down"
                    onClick={() => onNudgeElement(selectedNode.id, 0, 0.1)}
                    className="w-7 h-7 rounded-lg bg-white/5 hover:bg-white/15 border border-white/10 text-xs font-bold cursor-pointer"
                    title="Nudge Back 10cm"
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    data-testid="furn-nudge-right"
                    onClick={() => onNudgeElement(selectedNode.id, 0.1, 0)}
                    className="w-7 h-7 rounded-lg bg-white/5 hover:bg-white/15 border border-white/10 text-xs font-bold cursor-pointer"
                    title="Nudge Right 10cm"
                  >
                    →
                  </button>
                </div>
              </div>
            )}

            {onBulkApplyFurniture && (
              <button
                type="button"
                data-testid="furn-apply-similar-btn"
                onClick={() => {
                  const curStyle = liveItem?.styleId ?? selectedNode?.data?.metadata?.styleId;
                  const curFinish = liveItem?.furnitureFinish ?? selectedNode?.data?.metadata?.furnitureFinish;
                  onBulkApplyFurniture(String(liveItem?.kind || furnCatTab), {
                    ...(curStyle ? { styleId: curStyle } : {}),
                    ...(curFinish ? { furnitureFinish: curFinish } : {}),
                  });
                }}
                className="w-full py-2 px-3 rounded-xl bg-sky-600/90 hover:bg-sky-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                <CopyCheck className="w-3.5 h-3.5" />
                <span>Apply to Similar Items</span>
              </button>
            )}
          </>
        )}
      </div>
    </aside>
  );
};
