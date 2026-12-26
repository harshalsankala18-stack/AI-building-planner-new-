# SP3.4.1 | T3 and T9 fixed-height structural comparisons

PlanCraft AI · 15 December 2026 · Local synthetic projects · PROFESSIONAL REVIEW REQUIRED

**Both formerly blocked briefs now return a comparison for review using the explicitly enabled M60 and window-resizing options.** The proposals retain the original floor heights, exact apartment areas and parking inventory. Neither proposal was applied. The original M30 projects remain failed. No external service, code compliance determination or professional approval is implied.

Automated checks provide engineering design assistance and require verification by a licensed Architect/Engineer before municipal submission.

## What the builder can do

For either of the two provisional, rectangular stilt briefs below, open **Structural → Stilt layouts → Compare stilt layouts**. Enable the M60 comparison and window resizing. Leave taller floors disabled. Choose **Compare supports**. The comparison returns the trial geometry, a list of changed openings and the support-line movements. The original remains available as drawn. The experiment uses the same comparison UI and route as SP3.3.

The test projects have a 48 × 54 m north-access plot, a 12 m road, a 3,150 mm stilt and four 3,000 mm residential rises. The roof level is 15,150 mm. Both briefs use utility balconies and the same provisional parking group as the earlier reference suite. The trial grade is experimental. The study does not determine a suitable material for a real site.

## Results by model

D/C is the maximum demand/capacity ratio reported by the built-in solver. The middle column for each case is its previously rejected diagnostic trial with the fewest failed joints and then lowest D/C. The changed joint counts reflect changed support networks.

| Case and configuration | D/C | Failed / checked joints | Longest span in mm | Decision |
|---|---:|---:|---:|---|
| T3 as drawn, M30 | 1.148 | 28 / 68 | 10,600 | Failed |
| T3 prior diagnostic, M60 | 0.847 | 6 / 60 | 10,600 | Blocked |
| **T3 new trial, M60** | **0.898** | **0 / 60** | **10,600** | Review required |
| T9 as drawn, M30 | 2.092 | 36 / 106 | 11,350 | Failed |
| T9 prior diagnostic, M60 | 1.378 | 6 / 107 | 9,774 | Blocked |
| **T9 new trial, M60** | **0.874** | **0 / 107** | **9,874** | Review required |

### T3 · 550 and 900 sq ft

The earlier trial had a low maximum D/C but failed six strong-column/weak-beam checks. Direct section increases hit an opening, shaft clearance or outdoor space. The new search used the 2,800 mm wall-grid alternative and adjusted a complete Y line by +25 mm from 26,400 mm. Refitting the windows from the original dimensions freed space near the changed supports.

The comparison screened 17 grids and ran 15 analyses. The selected support network has 14 stilt columns and 14 stilt beams, down from 16 of each in the source. The full model has 74 columns and 73 beams. Its score is 95 and the reported maximum drift ratio is 0.00029. There were no unjointed strict beam crossings. The D/C is higher than the rejected M60 example. The trial clears the joint check while remaining below the existing 0.92 comparison cutoff.

### T9 · 550, 750, 950 and 1,800 sq ft

Five unjointed beam crossings were present in the original. The earlier terminal support adjustment removed them but left a high demand on one stack and six failed joints. Increasing sections in place also reduced clear interior space. The new search kept the terminal adjustment and shifted five complete lines near the affected stacks.

| Axis | Prior trial coordinate, mm | Change, mm | New coordinate, mm |
|---|---:|---:|---:|
| Y | 17,305 | +25 | 17,330 |
| X | 10,000 | −100 | 9,900 |
| X | 32,150 | +100 | 32,250 |
| Y | 16,650 | +25 | 16,675 |
| Y | 29,500 | −75 | 29,425 |

The first revised analysis cleared the joints but returned a D/C of 0.993. The existing comparison limit correctly rejected it. A further section adjustment and solve reduced D/C to 0.874. One redundant line shift was removed during development. The final longest span is 100 mm longer than the earlier rejected trial and 1,476 mm shorter than the as-drawn source.

The comparison screened 26 grids and ran six analyses. The selected network has 25 columns and 27 beams at the stilt, with 132 columns and 142 beams overall. Its score is 97 and the reported maximum drift ratio is 0.00072. No strict beam crossing remains without a joint.

## Exact apartment areas

Measured values below repeat on four floors. Only carpet was specified as a target. Built-up and super built-up refer to the application's area definitions and are rounded here to five decimal places. For verification I used the stored square millimetres and the exact fractional common allocation.

| Case | Carpet requested and measured, sq ft | Built-up, sq ft | Super built-up, sq ft | Gain in clear interior after columns, mm² per apartment |
|---|---:|---:|---:|---:|
| T3 | 550 | 708.97908 | 1,071.66126 | 5,267.5 |
| T3 | 900 | 1,127.46661 | 1,704.22840 | 925 |
| T9 | 550 | 698.76521 | 901.32943 | 19,125 |
| T9 | 750 | 918.58695 | 1,184.87504 | 0 |
| T9 | 950 | 1,172.61145 | 1,512.53840 | 425 |
| T9 | 1,800 | 2,159.08071 | 2,784.97409 | 6,950 |

- T3 totals 1,450 sq ft per residential floor and 5,800 sq ft overall. T9 totals 4,050 sq ft per residential floor and 16,200 sq ft overall.
- Across these 24 apartments the total is 22,000 sq ft. The discrepancy is **0 mm² for each apartment**. All 24 retained their original built-up and exact super built-up allocations. Clear interior increased slightly in 20 and was unchanged in four.
- Common area remains 939.44396 sq ft per floor for T3 and 1,434.67264 for T9. Loading remains 91.44067% and 57.62264%, respectively. This milestone did not reduce loading.
- Parking remains six cars and eight two-wheelers in T3 and 17 of each in T9. The marked and connected bay IDs are unchanged. The software recorded an access trial for each car, and all modelled walk checks cleared. The modelled stilt clearance is 2,500 mm in both.

## How the change works

1. Keep the original search order. A previously successful comparison returns before the new fallback. On failure, retain a candidate with a connected frame, zero unjointed crossings and up to four affected support stacks. Rank eligible candidates by failed joints and maximum D/C. The retry uses an already authorised grade, requires window resizing to be enabled and shares the 18-analysis limit.
2. Try increasing the affected full-height sections. Preserve identities, earlier section increases, beam endpoints and level geometry. When clearance requires it, move a complete line and update each incident beam on each floor. Check the supporting floor plate and spacing. The bounds and increment sizes are software search choices.
3. Where a bigger section would consume residential space, try shifts towards nearby wall axes on the affected lines and their neighbours. The first residential floor is used only for screening. Remove redundant shifts. Remeasure every apartment, including the exact common-area fraction, and check parking, openings, lift outlines, stair geometry and connectivity before selection.
4. Refit windows from the original apertures to avoid compounding earlier changes. Distribute spare space near columns. If an unchanged window already uses its available slot, test moving the support line away. Check jamb contact again after follow-up resizing and rotations. Conserve rectangular opening area by room and operating group. Re-evaluate the frame after section changes. Keep original scoring, drift, D/C, joint, connectivity and veto checks in force.
5. Return the result as a read-only comparison. The response reports `REVIEW_REQUIRED`, `designStatus=NOT_VERIFIED`, `saved=false` and `deliveryBlocked=true`. The application never silently adopts the alternative.

## Defects found during verification

An early implementation resized openings until they touched a column edge. A strict overlap test missed this because the rectangles shared an edge with no positive penetration. An independent check exposed one affected window on each of the four residential levels in both T3 and T9. The revised fitting step kept the room, wall, sill, operating type and opening count while distributing free space. Those particular windows now have 70 mm and 150 mm of modelled separation respectively.

A stricter regression then failed on T9's existing passage window. Its 1,050 mm width already occupied the wall slot with the generator's two 150 mm end allowances. Moving the support 25 mm away by itself reduced the clear space of the 550 sq ft flat by 2,875 mm². Rechecking the neighbouring lines of **every** support on the moved line made it possible to recover the lost space and leave the window unchanged. I kept the stricter test.

The final independent check compared 1,940 opening and column pairs in T3 and 7,914 in T9. No touching or intersecting pair remained in these two proposals. The smallest modelled separation across **all** openings and columns is still just 12 mm in T3 and 3 mm in T9. The larger figures above apply only to the two specific resized windows. These small gaps and heads at beam soffits require detailing and construction tolerance review. This is a geometric screen for the tested axis-aligned cases.

## Remaining limits

- Both proposals use an experimental M60 option, with the same input assumptions and built-in solver as the earlier study. The comparison uses internal software criteria. It provides no independent structural certification, foundation design, materials approval or recommendation to procure this grade.
- The 10.600 m and 9.874 m spans still need serviceability evaluation. The span/depth screen does not establish actual displacement, long-term effects or vibration performance.
- Both models retain ten stair runs, 250 mm treads and a smallest measured overhead gap of 2,350 mm. T9 still has one unknown stair gap and ten beam overlaps with nominal lift outlines. T3 reports zero such lift overlaps. Both lack a confirmed ground-to-plinth datum. Finished headroom, shaft boundaries, pit, overrun, lintels and window operation remain professional review items.
- The windows retain rough opening area by room and operating group. Actual usable ventilation and daylight were not simulated. Parking counts and route checks are model-specific. Street turning, pedestrian interaction, grades, emergency access and actual jurisdiction remain unverified.
- The four cases without utility balconies that failed previously remain blocked. These are separate from the two reference briefs resolved here. T2 has incomplete terrace framing, T3 lacks one car and four two-wheelers, T5 lacks two cars, and T9 lacks six cars and has incomplete framing. SP3.4.2 has not been started.
- This work did not change the user interface, original generation algorithm, solver, structural thresholds or municipal rules. Testing for this milestone used local API and software checks. No new manual browser, paid AI, external solver or production session was used.

## Files and checks

| File | Change |
|---|---|
| `packages/planning-engine/src/apartment/stilt-refinement.ts` | New bounded support-line and section adjustment, area screening, beam endpoint and plate checks, and window jamb checks |
| `packages/planning-engine/src/apartment/stilt-windows.ts` | Optional space reservation at columns when refitting windows for this fallback |
| `packages/planning-engine/src/index.ts` | Export the refinement functions |
| `packages/backend/src/services/stilt-study.ts` | Select a rejected candidate only after the original options run out, recheck the proposal and return movements in `selected.gridMoves` |
| `packages/backend/src/__tests__/ea4-mixed-api.test.ts` | Generate both briefs, reconstruct and reanalyse the returned geometry, check per-apartment ledgers and window separation, reject stale endpoints and changed rises |

The working tree contained 297 status entries before this task. The initial source snapshot covered 1,990 paths. All five code and test files matched the isolated verification copy. The patch was checked against the pre-existing working tree, including files already untracked. Git HEAD and staging remained unchanged. This document is additional to the code patch.

## Verification record

| Check | Result |
|---|---|
| Before changes | Reproduced T3 and T9 as blocked on the installed backend. The failing trial records matched the SP3.3 evidence. |
| Build, lint and type check | 34 of 34 tasks succeeded across 12 packages. The final pass used 22 cached tasks. The earlier full rebuild also passed uncached. I fixed an initial TypeScript generator type error. Existing large bundle, Three.js export and Node version warnings remain. |
| Targeted regression | 244 of 244 tests in 27 files passed on the final revision, including all 37 mixed apartment API tests. An earlier focused run passed 243 of 244 and exposed the T9 passage window contact. The same assertion now passes. |
| Broader regression | 306 files, 2,276 passed, 27 skipped and ten failed. Compared with SP3.3 there are no newly failing or missing tests and no new skips. The two previous timing failures passed in this run. The broad run used the initial grid implementation before the final window refinements. The final focused run and API checks cover those refinements. |
| Fresh generation | Regenerated ten buildings. Their sites, floor geometries, area briefs and area ledgers matched the references, including 60 levels, 1,501 source columns and 1,577 source beams. The additional low-stilt generation was refused. |
| Comparison matrix | Ten reviewable alternatives with no joint failures in 1,116 checked joints, zero strict beam crossings without joints and zero reported head conflicts. The other eight selections and trial histories matched SP3.3. The initial T3 and T9 failed trials remained in the trial histories. Four no-utility cases remained blocked. |
| Independent geometry | All 128 source and 128 corresponding trial records remeasured. This is one set of 128 apartments covering 132,000 sq ft, including the 24 in T3 and T9. No apartment lost clear interior. 84 gained space and 44 remained unchanged. The reference suite retained 106 car and 139 two-wheeler spaces. |
| Windows | 1,016 windows checked in 956 room and operating groups. 392 changed size, including 24 per new case. No checked group lost rectangular opening area. |
| Frame replay | Rebuilt all ten returned models and reconciled the solver input with 1,381 trial columns and 1,417 beams. Recomputed structural results, parking and area ledgers matched. This reuses the same built-in solver. Only the separate geometry and area checks are independent of the application code. |
| API controls | Both repeated comparisons matched. With grade comparison off at M30 or resizing disabled, both cases stayed blocked. A beam producing a 25 mm shortfall, an invalid support ID and a displaced endpoint each blocked both designs. The four stale save requests returned HTTP 409. No comparison wrote a revision. The API can return HTTP 200 with a blocked design in the response body. |
| Installation | Backed up 833 previously built files. Updated 16 generated files in the planning and backend build directories, including regenerated type declarations. The installer compared all 829 current outputs with the isolated build. Eight old temporary test outputs outside the current build were left untouched. Both installed comparison responses matched their isolated equivalents. |
| Local data | 8,076 inventoried local data files, 7,685,839,909 bytes, zero SHA-256 mismatches. No commit, staging change, client project write or external deployment. |

The ten broad failures are the seven pre-existing social-spine layouts, one concept-count check, the six-shape DXF/window ratio case and one legacy Phase 1 generation check. The separate frontend test suite was not rerun in this backend and planning milestone. Its six previously reported failures remain open. The full product is not cleared for release.

## Evidence and next decision

The companion archive includes synthetic source models, comparison responses, both before-fix results, the source patch, regression summaries and offline scripts. After extracting it to a writable directory, run this command from the archive root with Node.js 20.

```sh
node checks/source-check.cjs
```

This remeasures the original and proposed apartments, cross-checks the exact common allocations, checks the window groups, and checks frame and opening geometry for T3 and T9. It regenerates the cases, apartments, windows and columns CSVs from saved evidence. It does not run the application or the finite-element solver. The patch describes changes relative to the pre-existing local workspace.

**SP3.4.1 stops here.** The recommended next decision is whether to take up the four no-utility cases as SP3.4.2, while preserving the exact per-apartment ledger and read-only comparison rules.
