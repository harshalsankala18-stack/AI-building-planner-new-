import { solveFrame, type FrameModel } from './ts-fea-solver.js';

export type SolverBackend = 'auto' | 'pynite' | 'builtin-fea';
export type FrameCases = ReturnType<typeof solveFrame>['cases'];

export interface AnalyzedFrameResult {
  readonly backend: 'pynite' | 'builtin-fea';
  readonly cases: FrameCases;
  readonly pDeltaApplied: boolean;
}

const SOLVER_PORT_URL = process.env.STRUCTURAL_SOLVER_URL || 'http://127.0.0.1:8100';

async function callPythonPyNite(
  model: FrameModel,
  solverBackend: SolverBackend,
): Promise<AnalyzedFrameResult | null> {
  if (solverBackend === 'builtin-fea') return null;
  // In 'auto' mode (3s interactive timeout), skip frames too large for a 3s PyNite P-Delta solve
  // so abandoned requests never jam the :8100 worker pool. Explicit 'pynite' always runs on :8100.
  if (solverBackend === 'auto' && (model.nodes.length > 220 || model.elements.length > 500)) {
    return null;
  }
  const controller = new AbortController();
  // Automatic workbench calls need a bounded fallback window. Explicit PyNite
  // requests keep the longer engineering verification timeout.
  const timeoutMs = solverBackend === 'pynite' ? 45_000 : 3_000;
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const endpoint = `${SOLVER_PORT_URL}/solve`;
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(model),
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const data = (await response.json()) as { backend?: string; cases?: FrameCases; pDeltaApplied?: boolean };
    if (data.backend === 'pynite' && Array.isArray(data.cases)) {
      return {
        backend: data.backend,
        cases: data.cases,
        pDeltaApplied: data.pDeltaApplied === true,
      };
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Analyze a 3D frame + optional lift-core shear walls using PyNiteFEA 3.2.1 (Python) when online
 * and fall back seamlessly to our full-parity built-in TypeScript 3D FEA solver when offline.
 */
export async function analyzeFrame(
  model: FrameModel,
  solverBackend: SolverBackend = 'auto',
): Promise<AnalyzedFrameResult> {
  if (model.nodes.length === 0 || model.elements.length === 0) {
    return {
      backend: 'builtin-fea',
      cases: model.loadCases.map(loadCase => ({
        id: loadCase.id,
        normalizedFreeResidual: 0,
        nodes: [],
        members: [],
      })),
      pDeltaApplied: false,
    };
  }
  const pythonResult = await callPythonPyNite(model, solverBackend);
  if (pythonResult) return pythonResult;
  return {
    backend: 'builtin-fea',
    cases: solveFrame(model).cases,
    pDeltaApplied: false,
  };
}
