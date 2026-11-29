
import { describe, expect, it } from 'vitest';
import { solveFrame, type FrameModel, type Vector3 } from './ts-fea-solver';

const elasticModulusMpa = 30_000;
const widthMm = 300;
const depthMm = 500;
const lengthMm = 3600;
const forceN = 40_000;
const inertia = widthMm * depthMm ** 3 / 12;
const fixed = [true, true, true, true, true, true] as const;
const free = [false, false, false, false, false, false] as const;

function cantilever(positionMm: Vector3 = [lengthMm, 0, 0]): FrameModel {
  return {
    nodes: [
      { id: 'base', positionMm: [0, 0, 0], restraints: fixed },
      { id: 'tip', positionMm, restraints: free },
    ],
    elements: [{ id: 'B1', start: 'base', end: 'tip', widthMm, depthMm, elasticModulusMpa, poissonRatio: 0.2 }],
    loadCases: [
      { id: 'axial', nodalLoads: [{ nodeId: 'tip', components: [forceN, 0, 0, 0, 0, 0] }] },
      { id: 'transverse', nodalLoads: [{ nodeId: 'tip', components: [0, 0, -forceN, 0, 0, 0] }] },
    ],
  };
}

describe('3D elastic frame solver', () => {
  it('matches closed-form axial and bending solutions for a fixed cantilever', () => {
    const { cases: [axial, bending] } = solveFrame(cantilever());
    expect(axial!.nodes[1]!.displacement[0]).toBeCloseTo(forceN * lengthMm / (elasticModulusMpa * widthMm * depthMm), 10);
    expect(bending!.nodes[1]!.displacement[2]).toBeCloseTo(-forceN * lengthMm ** 3 / (3 * elasticModulusMpa * inertia), 10);
    expect(bending!.nodes[0]!.reactions[2]).toBeCloseTo(forceN, 8);
    expect(bending!.members[0]!.startForces[4]).toBeCloseTo(-forceN * lengthMm, 5);
    expect(bending!.normalizedFreeResidual).toBeLessThan(1e-10);
  });

  it('preserves bending deflection after rotating the frame in plan', () => {
    const { cases: [ , bending ] } = solveFrame(cantilever([lengthMm * 0.6, lengthMm * 0.8, 0]));
    expect(bending!.nodes[1]!.displacement[2]).toBeCloseTo(-forceN * lengthMm ** 3 / (3 * elasticModulusMpa * inertia), 10);
    expect(bending!.nodes[0]!.reactions[4]).toBeCloseTo(-forceN * lengthMm * 0.6, 4);
    expect(bending!.nodes[0]!.reactions[3]).toBeCloseTo(forceN * lengthMm * 0.8, 4);
  });

  it('rejects an unsupported rigid-body mechanism', () => {
    const model = cantilever();
    expect(() => solveFrame({ ...model, nodes: model.nodes.map(node => ({ ...node, restraints: free })) }))
      .toThrow(/singular|unrestrained/);
  });

  it('combines member stiffness and balances applied forces in a two-span continuous frame', () => {
    const model = cantilever();
    const result = solveFrame({
      ...model,
      nodes: [...model.nodes, { id: 'right', positionMm: [lengthMm * 2, 0, 0], restraints: fixed }],
      elements: [...model.elements, { ...model.elements[0]!, id: 'B2', start: 'tip', end: 'right' }],
    });
    const bending = result.cases[1]!;
    expect(bending.nodes[0]!.reactions[2]).toBeCloseTo(forceN / 2, 8);
    expect(bending.nodes[2]!.reactions[2]).toBeCloseTo(forceN / 2, 8);
    expect(bending.nodes[1]!.displacement[2]).toBeCloseTo(-forceN * (lengthMm * 2) ** 3 / (192 * elasticModulusMpa * inertia), 9);
  });

  it('solves a 1,800-DOF multi-story 3D frame well under 150ms with tiny residual', () => {
    // 5x10 grid x 6 levels (base + 5 stories) = 300 nodes (1,800 DOFs, 1,500 free DOFs)
    const nx = 5;
    const ny = 10;
    const levels = 6;
    const nodes: FrameModel['nodes'][number][] = [];
    const elements: FrameModel['elements'][number][] = [];
    const nodeId = (l: number, ix: number, iy: number) => `N_${l}_${ix}_${iy}`;

    for (let l = 0; l < levels; l++) {
      for (let iy = 0; iy < ny; iy++) {
        for (let ix = 0; ix < nx; ix++) {
          nodes.push({
            id: nodeId(l, ix, iy),
            positionMm: [ix * 4000, iy * 4000, l * 3000],
            restraints: l === 0 ? fixed : free,
          });
        }
      }
    }

    let elIdx = 0;
    for (let l = 1; l < levels; l++) {
      for (let iy = 0; iy < ny; iy++) {
        for (let ix = 0; ix < nx; ix++) {
          elements.push({
            id: `C_${elIdx++}`,
            start: nodeId(l - 1, ix, iy),
            end: nodeId(l, ix, iy),
            widthMm: 350,
            depthMm: 500,
            elasticModulusMpa,
            poissonRatio: 0.2,
          });
          if (ix + 1 < nx) {
            elements.push({
              id: `BX_${elIdx++}`,
              start: nodeId(l, ix, iy),
              end: nodeId(l, ix + 1, iy),
              widthMm: 250,
              depthMm: 450,
              elasticModulusMpa,
              poissonRatio: 0.2,
            });
          }
          if (iy + 1 < ny) {
            elements.push({
              id: `BY_${elIdx++}`,
              start: nodeId(l, ix, iy),
              end: nodeId(l, ix, iy + 1),
              widthMm: 250,
              depthMm: 450,
              elasticModulusMpa,
              poissonRatio: 0.2,
            });
          }
        }
      }
    }

    const nodalLoads = nodes
      .filter((_, idx) => idx >= nx * ny)
      .map(n => ({ nodeId: n.id, components: [15_000, 5_000, -120_000, 0, 0, 0] as const }));

    const t0 = performance.now();
    const solved = solveFrame({
      nodes,
      elements,
      loadCases: [
        { id: 'COMB1', nodalLoads },
        { id: 'COMB2', nodalLoads },
      ],
    });
    const elapsedMs = performance.now() - t0;

    expect(elapsedMs).toBeLessThan(150);
    expect(solved.cases[0]!.normalizedFreeResidual).toBeLessThan(1e-8);
    expect(solved.cases[1]!.normalizedFreeResidual).toBeLessThan(1e-8);
  });
});

