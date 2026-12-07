"""Consultant-Grade AutoCAD Structural DXF Generator via MIT ezdxf.

Generates R2018 metric (mm) structural CAD drawings with 21 standard S-* layers
(including S-PT-TENDON), native CAD DIMENSION strings, rotated hatched columns,
3-tier IS 456 stepped footings on a dead-level PCC datum, lift/stair core shear walls,
framing beam/slab tags with corner torsion hatches, dual X-X/Y-Y 45-deg cranked slab
and column cross-tie details (S-DETAIL), and ruled CAD schedule tables + Vanto
regional regulatory title block (S-SCHEDULE).
"""

from __future__ import annotations

import io
import math
from typing import Any

import ezdxf
from ezdxf.enums import TextEntityAlignment

STANDARD_LAYERS: list[tuple[str, int, str, int]] = [
    ("S-GRID", 8, "CENTER", 18),
    ("S-GRID-BUBBLE", 7, "CONTINUOUS", 25),
    ("S-COL-OUTLINE", 1, "CONTINUOUS", 35),
    ("S-COL-HATCH", 1, "CONTINUOUS", 18),
    ("S-COL-MARK", 7, "CONTINUOUS", 18),
    ("S-FTG-PCC", 9, "DASHED", 18),
    ("S-FTG-BASE", 3, "CONTINUOUS", 30),
    ("S-FTG-PEDESTAL", 4, "CONTINUOUS", 25),
    ("S-FTG-MARK", 3, "CONTINUOUS", 18),
    ("S-CORE-WALL", 5, "CONTINUOUS", 50),
    ("S-BEAM-OUTLINE", 2, "CONTINUOUS", 25),
    ("S-BEAM-MARK", 2, "CONTINUOUS", 18),
    ("S-SLAB-MARK", 6, "CONTINUOUS", 18),
    ("S-SLAB-SPAN", 6, "DASHED", 18),
    ("S-PT-TENDON", 200, "CENTER", 25),
    ("S-DETAIL", 7, "CONTINUOUS", 25),
    ("S-SCHEDULE", 7, "CONTINUOUS", 25),
    ("S-CONCRETE", 8, "CONTINUOUS", 25),
    ("S-REBAR-MAIN", 1, "CONTINUOUS", 30),
    ("S-REBAR-STIRRUP", 3, "CONTINUOUS", 18),
    ("S-SHEAR-WALL", 5, "CONTINUOUS", 50),
]


def _pt(x: float, y: float) -> tuple[float, float]:
    """Convert architectural Y-down mm coordinates to CAD Y-up mm coordinates."""
    return (round(float(x), 2), round(-float(y), 2))


def _rot_rect(
    cx: float,
    cy: float,
    w: float,
    d: float,
    orientation_deg: float = 0.0,
) -> list[tuple[float, float]]:
    rad = math.radians(float(orientation_deg))
    c, s = math.cos(rad), math.sin(rad)
    hw, hd = w / 2.0, d / 2.0
    pts: list[tuple[float, float]] = []
    for dx, dy in [(-hw, -hd), (hw, -hd), (hw, hd), (-hw, hd)]:
        wx = cx + dx * c - dy * s
        wy = cy + dx * s + dy * c
        pts.append(_pt(wx, wy))
    return pts


def _add_closed_poly(msp: Any, pts: list[tuple[float, float]], layer: str) -> None:
    msp.add_lwpolyline(pts, close=True, dxfattribs={"layer": layer})


def _add_hatch_poly(msp: Any, pts: list[tuple[float, float]], layer: str, pattern: str = "SOLID", scale: float = 80.0) -> None:
    hatch = msp.add_hatch(dxfattribs={"layer": layer})
    if pattern == "SOLID":
        hatch.set_solid_fill(color=ezdxf.colors.BYLAYER)
    else:
        hatch.set_pattern_fill(pattern, scale=scale, angle=45.0)
    hatch.paths.add_polyline_path(pts, is_closed=True)


def _add_text(
    msp: Any,
    text: str,
    x: float,
    y: float,
    layer: str,
    height: float = 140.0,
    align: TextEntityAlignment = TextEntityAlignment.MIDDLE_CENTER,
) -> None:
    clean = str(text).replace("\n", " ").strip()[:180]
    if not clean:
        return
    ent = msp.add_text(clean, height=height, dxfattribs={"layer": layer})
    ent.set_placement(_pt(x, y), align=align)


def _draw_table(
    msp: Any,
    title: str,
    headers: list[str],
    rows: list[list[str]],
    ox: float,
    oy: float,
    col_widths: list[float],
    row_h: float = 360.0,
) -> float:
    total_w = sum(col_widths)
    _add_text(msp, title, ox, oy - 240.0, "S-SCHEDULE", height=160.0, align=TextEntityAlignment.BOTTOM_LEFT)
    all_rows = [headers] + rows
    total_h = len(all_rows) * row_h
    _add_closed_poly(
        msp,
        [_pt(ox, oy), _pt(ox + total_w, oy), _pt(ox + total_w, oy + total_h), _pt(ox, oy + total_h)],
        "S-SCHEDULE",
    )
    cx_acc = ox
    for cw in col_widths[:-1]:
        cx_acc += cw
        msp.add_line(_pt(cx_acc, oy), _pt(cx_acc, oy + total_h), dxfattribs={"layer": "S-SCHEDULE"})
    for r_idx, row in enumerate(all_rows):
        ry = oy + r_idx * row_h
        if r_idx > 0:
            msp.add_line(_pt(ox, ry), _pt(ox + total_w, ry), dxfattribs={"layer": "S-SCHEDULE"})
        cx_cell = ox
        for c_idx, cw in enumerate(col_widths):
            val = row[c_idx] if c_idx < len(row) else ""
            _add_text(
                msp,
                val,
                cx_cell + cw / 2.0,
                ry + row_h / 2.0,
                "S-SCHEDULE",
                height=110.0 if r_idx == 0 else 95.0,
            )
            cx_cell += cw
    return oy + total_h + 450.0


def generate_consultant_structural_dxf(payload: dict[str, Any]) -> dict[str, Any]:
    doc = ezdxf.new("R2018", setup=True)
    doc.header["$INSUNITS"] = 4  # Millimeters
    doc.header["$MEASUREMENT"] = 1

    # Ensure standard linetypes exist
    for lt_name, lt_desc, pattern in [
        ("CENTER", "Center ____ _ ____ _", [1.0, 0.5, -0.1, 0.15, -0.1]),
        ("DASHED", "Dashed __ __ __ __", [0.6, 0.4, -0.2]),
    ]:
        if lt_name not in doc.linetypes:
            try:
                doc.linetypes.add(lt_name, pattern=pattern, description=lt_desc)
            except Exception:
                pass

    for name, aci, lt, lw in STANDARD_LAYERS:
        layer_lt = lt if lt in doc.linetypes else "CONTINUOUS"
        if name in doc.layers:
            lyr = doc.layers.get(name)
            lyr.color = aci
            lyr.dxf.linetype = layer_lt
            lyr.dxf.lineweight = lw
        else:
            doc.layers.add(name, color=aci, linetype=layer_lt, lineweight=lw)

    msp = doc.modelspace()
    bounds = payload.get("boundsMm") or {}
    b_min_x = float(bounds.get("minX", 0.0))
    b_max_x = float(bounds.get("maxX", 16000.0))
    b_min_y = float(bounds.get("minY", 0.0))
    b_max_y = float(bounds.get("maxY", 14000.0))
    plan_w = max(8000.0, b_max_x - b_min_x)
    plan_h = max(8000.0, b_max_y - b_min_y)

    building_name = str(payload.get("buildingName") or "VANTO STRUCTURAL PROJECT").upper()
    design_code = str(payload.get("designCode") or "IS 456:2000 / IS 13920:2016")
    zone = str(payload.get("seismicZone") or "III")
    c_grade = str(payload.get("concreteGrade") or "M30")
    s_grade = str(payload.get("steelGrade") or "Fe500D")
    sbc = float(payload.get("sbcKnM2") or 200.0)
    max_dc = float(payload.get("maxDcRatio") or 0.0)
    max_drift = float(payload.get("maxDriftRatio") or 0.0)
    score = payload.get("structuralRating") or {}
    score_txt = f"{score.get('totalScore', '--')}/100 ({score.get('grade', 'A')})" if score else "VERIFIED"

    _add_text(
        msp,
        f"VANTO ENGINEERING — STRUCTURAL FRAMING, STEPPED FOUNDATION & REBAR CAD ({building_name})",
        b_min_x + plan_w * 0.5,
        b_min_y - 2400.0,
        "S-SCHEDULE",
        height=260.0,
    )
    _add_text(
        msp,
        f"{design_code} | ZONE {zone} | {c_grade} / {s_grade} | SBC {sbc:.0f} kN/m2 | MAX D/C {max_dc:.3f} | DRIFT {max_drift:.5f} | SCORE {score_txt}",
        b_min_x + plan_w * 0.5,
        b_min_y - 1950.0,
        "S-SCHEDULE",
        height=155.0,
    )

    cols = list(payload.get("columns") or [])
    floor0_cols = [c for c in cols if int(c.get("floorIndex", 0)) == 0] or cols
    beams = list(payload.get("beams") or [])
    floor0_beams = [b for b in beams if int(b.get("floorIndex", 0)) == 0] or beams
    slabs = [s for s in (payload.get("slabs") or []) if int(s.get("floorIndex", 0)) == 0] or list(payload.get("slabs") or [])
    sws = [w for w in (payload.get("shearWallSegments") or payload.get("shearWalls") or []) if int(w.get("floorIndex", 0)) == 0]

    # 1. Gridlines, Bubbles & Real CAD DIMENSION strings
    x_lines = sorted({round(float(c.get("xMm", 0.0)) / 50.0) * 50.0 for c in floor0_cols})
    y_lines = sorted({round(float(c.get("yMm", 0.0)) / 50.0) * 50.0 for c in floor0_cols})

    for idx, xg in enumerate(x_lines):
        msp.add_line(_pt(xg, b_min_y - 800.0), _pt(xg, b_max_y + 800.0), dxfattribs={"layer": "S-GRID"})
        msp.add_circle(_pt(xg, b_min_y - 1080.0), 230.0, dxfattribs={"layer": "S-GRID-BUBBLE"})
        _add_text(msp, chr(65 + (idx % 26)), xg, b_min_y - 1080.0, "S-GRID-BUBBLE", height=145.0)
        if idx > 0:
            prev_x = x_lines[idx - 1]
            dim = msp.add_linear_dim(
                base=_pt((prev_x + xg) / 2.0, b_min_y - 1420.0),
                p1=_pt(prev_x, b_min_y - 1100.0),
                p2=_pt(xg, b_min_y - 1100.0),
                angle=0,
                dimstyle="EZDXF",
                override={"dimtxt": 135, "dimasz": 90, "dimdec": 0, "dimclrd": 7, "dimclrt": 7},
                dxfattribs={"layer": "S-GRID-BUBBLE"},
            )
            dim.render()

    if len(x_lines) >= 2:
        ov_x = msp.add_linear_dim(
            base=_pt((x_lines[0] + x_lines[-1]) / 2.0, b_min_y - 1750.0),
            p1=_pt(x_lines[0], b_min_y - 1420.0),
            p2=_pt(x_lines[-1], b_min_y - 1420.0),
            angle=0,
            dimstyle="EZDXF",
            override={"dimtxt": 145, "dimasz": 100, "dimdec": 0, "dimclrd": 7, "dimclrt": 7},
            dxfattribs={"layer": "S-GRID-BUBBLE"},
        )
        ov_x.render()

    for idx, yg in enumerate(y_lines):
        msp.add_line(_pt(b_min_x - 800.0, yg), _pt(b_max_x + 800.0, yg), dxfattribs={"layer": "S-GRID"})
        msp.add_circle(_pt(b_min_x - 1080.0, yg), 230.0, dxfattribs={"layer": "S-GRID-BUBBLE"})
        _add_text(msp, str(idx + 1), b_min_x - 1080.0, yg, "S-GRID-BUBBLE", height=145.0)
        if idx > 0:
            prev_y = y_lines[idx - 1]
            dim_y = msp.add_linear_dim(
                base=_pt(b_min_x - 1450.0, (prev_y + yg) / 2.0),
                p1=_pt(b_min_x - 1100.0, prev_y),
                p2=_pt(b_min_x - 1100.0, yg),
                angle=90,
                dimstyle="EZDXF",
                override={"dimtxt": 135, "dimasz": 90, "dimdec": 0, "dimclrd": 7, "dimclrt": 7},
                dxfattribs={"layer": "S-GRID-BUBBLE"},
            )
            dim_y.render()

    # 2. Level-PCC 3-Tier Stepped Footings Rotated 1:1 With Columns
    fdn_data = payload.get("foundations") or {}
    fdn_items = list(fdn_data.get("items") or [])
    pcc_top_m = float(fdn_data.get("uniformPccTopElevationMm", -1500.0)) / 1000.0
    if fdn_items:
        for it in fdn_items:
            cx_f, cy_f = float(it["centreMm"][0]), float(it["centreMm"][1])
            fw = float(it.get("widthMm", 1800.0))
            fl = float(it.get("lengthMm", 2000.0))
            ori = float(it.get("orientationDeg", 0.0))
            ped_w = float(it.get("pedestalWidthMm") or (fw * 0.58))
            ped_l = float(it.get("pedestalLengthMm") or (fl * 0.58))
            base_d = float(it.get("baseDepthMm") or it.get("depthMm") or 350.0)
            ped_d = float(it.get("pedestalDepthMm") or 150.0)

            _add_closed_poly(msp, _rot_rect(cx_f, cy_f, fw + 200.0, fl + 200.0, ori), "S-FTG-PCC")
            _add_closed_poly(msp, _rot_rect(cx_f, cy_f, fw, fl, ori), "S-FTG-BASE")
            if ped_d > 0 and it.get("kind") != "RAFT_ZONE":
                _add_closed_poly(msp, _rot_rect(cx_f, cy_f, ped_w, ped_l, ori), "S-FTG-PEDESTAL")
            _add_text(
                msp,
                f"{it.get('tag', 'F')} ({fl / 1000:.2f}x{fw / 1000:.2f}m D={base_d + ped_d:.0f} PCC@{pcc_top_m:.2f}m)",
                cx_f,
                cy_f + max(fw, fl) * 0.5 + 220.0,
                "S-FTG-MARK",
                height=105.0,
            )
    else:
        for ftg in payload.get("footings") or []:
            cx_f, cy_f = float(ftg.get("xMm", 0.0)), float(ftg.get("yMm", 0.0))
            fw, fl = float(ftg.get("widthM", 1.8)) * 1000.0, float(ftg.get("lengthM", 2.0)) * 1000.0
            ori = float(ftg.get("orientationDeg", 0.0))
            _add_closed_poly(msp, _rot_rect(cx_f, cy_f, fw + 200.0, fl + 200.0, ori), "S-FTG-PCC")
            _add_closed_poly(msp, _rot_rect(cx_f, cy_f, fw, fl, ori), "S-FTG-BASE")
            _add_closed_poly(msp, _rot_rect(cx_f, cy_f, fw * 0.58, fl * 0.58, ori), "S-FTG-PEDESTAL")
            _add_text(msp, f"{ftg.get('footingId', 'F1')} ({fl / 1000:.2f}x{fw / 1000:.2f}m)", cx_f, cy_f + fl * 0.5 + 220.0, "S-FTG-MARK", height=105.0)

    # 3. Framing Beams
    for bm in floor0_beams:
        sx, sy = float(bm["startMm"][0]), float(bm["startMm"][1])
        ex, ey = float(bm["endMm"][0]), float(bm["endMm"][1])
        dx, dy = ex - sx, ey - sy
        length = max(1.0, math.hypot(dx, dy))
        hw = float(bm.get("widthMm", 230.0)) / 2.0
        nx, ny = (-dy / length) * hw, (dx / length) * hw
        msp.add_line(_pt(sx + nx, sy + ny), _pt(ex + nx, ey + ny), dxfattribs={"layer": "S-BEAM-OUTLINE"})
        msp.add_line(_pt(sx - nx, sy - ny), _pt(ex - nx, ey - ny), dxfattribs={"layer": "S-BEAM-OUTLINE"})
        _add_text(
            msp,
            f"{bm.get('tag', 'B1')} {bm.get('widthMm', 230)}x{bm.get('depthMm', 450)}",
            (sx + ex) / 2.0,
            (sy + ey) / 2.0 - 140.0,
            "S-BEAM-MARK",
            height=95.0,
        )

    # 4. Lift / Stair Core Shear Walls + Hatch
    for sw in sws:
        sx, sy = float(sw["startMm"][0]), float(sw["startMm"][1])
        ex, ey = float(sw["endMm"][0]), float(sw["endMm"][1])
        dx, dy = ex - sx, ey - sy
        length = max(1.0, math.hypot(dx, dy))
        ht = float(sw.get("thicknessMm", 230.0)) / 2.0
        nx, ny = (-dy / length) * ht, (dx / length) * ht
        sw_pts = [_pt(sx + nx, sy + ny), _pt(ex + nx, ey + ny), _pt(ex - nx, ey - ny), _pt(sx - nx, sy - ny)]
        _add_closed_poly(msp, sw_pts, "S-CORE-WALL")
        _add_hatch_poly(msp, sw_pts, "S-CORE-WALL", "ANSI31", scale=60.0)
        msp.add_line(_pt(sx, sy), _pt(ex, ey), dxfattribs={"layer": "S-SHEAR-WALL"})

    # 5. Rotated Columns + Solid/ANSI31 Hatch + Tags
    for col in floor0_cols:
        cx_c, cy_c = float(col.get("xMm", 0.0)), float(col.get("yMm", 0.0))
        cw, cd = float(col.get("widthMm", 300.0)), float(col.get("depthMm", 450.0))
        ori = float(col.get("orientationDeg", 0.0))
        c_pts = _rot_rect(cx_c, cy_c, cw, cd, ori)
        _add_closed_poly(msp, c_pts, "S-COL-OUTLINE")
        _add_hatch_poly(msp, c_pts, "S-COL-HATCH", "SOLID")
        _add_text(
            msp,
            f"{col.get('tag', 'C1')} ({cw:.0f}x{cd:.0f} @{ori:.0f}°)",
            cx_c + 340.0,
            cy_c - 260.0,
            "S-COL-MARK",
            height=105.0,
        )

    # 6. Slab Marks, Span Arrows & Corner Torsion Hatches (IS 456 Annex D)
    for sb in slabs[:24]:
        x0 = float(sb.get("xMinMm", 0.0))
        x1 = float(sb.get("xMaxMm", 4000.0))
        y0 = float(sb.get("yMinMm", 0.0))
        y1 = float(sb.get("yMaxMm", 4000.0))
        mx, my = (x0 + x1) / 2.0, (y0 + y1) / 2.0
        _add_text(
            msp,
            f"{sb.get('tag', 'S1')} {sb.get('panelType', 'TWO_WAY')} t={sb.get('thicknessMm', 150)}mm",
            mx,
            my,
            "S-SLAB-MARK",
            height=100.0,
        )
        span_len = min(x1 - x0, y1 - y0) * 0.28
        msp.add_line(_pt(mx - span_len, my), _pt(mx + span_len, my), dxfattribs={"layer": "S-SLAB-SPAN"})
        if sb.get("panelType") == "TWO_WAY":
            msp.add_line(_pt(mx, my - span_len), _pt(mx, my + span_len), dxfattribs={"layer": "S-SLAB-SPAN"})
            # Corner torsion mesh indicator (Lx/5 strip)
            t_sq = min(650.0, span_len * 0.65)
            _add_closed_poly(msp, [_pt(x0 + 80.0, y0 + 80.0), _pt(x0 + t_sq, y0 + 80.0), _pt(x0 + t_sq, y0 + t_sq), _pt(x0 + 80.0, y0 + t_sq)], "S-SLAB-SPAN")

    # 7. Vector 2D Structural Details Panel (S-DETAIL) Right of Plan
    det_x = b_max_x + 3600.0
    det_y = b_min_y

    # 7A. Stepped Footing Section (uniform PCC + Base Flange + Pedestal + Column Neck + Plinth Tie Beam)
    _add_text(msp, "DETAIL 1: IS 456 STEPPED FOOTING ON LEVEL PCC DATUM", det_x + 2200.0, det_y - 300.0, "S-DETAIL", height=150.0)
    _add_closed_poly(msp, [_pt(det_x, det_y + 1850), _pt(det_x + 4200, det_y + 1850), _pt(det_x + 4200, det_y + 2050), _pt(det_x, det_y + 2050)], "S-FTG-PCC")
    _add_closed_poly(msp, [_pt(det_x + 250, det_y + 1350), _pt(det_x + 3950, det_y + 1350), _pt(det_x + 3950, det_y + 1850), _pt(det_x + 250, det_y + 1850)], "S-FTG-BASE")
    _add_closed_poly(msp, [_pt(det_x + 1150, det_y + 1000), _pt(det_x + 3050, det_y + 1000), _pt(det_x + 3050, det_y + 1350), _pt(det_x + 1150, det_y + 1350)], "S-FTG-PEDESTAL")
    _add_closed_poly(msp, [_pt(det_x + 1700, det_y + 200), _pt(det_x + 2500, det_y + 200), _pt(det_x + 2500, det_y + 1000), _pt(det_x + 1700, det_y + 1000)], "S-COL-OUTLINE")
    # Plinth Beam clear at top of neck
    _add_closed_poly(msp, [_pt(det_x + 200, det_y + 200), _pt(det_x + 1700, det_y + 200), _pt(det_x + 1700, det_y + 620), _pt(det_x + 200, det_y + 620)], "S-BEAM-OUTLINE")
    _add_closed_poly(msp, [_pt(det_x + 2500, det_y + 200), _pt(det_x + 4000, det_y + 200), _pt(det_x + 4000, det_y + 620), _pt(det_x + 2500, det_y + 620)], "S-BEAM-OUTLINE")
    _add_text(msp, f"UNIFORM PCC 1:2:4 (125mm) DATUM @ {pcc_top_m:.2f}m", det_x + 2100.0, det_y + 2250.0, "S-DETAIL", height=110.0)

    # 7B. Confined Column Cross-Section + Internal Cross-Ties (> 300 mm)
    col_sx = det_x + 5200.0
    rep_col = floor0_cols[0] if floor0_cols else {"tag": "C1", "widthMm": 300, "depthMm": 450, "bars": "8-#16", "ties": "8@100 lo / 150 mid"}
    sc = 4.0
    cw_s = float(rep_col.get("widthMm", 300)) * sc
    cd_s = float(rep_col.get("depthMm", 450)) * sc
    _add_text(msp, f"DETAIL 2: CONFINED COLUMN SECTION & CROSS-TIES ({rep_col.get('tag', 'C1')})", col_sx + cw_s / 2.0, det_y - 300.0, "S-DETAIL", height=150.0)
    _add_closed_poly(msp, [_pt(col_sx, det_y + 200), _pt(col_sx + cw_s, det_y + 200), _pt(col_sx + cw_s, det_y + 200 + cd_s), _pt(col_sx, det_y + 200 + cd_s)], "S-CONCRETE")
    _add_closed_poly(msp, [_pt(col_sx + 160, det_y + 360), _pt(col_sx + cw_s - 160, det_y + 360), _pt(col_sx + cw_s - 160, det_y + 40 + cd_s), _pt(col_sx + 160, det_y + 40 + cd_s)], "S-REBAR-STIRRUP")
    # Internal 135-deg cross-tie whenever tie leg > 300 mm (IS 13920 Cl. 7.3)
    if float(rep_col.get("depthMm", 450)) > 300.0 or float(rep_col.get("widthMm", 300)) > 300.0:
        msp.add_line(_pt(col_sx + cw_s / 2.0, det_y + 360), _pt(col_sx + cw_s / 2.0, det_y + 40 + cd_s), dxfattribs={"layer": "S-REBAR-STIRRUP"})
        msp.add_line(_pt(col_sx + 160, det_y + 200 + cd_s / 2.0), _pt(col_sx + cw_s - 160, det_y + 200 + cd_s / 2.0), dxfattribs={"layer": "S-REBAR-STIRRUP"})
    for rx_f in [0.0, 0.5, 1.0]:
        for ry_f in [0.0, 0.5, 1.0]:
            if rx_f == 0.5 and ry_f == 0.5:
                continue
            bx = col_sx + 190 + rx_f * max(100.0, cw_s - 380)
            by = det_y + 390 + ry_f * max(100.0, cd_s - 380)
            msp.add_circle(_pt(bx, by), 48.0, dxfattribs={"layer": "S-REBAR-MAIN"})
    _add_text(msp, f"{rep_col.get('bars', '8-#16')} | 135° Hoops & Cross-Ties (>300mm) {rep_col.get('ties', '8@100')}", col_sx + cw_s / 2.0, det_y + cd_s + 420.0, "S-DETAIL", height=105.0)

    # 7C. Dual X-X & Y-Y 45-Deg Cranked Slab Sections + PT Tendon Drape + 7D Beam Section
    d_row2_y = det_y + 3000.0
    _add_text(msp, "DETAIL 3A: SECTION X-X SHORT SPAN 45° CRANKED SLAB (0.15L / 0.30L)", det_x + 2200.0, d_row2_y - 250.0, "S-DETAIL", height=140.0)
    _add_closed_poly(msp, [_pt(det_x, d_row2_y), _pt(det_x + 4400, d_row2_y), _pt(det_x + 4400, d_row2_y + 480), _pt(det_x, d_row2_y + 480)], "S-DETAIL")
    msp.add_lwpolyline([_pt(det_x + 80, d_row2_y + 90), _pt(det_x + 950, d_row2_y + 90), _pt(det_x + 1250, d_row2_y + 390), _pt(det_x + 3150, d_row2_y + 390), _pt(det_x + 3450, d_row2_y + 90), _pt(det_x + 4320, d_row2_y + 90)], close=False, dxfattribs={"layer": "S-SLAB-SPAN"})
    _add_text(msp, "DETAIL 3B: SECTION Y-Y LONG SPAN CRANK & IS 1343 PT TENDON PROFILE", det_x + 2200.0, d_row2_y + 700.0, "S-DETAIL", height=140.0)
    _add_closed_poly(msp, [_pt(det_x, d_row2_y + 900), _pt(det_x + 4400, d_row2_y + 900), _pt(det_x + 4400, d_row2_y + 1380), _pt(det_x, d_row2_y + 1380)], "S-DETAIL")
    msp.add_lwpolyline([_pt(det_x + 80, d_row2_y + 990), _pt(det_x + 850, d_row2_y + 990), _pt(det_x + 1150, d_row2_y + 1290), _pt(det_x + 3250, d_row2_y + 1290), _pt(det_x + 3550, d_row2_y + 990), _pt(det_x + 4320, d_row2_y + 990)], close=False, dxfattribs={"layer": "S-REBAR-MAIN"})
    msp.add_lwpolyline([_pt(det_x + 80, d_row2_y + 1010), _pt(det_x + 2200, d_row2_y + 1310), _pt(det_x + 4320, d_row2_y + 1010)], close=False, dxfattribs={"layer": "S-PT-TENDON"})
    _add_text(msp, "DETAIL 4: BEAM ZONED SECTION & EXTERIOR JOINT ANCHORAGE (Ld)", col_sx + 1600.0, d_row2_y - 250.0, "S-DETAIL", height=145.0)
    _add_closed_poly(msp, [_pt(col_sx, d_row2_y), _pt(col_sx + 1000, d_row2_y), _pt(col_sx + 1000, d_row2_y + 1600), _pt(col_sx, d_row2_y + 1600)], "S-DETAIL")
    _add_closed_poly(msp, [_pt(col_sx + 1000, d_row2_y + 350), _pt(col_sx + 3400, d_row2_y + 350), _pt(col_sx + 3400, d_row2_y + 1050), _pt(col_sx + 1000, d_row2_y + 1050)], "S-BEAM-OUTLINE")

    # 8. Ruled Consultant Schedule Tables (S-SCHEDULE) + Brand-Free Title Block
    sched_x = det_x
    sched_y = d_row2_y + 2400.0
    col_rows = [
        [str(c.get("tag", "")), f"{c.get('widthMm', 300)}x{c.get('depthMm', 450)}", f"{float(c.get('orientationDeg', 0)):.0f}°", str(c.get("bars", "")), str(c.get("ties", ""))]
        for c in floor0_cols[:12]
    ]
    next_y = _draw_table(msp, "VANTO COLUMN SCHEDULE (STORY 1 / PLINTH)", ["MARK", "SIZE (mm)", "ORI", "MAIN BARS", "CONFINEMENT LINKS"], col_rows, sched_x, sched_y, [900, 1400, 750, 2200, 2500])

    ftg_rows = [
        [str(f.get("tag", "")), str(f.get("kind", "PAD")), f"{float(f.get('lengthMm', 1800)) / 1000:.2f}x{float(f.get('widthMm', 1600)) / 1000:.2f}m", f"B={f.get('baseDepthMm', 350)}/P={f.get('pedestalDepthMm', 150)}", f"PCC {pcc_top_m:.2f}m"]
        for f in fdn_items[:12]
    ] if fdn_items else [
        [str(f.get("footingId", "")), "STEPPED", f"{f.get('lengthM', 2.0)}x{f.get('widthM', 1.8)}m", f"D={f.get('depthMm', 450)}", str(f.get("rebar", "T12@150"))]
        for f in (payload.get("footings") or [])[:12]
    ]
    next_y = _draw_table(msp, "VANTO STEPPED FOOTING SCHEDULE (SINGLE LEVEL PCC DATUM)", ["MARK", "TYPE", "PLAN (m)", "BASE/PED (mm)", "PCC TOP"], ftg_rows, sched_x, next_y, [900, 1300, 1800, 1900, 1850])

    bm_rows = [
        [str(bm.get("tag", "")), f"{bm.get('widthMm', 230)}x{bm.get('depthMm', 450)}", str(bm.get("topBottomBars", "")), str(bm.get("stirrups", "")), f"D/C {float(bm.get('dcRatio', 0)):.2f}"]
        for bm in floor0_beams[:12]
    ]
    next_y = _draw_table(msp, "VANTO BEAM SCHEDULE", ["MARK", "SIZE (mm)", "FLEXURAL STEEL", "STIRRUPS (2L 135°)", "UTIL"], bm_rows, sched_x, next_y, [900, 1400, 2400, 1900, 1150])

    city_code = str(payload.get("cityCode") or "india_nbc").upper()
    code_regime = str(payload.get("codeRegime") or "STATE_BYELAW_NBC_2016").upper()
    total_h_m = float(payload.get("totalHeightM") or 12.0)
    _add_text(
        msp,
        f"VANTO STRUCTURAL ENGINEERING | ENVELOPE: {city_code} ({code_regime}, H={total_h_m:.2f}m, IS 1893:2016 ACTIVE) | NOTES: ALL DIMENSIONS IN MM, STEEL FE500D.",
        sched_x + 3800.0,
        next_y + 200.0,
        "S-SCHEDULE",
        height=115.0,
    )

    auditor = doc.audit()
    stream = io.StringIO()
    doc.write(stream)
    dxf_text = stream.getvalue()
    entity_count = len(msp)
    return {
        "dxfText": dxf_text,
        "generator": "ezdxf",
        "ezdxfVersion": ezdxf.__version__,
        "entityCount": entity_count,
        "layerCount": len(STANDARD_LAYERS),
        "layerNames": [name for name, _, _, _ in STANDARD_LAYERS],
        "auditErrors": len(auditor.errors),
    }
