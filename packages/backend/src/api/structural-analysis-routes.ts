import { createHash } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  parseStructuralProjectForExport,
  structuralProjectReviewJson,
  type Building,
} from '@ai-floor-planner/core';
import {
  analyzeFrame,
  buildingToFrame,
  evaluateStructuralDesign,
  memberDiagram,
  optimizeSectionSizes,
  reviewedProjectToFrame,
  type BuildingToFrameOptions,
  type FrameModel,
  type SolverBackend,
  type StructuralEvaluationResult,
} from '@ai-floor-planner/structural-engine';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { resolveOrRestoreSession } from './auth-routes.js';
import { getProjectBuilding, registerProjectBuilding } from './pascal-scene-routes.js';
import type { ProjectRepository } from '../persistence/project-repository.js';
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
    designStatus: 'PRELIMINARY_CODE_CHECKED';
    optimizedCount?: number;
    previousMaxDc?: number;
  };

type AnyAnalysisResult = ReviewedResult | WorkbenchResult;

interface CachedReportRecord {
  result: AnyAnalysisResult;
  frame: FrameModel;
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
  if (code === 'ACI_318') return 'ACI 318-19 (Strength Design)';
  if (code === 'EUROCODE_2') return 'Eurocode 2 (EN 1992-1-1)';
  return 'IS 456:2000 + IS 1893:2016';
}

async function renderReport(result: AnyAnalysisResult, buildingName: string): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle('ARGON4 Structural Engineering Report');
  pdf.setSubject('3D Finite Element Frame Analysis & RCC Design Summary');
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
    // Page 1: Cover, Design Basis & Material BOQ
    writeLine('ARGON4 | STRUCTURAL ANALYSIS & RCC DESIGN REPORT', {
      size: 15,
      font: bold,
      color: rgb(0.36, 0.21, 0.08),
      gap: 22,
    });
    writeLine(`Project / Building: ${buildingName}`, { size: 11, font: bold, gap: 16 });
    writeLine(`Canonical Revision: ${result.revision}`, { size: 9, gap: 14 });
    writeLine(`Notice: ${REVIEW} - Preliminary automated design output for engineer verification.`, {
      size: 9,
      font: bold,
      color: rgb(0.65, 0.25, 0.08),
      gap: 20,
    });

    sectionBanner('1. DESIGN BASIS & GLOBAL SUMMARY');
    writeLine(`Design Standard        : ${designCodeTitle(result.designCode)}`);
    writeLine(`Seismic Zone (IS 1893) : Zone ${result.seismicZone}   |   Ah = ${result.seismicCoeffAh.toFixed(4)}`);
    writeLine(`Concrete / Rebar Grade : ${result.concreteGrade} / ${result.steelGrade}`);
    writeLine(`Analysis Solver        : ${result.backend === 'opensees' ? 'Local 3D OpenSees Solver' : 'ARGON4 Built-in 3D Matrix Stiffness FEA'}`);
    writeLine(`Members Analyzed       : ${result.columnsAnalyzed} Columns, ${result.beamsAnalyzed} Beams, ${result.footings.length} Footings`);
    writeLine(`Seismic Weight (W)     : ${result.seismicWeightKn.toFixed(1)} kN   |   Design Base Shear (Vb) : ${result.baseShearKn.toFixed(2)} kN`);
    writeLine(`Max Story Drift Ratio  : ${result.maxDriftRatio.toFixed(5)} (Limit: 0.00400)`);
    writeLine(`Max Member D/C Ratio   : ${result.maxDcRatio.toFixed(3)}   |   Overall Status: ${result.overallStatus}`, {
      font: bold,
      gap: 18,
    });

    sectionBanner('2. MATERIAL BILL OF QUANTITIES (BOQ)');
    writeLine('Element Group       Concrete (m3)     Reinforcement Steel (kg)', { font: bold });
    writeLine(`Columns             ${result.boq.columnsConcreteM3.toFixed(2).padStart(10)}        ${result.boq.columnsSteelKg.toFixed(0).padStart(12)}`);
    writeLine(`Beams               ${result.boq.beamsConcreteM3.toFixed(2).padStart(10)}        ${result.boq.beamsSteelKg.toFixed(0).padStart(12)}`);
    writeLine(`Slabs               ${result.boq.slabsConcreteM3.toFixed(2).padStart(10)}        ${result.boq.slabsSteelKg.toFixed(0).padStart(12)}`);
    writeLine(`Footings            ${result.boq.footingsConcreteM3.toFixed(2).padStart(10)}        ${result.boq.footingsSteelKg.toFixed(0).padStart(12)}`);
    writeLine(`TOTAL               ${result.concreteM3.toFixed(2).padStart(10)} m3     ${result.steelMt.toFixed(2).padStart(12)} MT`, {
      font: bold,
      gap: 18,
    });

    // Page 2: Seismic Base Shear & Story Drift Table
    newPage();
    sectionBanner('3. IS 1893 SEISMIC LATERAL FORCES & STORY DRIFT PROFILE');
    writeLine(`Design Base Shear Vb = ${result.baseShearKn.toFixed(2)} kN   |   Permissible Drift Ratio = 0.0040`, { gap: 16 });
    writeLine('Story                  Elev(m)  Weight(kN)   Qi(kN)   Disp(mm)  DriftRatio   Status', { font: bold });
    for (const st of result.stories) {
      const line = `${st.storyName.slice(0, 20).padEnd(21)} ${st.elevationM.toFixed(2).padStart(6)}  ${st.seismicWeightKn.toFixed(1).padStart(9)}  ${st.lateralForceKn.toFixed(1).padStart(7)}  ${st.displacementMm.toFixed(2).padStart(8)}  ${st.driftRatio.toFixed(5).padStart(10)}   ${st.status}`;
      writeLine(line, { size: 8.5 });
    }

    // Page 3: Column Design Schedule
    newPage();
    sectionBanner('4. RCC COLUMN DESIGN SCHEDULE (BIAXIAL P-M INTERACTION)');
    writeLine('Tag     Floor            Size(mm)   Pu(kN)  Mux(kNm)  Muy(kNm)   D/C    Long. Rebar    Ties            Status', {
      font: bold,
      size: 8,
    });
    for (const col of result.columns) {
      const sizeStr = `${col.widthMm}x${col.depthMm}`;
      const line = `${col.id.slice(0, 7).padEnd(7)} ${col.floorName.slice(0, 15).padEnd(16)} ${sizeStr.padEnd(9)} ${col.puKn.toFixed(1).padStart(7)}  ${col.muxKnM.toFixed(1).padStart(7)}   ${col.muyKnM.toFixed(1).padStart(7)}   ${col.dcRatio.toFixed(3).padStart(5)}  ${col.bars.padEnd(14)} ${col.ties.padEnd(15)} ${col.status}`;
      writeLine(line, { size: 8 });
    }

    // Page 4: Beam Design Schedule
    newPage();
    sectionBanner('5. RCC BEAM DESIGN SCHEDULE (FLEXURE, SHEAR & DEFLECTION)');
    writeLine('Tag     Floor            Span(m) Size(mm)   Vu(kN)  Mu(kNm)   D/C    Top/Bot Rebar       Stirrups          Status', {
      font: bold,
      size: 8,
    });
    for (const bm of result.beams) {
      const sizeStr = `${bm.widthMm}x${bm.depthMm}`;
      const line = `${bm.id.slice(0, 7).padEnd(7)} ${bm.floorName.slice(0, 15).padEnd(16)} ${bm.spanM.toFixed(2).padStart(5)}   ${sizeStr.padEnd(9)} ${bm.vuKn.toFixed(1).padStart(6)}  ${bm.muKnM.toFixed(1).padStart(7)}   ${bm.dcRatio.toFixed(3).padStart(5)}  ${bm.topBottomBars.padEnd(19)} ${bm.stirrups.padEnd(17)} ${bm.status}`;
      writeLine(line, { size: 8 });
    }

    // Page 5: Footing Sizing Schedule
    newPage();
    sectionBanner('6. FOUNDATION / FOOTING SIZING SCHEDULE');
    writeLine('ID    Column  Type       L x B (m)     Depth(mm)  Service(kN)  Bearing(kPa)  Rebar Mesh', {
      font: bold,
      size: 8.5,
    });
    for (const ftg of result.footings) {
      const dims = `${ftg.lengthM.toFixed(1)} x ${ftg.widthM.toFixed(1)}`;
      const line = `${ftg.footingId.padEnd(5)} ${ftg.columnTag.padEnd(7)} ${ftg.footingType.padEnd(10)} ${dims.padEnd(13)} ${String(ftg.depthMm).padStart(6)}     ${ftg.serviceLoadKn.toFixed(1).padStart(9)}    ${ftg.bearingPressureKpa.toFixed(1).padStart(9)}     ${ftg.rebar}`;
      writeLine(line, { size: 8.5 });
    }
  } else {
    writeLine('ARGON4 | Structural Frame Analysis', { size: 13, font: bold, color: rgb(0.44, 0.25, 0.1), gap: 22 });
    writeLine(REVIEW, { size: 9, gap: 15 });
    writeLine('Source revision ' + result.revision, { size: 9, gap: 15 });
    writeLine('Linear-elastic response. Code checks and construction approval are outside this report.', { size: 9, gap: 15 });
    writeLine('Backend ' + (result.backend === 'opensees' ? 'Local 3D solver' : 'Built-in 3D FEA engine'), { size: 9, gap: 18 });
  }

  // Page 6+: FEA Nodal Displacements & Member End Forces
  for (const loadCase of result.cases) {
    newPage();
    sectionBanner(`FEA LOAD CASE: ${loadCase.id}  (Residual: ${display(loadCase.normalizedFreeResidual)})`);
    writeLine('Nodal Displacements (Sample) | UX, UY, UZ (mm) | RX, RY, RZ (rad)', { font: bold, size: 9 });
    const nodeLimit = isWorkbenchResult(result) ? Math.min(loadCase.nodes.length, 30) : loadCase.nodes.length;
    for (let i = 0; i < nodeLimit; i++) {
      const node = loadCase.nodes[i]!;
      writeLine(`${node.id.padEnd(12)} ${node.displacement.map(display).join('  ')}`, { size: 8 });
    }
    if (loadCase.nodes.length > nodeLimit) {
      writeLine(`... (${loadCase.nodes.length - nodeLimit} additional nodes omitted for summary brevity)`, { size: 8, gap: 14 });
    }

    writeLine('Local Member End Forces (Sample) | Fx, Fy, Fz (N) | Mx, My, Mz (N-mm)', { font: bold, size: 9 });
    const memberLimit = isWorkbenchResult(result) ? Math.min(loadCase.members.length, 24) : loadCase.members.length;
    for (let i = 0; i < memberLimit; i++) {
      const member = loadCase.members[i]!;
      writeLine(`${member.id} | L=${member.lengthMm.toFixed(0)} mm`, { size: 8, font: bold, gap: 11 });
      writeLine(`  Start: ${member.startForces.map(display).join('  ')}`, { size: 7.5, gap: 10 });
      writeLine(`  End  : ${member.endForces.map(display).join('  ')}`, { size: 7.5, gap: 12 });
    }
    if (loadCase.members.length > memberLimit) {
      writeLine(`... (${loadCase.members.length - memberLimit} additional members omitted for summary brevity)`, { size: 8 });
    }
  }

  return pdf.save();
}

async function runWorkbenchAnalysis(
  building: Building,
  revision: string,
  options: BuildingToFrameOptions & { solverBackend?: SolverBackend },
): Promise<{ result: WorkbenchResult; frame: FrameModel }> {
  const derived = buildingToFrame(building, options);
  const analysis = await analyzeFrame(derived.frame, options.solverBackend ?? 'auto');
  const evaluation = evaluateStructuralDesign(derived, analysis);
  const result: WorkbenchResult = {
    ...analysis,
    ...evaluation,
    revision,
    columnsAnalyzed: evaluation.columns.length,
    beamsAnalyzed: evaluation.beams.length,
    designStatus: 'PRELIMINARY_CODE_CHECKED',
  };
  return { result, frame: derived.frame };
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
  ): Promise<boolean> {
    const match = /^\/api\/projects\/([^/]+)\/structural\/(analyze|optimize|report\.pdf|member-diagram)$/.exec(url.pathname);
    if (!match) return false;
    const [, encodedId, action] = match;
    const projectId = decodeURIComponent(encodedId!);
    const expectedMethod = action === 'analyze' || action === 'optimize' ? 'POST' : 'GET';
    const reply = (status: number, code: string, message: string) =>
      sendJson(response, status, { error: { code, message } });

    if (request.method !== expectedMethod) {
      reply(405, 'METHOD_NOT_ALLOWED', 'Use ' + expectedMethod + ' for this endpoint.');
      return true;
    }

    const bearerToken = request.headers.authorization?.match(/^Bearer (.+)$/)?.[1]?.trim();
    const cookieToken = request.headers.cookie
      ?.split(';')
      .map(part => part.trim())
      .find(part => part.startsWith('argon_session='))
      ?.slice('argon_session='.length);
    const token = bearerToken || (cookieToken ? decodeURIComponent(cookieToken) : undefined);
    const session = token ? resolveOrRestoreSession(token) : undefined;
    if (!token || !session) {
      reply(401, 'SESSION_REQUIRED', 'Sign in to use structural analysis.');
      return true;
    }

    let rawBody = '';
    let parsedPayload: {
      structuralProject?: unknown;
      solverBackend?: unknown;
      designCode?: string;
      seismicZone?: string;
      concreteGrade?: string;
      steelGrade?: string;
      building?: Building;
    } | null = {};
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
    const cacheKey = token + ':' + projectId;

    if (action === 'report.pdf' || action === 'member-diagram') {
      let record = reports.get(cacheKey);
      if (!record || record.result.revision !== revision) {
        const computed = await runWorkbenchAnalysis(building, revision, {
          designCode: 'IS_456_1893',
          seismicZone: 'III',
          concreteGrade: 'M30',
          steelGrade: 'Fe500',
          solverBackend: 'auto',
        });
        record = {
          result: computed.result,
          frame: computed.frame,
          buildingName: building.name,
          options: { designCode: 'IS_456_1893', seismicZone: 'III', concreteGrade: 'M30', steelGrade: 'Fe500', solverBackend: 'auto' },
          upsizedMembers: {},
        };
        setCache(cacheKey, record);
      }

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

      const bytes = await renderReport(record.result, record.buildingName);
      response.writeHead(200, {
        ...cors,
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="argon4-structural-analysis.pdf"',
        'Content-Length': bytes.length,
        'Cache-Control': 'no-store',
      });
      response.end(bytes);
      return true;
    }

    const payload = parsedPayload;

    const requested = payload?.solverBackend ?? 'auto';
    if (requested !== 'auto' && requested !== 'opensees' && requested !== 'builtin-fea') {
      reply(400, 'INVALID_SOLVER', 'Choose auto, builtin-fea or opensees.');
      return true;
    }

    if (action === 'optimize') {
      const existing = reports.get(cacheKey);
      const baseOptions: BuildingToFrameOptions & { solverBackend?: SolverBackend } = {
        designCode: payload?.designCode ?? existing?.options?.designCode ?? 'IS_456_1893',
        seismicZone: payload?.seismicZone ?? existing?.options?.seismicZone ?? 'III',
        concreteGrade: payload?.concreteGrade ?? existing?.options?.concreteGrade ?? 'M30',
        steelGrade: payload?.steelGrade ?? existing?.options?.steelGrade ?? 'Fe500',
        solverBackend: requested,
        upsizedMembers: existing && existing.result.revision === revision ? (existing.upsizedMembers ?? {}) : {},
      };
      const opt = await optimizeSectionSizes(building, baseOptions);
      const result: WorkbenchResult = {
        ...opt.analysis,
        ...opt.evaluation,
        revision,
        columnsAnalyzed: opt.evaluation.columns.length,
        beamsAnalyzed: opt.evaluation.beams.length,
        designStatus: 'PRELIMINARY_CODE_CHECKED',
        optimizedCount: opt.optimizedCount,
        previousMaxDc: opt.previousMaxDc,
      };
      setCache(cacheKey, {
        result,
        frame: opt.derived.frame,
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
        setCache(cacheKey, { result, frame, buildingName: building.name });
        sendJson(response, 200, result);
      } catch (error) {
        reply(422, 'FRAME_ANALYSIS_BLOCKED', error instanceof Error ? error.message : 'The reviewed frame could not be analyzed.');
      }
      return true;
    }

    // Mode B: Interactive Architectural Workbench mode (auto-derive from Building)
    const workbenchOptions: BuildingToFrameOptions & { solverBackend: SolverBackend } = {
      designCode: payload?.designCode ?? 'IS_456_1893',
      seismicZone: payload?.seismicZone ?? 'III',
      concreteGrade: payload?.concreteGrade ?? 'M30',
      steelGrade: payload?.steelGrade ?? 'Fe500',
      solverBackend: requested,
    };
    const computed = await runWorkbenchAnalysis(building, revision, workbenchOptions);
    setCache(cacheKey, {
      result: computed.result,
      frame: computed.frame,
      buildingName: building.name,
      options: workbenchOptions,
      upsizedMembers: {},
    });
    sendJson(response, 200, computed.result);
    return true;
  };
}
