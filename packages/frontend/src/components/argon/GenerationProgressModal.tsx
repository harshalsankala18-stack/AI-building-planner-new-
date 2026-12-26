import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  AlertTriangle,
  Clock,
  Sparkles,
  X,
  RotateCcw,
} from 'lucide-react';
import type { PipelineStageId, PipelineStageProgressEvent } from '@ai-floor-planner/planning-engine';
import { ArgonButton } from './ui';

interface GenerationProgressModalProps {
  readonly isOpen: boolean;
  readonly error?: string;
  readonly requestTimeoutMs?: number;
  readonly progress?: PipelineStageProgressEvent | null;
  readonly onCancel?: () => void;
  readonly onRetry?: () => void;
}

const STAGE_LABELS: Record<PipelineStageId, string> = {
  PLOT_BOUNDARY_SOLVE: 'AI Prompt & Constraint Extraction · Validating Plot & Setbacks',
  UNIT_SPATIAL_SLICING: 'Solving Multi-Unit Spatial Layout & Proportions',
  WALL_AND_OPENING_TOPOLOGY: 'Assembling Wall & Door Circulation Topology',
  COLUMN_AND_BEAM_GRID: 'Placing Structure (S-COLS & S-BEAM)',
  GEOMETRY_ZERO_ERROR_AUDIT: 'Auditing Geometry & >= 85 Compliance Gate',
  UDCPR_CHECK: 'Measured UDCPR / NBC Assessment',
  COMPLETE: 'Finalizing Canonical Manifest',
};

const ORDERED_STAGES = Object.keys(STAGE_LABELS) as PipelineStageId[];

export const GenerationProgressModal: React.FC<GenerationProgressModalProps> = ({
  isOpen,
  error,
  requestTimeoutMs,
  progress,
  onCancel,
  onRetry,
}) => {
  const [elapsedMs, setElapsedMs] = useState(0);
  const startedAtRef = useRef<number | null>(null);

  const hasError = Boolean(error) || progress?.status === 'FAILED';
  const isCompleted = progress?.stage === 'COMPLETE' && progress?.status === 'COMPLETED';
  const isTerminal = hasError || isCompleted;

  useEffect(() => {
    if (!isOpen) {
      startedAtRef.current = null;
      setElapsedMs(0);
      return;
    }
    const startedAt = startedAtRef.current ?? performance.now();
    startedAtRef.current = startedAt;
    const tick = () => setElapsedMs(Math.round(performance.now() - startedAt));
    if (isTerminal) {
      tick();
      return;
    }
    const timer = setInterval(tick, 100);
    return () => clearInterval(timer);
  }, [isOpen, isTerminal]);

  if (!isOpen) return null;
  const failureLabel = progress?.status === 'FAILED'
    ? `Failed at ${STAGE_LABELS[progress.stage]}`
    : requestTimeoutMs ? 'Project generation request failed' : 'Could not generate the project';
  const totalElapsedSec = (elapsedMs / 1000).toFixed(1);

  return (
    <div data-testid="generation-progress-modal" role="dialog" aria-modal="true" aria-labelledby="generation-title" className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-argon-text/40 backdrop-blur-sm animate-fadeIn">
      <div className="w-full max-w-2xl bg-argon-card border border-argon-border rounded-2xl shadow-xl overflow-hidden text-argon-text flex flex-col">
        {/* Header Bar */}
        <div className="flex items-center justify-between px-6 py-4.5 border-b border-argon-border bg-argon-surface/90">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-argon-btn text-argon-card flex items-center justify-center shadow-xs">
              <Sparkles className="w-4 h-4 animate-pulse" />
            </div>
            <div>
              <div className="text-[11px] font-mono font-bold uppercase tracking-wider text-argon-muted">
                ARGON 4 SOLVER ENGINE
              </div>
              <h2 id="generation-title" className="text-base font-bold text-argon-text mt-0.5 tracking-tight">
                Synthesizing Architectural Building Model
              </h2>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-argon-card border border-argon-border text-xs font-mono text-argon-text shadow-2xs">
              <Clock className="w-3.5 h-3.5 text-argon-btn" />
              <span data-testid="generation-modal-elapsed">{totalElapsedSec}s</span>
            </div>
            {onCancel && (
              <button
                onClick={onCancel}
                className="p-1.5 rounded-lg hover:bg-argon-surface text-argon-muted hover:text-argon-text transition-colors"
                title={hasError ? 'Close' : 'Cancel generation'}
              >
                <X className="w-5 h-5" />
              </button>
            )}
          </div>
        </div>

        {progress && (
          <div className="w-full bg-argon-surface h-2 relative overflow-hidden">
            <div
              className="h-full bg-argon-btn transition-all duration-300 ease-out"
              style={{ width: `${progress.progressPercent}%` }}
            />
          </div>
        )}

        <div className="p-6 space-y-3.5 max-h-[60vh] overflow-y-auto argon-scrollbar">
          {!progress && !hasError && (
            <div role="status" className="flex items-center gap-3 rounded-xl border border-argon-accent bg-argon-accent/15 p-4">
              <div className="w-4 h-4 shrink-0 border-2 border-argon-btn border-t-transparent rounded-full animate-spin" />
              <div>
                <div className="text-sm font-semibold">
                  {requestTimeoutMs ? 'Waiting for the project generation service' : 'Preparing the project request'}
                </div>
                {requestTimeoutMs && (
                  <p className="mt-1 text-xs text-argon-muted">
                    Checks will be available when the server responds. The request can take up to {requestTimeoutMs / 1000} seconds.
                  </p>
                )}
              </div>
            </div>
          )}
          {progress && <div className="space-y-2">
            {ORDERED_STAGES.map((stage, idx) => {
              const status = progress.stageStatuses[stage];
              const state = status === 'COMPLETED' ? 'completed'
                : status === 'RUNNING' ? 'active' : status === 'FAILED' ? 'error' : 'pending';
              const stageMs = Math.round(progress.stageTimingsMs[stage]);
              return (
                <div
                  key={stage}
                  className={`p-3.5 rounded-xl border transition-all ${
                    state === 'active'
                      ? 'bg-argon-accent/15 border-argon-accent shadow-2xs'
                      : state === 'completed'
                      ? 'bg-argon-pass/10 border-argon-pass/30'
                      : state === 'error'
                      ? 'bg-argon-error/10 border-argon-error/40'
                      : 'bg-argon-surface/30 border-argon-border/50 opacity-60'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <div className="w-5 h-5 shrink-0 flex items-center justify-center">
                      {state === 'completed' && <CheckCircle2 className="w-5 h-5 text-argon-pass" />}
                      {state === 'active' && (
                        <div className="w-4 h-4 border-2 border-argon-btn border-t-transparent rounded-full animate-spin" />
                      )}
                      {state === 'error' && <AlertTriangle className="w-5 h-5 text-argon-error" />}
                      {state === 'pending' && <div className="w-4 h-4 border-2 border-argon-border rounded-full" />}
                    </div>
                    <span
                      className={`text-sm font-semibold flex items-center justify-between w-full ${
                        state === 'active'
                          ? 'text-argon-btn font-bold'
                          : state === 'completed'
                          ? 'text-argon-text'
                          : state === 'error'
                          ? 'text-argon-error'
                          : 'text-argon-muted'
                      }`}
                    >
                      <span>
                        0{idx + 1}. {STAGE_LABELS[stage]}
                      </span>
                      <small className="font-mono text-xs text-argon-muted font-normal">
                        {status}{stageMs > 0 ? ` · ${stageMs} ms` : ''}
                      </small>
                    </span>
                  </div>
                </div>
              );
            })}
          </div>}

          {hasError && (
            <div data-testid="generation-error-banner" role="alert" className="p-4 rounded-xl bg-argon-error/15 border border-argon-error/30 text-argon-error text-xs font-medium">
              <div className="font-bold uppercase tracking-wider text-[11px] mb-1">
                {failureLabel}
              </div>
              <div>
                {error || progress?.errors?.at(-1)?.description || 'Generation failed. Review the plot and room program.'}
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-6 py-4 border-t border-argon-border bg-argon-surface/90 flex items-center justify-between">
          <div className="text-xs text-argon-muted font-mono">
            <span>Automated checks require professional review.</span>
          </div>
          <div className="flex items-center gap-3">
            {hasError && onRetry && (
              <ArgonButton
                variant="primary"
                size="sm"
                leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                onClick={onRetry}
              >
                Retry Generation
              </ArgonButton>
            )}
            {onCancel && (
              <ArgonButton
                variant="secondary"
                size="sm"
                onClick={onCancel}
              >
                {hasError ? 'Close' : 'Cancel'}
              </ArgonButton>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
