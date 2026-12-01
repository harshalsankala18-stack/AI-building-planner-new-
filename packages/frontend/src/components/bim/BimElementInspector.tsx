import React from 'react';
import { X, Crosshair, AlertTriangle, Layers, ShieldCheck } from 'lucide-react';
import type { BimClashItem, BimElementMeta, BimPoint3D } from './bim-types';

export interface BimElementInspectorProps {
  selectedElement: BimElementMeta | null;
  selectedClash: BimClashItem | null;
  onFocusPoint: (pt: BimPoint3D) => void;
  onClose: () => void;
}

const DISC_BADGE: Record<string, string> = {
  ARCH: 'bg-stone-100 text-stone-700 border-stone-300',
  STRUCT: 'bg-slate-100 text-slate-800 border-slate-300',
  PLUMBING: 'bg-cyan-50 text-cyan-800 border-cyan-300',
  ELECTRICAL: 'bg-amber-50 text-amber-800 border-amber-300',
  HVAC: 'bg-emerald-50 text-emerald-800 border-emerald-300',
  FIRE: 'bg-rose-50 text-rose-800 border-rose-300',
};

export const BimElementInspector: React.FC<BimElementInspectorProps> = ({
  selectedElement,
  selectedClash,
  onFocusPoint,
  onClose,
}) => {
  if (!selectedElement && !selectedClash) return null;

  return (
    <aside
      data-testid="bim-element-inspector"
      className="absolute right-4 bottom-24 z-30 w-80 max-h-[calc(100%-170px)] overflow-y-auto rounded-xl border border-[#E2DDD5] bg-white/95 backdrop-blur-md shadow-xl text-xs text-[#181D23]"
    >
      <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-[#E2DDD5] bg-[#FAF9F6] sticky top-0">
        <div className="flex items-center gap-2 min-w-0">
          {selectedClash ? (
            <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
          ) : (
            <Layers className="h-4 w-4 text-teal-700 shrink-0" />
          )}
          <span className="font-bold truncate">
            {selectedClash ? `Clash ${selectedClash.code}` : selectedElement?.ifcClass}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-md hover:bg-black/5 text-[#5C6672]"
          title="Close Inspector"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="p-3.5 space-y-3">
        {selectedClash && (
          <>
            <div className="flex items-center justify-between">
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                  selectedClash.severity === 'HARD'
                    ? 'bg-rose-50 text-rose-700 border-rose-300'
                    : 'bg-amber-50 text-amber-800 border-amber-300'
                }`}
              >
                {selectedClash.severity} CLASH · {selectedClash.pairKind}
              </span>
              <button
                type="button"
                onClick={() => onFocusPoint(selectedClash.centerMm)}
                className="flex items-center gap-1 px-2 py-1 rounded-md bg-slate-900 text-white text-[10px] font-semibold hover:bg-slate-800"
              >
                <Crosshair className="h-3 w-3" />
                Focus 3D
              </button>
            </div>
            <div className="space-y-1">
              <div className="text-[11px] font-semibold text-[#181D23]">{selectedClash.elementAName}</div>
              <div className="text-[10px] text-[#5C6672]">interferes with</div>
              <div className="text-[11px] font-semibold text-[#181D23]">{selectedClash.elementBName}</div>
            </div>
            <div className="grid grid-cols-2 gap-2 p-2 rounded-lg bg-[#F7F5F0] border border-[#E2DDD5]">
              <div>
                <div className="text-[10px] text-[#5C6672]">Story</div>
                <div className="font-semibold">{selectedClash.storyName}</div>
              </div>
              <div>
                <div className="text-[10px] text-[#5C6672]">Clearance</div>
                <div className="font-semibold text-rose-700">{selectedClash.clearanceMm} mm</div>
              </div>
              <div className="col-span-2">
                <div className="text-[10px] text-[#5C6672]">3D Coordinates (mm)</div>
                <div className="font-mono text-[10px]">
                  ({selectedClash.centerMm[0]}, {selectedClash.centerMm[1]}, {selectedClash.centerMm[2]})
                </div>
              </div>
            </div>
            <div className="p-2.5 rounded-lg bg-amber-50/70 border border-amber-200 space-y-1">
              <div className="text-[10px] font-bold text-amber-900">Engineering Resolution</div>
              <p className="text-[11px] text-amber-950 leading-relaxed">{selectedClash.suggestedFix}</p>
            </div>
          </>
        )}

        {selectedElement && (
          <>
            <div className="flex items-center justify-between gap-2">
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                  DISC_BADGE[selectedElement.discipline] ?? 'bg-slate-100 text-slate-700 border-slate-300'
                }`}
              >
                {selectedElement.discipline}
              </span>
              <span className="text-[10px] font-mono text-[#5C6672] truncate" title={selectedElement.globalId}>
                GUID: {selectedElement.globalId}
              </span>
            </div>

            <div>
              <div className="font-bold text-sm text-[#181D23] leading-snug">{selectedElement.name}</div>
              <div className="text-[11px] text-[#5C6672] mt-0.5">{selectedElement.storyName} · {selectedElement.material}</div>
            </div>

            <div className="grid grid-cols-3 gap-1.5 p-2 rounded-lg bg-[#F7F5F0] border border-[#E2DDD5]">
              <div>
                <div className="text-[9px] text-[#5C6672]">Length</div>
                <div className="font-semibold">{selectedElement.lengthM.toFixed(2)} m</div>
              </div>
              <div>
                <div className="text-[9px] text-[#5C6672]">Area</div>
                <div className="font-semibold">{selectedElement.areaM2.toFixed(2)} m²</div>
              </div>
              <div>
                <div className="text-[9px] text-[#5C6672]">Volume</div>
                <div className="font-semibold">{selectedElement.volumeM3.toFixed(3)} m³</div>
              </div>
            </div>

            {Object.entries(selectedElement.psets).map(([psetName, props]) => (
              <div key={psetName} className="rounded-lg border border-[#E2DDD5] overflow-hidden">
                <div className="px-2.5 py-1.5 bg-[#FAF9F6] border-b border-[#E2DDD5] flex items-center gap-1.5 font-bold text-[10px] text-[#334155]">
                  <ShieldCheck className="h-3 w-3 text-teal-600" />
                  {psetName}
                </div>
                <div className="divide-y divide-[#F1EFEA]">
                  {Object.entries(props).map(([k, v]) => (
                    <div key={k} className="flex items-center justify-between px-2.5 py-1 gap-2">
                      <span className="text-[10px] text-[#5C6672]">{k}</span>
                      <span className="text-[10px] font-semibold text-right truncate max-w-[140px]">
                        {String(v)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </>
        )}
      </div>
    </aside>
  );
};
