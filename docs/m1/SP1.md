# SP1 | Stilt parking and provisional structural coordination

14 December 2026 · PlanCraft AI · Local engineering review

**The reference draft retains the four carpet targets and 34 marked spaces. Pedestrian access needs redesign.** All ten coordinated examples remain `REVIEW_REQUIRED` with regulatory status `NOT_VERIFIED`. The structure is a geometric trial.

Automated checks provide engineering design assistance and require verification by a licensed Architect/Engineer before municipal submission.

## How to run it

In Stage 3 choose individual carpet targets or the common carpet option. Select **Check a provisional frame against stilt parking** and enter the stilt floor-to-floor rise in millimetres. The option is off by default. Its supported wizard inputs are two to four flats per floor on a rectangular north-access site, with conventional stilt-only parking. There must also be room for the drives. Basements, mechanised parking, irregular sites and other orientations are outside this trial.

The saved brief retains the choice. The API setting is `structuralLayoutMode: "PROVISIONAL_EXISTING_PROFILE"` with `stiltHeightMm`. The default wizard setting remains `DEFERRED`. The report includes the frame, storey height, deepest beam, clearance, shortfall, affected bays, local reverse turns and issues. A draft response does not confer approval. An unsatisfied hard condition can block a building even if the area assessment alone says `EXACT`.

## Reference floor T7, previously R09

The synthetic site measures 48 × 54 m, with a 12 m road on the north. The model contains a stilt, four residential floors and a framed roof enclosure. It keeps the [EA.4.3](EA.4.3.md) utility and balcony brief. The HTTP matrix uses 3,000 mm typical storeys. The separate wizard conversion uses 3,150 mm typical storeys. The stilt rise is varied independently.

| Per typical floor in sq ft | Flat 1 | Flat 2 | Flat 3 | Flat 4 |
|---|---:|---:|---:|---:|
| Requested and measured carpet | 850 | 850 | 1,250 | 1,600 |
| Interior before column projections | 822.25 | 822.25 | 1,205.85 | 1,542.16 |
| Internal partitions | 27.75 | 27.75 | 44.15 | 57.84 |
| Built-up | 1,066.37 | 1,066.37 | 1,529.93 | 1,980.27 |
| Allocated common area | 256.40 | 256.40 | 367.86 | 476.14 |
| Super built-up | 1,322.76 | 1,322.76 | 1,897.79 | 2,456.41 |
| Column footprint projecting into interior | 1.65 | 0.65 | 4.32 | 5.49 |
| Interior after column projections | 820.60 | 821.60 | 1,201.53 | 1,536.68 |

The area calculations retain the existing convention. Carpet comprises the interior plus attributable internal partitions. Built-up uses the unit boundary with net voids removed. Shared floor area is allocated in proportion to built-up area. The independent measurement reconstructs rooms, clipped walls, door gaps, voids and the proprietary and shared footprints on an integer grid. It cross-multiplies the proportional allocations as exact fractions. One square foot is 92,903.04 mm². Rounding above is for display only.

**The last two rows are a separate geometric check in the review CSV.** They measure column footprints inside otherwise clear room cells without counting wall overlap twice. They do not change the contractual carpet calculation or establish legally saleable area. The two 850 sq ft homes differ by 1.0004 sq ft of clear interior. Across the ten cases 108 of 128 homes have a projection, up to 6.08 sq ft. Keep the distinction visible when discussing equal flats with a buyer. Recheck after any engineering changes to the sections or positions.

Per T7 floor, carpet totals 4,550 sq ft, private built-up 5,642.94 sq ft, common area 1,356.79 sq ft and allocated super built-up 6,999.73 sq ft. Overall loading is 53.84% against the tested 55% cap. The 50% goal remains open. The other cases test geometry and demand without a universal loading cap.

## Structural and parking checks

The solver tries supports along residential wall lines, excluding bays and approaches, openings, protected core zones and uncovered balcony or utility space. Two-flat layouts can use a shallower recess or a full core. A fallback to a different core can increase common area. The checks cover rotated column footprints, support alignment, beam endpoints and connected components. A terminal roof may step back only when the derived upper supports and corresponding sections below agree. Missing or moved supports are tested as negative cases. The legacy CAD paths also try coordinated shifts of a full line or a change in section orientation before export.

The normal rectangular RCC analysis of a coordinated provisional frame now retains its supplied sections. Previously the height-based sizing routine moved several supports and lost connections in the two-flat cases. Changing the framing system or running a section optimiser is a new design trial and requires another coordination check. No material strengths, loads, foundations, reinforcement, deflection, drift, punching or seismic adequacy have been certified. Long spans and sparse support layouts need particular review. T7 has a 13.071 m beam. T5 reaches 13.072 m. Connectivity alone says nothing about the adequacy of those members.

T7 has 37 stilt supports and 39 overhead beams. The six roof supports form a subset of the stack. The exported binary glTF file was reopened. Its actual vertex positions match all 76 stilt member bounding boxes within 0.005 mm after unit and axis conversion. The measured under-beam height is 2,500 mm. The GLB contains the whole illustrative building.

The 2,400 mm comparison comes from [Maharashtra UDCPR 8.1.1(i), consolidation dated 30 January 2025](https://www.pmrda.gov.in/wp-content/uploads/2025/03/UDCPR-Updated-30.01.25-with-earlier-provisions-corrections.pdf#page=167). Confirm the authority, effective amendments, finished levels, services and actual soffits for the project. The generic brief uses a non-congested municipal corporation and the Pune/PCMC/Thane parking factor category as test inputs. A real site has not been classified. T7 recorded 134 rule passes and 348 unverified checks.

| Requested stilt rise | Deepest beam | Clearance | HTTP result in wizard exercise |
|---:|---:|---:|---|
| 3,000 mm | 650 mm | 2,350 mm | 422, short by 50 mm |
| 3,049 mm | 650 mm | 2,399 mm | 422, short by 1 mm |
| 3,050 mm | 650 mm | 2,400 mm | 200, review draft at threshold |
| 3,150 mm | 650 mm | 2,500 mm | 200, review draft |

A legacy parking estimate of 3,150 mm was present in all four requests. It can no longer raise an explicitly coordinated conventional stilt rise. The calculation uses the beams at the top of the stilt and the actual level difference. A smaller declared usable clearance remains controlling. A bay with no recorded beam above it or its straight approach has a blank beam clearance in the CSV. That does not verify slab or service clearance.

| Case | Carpet targets in sq ft | Loading | Stilt columns / beams | Marked cars / two-wheelers | Trial car turns |
|---|---|---:|---:|---:|---:|
| T1 | 850 + 850 | 78.56% | 15 / 14 | 4 / 8 | 4 |
| T2 | 850 + 1,250 | 71.10% | 17 / 17 | 6 / 8 | 6 |
| T3 | 550 + 900 | 98.18% | 13 / 13 | 6 / 8 | 6 |
| T4 | 750 + 850 + 1,250 | 71.15% | 30 / 31 | 8 / 13 | 8 |
| T5 | 850 + 1,250 + 1,600 | 60.36% | 36 / 36 | 10 / 13 | 10 |
| T6 | 850 × 4 | 62.97% | 25 / 26 | 11 / 17 | 11 |
| T7 | 850 + 850 + 1,250 + 1,600 | 53.84% | 37 / 39 | 14 / 20 | 14 |
| T8 | 850 + 900 + 1,250 + 1,600 | 53.28% | 36 / 41 | 15 / 17 | 15 |
| T9 | 550 + 750 + 950 + 1,800 | 66.50% | 14 / 13 | 17 / 17 | 17 |
| T10 | 900 + 850 + 1,250 + 1,600 | 53.28% | 20 / 24 | 15 / 18 | 15 |

Each marked stall had a straight approach in the ten trials. T7 demand was 13 cars and 17 two-wheelers. Its builder minimum of 14 and 20 was also tested. A synthetic 4.40 × 1.80 m car uses a 4.10 m rear-axle turn radius and a 0.90 m rear overhang. The solver checks a padded body every degree through a reverse quarter-turn, then the straight backing segment. The saved five-degree stations allow independent replay. The checker replays each arc in half-degree steps against the plan bounds, columns, occupied room and site rectangles and adjacent bays. The production check also includes physical walls. An unsuccessful example turn raises a review item. No full gate-to-bay trip, manufacturer vehicle, operating margin, two-wheeler manoeuvre or emergency vehicle sweep is proven.

**The next layout problem is pedestrian access.** Across all ten cases the dedicated pedestrian zone shares zero edge length with the stilt. The entrance foyer has one exterior door and zero internal doors. Its interior connection graph fails to reach the lifts and stairs. The parking review now flags this. In T7 the narrow strip immediately beside the entrance and car bays is only 350 mm wide. Simply cutting a new door would leave a pinch point. Emergency access and the parking access rule remain unverified.

## Evidence and regressions

| Check | Observed result |
|---|---|
| Build, lint and type checks | 37/37 workspace tasks. Later affected-package builds passed 9/9, 8/8 and 9/9. Backend type check and lint passed after a test input correction. Existing bundler and dependency warnings remain. |
| Final focused tests | 38 area, 19 backend and 4 CAD export tests passed. The two earlier utility and column export failures now pass. Two legacy non-contract examples still had separate validation errors. |
| HTTP coordination | 10 review drafts and 1 blocked low-stilt case. Independent audit of 128 flats, 60 levels, 245 stalls and 106 car turns. All ten converted frames connected. Positions and dimensions matched for 1,271 columns and 1,323 beams. |
| Prior default-mode matrix | 23 requests, 16 expected drafts, 7 expected blocks. Independent checks of 224 apartment rows and 64 residential floors. The cases reuse synthetic briefs. |
| Local installation | The same 34 responses matched for status, error, area, regulatory and height fields. Coordinated geometry also matched. Four additional wizard height requests repeated successfully. Local loopback API, AI disabled and persistence stubbed. No production deployment or live service restart. |
| Structural package | 19 files, 122 passed and 1 unresolved negative control. The final separate timing run passed 11/11. The 500 ms limit fluctuated during concurrent builds. |
| Frontend | 58 files, 277 passed and 6 previously failing controls, tabs and shell rendering tests. No new failures or skips against EA.4.3. |
| Broad run during development | 306 files, 2,245 passed, 13 failed and 27 skipped. No removed or newly skipped tests against EA.4.3. The full run preceded the final fixes. Later tests were targeted. |

The broad run recorded one new missing-export failure in the 13-shape framing test during the rebuild. That case passed against the rebuilt geometry package and in the structural package run. Other existing failures cover seven social-spine layouts, concept count, a DXF ratio, legacy generation, variable timing and a structural negative control. The latter initially lacked its external fixture in isolation. After restoring a hash-matched local copy, both the pre-change and current sources reported the same connected 324-column, 354-beam frame where the test expects isolated supports. C24 stayed connected in both. The test remains intact and the discrepancy needs engineering investigation. Direct Node 20 loading of the structural ESM entry also hit the existing geometry package's CommonJS named-export boundary. The compiled package comparison used a bundled entry as the application does.

The source checkpoint captured 1,976 paths. The changed files agree with the isolated build. The working tree has its earlier changes and the index and HEAD are preserved. Hashes for 8,076 local data files agree with the earlier inventory. The local refresh compared 2,023 build outputs, updated 54 including 12 new files and removed none. The review archive contains only synthetic evidence. It excludes project data, private fixtures and backup trees.

## Reproduce the measurements

In the extracted review archive the six CSVs cover the cases, units, supports, beams, approaches and access observations. The drawing and GLB are for T7. From the checks directory run the following commands with Node. They read the supplied responses and model without a server or API key.

```sh
node verify-frames.cjs
node audit-detail.cjs
node verify-glb.cjs
node check-matrix.cjs
node independent.cjs
```

## Recommended next decision

Reserve a continuous pedestrian strip from the street to an entrance adjoining the core before allocating frontage bays. Test both stairs and lifts with the finished door openings, columns, turning spaces, slopes and crossing geometry. Model emergency vehicle access and the complete vehicle trip independently. Then rerun the area, loading, parking and frame checks. If that arrangement cannot fit, return an explicit shortfall with alternatives. Keep the buyer's area targets fixed and compare column projections for equal-size homes. In parallel, investigate the historical disconnected-setback control before expanding structural claims.
