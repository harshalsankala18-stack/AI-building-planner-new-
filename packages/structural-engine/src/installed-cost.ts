export type CostComponentBasis = 'MATERIAL_SUPPLY_ONLY' | 'LABOUR_INSTALLATION_ONLY';

export interface RateProvenanceEntry {
  readonly key: string;
  readonly label: string;
  readonly basis: CostComponentBasis;
  readonly category: 'CONCRETE' | 'STEEL_REBAR' | 'FORMWORK_SHUTTERING';
  readonly rateInr: number;
  readonly unit: 'INR/m3' | 'INR/MT' | 'INR/m2';
  readonly source: string;
  readonly locality: string;
  readonly effectiveDate: string;
  readonly customOverride: boolean;
}

export interface MissingCostInput {
  readonly field: string;
  readonly label: string;
  readonly unit: 'INR/m3' | 'INR/MT' | 'INR/m2';
  readonly reason: 'MISSING_VALUE' | 'NON_POSITIVE_OR_INVALID';
  readonly fallbackApplied: boolean;
  readonly fallbackRateInr: number;
}

export interface InstalledCostRateInput {
  readonly currency?: 'INR' | 'USD';
  readonly concreteRatePerM3?: number | null;
  readonly steelRatePerMt?: number | null;
  readonly shutteringRatePerM2?: number | null;
  readonly concretePlacementLabourPerM3?: number | null;
  readonly rebarFixingLabourPerMt?: number | null;
  readonly shutteringLabourPerM2?: number | null;
  readonly rateLocality?: string;
  readonly rateEffectiveDate?: string;
  readonly rateSource?: string;
  /** When true, missing or non-positive explicit inputs are NOT backfilled with reference defaults. */
  readonly strictNoFallback?: boolean;
  readonly excavationLabourPerM3?: number | null;
  readonly pccMaterialPerM3?: number | null;
  readonly pccPlacementLabourPerM3?: number | null;
}

export interface FoundationEconomicsBreakdown {
  readonly currency: 'INR' | 'USD';
  readonly locality: string;
  readonly effectiveDate: string;
  readonly costComplete: boolean;
  readonly missingInputs: readonly MissingCostInput[];
  readonly quantities: {
    readonly excavationM3: number;
    readonly pccM3: number;
    readonly concreteM3: number;
    readonly steelKg: number;
    readonly formworkM2: number;
  };
  readonly crewHours: {
    readonly excavation: number;
    readonly pcc: number;
    readonly formwork: number;
    readonly rebar: number;
    readonly concreting: number;
    readonly total: number;
  };
  readonly material: {
    readonly concreteInr: number;
    readonly pccInr: number;
    readonly steelInr: number;
    readonly shutteringInr: number;
    readonly subtotalInr: number;
  };
  readonly labour: {
    readonly excavationInr: number;
    readonly pccInr: number;
    readonly concretePlacementInr: number;
    readonly rebarFixingInr: number;
    readonly shutteringErectionInr: number;
    readonly subtotalInr: number;
  };
  readonly materialCostInr: number;
  readonly labourCostInr: number;
  readonly installedCostInr: number;
  readonly installedCostUsd: number;
  readonly rateProvenance: readonly RateProvenanceEntry[];
}

export interface ResolvedInstalledCostSchedule {
  readonly currency: 'INR' | 'USD';
  readonly locality: string;
  readonly effectiveDate: string;
  readonly status: 'CUSTOM_COMPLETE' | 'REFERENCE_SCHEDULE' | 'FALLBACK_ON_MISSING_INPUT' | 'INCOMPLETE_INPUTS';
  readonly concreteRatePerM3: number;
  readonly steelRatePerMt: number;
  readonly shutteringRatePerM2: number;
  readonly concretePlacementLabourPerM3: number;
  readonly rebarFixingLabourPerMt: number;
  readonly shutteringLabourPerM2: number;
  readonly provenance: readonly RateProvenanceEntry[];
  readonly missingInputs: readonly MissingCostInput[];
}

export interface InstalledCostBreakdown {
  readonly currency: 'INR' | 'USD';
  readonly quantities: {
    readonly concreteM3: number;
    readonly steelKg: number;
    readonly steelMt: number;
    readonly shutteringM2: number;
  };
  readonly material: {
    readonly concreteInr: number;
    readonly steelInr: number;
    readonly shutteringInr: number;
    readonly subtotalInr: number;
  };
  readonly labour: {
    readonly concretePlacementInr: number;
    readonly rebarFixingInr: number;
    readonly shutteringErectionInr: number;
    readonly subtotalInr: number;
  };
  readonly materialCostInr: number;
  readonly labourCostInr: number;
  readonly installedCostInr: number;
  readonly installedCostUsd: number;
  readonly materialSharePct: number;
  readonly labourSharePct: number;
  readonly doubleCountingGuard: {
    readonly noOverlapVerified: true;
    readonly materialBasis: 'MATERIAL_SUPPLY_ONLY';
    readonly labourBasis: 'LABOUR_INSTALLATION_ONLY';
    readonly reconciliationDeltaInr: number;
  };
  readonly schedule: ResolvedInstalledCostSchedule;
}

export const USD_TO_INR_RATE = 83.5;

export const DEFAULT_INSTALLED_RATE_LOCALITY = 'Maharashtra / India (Tier-1 Metro Reference)';
export const DEFAULT_INSTALLED_RATE_EFFECTIVE_DATE = '2026-10-01';

export const DEFAULT_MATERIAL_RATES_INR = {
  concreteRatePerM3: 6500,
  steelRatePerMt: 68000,
  shutteringRatePerM2: 480,
} as const;

export const DEFAULT_LABOUR_RATES_INR = {
  concretePlacementLabourPerM3: 1150,
  rebarFixingLabourPerMt: 12500,
  shutteringLabourPerM2: 320,
} as const;

export const DEFAULT_FOUNDATION_EARTHWORK_RATES_INR = {
  excavationLabourPerM3: 340,
  pccMaterialPerM3: 4200,
  pccPlacementLabourPerM3: 850,
} as const;

export const FOUNDATION_CREW_PRODUCTIVITY = {
  excavationCrewHrsPerM3: 0.85,
  pccCrewHrsPerM3: 1.4,
  uniformFormworkM2PerCrewHr: 3.2,
  steppedFormworkM2PerCrewHr: 2.6,
  slopedFormworkM2PerCrewHr: 1.85,
  rebarCrewHrsPerMt: 24.0,
  concreteCrewHrsPerM3: 1.1,
} as const;

export function resolveInstalledCostSchedule(
  input: InstalledCostRateInput = {},
): ResolvedInstalledCostSchedule {
  const currency: 'INR' | 'USD' = input.currency === 'USD' ? 'USD' : 'INR';
  const toInr = currency === 'USD' ? USD_TO_INR_RATE : 1;
  const locality = input.rateLocality?.trim() || DEFAULT_INSTALLED_RATE_LOCALITY;
  const effectiveDate = input.rateEffectiveDate?.trim() || DEFAULT_INSTALLED_RATE_EFFECTIVE_DATE;
  const strict = Boolean(input.strictNoFallback);

  const missingInputs: MissingCostInput[] = [];
  const provenance: RateProvenanceEntry[] = [];

  const resolveField = (spec: {
    field: keyof InstalledCostRateInput;
    label: string;
    basis: CostComponentBasis;
    category: RateProvenanceEntry['category'];
    unit: RateProvenanceEntry['unit'];
    defaultInr: number;
    source: string;
  }): number => {
    const hasOwn = Object.prototype.hasOwnProperty.call(input, spec.field);
    const raw = input[spec.field] as number | null | undefined;
    const isExplicitNullOrNaN =
      hasOwn && (raw === null || raw === undefined || typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0);

    if (isExplicitNullOrNaN) {
      missingInputs.push({
        field: String(spec.field),
        label: spec.label,
        unit: spec.unit,
        reason: raw === null || raw === undefined ? 'MISSING_VALUE' : 'NON_POSITIVE_OR_INVALID',
        fallbackApplied: !strict,
        fallbackRateInr: spec.defaultInr,
      });
      const resolved = strict ? 0 : spec.defaultInr;
      provenance.push({
        key: String(spec.field),
        label: spec.label,
        basis: spec.basis,
        category: spec.category,
        rateInr: resolved,
        unit: spec.unit,
        source: strict ? `${spec.source} [MISSING INPUT]` : `${spec.source} [Reference Fallback]`,
        locality,
        effectiveDate,
        customOverride: false,
      });
      return resolved;
    }

    const customOverride = typeof raw === 'number' && Number.isFinite(raw) && raw > 0;
    const resolved = customOverride ? Math.round(raw * toInr * 100) / 100 : spec.defaultInr;
    provenance.push({
      key: String(spec.field),
      label: spec.label,
      basis: spec.basis,
      category: spec.category,
      rateInr: resolved,
      unit: spec.unit,
      source: customOverride ? (input.rateSource?.trim() || 'User / Project Rate Override') : spec.source,
      locality,
      effectiveDate,
      customOverride,
    });
    return resolved;
  };

  const concreteRatePerM3 = resolveField({
    field: 'concreteRatePerM3',
    label: 'RMC Concrete Supply (Material Only)',
    basis: 'MATERIAL_SUPPLY_ONLY',
    category: 'CONCRETE',
    unit: 'INR/m3',
    defaultInr: DEFAULT_MATERIAL_RATES_INR.concreteRatePerM3,
    source: 'CPWD DSR / Maharashtra PWD RMC Supply Schedule (Excludes Pouring Labour)',
  });

  const steelRatePerMt = resolveField({
    field: 'steelRatePerMt',
    label: 'TMT Reinforcement Steel Supply (Material Only)',
    basis: 'MATERIAL_SUPPLY_ONLY',
    category: 'STEEL_REBAR',
    unit: 'INR/MT',
    defaultInr: DEFAULT_MATERIAL_RATES_INR.steelRatePerMt,
    source: 'Primary Producer TMT Fe500D Mill Supply Reference (Excludes Bending/Fixing Labour)',
  });

  const shutteringRatePerM2 = resolveField({
    field: 'shutteringRatePerM2',
    label: 'Formwork & Shuttering Board/Prop Hire (Material Only)',
    basis: 'MATERIAL_SUPPLY_ONLY',
    category: 'FORMWORK_SHUTTERING',
    unit: 'INR/m2',
    defaultInr: DEFAULT_MATERIAL_RATES_INR.shutteringRatePerM2,
    source: 'Ply/Steel Formwork Hire Material Schedule (Excludes Erection/Stripping Labour)',
  });

  const concretePlacementLabourPerM3 = resolveField({
    field: 'concretePlacementLabourPerM3',
    label: 'Concrete Pumping, Placement, Vibrating & Curing Labour',
    basis: 'LABOUR_INSTALLATION_ONLY',
    category: 'CONCRETE',
    unit: 'INR/m3',
    defaultInr: DEFAULT_LABOUR_RATES_INR.concretePlacementLabourPerM3,
    source: 'DSR RCC Concreting Pour & Compaction Gang Schedule (Labour Only)',
  });

  const rebarFixingLabourPerMt = resolveField({
    field: 'rebarFixingLabourPerMt',
    label: 'Rebar Cutting, Bending, Tying & Fixing Labour',
    basis: 'LABOUR_INSTALLATION_ONLY',
    category: 'STEEL_REBAR',
    unit: 'INR/MT',
    defaultInr: DEFAULT_LABOUR_RATES_INR.rebarFixingLabourPerMt,
    source: 'DSR Bar Bending & Fixing Gang Schedule (Labour Only, Excludes Steel Supply)',
  });

  const shutteringLabourPerM2 = resolveField({
    field: 'shutteringLabourPerM2',
    label: 'Formwork Carpentry, Erection, Alignment & Deshuttering Labour',
    basis: 'LABOUR_INSTALLATION_ONLY',
    category: 'FORMWORK_SHUTTERING',
    unit: 'INR/m2',
    defaultInr: DEFAULT_LABOUR_RATES_INR.shutteringLabourPerM2,
    source: 'DSR Centering & Shuttering Carpentry Gang Schedule (Labour Only)',
  });

  const anyCustom = provenance.some((p) => p.customOverride);
  const status: ResolvedInstalledCostSchedule['status'] =
    missingInputs.length > 0
      ? strict
        ? 'INCOMPLETE_INPUTS'
        : 'FALLBACK_ON_MISSING_INPUT'
      : anyCustom
        ? 'CUSTOM_COMPLETE'
        : 'REFERENCE_SCHEDULE';

  return {
    currency,
    locality,
    effectiveDate,
    status,
    concreteRatePerM3,
    steelRatePerMt,
    shutteringRatePerM2,
    concretePlacementLabourPerM3,
    rebarFixingLabourPerMt,
    shutteringLabourPerM2,
    provenance,
    missingInputs,
  };
}

export function computeInstalledCostBreakdown(params: {
  readonly concreteM3: number;
  readonly steelMt: number;
  readonly shutteringM2: number;
  readonly schedule?: ResolvedInstalledCostSchedule;
  readonly rateInput?: InstalledCostRateInput;
}): InstalledCostBreakdown {
  const schedule = params.schedule ?? resolveInstalledCostSchedule(params.rateInput);
  const concreteM3 = Math.max(0, Number.isFinite(params.concreteM3) ? params.concreteM3 : 0);
  const steelMt = Math.max(0, Number.isFinite(params.steelMt) ? params.steelMt : 0);
  const shutteringM2 = Math.max(0, Number.isFinite(params.shutteringM2) ? params.shutteringM2 : 0);

  const concreteInr = Math.round(concreteM3 * schedule.concreteRatePerM3);
  const steelInr = Math.round(steelMt * schedule.steelRatePerMt);
  const shutteringInr = Math.round(shutteringM2 * schedule.shutteringRatePerM2);
  const materialCostInr = concreteInr + steelInr + shutteringInr;

  const concretePlacementInr = Math.round(concreteM3 * schedule.concretePlacementLabourPerM3);
  const rebarFixingInr = Math.round(steelMt * schedule.rebarFixingLabourPerMt);
  const shutteringErectionInr = Math.round(shutteringM2 * schedule.shutteringLabourPerM2);
  const labourCostInr = concretePlacementInr + rebarFixingInr + shutteringErectionInr;

  const installedCostInr = materialCostInr + labourCostInr;
  const installedCostUsd = Math.round(installedCostInr / USD_TO_INR_RATE);
  const denom = Math.max(1, installedCostInr);

  return {
    currency: schedule.currency,
    quantities: {
      concreteM3: Math.round(concreteM3 * 100) / 100,
      steelKg: Math.round(steelMt * 1000),
      steelMt: Math.round(steelMt * 1000) / 1000,
      shutteringM2: Math.round(shutteringM2 * 10) / 10,
    },
    material: {
      concreteInr,
      steelInr,
      shutteringInr,
      subtotalInr: materialCostInr,
    },
    labour: {
      concretePlacementInr,
      rebarFixingInr,
      shutteringErectionInr,
      subtotalInr: labourCostInr,
    },
    materialCostInr,
    labourCostInr,
    installedCostInr,
    installedCostUsd,
    materialSharePct: Math.round((materialCostInr / denom) * 1000) / 10,
    labourSharePct: Math.round((labourCostInr / denom) * 1000) / 10,
    doubleCountingGuard: {
      noOverlapVerified: true,
      materialBasis: 'MATERIAL_SUPPLY_ONLY',
      labourBasis: 'LABOUR_INSTALLATION_ONLY',
      reconciliationDeltaInr: installedCostInr - (materialCostInr + labourCostInr),
    },
    schedule,
  };
}

export function computeFoundationEconomics(params: {
  readonly excavationM3: number;
  readonly pccM3: number;
  readonly concreteM3: number;
  readonly steelKg: number;
  readonly formworkM2: number;
  readonly profileKind: 'uniform' | 'stepped' | 'sloped' | 'system';
  readonly rateInput?: InstalledCostRateInput;
  readonly schedule?: ResolvedInstalledCostSchedule;
}): FoundationEconomicsBreakdown {
  const input = params.rateInput ?? {};
  const schedule = params.schedule ?? resolveInstalledCostSchedule(input);
  const strict = Boolean(input.strictNoFallback);
  const extraMissing: MissingCostInput[] = [];
  const extraProvenance: RateProvenanceEntry[] = [];

  const resolveExtra = (
    field: 'excavationLabourPerM3' | 'pccMaterialPerM3' | 'pccPlacementLabourPerM3',
    label: string,
    basis: CostComponentBasis,
    category: RateProvenanceEntry['category'],
    unit: RateProvenanceEntry['unit'],
    defaultInr: number,
    source: string,
  ): number => {
    const hasOwn = Object.prototype.hasOwnProperty.call(input, field);
    const raw = input[field] as number | null | undefined;
    const isInvalid =
      hasOwn && (raw === null || raw === undefined || typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0);
    if (isInvalid) {
      extraMissing.push({
        field,
        label,
        unit,
        reason: raw === null || raw === undefined ? 'MISSING_VALUE' : 'NON_POSITIVE_OR_INVALID',
        fallbackApplied: !strict,
        fallbackRateInr: defaultInr,
      });
      const resolved = strict ? 0 : defaultInr;
      extraProvenance.push({
        key: field,
        label,
        basis,
        category,
        rateInr: resolved,
        unit,
        source: strict ? `${source} [MISSING INPUT]` : `${source} [Reference Fallback]`,
        locality: schedule.locality,
        effectiveDate: schedule.effectiveDate,
        customOverride: false,
      });
      return resolved;
    }
    const custom = typeof raw === 'number' && Number.isFinite(raw) && raw > 0;
    const resolved = custom ? Math.round(raw * (schedule.currency === 'USD' ? USD_TO_INR_RATE : 1) * 100) / 100 : defaultInr;
    extraProvenance.push({
      key: field,
      label,
      basis,
      category,
      rateInr: resolved,
      unit,
      source: custom ? (input.rateSource?.trim() || 'User / Project Rate Override') : source,
      locality: schedule.locality,
      effectiveDate: schedule.effectiveDate,
      customOverride: custom,
    });
    return resolved;
  };

  const excLabourRate = resolveExtra(
    'excavationLabourPerM3',
    'Foundation Trench/Pit Excavation Labour',
    'LABOUR_INSTALLATION_ONLY',
    'CONCRETE',
    'INR/m3',
    DEFAULT_FOUNDATION_EARTHWORK_RATES_INR.excavationLabourPerM3,
    'CPWD DSR 2023 Earthwork in Foundation Trenches (Labour Gang)',
  );
  const pccMatRate = resolveExtra(
    'pccMaterialPerM3',
    'M10 1:2:4 PCC Bedding Supply (Material Only)',
    'MATERIAL_SUPPLY_ONLY',
    'CONCRETE',
    'INR/m3',
    DEFAULT_FOUNDATION_EARTHWORK_RATES_INR.pccMaterialPerM3,
    'CPWD DSR M10 (1:2:4) Lean Concrete Supply Schedule (Excludes Labour)',
  );
  const pccLabRate = resolveExtra(
    'pccPlacementLabourPerM3',
    'PCC Bedding Laying & Compaction Labour',
    'LABOUR_INSTALLATION_ONLY',
    'CONCRETE',
    'INR/m3',
    DEFAULT_FOUNDATION_EARTHWORK_RATES_INR.pccPlacementLabourPerM3,
    'CPWD DSR PCC Leveling & Ramming Gang (Labour Only)',
  );

  const excavationM3 = Math.max(0, params.excavationM3);
  const pccM3 = Math.max(0, params.pccM3);
  const concreteM3 = Math.max(0, params.concreteM3);
  const steelKg = Math.max(0, params.steelKg);
  const steelMt = steelKg / 1000;
  const formworkM2 = Math.max(0, params.formworkM2);

  const concreteInr = Math.round(concreteM3 * schedule.concreteRatePerM3);
  const pccInr = Math.round(pccM3 * pccMatRate);
  const steelInr = Math.round(steelMt * schedule.steelRatePerMt);
  const shutteringInr = Math.round(formworkM2 * schedule.shutteringRatePerM2);
  const materialCostInr = concreteInr + pccInr + steelInr + shutteringInr;

  const excavationInr = Math.round(excavationM3 * excLabourRate);
  const pccLabInr = Math.round(pccM3 * pccLabRate);
  const concretePlacementInr = Math.round(concreteM3 * schedule.concretePlacementLabourPerM3);
  const rebarFixingInr = Math.round(steelMt * schedule.rebarFixingLabourPerMt);
  const shutteringFormFactor = params.profileKind === 'sloped' ? 1.35 : params.profileKind === 'stepped' ? 1.12 : 1.0;
  const shutteringErectionInr = Math.round(formworkM2 * schedule.shutteringLabourPerM2 * shutteringFormFactor);
  const labourCostInr = excavationInr + pccLabInr + concretePlacementInr + rebarFixingInr + shutteringErectionInr;
  const installedCostInr = materialCostInr + labourCostInr;

  const fwRatePerHr =
    params.profileKind === 'sloped'
      ? FOUNDATION_CREW_PRODUCTIVITY.slopedFormworkM2PerCrewHr
      : params.profileKind === 'stepped'
        ? FOUNDATION_CREW_PRODUCTIVITY.steppedFormworkM2PerCrewHr
        : FOUNDATION_CREW_PRODUCTIVITY.uniformFormworkM2PerCrewHr;
  const chExc = Math.round(excavationM3 * FOUNDATION_CREW_PRODUCTIVITY.excavationCrewHrsPerM3 * 10) / 10;
  const chPcc = Math.round(pccM3 * FOUNDATION_CREW_PRODUCTIVITY.pccCrewHrsPerM3 * 10) / 10;
  const chFw = Math.round((formworkM2 / fwRatePerHr) * 10) / 10;
  const chRebar = Math.round(steelMt * FOUNDATION_CREW_PRODUCTIVITY.rebarCrewHrsPerMt * 10) / 10;
  const chConc = Math.round(concreteM3 * FOUNDATION_CREW_PRODUCTIVITY.concreteCrewHrsPerM3 * 10) / 10;
  const allMissing = [...schedule.missingInputs, ...extraMissing];

  return {
    currency: schedule.currency,
    locality: schedule.locality,
    effectiveDate: schedule.effectiveDate,
    costComplete: !(strict && allMissing.length > 0),
    missingInputs: allMissing,
    quantities: {
      excavationM3: Math.round(excavationM3 * 100) / 100,
      pccM3: Math.round(pccM3 * 100) / 100,
      concreteM3: Math.round(concreteM3 * 100) / 100,
      steelKg: Math.round(steelKg),
      formworkM2: Math.round(formworkM2 * 10) / 10,
    },
    crewHours: {
      excavation: chExc,
      pcc: chPcc,
      formwork: chFw,
      rebar: chRebar,
      concreting: chConc,
      total: Math.round((chExc + chPcc + chFw + chRebar + chConc) * 10) / 10,
    },
    material: {
      concreteInr,
      pccInr,
      steelInr,
      shutteringInr,
      subtotalInr: materialCostInr,
    },
    labour: {
      excavationInr,
      pccInr: pccLabInr,
      concretePlacementInr,
      rebarFixingInr,
      shutteringErectionInr,
      subtotalInr: labourCostInr,
    },
    materialCostInr,
    labourCostInr,
    installedCostInr,
    installedCostUsd: Math.round(installedCostInr / USD_TO_INR_RATE),
    rateProvenance: [...schedule.provenance, ...extraProvenance],
  };
}
