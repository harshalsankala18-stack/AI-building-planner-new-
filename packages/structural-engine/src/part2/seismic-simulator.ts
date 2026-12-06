import type { Building } from '@ai-floor-planner/core';
import type { BuildingToFrameOptions, DerivedBuildingFrame } from '../building-to-frame.js';
import type { AnalyzedFrameResult } from '../analyze-frame.js';
import type { StructuralEvaluationResult } from '../code-checks.js';
import { computeBiaxialPMCurveAndRatio } from '../column-pm-engine.js';
import { optimizeLeastMaterialStructure, type LeastMaterialResult } from './least-material-optimizer.js';
import { baseDemands, designFoundationSystem, tauCIs456, type Part2FoundationDesign } from './foundation-designer.js';

/**
 * Part 2 Maharashtra seismic scenario simulator. Re-scales the equivalent
 * static EQ response (IS 1893 Part 1:2016) of the analysed frame to a chosen
 * zone and magnitude and checks every member against its capacity: beam
 * hinge (flexure), shear, column P-M (IS 456 Cl. 39.6), wall shear, storey
 * drift (Cl. 7.11.1) and raft/footing punching. It is a demand/capacity
 * screening tool, not a nonlinear time-history analysis; review by a licensed
 * structural engineer is required.
 */
export type SimZone = 'II' | 'III' | 'IV' | 'V';
export type SimDirection = 'EQX' | 'EQY' | 'EQX+0.3EQY';

export const MAHARASHTRA_ZONE_PRESETS: readonly { readonly zone: SimZone; readonly z: number; readonly places: string; readonly designMagnitude: number }[] = [
  { zone: 'II', z: 0.1, places: 'Nagpur', designMagnitude: 5.5 },
  { zone: 'III', z: 0.16, places: 'Pune / Mumbai / Thane / Nashik', designMagnitude: 6.5 },
  { zone: 'IV', z: 0.24, places: 'Koyna / Satara / Ratnagiri / Delhi', designMagnitude: 7.0 },
  { zone: 'V', z: 0.36, places: 'Bhuj (Kutch)', designMagnitude: 7.5 },
];

export interface SeismicScenario {
  readonly zone: SimZone;
  readonly magnitude: number;
  readonly direction: SimDirection;
}

export type MemberState = 'ELASTIC' | 'HINGE_FORMING' | 'FAILED';

export interface SimMemberResult {
  readonly id: string;
  readonly kind: 'BEAM' | 'COLUMN' | 'SHEAR_WALL' | 'FOOTING';
  readonly storyIndex: number;
  readonly hingeRatio: number;
  readonly shearRatio: number;
  readonly pmRatio: number;
  readonly punchingRatio: number;
  readonly governingRatio: number;
  readonly state: MemberState;
  readonly doubleCurvature: boolean;
}

export interface SimStoreyResult {
  readonly storyIndex: number;
  readonly storyName: string;
  readonly displacementMm: number;
  readonly driftRatio: number;
  readonly storeyShearKn: number;
  readonly fails: boolean;
}

export interface SeismicSimulationResult {
  readonly scenario: SeismicScenario;
  readonly designZone: SimZone;
  readonly demandScale: number;
  readonly pgaG: number;
  readonly members: readonly SimMemberResult[];
  readonly storeys: readonly SimStoreyResult[];
  readonly failing: { readonly beams: readonly string[]; readonly columns: readonly string[]; readonly walls: readonly string[]; readonly footings: readonly string[] };
  readonly failingMemberCount: number;
  readonly hingeCount: number;
  readonly maxDriftRatio: number;
  readonly feasible: boolean;
  readonly verdict: string;
  readonly professionalReviewRequired: true;
}

const zoneZ = (z: SimZone) => MAHARASHTRA_ZONE_PRESETS.find(p => p.zone === z)!.z;
const r = (v: number, dp = 3) => Math.round(v * 10 ** dp) / 10 ** dp;

/**
 * EQ demand multiplier relative to the design analysis: IS 1893 zone factor
 * ratio scaled by Gutenberg–Richter style scenario magnitude intensity exceedance
 * above the zone's design-basis event (clipped to ±1.5 magnitude units).
 */
export function seismicDemandScale(designZone: SimZone, scenario: SeismicScenario): number {
  const preset = MAHARASHTRA_ZONE_PRESETS.find(p => p.zone === scenario.zone)!;
  const dm = Math.max(-1.5, Math.min(1.5, scenario.magnitude - preset.designMagnitude));
  return (zoneZ(scenario.zone) / zoneZ(designZone)) * Math.pow(10, 0.3 * dm);
}


export function simulateSeismicScenario(
  derived: DerivedBuildingFrame,
  analysis: AnalyzedFrameResult,
  evaluation: StructuralEvaluationResult,
  scenario: SeismicScenario,
  foundation?: Part2FoundationDesign,
): SeismicSimulationResult {
  const designZone = derived.seismicZone as SimZone;
  const k = seismicDemandScale(designZone, scenario);
  const byCase = (id: string) => new Map((analysis.cases.find(c => c.id === id)?.members ?? []).map(m => [m.id, m]));
  const grav = byCase('1.5(DL+LL)');
  const ex = byCase('EQX'), ey = byCase('EQY');
  const nodesX = new Map((analysis.cases.find(c => c.id === 'EQX')?.nodes ?? []).map(n => [n.id, n.displacement]));
  const nodesY = new Map((analysis.cases.find(c => c.id === 'EQY')?.nodes ?? []).map(n => [n.id, n.displacement]));
  const wx = scenario.direction === 'EQY' ? 0 : 1;
  const wy = scenario.direction === 'EQX' ? 0 : scenario.direction === 'EQY' ? 1 : 0.3;
  // Demand under 1.2(DL+LL) + 1.2·k·EQ in both senses.
  const demand = (id: string, dof: number, end: 'startForces' | 'endForces') => {
    const g = 0.8 * (grav.get(id)?.[end][dof] ?? 0);
    const e = 1.2 * k * (wx * (ex.get(id)?.[end][dof] ?? 0) + wy * (ey.get(id)?.[end][dof] ?? 0));
    return Math.max(Math.abs(g + e), Math.abs(g - e));
  };

  const members: SimMemberResult[] = [];
  const state = (g: number): MemberState => (g > 1 ? 'FAILED' : g >= 0.85 ? 'HINGE_FORMING' : 'ELASTIC');

  const beamMeta = new Map(derived.beams.map(b => [b.id, b]));
  for (const b of evaluation.beams) {
    const meta = beamMeta.get(b.id);
    if (!meta) continue;
    const mCap = b.flexuralCapacityKnM;
    const vCap = b.shearCapacityKn;
    const L = meta.lengthMm / 1000;
    const w = 1.2 * (meta.serviceDlKnPerM + meta.serviceLlKnPerM);
    // Same demand model as the IS 456 beam check: FEA end moments, the free
    // static moment wL²/8 for sagging, and shear >= wL/2.
    const mS = demand(b.id, 4, 'startForces') / 1e6, mE = demand(b.id, 4, 'endForces') / 1e6;
    const mLat = Math.max(demand(b.id, 5, 'startForces'), demand(b.id, 5, 'endForces')) / 1e6;
    const mEnd = Math.max(mS, mE, mLat, Math.max(0, (w * L * L) / 8 - 0.5 * (mS + mE)));
    const vEnd = Math.max(demand(b.id, 2, 'startForces') / 1e3, demand(b.id, 2, 'endForces') / 1e3, demand(b.id, 1, 'startForces') / 1e3, (w * L) / 2);
    const hinge = mEnd / Math.max(1, mCap), shear = vEnd / Math.max(1, vCap);
    const g = Math.max(hinge, shear);
    members.push({ id: b.id, kind: 'BEAM', storyIndex: b.floorIndex, hingeRatio: r(hinge), shearRatio: r(shear), pmRatio: 0, punchingRatio: 0, governingRatio: r(g), state: state(g), doubleCurvature: false });
  }

  const colMeta = new Map(derived.columns.map(c => [c.id, c]));
  for (const c of evaluation.columns) {
    const meta = colMeta.get(c.id);
    if (!meta) continue;
    const pu = Math.max(demand(c.id, 0, 'startForces'), 1) / 1000;
    const mux = Math.max(demand(c.id, 4, 'startForces'), demand(c.id, 4, 'endForces')) / 1e6;
    const muy = Math.max(demand(c.id, 5, 'startForces'), demand(c.id, 5, 'endForces')) / 1e6;
    const pm = computeBiaxialPMCurveAndRatio({
      sectionType: c.columnType, puKn: pu, muxKnM: mux, muyKnM: muy, widthMm: c.widthMm, depthMm: c.depthMm,
      ascMm2: c.longitudinalAreaMm2, barDiaMm: c.longitudinalBarDiameterMm, fckMpa: derived.fckMpa, fyMpa: derived.fyMpa, coverMm: derived.clearCoverColumnMm || 40,
      designCode: derived.designCode,
    } as Parameters<typeof computeBiaxialPMCurveAndRatio>[0]);
    // Double curvature: sway end moments of opposite sense along the storey height.
    const eqm = ex.get(c.id);
    const dbl = eqm ? Math.sign(eqm.startForces[4]!) === Math.sign(eqm.endForces[4]!) : false;
    // Link contribution alone is a lower bound where axial compression can
    // increase concrete shear resistance. Use the reinforcement resisting
    // shear in each plane; the concrete strut limit also bounds the result.
    const shearInPlane = (axis: number, width: number, depth: number) => {
      const effectiveDepth = depth - derived.clearCoverColumnMm - c.barCentroidOffsetMm;
      const tensilePct = 100 * c.tensionFaceAreaMm2 / (width * effectiveDepth);
      const concreteN = tauCIs456(tensilePct, derived.fckMpa) * width * effectiveDepth;
      const linksN = 0.87 * Math.min(415, derived.fyMpa) * c.linkAreaMm2 * effectiveDepth / c.linkSpacingMm;
      const capacityN = Math.min(concreteN + linksN, c.maxShearStressMpa * width * effectiveDepth);
      return Math.max(demand(c.id, axis, 'startForces'), demand(c.id, axis, 'endForces')) / capacityN;
    };
    const shear = Math.max(shearInPlane(1, c.depthMm, c.widthMm), shearInPlane(2, c.widthMm, c.depthMm));
    const g = Math.max(pm.dcRatio, shear);
    members.push({ id: c.id, kind: 'COLUMN', storyIndex: c.floorIndex, hingeRatio: r(pm.dcRatio), shearRatio: r(shear), pmRatio: r(pm.dcRatio), punchingRatio: 0, governingRatio: r(g), state: state(g), doubleCurvature: dbl });
  }

  const wallGeometry = new Map(derived.shearWalls.map(w => [w.id, w]));
  for (const w of evaluation.shearWalls) {
    const wall = wallGeometry.get(w.id)!;
    const level = derived.levels[w.floorIndex]!;
    const shareX = wall.stiffnessXKnMm / (level.frameStiffnessXKnMm + level.shearWallStiffnessXKnMm);
    const shareY = wall.stiffnessYKnMm / (level.frameStiffnessYKnMm + level.shearWallStiffnessYKnMm);
    const directionShare = Math.hypot(wx * shareX, wy * shareY);
    let shearKn = 0, momentKnM = 0;
    for (const floor of derived.levels.slice(w.floorIndex)) {
      const forceKn = 1.5 * k * floor.lateralForceKn * directionShare;
      shearKn += forceKn;
      momentKnM += forceKn * (floor.levelElevationMm - wall.baseElevationMm) / 1000;
    }
    const flexure = momentKnM / w.momentCapacityKnM;
    const shear = shearKn / w.shearCapacityKn;
    const axial = w.puKn / w.axialCapacityKn;
    const g = Math.max(flexure + axial, shear);
    members.push({ id: w.id, kind: 'SHEAR_WALL', storyIndex: w.floorIndex, hingeRatio: r(flexure), shearRatio: r(shear), pmRatio: r(flexure + axial), punchingRatio: 0, governingRatio: r(g), state: state(g), doubleCurvature: false });
  }

  // Foundations: punching / bearing of the Part 2 design under the scenario's base demand.
  const fdn = foundation ?? designFoundationSystem(derived, analysis, { sbcKnM2: derived.sbcKnM2 });
  const atDesign = new Map(baseDemands(derived, analysis, fdn.eqScale, fdn.direction).map(d => [d.tag, d.factoredKn]));
  const atScenario = new Map(baseDemands(derived, analysis, k, {x: wx, y: wy}).map(d => [d.tag, d.factoredKn]));
  for (const f of fdn.footings) {
    const scale = Math.max(1, ...f.columnTags.map(t => (atScenario.get(t) ?? 0) / Math.max(1, atDesign.get(t) ?? 1)));
    const punch = (f.punchingTauVMpa / Math.max(1e-6, f.punchingCapacityMpa)) * scale;
    const bearing = (f.sigmaMaxKpa / Math.max(1, f.kind === 'PILE_CAP' ? f.sbcKnM2 : 1.25 * f.sbcKnM2)) * scale;
    const g = Math.max(punch, bearing);
    members.push({ id: f.tag, kind: 'FOOTING', storyIndex: -1, hingeRatio: 0, shearRatio: 0, pmRatio: 0, punchingRatio: r(punch), governingRatio: r(g), state: state(g), doubleCurvature: false });
  }

  let prevX = 0, prevY = 0;
  let accShear = derived.levels.reduce((s, l) => s + l.lateralForceKn, 0);
  const storeys: SimStoreyResult[] = derived.levels.map(lvl => {
    const avg = (m: Map<string, readonly number[]>, dof: number) => lvl.nodeIds.reduce((s, id) => s + Math.abs(m.get(id)?.[dof] ?? 0), 0) / Math.max(1, lvl.nodeIds.length);
    const dx = k * (wx * avg(nodesX, 0) + wy * avg(nodesY, 0));
    const dy = k * (wx * avg(nodesX, 1) + wy * avg(nodesY, 1));
    const drift = Math.hypot(dx - prevX, dy - prevY) / Math.max(1000, lvl.floorHeightMm);
    prevX = dx; prevY = dy;
    const shear = accShear * k;
    accShear -= lvl.lateralForceKn;
    return { storyIndex: lvl.storyIndex, storyName: lvl.storyName, displacementMm: r(Math.hypot(dx, dy), 2), driftRatio: r(drift, 5), storeyShearKn: r(shear, 1), fails: drift > 0.004 };
  });

  const ids = (kind: SimMemberResult['kind']) => members.filter(m => m.kind === kind && m.state === 'FAILED').map(m => m.id);
  const failing = { beams: ids('BEAM'), columns: ids('COLUMN'), walls: ids('SHEAR_WALL'), footings: ids('FOOTING') };
  const failingMemberCount = failing.beams.length + failing.columns.length + failing.walls.length + failing.footings.length;
  const maxDriftRatio = r(Math.max(0, ...storeys.map(s => s.driftRatio)), 5);
  const feasible = failingMemberCount === 0 && maxDriftRatio <= 0.004;
  const label = `ZONE ${scenario.zone} (M ${scenario.magnitude.toFixed(1)})`;
  const parts = [
    failing.beams.length && `${failing.beams.length} Beams`,
    failing.columns.length && `${failing.columns.length} Columns`,
    failing.walls.length && `${failing.walls.length} Shear Walls`,
    failing.footings.length && `${failing.footings.length} Footings`,
  ].filter(Boolean);
  const verdict = feasible
    ? `FEASIBLE FOR MAHARASHTRA ${label} — 0 Failing Members · Max Drift ${maxDriftRatio.toFixed(4)} <= 0.0040`
    : `NOT FEASIBLE FOR ${label} — ${parts.length ? parts.join(', ') + ' failing' : 'drift exceeded'} · Max Drift ${maxDriftRatio.toFixed(4)} ${maxDriftRatio <= 0.004 ? '<=' : '>'} 0.0040`;
  return {
    scenario,
    designZone,
    demandScale: r(k, 3),
    pgaG: r((zoneZ(scenario.zone) / 2) * Math.pow(10, 0.3 * Math.max(-1.5, Math.min(1.5, scenario.magnitude - MAHARASHTRA_ZONE_PRESETS.find(p => p.zone === scenario.zone)!.designMagnitude))), 3),
    members,
    storeys,
    failing,
    failingMemberCount,
    hingeCount: members.filter(m => m.state === 'HINGE_FORMING').length,
    maxDriftRatio,
    feasible,
    verdict,
    professionalReviewRequired: true,
  };
}

/**
 * "Upgrade Structure for Selected Zone": redesign for the scenario zone and
 * keep resizing (via the least-material optimiser) until the simulated
 * scenario reports zero failing members.
 */
export async function upgradeStructureForScenario(
  building: Building,
  baseOptions: BuildingToFrameOptions,
  scenario: SeismicScenario,
): Promise<{ readonly optimizer: LeastMaterialResult; readonly simulation: SeismicSimulationResult; readonly foundation: Part2FoundationDesign; readonly recommendation: string }> {
  const direction = {x: scenario.direction === 'EQY' ? 0 : 1,
    y: scenario.direction === 'EQX' ? 0 : scenario.direction === 'EQY' ? 1 : 0.3};
  const zoneOrder: SimZone[] = ['II', 'III', 'IV', 'V'];
  const designZone = zoneOrder[Math.max(zoneOrder.indexOf((baseOptions.seismicZone as SimZone) ?? 'III'), zoneOrder.indexOf(scenario.zone))]!;
  const swScenarioFactor = Math.max(1, seismicDemandScale(designZone, scenario));
  const optimizer = await optimizeLeastMaterialStructure(building, {
    baseOptions: { ...baseOptions, seismicZone: designZone, shearWallDemandFactor: swScenarioFactor },
    minimumScore: 80,
    maxIterations: 14,
    extraCheck: ({ derived, analysis, evaluation }) => {
      const k = seismicDemandScale(derived.seismicZone as SimZone, scenario);
      const sim = simulateSeismicScenario(derived, analysis, evaluation, scenario, designFoundationSystem(derived, analysis, { sbcKnM2: baseOptions.sbcKnM2, direction, eqScale: k }));
      const ratios = Object.fromEntries(sim.members.filter(m => m.governingRatio > 0.85).map(m => [m.id, m.governingRatio]));
      return { failingIds: [...sim.failing.beams, ...sim.failing.columns], failingWallIds: sim.failing.walls, driftFail: sim.maxDriftRatio > 0.004, ratios };
    },
  });
  const foundation = designFoundationSystem(optimizer.derived, optimizer.analysis, { sbcKnM2: baseOptions.sbcKnM2, direction, eqScale: seismicDemandScale(designZone, scenario) });
  const simulation = simulateSeismicScenario(optimizer.derived, optimizer.analysis, optimizer.evaluation, scenario, foundation);
  const f = simulation.failing;
  const recommendation = simulation.feasible
    ? `Upgraded for Zone ${scenario.zone} (M ${scenario.magnitude.toFixed(1)}): ${optimizer.optimized.concreteGrade}/${optimizer.optimized.steelGrade}D, walls ${optimizer.optimized.shearWallThicknessMm} mm.`
    : [
        f.walls.length ? `${f.walls.length} core wall panels exceed capacity at the 450 mm limit: add shear-wall length (lengthen the lift/stair core or add perimeter walls) and re-run.` : '',
        f.beams.length || f.columns.length ? `${f.beams.length + f.columns.length} frame members remain over capacity after resizing: revise the grid or add bracing walls.` : '',
      ].filter(Boolean).join(' ');
  return { optimizer, simulation, foundation, recommendation };
}
