import type { AreaAssessment, Building, Column } from '@ai-floor-planner/core';
import { measureFlatAreaComponents } from '@ai-floor-planner/geometry-engine';
import {
  apartmentBudgetFailure, assessAreas, auditStiltVertical, checkStiltFit, fitStiltHeights,
  fitStiltWindows, hasStiltJambContact, openingConflicts, refineStiltGrid, stiltAlternatives,
} from '@ai-floor-planner/planning-engine';
import {
  analyzeFrame, buildingToFrame, evaluateFrameConnectivity, evaluateStructuralDesign, scoreStructuralDesign,
  type BuildingToFrameOptions, type ConcreteGrade, type SolverBackend,
} from '@ai-floor-planner/structural-engine';

type Options = BuildingToFrameOptions & { solverBackend?: SolverBackend };
type Row = AreaAssessment['rows'][number];
const clear = (row: Row) => row.breakdown?.clearInteriorMm2;
const longest = (b: Building) => Math.max(0,...b.floors.flatMap(f => (f.beams ?? []).map(m =>
  Math.hypot(m.startPoint.x-m.endPoint.x,m.startPoint.y-m.endPoint.y))));
const position = (c: Column) => c.position.x + '/' + c.position.y;

export function isCoordinatedStilt(b: Building) {
  return b.metadata?.tags?.includes('PROVISIONAL_EXISTING_PROFILE') &&
    b.floors.some(f => f.floorUse === 'STILT_PARKING') &&
    !!b.metadata.generationBrief?.areaRequirements;
}

/** Recompute both ledgers. No rounded square feet, totals or cached verdicts
 * are used to authorise a section change. */
export function stiltTrialIssues(b: Building, original: AreaAssessment, trial: AreaAssessment) {
  const errors: string[] = [];
  if (original.outcome !== 'EXACT' || trial.outcome !== 'EXACT' || !original.rows.length ||
      original.rows.length !== trial.rows.length) errors.push('Missing or non-exact apartment ledger.');
  const used = new Set<Row>();
  for (const old of original.rows) {
    const current = trial.rows.find(r => r.floorId === old.floorId && r.unitId === old.unitId);
    if (!current || used.has(current) || current.status !== 'EXACT' || current.request.areaId !== old.request.areaId ||
        current.request.targetCarpetSqFt !== old.request.targetCarpetSqFt ||
        current.measuredMm2.targetCarpetSqFt !== old.measuredMm2.targetCarpetSqFt ||
        current.measuredMm2.targetBuiltUpSqFt !== old.measuredMm2.targetBuiltUpSqFt ||
        !current.breakdown?.exactSuperBuiltUpMm2 ||
        current.breakdown.exactSuperBuiltUpMm2 !== old.breakdown?.exactSuperBuiltUpMm2) {
      errors.push('Area contract changed for ' + old.unitId);
      continue;
    }
    used.add(current);
    const was = clear(old), now = clear(current);
    if (was == null || now == null || !Number.isFinite(now) || !Number.isFinite(was) || now < was) {
      errors.push('Clear interior reduced or unknown for ' + old.unitId);
    }
  }
  const budget = apartmentBudgetFailure(trial, b.metadata.generationBrief?.areaRequirements);
  if (budget) errors.push(budget);
  const p = trial.parking, c = p?.coordination;
  if (p && (p.cars.shortfall == null || p.twoWheelers.shortfall == null)) {
    errors.push('Parking demand is unknown. Specify the local parking context before comparing layouts.');
  } else if (p && (p.cars.shortfall !== 0 || p.twoWheelers.shortfall !== 0)) {
    errors.push('The required parking inventory is incomplete.');
  }
  if (!p || !c || c.status !== 'REVIEW_REQUIRED' || c.belowBeamMm == null ||
      c.belowBeamMm < c.requiredMm || !p.markedIds.length ||
      p.cars.marked !== original.parking?.cars.marked ||
      p.twoWheelers.marked !== original.parking?.twoWheelers.marked ||
      p.connectedIds.length !== p.markedIds.length ||
      c.bays.filter(bay => bay.gateTrial).length !== p.cars.marked ||
      !c.access?.walks.length || c.access.walks.some(w => !w.clear)) errors.push('Parking, access or headroom check failed.');
  return [...new Set([...errors, ...checkStiltFit(b)])];
}

// Cheap rejection before computing the full ledger. Final checks always
// run on every dwelling and on the complete stilt with its actual sections.
function projections(b: Building) {
  return [...measureFlatAreaComponents(b.floors[1]!,true).components.values()].map(c => c.columnProjection.value());
}

function withStack(b: Building, stack: Column, change: Partial<Pick<Column,'width'|'depth'|'orientationDeg'>>): Building {
  return { ...b, floors: b.floors.map(f => ({...f, columns:f.columns.map(c =>
    position(c) === position(stack) ? {...c,...change} : c)})) };
}

const rotate = (b: Building, post: Column) =>
  withStack(b,post,{orientationDeg:((post.orientationDeg ?? 0)+90)%180});

// A single turn may clear the last weak axis but increase the clear-area
// difference. Try a second stack together with it before rejecting the pair.
function* balanceTurns(b: Building, weak: Set<string>) {
  for (const post of b.floors[0]!.columns) {
    if (post.width===post.depth || !weak.has(position(post))) continue;
    const turned=rotate(b,post);
    yield {building:turned, label:'Rotate ' + post.id};
    const prior=projections(turned);
    for (const second of b.floors[0]!.columns) {
      if (second===post || second.width===second.depth) continue;
      const paired=rotate(turned,second);
      if (projections(paired).some((v,i)=>v<prior[i]!)) {
        yield {building:paired, label:'Rotate ' + post.id + ' and ' + second.id};
      }
    }
  }
}

function twinGap(a: AreaAssessment) {
  let gap = 0;
  for (const x of a.rows) for (const y of a.rows) {
    if (x.floorId === y.floorId && x.request.targetCarpetSqFt === y.request.targetCarpetSqFt) {
      gap = Math.max(gap, Math.abs((clear(x) ?? 0)-(clear(y) ?? 0)));
    }
  }
  return gap;
}

function connection(b: Building, options: Options) {
  const frame = buildingToFrame(b,options);
  const audit = evaluateFrameConnectivity(frame);
  return {frame, audit};
}

async function calculate(b: Building, options: Options) {
  const {frame, audit} = connection(b,options);
  const analysis = await analyzeFrame(frame.frame,options.solverBackend ?? 'builtin-fea');
  const result = evaluateStructuralDesign(frame,analysis);
  const rating = scoreStructuralDesign(result,b);
  const joints = result.ductileAudit;
  const longestBeam = result.beams.reduce<typeof result.beams[number] | undefined>(
    (prior,m) => !prior || m.spanM>prior.spanM ? m : prior, undefined);
  const failed = new Set(joints.failingJointNodeIds);
  const weak = frame.columns.filter((m,i) => failed.has(m.startNodeId) || failed.has(m.endNodeId) ||
    result.columns[i]!.dcRatio > 0.92);
  const summary = {
    grade: frame.concreteGrade, backend: analysis.backend, score: rating.totalScore,
    rating: rating.grade, status: result.overallStatus, maxDc: result.maxDcRatio,
    drift: result.maxDriftRatio, failedJoints: joints.failedJointCount, joints: joints.jointsChecked,
    failedJointIds: [...failed], vetoes: rating.vetoGates.filter(g => !g.passed).map(g => g.id),
    crossings: audit.supportPaths.crossingsWithoutNode.length, connected: audit.connected,
    longestSpanMm: longest(b), columns: frame.columns.length, beams: frame.beams.length,
    // The solver's deflectionDc is a span/depth screen, not a computed displacement.
    spanScreen:longestBeam && {id:longestBeam.id,floor:longestBeam.floorName,
      widthMm:longestBeam.widthMm,depthMm:longestBeam.depthMm,spanM:longestBeam.spanM,
      spanDepthDc:longestBeam.deflectionDc,serviceability:'NOT_VERIFIED' as const},
  };
  return {summary,weak, passed: !!frame.sourceSupportIssues && audit.connected &&
    !summary.crossings && result.overallStatus === 'PASS' && rating.vetoFailureCount === 0 &&
    rating.totalScore >= 86 && result.maxDcRatio <= 0.92 && result.maxDriftRatio <= 0.004 &&
    joints.jointsChecked > 0 && !joints.failedJointCount && result.softStoreyAudit.status !== 'FAIL'};
}

type Summary = Awaited<ReturnType<typeof calculate>>['summary'];

/** Read-only comparison. The source model, its loads and its revision are
 * never replaced by a search result. No project or report cache writes. */
export async function studyStilt(b: Building, options: Options, compareGrades = false, compareHeights = false, compareWindows = false) {
  const req = b.metadata.generationBrief?.areaRequirements;
  if (!isCoordinatedStilt(b) || !req || b.floors[0]?.floorUse !== 'STILT_PARKING' ||
      b.floors[1]?.floorUse !== 'RESIDENTIAL' || !b.floors.every((f,i) => f.level === i) ||
      (options.columnType && options.columnType !== 'rectangular_rcc') ||
      (options.framingSystem && options.framingSystem !== 'smrf') ||
      Object.keys(options.upsizedMembers ?? {}).length) {
    return {status:'BLOCKED', issues:['Select a provisional rectangular RCC stilt with an exact area brief.']};
  }
  const before = assessAreas(b,req);
  const conflicts = openingConflicts(b);
  const conflictLabels = new Set(conflicts.map(c => c.message));
  const issues = stiltTrialIssues(b,before,before).filter(m => !conflictLabels.has(m));
  let originalVertical;
  try { originalVertical=auditStiltVertical(b); }
  catch { return {status:'BLOCKED',issues:['Cannot verify the source stair and lift geometry.'],conflicts}; }
  issues.push(...originalVertical.issues);
  if (issues.length) return {status:'BLOCKED',issues,conflicts,originalVertical};
  const source = {...b,metadata:{...b.metadata,areaAssessment:before}};
  let audit: ReturnType<typeof connection>['audit'];
  try { audit = connection(source,options).audit; }
  catch { return {status:'BLOCKED',issues:['Cannot convert the supplied stilt frame. Check the source sections and supports.']}; }
  if (!audit.connected) return {status:'BLOCKED',issues:[audit.unresolvedLoadPath], connectivityAudit:audit};
  const base = await calculate(source,options);
  const trials: {strategy:string; result:Summary; twinGapMm2:number}[] = [];
  const rejected: Record<string,number> = {};
  const reject = (reason:string) => { rejected[reason] = (rejected[reason] ?? 0)+1; };
  const original = projections(source);
  const members = audit.supportPaths.crossingsWithoutNode.filter(x => !x.floorIndex).flatMap(x=>[x.first,x.second]);
  const priorGap = twinGap(before);
  const stats = { screened:0, analysed:0 };
  const common = { baseline:base.summary, originalTwinGapMm2:priorGap, rejected, trials, stats, conflicts, originalVertical,
    originalRiseMm:b.floors[1]!.floorHeight, originalRoofMm:b.floors.at(-1)?.elevationMm,
    originalTreadMm:b.floors[1]!.stairs[0]?.treadDepth, compareGrades, compareHeights, compareWindows };
  const grade = base.summary.grade as ConcreteGrade;
  const grades: ConcreteGrade[] = compareGrades && Number(grade.slice(1)) < 60 ? [grade,'M60'] : [grade];
  const measured = (candidate:Building, refined:boolean) => {
    if (compareWindows) candidate = fitStiltWindows(candidate) ?? candidate;
    if (openingConflicts(candidate).length) {
      if (!compareHeights) {reject('Opening head intersects beam');return;}
      let raised;
      try { raised = fitStiltHeights(candidate); } catch { reject('Stairs cannot be re-established'); return; }
      if (!raised) { reject('Opening or stair geometry cannot be reconciled'); return; }
      candidate = raised;
    }
    try {
      if (refined && hasStiltJambContact(candidate)) { reject('Window jamb touches adjusted support'); return; }
      const vertical=auditStiltVertical(candidate,b);
      if (vertical.issues.length) { reject(vertical.issues[0]!); return; }
      if (vertical.liftBeamContacts>originalVertical.liftBeamContacts) { reject('More lift enclosure overlaps'); return; }
    } catch { reject('Stair and lift geometry cannot be verified'); return; }
    const report = assessAreas(candidate,req);
    const problems = stiltTrialIssues(candidate,before,report);
    if (problems.length) { reject(problems[0]!); return; }
    if (twinGap(report) > priorGap) { reject('Equal-carpet gap increased'); return; }
    return { ...candidate, metadata:{...candidate.metadata,areaAssessment:report} };
  };
  const seen = new Set<string>();
  const candidates: {building:Building;strategy:string}[] = [{building:source,strategy:'Existing stations'}];
  for (const v of stiltAlternatives(source,members)) {
    stats.screened++;
    const trial = v.building;
    const span = longest(trial);
    if (span > base.summary.longestSpanMm) { reject('Longer spans'); continue; }
    const id = JSON.stringify(trial.floors[0]!.columns.map(position));
    if (seen.has(id)) continue;
    seen.add(id);
    let check;
    try { check = connection(trial,options).audit; }
    catch { reject('Frame conversion failed'); continue; }
    if (!check.connected || check.supportPaths.crossingsWithoutNode.length) { reject('Disconnected or crossing'); continue; }
    if (projections(trial).some((v,i) => v > original[i]!)) { reject('Clear interior reduced'); continue; }
    candidates.push(v);
    if (candidates.length >= 9) break;
  }
  candidates.sort((a,d) => Number(a.strategy.startsWith('Wall'))-Number(d.strategy.startsWith('Wall')) ||
    longest(a.building)-longest(d.building));
  type Refinement = NonNullable<ReturnType<typeof refineStiltGrid>>;
  let seed: {building:Building; strategy:string; weak:Column[]; summary:Summary} | undefined;
  // Run the usual search first. A successful comparison must not be replaced
  // by a more invasive fallback. Both paths share the same analysis budget.
  function* attempts(): Generator<{building:Building; strategy:string; moves?:Refinement['moves']},void,undefined> {
    yield* candidates;
    if (!seed || !compareWindows || stats.analysed>=18) return;
    let refined;
    try { refined = refineStiltGrid(source,seed.building,seed.weak); }
    catch { reject('Could not verify the adjusted support grid'); return; }
    if (!refined) { reject('No grid adjustment preserved clearances and usable area'); return; }
    stats.screened++;
    yield {...refined,strategy:seed.strategy.replace(/( \+ resize)+$/, '')+' + adjust grid lines and resize'};
  }
  for (const {strategy,building,moves} of attempts()) {
    if (building===source && members.length) continue;
    const measure = (candidate:Building) => measured(candidate,!!moves);
    const trial = measure(building);
    if (!trial) continue;
    for (const concreteGrade of moves ? [grades[grades.length-1]!] : grades) {
      let active: Building = trial, method = strategy;
      for (let step=0;step<3;step++) {
        if (stats.analysed >= 18) break;
        const check = active===source && concreteGrade===grade ? base :
          await calculate(active,{...options,concreteGrade});
        stats.analysed++;
        const report = active.metadata.areaAssessment!;
        trials.push({strategy:method, result:check.summary, twinGapMm2:twinGap(report)});
        if (!moves && compareWindows && !check.passed && check.weak.length &&
            concreteGrade===grades[grades.length-1] && check.summary.connected && !check.summary.crossings &&
            (!seed || check.summary.failedJoints<seed.summary.failedJoints ||
             (check.summary.failedJoints===seed.summary.failedJoints && check.summary.maxDc<seed.summary.maxDc))) {
          const stacks = new Set(check.weak.map(c=>c.xMm+'/'+c.yMm));
          const weak = active.floors[0]!.columns.filter(c=>stacks.has(position(c)));
          if (weak.length===stacks.size && weak.length<=4) seed={building:active,strategy:method,weak,summary:check.summary};
        }
        if (check.passed) {
          // A rotation is a different stiffness model. Re-run every check
          // and retain it only when the worst equal-carpet gap improves.
          let best = active, selected = check.summary;
          let gap = twinGap(report);
          if (gap > 0) for (const post of active.floors[0]!.columns) {
            if (stats.analysed >= 18) break;
            const turned = rotate(best,post);
            const prior = projections(best), after = projections(turned);
            if (after.some((v,i) => v>prior[i]!) || !after.some((v,i) => v<prior[i]!)) continue;
            const ready = measure(turned);
            if (!ready || twinGap(ready.metadata.areaAssessment!) >= gap) continue;
            const rotation = await calculate(ready,{...options,concreteGrade});
            stats.analysed++;
            trials.push({strategy:'Rotate ' + post.id, result:rotation.summary, twinGapMm2:twinGap(ready.metadata.areaAssessment!)});
            if (rotation.passed) {
              gap = twinGap(ready.metadata.areaAssessment!);
              best = ready;
              selected = rotation.summary;
              method += ' + rotate ' + post.id;
            }
          }
          const accepted = best.metadata.areaAssessment!;
          const changedRise = best.floors[1]!.floorHeight !== b.floors[1]!.floorHeight;
          const windowChanges=best.floors.flatMap((f,i)=>f.windows.flatMap((w,k)=>{
            const old=b.floors[i]!.windows[k]!;
            if (old.width===w.width && old.height===w.height) return [];
            return [{floorId:f.id,openingId:w.id,roomId:w.roomId,wallId:w.wallId,
              sillMm:w.sillHeight,oldWidthMm:old.width,oldHeightMm:old.height,
              widthMm:w.width,heightMm:w.height,oldPosition:old.position,position:w.position}];
          }));
          return {status:'REVIEW_REQUIRED',...common, selected:{strategy:method, ...selected,
            vertical:auditStiltVertical(best,b),windowChanges,gridMoves:moves,
            riseMm:best.floors[1]!.floorHeight, roofMm:best.floors.at(-1)?.elevationMm,
            treadMm:best.floors[1]!.stairs[0]?.treadDepth, openingConflicts:openingConflicts(best),
            review:changedRise ? ['Storey and stair geometry changed. Check treads, landings, overall height, lifts, fire access, jurisdiction and lintel detailing.'] :
              ['Verify the proposed sections, lintel details and site clearances.',
                ...(windowChanges.length ? ['Window sizes changed. Check glazing, ventilation, daylight, guards, hardware and facade detailing.'] : [])],
            twinGapMm2:gap, parking:accepted.parking, areas:accepted.rows,
            floors:best.floors.map(f => ({floorId:f.id,columns:f.columns,beams:f.beams,stairs:f.stairs,
              canonicalStaircases:f.canonicalStaircases,windows:f.windows,
              elevationMm:f.elevationMm,floorHeight:f.floorHeight}))}};
        }
        if (step===2 || !check.weak.length || concreteGrade !== grades[grades.length-1]) break;
        const stacks = new Set(check.weak.map(c=>c.xMm+'/'+c.yMm));
        let next = active;
        for (const post of active.floors[0]!.columns) {
          if (!stacks.has(position(post))) continue;
          for (const [dw,dd] of [[50,50],[50,0],[0,50]] as const) {
            const shape = { width:post.width+dw, depth:post.depth+dd };
            const larger = withStack(next,post,shape);
            if (checkStiltFit(larger,{...post,...shape}).length ||
                projections(larger).some((v,i)=>v>original[i]!)) continue;
            next=larger;
            break;
          }
        }
        if (next===active && check.summary.failedJoints===1 && check.summary.maxDc<=0.92) {
          for (const attempt of balanceTurns(active,stacks)) {
            const ready=measure(attempt.building);
            if (!ready) continue;
            next=ready;
            method += ' + ' + attempt.label;
            break;
          }
        } else if (next!==active) method += ' + resize';
        if (next===active) break;
        const safe = measure(next);
        if (!safe) break;
        try {
          if (!connection(safe,options).audit.connected) { reject('Resizing broke the support path'); break; }
        } catch { reject('Resizing needs a new clearance check'); break; }
        active = safe;
      }
    }
    if (stats.analysed>=18) break;
  }
  const minimumFailed = trials.reduce<typeof trials[number] | undefined>((best,t)=>
    !best || t.result.failedJoints<best.result.failedJoints ||
    (t.result.failedJoints===best.result.failedJoints && t.result.maxDc<best.result.maxDc) ? t : best,undefined);
  return {status:'BLOCKED',...common,issues:[!compareHeights && !compareWindows && conflicts.length
    ? 'Opening heads conflict with beams. No verified alternative at the supplied floor heights.'
    : !stats.analysed && compareHeights && conflicts.length ? 'No trial cleared the openings and stair checks. Review the rejected trials.'
    : 'No trial passed all checks within the search budget.',
    ...(minimumFailed && minimumFailed.result.failedJoints>0 ? [
      'Fewest failed joints in any trial was '+minimumFailed.result.failedJoints+
      ' ('+minimumFailed.result.grade+', max D/C '+minimumFailed.result.maxDc+').'] : [])]};
}
