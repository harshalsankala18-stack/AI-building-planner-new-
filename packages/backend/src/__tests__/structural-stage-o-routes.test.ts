import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { createBuilding, createRoom, Direction, RoomType, ColumnShape } from '@ai-floor-planner/core';
import { createStructuralAnalysisRoutes } from '../api/structural-analysis-routes.js';
import { handleProjectGeneration } from '../api/generation-routes';
import { handleCadDxfRoute } from '../api/cad-dxf-routes.js';
import { registerProjectBuilding } from '../api/pascal-scene-routes.js';
import { createDemoSession } from '../api/auth-routes.js';
import { LocalProjectRepository } from '../persistence/project-repository.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ObjectStorageAdapter } from '../storage/object-storage.js';

function makeBuilding(projectId = 'proj-stage-o-http') {
  const b = createBuilding({
    projectId,
    name: 'HTTP Stage O Tower',
    site: { plotWidth: 20_000, plotDepth: 16_000, roadFacing: Direction.North },
    floors: [0, 1, 2, 3].map(level => ({
      buildingId: projectId,
      level,
      floorHeight: 3000,
      name: level === 0 ? 'Stilt' : level === 3 ? 'Terrace' : `Floor ${level}`,
      floorUse: level === 0 ? 'STILT_PARKING' : level === 3 ? 'ROOF' : 'RESIDENTIAL',
      boundary: { points: [{ x: 0, y: 0 }, { x: 16_000, y: 0 }, { x: 16_000, y: 12_000 }, { x: 0, y: 12_000 }] },
    })),
  });
  return {
    ...b,
    floors: b.floors.map(fl => ({
      ...fl,
      rooms: [
        { ...createRoom({ floorId: fl.id, type: RoomType.Lift, name: 'Lift Core', x: 6000, y: 4000, width: 2100, height: 2100 }), architecturalRole: 'LIFT_SHAFT' as const },
        { ...createRoom({ floorId: fl.id, type: RoomType.Corridor, name: 'Lift Lobby', x: 6000, y: 6100, width: 2400, height: 2000 }), architecturalRole: 'LIFT_LOBBY' as const },
      ],
      columns: [0, 8000, 16000].flatMap((x, ix) =>
        [0, 6000, 12000].map((y, iy) => ({
          id: `c_${fl.level}_${ix}_${iy}`,
          floorId: fl.id,
          position: { x, y },
          width: 300,
          depth: 450,
          shape: ColumnShape.Rectangular,
          isStructural: true,
        })),
      ),
    })),
  };
}

describe('Stage O structural & CAD bridge routes', () => {
  const memoryObjects = new Map<string, Buffer>();
  const storage: ObjectStorageAdapter = {
    async putObject({ key, body }) { memoryObjects.set(key, Buffer.isBuffer(body) ? body : Buffer.from(body)); },
    async getObject(key) { return memoryObjects.get(key) ?? null; },
    async deleteObject(key) { memoryObjects.delete(key); },
    async exists(key) { return memoryObjects.has(key); },
  } as unknown as ObjectStorageAdapter;

  const store = mkdtempSync(join(tmpdir(), 'vanto-stage-o-'));
  const repository = new LocalProjectRepository(store);
  const route = createStructuralAnalysisRoutes();
  let server: Server | undefined;
  let baseUrl = '';
  let token = '';
  const building = makeBuilding();

  beforeAll(async () => {
    await repository.commitProjectRevision(building.projectId, {
      building, expectedBaseRevision: 0, source: 'generation',
    });
    registerProjectBuilding(building.projectId, building);
    token = createDemoSession().token;

    server = createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const readBody = (r: typeof req) =>
        new Promise<string>((resolve) => {
          const chunks: Buffer[] = [];
          r.on('data', c => chunks.push(c));
          r.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
        });
      const send = (r: typeof res, status: number, json: unknown) => {
        const body = JSON.stringify(json);
        r.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
        r.end(body);
      };
      if (await handleCadDxfRoute(req, res, url, readBody, send, repository, storage)) return;
      if (await route(req, res, url, readBody, send, {}, repository, storage)) return;
      send(res, 404, { error: 'Not found' });
    });

    await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
    rmSync(store, { recursive: true, force: true });
  });

  const headers = () => ({ 'Content-Type': 'application/json', Cookie: `argon_session=${token}` });

  it('rejects both write routes before a coordinated opening clash can reach the optimizer',async()=>{
    const projectId='coordinated-write-test';
    const response=await handleProjectGeneration({seed:1,config:{
      projectName:'Stilt revision',projectId,plotWidthMm:48000,plotDepthMm:54000,roadWidthMm:12000,
      roadAccessSides:['north'],setbacksMm:{front:3000,rear:2000,left:2000,right:2000},
      jurisdiction:'generic_maharashtra',buildingShape:'rectangular',lotAllotmentMode:'STATUTORY_SETBACK_100_PERCENT',
      verticalStackType:'STILT_PLUS_N',parkingMode:'STILT_ONLY',flatsPerFloor:4,numTypicalFloors:4,
      structuralLayoutMode:'PROVISIONAL_EXISTING_PROFILE',stiltHeightMm:3150,includeSeparateDining:false,
      areaContractVersion:1,areaMode:'specified_unit_areas',
      units:[850,850,1250,1600].map((targetCarpetSqFt,i)=>({unitIndex:i+1,areaId:'area-'+i,
        bhkType:['2BHK','2BHK','3BHK','4BHK'][i],hasUtilityBalcony:true,targetCarpetSqFt})),
    }},{gemini:null});
    expect(response.status).toBe(200);
    const draft=(response.json as {building:ReturnType<typeof createBuilding>}).building;
    for(const action of ['generate-best','optimize-floors']){
      const r=await fetch(baseUrl+'/api/projects/'+projectId+'/structural/'+action,{
        method:'POST',headers:headers(),body:JSON.stringify({building:{...draft,projectId},targetFloorCount:5}),
      });
      expect(r.status).toBe(422);
      expect(await r.json()).toMatchObject({error:{code:'STILT_COORDINATION_FAILED'},
        issues:expect.arrayContaining([expect.stringContaining('intersects the head')])});
    }
    expect(await repository.getProjectSnapshot(projectId)).toBeFalsy();
  },45000);

  it('keeps disconnected support paths diagnostic without automatic resizing',async()=>{
    const draft=makeBuilding('support-path-http');
    const floors=draft.floors.map(f=>({...f,beams:[{
      id:'only-span-'+f.level,floorId:f.id,startPoint:f.columns[0]!.position,
      endPoint:f.columns[1]!.position,type:'PRIMARY',widthMm:230,depthMm:500,spanMm:6000,
    }]}));
    const response=await fetch(baseUrl+'/api/projects/'+draft.projectId+'/structural/analyze',{
      method:'POST',headers:headers(),body:JSON.stringify({building:{...draft,floors},solverBackend:'builtin-fea'}),
    });
    expect(response.status).toBe(200);
    const result=await response.json();
    expect(result).toMatchObject({
      overallStatus:'FAIL',
      connectivityAudit:{connected:false,status:'FAIL',supportPaths:{checkedColumns:expect.any(Number)}},
      optimizerAudit:{triggered:false,converged:false,optimizerPasses:0,actionsApplied:['blocked_unresolved_support_path']},
    });
    expect(result.connectivityAudit.isolatedColumns.length).toBeGreaterThan(0);
    for (const action of ['generate-best', 'optimize-floors']) {
      const attempt = await fetch(baseUrl + '/api/projects/' + draft.projectId + '/structural/' + action, {
        method: 'POST', headers: headers(),
        body: JSON.stringify({ building: { ...draft, floors }, solverBackend: 'builtin-fea', targetFloorCount: 5 }),
      });
      expect(attempt.status).toBe(422);
      expect(await attempt.json()).toMatchObject({
        error: { code: 'UNRESOLVED_SUPPORT_PATH' },
        connectivityAudit: { connected: false },
      });
      expect(await repository.getProjectSnapshot(draft.projectId, undefined, true)).toBeFalsy();
    }
  },45000);

  it('handles full density inputs, generate-best, bbs.csv, detailing.dxf, open-in-cad and report.pdf', async () => {
    const analyzeRes = await fetch(`${baseUrl}/api/projects/${building.projectId}/structural/analyze`, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({
        concreteGrade: 'M40',
        concreteDensityKnM3: 24.0,
        steelDensityKgM3: 8000,
        masonryDensityKnM3: 10.0,
        shearWallThicknessMm: 260,
        sbcKnM2: 180,
        seismicZone: 'IV',
        solverBackend: 'builtin-fea',
      }),
    });
    expect(analyzeRes.status).toBe(200);
    const analyzeJson = (await analyzeRes.json()) as any;
    expect(analyzeJson.concreteDensityKnM3).toBe(24);
    expect(analyzeJson.steelDensityKgM3).toBe(8000);
    expect(analyzeJson.shearWallsAnalyzed).toBeGreaterThan(0);
    expect(analyzeJson.structuralRating.totalScore).toBeGreaterThan(0);

    const bestRes = await fetch(`${baseUrl}/api/projects/${building.projectId}/structural/generate-best`, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({ expectedBaseRevision: building.version, seismicZone: 'V', concreteGrade: 'M25', solverBackend: 'builtin-fea' }),
    });
    expect(bestRes.status).toBe(200);
    const bestJson = (await bestRes.json()) as any;
    expect(bestJson.maxDcRatio, JSON.stringify({
      cols: bestJson.columns?.filter((c: any) => c.dcRatio > 0.92).map((c: any) => [c.id, c.dcRatio, c.widthMm, c.depthMm]),
      beams: bestJson.beams?.filter((b: any) => b.dcRatio > 0.92).map((b: any) => [b.id, b.dcRatio, b.widthMm, b.depthMm]),
      slabs: bestJson.slabs?.filter((s: any) => s.dcRatio > 0.92).map((s: any) => [s.id, s.dcRatio, s.thicknessMm, s.deflectionRatioLd, s.allowableLd]),
      walls: bestJson.shearWalls?.filter((w: any) => w.dcRatio > 0.92).map((w: any) => [w.id, w.dcRatio, w.thicknessMm]),
    })).toBeLessThanOrEqual(0.92);
    expect(bestJson.updatedBuilding.version).toBeGreaterThan(building.version);

    const csvRes = await fetch(`${baseUrl}/api/projects/${building.projectId}/structural/bbs.csv`, { headers: headers() });
    expect(csvRes.status).toBe(200);
    const csvText = await csvRes.text();
    expect(csvText).toContain('BarMark,MemberType');

    const dxfRes = await fetch(`${baseUrl}/api/projects/${building.projectId}/structural/detailing.dxf`, { headers: headers() });
    expect(dxfRes.status).toBe(200);
    const dxfText = await dxfRes.text();
    expect(dxfText).toContain('S-REBAR-MAIN');
    expect(dxfText).toContain('EOF');

    const cadBridgeRes = await fetch(`${baseUrl}/api/projects/${building.projectId}/structural/open-in-cad`, {
      method: 'POST',
      headers: headers(),
      body: '{}',
    });
    expect(cadBridgeRes.status).toBe(200);
    const bridgeJson = (await cadBridgeRes.json()) as any;
    expect(bridgeJson.floorId).toBe('STRUCTURAL_DETAILING');
    expect(bridgeJson.entityCount).toBeGreaterThan(40);

    const cadGetRes = await fetch(`${baseUrl}/api/projects/${building.projectId}/cad-dxf/STRUCTURAL_DETAILING`, { headers: headers() });
    expect(cadGetRes.status).toBe(200);
    const cadDoc = (await cadGetRes.json()) as any;
    expect(cadDoc.source).toBe('structural-detailing');
    expect(cadDoc.dxfText).toContain('S-SHEAR-WALL');

    const pdfRes = await fetch(`${baseUrl}/api/projects/${building.projectId}/structural/report.pdf`, { headers: headers() });
    expect(pdfRes.status).toBe(200);
    expect((await pdfRes.arrayBuffer()).byteLength).toBeGreaterThan(10000);

    // Stage P: Consulting-Grade DBR PDF via POST + optional 3D snapshot
    const tinyPngB64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mP8z8BQzwAEjDAGACfGAwHz3iT7AAAAAElFTkSuQmCC';
    const dbrPostRes = await fetch(`${baseUrl}/api/projects/${building.projectId}/structural/report.pdf`, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({ snapshotPngBase64: `data:image/png;base64,${tinyPngB64}` }),
    });
    expect(dbrPostRes.status).toBe(200);
    const dbrBuf = Buffer.from(await dbrPostRes.arrayBuffer());
    expect(dbrBuf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(dbrBuf.length).toBeGreaterThan(35_000);
    expect(dbrBuf.toString('latin1')).not.toMatch(/[\u4e00-\u9fff]|StructureClaw|PKPM|YJK/);

    // Stage P: What-If Column Failure simulation route (non-destructive)
    const targetColId = analyzeJson.columns[0].id as string;
    const simRes = await fetch(`${baseUrl}/api/projects/${building.projectId}/structural/simulate-column-failure`, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({ removedColumnId: targetColId }),
    });
    expect(simRes.status).toBe(200);
    const simJson = (await simRes.json()) as any;
    expect(simJson.removedColumnId).toBe(targetColId);
    expect(simJson.redistributedAxialKn).toBeGreaterThan(0);
    expect(['STABLE', 'LOCAL_OVERLOAD', 'PROGRESSIVE_COLLAPSE']).toContain(simJson.collapseRisk);

    // Stage P: optimizationDelta returned on generate-best
    expect(bestJson.optimizationDelta).toBeDefined();
    expect(bestJson.optimizationDelta.maxDcAfter).toBeLessThanOrEqual(0.92);
  }, 10_000);
});
