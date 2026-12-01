import { createHash } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  parseStructuralProjectForExport,
  structuralProjectReviewJson,
  type Building,
  type StructuralAnalysisInput,
} from '@ai-floor-planner/core';
import { structuralDetailingToDxf } from '@ai-floor-planner/interop/dxf';
import {
  analyzeFrame,
  buildingToFrame,
  evaluateStructuralDesign,
  generateBestStructure,
  memberDiagram,
  optimizeSectionSizes,
  reviewedProjectToFrame,
  scoreStructuralDesign,
  type BestStructureCandidateLog,
  type BuildingToFrameOptions,
  type FrameModel,
  type FrameShearWallMeta,
  type SolverBackend,
  type StructuralEvaluationResult,
  type StructuralRatingScorecard,
} from '@ai-floor-planner/structural-engine';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { sessionForRequest } from './auth-routes.js';
import { getProjectBuilding, registerProjectBuilding } from './pascal-scene-routes.js';
import type { ProjectRepository } from '../persistence/project-repository.js';
import type { ObjectStorageAdapter } from '../storage/object-storage.js';
import { canonicalRevisionHash } from '../services/geometry-report.js';

const REVIEW = 'PROFESSIONAL REVIEW REQUIRED';

type ReviewedResult = Awaited<ReturnType<typeof analyzeFrame>> & {
  revision: string;
  columnsAnalyzed: number;
  beamsAnalyzed: number;
  designStatus: 'NOT_VERIFIED';
};

type WorkbenchResult = Awaited<ReturnType<typeof analyzeFrame>> &
  StructuralEvaluationResult & {
    revision: string;
    columnsAnalyzed: number;
    beamsAnalyzed: number;
    shearWallsAnalyzed: number;
    designStatus: 'PRELIMINARY_CODE_CHECKED';
    structuralRating: StructuralRatingScorecard;
    optimizedCount?: number;
    previousMaxDc?: number;
    beforeRating?: StructuralRatingScorecard;
    selectedCandidate?: BestStructureCandidateLog;
    candidatesEvaluated?: readonly BestStructureCandidateLog[];
    concreteDeltaM3?: number;
    steelDeltaMt?: number;
    updatedBuilding?: Building;
  };

type AnyAnalysisResult = ReviewedResult | WorkbenchResult;

interface CachedReportRecord {
  result: AnyAnalysisResult;
  frame: FrameModel;
  shearWallSegments: readonly FrameShearWallMeta[];
  building: Building;
  buildingName: string;
  options?: BuildingToFrameOptions & { solverBackend?: SolverBackend };
  upsizedMembers?: Record<string, { widthMm: number; depthMm: number }>;
}

const display = (value: number) => value.toExponential(3);
const cleanAscii = (value: string) =>
  value
    .replace(/Ø/g, 'mm')
    .replace(/³/g, '3')
    .replace(/²/g, '2')
    .replace(/·/g, '-')
    .replace(/[^\x20-\x7e]/g, ' ')
    .slice(0, 115);

function isWorkbenchResult(result: AnyAnalysisResult): result is WorkbenchResult {
  return result.designStatus === 'PRELIMINARY_CODE_CHECKED';
}

function designCodeTitle(code: string): string {
  if (code === 'ACI_318' || code === 'ACI_318_19') return 'ACI 318-19 (Strength Design)';
  if (code === 'EUROCODE_2') return 'Eurocode 2 (EN 1992-1-1)';
  return 'IS 456:2000 + IS 1893:2016 + IS 13920:2016';
}

function csvEscape(v: string | number): string {
  const s = String(v ?? '');
  return /[,"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function formatBbsCsv(result: WorkbenchResult, buildingName: string): string {
  const lines = [
    `# Structural Bar Bending Schedule (BBS) - ${cleanAscii(buildingName)}`,
    `# Grade=${result.concreteGrade} (${result.concreteDensityKnM3} kN/m3), Rebar=${result.steelGrade} (${result.steelDensityKgM3} kg/m3), Code=${result.designCode}, Zone=${result.seismicZone}`,
    `# TotalConcreteM3=${result.bbs.totalConcreteM3}, TotalSteelKg=${result.bbs.totalSteelKg}, TotalSteelMT=${result.bbs.totalSteelMt}, IntensityKgM3=${result.bbs.steelIntensityKgM3}`,
    'BarMark,MemberType,MemberTag,Story,Description,ShapeCode,DiameterMm,BarCount,CutLengthMm,TotalLengthM,UnitWeightKgM,TotalWeightKg',
  ];
  for (const e of result.bbs.entries) {
    lines.push([
      e.barMark,
      e.memberType,
      e.memberTag,
      e.story,
      e.description,
      e.shapeCode,
      e.diameterMm,
      e.barCount,
      e.cutLengthMm,
      e.totalLengthM.toFixed(2),
      e.unitWeightKgM.toFixed(3),
      e.totalWeightKg.toFixed(2),
    ].map(csvEscape).join(','));
  }
  lines.push('');
  lines.push('DiameterSummary,TotalLengthM,TotalWeightKg,TotalWeightMT');
  for (const d of result.bbs.byDiameter) {
    lines.push([d.label, d.totalLengthM.toFixed(2), d.totalWeightKg.toFixed(2), d.totalWeightMt.toFixed(3)].map(csvEscape).join(','));
  }
  return lines.join('\n') + '\n';
}

function extractWorkbenchOptions(
  payload: (StructuralAnalysisInput & { [k: string]: unknown }) | null | undefined,
  existing?: BuildingToFrameOptions & { solverBackend?: SolverBackend },
  requestedBackend: SolverBackend = 'auto',
): BuildingToFrameOptions & { solverBackend: SolverBackend } {
  const numOpt = (v: unknown, fallback?: number) =>
    typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  return {
    designCode: typeof payload?.designCode === 'string' ? payload.designCode : existing?.designCode ?? 'IS_456_2000',
    seismicZone: typeof payload?.seismicZone === 'string' ? payload.seismicZone : existing?.seismicZone ?? 'III',
    soilType: typeof payload?.soilType === 'string' ? payload.soilType : existing?.soilType ?? 'II',
    concreteGrade: typeof payload?.concreteGrade === 'string' ? payload.concreteGrade : existing?.concreteGrade ?? 'M30',
    steelGrade: typeof payload?.steelGrade === 'string' ? payload.steelGrade : existing?.steelGrade ?? 'Fe500',
    concreteDensityKnM3: numOpt(payload?.concreteDensityKnM3, existing?.concreteDensityKnM3),
    steelDensityKgM3: numOpt(payload?.steelDensityKgM3, existing?.steelDensityKgM3),
    masonryDensityKnM3: numOpt(payload?.masonryDensityKnM3, existing?.masonryDensityKnM3),
    slabThicknessMm: numOpt(payload?.slabThicknessMm, existing?.slabThicknessMm),
    shearWallThicknessMm: numOpt(payload?.shearWallThicknessMm, existing?.shearWallThicknessMm),
    clearCoverBeamMm: numOpt(payload?.clearCoverBeamMm, existing?.clearCoverBeamMm),
    clearCoverColumnMm: numOpt(payload?.clearCoverColumnMm, existing?.clearCoverColumnMm),
    clearCoverFootingMm: numOpt(payload?.clearCoverFootingMm, existing?.clearCoverFootingMm),
    liveLoadKnM2: numOpt(payload?.liveLoadKnM2, existing?.liveLoadKnM2),
    floorFinishKnM2: numOpt(payload?.floorFinishKnM2, existing?.floorFinishKnM2),
    importanceFactor: numOpt(payload?.importanceFactor, existing?.importanceFactor),
    responseReductionFactor: numOpt(payload?.responseReductionFactor, existing?.responseReductionFactor),
    basicWindSpeedMs: numOpt(payload?.basicWindSpeedMs, existing?.basicWindSpeedMs),
    sbcKnM2: numOpt(payload?.sbcKnM2, existing?.sbcKnM2),
    solverBackend: requestedBackend,
  };
}

async function renderReport(result: AnyAnalysisResult, buildingName: string): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle('Pro Structural Engineering & RCC Detailing Report');
  pdf.setSubject('3D Finite Element Frame, Lift-Core Shear Wall & IS 456 BBS Report');
  const body = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

  const pageWidth = 595;
  const pageHeight = 842;
  const marginX = 38;
  let page: PDFPage = pdf.addPage([pageWidth, pageHeight]);
  let y = pageHeight - 48;

  const ensureSpace = (needed: number) => {
    if (y - needed < 46) {
      page = pdf.addPage([pageWidth, pageHeight]);
      y = pageHeight - 48;
    }
  };

  const newPage = () => {
    page = pdf.addPage([pageWidth, pageHeight]);
    y = pageHeight - 48;
  };

  const writeLine = (
    text: string,
    opts: { size?: number; font?: PDFFont; color?: ReturnType<typeof rgb>; gap?: number; x?: number } = {},
  ) => {
    const size = opts.size ?? 9;
    const gap = opts.gap ?? (size + 5);
    ensureSpace(gap);
    page.drawText(cleanAscii(text), {
      x: opts.x ?? marginX,
      y,
      size,
      font: opts.font ?? body,
      color: opts.color ?? rgb(0.11, 0.14, 0.19),
    });
    y -= gap;
  };

  const sectionBanner = (title: string) => {
    ensureSpace(32);
    page.drawRectangle({
      x: marginX,
      y: y - 4,
      width: pageWidth - marginX * 2,
      height: 20,
      color: rgb(0.94, 0.92, 0.89),
    });
    page.drawText(cleanAscii(title), {
      x: marginX + 6,
      y: y + 2,
      size: 10.5,
      font: bold,
      color: rgb(0.36, 0.21, 0.08),
    });
    y -= 26;
  };

  if (isWorkbenchResult(result)) {
    writeLine('STRUCTURAL ENGINEERING & RCC DETAILING REPORT', {
      size: 15,
      font: bold,
      color: rgb(0.36, 0.21, 0.08),
      gap: 22,
    });
    writeLine(`Project / Building : ${buildingName}`, { size: 11, font: bold, gap: 15 });
    writeLine(`Canonical Revision : ${result.revision}`, { size: 9, gap: 14 });
    writeLine(
      `Structural Rating  : ${result.structuralRating.totalScore}/100 (Grade ${result.structuralRating.grade}) | Status: ${result.overallStatus}`,
      { size: 10, font: bold, color: rgb(0.08, 0.42, 0.24), gap: 15 },
    );
    writeLine(`Notice: ${REVIEW} - Preliminary automated design output for engineer verification.`, {
      size: 8.5,
      font: bold,
      color: rgb(0.65, 0.25, 0.08),
      gap: 18,
    });

    sectionBanner('1. DESIGN BASIS, MATERIAL DENSITIES & GLOBAL SUMMARY');
    writeLine(`Design Standard        : ${designCodeTitle(result.designCode)}`);
    writeLine(`Seismic / Soil / Wind  : Zone ${result.seismicZone}, Soil ${result.soilType}, Wind Vb=${result.basicWindSpeedMs} m/s, SBC=${result.sbcKnM2} kN/m2`);
    writeLine(`Concrete / Rebar Grade : ${result.concreteGrade} (Ec=${result.elasticModulusMpa} MPa, gamma=${result.concreteDensityKnM3} kN/m3) / ${result.steelGrade} (gamma=${result.steelDensityKgM3} kg/m3)`);
    writeLine(`Masonry / Slab / Cover : Masonry=${result.masonryDensityKnM3} kN/m3, Slab=${result.slabThicknessMm}mm, ShearWall=${result.shearWallThicknessMm}mm`);
    writeLine(`Solver Backend         : ${result.backend === 'pynite' ? 'PyNiteFEA 3.2.1 + IS 456 (P-Delta)' : result.backend === 'opensees' ? 'Local 3D Frame Solver' : 'Built-in 3D Matrix Stiffness FEA'}`);
    writeLine(`Members Analyzed       : ${result.columnsAnalyzed} Columns, ${result.beamsAnalyzed} Beams, ${result.shearWallsAnalyzed} Shear Wall Panels, ${result.footings.length} Footings`);
    writeLine(`Seismic Weight (W)     : ${result.seismicWeightKn.toFixed(1)} kN   |   Seismic Vb=${result.baseShearKn.toFixed(1)} kN   |   Wind Vw=${result.windBaseShearKn.toFixed(1)} kN`);
    writeLine(`Max Story Drift Ratio  : ${result.maxDriftRatio.toFixed(5)} (Limit: 0.00400) | Max D/C: ${result.maxDcRatio.toFixed(3)}`, {
      font: bold,
      gap: 16,
    });

    sectionBanner('2. 5-PILLAR STRUCTURAL SCORECARD & IS 1893 IRREGULARITY');
    for (const p of result.structuralRating.pillars) {
      writeLine(`${p.label.padEnd(36)} ${String(p.score).padStart(4)} / ${p.maxScore}   (${p.details[0] ?? ''})`, { size: 8.5 });
    }
    writeLine(`Shape: ${result.irregularity.buildingShape} | Re-entrant X/Y: ${result.irregularity.reEntrantRatioX}/${result.irregularity.reEntrantRatioY} | Max Torsion Ratio: ${result.irregularity.maxTorsionRatio} | Stilt K Ratio: ${result.irregularity.stiltStiffnessRatio}`, { size: 8.5, gap: 14 });

    sectionBanner('3. MATERIAL BOQ & BAR BENDING SCHEDULE (BBS) SUMMARY');
    writeLine('Element Group       Concrete (m3)     BBS Rebar Steel (kg)', { font: bold });
    writeLine(`Columns             ${result.boq.columnsConcreteM3.toFixed(2).padStart(10)}        ${result.boq.columnsSteelKg.toFixed(0).padStart(12)}`);
    writeLine(`Beams               ${result.boq.beamsConcreteM3.toFixed(2).padStart(10)}        ${result.boq.beamsSteelKg.toFixed(0).padStart(12)}`);
    writeLine(`Lift-Core Walls     ${result.boq.shearWallsConcreteM3.toFixed(2).padStart(10)}        ${result.boq.shearWallsSteelKg.toFixed(0).padStart(12)}`);
    writeLine(`Slabs               ${result.boq.slabsConcreteM3.toFixed(2).padStart(10)}        ${result.boq.slabsSteelKg.toFixed(0).padStart(12)}`);
    writeLine(`Footings            ${result.boq.footingsConcreteM3.toFixed(2).padStart(10)}        ${result.boq.footingsSteelKg.toFixed(0).padStart(12)}`);
    writeLine(`TOTAL               ${result.concreteM3.toFixed(2).padStart(10)} m3     ${result.steelMt.toFixed(2).padStart(12)} MT (${result.boq.steelIntensityKgM3} kg/m3)`, {
      font: bold,
      gap: 14,
    });
    writeLine(`BBS By Diameter: ${result.bbs.byDiameter.map(d => `${d.label}=${d.totalWeightKg}kg`).join(' | ')}`, { size: 8.5, gap: 14 });

    newPage();
    sectionBanner('4. IS 1893 SEISMIC & IS 875 WIND STORY DRIFT PROFILE');
    writeLine('Story                  Elev(m)  Weight(kN)   Qi(kN)   Wind(kN)  Disp(mm)  DriftRatio  Torsion  Status', { font: bold, size: 8 });
    for (const st of result.stories) {
      writeLine(
        `${st.storyName.slice(0, 20).padEnd(21)} ${st.elevationM.toFixed(2).padStart(6)}  ${st.seismicWeightKn.toFixed(1).padStart(9)}  ${st.lateralForceKn.toFixed(1).padStart(7)}  ${st.windForceKn.toFixed(1).padStart(8)}  ${st.displacementMm.toFixed(2).padStart(8)}  ${st.driftRatio.toFixed(5).padStart(10)}  ${st.torsionRatio.toFixed(2).padStart(7)}  ${st.status}`,
        { size: 8 },
      );
    }

    if (result.shearWalls.length > 0) {
      sectionBanner('5. LIFT-CORE SHEAR WALL DESIGN SCHEDULE (IS 13920 CL. 10)');
      writeLine('Wall      Core           Story          Size(LxT)mm  Pu(kN)  Vu(kN)  D/C    Web Curtain       Boundary Element', { font: bold, size: 8 });
      for (const sw of result.shearWalls.slice(0, 28)) {
        const sz = `${sw.lengthMm}x${sw.thicknessMm}`;
        writeLine(
          `${sw.id.slice(0, 9).padEnd(9)} ${sw.coreId.slice(0, 14).padEnd(15)} ${sw.floorName.slice(0, 13).padEnd(14)} ${sz.padEnd(11)} ${sw.puKn.toFixed(0).padStart(6)}  ${sw.vuKn.toFixed(0).padStart(6)}  ${sw.dcRatio.toFixed(3).padStart(5)}  ${sw.verticalCurtain.padEnd(17)} ${sw.boundaryElementBars}`,
          { size: 7.8 },
        );
      }
    }

    newPage();
    sectionBanner('6. RCC COLUMN & BEAM DESIGN SCHEDULES');
    writeLine('Tag     Floor            Size(mm)   Pu(kN)  Mux(kNm)  D/C    Long. Rebar    Ties            Status', { font: bold, size: 8 });
    for (const col of result.columns.slice(0, 36)) {
      const sizeStr = `${col.widthMm}x${col.depthMm}`;
      writeLine(`${col.id.slice(0, 7).padEnd(7)} ${col.floorName.slice(0, 15).padEnd(16)} ${sizeStr.padEnd(9)} ${col.puKn.toFixed(1).padStart(7)}  ${col.muxKnM.toFixed(1).padStart(7)}   ${col.dcRatio.toFixed(3).padStart(5)}  ${col.bars.padEnd(14)} ${col.ties.padEnd(15)} ${col.status}`, { size: 7.8 });
    }
    writeLine('--- BEAMS ---', { font: bold, size: 8.5, gap: 14 });
    for (const bm of result.beams.slice(0, 36)) {
      const sizeStr = `${bm.widthMm}x${bm.depthMm}`;
      writeLine(`${bm.id.slice(0, 7).padEnd(7)} ${bm.floorName.slice(0, 15).padEnd(16)} ${sizeStr.padEnd(9)} Vu=${bm.vuKn.toFixed(1).padStart(6)} Mu=${bm.muKnM.toFixed(1).padStart(6)} D/C=${bm.dcRatio.toFixed(3)} ${bm.topBottomBars} ${bm.stirrups}`, { size: 7.5 });
    }

    newPage();
    sectionBanner('7. FOUNDATION / ISOLATED FOOTING SIZING SCHEDULE');
    writeLine('ID    Column  L x B (m)     Depth(mm)  Service(kN)  Bearing(kPa)  Ratio   Rebar Mesh', { font: bold, size: 8.5 });
    for (const ftg of result.footings) {
      const dims = `${ftg.lengthM.toFixed(1)} x ${ftg.widthM.toFixed(1)}`;
      writeLine(`${ftg.footingId.padEnd(5)} ${ftg.columnTag.padEnd(7)} ${dims.padEnd(13)} ${String(ftg.depthMm).padStart(6)}     ${ftg.serviceLoadKn.toFixed(1).padStart(9)}    ${ftg.bearingPressureKpa.toFixed(1).padStart(9)}     ${ftg.bearingRatio.toFixed(2).padStart(5)}   ${ftg.rebar}`, { size: 8.5 });
    }
  } else {
    writeLine('Structural Frame Analysis Report', { size: 13, font: bold, color: rgb(0.44, 0.25, 0.1), gap: 22 });
    writeLine(REVIEW, { size: 9, gap: 15 });
    writeLine('Source revision ' + result.revision, { size: 9, gap: 15 });
    writeLine('Linear-elastic response. Code checks and construction approval are outside this report.', { size: 9, gap: 15 });
    writeLine('Backend ' + (result.backend === 'pynite' ? 'PyNiteFEA 3.2.1' : result.backend === 'opensees' ? 'Local 3D solver' : 'Built-in 3D FEA engine'), { size: 9, gap: 18 });
  }

  // Sample FEA Load Case Results
  for (const loadCase of result.cases.slice(0, 6)) {
    newPage();
    sectionBanner(`FEA LOAD CASE: ${loadCase.id}  (Residual: ${display(loadCase.normalizedFreeResidual)})`);
    writeLine('Nodal Displacements (Sample) | UX, UY, UZ (mm) | RX, RY, RZ (rad)', { font: bold, size: 9 });
    const nodeLimit = isWorkbenchResult(result) ? Math.min(loadCase.nodes.length, 24) : loadCase.nodes.length;
    for (let i = 0; i < nodeLimit; i++) {
      const node = loadCase.nodes[i]!;
      writeLine(`${node.id.padEnd(12)} ${node.displacement.map(display).join('  ')}`, { size: 8 });
    }
    writeLine('Local Member End Forces (Sample) | Fx, Fy, Fz (N) | Mx, My, Mz (N-mm)', { font: bold, size: 9 });
    const memberLimit = isWorkbenchResult(result) ? Math.min(loadCase.members.length, 16) : loadCase.members.length;
    for (let i = 0; i < memberLimit; i++) {
      const member = loadCase.members[i]!;
      writeLine(`${member.id} | L=${member.lengthMm.toFixed(0)} mm  Start: ${member.startForces.slice(0, 5).map(display).join(' ')}`, { size: 7.5, gap: 11 });
    }
  }

  return pdf.save();
}

async function runWorkbenchAnalysis(
  building: Building,
  revision: string,
  options: BuildingToFrameOptions & { solverBackend?: SolverBackend },
): Promise<{
  result: WorkbenchResult;
  frame: FrameModel;
  shearWallSegments: readonly FrameShearWallMeta[];
}> {
  const derived = buildingToFrame(building, options);
  const analysis = await analyzeFrame(derived.frame, options.solverBackend ?? 'auto');
  const evaluation = evaluateStructuralDesign(derived, analysis);
  const structuralRating = scoreStructuralDesign(evaluation, building);
  const result: WorkbenchResult = {
    ...analysis,
    ...evaluation,
    revision,
    columnsAnalyzed: evaluation.columns.length,
    beamsAnalyzed: evaluation.beams.length,
    shearWallsAnalyzed: evaluation.shearWalls.length,
    designStatus: 'PRELIMINARY_CODE_CHECKED',
    structuralRating,
  };
  return { result, frame: derived.frame, shearWallSegments: derived.shearWalls };
}

type SendJson = (response: ServerResponse, status: number, payload: unknown) => void;

export function createStructuralAnalysisRoutes() {
  const reports = new Map<string, CachedReportRecord>();

  const setCache = (key: string, record: CachedReportRecord) => {
    reports.delete(key);
    reports.set(key, record);
    const oldest = reports.keys().next().value;
    if (reports.size > 16 && oldest) reports.delete(oldest);
  };

  return async function handleStructuralAnalysisRoute(
    request: IncomingMessage,
    response: ServerResponse,
    url: URL,
    readBody: (request: IncomingMessage) => Promise<string>,
    sendJson: SendJson,
    cors: Record<string, string>,
    repository: ProjectRepository,
    storage?: ObjectStorageAdapter,
  ): Promise<boolean> {
    const match = /^\/api\/projects\/([^/]+)\/structural\/(analyze|optimize|generate-best|open-in-cad|report\.pdf|bbs\.csv|detailing\.dxf|member-diagram)$/.exec(url.pathname);
    if (!match) return false;
    const [, encodedId, action] = match;
    const projectId = decodeURIComponent(encodedId!);
    const postActions = new Set(['analyze', 'optimize', 'generate-best', 'open-in-cad']);
    const expectedMethod = postActions.has(action!) ? 'POST' : 'GET';
    const reply = (status: number, code: string, message: string) =>
      sendJson(response, status, { error: { code, message } });

    if (request.method !== expectedMethod) {
      reply(405, 'METHOD_NOT_ALLOWED', 'Use ' + expectedMethod + ' for this endpoint.');
      return true;
    }

    const session = sessionForRequest(request);
    if (!session) {
      reply(401, 'SESSION_REQUIRED', 'Sign in to use structural analysis.');
      return true;
    }

    let rawBody = '';
    let parsedPayload: (StructuralAnalysisInput & {
      structuralProject?: unknown;
      building?: Building;
    }) | null = {};
    if (request.method === 'POST') {
      rawBody = await readBody(request);
      if (rawBody.trim().length > 0) {
        try {
          parsedPayload = JSON.parse(rawBody);
        } catch {
          reply(400, 'INVALID_JSON', 'Provide a valid JSON request.');
          return true;
        }
      }
    }

    const fallback = await repository.getProjectSnapshot(projectId);
    let building = getProjectBuilding(projectId, false) ?? fallback?.building;
    if ((!building || building.projectId !== projectId) && parsedPayload?.building && Array.isArray(parsedPayload.building.floors)) {
      building =
        parsedPayload.building.projectId === projectId
          ? parsedPayload.building
          : { ...parsedPayload.building, projectId };
      registerProjectBuilding(projectId, building);
    }
    if (!building || building.projectId !== projectId) {
      reply(404, 'PROJECT_NOT_FOUND', 'The architectural project could not be found.');
      return true;
    }

    const revision = canonicalRevisionHash(building);
    const cacheKey = session.token + ':' + projectId;

    const ensureCachedWorkbench = async (): Promise<CachedReportRecord> => {
      let record = reports.get(cacheKey);
      if (!record || record.result.revision !== revision || !isWorkbenchResult(record.result)) {
        const defaultOpts: BuildingToFrameOptions & { solverBackend: SolverBackend } = {
          designCode: 'IS_456_2000',
          seismicZone: 'III',
          concreteGrade: 'M30',
          steelGrade: 'Fe500',
          solverBackend: 'auto',
        };
        const computed = await runWorkbenchAnalysis(building!, revision, defaultOpts);
        record = {
          result: computed.result,
          frame: computed.frame,
          shearWallSegments: computed.shearWallSegments,
          building: building!,
          buildingName: building!.name,
          options: defaultOpts,
          upsizedMembers: {},
        };
        setCache(cacheKey, record);
      }
      return record;
    };

    if (action === 'report.pdf' || action === 'member-diagram' || action === 'bbs.csv' || action === 'detailing.dxf') {
      const existing = reports.get(cacheKey);
      const record = existing && existing.result.revision === revision ? existing : await ensureCachedWorkbench();

      if (action === 'member-diagram') {
        const loadCase = record.result.cases.find(item => item.id === url.searchParams.get('case'));
        const member = url.searchParams.get('member');
        const points = loadCase && member ? memberDiagram(record.frame, loadCase, member) : undefined;
        if (!points) {
          reply(404, 'MEMBER_DIAGRAM_NOT_FOUND', 'Choose a member and load case from the current analysis.');
        } else {
          sendJson(response, 200, { basis: 'ELASTIC_NODAL_LOAD_CASE', plane: 'LOCAL_XZ', points });
        }
        return true;
      }

      if (action === 'bbs.csv') {
        const wbRecord = isWorkbenchResult(record.result) ? record : await ensureCachedWorkbench();
        const csv = formatBbsCsv(wbRecord.result as WorkbenchResult, wbRecord.buildingName);
        const bytes = Buffer.from(csv, 'utf8');
        response.writeHead(200, {
          ...cors,
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="structural-bar-bending-schedule.csv"',
          'Content-Length': bytes.length,
          'Cache-Control': 'no-store',
        });
        response.end(bytes);
        return true;
      }

      if (action === 'detailing.dxf') {
        const wbRecord = isWorkbenchResult(record.result) ? record : await ensureCachedWorkbench();
        const wbRes = wbRecord.result as WorkbenchResult;
        const dxfOut = structuralDetailingToDxf(wbRecord.building, {
          ...wbRes,
          shearWallSegments: wbRecord.shearWallSegments,
          structuralRating: wbRes.structuralRating,
        });
        const bytes = Buffer.from(dxfOut.dxfText, 'utf8');
        response.writeHead(200, {
          ...cors,
          'Content-Type': 'application/dxf; charset=utf-8',
          'Content-Disposition': 'attachment; filename="structural-detailing-bbs.dxf"',
          'Content-Length': bytes.length,
          'Cache-Control': 'no-store',
        });
        response.end(bytes);
        return true;
      }

      const bytes = await renderReport(record.result, record.buildingName);
      response.writeHead(200, {
        ...cors,
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="structural-analysis-report.pdf"',
        'Content-Length': bytes.length,
        'Cache-Control': 'no-store',
      });
      response.end(bytes);
      return true;
    }

    const payload = parsedPayload;
    const requested = payload?.solverBackend ?? 'auto';
    if (requested !== 'auto' && requested !== 'pynite' && requested !== 'opensees' && requested !== 'builtin-fea') {
      reply(400, 'INVALID_SOLVER', 'Choose auto, pynite, builtin-fea or opensees.');
      return true;
    }

    if (action === 'open-in-cad') {
      const wbRecord = await ensureCachedWorkbench();
      const wbRes = wbRecord.result as WorkbenchResult;
      const dxfOut = structuralDetailingToDxf(wbRecord.building, {
        ...wbRes,
        shearWallSegments: wbRecord.shearWallSegments,
        structuralRating: wbRes.structuralRating,
      });
      const cadRevision = canonicalRevisionHash({
        ...wbRecord.building,
        createdAt: '',
        updatedAt: '',
      });
      const cadFloorId = 'STRUCTURAL_DETAILING';
      if (storage) {
        const id = createHash('sha256')
          .update(JSON.stringify([session.user.id, projectId, cadFloorId, cadRevision]))
          .digest('hex');
        const key = 'private-cad/' + id + '.json';
        const filename = (wbRecord.buildingName + '-Structural_Detailing').replace(/[^\w.-]+/g, '_') + '.dxf';
        await storage.putObject({
          key,
          body: JSON.stringify({
            floorId: cadFloorId,
            revision: cadRevision,
            source: 'structural-detailing',
            filename,
            updatedAt: new Date().toISOString(),
            ...dxfOut,
          }),
          contentType: 'application/json',
        });
      }
      sendJson(response, 200, {
        floorId: cadFloorId,
        revision: cadRevision,
        entityCount: dxfOut.entityCount,
        layerCount: dxfOut.layerCount,
        layerNames: dxfOut.layerNames,
      });
      return true;
    }

    if (action === 'generate-best') {
      const existing = reports.get(cacheKey);
      const baseOptions = extractWorkbenchOptions(payload, existing?.options, requested);
      const best = await generateBestStructure(building, baseOptions);
      registerProjectBuilding(projectId, best.updatedBuilding);
      const newRevision = canonicalRevisionHash(best.updatedBuilding);
      const result: WorkbenchResult = {
        ...best.analysis,
        ...best.evaluation,
        revision: newRevision,
        columnsAnalyzed: best.evaluation.columns.length,
        beamsAnalyzed: best.evaluation.beams.length,
        shearWallsAnalyzed: best.evaluation.shearWalls.length,
        designStatus: 'PRELIMINARY_CODE_CHECKED',
        structuralRating: best.afterRating,
        beforeRating: best.beforeRating,
        selectedCandidate: best.selectedCandidate,
        candidatesEvaluated: best.candidatesEvaluated,
        concreteDeltaM3: best.concreteDeltaM3,
        steelDeltaMt: best.steelDeltaMt,
        optimizedCount: best.optimizedCount,
        previousMaxDc: best.beforeEvaluation.maxDcRatio,
        updatedBuilding: best.updatedBuilding,
      };
      setCache(cacheKey, {
        result,
        frame: best.derived.frame,
        shearWallSegments: best.derived.shearWalls,
        building: best.updatedBuilding,
        buildingName: best.updatedBuilding.name,
        options: baseOptions,
        upsizedMembers: {},
      });
      sendJson(response, 200, result);
      return true;
    }

    if (action === 'optimize') {
      const existing = reports.get(cacheKey);
      const baseOptions: BuildingToFrameOptions & { solverBackend?: SolverBackend } = {
        ...extractWorkbenchOptions(payload, existing?.options, requested),
        upsizedMembers: existing && existing.result.revision === revision ? (existing.upsizedMembers ?? {}) : {},
      };
      const opt = await optimizeSectionSizes(building, baseOptions);
      const structuralRating = scoreStructuralDesign(opt.evaluation, building);
      const result: WorkbenchResult = {
        ...opt.analysis,
        ...opt.evaluation,
        revision,
        columnsAnalyzed: opt.evaluation.columns.length,
        beamsAnalyzed: opt.evaluation.beams.length,
        shearWallsAnalyzed: opt.evaluation.shearWalls.length,
        designStatus: 'PRELIMINARY_CODE_CHECKED',
        structuralRating,
        optimizedCount: opt.optimizedCount,
        previousMaxDc: opt.previousMaxDc,
      };
      setCache(cacheKey, {
        result,
        frame: opt.derived.frame,
        shearWallSegments: opt.derived.shearWalls,
        building,
        buildingName: building.name,
        options: baseOptions,
        upsizedMembers: opt.upsizedMembers,
      });
      sendJson(response, 200, result);
      return true;
    }

    // action === 'analyze'
    if (payload?.structuralProject) {
      try {
        const project = parseStructuralProjectForExport(payload.structuralProject);
        const reviewHash = createHash('sha256').update(structuralProjectReviewJson(project)).digest('hex');
        if (
          project.architecturalBuildingId !== building.id ||
          project.sourceArchitecturalRevisionId !== revision ||
          reviewHash !== project.exportReview?.inputSha256
        ) {
          reply(409, 'STALE_REVIEW', 'Use a reviewed structural project tied to the current architectural revision and input hash.');
          return true;
        }

        const frame = reviewedProjectToFrame(project);
        const analysis = await analyzeFrame(frame, requested);
        const result: ReviewedResult = {
          ...analysis,
          revision,
          designStatus: 'NOT_VERIFIED',
          columnsAnalyzed: project.columns.length,
          beamsAnalyzed: project.beams.length,
        };
        setCache(cacheKey, {
          result,
          frame,
          shearWallSegments: [],
          building,
          buildingName: building.name,
        });
        sendJson(response, 200, result);
      } catch (error) {
        reply(422, 'FRAME_ANALYSIS_BLOCKED', error instanceof Error ? error.message : 'The reviewed frame could not be analyzed.');
      }
      return true;
    }

    const workbenchOptions = extractWorkbenchOptions(payload, undefined, requested);
    const computed = await runWorkbenchAnalysis(building, revision, workbenchOptions);
    setCache(cacheKey, {
      result: computed.result,
      frame: computed.frame,
      shearWallSegments: computed.shearWallSegments,
      building,
      buildingName: building.name,
      options: workbenchOptions,
      upsizedMembers: {},
    });
    sendJson(response, 200, computed.result);
    return true;
  };
}
