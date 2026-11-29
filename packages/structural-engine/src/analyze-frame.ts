
import { solveFrame, type FrameModel } from './ts-fea-solver.js';

export type SolverBackend = 'auto' | 'opensees' | 'builtin-fea';
type FrameResults = ReturnType<typeof solveFrame>['cases'];

function isVector(value: unknown): boolean {
  return Array.isArray(value) && value.length === 6 && value.every(Number.isFinite);
}

function validateCases(input: unknown, model: FrameModel): input is FrameResults {
  if (!Array.isArray(input) || input.length !== model.loadCases.length) return false;
  return input.every((value, caseIndex) => value?.id === model.loadCases[caseIndex]!.id
    && Number.isFinite(value.normalizedFreeResidual)
    && value.normalizedFreeResidual >= 0 && value.normalizedFreeResidual <= 1e-6
    && Array.isArray(value.nodes) && value.nodes.length === model.nodes.length
    && Array.isArray(value.members) && value.members.length === model.elements.length
    && value.nodes.every((node: Record<string, unknown> | null, index: number) =>
      node?.id === model.nodes[index]!.id && isVector(node.displacement) && isVector(node.reactions))
    && value.members.every((member: Record<string, unknown> | null, index: number) =>
      member?.id === model.elements[index]!.id && typeof member.lengthMm === 'number' && member.lengthMm > 0
      && Number.isFinite(member.lengthMm) && isVector(member.startForces) && isVector(member.endForces)));
}

export async function analyzeFrame(model: FrameModel, solverBackend: SolverBackend = 'auto') {
  if (solverBackend === 'builtin-fea') return solveFrame(model);
  try {
    const response = await fetch('http://127.0.0.1:8100/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(model),
      signal: AbortSignal.timeout(4_500),
    });
    if (!response.ok) throw new Error('The solver rejected the frame.');
    const result: { backend?: unknown; cases?: unknown } = await response.json();
    if (result.backend !== 'opensees' || !validateCases(result.cases, model)) {
      throw new Error('The solver returned an invalid result.');
    }
    return { backend: 'opensees' as const, cases: result.cases };
  } catch {
    if (solverBackend === 'opensees') throw new Error('The local OpenSeesPy solver is unavailable or rejected the model.');
    return { ...solveFrame(model), fallbackReason: 'The optional local solver was unavailable or returned an unusable result.' };
  }
}

