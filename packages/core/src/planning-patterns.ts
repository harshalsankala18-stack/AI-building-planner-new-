import type { BuildingShape } from './types/multi-sheet-apartment';
import { INDIAN_FLOOR_PLATES } from './models/indian-floor-plates';

export interface PlanningPattern {
  id: string;
  version: 1;
  role: 'residential' | 'site';
  family?: BuildingShape;
  rights: 'ORIGINAL' | 'METADATA_ONLY';
  review: 'SYNTHETIC' | 'NEGATIVE' | 'UNVERIFIED';
  strategy: string;
  preferredAspect: number;
  minFrontageMm: number;
  groups?: number[][];
  stations?: number[];
}

export const patternCatalog: PlanningPattern[] = [
  ...(
    [
      'rectangular',
      'cruciform_plus',
      'h_shape',
      't_shape',
      'u_shape',
      'l_shape',
      ...Object.keys(INDIAN_FLOOR_PLATES),
    ] as BuildingShape[]
  ).map(
    (family): PlanningPattern => ({
      id: 'study-' + family,
      version: 1,
      role: 'residential',
      family,
      rights: 'ORIGINAL',
      review: 'SYNTHETIC',
      strategy: 'fit ' + family + ' footprint',
      preferredAspect: 1,
      minFrontageMm: 0,
    }),
  ),
  ...(
    [
      ['central arrival', [[0, 1, 2, 3]], [0], 1.2],
      [
        'paired stair and lift lobbies',
        [
          [0, 1],
          [2, 3],
        ],
        [-0.22, 0.22],
        1.5,
      ],
      ['central lifts and end stairs', [[0], [1, 2], [3]], [-0.32, 0, 0.32], 1.6],
      ['distributed lifts and end stairs', [[0], [1], [2], [3]], [-0.36, -0.12, 0.12, 0.36], 1.8],
    ] as const
  ).map(
    ([strategy, groups, stations, preferredAspect], i): PlanningPattern => ({
      id: 'fan-' + i,
      version: 1,
      role: 'residential',
      family: 'curved_arc',
      rights: 'ORIGINAL',
      review: 'SYNTHETIC',
      strategy,
      groups: groups.map((g) => [...g]),
      stations: [...stations],
      preferredAspect,
      minFrontageMm: 24000,
    }),
  ),
  ...['spine', 'court', 'stagger', 'pairs'].map(
    (strategy): PlanningPattern => ({
      id: 'site-' + strategy,
      version: 1,
      role: 'site',
      rights: 'ORIGINAL',
      review: 'SYNTHETIC',
      strategy,
      preferredAspect: strategy === 'spine' ? 2 : 1,
      minFrontageMm: 10000,
    }),
  ),
];

export function retrievePatterns(
  query: {
    role: PlanningPattern['role'];
    family?: BuildingShape;
    widthMm: number;
    depthMm: number;
    disabled?: readonly string[];
  },
  records: readonly PlanningPattern[] = patternCatalog,
) {
  if (!(query.widthMm > 0 && query.depthMm > 0)) return [];
  return records
    .filter(
      (p) =>
        p.rights === 'ORIGINAL' &&
        p.review === 'SYNTHETIC' &&
        p.role === query.role &&
        (!query.family || query.family === p.family) &&
        !query.disabled?.includes(p.id) &&
        p.minFrontageMm <= query.widthMm,
    )
    .map((p) => ({
      pattern: p,
      aspectError: Math.abs(query.widthMm / query.depthMm - p.preferredAspect),
      explanation:
        'Original ' + p.strategy + ' study matched by floor role, family and frontage. Requires a new fit.',
    }))
    .sort((a, b) => a.aspectError - b.aspectError || a.pattern.id.localeCompare(b.pattern.id));
}
