import {
  evaluatePlotShapeFeasibility,
  Direction,
} from "@ai-floor-planner/core";
import {
  useStudioStore,
  type BhkType,
  type WizardState,
} from "../../../stores/useStudioStore";
import { resolveIntakePlot } from "../../../services/intake-plot";

export function wizardFeasibility(wizard: WizardState) {
  return evaluatePlotShapeFeasibility({
    ...resolveIntakePlot(wizard),
    buildingShape: wizard.buildingShape,
    flatsPerFloor: wizard.flatsPerFloor,
    units: (Object.keys(wizard.bhkCounts) as BhkType[]).flatMap((bhkType) =>
      Array.from({ length: wizard.bhkCounts[bhkType] }, () => ({ bhkType })),
    ),
    includeStudyRoom: wizard.includeStudyRoom,
    includeSeparateDining: wizard.includeSeparateDining,
    roadAccessSides: [Direction[wizard.roadFacing]],
  });
}

export function ShapeFeasibilityPanel({
  result,
}: {
  result: ReturnType<typeof wizardFeasibility>;
}) {
  const { updateWizard } = useStudioStore();
  const m = result.mathBreakdown;
  return (
    <section
      data-testid="intake-feasibility-panel"
      aria-live="polite"
      className={
        "mt-3 rounded-xl border p-3 text-xs space-y-1 " +
        (result.feasible
          ? "bg-emerald-50 text-emerald-950"
          : "bg-amber-50 text-amber-950")
      }
    >
      <strong>{result.feasible ? "Plot fits the program" : result.code}</strong>
      {!result.feasible && (
        <p>
          {result.reason} Minimum {m.requiredWidthM} × {m.requiredDepthM} m.
          Available {m.availableWidthM} × {m.availableDepthM} m.
        </p>
      )}
      <p>
        Required {m.requiredFloorAreaSqm} m² · Available{" "}
        {m.availableShapeFloorAreaSqm} m²
        {m.shortfallSqm > 0 && ` · Shortfall ${m.shortfallSqm} m²`}
      </p>
      {result.advisories.map((note) => (
        <p key={note}>{note}</p>
      ))}
      {result.suggestedFixes.map((fix) => (
        <button
          key={fix.id}
          type="button"
          className="mr-2 mt-1 rounded border px-2 py-1"
          data-testid={"feasibility-fix-btn-" + fix.id}
          onClick={() =>
            updateWizard({
              plotWidthM: fix.plotWidthMm / 1000,
              plotDepthM: fix.plotDepthMm / 1000,
              buildingShape: fix.buildingShape,
            })
          }
        >
          {fix.label}
        </button>
      ))}
    </section>
  );
}
