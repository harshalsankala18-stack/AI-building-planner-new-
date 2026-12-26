# EA.3 · Exact carpet generation and plan heights

14 December 2026 · Internal engineering verification · Professional review required

## Decision

The 850 sq ft 2 BHK can now be constructed and measured exactly in a supported single-apartment layout. The test building has one dwelling per residential floor above a stilt, a rectangular 48 × 54 m site and four residential floors. Each apartment individually measures 78,967,584 mm² of carpet. The sum is 3,400 sq ft. Unused land remains outside the dwelling.

The API returns a review draft for an exact layout with incomplete regulatory evidence. The reference building has 47 passing and 104 unverified rule records, with zero reported violations. Its authority, congestion zone, applicability, NBC coverage, stilt clearance, FSI entitlements, parking access and driveway evidence need review. One car space and five two-wheeler spaces are modelled. Parking adequacy remains unverified. A known violation on a measured layout returns HTTP 422 with a diagnostic candidate. No permit, professional approval or structural safety verdict was issued.

## Area calculation

The conversion uses 92,903.04 mm² per square foot, with exact comparisons on the underlying numbers. Display rounding never decides acceptance. The chosen apartment boundary measures 8,826 × 11,174 mm. At the sides, the inner wall faces remove 115 and 75 mm. A 1,800 mm outdoor band and two 115 mm half-wall faces are outside the carpet depth. This leaves 8,636 × 9,144 mm, exactly 78,967,584 mm². The common core adds 4,350 × 11,174 mm.

| Component per dwelling | mm² | sq ft shown to six decimals |
| --- | ---: | ---: |
| Usable interior, including private circulation and eligible thresholds | 76,389,169 | 822.246172 |
| Eligible internal partitions | 2,578,415 | 27.753828 |
| **Carpet** | **78,967,584** | **850.000000** |
| Exclusive outdoor area after the wall sweep | 13,558,520 | 145.942695 |
| Boundary wall share | 6,095,620 | 65.612708 |
| **Built-up** | **98,621,724** | **1,061.555402** |
| Allocated common core | 48,606,900 | 523.200317 |
| **Super built-up** | **147,228,624** | **1,584.755720** |

These are the project's area conventions. The balcony and utility areas are counted once in built-up. Wall junctions are unioned and internal door gaps belong to usable space. The ledger independently checks coverage, voids, overlaps, ownership and common allocation. The reference floor had zero overlap, zero unassigned area and zero ledger difference. The parking calculation independently reads the same final geometry.

| Flat | Carpet target | Measured | Difference | Built-up | Super built-up |
| --- | ---: | ---: | ---: | ---: | ---: |
| 101 | 850 | 850 | 0 | 1,061.555402 | 1,584.755720 |
| 201 | 850 | 850 | 0 | 1,061.555402 | 1,584.755720 |
| 301 | 850 | 850 | 0 | 1,061.555402 | 1,584.755720 |
| 401 | 850 | 850 | 0 | 1,061.555402 | 1,584.755720 |

Only the carpet was specified here. Built-up and super built-up were measured from the plan. A single apartment carries the entire common floor area, resulting in 86.44% loading and 53.64% carpet efficiency. The taller five-residential-floor example needed a larger circulation core and measured 1,987.680102 sq ft super built-up for the same 850 sq ft carpet. This loading is commercially significant. Do not quote a standard loading percentage from these examples.

## Room and elevation checks

The reference layout has a perimeter living/dining room, kitchen, living balcony, utility balcony, private passage, two bedrooms, an en-suite and a common bathroom. The common bathroom opens to a ventilation shaft. Both bedrooms have external windows. The model checks opening geometry and the applicable window area calculations. Orientation-specific daylight, ventilation performance and Vastu have not been certified.

| Opening in the 3,000 mm residential storey | Bottom above finished floor, mm | Opening height, mm | Head above finished floor, mm |
| --- | ---: | ---: | ---: |
| Living window | 300 | 2,450 | 2,750 |
| Bedroom windows | 750 | 2,000 | 2,750 |
| Kitchen window | 1,050 | 1,650 | 2,700 |
| Bathroom ventilators | 1,500 | 800 | 2,300 |
| Lift lobby window | 900 | 1,200 | 2,100 |
| Door openings | 0 | 2,100 | 2,100 |

The balcony and terrace parapets in this model are 1,100 mm high above their respective local floors. A 3,150 mm residential storey produced a 2,100 mm bedroom window and a head at 2,850 mm. Every row is measured from its actual floor. These example heights are not universal requirements.

The new `building.metadata.heightAudit` reports each level, opening ID, host, associated rooms and unit ownership, sill or threshold, head relative to the floor and project datum, remaining vertical space, parapet heights and top elevations. It checks non-positive dimensions, conflicting aliases, inconsistent levels, missing hosts and slab/host conflicts. Open circulation boundaries are distinguished from real doors. The model flags the projection's assumed 150 mm slab when the thickness is absent. In the 3,000 mm example, the 2,750 mm head leaves just 100 mm to the assumed slab underside. Lintels, beams, glazing protection, parapet continuity, waterproofing, flashings and window seals need project-specific detailing and professional checks.

The generation request now accepts optional `config.finishedGroundElevationMm` and `config.plinthFloorLevel` on the same project datum as the model. A test with ground at −475 mm, plinth on level 0 at 0 mm, a 3,000 mm stilt and two 3,150 mm upper storeys produced a 475 mm plinth and floor elevations of 0, 3,000, 6,150 and 9,300 mm. Choosing the roof as the plinth failed. Missing site evidence leaves the height unknown. No ground survey was supplied for the 850 sq ft reference. These inputs are supported in the engine and API. A wizard control for site levels is still pending.

## How generation works

1. Validate the versioned area brief and envelope before planning. Keep invalid input distinct from proven capacity conflicts and exhausted searches.
2. Enumerate exact factor pairs on a 1 mm orthogonal grid within the supported spans. The inner width search is 5–20 m and depth is 6.5–14 m. These are search bounds for this layout family.
3. Arrange a private dwelling and side core together. Rank room proportions, kitchen and bedroom dimensions, outdoor connections and circulation. Construct up to 24 ranked candidates. The first valid candidate must pass the ownership sweep, conservation, closure and operable-opening checks. No residual is hidden by changing wall thickness or relabelling rooms.
4. Carry the same plate through floor repetition, stairs, lifts, shafts, terrace and parking. Preserve the measured openings and structural workflow during final furnishing and MEP synthesis. Recompute the ledger, schedule and height report from the resulting model. Structural layout remains deferred by default.
5. At the API and offline worker boundaries, reject unmatched mandatory areas and block measured layouts with identified building conflicts. Return warnings when regulatory evidence is incomplete. The area verdict and building verdict are separate.

The new family targets one apartment per residential floor in supported compact, straight-balcony, rectangular configurations. A requested alternative shape, incompatible core/shaft brief, full-lot layout, staggered balconies or a required refuge floor can fall outside this family. Existing generators are retained. A fallback does not become an accepted exact result unless remeasurement succeeds. A bounded search miss is not proof that no architect could fit the brief.

## Verification evidence

All 11 size cases below produced exact measured carpet, valid geometry, zero red architectural conflicts, no height errors and no reported rule violations in the tested configuration. Each remained subject to review. The 1 BHK utility division and the 4 BHK dining-room windows were corrected after expanded testing.

| Type | Tested carpet areas in sq ft |
| --- | --- |
| 1 BHK | 450, 550 |
| 2 BHK | 750, 800, 850, 900, 950 |
| 3 BHK | 1,050, 1,250 |
| 4 BHK | 1,600, 1,800 |

The packaged loopback API was exercised on both generation routes. Of 23 requests, 17 returned a measured draft and six returned HTTP 422. A separate integer-coordinate program rebuilt room coverage and wall intersections from the response JSON without using the production area functions. All 34 residential floors of the 17 drafts agreed on carpet, usable space, internal partitions, built-up, common allocation and super built-up. It also checked the parking numbers. The original 850 request was repeated through the common-target route and wizard-shaped input.

| Negative case | Observed behavior |
| --- | --- |
| Exterior wall face displaced by 1 mm on one floor | Changed flat blocked while the unaffected floor stayed exact |
| Missing partitions or bedroom window | Measurement blocked as unverified |
| Negative sill, oversized door, zero parapet | Individual object IDs identified by the height audit |
| 851 or 850.000001 sq ft in the reference configuration | No rounding or silent substitution, HTTP 422 |
| Mandatory 850 carpet, 1,010 built-up and 1,250 super built-up | Secondary dimensions missed, HTTP 422 |
| Mixed 850 / 850 / 1,250 / 1,600 sq ft floor | No verified exact floor, HTTP 422 |
| Ground-plus-two example without marked parking | Exact carpet, building violation, HTTP 422 |
| Roof selected as plinth | Invalid level reported, HTTP 422 |

The canonical 3D projection was compared against three schedules, including mixed storey heights. In the four-floor reference all 28 windows, 34 doors, eight framed passages and 17 parapet segments matched their source heights and elevations. Five open-edge circulation links had no physical wall opening. The reference GLB was read back and checked for a valid glTF 2 header, declared byte length, parseable JSON, 2,118 nodes and 2,117 meshes. Interactive performance and visual detailing still need separate evaluation.

## API provider check

Tests went through the local backend configuration resolver and Gemini provider, with live text and image generation calls. No billing website was used.

| Credential | Text | Image |
| --- | --- | --- |
| Existing configured credential | Verified HTTP 200 | Verified HTTP 200, decoded JPEG, 1,376 × 768, 893,409 bytes |
| Supplied credential 1 | Initial timeout, verified HTTP 200 on retry | HTTP 429 |
| Supplied credential 2 | Verified HTTP 200 | HTTP 429 |

The configured provider remained in use. The two supplied credentials were transient and were not installed as fallbacks. The 429 responses establish that those image requests were rejected. They do not establish a specific billing failure or account balance. Live calls may consume credits. Keep credentials out of documents, source control and chat.

## Test and regression report

The verification workspace used Node 20.18 and the existing dependencies. Ordinary tests ran with provider credentials disabled. Live provider probes were separate. The isolated suite used copies of the original source and test fixtures so generated data could not replace the developer's project outputs.

| Check | Result |
| --- | --- |
| Build, lint and type checking | 37 of 37 tasks passed. A final incremental TypeScript build, test-only type check, targeted lint and backend rebundle also passed |
| Area, generation, precision, provider and related regression tests | 78 of 78 passed across nine files, including 23 new EA.3 tests |
| Main suite | 304 files, 2,187 passed, 16 failed and 27 skipped. No baseline test names missing |
| Standalone frontend suite | 58 files, 275 passed and six failed. All six failures also occurred in EA.1–EA.2 |
| Packaged backend | 23 requests, 17 expected drafts and six expected rejections. Seven key requests repeated on the refreshed workspace bundle agreed with the isolated run |
| Original source and project preservation | Original head and Git index unchanged. All 8,076 pre-existing local output and data files matched their original SHA-256 hashes |

The broad run overlapped the build and final opening-size adjustments. The final 78-test run, expanded HTTP matrix, independent area checks and 3D comparison used the corrected implementation. The broad run is reported as observed. Counts from different runs should not be added together.

### Unresolved regression failures

Fourteen of the 16 failing main-suite assertions also failed in the previous milestone. Thirteen are functional failures. Two export fixtures report an existing structural column intruding into a utility area. Other failures involve concept variety, six-shape DXF or opening precision, generation and frame probes, and seven social-spine layout fixtures. The remaining previous failure is a frame conversion time limit. The two additional failures were timing limits in Pascal semantic queries and frame analysis. All 11 tests in the three timing-related files passed in each of three isolated, single-worker reruns. This points to load sensitivity. The original full-suite failures remain recorded.

Four additional Blender tests were skipped because the configured Blender 5.2 executable is unavailable in this environment. The 23 other skips match the prior suite. The GLB check is separate from native Blender execution. The frontend failures involve CAD workspace DOM lookup, an edit-plan button and four older render expectations. A Vite websocket port warning appeared in the separate UI run. Existing bundle-size and third-party build warnings remain. No time limits, failing assertions or skip conditions were relaxed.

### Preservation and scope

Source changes cover the exact solver, opening and stair coordination, wall measurement and parking reconciliation, the plan-height audit and shared input types, final synthesis, backend and worker decision paths, and tests. The original source snapshot contained 1,964 tracked and untracked entries. The existing changes were preserved. No commit, reset, service restart or deployment was performed. After backing up build outputs, 62 local generated files were refreshed, including 14 new files. A second comparison found zero remaining build differences.

The next planning decision is how to distribute a shared core across unequal apartments while preserving each mandatory area and enough usable space. Simultaneous targeting of carpet, built-up and super built-up areas, irregular plots, general regulatory release, detailed structural design, native Blender and ETABS validation remain outside this milestone. The high common-area share and unresolved regression cases should be reviewed before expanding the product's claims.

### Local evidence

The sibling folder `../EA3-1214` includes private backups. Keep the folder local. The evidence files below can be reviewed individually.

| Evidence | Files |
| --- | --- |
| Draft and plan measurements | EA3-850-measurements.png, EA3-850-draft.glb, EA3-apartments.csv |
| Independent calculations and 3D check | oracle.cjs, oracle-check.cjs, projection.log |
| API and provider results | http.log, extra.log, installed.log, provider.log, render-0.jpg |
| Build and focused tests | final-build.log, release-build.log, recheck.log |
| Regression comparisons | comparison-suite.json, comparison-ui.json, timing-1.json through timing-3.json |
| Preserved work | local-check.json, review.json, refreshed.json, ea3.patch |

Automated checks provide engineering design assistance and require verification by a licensed Architect/Engineer before municipal submission.
