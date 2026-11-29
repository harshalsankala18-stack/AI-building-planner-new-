
import type { StructuralProject } from '@ai-floor-planner/core';
import type { FrameModel, Vector6 } from './ts-fea-solver.js';

/** Carry reviewed physical inputs across the boundary in N and mm. */
export function reviewedProjectToFrame(project: StructuralProject): FrameModel {
  if (project.reviewStatus !== 'ENGINEER_APPROVED_FOR_ANALYSIS') {
    throw new Error('The structural project must be approved for analysis.');
  }
  if (project.slabs.length) {
    throw new Error('This linear frame solver requires a frame-only model. Supply an approved nodal load representation for slab effects.');
  }
  if (project.loadCases.some(loadCase => loadCase.selfWeightMultiplier !== 0)) {
    throw new Error('Include self-weight in the reviewed nodal loads and set each automatic self-weight multiplier to zero.');
  }

  const materials = new Map(project.materials.map(material => [material.id, material]));
  const loadCases = project.loadCases.map(loadCase => ({
    id: loadCase.id,
    nodalLoads: loadCase.nodalLoads.map(load => ({
      nodeId: load.nodeId,
      components: [...load.forceN, ...load.momentNmm] as Vector6,
    })),
  }));
  const casesById = new Map(loadCases.map(loadCase => [loadCase.id, loadCase]));
  const combinations = project.loadCombinations.map(combination => ({
    id: combination.id,
    nodalLoads: combination.terms.flatMap(term => {
      const loadCase = casesById.get(term.loadCaseId);
      if (!loadCase) throw new Error('A load combination references an unknown load case.');
      return loadCase.nodalLoads.map(load => ({
        nodeId: load.nodeId,
        components: load.components.map(component => component * term.factor) as unknown as Vector6,
      }));
    }),
  }));

  return {
    nodes: project.nodes.map(node => ({ id: node.id, positionMm: [node.xMm, node.yMm, node.zMm], restraints: node.restraints })),
    elements: [...project.columns, ...project.beams].map(member => {
      const material = materials.get(member.materialId);
      if (!material) throw new Error('A frame member references an unknown material.');
      return {
        id: member.id, start: member.startNodeId, end: member.endNodeId,
        widthMm: member.section.widthMm, depthMm: member.section.depthMm,
        elasticModulusMpa: material.elasticModulusNPerMm2, poissonRatio: material.poissonRatio,
        localAxisAngleDeg: member.localAxisAngleDeg,
      };
    }),
    loadCases: [...loadCases, ...combinations],
  };
}

