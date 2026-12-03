import { useEffect, useMemo, useRef, useState } from 'react';
import type { Building, Floor } from '@ai-floor-planner/core';
import { authService } from '../../services/auth-service';
import { floorplanPreview } from './floorplan-photo-preview';

const presets = {
  anglePreset: {
    isometric_45_front: '45° Isometric Front',
    isometric_45_rear: '45° Isometric Rear',
    top_down_dollhouse: 'Top-Down 3D',
  },
  backdrop: {
    dark_obsidian: 'Dark Obsidian (Warm Glow)',
    bright_white: 'Bright Daylight White',
  },
  interiorStyle: {
    warm_editorial_glow: 'Warm Editorial Glow',
    warm_indian_luxury: 'Warm Indian Luxury',
    japandi_oak: 'Japandi Oak',
    modern_italian_marble: 'Italian Marble',
  },
};
const cache = new WeakMap<Building, Map<string, string>>();
const pill = (on: boolean) =>
  'rounded border px-2 py-1.5 text-xs ' +
  (on
    ? 'border-amber-500 bg-amber-50 text-amber-900'
    : 'border-stone-300 bg-white text-stone-700');
export function Ai3DFloorPlanModal({
  projectId,
  building,
  floor,
  onClose,
}: {
  projectId: string;
  building: Building;
  floor: Floor;
  onClose: () => void;
}) {
  const units = useMemo(
    () =>
      Array.from(
        new Set(
          floor.rooms.map((r) => r.unitId).filter((id): id is string => !!id),
        ),
      )
        .sort()
        .map((id, i) => {
          const rooms = floor.rooms.filter((r) => r.unitId === id);
          const number =
            Math.max(1, floor.level) * 100 +
            Number(id.match(/\d+$/)?.[0] ?? i + 1);
          const type =
            floor.apartmentUnits?.find((u) => u.id === id)?.unitType ??
            rooms.filter((r) => r.type === 'bedroom').length + 'BHK';
          const sqft = Math.round(
            rooms
              .filter(
                (r) =>
                  !r.openToSky && r.type !== 'balcony' && r.type !== 'utility',
              )
              .reduce((a, r) => a + r.area, 0) / 92903.04,
          );
          return { id, number, type, sqft };
        }),
    [floor],
  );
  const [single, setSingle] = useState(false),
    [id, setId] = useState(units[0]?.id);
  const [options, setOptions] = useState({
    anglePreset: 'isometric_45_front',
    backdrop: 'dark_obsidian',
    interiorStyle: 'warm_editorial_glow',
  });
  const [preview, setPreview] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [, refresh] = useState(0),
    [slider, setSlider] = useState(100);
  const abort = useRef<AbortController | null>(null);
  const renderScope = single ? 'single_flat' : 'whole_floor',
    unitId = single ? id : undefined;
  const key = JSON.stringify([
    projectId,
    floor.id,
    renderScope,
    unitId,
    options,
  ]);
  const output = cache.get(building)?.get(key);
  useEffect(() => {
    let live = true;
    setPreview('');
    setError('');
    floorplanPreview(building, floor, unitId)
      .then((url) => {
        if (live) setPreview(url);
      })
      .catch((e) => {
        if (live) setError(String(e));
      });
    return () => {
      live = false;
    };
  }, [building, floor, unitId]);
  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => {
    const keydown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', keydown, true);
    return () => window.removeEventListener('keydown', keydown, true);
  }, [onClose]);
  async function generate() {
    setBusy(true);
    setError('');
    const controller = new AbortController();
    abort.current = controller;
    try {
      const response = await fetch(
        '/api/projects/' +
          encodeURIComponent(projectId) +
          '/ai/floorplan-to-3d-photo',
        {
          method: 'POST',
          credentials: 'include',
          headers: authService.getAuthHeaders({
            'Content-Type': 'application/json',
          }),
          signal: controller.signal,
          body: JSON.stringify({
            floorId: floor.id,
            renderScope,
            unitId,
            ...options,
            croppedPlanPngBase64: preview.split(',')[1],
          }),
        },
      );
      const body = await response.json();
      if (!response.ok)
        throw new Error(
          body.error?.message ?? 'Rendering failed (' + response.status + ')',
        );
      const img = new Image();
      img.src = 'data:' + body.mimeType + ';base64,' + body.imageBase64;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const ctx = c.getContext('2d');
      if (!ctx) throw new Error('Cannot decode the image.');
      ctx.drawImage(img, 0, 0);
      const entries = cache.get(building) ?? new Map<string, string>();
      entries.set(key, c.toDataURL('image/png'));
      cache.set(building, entries);
      setSlider(100);
      refresh((v) => v + 1);
    } catch (e) {
      if (!controller.signal.aborted)
        setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return (
    <div className="fixed inset-0 z-[150] grid place-items-center bg-black/60 p-4">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="ai3d-title"
        data-testid="ai-3d-floorplan-modal"
        className="w-full max-w-5xl max-h-[94vh] overflow-auto rounded-xl bg-stone-50 text-stone-900 p-5 shadow-2xl"
      >
        <header className="flex justify-between">
          <h2 id="ai3d-title" className="font-bold text-xl">
            AI 3D Floor Plan
          </h2>
          <button onClick={onClose} aria-label="Close">
            ✕
          </button>
        </header>
        <div className="my-3 flex flex-wrap gap-2">
          <button
            disabled={busy}
            className={pill(!single)}
            data-testid="ai3d-scope-whole-floor"
            onClick={() => setSingle(false)}
          >
            Whole Floor Plan
          </button>
          <button
            className={pill(single)}
            disabled={busy || !units.length}
            data-testid="ai3d-scope-single-flat"
            onClick={() => setSingle(true)}
          >
            Specific Flat
          </button>
        </div>
        {single && (
          <div
            data-testid="ai3d-flat-selector"
            className="mb-3 flex flex-wrap gap-1"
          >
            {units.map((u) => (
              <button
                key={u.id}
                disabled={busy}
                className={pill(id === u.id)}
                onClick={() => setId(u.id)}
              >
                Flat {u.number} · {u.type} · {u.sqft} sq ft
              </button>
            ))}
          </div>
        )}
        <div className="grid gap-4 md:grid-cols-[minmax(180px,230px)_1fr]">
          <aside>
            {(Object.keys(presets) as (keyof typeof presets)[]).map(
              (field, i) => (
                <fieldset
                  disabled={busy}
                  key={field}
                  className="mb-3 flex flex-wrap gap-1"
                >
                  <legend className="mb-1 font-semibold text-sm">
                    {['Angle', 'Backdrop', 'Interior style'][i]}
                  </legend>
                  {Object.entries(presets[field]).map(([v, label]) => (
                    <button
                      key={v}
                      className={pill(options[field] === v)}
                      onClick={() => setOptions((o) => ({ ...o, [field]: v }))}
                    >
                      {label}
                    </button>
                  ))}
                </fieldset>
              ),
            )}
            <button
              className="rounded bg-amber-800 text-white px-3 py-2"
              disabled={busy || !preview}
              onClick={generate}
            >
              {busy ? 'Rendering…' : '✨ Generate 3D Floor Plan'}
            </button>
            {error && (
              <p role="alert" className="text-red-700 text-sm mt-2">
                {error}
              </p>
            )}
          </aside>
          <div>
            <div className="relative h-[48vh] bg-white rounded border overflow-hidden">
              {preview && (
                <img
                  className="w-full h-full object-contain"
                  src={preview}
                  alt="2D crop preview"
                />
              )}
              {output && (
                <img
                  className="absolute inset-0 w-full h-full object-contain bg-stone-950"
                  style={{ clipPath: 'inset(0 ' + (100 - slider) + '% 0 0)' }}
                  src={output}
                  alt="Photoreal 3D floor plan"
                />
              )}
            </div>
            {output && (
              <div className="flex items-center gap-2 mt-2 text-sm">
                <label className="flex items-center gap-2">
                  Before / After{' '}
                  <input
                    aria-label="Before / After"
                    type="range"
                    value={slider}
                    onChange={(e) => setSlider(+e.target.value)}
                  />
                </label>
                <a
                  className={pill(false)}
                  href={output}
                  download={
                    'vanto-' +
                    (single
                      ? 'flat-' + units.find((u) => u.id === id)?.number
                      : 'floor-' + floor.level) +
                    '-3d-plan.png'
                  }
                >
                  Download HD PNG
                </a>
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
