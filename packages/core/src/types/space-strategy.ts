export interface AiArchitecturalBlueprint {
  wingLayoutStrategy: {
    depthM: number;
    lengthM: number;
    flatsPerWing: number[];
    courtClearanceM: number;
  };
  unitRoomBudgets: {
    living: number;
    masterBedroom: number;
    bedroom: number;
    kitchen: number;
    utility: number;
    bathroom: number;
    balcony: number;
  }[];
  ventilationAndOrientationPlan: {
    livingAspect: "outer_facade" | "dual_aspect";
    ots: "compact_ots" | "none";
    balcony: "straight" | "curved_arc" | "wave_ribbon";
  };
  designNotes: string;
}
