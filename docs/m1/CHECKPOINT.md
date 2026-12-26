# PlanCraft AI • M1.1 and M1.2 checkpoint

13–14 December 2026 • Local verification • Stop before M1.3

**Decision** — The preservation, benchmark, backend contract fixes and workspace compilation checks are complete. Allow further development after review. Keep release and engineering acceptance blocked. This checkpoint does not establish structural safety, regulatory compliance, complete interoperability or production readiness.

## M1.1 • Preservation

The starting Git commit was `fe99a5131559d19b6642e5d85bb740c8cb1eadfc`. Starting status included 143 modified tracked files and 74 individual untracked files. No changes were staged. The local recovery directory is `D:\AI-FLOOR-PLANNER-SAAS-main\M1-1213`, a sibling of the repository.

- Verified a full Git bundle, a source snapshot of 1,938 files (182,783,849 bytes), staged and unstaged patches, status and SHA-256 manifests. The bundle includes the existing history and stash ref. The working tree overlay includes the pre-existing uncommitted work.
- Copied and hashed another 8,076 files (7,685,839,909 bytes) from the root output and backend data/output directories. Rechecked all original data and copies after the runs. Zero missing, different or corrupt files. This excludes ignored credentials, remote services, dependency installations and unrelated caches. Keep this local backup private.
- Used separate baseline and revised checkouts with the same installed dependencies and separate build, storage and test outputs. Browser tests used disposable local ports and synthetic data. No production deployment, account changes, remote data writes, commits, staging, reset or cleanup of existing work.
- The exact code change set contains 30 modified files, including 15 with pre-existing edits, and 5 new files. Three additional documentation files record the checkpoint. No original source was removed. Final expanded status is 158 modified and 82 untracked. See the local files `RECOVERY.md`, `status-before.txt`, `status-after.txt`, `changes.json`, `m1-code.patch` and `review-data.json`.
- Refreshed generated AI declarations in the working checkout after backing up all 344 files in that package's ignored dist directory. The backend also passed a direct no-emit check against the updated declarations. The existing running server was left untouched.

## Deterministic reference cases

[Fixture and runner](../../packages/backend/src/__tests__/milestone-1-baseline.test.ts) • [Recorded results](benchmark.json) • [Pending product cases](ROADMAP.md)

The extended run covers 12 reference cases and eight additional presets. Each case is generated three times with fixed seed 1 through the actual generation handler with Gemini disabled. A separate direct planning run evaluates each of the 13 shapes. The extended report was byte-identical across the original and revised application before a later display-only Wi-Fi query optimization. That edit has its own parity test below. Its SHA-256 is `af66b293aa4c5e959b710192bfd0d0c745f9b2f7d403213a8c2068c8ac698cc7` with LF line endings.

The baseline compares occupied polygons, apartment boundaries, room-to-unit associations, walls, openings, canonical columns and beam endpoints, analytical members, indexed node connections, nodal loads, restraints, seismic weight, validation findings and the two foundation scenarios. It excludes volatile IDs and timestamps. It records observed defects rather than making those defects requirements. Two negative controls must fail in the expected manner. The ordinary test runs all 12 references once. The extended mode performs the repeats and generates the report.

### Reproduce from the repository root

Use installed dependencies, a disposable project copy and an empty local output location. The verification used Node 20.18.0, pnpm 9.7.0, TypeScript 5.5.4 and Vitest 2.0.5. The restored checkout's existing development server need not be restarted.

```powershell
pnpm.cmd exec turbo run build typecheck lint --force --continue --concurrency=3
$env:M1_BASELINE_REPORT = Join-Path $env:TEMP 'plancraft-m1-replay.json'
pnpm.cmd exec vitest run milestone-1-baseline --silent
git diff --no-index --ignore-space-at-eol -- docs/m1/benchmark.json $env:M1_BASELINE_REPORT
Remove-Item Env:M1_BASELINE_REPORT
pnpm.cmd exec vitest run --maxWorkers=3 --minWorkers=1
pnpm.cmd --filter @ai-floor-planner/frontend exec vitest run --maxWorkers=2 --minWorkers=1
```

The full test commands include known failures below. The legacy phase-3 frame probe reads an external revision under the OS temporary directory. It is independent of the synthetic M1 fixtures.

### Baseline inputs and interpretation

Standard cases use a 48 × 54 m rectangular parcel, a 12 m north road, setbacks of 3/2/2/2 m front/rear/left/right, generic Maharashtra context, stilt parking, four typical floors, compact OTS, opposite mirrored units and auto built-up mode. The standard mix is two 2BHK and two 3BHK units with supplied targets of 850, 850, 1,250 and 1,250 ft². In auto mode these inputs do not establish that the specified areas were achieved.

The synthetic structural request supplies IS 456:2000, zone III, Fe500 and SBC 320 kN/m². The engine resolved M30, soil type II, SMRF and normally a 6 m water table. These are test inputs or engine defaults, never surveyed soil evidence. Connectivity uses the derived analytical frame. R10 and R11 also use the built-in FEA and compare design evaluation with Part 2 presentation calculations. This is not a native ETABS analysis.

| ID | Standard shape | Direct geometry valid | Handler reports valid | Fresh geometry valid | Frame connected | Main observation |
| --- | --- | --- | --- | --- | --- | --- |
| R02 | Rectangle | No | No | No | Yes | Unassigned area |
| R03 | H | Yes | Yes | Yes | No | 31 + 1 with C26 isolated |
| R04 | S | No | No | No | No | C24 isolated, floating column and unassigned area |
| R05 | Triangle | Yes | Yes | No | Yes | Floating column detected on recheck |
| R07 | O courtyard | No | No | Yes | Yes | Original and fresh verdicts differ |
| S01 | U | Yes | Yes | Yes | Yes | Both measured checks passed |
| S02 | T | No | No | No | Yes | Balcony clear depth |
| S03 | L | Yes | Yes | Yes | Yes | Both measured checks passed |
| S04 | Plus | Yes | Yes | Yes | No | Two components of 14 and 2 |
| S05 | Curved arc | No | No | No | No | C24 isolated, unassigned area and floating column |
| S06 | Y | Yes | Yes | No | Yes | Floating column detected on recheck |
| S07 | C courtyard | No | No | No | Yes | Disconnected room access |
| S08 | Butterfly | No | No | No | Yes | Balcony clear depth and floating column |

The direct engine returned 13 connected frames and six geometry passes. The application pathway returned nine connected frames and five fresh geometry passes. Only O, U and L passed both fresh geometry and connectivity. Only U and L also had an initial positive verdict. These are limited diagnostic checks. None qualifies a building for construction. The H case had 39 canonical columns and 82 beams on the first residential floor, compared with 32 columns and 36 beams in the analytical representation. The discrepancy needs a member-by-member trace. A difference in counts alone does not prove a cause.

| ID | Special case | Observed result |
| --- | --- | --- |
| R01 | 24 × 20 m rectangle, two 2BHKs | Fresh geometry valid. Frame split into 2 + 2 + 2. |
| R06 | 30 × 40 m triangle, no inter-flat OTS | HTTP 422 with FEASIBILITY_ERROR and TRIANGLE_ATRIUM_CLEARANCE. No building returned. |
| R08 | Rectangle rotated 28° around one origin for framing | Connected derived frame. The geometry verdict refers to the unrotated source. This is a frame test only. |
| R09 | Fourth unit changed to 4BHK, 1,600 ft² | Fresh geometry valid. Frame split into 32 + 1. |
| R10 | H, water table at 1 m | Design vs Part 2 returned 272 vs 320 kN/m², 153.3 vs 142.9 m³ concrete and ₹2,629,393 vs ₹2,459,975 installed. Both paths require reconciliation. |
| R11 | H, forced piled raft, missing settlement profile | The engine marked 8 mm settlement verified and returned PASS. Treat this as unverified. Block reliance pending correction. |
| R12 | All first-residential beam elements removed from the analytical rectangle | Correctly rejected for connectivity. All 29 columns were isolated on that floor. |

Structural solvers, member placement, geometry repair, area acceptance thresholds and foundation calculations are unchanged. A raw area delta below 0.001 mm² can coexist with unassigned areas or overlap. These require distinct checks.

## M1.2 • Software reliability

| Source | Diagnostics before → after | Correction and evidence |
| --- | --- | --- |
| ai-edit-routes.ts | 4 → 0 | Reads applied/rejected and dslSource, passes floor and building in the right order, uses the saved head, and propagates persistence errors. HTTP tests check the saved building, scene, hashes, locks, conflicts, rejection and write failure. |
| structural-analysis-routes.ts | 2 → 0 | Both structural DXF paths use the building name already supplied by the canonical building. Retained shear-wall data and existing export verification. |
| server.ts | 3 → 0 | The BIM body limit keeps its existing value. An injected image store or a shared local store serves both create and fetch requests. Tested persisted image byte equality. |
| archlang-export-service.ts | 1 → 0 | Emits FAILED for an invalid result. Checked successful manifests and an invalid compiler result via HTTP. |
| generation-orchestrator.ts | 2 → 0 | Re-exported the two existing preflight and reference-selection types from the owning AI package. |
| structural-construction-pdf.ts | 4 → 0 | S-04 uses actual section dimensions, knee anchorage, knee and midspan links, folded waist thickness and step links. Reopened the four-sheet PDFs in conventional and PT cases and checked text against calculated fields, including no undefined or NaN placeholders. |

**Edit semantics.** The presentation sheet has local Revert behavior, so it requests previewOnly and identifies the result as a preview. A normal applied API request commits a canonical revision. Rejected edits, conflicts, failed writes and previews do not claim to have saved the edit. A DSL supplied by a client is used for preview only. The canonical base controls a save. The revision race test now waits for the optimizer to reach the real commit boundary, lets the 2D save finish and verifies that the optimizer gets HTTP 409. It retains the original assertions without relying on request speed.

**Pascal Studio.** A fresh check uncovered another 876 diagnostics, including 67 in application files and 809 inside installed dependencies. Reproduced them directly in the original workspace. Matched React and Three.js types to the studio package, reconciled level modes, validated scene keys, corrected optional properties, icon registration and shim signatures. The editor package ships raw TSX. The host consumes a small declared interface through a JavaScript entry point. The package typecheck separately verifies assignability of the actual component, store and built-in plugin to that interface. The application now typechecks strictly. The dependency's private implementation still has upstream diagnostics if compiled wholesale with this repo's settings. No third-party sources were patched. No project compiler strictness or lint rules were relaxed.

**Lint.** Fixed 24 existing findings across nine files. Used immutable bindings, removed two stale disable comments for a missing rule and made intentional dismissal of furniture-placement results explicit while preserving nullish fallback order. Geometry and furnishing logic were left intact.

## Verification

Use the assertion-level results below. Vitest 2's JSON headline counted skipped tests as passed. The frontend uses its own Vite configuration and was run separately. The targeted rows are subsets of the broader suites. The latest combined run preceded the final Wi-Fi adjustment, which was checked separately below.

| Check | Before | Revised |
| --- | --- | --- |
| Backend TypeScript diagnostics | 16 | 0 |
| Pascal Studio TypeScript diagnostics including imported vendor source | 876 | 0 host diagnostics, vendor API compatibility passed |
| Workspace build, typecheck and lint | Typecheck failed in two packages | 37/37 tasks passed uncached, then 37/37 on both rechecks including the final query change |
| Backend tests changed here, checked separately by TypeScript | Outside package compiler include | 0 diagnostics across 6 files |
| Focused HTTP, revision, ArchLang, image and structural PDF/parity files | Revision interleaving failed | 39 passed |
| Previous 18-file selection | 127 passed, 1 failed, 2 skipped before packaging | 128 passed, 2 skipped |
| Previous three frontend files | 14 passed | 14 passed |
| Full workspace Vitest run | 2,108 passed, 20 failed, 23 skipped | 2,113 passed, 19 failed, 23 skipped |
| Separate frontend run | 263 passed, 6 failed | 263 passed, 6 failed |
| Combined, excluding subsets | 2,371 passed, 26 failed, 23 skipped | 2,376 passed, 25 failed, 23 skipped |

The first baseline run lacked packaged furniture assets. Packaging the original backend populated all 27 GLBs and that check passed unchanged. The other improvement came from controlling the order of the two concurrent edits in the revision test. Four tests were added. The original historical frame probe also initially lacked an external temporary fixture. Repeating it with the exact same local v1 snapshot in both copies reproduced the same failing connectivity expectation. Do not count the packaging issue as an application fix.

### Failures in the final full run

| Area | Failures | Evidence |
| --- | ---: | --- |
| Planning and architectural quality | 12 | Four curved-arc orientation overlap cases, seven social-spine design cases and one three-unit generation case |
| Structural fixture | 1 | The legacy frame probe expects a disconnected frame and the engine returns connected. Reconcile the historical revision before changing either expectation. |
| Backend building and export tests | 3 | Two MEP / facade export cases reject a utility-room column intrusion. One six-shape export invariant exceeds its tolerance. |
| Interoperability timing | 1 | A semantic query took 17.2248 ms against a strict 15 ms limit. See the isolated repetitions below. |
| Concept generation | 1 | Two-phase reference rotation expectation |
| Provider health | 1 | A legacy smoke test expects a Cloudflare health field missing from the current response. Live provider checks were not used to substitute for it. |
| Frontend | 6 | CAD workspace query, edit-plan discipline control and four post-generation stage-content assertions in two suites |

Twenty-four failures also appeared on the original source. No previously running test was removed or newly skipped. The only additional failure in the final full run was the per-query timing assertion in `stage-w2-pascal-digital-twin.test.ts`. The test, fixture and query implementation still matched the starting snapshot at that point. The original full run and an earlier revised full run both passed this check. The counts above retain the timing failure. The subsequent adjustment is covered by the package-level rerun below. The 23 skipped checks cover native CAD/ETABS, live providers, optional replay/render fixtures and staging services. This checkpoint does not verify native DWG conversion, licensed ETABS runs, staging data or paid AI access. The build still reports a Pascal vendor circular chunk warning, WebGPU export warnings (MRTNode, NodeMaterial, TSL and WebGPURenderer) and large chunks. A concurrent frontend test run also logged a development WebSocket port collision. All 56 frontend test files still ran and produced the same failure list.

### Query timing follow-up

The test exceeded its 15 ms per-query budget on four of five isolated file runs before the change. Profiling identified the simulated Wi-Fi grid as the most expensive of the seven actions. The display calculation now tests segment intersection before computing distance from the sample to a wall. The expensive point-to-segment check applies only to walls that the path crosses. The 48 × 48 resolution, attenuation, 0.14 m exclusion distance and test limit are unchanged.

The instrumented fixture returned the same seven result hashes with 9.76 ms vs 6.45 ms for Wi-Fi. A second comparison of 100 seeded synthetic wall layouts, including zero-length and angled walls, confirmed equality of the complete response and 230,400 grid samples. The full interop package passed 38/38 on the revised implementation. Four of five additional file runs passed during a concurrent workspace build. The fifth took 16.14 ms for one query. With the build stopped, all five consecutive repeats of the unmodified test file passed (15 test executions across five runs, including all five timing checks). The performance target is not guaranteed under contention. The entire monorepo suite was not repeated after this final localized change.

## UI and performance evidence

Chrome 159, Intel UHD via D3D11, 1440 × 900, synthetic 48 × 54 m apartment, six displayed levels, fixed seed 1, production builds on disposable loopback ports. Tested demo login, project generation, canonical save, reopen, 3D building canvas, camera movement and opening the interior. The two paired studio runs had zero captured page exceptions or HTTP errors. This is a functional sample under concurrent verification load. Times are indicative only.

| Measurement | Original studio run | Revised studio run |
| --- | ---: | ---: |
| Click to visible exterior canvas | 6.15 s | 6.27 s |
| Rolling median FPS after movement | 68.49 | 68.97 |
| GPU draw calls | 53 | 53 |
| First residential interior nodes / items | 557 / 169 | 557 / 169 |

Both builds briefly reported 7 FPS while loading. The separate exterior runs showed 68.97 and 68.49 median FPS after motion. This does not establish a speed improvement or eliminate reported lag. The interior showed a detached-looking element beyond the floor in both versions. The root cause is unresolved. The UI also displayed a green 100/100 score while the generator returned a negative geometry verdict. The two measures can reflect different criteria. A displayed score cannot be used as an acceptance decision.

The local screenshot files are `original-studio-interior.png`, `post-studio-interior.png` and `current-browser.png` in the recovery directory. API tests exercised the 2D edit and write-failure paths. The browser smoke test did not exercise every editing or export workflow.

## Next review

Keep the existing reference cases. Before expanding generation capabilities, reconcile input and area semantics and bind release checks to the exact final revision. In particular, prevent unverified settlement and inconsistent foundation quantities from being presented as verified. No M1.3 implementation is included.

Automated checks provide engineering design assistance and require verification by a licensed Architect/Engineer before municipal submission.

## Code inventory

The 35 code and test files below are relative to the repository. The documentation additions are this report, benchmark.json and ROADMAP.md.

- [packages/ai-orchestration/src/apartment/interior-furnishing-engine.ts](../../packages/ai-orchestration/src/apartment/interior-furnishing-engine.ts)
- [packages/ai-orchestration/src/index.ts](../../packages/ai-orchestration/src/index.ts)
- [packages/backend/src/__tests__/ai-edit-routes.test.ts](../../packages/backend/src/__tests__/ai-edit-routes.test.ts)
- [packages/backend/src/__tests__/archlang-routes.test.ts](../../packages/backend/src/__tests__/archlang-routes.test.ts)
- [packages/backend/src/__tests__/image-routes.test.ts](../../packages/backend/src/__tests__/image-routes.test.ts)
- [packages/backend/src/__tests__/milestone-1-baseline.test.ts](../../packages/backend/src/__tests__/milestone-1-baseline.test.ts)
- [packages/backend/src/__tests__/project-revision-reliability.test.ts](../../packages/backend/src/__tests__/project-revision-reliability.test.ts)
- [packages/backend/src/__tests__/structural-construction-pdf.test.ts](../../packages/backend/src/__tests__/structural-construction-pdf.test.ts)
- [packages/backend/src/api/ai-edit-routes.ts](../../packages/backend/src/api/ai-edit-routes.ts)
- [packages/backend/src/api/structural-analysis-routes.ts](../../packages/backend/src/api/structural-analysis-routes.ts)
- [packages/backend/src/server.ts](../../packages/backend/src/server.ts)
- [packages/backend/src/services/archlang-export-service.ts](../../packages/backend/src/services/archlang-export-service.ts)
- [packages/backend/src/services/structural-construction-pdf.ts](../../packages/backend/src/services/structural-construction-pdf.ts)
- [packages/backend/src/services/structural-dbr-pdf.ts](../../packages/backend/src/services/structural-dbr-pdf.ts)
- [packages/constraint-engine/src/architectural-quality.ts](../../packages/constraint-engine/src/architectural-quality.ts)
- [packages/frontend/src/components/building-3d/ExteriorBuildingBuilder.ts](../../packages/frontend/src/components/building-3d/ExteriorBuildingBuilder.ts)
- [packages/frontend/src/components/building-3d/ExteriorFacadeTextures.ts](../../packages/frontend/src/components/building-3d/ExteriorFacadeTextures.ts)
- [packages/frontend/src/components/cad/ArchLangPresentationSheet.tsx](../../packages/frontend/src/components/cad/ArchLangPresentationSheet.tsx)
- [packages/frontend/src/components/shared-3d/SiteAmenitiesAndParkingBuilder.ts](../../packages/frontend/src/components/shared-3d/SiteAmenitiesAndParkingBuilder.ts)
- [packages/frontend/src/components/structural/StructuralAnalysisWorkspace.tsx](../../packages/frontend/src/components/structural/StructuralAnalysisWorkspace.tsx)
- [packages/interop/src/pascal/semantic-query-engine.ts](../../packages/interop/src/pascal/semantic-query-engine.ts)
- [packages/pascal-studio/check-editor-contract.mjs](../../packages/pascal-studio/check-editor-contract.mjs)
- [packages/pascal-studio/contracts/editor.ts](../../packages/pascal-studio/contracts/editor.ts)
- [packages/pascal-studio/package.json](../../packages/pascal-studio/package.json)
- [packages/pascal-studio/src/App.tsx](../../packages/pascal-studio/src/App.tsx)
- [packages/pascal-studio/src/editor-runtime.d.ts](../../packages/pascal-studio/src/editor-runtime.d.ts)
- [packages/pascal-studio/src/editor-runtime.js](../../packages/pascal-studio/src/editor-runtime.js)
- [packages/pascal-studio/src/main.tsx](../../packages/pascal-studio/src/main.tsx)
- [packages/pascal-studio/src/scene/ArchitecturalEnvironment.tsx](../../packages/pascal-studio/src/scene/ArchitecturalEnvironment.tsx)
- [packages/pascal-studio/src/scene/studio-stage-store.ts](../../packages/pascal-studio/src/scene/studio-stage-store.ts)
- [packages/pascal-studio/src/shims/scheduler.ts](../../packages/pascal-studio/src/shims/scheduler.ts)
- [packages/pascal-studio/src/shims/stream.ts](../../packages/pascal-studio/src/shims/stream.ts)
- [packages/pascal-studio/tsconfig.json](../../packages/pascal-studio/tsconfig.json)
- [packages/planning-engine/src/__tests__/apartment-error-repair.test.ts](../../packages/planning-engine/src/__tests__/apartment-error-repair.test.ts)
- [packages/planning-engine/src/repair/apartment-error-repair.ts](../../packages/planning-engine/src/repair/apartment-error-repair.ts)
