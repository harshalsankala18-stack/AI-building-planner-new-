import React from 'react';
import { Check, Palette, X } from 'lucide-react';
import type { InteriorThemeId } from '@ai-floor-planner/core';

export interface InteriorThemesDrawerProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
  readonly activeThemeId?: string;
  readonly onApplyTheme: (themeId: InteriorThemeId) => void;
}

const THEME_CARDS: Array<{
  id: InteriorThemeId;
  name: string;
  subtitle: string;
  palette: [string, string, string, string];
}> = [
  {
    id: 'warm_minimalist',
    name: 'Warm Minimalist',
    subtitle: 'Sunlit travertine, European oak floors, lime plaster & brushed brass',
    palette: ['#E8DFD3', '#C9A97E', '#EFEAE2', '#C9A35E'],
  },
  {
    id: 'italian_marble_luxury',
    name: 'Italian Marble Luxury',
    subtitle: 'Calacatta marble salons, dark walnut, cognac leather & champagne bronze',
    palette: ['#F3EFE8', '#523523', '#8E795E', '#D5B574'],
  },
  {
    id: 'japandi_oak',
    name: 'Japandi Oak',
    subtitle: 'Fluted oak accent walls, herringbone oak, warm linen & matte black steel',
    palette: ['#C7A174', '#B79367', '#EFEAE2', '#1E2228'],
  },
  {
    id: 'modern_dark_accent',
    name: 'Modern Dark Accent',
    subtitle: 'Speckled terrazzo, charcoal feature walls, smoked glass & bouclé',
    palette: ['#343A42', '#DCD7CE', '#2B3037', '#697A88'],
  },
];

export const InteriorThemesDrawer: React.FC<InteriorThemesDrawerProps> = ({
  isOpen,
  onClose,
  activeThemeId,
  onApplyTheme,
}) => {
  if (!isOpen) return null;

  return (
    <aside
      data-testid="3d-themes-drawer"
      className="fixed top-[106px] left-4 w-[310px] rounded-2xl border border-white/15 bg-[#1B1F24]/95 text-[#F8FAFC] shadow-2xl backdrop-blur-xl z-40 overflow-hidden"
    >
      <div className="flex items-center justify-between px-4 py-3 border-b border-white/10 bg-black/25">
        <div className="flex items-center gap-2">
          <Palette className="w-4 h-4 text-amber-400" />
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-200">
            Interior Style Themes
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white transition cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-3 space-y-2.5">
        {THEME_CARDS.map((card) => {
          const isActive = activeThemeId === card.id;
          return (
            <button
              key={card.id}
              type="button"
              data-testid={`interior-theme-card-${card.id}`}
              onClick={() => onApplyTheme(card.id)}
              className={`w-full text-left p-3 rounded-xl border transition cursor-pointer ${
                isActive
                  ? 'border-amber-400 bg-amber-500/15 shadow-lg'
                  : 'border-white/10 bg-white/5 hover:bg-white/10'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white">{card.name}</span>
                {isActive && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/25 text-amber-300 text-[10px] font-semibold">
                    <Check className="w-3 h-3" /> Active
                  </span>
                )}
              </div>
              <p className="mt-1 text-[11px] text-slate-400 leading-snug">{card.subtitle}</p>
              <div className="mt-2.5 flex items-center gap-1.5">
                {card.palette.map((hex, i) => (
                  <span
                    key={i}
                    className="h-3.5 flex-1 rounded-md border border-white/20"
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>
            </button>
          );
        })}
      </div>
    </aside>
  );
};
