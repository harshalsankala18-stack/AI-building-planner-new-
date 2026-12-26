import type { BimClashItem, IndianCodeRegime } from './types.js';

const SOLVER_PORT_URL = (process.env.STRUCTURAL_SOLVER_URL || 'http://127.0.0.1:8100').replace(/\/+$/, '');

/** Native validation failures are distinct from a completed negative design check.
 * Never forward raw Python exceptions, IFC payloads or private service URLs. */
export class BimSidecarError extends Error {
  constructor(readonly status: 502 | 503 | 504) {
    super(status === 503
      ? 'The IFC service is unavailable. Start the Python BIM service or check STRUCTURAL_SOLVER_URL and retry.'
      : status === 504
        ? 'The IFC service timed out. The operation did not complete.'
        : 'The IFC service did not return a valid result. Check its logs before retrying.');
  }

  get code() {
    return this.status === 503 ? 'BIM_SERVICE_UNAVAILABLE' :
      this.status === 504 ? 'BIM_SERVICE_TIMEOUT' : 'BIM_SERVICE_FAILED';
  }
}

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
  const payload = JSON.stringify(body);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(`${SOLVER_PORT_URL}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: payload,
      signal: controller.signal,
    });
    if (!resp.ok) {
      await resp.body?.cancel().catch(() => undefined);
      throw new BimSidecarError(resp.status === 503 || resp.status === 504 ? resp.status : 502);
    }
    const data = await resp.json();
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new BimSidecarError(502);
    return data as T;
  } catch (error) {
    if (error instanceof BimSidecarError) throw error;
    if (controller.signal.aborted) throw new BimSidecarError(504);
    if (error instanceof SyntaxError) throw new BimSidecarError(502);
    if (error instanceof TypeError) throw new BimSidecarError(503);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export async function runIfcTesterIds(
  ifcText: string,
  codeRegime: IndianCodeRegime = 'NBC_2016',
): Promise<IfcTesterIdsResult> {
  const result = await postSidecarJson<IfcTesterIdsResult>('/bim/ids-validate', { ifcText, codeRegime });
  if (result.codeRegime !== codeRegime || typeof result.idsXml !== 'string' || !result.idsXml.trim() ||
      !Array.isArray(result.specifications) || result.totalSpecifications !== result.specifications.length ||
      result.specifications.some(spec => typeof spec?.status !== 'boolean') ||
      result.passedSpecifications !== result.specifications.filter(spec => spec.status).length ||
      result.failedSpecifications !== result.totalSpecifications - result.passedSpecifications ||
      result.passed !== (result.totalSpecifications > 0 && result.failedSpecifications === 0)) {
    throw new BimSidecarError(502);
  }
  return result;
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
  // Full EXPRESS and IDS checks scale with model size. Keep a bounded deadline
  // for multi-storey models while retaining the quick timeout for small files.
  const deadlineMs = Math.min(180_000, 30_000 * Math.max(1, Math.ceil(ifcText.length / 750_000)));
  const result = await postSidecarJson<FourLayerIfcValidationResult>('/bim/validate-ifc', { ifcText, codeRegime }, deadlineMs);
  const { layer1StepSyntax, layer2ExpressErrorCount, layer3GherkinPassed, layer4IdsPassed } = result;
  if ([layer1StepSyntax, layer3GherkinPassed, layer4IdsPassed].some(pass => typeof pass !== 'boolean') ||
      !Number.isInteger(layer2ExpressErrorCount) || layer2ExpressErrorCount < 0 ||
      result.overallPassed !== (layer1StepSyntax && layer2ExpressErrorCount === 0 && layer3GherkinPassed && layer4IdsPassed)) {
    throw new BimSidecarError(502);
  }
  return result;
}

export async function runIfcPatchNative(
  ifcText: string,
  recipe: string,
  args: readonly unknown[] = [],
): Promise<IfcPatchNativeResult> {
  return postSidecarJson<IfcPatchNativeResult>('/bim/patch', { ifcText, recipe, arguments: args });
}
