import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { WebGLPathTracer } from 'three-gpu-pathtracer';
import {
  Download,
  Loader2,
  SlidersHorizontal,
  Sparkles,
  Sun,
  X,
  AlertCircle,
} from 'lucide-react';
import { authService } from '../../services/auth-service';
import type { PhotorealMoodId } from './AiPhotorealModal';

export interface D5RenderStudioModalProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
  readonly viewType: 'exterior' | 'interior';
  readonly sceneContext: string;
  readonly captureSnapshot: () => string | null;
  readonly sourceScene?: THREE.Scene | null;
  readonly sourceCamera?: THREE.Camera | null;
}

const MOOD_OPTIONS: ReadonlyArray<{ id: PhotorealMoodId; label: string }> = [
  { id: 'golden_hour', label: 'Golden Hour Sun' },
  { id: 'archviz_daylight', label: 'ArchViz Daylight' },
  { id: 'luxury_dusk', label: 'Luxury Dusk Glow' },
  { id: 'ue5_ultra', label: 'UE5 Path-Traced Ultra' },
];

export const D5RenderStudioModal: React.FC<D5RenderStudioModalProps> = ({
  isOpen,
  onClose,
  viewType,
  sceneContext,
  captureSnapshot,
  sourceScene,
  sourceCamera,
}) => {
  const [activeTab, setActiveTab] = useState<'pathtracer' | 'ai'>('pathtracer');
  const [samples, setSamples] = useState(0);
  const [maxSamples, setMaxSamples] = useState(48);
  const [bounces, setBounces] = useState(3);
  const [exposure, setExposure] = useState(1.12);
  const [engineMode, setEngineMode] = useState<'gpu_pathtracer' | 'webgl2_gi_fallback'>('gpu_pathtracer');
  const [ptDataUrl, setPtDataUrl] = useState<string | null>(null);

  const [beforeUrl, setBeforeUrl] = useState<string | null>(null);
  const [afterUrl, setAfterUrl] = useState<string | null>(null);
  const [sliderPct, setSliderPct] = useState(55);
  const [selectedMood, setSelectedMood] = useState<PhotorealMoodId>('golden_hour');
  const [isAiRendering, setIsAiRendering] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiMeta, setAiMeta] = useState<{ model?: string; latencyMs?: number; caption?: string }>({});

  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const ptRendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const snapshotCacheRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setBeforeUrl(null);
      setAfterUrl(null);
      setAiError(null);
      setSamples(0);
      return;
    }
    const snap = captureSnapshot();
    snapshotCacheRef.current = snap;
    setBeforeUrl(snap);
  }, [isOpen, captureSnapshot]);

  // Progressive Path-Traced / GI Studio Renderer inside modal canvas
  useEffect(() => {
    if (!isOpen || activeTab !== 'pathtracer') return;
    const host = canvasHostRef.current;
    if (!host) return;

    const w = Math.max(480, Math.min(960, host.clientWidth || 720));
    const h = Math.max(280, Math.min(540, Math.round((w * 9) / 16)));

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        preserveDrawingBuffer: true,
        powerPreference: 'high-performance',
      });
    } catch {
      return;
    }
    renderer.setPixelRatio(1);
    renderer.setSize(w, h);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = exposure;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.setAttribute('data-testid', 'd5-render-canvas');
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    host.appendChild(renderer.domElement);
    ptRendererRef.current = renderer;

    const ptScene = new THREE.Scene();
    ptScene.background = new THREE.Color('#DCE9F7');

    let cam: THREE.Camera;
    if (sourceCamera instanceof THREE.PerspectiveCamera) {
      const c = sourceCamera.clone();
      c.aspect = w / h;
      c.updateProjectionMatrix();
      cam = c;
    } else if (sourceCamera instanceof THREE.OrthographicCamera) {
      cam = sourceCamera.clone();
    } else {
      const c = new THREE.PerspectiveCamera(44, w / h, 0.2, 400);
      c.position.set(22, 16, 24);
      c.lookAt(0, 5, 0);
      cam = c;
    }

    // Build clean mesh-only scene clone if sourceScene is available, or lit architectural showcase fallback
    let clonedMeshes = 0;
    if (sourceScene) {
      sourceScene.traverse((obj) => {
        if (
          obj instanceof THREE.Mesh &&
          obj.visible &&
          obj.name !== 'exterior-sky-dome' &&
          obj.geometry &&
          !obj.geometry.getAttribute('position')?.array?.length === false
        ) {
          const posAttr = obj.geometry.getAttribute('position');
          if (!posAttr || posAttr.count === 0 || !Number.isFinite(posAttr.getX(0))) return;
          const m = obj.clone();
          obj.updateWorldMatrix(true, false);
          m.position.setFromMatrixPosition(obj.matrixWorld);
          m.quaternion.setFromRotationMatrix(obj.matrixWorld);
          m.scale.setFromMatrixScale(obj.matrixWorld);
          ptScene.add(m);
          clonedMeshes += 1;
        }
      });
    }

    if (clonedMeshes === 0) {
      // Architectural plinth & showcase massing fallback (e.g. iframe interior mode)
      const ground = new THREE.Mesh(
        new THREE.BoxGeometry(36, 0.2, 36),
        new THREE.MeshStandardMaterial({ color: '#D6D0C4', roughness: 0.85 }),
      );
      ground.position.y = -0.1;
      ptScene.add(ground);
      const texUrl = snapshotCacheRef.current;
      if (texUrl) {
        const loader = new THREE.TextureLoader();
        loader.load(texUrl, (tex) => {
          tex.colorSpace = THREE.SRGBColorSpace;
          const card = new THREE.Mesh(
            new THREE.PlaneGeometry(16, 9),
            new THREE.MeshStandardMaterial({ map: tex, roughness: 0.35 }),
          );
          card.position.set(0, 4.5, 0);
          ptScene.add(card);
        });
      }
      if (cam instanceof THREE.PerspectiveCamera) {
        cam.position.set(0, 4.5, 11.8);
        cam.lookAt(0, 4.5, 0);
      }
    }

    const hemi = new THREE.HemisphereLight('#EAF3FF', '#7B6D5D', 1.15);
    const sun = new THREE.DirectionalLight('#FFE4C4', 2.8);
    sun.position.set(28, 36, 22);
    ptScene.add(hemi, sun);

    let tracer: WebGLPathTracer | null = null;
    let rafId = 0;
    let cancelled = false;
    let localSample = 0;

    // Track in-flight compileAsync promises so tracer/renderer dispose waits for shader
    // compilation polling to settle instead of clearing currentProgram mid-poll (.isReady crash).
    const pendingCompiles = new Set<Promise<unknown>>();
    const origCompileAsync = renderer.compileAsync?.bind(renderer);
    if (origCompileAsync) {
      (renderer as unknown as {
        compileAsync?: (sceneObj: THREE.Object3D, compileCam?: THREE.Camera, targetScene?: THREE.Scene | null) => Promise<THREE.Object3D>;
      }).compileAsync = (sceneObj: THREE.Object3D, compileCam?: THREE.Camera, targetScene?: THREE.Scene | null) => {
        if (cancelled) return Promise.resolve(sceneObj);
        const p = origCompileAsync(sceneObj, compileCam as THREE.Camera, targetScene ?? undefined).finally(() => {
          pendingCompiles.delete(p);
        });
        pendingCompiles.add(p);
        return p;
      };
    }

    try {
      tracer = new WebGLPathTracer(renderer);
      tracer.bounces = bounces;
      tracer.tiles.set(2, 2);
      tracer.renderScale = 0.75;
      tracer.setScene(ptScene, cam);
      setEngineMode('gpu_pathtracer');
    } catch {
      tracer = null;
      setEngineMode('webgl2_gi_fallback');
    }

    const tick = () => {
      if (cancelled) return;
      if (localSample < maxSamples) {
        if (tracer) {
          try {
            tracer.renderSample();
          } catch {
            tracer = null;
            setEngineMode('webgl2_gi_fallback');
            renderer.render(ptScene, cam);
          }
        } else {
          renderer.render(ptScene, cam);
        }
        localSample += 1;
        setSamples(localSample);
        if (localSample === 1 || localSample % 8 === 0 || localSample === maxSamples) {
          try {
            setPtDataUrl(renderer.domElement.toDataURL('image/png'));
          } catch {
            // ignore readback issues
          }
        }
      }
      if (localSample < maxSamples) {
        rafId = requestAnimationFrame(tick);
      }
    };
    rafId = requestAnimationFrame(tick);

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      if (renderer.domElement.parentNode === host) {
        host.removeChild(renderer.domElement);
      }
      ptRendererRef.current = null;
      const finalizeDispose = () => {
        try {
          tracer?.dispose();
        } catch {
          // ignore dispose cleanup errors
        }
        try {
          renderer.dispose();
        } catch {
          // ignore dispose cleanup errors
        }
      };
      if (pendingCompiles.size > 0) {
        void Promise.allSettled(Array.from(pendingCompiles)).then(finalizeDispose);
      } else {
        finalizeDispose();
      }
    };
  }, [isOpen, activeTab, bounces, maxSamples, exposure, sourceScene, sourceCamera]);

  const handleRunAiPhotoreal = async (mood: PhotorealMoodId = selectedMood) => {
    setSelectedMood(mood);
    setActiveTab('ai');
    setAiError(null);
    const snap = beforeUrl || captureSnapshot();
    if (!snap) {
      setAiError('Could not capture 3D viewport frame.');
      return;
    }
    setBeforeUrl(snap);
    setIsAiRendering(true);
    try {
      const token = authService.getSession()?.token;
      const res = await fetch('/api/ai/render-photoreal', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          imageBase64: snap,
          viewType,
          mood,
          sceneContext,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.imageBase64) {
        setAiError(data?.error || `Photoreal render failed (${res.status})`);
      } else {
        setAfterUrl(data.imageBase64);
        setAiMeta({
          model: data.model,
          latencyMs: data.latencyMs,
          caption: data.caption,
        });
      }
    } catch (err) {
      setAiError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsAiRendering(false);
    }
  };

  const handleSavePng = () => {
    const target =
      activeTab === 'pathtracer'
        ? ptDataUrl || ptRendererRef.current?.domElement.toDataURL('image/png')
        : afterUrl || beforeUrl;
    if (!target) return;
    const a = document.createElement('a');
    a.href = target;
    a.download = `d5-render-${viewType}-${activeTab}-${Date.now()}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  if (!isOpen) return null;

  return (
    <div
      data-testid="d5-render-studio-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-md p-4"
    >
      <div className="w-full max-w-5xl rounded-2xl border border-amber-400/30 bg-[#11161F] text-slate-100 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 border-b border-white/10 bg-black/40">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-lg bg-amber-500/20 border border-amber-400/40 flex items-center justify-center">
              <Sun className="w-4 h-4 text-amber-400" />
            </div>
            <div>
              <div className="text-sm font-bold text-white flex items-center gap-2">
                <span>D5 Path-Traced &amp; AI Render Studio</span>
                <span className="px-2 py-0.5 rounded-full bg-sky-500/20 border border-sky-400/35 text-[10px] font-mono text-sky-200">
                  {activeTab === 'pathtracer'
                    ? engineMode === 'gpu_pathtracer'
                      ? 'three-gpu-pathtracer BVH'
                      : 'WebGL2 GI Progressive'
                    : aiMeta.model || 'gemini-nano-banana-2.1'}
                </span>
              </div>
              <div className="text-[11px] text-slate-400">{sceneContext}</div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-lg bg-black/45 p-0.5 border border-white/10 text-[11px]">
              <button
                type="button"
                data-testid="d5-tab-pathtracer"
                onClick={() => setActiveTab('pathtracer')}
                className={`px-3 py-1 rounded-md font-semibold transition cursor-pointer ${
                  activeTab === 'pathtracer' ? 'bg-amber-500 text-slate-950' : 'text-slate-300 hover:text-white'
                }`}
              >
                Real-Time Path Tracer
              </button>
              <button
                type="button"
                data-testid="d5-tab-ai"
                onClick={() => setActiveTab('ai')}
                className={`px-3 py-1 rounded-md font-semibold transition cursor-pointer ${
                  activeTab === 'ai' ? 'bg-amber-500 text-slate-950' : 'text-slate-300 hover:text-white'
                }`}
              >
                AI Photoreal Render
              </button>
            </div>
            <button
              type="button"
              data-testid="d5-save-png-btn"
              onClick={handleSavePng}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-[11px] font-bold cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Save PNG</span>
            </button>
            <button
              type="button"
              data-testid="d5-close-btn"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer"
              aria-label="Close D5 Render Studio"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Viewport Body */}
        <div className="p-4 flex-1 overflow-y-auto space-y-3">
          {activeTab === 'pathtracer' ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 rounded-xl bg-black/35 border border-white/10 text-[11px]">
                <div className="flex items-center gap-4">
                  <span data-testid="d5-sample-counter" className="font-mono text-amber-300 font-semibold">
                    Sample {samples} / {maxSamples}
                  </span>
                  <label className="flex items-center gap-2 text-slate-300">
                    <span>Exposure: {exposure.toFixed(2)}</span>
                    <input
                      type="range"
                      min={0.7}
                      max={1.8}
                      step={0.05}
                      value={exposure}
                      onChange={(e) => setExposure(Number(e.target.value))}
                      className="w-24 accent-amber-400"
                    />
                  </label>
                  <label className="flex items-center gap-2 text-slate-300">
                    <span>Bounces: {bounces}</span>
                    <input
                      type="range"
                      min={1}
                      max={5}
                      step={1}
                      value={bounces}
                      onChange={(e) => {
                        setSamples(0);
                        setBounces(Number(e.target.value));
                      }}
                      className="w-20 accent-amber-400"
                    />
                  </label>
                  <label className="flex items-center gap-2 text-slate-300">
                    <span>Target Samples</span>
                    <select
                      value={maxSamples}
                      onChange={(e) => {
                        setSamples(0);
                        setMaxSamples(Number(e.target.value));
                      }}
                      className="bg-slate-900 border border-white/15 rounded px-1.5 py-0.5 text-[11px]"
                    >
                      <option value={24}>24 (Draft)</option>
                      <option value={48}>48 (Studio)</option>
                      <option value={64}>64 (Ultra)</option>
                    </select>
                  </label>
                </div>
                <button
                  type="button"
                  data-testid="d5-ai-render-btn"
                  onClick={() => void handleRunAiPhotoreal(selectedMood)}
                  className="flex items-center gap-1 px-3 py-1 rounded-lg bg-gradient-to-r from-amber-500 to-orange-500 text-slate-950 font-bold cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Enhance via AI Nano Banana</span>
                </button>
              </div>

              <div
                ref={canvasHostRef}
                className="w-full min-h-[320px] rounded-xl overflow-hidden border border-white/10 bg-slate-950 flex items-center justify-center"
              />
            </>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-black/35 border border-white/10 text-[11px]">
                <div className="flex flex-wrap items-center gap-1.5">
                  {MOOD_OPTIONS.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => void handleRunAiPhotoreal(m.id)}
                      disabled={isAiRendering}
                      className={`px-2.5 py-1 rounded-lg border transition cursor-pointer ${
                        selectedMood === m.id
                          ? 'bg-amber-500 text-slate-950 border-amber-400 font-bold'
                          : 'bg-white/5 border-white/15 text-slate-200 hover:bg-white/10'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  data-testid="d5-ai-render-btn"
                  onClick={() => void handleRunAiPhotoreal(selectedMood)}
                  disabled={isAiRendering}
                  className="flex items-center gap-1 px-3 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold cursor-pointer disabled:opacity-50"
                >
                  {isAiRendering ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                  <span>Render Photoreal</span>
                </button>
              </div>

              {aiError && (
                <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-rose-950/60 border border-rose-400/40 text-rose-200 text-xs">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{aiError}</span>
                </div>
              )}

              <div className="relative w-full aspect-video rounded-xl overflow-hidden border border-white/10 bg-slate-950">
                {beforeUrl && (
                  <img
                    src={beforeUrl}
                    alt="3D Viewport Snapshot"
                    className="absolute inset-0 w-full h-full object-contain"
                  />
                )}
                {afterUrl && (
                  <img
                    src={afterUrl}
                    alt="AI Photoreal Render"
                    className="absolute inset-0 w-full h-full object-contain"
                    style={{ clipPath: `inset(0 ${100 - sliderPct}% 0 0)` }}
                  />
                )}
                {isAiRendering && (
                  <div className="absolute inset-0 bg-black/55 flex flex-col items-center justify-center gap-2 text-amber-200 text-xs font-semibold">
                    <Loader2 className="w-6 h-6 animate-spin" />
                    <span>Rendering photorealistic rays via Gemini Nano Banana 2.1...</span>
                  </div>
                )}
              </div>

              {afterUrl && (
                <div className="flex items-center gap-3 text-[11px] text-slate-300">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-amber-400" />
                  <span>Before / After Split ({sliderPct}%)</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={sliderPct}
                    onChange={(e) => setSliderPct(Number(e.target.value))}
                    className="flex-1 accent-amber-400"
                  />
                  {aiMeta.latencyMs && <span className="font-mono text-emerald-300">{aiMeta.latencyMs}ms</span>}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
