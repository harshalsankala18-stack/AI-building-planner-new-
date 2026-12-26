# SP2 | Entrance, parking and provisional frame coordination

PlanCraft AI · 14 December 2026 · Local engineering review

**The reference floor retains exactly 850, 850, 1,250 and 1,600 sq ft of carpet.** The entrance now reaches two lifts and two stairs. Loading falls to 49.484%. The building remains a review draft. Each main example has coordination status `REVIEW_REQUIRED` and regulatory status `NOT_VERIFIED`.

Automated checks provide engineering design assistance and require verification by a licensed Architect/Engineer before municipal submission.

## What to open

In Stage 3 select the carpet targets, choose **Check a provisional frame against stilt parking** and enter the stilt rise. The existing setting remains opt-in. The API fields are `structuralLayoutMode` set to `PROVISIONAL_EXISTING_PROFILE` and `stiltHeightMm`. Check the area report, floor reconciliation and parking details. The report shows the gate and entry direction for each car, the entrance run, known ground difference, turning checks and post projections. Older reports can omit these fields.

The trials use a rectangular 48 × 54 m synthetic site with a 12 m road to the north, conventional stilt-only parking, four residential floors and a framed roof enclosure. The matrix uses 3,000 mm residential storeys and a 3,150 mm stilt. The wizard uses its own 3,150 mm typical storeys. The regulatory inputs select a non-congested municipal corporation, Pune/PCMC/Thane parking factors and two-way drive operation. No site survey, structural certification or municipal clearance is implied. Other orientations, irregular plots, basements and mechanical parking are outside this test.

## T7 reference floor

The same targets repeat on each of the four residential floors. Each value below is in sq ft per apartment. Rounding is for display. The audit uses 92,903.04 mm² per sq ft.

| Measurement | Flat 1 | Flat 2 | Flat 3 | Flat 4 |
|---|---:|---:|---:|---:|
| Requested carpet | 850 | 850 | 1,250 | 1,600 |
| Measured carpet | 850 | 850 | 1,250 | 1,600 |
| Error in mm² | 0 | 0 | 0 | 0 |
| Interior before columns | 822.246 | 822.246 | 1,205.852 | 1,542.165 |
| Internal partitions | 27.754 | 27.754 | 44.148 | 57.835 |
| Columns projecting into interior | 2.720 | 1.033 | 5.437 | 6.883 |
| Clear interior after columns | 819.527 | 821.214 | 1,200.415 | 1,535.282 |
| Exclusive outdoor area | 133.757 | 133.757 | 176.462 | 248.286 |
| Built-up | 1,052.052 | 1,052.052 | 1,511.107 | 1,953.859 |
| Allocated common area | 232.820 | 232.820 | 334.409 | 432.390 |
| Super built-up | 1,284.871 | 1,284.871 | 1,845.515 | 2,386.249 |

The existing contract includes the internal partition area in carpet. The two 850 sq ft apartments each measure exactly 78,967,584 mm². Their clear interiors differ by 1.687 sq ft, up from 1.000 sq ft in SP1. All four have slightly more post projection than before. Clear interior excludes the union of posts in room cells, avoiding double deductions at walls and overlaps. Furniture, finishes and operating clearances can reduce usable space further. No apartment absorbs another's carpet error.

Built-up follows each apartment boundary after removing net voids. The common pool is the remaining allocable floor area and is shared proportionally to built-up area. The area oracle rebuilds the ledger from room polygons, walls, internal thresholds, voids and column footprints in integer half-millimetre coordinates. It verifies fractional allocations by cross-multiplication. Exact carpet is a measurement under this software convention. Local legal definitions and sale documentation require professional review.

| Per residential floor | SP1 | SP2 | Change |
|---|---:|---:|---:|
| Carpet, sq ft | 4,550 | 4,550 | 0 |
| Built-up, sq ft | 5,642.938 | 5,569.069 | −73.869 |
| Common, sq ft | 1,356.793 | 1,232.438 | −124.355 |
| Allocable super built-up, sq ft | 6,999.731 | 6,801.507 | −198.224 |
| Loading | 53.840% | 49.484% | −4.357 percentage points |
| Carpet efficiency | 65.002% | 66.897% | +1.894 percentage points |
| Stilt columns / beams | 37 / 39 | 42 / 43 | +5 / +4 |
| Longest stilt beam, mm | 13,071 | 8,221 | −4,850 |
| Cars / two-wheelers | 14 / 20 | 14 / 20 | Unchanged |

Loading is 100 × (allocable area ÷ carpet − 1). The new floor uses 23.493 sq ft less than the 6,825 sq ft ceiling at 50%. A mandatory 50% cap passes T7. A 48% cap returns HTTP 422 with no building. The existing exact-area checks still apply to explicit built-up and super built-up targets.

The smaller common core and revised courts account for only part of the saving. The chosen balcony and utility strips are 1,650 mm deep instead of 1,800 mm. Measured exclusive outdoor area changes from 765.388 to 692.262 sq ft. The original outdoor depth remains a candidate. A project requiring a fixed minimum depth needs that constraint checked separately. Across four residential floors the total carpet stays at 18,200 sq ft. The common-area reduction is 497.422 sq ft. These reductions do not imply extra saleable area or a cost saving.

## Access and structure

- A dedicated 1,800 mm north walk and gate align with the new entrance. The single-stair two-flat case uses an offset riser beside the entrance landing. The larger core groups the north service risers beside the stair. In T7 the foyer measures 1,800 × 4,346 mm. It has a 1,200 mm exterior opening and a 1,500 mm internal connection. Each lift has a 1,050 mm threshold. The stilt stair passages are 1,200 mm wide.
- A 900 mm test envelope reaches each lift and stair threshold. Independent replay checks all 40 routes and 27 separate 1,500 mm turning squares against room extents, columns and wall strips at the recorded openings. These are geometric test dimensions. Open lobby thresholds do not demonstrate that fire doors or smoke separation are adequate.
- T7 has a 21,582 mm gate-to-door run. The dedicated pedestrian zone still shares zero direct frontage with the stilt because the path crosses the 6,000 mm vehicle aisle and continues through a recess. The drawing marks this conflict. The ground datum is missing in the main cases. The software reports an unknown rise and unverified gradient. A separate −450 mm ground input produces a 450 mm rise, still unverified. No accessible ramp, door swing, kerb treatment or protected crossing has been proven.
- All 245 marked bays have direct approaches. The 106 cars have recorded gate-to-bay trials. The 139 two-wheelers have straight approach checks only. The synthetic car is 4,400 × 1,800 mm with a 4,100 mm rear-axle radius and 900 mm rear overhang. The search checks padded one-degree poses and full straight sweeps. The replay reconstructs the curves at half-degree steps and checks oriented rectangles independently. Thirteen routes use a second turn. Of 106 gate entries, 82 are forward and 24 reverse. In T7, C-1 and C-7 require a reverse gate entry. Withdrawal retraces the path. Gate names alone do not establish legal directions. A one-way operation, street turn, queue or simultaneous pedestrian movement can change the result.
- Twenty straight 2,500 × 8,000 mm emergency-vehicle test envelopes fit from a gate into the corresponding side drive. The return reverses the same line. The test does not establish actual fire-appliance turning, staging, pavement capacity, access around the building, service clearance or local fire approval.
- The provisional grid ranks actual generated beams and rejects disconnected stacks or a wing without an interior support station in its bounding span. This last check is a coarse coverage test. Shorter spans in some cases cost additional columns. No section was reduced to make a parking conflict disappear. The comparison covers geometry and connectivity. Load paths, foundation design, frame analysis, deflection, punching, reinforcement, wind and seismic capacity remain open engineering work.

The parking screen uses the 2,400 mm below-beam criterion and checks manoeuvring space separately, informed by [Maharashtra UDCPR §8.1, PMRDA compilation updated 30 January 2025](https://www.pmrda.gov.in/wp-content/uploads/2025/03/UDCPR-Updated-30.01.25-with-earlier-provisions-corrections.pdf#page=167). Confirm the applicable authority and later amendments for a real site. In T7 the modelled deepest stilt beam is 650 mm. These wizard trials retain the requested stilt levels and the sixteen exact carpet rows.

| Stilt rise | Below beam | Shortfall | API result |
|---:|---:|---:|---|
| 3,000 mm | 2,350 mm | 50 mm | 422, blocked |
| 3,049 mm | 2,399 mm | 1 mm | 422, blocked |
| 3,050 mm | 2,400 mm | 0 | 200, review draft |
| 3,150 mm | 2,500 mm | 0 | 200, review draft |

The 3,050 mm case has no geometric margin for additional obstructions. The 3,150 mm result has 100 mm before services, finishes and construction allowances. Neither result verifies final headroom on site.

## Ten coordinated cases

| Case | Targets in sq ft | SP1 → SP2 loading | Longest stilt beam, m | Cars / two-wheelers |
|---|---|---:|---:|---:|
| T1 | 850 + 850 | 78.56 → 78.56% | 10.600 → 7.074 | 4 / 8 |
| T2 | 850 + 1,250 | 71.10 → 71.10% | 10.600 → 10.600 | 6 / 8 |
| T3 | 550 + 900 | 98.18 → 91.44% | 9.224 → 10.600 | 6 / 8 |
| T4 | 750 + 850 + 1,250 | 71.15 → 65.24% | 10.282 → 7.088 | 8 / 13 |
| T5 | 850 + 1,250 + 1,600 | 60.36 → 55.39% | 13.072 → 7.313 | 10 / 13 |
| T6 | 850 × 4 | 62.97 → 57.90% | 6.875 → 7.974 | 11 / 17 |
| T7 | 850 + 850 + 1,250 + 1,600 | 53.84 → 49.48% | 13.071 → 8.221 | 14 / 20 |
| T8 | 850 + 900 + 1,250 + 1,600 | 53.28 → 48.97% | 13.071 → 8.600 | 15 / 17 |
| T9 | 550 + 750 + 950 + 1,800 | 66.50 → 57.62% | 6.300 → 11.350 | 17 / 17 |
| T10 | 900 + 850 + 1,250 + 1,600 | 53.28 → 48.97% | 8.866 → 12.100 | 15 / 18 |

All 128 apartment rows have zero carpet error. Loading improved in eight cases and stayed unchanged in two. Only T7, T8 and T10 reached 50% or less. The other cases were run without a mandatory 50% cap. The longest stilt span improved in five cases and increased in T3, T6, T9 and T10. A different ordering of the same flat sizes can materially change the grid. T8 and T10 are a useful comparison.

## Additional layouts

Twenty additional local API requests repeated each mix with one residential floor and separately with four floors but no utility balconies. All ten single-floor cases and six without utility balconies returned review drafts. The 116 returned apartments passed independent area reconstruction. All 61 lift and stair routes and 170 marked car tracks in those drafts had recorded clear trials. These extended cases use the engine's route results. The independent half-degree trajectory replay covers the ten main cases.

Four no-utility variants were blocked with HTTP 422 and no building. All 44 diagnostic rows were still exact. Their areas cannot be independently remeasured from a released building.

| Case without utility balconies | Reason for rejecting the draft |
|---|---|
| T2 | Disconnected roof frame |
| T3 | Short by one car and four two-wheelers |
| T5 | Short by two cars |
| T9 | Short by six cars and a disconnected frame on five levels |

A failed search does not prove the brief is physically impossible. The new search keeps support checks and parking demand intact. The no-utility T1 trial exposed a turn that begins in the adjoining cross-aisle. The final implementation permits that start only on a directly adjacent driveway and retains the full body sweep. A missing turning square or a failed synthetic vehicle trial remains a review warning. Disconnected stilt pedestrian access in this family, insufficient parking, interrupted supports, headroom shortfalls and mandatory loading misses block release.

## Verification and outstanding failures

| Check | Evidence |
|---|---|
| Compile, lint, type checking | The first run exposed an optional span field. Scoring now measures beam endpoints. All 37 workspace tasks passed on rerun. After refinements, 20 affected package tasks passed, then 9 affected tasks and the frontend build passed following the cross-aisle correction. Existing bundler warnings remain. |
| Focused regression tests | 87, then 88, then 89 passed across 11 files. Final coverage includes a missing gate, absent foyer portal, displaced and 899 mm thresholds, a narrow vehicle gate, unknown and known ground datums, single-riser access, intersecting column footprints, cross-aisle turns, budgets, frame conversion and exports. |
| Broader suite | 306 files. The first development run recorded 2,249 passes, 15 failures and 27 skips during package rebuilds. The repeat recorded 2,253 passes, 12 failures and 27 skips. There were no new failures, missing tests or newly skipped tests against the SP1 comparison. The repeat overlapped the final cross-aisle edit. The last check of that edit was the 89-test focused run and API replay. |
| Frontend | 58 files, 277 passes, 6 pre-existing failures across CAD controls, discipline tabs and post-generation rendering. The same failures occurred in SP1. The report also rendered to static HTML for 11 responses containing 144 apartment rows and for one older SP1 response. This is component coverage without a live browser walkthrough. |
| Main API and structure | Ten review drafts, one blocked low stilt. All 60 levels had connected frame graphs. All 1,501 column and 1,577 beam records matched after conversion to the structural engine. All ten plots and stilt floor partitions reconciled. The T7 GLB contains 8,857 meshes. Decoded vertices matched all 42 stilt columns, 43 stilt beams and the 2,500 mm minimum modelled headroom. |
| Default-mode compatibility | 23 API requests, 16 expected drafts and 7 expected rejections. All 224 returned rows and 64 floor budgets reconciled. The checked area rows, budgets, parking counts, error codes and regulatory states matched SP1. |
| Installation | The installed packages were checked against the isolated build. The 34 primary and baseline responses matched on outcome, area assessment, regulatory and height evidence. Coordinated geometry also matched. The four additional wizard height requests matched. The API ran on loopback with AI disabled and persistence stubbed. No live service restart, production deployment, billing or external key test was performed. |
| Preservation | A pre-change source checkpoint and prior build hashes guarded the refresh. No source deletions, staging or commits. The 8,076 inventoried local data files, totalling 7,685,839,909 bytes, matched their hashes. Tests ran against a separate project copy. |

The 12 broader failures comprise seven social-spine layouts, a concept-count expectation, a six-shape DXF ratio, legacy generation, a frame-conversion time limit and the historical upper-setback control. The conversion and finite-element solver timing tests passed 8/8 in a separate run. Timing under load is variable. No assertion or threshold was weakened.

The historical control expects isolated C40 and C41 supports. Before and after SP2, the same private fixture produced 324 columns and 354 beams, with a single beam incident on each watched column on each of seven levels. Neither result used alternative slab or wall links. Removing the incident connection from a test copy produced one isolated support and a failed graph in both versions. The C24 positive control remained connected. This establishes the graph behaviour. The validity of the disputed beams against the actual setback geometry remains unresolved. The private fixture is excluded from the review archive.

## Files and independent replay

The review archive contains the T7 plan in PNG and SVG, the GLB, the complete apartment, support, member, parking, route and additional-case tables, the wizard results and synthetic API snapshots. `SP2-areas.csv` includes the exact super built-up fractions. `SP2-routes.csv` identifies individual gates and reversing trials. The drawing highlights an at-grade conflict. It is a review illustration with the south yard cropped.

Extract the archive and run the following commands from its `checks` directory with Node 20. The checks operate on the enclosed snapshots and require no credentials or running service.

```sh
node verify-frames.cjs
node audit-detail.cjs
node audit-routes.cjs
node check-edge.cjs
node verify-glb.cjs
node check-matrix.cjs
node independent.cjs
```

## Decision before the next milestone

Keep the option provisional. First validate the setback beam paths and require an engineer-reviewed support layout for the long-span cases. Then compare alternatives for the four blocked no-utility briefs and minimise differences in clear space between equal-carpet flats. Retain a version with the original 1,800 mm outdoor depth for comparison. Before accepting a real site, resolve the pedestrian crossing, survey levels and ramp, door operation, gate direction and actual fire-appliance movement. Maintain exact per-unit targets and report any shortfall explicitly.
