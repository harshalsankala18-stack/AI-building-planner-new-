import React from 'react';
import type { Building, CanonicalFurnitureItem, Door, Room, Window } from '@ai-floor-planner/core';
import { DoorType, SwingDirection, WindowType } from '@ai-floor-planner/core';
import {
  Check,
  CopyCheck,
  DoorOpen,
  Layers,
  Paintbrush,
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
  readonly onUpdateDoor: (doorId: string, updates: Partial<Door>) => void;
  readonly onUpdateWindow: (winId: string, updates: Partial<Window>) => void;
  readonly onUpdateRoom: (roomId: string, updates: Partial<Room>) => void;
  readonly onUpdateFurniture: (itemId: string, updates: Partial<CanonicalFurnitureItem>) => void;
  readonly onBulkApplyDoors: (updates: Partial<Door>) => void;
  readonly onBulkApplyWindows: (updates: Partial<Window>) => void;
  readonly onBulkApplyRoomType: (roomType: string, updates: Partial<Room>) => void;
  readonly onDeleteElement: (elementId: string, elementType: string) => void;
  readonly onSelectElement: (nodeId: string, nodeType: string, nodeData?: any) => void;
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

const DOOR_STYLES = [
  { id: 'flush_timber', label: 'Flush Timber', type: DoorType.Single },
  { id: 'paneled_classic', label: 'Paneled Classic', type: DoorType.Single },
  { id: 'french_double_glass', label: 'French Double Glass', type: DoorType.Double },
  { id: 'sliding_glass_patio', label: 'Sliding Glass Patio', type: DoorType.Sliding },
  { id: 'arch_framed', label: 'Arch Framed', type: DoorType.Single },
] as const;

const DOOR_FINISHES = [
  { id: 'teak', label: 'Teak', hex: '#8B5A32' },
  { id: 'walnut', label: 'Walnut', hex: '#523523' },
  { id: 'natural_oak', label: 'Natural Oak', hex: '#C7A174' },
  { id: 'matte_white', label: 'Matte White', hex: '#F3F2EE' },
  { id: 'charcoal_matte', label: 'Charcoal Matte', hex: '#2B3037' },
] as const;

const DOOR_HARDWARE = [
  { id: 'brushed_brass', label: 'Brushed Brass', hex: '#C9A35E' },
  { id: 'matte_black', label: 'Matte Black', hex: '#1E2228' },
  { id: 'satin_chrome', label: 'Satin Chrome', hex: '#CBD2D9' },
] as const;

const WINDOW_STYLES = [
  { id: 'casement', label: 'Casement', type: WindowType.Casement, mullions: false },
  { id: 'sliding_2_track', label: '2-Track Sliding', type: WindowType.Sliding, mullions: false },
  { id: 'sliding_3_track', label: '3-Track Sliding', type: WindowType.Sliding, mullions: true },
  { id: 'floor_to_ceiling_panoramic', label: 'Panoramic Full-Height', type: WindowType.Fixed, mullions: true },
  { id: 'french_mullion', label: 'French Mullion', type: WindowType.Casement, mullions: true },
  { id: 'bay_window', label: 'Bay Window', type: WindowType.Fixed, mullions: true },
  { id: 'ventilator', label: 'Ventilator', type: WindowType.Ventilator, mullions: false },
] as const;

const WINDOW_FRAMES = [
  { id: 'anodized_black', label: 'Anodized Black', hex: '#1F242B' },
  { id: 'champagne_bronze', label: 'Champagne Bronze', hex: '#8E795E' },
  { id: 'white_upvc', label: 'White uPVC', hex: '#F3F4F6' },
  { id: 'warm_timber', label: 'Warm Timber', hex: '#9A6A40' },
] as const;

const WINDOW_GLASS_TINTS = [
  { id: 'clear', label: 'Clear Low-E', hex: '#DCECF7' },
  { id: 'solar_grey', label: 'Solar Grey', hex: '#697A88' },
  { id: 'blue_green', label: 'Blue-Green', hex: '#6BA1A8' },
] as const;

const FURNITURE_FINISHES = [
  { id: 'warm_linen', label: 'Warm Linen', hex: '#DDD4C6' },
  { id: 'cognac_leather', label: 'Cognac Leather', hex: '#9B5B34' },
  { id: 'charcoal_boucle', label: 'Charcoal Bouclé', hex: '#3B4048' },
  { id: 'sage_velvet', label: 'Sage Velvet', hex: '#6E8272' },
  { id: 'natural_oak', label: 'Natural Oak', hex: '#C29B6C' },
  { id: 'walnut_espresso', label: 'Walnut Espresso', hex: '#4A3122' },
] as const;

export const InteriorCustomizerPanel: React.FC<InteriorCustomizerPanelProps> = ({
  isOpen,
  onClose,
  selectedNode,
  building,
  activeFloorId,
  onUpdateDoor,
  onUpdateWindow,
  onUpdateRoom,
  onUpdateFurniture,
  onBulkApplyDoors,
  onBulkApplyWindows,
  onBulkApplyRoomType,
  onDeleteElement,
  onSelectElement,
}) => {
  if (!isOpen) return null;

  const activeFloor = building?.floors.find((f) => f.id === activeFloorId) ?? building?.floors[0];
  const allRooms = building?.floors.flatMap((f) => f.rooms) ?? [];
  const allDoors = building?.floors.flatMap((f) => f.doors) ?? [];
  const allWindows = building?.floors.flatMap((f) => f.windows) ?? [];
  const allFurniture = building?.floors.flatMap((f) => f.furniture ?? []) ?? [];

  const rawId = selectedNode?.id
    ? selectedNode.id.replace(/^(door_|window_|wall_|item_|column_|stair_|zone_|slab_)/, '')
    : '';
  const metaCanonicalId =
    selectedNode?.data?.metadata?.canonicalRoomId ||
    selectedNode?.data?.metadata?.canonicalId ||
    selectedNode?.data?.metadata?.canonicalItemId;

  const matchedRoom =
    selectedNode?.type === 'zone' || selectedNode?.type === 'room'
      ? allRooms.find((r) => r.id === metaCanonicalId || r.id === rawId || r.id === selectedNode?.id)
      : undefined;
  const matchedDoor =
    selectedNode?.type === 'door' || !matchedRoom
      ? allDoors.find((d) => d.id === metaCanonicalId || d.id === rawId || d.id === selectedNode?.id)
      : undefined;
  const matchedWindow =
    selectedNode?.type === 'window' || (!matchedRoom && !matchedDoor)
      ? allWindows.find((w) => w.id === metaCanonicalId || w.id === rawId || w.id === selectedNode?.id)
      : undefined;
  const matchedFurniture =
    selectedNode?.type === 'item' || (!matchedRoom && !matchedDoor && !matchedWindow)
      ? allFurniture.find((f) => f.id === metaCanonicalId || f.id === rawId || f.id === selectedNode?.id)
      : undefined;

  const kind: 'room' | 'door' | 'window' | 'item' | 'picker' = matchedRoom
    ? 'room'
    : matchedDoor
      ? 'door'
      : matchedWindow
        ? 'window'
        : matchedFurniture
          ? 'item'
          : 'picker';

  return (
    <aside
      data-testid="3d-customizer-panel"
      className="fixed top-[106px] right-4 bottom-24 w-[320px] rounded-2xl border border-white/15 bg-[#1B1F24]/95 text-[#F8FAFC] shadow-2xl backdrop-blur-xl z-40 flex flex-col overflow-hidden"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-white/10 bg-black/25">
        <div className="flex items-center gap-2 min-w-0">
          {kind === 'room' && <Layers className="w-4 h-4 text-amber-400 shrink-0" />}
          {kind === 'door' && <DoorOpen className="w-4 h-4 text-amber-400 shrink-0" />}
          {kind === 'window' && <SquareDashedBottom className="w-4 h-4 text-sky-400 shrink-0" />}
          {kind === 'item' && <Sofa className="w-4 h-4 text-emerald-400 shrink-0" />}
          {kind === 'picker' && <Paintbrush className="w-4 h-4 text-amber-400 shrink-0" />}
          <div className="min-w-0">
            <div className="text-xs font-semibold tracking-wide uppercase text-slate-200 truncate">
              {kind === 'room'
                ? matchedRoom!.name
                : kind === 'door'
                  ? `Door · ${matchedDoor!.id}`
                  : kind === 'window'
                    ? `Window · ${matchedWindow!.id}`
                    : kind === 'item'
                      ? matchedFurniture!.label || matchedFurniture!.kind || 'Furniture'
                      : 'Interior Customizer'}
            </div>
            <div className="text-[10px] text-slate-400 truncate">
              {kind === 'room'
                ? `${String(matchedRoom!.type).replace(/_/g, ' ')} · ${(matchedRoom!.area / 1e6).toFixed(1)} m²`
                : kind === 'picker'
                  ? 'Click any room, door, window or furniture in 3D'
                  : 'Instant live PBR material & geometry preview'}
            </div>
          </div>
        </div>
        <button
          type="button"
          data-testid="3d-customizer-close-btn"
          onClick={onClose}
          className="p-1.5 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white transition cursor-pointer"
          title="Close Customizer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-5 text-xs">
        {/* ROOM FLOOR & WALLS CUSTOMIZER */}
        {kind === 'room' && matchedRoom && (
          <div className="space-y-4">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
                Floor Material
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {FLOOR_SWATCHES.map((sw) => {
                  const active = matchedRoom.floorMaterial === sw.id;
                  return (
                    <button
                      key={sw.id}
                      type="button"
                      data-testid={`floor-swatch-${sw.id}`}
                      onClick={() => onUpdateRoom(matchedRoom.id, { floorMaterial: sw.id })}
                      className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border text-left transition cursor-pointer ${
                        active
                          ? 'border-amber-400 bg-amber-500/15 text-white'
                          : 'border-white/10 bg-white/5 hover:bg-white/10 text-slate-200'
                      }`}
                    >
                      <span
                        className="w-4 h-4 rounded-sm border border-white/25 shrink-0"
                        style={{
                          background: `linear-gradient(135deg, ${sw.hex} 0%, ${sw.accent} 100%)`,
                        }}
                      />
                      <span className="truncate text-[11px] font-medium">{sw.label}</span>
                      {active && <Check className="w-3 h-3 text-amber-400 ml-auto shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
                Wall Finish
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {WALL_SWATCHES.map((sw) => {
                  const active = matchedRoom.wallMaterial === sw.id;
                  return (
                    <button
                      key={sw.id}
                      type="button"
                      data-testid={`wall-swatch-${sw.id}`}
                      onClick={() => onUpdateRoom(matchedRoom.id, { wallMaterial: sw.id })}
                      className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border text-left transition cursor-pointer ${
                        active
                          ? 'border-amber-400 bg-amber-500/15 text-white'
                          : 'border-white/10 bg-white/5 hover:bg-white/10 text-slate-200'
                      }`}
                    >
                      <span
                        className="w-4 h-4 rounded-full border border-white/25 shrink-0"
                        style={{ backgroundColor: sw.hex }}
                      />
                      <span className="truncate text-[11px] font-medium">{sw.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              data-testid="bulk-apply-room-type-btn"
              onClick={() =>
                onBulkApplyRoomType(String(matchedRoom.type), {
                  ...(matchedRoom.floorMaterial ? { floorMaterial: matchedRoom.floorMaterial } : {}),
                  ...(matchedRoom.wallMaterial ? { wallMaterial: matchedRoom.wallMaterial } : {}),
                })
              }
              className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 text-[11px] font-semibold text-amber-200 transition cursor-pointer"
            >
              <CopyCheck className="w-3.5 h-3.5" />
              <span>Apply to All {String(matchedRoom.type).replace(/_/g, ' ')}s</span>
            </button>
          </div>
        )}

        {/* DOOR CUSTOMIZER */}
        {kind === 'door' && matchedDoor && (
          <div className="space-y-4">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
                Door Style
              </div>
              <div className="flex flex-wrap gap-1.5">
                {DOOR_STYLES.map((st) => {
                  const active = matchedDoor.style === st.id;
                  return (
                    <button
                      key={st.id}
                      type="button"
                      data-testid={`door-style-chip-${st.id}`}
                      onClick={() =>
                        onUpdateDoor(matchedDoor.id, {
                          style: st.id,
                          type: st.type,
                          leafCount: st.type === DoorType.Single ? 1 : 2,
                        })
                      }
                      className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-medium transition cursor-pointer ${
                        active
                          ? 'border-amber-400 bg-amber-500/20 text-white'
                          : 'border-white/10 bg-white/5 hover:bg-white/10 text-slate-300'
                      }`}
                    >
                      {st.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
                Door Leaf Finish
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {DOOR_FINISHES.map((df) => {
                  const active = (matchedDoor.doorFinish || 'teak') === df.id;
                  return (
                    <button
                      key={df.id}
                      type="button"
                      data-testid={`door-finish-${df.id}`}
                      onClick={() => onUpdateDoor(matchedDoor.id, { doorFinish: df.id })}
                      className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border text-left transition cursor-pointer ${
                        active
                          ? 'border-amber-400 bg-amber-500/15 text-white'
                          : 'border-white/10 bg-white/5 hover:bg-white/10 text-slate-200'
                      }`}
                    >
                      <span
                        className="w-4 h-4 rounded-sm border border-white/25 shrink-0"
                        style={{ backgroundColor: df.hex }}
                      />
                      <span className="truncate text-[11px] font-medium">{df.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
                Hardware Handle
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {DOOR_HARDWARE.map((hw) => {
                  const active = (matchedDoor.doorHardware || 'brushed_brass') === hw.id;
                  return (
                    <button
                      key={hw.id}
                      type="button"
                      data-testid={`door-hardware-${hw.id}`}
                      onClick={() => onUpdateDoor(matchedDoor.id, { doorHardware: hw.id })}
                      className={`flex flex-col items-center gap-1 px-2 py-2 rounded-lg border text-center transition cursor-pointer ${
                        active
                          ? 'border-amber-400 bg-amber-500/15 text-white'
                          : 'border-white/10 bg-white/5 hover:bg-white/10 text-slate-300'
                      }`}
                    >
                      <span
                        className="w-4 h-4 rounded-full border border-white/30"
                        style={{ backgroundColor: hw.hex }}
                      />
                      <span className="text-[10px] leading-tight">{hw.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2 pt-1 border-t border-white/10">
              <div className="flex justify-between text-[11px]">
                <span className="text-slate-400">Width</span>
                <span className="font-mono text-white">{matchedDoor.width} mm</span>
              </div>
              <input
                type="range"
                min={750}
                max={2400}
                step={50}
                value={matchedDoor.width}
                onChange={(e) => onUpdateDoor(matchedDoor.id, { width: Number(e.target.value) })}
                className="w-full accent-amber-400 cursor-pointer"
              />
              <div className="flex gap-1.5 pt-1">
                {(['inward', 'outward'] as const).map((dir) => {
                  const active =
                    (matchedDoor.swingDirection === SwingDirection.Outward ? 'outward' : 'inward') === dir;
                  return (
                    <button
                      key={dir}
                      type="button"
                      onClick={() =>
                        onUpdateDoor(matchedDoor.id, {
                          swingDirection: dir === 'outward' ? SwingDirection.Outward : SwingDirection.Inward,
                        })
                      }
                      className={`flex-1 py-1.5 rounded-lg border text-[11px] font-medium capitalize cursor-pointer ${
                        active
                          ? 'border-amber-400 bg-amber-500/20 text-white'
                          : 'border-white/10 bg-white/5 text-slate-300'
                      }`}
                    >
                      Swing {dir}
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              data-testid="bulk-apply-doors-btn"
              onClick={() =>
                onBulkApplyDoors({
                  style: matchedDoor.style,
                  doorFinish: matchedDoor.doorFinish,
                  doorHardware: matchedDoor.doorHardware,
                })
              }
              className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 text-[11px] font-semibold text-amber-200 transition cursor-pointer"
            >
              <CopyCheck className="w-3.5 h-3.5" />
              <span>Apply Style to All Doors</span>
            </button>
          </div>
        )}

        {/* WINDOW CUSTOMIZER */}
        {kind === 'window' && matchedWindow && (
          <div className="space-y-4">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
                Window Style
              </div>
              <div className="flex flex-wrap gap-1.5">
                {WINDOW_STYLES.map((ws) => {
                  const active = matchedWindow.style === ws.id;
                  return (
                    <button
                      key={ws.id}
                      type="button"
                      data-testid={`window-style-chip-${ws.id}`}
                      onClick={() =>
                        onUpdateWindow(matchedWindow.id, {
                          style: ws.id,
                          type: ws.type,
                          windowMullions: ws.mullions,
                        })
                      }
                      className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-medium transition cursor-pointer ${
                        active
                          ? 'border-sky-400 bg-sky-500/20 text-white'
                          : 'border-white/10 bg-white/5 hover:bg-white/10 text-slate-300'
                      }`}
                    >
                      {ws.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
                Frame Finish
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {WINDOW_FRAMES.map((wf) => {
                  const active = (matchedWindow.windowFrameFinish || 'anodized_black') === wf.id;
                  return (
                    <button
                      key={wf.id}
                      type="button"
                      data-testid={`window-frame-${wf.id}`}
                      onClick={() => onUpdateWindow(matchedWindow.id, { windowFrameFinish: wf.id })}
                      className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border text-left transition cursor-pointer ${
                        active
                          ? 'border-sky-400 bg-sky-500/15 text-white'
                          : 'border-white/10 bg-white/5 hover:bg-white/10 text-slate-200'
                      }`}
                    >
                      <span
                        className="w-4 h-4 rounded-sm border border-white/25 shrink-0"
                        style={{ backgroundColor: wf.hex }}
                      />
                      <span className="truncate text-[11px] font-medium">{wf.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
                Glass Tint
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {WINDOW_GLASS_TINTS.map((gt) => {
                  const active = (matchedWindow.windowGlassTint || 'clear') === gt.id;
                  return (
                    <button
                      key={gt.id}
                      type="button"
                      data-testid={`window-glass-${gt.id}`}
                      onClick={() => onUpdateWindow(matchedWindow.id, { windowGlassTint: gt.id })}
                      className={`flex flex-col items-center gap-1 px-2 py-2 rounded-lg border text-center transition cursor-pointer ${
                        active
                          ? 'border-sky-400 bg-sky-500/15 text-white'
                          : 'border-white/10 bg-white/5 hover:bg-white/10 text-slate-300'
                      }`}
                    >
                      <span
                        className="w-4 h-4 rounded-sm border border-white/30"
                        style={{ backgroundColor: gt.hex }}
                      />
                      <span className="text-[10px] leading-tight">{gt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2 pt-1 border-t border-white/10">
              <label className="flex items-center justify-between text-[11px] text-slate-300 cursor-pointer">
                <span>Glazing Mullions</span>
                <input
                  type="checkbox"
                  checked={Boolean(matchedWindow.windowMullions)}
                  onChange={(e) => onUpdateWindow(matchedWindow.id, { windowMullions: e.target.checked })}
                  className="accent-sky-400"
                />
              </label>
              <div className="flex justify-between text-[11px]">
                <span className="text-slate-400">Width</span>
                <span className="font-mono text-white">{matchedWindow.width} mm</span>
              </div>
              <input
                type="range"
                min={600}
                max={3200}
                step={50}
                value={matchedWindow.width}
                onChange={(e) => onUpdateWindow(matchedWindow.id, { width: Number(e.target.value) })}
                className="w-full accent-sky-400 cursor-pointer"
              />
              <div className="flex justify-between text-[11px]">
                <span className="text-slate-400">Sill Height</span>
                <span className="font-mono text-white">{matchedWindow.sillHeight} mm</span>
              </div>
              <input
                type="range"
                min={0}
                max={1500}
                step={50}
                value={matchedWindow.sillHeight}
                onChange={(e) => onUpdateWindow(matchedWindow.id, { sillHeight: Number(e.target.value) })}
                className="w-full accent-sky-400 cursor-pointer"
              />
            </div>

            <button
              type="button"
              data-testid="bulk-apply-windows-btn"
              onClick={() =>
                onBulkApplyWindows({
                  style: matchedWindow.style,
                  windowFrameFinish: matchedWindow.windowFrameFinish,
                  windowGlassTint: matchedWindow.windowGlassTint,
                  windowMullions: matchedWindow.windowMullions,
                })
              }
              className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 text-[11px] font-semibold text-sky-200 transition cursor-pointer"
            >
              <CopyCheck className="w-3.5 h-3.5" />
              <span>Apply Style to All Windows</span>
            </button>
          </div>
        )}

        {/* FURNITURE CUSTOMIZER */}
        {kind === 'item' && matchedFurniture && (
          <div className="space-y-4">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
                Upholstery & Timber Finish
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {FURNITURE_FINISHES.map((ff) => {
                  const active = (matchedFurniture.furnitureFinish || 'warm_linen') === ff.id;
                  return (
                    <button
                      key={ff.id}
                      type="button"
                      data-testid={`furniture-finish-${ff.id}`}
                      onClick={() => onUpdateFurniture(matchedFurniture.id, { furnitureFinish: ff.id })}
                      className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border text-left transition cursor-pointer ${
                        active
                          ? 'border-emerald-400 bg-emerald-500/15 text-white'
                          : 'border-white/10 bg-white/5 hover:bg-white/10 text-slate-200'
                      }`}
                    >
                      <span
                        className="w-4 h-4 rounded-full border border-white/25 shrink-0"
                        style={{ backgroundColor: ff.hex }}
                      />
                      <span className="truncate text-[11px] font-medium">{ff.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2 pt-1 border-t border-white/10">
              <div className="flex justify-between text-[11px]">
                <span className="text-slate-400">Rotation</span>
                <span className="font-mono text-white">{matchedFurniture.rotationDeg}°</span>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {[0, 90, 180, 270].map((deg) => (
                  <button
                    key={deg}
                    type="button"
                    onClick={() => onUpdateFurniture(matchedFurniture.id, { rotationDeg: deg })}
                    className={`py-1.5 rounded-lg border text-[11px] font-mono cursor-pointer ${
                      matchedFurniture.rotationDeg === deg
                        ? 'border-emerald-400 bg-emerald-500/20 text-white'
                        : 'border-white/10 bg-white/5 text-slate-300'
                    }`}
                  >
                    {deg}°
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={() => onDeleteElement(matchedFurniture.id, 'item')}
              className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-[11px] font-semibold text-rose-200 transition cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Remove Item</span>
            </button>
          </div>
        )}

        {/* QUICK ELEMENT PICKER WHEN OPENED VIA DOCK BUTTON */}
        {kind === 'picker' && activeFloor && (
          <div className="space-y-4">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
                Rooms on {activeFloor.name}
              </div>
              <div className="space-y-1 max-h-40 overflow-y-auto pr-1">
                {activeFloor.rooms.map((rm) => (
                  <button
                    key={rm.id}
                    type="button"
                    data-testid={`quick-pick-room-${rm.id}`}
                    onClick={() =>
                      onSelectElement(`zone_${rm.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`, 'zone', {
                        metadata: { canonicalRoomId: rm.id, type: rm.type },
                      })
                    }
                    className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-left text-[11px] transition cursor-pointer"
                  >
                    <span className="font-medium text-slate-100 truncate">{rm.name}</span>
                    <span className="text-[10px] text-amber-300 shrink-0">Customize</span>
                  </button>
                ))}
              </div>
            </div>

            {activeFloor.doors.length > 0 && (
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
                  Doors ({activeFloor.doors.length})
                </div>
                <div className="grid grid-cols-2 gap-1.5 max-h-32 overflow-y-auto pr-1">
                  {activeFloor.doors.slice(0, 12).map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      data-testid={`quick-pick-door-${d.id}`}
                      onClick={() =>
                        onSelectElement(`door_${d.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`, 'door', {
                          metadata: { canonicalId: d.id },
                        })
                      }
                      className="px-2 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-left text-[11px] text-slate-200 truncate cursor-pointer"
                    >
                      Door {d.id}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {activeFloor.windows.length > 0 && (
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
                  Windows ({activeFloor.windows.length})
                </div>
                <div className="grid grid-cols-2 gap-1.5 max-h-32 overflow-y-auto pr-1">
                  {activeFloor.windows.slice(0, 12).map((w) => (
                    <button
                      key={w.id}
                      type="button"
                      data-testid={`quick-pick-window-${w.id}`}
                      onClick={() =>
                        onSelectElement(`window_${w.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`, 'window', {
                          metadata: { canonicalId: w.id },
                        })
                      }
                      className="px-2 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-left text-[11px] text-slate-200 truncate cursor-pointer"
                    >
                      Win {w.id}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
