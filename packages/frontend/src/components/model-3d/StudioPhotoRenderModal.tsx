import React from 'react';
import { Camera, Download, Loader2, RefreshCw, X } from 'lucide-react';

export interface StudioPhotoRenderModalProps {
  readonly isOpen: boolean;
  readonly isRendering: boolean;
  readonly dataUrl: string | null;
  readonly width: number;
  readonly height: number;
  readonly byteSize: number;
  readonly lightingPreset: string;
  readonly errorMessage?: string | null;
  readonly onRerender: () => void;
  readonly onClose: () => void;
}

export const StudioPhotoRenderModal: React.FC<StudioPhotoRenderModalProps> = ({
  isOpen,
  isRendering,
  dataUrl,
  width,
  height,
  byteSize,
  lightingPreset,
  errorMessage,
  onRerender,
  onClose,
}) => {
  if (!isOpen) return null;

  const kb = Math.max(1, Math.round(byteSize / 1024));

  const handleDownload = () => {
    if (!dataUrl) return;
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = `studio-render-${lightingPreset}-${width}x${height}.png`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  return (
    <div
      data-testid="studio-photo-render-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-6"
    >
      <div className="w-full max-w-4xl rounded-2xl border border-white/15 bg-[#1B1F24] text-[#F8FAFC] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-white/10 bg-black/30">
          <div className="flex items-center gap-2.5">
            <Camera className="w-4 h-4 text-amber-400" />
            <span className="text-sm font-semibold text-white">Studio Photo Render</span>
            {!isRendering && dataUrl && (
              <span className="px-2 py-0.5 rounded-full bg-white/10 text-[11px] font-mono text-slate-300">
                {width}×{height} · {kb} KB · {lightingPreset.toUpperCase()}
              </span>
            )}
          </div>
          <button
            type="button"
            data-testid="studio-photo-close-btn"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Preview */}
        <div className="relative bg-black/60 flex items-center justify-center min-h-[380px] max-h-[68vh]">
          {isRendering ? (
            <div className="flex flex-col items-center gap-3 py-16 text-slate-300">
              <Loader2 className="w-8 h-8 animate-spin text-amber-400" />
              <div className="text-sm font-medium">Rendering 1920×1080 PBR + N8AO Studio Photo...</div>
            </div>
          ) : errorMessage ? (
            <div className="p-8 text-center text-rose-300 text-xs">{errorMessage}</div>
          ) : dataUrl ? (
            <img
              src={dataUrl}
              alt="1920x1080 Studio Photo Render"
              className="w-full max-h-[66vh] object-contain"
            />
          ) : null}
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-between px-5 py-3.5 border-t border-white/10 bg-black/25">
          <div className="text-[11px] text-slate-400">
            ACES Filmic Tone Mapping · Offline PBR · N8AO Ambient Occlusion
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onRerender}
              disabled={isRendering}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 disabled:opacity-50 text-xs font-medium text-slate-200 transition cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Re-render</span>
            </button>
            <button
              type="button"
              data-testid="studio-photo-download-btn"
              onClick={handleDownload}
              disabled={isRendering || !dataUrl}
              className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-xs font-semibold text-slate-950 transition cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download PNG</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
