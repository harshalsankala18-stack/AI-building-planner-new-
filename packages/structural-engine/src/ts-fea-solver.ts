
export type Vector3 = readonly [number, number, number];
export type Vector6 = readonly [number, number, number, number, number, number];

export interface FrameNode {
  readonly id: string;
  readonly positionMm: Vector3;
  readonly restraints: readonly [boolean, boolean, boolean, boolean, boolean, boolean];
}

export interface FrameElement {
  readonly id: string;
  readonly start: string;
  readonly end: string;
  readonly widthMm: number;
  readonly depthMm: number;
  readonly elasticModulusMpa: number;
  readonly poissonRatio: number;
  readonly localAxisAngleDeg?: number;
  readonly sectionType?: string;
  readonly sectionGeometry?: Readonly<{kind: string; [key: string]: number | string}>;
  readonly areaOverrideMm2?: number;
  readonly ixxOverrideMm4?: number;
  readonly iyyOverrideMm4?: number;
  readonly jOverrideMm4?: number;
}

export interface FrameModel {
  readonly nodes: readonly FrameNode[];
  readonly elements: readonly FrameElement[];
  readonly loadCases: readonly {
    readonly id: string;
    readonly nodalLoads: readonly { readonly nodeId: string; readonly components: Vector6 }[];
  }[];
}

type Matrix = Float64Array[];

const matrix = (size: number): Matrix => Array.from({ length: size }, () => new Float64Array(size));
const cross = (a: Vector3, b: Vector3): Vector3 =>
  [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v: Vector3): Vector3 => {
  const length = Math.hypot(...v);
  return [v[0] / length, v[1] / length, v[2] / length];
};

export function frameLocalBasis(from: Vector3, to: Vector3, angleDeg: number) {
  const axis: Vector3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  const roll = angleDeg * Math.PI / 180;
  const x = unit(axis);
  const reference: Vector3 = Math.abs(x[2]) > 0.99 ? [0, 1, 0] : [0, 0, 1];
  const y = unit(cross(reference, x));
  const z = cross(x, y);
  const yRot = y.map((v, i) => v * Math.cos(roll) + z[i]! * Math.sin(roll));
  const zRot = z.map((v, i) => v * Math.cos(roll) - y[i]! * Math.sin(roll));
  return [x, yRot, zRot] as const;
}

function elementStiffness(element: FrameElement, from: Vector3, to: Vector3) {
  const axis: Vector3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  const length = Math.hypot(...axis);
  const { widthMm: width, depthMm: depth, elasticModulusMpa: young, poissonRatio: poisson } = element;
  const roll = (element.localAxisAngleDeg ?? 0) * Math.PI / 180;
  if (![length, width, depth, young].every(value => Number.isFinite(value) && value > 0)
    || !Number.isFinite(roll) || !(poisson > -1 && poisson < 0.5)) {
    throw new Error('Invalid geometry or elastic properties for frame member ' + element.id + '.');
  }

  const basis = frameLocalBasis(from, to, element.localAxisAngleDeg ?? 0);
  const local = matrix(12);
  const global = matrix(12);

  function couple(i: number, j: number, stiffness: number) {
    local[i]![i] = stiffness;
    local[j]![j] = stiffness;
    local[i]![j] = -stiffness;
    local[j]![i] = -stiffness;
  }
  function bend(indices: readonly number[], inertia: number, sign: number) {
    const a = 12 * young * inertia / length ** 3;
    const b = sign * 6 * young * inertia / length ** 2;
    const c = 4 * young * inertia / length;
    const d = 2 * young * inertia / length;
    const block = [[a, b, -a, b], [b, c, -b, d], [-a, -b, a, -b], [b, d, -b, c]];
    indices.forEach((i, row) => indices.forEach((j, col) => {
      local[i]![j] = block[row]![col]!;
    }));
  }

  const longSide = Math.max(width, depth);
  const shortSide = Math.min(width, depth);
  const ratio = shortSide / longSide;
  const torsionConstant = element.jOverrideMm4 ?? longSide * shortSide ** 3 * (1 / 3 - 0.21 * ratio * (1 - ratio ** 4 / 12));
  const areaMm2 = element.areaOverrideMm2 ?? width * depth;
  const iyy = element.iyyOverrideMm4 ?? (depth * width ** 3) / 12;
  const ixx = element.ixxOverrideMm4 ?? (width * depth ** 3) / 12;
  couple(0, 6, young * areaMm2 / length);
  couple(3, 9, young / (2 * (1 + poisson)) * torsionConstant / length);
  bend([1, 5, 7, 11], iyy, 1);
  bend([2, 4, 8, 10], ixx, -1);

  // Rotate translational and rotational triplets with the same orthonormal basis.
  // Each global 3 × 3 block is Rᵀ times the corresponding local block times R.
  const b00 = basis[0]![0]!, b01 = basis[0]![1]!, b02 = basis[0]![2]!;
  const b10 = basis[1]![0]!, b11 = basis[1]![1]!, b12 = basis[1]![2]!;
  const b20 = basis[2]![0]!, b21 = basis[2]![1]!, b22 = basis[2]![2]!;
  for (let row = 0; row < 12; row += 3) {
    const lr0 = local[row]!, lr1 = local[row + 1]!, lr2 = local[row + 2]!;
    const gr0 = global[row]!, gr1 = global[row + 1]!, gr2 = global[row + 2]!;
    for (let col = 0; col < 12; col += 3) {
      const k00 = lr0[col]!, k01 = lr0[col + 1]!, k02 = lr0[col + 2]!;
      const k10 = lr1[col]!, k11 = lr1[col + 1]!, k12 = lr1[col + 2]!;
      const k20 = lr2[col]!, k21 = lr2[col + 1]!, k22 = lr2[col + 2]!;
      if (
        k00 === 0 && k01 === 0 && k02 === 0 &&
        k10 === 0 && k11 === 0 && k12 === 0 &&
        k20 === 0 && k21 === 0 && k22 === 0
      ) continue;
      const t00 = k00 * b00 + k01 * b10 + k02 * b20;
      const t01 = k00 * b01 + k01 * b11 + k02 * b21;
      const t02 = k00 * b02 + k01 * b12 + k02 * b22;
      const t10 = k10 * b00 + k11 * b10 + k12 * b20;
      const t11 = k10 * b01 + k11 * b11 + k12 * b21;
      const t12 = k10 * b02 + k11 * b12 + k12 * b22;
      const t20 = k20 * b00 + k21 * b10 + k22 * b20;
      const t21 = k20 * b01 + k21 * b11 + k22 * b21;
      const t22 = k20 * b02 + k21 * b12 + k22 * b22;
      gr0[col] = b00 * t00 + b10 * t10 + b20 * t20;
      gr0[col + 1] = b00 * t01 + b10 * t11 + b20 * t21;
      gr0[col + 2] = b00 * t02 + b10 * t12 + b20 * t22;
      gr1[col] = b01 * t00 + b11 * t10 + b21 * t20;
      gr1[col + 1] = b01 * t01 + b11 * t11 + b21 * t21;
      gr1[col + 2] = b01 * t02 + b11 * t12 + b21 * t22;
      gr2[col] = b02 * t00 + b12 * t10 + b22 * t20;
      gr2[col + 1] = b02 * t01 + b12 * t11 + b22 * t21;
      gr2[col + 2] = b02 * t02 + b12 * t12 + b22 * t22;
    }
  }
  return { length, basis, local, global };
}

interface SparseStiffness {
  readonly nodeCount: number;
  readonly dofCount: number;
  readonly adjNodes: readonly Int32Array[];
  readonly adjIndex: readonly Map<number, number>[];
  readonly blocks: readonly Float64Array[];
}

function buildSparseStiffness(
  nodeCount: number,
  connectivity: readonly { startNode: number; endNode: number; global: Matrix }[],
): SparseStiffness {
  const adjSets = Array.from({ length: nodeCount }, (_, u) => new Set<number>([u]));
  for (const conn of connectivity) {
    adjSets[conn.startNode]!.add(conn.endNode);
    adjSets[conn.endNode]!.add(conn.startNode);
  }
  const adjNodes = adjSets.map(set => Int32Array.from(Array.from(set).sort((a, b) => a - b)));
  const adjIndex = adjNodes.map(arr => {
    const map = new Map<number, number>();
    for (let i = 0; i < arr.length; i++) map.set(arr[i]!, i);
    return map;
  });
  const blocks = adjNodes.map(arr => new Float64Array(36 * arr.length));

  for (const { startNode: u, endNode: v, global } of connectivity) {
    const blockU = blocks[u]!;
    const blockV = blocks[v]!;
    const strideU = adjNodes[u]!.length * 6;
    const strideV = adjNodes[v]!.length * 6;
    const uSelf = adjIndex[u]!.get(u)! * 6;
    const uToV = adjIndex[u]!.get(v)! * 6;
    const vToU = adjIndex[v]!.get(u)! * 6;
    const vSelf = adjIndex[v]!.get(v)! * 6;

    for (let r = 0; r < 6; r++) {
      const gRowU = global[r]!;
      const gRowV = global[6 + r]!;
      const uRowBase = r * strideU;
      const vRowBase = r * strideV;
      for (let c = 0; c < 6; c++) {
        blockU[uRowBase + uSelf + c]! += gRowU[c]!;
        blockU[uRowBase + uToV + c]! += gRowU[6 + c]!;
        blockV[vRowBase + vToU + c]! += gRowV[c]!;
        blockV[vRowBase + vSelf + c]! += gRowV[6 + c]!;
      }
    }
  }

  return { nodeCount, dofCount: nodeCount * 6, adjNodes, adjIndex, blocks };
}

function rcmNodeOrder(sparse: SparseStiffness, hasFreeDof: Uint8Array): number[] {
  const { nodeCount, adjNodes } = sparse;
  const visited = new Uint8Array(nodeCount);
  const degree = new Int32Array(nodeCount);
  for (let u = 0; u < nodeCount; u++) {
    if (!hasFreeDof[u]) continue;
    let deg = 0;
    const neighbors = adjNodes[u]!;
    for (let i = 0; i < neighbors.length; i++) {
      const v = neighbors[i]!;
      if (v !== u && hasFreeDof[v]) deg++;
    }
    degree[u] = deg;
  }

  const order: number[] = [];
  for (let seed = 0; seed < nodeCount; seed++) {
    if (!hasFreeDof[seed] || visited[seed]) continue;
    // Start BFS from minimum-degree unvisited node in this connected component
    let start = seed;
    for (let u = seed + 1; u < nodeCount; u++) {
      if (hasFreeDof[u] && !visited[u] && degree[u]! < degree[start]!) {
        // Check connectivity only lazily; picking global min-degree unvisited free node is valid
        start = u;
      }
    }
    const comp: number[] = [];
    const queue: number[] = [start];
    visited[start] = 1;
    let head = 0;
    while (head < queue.length) {
      const u = queue[head++]!;
      comp.push(u);
      const neighbors = adjNodes[u]!;
      const next: number[] = [];
      for (let i = 0; i < neighbors.length; i++) {
        const v = neighbors[i]!;
        if (v !== u && hasFreeDof[v] && !visited[v]) {
          visited[v] = 1;
          next.push(v);
        }
      }
      next.sort((a, b) => degree[a]! - degree[b]!);
      for (let i = 0; i < next.length; i++) queue.push(next[i]!);
    }
    comp.reverse();
    for (let i = 0; i < comp.length; i++) order.push(comp[i]!);
  }
  return order;
}

function factorStiffness(sparse: SparseStiffness, free: readonly number[]) {
  const size = free.length;
  const hasFreeDof = new Uint8Array(sparse.nodeCount);
  const nodeFreeDofs: number[][] = Array.from({ length: sparse.nodeCount }, () => []);
  for (let i = 0; i < size; i++) {
    const dof = free[i]!;
    const nodeIdx = Math.floor(dof / 6);
    hasFreeDof[nodeIdx] = 1;
    nodeFreeDofs[nodeIdx]!.push(dof);
  }

  const nodeOrder = rcmNodeOrder(sparse, hasFreeDof);
  const orderedFree = new Int32Array(size);
  let cursor = 0;
  for (let i = 0; i < nodeOrder.length; i++) {
    const dofs = nodeFreeDofs[nodeOrder[i]!]!;
    for (let j = 0; j < dofs.length; j++) {
      orderedFree[cursor++] = dofs[j]!;
    }
  }

  const dofToPos = new Int32Array(sparse.dofCount).fill(-1);
  const scales = new Float64Array(size);
  for (let p = 0; p < size; p++) {
    const origDof = orderedFree[p]!;
    dofToPos[origDof] = p;
    const u = Math.floor(origDof / 6);
    const r = origDof % 6;
    const stride = sparse.adjNodes[u]!.length * 6;
    const selfBlock = sparse.adjIndex[u]!.get(u)! * 6;
    const diag = sparse.blocks[u]![r * stride + selfBlock + r]!;
    const scale = Math.sqrt(diag);
    if (!Number.isFinite(scale) || scale <= 0) {
      throw new Error('The frame has an unrestrained or disconnected degree of freedom.');
    }
    scales[p] = scale;
  }

  // Skyline / envelope Cholesky: rowStart[p] is the smallest column index q <= p with A[p][q] !== 0.
  // All entries of L[p][q] for q < rowStart[p] remain identically zero.
  const rowStart = new Int32Array(size);
  const lower: Float64Array[] = new Array(size);

  for (let p = 0; p < size; p++) {
    const origDof = orderedFree[p]!;
    const u = Math.floor(origDof / 6);
    const r = origDof % 6;
    const neighbors = sparse.adjNodes[u]!;
    const blockU = sparse.blocks[u]!;
    const rowBase = r * neighbors.length * 6;

    let minCol = p;
    for (let b = 0; b < neighbors.length; b++) {
      const vBase = neighbors[b]! * 6;
      const bOff = rowBase + b * 6;
      for (let c = 0; c < 6; c++) {
        const q = dofToPos[vBase + c]!;
        if (q >= 0 && q < minCol && blockU[bOff + c]! !== 0) {
          minCol = q;
        }
      }
    }
    rowStart[p] = minCol;
    const rowLen = p - minCol + 1;
    const rowData = new Float64Array(rowLen);
    const scaleP = scales[p]!;

    for (let b = 0; b < neighbors.length; b++) {
      const vBase = neighbors[b]! * 6;
      const bOff = rowBase + b * 6;
      for (let c = 0; c < 6; c++) {
        const q = dofToPos[vBase + c]!;
        if (q >= minCol && q <= p) {
          rowData[q - minCol] = blockU[bOff + c]! / (scaleP * scales[q]!);
        }
      }
    }
    lower[p] = rowData;
  }

  for (let i = 0; i < size; i++) {
    const rowI = lower[i]!;
    const startI = rowStart[i]!;
    for (let j = startI; j <= i; j++) {
      const rowJ = lower[j]!;
      const startJ = rowStart[j]!;
      const kStart = startI > startJ ? startI : startJ;
      let value = rowI[j - startI]!;
      const jOff = j - startI;
      const offDiff = startI - startJ;
      for (let k = kStart; k < j; k++) {
        value -= rowI[k - startI]! * rowJ[k - startI + offDiff]!;
      }
      if (i === j) {
        if (!(value > 1e-12)) throw new Error('The frame stiffness is singular or ill-conditioned.');
        rowI[jOff] = Math.sqrt(value);
      } else {
        rowI[jOff] = value / rowJ[j - startJ]!;
      }
    }
  }

  return (loads: Float64Array) => {
    const temp = new Float64Array(size);
    for (let i = 0; i < size; i++) {
      const rowI = lower[i]!;
      const startI = rowStart[i]!;
      let value = loads[orderedFree[i]!]! / scales[i]!;
      for (let j = startI; j < i; j++) {
        value -= rowI[j - startI]! * temp[j]!;
      }
      temp[i] = value / rowI[i - startI]!;
    }
    for (let i = size - 1; i >= 0; i--) {
      const rowI = lower[i]!;
      const startI = rowStart[i]!;
      const xi = temp[i]! / rowI[i - startI]!;
      temp[i] = xi;
      for (let k = startI; k < i; k++) {
        temp[k]! -= rowI[k - startI]! * xi;
      }
    }
    const displacement = new Float64Array(loads.length);
    for (let i = 0; i < size; i++) {
      displacement[orderedFree[i]!] = temp[i]! / scales[i]!;
    }
    return displacement;
  };
}

function computeResiduals(sparse: SparseStiffness, displacement: Float64Array, loads: Float64Array): Float64Array {
  const residuals = new Float64Array(sparse.dofCount);
  for (let u = 0; u < sparse.nodeCount; u++) {
    const neighbors = sparse.adjNodes[u]!;
    const blockU = sparse.blocks[u]!;
    const stride = neighbors.length * 6;
    for (let r = 0; r < 6; r++) {
      const rowBase = r * stride;
      let sum = 0;
      for (let b = 0; b < neighbors.length; b++) {
        const vBase = neighbors[b]! * 6;
        const bOff = rowBase + b * 6;
        for (let c = 0; c < 6; c++) {
          sum += blockU[bOff + c]! * displacement[vBase + c]!;
        }
      }
      residuals[u * 6 + r] = sum - loads[u * 6 + r]!;
    }
  }
  return residuals;
}

function applyRow(row: Float64Array, vector: Float64Array): number {
  let sum = 0;
  for (let i = 0; i < row.length; i++) sum += row[i]! * vector[i]!;
  return sum;
}

/**
 * Small-displacement, linear-elastic, prismatic 3D frame analysis. Input loads
 * are already assembled nodal forces (N) and moments (N·mm). Translations and
 * rotations are mm and radians. Sections stay gross and fully fixed at nodes.
 * Local member forces use the [Fx, Fy, Fz, Mx, My, Mz] order at each end.
 */
export function solveFrame(model: FrameModel) {
  const dofCount = model.nodes.length * 6;
  if (dofCount === 0 || dofCount > 4200 || !model.elements.length || model.elements.length > 4000
    || !model.loadCases.length || model.loadCases.length > 60) {
    throw new Error('Provide a connected frame with up to 700 nodes, 4,000 members and 60 explicit load cases.');
  }
  const nodeDofs = new Map<string, number>();
  const free: number[] = [];
  model.nodes.forEach((node, index) => {
    if (!node.id || nodeDofs.has(node.id) || node.positionMm.length !== 3
      || node.positionMm.some(value => !Number.isFinite(value)) || node.restraints.length !== 6
      || node.restraints.some(value => typeof value !== 'boolean')) throw new Error('Invalid or duplicate frame node.');
    nodeDofs.set(node.id, index * 6);
    node.restraints.forEach((fixed, dof) => {
      if (!fixed) free.push(index * 6 + dof);
    });
  });

  const elementIds = new Set<string>();
  const connectivity: { startNode: number; endNode: number; global: Matrix }[] = [];
  const members = model.elements.map(element => {
    const start = nodeDofs.get(element.start);
    const end = nodeDofs.get(element.end);
    if (start === undefined || end === undefined || !element.id || elementIds.has(element.id)) {
      throw new Error('Invalid frame member connectivity or repeated member ID.');
    }
    elementIds.add(element.id);
    const startNode = start / 6;
    const endNode = end / 6;
    const data = elementStiffness(element, model.nodes[startNode]!.positionMm, model.nodes[endNode]!.positionMm);
    const dofs = Array.from({ length: 12 }, (_, index) => index < 6 ? start + index : end + index - 6);
    connectivity.push({ startNode, endNode, global: data.global });
    return { length: data.length, basis: data.basis, local: data.local, id: element.id, dofs };
  });

  const sparse = buildSparseStiffness(model.nodes.length, connectivity);
  const solve = factorStiffness(sparse, free);
  const caseIds = new Set<string>();
  return {
    backend: 'builtin-fea' as const,
    cases: model.loadCases.map(loadCase => {
      if (!loadCase.id || caseIds.has(loadCase.id)) throw new Error('Invalid or repeated load case ID.');
      caseIds.add(loadCase.id);
      const loads = new Float64Array(dofCount);
      for (const load of loadCase.nodalLoads) {
        const offset = nodeDofs.get(load.nodeId);
        if (offset === undefined || load.components.length !== 6 || !load.components.every(Number.isFinite)) {
          throw new Error('Invalid or disconnected nodal load.');
        }
        load.components.forEach((value, index) => { loads[offset + index] = loads[offset + index]! + value; });
      }
      const displacement = solve(loads);
      const residuals = computeResiduals(sparse, displacement, loads);
      let forceScale = 1;
      let momentScale = 1000;
      loads.forEach((load, i) => {
        if (i % 6 < 3) forceScale = Math.max(forceScale, Math.abs(load));
        else momentScale = Math.max(momentScale, Math.abs(load));
      });
      const normalizedFreeResidual = free.reduce((max, index) => {
        const scale = index % 6 < 3 ? forceScale : momentScale;
        return Math.max(max, Math.abs(residuals[index]!) / scale);
      }, 0);
      if (!Number.isFinite(normalizedFreeResidual) || normalizedFreeResidual > 1e-6) {
        throw new Error('The frame solution failed the free-degree equilibrium check.');
      }
      return {
        id: loadCase.id,
        normalizedFreeResidual,
        nodes: model.nodes.map((node, index) => ({
          id: node.id,
          displacement: Array.from(displacement.slice(index * 6, index * 6 + 6)),
          reactions: node.restraints.map((fixed, dof) => fixed ? residuals[index * 6 + dof]! : 0),
        })),
        members: members.map(member => {
          const localDisplacement = Float64Array.from(member.dofs, (_, index) => {
            const block = index - index % 3;
            const basis = member.basis[index % 3]!;
            return basis.reduce((sum, value, i) => sum + value * displacement[member.dofs[block + i]!]!, 0);
          });
          const forces = member.local.map(row => applyRow(row, localDisplacement));
          return { id: member.id, lengthMm: member.length, startForces: forces.slice(0, 6), endForces: forces.slice(6) };
        }),
      };
    }),
  };
}

