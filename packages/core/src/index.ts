/**
 * @ai-floor-planner/core
 *
 * Core domain model, types, and shared utilities for the AI Floor Planner platform.
 * This package is the foundational dependency for all other packages.
 */

export * from './types/index';
export * from './models/index';
export * from './editor/index';
export * from './constants';
export * from './capabilities';
export * from './architectural-review';
export * from './types/building-budget';
export * from './models/building-budget';
export * from './models/reviewed-generation';
export * from './models/canonical-revision';
export * from './models/architecture-geometry-hash';

export * from './compliance/udcpr-residential-types';
export * from './compliance/vastu-advisory-types';
export * from './mep/mep-contracts';
export * from './mep/mep-validation';
export * from './mep/mep-engineering-plan';
export * from './models/mixed-unit-program';

export * from './models/opening-migration';

export * from './models/architectural-semantics';
export * from './models/plan-heights';
export * from './catalog/stage-t-catalog';
export * from './indian-building-styles';
export * from './building-archetypes';
export * from './staircase-styles';

export * from './models/parking-bays';
export * from './models/setback-envelope';
export * from './models/indian-floor-plates';
export * from './feasibility-engine';
export * from './models/crescent';
export * from './models/measure-crescent';
export * from './models/furniture-plan';
export * from './models/radial-wing-frame';
export * from './types/space-strategy';

export * from './area-requirements';
export * from './area-arithmetic';
export * from './area-feasibility';
export * from './sizing-strategy';
export * from './types/recovery';
export * from './site-parcel';
export * from './site-importers';
export * from './design-comparison';
export * from './interior-search';
export * from './models/layout-intent';
export * from './planning-patterns';
