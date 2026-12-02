import React, { useState } from 'react';
import { Download, Loader2, Sparkles, SlidersHorizontal, X, AlertCircle } from 'lucide-react';

export type PhotorealMoodId = 'archviz_daylight' | 'golden_hour' | 'luxury_dusk' | 'ue5_ultra';

export interface AiPhotorealModalProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
  readonly viewType: 'interior' | 'walkthrough' | 'exterior';
  readonly sceneContext: string;
  readonly capturedBeforeUrl: string | null;
  readonly renderedAfterUrl: string | null;
  readonly isCapturing: boolean;
  readonly isRendering: boolean;
  readonly selectedMood: PhotorealMoodId;
  readonly onSelectMood: (mood: PhotorealMoodId) => void;
  readonly onRegenerate: (mood: PhotorealMoodId) => void;
  readonly modelName?: string;
  readonly latencyMs?: number;
  readonly caption?: string;
  readonly errorMessage?: string | null;
}

const MOOD_OPTIONS: ReadonlyArray<{ id: PhotorealMoodId; label: string }> = [
  { id: 'archviz_daylight', label: 'ArchViz Daylight' },
  { id: 'golden_hour', label: 'Golden Hour Sun' },
  { id: 'luxury_dusk', label: 'Luxury Dusk Glow' },
  { id: 'ue5_ultra', label: 'Unreal Engine 5 Ultra' },
];

export const AiPhotorealModal: React.FC<AiPhotorealModalProps> = ({
  isOpen,
  onClose,
  viewType,
  sceneContext,
  capturedBeforeUrl,
  renderedAfterUrl,
  isCapturing,
  isRendering,
  selectedMood,
  onSelectMood,
  onRegenerate,
  modelName = 'gemini-nano-banana-2.1',
  latencyMs,
  caption,
  errorMessage,
}) => {
  const [sliderPct, setSliderPct] = useState(55);

  if (!isOpen) return null;

  const handleDownload = () => {
    const target = renderedAfterUrl || capturedBeforeUrl;
    if (!target) return;
    const link = document.createElement('a');
    link.href = target;
    link.download = `ai-photoreal-${viewType}-${selectedMood}.png`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  return (
    <div
      data-testid="ai-photoreal-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-md p-4 md:p-6"
    >
      <div className="w-full max-w-5xl rounded-2xl border border-amber-400/25 bg-[#12161D] text-slate-100 shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-b border-white/10 bg-black/40">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-lg bg-amber-500/20 border border-amber-400/40 flex items-center justify-center">
              <Sparkles className="w-4 h-4 text-amber-400" />
            </div>
            <div>
              <div className="text-sm font-bold text-white flex items-center gap-2">
                <span>AI Photoreal Render</span>
                <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/35 text-[10px] font-mono text-emerald-300">
                  {modelName}
                </span>
                {typeof latencyMs === 'number' && renderedAfterUrl && (
                  <span className="px-2 py-0.5 rounded-full bg-white/10 text-[10px] font-mono text-slate-300">
                    {(latencyMs / 1000).toFixed(1)}s
                  </span>
                )}
              </div>
              <div className="text-[11px] text-slate-400">
                Geometry-locked D5 / UE5 enhancement · {sceneContext || viewType}
              </div>
            </div>
          </div>

          <button
            type="button"
            data-testid="ai-photoreal-close-btn"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mood Selector Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 border-b border-white/10 bg-slate-900/60">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold text-slate-400 mr-1">Render Mood:</span>
            {MOOD_OPTIONS.map((m) => (
              <button
                key={m.id}
                type="button"
                data-testid={`ai-mood-${m.id}`}
                onClick={() => {
                  onSelectMood(m.id);
                  if (!isCapturing && !isRendering) {
                    onRegenerate(m.id);
                  }
                }}
                disabled={isCapturing || isRendering}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition cursor-pointer disabled:opacity-50 ${
                  selectedMood === m.id
                    ? 'bg-amber-500 text-slate-950 shadow'
                    : 'bg-white/5 hover:bg-white/15 text-slate-200 border border-white/10'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
          <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
            <SlidersHorizontal className="w-3.5 h-3.5 text-amber-400" />
            <span>Compare slider: {sliderPct}%</span>
          </div>
        </div>

        {/* Comparison Viewport */}
        <div className="relative bg-black/70 flex items-center justify-center min-h-[380px] max-h-[62vh] overflow-hidden select-none">
          {isCapturing ? (
            <div className="flex flex-col items-center gap-3 py-16 text-slate-300">
              <Loader2 className="w-8 h-8 animate-spin text-sky-400" />
              <div className="text-sm font-medium">Capturing active 3D perspective frame...</div>
            </div>
          ) : renderedAfterUrl && capturedBeforeUrl ? (
            <div className="relative w-full h-[56vh] max-h-[540px] flex items-center justify-center bg-black">
              {/* Base layer: Live 3D Capture (Before) */}
              <img
                src={capturedBeforeUrl}
                alt="Live 3D Viewport Capture"
                className="w-full h-full object-contain"
              />
              {/* Clipped top layer: AI Photoreal Render (After) */}
              <div
                className="absolute inset-0 overflow-hidden"
                style={{ clipPath: `inset(0 ${100 - sliderPct}% 0 0)` }}
              >
                <img
                  src={renderedAfterUrl}
                  alt="AI Photoreal Render"
                  className="w-full h-full object-contain"
                />
              </div>
              {/* Divider Line */}
              <div
                className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-amber-400 shadow-[0_0_12px_rgba(251,191,36,0.9)]"
                style={{ left: `${sliderPct}%` }}
              >
                <div className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 px-2 py-1 rounded-full bg-amber-500 text-slate-950 text-[10px] font-bold shadow">
                  ↔
                </div>
              </div>
              {/* Labels */}
              <span className="pointer-events-none absolute top-3 left-3 px-2.5 py-1 rounded-lg bg-amber-500/90 text-slate-950 text-[10px] font-bold shadow">
                AFTER · AI PHOTOREAL ({selectedMood.replace(/_/g, ' ').toUpperCase()})
              </span>
              <span className="pointer-events-none absolute top-3 right-3 px-2.5 py-1 rounded-lg bg-slate-900/90 border border-white/20 text-white text-[10px] font-semibold shadow">
                BEFORE · LIVE 3D STUDIO
              </span>
              {/* Interactive Slider Range Input */}
              <input
                type="range"
                min={5}
                max={95}
                value={sliderPct}
                onChange={(e) => setSliderPct(Number(e.target.value))}
                data-testid="ai-photoreal-compare-slider"
                className="absolute inset-0 w-full h-full opacity-0 cursor-ew-resize"
                aria-label="Compare live 3D studio before and AI photoreal render after"
              />
            </div>
          ) : isRendering ? (
            <div className="relative w-full h-[54vh] flex items-center justify-center">
              {capturedBeforeUrl && (
                <img
                  src={capturedBeforeUrl}
                  alt="Capturing frame"
                  className="w-full h-full object-contain opacity-35 blur-[1px]"
                />
              )}
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/45">
                <Loader2 className="w-9 h-9 animate-spin text-amber-400" />
                <div className="text-sm font-semibold text-white">
                  Rendering Photoreal Architecture via Gemini Nano Banana 2.1...
                </div>
                <div className="text-[11px] text-slate-300">
                  Locking geometry &amp; camera angle · Enhancing global illumination, drapes &amp; reflections
                </div>
              </div>
            </div>
          ) : errorMessage ? (
            <div className="flex flex-col items-center gap-3 p-8 text-center max-w-lg">
              <AlertCircle className="w-8 h-8 text-rose-400" />
              <div className="text-sm font-semibold text-rose-200">{errorMessage}</div>
              {capturedBeforeUrl && (
                <img
                  src={capturedBeforeUrl}
                  alt="3D capture fallback"
                  className="max-h-48 rounded-lg border border-white/15 opacity-80"
                />
              )}
            </div>
          ) : capturedBeforeUrl ? (
            <img
              src={capturedBeforeUrl}
              alt="Live 3D Viewport"
              className="w-full max-h-[56vh] object-contain"
            />
          ) : null}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-t border-white/10 bg-black/35">
          <div className="text-[11px] text-slate-400 max-w-xl truncate">
            {caption || 'Drag slider left/right to compare real-time 3D viewport vs AI photoreal enhancement.'}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onRegenerate(selectedMood)}
              disabled={isCapturing || isRendering || !capturedBeforeUrl}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-medium text-white transition cursor-pointer disabled:opacity-40"
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-400" />
              <span>Re-Render</span>
            </button>
            <button
              type="button"
              data-testid="ai-photoreal-download-btn"
              onClick={handleDownload}
              disabled={!renderedAfterUrl && !capturedBeforeUrl}
              className="flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold shadow transition cursor-pointer disabled:opacity-40"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download HD PNG</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
