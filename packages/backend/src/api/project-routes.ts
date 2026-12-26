import { IncomingMessage, ServerResponse } from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import type { Building } from '@ai-floor-planner/core';
import { createMockCanonicalBuilding } from '../__fixtures__/canonical-building.js';
import type { ProjectRepository } from '../persistence/project-repository.js';
import type {
  EngineeringGateAssessment,
  EngineeringGateOverallStatus,
} from '@ai-floor-planner/geometry-engine';
import {
  countBuildingDwellingUnits,
  extractGenerationProvenance,
  extractTruthfulProjectStatus,
  normalizePlotDimensionM,
  summarizeCommonServiceFloors,
  type ComplianceStatus,
  type DomainAssessments,
  type GenerationProvenanceSummary,
} from '../services/project-status.js';

export interface ProjectSummary {
  readonly isDemoPlaceholder?: boolean;
  readonly id: string;
  readonly name: string;
  readonly updatedAt: string;
  readonly plotWidth: number;
  readonly plotDepth: number;
  readonly plotWidthM?: number;
  readonly plotDepthM?: number;
  readonly floorCount: number;
  readonly commonServiceFloorCount?: number;
  readonly roomCount: number;
  readonly flatCount: number;
  readonly complianceScore: number | null;
  readonly complianceStatus: ComplianceStatus;
  readonly architecturalQualityScore?: number | null;
  readonly regulatoryStatus?: DomainAssessments['regulatoryCompliance']['status'];
  readonly deliveryEligibility?: DomainAssessments['deliveryEligibility']['status'];
  readonly assessments?: DomainAssessments;
  readonly category: string;
  readonly status: string;
  readonly engineeringStatus: EngineeringGateOverallStatus;
  readonly verticalContinuityStatus?: EngineeringGateOverallStatus;
  readonly engineeringGate?: EngineeringGateAssessment;
  readonly generationProvenance?: GenerationProvenanceSummary;
  readonly revision?: number;
  readonly canonicalHash?: string;
}

const CANONICAL_BUILDINGS_DIR = path.resolve('output/canonical-buildings');
// Keep only card metadata, never full buildings. File signatures invalidate
// edits made by generation, CAD sync or another server process.
const projectSummaries = new Map<string, { signature: string; summary: ProjectSummary }>();

function ensureDir(p: string): void {
  if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true });
}

export async function handleProjectListRoute(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  _readBody: (req: IncomingMessage) => Promise<string>,
  sendJson: (res: ServerResponse, status: number, json: unknown) => void,
  _corsHeaders: Record<string, string>,
  deps?: { repository?: ProjectRepository }
): Promise<boolean> {
  const method = request.method ?? 'GET';
  const pathname = url.pathname;

  // 1. GET /api/projects or /api/v1/projects
  if (pathname === '/api/projects' || pathname === '/api/v1/projects') {
    if (method !== 'GET') {
      sendJson(response, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'Use GET for project list.' } });
      return true;
    }

    const projectsMap = new Map<string, ProjectSummary>();

    // Add Default Demo Project with truthful compliance state
    const demo = createMockCanonicalBuilding();
    const demoTruth = extractTruthfulProjectStatus(demo);
    projectsMap.set('proj-demo-canonical', {
      isDemoPlaceholder: true,
      id: 'proj-demo-canonical',
      name: 'Demo Architectural Project (30x50 2BHK)',
      updatedAt: demo.updatedAt || new Date().toISOString(),
      plotWidth: demo.site?.plotWidth || 9144,
      plotDepth: demo.site?.plotDepth || 15240,
      plotWidthM: normalizePlotDimensionM(demo.site?.plotWidth || 9144),
      plotDepthM: normalizePlotDimensionM(demo.site?.plotDepth || 15240),
      floorCount: demo.floors.length || 2,
      commonServiceFloorCount: summarizeCommonServiceFloors(demo),
      roomCount: demo.floors.reduce((acc, f) => acc + (f.rooms?.length || 0), 0) || 5,
      flatCount: countBuildingDwellingUnits(demo),
      complianceScore: demoTruth.complianceScore,
      complianceStatus: demoTruth.complianceStatus,
      architecturalQualityScore: demoTruth.assessments.architecturalQuality.score,
      regulatoryStatus: demoTruth.assessments.regulatoryCompliance.status,
      deliveryEligibility: demoTruth.assessments.deliveryEligibility.status,
      assessments: demoTruth.assessments,
      category: 'residential',
      status: demoTruth.status,
      engineeringStatus: demoTruth.engineeringStatus,
      verticalContinuityStatus: demoTruth.verticalContinuityStatus,
      engineeringGate: demoTruth.engineeringGate,
      generationProvenance: extractGenerationProvenance(demo),
      revision: demo.version ?? 1,
    });

    if (deps?.repository) {
      try {
        const storedProjects = await deps.repository.listProjects();
        for (const summary of storedProjects) {
          projectsMap.set(summary.id, summary);
        }
      } catch {
        // fallback handled cleanly
      }
    } else {
      // Read from disk canonical buildings directory with metadata signature cache
      ensureDir(CANONICAL_BUILDINGS_DIR);
      try {
        const files = await fs.promises.readdir(CANONICAL_BUILDINGS_DIR);
        const existing = new Set(files);
        for (const cached of projectSummaries.keys()) if (!existing.has(cached)) projectSummaries.delete(cached);
        for (const file of files) {
          const fullEntryPath = path.join(CANONICAL_BUILDINGS_DIR, file);
          if (file.endsWith('.json')) {
            try {
              const stat = await fs.promises.stat(fullEntryPath);
              const signature = `${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}`;
              const cached = projectSummaries.get(file);
              if (cached?.signature === signature) {
                if (!projectsMap.has(cached.summary.id) || cached.summary.id === 'proj-demo-canonical') {
                  projectsMap.set(cached.summary.id, cached.summary);
                }
                continue;
              }
              projectSummaries.delete(file);
              const raw = await fs.promises.readFile(fullEntryPath, 'utf8');
              const parsed = JSON.parse(raw);
              const b: Building = parsed.building || parsed;
              if (b && b.projectId && Array.isArray(b.floors)) {
                const pid = b.projectId;
                const truth = extractTruthfulProjectStatus(b);
                const summary: ProjectSummary = {
                  id: pid,
                  name: b.name || `Project ${pid}`,
                  updatedAt: b.updatedAt || b.createdAt || new Date().toISOString(),
                  plotWidth: b.site?.plotWidth || 30000,
                  plotDepth: b.site?.plotDepth || 50000,
                  plotWidthM: normalizePlotDimensionM(b.site?.plotWidth || 30000),
                  plotDepthM: normalizePlotDimensionM(b.site?.plotDepth || 50000),
                  floorCount: b.floors.length,
                  commonServiceFloorCount: summarizeCommonServiceFloors(b),
                  roomCount: b.floors.reduce((acc, f) => acc + (f.rooms?.length || 0), 0),
                  flatCount: countBuildingDwellingUnits(b),
                  complianceScore: truth.complianceScore,
                  complianceStatus: truth.complianceStatus,
                  architecturalQualityScore: truth.assessments.architecturalQuality.score,
                  regulatoryStatus: truth.assessments.regulatoryCompliance.status,
                  deliveryEligibility: truth.assessments.deliveryEligibility.status,
                  assessments: truth.assessments,
                  category: 'residential',
                  status: truth.status,
                  engineeringStatus: truth.engineeringStatus,
                  verticalContinuityStatus: truth.verticalContinuityStatus,
                  engineeringGate: truth.engineeringGate,
                  generationProvenance: extractGenerationProvenance(b),
                  revision: b.version ?? 1,
                };
                projectSummaries.set(file, { signature, summary });
                projectsMap.set(pid, summary);
              }
            } catch {
              // ignore individual bad files
            }
          } else {
            // Directory-based versioned project store
            const headPath = path.join(fullEntryPath, 'head.json');
            try {
              if (!fs.existsSync(headPath)) continue;
              const head = JSON.parse(await fs.promises.readFile(headPath, 'utf8')) as {
                headVersion?: number;
                canonicalHash?: string;
                status?: string;
              };
              if (typeof head.headVersion !== 'number') continue;
              const revPath = path.join(fullEntryPath, 'revisions', `v${head.headVersion}.json`);
              if (!fs.existsSync(revPath)) continue;
              const rev = JSON.parse(await fs.promises.readFile(revPath, 'utf8')) as { building?: Building };
              const b = rev?.building;
              if (b && Array.isArray(b.floors)) {
                const pid = b.projectId || file;
                const truth = extractTruthfulProjectStatus(b, head.status);
                projectsMap.set(pid, {
                  id: pid,
                  name: b.name || `Project ${pid}`,
                  updatedAt: b.updatedAt || b.createdAt || new Date().toISOString(),
                  plotWidth: b.site?.plotWidth || 0,
                  plotDepth: b.site?.plotDepth || 0,
                  plotWidthM: normalizePlotDimensionM(b.site?.plotWidth || 0),
                  plotDepthM: normalizePlotDimensionM(b.site?.plotDepth || 0),
                  floorCount: b.floors.length,
                  commonServiceFloorCount: summarizeCommonServiceFloors(b),
                  roomCount: b.floors.reduce((acc, f) => acc + (f.rooms?.length || 0), 0),
                  flatCount: countBuildingDwellingUnits(b),
                  complianceScore: truth.complianceScore,
                  complianceStatus: truth.complianceStatus,
                  architecturalQualityScore: truth.assessments.architecturalQuality.score,
                  regulatoryStatus: truth.assessments.regulatoryCompliance.status,
                  deliveryEligibility: truth.assessments.deliveryEligibility.status,
                  assessments: truth.assessments,
                  category: ((b.metadata as any)?.category as string) || 'residential',
                  status: truth.status,
                  engineeringStatus: truth.engineeringStatus,
                  verticalContinuityStatus: truth.verticalContinuityStatus,
                  engineeringGate: truth.engineeringGate,
                  generationProvenance: extractGenerationProvenance(b),
                  revision: head.headVersion,
                  canonicalHash: head.canonicalHash,
                });
              }
            } catch {
              // ignore individual bad directories
            }
          }
        }
      } catch {
        // directory read failure
      }
    }

    const projects = Array.from(projectsMap.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

    sendJson(response, 200, {
      projects,
      totalCount: projects.length,
    });
    return true;
  }

  // 2. DELETE /api/projects/:projectId
  const deleteMatch = pathname.match(/^\/api(?:\/v1)?\/projects\/([^/]+)$/);
  if (deleteMatch && method === 'DELETE') {
    const projectId = decodeURIComponent(deleteMatch[1]!);
    if (deps?.repository) {
      try {
        await deps.repository.deleteProject(projectId);
      } catch (err) {
        console.warn(`Failed to delete project ${projectId} from repository:`, err);
      }
    } else {
      try {
        const sanitized = projectId.replace(/[^a-zA-Z0-9_-]/g, '_');
        const dirPath = path.join(CANONICAL_BUILDINGS_DIR, sanitized);
        if (fs.existsSync(dirPath)) {
          fs.rmSync(dirPath, { recursive: true, force: true });
        }
        const filePath = path.join(CANONICAL_BUILDINGS_DIR, `${sanitized}.json`);
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
        }
        const scenePath = path.resolve(`output/pascal-scenes/${sanitized}.json`);
        if (fs.existsSync(scenePath)) {
          fs.unlinkSync(scenePath);
        }
      } catch (err) {
        console.warn(`Failed to clean disk files for deleted project ${projectId}:`, err);
      }
    }

    sendJson(response, 200, { ok: true, deletedProjectId: projectId });
    return true;
  }

  return false;
}
