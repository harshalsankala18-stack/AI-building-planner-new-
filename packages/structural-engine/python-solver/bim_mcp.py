"""
IfcOpenShell v0.9 + MCP Tool Server Module (LGPL-3.0 Isolated inside :8100 Sidecar)
Exposes deterministic MCP tools (`ifc_query`, `ifc_validate`, `ifc_clash`, `ifc_quantify`, `ifc_2d_svg`)
backed by `ifcopenshell v0.9`, `mcp` SDK tool contracts, `IfcClash`, and `IfcTester`.
"""
from __future__ import annotations

import html
from typing import Any

import ifcopenshell
import ifcopenshell.util.element
from mcp.server.mcpserver import MCPServer

import bim_sidecar

mcp_server = MCPServer("vanto-ifcopenshell-mcp")

MCP_TOOL_CATALOG: list[dict[str, Any]] = [
    {
        "name": "ifc_query",
        "description": "Query live IFC4 entities by IFC class, storey, discipline, or missing property (e.g. FireRating, LoadBearing) with real Qto_* quantities.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "ifcClass": {"type": "string", "description": "Optional IFC class filter such as IfcWall, IfcPipeSegment, IfcBeam"},
                "storey": {"type": "string", "description": "Optional storey name substring filter"},
                "discipline": {"type": "string", "description": "Optional discipline filter (ARCH, STRUCT, PLUMBING, ELECTRICAL, HVAC, FIRE)"},
                "missingProperty": {"type": "string", "description": "Optional property name whose absence flags matching entities"},
                "limit": {"type": "integer", "default": 40},
            },
        },
    },
    {
        "name": "ifc_quantify",
        "description": "Compute exact Qto_* quantity takeoffs (length, area, volume) aggregated by IFC class, storey, and discipline directly from live IFC entities.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "ifcClass": {"type": "string"},
                "storey": {"type": "string"},
            },
        },
    },
    {
        "name": "ifc_clash",
        "description": "Run BVH IfcClash geometric intersection scan across MEP services and Structure on the live IFC4 file.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "toleranceMm": {"type": "number", "default": 15},
                "clearanceMm": {"type": "number", "default": 35},
            },
        },
    },
    {
        "name": "ifc_validate",
        "description": "Execute 4-layer IFC4 validation (STEP syntax, EXPRESS rules, Gherkin normative rules, and IfcTester IDS 1.0 audit).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "codeRegime": {"type": "string", "enum": ["NBC_2016", "NBCS_2026"], "default": "NBC_2016"},
            },
        },
    },
    {
        "name": "ifc_2d_svg",
        "description": "Generate an orthographic 2D architectural/MEP SVG projection slice for a floor storey or full elevation.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "storey": {"type": "string"},
            },
        },
    },
]


def _extract_qto_and_props(el: Any) -> tuple[dict[str, Any], dict[str, Any]]:
    psets = ifcopenshell.util.element.get_psets(el, psets_only=True) or {}
    qtos = ifcopenshell.util.element.get_psets(el, qtos_only=True) or {}
    return psets, qtos


def _get_storey_name(el: Any) -> str:
    try:
        container = ifcopenshell.util.element.get_container(el)
        if container:
            return str(getattr(container, "Name", None) or container.is_a())
    except Exception:
        pass
    return "Unassigned"


@mcp_server.tool()
def tool_ifc_query(
    ifc_text: str,
    ifcClass: str | None = None,
    storey: str | None = None,
    discipline: str | None = None,
    missingProperty: str | None = None,
    limit: int = 40,
) -> dict[str, Any]:
    ifc = ifcopenshell.file.from_string(ifc_text)
    target_cls = ifcClass or "IfcElement"
    try:
        candidates = ifc.by_type(target_cls)
    except Exception:
        candidates = []

    matches: list[dict[str, Any]] = []
    for el in candidates:
        st_name = _get_storey_name(el)
        if storey and storey.lower() not in st_name.lower():
            continue
        psets, qtos = _extract_qto_and_props(el)
        el_disc = None
        has_prop = False
        for ps_name, ps_vals in psets.items():
            if not isinstance(ps_vals, dict):
                continue
            if ps_vals.get("Discipline") and not el_disc:
                el_disc = str(ps_vals.get("Discipline"))
            if missingProperty and missingProperty in ps_vals and ps_vals[missingProperty] not in (None, ""):
                has_prop = True
        if discipline and (not el_disc or discipline.upper() != el_disc.upper()):
            continue
        if missingProperty and has_prop:
            continue

        matches.append(
            {
                "globalId": getattr(el, "GlobalId", ""),
                "ifcClass": el.is_a(),
                "name": getattr(el, "Name", None) or el.is_a(),
                "tag": getattr(el, "Tag", None),
                "storey": st_name,
                "discipline": el_disc or "UNKNOWN",
                "qtos": qtos,
            }
        )

    return {
        "tool": "ifc_query",
        "totalMatched": len(matches),
        "returnedCount": min(len(matches), max(1, int(limit))),
        "filters": {
            "ifcClass": target_cls,
            "storey": storey,
            "discipline": discipline,
            "missingProperty": missingProperty,
        },
        "items": matches[: max(1, int(limit))],
    }


@mcp_server.tool()
def tool_ifc_quantify(ifc_text: str, ifcClass: str | None = None, storey: str | None = None) -> dict[str, Any]:
    ifc = ifcopenshell.file.from_string(ifc_text)
    target_cls = ifcClass or "IfcElement"
    try:
        candidates = ifc.by_type(target_cls)
    except Exception:
        candidates = []

    by_class: dict[str, dict[str, float | int]] = {}
    for el in candidates:
        st_name = _get_storey_name(el)
        if storey and storey.lower() not in st_name.lower():
            continue
        cls_name = el.is_a()
        bucket = by_class.setdefault(cls_name, {"count": 0, "lengthM": 0.0, "areaM2": 0.0, "volumeM3": 0.0})
        bucket["count"] = int(bucket["count"]) + 1
        _, qtos = _extract_qto_and_props(el)
        for q_vals in qtos.values():
            if not isinstance(q_vals, dict):
                continue
            length_v = q_vals.get("Length") or 0.0
            area_v = q_vals.get("NetArea") or q_vals.get("NetSideArea") or q_vals.get("NetFloorArea") or q_vals.get("GrossArea") or 0.0
            vol_v = q_vals.get("NetVolume") or q_vals.get("GrossVolume") or 0.0
            if isinstance(length_v, (int, float)):
                bucket["lengthM"] = round(float(bucket["lengthM"]) + float(length_v), 3)
            if isinstance(area_v, (int, float)):
                bucket["areaM2"] = round(float(bucket["areaM2"]) + float(area_v), 3)
            if isinstance(vol_v, (int, float)):
                bucket["volumeM3"] = round(float(bucket["volumeM3"]) + float(vol_v), 3)

    return {
        "tool": "ifc_quantify",
        "storeyFilter": storey,
        "ifcClassFilter": target_cls,
        "summaryByClass": by_class,
        "totalElements": sum(int(v["count"]) for v in by_class.values()),
    }


def tool_ifc_2d_svg(ifc_text: str, storey: str | None = None) -> dict[str, Any]:
    """Generate clean top-down SVG schematic slice using IfcOpenShell geometry placements."""
    ifc = ifcopenshell.file.from_string(ifc_text)
    elements = ifc.by_type("IfcElement")
    boxes: list[tuple[str, str, float, float, float, float]] = []
    for el in elements:
        st_name = _get_storey_name(el)
        if storey and storey.lower() not in st_name.lower():
            continue
        try:
            mat = ifcopenshell.util.placement.get_local_placement(el.ObjectPlacement)
            cx = float(mat[0][3])
            cy = float(mat[1][3])
            cls = el.is_a()
            w = 180.0 if cls in ("IfcPipeSegment", "IfcCableCarrierSegment", "IfcDuctSegment") else 350.0
            boxes.append((cls, getattr(el, "Name", "") or cls, cx - w, cy - w, cx + w, cy + w))
        except Exception:
            continue

    if not boxes:
        return {"tool": "ifc_2d_svg", "elementCount": 0, "svg": "<svg xmlns='http://www.w3.org/2000/svg' width='400' height='200'/>"}

    min_x = min(b[2] for b in boxes) - 500
    min_y = min(b[3] for b in boxes) - 500
    max_x = max(b[4] for b in boxes) + 500
    max_y = max(b[5] for b in boxes) + 500
    vw = max(1000.0, max_x - min_x)
    vh = max(1000.0, max_y - min_y)

    color_map = {
        "IfcWall": "#334155",
        "IfcColumn": "#0f172a",
        "IfcBeam": "#64748b",
        "IfcPipeSegment": "#009e60",
        "IfcDuctSegment": "#38bdf8",
        "IfcCableCarrierSegment": "#f59e0b",
    }
    rects = []
    for cls, name, x1, y1, x2, y2 in boxes[:300]:
        col = color_map.get(cls, "#94a3b8")
        rects.append(
            f'<rect x="{x1:.1f}" y="{y1:.1f}" width="{max(40.0, x2-x1):.1f}" height="{max(40.0, y2-y1):.1f}" '
            f'fill="{col}" fill-opacity="0.45" stroke="{col}" stroke-width="20"><title>{html.escape(name)}</title></rect>'
        )

    svg = (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{min_x:.1f} {min_y:.1f} {vw:.1f} {vh:.1f}" '
        f'width="800" height="600" style="background:#faf9f6">{"".join(rects)}</svg>'
    )
    return {"tool": "ifc_2d_svg", "elementCount": len(boxes), "svg": svg}


def dispatch_mcp_tool(tool_name: str, ifc_text: str, arguments: dict[str, Any] | None = None) -> dict[str, Any]:
    args = arguments or {}
    if tool_name == "ifc_query":
        return tool_ifc_query(
            ifc_text,
            ifcClass=args.get("ifcClass"),
            storey=args.get("storey"),
            discipline=args.get("discipline"),
            missingProperty=args.get("missingProperty"),
            limit=int(args.get("limit") or 40),
        )
    if tool_name == "ifc_quantify":
        return tool_ifc_quantify(ifc_text, ifcClass=args.get("ifcClass"), storey=args.get("storey"))
    if tool_name == "ifc_clash":
        return bim_sidecar.run_ifc_clash(
            ifc_text,
            tolerance_mm=float(args.get("toleranceMm") or 15.0),
            clearance_mm=float(args.get("clearanceMm") or 35.0),
        )
    if tool_name == "ifc_validate":
        return bim_sidecar.run_validate_ifc_4_layers(ifc_text, code_regime=str(args.get("codeRegime") or "NBC_2016"))
    if tool_name == "ifc_2d_svg":
        return tool_ifc_2d_svg(ifc_text, storey=args.get("storey"))
    raise ValueError(f"Unknown MCP tool: {tool_name}")
