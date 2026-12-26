import { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, LayoutGrid, Layers, Square, Circle } from 'lucide-react';
import { useStudioStore, type BhkType } from '../../../stores/useStudioStore';
import { ArgonCard } from '../ui';
import { createArgonRequest } from '../../../services/argon-request';
import {
  profiles, capacityPatch, estimateCapacity, type Programme, type FitRequest, type FitReply,
} from '../../../services/floor-capacity';

const sqft = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 }) + ' sq ft';
const types: BhkType[] = ['1BHK', '2BHK', '3BHK', '4BHK'];
const icons = [Layers, Square, Circle, LayoutGrid];

export function FloorCapacity() {
  const { wizard, updateWizard, getProjectSetupWizardData } = useStudioStore();
  const [profile, selectProfile] = useState(0);
  const [programme, setProgramme] = useState<Programme>('mix');
  const shape = profiles[profile]!.shape ?? wizard.buildingShape;
  const preview = useMemo(() => estimateCapacity(wizard, shape, programme), [wizard, shape, programme]);
  const standard = useMemo(() => types.map(t => estimateCapacity(wizard, shape, t).estimate), [wizard, shape]);
  const [reply, setReply] = useState<FitReply>();
  const [busy, setBusy] = useState(false);
  const active = useRef<Worker | null>(null);
  const timeout = useRef<number | undefined>(undefined);
  function cancel() {
    window.clearTimeout(timeout.current);
    active.current?.terminate();
    active.current = null;
  }
  useEffect(() => {
    setReply(undefined);
    setBusy(false);
    return cancel;
  }, [preview, profile]);

  function check() {
    setBusy(true);
    setReply(undefined);
    function finish(result: FitReply) {
      cancel();
      setBusy(false);
      setReply(result);
    }
    try {
      const request: FitRequest = { fitCandidates: preview.checks.map(count =>
        createArgonRequest(getProjectSetupWizardData(capacityPatch(wizard, shape, programme, count)))) };
      const worker = new Worker(new URL('../../../services/argon-planning.worker.ts', import.meta.url), { type: 'module' });
      active.current = worker;
      worker.onmessage = (event: MessageEvent<FitReply>) => {
        if (active.current === worker) finish(event.data);
      };
      worker.onerror = () => {
        if (active.current === worker) finish({ fit: null, message: 'Fit check unavailable. Please retry.' });
      };
      timeout.current = window.setTimeout(() => finish({ fit: null, message: 'Check timed out. Try one mix at a time.' }), 90000);
      worker.postMessage(request);
    } catch (error) {
      finish({ fit: null, message: error instanceof Error ? error.message : 'Check the project settings.' });
    }
  }

  const { estimate, footprint } = preview;
  const fit = reply?.fit;
  const custom = wizard.areaMode === 'custom_rera' && wizard.customAreaConfig?.targetCarpetAreaSqft;
  const action = 'rounded-lg px-3 py-2 text-xs font-semibold bg-argon-btn text-argon-card disabled:opacity-50';
  return (
    <ArgonCard className="space-y-4">
      <h3 className="text-sm font-bold text-argon-text">Space efficiency</h3>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {profiles.map((p, i) => {
          const Icon = icons[i]!;
          return (
          <button type="button" key={p.label} aria-pressed={profile === i} onClick={() => selectProfile(i)}
            className={'rounded-xl border p-3 text-left text-xs ' + (profile === i
              ? 'border-argon-btn bg-argon-btn/10' : 'border-argon-border hover:border-argon-btn')}>
            <span className="mb-2 flex items-center justify-between text-argon-btn">
              <Icon size={16} aria-hidden />{profile === i && <CheckCircle2 size={15} aria-hidden />}
            </span>
            <span className="block font-semibold text-argon-text">{p.label}</span>
            <span className="mt-1 block text-argon-muted">{p.note}</span>
          </button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex flex-wrap items-center gap-2 text-xs font-semibold text-argon-text">Apartment size
          <select value={programme} onChange={e => setProgramme(e.target.value as Programme)}
            className="max-w-full rounded-lg border border-argon-border bg-argon-card px-2 py-2">
            <option value="mix">Current flat mix</option>
            {types.map((t,i) => <option value={t} key={t}>
              {t} · {sqft(custom || wizard.bhkCarpetAreas[t])} · {standard[i] ? '~' + standard[i]!.count + '/floor' : 'Check fit'}
            </option>)}
          </select>
        </label>
        {shape !== wizard.buildingShape && <button type="button" className="text-xs font-semibold text-argon-btn"
          onClick={() => updateWizard({ buildingShape: shape })}>Use this shape only</button>}
      </div>
      <div className="space-y-2 rounded-xl border border-argon-border p-3 text-xs text-argon-muted" aria-live="polite">
        {fit ? <>
          <p className="text-sm font-bold text-argon-text">Exact fit · {fit.count} per floor · {fit.count * wizard.floorsCount} flats total</p>
          <p>Typical floor · Carpet {sqft(fit.carpet)} · Built-up {sqft(fit.builtUp)} · Common {sqft(fit.common)}
            {' '}· Loading {fit.loading.toFixed(2)}%</p>
          <p>Floor area {sqft(fit.floorArea)} · Open voids {sqft(fit.court)} · Uses {(100 * fit.floorArea / preview.envelope).toFixed(1)}% of the setback envelope</p>
          {estimate && estimate.count > fit.count &&
            <p>Area alone suggested {estimate.count}. Only {fit.count} per floor were confirmed. Larger counts remain unverified.</p>}
          <p>{fit.parkingReview && 'Review the parking shortfall. '}Municipal approval requires separate review.</p>
        </> : <>
          <p className="font-semibold text-argon-text">{estimate
            ? (programme === 'mix' ? 'Selected mix' : 'Estimated capacity') + ' · ' + estimate.count +
              ' per floor · ' + estimate.count * wizard.floorsCount + ' flats across ' + wizard.floorsCount + ' floors'
            : footprint ? 'No fit at this loading estimate.' : 'Check the setbacks, flat count and carpet sizes.'}</p>
          {footprint && <p>Potential floor area {sqft(footprint.floorArea)} · Open court excluded {sqft(footprint.court)}</p>}
          <p>Estimate assumes {preview.loading}% over carpet for walls, balconies and shared space.
            {' '}Select a BHK size to compare up to 6 flats per floor. Individual carpet overrides are retained.</p>
        </>}
        <p>Plot {sqft(preview.site)} · After setbacks {sqft(preview.envelope)}</p>
        <p>Exact search covers 1–4 flats in a rectangle and 4 in a wing plan.</p>
        {['curved_arc', 'triangle_wedge', 'y_shape_triwing'].includes(shape) &&
          <p>Exact wing plans use a stepped outline with right angles.</p>}
        {busy && <p>Generating and checking layouts…</p>}
        {reply?.message && <p className="text-argon-text">{reply.message}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={fit ? 'text-xs font-semibold px-3 text-argon-btn' : action}
          onClick={check} disabled={!preview.checks.length || busy}>Check exact fit</button>
        {fit && <button type="button" className={action}
          onClick={() => updateWizard(capacityPatch(wizard, shape, programme, fit.count))}>Apply shape, mix and exact targets</button>}
      </div>
    </ArgonCard>
  );
}
