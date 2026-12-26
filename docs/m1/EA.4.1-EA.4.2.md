# EA.4.1 and EA.4.2 | Mixed apartments on one floor

14 December 2026 · PlanCraft · Internal engineering review

**The four-unit example now measures 850, 850, 1,250 and 1,600 sq ft of carpet on each residential floor. All 16 apartment differences are zero.** This closes the measured carpet gap for that example. The layout remains a review draft. The preliminary parking count falls short, several regulatory checks lack evidence and total loading increased.

Automated checks provide engineering design assistance and require verification by a licensed Architect/Engineer before municipal submission.

## What changed

### EA.4.1 | Keep the correct area with the correct apartment

- A request has an area ID, a unit index, a BHK type and its area targets. Each generated apartment on a mixed floor retains its area ID and index. Its record key combines floor ID and area ID. Two buyers requesting the same 850 sq ft remain distinct.
- The assessment joins the request to the local apartment ID, checks the binding and derives its areas from the canonical building. An altered ID, swapped equal-area contracts, a wrong index or unresolved geometry prevents verification. Older documents without the new optional fields retain the legacy path.
- Every residential level gets its own measurement. The typical sheet has one row per contract and links to the corresponding apartments. The area statement has one row per physical apartment. The tests include saving to JSON, reordering the arrays and measuring again. This scope does not include every editor operation.
- Carpet equals usable interior plus internal partition area. Balconies, utility balconies, external and core walls, shafts and common circulation do not earn carpet. The project's private built-up calculation uses the apartment boundary less excluded voids. The distributable common pool equals floor area less voids and private built-up. Each apartment takes a share proportional to its private built-up. Super built-up equals private built-up plus that share. This is the project's accounting convention.
- One square foot equals 92,903.04 mm². Target comparisons use exact arithmetic. A target of 850 requires 78,967,584 mm². A shortfall in one flat cannot be cancelled by excess in another. The calculation retains fractional shares through reconciliation. Rounding is for display.
- Supplied mandatory built-up and super built-up figures still gate delivery. This stage solves carpet geometry and measures the secondary areas. Simultaneously solving all three independent targets belongs to EA.5.

### EA.4.2 | Generate the apartments and core together

1. For eligible rectangular briefs with two through four units, derive private layouts from the exact single-apartment dimensions and the requested mix. Keep up to five choices per apartment, prioritising distinct external spans.
2. Try compatible arrangements around one shared core. Allow one ordering for two units and up to six for three or four. Rank by the existing room penalties and overall spans. Trial up to 24 assembled layouts within the permitted envelope.
3. Build the stair, lift, shaft, lobby, passage and entrance connections. Apply the wall thicknesses at the actual interfaces. Trace the stepped slab and carry the occupied outline into the stilt and terrace. A cut-out between wings cannot be counted as a private room or shared floor. Parking checks use the individual marked bays against this outline.
4. Reconstruct the walls and openings, check conservation and closure, remeasure each unit and check operable windows for the selected living, sleeping, kitchen, bathroom, study and dining rooms. Recheck the finished building after assembly. These checks cannot establish actual daylight levels, ventilation performance or safe egress.
5. The API, browser planning worker and canonical synthesis recognise the new family. An unsupported request can still enter the existing planner. Mandatory misses block a successful area result. A bounded search can run out of candidates even where another design could fit.

The current family uses a central service band, two lift boxes and, for the two-row layouts, a 3,600 mm recess between the opposing bands. The benchmark has two stairs, two lobbies, a short link and four shafts. Its 4BHK uses an open connection between the living and dining zones. These are provisional design choices. The method covers the shared core interfaces in this arrangement. General party-wall redistribution, arbitrary site polygons, custom core placement, staggered balconies, combined basement and stilt mixed stacks, refuge-floor cases and five or six flats are outside this solver.

## R09 | Reproducible four-apartment check

The synthetic brief uses a 48 × 54 m rectangular site, a 12 m road on the north, front/rear/side inputs of 3/2/2 m, a stilt and four residential floors. All four apartments have utility balconies. The test uses generic Maharashtra settings and no supplied finished ground datum. Dimensions in the drawing follow wall centrelines.

| Flats by level | Type | Target | Measured carpet | Private built-up | Common share | Super built-up |
|---|---|---:|---:|---:|---:|---:|
| 101, 201, 301, 401 | 2BHK | 850 | 850 | 1,061.56 | 329.63 | 1,391.18 |
| 102, 202, 302, 402 | 2BHK | 850 | 850 | 1,061.56 | 329.63 | 1,391.18 |
| 103, 203, 303, 403 | 3BHK | 1,250 | 1,250 | 1,524.68 | 473.43 | 1,998.12 |
| 104, 204, 304, 404 | 4BHK | 1,600 | 1,600 | 1,975.43 | 613.39 | 2,588.82 |
| **Each residential floor** | **4 units** | **4,550** | **4,550** | **5,623.23** | **1,746.08** | **7,369.30** |

Figures in sq ft. Totals use unrounded measurements. Individual displayed figures can differ by a hundredth when added. For flat 101, 76,389,169 mm² of usable interior plus 2,578,415 mm² of partitions gives 78,967,584 mm² exactly. On each floor the private areas total 522,414,722 mm² and the shared area is 162,216,000 mm². Together they account for all 684,630,722 mm². Overlap, unassigned area and residual each measure zero. The four floors deliver **18,200 sq ft** of carpet.

### What happened to loading

| Per residential floor | Previous EA.3 rejected candidate | EA.4.2 draft |
|---|---:|---:|
| Carpet by unit in sq ft | 883.44 / 883.44 / 1,243.08 / 1,655.51 | 850 / 850 / 1,250 / 1,600 |
| Exact mandatory targets | 0 of 4 | 4 of 4 |
| Private built-up in sq ft | 5,390.06 | 5,623.23 |
| Common pool in sq ft | 2,023.40 | 1,746.08 |
| Allocable floor area excluding voids in sq ft | 7,413.46 | 7,369.30 |
| Carpet divided by allocable area | 62.93% | 61.74% |
| Super built-up divided by carpet, less one | 58.90% | 61.96% |

The common pool dropped by 277.32 sq ft per floor, or **13.71%**. The private built-up figure grew by 233.17 sq ft. The combined allocable area therefore fell by only **44.15 sq ft** per floor. The earlier draft gave excess carpet overall while undersizing the 3BHK. Correcting those sizes and allocating more area to private walls and outdoor spaces increased overall loading by 3.06 percentage points. The two candidates have different carpet totals, so this comparison cannot establish construction savings.

Use this exact draft as the baseline for a later optimisation. Compare equal targets and the same brief. Track private non-carpet area, shared area, total loading and parking alongside each other. The proposed 20–25% common-area reduction remains open.

## Verification

The verification build ran in a separate workspace. Real loopback HTTP requests exercised the packaged backend with external AI disabled and persistence dependencies stubbed. No production service, account or customer project was needed.

| Test | Result |
|---|---|
| Focused engine, backend and regression tests | 98 passed across 11 files, including 20 new cases |
| Build, lint and type checks | All 37 tasks passed. Additional TypeScript checks covered the affected tests. Bundling emitted chunk size and Pascal dependency warnings. |
| API exercise | 23 requests, 16 review drafts, 7 expected rejections. Both generation route names were exercised. |
| Independent area audit | 64 residential floor instances and 224 apartment records across the successful requests, including repeats. All matched. |
| 3D check | Three projections and GLB exports checked, covering the reference, stepped outdoor slab and unequal storey heights |
| Identity and geometry changes | Reordered records retained identity. Swapped equal-target IDs, a wrong index, a removed partition and a 1 mm wall displacement were detected. |

The independent calculation used the canonical polygons, room and wall coverage, and threshold openings. It used half-millimetre coordinates, point-in-polygon tests, the shoelace formula and integer cross multiplication for the proportional shares. It compared usable interior, partition area, voids, private built-up and exact super built-up against the engine. It also compared each target, the area statement and the carpet amounts used in the parking check. Repetition and the legacy route returned the same area results and apartment assignments.

### Successful target mixes

| Apartments per floor | Carpet requests in sq ft |
|---|---|
| 2 | 850 / 850 · 850 / 1,250 · 550 / 900 |
| 3 | 750 / 850 / 1,250 · 850 / 1,250 / 1,600 |
| 4 | 850 / 850 / 850 / 850 · 850 / 850 / 1,250 / 1,600 · 850 / 900 / 1,250 / 1,600 · 550 / 750 / 950 / 1,800 · 900 / 850 / 1,250 / 1,600 |

The other six successful requests covered omitted utility balconies, alternating utility balconies, unequal storey heights, a repeat, a common per-apartment target and the route alias.

### Rejections

| Input | Observed result |
|---|---|
| Duplicate area ID | HTTP 400 · INVALID_AREA_INPUT |
| One target of 850.000001 | HTTP 422 · AREA_REQUIREMENTS_UNMET |
| Additional mandatory 1,100 sq ft built-up for the first 850 | HTTP 422 · AREA_REQUIREMENTS_UNMET |
| Inconsistent built-up and super built-up pairs | HTTP 422 · AREA_LOADING_CONFLICT |
| Four 12,000 sq ft targets beyond capacity | HTTP 422 · AREA_EXCEEDS_PLOT |
| Roof selected as plinth | HTTP 422 · PLAN_QUALITY_ERROR despite exact carpet |
| Tested ground plus two configuration with no marked parking | HTTP 422 · PLAN_QUALITY_ERROR despite exact carpet |

No rejection returned a deliverable building. The older M1.3 near-miss test used a four-unit carpet brief that the new solver can now satisfy. I added a mandatory 1,100 sq ft built-up constraint to retain the negative test and its rejection assertions. The original carpet-only mix and its swapped order now have separate positive coverage.

### Heights and 3D

The reference elevations are 0, 3,000, 6,000, 9,000, 12,000 and 15,000 mm. The slab assumption is 150 mm. There is no verified plinth height for the reference because finished ground was absent. A separate run with a supplied ground level 450 mm below the selected floor, a 3,000 mm stilt and 3,150 mm residential storeys produced a 450 mm plinth and a 15,600 mm roof elevation.

| Window sill / opening height in mm | Count |
|---|---:|
| 300 / 2,450 | 20 |
| 750 / 2,000 | 44 |
| 900 / 1,200 | 4 |
| 1,050 / 1,650 | 16 |
| 1,500 / 800 | 44 |

The model projection matched all 128 window openings, 147 doors, 40 framed passages and 69 parapet segments. Doors and framed passages were 2,100 mm high. Parapets were 1,100 mm high. Another 19 passage records were open boundaries without a frame. The exported GLB passed container length, version, mesh, node and read-back checks. The comparison verifies transfer of model dimensions. Window fall protection, site levels, structure and other safety decisions still require professional review.

## Why the example must stay under review

The software returned a review draft with a quality score of 96, zero red architectural conflicts, 113 passing rule records and **373 NOT_VERIFIED** records. The latter are checks without a verified result. Regulation, structure and parking remain unresolved. The draft is unsuitable for municipal submission or construction.

| Parking | Preliminary schedule demand | Schedule supply | Marked in the model |
|---|---:|---:|---:|
| Cars | 25 | 11, including 3 surface | 8 |
| Two-wheelers | 44 | 20 | 20 |

The preliminary counts leave gaps of 14 cars and 24 two-wheelers, even counting the three surface spaces. The regulatory assessment supplies no verified demand figure. The stilt-only brief makes the three surface spaces particularly important to reconcile. Driveway and access checks also lack evidence. The API can return a draft with incomplete regulatory inputs. An exact carpet result alone cannot resolve that issue.

## Regression comparison and preservation

| Verification run | Passed | Failed | Skipped | Test files |
|---|---:|---:|---:|---:|
| EA.3 workspace baseline | 2,187 | 16 | 27 | 304 |
| EA.4 workspace | 2,209 | 14 | 27 | 306 |
| EA.3 frontend baseline | 275 | 6 | 0 | 58 |
| EA.4 frontend | 275 | 6 | 0 | 58 |

The workspace added 20 tests. Comparing test names against the previous reports found zero new failures, zero removed tests and zero new skips in either run. The frontend runner logged a WebSocket port conflict but completed all 281 tests. The two runs are separate. The repository is still not fully green.

- Thirteen functional failures remain in the workspace. Two concern the C2_L2 intrusion into a utility area in the RH export cases. One each concerns concept diversity, a six-shape DXF ratio, a frame probe and first-phase generation. Seven concern the social-spine layouts.
- A frame conversion timing assertion measured 610.98 ms against a 500 ms ceiling under the full workload. The first isolated one-worker run of all three performance files passed all 11 tests. The original failed assertion remains in the table.
- Six frontend failures concern CAD workspace rendering, the edit/discipline controls and four shell or post-generation rendering assertions. Their test names all match EA.3 failures.
- A comparison against six EA.3 single-apartment API fixtures reproduced the same measured areas, height audits and decisions. The previously rejected mixed benchmark now returns the measured review draft.

The pre-change snapshot covered 1,969 source entries, 8,076 local data files and 1,885 compiled files. A second hash pass confirmed all 8,076 local data files were unchanged. The build refresh checked 1,875 current outputs across six packages and wrote 52 differences, including ten new files. Old files were retained. The follow-up comparison found zero differences in those 1,875 outputs. The refreshed local backend replayed all 23 API requests and matched the isolated HTTP statuses, error codes, area assessments, regulatory statuses and height audits.

The changes cover 16 source and test files plus this report. The new layout code is in [exact-multi-apartment.ts](../../packages/planning-engine/src/apartment/exact-multi-apartment.ts). The [assessment](../../packages/planning-engine/src/area-assessment.ts), [project solver](../../packages/planning-engine/src/apartment/multi-sheet-apartment-solver.ts), [planning tests](../../packages/planning-engine/src/__tests__/ea4-mixed-area.test.ts) and [API tests](../../packages/backend/src/__tests__/ea4-mixed-api.test.ts) contain the principal checks. Supporting changes cover the shared types, single-apartment geometry, parking measurement, validation, synthesis, backend routes and browser worker. Git HEAD and pre-existing staged content were preserved. No service restart, deployment, external AI call or database migration was performed.

## Review packet and next decision

The local evidence folder beside the repository is `EA4-1214`. The packet `EA4-review.zip` includes this report, the illustrated plan, a GLB, the 224-row measurement CSV, synthetic responses and independent checks. In the extracted packet, running `node checks/check-matrix.cjs` reads the saved synthetic responses and recreates the CSV inside the checks directory. It does not contact an API. The four-apartment reference is scenario T7. The regression comparisons are in `comparison-suite.json` and `comparison-ui.json`. The local changes are recorded separately in `ea4.patch` against the original working tree.

Stop here for review. Before selecting a more efficient shared core, resolve how to reconcile preliminary and physically marked parking and how to handle incomplete regulatory inputs. Protect each exact apartment and compare candidate designs using identical targets, outdoor provisions, access and safety assumptions. EA.4.3 and subsequent milestones have not been started.
