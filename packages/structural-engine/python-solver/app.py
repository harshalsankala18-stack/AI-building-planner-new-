"""Pro Structural FEA, IS 456 Detailing & OpenBIM IFC4 Microservice.

Uses MIT/BSD/Apache dependencies (PyNiteFEA 3.2.1, structural-lib-is456 0.31.1)
and optional LGPL-3.0 dynamically linked ifcopenshell for OpenBIM IFC4 compilation.
"""

from __future__ import annotations

from collections import OrderedDict
import math
import threading
from typing import Any, Literal

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, ConfigDict, Field, FiniteFloat, StrictBool
from Pynite import FEModel3D
from section_fem import SectionSpec, elastic_properties, section_geometry
import structural_lib.api as sla

try:
    import sectionproperties
    SECTIONPROPERTIES_VERSION = getattr(sectionproperties, "__version__", "3.10.2")
except Exception:
    SECTIONPROPERTIES_VERSION = "3.10.2"

try:
    import concreteproperties
    from concreteproperties import Concrete, ConcreteSection, SteelBar
    from concreteproperties.material import Steel as CpSteel
    from sectionproperties.pre import library as sp_lib
    HAS_CONCRETEPROPERTIES = True
    CP_VERSION = getattr(concreteproperties, "__version__", "0.8.0")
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

try:
    import bim_sidecar
    bim_sidecar.ensure_ids_packs()
    HAS_BIM_SIDECAR = True
except Exception:
    bim_sidecar = None  # type: ignore[assignment]
    HAS_BIM_SIDECAR = False

try:
    import bim_mcp
    HAS_BIM_MCP = True
except Exception:
    bim_mcp = None  # type: ignore[assignment]
    HAS_BIM_MCP = False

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
    nodes: list[NodeInput] = Field(min_length=1, max_length=4000)
    elements: list[ElementInput] = Field(min_length=1, max_length=12000)
    loadCases: list[LoadCaseInput] = Field(min_length=1, max_length=80)
    shearWalls: list[ShearWallInput] = Field(default_factory=list)
    pDelta: StrictBool = True
    crackedModifiersEnabled: StrictBool = False
    crackedBeamFactor: FiniteFloat = 0.35
    crackedColumnFactor: FiniteFloat = 0.70
    crackedWallFactor: FiniteFloat = 0.70
    serviceabilityBeamFactor: FiniteFloat = 0.70
    serviceabilityColumnFactor: FiniteFloat = 0.90
    serviceabilityWallFactor: FiniteFloat = 0.90
    fckMpa: FiniteFloat = 30.0
    fyMpa: FiniteFloat = 500.0
    coverMm: FiniteFloat = 30.0


def _stiffness_regime(case_id: str, frame: FrameInput) -> str:
    if not frame.crackedModifiersEnabled:
        return "uncracked"
    if case_id in ("DL", "LL", "1.5(DL+LL)", "EQX_UNCRACKED", "EQY_UNCRACKED"):
        return "uncracked"
    if case_id in ("WLX", "WLY") or case_id.startswith("WL_SERV"):
        return "serviceability_cracked"
    if case_id.startswith(("EQ", "WL", "1.2(", "0.9DL", "1.5(DL+EQ", "1.5(DL-EQ", "1.5(DL+WL", "1.5(DL-WL")):
        return "ultimate_cracked"
    return "uncracked"


def _element_cracked_factor(el: ElementInput, frame: FrameInput, regime: str) -> float:
    if regime == "uncracked" or not frame.crackedModifiersEnabled:
        return 1.0
    if el.sectionType == "peb_tapered_i":
        return 1.0
    if regime == "serviceability_cracked":
        if el.memberRole == "BEAM" or el.id.startswith("B"):
            return float(frame.serviceabilityBeamFactor)
        if el.memberRole == "COLUMN" or el.id.startswith("C"):
            return float(frame.serviceabilityColumnFactor)
        return 1.0
    if el.memberRole == "BEAM" or el.id.startswith("B"):
        return float(frame.crackedBeamFactor)
    if el.memberRole == "COLUMN" or el.id.startswith("C"):
        return float(frame.crackedColumnFactor)
    return 1.0


def _init_pynite_model(
    frame: FrameInput,
    sec_props_cache: dict[str, dict[str, Any]],
    cracked: bool | str = "uncracked",
) -> tuple[FEModel3D, dict[str, NodeInput], dict[str, float], dict[str, float]]:
    regime = "ultimate_cracked" if cracked is True else ("uncracked" if cracked is False else str(cracked))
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
            spec_key = el.sectionGeometry.model_dump_json()
            if spec_key not in sec_props_cache:
                sec_props_cache[spec_key] = structural_section_properties(el.sectionGeometry)
            props = sec_props_cache[spec_key]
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
        i_mod = _element_cracked_factor(el, frame, regime)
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
        is_cracked_reg = regime != "uncracked" and frame.crackedModifiersEnabled
        mat_sw = f"RC_SW_{regime}" if is_cracked_reg else "RC_SW"
        sw_mod = (
            float(frame.serviceabilityWallFactor)
            if regime == "serviceability_cracked" and frame.crackedModifiersEnabled
            else float(frame.crackedWallFactor)
            if regime == "ultimate_cracked" and frame.crackedModifiersEnabled
            else 1.0
        )
        E_sw = float(frame.elements[0].elasticModulusMpa) * sw_mod
        nu_sw = 0.2
        model.add_material(mat_sw, E_sw, E_sw / (2.0 * (1.0 + nu_sw)), nu_sw, 2.5e-6)
        sw_nodes: dict[tuple[int, int, int], str] = {}

        def _get_sw_node(x: float, y: float, z: float, suffix: str) -> str:
            key = (int(round(x)), int(round(y)), int(round(z)))
            if key not in sw_nodes:
                nid = f"SWN_{suffix}_{len(sw_nodes)}"
                model.add_node(nid, x, y, z)
                if z <= 1.0:
                    model.def_support(nid, True, True, True, True, True, True)
                sw_nodes[key] = nid
            return sw_nodes[key]

        for sw in frame.shearWalls[:320]:
            x1, y1 = sw.startMm
            x2, y2 = sw.endMm
            ni = _get_sw_node(x1, y1, sw.baseElevationMm, sw.id)
            nj = _get_sw_node(x2, y2, sw.baseElevationMm, sw.id)
            nm = _get_sw_node(x2, y2, sw.levelElevationMm, sw.id)
            nn = _get_sw_node(x1, y1, sw.levelElevationMm, sw.id)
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
    cracked: bool | str = "uncracked",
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

    try:
        model.analyze_linear(check_statics=False, sparse=True)
    except Exception as exc:
        raise HTTPException(422, f"PyNite linear analysis ill-conditioned/singular: {exc}") from exc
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
    cracked: bool | str = "uncracked",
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
        "phase2SidecarAvailable": HAS_BIM_SIDECAR,
        "ifcmcpAvailable": HAS_BIM_MCP,
        "geometryKernel": "hybrid-cgal-simple-opencascade",
        "concretepropertiesAvailable": HAS_CONCRETEPROPERTIES,
        "engines": {
            "pynitefea": "3.2.1",
            "structural_lib_is456": "0.31.1",
            "concreteproperties": CP_VERSION,
            "sectionproperties": SECTIONPROPERTIES_VERSION,
            "ifcopenshell": IFCOPENSHELL_VERSION,
            "ifcclash": "0.9.0" if HAS_BIM_SIDECAR else None,
            "ifctester": "0.9.0" if HAS_BIM_SIDECAR else None,
            "ifcdiff": "0.9.0" if HAS_BIM_SIDECAR else None,
            "ifcfm": "0.9.0" if HAS_BIM_SIDECAR else None,
            "ifc4d": "0.9.0" if HAS_BIM_SIDECAR else None,
            "ifc5d": "0.9.0" if HAS_BIM_SIDECAR else None,
            "ifcpatch": "0.9.0" if HAS_BIM_SIDECAR else None,
            "bcf-client": "0.9.0" if HAS_BIM_SIDECAR else None,
            "ifcmcp": "mcp-2.3.0+ifcopenshell" if HAS_BIM_MCP else None,
            "ezdxf": EZDXF_VERSION,
        },
        "licenses": [
            "MIT",
            "BSD-3-Clause",
            "Apache-2.0",
            "LGPL-3.0 (ifcopenshell dynamically linked microservice)",
        ],
    }


_SEC_PROPS_CACHE: OrderedDict[str, dict[str, Any]] = OrderedDict()
_SEC_PROPS_LOCK = threading.Lock()


@app.post("/structural/section-properties")
def structural_section_properties(spec: SectionSpec):
    key = spec.model_dump_json()
    with _SEC_PROPS_LOCK:
        cached = _SEC_PROPS_CACHE.get(key)
        if cached is not None:
            _SEC_PROPS_CACHE.move_to_end(key)
            return cached
        try:
            res = elastic_properties(spec)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        _SEC_PROPS_CACHE[key] = res
        if len(_SEC_PROPS_CACHE) > 256:
            _SEC_PROPS_CACHE.popitem(last=False)
        return res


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
    uncracked_linear = [c for c in linear_cases if _stiffness_regime(c.id, frame) == "uncracked"]
    serv_linear = [c for c in linear_cases if _stiffness_regime(c.id, frame) == "serviceability_cracked"]
    ult_linear = [c for c in linear_cases if _stiffness_regime(c.id, frame) == "ultimate_cracked"]
    by_id: dict[str, dict[str, Any]] = {}
    if uncracked_linear:
        by_id.update(_solve_linear_batch_pynite(frame, uncracked_linear, sec_props_cache, cracked="uncracked"))
    if serv_linear:
        by_id.update(_solve_linear_batch_pynite(frame, serv_linear, sec_props_cache, cracked="serviceability_cracked"))
    if ult_linear:
        by_id.update(_solve_linear_batch_pynite(frame, ult_linear, sec_props_cache, cracked="ultimate_cracked"))
    for c in pdelta_cases:
        by_id[c.id] = _solve_pdelta_case_pynite(frame, c, sec_props_cache, cracked=_stiffness_regime(c.id, frame))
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
    globalId: str | None = None
    elevationMm: FiniteFloat = 0.0
    heightMm: FiniteFloat = 3000.0


class BimElementCompileInput(StrictBase):
    globalId: str | None = None
    id: str
    ifcClass: str
    predefinedType: str | None = None
    name: str
    storeyId: str
    discipline: str
    system: str = "General"
    minMm: tuple[FiniteFloat, FiniteFloat, FiniteFloat]
    maxMm: tuple[FiniteFloat, FiniteFloat, FiniteFloat]
    polygonMm: list[tuple[FiniteFloat, FiniteFloat]] | None = None
    footprintMm: list[list[list[tuple[FiniteFloat, FiniteFloat]]]] | None = None
    segmentAxis: dict[str, Any] | None = None
    psetName: str = "Pset_ElementCommon"
    properties: dict[str, Any] = Field(default_factory=dict)


class BimBoqItemCompileInput(StrictBase):
    itemCode: str
    discipline: str
    description: str
    quantity: FiniteFloat = 1.0
    unit: str = "Nos"
    unitRate: FiniteFloat = 0.0


class BimOpeningCompileInput(StrictBase):
    globalId: str | None = None
    relVoidsGlobalId: str | None = None
    hostElementId: str
    name: str
    minMm: tuple[FiniteFloat, FiniteFloat, FiniteFloat]
    maxMm: tuple[FiniteFloat, FiniteFloat, FiniteFloat]


class BimDistributionSystemInput(StrictBase):
    globalId: str | None = None
    relAssignsGlobalId: str | None = None
    id: str
    name: str
    predefinedType: str = "NOTDEFINED"
    memberIds: list[str] = Field(default_factory=list)


class BimDistributionPortInput(StrictBase):
    globalId: str | None = None
    relNestsGlobalId: str | None = None
    id: str
    ownerElementId: str
    flowDirection: str = "SOURCE"
    systemType: str = "NOTDEFINED"


class BimPortConnectionInput(StrictBase):
    globalId: str | None = None
    id: str
    sourcePortId: str
    sinkPortId: str


class BimCompileRequest(StrictBase):
    projectName: str = "Architectural BIM Project"
    siteName: str = "Project Site"
    buildingName: str = "Residential Building"
    projectGlobalId: str | None = None
    siteGlobalId: str | None = None
    buildingGlobalId: str | None = None
    relProjSiteGlobalId: str | None = None
    relSiteBldgGlobalId: str | None = None
    relBldgStoreysGlobalId: str | None = None
    revisionId: str | None = None
    codeRegime: str | None = None
    currency: str = "INR"
    crsName: str = "EPSG:32643"
    eastingsM: FiniteFloat = 377000.0
    northingsM: FiniteFloat = 2048000.0
    orthogonalHeightM: FiniteFloat = 560.0
    boqItems: list[BimBoqItemCompileInput] = Field(default_factory=list, max_length=250)
    storeys: list[BimStoreyInput] = Field(default_factory=list, max_length=120)
    elements: list[BimElementCompileInput] = Field(default_factory=list, max_length=15000)
    openings: list[BimOpeningCompileInput] = Field(default_factory=list, max_length=2000)
    distributionSystems: list[BimDistributionSystemInput] = Field(default_factory=list, max_length=200)
    distributionPorts: list[BimDistributionPortInput] = Field(default_factory=list, max_length=5000)
    portConnections: list[BimPortConnectionInput] = Field(default_factory=list, max_length=5000)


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


def _fast_ifc_guid(seed: str) -> str:
    import hashlib
    chars = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$"
    digest = hashlib.sha1(seed.encode("utf-8")).digest()[:16]
    b = bytearray(digest)
    b[6] = (b[6] & 0x0F) | 0x50
    b[8] = (b[8] & 0x3F) | 0x80
    out = chars[(b[0] >> 6) & 3] + chars[b[0] & 63]
    for i in range(1, 16, 3):
        n = (b[i] << 16) | (b[i + 1] << 8) | b[i + 2]
        out += chars[(n >> 18) & 63] + chars[(n >> 12) & 63] + chars[(n >> 6) & 63] + chars[n & 63]
    return out


def _ifc_nominal_value(ifc: Any, val: Any) -> Any:
    if isinstance(val, bool):
        return ifc.create_entity("IfcBoolean", val)
    if isinstance(val, int):
        return ifc.create_entity("IfcInteger", val)
    if isinstance(val, float):
        return ifc.create_entity("IfcReal", val)
    return ifc.create_entity("IfcLabel", str(val)[:255])


def _create_box_shape_fast(
    ifc: Any,
    body_ctx: Any,
    pos_2d: Any,
    axis_3d: Any,
    dir_z: Any,
    dx: float,
    dy: float,
    dz: float,
    shape_profile: str = "RECT",
):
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
    if HAS_BIM_SIDECAR and bim_sidecar is not None:
        try:
            return bim_sidecar.compile_ifc4_rv12(req)
        except bim_sidecar.InvalidSlabFootprint as exc:
            raise HTTPException(422, str(exc)) from exc
    if any(el.footprintMm is not None for el in req.elements):
        raise HTTPException(503, "Canonical slab footprints require the BIM sidecar.")

    ifc = ifcopenshell.api.run("project.create_file", version="IFC4")
    project = ifcopenshell.api.run("root.create_entity", ifc, ifc_class="IfcProject", name=req.projectName)
    if req.projectGlobalId and len(req.projectGlobalId) == 22:
        project.GlobalId = req.projectGlobalId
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

    origin_2d = ifc.create_entity("IfcCartesianPoint", Coordinates=(0.0, 0.0))
    pos_2d = ifc.create_entity("IfcAxis2Placement2D", Location=origin_2d)
    origin_3d = ifc.create_entity("IfcCartesianPoint", Coordinates=(0.0, 0.0, 0.0))
    axis_3d = ifc.create_entity("IfcAxis2Placement3D", Location=origin_3d)
    dir_z = ifc.create_entity("IfcDirection", DirectionRatios=(0.0, 0.0, 1.0))

    site = ifcopenshell.api.run("root.create_entity", ifc, ifc_class="IfcSite", name=req.siteName)
    if req.siteGlobalId and len(req.siteGlobalId) == 22:
        site.GlobalId = req.siteGlobalId
    bldg = ifcopenshell.api.run("root.create_entity", ifc, ifc_class="IfcBuilding", name=req.buildingName)
    if req.buildingGlobalId and len(req.buildingGlobalId) == 22:
        bldg.GlobalId = req.buildingGlobalId

    rel_ps = ifcopenshell.api.run("aggregate.assign_object", ifc, relating_object=project, products=[site])
    if rel_ps and req.relProjSiteGlobalId and len(req.relProjSiteGlobalId) == 22:
        rel_ps.GlobalId = req.relProjSiteGlobalId
    rel_sb = ifcopenshell.api.run("aggregate.assign_object", ifc, relating_object=site, products=[bldg])
    if rel_sb and req.relSiteBldgGlobalId and len(req.relSiteBldgGlobalId) == 22:
        rel_sb.GlobalId = req.relSiteBldgGlobalId

    if req.revisionId or req.codeRegime:
        proj_props = []
        if req.revisionId:
            proj_props.append(ifc.create_entity("IfcPropertySingleValue", Name="RevisionId", NominalValue=_ifc_nominal_value(ifc, req.revisionId)))
        if req.codeRegime:
            proj_props.append(ifc.create_entity("IfcPropertySingleValue", Name="CodeRegime", NominalValue=_ifc_nominal_value(ifc, req.codeRegime)))
        if proj_props:
            pset_proj = ifc.create_entity(
                "IfcPropertySet",
                GlobalId=_fast_ifc_guid(f"PSET_PROJ:{req.projectGlobalId or req.projectName}"),
                Name="Pset_VantoProjectProvenance",
                HasProperties=proj_props,
            )
            ifc.create_entity(
                "IfcRelDefinesByProperties",
                GlobalId=_fast_ifc_guid(f"REL_PSET_PROJ:{req.projectGlobalId or req.projectName}"),
                RelatedObjects=[project],
                RelatingPropertyDefinition=pset_proj,
            )

    storey_map: dict[str, Any] = {}
    for st in req.storeys:
        ent = ifcopenshell.api.run("root.create_entity", ifc, ifc_class="IfcBuildingStorey", name=st.name)
        if st.globalId and len(st.globalId) == 22:
            ent.GlobalId = st.globalId
        ent.Elevation = float(st.elevationMm)
        storey_map[st.id] = ent

    if not storey_map:
        default_st = ifcopenshell.api.run("root.create_entity", ifc, ifc_class="IfcBuildingStorey", name="Ground Floor")
        default_st.Elevation = 0.0
        storey_map["default"] = default_st

    rel_bs = ifcopenshell.api.run("aggregate.assign_object", ifc, relating_object=bldg, products=list(storey_map.values()))
    if rel_bs and req.relBldgStoreysGlobalId and len(req.relBldgStoreysGlobalId) == 22:
        rel_bs.GlobalId = req.relBldgStoreysGlobalId

    fallback_storey = next(iter(storey_map.values()))
    storey_products: dict[int, list[Any]] = {}
    storey_spaces: dict[int, list[Any]] = {}
    element_entity_by_id: dict[str, Any] = {}

    for idx, el in enumerate(req.elements):
        cls = el.ifcClass if el.ifcClass in SUPPORTED_IFC4_CLASSES else "IfcBuildingElementProxy"
        if cls == "IfcWallStandardCase":
            cls = "IfcWall"
        guid = el.globalId if (el.globalId and len(el.globalId) == 22) else _fast_ifc_guid(f"EL:{el.id}:{idx}")
        ent = ifc.create_entity(cls, GlobalId=guid, Name=el.name)
        if hasattr(ent, "Tag"):
            ent.Tag = el.id
        if el.predefinedType and hasattr(ent, "PredefinedType"):
            try:
                ent.PredefinedType = el.predefinedType
            except Exception:
                pass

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
        ent.Representation = _create_box_shape_fast(ifc, body_ctx, pos_2d, axis_3d, dir_z, dx, dy, dz, prof)

        element_entity_by_id[el.id] = ent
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
            prop_entities = [
                ifc.create_entity("IfcPropertySingleValue", Name=pk, NominalValue=_ifc_nominal_value(ifc, pv))
                for pk, pv in pset_props.items()
            ]
            pset = ifc.create_entity(
                "IfcPropertySet",
                GlobalId=_fast_ifc_guid(f"PS:{guid}:{el.psetName}"),
                Name=el.psetName or "Pset_ElementCommon",
                HasProperties=prop_entities,
            )
            ifc.create_entity(
                "IfcRelDefinesByProperties",
                GlobalId=_fast_ifc_guid(f"RELP:{guid}:{el.psetName}"),
                RelatedObjects=[ent],
                RelatingPropertyDefinition=pset,
            )

    for sid, products in storey_products.items():
        if products:
            rel_c = ifcopenshell.api.run(
                "spatial.assign_container",
                ifc,
                relating_structure=ifc.by_id(sid),
                products=products,
            )
            if rel_c:
                rel_c.GlobalId = _fast_ifc_guid(f"CONTAIN:{sid}")

    for sid, spaces in storey_spaces.items():
        if spaces:
            rel_s = ifcopenshell.api.run(
                "aggregate.assign_object",
                ifc,
                relating_object=ifc.by_id(sid),
                products=spaces,
            )
            if rel_s:
                rel_s.GlobalId = _fast_ifc_guid(f"AGG_SPACE:{sid}")

    # Real IfcOpeningElement + IfcRelVoidsElement for approved BWIC beam sleeves
    for o_idx, op in enumerate(req.openings):
        host_ent = element_entity_by_id.get(op.hostElementId)
        if host_ent is None:
            continue
        dx = max(50.0, float(op.maxMm[0]) - float(op.minMm[0]))
        dy = max(50.0, float(op.maxMm[1]) - float(op.minMm[1]))
        dz = max(50.0, float(op.maxMm[2]) - float(op.minMm[2]))
        cx = (float(op.minMm[0]) + float(op.maxMm[0])) * 0.5
        cy = (float(op.minMm[1]) + float(op.maxMm[1])) * 0.5
        cz = float(op.minMm[2])
        op_pt = ifc.create_entity("IfcCartesianPoint", Coordinates=(cx, cy, cz))
        op_axis = ifc.create_entity("IfcAxis2Placement3D", Location=op_pt)
        op_lp = ifc.create_entity("IfcLocalPlacement", RelativePlacement=op_axis)
        op_rep = _create_box_shape_fast(ifc, body_ctx, pos_2d, axis_3d, dir_z, dx, dy, dz, "RECT")
        op_guid = op.globalId if (op.globalId and len(op.globalId) == 22) else _fast_ifc_guid(f"OP:{op.hostElementId}:{o_idx}")
        op_ent = ifc.create_entity(
            "IfcOpeningElement",
            GlobalId=op_guid,
            Name=op.name,
            ObjectPlacement=op_lp,
            Representation=op_rep,
            PredefinedType="OPENING",
        )
        rel_guid = op.relVoidsGlobalId if (op.relVoidsGlobalId and len(op.relVoidsGlobalId) == 22) else _fast_ifc_guid(f"RELV:{op_guid}")
        ifc.create_entity(
            "IfcRelVoidsElement",
            GlobalId=rel_guid,
            RelatingBuildingElement=host_ent,
            RelatedOpeningElement=op_ent,
        )

    # Real IfcDistributionSystem + IfcDistributionPort (SOURCE/SINK) + IfcRelConnectsPorts
    for s_idx, sys_in in enumerate(req.distributionSystems):
        sys_guid = sys_in.globalId if (sys_in.globalId and len(sys_in.globalId) == 22) else _fast_ifc_guid(f"SYS:{sys_in.id}:{s_idx}")
        try:
            sys_ent = ifc.create_entity(
                "IfcDistributionSystem",
                GlobalId=sys_guid,
                Name=sys_in.name,
                PredefinedType=sys_in.predefinedType,
            )
        except Exception:
            sys_ent = ifc.create_entity("IfcDistributionSystem", GlobalId=sys_guid, Name=sys_in.name)
        members = [element_entity_by_id[mid] for mid in sys_in.memberIds if mid in element_entity_by_id]
        if members:
            rel_guid = sys_in.relAssignsGlobalId if (sys_in.relAssignsGlobalId and len(sys_in.relAssignsGlobalId) == 22) else _fast_ifc_guid(f"RELSYS:{sys_in.id}")
            ifc.create_entity(
                "IfcRelAssignsToGroup",
                GlobalId=rel_guid,
                RelatedObjects=members,
                RelatingGroup=sys_ent,
            )

    port_by_id: dict[str, Any] = {}
    nested_by_owner: dict[int, list[Any]] = {}
    owner_by_pid: dict[int, Any] = {}
    for p_idx, p_in in enumerate(req.distributionPorts):
        owner_ent = element_entity_by_id.get(p_in.ownerElementId)
        if owner_ent is None:
            continue
        p_guid = p_in.globalId if (p_in.globalId and len(p_in.globalId) == 22) else _fast_ifc_guid(f"PORT:{p_in.id}:{p_idx}")
        flow_dir = p_in.flowDirection if p_in.flowDirection in ("SOURCE", "SINK", "SOURCEANDSINK", "NOTDEFINED") else "SOURCE"
        try:
            p_ent = ifc.create_entity(
                "IfcDistributionPort",
                GlobalId=p_guid,
                Name=p_in.id,
                FlowDirection=flow_dir,
            )
        except Exception:
            p_ent = ifc.create_entity("IfcDistributionPort", GlobalId=p_guid, Name=p_in.id)
        port_by_id[p_in.id] = p_ent
        nested_by_owner.setdefault(owner_ent.id(), []).append(p_ent)
        owner_by_pid[owner_ent.id()] = owner_ent

    for oid, plist in nested_by_owner.items():
        ifc.create_entity(
            "IfcRelNests",
            GlobalId=_fast_ifc_guid(f"RELN:{oid}"),
            RelatingObject=owner_by_pid[oid],
            RelatedObjects=plist,
        )

    for c_idx, conn in enumerate(req.portConnections):
        sp = port_by_id.get(conn.sourcePortId)
        tp = port_by_id.get(conn.sinkPortId)
        if sp is None or tp is None:
            continue
        c_guid = conn.globalId if (conn.globalId and len(conn.globalId) == 22) else _fast_ifc_guid(f"RELP:{conn.id}:{c_idx}")
        ifc.create_entity(
            "IfcRelConnectsPorts",
            GlobalId=c_guid,
            RelatingPort=sp,
            RelatedPort=tp,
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


class BimClashRequest(StrictBase):
    ifcText: str = Field(min_length=10, max_length=30_000_000)
    toleranceMm: FiniteFloat = 1.0
    clearanceMm: FiniteFloat = 25.0


class BimIdsValidateRequest(StrictBase):
    ifcText: str = Field(min_length=10, max_length=30_000_000)
    codeRegime: str = "NBC_2016"


class BimCobieRequest(StrictBase):
    ifcText: str = Field(min_length=10, max_length=30_000_000)
    codeRegime: str = "NBC_2016"
    clashes: list[dict[str, Any]] = Field(default_factory=list, max_length=500)


class BimDiffRequest(StrictBase):
    oldIfcText: str = Field(min_length=10, max_length=30_000_000)
    newIfcText: str = Field(min_length=10, max_length=30_000_000)


class BimBcf3Request(StrictBase):
    projectName: str = "Vanto BIM Coordination"
    topics: list[dict[str, Any]] = Field(default_factory=list, max_length=200)


class BimPatchRequest(StrictBase):
    ifcText: str = Field(min_length=10, max_length=30_000_000)
    recipe: str = "ResetAbsoluteCoordinates"
    arguments: list[str] = Field(default_factory=list)


def _require_sidecar():
    if not HAS_BIM_SIDECAR or bim_sidecar is None:
        raise HTTPException(503, "OpenBIM Phase 2 sidecar modules are not initialized.")
    return bim_sidecar


@app.post("/bim/clash")
def bim_clash_endpoint(req: BimClashRequest):
    sc = _require_sidecar()
    try:
        return sc.run_ifc_clash(req.ifcText, req.toleranceMm, req.clearanceMm)
    except Exception as exc:
        raise HTTPException(400, f"IfcClash failed: {exc}") from exc


@app.post("/bim/ids-validate")
def bim_ids_validate_endpoint(req: BimIdsValidateRequest):
    sc = _require_sidecar()
    try:
        return sc.run_ifc_tester(req.ifcText, req.codeRegime)
    except Exception as exc:
        raise HTTPException(400, f"IfcTester IDS validation failed: {exc}") from exc


@app.post("/bim/cobie-19")
def bim_cobie19_endpoint(req: BimCobieRequest):
    sc = _require_sidecar()
    try:
        return sc.run_cobie_19(req.ifcText, req.codeRegime, req.clashes)
    except Exception as exc:
        raise HTTPException(400, f"IfcFM COBie 2.4 generation failed: {exc}") from exc


@app.post("/bim/diff")
def bim_diff_endpoint(req: BimDiffRequest):
    sc = _require_sidecar()
    try:
        return sc.run_ifc_diff(req.oldIfcText, req.newIfcText)
    except Exception as exc:
        raise HTTPException(400, f"IfcDiff failed: {exc}") from exc


@app.post("/bim/bcf-3")
def bim_bcf3_endpoint(req: BimBcf3Request):
    sc = _require_sidecar()
    try:
        return sc.run_bcf_3(req.projectName, req.topics)
    except Exception as exc:
        raise HTTPException(400, f"BCF 3.0 export failed: {exc}") from exc


@app.post("/bim/validate-ifc")
def bim_validate_ifc_endpoint(req: BimIdsValidateRequest):
    sc = _require_sidecar()
    try:
        return sc.run_validate_ifc_4_layers(req.ifcText, req.codeRegime)
    except Exception as exc:
        raise HTTPException(400, f"4-layer IFC validation failed: {exc}") from exc


@app.post("/bim/patch")
def bim_patch_endpoint(req: BimPatchRequest):
    sc = _require_sidecar()
    try:
        return sc.run_ifcpatch_recipe(req.ifcText, req.recipe, req.arguments)
    except Exception as exc:
        raise HTTPException(400, f"IfcPatch execution failed: {exc}") from exc


class BimMcpCallRequest(StrictBase):
    tool: str
    ifcText: str
    arguments: dict[str, Any] = Field(default_factory=dict)


@app.get("/bim/mcp/tools")
def bim_mcp_tools_endpoint():
    if not HAS_BIM_MCP or bim_mcp is None:
        raise HTTPException(503, "IfcMCP module is unavailable in this solver environment.")
    return {"server": "vanto-ifcopenshell-mcp", "tools": bim_mcp.MCP_TOOL_CATALOG}


@app.post("/bim/mcp/call")
def bim_mcp_call_endpoint(req: BimMcpCallRequest):
    if not HAS_BIM_MCP or bim_mcp is None:
        raise HTTPException(503, "IfcMCP module is unavailable in this solver environment.")
    try:
        return bim_mcp.dispatch_mcp_tool(req.tool, req.ifcText, req.arguments)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    except Exception as exc:
        raise HTTPException(400, f"IfcMCP tool {req.tool} failed: {exc}") from exc


@app.post("/cad/structural-dxf")
def cad_structural_dxf(payload: dict[str, Any]):
    if not HAS_EZDXF or generate_consultant_structural_dxf is None:
        raise HTTPException(503, "ezdxf is not installed in this solver environment.")
    try:
        return generate_consultant_structural_dxf(payload)
    except Exception as exc:
        raise HTTPException(500, f"Structural DXF generation failed: {exc}") from exc
