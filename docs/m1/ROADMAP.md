# Product roadmap v1 • 13 December 2026

## Decision at M1.2

Preserve the canonical Building Model and keep rejected candidates available only for diagnosis. The following are pending acceptance cases. Some supporting features already exist. None of these rows is a claim of completed end-to-end support.

## What should happen next

1. Agree on how per-apartment carpet targets, scope, units and regeneration inputs cross the UI, API and model. Keep seed and revision lineage. Test an 850/850/1250/1600 ft² mixed floor and reject contradictory briefs with actionable explanations.
2. Revalidate the exact final model after every synthesis, repair, optimization and edit. Make the displayed score and download decision use the same revision and evidence. A failed, incomplete or stale mandatory check blocks accepted delivery. Diagnostic drafts stay visibly separate. Include explicit reasons when a site cannot accommodate the brief.
3. Reconcile occupied footprint, room ownership, structural members and analytical connectivity across the direct and application flows. Compare the H, S, arc and plus cases. Confirm genuine negative controls before interpreting improvements. Require per-floor raw area delta below 0.001 mm², independent unassigned and overlap checks, and support continuity.
4. Reconcile foundation quantities and cost with effective groundwater inputs. Treat missing required soil data as unverified. Check load combinations, detailing, cross-artifact quantities, stale revisions and solver evidence. Schedule licensed solver and CAD verification independently.
5. Run the expanded 13-shape × 3-layout × 2-height acceptance matrix only after input and validation semantics are fixed. Publish every failure and unsupported case. These 78 cases remain pending.

## Future product acceptance cases

| ID | User scenario | Evidence required for acceptance |
| --- | --- | --- |
| P01 | A builder uploads a surveyed L-shaped, tapered or concave parcel with multiple street edges. | Preserve the original coordinates, units, orientation, holes and survey provenance. Reject invalid rings. Show the exact buildable polygon and violations. Fit or explicitly decline each footprint. |
| P02 | A builder selects a parcel on a current 3D world map. | Display provider, attribution, coverage and imagery dates. Transform geographic coordinates into a local metric frame with a round-trip tolerance. Require survey confirmation for legal boundaries. Keep the editable building aligned with terrain and setbacks. |
| P03 | An architect imports IFC, DXF, PDF or an image. | First validate units and floor registration, identify missing semantics and ask for confirmation where ambiguous. Use authoritative vector or reviewed geometry for the canonical model. Trace imported elements through 2D, 3D, BIM, structure and export. Preserve the original and show a change preview. |
| P04 | A user selects country, state, city and responsible authority. | Resolve versioned, licensed, applicable regulations including amendments. Confirm what the requested UDC, NPC and ISCO labels mean before encoding them. Record inputs and rule citations for UDCPR, NBC and applicable IS standards. Missing jurisdiction or evidence blocks a verified outcome. Test exact thresholds and effective dates. |
| P05 | The brief requests one, two or more lifts and different flat sizes. | Check lift count, accessible routes, fire requirements, shaft continuity, parking impacts, core occupancy, area and feasibility on every floor. Report actual carpet area and deviation per unit, including R09. |
| P06 | Every flat needs a perimeter living room, ventilation, usable windows, daylight and Vastu preferences. | Measure actual exterior or compliant open-to-sky exposure, ensure openings connect to valid space and quantify sunlight with orientation and obstructions. Check adjacent flats and the courtyard case. Report Vastu preferences separately from mandatory rules. |
| P07 | A builder provides a facade description, reference photograph or elevation drawing. | Match the requested style while preserving real openings, balconies, egress and structure. Record accepted overrides and reject facade changes that invalidate the model. |
| P08 | A user navigates a furnished interior or the full building on integrated graphics. | Track first useful frame, frame-time distribution under motion, memory, draw calls and input lag. Inspect door swings, clear paths, objects outside walls and floating assets. Verify floor switching, selection, undo, autosave and reopening on low and high hardware tiers. |
| P09 | An engineer compares design alternatives or revises a saved building. | Show a revision diff, rerun affected checks, invalidate stale reports and compare materials, cost and embodied carbon using explicit input sources and uncertainty. Require human review before release. |

Automated checks provide engineering design assistance and require verification by a licensed Architect/Engineer before municipal submission.
