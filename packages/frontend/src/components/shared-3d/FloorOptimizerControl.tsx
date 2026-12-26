import React, { useState } from 'react';
import { Layers, Loader2, Zap } from 'lucide-react';
import type { Building, BuildingArchetypeId, ColumnSectionType, StaircaseStyleId } from '@ai-floor-planner/core';
import { authService } from '../../services/auth-service';

export interface FloorOptimizerControlProps {
  readonly projectId: string;
  readonly building?: Building;
  readonly expectedBaseRevision?: number;
  readonly currentFloorCount: number;
  readonly archetypeId?: BuildingArchetypeId;
  readonly staircaseStyleId?: StaircaseStyleId;
  readonly columnType?: ColumnSectionType;
  readonly compact?: boolean;
  readonly onRevisionConflict?: (conflict: {
    expectedBaseRevision?: number;
    currentRevision?: number;
    currentHash?: string;
    currentBuilding?: Building;
  }) => void;
  readonly onOptimized?: (result: {
    updatedBuilding: Building;
    revision?: number;
    canonicalHash?: string;
    summary: string;
    changes: readonly string[];
    insertedRefugeFloors: readonly number[];
    targetFloorCount: number;
  }) => void;
}

const PRESETS: ReadonlyArray<{ readonly label: string; readonly floors: number }> = [
  { label: 'G+3', floors: 4 },
  { label: 'G+7', floors: 8 },
  { label: 'G+15', floors: 16 },
  { label: 'G+23', floors: 24 },
  { label: 'G+35', floors: 36 },
];

export const FloorOptimizerControl: React.FC<FloorOptimizerControlProps> = ({
  projectId,
  building,
  expectedBaseRevision,
  currentFloorCount,
  archetypeId,
  staircaseStyleId,
  columnType,
  compact = false,
  onRevisionConflict,
  onOptimized,
}) => {
  const [targetFloors, setTargetFloors] = useState<number>(Math.max(1, Math.min(40, currentFloorCount || 4)));
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<string>('');
  const [error, setError] = useState<string>('');

  const effectiveProjectId = projectId && projectId !== 'new' ? projectId : (building?.projectId || 'proj-demo-canonical');

  const handleOptimize = async (floorsToRun = targetFloors) => {
    const clamped = Math.max(1, Math.min(40, Math.round(floorsToRun)));
    setTargetFloors(clamped);
    if (!building) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch(
        `/api/projects/${encodeURIComponent(effectiveProjectId)}/structural/optimize-floors`,
        {
          method: 'POST',
          credentials: 'include',
          headers: authService.getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            targetFloorCount: clamped,
            archetypeId: archetypeId ?? building.metadata?.archetypeId,
            staircaseStyleId: staircaseStyleId ?? building.metadata?.staircaseStyleId,
            columnType: columnType ?? building.metadata?.structuralPreferences?.columnType,
            expectedBaseRevision: expectedBaseRevision ?? building.version,
            building,
          }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (res.status === 409) {
        onRevisionConflict?.(data);
        throw new Error(data?.error?.message || `Revision conflict (${res.status})`);
      }
      if (!res.ok) throw new Error(data?.error?.message || `Floor optimizer failed (${res.status})`);
      setSummary(data.summary || `Optimized for ${clamped} floors`);
      if (data.updatedBuilding && onOptimized) {
        onOptimized({
          updatedBuilding: data.updatedBuilding,
          revision: data.projectRevision ?? data.updatedBuilding.version,
          canonicalHash: data.canonicalHash,
          summary: data.summary || `Optimized for ${clamped} floors`,
          changes: data.changes ?? [],
          insertedRefugeFloors: data.insertedRefugeFloors ?? [],
          targetFloorCount: clamped,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      data-testid="building-floor-optimizer"
      className={
        compact
          ? 'rounded-xl border border-slate-700/80 bg-slate-900/90 p-2.5 text-slate-100 backdrop-blur-md space-y-2'
          : 'rounded-xl border border-[#E2DDD5] bg-[#FAF8F5] p-3 text-[#181D23] space-y-2'
      }
    >
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider">
          <Layers className="w-3.5 h-3.5 text-amber-500" />
          <span>Floors (1–40)</span>
        </span>
        <div className="flex items-center gap-1">
          <input
            data-testid="floor-optimizer-count-input"
            type="number"
            min={1}
            max={40}
            value={targetFloors}
            onChange={(e) => setTargetFloors(Math.max(1, Math.min(40, Math.round(Number(e.target.value) || 1))))}
            className={`w-14 rounded px-1.5 py-0.5 text-center font-mono text-xs font-bold border ${
              compact ? 'bg-slate-950 border-slate-700 text-amber-300' : 'bg-white border-[#D6D0C4] text-[#181D23]'
            }`}
          />
          <span className="text-[10px] opacity-70 font-mono">F</span>
        </div>
      </div>

      <div className="flex flex-wrap gap-1">
        {PRESETS.map((p) => (
          <button
            key={p.floors}
            type="button"
            onClick={() => setTargetFloors(p.floors)}
            className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold border transition ${
              targetFloors === p.floors
                ? 'bg-amber-500 text-slate-950 border-amber-400'
                : compact
                  ? 'bg-slate-800/80 text-slate-300 border-slate-700 hover:bg-slate-700'
                  : 'bg-white text-[#525866] border-[#E2DDD5] hover:bg-amber-50'
            }`}
          >
            {p.label}
          </button>
        ))}
      </div>

      <button
        type="button"
        data-testid="optimize-floors-btn"
        disabled={busy || !building}
        onClick={() => void handleOptimize(targetFloors)}
        className="w-full flex items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 disabled:opacity-50 px-2.5 py-1.5 text-[11px] font-bold text-slate-950 shadow-sm transition"
      >
        {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />}
        <span>{busy ? `Optimizing ${targetFloors}F...` : `Optimize Building for ${targetFloors} Floors`}</span>
      </button>

      {summary && (
        <p data-testid="floor-optimizer-summary" className="text-[10.5px] leading-snug text-emerald-400 font-medium">
          {summary}
        </p>
      )}
      {error && (
        <p className="text-[10.5px] leading-snug text-rose-400 font-medium">{error}</p>
      )}
    </div>
  );
};
