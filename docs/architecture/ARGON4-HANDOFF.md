# ARGON4 · engineering handoff

**Work in progress. Release remains blocked.** This checkpoint builds on revision f3bffcc7387691a17f7925be2821b39c73f7df22. No cloud, production, billing or external provider calls were required. The local output folder is `../outputs/argon4-review-f3bffcc` relative to the nested repository. Links into the outputs folder refer to the local review machine. Generated exports, browser captures, and run logs are excluded from version control. The reproduction commands below generate local evidence. See [progress and earlier runs](ARGON4-PROGRESS.md), [the frozen brief](arc-v1.json) and [reference rights](ARGON4-REFERENCE-REVIEW.md).

## What changed and what can be trusted

The original Curved / Arc thumbnail drew curves. The residential solver divided rectangular bays around a spine. The API returned HTTP 200 with zero oblique room edges across six typical floors. The new automatic Arc path sizes a circular band, maps rooms into radial bays, reserves open courts, fits a shared gallery and places stairs and lifts. Geometry now comes from the apartments. It is still an opt-in path. A common sampler fixed different last bits in Chromium and Node without changing the tolerance used to compare results.

| Milestone | Status | Evidence and limits |
|---|---|---|
| 1 · Family geometry | Partial | One 60 × 50 m automatic control per family matched between backend handler and browser worker. Further shape fidelity, six-home bays, stilt access and exact native Arc remain open. A legacy exact request does not prove a native crescent. The unflagged workflow remains available. |
| 2 · Parcel | Partial | CSV, geographic GeoJSON and supported straight DXF paths, metadata and holes, survey edit history, width conflict rejection, parcel checks after local synthesis. Browser reloaded six outer vertices and one hole, and refused stale malformed input. Local placement uses rigid transforms. Full survey corpus, arbitrary CRS, curved survey entities, irregular packing and end-to-end site export parity remain open. |
| 3 · Alternatives | Partial | New projects can compare and pin, replace without losing usable originals, apply a server snapshot, detect conflicts and replay idempotently. Four Arc options passed the current difference rule on shared circulation. Their dwelling zoning stayed the same. Most families still produce one qualifying option. In-process batches are session scoped and expire after 30 minutes before selection. Distributed persistence, crash recovery of pending options and comprehensive cancel timing are open. |
| 4 · Society | Partial | Browser massing study with editable tower settings, locks, undo, four pattern searches, route widths and facade segments. Three towers, six approaches and 18 surface bay reservations survived save, reload and JSON export. 72 homes is programme arithmetic. Generate still creates one building. Detailed tower models, shared accounting, amenities, podiums, bridges, road turns, actual lobby-to-lobby connectivity, parking demand and coordinated exports are open. |
| 5 · References | Partial | Original patterns support Arc core retrieval. A local SQLite tool and metadata registers cover reviewed research sources. No external geometry was imported for generation. The rights-cleared, architect-reviewed corpus, leakage-safe evaluation and optimisation study remain blocked on evidence and review. |

## Controls by family

Each four-flat control below is one deterministic automatic generation on a rectangular site at seed 1. Handler means the backend generation function. Worker means an offline Chromium worker. Both used six residential floors. Pass means a qualified preview and agreement on the sampled geometry fields. It never means construction approval. The three- and six-flat columns are earlier AN diagnostics on that same site and seed. Only three-flat Rectangle and Arc were subsequently replayed against AS in both runtimes. A rejection at one seed only describes the bounded search.

| Shape | Four-flat handler / worker | Three-flat sample | Six-flat sample | Approx. overlap | Edge p95, both directions in mm |
|---|---|---|---|---:|---:|
| rectangular | Pass / pass | Qualified | Kitchen window | 0.941 | 9,000 / 330 |
| t_shape | Pass / pass | Qualified | Stair width | 0.876 | 5,703 / 1,600 |
| u_shape | Pass / pass | Qualified | Bedroom window | 0.814 | 3,380 / 2,394 |
| h_shape | Pass / pass | Qualified | Living window | 0.912 | 6,853 / 1,330 |
| l_shape | Pass / pass | Qualified | Dining window | 0.760 | 7,840 / 4,540 |
| cruciform_plus | Pass / pass | Stair width | Building checks | 0.773 | 7,593 / 2,992 |
| curved_arc | Pass / pass | Qualified | Insufficient frontage | 0.805 | 6,853 / 1,974 |
| c_shape_courtyard | Pass / pass | Placement rejected | Building checks | 0.733 | 3,988 / 3,492 |
| o_shape_donut | Pass / pass | Living window | Bedroom window | 0.865 | 4,238 / 3,088 |
| s_shape_serpentine | Pass / pass | No marked stalls | No marked stalls | 0.796 | 7,288 / 4,097 |
| butterfly_pinwheel | Pass / pass | Stair continuity | Bath opening | 0.750 | 4,230 / 4,230 |
| y_shape_triwing | Pass / pass | Stair tread | Living window | 0.969 | 6,413 / 12 |
| triangle_wedge | Pass / pass | Quality 44 | Placement rejected | 0.880 | 9,700 / 2,553 |

The red sketch in [the overlays](../../../outputs/argon4-matrix/models-13bc161b7e449f99/shapes.png) is a feasibility diagnostic. Most families use the achieved box. Arc uses its survey envelope. These are approximate samples comparing the union of rooms with the sketch before court and core allowances. All but Y miss the 0.95 overlap hypothesis. All 13 miss 150 mm in at least one sampled direction. The diagnostic also picks up internal void edges. It cannot certify an intended contour or justify relaxing a threshold. Establish reviewed role-specific targets, including planned voids and core projections, and retain the current measurements as a baseline.

[312 dwelling rows](../../../outputs/argon4-matrix/models-13bc161b7e449f99/apartments.csv) · [audit](../../../outputs/argon4-matrix/models-13bc161b7e449f99/checks.json) · [worker replay](../../../outputs/argon4-review-f3bffcc/worker-as.log) · [geometry diagnostics](../../../outputs/argon4-matrix/models-13bc161b7e449f99/shapes.json)

- Each of 312 automatic rows was reconciled with components, boundary area and allocation. The audit found 780 bedrooms with hosted operable openings and matched 2,892 SP/WP endpoints. These checks do not prove daylight, pipe clearance or full stack functionality. All 13 regulatory results were NOT_VERIFIED.
- The hints of 850 and 1,250 ft² in this automatic fixture are not exact targets. Arc seed 1 first-floor carpets measured 1,331.41, 1,194.62, 1,461.72 and 1,602.44 ft². Treat this sizing divergence as an open design issue. The separate exact-wing regression suite is the exact-mode evidence. It does not cover every parcel or native Arc. Do not turn a hard target into a hint.
- The reviewed Arc stilt has no marked car spaces and one two-wheeler. Earlier Y parking protection reduced 16 markings to 12 to avoid illegal cuts in the geometry. Society ground reservations cannot be added to a tower's verified supply. Turning, drop-off, pedestrian crossing conflicts, shared frontage, accessible spaces, local regulations and fire access need independent verification.

## Evidence, repeatability and remaining cases

[Arc comparison before and during repair](../../../outputs/argon4-review-f3bffcc/comparison.png) · [four previews](../../../outputs/argon4-review-f3bffcc/webAS/arc-options.png) · [reopened](../../../outputs/argon4-review-f3bffcc/webAS/reload.png) · [CAD](../../../outputs/argon4-review-f3bffcc/webAS/CAD.png) · [3D](../../../outputs/argon4-review-f3bffcc/webAS/3D%20Building.png) · [survey](../../../outputs/argon4-review-f3bffcc/webAQ/survey.png) · [study](../../../outputs/argon4-review-f3bffcc/webAQ/society.png) · [site JSON](../../../outputs/argon4-review-f3bffcc/webAQ/site-snapshot.json)

- Server SHA-256 570F7D7FDA5D11F80592F8BA0E2CBF02AEF00F6024603E211FEBC08F72937AF7. Browser app index-B_EgeboB.js. Planning worker SHA-256 D87E0008E224286B928776313987547883D905222C05437C70A41CD2F1773605. AS adds canonical gallery parapets. AP and AQ evidence predates this change. Build warnings remain around Three/WebGPU imports, annotations and chunk size. IFC rendering in that path remains unverified.
- AP passed 249 core, 132 geometry, 91 targeted planning including 52 exact wing, and 25 targeted backend tests. AQ society passed 21 tests including four additional parking checks. Do not add overlapping suites. AS passed the six Arc regressions including 1,200 mm project and 1,100 mm default parapet heights, the planning and orchestration dependency build, frontend production build, targeted lint and the expanded 15-control worker comparison. Five AQ package type checks passed after correcting a readonly polygon type. Targeted TypeScript lint, diff whitespace checks and seven script tests were exercised. Full monorepo regression and live-provider billing were not tested. The earlier operational logs remain dated evidence only.
- AS isolated UI selected C (seed 3, revision 1). The preview and cold reload geometry matched 5376999351e1ef6c67dac8ceea0a3d8e5d6b671a1a584a3d83e4fbcb2a543f90 with exact equality of the floor arrays. Four stale inputs returned 409, two retries stayed at revision 1, and a different session received 404. IFC returned 422 STRUCTURAL_DESIGN_DEFERRED. See uiAS.log. [Eight-sheet DXF](../../../outputs/argon4-review-f3bffcc/webAS/stack.dxf), [PDF](../../../outputs/argon4-review-f3bffcc/webAS/stack.pdf) and [GLB](../../../outputs/argon4-review-f3bffcc/webAS/stack.glb) were exported from that saved revision. The slab readback passed 8/8. PDF generation did not verify every printed label. The GLB contains 11,129 meshes. Option C went from 168 missing gallery wall nodes on AQ to 168/168 present on AS. [Binary readback](../../../outputs/argon4-review-f3bffcc/gallery-as.log) measured a maximum wall extent error of 0.00222 mm. The prior AQ full UI replay also exercised six duplicate replacement attempts, retaining four selections. See review-aq.log. Site workflows are from AQ, including a retry after server readiness. See siteAQ2.log.
- Gallery review identified 246 unguarded edges in the old seed-1 family controls. The first repair left zero-height values in S and Triangle. The height check blocked both, so the revised builder assigns the project value to the actual wall. The AS audit observed 156 Arc, 84 S and 6 Triangle edges with no exposed-edge findings. This covers the tagged residential gallery subset. Roof and other untagged edges need review. All 312 automatic carpet and built-up deltas were below 0.001 mm². S common allocation changed by 0.0030925 ft² per floor. Per-home super built-up area changed by up to 78.137 mm² on S, matching the new common allocation. This is a change from the prior model. All 200 stair records and 4,436 door and 2,760 window placements remained consistent. See [comparison data](../../../outputs/argon4-review-f3bffcc/comparison-as.json).
- Checkpoint at 2026-12-26 20:33 local. Digest 13bc161b7e449f99 completed 44/702 briefs, 658 pending. Counts for zero, one, two, three and four options were [0, 40, 0, 0, 4]. Four-option sets with shared core changes only numbered 4. Accepted shape-label discrepancies 0. First qualifying result p50/p95 7.26/27.01 s, whole search 33.07/99.03 s. Peak runner RSS 377.2 MiB. 190 handler calls and 95 simulated completions. Current rows are an ordered prefix of the matrix, with no claim of representative performance.
- [Active rows](../../../outputs/argon4-matrix/matrix-13bc161b7e449f99.jsonl) · [pending IDs](../../../outputs/argon4-matrix/matrix-13bc161b7e449f99.jsonl.remaining.json) · [report at last refresh](../../../outputs/argon4-matrix/matrix-13bc161b7e449f99.jsonl.summary.json). The runner invokes generation handlers directly with deterministic and controlled provider paths. The stub is not live Gemini. The 702 cases are not 702 browser sessions. Each primary brief has up to six attempts. Secondary successes may be reused within the run. The 13 positive controls are a defined subset. There is no independently certified feasibility denominator. Do not extrapolate performance from concurrent local testing to production or merge old digests.

## Review and reproduction

Use the nested Git root, installed workspace dependencies and local Playwright Chromium. Build dependencies in order. The harness needs the existing CAD and Pascal Studio distributions. Use a new output directory for a clean frontend build.

~~~powershell
pnpm --filter @ai-floor-planner/core build
pnpm --filter @ai-floor-planner/geometry-engine build
pnpm --filter @ai-floor-planner/constraint-engine build
pnpm --filter @ai-floor-planner/planning-engine build
pnpm --filter @ai-floor-planner/ai-orchestration build
$env:VITE_NATIVE_CRESCENT='1'
$env:VITE_PLAN_COMPARISON='1'
$env:VITE_SERVER_PLAN_BATCH='1'
$env:VITE_SOCIETY_STUDY='1'
$app = Join-Path (Resolve-Path ..) ('argon4-web-' + [guid]::NewGuid())
pnpm --filter @ai-floor-planner/frontend exec vite build --outDir $app
node scripts/argon4-browser-review.cjs $app all
node scripts/argon4-matrix.mjs --families
node scripts/argon4-report.mjs 13bc161b
~~~

Use the printed review output directory to run `node scripts/argon4-arc-sheet.mjs <review-directory>` and `node scripts/argon4-gallery-glb.mjs <review-directory>/reopened.json <review-directory>/stack.glb`. The second test reads binary mesh positions in metres and compares them with the selected wall geometry in millimetres.

The review harness launches its own temporary server on loopback with ARGON_PLAN_BATCH=1, captures output in a new sibling directory and closes its own server. For only the site workflow, replace all with site. For the comparison workflow, use arc. Run `node scripts/argon4-matrix.mjs --full` only if the runner for that digest has stopped. It resumes completed rows for that digest. Refresh the report with the emitted digest after rebuilding. For the four-flat captures, run `node scripts/argon4-audit-captures.mjs <model-dir>`, then `node scripts/argon4-overlays.mjs <model-dir>` and `node scripts/argon4-worker.cjs <model-dir> <app-dir> <new-output-dir>`. The audit expects exactly 13 capture files.

1. In the isolated local review go to New Project and choose demo credentials. Choose Curved / Arc, 60 m by 50 m, north road 12 m, front setback 3 m and remaining setbacks 2 m. These are fixture inputs. Use six typical floors with stilt, four homes per floor, two each of 2BHK and 3BHK with utilities, Automatic sizing and deferred structure.
2. Generate, compare the four options, switch to stilt, return to floor one and enlarge option C. Inspect room spans and both ends of the gallery. Pin C and try replacing the others. Duplicate results must leave the originals available. Choose Use this plan. Inspect the saved revision in Studio. Reload the project via its URL and compare the saved plan with C.
3. Inspect CAD and 3D Building. Check DXF, PDF and GLB against the reopened project. IFC must remain unavailable while structure is deferred.
4. In a separate new project try the gated society study on a 210 × 170 m site. Set three buildings with Rectangle, H and Arc footprints. Move B by 0.5 m in X. Try undo, redo, lock, layers and 18 surface spaces. Save locally, reload and export JSON. A 350 m offset must block saving. Edit the parcel separately and confirm a saved study needs review when the site changes.

## Review boundaries and rollback

No schema migration, new runtime library, production deployment or commit. The optional SQLite index is local. New brief and wizard fields are optional. Keep the two original untracked Supabase folders intact. Review server selection and persistence separately from geometry, survey and furniture, then inspect study UI, research metadata and harnesses. See [file inventory](ARGON4-CHANGES.txt).

For a feature rollback, unset the four VITE variables, rebuild the frontend and unset ARGON_PLAN_BATCH on the review server. Shared solver and exporter corrections remain active. For full rollback retain this workspace and its generated revisions, then build the baseline revision in a separate worktree with a separate store. Never overwrite a newer project with a legacy file. Preserve the original workspace for a selective patch review.

Automated checks provide engineering design assistance and require verification by a licensed Architect/Engineer before municipal submission.

## 2D kit implementation
See [the V2 progress log](ARGON4-2D-V2-PROGRESS.md) for survey V, option search, replay commands and open verification. Partial. Recheck the restored four-core Arc review before declaring closure.
