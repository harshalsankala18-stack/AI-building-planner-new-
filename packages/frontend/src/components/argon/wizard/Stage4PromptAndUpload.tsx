import { readIntent } from '@ai-floor-planner/core';
import React, { useState } from 'react';
import { Sparkles, Upload, FileText, X, Check, Lightbulb } from 'lucide-react';
import { useStudioStore } from '../../../stores/useStudioStore';
import { ARCHITECTURAL_CLAUSES, composeArchitecturalBrief } from '../../../services/architectural-brief';
import { ArgonBadge, ArgonCard, ArgonButton } from '../ui';
import { BUILDING_SHAPE_OPTIONS } from './BuildingShapeSelector';

export const Stage4PromptAndUpload: React.FC = () => {
  const { wizard, updateWizard, applyEnhancedBrief, syncPromptFromSteps } = useStudioStore();
  const [uploadError, setUploadError] = useState('');
  const [isUploading, setIsUploading] = useState(false);

  const [service, setService] = useState('Checking the generation service…');
  React.useEffect(() => {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 5000);
    let active = true;
    fetch('/api/v1/health', { signal: abort.signal, cache: 'no-store' }).then(async response => {
      if (!response.ok) throw new Error();
      const { gemini, briefInterpreter } = await response.json();
      if (!active) return;
      if (briefInterpreter?.model === 'local-stub' || gemini?.model === 'local-stub') setService('Local development mode · deterministic planning');
      else if (gemini?.status === 'REACHABLE') setService('Gemini assistance verified · ' + gemini.model);
      else if (gemini?.status === 'NOT_VERIFIED') setService('Gemini configured · generation not yet verified. Deterministic fallback available.');
      else if (gemini?.status === 'NOT_CONFIGURED') setService('Deterministic planning · Gemini is not configured.');
      else setService('Gemini assistance unavailable · ' + (gemini?.status ?? 'unknown') + '. Deterministic fallback available.');
    }).catch(() => {
      if (active) setService('Generation service unreachable. Check the backend connection before generating.');
    }).finally(() => clearTimeout(timer));
    return () => { active = false; clearTimeout(timer); abort.abort(); };
  }, []);

  const [enhancing, setEnhancing] = useState(false);
  const [enhanceMessage, setEnhanceMessage] = useState('');

  const enhanceBrief = async () => {
    setEnhancing(true);
    setEnhanceMessage('');
    try {
      const response = await fetch('/api/ai/enhance-brief', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ brief: wizard.aiPrompt, intakeBrief: composeArchitecturalBrief(wizard) }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) throw new Error('Brief enhancement failed.');
      const result: { brief?: unknown; source?: unknown } = await response.json();
      if (typeof result.brief !== 'string' || !result.brief.trim()) throw new Error('Missing brief.');
      if (applyEnhancedBrief(wizard, result.brief)) {
        setEnhanceMessage(result.source === 'gemini' ? 'Enhanced with Gemini.' : 'Enhanced using the intake details.');
      }
    } catch {
      setEnhanceMessage('Enhancement is unavailable. Your current brief is still ready to edit.');
    } finally {
      setEnhancing(false);
    }
  };

  const summary=composeArchitecturalBrief(wizard);
  const extra=wizard.aiPrompt.startsWith(summary)?wizard.aiPrompt.slice(summary.length):wizard.aiPrompt;
  const understood=readIntent(extra);
  const promptLines = wizard.aiPrompt.split('\n');
  const cruciformClause = ARCHITECTURAL_CLAUSES[0][1];
  const isClauseActive = (clause: string) => (
    clause === cruciformClause
      ? wizard.buildingShape === 'cruciform_plus' || promptLines.includes(clause)
      : promptLines.includes(clause)
  );
  const toggleClause = (clause: string) => {
    const selected = wizard.selectedClauses ?? [];
    const active = isClauseActive(clause);
    if (clause === cruciformClause) {
      const nextShape = active ? 'rectangular' : 'cruciform_plus';
      const nextClauses = selected.filter((c) => c !== clause);
      updateWizard({
        buildingShape: nextShape,
        buildingShapeExplicit: true,
        selectedClauses: nextClauses,
      });
      return;
    }
    const nextClauses = active
      ? selected.filter((c) => c !== clause)
      : [...selected, clause];
    const nextWizard = { ...wizard, selectedClauses: nextClauses };
    updateWizard({
      selectedClauses: nextClauses,
      aiPrompt: composeArchitecturalBrief(nextWizard),
      aiPromptEdited: wizard.aiPromptEdited,
    });
  };

  const handleFileUpload = (file?: File) => {
    setUploadError('');
    if (!file) return;

    if (file.size > 25 * 1024 * 1024) {
      setUploadError('File size exceeds the 25 MB limit.');
      return;
    }

    if (!['image/png', 'image/jpeg', 'application/pdf'].includes(file.type)) {
      setUploadError('Please select a PNG, JPG or PDF architectural drawing.');
      return;
    }

    setIsUploading(true);
    const reader = new FileReader();
    reader.onload = () => {
      updateWizard({
        referenceSketchName: file.name,
        referenceImage: {
          name: file.name,
          mimeType: file.type,
          dataUrl: String(reader.result),
        },
      });
      setIsUploading(false);
    };
    reader.onerror = () => {
      setUploadError('Failed to read the selected file.');
      setIsUploading(false);
    };
    reader.readAsDataURL(file);
  };

  const clearUploadedFile = () => {
    updateWizard({
      referenceSketchName: undefined,
      referenceImage: undefined,
    });
    setUploadError('');
  };

  const selectedShapeMeta = BUILDING_SHAPE_OPTIONS.find((opt) => opt.shape === wizard.buildingShape)
    ?? BUILDING_SHAPE_OPTIONS[0]!;

  return (
    <div className="space-y-6 animate-fadeIn">
      {/* Authoritative Intake Summary Strip */}
      <ArgonCard variant="surface" className="p-3.5 sm:px-4 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2 font-mono text-argon-text" data-testid="step4-shape-summary">
          <ArgonBadge variant="leather" size="sm">
            Shape: {selectedShapeMeta.label}
          </ArgonBadge>
          <span className="text-argon-muted">·</span>
          <span>Plot: {wizard.plotWidthM} × {wizard.plotDepthM} m</span>
          <span className="text-argon-muted">·</span>
          <span>{wizard.floorsCount} Floors ({wizard.flatsPerFloor} flats/floor)</span>
        </div>
        <span className="text-[11px] text-argon-muted font-medium">
          {selectedShapeMeta.subtitle}
        </span>
      </ArgonCard>

      <p role="status" data-testid="generation-health" className="text-xs text-argon-muted">{service}</p>
      {/* AI Architectural Guidance Prompt */}
      <ArgonCard className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-argon-border/70">
          <h3 className="text-sm font-bold text-argon-text flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-argon-accent" />
            <span>AI Architectural Prompt & Guidance</span>
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            {wizard.aiPromptEdited && (
              <button
                type="button"
                data-testid="sync-prompt-from-steps-btn"
                onClick={syncPromptFromSteps}
                className="text-xs font-semibold text-amber-700 hover:text-amber-900 underline underline-offset-2 px-2 py-1"
              >
                Sync from Steps 1–3
              </button>
            )}
            <ArgonButton
              type="button"
              size="sm"
              variant="secondary"
              data-testid="auto-enhance-prompt-btn"
              loading={enhancing}
              leftIcon={<Sparkles className="h-4 w-4" />}
              onClick={() => void enhanceBrief()}
            >
              Auto-Enhance Prompt
            </ArgonButton>
          </div>
        </div>

        <p className="text-xs text-argon-muted leading-relaxed">
          Provide contextual instructions or design principles to guide floor plan synthesis, spatial zoning, and facade fenestration.
        </p>

        <textarea
          rows={7}
          aria-label="Architectural prompt"
          data-testid="architectural-prompt"
          style={{ backgroundColor: "var(--argon-card)", color: "var(--argon-text)" }}
          value={wizard.aiPrompt}
          onChange={(e) => updateWizard({ aiPrompt: e.target.value })}
          placeholder="Describe room layout preferences, orientation priorities, circulation requirements, or architectural style..."
          className="w-full bg-argon-card text-argon-text border border-argon-border rounded-xl p-4 text-sm font-sans focus:outline-none focus:border-argon-btn focus:ring-1 focus:ring-argon-btn transition-colors placeholder:text-argon-muted/50 leading-relaxed"
        />

        <section className="rounded-xl border border-argon-border p-3 text-sm" aria-label="What I understood">
          <h3 className="font-semibold">What I understood</h3>
          <p>{wizard.buildingShape} · {wizard.flatsPerFloor} flats per floor · {Object.entries(wizard.bhkCounts).filter(([,n])=>n).map(([bhk,n])=>n+' × '+bhk).join(', ')}</p>
          {understood.map((r,i)=><button type="button" className="mt-2 block text-left underline" key={i} onClick={()=>{
            const field=document.querySelector<HTMLTextAreaElement>('[data-testid="architectural-prompt"]');
            const start=wizard.aiPrompt.indexOf(r.phrase,wizard.aiPrompt.length-extra.length+r.offset);
            field?.focus();field?.setSelectionRange(start,start+r.phrase.length);
          }}>{r.key==='unknown'?'Unverified':r.hard?'Required':'Preference'} · {r.label} — {r.phrase}</button>)}
          <p className="mt-2 text-xs">Select a phrase to edit it. Unverified text and preferences require review.</p>
        </section>
        {enhanceMessage && <p role="status" className="text-xs text-argon-muted">{enhanceMessage}</p>}
        <div className="space-y-2 pt-1">
          <div className="text-[11px] font-mono text-argon-muted flex items-center gap-1.5 font-semibold uppercase">
            <Lightbulb className="w-3.5 h-3.5 text-argon-warn" />
            <span>Architectural preferences</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {ARCHITECTURAL_CLAUSES.map(([label, clause]) => (
              <button
                key={label}
                type="button"
                aria-pressed={isClauseActive(clause)}
                onClick={() => toggleClause(clause)}
                className="text-left text-xs bg-argon-surface/70 hover:bg-argon-surface text-argon-text border border-argon-border rounded-lg px-3 py-1.5 transition-colors aria-pressed:bg-argon-accent/20"
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </ArgonCard>

      {/* Reference Drawing Upload */}
      <ArgonCard className="space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-argon-border/70">
          <h3 className="text-sm font-bold text-argon-text flex items-center gap-2">
            <Upload className="w-4 h-4 text-argon-btn" />
            <span>Reference Site Plan or Concept Sketch (Optional)</span>
          </h3>
          <span className="text-xs text-argon-muted font-mono">PNG, JPG, PDF up to 25MB</span>
        </div>

        {wizard.referenceSketchName ? (
          <div className="p-4 bg-argon-surface/80 border border-argon-border rounded-xl flex items-center justify-between">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-lg bg-argon-pass/15 border border-argon-pass/30 text-argon-pass flex items-center justify-center shrink-0">
                <FileText className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold text-argon-text truncate font-mono">
                  {wizard.referenceSketchName}
                </div>
                <div className="text-xs text-argon-pass flex items-center gap-1 font-medium mt-0.5">
                  <Check className="w-3.5 h-3.5" />
                  <span>Ready for AI visual cross-referencing</span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={clearUploadedFile}
              className="p-1.5 rounded-lg text-argon-muted hover:text-argon-error hover:bg-argon-error/10 transition-colors"
              title="Remove file"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <div className="border-2 border-dashed border-argon-border rounded-xl p-8 text-center bg-argon-surface/30 hover:bg-argon-surface/60 transition-colors">
            <div className="w-12 h-12 rounded-xl bg-argon-accent/20 border border-argon-accent/40 text-argon-btn flex items-center justify-center mx-auto mb-3">
              <Upload className="w-6 h-6" />
            </div>
            <h4 className="text-sm font-bold text-argon-text">
              Drop Reference Drawing Here or Browse
            </h4>
            <p className="text-xs text-argon-muted mt-1 max-w-md mx-auto">
              Upload existing CAD floor drawings, municipal boundary surveyed plots, or architect hand sketches.
            </p>

            <input
              type="file"
              id="argon-ref-upload"
              accept="image/png,image/jpeg,application/pdf"
              className="hidden"
              onChange={(e) => handleFileUpload(e.target.files?.[0])}
            />

            <div className="mt-4">
              <label
                htmlFor="argon-ref-upload"
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-argon-btn hover:bg-argon-btnHover text-argon-card text-xs font-bold cursor-pointer transition-colors shadow-xs"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{isUploading ? 'Uploading...' : 'Browse Local File...'}</span>
              </label>
            </div>

            {uploadError && (
              <p role="alert" className="text-xs text-argon-error font-medium mt-3">
                {uploadError}
              </p>
            )}
          </div>
        )}
      </ArgonCard>
    </div>
  );
};
