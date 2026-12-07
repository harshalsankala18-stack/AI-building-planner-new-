# Vanto Indian Structural Engineering Engine Blueprint (2–40 Storeys)

> Brand-free mathematical and regulatory specification distilled for universal deployment across all 13 building shapes, all 8 development types, and 2–40 storeys.

## 1. Governing Standards & 2026 Regulatory Register
| Standard / Code | Role in Engine | Active Status & Toggle |
|---|---|---|
| **IS 456:2000** | Plain & Reinforced Concrete Design (Cl. 23, 24, 26, 31.6, 39, 40, 41, Annex D Table 26) | Always active |
| **IS 1893 (Part 1):2016** | Earthquake Resistant Design (Zones II–V, Soft Storey Cl. 7.10, Torsion Cl. 7.1, Drift `0.004h`) | **Active baseline** (retained following March 2026 withdrawal of revised seismic zonation) |
| **IS 13920:2016** | Ductile Detailing (SCWB `>= 1.40`, `minDim >= max(300, 20*db_beam)`, `b/D >= 0.40`, `lo` confinement, `135°` hooks, cross-ties `> 300 mm`, joint shear Cl. 9) | Always active in Zones III–V and ductile frames |
| **IS 16700:2023** | Criteria for Structural Safety of Tall Concrete Buildings (`50.00 m < H <= 250.00 m`) | Active whenever `H > 50.00 m` |
| **IS 1343:2012** | Post-Tensioned Concrete Band-Beams & Flat Plates (`M30+`, `1860 MPa`, parabolic drape, transfer/service checks) | Active when PT framing or long-span bays |
| **IS 875 (Part 3):2015** | Wind Loads on Buildings & Structures (`Vb = 33–55 m/s`) | Always active |
| **SP 7:2016 vs. SP 7:2026 (NBCS 2026)** | National Building Construction Standards (SP 7:2026 notified 30 April 2026 withdrawing SP 7:2016) | User toggle: `State Byelaw / NBC 2016` vs. `NBCS 2026 (SP 7:2026)` |
| **IS 2950 / IS 2911 / IS 19117 / IS 1904 / IS 8009** | Stepped Pads, Combined/Strap, Rafts, Bored Piles, Piled-Raft CPRF, Settlement (`<= 50 mm` / `<= 25 mm` CPRF) | Auto-escalated |
| **IS 16172** | Mechanical Couplers (`>= 20 mm` bars above `50 m`) | Mandatory when `H > 50.00 m` |
| **SP 34** | Structural Detailing (Dual X–X/Y–Y `45°` cranked slabs, `Lx/5` torsion mats, BBS) | Always active |

---

## 2. City & Regional Envelopes (Exact Boundary Predicates)
Every predicate outputs `"met" | "not_met" | "unknown"` with measured quantity, threshold, source, and effective date:

1. **Mumbai (DCPR 2034 + Reg 19(2A) Oct 2025 Proviso):**
   - `> 32.00 m`: High-rise fire/refuge threshold. First refuge at `24.0 m` or 1st habitable floor above podium (whichever higher), then every **7th habitable floor** (never miscount podium or marketing floor labels).
   - `> 70.00 m`: Fire-check floor at each `70.0 m` level (evaluated independently of refuge cadence).
   - **Reg 19(2A) High-Rise Committee Review:** `heightM > 120.00` OR `slendernessRatio >= 9.0` (irrespective of height). Note `120.00 m` exactly returns `not_met` for height limb.
   - **10 Oct 2025 Commissioner Proviso:** `120.00 < heightM <= 180.00` AND `plotAreaM2 >= 2000.0` → eligible candidate for discretionary Municipal Commissioner approval (subject to independent structural & geotechnical certification; `1999.9 m²` or `180.01 m` returns `not_met`).
2. **Delhi (DDA UBBL / Delhi Fire Service Rule 27):**
   - **Residential / Business:** `heightM > 15.0` OR `upperStoreys >= 4` (G+4 including mezzanine). A `12 m G+2` office without basement returns `not_met`.
   - **Mercantile:** `heightM > 9.0` OR `upperStoreys >= 2` (G+2 including mezzanine). A `12 m G+2` shop returns `met`.
   - **Underground Structures / Basement:** Independent trigger (`hasBasement === true`) even when height tests are false.
   - **Mixed Use:** Screens each occupancy independently; Refuge provision `> 24.0 m`.
3. **Chennai (TNCDBR — G.O. (Ms.) No. 194, 26 Oct 2026):**
   - Amended high-rise boundary substituted `19.50 m` for `18.30 m`: `heightM > 19.50` (`19.20 m` & `19.50 m` → `not_met`; `19.51 m` → `met`). Coastal groundwater chloride/sulphate exposure (`M30/M35`, `45–50 mm` cover).
4. **Pune (UDCPR):** High-rise `> 24.0 m`, Zone III seismic, refuge provisions `> 24.0 m`.
5. **IS 16700:2023 Concrete Tall Building Scope:** `50.00 < heightM <= 250.00` (`50.00 m` → `not_met`; `50.01 m` → `met`). Wind tunnel trigger (Cl. 6.2.1): `heightM > 150.0` OR `T > 5.0 s` OR complex plan/topography/interference.

---

## 3. Dual Cracked Stiffness & Tall-Building Physics (`PyNiteFEA` + TypeScript FEA)
Per **IS 16700:2023 Table 5**:
- **Serviceability (Wind `WLX`/`WLY`):** Slab `0.35 Ig`, Beam `0.70 Ig`, Column `0.90 Ig`, Shear Wall `0.90 Ig`. Checks: Roof drift `<= H/500`, single-storey wind drift `<= hi/400`.
- **Ultimate (Seismic `EQX`/`EQY` & Factored Combos):** Slab `0.25 Ig`, Beam `0.35 Ig`, Column `0.70 Ig`, Shear Wall `0.70 Ig`. Checks: Cracked seismic inter-storey drift `<= 0.0040 h_i`, `P-Delta` stability index `theta <= 0.10` (standard) / `0.20` (tall).
- **Distributed Lateral System (`> 50 m`):** Exterior/wing shear walls & frames must resist `>= 25%` of lateral shear outside central core; plan aspect `Lt/Bt <= 5.0`; `T_torsion <= 0.9 * min(Tx, Ty)`; outrigger/belt walls for `> 25` storeys; strict ban on discontinuing structural walls at transfer levels in Seismic Zones IV & V.

---

## 4. 6-Pillar Structural Quality Scorecard (0–100) & 8 Hard-Fail Veto Gates

### 6 Scoring Pillars (Total = 100 pts)
1. **Architectural & Core Clearance (20 pts):** Zero column intrusions into lifts/stairs/ducts/openings/courtyards (`10`), wall-flush orientation `>= 90%` (`6`), polygon-clipped framing (`4`).
2. **Bi-Directional Stiffness, Drift & Torsion (20 pts):** `35%–65%` X/Y column stiffness split (`5`), seismic drift `<= 0.0040h` & wind drift `<= H/500` (`6`), torsion period `<= 0.9*min(Tx,Ty)` & `>= 25%` exterior lateral share `> 50 m` (`5`), soft-storey `K >= 0.70` & strength `>= 0.90` (`4`).
3. **Member Strength & Ductile Detailing (20 pts):** Governing `D/C <= 0.92` (`7`), `SCWB >= 1.40` at `100%` non-roof joints (`5`), axial stress `<= 0.40 fck` + Cl. 40.4/41 shear-torsion + Cl. 31.6 punching shear (`5`), `lo` hoops + `135°` hooks + cross-ties `> 300 mm` + couplers `> 50 m` (`3`).
4. **Foundation Integrity & Uniform Datum (15 pts):** `footingBottomVarianceMm === 0` (`4`), equal-overhang (`<= 50 mm`) rotated stepped pedestals (`5`), bearing/punching/settlement + auto-escalation to CPRF `> 50 m` (`6`).
5. **Material Economy & Constructability (15 pts):** `3–5` column groups + downward taper `<= 100 mm/floor` (`5`), 4-zone mixed-bar beam curtailment `Ast_prov/Ast_req <= 1.12` (`5`), Annex D Table 26 slab thickness + balanced steel intensity (`5`).
6. **Detailing & Regional Code Completeness (10 pts):** SP 34 dual X–X/Y–Y `45°` cranks + `Lx/5` torsion mats (`4`), 4-zone beam/joint/BBS schedules (`3`), coastal durability + refuge/fire-check + `0` `ezdxf` audit errors (`3`).

### 8 Hard-Fail Veto Gates (Zero Exceptions; Any Failure → Grade F)
1. Any column intruding into lift shaft, stair flight, duct, or courtyard.
2. `100%` single-direction column orientation on multi-bay frames.
3. Any footing bottom elevation variance `> 0 mm` from uniform PCC datum on level sites.
4. Any member `D/C > 1.0` or flat-slab punching shear `> 1.5 * ks * 0.25 * sqrt(fck)`.
5. Cracked seismic drift `> 0.0040h` or tall-building wind drift `> H/500`.
6. `SCWB < 1.40` on any non-roof seismic joint.
7. Structural wall transfer at any level in Seismic Zones IV or V (`> 50 m`).
8. Global vertical equilibrium error `> 1.0%` or any `ezdxf` CAD audit error.

---

## 5. Commercial-Safe License Hard Lock
- **Allowed (MIT / BSD / Apache):** `PyNiteFEA==3.2.1`, `structural-lib-is456==0.31.1`, `concreteproperties==0.8.0`, `sectionproperties==3.10.2`, `ezdxf==1.4.5`, `camera-controls`, `three`, `three-mesh-bvh`.
- **Isolated Microservice Only (LGPL-3.0):** `ifcopenshell` strictly inside `:8100` Python FastAPI microservice.
- **Strictly Forbidden:** `OpenSeesPy` / `OpenSees`, `Bonsai`, `IfcSverchok`, `xeokit-sdk`, `BIMserver`, `OsdagBridge`.
