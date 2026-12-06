"""Pro Structural FEA, IS 456 Detailing & OpenBIM IFC4 Microservice.

Uses MIT/BSD/Apache dependencies (PyNiteFEA 3.2.1, structural-lib-is456 0.31.1)
and optional LGPL-3.0 dynamically linked ifcopenshell for OpenBIM IFC4 compilation.
"""

from __future__ import annotations

import math
from typing import Any, Literal

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, ConfigDict, Field, FiniteFloat, StrictBool
from Pynite import FEModel3D
from section_fem import SectionSpec, elastic_properties, section_geometry
import structural_lib.api as sla

try:
    import concreteproperties
    from concreteproperties import Concrete, ConcreteSection, SteelBar
    from concreteproperties.material import Steel as CpSteel
    from sectionproperties.pre import library as sp_lib
    HAS_CONCRETEPROPERTIES = True
    CP_VERSION = getattr(concreteproperties, "__version__", "0.7.0")
except Exception:
    HAS_CONCRETEPROPERTIES = False
    CP_VERSION = None

try:
    import ezdxf
    from dxf_generator import generate_consultant_structural_dxf
    HAS_EZDXF = True
    EZDXF_VERSION = getattr(ezdxf, "__version__", "1.4.0")
except Exception:
    ezdxf = None  # type: ignore[assignment]
    generate_consultant_structural_dxf = None  # type: ignore[assignment]
    HAS_EZDXF = False
    EZDXF_VERSION = None

try:
    import ifcopenshell
    import ifcopenshell.api
    import ifcopenshell.util.element
    HAS_IFCOPENSHELL = True
    IFCOPENSHELL_VERSION = getattr(ifcopenshell, "version", "0.9.0")
except ImportError:
    ifcopenshell = None  # type: ignore[assignment]
    HAS_IFCOPENSHELL = False
    IFCOPENSHELL_VERSION = None

app = FastAPI(title="Pro Structural & OpenBIM IFC4 Engine", version="2.2.0")


class StrictBase(BaseModel):
    model_config = ConfigDict(extra="ignore")


class NodeInput(StrictBase):
    id: str = Field(min_length=1)
    positionMm: tuple[FiniteFloat, FiniteFloat, FiniteFloat]
    restraints: tuple[StrictBool, StrictBool, StrictBool, StrictBool, StrictBool, StrictBool]


class ElementInput(StrictBase):
    id: str = Field(min_length=1)
    start: str
    end: str
    widthMm: FiniteFloat = Field(gt=0)
    depthMm: FiniteFloat = Field(gt=0)
    elasticModulusMpa: FiniteFloat = Field(gt=0)
    poissonRatio: FiniteFloat = Field(gt=-1, lt=0.5)
    localAxisAngleDeg: FiniteFloat = 0
    sectionType: str | None = None
    memberRole: Literal["COLUMN", "BEAM", "WALL", "SLAB"] | None = None
    sectionGeometry: SectionSpec | None = None
    areaOverrideMm2: FiniteFloat | None = None
    ixxOverrideMm4: FiniteFloat | None = None
    iyyOverrideMm4: FiniteFloat | None = None
    jOverrideMm4: FiniteFloat | None = None


class NodalLoadInput(StrictBase):
    nodeId: str
    components: tuple[FiniteFloat, FiniteFloat, FiniteFloat, FiniteFloat, FiniteFloat, FiniteFloat]


class LoadCaseInput(StrictBase):
    id: str = Field(min_length=1)
    nodalLoads: list[NodalLoadInput] = Field(max_length=20_000)


class ShearWallInput(StrictBase):
    id: str
    lengthMm: FiniteFloat = Field(gt=0)
    heightMm: FiniteFloat = Field(gt=0)
    thicknessMm: FiniteFloat = Field(gt=0)
    startMm: tuple[FiniteFloat, FiniteFloat]
    endMm: tuple[FiniteFloat, FiniteFloat]
    baseElevationMm: FiniteFloat
    levelElevationMm: FiniteFloat


class FrameInput(StrictBase):
    nodes: list[NodeInput] = Field(min_length=1, max_length=2500)
    elements: list[ElementInput] = Field(min_length=1, max_length=8000)
    loadCases: list[LoadCaseInput] = Field(min_length=1, max_length=80)
    shearWalls: list[ShearWallInput] = Field(default_factory=list)
    pDelta: StrictBool = True
    crackedModifiersEnabled: StrictBool = False
    crackedBeamFactor: FiniteFloat = 0.35
    crackedColumnFactor: FiniteFloat = 0.70
    crackedWallFactor: FiniteFloat = 0.35
    fckMpa: FiniteFloat = 30.0
    fyMpa: FiniteFloat = 500.0
    coverMm: FiniteFloat = 30.0


def _is_cracked_case(case_id: str, frame: FrameInput) -> bool:
    if not frame.crackedModifiersEnabled:
        return False
    if case_id in ("DL", "LL", "1.5(DL+LL)", "EQX_UNCRACKED", "EQY_UNCRACKED"):
        return False
    return (
        case_id.startswith(("EQ", "WL", "1.2(", "0.9DL", "1.5(DL+EQ", "1.5(DL-EQ", "1.5(DL+WL", "1.5(DL-WL"))
    )


def _element_cracked_factor(el: ElementInput, frame: FrameInput, cracked: bool) -> float:
    if not cracked or not frame.crackedModifiersEnabled:
        return 1.0
    if el.sectionType == "peb_tapered_i":
        return 1.0
    if el.memberRole == "BEAM" or el.id.startswith("B"):
        return float(frame.crackedBeamFactor)
    if el.memberRole == "COLUMN" or el.id.startswith("C"):
        return float(frame.crackedColumnFactor)
    return 1.0


def _init_pynite_model(
    frame: FrameInput,
    sec_props_cache: dict[str, dict[str, Any]],
    cracked: bool = False,
) -> tuple[FEModel3D, dict[str, NodeInput], dict[str, float], dict[str, float]]:
    model = FEModel3D()
    added_mats: set[str] = set()
    added_secs: set[str] = set()

    for node in frame.nodes:
        x, y, z = node.positionMm
        model.add_node(node.id, x, y, z)
        rx_t, ry_t, rz_t, rx_r, ry_r, rz_r = node.restraints
        if any(node.restraints):
            model.def_support(node.id, rx_t, ry_t, rz_t, rx_r, ry_r, rz_r)

    node_lookup = {n.id: n for n in frame.nodes}
    lengths: dict[str, float] = {}
    principal_rotation: dict[str, float] = {}

    for el in frame.elements:
        if el.start not in node_lookup or el.end not in node_lookup:
            raise HTTPException(400, f"Member {el.id} references an unknown node.")
        E = float(el.elasticModulusMpa)
        nu = float(el.poissonRatio)
        G = E / (2.0 * (1.0 + nu))
        mat_name = f"RC_{round(E)}_{round(nu, 3)}"
        if mat_name not in added_mats:
            model.add_material(mat_name, E, G, nu, 2.5e-6)
            added_mats.add(mat_name)

        w, d = float(el.widthMm), float(el.depthMm)
        short_s, long_s = sorted((w, d))
        ratio = short_s / long_s
        J = float(el.jOverrideMm4) if el.jOverrideMm4 else long_s * (short_s ** 3) * (1.0 / 3.0 - 0.21 * ratio * (1.0 - (ratio ** 4) / 12.0))
        A = float(el.areaOverrideMm2) if el.areaOverrideMm2 else w * d
        Iy = float(el.ixxOverrideMm4) if el.ixxOverrideMm4 else (w * (d ** 3)) / 12.0
        Iz = float(el.iyyOverrideMm4) if el.iyyOverrideMm4 else (d * (w ** 3)) / 12.0
        rotation_deg = 0.0
        if el.sectionGeometry is not None:
            if el.id not in sec_props_cache:
                sec_props_cache[el.id] = structural_section_properties(el.sectionGeometry)
            props = sec_props_cache[el.id]
            if not math.isclose(E, props["referenceEMpa"], abs_tol=0.51) or nu != el.sectionGeometry.poissonRatio:
                raise HTTPException(422, f"Material on {el.id} differs from its section material")
            A = props["eaN"] / E
            J = props["gjNmm2"] / G
            ix, iy, ixy = props["ixxMm4"], props["iyyMm4"], props["ixyMm4"]
            if abs(ixy) > 1e-9 * max(ix, iy):
                angle = math.atan2(-2 * ixy, ix - iy) / 2
                half_difference = math.hypot((ix - iy) / 2, ixy)
                ix, iy = (ix + iy) / 2 + half_difference, (ix + iy) / 2 - half_difference
                rotation_deg = math.degrees(angle)
                principal_rotation[el.id] = angle
            Iy, Iz = ix * props["referenceEMpa"] / E, iy * props["referenceEMpa"] / E
        i_mod = _element_cracked_factor(el, frame, cracked)
        if i_mod != 1.0:
            Iy *= i_mod
            Iz *= i_mod
        sec_key = f"{el.sectionType or 'RECT'}_{A!r}_{Iy!r}_{Iz!r}_{J!r}"
        if sec_key not in added_secs:
            model.add_section(sec_key, A, Iy, Iz, J)
            added_secs.add(sec_key)

        p1 = node_lookup[el.start].positionMm
        p2 = node_lookup[el.end].positionMm
        lengths[el.id] = math.dist(p1, p2)
        # Align PyNite Y-up vertical member local axes with Z-up frameLocalBasis (y=+X, z=+Y)
        z_up_roll = -90.0 if (lengths[el.id] > 1e-6 and (p2[2] - p1[2]) / lengths[el.id] > 0.99) else (90.0 if (lengths[el.id] > 1e-6 and (p2[2] - p1[2]) / lengths[el.id] < -0.99) else 0.0)
        model.add_member(el.id, el.start, el.end, mat_name, sec_key, float(el.localAxisAngleDeg) + rotation_deg + z_up_roll)

    if frame.shearWalls:
        mat_sw = "RC_SW_CR" if (cracked and frame.crackedModifiersEnabled) else "RC_SW"
        sw_mod = float(frame.crackedWallFactor) if (cracked and frame.crackedModifiersEnabled) else 1.0
        E_sw = float(frame.elements[0].elasticModulusMpa) * sw_mod
        nu_sw = 0.2
        model.add_material(mat_sw, E_sw, E_sw / (2.0 * (1.0 + nu_sw)), nu_sw, 2.5e-6)
        for sw in frame.shearWalls[:48]:
            ni = f"{sw.id}_BI"
            nj = f"{sw.id}_BJ"
            nm = f"{sw.id}_TM"
            nn = f"{sw.id}_TN"
            x1, y1 = sw.startMm
            x2, y2 = sw.endMm
            model.add_node(ni, x1, y1, sw.baseElevationMm)
            model.add_node(nj, x2, y2, sw.baseElevationMm)
            model.add_node(nm, x2, y2, sw.levelElevationMm)
            model.add_node(nn, x1, y1, sw.levelElevationMm)
            if sw.baseElevationMm <= 1.0:
                model.def_support(ni, True, True, True, True, True, True)
                model.def_support(nj, True, True, True, True, True, True)
            model.add_quad(f"Q_{sw.id}", ni, nj, nm, nn, float(sw.thicknessMm), mat_sw)

    return model, node_lookup, lengths, principal_rotation


def _extract_case_output(
    model: FEModel3D,
    frame: FrameInput,
    case: LoadCaseInput,
    totals_by_node: dict[str, list[float]],
    lengths: dict[str, float],
    principal_rotation: dict[str, float],
    second_order: bool,
    stiffness: Any,
) -> dict[str, Any]:
    applied = model.P(case.id) - model.FER(case.id)
    residual = (stiffness @ model.D(case.id) - applied).ravel()
    force_scale = max([1.] + [abs(v) for comps in totals_by_node.values() for v in comps[:3]])
    moment_scale = max([force_scale * max(lengths.values())] +
                       [abs(v) for comps in totals_by_node.values() for v in comps[3:]])
    max_resid = max((abs(float(residual[6 * model.nodes[n.id].ID + i])) / (force_scale if i < 3 else moment_scale)
                     for n in frame.nodes for i, fixed in enumerate(n.restraints) if not fixed), default=0.)
    if not math.isfinite(max_resid) or max_resid > 1e-6:
        raise HTTPException(422, f"Free-DOF equilibrium failed for {case.id}: {max_resid}")
    nodes_out: list[dict[str, Any]] = []

    for node in frame.nodes:
        py_n = model.nodes[node.id]
        disp = [
            float(py_n.DX.get(case.id, 0.0)),
            float(py_n.DY.get(case.id, 0.0)),
            float(py_n.DZ.get(case.id, 0.0)),
            float(py_n.RX.get(case.id, 0.0)),
            float(py_n.RY.get(case.id, 0.0)),
            float(py_n.RZ.get(case.id, 0.0)),
        ]
        rxn = [
            float(py_n.RxnFX.get(case.id, 0.0)) if node.restraints[0] else 0.0,
            float(py_n.RxnFY.get(case.id, 0.0)) if node.restraints[1] else 0.0,
            float(py_n.RxnFZ.get(case.id, 0.0)) if node.restraints[2] else 0.0,
            float(py_n.RxnMX.get(case.id, 0.0)) if node.restraints[3] else 0.0,
            float(py_n.RxnMY.get(case.id, 0.0)) if node.restraints[4] else 0.0,
            float(py_n.RxnMZ.get(case.id, 0.0)) if node.restraints[5] else 0.0,
        ]
        nodes_out.append({"id": node.id, "displacement": disp, "reactions": rxn})

    members_out: list[dict[str, Any]] = []
    for el in frame.elements:
        mem = model.members[el.id]
        L = lengths[el.id]
        ax0 = float(mem.axial(0.0, case.id))
        ax1 = float(mem.axial(L, case.id))
        sy0 = float(mem.shear("Fy", 0.0, case.id))
        sy1 = float(mem.shear("Fy", L, case.id))
        sz0 = float(mem.shear("Fz", 0.0, case.id))
        sz1 = float(mem.shear("Fz", L, case.id))
        tq0 = float(mem.torque(0.0, case.id))
        tq1 = float(mem.torque(L, case.id))
        my0 = -float(mem.moment("My", 0.0, case.id))
        my1 = float(mem.moment("My", L, case.id))
        mz0 = -float(mem.moment("Mz", 0.0, case.id))
        mz1 = float(mem.moment("Mz", L, case.id))
        if el.id in principal_rotation:
            theta = principal_rotation[el.id]
            c, s = math.cos(theta), math.sin(theta)
            sy0, sz0 = c * sy0 - s * sz0, s * sy0 + c * sz0
            sy1, sz1 = c * sy1 - s * sz1, s * sy1 + c * sz1
            my0, mz0 = c * my0 - s * mz0, s * my0 + c * mz0
            my1, mz1 = c * my1 - s * mz1, s * my1 + c * mz1
        members_out.append({
            "id": el.id,
            "lengthMm": L,
            "startForces": [ax0, sy0, sz0, tq0, my0, mz0],
            "endForces": [ax1, sy1, sz1, tq1, my1, mz1],
        })

    return {
        "id": case.id,
        "nodes": nodes_out,
        "members": members_out,
        "normalizedFreeResidual": max_resid,
        "pDeltaApplied": second_order,
    }


def _solve_linear_batch_pynite(
    frame: FrameInput,
    linear_cases: list[LoadCaseInput],
    sec_props_cache: dict[str, dict[str, Any]],
    cracked: bool = False,
) -> dict[str, dict[str, Any]]:
    model, node_lookup, lengths, principal_rotation = _init_pynite_model(frame, sec_props_cache, cracked=cracked)
    load_dirs = ("FX", "FY", "FZ", "MX", "MY", "MZ")
    totals_map: dict[str, dict[str, list[float]]] = {}
    for case in linear_cases:
        totals_by_node: dict[str, list[float]] = {}
        for nl in case.nodalLoads:
            if nl.nodeId not in node_lookup:
                continue
            acc = totals_by_node.setdefault(nl.nodeId, [0.0] * 6)
            for i, val in enumerate(nl.components):
                acc[i] += float(val)
        totals_map[case.id] = totals_by_node
        for n_id, comps in totals_by_node.items():
            for dir_name, val in zip(load_dirs, comps):
                if abs(val) > 1e-9:
                    model.add_node_load(n_id, dir_name, val, case.id)
        model.add_load_combo(case.id, {case.id: 1.0})

    model.analyze_linear(check_statics=False, sparse=True)
    ke_shared = model.Ke(linear_cases[0].id, check_stability=False).tocsr()
    return {
        case.id: _extract_case_output(
            model, frame, case, totals_map[case.id], lengths, principal_rotation, False, ke_shared
        )
        for case in linear_cases
    }


def _solve_pdelta_case_pynite(
    frame: FrameInput,
    case: LoadCaseInput,
    sec_props_cache: dict[str, dict[str, Any]],
    cracked: bool = False,
) -> dict[str, Any]:
    from Pynite import Analysis
    from scipy.sparse.linalg import spsolve

    model, node_lookup, lengths, principal_rotation = _init_pynite_model(frame, sec_props_cache, cracked=cracked)
    load_dirs = ("FX", "FY", "FZ", "MX", "MY", "MZ")
    totals_by_node: dict[str, list[float]] = {}
    for nl in case.nodalLoads:
        if nl.nodeId not in node_lookup:
            continue
        acc = totals_by_node.setdefault(nl.nodeId, [0.0] * 6)
        for i, val in enumerate(nl.components):
            acc[i] += float(val)
    for n_id, comps in totals_by_node.items():
        for dir_name, val in zip(load_dirs, comps):
            if abs(val) > 1e-9:
                model.add_node_load(n_id, dir_name, val, case.id)
    model.add_load_combo(case.id, {case.id: 1.0})

    model.analyze_PDelta(max_iter=30, sparse=True)
    ke_csr = model.Ke(case.id, check_stability=False).tocsr()
    d1_i, d2_i, d2_vec = Analysis._partition_D(model)
    p1_vec, _ = Analysis._partition(model, model.P(case.id), d1_i, d2_i)
    fer1_vec, _ = Analysis._partition(model, model.FER(case.id), d1_i, d2_i)
    f_s = max([1.] + [abs(v) for comps in totals_by_node.values() for v in comps[:3]])
    m_s = max([f_s * max(lengths.values())] + [abs(v) for comps in totals_by_node.values() for v in comps[3:]])
    for _ in range(5):
        stiffness = ke_csr + model.Kg(case.id, first_step=False).tocsr()
        applied_now = model.P(case.id) - model.FER(case.id)
        res_now = (stiffness @ model.D(case.id) - applied_now).ravel()
        r_max = max((abs(float(res_now[6 * model.nodes[n.id].ID + i])) / (f_s if i < 3 else m_s)
                     for n in frame.nodes for i, fixed in enumerate(n.restraints) if not fixed), default=0.)
        if math.isfinite(r_max) and r_max <= 1e-8:
            break
        k11, k12, _, _ = Analysis._partition(model, stiffness, d1_i, d2_i)
        if k11.shape[0] > 0:
            d1_sol = spsolve(k11.tocsr(), (p1_vec - fer1_vec - k12.tocsr() @ d2_vec)).reshape(-1, 1)
            Analysis._store_displacements(model, d1_sol, d2_vec, d1_i, d2_i, model.load_combos[case.id])
    Analysis._calc_reactions(model, False, [case.id])
    stiffness = ke_csr + model.Kg(case.id, first_step=False).tocsr()
    return _extract_case_output(
        model, frame, case, totals_by_node, lengths, principal_rotation, True, stiffness
    )


@app.get("/health")
def health():
    return {
        "status": "ok",
        "backend": "pynite",
        "ezdxf": HAS_EZDXF,
        "ezdxfVersion": EZDXF_VERSION,
        "ifcopenshellAvailable": HAS_IFCOPENSHELL,
        "ifcopenshellVersion": IFCOPENSHELL_VERSION,
        "concretepropertiesAvailable": HAS_CONCRETEPROPERTIES,
        "engines": {
            "pynitefea": "3.2.1",
            "structural_lib_is456": "0.31.1",
            "concreteproperties": CP_VERSION,
            "ifcopenshell": IFCOPENSHELL_VERSION,
            "ezdxf": EZDXF_VERSION,
        },
        "licenses": [
            "MIT",
            "BSD-3-Clause",
            "Apache-2.0",
            "LGPL-3.0 (ifcopenshell dynamically linked microservice)",
        ],
    }


@app.post("/structural/section-properties")
def structural_section_properties(spec: SectionSpec):
    try:
        return elastic_properties(spec)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


class ColumnSectionPmRequest(StrictBase):
    columnId: str = "C1"
    sectionType: str = "rectangular_rcc"
    widthMm: FiniteFloat = Field(gt=0)
    depthMm: FiniteFloat = Field(gt=0)
    coverMm: FiniteFloat = Field(default=40.0, gt=0)
    fckMpa: FiniteFloat = Field(default=30.0, gt=0)
    fyMpa: FiniteFloat = Field(default=500.0, gt=0)
    barDiaMm: FiniteFloat = Field(default=16.0, gt=0)
    barCentresMm: list[tuple[FiniteFloat, FiniteFloat]] | None = Field(default=None, max_length=32)
    sectionGeometry: SectionSpec | None = None
    coreDesignYieldMpa: FiniteFloat | None = Field(default=None, gt=0)
    axisDeg: FiniteFloat = 0
    axialLoadKn: FiniteFloat | None = None
    barCount: int = Field(default=8, ge=4, le=32)


@app.post("/structural/column-pm-section")
def structural_column_pm_section(req: ColumnSectionPmRequest):
    if not HAS_CONCRETEPROPERTIES:
        raise HTTPException(503, "concreteproperties is unavailable")
    from shapely.geometry import Point
    ss = concreteproperties.stress_strain_profile
    w, d, radius = req.widthMm, req.depthMm, req.barDiaMm/2
    ec = 5000 * math.sqrt(req.fckMpa)
    # Parabola-rectangle design curve. Steel uses an idealised elastic-plastic law.
    conc = Concrete(name="Concrete", density=2.5e-6,
        stress_strain_profile=ss.ConcreteLinearNoTension(elastic_modulus=ec),
        ultimate_stress_strain_profile=ss.EurocodeParabolicUltimate(
            compressive_strength=.67/1.5*req.fckMpa, compressive_strain=.002,
            ultimate_strain=.0035, n=2, n_points=24),
        flexural_tensile_strength=0, colour="grey")
    def steel_profile(design_strength):
        return ss.SteelElasticPlastic(yield_strength=design_strength, elastic_modulus=200000, fracture_strain=.05)
    steel = SteelBar(name="Longitudinal bars", density=7.85e-6,
                     stress_strain_profile=steel_profile(req.fyMpa/1.15), colour="red")
    spec = req.sectionGeometry
    circular = req.sectionType in ("circular_spiral_rcc", "composite_cfst")
    if spec is not None:
        kinds = {"l_t_flush_rcc": ("l_flush_rc", "t_flush_rc"), "composite_src": ("composite_src",),
                 "composite_cfst": ("composite_cfst",)}
        if spec.kind not in kinds.get(req.sectionType, ()):
            raise HTTPException(422, "Profile does not match the column type")
        if spec.kind in ("composite_src","composite_cfst") and not req.coreDesignYieldMpa:
            raise HTTPException(422, "Specify the structural steel design yield strength")
        def material(name, modulus):
            if name == "concrete":
                return conc
            return CpSteel(name="Structural steel", density=7.85e-6,
                           stress_strain_profile=steel_profile(req.coreDesignYieldMpa), colour="black")
        geom, _ = section_geometry(spec, material)
    elif req.sectionType in ("rectangular_rcc", "square_rcc"):
        geom = sp_lib.rectangular_section(d=d, b=w, material=conc)
    elif req.sectionType == "circular_spiral_rcc" and w == d:
        geom = sp_lib.circular_section(d=w, n=96, material=conc)
    else:
        raise HTTPException(422, "Specify the actual section geometry")
    regions = [g.geom for g in getattr(geom,"geoms",[geom]) if g.material is conc]
    area = math.pi * radius**2
    if req.barCentresMm is not None:
        centres = req.barCentresMm
    elif spec is not None:
        raise HTTPException(422, "Specify the bar centres for this section")
    elif circular:
        r = w/2 - req.coverMm - radius
        centres = [(r*math.cos(i*2*math.pi/req.barCount),r*math.sin(i*2*math.pi/req.barCount))
                   for i in range(req.barCount)]
    else:
        if req.barCount % 4:
            raise HTTPException(422, "Specify the bar centres for an unequal face bar count")
        offset = req.coverMm + radius
        corners = [(offset,offset),(w-offset,offset),(w-offset,d-offset),(offset,d-offset)]
        side_count = req.barCount // 4
        centres = [(x+(corners[(i+1)%4][0]-x)*j/side_count, y+(corners[(i+1)%4][1]-y)*j/side_count)
                   for i,(x,y) in enumerate(corners) for j in range(side_count)]
    if len(centres) != req.barCount:
        raise HTTPException(422, "Bar centres must match the specified count")
    for i,(x,y) in enumerate(centres):
        point = Point(x,y)
        if not any(region.contains(point) and region.boundary.distance(point) >= radius for region in regions):
            raise HTTPException(422, "A bar lies outside the concrete region")
        if any(math.dist((x,y),p) <= 2*radius for p in centres[:i]):
            raise HTTPException(422, "Longitudinal bars overlap")
        geom = concreteproperties.add_bar(geom, area, steel, x, y, n=16)
    angle = math.radians(req.axisDeg)
    section = ConcreteSection(geom)
    diagram = section.moment_interaction_diagram(theta=angle, n_points=18, progress_bar=False)
    # Refine the library's default neutral-axis tolerance at pure bending so
    # this control point resolves axial equilibrium within a newton.
    from scipy.optimize import brentq
    zero = min(diagram.results, key=lambda item: abs(item.n))
    trial = zero.d_n
    depth = brentq(section.ultimate_normal_force_convergence, trial*.98, trial*1.02,
                   args=(0,zero), xtol=1e-9, rtol=1e-11)
    section.calculate_ultimate_section_actions(d_n=depth,ultimate_results=zero)
    points = [{"pKn": item.n/1000, "mKnM": (item.m_x*math.cos(angle)+item.m_y*math.sin(angle))/1e6}
              for item in diagram.results]
    capacity = None
    if req.axialLoadKn is not None:
        point = section.ultimate_bending_capacity(theta=angle,n=req.axialLoadKn*1000)
        capacity = abs(point.m_x*math.cos(angle)+point.m_y*math.sin(angle))/1e6
    return {"columnId":req.columnId,"engine":"concreteproperties","axisDeg":req.axisDeg,
            "barCentresMm":centres,"points":points,"momentCapacityKnM":capacity,"professionalReviewRequired":True}


@app.post("/solve")
@app.post("/analyze")
def solve(frame: FrameInput):
    sec_props_cache: dict[str, dict[str, Any]] = {}
    is_pdelta = lambda cid: frame.pDelta and cid.startswith(("1.2(", "1.5(DL+EQ"))
    linear_cases = [c for c in frame.loadCases if not is_pdelta(c.id)]
    pdelta_cases = [c for c in frame.loadCases if is_pdelta(c.id)]
    uncracked_linear = [c for c in linear_cases if not _is_cracked_case(c.id, frame)]
    cracked_linear = [c for c in linear_cases if _is_cracked_case(c.id, frame)]
    by_id: dict[str, dict[str, Any]] = {}
    if uncracked_linear:
        by_id.update(_solve_linear_batch_pynite(frame, uncracked_linear, sec_props_cache, cracked=False))
    if cracked_linear:
        by_id.update(_solve_linear_batch_pynite(frame, cracked_linear, sec_props_cache, cracked=True))
    for c in pdelta_cases:
        by_id[c.id] = _solve_pdelta_case_pynite(frame, c, sec_props_cache, cracked=_is_cracked_case(c.id, frame))
    cases = [by_id[c.id] for c in frame.loadCases]
    return {
        "backend": "pynite",
        "solver": "PyNiteFEA==3.2.1 + structural-lib-is456==0.31.1",
        "cases": cases,
        "pDeltaApplied": any(c["pDeltaApplied"] for c in cases),
    }


class BeamDetailRequest(StrictBase):
    beamId: str
    story: str = "L1"
    spanMm: FiniteFloat = Field(gt=0)
    muKnm: FiniteFloat
    vuKn: FiniteFloat
    bMm: FiniteFloat = Field(gt=0)
    dMm: FiniteFloat = Field(gt=0)
    coverMm: FiniteFloat = 30.0
    fckMpa: FiniteFloat = 30.0
    fyMpa: FiniteFloat = 500.0


@app.post("/detail-beam-is456")
def detail_beam_is456(req: BeamDetailRequest):
    d_eff = max(100.0, float(req.dMm) - float(req.coverMm) - 16.0)
    try:
        res = sla.design_and_detail_beam_is456(
            units="IS456",
            beam_id=req.beamId,
            story=req.story,
            span_mm=float(req.spanMm),
            mu_knm=float(req.muKnm),
            vu_kn=float(req.vuKn),
            b_mm=float(req.bMm),
            D_mm=float(req.dMm),
            d_mm=d_eff,
            cover_mm=float(req.coverMm),
            fck_nmm2=float(req.fckMpa),
            fy_nmm2=float(req.fyMpa),
            is_seismic=True,
        )
        bbs_doc = sla.compute_bbs(res.detailing)
        return {
            "beamId": req.beamId,
            "isSafe": getattr(res, "is_safe", True),
            "bbsCount": len(getattr(bbs_doc, "items", []) or []),
            "totalSteelKg": getattr(bbs_doc, "total_weight_kg", None),
        }
    except Exception:
        # Fallback to flexure/shear sizing call when bar centroid tolerance differs
        res = sla.design_beam_is456(
            units="IS456",
            mu_knm=float(req.muKnm),
            vu_kn=float(req.vuKn),
            b_mm=float(req.bMm),
            D_mm=float(req.dMm),
            d_mm=d_eff,
            fck_nmm2=float(req.fckMpa),
            fy_nmm2=float(req.fyMpa),
        )
        return {
            "beamId": req.beamId,
            "isSafe": getattr(res, "is_safe", True),
            "astRequiredMm2": getattr(getattr(res, "flexure", None), "ast_required", None),
        }


# ─── OpenBIM IFC4 Endpoints (IfcOpenShell LGPL-3.0 Microservice) ─────────────


class BimStoreyInput(StrictBase):
    id: str
    name: str
    elevationMm: FiniteFloat = 0.0
    heightMm: FiniteFloat = 3000.0


class BimElementCompileInput(StrictBase):
    globalId: str | None = None
    id: str
    ifcClass: str
    name: str
    storeyId: str
    discipline: str
    system: str = "General"
    minMm: tuple[FiniteFloat, FiniteFloat, FiniteFloat]
    maxMm: tuple[FiniteFloat, FiniteFloat, FiniteFloat]
    psetName: str = "Pset_ElementCommon"
    properties: dict[str, Any] = Field(default_factory=dict)


class BimCompileRequest(StrictBase):
    projectName: str = "Architectural BIM Project"
    siteName: str = "Project Site"
    buildingName: str = "Residential Building"
    storeys: list[BimStoreyInput] = Field(default_factory=list, max_length=120)
    elements: list[BimElementCompileInput] = Field(default_factory=list, max_length=15000)


class BimInspectRequest(StrictBase):
    ifcText: str = Field(min_length=10, max_length=30_000_000)


SUPPORTED_IFC4_CLASSES = {
    "IfcWall",
    "IfcWallStandardCase",
    "IfcSlab",
    "IfcDoor",
    "IfcWindow",
    "IfcSpace",
    "IfcColumn",
    "IfcBeam",
    "IfcFooting",
    "IfcPile",
    "IfcStair",
    "IfcStairFlight",
    "IfcRailing",
    "IfcReinforcingBar",
    "IfcPipeSegment",
    "IfcCableCarrierSegment",
    "IfcDuctSegment",
    "IfcElectricDistributionBoard",
    "IfcDistributionBoard",
    "IfcTank",
    "IfcPump",
    "IfcUnitaryEquipment",
    "IfcFan",
    "IfcFlowTerminal",
    "IfcFireSuppressionTerminal",
    "IfcBuildingElementProxy",
}


def _create_box_shape(ifc: Any, body_ctx: Any, dx: float, dy: float, dz: float, shape_profile: str = "RECT"):
    origin_2d = ifc.create_entity("IfcCartesianPoint", Coordinates=(0.0, 0.0))
    pos_2d = ifc.create_entity("IfcAxis2Placement2D", Location=origin_2d)
    if shape_profile in ("CIRCLE", "CFST", "PILE"):
        profile = ifc.create_entity(
            "IfcCircleProfileDef",
            ProfileType="AREA",
            Position=pos_2d,
            Radius=max(10.0, max(dx, dy) * 0.5),
        )
    elif shape_profile == "L_SHAPE":
        leg = max(180.0, min(dx, dy, 250.0))
        profile = ifc.create_entity(
            "IfcLShapeProfileDef",
            ProfileType="AREA",
            Position=pos_2d,
            Depth=max(200.0, dy),
            Width=max(200.0, dx),
            Thickness=leg,
        )
    else:
        profile = ifc.create_entity(
            "IfcRectangleProfileDef",
            ProfileType="AREA",
            Position=pos_2d,
            XDim=max(10.0, dx),
            YDim=max(10.0, dy),
        )
    origin_3d = ifc.create_entity("IfcCartesianPoint", Coordinates=(0.0, 0.0, 0.0))
    axis_3d = ifc.create_entity("IfcAxis2Placement3D", Location=origin_3d)
    dir_z = ifc.create_entity("IfcDirection", DirectionRatios=(0.0, 0.0, 1.0))
    solid = ifc.create_entity(
        "IfcExtrudedAreaSolid",
        SweptArea=profile,
        Position=axis_3d,
        ExtrudedDirection=dir_z,
        Depth=max(10.0, dz),
    )
    rep = ifc.create_entity(
        "IfcShapeRepresentation",
        ContextOfItems=body_ctx,
        RepresentationIdentifier="Body",
        RepresentationType="SweptSolid",
        Items=[solid],
    )
    return ifc.create_entity("IfcProductDefinitionShape", Representations=[rep])


@app.post("/bim/compile-ifc")
def bim_compile_ifc(req: BimCompileRequest):
    if not HAS_IFCOPENSHELL or ifcopenshell is None:
        raise HTTPException(503, "ifcopenshell is not installed in this solver environment.")

    ifc = ifcopenshell.api.run("project.create_file", version="IFC4")
    project = ifcopenshell.api.run("root.create_entity", ifc, ifc_class="IfcProject", name=req.projectName)
    ifcopenshell.api.run("unit.assign_unit", ifc, length={"is_metric": True, "raw": "MILLIMETRE"})
    model_ctx = ifcopenshell.api.run("context.add_context", ifc, context_type="Model")
    body_ctx = ifcopenshell.api.run(
        "context.add_context",
        ifc,
        context_type="Model",
        context_identifier="Body",
        target_view="MODEL_VIEW",
        parent=model_ctx,
    )

    site = ifcopenshell.api.run("root.create_entity", ifc, ifc_class="IfcSite", name=req.siteName)
    bldg = ifcopenshell.api.run("root.create_entity", ifc, ifc_class="IfcBuilding", name=req.buildingName)
    ifcopenshell.api.run("aggregate.assign_object", ifc, relating_object=project, products=[site])
    ifcopenshell.api.run("aggregate.assign_object", ifc, relating_object=site, products=[bldg])

    storey_map: dict[str, Any] = {}
    for st in req.storeys:
        ent = ifcopenshell.api.run("root.create_entity", ifc, ifc_class="IfcBuildingStorey", name=st.name)
        ent.Elevation = float(st.elevationMm)
        ifcopenshell.api.run("aggregate.assign_object", ifc, relating_object=bldg, products=[ent])
        storey_map[st.id] = ent

    if not storey_map:
        default_st = ifcopenshell.api.run("root.create_entity", ifc, ifc_class="IfcBuildingStorey", name="Ground Floor")
        default_st.Elevation = 0.0
        ifcopenshell.api.run("aggregate.assign_object", ifc, relating_object=bldg, products=[default_st])
        storey_map["default"] = default_st

    fallback_storey = next(iter(storey_map.values()))
    storey_products: dict[int, list[Any]] = {}
    storey_spaces: dict[int, list[Any]] = {}

    for el in req.elements:
        cls = el.ifcClass if el.ifcClass in SUPPORTED_IFC4_CLASSES else "IfcBuildingElementProxy"
        if cls == "IfcWallStandardCase":
            cls = "IfcWall"
        ent = ifcopenshell.api.run("root.create_entity", ifc, ifc_class=cls, name=el.name)
        if el.globalId and len(el.globalId) == 22:
            ent.GlobalId = el.globalId

        dx = max(10.0, float(el.maxMm[0]) - float(el.minMm[0]))
        dy = max(10.0, float(el.maxMm[1]) - float(el.minMm[1]))
        dz = max(10.0, float(el.maxMm[2]) - float(el.minMm[2]))
        cx = (float(el.minMm[0]) + float(el.maxMm[0])) * 0.5
        cy = (float(el.minMm[1]) + float(el.maxMm[1])) * 0.5
        cz = float(el.minMm[2])

        pt = ifc.create_entity("IfcCartesianPoint", Coordinates=(cx, cy, cz))
        axis = ifc.create_entity("IfcAxis2Placement3D", Location=pt)
        ent.ObjectPlacement = ifc.create_entity("IfcLocalPlacement", RelativePlacement=axis)
        prof = str(el.properties.get("ShapeProfile", "RECT"))
        if cls == "IfcPile":
            prof = "CIRCLE"
        ent.Representation = _create_box_shape(ifc, body_ctx, dx, dy, dz, prof)

        target_storey = storey_map.get(el.storeyId, fallback_storey)
        if cls == "IfcSpace":
            storey_spaces.setdefault(target_storey.id(), []).append(ent)
        else:
            storey_products.setdefault(target_storey.id(), []).append(ent)

        pset_props: dict[str, Any] = {
            "ElementId": el.id,
            "Discipline": el.discipline,
            "System": el.system,
        }
        for k, v in el.properties.items():
            if isinstance(v, (str, int, float, bool)):
                pset_props[str(k)] = v
        if pset_props:
            pset = ifcopenshell.api.run("pset.add_pset", ifc, product=ent, name=el.psetName or "Pset_ElementCommon")
            ifcopenshell.api.run("pset.edit_pset", ifc, pset=pset, properties=pset_props)

    for sid, products in storey_products.items():
        if products:
            ifcopenshell.api.run(
                "spatial.assign_container",
                ifc,
                relating_structure=ifc.by_id(sid),
                products=products,
            )

    for sid, spaces in storey_spaces.items():
        if spaces:
            ifcopenshell.api.run(
                "aggregate.assign_object",
                ifc,
                relating_object=ifc.by_id(sid),
                products=spaces,
            )

    ifc_text = ifc.to_string()
    return {
        "ifcText": ifc_text,
        "entityCount": len(list(ifc)),
        "ifcopenshellVersion": IFCOPENSHELL_VERSION,
    }


def _extract_bbox_from_product(prod: Any) -> tuple[list[float], list[float]] | None:
    try:
        placement = getattr(prod, "ObjectPlacement", None)
        cx, cy, cz = 0.0, 0.0, 0.0
        while placement is not None:
            rel = getattr(placement, "RelativePlacement", None)
            loc = getattr(rel, "Location", None)
            coords = getattr(loc, "Coordinates", None)
            if coords and len(coords) >= 3:
                cx += float(coords[0])
                cy += float(coords[1])
                cz += float(coords[2])
            placement = getattr(placement, "PlacementRelTo", None)

        rep = getattr(prod, "Representation", None)
        reps = getattr(rep, "Representations", None) or []
        for r in reps:
            for item in getattr(r, "Items", None) or []:
                if item.is_a("IfcExtrudedAreaSolid"):
                    depth = float(getattr(item, "Depth", 100.0) or 100.0)
                    swept = getattr(item, "SweptArea", None)
                    dx = float(getattr(swept, "XDim", 200.0) or 200.0) if swept and swept.is_a("IfcRectangleProfileDef") else 300.0
                    dy = float(getattr(swept, "YDim", 200.0) or 200.0) if swept and swept.is_a("IfcRectangleProfileDef") else 300.0
                    return (
                        [round(cx - dx * 0.5, 1), round(cy - dy * 0.5, 1), round(cz, 1)],
                        [round(cx + dx * 0.5, 1), round(cy + dy * 0.5, 1), round(cz + depth, 1)],
                    )
        return ([round(cx - 250.0, 1), round(cy - 250.0, 1), round(cz, 1)], [round(cx + 250.0, 1), round(cy + 250.0, 1), round(cz + 300.0, 1)])
    except Exception:
        return None


@app.post("/bim/inspect-ifc")
def bim_inspect_ifc(req: BimInspectRequest):
    if not HAS_IFCOPENSHELL or ifcopenshell is None:
        raise HTTPException(503, "ifcopenshell is not installed in this solver environment.")
    try:
        ifc = ifcopenshell.file.from_string(req.ifcText)
    except Exception as exc:
        raise HTTPException(400, f"Invalid IFC STEP content: {exc}") from exc

    class_counts: dict[str, int] = {}
    storeys: list[dict[str, Any]] = []
    for st in ifc.by_type("IfcBuildingStorey"):
        storeys.append({
            "globalId": st.GlobalId,
            "name": st.Name or "Storey",
            "elevationMm": float(getattr(st, "Elevation", 0.0) or 0.0),
        })

    elements: list[dict[str, Any]] = []
    for prod in ifc.by_type("IfcProduct"):
        cls = prod.is_a()
        if cls in ("IfcSite", "IfcBuilding", "IfcBuildingStorey"):
            continue
        class_counts[cls] = class_counts.get(cls, 0) + 1
        if len(elements) >= 2500:
            continue
        bbox = _extract_bbox_from_product(prod)
        if bbox is None:
            continue
        psets = ifcopenshell.util.element.get_psets(prod) if hasattr(ifcopenshell.util, "element") else {}
        container = ifcopenshell.util.element.get_container(prod) if hasattr(ifcopenshell.util, "element") else None
        elements.append({
            "id": str(prod.id()),
            "globalId": getattr(prod, "GlobalId", ""),
            "ifcClass": cls,
            "name": getattr(prod, "Name", None) or cls,
            "storeyName": getattr(container, "Name", "Storey") if container else "Storey",
            "minMm": bbox[0],
            "maxMm": bbox[1],
            "psets": psets,
        })

    return {
        "schema": ifc.schema,
        "entityCount": len(list(ifc)),
        "classCounts": class_counts,
        "storeys": storeys,
        "elements": elements,
        "ifcopenshellVersion": IFCOPENSHELL_VERSION,
    }


@app.post("/cad/structural-dxf")
def cad_structural_dxf(payload: dict[str, Any]):
    if not HAS_EZDXF or generate_consultant_structural_dxf is None:
        raise HTTPException(503, "ezdxf is not installed in this solver environment.")
    try:
        return generate_consultant_structural_dxf(payload)
    except Exception as exc:
        raise HTTPException(500, f"Structural DXF generation failed: {exc}") from exc
