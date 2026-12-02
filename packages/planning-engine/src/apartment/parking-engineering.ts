import {
  DEFAULT_PARKING_CONFIG,
  type ParkingEngineeringConfig,
  type ParkingSystemType,
} from '@ai-floor-planner/core';

export interface ParkingEngineeringInput {
  readonly systemType?: ParkingSystemType;
  readonly parkingConfig?: Partial<ParkingEngineeringConfig>;
  readonly totalResidentialUnits: number;
  readonly baseStiltBays?: number;
  readonly surfaceBays?: number;
  readonly plotWidthMm?: number;
  readonly plotDepthMm?: number;
  readonly buildingFootprintWidthMm?: number;
  readonly buildingFootprintDepthMm?: number;
  readonly basementHeightMm?: number;
}

export interface ParkingEngineeringSummary {
  readonly systemType: ParkingSystemType;
  readonly label: string;
  readonly basementLevels: 0 | 1 | 2;
  readonly stackLevels: 1 | 2 | 3;
  readonly includeRotaryTower: boolean;
  readonly clearParkingHeightMm: number;
  readonly rampSlopeRatio: number;
  readonly rampRunLengthMm: number;
  readonly rotarySetbackMm: number;
  readonly requiredEcs: number;
  readonly ecsMultiplier: number;
  readonly baseSurfaceAndStiltBays: number;
  readonly basementBaysPerLevel: number;
  readonly rotaryBonusEcs: number;
  readonly estimatedEcsCapacity: number;
  readonly utilizationPercent: number;
  readonly compliant: boolean;
  readonly codeReference: string;
  readonly notes: readonly string[];
  readonly resolvedConfig: ParkingEngineeringConfig;
}

const PARKING_SYSTEM_LABELS: Record<ParkingSystemType, string> = {
  surface_open: 'Surface Open Parking',
  standard_stilt: 'Standard Stilt Parking',
  underground_basement: 'Underground Basement (B1/B2)',
  hydraulic_stack: 'Hydraulic 2-3 Level Stack',
  puzzle_lift_slide: 'Puzzle Lift & Slide Grid',
  rotary_tower: 'Vertical Rotary Carousel Tower',
};

/**
 * Computes Indian residential parking engineering metrics (UDCPR Table 13.1 / DCPR 2034 / NBC 2016)
 * for conventional, underground basement, hydraulic stack, puzzle, and rotary parking systems.
 */
export function computeParkingEngineeringSummary(
  input: ParkingEngineeringInput,
): ParkingEngineeringSummary {
  const cfg = input.parkingConfig ?? {};
  const systemType: ParkingSystemType =
    input.systemType ?? cfg.systemType ?? DEFAULT_PARKING_CONFIG.systemType;

  const rawBasementLevels =
    cfg.basementLevels ??
    (systemType === 'underground_basement' ? 1 : 0);
  const basementLevels = Math.max(0, Math.min(2, rawBasementLevels)) as 0 | 1 | 2;

  const stackLevels: 1 | 2 | 3 =
    systemType === 'hydraulic_stack' || systemType === 'puzzle_lift_slide'
      ? (cfg.stackLevels === 3 ? 3 : 2)
      : 1;

  const includeRotaryTower = Boolean(
    cfg.includeRotaryTower ?? systemType === 'rotary_tower',
  );

  const defaultClearHeightMm =
    systemType === 'hydraulic_stack'
      ? stackLevels === 3
        ? 5800
        : 4500
      : systemType === 'puzzle_lift_slide'
        ? stackLevels === 3
          ? 6200
          : 4800
        : systemType === 'underground_basement'
          ? Math.max(3300, input.basementHeightMm ?? 3300)
          : systemType === 'surface_open'
            ? 3000
            : 3150;

  const clearParkingHeightMm =
    cfg.clearParkingHeightMm && cfg.clearParkingHeightMm >= defaultClearHeightMm
      ? cfg.clearParkingHeightMm
      : defaultClearHeightMm;

  const rampSlopeRatio = Math.max(6, Math.min(12, cfg.rampSlopeRatio ?? 8));
  const basementHeightMm = input.basementHeightMm ?? 3300;
  const rampRunLengthMm = basementLevels > 0 ? basementHeightMm * rampSlopeRatio : 0;

  const baseStiltBays = Math.max(
    0,
    input.baseStiltBays ?? (systemType === 'surface_open' ? 0 : Math.max(4, Math.ceil(input.totalResidentialUnits * 0.55))),
  );
  const surfaceBays = Math.max(
    0,
    input.surfaceBays ?? Math.max(2, Math.ceil(input.totalResidentialUnits * 0.25)),
  );

  const basementBaysPerLevel =
    basementLevels > 0 ? Math.max(6, Math.round(Math.max(baseStiltBays, 6) * 1.45)) : 0;

  const ecsMultiplier =
    systemType === 'hydraulic_stack' || systemType === 'puzzle_lift_slide'
      ? stackLevels
      : 1;

  const rotaryBonusEcs = includeRotaryTower ? 12 : 0;
  const rotarySetbackMm = includeRotaryTower
    ? Math.max(1500, cfg.rotarySetbackMm ?? 1800)
    : 0;

  const stiltCapacity =
    systemType === 'surface_open' ? 0 : baseStiltBays * ecsMultiplier;
  const basementCapacity = basementLevels * basementBaysPerLevel * (ecsMultiplier > 1 ? ecsMultiplier : 1);
  const estimatedEcsCapacity = stiltCapacity + surfaceBays + basementCapacity + rotaryBonusEcs;

  const requiredEcs = Math.max(1, Math.ceil(Math.max(1, input.totalResidentialUnits) * 1.15));
  const utilizationPercent = Math.round((estimatedEcsCapacity / requiredEcs) * 100);
  const compliant = estimatedEcsCapacity >= requiredEcs;

  const notes: string[] = [];
  if (systemType === 'hydraulic_stack' || systemType === 'puzzle_lift_slide') {
    notes.push(`${ecsMultiplier}× vertical ECS stack requires >= ${defaultClearHeightMm}mm clear height`);
  }
  if (basementLevels > 0) {
    notes.push(`${basementLevels} Basement level(s) (${basementLevels === 2 ? 'B1 + B2' : 'B1'}) with 1:${rampSlopeRatio} vehicular ramp`);
  }
  if (includeRotaryTower) {
    notes.push(`Vertical rotary tower adds +${rotaryBonusEcs} ECS on 5.5×6.5m steel core (>= ${rotarySetbackMm}mm boundary setback)`);
  }
  if (!compliant) {
    notes.push(`Needs +${requiredEcs - estimatedEcsCapacity} ECS: enable hydraulic stack, B1 basement, or rotary tower`);
  } else {
    notes.push(`Provides ${estimatedEcsCapacity} ECS vs ${requiredEcs} required (${utilizationPercent}% compliance)`);
  }

  const codeReference =
    basementLevels > 0
      ? 'NBC 2016 Part IV + UDCPR Table 13.1 (Basement 1:8 Ramp & Mechanical Ventilation)'
      : systemType === 'hydraulic_stack' || systemType === 'puzzle_lift_slide'
        ? 'DCPR 2034 / UDCPR Mechanized Stack Parking (Clear >= 4.5m)'
        : includeRotaryTower
          ? 'IS 800 Steel Carousel Tower + 1.5m Fire Clear Setback'
          : 'UDCPR 2020 / NBC 2016 Standard ECS (2.5m × 5.0m)';

  const resolvedConfig: ParkingEngineeringConfig = {
    systemType,
    basementLevels,
    stackLevels: stackLevels === 3 ? 3 : 2,
    includeRotaryTower,
    hasBasementRamp: basementLevels > 0,
    rampSlopeRatio,
    estimatedEcsCapacity,
    clearParkingHeightMm,
    ...(includeRotaryTower ? { rotarySetbackMm } : {}),
  };

  return {
    systemType,
    label: PARKING_SYSTEM_LABELS[systemType],
    basementLevels,
    stackLevels,
    includeRotaryTower,
    clearParkingHeightMm,
    rampSlopeRatio,
    rampRunLengthMm,
    rotarySetbackMm,
    requiredEcs,
    ecsMultiplier,
    baseSurfaceAndStiltBays: baseStiltBays + surfaceBays,
    basementBaysPerLevel,
    rotaryBonusEcs,
    estimatedEcsCapacity,
    utilizationPercent,
    compliant,
    codeReference,
    notes,
    resolvedConfig,
  };
}
