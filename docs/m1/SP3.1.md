# SP3.1 | Structural support paths and exact-area verification

PlanCraft AI · 14 December 2026 · Local implementation and test report

**The historical setback case now fails the connectivity check. The ten SP2 apartment designs retain their geometry and exact carpet areas.** The models remain review drafts. No joint, transfer member, foundation, slab action or construction detail was designed by this change.

Automated checks provide engineering design assistance and require verification by a licensed Architect/Engineer before municipal submission.

## What changed

The old frame conversion could insert new support stations to connect separate groups even when beams and columns were supplied. On the historical model, two disputed 4,500 mm links fit inside the plate along their centrelines. Neither was a direct source primary span at the watched support. Both led to generated stations and crossed other primary beams. Testing only whether a line fitted inside a floor would have missed the error.

1. **Geometry conversion.** The converter no longer adds orthogonal bridge stations to repair a supplied frame. When explicit beam ends align to the frame grid, the converter keeps the supplied connections even if they are disconnected. The broad nearest-column fallback cannot fill in that missing link. An architectural proposal without beams can still generate candidate framing. Legacy non-aligned inputs can still infer spans during conversion. The historical result establishes a missing connection in the converted model and does not certify every legacy span.
2. **Support checks.** The analysis checks solver member roles, node IDs, plan coordinates, storey elevations, vertical restraints at model bases and continuous column chains through the immediately preceding level. A broken link invalidates the path above. Beam ends must match column heads on their own level. The 0.000001 mm comparison tolerance is solely for numerical consistency between solver representations. The carpet calculation is unchanged.
3. **SP2 coordination.** For provisional coordinated stilt projects, the audit also compares the floor's source stations and beam endpoint pairs with the solver conversion, including the stepped roof. Horizontal connectivity still recognises explicitly modelled wall and slab bridges. A drawing intersection alone adds no graph connection.
4. **Analysis and persistence.** A disconnected model returns diagnostic data with HTTP 200 and a failed structural status. The workbench skips automatic section and grade tuning. A disconnected supplied frame or broken vertical path also blocks direct convergence. A bare architectural grid may still undergo a diagnostic sizing trial, but cannot report successful convergence while disconnected. Grade fallback and best-candidate selection check connectivity. The two structural revision routes, `generate-best` and `optimize-floors`, check the input, selected evaluation and converted candidate before committing. Failed checks return HTTP 422 with `UNRESOLVED_SUPPORT_PATH`. Explicit diagnostic and export workflows are separate from this revision protection.
5. **Review in the app.** Open the structural workspace and inspect the per-level framing panel after analysis. It shows the count of columns traced to a restrained model base, beam count, support issues and crossing pairs by level. Existing reports without the new fields remain readable. Reanalyse a saved project for current evidence.

## Historical control and regression protection

| Control | Before SP3.1 | After SP3.1 |
|---|---|---|
| Historical setback conversion | 324 column segments, 354 beams, no isolated columns, false pass | 296 column segments, 312 beams, 14 isolated occurrences, failed |
| Historical levels 0–6 | One connected graph per level | Four components per level with sizes 37, 2, 1 and 1 |
| Historical roof | Connected | Connected with 9 stations and 11 beams |
| C24 positive control | Connected, 124 segments and 143 beams | Same counts and connectivity, 6 crossings for review |
| Portable five-post example | The earlier conversion invented a sixth support | Five supports retained, one isolated, failed |

The historical solver tags **C40 and C41** correspond by position to source tags C18 and C39. They are two distinct isolated positions repeated over seven levels. The additional two-column component is also disconnected. After station normalisation the previous repair added four stations, raising the level count from 41 to 45. The changes in counts describe the **derived model**. The stored project was left intact. A built-in solver replay gave the revised model a numerical score of 87 and grade F, with zero optimizer passes and convergence false.

The test suite uses the original private case when available and an independent synthetic negative control on clean machines. Other controls cover missing explicit spans, broken vertical chains, a missing node, a released base, a stale beam endpoint, source mismatches, wall and slab links, and reviewable crossings. The private project is excluded from the review package.

## Ten SP2 layouts

The reference set uses the same synthetic 48 × 54 m site, north road, stilt, four residential levels and roof enclosure as SP2. The independent replay reconstructed the vertical chains, beam endpoints and level graphs from the plan and solver snapshots. All 60 level graphs were connected. All 1,501 column segments reached a restrained base in the model, and all 1,577 beams matched. Across the ten cases the complete area assessments, columns, beams, boundaries, units, rooms, doors and windows matched SP2.

| Case | Carpet targets per residential level, sq ft | Flats | Column segments | Beams | Crossings without a joint | Longest beam, mm |
|---|---|---:|---:|---:|---:|---:|
| T1 | 850 + 850 | 8 | 96 | 95 | 0 | 7,074 |
| T2 | 850 + 1,250 | 8 | 94 | 98 | 0 | 10,600 |
| T3 | 550 + 900 | 8 | 84 | 83 | 0 | 10,600 |
| T4 | 750 + 850 + 1,250 | 12 | 146 | 151 | 5 | 7,088 |
| T5 | 850 + 1,250 + 1,600 | 12 | 175 | 179 | 0 | 7,313 |
| T6 | 850 × 4 | 16 | 135 | 140 | 0 | 7,974 |
| T7 | 850 + 850 + 1,250 + 1,600 | 16 | 217 | 222 | 5 | 8,221 |
| T8 | 850 + 900 + 1,250 + 1,600 | 16 | 185 | 205 | 0 | 8,600 |
| T9 | 550 + 750 + 950 + 1,800 | 16 | 131 | 141 | 5 | 11,350 |
| T10 | 900 + 850 + 1,250 + 1,600 | 16 | 238 | 263 | 15 | 12,100 |

**Six plan locations account for all 30 unresolved crossings.** Each occurs at the stilt and four residential levels. T4 has one at (18,100, 19,150), T7 one at (26,574, 17,082), T9 one at (22,376, 33,900) and T10 three at (17,179, 30,600), (23,329, 23,350) and (23,329, 30,600), in mm. For T7 the stilt pair is `B18_L1` and `B43_L1`, repeated up to suffix `_L5`. The check flags strict interior crossings at the same model level. It does not establish bearing, clearance, reinforcement continuity, force transfer, collinear overlaps or end-to-interior joints. Crossings are warnings and add no structural support. All ten drafts retain `REVIEW_REQUIRED` and `NOT_VERIFIED`.

## Exact-area ledger

Every one of the 128 primary apartments has **zero carpet error in mm²** under the existing measurement convention. The conversion is 92,903.04 mm² per sq ft. Each 850 sq ft flat is exactly 78,967,584 mm². The calculation includes internal partitions as defined by the current engine. The separate clear-interior measure deducts partitions and column projections. Built-up and allocated common areas reconcile to super built-up. The detailed CSV records unrounded quantities and exact super built-up fractions.

| T7 per residential level, sq ft | Target | Carpet | Built-up | Common share | Super built-up | Clear interior after columns |
|---|---:|---:|---:|---:|---:|---:|
| Flat 1 | 850 | 850 | 1,052.052 | 232.820 | 1,284.871 | 819.527 |
| Flat 2 | 850 | 850 | 1,052.052 | 232.820 | 1,284.871 | 821.214 |
| Flat 3 | 1,250 | 1,250 | 1,511.107 | 334.409 | 1,845.515 | 1,200.415 |
| Flat 4 | 1,600 | 1,600 | 1,953.859 | 432.390 | 2,386.249 | 1,535.282 |
| Level total | 4,550 | 4,550 | 5,569.069 | 1,232.438 | 6,801.506 | 4,376.437 |

The four levels total **18,200 sq ft of carpet**. The display rounds each value separately. Loading stays at **49.48366%**. The two 850s differ by 1.687 sq ft of clear interior because the columns project differently. That difference remains open. No floor, wall, parking bay or balcony was moved to improve these numbers.

T7 retains 42 stilt supports and 43 stilt beams, 14 car spaces against 13 requested by the test and 20 two-wheeler spaces against 17. The 3,150 mm stilt with a 650 mm beam provides 2,500 mm of modelled clearance. The wizard correctly rejected 3,000 and 3,049 mm rises, short by 50 and 1 mm against the configured clearance check. It returned review drafts at 3,050 and 3,150 mm. Existing pedestrian and vehicle conflicts, fire access, real site levels, service clearance and the 1,650 mm outdoor depth remain for review.

## Structural calculations on the same designs

Two local runs used the built-in solver. The first evaluated the supplied geometry as drawn with the software's test defaults. The second used the analysis API, which can try other sizes and grades in memory. The solver defaults in this experiment include seismic zone III, soil input II, M30 concrete and Fe500 steel. These are software test inputs. No site or soil evidence was supplied. D/C means the engine's demand-to-capacity ratio. SCWB is its strong-column/weak-beam joint check.

| Case | Highest original member | Original max D/C | Original SCWB | API max D/C | API status | API grade | Rating checks failed |
|---|---|---:|---:|---:|---|---|---:|
| T1 | C17_L1 | 0.932 | 79% | 0.932 | WARN | F | 1 |
| T2 | C5_L1 | 1.382 | 82% | 1.382 | FAIL | F | 2 |
| T3 | C7_L1 | 1.148 | 54% | 1.148 | FAIL | F | 2 |
| T4 | C2_L1 | 1.155 | 70% | 0.852 | PASS | A+ | 0 |
| T5 | C10_L1 | 1.135 | 74% | 0.849 | PASS | A+ | 0 |
| T6 | C4_L1 | 1.480 | 71% | 0.859 | PASS | A+ | 0 |
| T7 | C1_L1 | 1.118 | 80% | 1.118 | FAIL | F | 2 |
| T8 | C1_L1 | 1.505 | 53% | 1.505 | FAIL | F | 2 |
| T9 | C21_L1 | 2.092 | 51% | 0.875 | PASS | A+ | 0 |
| T10 | C3_L1 | 0.928 | 62% | 0.859 | PASS | A+ | 0 |

**None of the ten original sections passed all rating checks as drawn.** The API retained connected support paths in all ten. Five in-memory alternatives passed the numerical analysis, one case returned a warning with a rating veto, and four failed. No optimized alternative was committed. The area and parking evidence applies to the originals. Any change in section, grade or beam depth still requires coordination before adoption. Three of the five numerical passes, T4, T9 and T10, also have crossings for review.

**T7 remains blocked.** The highest D/C was 1.118 at stilt column `C1_L1` at (17,179, 22,400) mm. It was the only checked member above 1.0. The combined member and punching gate recorded zero punching failures. The second veto was SCWB at 80% of joints with a reported minimum ratio of 0.52. The score of 86 does not override grade F. The reported maximum drift ratio was 0.00153.

During verification, a sizing trial displaced T7 supports and was returned despite six isolates and 22 source discrepancies. The convergence loop now rejects that trial and keeps the last connected design. The final API result retains all 217 segments, 222 beams, zero isolated columns, zero source discrepancies and the same five crossing warnings. It reports non-convergence. The trial log includes attempted changes, including `rejected_disconnected_trial`. Read the returned model to identify the retained design.

## Verification and remaining failures

| Check | Result |
|---|---|
| Build, lint and types | All 37 workspace tasks passed. The final three affected packages passed all 8 available tasks. Existing bundler and runtime warnings remain. |
| Focused tests on final code | **171 passed across 24 files**, including all 127 structural tests, 25 mixed-area API tests, project revision tests, structural routes and diagnostic PDFs. The clean-machine control also ran without the historical file. |
| Fresh broader run | **2,260 passed, 12 failed and 27 skipped** across 306 files. Compared with SP2, the historical failure cleared, seven tests were added, none disappeared and none were newly skipped. The broad run used an isolated snapshot before the final disconnected-trial guard. The final guard and its extra regression were verified in the focused run and API replay. |
| Timing | Frame conversion took 616.7 ms against 500 ms and a digital-twin test took 18.09 ms against 15 ms under concurrent load. All 11 tests in those timing and solver files passed separately. Thresholds were unchanged. |
| Frontend | **277 passed and 6 failed** across 58 files, with the same six failures as SP2. Both connectivity panel tests passed. This was component coverage without a browser walkthrough. |
| Exact-area and default API | 10 coordinated review drafts plus a blocked low stilt. The 23 default cases yielded 16 drafts, 224 apartments, 64 reconciled floor budgets and 7 expected rejections. All 43 default and variant cases matched SP2 on area assessments, regulatory states and error codes. |
| Extra layouts | Of 20 variants, 16 yielded 116 apartment rows and 4 remained blocked with 44 diagnostic rows. Across the primary, default and additional draft sets this gives 468 apartment checks with overlapping inputs. The diagnostic rows are excluded from that count. |
| Local build | After the final refresh all 2,031 checked build files matched. All 34 main and default responses plus 4 wizard responses matched the isolated run on checked fields. All ten direct solver results matched. The API used loopback, the built-in solver, synthetic test data and isolated persistence. |
| Project protection | For both a detached column and a corrupted endpoint reference, both structural write routes preserved stale-revision conflicts (409), returned 422 for a current broken proposal and attempted zero writes. Analysis returned 200 with failure and zero automatic passes. The connected write control and revision-race tests passed. |
| Preservation | A 1,981-file starting checkpoint included existing work. No source deletions, staging, commits or stash operations. All 8,076 inventoried local data files, totalling 7,685,839,909 bytes, matched their hashes. Prior generated outputs were backed up. No live service restart, deployment, billing or external API key test was performed. |

The broader functional failures still cover seven social-spine layouts, concept count, the six-shape DXF ratio and legacy generation. The frontend failures concern CAD controls, discipline tabs and post-generation rendering. The suite is not fully green. An earlier broad run overlapped the introduction of the write guard and saw HTTP 200 instead of 422. The fresh run and direct API replay confirmed the rejection. A separate G+4 bare-grid test exposed an early block on diagnostic sizing. Its trial now reduces the reported drift ratio from 0.00588 to 0.00201 while leaving disconnected framing failed and non-converged.

The four no-utility variants remain blocked. T2 has a disconnected roof. T3 lacks one car and four two-wheeler spaces. T5 lacks two car spaces. T9 lacks six car spaces and has disconnected framing on five levels. Exact carpet alone does not release these proposals.

## Review files and replay

The archive includes the T7 plan in PNG and SVG, the area ledger, crossing locations and beam IDs, level totals, individual members, parking and access checks, the structural calculation summary, synthetic API and solver snapshots, and Node scripts. In the extracted `checks` folder run the following commands with Node 20. No credentials or live service are required. These scripts remeasure and reconcile the saved evidence. They do not rerun finite-element analysis.

```sh
node verify-frames.cjs
node audit-detail.cjs
node audit-routes.cjs
node audit-support.cjs
node audit-analysis.cjs
node check-edge.cjs
node check-matrix.cjs
node independent.cjs
```

## Decision before SP3.2

Keep the provisional option under review. Start with the T7 column, the joint failures and the six crossing locations. Establish whether each crossing needs a shared node, a different elevation or a changed layout with a structural engineer. Compare supported alternatives without moving the apartment boundaries or changing the exact carpet ledger. Recheck every proposed section against clear interior, parking, doors, movement paths, headroom and the source stations. Resolve the long spans and the four blocked variants before treating those layouts as viable. SP3.2 has not started.
