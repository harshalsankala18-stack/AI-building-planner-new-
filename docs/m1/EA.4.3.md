# EA.4.3 | Exact apartments, floor loading and stilt parking

14 December 2026 · PlanCraft AI · Local engineering evaluation

**The reference floor met the common-area and 55% loading goals. All 16 homes retained their requested carpet area. The 50% stretch goal remains open with all utilities included.** The drawings and model are review drafts. The generic project lacks the inputs to establish its actual parking requirement. Ten separate, fully specified parking scenarios met their illustrative counts.

Automated checks provide engineering design assistance and require verification by a licensed Architect/Engineer before municipal submission.

## Reference case R09

The comparison uses [EA.4.2](EA.4.1-EA.4.2.md) as the baseline, with identical apartment targets and utility requirements. The test site measures 48 × 54 m with a 12 m road on the north. One parking stilt supports four repeated residential floors. The two 2BHKs, one 3BHK and one 4BHK all retain private balconies and utilities. Each typical floor includes two stairs, two lifts, two lobbies and four service risers.

| Measure | EA.4.2 | EA.4.3 | Change |
|---|---:|---:|---:|
| Carpet per floor, sq ft | 4,550.00 | 4,550.00 | 0 |
| Private built-up, sq ft | 5,623.23 | 5,642.94 | +19.71 |
| Shared area, sq ft | 1,746.08 | 1,356.79 | −389.29 (22.30%) |
| Allocable floor area, sq ft | 7,369.30 | 6,999.73 | −369.57 |
| Loading over carpet | 61.96% | 53.84% | −8.12 percentage points |
| Carpet efficiency | 61.74% | 65.00% | +3.26 percentage points |
| Marked cars on the stilt | 8 | 14 | +6 |
| Marked two-wheelers on the stilt | 20 | 20 | 0 |

Shared space decreased by more than the total area saved because the new perimeter increased private built-up area. The net reduction across four residential floors is **1,478.29 sq ft**. This comparison excludes stilt and terrace allocations. It does not establish statutory FSI, construction quantity, saleable area or cost savings.

### What each flat receives

| First-floor flat | Requested carpet | Measured carpet | Private built-up | Common share | Super built-up | Loading |
|---|---:|---:|---:|---:|---:|---:|
| 101 | 850 | 850 | 1,066.37 | 256.40 | 1,322.76 | 55.62% |
| 102 | 850 | 850 | 1,066.37 | 256.40 | 1,322.76 | 55.62% |
| 103 | 1,250 | 1,250 | 1,529.93 | 367.86 | 1,897.79 | 51.82% |
| 104 | 1,600 | 1,600 | 1,980.27 | 476.14 | 2,456.41 | 53.53% |
| **One floor** | **4,550** | **4,550** | **5,642.94** | **1,356.79** | **6,999.73** | **53.84%** |

Areas are in sq ft. All four levels repeat these measurements, totalling **18,200 sq ft of carpet**. The whole-floor maximum applies to the sum of the homes. Both 850 sq ft units individually exceed 55% loading. The benchmark specified individual carpet targets. Built-up and super built-up values were measured outputs. Where the request specifies mandatory built-up or super built-up areas, the existing individual checks still apply. Rounded cells may differ by a hundredth when added.

The engine checks usable interior and internal partitions against each requested carpet area by unit ID and floor. Exclusive outdoor area stays outside carpet. Private built-up includes the walls and private outdoor slab. The shared pool is the remainder of allocable floor geometry, distributed in proportion to each unit's private built-up area. The checks use rational arithmetic before display rounding. Independently measured private and shared polygons total 524,246,082 + 126,050,200 = 650,296,282 mm².

| Reference floor budget | Result |
|---|---|
| 55% mandatory | 7,052.50 sq ft allowed, 52.77 sq ft remaining |
| 50% mandatory | 6,825.00 sq ft allowed, 174.73 sq ft over. HTTP 422 with a diagnostic candidate only |
| 50% preferred | Same excess. The API returns a review draft with a warning |
| Two utilities requested | 51.03% loading, separate brief |
| No utility balconies requested | 48.92% loading, separate brief |

The engine never removed requested utilities to meet a target. At full specification the private outdoor area is 765.39 sq ft and the remaining private area above carpet is 327.55 sq ft. Reducing loading further requires a different layout or an explicit brief change. A bounded search cannot prove that no other geometry works.

## How to use the new controls

In the apartment wizard, enter the individual carpet areas in the flats and BHK mix step. Enter a maximum loading percentage, choose preferred or mandatory, and set any minimum car and two-wheeler counts for the whole building including visitors. The settings persist when a project is saved and reopened. A blank limit leaves loading measured. The optional request under `config.efficiency` for the reference test is

```json
{
  "maxLoadingPct": 55,
  "loadingPriority": "mandatory",
  "minimumCars": 14,
  "minimumTwoWheelers": 20
}
```

The floor report shows private outdoor area, other private area, shared area, total loading and the budget result. Parking evidence distinguishes required counts, builder minima, marked spaces and shortfalls. The stricter known minimum wins. Unknown demand remains unknown. Invalid inputs return HTTP 400. An unmet hard budget returns HTTP 422 with `PROJECT_BUDGET_UNMET`. A diagnostic result must never be presented as a deliverable building. The local worker also blocks a hard miss. Legacy planning modes retain their previous estimates where the measured contract is unavailable.

## Parking and local rules

For the base request, the application has no confirmed authority, congestion zone or parking factor. Its output shows **14 marked cars, 20 marked two-wheelers, demand unknown**. R09 records 129 passing rule checks, 357 unverified checks and zero reported violations. Its overall status remains `NOT_VERIFIED`. A successful response in this mode is a draft. The application does not yet enforce a universal all-rules-passed gate across every project.

A second series supplied a municipal corporation, non-congested residential apartment use, the Pune/PCMC/Thane test category with a 1.0 factor, two-way flow and a parking stilt. These are synthetic assumptions. The calculation uses the residential bands, visitor allowance and rounding in [Maharashtra UDCPR Chapter 8, Tables 8-A to 8-C, 30 January 2025 consolidation](https://www.pmrda.gov.in/wp-content/uploads/2025/03/UDCPR-Updated-30.01.25-with-earlier-provisions-corrections.pdf#page=169). The multi-family two-wheeler calculation omits the local car multiplier. The 30 m² boundary stays unresolved pending review. Applicable authority and amendments still require confirmation for the actual parcel. [PMRDA's development permission guidance](https://www.pmrda.gov.in/en/development-permission/) describes the importance of the applicable planning area.

In the illustrated R09 mix, the residential car base is 12 across four levels and the two-wheeler base is 16. Applying the test visitor provision and rounding gives **13 cars and 17 two-wheelers**. The physical counts exceed that test demand by 1 and 3. Requiring 25 and 44 instead correctly blocked the candidate and reported shortages of 11 and 24. A separate 10% visitor request raised the builder minima to 14 and 18.

| Carpet mix per floor in sq ft | Cars required / marked | Two-wheelers required / marked | Loading |
|---|---:|---:|---:|
| 850 + 850 | 4 / 4 | 8 / 8 | 55.05% |
| 850 + 1,250 | 6 / 6 | 8 / 8 | 49.66% |
| 550 + 900 | 6 / 6 | 8 / 8 | 75.78% |
| 750 + 850 + 1,250 | 8 / 8 | 13 / 13 | 71.15% |
| 850 + 1,250 + 1,600 | 10 / 10 | 13 / 13 | 60.36% |
| 850 × 4 | 8 / 11 | 17 / 17 | 62.97% |
| 850 + 850 + 1,250 + 1,600 | 13 / 14 | 17 / 20 | 53.84% |
| 850 + 900 + 1,250 + 1,600 | 15 / 15 | 17 / 17 | 53.28% |
| 550 + 750 + 950 + 1,800 | 17 / 17 | 17 / 17 | 66.50% |
| 900 + 850 + 1,250 + 1,600 | 15 / 15 | 17 / 18 | 53.28% |

These runs applied no mandatory loading cap. Only four of ten were within 55%. In the separate series without a supplied jurisdiction, some mixes have fewer two-wheelers because the engine has no established minimum. For example, the 850 + 850 mix changes from 6 cars and 4 two-wheelers to 4 cars and 8 two-wheelers when demand is supplied. A project's location and parking minima can change the geometry.

### Implementation and limitations

- The exact mixed-floor solver tries the existing core and recessed alternatives. It keeps real voids out of the slab, accounts for exposed walls and retains the building's service spaces. It evaluates up to 48 ranked arrangements with five inset choices and retains up to 24 candidates. Mandatory misses take priority, followed by measured area, common space, individual loading and room quality.
- The new parking family is limited to compatible stilt-only, north-access, rectangular layouts with space for the surrounding drives. The benchmark uses 6 m drive lanes. The landscape proposal moves to accommodate the access route. Its statutory recreation and open-space treatment remains unverified.
- The solver first trades surplus car bays for two-wheelers. When demand still fails, it tests eligible rear strips and perpendicular rows on adjacent drives. It reserves the amenity wing and keeps each 2.5 × 5 m car or 1 × 2 m two-wheeler rectangle whole. The final model is remeasured. No mechanical multiplier or surface space contributes to these stilt counts.
- The geometry checks cover bay sizes, boundaries, duplicate IDs, conflicts, recorded walls and columns, and a straight path to a connected aisle. The trial models had no coordinated structural columns. Vehicle turning envelopes, pedestrian separation, headroom under beams, accessible parking, emergency access, daylight, ventilation and structural feasibility remain open. Stairs, lobbies, risers and doors require architectural and fire review.
- The implementation spans the core area contract, planning engine, geometry measurement, regulatory reporting, generation API, local worker, request and saved-project handling, wizard and area report. The building model remains the source for drawings and 3D. No renderer or structural solver was changed.

## Verification record

The local build used Node 20.18.0 in a separate verification workspace. Loopback HTTP tests used the packaged backend, synthetic requests, disabled external AI and stubbed storage. These tests cover deterministic generation and response handling. They do not test production authentication, provider billing, cloud storage, deployment or an end-to-end browser session.

| Check | Observed outcome |
|---|---|
| Build, lint and type checks | 37 of 37 tasks successful, repeated after layout changes. Final run reused 25 cached tasks. Existing Three.js import and bundle-size warnings remain |
| Focused regression tests | 128 of 128 across 11 files on final sources, including six newly added parking scenarios |
| General HTTP matrix | 23 requests, 16 exact review drafts and 7 expected rejections. Independent checks covered 224 homes, 64 residential floors and 16 site and stilt partitions |
| Loading and parking probes | 16 requests, 11 drafts, 2 hard stops and 3 invalid requests. Repeated generation and both loading policies checked |
| Parking demand series | 10 drafts, 128 apartment measurements and 245 marked stalls. Full bay rectangles, paths to drive zones and floor and site coverage rechecked independently |
| Installed build replay | 49 of 49 matched the isolated run on HTTP status, error code, area assessment, regulatory status and applicable building height audits |
| 3D projection | Three fixtures checked. R09 has 140 windows, 149 doors, 40 framed passages, 76 parapet segments and 19 open edges. The binary glTF file was parsed and read back |
| Data preservation | SHA-256 checks found zero changes among 8,076 existing local data files. The 24 implementation and test files matched the isolated tree. Git HEAD and the staging area were unchanged |
| Local build refresh | 1,883 outputs compared, 49 files written including 11 additions. Zero pending differences on repeat comparison. No old build files deleted. No deployment or long-running server restart |

The 23-case matrix included duplicate apartment IDs, an extra 0.000001 sq ft, impossible built-up constraints, incompatible loading, over-capacity requests, a rejected ground-floor layout and invalid plinth selection. Blocked responses had no deliverable building. In the main example the plinth is undetermined and the slab assumption is 150 mm. The alternate datum test produced a 450 mm plinth with a 3,000 mm stilt and 3,150 mm residential levels. The checks do not establish project-specific sill safety, waterproofing, headroom or local acceptance of openings and guard heights.

### Wider regressions

The broad run preceded the last two parking refinements. Its 306 files recorded **2,232 passed, 15 failed and 27 skipped**. Compared with the previous 2,209 passed, 14 failed and 27 skipped, all 24 added tests at that point passed. No old tests disappeared and none were newly skipped. The one additional failure was the 15 ms digital-twin timing assertion. The existing 500 ms building-to-frame timing assertion also failed. Across five smaller reruns of 11 timing-related tests, four runs passed in full, including both final runs. One run exceeded the frame time limit. Timing remains variable. No time thresholds were relaxed.

Thirteen other failures matched the baseline. Two export cases report a utility and column conflict, one concept test expects more outputs, one six-shape DXF test misses a ratio, one frame probe lacks an external fixture, one legacy three-unit request fails validation and seven social-spine layouts report design errors. The separate 58-file frontend run recorded **276 passed and 6 failed**. All six were present previously in workspace controls, tabs and shell rendering. The added saved-project test passed. The final focused tests, build and API matrices were rerun after the parking refinements. The entire broad suite was not rerun after those last changes.

### Rechecking the evidence

The review ZIP contains the model-derived drawings, GLB, three CSV files and a checks folder with synthetic responses. From the extracted checks folder, the following commands use only Node's built-in modules.

```sh
node check-matrix.cjs
node independent.cjs
node check-extras.cjs
node check-demand.cjs
```

The independent area checker doubles coordinates, reconstructs orthogonal wall and room coverage, and checks exact proportional allocations by integer cross multiplication. The independent site checker splits polygons at every edge coordinate to check occupied cells and uncovered cells. The parking series also checks straight approaches against room and bay rectangles. The three series reuse synthetic briefs, so their counts should not be interpreted as distinct real buildings.

## Recommended next work

1. Coordinate columns and beam depths with the actual stilt geometry, then test turns, pedestrian paths and emergency access. Resolve the existing column and utility conflict before construction-oriented exports.
2. Establish the project's authority, land-use and congestion classification, current amendments and reviewed input evidence. Keep unverified drafts separate from any approval or submission workflow.
3. Evaluate additional core and balcony arrangements against explicit per-flat loading preferences, daylight and ventilation. Preserve the full utility brief and all exact carpet targets when comparing against 50%.
4. Resolve the legacy generation, design, DXF and UI failures in separate regression work, and profile the two variable timing tests on a controlled machine.

**Professional review required.** Automated checks provide engineering design assistance and require verification by a licensed Architect/Engineer before municipal submission.
