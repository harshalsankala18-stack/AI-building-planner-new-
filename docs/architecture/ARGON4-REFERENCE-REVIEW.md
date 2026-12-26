# ARGON4 reference review

## Reference boundaries

The supplied atlas is indexed for discovery. IDs, page links and descriptive labels do not provide permission for reuse of a plan. The system has no licensed or architect-reviewed independent geometry loaded. The target remains 20 per family. All 13 families have zero reviewed examples, or 0/260 in total.

- [ResPlan release metadata](https://github.com/m-agour/ResPlan/blob/main/croissant.json) points to Kaggle v6 and identifies CC BY-NC-SA 4.0. The repository's [licence](https://github.com/m-agour/ResPlan/blob/main/LICENSE) describes a CC BY 4.0 data grant. Exclude this dataset until the exact artifact, version, rights and attribution are reconciled. Potential role is single-apartment adjacency and vector evaluation.
- [Swiss Dwellings 3.0.0](https://doi.org/10.5281/zenodo.7788422) and the [publisher overview](https://archilyse.standfest.science/swiss-dwellings) describe building, apartment and circulation geometry. Record the CC BY attribution and separate tooling terms before import.
- [Modified Swiss Dwellings v2](https://doi.org/10.4121/e1d89cb5-6872-48fc-be63-aadd687ee6f9.v2) is a candidate for corridor and core benchmarking. Its [publisher](https://archilyse.standfest.science/modified-swiss-dwellings) lists CC BY 4.0. Keep related developments, transformations and duplicates in a single partition across both Swiss sources.
- [CubiCasa5K licence](https://github.com/CubiCasa/CubiCasa5k/blob/master/LICENSE) is non-commercial. Keep out of product inference, training and geometry retrieval. A separate permission and artifact review would be needed for drawing recognition.

None of these datasets, weights or project images were downloaded into the index. Do not use Swiss or synthetic examples as evidence of local approval or Indian market suitability.

## Review groups

These are metadata comparisons and questions for an architect. The linked sheets have not been geometrically measured. Follow the source IDs in [plan-sources.json](plan-sources.json).

| Atlas group | Comparison to measure before use |
|---|---|
| P01 / P02 | Two Pune mixed 2/3 BHK entries. Confirm actual units per landing, door approach and shared circulation per apartment. |
| P03 / P04 | Same Atmos building at typical and first floor. Keep one evaluation split. Trace shafts and transfer areas across the change in level. |
| P40–43 | Reported 3, 4, 5 and 7 tower schemes. Distinguish adjacent buildings from joined wings and map each public entrance to the street. |
| P49–52 | Separate stilt, podium and area schedules. Verify ramp and transfer-level continuity before relating parking counts to residential layouts. |
| P53–55 | Connected wings, bridges and stacked blocks require different support and access graphs. Test every physical landing and level. |
| P62 / P71 | A curved sheet and a curved two-bedroom plan have different scales. Measure the building gallery independently of room-level faceting. |
| P68 / P69 | S and Y alternatives at the same listed development. Group together and compare frontage distribution, core count and walking distances. |

## Local use

From the repository root on the tested Node 26 installation, run the following commands. SQLite is built into Node. Change ARGON_REFERENCE_INDEX to choose another local file. No project database migration is required.

```powershell
node scripts/argon4-references.mjs sync
node scripts/argon4-references.mjs find Pune Greens
node scripts/argon4-references.mjs suggest curved_arc 60000 50000
node scripts/argon4-references.mjs suggest site 210000 170000
node --test scripts/argon4-references.test.mjs
```

The local index excludes records suppressed by `disable <id> <reason>` even after re-import. Retired records are excluded. Suppression applies to that index. The solver consumes original versioned patterns in core, independent of this review database. For runtime withdrawal of an original pattern, remove it from the compiled catalog and rebuild. External entries are never consumed by the solver. The tool uses the same rights and aspect ranking as the core with matching compiled digests. It cannot promote external geometry.

The 20 original entries comprise 12 family descriptors, four fan core distributions and four site concepts. Only the fan retrieval is integrated into residential placement. Descriptor matches alone do not establish buildability. Grouping by document is insufficient for dataset split isolation. Architect review, development identifiers, permission records, held-out Indian coverage and a prospective optimisation trial are open.
