import React, { useState } from 'react';
import { Loader2, Send, Sparkles, Wand2, X } from 'lucide-react';

export interface EngineeringAdvisorRecommendation {
  readonly id: string;
  readonly title: string;
  readonly rationale: string;
  readonly impactSummary: string;
  readonly suggestedConcreteGrade?: 'M25' | 'M30' | 'M35' | 'M40';
}

export interface EngineeringAdvisorToolCall {
  readonly tool: string;
  readonly engine: string;
  readonly ok: boolean;
  readonly resultSummary: string;
}

export interface EngineeringAiAdvisorDrawerProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
  readonly domain: 'structural' | 'bim';
  readonly testIdPrefix: string;
  readonly isLoading: boolean;
  readonly errorMessage?: string | null;
  readonly modelName?: string;
  readonly summary?: string;
  readonly badgeText?: string;
  readonly recommendations?: readonly EngineeringAdvisorRecommendation[];
  readonly bulletLists?: ReadonlyArray<{ readonly title: string; readonly items: readonly string[] }>;
  readonly toolCalls?: readonly EngineeringAdvisorToolCall[];
  readonly svgPreview?: string;
  readonly answer?: string;
  readonly onAskQuestion: (question: string) => void;
  readonly onApplyRecommendation?: (rec: EngineeringAdvisorRecommendation) => void;
}

export const EngineeringAiAdvisorDrawer: React.FC<EngineeringAiAdvisorDrawerProps> = ({
  isOpen,
  onClose,
  domain,
  testIdPrefix,
  isLoading,
  errorMessage,
  modelName = 'gemini-4-hydrogen',
  summary,
  badgeText,
  recommendations,
  bulletLists,
  toolCalls,
  svgPreview,
  answer,
  onAskQuestion,
  onApplyRecommendation,
}) => {
  const [question, setQuestion] = useState('');

  if (!isOpen) return null;

  return (
    <aside
      data-testid={`${testIdPrefix}-drawer`}
      className="fixed md:absolute top-14 right-3 bottom-16 z-40 w-[min(420px,calc(100vw-24px))] rounded-2xl border border-indigo-400/35 bg-[#12161E]/95 text-slate-100 shadow-2xl backdrop-blur-xl flex flex-col overflow-hidden"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-white/10 bg-black/35">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-amber-400" />
          <div>
            <div className="text-xs font-bold text-white flex items-center gap-1.5">
              <span>{domain === 'structural' ? 'AI Structural Engineer' : 'AI BIM & MEP Advisor'}</span>
              <span className="px-1.5 py-0.5 rounded bg-indigo-500/25 text-indigo-200 text-[9px] font-mono">
                {modelName}
              </span>
            </div>
            {badgeText && <div className="text-[10px] text-emerald-300 font-semibold">{badgeText}</div>}
          </div>
        </div>
        <button
          type="button"
          data-testid={`${testIdPrefix}-close`}
          onClick={onClose}
          className="p-1 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3 text-xs">
        {isLoading && !summary && (
          <div className="flex items-center gap-2 py-8 justify-center text-slate-300">
            <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
            <span>Evaluating real project engineering metrics via Gemini 4 Hydrogen...</span>
          </div>
        )}

        {errorMessage && (
          <div className="p-3 rounded-xl bg-rose-950/60 border border-rose-400/40 text-rose-200 text-[11px]">
            {errorMessage}
          </div>
        )}

        {summary && (
          <div
            data-testid={`${testIdPrefix}-summary`}
            className="p-3 rounded-xl bg-white/5 border border-white/10 text-slate-200 leading-relaxed"
          >
            {summary}
          </div>
        )}

        {recommendations && recommendations.length > 0 && (
          <div className="space-y-2">
            <div className="text-[10px] font-bold uppercase tracking-wider text-amber-300">
              Value-Engineering Recommendations
            </div>
            {recommendations.map((rec) => (
              <div
                key={rec.id}
                className="p-3 rounded-xl bg-slate-900/90 border border-slate-700/80 space-y-1.5"
              >
                <div className="font-semibold text-white">{rec.title}</div>
                <div className="text-[11px] text-slate-300">{rec.rationale}</div>
                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-[10px] font-mono text-emerald-300">{rec.impactSummary}</span>
                  {onApplyRecommendation && (
                    <button
                      type="button"
                      data-testid={`${testIdPrefix}-apply-fea-btn`}
                      onClick={() => onApplyRecommendation(rec)}
                      className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-[10px] font-bold cursor-pointer"
                    >
                      <Wand2 className="w-3 h-3" />
                      <span>Apply &amp; Re-Run Real FEA</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {bulletLists &&
          bulletLists.map((blk) =>
            blk.items.length > 0 ? (
              <div key={blk.title} className="space-y-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-sky-300">{blk.title}</div>
                <ul className="space-y-1.5">
                  {blk.items.map((item, idx) => (
                    <li
                      key={`${blk.title}-${idx}`}
                      className="p-2.5 rounded-xl bg-slate-900/90 border border-slate-700/70 text-[11px] text-slate-200"
                    >
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null,
          )}

        {toolCalls && toolCalls.length > 0 && (
          <div data-testid={`${testIdPrefix}-tool-calls`} className="space-y-1.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-teal-300">
              Verified IfcMCP &amp; QuickJS Sandbox Audit
            </div>
            <div className="space-y-1">
              {toolCalls.map((tc, idx) => (
                <div
                  key={`${tc.tool}-${idx}`}
                  className="p-2 rounded-lg bg-slate-900/95 border border-slate-700/80 text-[10px] flex flex-col gap-0.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-white">{tc.tool}</span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[9px] font-semibold ${
                        tc.ok ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'
                      }`}
                    >
                      {tc.engine}
                    </span>
                  </div>
                  <div className="text-slate-300">{tc.resultSummary}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {svgPreview && (
          <div data-testid={`${testIdPrefix}-svg-preview`} className="space-y-1">
            <div className="text-[10px] font-bold uppercase tracking-wider text-cyan-300">
              2D Orthographic Plan Slice (IfcMCP)
            </div>
            <div className="rounded-xl border border-slate-700 bg-slate-950 p-2 overflow-hidden">
              <img
                src={`data:image/svg+xml;utf8,${encodeURIComponent(svgPreview)}`}
                alt="2D Orthographic IFC Plan Slice"
                className="w-full max-h-44 object-contain"
              />
            </div>
          </div>
        )}

        {answer && (
          <div
            data-testid={`${testIdPrefix}-answer`}
            className="p-3 rounded-xl bg-indigo-950/50 border border-indigo-400/35 text-[11px] text-indigo-100 leading-relaxed"
          >
            <div className="text-[10px] font-bold text-indigo-300 mb-1">
              {domain === 'bim' ? 'Grounded OpenBIM Copilot Answer' : 'Gemini 4 Engineering Answer'}
            </div>
            {answer}
          </div>
        )}
      </div>

      {/* Interactive Q&A Footer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const q = question.trim();
          if (!q || isLoading) return;
          onAskQuestion(q);
          setQuestion('');
        }}
        className="p-3 border-t border-white/10 bg-black/35 flex items-center gap-1.5"
      >
        <input
          type="text"
          data-testid={`${testIdPrefix}-input`}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={
            domain === 'structural'
              ? 'Ask AI Structural Engineer...'
              : 'Ask AI BIM & MEP Coordinator...'
          }
          className="flex-1 bg-slate-900 border border-white/15 rounded-xl px-3 py-1.5 text-[11px] text-white outline-none focus:border-indigo-400"
        />
        <button
          type="submit"
          data-testid={`${testIdPrefix}-send`}
          disabled={isLoading || !question.trim()}
          className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-indigo-500 hover:bg-indigo-400 text-white text-[11px] font-bold cursor-pointer disabled:opacity-45"
        >
          {isLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
        </button>
      </form>
    </aside>
  );
};
