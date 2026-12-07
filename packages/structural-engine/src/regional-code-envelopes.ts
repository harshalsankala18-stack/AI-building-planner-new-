/**
 * Indian City & Regional Regulatory Envelopes (Mumbai DCPR 2034 + Reg 19(2A),
 * Delhi UBBL / DFS Rule 27, Chennai TNCDBR G.O. 194, Pune UDCPR, NBC 2016 vs
 * SP 7:2026 NBCS 2026, and IS 16700:2023 Tall Concrete Scope).
 *
 * Brand-free, deterministic, auditable predicate engine preserving exact equality
 * vs strict-inequality boundaries and provenance metadata.
 */

export type IndianCityEnvelopeId = 'mumbai' | 'delhi' | 'chennai' | 'pune' | 'india_nbc';
export type CodeRegimeId = 'STATE_BYELAW_NBC_2016' | 'NBCS_2026_SP7';
export type OccupancyClassId = 'residential' | 'business' | 'mercantile' | 'institutional' | 'mixed_use';
export type PredicateStatus = 'met' | 'not_met' | 'unknown';

export interface RegulatoryPredicate {
  readonly id: string;
  readonly label: string;
  readonly status: PredicateStatus;
  readonly measuredValue: string;
  readonly threshold: string;
  readonly source: string;
  readonly effectiveDate: string;
  readonly notes: string;
}

export interface GeometryFailureFlag {
  readonly kind: 'COLUMN_IN_LIFT_WELL' | 'BEAM_ESCAPE_CLEAR_HEIGHT' | 'UNSUPPORTED_UPPER_SUPPORT';
  readonly gridRef: string;
  readonly level: string;
  readonly message: string;
}

export interface CoastalDurabilitySpec {
  readonly isCoastal: boolean;
  readonly exposureClass: 'MODERATE' | 'SEVERE' | 'VERY_SEVERE';
  readonly minConcreteGrade: 'M25' | 'M30' | 'M35';
  readonly minCoverColumnMm: number;
  readonly minCoverBeamMm: number;
  readonly minCoverFootingMm: number;
  readonly minCoverSlabMm: number;
  readonly chlorideSulphateNote: string;
}

export interface RefugeAndFireSchedule {
  readonly refugeRequired: boolean;
  readonly refugeTriggerM: number;
  readonly refugeHabitableFloors: readonly number[];
  readonly fireCheckRequired: boolean;
  readonly fireCheckLevelsM: readonly number[];
}

export interface StandardsBasisEntry {
  readonly code: string;
  readonly edition: string;
  readonly status: 'ACTIVE' | 'ACTIVE_BY_TOGGLE' | 'SUPERSEDED_BY_TOGGLE';
  readonly notes: string;
}

export interface RegionalCodeEnvelopeInput {
  readonly city: IndianCityEnvelopeId;
  readonly codeRegime?: CodeRegimeId;
  readonly heightM: number;
  readonly upperStoreys?: number;
  readonly habitableFloorsAbovePodium?: number;
  readonly podiumFloors?: number;
  readonly podiumTopElevationM?: number;
  readonly typicalFloorHeightM?: number;
  readonly plotAreaM2?: number;
  readonly slendernessRatio?: number;
  readonly leastLateralDimM?: number;
  readonly primaryOccupancy?: OccupancyClassId;
  readonly occupancies?: readonly ('residential' | 'business' | 'mercantile' | 'institutional')[];
  readonly hasBasement?: boolean;
  readonly structuralMaterial?: 'concrete' | 'steel' | 'composite';
  readonly seismicZone?: 'II' | 'III' | 'IV' | 'V';
  readonly fundamentalPeriodSec?: number;
  readonly complexPlanOrTopography?: boolean;
  readonly geometryChecks?: {
    readonly columnsInLiftWells?: readonly { readonly gridRef: string; readonly level: string }[];
    readonly beamsCrossingEscapeClearHeight?: readonly { readonly gridRef: string; readonly level: string; readonly clearMm: number }[];
    readonly unsupportedUpperColumns?: readonly { readonly gridRef: string; readonly level: string }[];
  };
}

export interface RegionalCodeEnvelopeResult {
  readonly city: IndianCityEnvelopeId;
  readonly cityLabel: string;
  readonly codeRegime: CodeRegimeId;
  readonly heightM: number;
  readonly slendernessRatio: number | null;
  readonly highRiseTriggered: boolean;
  readonly reviewRoute: string;
  readonly is16700InScope: boolean;
  readonly windTunnelRequired: boolean;
  readonly is16172CouplersRequired: boolean;
  readonly refugeSchedule: RefugeAndFireSchedule;
  readonly coastalDurability: CoastalDurabilitySpec;
  readonly standardsRegister: readonly StandardsBasisEntry[];
  readonly predicates: readonly RegulatoryPredicate[];
  readonly geometryFailures: readonly GeometryFailureFlag[];
  readonly geometryValid: boolean;
}

const r2 = (v: number) => Math.round(v * 100) / 100;

export function inferCityFromZoneOrPref(rawCity?: string, seismicZone?: string): IndianCityEnvelopeId {
  const c = (rawCity ?? '').toLowerCase().trim();
  if (c.includes('mum') || c.includes('bmc') || c.includes('dcpr')) return 'mumbai';
  if (c.includes('del') || c.includes('ubbl') || c.includes('dda')) return 'delhi';
  if (c.includes('che') || c.includes('tncdbr') || c.includes('cmda')) return 'chennai';
  if (c.includes('pun') || c.includes('udcpr')) return 'pune';
  if (seismicZone === 'IV' || seismicZone === 'V') return 'delhi';
  if (seismicZone === 'II') return 'pune';
  return 'india_nbc';
}

export function evaluateRegionalCodeEnvelope(input: RegionalCodeEnvelopeInput): RegionalCodeEnvelopeResult {
  const city = input.city;
  const codeRegime: CodeRegimeId = input.codeRegime ?? 'STATE_BYELAW_NBC_2016';
  const heightM = r2(Math.max(0, input.heightM));
  const slenderness =
    typeof input.slendernessRatio === 'number' && Number.isFinite(input.slendernessRatio)
      ? r2(input.slendernessRatio)
      : typeof input.leastLateralDimM === 'number' && input.leastLateralDimM > 0
        ? r2(heightM / input.leastLateralDimM)
        : null;
  const material = input.structuralMaterial ?? 'concrete';
  const typFlH = input.typicalFloorHeightM ?? 3.2;
  const podiumTopM = input.podiumTopElevationM ?? ((input.podiumFloors ?? 0) * typFlH);
  const habCount = Math.max(0, input.habitableFloorsAbovePodium ?? Math.max(1, (input.upperStoreys ?? Math.round(heightM / typFlH) - 1) + 1 - (input.podiumFloors ?? 0)));

  const occList: readonly ('residential' | 'business' | 'mercantile' | 'institutional')[] =
    input.occupancies && input.occupancies.length > 0
      ? input.occupancies
      : [input.primaryOccupancy === 'mixed_use' ? 'residential' : (input.primaryOccupancy ?? 'residential')];

  const predicates: RegulatoryPredicate[] = [];
  let highRiseTriggered = false;
  let reviewRoute = 'Standard Municipal Scrutiny';

  // 1. IS 16700:2023 Scope & Cl. 6.2.1 Wind Tunnel
  const is16700Height = heightM > 50.00 && heightM <= 250.00;
  const is16700InScope = material === 'concrete' && is16700Height;
  predicates.push({
    id: 'IS_16700_SCOPE',
    label: 'IS 16700:2023 Concrete Tall Building Scope (> 50.00 m to 250.00 m)',
    status: material !== 'concrete' ? 'not_met' : is16700Height ? 'met' : 'not_met',
    measuredValue: `${heightM.toFixed(2)} m (${material})`,
    threshold: '> 50.00 m and <= 250.00 m (concrete)',
    source: 'BIS IS 16700:2023 Clause 1.1',
    effectiveDate: '2023-07',
    notes: is16700InScope
      ? 'Tall concrete provisions active: dual cracked stiffness Table 5, >=25% exterior lateral load share, Lt/Bt<=5.0, T_torsion<=0.9*min(Tx,Ty), IS 16172 couplers (>=20mm).'
      : 'At or below 50.00 m lower bound (IS 456:2000 + IS 1893:2016 + IS 13920:2016 govern).',
  });

  const windTunnelHeightLimb = heightM > 150.00;
  const windTunnelPeriodLimb = typeof input.fundamentalPeriodSec === 'number' && input.fundamentalPeriodSec > 5.0;
  const windTunnelGeomLimb = Boolean(input.complexPlanOrTopography);
  const windTunnelRequired = windTunnelHeightLimb || windTunnelPeriodLimb || windTunnelGeomLimb;
  predicates.push({
    id: 'IS_16700_WIND_TUNNEL',
    label: 'IS 16700:2023 Cl. 6.2.1 Site-Specific Wind-Tunnel Study',
    status: windTunnelRequired ? 'met' : 'not_met',
    measuredValue: `H=${heightM.toFixed(2)} m, T=${(input.fundamentalPeriodSec ?? 0).toFixed(2)} s, complex=${windTunnelGeomLimb}`,
    threshold: 'H > 150.00 m OR T > 5.0 s OR complex geometry/interference',
    source: 'BIS IS 16700:2023 Clause 6.2.1',
    effectiveDate: '2023-07',
    notes: windTunnelRequired
      ? 'Site-specific boundary-layer wind tunnel study required (directional base shear, peak occupied acceleration & cladding pressures).'
      : 'Static/gust-factor IS 875 Part 3 wind method permitted (unless future neighbouring interference triggers complex-topography limb).',
  });

  // 2. City-Specific Regulatory Envelopes
  let refugeTriggerM = 24.0;
  let refugeRequired = false;
  const refugeHabitableFloors: number[] = [];
  let fireCheckRequired = false;
  const fireCheckLevelsM: number[] = [];

  if (city === 'mumbai') {
    // Mumbai DCPR 2034 High-Rise (> 32.00 m), Refuge (24 m or 1st hab floor + every 7th habitable floor), Fire-Check (> 70 m)
    refugeTriggerM = 32.0;
    refugeRequired = heightM > 32.00;
    highRiseTriggered = refugeRequired;
    predicates.push({
      id: 'MUMBAI_REFUGE_32M',
      label: 'Mumbai DCPR 2034 High-Rise & Refuge Provision (> 32.00 m)',
      status: refugeRequired ? 'met' : 'not_met',
      measuredValue: `${heightM.toFixed(2)} m`,
      threshold: '> 32.00 m strict inequality',
      source: 'Greater Mumbai DCPR 2034 Part IX',
      effectiveDate: '2018-05',
      notes: refugeRequired
        ? 'Refuge at 24.0 m or 1st habitable floor above podium (whichever higher) and every 7th habitable floor thereafter.'
        : 'Height <= 32.00 m; confirm official surveyed height & parapet/stair headroom datum.',
    });

    if (refugeRequired && habCount > 0) {
      const firstRefugeHab = Math.max(1, Math.min(habCount, Math.ceil((Math.max(24.0, podiumTopM + typFlH) - podiumTopM) / typFlH)));
      for (let f = firstRefugeHab; f <= habCount; f += 7) {
        if (f < habCount) refugeHabitableFloors.push(f);
      }
      if (refugeHabitableFloors.length === 0 && habCount >= 8) {
        refugeHabitableFloors.push(7);
      }
    }

    fireCheckRequired = heightM > 70.00;
    if (fireCheckRequired) {
      for (let elev = 70; elev < heightM; elev += 70) {
        fireCheckLevelsM.push(elev);
      }
    }
    predicates.push({
      id: 'MUMBAI_FIRE_CHECK_70M',
      label: 'Mumbai DCPR Fire-Check Floor (> 70.00 m)',
      status: fireCheckRequired ? 'met' : 'not_met',
      measuredValue: `${heightM.toFixed(2)} m`,
      threshold: '> 70.00 m (evaluated independently of 7th-floor refuge cadence)',
      source: 'Greater Mumbai DCPR 2034 Fire Provisions',
      effectiveDate: '2018-05',
      notes: fireCheckRequired
        ? `Fire-check floor required at level(s): ${fireCheckLevelsM.map(m => `${m}m`).join(', ')} — verify wall continuity across service level.`
        : 'Below 70.00 m fire-check floor threshold.',
    });

    // Reg 19(2A) High-Rise Committee Height Limb (> 120.00 m) & Slenderness Limb (>= 9.0)
    const hLimb = heightM > 120.00;
    const sLimb = slenderness === null ? null : slenderness >= 9.0;
    const reg19Triggered = hLimb || sLimb === true;
    highRiseTriggered = highRiseTriggered || reg19Triggered;

    predicates.push({
      id: 'MUMBAI_REG19_2A_HEIGHT',
      label: 'Mumbai DCPR Reg 19(2A) Height Limb (> 120.00 m)',
      status: hLimb ? 'met' : 'not_met',
      measuredValue: `${heightM.toFixed(2)} m`,
      threshold: '> 120.00 m (120.00 m exactly is false)',
      source: 'DCPR 2034 Reg 19(2A)',
      effectiveDate: '2018-05',
      notes: hLimb ? 'Height limb triggered.' : 'Height limb false; confirm official height and slenderness limb independently.',
    });

    predicates.push({
      id: 'MUMBAI_REG19_2A_SLENDERNESS',
      label: 'Mumbai DCPR Reg 19(2A) Slenderness Limb (ratio >= 9.0)',
      status: sLimb === null ? 'unknown' : sLimb ? 'met' : 'not_met',
      measuredValue: slenderness === null ? 'unknown' : slenderness.toFixed(2),
      threshold: '>= 9.0 (irrespective of height)',
      source: 'DCPR 2034 Reg 19(2A)',
      effectiveDate: '2018-05',
      notes: sLimb ? 'Slenderness limb triggered irrespective of building height.' : 'Within <= 9.0 slenderness limit.',
    });

    // Oct 2025 Proviso: 120.00 < heightM <= 180.00 AND plotAreaM2 >= 2000.0
    const plotArea = input.plotAreaM2;
    const bandMet = heightM > 120.00 && heightM <= 180.00;
    let provisoStatus: PredicateStatus = 'not_met';
    let provisoNotes = 'Proposal outside 120.01–180.00 m proviso band.';
    if (heightM > 180.00) {
      provisoStatus = 'not_met';
      provisoNotes = `Height ${heightM.toFixed(2)} m exceeds 180.00 m proviso ceiling; High-Rise Committee route applies.`;
    } else if (bandMet) {
      if (typeof plotArea !== 'number' || !Number.isFinite(plotArea)) {
        provisoStatus = 'unknown';
        provisoNotes = 'Plot area required to evaluate Oct 2025 >= 2,000 m² Commissioner proviso.';
      } else if (plotArea >= 2000.0) {
        provisoStatus = 'met';
        provisoNotes =
          'Candidate for discretionary Municipal Commissioner route (120.00 < H <= 180.00 m & plot >= 2,000 m²); requires independent IIT Mumbai / S.P. College Andheri / VJTI Matunga structural & geotech certifications.';
      } else {
        provisoStatus = 'not_met';
        provisoNotes = `Plot area ${plotArea.toFixed(1)} m² < 2,000.0 m² minimum; High-Rise Committee referral mandatory.`;
      }
    }
    predicates.push({
      id: 'MUMBAI_2025_COMMISSIONER_PROVISO',
      label: 'Mumbai Oct 2025 Commissioner Proviso (120–180 m & >= 2,000 m²)',
      status: provisoStatus,
      measuredValue: `H=${heightM.toFixed(2)} m, Plot=${plotArea !== undefined ? `${plotArea.toFixed(1)} m²` : 'unknown'}`,
      threshold: '120.00 < H <= 180.00 m AND Plot >= 2,000.0 m²',
      source: 'GoM Sanctioned Amendment DCPR 19(2A)',
      effectiveDate: '2025-10-10',
      notes: provisoNotes,
    });

    if (provisoStatus === 'met') {
      reviewRoute = 'Candidate: Municipal Commissioner Route (Oct 2025 Proviso; independent peer certification outstanding)';
    } else if (reg19Triggered) {
      reviewRoute = 'Mumbai High-Rise Committee Referral (Reg 19(2A))';
    } else if (fireCheckRequired) {
      reviewRoute = 'BMC High-Rise (> 70 m Fire-Check + CFO Review)';
    } else if (refugeRequired) {
      reviewRoute = 'BMC High-Rise (> 32 m Refuge + CFO Review)';
    } else {
      reviewRoute = 'BMC Standard DCPR Part IX Approval';
    }
  } else if (city === 'delhi') {
    // Delhi UBBL / DFS Rule 27 occupancy-based triggers + independent Basement check + Refuge > 24 m
    const upperStoreys = input.upperStoreys ?? Math.max(0, Math.round(heightM / typFlH) - 1);
    const hasBusinessOrRes = occList.some(o => o === 'residential' || o === 'business' || o === 'institutional');
    const hasMercantile = occList.some(o => o === 'mercantile');

    const resBizMet = hasBusinessOrRes && (heightM > 15.0 || upperStoreys >= 4);
    const mercMet = hasMercantile && (heightM > 9.0 || upperStoreys >= 2);
    const basementMet = Boolean(input.hasBasement);
    refugeTriggerM = 24.0;
    refugeRequired = heightM > 24.0;
    highRiseTriggered = resBizMet || mercMet;

    if (hasBusinessOrRes) {
      predicates.push({
        id: 'DELHI_DFS_RES_BIZ',
        label: 'Delhi DFS Rule 27 Residential / Business Referral (> 15 m or G+4)',
        status: resBizMet ? 'met' : 'not_met',
        measuredValue: `H=${heightM.toFixed(2)} m, G+${upperStoreys}`,
        threshold: '> 15.0 m OR >= 4 upper storeys incl. mezzanine',
        source: 'Delhi Fire Service FAQ Rule 27 / DDA UBBL Ch. 9.2',
        effectiveDate: '2020-08',
        notes: resBizMet ? 'DFS Rule 27 referral triggered for residential/business occupancy.' : 'Below 15 m / G+4 business/residential referral threshold.',
      });
    }
    if (hasMercantile) {
      predicates.push({
        id: 'DELHI_DFS_MERCANTILE',
        label: 'Delhi DFS Rule 27 Mercantile Referral (> 9 m or G+2)',
        status: mercMet ? 'met' : 'not_met',
        measuredValue: `H=${heightM.toFixed(2)} m, G+${upperStoreys}`,
        threshold: '> 9.0 m OR >= 2 upper storeys incl. mezzanine',
        source: 'Delhi Fire Service FAQ Rule 27 / DDA UBBL',
        effectiveDate: '2020-08',
        notes: mercMet ? 'DFS Rule 27 mercantile referral triggered.' : 'Below mercantile threshold.',
      });
    }
    predicates.push({
      id: 'DELHI_BASEMENT_INDEPENDENT',
      label: 'Delhi Underground Structure / Basement Referral (Independent)',
      status: input.hasBasement === undefined ? 'unknown' : basementMet ? 'met' : 'not_met',
      measuredValue: input.hasBasement === undefined ? 'unknown' : basementMet ? 'Basement present' : 'No basement',
      threshold: 'Any underground / basement storey',
      source: 'Delhi Fire Service FAQ Rule 27',
      effectiveDate: '2020-08',
      notes: basementMet ? 'Basement independently triggers DFS Rule 27 review regardless of height.' : 'No basement.',
    });
    if (refugeRequired && habCount > 0) {
      for (let f = Math.min(habCount, 8); f < habCount; f += 7) refugeHabitableFloors.push(f);
    }
    reviewRoute = highRiseTriggered || basementMet
      ? 'Delhi DFS Rule 27 Fire & DDA UBBL Ch. 9.2 Structural Safety Referral'
      : 'DDA UBBL Standard Approval (No DFS Rule 27 Trigger)';
  } else if (city === 'chennai') {
    // Chennai TNCDBR G.O. (Ms.) No. 194 (26 Oct 2026) — amended high-rise boundary 19.50 m
    refugeTriggerM = 24.0;
    highRiseTriggered = heightM > 19.50;
    refugeRequired = heightM > 24.0;
    predicates.push({
      id: 'CHENNAI_TNCDBR_HIGH_RISE',
      label: 'Chennai TNCDBR Amended High-Rise Definition (> 19.50 m)',
      status: highRiseTriggered ? 'met' : 'not_met',
      measuredValue: `${heightM.toFixed(2)} m`,
      threshold: '> 19.50 m (G.O. (Ms.) No. 194 superseded 18.30 m; 19.50 m is false)',
      source: 'TN Gazette Extraordinary No. 460, G.O. (Ms.) No. 194 Rule 2(58)',
      effectiveDate: '2026-10-26',
      notes: highRiseTriggered
        ? 'CMDA high-rise route triggered (> 19.50 m); verify Rules 8, 35, 39 road-width & setbacks.'
        : heightM > 18.30
          ? 'Between superseded 18.30 m and amended 19.50 m: classified in amended non-high-rise band under G.O. 194.'
          : 'Non-high-rise class (<= 19.50 m).',
    });
    if (refugeRequired && habCount > 0) {
      for (let f = 7; f < habCount; f += 7) refugeHabitableFloors.push(f);
    }
    reviewRoute = highRiseTriggered ? 'CMDA High-Rise Scrutiny (TNCDBR G.O. 194)' : 'CMDA / Local Body Lower-Height Route';
  } else {
    // Pune UDCPR / Pan-India NBC
    refugeTriggerM = 24.0;
    highRiseTriggered = heightM > 24.0;
    refugeRequired = heightM > 24.0;
    if (refugeRequired && habCount > 0) {
      for (let f = 7; f < habCount; f += 7) refugeHabitableFloors.push(f);
    }
    reviewRoute = highRiseTriggered
      ? (city === 'pune' ? 'Pune UDCPR High-Rise (> 24 m) + Fire NOC' : 'NBC Part IV High-Rise (> 24 m)')
      : (city === 'pune' ? 'Pune UDCPR Standard Route' : 'NBC Standard Approval');
  }

  // Coastal Durability (Mumbai / Chennai aggressive chloride-sulphate environments vs Inland)
  const isCoastal = city === 'mumbai' || city === 'chennai';
  const coastalDurability: CoastalDurabilitySpec = isCoastal
    ? {
        isCoastal: true,
        exposureClass: heightM > 50 ? 'VERY_SEVERE' : 'SEVERE',
        minConcreteGrade: heightM > 50 ? 'M35' : 'M30',
        minCoverColumnMm: 45,
        minCoverBeamMm: heightM > 50 ? 45 : 35,
        minCoverFootingMm: 50,
        minCoverSlabMm: 25,
        chlorideSulphateNote: 'Coastal airborne chloride & aggressive groundwater sulphate protection: IS 456 Table 5/16 Severe/Very Severe cover + low w/c slag/fly-ash blend.',
      }
    : {
        isCoastal: false,
        exposureClass: 'MODERATE',
        minConcreteGrade: 'M25',
        minCoverColumnMm: 40,
        minCoverBeamMm: 25,
        minCoverFootingMm: 50,
        minCoverSlabMm: 20,
        chlorideSulphateNote: 'Inland Moderate exposure (IS 456 Table 5): standard covers 50 mm footing / 40 mm col / 25 mm beam / 20 mm slab.',
      };

  // Standards Basis Register (incorporating 2026 BIS seismic map retention + SP 7:2026 toggle)
  const standardsRegister: StandardsBasisEntry[] = [
    {
      code: 'IS 456:2000',
      edition: 'Reaffirmed + Amendments',
      status: 'ACTIVE',
      notes: 'Limit state RC design, Table 5 durability, Cl. 31.6 punching shear, Cl. 40.4/41 torsion, Annex D Table 26.',
    },
    {
      code: 'IS 1893 (Part 1):2016',
      edition: 'Sixth Revision (Active)',
      status: 'ACTIVE',
      notes: 'Continued operative seismic zonation map and spectra following March 2026 withdrawal of revised seismic zonation.',
    },
    {
      code: 'IS 13920:2016',
      edition: 'First Revision',
      status: 'ACTIVE',
      notes: 'Ductile detailing (SCWB >= 1.40, lo confinement, 135° cross-ties, joint shear).',
    },
    {
      code: codeRegime === 'NBCS_2026_SP7' ? 'SP 7:2026 (NBCS 2026)' : 'SP 7:2016 (NBC 2016)',
      edition: codeRegime === 'NBCS_2026_SP7' ? 'Notified 30 April 2026' : 'State Byelaw Transitional Reference',
      status: 'ACTIVE_BY_TOGGLE',
      notes:
        codeRegime === 'NBCS_2026_SP7'
          ? 'Gazette notification 30 Apr 2026 establishing SP 7:2026 (NBCS 2026) and withdrawing SP 7:2016.'
          : 'Active municipal/state byelaw transitional mode (SP 7:2016) where state DCPR/UBBL has not yet gazetted NBCS 2026.',
    },
    {
      code: 'IS 16700:2023',
      edition: '2023 Edition',
      status: is16700InScope ? 'ACTIVE' : 'ACTIVE_BY_TOGGLE',
      notes: is16700InScope
        ? 'Operative for tall concrete buildings > 50.00 m (Table 5 cracked modifiers, wind drift H/500, >=25% perimeter lateral system).'
        : 'Threshold > 50.00 m not exceeded; tracked in design basis.',
    },
  ];

  // Hard Geometry Failure Flags (Mumbai PDF p.53)
  const geometryFailures: GeometryFailureFlag[] = [];
  for (const lw of input.geometryChecks?.columnsInLiftWells ?? []) {
    geometryFailures.push({
      kind: 'COLUMN_IN_LIFT_WELL',
      gridRef: lw.gridRef,
      level: lw.level,
      message: `Column at ${lw.gridRef} (${lw.level}) enters clear lift well — relocate outside RC lift wall shaft.`,
    });
  }
  for (const bm of input.geometryChecks?.beamsCrossingEscapeClearHeight ?? []) {
    geometryFailures.push({
      kind: 'BEAM_ESCAPE_CLEAR_HEIGHT',
      gridRef: bm.gridRef,
      level: bm.level,
      message: `Beam soffit at ${bm.gridRef} (${bm.level}) reduces escape route headroom to ${bm.clearMm} mm (< 2100 mm).`,
    });
  }
  for (const sup of input.geometryChecks?.unsupportedUpperColumns ?? []) {
    geometryFailures.push({
      kind: 'UNSUPPORTED_UPPER_SUPPORT',
      gridRef: sup.gridRef,
      level: sup.level,
      message: `Upper support at ${sup.gridRef} (${sup.level}) ends with no receiving transfer/lower column — align or provide explicit transfer.`,
    });
  }

  const cityLabels: Record<IndianCityEnvelopeId, string> = {
    mumbai: 'Mumbai (DCPR 2034 + Reg 19(2A))',
    delhi: 'Delhi (DDA UBBL + DFS Rule 27)',
    chennai: 'Chennai (TNCDBR G.O. 194 — 19.50 m)',
    pune: 'Pune (UDCPR / PMRDA)',
    india_nbc: 'India National Building Code',
  };

  return {
    city,
    cityLabel: cityLabels[city],
    codeRegime,
    heightM,
    slendernessRatio: slenderness,
    highRiseTriggered,
    reviewRoute,
    is16700InScope,
    windTunnelRequired,
    is16172CouplersRequired: heightM > 50.0,
    refugeSchedule: {
      refugeRequired,
      refugeTriggerM,
      refugeHabitableFloors,
      fireCheckRequired,
      fireCheckLevelsM,
    },
    coastalDurability,
    standardsRegister,
    predicates,
    geometryFailures,
    geometryValid: geometryFailures.length === 0,
  };
}
