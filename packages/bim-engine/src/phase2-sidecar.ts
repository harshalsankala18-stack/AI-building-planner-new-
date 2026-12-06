import type { BimClashItem, IndianCodeRegime } from './types.js';

const SOLVER_PORT_URL = process.env.STRUCTURAL_SOLVER_URL || 'http://127.0.0.1:8100';

export interface IfcTesterSpecificationResult {
  readonly name: string;
  readonly description?: string;
  readonly status: boolean;
  readonly totalApplicable: number;
  readonly totalPassed: number;
  readonly failedEntities?: readonly { id: number; globalId?: string; ifcClass?: string; reason?: string }[];
}

export interface IfcTesterIdsResult {
  readonly codeRegime: IndianCodeRegime | string;
  readonly title: string;
  readonly passed: boolean;
  readonly totalSpecifications: number;
  readonly passedSpecifications: number;
  readonly failedSpecifications: number;
  readonly specifications: readonly IfcTesterSpecificationResult[];
  readonly idsXml: string;
}

export interface IfcClashNativeResult {
  readonly engine: string;
  readonly geometryKernel: string;
  readonly hardClashCount: number;
  readonly toleranceMm: number;
  readonly clearanceMm: number;
  readonly clashes: readonly Record<string, unknown>[];
}

export interface IfcDiffNativeResult {
  readonly engine: string;
  readonly addedCount: number;
  readonly deletedCount: number;
  readonly changedCount: number;
  readonly unchangedCount: number;
  readonly addedGlobalIds: readonly string[];
  readonly deletedGlobalIds: readonly string[];
  readonly changedGlobalIds: readonly string[];
  readonly changes: readonly Record<string, unknown>[];
}

export interface Cobie19WorkbookResult {
  readonly format: string;
  readonly sheetCount: number;
  readonly sheetNames: readonly string[];
  readonly sheetRowCounts: Readonly<Record<string, number>>;
  readonly xlsxBase64: string;
  readonly byteLength: number;
  readonly buffer: Buffer;
}

export interface Bcf3NativeResult {
  readonly bcfVersion: '3.0';
  readonly topicCount: number;
  readonly bcfBase64: string;
  readonly byteLength: number;
  readonly buffer: Buffer;
}

export interface FourLayerIfcValidationResult {
  readonly layer1StepSyntax: boolean;
  readonly layer2ExpressErrorCount: number;
  readonly layer2Errors?: readonly string[];
  readonly layer3GherkinPassed: boolean;
  readonly layer3GherkinRules?: readonly Record<string, unknown>[];
  readonly layer4IdsPassed: boolean;
  readonly layer4IdsSummary?: {
    readonly title?: string;
    readonly totalSpecifications: number;
    readonly passedSpecifications: number;
    readonly failedSpecifications: number;
  };
  readonly overallPassed: boolean;
}

export interface IfcPatchNativeResult {
  readonly recipe: string;
  readonly ifcText: string;
  readonly byteLength: number;
}

async function postSidecarJson<T>(path: string, body: unknown, timeoutMs = 20000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(`${SOLVER_PORT_URL}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!resp.ok) {
      const detail = await resp.text().catch(() => '');
      throw new Error(`Python sidecar ${path} returned HTTP ${resp.status}: ${detail.slice(0, 300)}`);
    }
    return (await resp.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export async function runIfcTesterIds(
  ifcText: string,
  codeRegime: IndianCodeRegime = 'NBC_2016',
): Promise<IfcTesterIdsResult> {
  return postSidecarJson<IfcTesterIdsResult>('/bim/ids-validate', { ifcText, codeRegime });
}

export async function runIfcClashNative(
  ifcText: string,
  toleranceMm = 15,
  clearanceMm = 35,
): Promise<IfcClashNativeResult> {
  return postSidecarJson<IfcClashNativeResult>('/bim/clash', { ifcText, toleranceMm, clearanceMm });
}

export async function runIfcDiffNative(oldIfcText: string, newIfcText: string): Promise<IfcDiffNativeResult> {
  return postSidecarJson<IfcDiffNativeResult>('/bim/diff', { oldIfcText, newIfcText });
}

export async function exportCobie19Workbook(
  ifcText: string,
  codeRegime: IndianCodeRegime = 'NBC_2016',
  clashes: readonly BimClashItem[] = [],
): Promise<Cobie19WorkbookResult> {
  const res = await postSidecarJson<Omit<Cobie19WorkbookResult, 'buffer'>>('/bim/cobie-19', {
    ifcText,
    codeRegime,
    clashes,
  });
  return {
    ...res,
    buffer: Buffer.from(res.xlsxBase64, 'base64'),
  };
}

export async function exportBcf3Native(
  projectName: string,
  clashes: readonly BimClashItem[],
  elementGlobalIdById?: ReadonlyMap<string, string>,
): Promise<Bcf3NativeResult> {
  const topics = clashes.map(c => ({
    title: `${c.code}: ${c.elementAName} vs ${c.elementBName}`,
    description: `${c.description} Suggested Fix: ${c.suggestedFix}`,
    topicType: c.severity === 'HARD' ? 'Clash' : 'Issue',
    topicStatus: c.resolved ? 'Closed' : c.severity === 'HARD' ? 'Open' : 'Active',
    priority: c.severity === 'HARD' ? 'High' : 'Normal',
    assignedTo: `${c.elementADiscipline} Lead`,
    serverAssignedId: `VANTO-${c.code}`,
    labels: [c.pairKind, c.storyName],
    globalIds: [elementGlobalIdById?.get(c.elementAId), elementGlobalIdById?.get(c.elementBId)].filter(
      (g): g is string => Boolean(g && g.length === 22),
    ),
    centerM: [c.centerMm[0] / 1000, c.centerMm[1] / 1000, c.centerMm[2] / 1000],
  }));
  const res = await postSidecarJson<Omit<Bcf3NativeResult, 'buffer'>>('/bim/bcf-3', { projectName, topics });
  return {
    ...res,
    buffer: Buffer.from(res.bcfBase64, 'base64'),
  };
}

export async function validateIfc4Layers(
  ifcText: string,
  codeRegime: IndianCodeRegime = 'NBC_2016',
): Promise<FourLayerIfcValidationResult> {
  return postSidecarJson<FourLayerIfcValidationResult>('/bim/validate-ifc', { ifcText, codeRegime }, 30000);
}

export async function runIfcPatchNative(
  ifcText: string,
  recipe: string,
  args: readonly unknown[] = [],
): Promise<IfcPatchNativeResult> {
  return postSidecarJson<IfcPatchNativeResult>('/bim/patch', { ifcText, recipe, arguments: args });
}
