import React, { useMemo, useState } from 'react';
import { Building2, Check, Sparkles } from 'lucide-react';
import {
  INDIAN_BUILDING_STYLES,
  type IndianBuildingStyleId,
  type IndianMetroCity,
} from '@ai-floor-planner/core';
import { useStudioStore } from '../../stores/useStudioStore';
import { ArgonBadge, ArgonCard } from '../argon/ui';
import { renderBuildingStyleThumbnail } from './BuildingStyleThumbnailRenderer';

type CityFilter = 'all' | IndianMetroCity;

const CITY_TABS: ReadonlyArray<{ readonly id: CityFilter; readonly label: string; readonly count: number }> = [
  { id: 'all', label: 'All (24)', count: 24 },
  { id: 'mumbai', label: 'Mumbai (6)', count: 6 },
  { id: 'pune', label: 'Pune (6)', count: 6 },
  { id: 'delhi', label: 'Delhi NCR (6)', count: 6 },
  { id: 'bengaluru', label: 'Bengaluru (6)', count: 6 },
];

export const BuildingStyleGallery: React.FC = () => {
  const { wizard, updateWizard } = useStudioStore();
  const [cityFilter, setCityFilter] = useState<CityFilter>('all');
  const [fallbackIds, setFallbackIds] = useState<Record<string, boolean>>({});

  const selectedId = wizard.buildingStyleId;
  const visibleStyles = useMemo(
    () => (cityFilter === 'all' ? INDIAN_BUILDING_STYLES : INDIAN_BUILDING_STYLES.filter((s) => s.city === cityFilter)),
    [cityFilter],
  );

  const fallbackThumbnails = useMemo(() => {
    const map = new Map<IndianBuildingStyleId, string>();
    for (const style of visibleStyles) {
      if (fallbackIds[style.id]) {
        map.set(style.id, renderBuildingStyleThumbnail(style.id));
      }
    }
    return map;
  }, [visibleStyles, fallbackIds]);

  const handleSelectStyle = (styleId: IndianBuildingStyleId) => {
    const spec = INDIAN_BUILDING_STYLES.find((s) => s.id === styleId);
    if (!spec) return;
    const canSuggestShape = !wizard.buildingShapeExplicit && wizard.buildingShape === 'rectangular';
    updateWizard({
      buildingStyleId: spec.id,
      ...(canSuggestShape ? { buildingShape: spec.recommendedMassingShape, buildingShapeExplicit: false } : {}),
      cornerWindowStyle: spec.cornerWindowDefault,
      staggeredBalconies: Boolean(spec.planningBiases.staggeredBalconies),
      ...(spec.planningBiases.singleUnitBuilderFloor ? { flatsPerFloor: 2 as const } : {}),
    });
  };

  const activeStyle = INDIAN_BUILDING_STYLES.find((s) => s.id === selectedId);

  return (
    <ArgonCard data-testid="building-style-gallery" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-argon-border/70">
        <div>
          <h3 className="text-sm font-bold text-argon-text flex items-center gap-2">
            <Building2 className="w-4 h-4 text-argon-btn" />
            <span>Indian Metro Architectural Style Gallery (24 Curated Typologies)</span>
          </h3>
          <p className="text-[11px] text-argon-muted">
            Optional regional aesthetic — configures facade materials, balcony detailing &amp; roofline crown without overriding your chosen building shape.
          </p>
        </div>
        {activeStyle ? (
          <ArgonBadge variant="leather" size="sm">
            {activeStyle.cityLabel} · {activeStyle.regulatoryCode}
          </ArgonBadge>
        ) : (
          <ArgonBadge variant="neutral" size="sm">
            Default Contemporary
          </ArgonBadge>
        )}
      </div>

      {/* City Filter Tabs */}
      <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Filter building styles by Indian metro city">
        {CITY_TABS.map((tab) => {
          const active = cityFilter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`style-city-tab-${tab.id}`}
              onClick={() => setCityFilter(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${
                active
                  ? 'bg-argon-btn text-white border-argon-btn shadow-2xs'
                  : 'bg-argon-surface/60 text-argon-muted border-argon-border hover:text-argon-text hover:bg-argon-surface'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Style Photo Card Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
        {visibleStyles.map((style) => {
          const isSelected = style.id === selectedId;
          const useFallback = Boolean(fallbackIds[style.id]);
          const thumbSrc = useFallback
            ? (fallbackThumbnails.get(style.id) ?? renderBuildingStyleThumbnail(style.id))
            : `/assets/building-styles/${style.id}.webp`;
          return (
            <button
              key={style.id}
              type="button"
              data-testid={`style-card-${style.id}`}
              aria-pressed={isSelected}
              onClick={() => handleSelectStyle(style.id)}
              className={`group rounded-xl border overflow-hidden text-left transition flex flex-col ${
                isSelected
                  ? 'border-argon-btn ring-2 ring-argon-btn/50 bg-argon-btn/10 shadow-sm'
                  : 'border-argon-border bg-argon-surface/50 hover:bg-argon-surface hover:border-argon-accent/60'
              }`}
            >
              <div className="relative h-28 w-full bg-slate-100 overflow-hidden">
                {thumbSrc ? (
                  <img
                    src={thumbSrc}
                    alt={`${style.name} photorealistic architectural style preview`}
                    className="w-full h-full object-cover"
                    loading="lazy"
                    onError={() => {
                      if (!fallbackIds[style.id]) {
                        setFallbackIds((prev) => ({ ...prev, [style.id]: true }));
                      }
                    }}
                  />
                ) : (
                  <div
                    className="w-full h-full flex items-center justify-center text-xs font-mono"
                    style={{ background: `linear-gradient(135deg, ${style.primaryColor}, ${style.accentColor})` }}
                  >
                    {style.cityLabel}
                  </div>
                )}
                <span className="absolute top-2 left-2 px-2 py-0.5 rounded bg-slate-900/75 text-white text-[10px] font-mono font-bold uppercase tracking-wide">
                  {style.cityLabel}
                </span>
                {isSelected && (
                  <span className="absolute top-2 right-2 w-5 h-5 rounded-full bg-argon-btn text-white flex items-center justify-center shadow">
                    <Check className="w-3.5 h-3.5" />
                  </span>
                )}
              </div>

              <div className="p-2.5 space-y-1 flex-1 flex flex-col justify-between">
                <div>
                  <div className="text-xs font-bold text-argon-text leading-snug flex items-center justify-between gap-1">
                    <span className="line-clamp-1">{style.name}</span>
                  </div>
                  <p className="text-[11px] text-argon-muted line-clamp-2 mt-0.5 leading-tight">
                    {style.tagline}
                  </p>
                </div>
                <div className="pt-1.5 flex items-center justify-between text-[10px] font-mono text-argon-muted border-t border-argon-border/40">
                  <span className="inline-flex items-center gap-1">
                    <Sparkles className="w-3 h-3 text-argon-btn" />
                    {style.balconyStyle.replace('_', ' ')}
                  </span>
                  <span className="flex items-center gap-1">
                    <span
                      className="w-2.5 h-2.5 rounded-full border border-black/20"
                      style={{ backgroundColor: style.primaryColor }}
                    />
                    <span
                      className="w-2.5 h-2.5 rounded-full border border-black/20"
                      style={{ backgroundColor: style.accentColor }}
                    />
                  </span>
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </ArgonCard>
  );
};
