import React from 'react';
import { Check, Shapes } from 'lucide-react';
import { INDIAN_FLOOR_PLATES, feasibilityFootprint, isIndianFloorPlate, type BuildingShape } from '@ai-floor-planner/core';
import { useStudioStore } from '../../../stores/useStudioStore';
import { ArgonBadge, ArgonCard } from '../ui';

export interface BuildingShapeOption {
  shape: BuildingShape;
  label: string;
  subtitle: string;
  tooltip: string;
}

export const BUILDING_SHAPE_OPTIONS: readonly BuildingShapeOption[] = [
  {
    shape: 'rectangular',
    label: 'Compact Block',
    subtitle: 'Double-Loaded Rect',
    tooltip: 'Compact rectangular floor plate maximizing net carpet area with double-loaded central core.',
  },
  {
    shape: 'cruciform_plus',
    label: '+ Cruciform',
    subtitle: '4-Wing Cross OTS',
    tooltip: 'Four radiating apartment wings separated by 5–6 ft inter-flat OTS lightwells for 3-side daylight.',
  },
  {
    shape: 'h_shape',
    label: 'H-Shape',
    subtitle: 'Twin Wings + 2 Courts',
    tooltip: 'Twin parallel residential wings linked by a central bridge core framing North & South courtyards.',
  },
  {
    shape: 't_shape',
    label: 'T-Shape',
    subtitle: 'Bar + Central Stem',
    tooltip: 'Primary frontage bar joined to a central rear stem wing around a shared circulation hub.',
  },
  {
    shape: 'u_shape',
    label: 'U-Shape',
    subtitle: 'Courtyard Perimeter',
    tooltip: 'Three-sided perimeter wing massing wrapping a landscaped open-to-sky central courtyard.',
  },
  {
    shape: 'l_shape',
    label: 'L-Shape',
    subtitle: 'Corner Pavilion',
    tooltip: 'Dual-aspect corner wings framing a sheltered open-to-sky corner garden court.',
  },
  {
    shape: 'curved_arc',
    label: 'Curved / Arc',
    subtitle: 'Swept Crescent',
    tooltip: 'Swept architectural crescent footprint offering panoramic arc frontage and radial unit bays.',
  },
  ...Object.entries(INDIAN_FLOOR_PLATES).map(([shape, label]) => ({
    shape: shape as BuildingShape, label, subtitle: '', tooltip: label,
  })),
] as const;

const ShapeThumbnail: React.FC<{ shape: BuildingShape; active: boolean }> = ({ shape, active }) => {
  const wallStroke = active ? '#181D23' : '#5C6672';
  const wingFill = active ? 'rgba(180, 83, 9, 0.16)' : 'rgba(111, 98, 87, 0.10)';
  const coreFill = active ? '#B45309' : '#8C7D70';

  if (isIndianFloorPlate(shape)) {
    const {outline,courts} = feasibilityFootprint(shape,{x:0,y:0,w:38000,h:36000});
    const d = [outline,...courts].map(p => 'M'+p.points.map(q => q.x+','+q.y).join(' L')+' Z').join(' ');
    return <svg viewBox="-2000 -2000 42000 40000" aria-hidden="true" className="w-14 h-10 shrink-0">
      <path d={d} fill={wingFill} fillRule="evenodd" stroke={wallStroke} strokeWidth={750} />
    </svg>;
  }
  return (
    <svg
      viewBox="0 0 64 44"
      className="w-14 h-10 shrink-0"
      aria-hidden="true"
    >
      {/* Subtle drafting site frame */}
      <rect
        x="3"
        y="3"
        width="58"
        height="38"
        rx="2"
        fill="none"
        stroke={active ? 'rgba(180, 83, 9, 0.25)' : 'rgba(216, 202, 184, 0.7)'}
        strokeWidth="0.8"
        strokeDasharray="2 2"
      />

      {shape === 'rectangular' && (
        <>
          <rect x="10" y="10" width="44" height="24" rx="1.5" fill={wingFill} stroke={wallStroke} strokeWidth="1.6" />
          <rect x="28" y="11" width="8" height="22" fill={coreFill} opacity="0.35" />
          <rect x="29.5" y="18" width="5" height="8" rx="0.8" fill={coreFill} />
        </>
      )}

      {shape === 'cruciform_plus' && (
        <>
          <path
            d="M 24 6 H 40 V 15 H 53 V 29 H 40 V 38 H 24 V 29 H 11 V 15 H 24 Z"
            fill={wingFill}
            stroke={wallStroke}
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
          <rect x="27" y="17" width="10" height="10" rx="1" fill={coreFill} opacity="0.85" />
        </>
      )}

      {shape === 'h_shape' && (
        <>
          <path
            d="M 10 7 H 23 V 17 H 41 V 7 H 54 V 37 H 41 V 27 H 23 V 37 H 10 Z"
            fill={wingFill}
            stroke={wallStroke}
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
          <rect x="27" y="18" width="10" height="8" rx="1" fill={coreFill} opacity="0.85" />
        </>
      )}

      {shape === 't_shape' && (
        <>
          <path
            d="M 10 8 H 54 V 20 H 39 V 37 H 25 V 20 H 10 Z"
            fill={wingFill}
            stroke={wallStroke}
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
          <rect x="27" y="11" width="10" height="8" rx="1" fill={coreFill} opacity="0.85" />
        </>
      )}

      {shape === 'u_shape' && (
        <>
          <path
            d="M 10 8 H 22 V 25 H 42 V 8 H 54 V 36 H 10 Z"
            fill={wingFill}
            stroke={wallStroke}
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
          <rect x="27" y="27" width="10" height="7" rx="1" fill={coreFill} opacity="0.85" />
        </>
      )}

      {shape === 'l_shape' && (
        <>
          <path
            d="M 12 7 H 26 V 24 H 52 V 37 H 12 Z"
            fill={wingFill}
            stroke={wallStroke}
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
          <rect x="15" y="26" width="9" height="8" rx="1" fill={coreFill} opacity="0.85" />
        </>
      )}

      {shape === 'curved_arc' && (
        <>
          <path
            d="M 9 32 Q 32 4 55 32 L 47 37 Q 32 18 17 37 Z"
            fill={wingFill}
            stroke={wallStroke}
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
          <rect x="28" y="17" width="8" height="6" rx="1" fill={coreFill} opacity="0.85" />
        </>
      )}
    </svg>
  );
};

export const BuildingShapeSelector: React.FC = () => {
  const { wizard, setBuildingShape } = useStudioStore();
  const activeShape = wizard.buildingShape ?? 'rectangular';

  return (
    <ArgonCard className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-argon-border/70">
        <div className="flex items-center gap-2">
          <Shapes className="w-4 h-4 text-argon-btn" />
          <h3 className="text-sm font-bold text-argon-text">
            Building Shape &amp; Massing Selector
          </h3>
        </div>
        <ArgonBadge variant="leather" size="sm">
          {BUILDING_SHAPE_OPTIONS.length} Floor Plate Silhouettes
        </ArgonBadge>
      </div>

      <p className="text-xs text-argon-muted leading-relaxed">
        Choose the architectural footprint massing for your typical upper floors. Selecting a shape dynamically updates the AI design brief and solver geometry.
      </p>

      <div
        role="group"
        aria-label="Building shape and massing options"
        className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3"
      >
        {BUILDING_SHAPE_OPTIONS.map((option) => {
          const isSelected = activeShape === option.shape;
          return (
            <button
              key={option.shape}
              type="button"
              data-testid={`shape-option-${option.shape}`}
              aria-pressed={isSelected}
              title={option.tooltip}
              onClick={() => setBuildingShape(option.shape)}
              className={`group relative rounded-xl p-3 text-left transition-all flex flex-col gap-2 ${
                isSelected
                  ? 'bg-argon-card border-2 border-[#B45309] text-argon-text shadow-sm ring-2 ring-[#B45309]/20'
                  : 'bg-argon-surface/40 border border-argon-border text-argon-text hover:bg-argon-surface/80 hover:border-argon-muted'
              }`}
            >
              <div data-testid={`shape-card-${option.shape}`} className="flex items-start justify-between gap-2">
                <ShapeThumbnail shape={option.shape} active={isSelected} />
                {isSelected && (
                  <span className="w-5 h-5 rounded-full bg-[#B45309] text-white flex items-center justify-center shrink-0 shadow-2xs">
                    <Check className="w-3 h-3" />
                  </span>
                )}
              </div>

              <div className="min-w-0">
                <div className="text-xs font-bold tracking-tight text-argon-text truncate">
                  {option.label}
                </div>
                <div className="text-[11px] font-mono text-argon-muted truncate mt-0.5">
                  {option.subtitle}
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </ArgonCard>
  );
};
