# SP3.3 | Fixed-height apartment and structural coordination

PlanCraft AI · 14–15 December 2026 · Local synthetic models · PROFESSIONAL REVIEW REQUIRED

**The wizard generated all 16 apartments at the requested carpet areas in Brave. Eight of ten reference layouts have a fixed-height structural alternative for review. No building is cleared for delivery.** The comparison leaves the source model unchanged. The original browser project still fails its engineering gate.

Automated checks provide engineering design assistance and require verification by a licensed Architect/Engineer before municipal submission.

## What changed for the builder

The same 48 × 54 m north-access brief previously returned a blocked draft twice. After the fix the wizard reached the editor, the export table showed zero difference for every apartment, and an independent measurement of saved revision 1 confirmed the result. The comparison then tested changes to the frame and windows without applying them to the project.

| Flat on each of four floors | Requested carpet, sq ft | Before fix, sq ft | After fix, sq ft | Built-up, sq ft | Super built-up, sq ft |
|---|---:|---:|---:|---:|---:|
| A · 2BHK | 850 | 915.79410 | 850 | 1,052.05152 | 1,284.87102 |
| B · 2BHK | 850 | 915.79410 | 850 | 1,052.05152 | 1,284.87102 |
| C · 3BHK | 1,250 | 1,404.16241 | 1,250 | 1,511.10663 | 1,845.51525 |
| D · 4BHK | 1,600 | 1,965.75705 | 1,600 | 1,953.85925 | 2,386.24923 |

Each 850 sq ft carpet equals 78,967,584 mm². The four flats total 4,550 sq ft per floor and 18,200 sq ft across the residential floors. The brief specified carpet targets only. The built-up and super built-up columns show measured results rounded for display. The CSV contains unrounded square millimetres and exact fractions for the common allocation.

The diagnostic draft reported 62.39510% loading. The exact design reports 49.48366%, with 1,232.43760 sq ft common area per floor. The improvement came from restoring the intended layout search. The structural comparison itself does not shrink the common floor plate.

### What the browser comparison actually changed

| Metric | Saved wizard project | Unsaved alternative |
|---|---:|---:|
| Concrete grade | M30 | M60 |
| Typical floor rise | 3,150 mm | 3,150 mm |
| Roof level | 15,750 mm | 15,750 mm |
| Stair tread | 250 mm | 250 mm |
| Maximum demand/capacity | 1.121 | 0.878 |
| Failed joints | 16 of 175 | 0 of 175 |
| Unjointed strict beam crossings | 5 | 0 |
| Window-head conflicts | 52 | 0 |
| Windows resized | 0 | 56 |
| Largest clear-interior gap for equal carpets | 1.687 sq ft | 1.594 sq ft |

Brave displayed 62 grids screened and three analyses. The trial moved a terminal support and rotated one stack. The comparison kept 14 cars and 20 two-wheelers against test demands of 13 and 17. A 650 mm deepest stilt beam beneath a 3,150 mm storey gives 2,500 mm model clearance. A deliberately deeper beam produced a 25 mm shortfall and was refused.

The revision remained 1 with 42 stilt columns, 43 beams and an engineering status of FAILED. The comparison displayed “Delivery blocked pending review. No changes saved.” A numerical result applies only to that specific trial, solver input and grade. M60 was enabled explicitly for testing. No material recommendation follows from it.

### How to repeat the comparison

1. Open a provisional, coordinated, north-access rectangular stilt apartment with exact carpet targets and a known parking group.
2. In **Structural**, let the original analysis finish. Open **Stilt layouts** and scroll to **Compare stilt layouts**.
3. For this experiment, select the M60 comparison and window resizing. Leave taller residential floors unchecked. All three options start off.
4. Select **Compare supports**. Review the original and trial figures, expand the window and stair details, and check each apartment. The JSON download contains the geometry and review findings. No trial is applied automatically.

## Browser testing before implementation

I used the existing Brave window and an isolated local service on port 3316 because the usual local ports were inactive. The test used the pre-change application bundle, built-in demo access and deterministic generation. After the wizard rejected the draft, I used a separate copy of the earlier T7 reference project to test the editor.

| Workflow | Observed behaviour |
|---|---|
| Project hub and four wizard stages | Tested count validation, plot dimensions, setbacks, authority, provisional stilt, parking group, open dining, individual targets and the final brief. The 12 m north road and setbacks left 2,156 m² buildable on a 2,592 m² site. |
| 2D Plan | Changed levels and toggled structural layers. The stilt schedule displayed 52 inferred beams against 43 in the stored model. |
| CAD | The layers loaded but the drawing area looked blank at the tested width. The downloaded synthetic DXF was 544,336 bytes, contained an ENTITIES section, 443 LINE and 880 LWPOLYLINE records, and ended in EOF. Rendering fidelity remains open. |
| 2D Sheet | The sheet compiled with 41 diagnostics including dimension and label conflicts. |
| 3D Interior, Building and Split | The furnished cutaway appeared after loading, with a detached-looking element. The exterior and alternate massing rendered. Checked switching floors and stair review. The split pane showed a loading indicator during inspection. No frame-rate measurement was made. |
| Structural | The original M30 reference reported 42 connected supports, 87/100 and FAILED. An initial browser timeout interrupted the joint and heatmap checks. Both views rendered in the final retest. |
| BIM and MEP | Opened the federated view, clashes, schedules, IDS and cost views. The application reported 990 hard clashes, 1,456 matrix entries, 58 reroutes and 75/100 metadata completeness. These are app-reported figures from the reference. This work did not independently count or resolve them. |
| Quality and Export | A 100/100 architectural score appeared alongside a failed continuity gate. The export view reported exact reference carpets, 49.48366% loading, unverified parking and 43 stilt beams. The architectural score cannot override the failure. |

Coverage included all nine studio tabs at workflow level. It did not exercise every command, import format, external AI provider, personal login, native ETABS installation, production storage or destructive operation. No paid AI call was required for this verification.

## Defects corrected and limits

**Wizard and API parity.** The earlier wizard API fixture used an empty prompt. The generated browser summary mentioned lifts, stairs, OTS and balconies. A free-text guard mistook this wording for custom placement instructions and skipped the exact-area search. Replaying the structured data with the full summary reproduced HTTP 422. The first part alone returned 200. The massing and placement paragraphs brought the miss back. The wizard now separates its own unchanged summary from appended clauses and edits when forwarding exact-area requests. The displayed brief is retained. Explicit placement instructions can still constrain the search. Older briefs without the summary marker keep their original behaviour.

**2D and structural display.** A missing annotation grid triggered a fallback that discarded the real beam network. The coordinated view now uses stored members. The repaired browser drawing showed 43 beams including B42 at 300 × 650 mm over 8,221 mm. The wizard reports floor-to-floor rise separately from clear height and shows estimated roof rise to the millimetre. The first comparison panel overlapped the right-hand floor selector. I moved it to the left and verified the corrected position in a fresh Brave tab.

**Taller floors and stair fit.** The old T7 trial raised residential floors from 3,000 to 3,400 mm and shortened 250 mm treads to 216.67 mm. The new checks reject this result. They check floor alignment, flight dimensions, riser closure, landing fit, modelled stair entrances and swings. They use the existing 175 mm riser and 230 mm tread screening values and reject any tread reduction. These are internal software criteria. The 3,000 mm reference floors differ from the 3,150 mm browser input.

**Windows.** The opt-in search lowers conflicting heads to the modelled beam soffit, then seeks extra width within the original straight wall slot. It keeps the sill, room, opening type and door locations. The generator’s 150 mm jamb allowance is retained. Another opening can absorb a shortfall only within the same room and operating group. Individual windows can gain or lose rectangular area, and rounding up widths can add a small amount of opening area. No floor area is added. A head at the soffit still requires construction tolerance and lintel checks. Rectangular opening area cannot establish actual daylight, ventilation, guarding or hardware feasibility.

**Vertical records.** The browser trial retained 300, 750, 900, 1,050 and 1,500 mm sills. Window heights ranged from 800 to 2,450 mm. Door and passage heights were 2,100 mm and modelled parapets 1,100 mm. The ten stair runs had 1,500 mm landing dimensions. Eight had a modelled overhead gap, with a smallest value of 2,825 mm. Two roof approaches lack sufficient overhead geometry. Missing slab thickness uses the 150 mm projection assumption. The project lacks a finished ground datum, so its plinth above ground remains unknown. These are case-specific model dimensions.

## Ten reference layouts

Each reference uses a 3,150 mm stilt and four 3,000 mm residential rises. All eight selected alternatives retain a 15,150 mm roof elevation and 250 mm treads. These are a separate test series from the live wizard. In particular, T7 uses the same apartment sizes but a lower residential rise. The original T7 had 15 failed joints and a peak demand/capacity ratio of 1.118.

The figures are from the built-in analysis engine. “Heads” counts original window-head conflicts. D/C means the highest reported demand divided by capacity. The two blocked rows show rejected trials, chosen here by fewest failed joints and then lowest D/C. No design was selected in those two cases.

| Case | Carpet targets per floor, sq ft | Heads | Analyses | Result | D/C | Failed / checked joints | Longest span, mm | Windows changed |
|---|---|---:|---:|---|---:|---:|---:|---:|
| T1 | 850, 850 | 16 | 6 | Review | 0.848 | 0 / 78 | 7,074 | 16 |
| T2 | 850, 1,250 | 20 | 5 | Review | 0.883 | 0 / 72 | 10,600 | 20 |
| T3 | 550, 900 | 20 | 14 | **Blocked** | 0.847 | 6 / 60 | 10,600 | — |
| T4 | 750, 850, 1,250 | 28 | 2 | Review | 0.876 | 0 / 119 | 7,088 | 28 |
| T5 | 850, 1,250, 1,600 | 48 | 2 | Review | 0.850 | 0 / 141 | 7,313 | 52 |
| T6 | 850 × 4 | 44 | 4 | Review | 0.875 | 0 / 109 | 7,974 | 56 |
| T7 | 850, 850, 1,250, 1,600 | 52 | 3 | Review | 0.876 | 0 / 175 | 8,221 | 60 |
| T8 | 850, 900, 1,250, 1,600 | 56 | 13 | Review | 0.849 | 0 / 121 | 8,600 | 64 |
| T9 | 550, 750, 950, 1,800 | 24 | 4 | **Blocked** | 1.378 | 6 / 107 | 9,774 | — |
| T10 | 900, 850, 1,250, 1,600 | 56 | 3 | Review | 0.855 | 0 / 134 | 10,200 | 48 |

The search considers up to nine candidate layouts and 18 analyses per case. All eight selected trials used experimental M60. Across these trials the application reported zero failed joints out of 949, zero strict beam crossings without a joint and zero remaining opening-head clashes. The trials passed the software screen with peak D/C at or below 0.92. The independent geometry check did not reproduce the structural solver.

**Why two remain blocked.** In T3 the diagnostic trial still fails the strong-column/weak-beam check, including the C4 stack on five levels. A satisfactory overall D/C alone cannot clear that check. T9 also fails the member strength/punching gate. The bounded search found no acceptable alternative. This leaves different core and support layouts to evaluate.

### Area and opening verification

- **128 original apartments** reconciled individually across the ten reference models. The selected eight layouts cover **104 of these apartments**. The other 24 have no selected alternative. The 16 browser apartments are a separate run.
- **Zero carpet error at the stored precision** in each selected apartment. Floor and unit identities, requests, measured carpet, built-up and the exact fraction for super built-up were preserved. The independent check uses integer coordinates at half-millimetre resolution for these orthogonal plans. It counts unit interior and internal partitions for carpet, excludes voids from unit outlines for built-up, and cross-multiplies the proportional allocation of common area for super built-up. These are the application's definitions for the tested briefs.
- **Clear interior after columns** increased in 64 of the 104 and stayed unchanged in 40. Equal measured carpets can still have different floor space available for furniture. The T7 difference between the two 850s decreased from 1.68695 to 1.59411 sq ft. The previous taller trial reached 1.18683 sq ft but reduced stair tread depth, so it no longer qualifies.
- **364 original head conflicts** across all ten layouts, of which 320 were on the eight with alternatives. The check remeasured 848 windows grouped into 792 combinations of room and opening characteristics. In the eight trials 344 windows changed size. The count differs because supports move and nearby windows can compensate for lost opening area. No group lost rectangular opening area. The check also compared wall reference, opening identity, sill, type, jamb spacing for changed openings and beam overlap.

### Vertical, parking and site issues still open

- Of 80 stair runs in the alternatives, 16 have no reliable overhead gap measurement. The 80 beam overlaps with nominal lift outlines include edge overlaps, ten per building. A nominal 2,000 × 2,200 mm enclosure with a 1,050 mm entrance still needs the actual wall build-up, shaft clearances, pit, overrun and finished soffit. The comparison prevents any increase in the overlap count. It cannot establish whether an existing edge overlap projects into the usable shaft.
- T2 and T10 still have spans exceeding ten metres. The reported span/depth check is preliminary. Deflection under service loads, creep and vibration remain unverified.
- The eight alternatives retained 83 marked car bays and 114 two-wheeler spaces in total. Across the ten source models the route study covered 106 car examples, 40 walking routes and 20 straight emergency approaches. Twenty-four car examples involved reversing at a gate. Thirteen of the 106 used a second turn, including two of the reversing examples. Street manoeuvres, gradient, pedestrian crossings, emergency vehicle movement and fire access remain open. The wizard’s preliminary parking estimate can differ from the final marked count.
- The test used the Pune/PCMC/Thane parking group. The structural analysis can fall back to Mumbai. A parking group cannot identify the property's city or supply the missing site inputs. Confirm the survey, ground datum, jurisdiction, site loads and rule version before relying on the output. References for future review include the [Maharashtra DTP city-specific regulations](https://dtp.maharashtra.gov.in/wp-content/uploads/2025/01/UDCPR%2010.3%20City%20Specific%20Regulation.pdf) and [BIS SP 73:2023](https://www.bis.gov.in/wp-content/uploads/2024/02/SP-732023-Standardized-Development-and-Building-Regulations-2023.pdf#page=226). This change adopts no new municipal rules.

Of 20 additional single-floor and no-utility inputs, all 160 apartment rows retained exact carpets. Sixteen inputs cleared the combined area, parking and frame checks for review. Four no-utility inputs remained blocked, confirmed by separate comparison requests.

| No-utility variant | Reason for refusal |
|---|---|
| T2 | Incomplete or disconnected terrace frame |
| T3 | Short by one car and four two-wheelers |
| T5 | Short by two cars |
| T9 | Short by six cars, with disconnected or incomplete stilt and residential frames |

## Software verification and preservation

| Check | Outcome |
|---|---|
| Build, type checking and lint | 20 of 20 tasks succeeded across seven packages. The final UI rebuild used 17 cached tasks. The installed build matched 2,039 tested output files. Three.js and large bundle warnings remain. |
| Mixed generation API | 23 requests, 16 accepted and seven expected refusals. Independently reconciled 64 residential floor budgets covering 224 apartments. |
| Existing generation behaviour | Compared 54 requests with the earlier run. All 51 returned models or drafts matched, including 7,353 doors and 4,698 windows. The four older wizard fixtures also matched. Their empty prompts missed the browser defect. |
| Source framing | Compared 60 levels, 1,501 columns and 1,577 beams across the ten reference sources. The source frames were preserved. |
| Local HTTP checks | Both structural save routes refused stale revisions with 409 and invalid coordination with 422, including missing supports, stale endpoints and the original T7 conflicts. Analysis could still return 200 with a failed design verdict. All 14 final comparison responses were read-only. |
| Focused tests | The final isolated run passed all 181 tests in 24 files, including 34 mixed-apartment API tests. All 13 focused wizard and comparison UI tests passed in a separate run. |
| Broad root tests | 306 files, 2,271 passed, 27 skipped and 12 failed. Ten failures match the earlier baseline. Two timing assertions also failed under load. |
| Frontend tests | 59 files, 279 passed and six failed. Same six failures as the baseline, with no missing tests. A test WebSocket port was occupied. |

**Why the full suite is still red.** The ten existing root failures cover seven social-spine layouts, concept count, the six-shape DXF/window ratio check and a legacy Phase 1 generation test. The frontend failures concern the CAD workspace, edit/discipline controls and four post-generation rendering assertions. A successful browser walkthrough does not clear those assertions. The broad root run preceded the final save-route and span reporting refinements. Focused tests and local HTTP checks covered the revised paths.

The two extra root failures measured 16.231 ms against a 15 ms limit for semantic queries and 850.338 ms against 500 ms for the tower. A concurrent focused run also missed the tower limit at 605.425 ms. Three further tower checks failed during concurrent work. Once the other jobs ended, three successive serial runs passed all six tests in the two files, with the original limits unchanged. Performance under load remains a risk. During verification I also corrected a wizard test setup that had left stilt coordination inactive and a rounded roof-height assertion that needed millimetre precision.

**Workspace.** The initial inventory contained 1,987 source paths and pre-existing local edits. The comparison against the tested copies found only 16 changed code and test files, including two new planning-engine modules. This document is additional. HEAD and the staged diff remained identical. All 8,076 inventoried local data files (7,685,839,909 bytes) matched their original hashes. Build outputs were backed up and rebuilt. The source patch passed whitespace and reverse-application checks against this workspace. No commit, external deployment, client project update or trial application was made.

### Repeating the evidence checks

Extract the companion ZIP to a writable folder. Using Node.js 20 in that folder, run the following commands. The first remeasures all ten original models, then checks identities and arithmetic against the exported browser ledger. The second remeasures the selected alternatives and rewrites the three derived CSVs in the extracted checks folder.

```sh
node checks/verify-ledgers.cjs
node checks/verify-results.cjs
```

The archive includes the synthetic reference geometry, trial responses, browser area ledger, route and edge-case tables, test comparisons, HTTP refusal records and the 16-file source patch. The patch is relative to the local pre-change state. The verification scripts read saved evidence without connecting to a server. They do not run Brave, rebuild the app or execute an independent finite-element analysis.

## Recommended order after this review

1. Resolve T3 and T9 and the four no-utility cases by testing alternate core, support and bay layouts against the same apartment ledger. Keep refusal as the expected outcome until each case actually clears its gates.
2. Obtain site and lift inputs, model stair roof access and finished clearances, verify serviceability and test driveway and pedestrian interaction. Require professional review before a trial can become a project revision.
3. Reproduce the existing generation and frontend failures one by one. Prioritise the blank CAD view, drawing conflicts and split-view loading. Profile 3D frame times and repeat the two timing checks under controlled load.

SP3.3 stops at comparison and reporting. The next milestone has not been started.
