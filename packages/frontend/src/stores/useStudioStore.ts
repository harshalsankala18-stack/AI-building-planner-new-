import { apartmentInputs } from '../services/flat-areas';
import type { InterFlatOtsMode, FlatOrientationMode, BalconyGeometry } from '@ai-floor-planner/core';
import { resolveIntakePlot } from '../services/intake-plot';
import { useSyncExternalStore } from 'react';
import {
  DEFAULT_PARKING_CONFIG,
  DEFAULT_SOCIETY_AMENITIES,
  type AuthorityType,
  type BuildingArchetypeId,
  type BuildingShape,
  type BuildingStructuralPreferences,
  type CongestionZone,
  type CornerWindowStyle,
  type CustomReraAreaConfig,
  type DevelopmentType,
  type IndianBuildingStyleId,
  type ParkingEngineeringConfig,
  type ReraAreaMode,
  type SocietyAmenitiesConfig,
  type StaircaseStyleId,
} from '@ai-floor-planner/core';
import type { PipelineStageProgressEvent } from '@ai-floor-planner/planning-engine';
import {
  ARCHITECTURAL_CLAUSES,
  composeArchitecturalBriefFromWizard,
  normalizeBuildingShape,
} from '../services/architectural-brief';
import type { ProjectSetupWizardData } from '../components/argon/ProjectSetupWizard';

export type ArgonWorkspaceId =
  | 'setup'
  | 'cad_2d'
  | 'edit_plan'
  | 'isometric'
  | 'building_3d'
  | 'engineering'
  | 'export';

export type BhkType = '1BHK' | '2BHK' | '3BHK' | '4BHK';

export function wizardRoofRiseM(wizard: WizardState) {
  const stilt = wizard.coordinateStilt && wizard.areaMode !== 'auto_built_up'
    ? wizard.structuralStiltHeightMm ?? 3150
    : wizard.parkingConfig?.clearParkingHeightMm ?? 3150;
  return (wizard.floorsCount * (wizard.typicalFloorHeightMm ?? 3150) + (wizard.hasStiltParking ? stilt : 0)) / 1000;
}

export interface WizardState {
  authorityType?: AuthorityType | '';
  congestionZone?: CongestionZone | '';
  projectName: string;
  plotWidthM: number;
  plotDepthM: number;
  parcel?: import('@ai-floor-planner/core').CanonicalParcelInput;
  roadWidthM: number;
  roadFacing: 'North' | 'East' | 'South' | 'West';
  frontSetbackM: number;
  rearSetbackM: number;
  sideSetbackM: number;
  interFlatOtsMode?: InterFlatOtsMode;
  flatOrientationMode?: FlatOrientationMode;
  balconyGeometry?: BalconyGeometry;
  includeStudyRoom?: boolean;
  includeSeparateDining?: boolean;
  leftSetbackM?: number;
  rightSetbackM?: number;
  plotLengthUnit?: 'm' | 'ft';
  floorsCount: number;
  hasStiltParking: boolean;
  flatsPerFloor: 1 | 2 | 3 | 4 | 5 | 6;
  buildingShape: BuildingShape;
  buildingShapeExplicit?: boolean;
  bhkCounts: Record<BhkType, number>;
  bhkCarpetAreas: Record<BhkType, number>;
  includeWindowChajjas: boolean;
  staggeredBalconies: boolean;
  areaMode?: ReraAreaMode;
  sizingStrategy?: import('@ai-floor-planner/core').SizingStrategy;
  sizingTolerancePct?: number;
  spaceUsePreference?: import('@ai-floor-planner/core').SpaceUsePreference;
  efficiency?: import('@ai-floor-planner/core').MultiSheetApartmentConfig['efficiency'];
  coordinateStilt?: boolean;
  structuralStiltHeightMm?: number;
  typicalFloorHeightMm?: number;
  includeUtilityBalcony?: boolean;
  parkingFactorCategory?: import('@ai-floor-planner/core').RegulatoryContextInput['parkingFactorCategory'];
  targetsByFlat?: Record<string, import('@ai-floor-planner/core').UnitAreaInput>;
  customAreaConfig?: CustomReraAreaConfig;
  cornerWindowStyle?: CornerWindowStyle;
  cornerWindowRoomPriority?: 'bedrooms_first' | 'all_corners';
  buildingStyleId?: IndianBuildingStyleId;
  archetypeId?: BuildingArchetypeId;
  staircaseStyleId?: StaircaseStyleId;
  structuralPreferences?: BuildingStructuralPreferences;
  developmentType?: DevelopmentType;
  studyPattern?: string;
  studyCheckpoint?: import('@ai-floor-planner/planning-engine').SocietyCheckpoint;
  studyCars?: number;
  studyTowers?: import('@ai-floor-planner/planning-engine').TowerBrief[];
  societyAmenities?: SocietyAmenitiesConfig;
  parkingConfig?: ParkingEngineeringConfig;
  aiPrompt: string;
  aiPromptEdited?: boolean;
  aiPromptCustomNote?: string;
  selectedClauses?: string[];
  referenceSketchName?: string;
  referenceImage?: { name: string; mimeType: string; dataUrl: string };
}

export interface StudioStoreState {
  currentStep: 1 | 2 | 3 | 4;
  wizard: WizardState;
  activeWorkspace: ArgonWorkspaceId;
  isGenerating: boolean;
  generationProgress: PipelineStageProgressEvent | null;
  generationError: string | null;
}

const DEFAULT_WIZARD_STATE: WizardState = {
  authorityType: '',
  congestionZone: '',
  projectName: 'ARGON Residence Towers',
  plotWidthM: 30,
  plotDepthM: 40,
  roadWidthM: 12,
  roadFacing: 'North',
  frontSetbackM: 3.0,
  rearSetbackM: 2.0,
  sideSetbackM: 2.0,
  floorsCount: 4,
  hasStiltParking: true,
  flatsPerFloor: 4,
  buildingShape: 'rectangular',
  buildingShapeExplicit: false,
  bhkCounts: {
    '1BHK': 0,
    '2BHK': 2,
    '3BHK': 2,
    '4BHK': 0,
  },
  bhkCarpetAreas: {
    '1BHK': 550,
    '2BHK': 850,
    '3BHK': 1250,
    '4BHK': 1800,
  },
  includeWindowChajjas: true,
  staggeredBalconies: false,
  includeStudyRoom: false,
  areaMode: 'auto_built_up',
  customAreaConfig: {
    targetCarpetAreaSqft: 1050,
    loadingFactorPct: 28,
    permissibleFsi: 2.5,
    maxGroundCoveragePct: 45,
  },
  cornerWindowStyle: 'none',
  cornerWindowRoomPriority: 'bedrooms_first',
  buildingStyleId: undefined,
  archetypeId: 'residential_apartment',
  staircaseStyleId: 'dog_legged_rcc',
  structuralPreferences: undefined,
  developmentType: 'standalone',
  societyAmenities: { ...DEFAULT_SOCIETY_AMENITIES },
  parkingConfig: { ...DEFAULT_PARKING_CONFIG },
  aiPrompt:
    'Modern multi-unit residential apartment with central elevator core, ventilated OTS shafts, private balconies for bedrooms, and Vastu-compliant kitchen placement.',
};

const STORAGE_KEY = 'argon_studio_store_wizard_v1';

function loadPersistedWizard(): WizardState {
  if (typeof window === 'undefined') {
    return {
      ...DEFAULT_WIZARD_STATE,
      aiPrompt: composeArchitecturalBriefFromWizard(DEFAULT_WIZARD_STATE),
      aiPromptEdited: false,
      aiPromptCustomNote: '',
      selectedClauses: [],
    };
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return {
        ...DEFAULT_WIZARD_STATE,
        aiPrompt: composeArchitecturalBriefFromWizard(DEFAULT_WIZARD_STATE),
        aiPromptEdited: false,
        aiPromptCustomNote: '',
        selectedClauses: [],
      };
    }
    const parsed = JSON.parse(raw);
    const buildingShape = normalizeBuildingShape(parsed.buildingShape);
    const cruciformClause = ARCHITECTURAL_CLAUSES[0][1];
    const rawClauses = Array.isArray(parsed.selectedClauses) ? parsed.selectedClauses : [];
    const merged: WizardState = {
      ...DEFAULT_WIZARD_STATE,
      ...parsed,
      buildingShape,
      buildingShapeExplicit: Boolean(parsed.buildingShapeExplicit),
      customAreaConfig: {
        ...DEFAULT_WIZARD_STATE.customAreaConfig,
        ...(parsed.customAreaConfig ?? {}),
      },
      societyAmenities: {
        ...DEFAULT_SOCIETY_AMENITIES,
        ...(parsed.societyAmenities ?? {}),
      },
      parkingConfig: {
        ...DEFAULT_PARKING_CONFIG,
        ...(parsed.parkingConfig ?? {}),
      },
      // Never persist an old project's prompt across fresh sessions
      aiPromptEdited: false,
      aiPromptCustomNote: '',
      selectedClauses: buildingShape === 'cruciform_plus'
        ? rawClauses
        : rawClauses.filter((c: string) => c !== cruciformClause),
      bhkCounts: { ...DEFAULT_WIZARD_STATE.bhkCounts, ...(parsed.bhkCounts ?? {}) },
      bhkCarpetAreas: { ...DEFAULT_WIZARD_STATE.bhkCarpetAreas, ...(parsed.bhkCarpetAreas ?? {}) },
    };
    return {
      ...merged,
      aiPrompt: composeArchitecturalBriefFromWizard(merged),
    };
  } catch {
    return {
      ...DEFAULT_WIZARD_STATE,
      aiPrompt: composeArchitecturalBriefFromWizard(DEFAULT_WIZARD_STATE),
      aiPromptEdited: false,
      aiPromptCustomNote: '',
      selectedClauses: [],
    };
  }
}

function savePersistedWizard(wizard: WizardState) {
  if (typeof window === 'undefined') return;
  try {
    // Avoid saving large base64 image strings or stale project prompts into localStorage
    const { referenceImage: _img, aiPrompt: _prompt, aiPromptEdited: _edited, aiPromptCustomNote: _note, ...rest } = wizard;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(rest));
  } catch {
    // quota exceeded or disabled
  }
}

function applyBuildingShapeToWizard(wizard: WizardState, shape: BuildingShape): WizardState {
  const normalizedShape = normalizeBuildingShape(shape);
  const cruciformClause = ARCHITECTURAL_CLAUSES[0][1];
  const nextClauses = normalizedShape === 'cruciform_plus'
    ? (wizard.selectedClauses ?? [])
    : (wizard.selectedClauses ?? []).filter((clause) => clause !== cruciformClause);
  return {
    ...wizard,
    buildingShape: normalizedShape,
    selectedClauses: nextClauses,
  };
}

function syncWizardPrompt(nextWizard: WizardState): WizardState {
  const baseBrief = composeArchitecturalBriefFromWizard(nextWizard);
  const customNote = nextWizard.aiPromptCustomNote?.trim();
  if (nextWizard.aiPromptEdited && customNote) {
    return {
      ...nextWizard,
      aiPrompt: `${baseBrief}\n\nCustom Design Notes:\n${customNote}`,
    };
  }
  return {
    ...nextWizard,
    aiPrompt: baseBrief,
  };
}

// ─── Module-level Reactive Store ──────────────────────────────────────────────

let storeState: StudioStoreState = {
  currentStep: 1,
  wizard: loadPersistedWizard(),
  activeWorkspace: 'setup',
  isGenerating: false,
  generationProgress: null,
  generationError: null,
};

const listeners = new Set<() => void>();

function emitChange() {
  savePersistedWizard(storeState.wizard);
  for (const listener of listeners) {
    listener();
  }
}

export const studioStoreActions = {
  setStep(step: 1 | 2 | 3 | 4) {
    if (storeState.currentStep !== step) {
      const wizard = storeState.wizard;
      storeState = {
        ...storeState,
        currentStep: step,
        wizard: step === 4 ? syncWizardPrompt(wizard) : wizard,
      };
      emitChange();
    }
  },

  nextStep() {
    if (storeState.currentStep < 4) {
      studioStoreActions.setStep((storeState.currentStep + 1) as 2 | 3 | 4);
    }
  },

  prevStep() {
    if (storeState.currentStep > 1) {
      storeState = { ...storeState, currentStep: (storeState.currentStep - 1) as 1 | 2 | 3 | 4 };
      emitChange();
    }
  },

  updateWizard(patch: Partial<WizardState>) {
    const rawMerged: WizardState = {
      ...storeState.wizard,
      ...patch,
    };
    const merged = patch.buildingShape !== undefined
      ? {
          ...applyBuildingShapeToWizard(rawMerged, patch.buildingShape),
          buildingShapeExplicit: patch.buildingShapeExplicit ?? true,
        }
      : rawMerged;
    let nextWizard: WizardState;
    if (patch.aiPrompt !== undefined && patch.aiPromptEdited === undefined) {
      const baseBrief = composeArchitecturalBriefFromWizard(merged);
      const marker = '\n\nCustom Design Notes:\n';
      const idx = patch.aiPrompt.indexOf(marker);
      const derivedCustom = idx !== -1
        ? patch.aiPrompt.slice(idx + marker.length).trim()
        : patch.aiPrompt.startsWith(baseBrief)
          ? patch.aiPrompt.slice(baseBrief.length).trim()
          : patch.aiPrompt.trim();
      nextWizard = {
        ...merged,
        aiPromptEdited: derivedCustom.length > 0 && patch.aiPrompt.trim() !== baseBrief.trim(),
        aiPromptCustomNote: derivedCustom,
      };
    } else if (patch.aiPrompt === undefined) {
      nextWizard = syncWizardPrompt(merged);
    } else {
      nextWizard = merged;
    }
    storeState = {
      ...storeState,
      wizard: nextWizard,
    };
    emitChange();
  },

  syncPromptFromSteps() {
    const nextWizard: WizardState = {
      ...storeState.wizard,
      aiPromptEdited: false,
      aiPromptCustomNote: '',
      aiPrompt: composeArchitecturalBriefFromWizard(storeState.wizard),
    };
    storeState = { ...storeState, wizard: nextWizard };
    emitChange();
  },

  applyEnhancedBrief(source: WizardState, brief: string): boolean {
    if (storeState.currentStep !== 4 || storeState.wizard !== source) return false;
    storeState = {
      ...storeState,
      wizard: {
        ...storeState.wizard,
        aiPrompt: brief,
      },
    };
    emitChange();
    return true;
  },

  setBuildingShape(buildingShape: BuildingShape) {
    storeState = {
      ...storeState,
      wizard: syncWizardPrompt({
        ...applyBuildingShapeToWizard(storeState.wizard, buildingShape),
        buildingShapeExplicit: true,
      }),
    };
    emitChange();
  },

  setFlatsPerFloor(flatsPerFloor: 1 | 2 | 3 | 4 | 5 | 6) {
    storeState = {
      ...storeState,
      wizard: syncWizardPrompt({ ...storeState.wizard, flatsPerFloor }),
    };
    emitChange();
  },

  setBhkCount(type: BhkType, deltaOrValue: number, isDelta = false) {
    const current = storeState.wizard.bhkCounts[type] ?? 0;
    const nextVal = Math.max(0, isDelta ? current + deltaOrValue : deltaOrValue);
    storeState = {
      ...storeState,
      wizard: syncWizardPrompt({
        ...storeState.wizard,
        bhkCounts: {
          ...storeState.wizard.bhkCounts,
          [type]: nextVal,
        },
      }),
    };
    emitChange();
  },

  setBhkCarpetArea(type: BhkType, sqFt: number) {
    storeState = {
      ...storeState,
      wizard: syncWizardPrompt({
        ...storeState.wizard,
        bhkCarpetAreas: {
          ...storeState.wizard.bhkCarpetAreas,
          [type]: Math.max(100, sqFt),
        },
      }),
    };
    emitChange();
  },

  setActiveWorkspace(ws: ArgonWorkspaceId) {
    if (storeState.activeWorkspace !== ws) {
      storeState = { ...storeState, activeWorkspace: ws };
      emitChange();
    }
  },

  setIsGenerating(isGenerating: boolean) {
    storeState = { ...storeState, isGenerating };
    emitChange();
  },

  setGenerationProgress(generationProgress: PipelineStageProgressEvent | null) {
    storeState = { ...storeState, generationProgress };
    emitChange();
  },

  setGenerationError(generationError: string | null) {
    storeState = { ...storeState, generationError };
    emitChange();
  },

  resetWizard() {
    storeState = {
      ...storeState,
      currentStep: 1,
      wizard: {
        ...DEFAULT_WIZARD_STATE,
        buildingShapeExplicit: false,
        aiPrompt: composeArchitecturalBriefFromWizard(DEFAULT_WIZARD_STATE),
        aiPromptEdited: false,
        aiPromptCustomNote: '',
        selectedClauses: [],
      },
      generationError: null,
      generationProgress: null,
    };
    emitChange();
  },

  resetIntakeWizard() {
    studioStoreActions.resetWizard();
  },

  getProjectSetupWizardData(preview?: Partial<WizardState>): ProjectSetupWizardData {
    // Preview a candidate without saving it or overwriting the active brief.
    const merged = {...storeState.wizard,...preview};
    const wizard = preview ? syncWizardPrompt(preview.buildingShape
      ? applyBuildingShapeToWizard(merged,preview.buildingShape) : merged) : storeState.wizard;
    const summary = composeArchitecturalBriefFromWizard({ ...wizard, selectedClauses: [] });
    const bhkMixArray: ProjectSetupWizardData['bhkMix'] = [];

    (['1BHK', '2BHK', '3BHK', '4BHK'] as const).forEach((type) => {
      const count = wizard.bhkCounts[type] ?? 0;
      if (count > 0) {
        bhkMixArray.push({
          unitType: type,
          carpetAreaSqFt: wizard.bhkCarpetAreas[type] ?? 850,
          count,
        });
      }
    });

    return {
      authorityType: wizard.authorityType || undefined,
      congestionZone: wizard.congestionZone || undefined,
      projectName: wizard.projectName,
      plotWidthM: wizard.plotWidthM,
      plotDepthM: wizard.plotDepthM,
      ...(wizard.parcel ? { parcel: wizard.parcel } : {}),
      roadWidthM: wizard.roadWidthM,
      roadFacing: wizard.roadFacing,
      frontSetbackM: wizard.frontSetbackM,
      rearSetbackM: wizard.rearSetbackM,
      sideSetbackM: wizard.sideSetbackM,
      leftSetbackM: wizard.leftSetbackM,
      rightSetbackM: wizard.rightSetbackM,
      floorsCount: wizard.floorsCount,
      hasStiltParking: wizard.hasStiltParking,
      flatsPerFloor: wizard.flatsPerFloor,
      buildingShape: normalizeBuildingShape(wizard.buildingShape),
      bhkMix: bhkMixArray,
      includeWindowChajjas: wizard.includeWindowChajjas ?? true,
      staggeredBalconies: wizard.staggeredBalconies ?? false,
      interFlatOtsMode: wizard.interFlatOtsMode ?? 'compact_ots',
      flatOrientationMode: wizard.flatOrientationMode ?? 'opposite_mirror',
      balconyGeometry: wizard.balconyGeometry ?? 'straight',
      includeStudyRoom: wizard.includeStudyRoom ?? false,
      includeSeparateDining: wizard.includeSeparateDining,
      areaMode: wizard.areaMode ?? 'auto_built_up',
      ...(wizard.sizingStrategy ? { sizingStrategy: wizard.sizingStrategy } : {}),
      ...(wizard.sizingTolerancePct !== undefined ? { sizingTolerancePct: wizard.sizingTolerancePct } : {}),
      ...(wizard.spaceUsePreference ? { spaceUsePreference: wizard.spaceUsePreference } : {}),
      areaContractVersion: 1,
      efficiency: wizard.areaMode === 'auto_built_up' ? undefined : wizard.efficiency,
      coordinateStilt: wizard.areaMode!=='auto_built_up' && wizard.coordinateStilt,
      structuralStiltHeightMm: wizard.structuralStiltHeightMm,
      typicalFloorHeightMm: wizard.typicalFloorHeightMm,
      includeUtilityBalcony: wizard.includeUtilityBalcony,
      parkingFactorCategory: wizard.parkingFactorCategory,
      ...(wizard.areaMode === 'specified_unit_areas'
        ? { apartmentTargets: apartmentInputs(wizard).map(row => row.input) } : {}),
      customAreaConfig: wizard.customAreaConfig ?? DEFAULT_WIZARD_STATE.customAreaConfig,
      cornerWindowStyle: wizard.cornerWindowStyle ?? 'none',
      cornerWindowRoomPriority: wizard.cornerWindowRoomPriority ?? 'bedrooms_first',
      buildingStyleId: wizard.buildingStyleId,
      archetypeId: wizard.archetypeId ?? 'residential_apartment',
      staircaseStyleId: wizard.staircaseStyleId ?? 'dog_legged_rcc',
      structuralPreferences: wizard.structuralPreferences,
      parkingConfig: wizard.parkingConfig,
      siteConfig: wizard.buildingStyleId || wizard.developmentType === 'gated_society' || (wizard.parkingConfig && wizard.parkingConfig.systemType !== DEFAULT_PARKING_CONFIG.systemType) || (wizard.parkingConfig?.basementLevels ?? 0) > 0
        ? {
            ...(wizard.buildingStyleId ? { buildingStyleId: wizard.buildingStyleId } : {}),
            developmentType: wizard.developmentType ?? 'standalone',
            societyAmenities: wizard.societyAmenities ?? DEFAULT_SOCIETY_AMENITIES,
            parkingConfig: wizard.parkingConfig ?? DEFAULT_PARKING_CONFIG,
          }
        : undefined,
      aiPrompt: wizard.aiPrompt,
      ...(wizard.aiPrompt.startsWith(summary) ? { generatedSummary: summary } : {}),
      referenceSketchName: wizard.referenceSketchName,
      referenceImage: wizard.referenceImage,
    };
  },
};

// ─── Custom Hook: useStudioStore ──────────────────────────────────────────────

export function useStudioStore() {
  const state = useSyncExternalStore(
    (callback) => {
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
    () => storeState,
    () => storeState
  );

  const { wizard } = state;

  // Computed metrics
  const { envelope, plotWidthMm, plotDepthMm } = resolveIntakePlot(wizard);
  const plotAreaM2 = plotWidthMm * plotDepthMm / 1e6;
  const plotAreaSqFt = Math.round(plotAreaM2 / 0.09290304);
  const buildableWidthM = Math.max(0, envelope.w) / 1000;
  const buildableDepthM = Math.max(0, envelope.h) / 1000;
  const buildableFootprintM2 = Math.round(buildableWidthM * buildableDepthM * 100) / 100;
  const buildableFootprintSqFt = Math.round(buildableFootprintM2 * 10.7639);
  const groundCoveragePct = plotAreaM2 > 0 ? Math.round((buildableFootprintM2 / plotAreaM2) * 100) : 0;
  const estimatedBuildingHeightM = wizardRoofRiseM(wizard);
  const totalSelectedFlats = Object.values(wizard.bhkCounts).reduce((a, b) => a + b, 0);
  const isBhkMixValid = totalSelectedFlats === wizard.flatsPerFloor;
  const remainingFlatsToAssign = wizard.flatsPerFloor - totalSelectedFlats;

  return {
    ...state,
    ...studioStoreActions,
    // Computed values
    plotAreaM2,
    plotAreaSqFt,
    buildableWidthM,
    buildableDepthM,
    buildableFootprintM2,
    buildableFootprintSqFt,
    groundCoveragePct,
    estimatedBuildingHeightM,
    totalSelectedFlats,
    isBhkMixValid,
    remainingFlatsToAssign,
  };
}

