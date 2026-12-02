import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import type { ProjectRepository } from '../persistence/project-repository.js';
import { sessionForRequest } from './auth-routes.js';
import { getProjectBuilding } from './pascal-scene-routes.js';

type SendJson = (response: ServerResponse, status: number, payload: unknown) => void;

export interface BlenderDetectionResult {
  installed: boolean;
  version: string | null;
}

export interface WalkthroughBakeRouteOptions {
  probeBlender?: () => BlenderDetectionResult;
  spawnDetachedBlender?: (args: string[]) => void;
}

let cachedBlenderProbe: BlenderDetectionResult | null = null;

export function detectBlenderCli(forceRefresh = false): BlenderDetectionResult {
  if (cachedBlenderProbe && !forceRefresh) {
    return cachedBlenderProbe;
  }
  try {
    const res = spawnSync('blender', ['--version'], {
      timeout: 2000,
      encoding: 'utf8',
      windowsHide: true,
    });
    if (res.status === 0 && typeof res.stdout === 'string' && res.stdout.trim()) {
      const firstLine = res.stdout.trim().split(/\r?\n/)[0]?.trim() || 'Blender Installed';
      cachedBlenderProbe = { installed: true, version: firstLine };
      return cachedBlenderProbe;
    }
  } catch {
    // Blender binary not installed on host PATH
  }
  cachedBlenderProbe = { installed: false, version: null };
  return cachedBlenderProbe;
}

function resolveBakeScriptPath(): string {
  const candidates = [
    path.resolve(process.cwd(), 'scripts', 'blender-bake-walkthrough.py'),
    path.resolve(process.cwd(), '..', '..', 'scripts', 'blender-bake-walkthrough.py'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return candidates[0]!;
}

/**
 * Stage W2 Optional Headless Blender Cycles Walkthrough Lightmap Baker:
 * - GET  /api/walkthrough/baker-status
 * - POST /api/projects/:projectId/walkthrough/bake-hq
 */
export function createWalkthroughBakeRoutes(options: WalkthroughBakeRouteOptions = {}) {
  const probe = options.probeBlender ?? (() => detectBlenderCli(false));
  const launcher =
    options.spawnDetachedBlender ??
    ((args: string[]) => {
      const child = spawn('blender', args, {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
      child.unref();
    });

  return async function handleWalkthroughBakeRoute(
    request: IncomingMessage,
    response: ServerResponse,
    url: URL,
    readBody: (req: IncomingMessage) => Promise<string>,
    sendJson: SendJson,
    _corsHeaders: Record<string, string>,
    repository: ProjectRepository,
  ): Promise<boolean> {
    const method = (request.method ?? 'GET').toUpperCase();
    const pathname = url.pathname;

    if (method === 'GET' && pathname === '/api/walkthrough/baker-status') {
      const status = probe();
      sendJson(response, 200, {
        blenderInstalled: status.installed,
        blenderVersion: status.version,
        mode: status.installed ? 'blender-cycles' : 'realtime-gi-studio',
        engine: 'cycles',
        scriptPath: 'scripts/blender-bake-walkthrough.py',
      });
      return true;
    }

    const bakeMatch = /^\/api\/projects\/([^/]+)\/walkthrough\/bake-hq$/.exec(pathname);
    if (method === 'POST' && bakeMatch) {
      const session = sessionForRequest(request);
      if (!session) {
        sendJson(response, 401, {
          error: { code: 'UNAUTHORIZED', message: 'Authentication required to bake walkthrough lighting.' },
        });
        return true;
      }

      const projectId = decodeURIComponent(bakeMatch[1]!);
      let bodyJson: { samples?: number; levelId?: string } = {};
      try {
        const raw = await readBody(request);
        if (raw && raw.trim().length > 0) {
          bodyJson = JSON.parse(raw) as { samples?: number; levelId?: string };
        }
      } catch {
        // Ignore optional malformed body; use defaults
      }

      const building =
        getProjectBuilding(projectId, false) ??
        ((await (repository as any)?.getProjectSnapshot?.(projectId))?.building ?? null);
      if (!building) {
        sendJson(response, 404, {
          error: { code: 'PROJECT_NOT_FOUND', message: `Project "${projectId}" not found.` },
        });
        return true;
      }

      const status = probe();
      if (!status.installed) {
        sendJson(response, 200, {
          status: 'fallback',
          mode: 'realtime-gi-studio',
          projectId,
          ultraGiEnabled: true,
          bakedGlbUrl: null,
          message: 'Blender CLI not installed — activated Ultra Real-Time GI Studio lighting',
        });
        return true;
      }

      const jobId = `bake_${Date.now()}`;
      const samples = Math.max(16, Math.min(256, Number(bodyJson.samples ?? 64)));
      const scriptPath = resolveBakeScriptPath();
      const outputDir = path.resolve(process.cwd(), 'artifacts', 'walkthrough-bakes', projectId);
      const outputGlb = path.join(outputDir, `${jobId}.glb`);

      try {
        launcher([
          '--background',
          '--python',
          scriptPath,
          '--',
          '--project-id',
          projectId,
          '--output',
          outputGlb,
          '--samples',
          String(samples),
        ]);
      } catch {
        sendJson(response, 200, {
          status: 'fallback',
          mode: 'realtime-gi-studio',
          projectId,
          ultraGiEnabled: true,
          bakedGlbUrl: null,
          message: 'Blender CLI launch unavailable — activated Ultra Real-Time GI Studio lighting',
        });
        return true;
      }

      sendJson(response, 200, {
        status: 'queued',
        mode: 'blender-cycles',
        jobId,
        projectId,
        ultraGiEnabled: true,
        bakedGlbUrl: null,
        message: `Queued headless Blender Cycles (${samples} spp) bake while Ultra Real-Time GI runs live.`,
      });
      return true;
    }

    return false;
  };
}
