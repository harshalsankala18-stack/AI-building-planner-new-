# EA.1 and EA.2 · Apartment measurement and input feasibility

14 December 2026 · Local verification · India Standard Time

## Decision for the builder

The software can identify measurement errors, reject inconsistent requirements before planning and distinguish an unsuccessful layout search from an impossible brief. The original mixed layout still misses every mandatory carpet target. The size and layout optimizer belongs to EA.3 and EA.4. No approved building was supplied for those missed targets.

The area system uses millimetres and square millimetres internally. For contractual inputs, 1 ft² equals 92,903.04 mm². Decimal input is preserved to the precision of the number received by the application. Proportional shares are kept as fractions until presentation. A mandatory excess or shortage of any representable size fails. The separate gross-floor reconciliation criterion is an absolute residual strictly below 0.001 mm². Meeting the floor criterion cannot excuse a missed apartment target.

## EA.1 · What the reported quantities mean

| Item | Measurement used in this implementation |
| --- | --- |
| Carpet | Usable interior of the identified flat after clipping physical walls, plus the union of its eligible internal partition solids. A partition must connect rooms with compatible ownership. Other wall solids take precedence at intersections. An opening boundary does not create a wall solid. |
| Private exterior | A separate outdoor measurement covers exclusive balconies, verandahs, terraces and clearly identified outdoor utilities. It is excluded from carpet. |
| Utilities | An explicitly enclosed, apartment-owned interior utility can contribute to carpet. A service or outdoor utility does not. Missing enclosure evidence for a unit utility is reported as unverified. |
| Built-up | The apartment boundary polygon minus its net void cells. The canonical boundary establishes the wall allocation. The model does not infer a different surveyed wall face or contract from the room labels. |
| Super built-up | Built-up plus a share of the remaining non-void area of the same residential floor, proportional to that apartment's built-up. A single floor pool is used. Separate parking, amenity or other floors are not allocated. |
| Missing evidence | Unknown wall uses, invalid shapes, ambiguous ownership, unsupported intersections, inconsistent floor identities and incomplete measurements block verified delivery. Angled edges are reported numerically and cannot qualify as exact contractual measurements in this release. |

For India, the statutory reference for carpet is [section 2(k) of the Real Estate (Regulation and Development) Act](https://www.indiacode.nic.in/bitstream/123456789/19164/1/real_estate_act_2016.pdf#page=2). The built-up and super built-up rules above are explicit planning conventions. A project-specific review is needed for wall faces, ownership, shared components and saleable-area treatment. The calculation does not certify RERA, UDCPR, municipal or structural compliance.

The measurement algorithm examines disjoint cells created by room, wall, void, apartment and floor outlines. On orthogonal geometry it constructs areas from decimal endpoints, reads the original floor ledger independently and compares gross area, void and each unit boundary. It checks unassigned space, overlap, room/void conflict and full distribution of the pool separately. The exact super built-up fraction in mm² is available as `breakdown.exactSuperBuiltUpMm2`. Standard report fields remain numeric for compatibility.

### Results on the original R09 mix

This is a simulated project on a 48 × 54 m rectangular parcel with a 12 m north road, 3/2/2/2 m setbacks, stilt parking, compact OTS, four typical floors and seed 1. Each of the following rows occurred on all four floors. Values in ft² are rounded here for readability.

| Flat | Carpet requested | Carpet measured | Signed difference | Built-up | Common share | Super built-up |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| A · 2BHK | 850 | 883.441691 | +33.441691 | 1,083.645917 | 406.795211 | 1,490.441128 |
| B · 2BHK | 850 | 883.441691 | +33.441691 | 1,083.645917 | 406.795211 | 1,490.441128 |
| C · 3BHK | 1,250 | 1,243.077258 | −6.922742 | 1,405.558957 | 527.639742 | 1,933.198699 |
| D · 4BHK | 1,600 | 1,655.505097 | +55.505097 | 1,817.205336 | 682.169716 | 2,499.375052 |

The old unit polygons included an open-to-sky court straddling C and D. With wall solids accounted for, the court contained 9,928,000 mm² of net void on each residential floor. Each flat had 4,964,000 mm², approximately 53.432051 ft², incorrectly included in its previous built-up number. The revised method deducts the void at the correct locations before distributing the remaining common floor area. Carpet values were unchanged. The recalculated super built-up shares of all four flats changed.

| Independent check per floor | Raw area in mm² | Area in ft² |
| --- | ---: | ---: |
| Gross floor | 698,660,600 | 7,520.320110 |
| Net void | 9,928,000 | 106.864103 |
| Apartment built-up total | 500,752,600 | 5,390.056127 |
| Common pool | 187,980,000 | 2,023.399880 |
| Distributed common pool | 187,980,000 | 2,023.399880 |
| Gross residual, unassigned, overlap, room/void conflict | 0 each | 0 each |

The void was deducted from both gross allocable area and private boundary coverage. It was never distributed to apartments as common space. Carpet requested was 4,550 ft² per floor and the result was 4,665.465737 ft². The excess across four floors is 461.862949 ft². Flat C remains undersized. The signed total cannot offset individual misses.

### Independent verification

- A synthetic four-floor reference uses dimensions in feet that can be checked by multiplication. The four widths are 34, 36, 50 and 64 ft. Usable depth is 25 ft, balcony depth is 5 ft, and an additional common strip is 7.5 ft deep. All 48 independently supplied requirements matched. A one-millimetre reduction in the first room of the third floor made only that floor fail its measurement reconciliation. This positive control tests measurement only. It does not establish that the generator can produce a habitable design with this mix.
- A separate control covers overlapping internal wall solids, an external-wall intersection and an open edge. Another places a 100 ft² OTS in a 200 ft² unit polygon and requires exactly 100 ft² in all three categories. Further controls cover ambiguous utilities, verandahs, fractional coordinates, invalid walls, unresolved ownership, decimal precision and a recurring one-third allocation.
- The packaged server was also checked by an independent verifier outside the application. It uses integer half-millimetre coordinates, polygon shoelace areas, point-in-polygon tests at cell centres, wall rectangles and integer cross products. It imports no application geometry or measurement functions. It matched all 144 quantities across 48 flat-and-floor rows from three generated briefs. It independently checked the partition and usable-interior breakdown, void deductions and common-pool distribution. These cases cover straight orthogonal geometry.
- The three generated briefs used carpet targets of 850/850/1,250/1,600, then 850/900/1,250/1,600, then the second mix with additional 990 built-up and 1,250 super built-up targets on A. Each response was HTTP 422 with a diagnostic draft. Remeasuring the repeat yielded identical rows. Changing a cached result to EXACT failed to bypass the GLB export check.

## EA.2 · Feasibility decisions

The wizard, worker, direct planner and API share the same checks. The API evaluates the necessary conditions before choosing a provider. One normalised brief is used for the flat identities, targets and priorities. Legacy automatic BHK sizes remain sizing hints. Explicit secondary targets cannot silently enter automatic mode.

For a common pool, every locked pair of super built-up and built-up values sets the same multiplier k = S / B. For a second flat with S and carpet C supplied but no B, the implied B = S / k must be at least C. Without S, the minimum required per flat is k times the supplied built-up or carpet. Without any locked pair the lower bound for k is one. The sum is compared with the available rectangular envelope after effective setbacks, per floor. Required and available areas are compared as exact fractions. Advisory values remain advisory. The check intentionally avoids guessing a core allowance, mandatory FSI treatment or regulatory exclusions. Shape checks still run separately.

| Situation | Result |
| --- | --- |
| Malformed, missing, non-positive, out-of-order or ambiguous fields | HTTP 400 with an actionable field reference |
| Two mandatory 1,000 ft² built-up flats request 1,250 and 1,400 ft² super built-up | HTTP 422 AREA_LOADING_CONFLICT, naming both flats |
| A fixes k = 1.25 and B requests 900 carpet and 1,100 super | HTTP 422 AREA_IMPLIED_BUILT_UP. B would have only 880 ft² built-up |
| Four mandatory 6,100 ft² flats on the sample site | HTTP 422 AREA_EXCEEDS_ENVELOPE. The required 24,400 ft² fits on the raw plot but exceeds its 44 × 49 m envelope |
| Four mandatory 7,100 ft² flats | HTTP 422 AREA_EXCEEDS_PLOT |
| No mathematical contradiction detected | NO_CONFLICT_FOUND allows the separate layout and validation stages to run |
| A search ends with a missed mandatory target | SEARCH_EXHAUSTED and HTTP 422 AREA_REQUIREMENTS_UNMET. The search covered the current generator only |
| Evidence incomplete | NOT_VERIFIED. No exact approval is issued |
| All mandatory measurements exact | EXACT for area only. Other checks still apply |

An impossible brief returns no draft and consumes no AI generation in the tested paths. A completed search with a near miss provides a review-only draft. The wizard shows a floor selector, signed differences, the complete measurement breakdown and floor reconciliation. No previous canonical project is overwritten.

## Key and API findings

The configured key did not produce a Gemini completion during this review. The local backend selects GEMINI_API_KEY, falling back to GOOGLE_API_KEY. The primary key was present, there was no shell override, and the optional Cloudflare credentials were absent. The live check used the selected environment and a fixed prompt requesting the word OK with at most 32 output tokens. No plan or client file was sent. No secret or raw provider response was written to the report.

| Direct Google request | Result |
| --- | --- |
| Text model metadata, gemini-4-hydrogen | HTTP 200, generateContent advertised |
| Image model metadata, gemini-nano-banana-2.1 | HTTP 200, generateContent advertised |
| Text generation on the selected model | HTTP 403 PERMISSION_DENIED. Error text included account, project, verification and billing indicators |
| Image generation | No paid image request sent. The result remains unverified |

The metadata calls alone cannot demonstrate generation access. Text, prompt enhancement, planning assistance, interior and exterior AI, floor-plan photo requests, rendering and structural/BIM advice use the Gemini integration. A successful text call cannot independently establish image access. A Cloudflare integration has separate optional credentials. Local deterministic planning, geometry measurement, standard model projection and area checks do not require a Gemini completion. Each AI route has its own fallback or error handling.

The older /api/ai/status?probe=1 implementation equated model metadata success with live availability and cached it globally. The 3D badge claimed text and image readiness for a configured key. Both status aliases now read recent model-specific evidence from actual text completions. Polls do not contact Google. The badge distinguishes configuration, unverified access and text success. Image access remains unverified on this endpoint. Evidence is process-local and a positive text result expires after five minutes.

**Keep the existing key for now.** A new key in a restricted project can encounter the same denial. The precise restriction is unknown. Review [AI Studio Projects](https://aistudio.google.com/projects) and the [verification instructions](https://aistudio.google.com/docs/verification). If Google indicates a billing issue, inspect [AI Studio Billing](https://aistudio.google.com/billing). Check the key's project, API access and any restrictions. Rotate a compromised, revoked or explicitly blocked key. Use [Google's troubleshooting guide](https://aistudio.google.com/docs/troubleshooting#project-unavailable) if access remains denied. No credentials, account settings or billing configuration were changed.

After the account owner resolves the indicated issue, a locally authorized check is `node --env-file=.env scripts/verify-gemini.mjs` from the application root. This is a real provider request and can use credits. A successful result must contain the requested text. If the key changes, restart the backend with the updated environment. Verify the application's own text generation and a separate authorized image operation before declaring the full AI workflow available.

## Verification results

| Test run | Passed | Failed | Skipped |
| --- | ---: | ---: | ---: |
| M1.3 workspace | 2,152 | 13 | 23 |
| M1.3 frontend | 272 | 6 | 0 |
| EA.1 and EA.2 final workspace, 302 files | 2,170 | 14 | 23 |
| EA.1 and EA.2 final frontend, 58 files | 275 | 6 | 0 |
| Combined final runs | 2,445 | 20 | 23 |

All 22 new assertions passed in the final runs. No previous test disappeared or was newly skipped in the comparison. The 19 previous failures remain. The additional failure was the existing structural frame conversion and solve performance assertion. It recorded 537.6495 ms against a strict 500 ms budget. That assertion passed in the earlier workspace run. In three subsequent independent processes all three tests in that file passed each time. Vitest reported 379, 351 and 357 ms for the entire timed test case on those repeats. These are test durations, not direct readings of the internal timer. The test and threshold were unchanged. Treat the budget overrun under load as unresolved. The full-suite count retains the failure.

### What was verified

- The final release build, lint and typecheck passed 37 of 37 tasks, all uncached. The selected measurement, precision, feasibility and provider checks passed 56 assertions with four optional live checks skipped. The dedicated TypeScript check of the four new test files passed. These counts overlap with the broader runs below.
- Replaying the 20 seed-1 historical cases three times and the 13 direct shape checks reproduced the previous normalized SHA-256 `af66b293aa4c5e959b710192bfd0d0c745f9b2f7d403213a8c2068c8ac698cc7`. This preserves historical behaviour, including known failures.
- Chrome 159.0.8154.58 on desktop and 390 × 844 mobile verified blocked progression, accessible field identification, correction of conflicting ratios and implied built-up, retained input precision, visible diagnostic draft, floor switching, 16 report rows and four reconciliation entries. No unexpected page errors or canonical PUTs occurred. On narrow screens the comparison table scrolls horizontally.
- Frontend and workspace results are counted separately. Initial runs caught the field-reference defect and an automatic-mode guard test executed during a source update. The fixed-source reruns supersede those runs. No timing threshold or pre-existing assertion was removed to obtain a pass.
- Warnings included the earlier circular dependency and bundle-size warnings in CAD and Pascal, third-party WebGPU export warnings, Node 20 compatibility notices and a development WebSocket port collision. All 58 frontend files ran. No staging database, licensed ETABS run, native DWG workflow or real image generation was verified.

### Remaining work

The outstanding M1.3 failures are listed separately from the area checks. The named assertion comparison lives in the evidence folder.

| Existing category | Count | What still needs investigation |
| --- | ---: | --- |
| Residential design quality | 7 | Social-spine room, bathroom and courtyard relationships across seven shape cases |
| Staircase circulation | 1 | Three-unit plan and secondary stair access |
| Utility-room intrusion | 2 | C2_L2 intersects the flat 01 utility room in the export checks |
| H-shaped frame | 1 | G+7 drift assertion from the six-shape comparison |
| Historical frame probe | 1 | Saved connectivity expectation differs from the recalculated frame |
| Concept variants | 1 | The reference image rotation assertion |
| Frontend | 6 | CAD workspace, discipline control and four stage-content assertions |

EA.3 should prove that the solver can deliberately construct a feasible single-apartment target from a brief. EA.4 should handle coupled boundaries in mixed floors. The current initial sizing weights can still mix a supplied built-up number with a neighbouring carpet number. EA.5 should incorporate the independent quantities into the search itself. The preflight and measurement gates do not imply those layout problems have been solved. Legacy schedules without the versioned area brief and regulatory checks outside the new measurement route must be reconciled separately. M1.4 still needs whole-model validation after edits and repair and a consistent release decision for every delivery path. No later milestone was started.

## Work and verification log

Approximate local times on 14 December 2026. Runs overlap because builds and tests used isolated copies.

| IST | Action and observation |
| --- | --- |
| 01:19 | Recorded HEAD fe99a51, 182 modified and 91 untracked files before editing. Created original-source and local-data backups. Sent two metadata requests and one short text request to Google. Metadata returned 200, generation returned 403. |
| 01:20 | Verified 1,955 source entries and 8,076 local data files against their copies. Traced provider resolution, setback calculation, unit weights and measurement paths. Checked Google’s guidance on verification, billing and blocked keys. |
| 01:21 | Reproduced the mixed layout using the previous package. Confirmed outdoor utility classifications and implemented exact decimal and rational operations plus early contradiction checks. |
| 01:22 | Backed up 1,503 existing generated outputs. Extended typed area inputs, measurement evidence and preflight handling. Verified the initial core build. |
| 01:23 | Inspected C and D boundaries and the shared OTS. Implemented a geometry sweep for net voids, eligible interior partitions and independent room ownership. |
| 01:24 | Built the three base packages. Integrated per-floor verification, exact share comparison, measured apartment statements, planner checks and structured API responses. |
| 01:25 | Integrated wizard and worker checks and the expandable floor and apartment breakdown. Started a clean 37-task build in the verification copy. |
| 01:26 | Confirmed the new geometry measured exactly 9,928,000 mm² of court void in the sample and matched all baseline carpet measurements. Added synthetic positive and negative controls. |
| 01:27 | First targeted run passed 32 assertions. Found the older model-metadata readiness check and the 3D badge's reliance on configuration alone. |
| 01:28 | Shared model-specific text evidence between API status routes. Removed the misleading readiness claim. Added backend, provider and wizard tests. |
| 01:29 | Fixed a missing explicit TypeScript type on the optional preflight result. Started the broad regression comparison. |
| 01:30 | Tested contradiction, capacity, mandatory rejection, advisory opt-in, deterministic repeat and a falsified cached export approval over HTTP. The initial full build had 36 successful tasks and the earlier backend type error. |
| 01:31 | Rechecked backend types and separately checked all new test files. Ran desktop and mobile Chrome against disposable local data. Verified correction of contradictory targets and draft-only rejection. |
| 01:32 | Built a separate integer-coordinate measurement control. It reproduced the results for the first mixed project. |
| 01:33 | Completed all three independent measurement comparisons. Protected unversioned automatic requests from silent secondary-target loss. Started a second isolated release build. The first UI run caught one field-identification defect in a new test. |
| 01:34 | Corrected secondary target field paths and associated the failing field with its accessible validation message. Started a full frontend rerun. |
| 01:35–01:36 | Reviewed the provider dependency paths and calculated the updated measurement tables. Prepared a reproducible record of the assumptions and exclusions. |
| 01:37 | Verified the simulated 403, both AI status aliases, both health aliases and deterministic fallback without sending any additional provider requests. Reviewed source preservation and the isolated patch. |
| 01:38 | The final frontend run passed 275 assertions. All six failures already existed in the M1.3 frontend baseline. No previously running check disappeared. |
| 01:39 | The first 302-file workspace comparison reported 2,170 passes, 14 failures and 23 skips. One newly introduced guard test ran after its shared module had been loaded earlier in that same run. |
| 01:40 | The guard test passed in a fresh process. Started a repeat workspace run with the source held fixed. Eight selected test files passed with 56 assertions and four live skips. The additional TypeScript check also passed. |
| 01:41 | The final uncached 37-task build, lint and typecheck completed in 7m 22.708s. Ran the packaged HTTP cases, all independent measurement controls, simulated denial and Chrome again. Verified field-specific screen-reader references. |
| 01:42 | Refreshed 50 generated paths, including 24 additions, after comparing the prior hashes. All 1,511 files in the verified package set matched afterward. Rehashed all 8,076 pre-existing local data files with no difference. Created the 48-row audit CSV and started the extended replay. |
| 01:43–01:46 | Monitored the independent workspace run and extended benchmark. All 20 benchmark cases ran three times and the report included 13 direct shapes. Its normalized SHA-256 matched the preserved reference. |
| 01:47–01:48 | Rechecked the broad regression report. The final workspace run contained 13 existing failures and one further timing failure. All 19 new non-frontend tests passed. |
| 01:49 | All three isolated structural repeats passed. Preserved the failed full-suite timing result, completed the report and reviewed file changes. |

## Reproduction and preservation

A comparison of all 1,511 generated files in the five affected packages found zero differences after updating 50 generated paths, including 24 additions. Older hashed files were left in place. In a separate comparison, all 8,076 original local data hashes still matched. The isolated source patch passed a reverse applicability check without applying it.

The original source baseline was the existing, uncommitted M1.3 checkout. It contained 273 prior changes. This task touched 15 existing source paths, 13 of which already had local edits. It added eight implementation and test files plus this report. Nothing was staged, committed, deployed or pushed. The .env file was left alone. No dependency was added or upgraded.

Verification used local Node 20.18.0 and pnpm 9 with synthetic data in separate copies. Existing project data was backed up and checked by SHA-256. The temporary services listened on loopback and were closed after testing. The full workspace run used the original temporary historical frame probe fixture. No client drawings were sent to an AI provider.

Key commands for reproducing the software checks in an isolated checkout with the same dependencies and no live credentials are shown below.

```powershell
pnpm.cmd exec turbo run build typecheck lint --force --continue --concurrency=2
pnpm.cmd exec vitest run ea12- m13- stage-v1-rera-and-corners stage-x-ai-routes real-provider-smoke --silent --maxWorkers=1 --minWorkers=1
pnpm.cmd exec vitest run --maxWorkers=4 --minWorkers=1 --silent
pnpm.cmd --filter @ai-floor-planner/frontend exec vitest run --maxWorkers=1 --minWorkers=1 --silent
```

### Local evidence

The sibling folder `../EA12-1214` includes the following verification records. The folder also contains private original backups and should remain local.

| Evidence | Files |
| --- | --- |
| Redacted live status and isolated simulations | google-availability.log, simulated.log, final-sim.log |
| Build and type checks | release.log, release-final.log, api-check.log, extra-final.log |
| Regression comparison to M1.3 | comparison-stable.json, comparison-ui-final.json, gates.log, frame-1.json through frame-3.json |
| Measured data | apartment-audit.csv, measurements-R09.json, measurements-unequal.json, measurements-independent.json |
| Independent calculations | oracle.cjs, oracle-R09.json, oracle-unequal.json, oracle-independent.json |
| Local browser checks | final-browser.log, final-conflict.png, final-details.png, final-mobile.png |
| Preservation | review.json, refreshed.json, ea12.patch |

Automated checks provide engineering design assistance and require verification by a licensed Architect/Engineer before municipal submission.
