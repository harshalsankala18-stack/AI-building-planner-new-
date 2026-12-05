/** Project-supplied parameters for the load range and footing geometry under review. */
export interface SettlementProfile {
  readonly source: string;
  readonly elasticModulusKpa: number;
  readonly poissonsRatio: number;
  readonly elasticInfluenceFactor: number;
  readonly removedOverburdenKpa: number;
  /** Empty only when the geotechnical assessment explicitly excludes primary consolidation. */
  readonly layers: readonly {
    readonly thicknessM: number;
    readonly initialVoidRatio: number;
    readonly effectiveStressKpa: number;
    readonly preconsolidationKpa: number;
    readonly compressionIndex: number;
    readonly recompressionIndex: number;
    readonly stressInfluenceFactor: number;
    readonly settlementCorrection: number;
  }[];
  /** Measured secant pile-head stiffness, including shaft compression; group factor
   * and load range come from the geotechnical assessment for the pile configuration. */
  readonly pile?: {readonly diameterMm:number; readonly lengthMm:number; readonly maxLoadPerPileKn:number;
    readonly headStiffnessKnMm:number; readonly groupSettlementFactor:number};
}

export function validSettlementProfile(value: unknown): value is SettlementProfile {
  if (!value || typeof value !== 'object') return false;
  const p = value as SettlementProfile;
  const finite = Number.isFinite;
  if (typeof p.source !== 'string' || !p.source.trim() || !finite(p.elasticModulusKpa) || p.elasticModulusKpa <= 0 ||
      !finite(p.poissonsRatio) || p.poissonsRatio < 0 || p.poissonsRatio >= .5 ||
      !finite(p.elasticInfluenceFactor) || p.elasticInfluenceFactor <= 0 ||
      !finite(p.removedOverburdenKpa) || p.removedOverburdenKpa < 0 || !Array.isArray(p.layers)) return false;
  return p.layers.every(l => l && [l.thicknessM,l.effectiveStressKpa,l.preconsolidationKpa,l.compressionIndex,
      l.stressInfluenceFactor,l.settlementCorrection].every(v=>finite(v) && v>0) &&
      finite(l.initialVoidRatio) && l.initialVoidRatio>0 && l.preconsolidationKpa>=l.effectiveStressKpa &&
      finite(l.recompressionIndex) && l.recompressionIndex>=0 && l.recompressionIndex<=l.compressionIndex &&
      l.stressInfluenceFactor<=1) &&
    (p.pile === undefined || !!p.pile && [p.pile.diameterMm,p.pile.lengthMm,p.pile.maxLoadPerPileKn,
      p.pile.headStiffnessKnMm,p.pile.groupSettlementFactor].every(v=>finite(v)&&v>0));
}

/** Immediate elastic movement plus primary one-dimensional compression of
 * the supplied layers, under symmetrical static service loading (IS 8009-1).
 * Influence and correction factors must be assessed for this footprint. */
export function shallowSettlement(qKpa: number, widthM: number, profile?: SettlementProfile) {
  if (!validSettlementProfile(profile) || !Number.isFinite(qKpa) || !(widthM>0) ||
      qKpa < profile.removedOverburdenKpa) return null;
  const net = qKpa-profile.removedOverburdenKpa;
  const immediateMm = 1000*net*widthM*(1-profile.poissonsRatio**2)*profile.elasticInfluenceFactor/profile.elasticModulusKpa;
  const primaryMm = profile.layers.reduce((sum, layer) => {
    const initial = layer.effectiveStressKpa;
    const final = initial+net*layer.stressInfluenceFactor;
    const transition = Math.min(final,layer.preconsolidationKpa);
    const voidChange = layer.recompressionIndex*Math.log10(transition/initial) +
      layer.compressionIndex*Math.log10(final/transition);
    return sum + 1000*layer.thicknessM*layer.settlementCorrection*voidChange/(1+layer.initialVoidRatio);
  },0);
  return {immediateMm, primaryMm, totalMm:immediateMm+primaryMm};
}
