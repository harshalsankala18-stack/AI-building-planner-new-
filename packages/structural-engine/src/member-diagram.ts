import { frameLocalBasis, type FrameModel, type solveFrame } from './ts-fea-solver.js';

type LoadCaseResponse = ReturnType<typeof solveFrame>['cases'][number];

/** Sample the elastic element response in its local x-z plane for a nodal load case. */
export function memberDiagram(model: FrameModel, loadCase: LoadCaseResponse, memberId: string) {
  const element = model.elements.find(member => member.id === memberId);
  const result = loadCase.members.find(member => member.id === memberId);
  if (!element || !result) return undefined;
  const from = model.nodes.find(node => node.id === element.start);
  const to = model.nodes.find(node => node.id === element.end);
  const u1 = loadCase.nodes.find(node => node.id === element.start)?.displacement;
  const u2 = loadCase.nodes.find(node => node.id === element.end)?.displacement;
  if (!from || !to || !u1 || !u2) return undefined;

  const [, localY, localZ] = frameLocalBasis(from.positionMm, to.positionMm, element.localAxisAngleDeg ?? 0);
  const project = (values: readonly number[], axis: readonly number[], at: number) =>
    axis.reduce((sum, component, i) => sum + component * values[at + i]!, 0);
  const v1 = project(u1, localZ, 0), v2 = project(u2, localZ, 0);
  const theta1 = -project(u1, localY, 3), theta2 = -project(u2, localY, 3);
  const startMoment = -result.startForces[4]! / 1_000_000;
  const endMoment = result.endForces[4]! / 1_000_000;
  const shear = result.startForces[2]! / 1000;
  const length = result.lengthMm;

  return Array.from({ length: 11 }, (_, i) => {
    const t = i / 10;
    return {
      stationM: t * length / 1000,
      momentKnM: (1 - t) * startMoment + t * endMoment,
      shearKn: shear,
      displacementMm: (1 - 3 * t ** 2 + 2 * t ** 3) * v1
        + (t - 2 * t ** 2 + t ** 3) * length * theta1
        + (3 * t ** 2 - 2 * t ** 3) * v2
        + (t ** 3 - t ** 2) * length * theta2,
    };
  });
}
