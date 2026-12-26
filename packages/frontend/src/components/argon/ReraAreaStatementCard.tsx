import { withAreaAssessment } from '@ai-floor-planner/planning-engine';
import { ApartmentAreaReport } from './ApartmentAreaReport';
import React, { useEffect, useMemo, useRef } from 'react';
import type { Building } from '@ai-floor-planner/core';
import { computeReraAreaStatement } from '@ai-floor-planner/planning-engine';

export interface ReraAreaStatementCardProps {
  readonly building: Building;
  readonly compact?: boolean;
  readonly onClose?: () => void;
}

/** Dialog owns scrolling so the report can grow without displacing the close action. */
export function ReraAreaStatementDialog({ building, onClose }: { building: Building; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label="RERA Area and FSI Statement"
      className="m-auto w-[calc(100%-2rem)] max-w-3xl max-h-[calc(100dvh-2rem)] rounded-xl bg-slate-900 p-0 text-slate-100 overflow-y-auto overscroll-contain backdrop:bg-slate-950/70"
      onCancel={onClose}
      onClick={event => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-slate-700 bg-slate-900 px-4 py-2">
        <strong>RERA Area and FSI Statement</strong>
        <button type="button" className="rounded bg-slate-700 px-3 py-1 hover:bg-slate-600" onClick={onClose}>Close</button>
      </div>
      <ReraAreaStatementCard building={building} />
    </dialog>
  );
}

export const ReraAreaStatementCard: React.FC<ReraAreaStatementCardProps> = ({
  building,
  compact = false,
  onClose,
}) => {
  const statement = useMemo(
    () => building.metadata?.reraAreaStatement ?? computeReraAreaStatement(building),
    [building],
  );
  const report = useMemo(() => withAreaAssessment(building).metadata.areaAssessment, [building]);
  if (report) return <div data-testid="rera-area-statement" className="rounded-xl bg-slate-900 p-3 text-slate-100">
    {onClose && <button type="button" className="float-right ml-3 px-3 py-1" onClick={onClose}>Close</button>}
    <p className="px-4 py-1 text-xs">Plot {statement.plotAreaSqft.toLocaleString()} sq ft · Indicative FSI {statement.consumedFsi} · Coverage {statement.groundCoveragePct}%</p>
    <ApartmentAreaReport report={report} />
  </div>;
  const fsiOk = statement.consumedFsi <= statement.permissibleFsi + 0.05;
  const covOk = statement.groundCoveragePct <= statement.maxGroundCoveragePct + 1;

  return (
    <div
      data-testid="rera-area-statement"
      className={`rounded-xl border border-slate-700/80 bg-slate-900/95 text-slate-100 shadow-lg ${
        compact ? 'p-3' : 'p-4'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-800">
        <div>
          <h3 className="text-sm font-bold text-slate-100">RERA Area &amp; FSI Statement</h3>
          <p className="text-[11px] text-slate-400">
            Plot {statement.plotAreaSqft.toLocaleString()} sq ft ({statement.plotAreaSqm} m²) · Loading{' '}
            {statement.averageLoadingPct}%
          </p>
        </div>
        <div className="flex items-center gap-2 text-[11px] font-mono">
          <span
            className={`px-2 py-0.5 rounded border ${
              fsiOk
                ? 'bg-emerald-950/70 text-emerald-300 border-emerald-700/60'
                : 'bg-amber-950/70 text-amber-300 border-amber-700/60'
            }`}
          >
            FSI {statement.consumedFsi.toFixed(2)} / {statement.permissibleFsi.toFixed(2)}
          </span>
          <span
            className={`px-2 py-0.5 rounded border ${
              covOk
                ? 'bg-emerald-950/70 text-emerald-300 border-emerald-700/60'
                : 'bg-amber-950/70 text-amber-300 border-amber-700/60'
            }`}
          >
            Coverage {statement.groundCoveragePct.toFixed(1)}% / {statement.maxGroundCoveragePct}%
          </span>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300"
            >
              Close
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2 my-3 text-xs">
        <div className="rounded-lg bg-slate-950/80 border border-slate-800 p-2">
          <div className="text-[10px] uppercase text-slate-400">Total RERA Carpet</div>
          <div className="text-sm font-bold text-emerald-300 font-mono">
            {Math.round(statement.totalReraCarpetSqft).toLocaleString()} sq ft
          </div>
        </div>
        <div className="rounded-lg bg-slate-950/80 border border-slate-800 p-2">
          <div className="text-[10px] uppercase text-slate-400">Total Built-Up</div>
          <div className="text-sm font-bold text-amber-300 font-mono">
            {Math.round(statement.totalBuiltUpSqft).toLocaleString()} sq ft
          </div>
        </div>
        <div className="rounded-lg bg-slate-950/80 border border-slate-800 p-2">
          <div className="text-[10px] uppercase text-slate-400">Super Built-Up</div>
          <div className="text-sm font-bold text-sky-300 font-mono">
            {Math.round(statement.totalSuperBuiltUpSqft).toLocaleString()} sq ft
          </div>
        </div>
      </div>

      {statement.flats.length > 0 && (
        <div className="max-h-56 overflow-auto rounded-lg border border-slate-800">
          <table className="w-full text-left text-[11px] font-mono">
            <thead className="bg-slate-950 text-slate-400 sticky top-0">
              <tr>
                <th className="px-2 py-1.5">Flat</th>
                <th className="px-2 py-1.5">Type</th>
                <th className="px-2 py-1.5 text-right">Carpet</th>
                <th className="px-2 py-1.5 text-right">Balcony</th>
                <th className="px-2 py-1.5 text-right">Built-Up</th>
                <th className="px-2 py-1.5 text-right">Super BU</th>
                <th className="px-2 py-1.5 text-right">Eff %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {statement.flats.slice(0, compact ? 8 : 32).map((f) => (
                <tr key={`${f.floorLabel}_${f.flatNumber}`} className="hover:bg-slate-800/40">
                  <td className="px-2 py-1 text-slate-200 font-semibold">{f.flatNumber}</td>
                  <td className="px-2 py-1 text-slate-400">{f.bhkType}</td>
                  <td className="px-2 py-1 text-right text-emerald-300">
                    {Math.round(f.reraCarpetSqft)}
                  </td>
                  <td className="px-2 py-1 text-right text-slate-300">
                    {Math.round(f.exclusiveBalconySqft)}
                  </td>
                  <td className="px-2 py-1 text-right text-amber-300">
                    {Math.round(f.builtUpSqft)}
                  </td>
                  <td className="px-2 py-1 text-right text-sky-300">
                    {Math.round(f.superBuiltUpSqft)}
                  </td>
                  <td className="px-2 py-1 text-right text-slate-300">{f.carpetEfficiencyPct}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
