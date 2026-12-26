# SP3.2 | Apartment and structural coordination review

PlanCraft AI · 14 December 2026 · Local synthetic projects · PROFESSIONAL REVIEW REQUIRED

**The read-only comparison is implemented. None of the ten original buildings is cleared for delivery.** Eight have a numerical alternative for review if the user allows both a concrete grade comparison and taller residential floors. Each of the eight keeps the exact apartment area contract and the marked parking count. T3 and T9 remain blocked. The four previously rejected layouts without utility balconies also remain blocked.

Automated checks provide engineering design assistance and require verification by a licensed Architect/Engineer before municipal submission.

## Corrections to the SP3.1 report

| Defect or missing evidence | What the new checks establish |
|---|---|
| I presented five successful API calculations beside the original plans' area and parking results. I qualified those results as separate, but had no evidence that the exact alternative preserved the architectural checks. The grade column also used A+ or F, which are ratings. | The comparison now records the concrete grade, rating, storey heights, dimensions, stairs, joints, area ledger and parking evidence for the same trial. The original stays visible. No numerical pass transfers to the saved building. |
| A model could receive a favourable overall status while joint failures remained. A grade-only T7 experiment reproduced this problem. | The model now uses calculated beam flexural capacities in the coordinated joint check and fails an incomplete joint check. The M45 regression fixture still has failed joints and returns FAIL. The old percentages and the revised audit use different calculations. |
| Tracing support paths did not prove retention of member IDs, dimensions and orientation. A crossing warning could coexist with a numerical pass. | Conversion now compares the actual sections, orientation and identity along with stations and endpoints. A strict beam crossing without a joint blocks selection. No support is inferred from a drawn intersection. |
| I reported the stilt clearance without checking the opening heads against every corresponding beam on residential levels. | The ten originals contain 364 beam to window conflicts. These are repeated occurrences across floors. Beam crossings are a separate count of 30 occurrences at six plan locations. |
| The clear-space discrepancy was measured for the source flats only. An unchanged carpet figure could conceal a larger column projection in a trial. | Every proposed flat must retain its own clear interior or gain space. The maximum same-floor gap between units with equal carpet cannot increase. Equal carpet still does not guarantee identical usable space. |

## How to use it

In the structural workspace, analyse a provisional stilt apartment project with an exact area brief. Open **Per-Level Framing Status → Compare stilt layouts**. The two options start unchecked. The first includes an M60 trial alongside the supplied grade when lower. The second allows taller residential floors to clear openings. Review the original and trial, inspect apartment values and download the JSON. Changing the project, revision or analysis settings clears the displayed result.

The authenticated POST action `/api/projects/:id/structural/coordinate-stilt` accepts `compareGrades` and `compareHeights`. It returns `BLOCKED` or `REVIEW_REQUIRED`, with `saved: false`, `designStatus: NOT_VERIFIED` and `deliveryBlocked: true`. It accepts the supplied draft even when the architectural outline has not changed. It does not commit a revision or put the trial in the analysis cache. Users cannot apply a comparison as a production design.

The normal analysis of these coordinated models retains the source grade and geometry. The workbench lists opening conflicts. It suppresses automatic resizing and grade substitution for this path. The two revision routes check for revision conflict first, then unresolved support paths, then architectural clashes and unmodelled crossings. They also check the proposed frame and ledger before a write. General editing workflows and project exports remain outside this guard.

## What the engine tried

The tests used the built-in finite element solver, the supplied M30 models, seismic zone III, soil input II and Fe500 steel. These are synthetic inputs. Actual site conditions and reinforcement detailing were unavailable. M60 is a comparison assumption only. The search is bounded and returns the first qualifying proposal with an optional clear-space improvement. It does not calculate a least-cost or globally optimal structure.

1. Re-establish a connected frame from the actual supplied columns and beams. Check existing reinforcement schedules against failing joints with up to four additional passes within the engine's limits. Re-evaluate the section capacities, quantities and joint checks. Do not alter the analysis forces to improve a score.
2. Compare existing stations, alternate wall grids, an added support at a wall, and a shifted terminal support. Check all levels including the roof. Never accept a longer maximum span. Reject intrusion into openings, outdoor spaces, reserved areas, parking and access paths.
3. Allow up to nine candidate grids including the original and 18 numerical comparisons per case. On weak stacks compare section increases in 50 mm steps within two follow-up trials. The comparison can rotate two columns together to address one remaining weak joint. Recompute stiffness and repeat all checks after changes.
4. For the optional height experiment, preserve the windows, sills, doors and stilt rise. Increase the residential rises by the largest detected shortfall, recompute elevations and regenerate stairs. Check riser closure and opening geometry. A head exactly at the beam underside leaves no extra provision for lintels or installation tolerances.
5. Require connectivity, no unmodelled crossings, a positive joint count, zero failed joints, a passing evaluation, no rating veto, a score of at least 86, maximum demand/capacity (D/C) of 0.92 or less and model drift at most 0.004. These are software screening criteria. They cannot establish site-specific compliance.
6. Recompute every apartment, compare by floor, unit and request identity, and preserve exact carpet, built-up area and the rational super built-up allocation. Check the brief, known parking demand, inventory, headroom, gate paths and walks on the same proposed sections. Unknown parking demand now blocks comparison.

## Results across the ten cases

All ten are blocked at the supplied height and grade. With both options enabled the search screened 324 grid alternatives and recorded 59 numerical trial checks in addition to the original evaluations. The eight selected layouts contain 905 checked joints, with zero reported failures, vetoes, strict crossings or opening conflicts. Their originals contain 148 failed joints out of 1,038. Counts differ because the layouts differ.

| Case | Original window conflicts | Original crossings | Maximum span in mm | Original M30 D/C | Original failed joints | Trial D/C | Trial failed joints | Trial residential rise / roof in mm |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| T1 | 16 | 0 | 7,074 → 7,074 | 0.932 | 9/78 | 0.842 | 0/78 | 3,250 / 16,150 |
| T2 | 20 | 0 | 10,600 → 10,600 | 1.382 | 10/76 | 0.883 | 0/72 | 3,300 / 16,350 |
| T3 | 20 | 0 | 10,600 | 1.148 | 28/68 | 0.846 | 5/60 | Blocked |
| T4 | 28 | 5 | 7,088 → 7,088 | 1.155 | 14/118 | 0.849 | 0/119 | 3,250 / 16,150 |
| T5 | 48 | 0 | 7,313 → 7,313 | 1.135 | 6/141 | 0.850 | 0/141 | 3,300 / 16,350 |
| T6 | 44 | 0 | 7,974 → 7,974 | 1.480 | 15/109 | 0.855 | 0/109 | 3,300 / 16,350 |
| T7 | 52 | 5 | 8,221 → 7,560 | 1.118 | 15/175 | 0.887 | 0/131 | 3,400 / 16,750 |
| T8 | 56 | 0 | 8,600 → 8,600 | 1.505 | 36/149 | 0.859 | 0/121 | 3,400 / 16,750 |
| T9 | 24 | 5 | 11,350 → 9,774 | 2.092 | 36/106 | 1.379 | 5/107 | Blocked |
| T10 | 56 | 15 | 12,100 → 10,200 | 0.928 | 43/192 | 0.855 | 0/134 | 3,400 / 16,750 |

T3 and T9 show rejected M60 calculations to explain the blockers. T3 retains five weak joints despite acceptable peak D/C. T9 has two shorter crossing-free wall shifts that preserve clear space. Both fail strength and joint checks. Six other crossing-free options reduced individual clear interiors and were rejected. T4, T7 and T10 remove five of the six original crossing locations in their trial layouts. No original frame has been overwritten.

**Stairs are a blocking concern in all eight comparisons.** The recalculated residential tread goes from 250 mm to approximately 216.7 mm. The roof rises 1.0 to 1.6 m above the original 15,150 mm. The solver and opening checks do not certify going, landing space, egress, lift overrun, fire access, permissible building height or accessibility. The eight alternatives remain unsuitable for release until the core and elevations have been resolved with a licensed professional. Long spans still need deflection, slab, load transfer, bearing and detailed design checks.

## T7 apartment ledger

The proposed grid has 31 stilt columns and 34 beams, compared with 42 columns and 43 beams originally. The lower member count is a change to investigate for slab support and tributary loads. The engine did not certify load distribution or foundation feasibility. The same four flats occur on four residential levels. Displayed values below are rounded to three decimal places. Calculations used the unrounded geometry.

| Flat | Carpet sq ft | Built-up sq ft | Super built-up sq ft | Original clear sq ft | Trial clear sq ft |
|---|---:|---:|---:|---:|---:|
| 1 | 850 | 1,052.052 | 1,284.871 | 819.527 | 820.418 |
| 2 | 850 | 1,052.052 | 1,284.871 | 821.214 | 821.605 |
| 3 | 1,250 | 1,511.107 | 1,845.515 | 1,200.415 | 1,203.441 |
| 4 | 1,600 | 1,953.859 | 2,386.249 | 1,535.282 | 1,538.803 |

Each 850 sq ft carpet equals 78,967,584 mm². Each measured interior before column deductions is 76,389,169 mm², with 2,578,415 mm² of internal partitions. The difference between the two clear interiors falls from 156,722.5 to 110,260 mm², about 1.687 to 1.187 sq ft. It is still measurable. T7 retains 4,550 sq ft of carpet per typical floor, the 1,232.438 sq ft common allocation and 49.48366% overall loading. The comparison changes neither the apartment boundaries nor the common-area calculation.

The software ledger distinguishes partitions, usable interior, balcony/utility space, projections and shared allocation. The statutory definition includes internal partition walls and excludes specified other areas under [India Code, RERA section 2(k)](https://www.indiacode.nic.in/bitstream/123456789/5363/1/the_real_estate_%28regulation_%26_development%29_act%2C_2016.pdf#page=2). The project's clear-space metric and super built-up allocation are separate calculations. A professional must confirm the classification and measurements on the actual project. See [BIS SP 73, chapter 8](https://www.bis.gov.in/wp-content/uploads/2024/02/SP-732023-Standardized-Development-and-Building-Regulations-2023.pdf#page=229) for structural safety and quality-control context.

## Checks and limits

- **Originals.** An independent geometric calculation reconciled all 128 apartment rows in the ten main cases with zero carpet error. The original support comparison matched 1,501 columns and 1,577 beams across 60 levels. Parking included 245 marked spaces, 106 car gate trials and 40 walking routes.
- **Trials.** A replay rebuilt the eight alternatives from their returned sections, elevations and stairs. The ledger and solver checks were rerun. An independent geometry script recomputed all 104 flat areas and verified the super built-up fractions using integer cross multiplication. Clear interior increased for 72 flats and remained unchanged for 32. None lost space. Another path calculation checked 83 car entries, including 65 forward and 18 reverse, and 32 walks. The 114 two-wheeler spaces have inventory and connection checks only. The numerical solver replay uses the same engine and is not independent structural validation.
- **Parking and access.** T7 retains 14 car spaces, 20 two-wheeler spaces and 2,500 mm modelled clearance. The wizard rejects the 3,000 and 3,049 mm stilt tests by 50 and 1 mm and returns review drafts at 3,050 and 3,150 mm. An unsaved draft with a 775 mm beam triggers a 25 mm shortfall. Driveway grades, actual site levels, fire access, pedestrian interaction with vehicles and service clearances remain unresolved. The original site-zone check still measures zero direct pedestrian-zone frontage at the stilt in these fixtures.
- **Other generation controls.** The 23-case matrix returned 16 drafts, covering 224 rows, and seven intended rejections. Twenty single-floor and no-utility variants returned 16 drafts and four rejections. Rejected no-utility T2 has an incomplete roof frame. T3 lacks one car and four two-wheeler spaces. T5 lacks two car spaces. T9 lacks six car spaces and has disconnected framing on five levels. These suites reuse layouts and must not be added together as independent projects.
- **Scope.** The search covers provisional orthogonal rectangular RCC stilt models with a specified unit-area brief. It checks opening boxes and strict centreline crossings. It does not model every flange, offset, end contact, collinear overlap, door swing, construction tolerance, mechanical service or temporary condition. No new claim is made for city-specific permissions, irregular plots, fire approval or municipal readiness.

## Software verification and preservation

The check was local. No paid API, user account, client project, deployment or service restart was used. Synthetic sessions ran through the HTTP server with a repository that counts attempted revision writes. No commit, staging operation, stash or source deletion was performed. The starting checkpoint covered 1,983 repository files, including pre-existing edits. All 8,076 inventoried local data files matched the earlier SHA-256 manifest covering 7,685,839,909 bytes. Prior build outputs were backed up. Guarded updates refreshed generated package outputs and verified 2,031 files against the isolated build.

| Check | Observed result |
|---|---|
| Source comparison against SP3.1 | 54 generation responses retained area decisions and assessments. For all 51 returned buildings or diagnostic models, floors, rooms, openings, stairs, apartment boundaries, columns and beams matched. Four wizard responses matched. |
| Build, lint and types | 20/20 tasks succeeded across seven packages. Frontend bundling reported existing chunk-size, three.js dependency and annotation warnings. |
| Focused regression | 179/179 passed in 24 files on the final source. In a separate concurrent run, a tower timing test measured 586.2 ms against a 500 ms limit. It passed the full focused run and all three subsequent isolated repeats with the original threshold. Performance under concurrent load remains a risk. |
| API controls | Both save routes returned 409 for stale revisions and 422 for missing supports, stale beam references and T7 coordination conflicts. The diagnostic endpoint still returned HTTP 200 with a failed analysis. Zero revision writes. All 14 final comparison responses matched between the isolated test and refreshed local server bundle. |
| Installed generation | 34 frame and area cases plus four wizard outcomes matched the isolated build. Frame conversion matched all source sections. The subsequent save-route fix was checked separately on the final bundle. |
| Broader regression snapshot | 306 files, 2,263 passed, 27 skipped and 10 failed. This run preceded the final height, parking-demand and route refinements. The failures also occur in the SP3.1 baseline. The changed paths were retested separately. |
| Frontend | 59 files, 278 passed and six previously failing cases. The new opt-in and stale-response test passed. An occupied development WebSocket port produced a warning. The offline layout comparison was exercised in a DOM test across 60 views. No live browser or production deployment was tested. |

The broad suite still fails seven social-spine scenarios, a concept-count assertion, a six-shape DXF ratio and legacy generation. The frontend failures concern CAD controls, discipline tabs and post-generation rendering. There was no new failure name against the earlier broad and frontend snapshots. The repository-wide suite is not green.

**Defects caught during SP3.2 testing.** An early test treated missing local parking demand as a zero shortfall. The final behaviour blocks a missing demand and checks both vehicle categories against explicit requirements. A same-outline unsaved draft could be overlooked by the comparison. The final test changes a beam only and detects the shortfall. The original floor optimizer also threw HTTP 500 on a reserved-zone conflict. Both write paths now reject that T7 source with 422, and an explicit coordinated keep-out error is translated to 422 if it arises during a trial.

## Evidence and next decision

Open `SP32-layouts.html` locally to switch between the ten cases and six storeys. It uses the original and trial support geometry. The red circles are crossing locations and orange marks identify conflicting window heads. Use `SP32-areas.csv` for all 128 original flats, `SP32-apartments.csv` for the 104 trial comparisons, and `SP32-trials.csv` for case-level outcomes. No rejected T3 or T9 design appears in the accepted trial ledger. Keep the exact fraction column as text when importing the CSV.

The review archive includes the audit, source patch, test summaries and synthetic responses. From its extracted `checks` directory run the following with Node 20 to replay geometric measurements, route checks and stored-result assertions. The scripts regenerate CSV evidence locally. They do not rerun a structural solver.

```text
node verify-frames.cjs
node audit-detail.cjs
node audit-routes.cjs
node check-trials.cjs
node trial-routes.cjs
node check-edge.cjs
node check-matrix.cjs
node independent.cjs
```

**Recommended next work, pending review.** Start with the vertical design and safe stair fit at the original building height. Compare alternate framing and core layouts with verified site inputs. Keep all existing area and parking checks active. Then address T3 and T9, the four no-utility failures, long-span serviceability, pedestrian and vehicle interaction and site access. Require a fresh professional review before applying any trial to a project. No subsequent milestone has been started.
