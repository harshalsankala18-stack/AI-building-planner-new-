from __future__ import annotations

import io
import ezdxf
from fastapi.testclient import TestClient

from app import app
from dxf_generator import generate_consultant_structural_dxf

client = TestClient(app)


def test_health_reports_commercial_safe_packages_and_zero_opensees():
    resp = client.get("/health")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "ok"
    assert data["backend"] == "pynite"
    engines = data["engines"]
    assert str(engines["pynitefea"]).startswith("3.2")
    assert str(engines["structural_lib_is456"]).startswith("0.31")
    assert str(engines["concreteproperties"]).startswith("0.8")
    assert engines["sectionproperties"] is not None
    assert str(engines["ezdxf"]).startswith("1.4")
    assert "opensees" not in str(data).lower()


def test_pynite_dual_is16700_table5_stiffness_regimes():
    # Minimal 2-node 1-column cantilever with both Serviceability (WLX) and Ultimate (EQX) cases
    payload = {
        "crackedModifiersEnabled": True,
        "crackedBeamFactor": 0.35,
        "crackedColumnFactor": 0.70,
        "crackedWallFactor": 0.70,
        "serviceabilityBeamFactor": 0.70,
        "serviceabilityColumnFactor": 0.90,
        "serviceabilityWallFactor": 0.90,
        "nodes": [
            {"id": "N0", "positionMm": [0.0, 0.0, 0.0], "restraints": [True, True, True, True, True, True]},
            {"id": "N1", "positionMm": [0.0, 0.0, 3200.0], "restraints": [False, False, False, False, False, False]},
        ],
        "elements": [
            {
                "id": "C1",
                "start": "N0",
                "end": "N1",
                "widthMm": 400.0,
                "depthMm": 400.0,
                "elasticModulusMpa": 31622.7766,
                "poissonRatio": 0.2,
                "memberRole": "COLUMN",
            }
        ],
        "loadCases": [
            {"id": "WLX", "nodalLoads": [{"nodeId": "N1", "components": [10000.0, 0.0, 0.0, 0.0, 0.0, 0.0]}]},
            {"id": "EQX", "nodalLoads": [{"nodeId": "N1", "components": [10000.0, 0.0, 0.0, 0.0, 0.0, 0.0]}]},
        ],
    }
    resp = client.post("/solve", json=payload)
    assert resp.status_code == 200
    body = resp.json()
    wlx = next(c for c in body["cases"] if c["id"] == "WLX")
    eqx = next(c for c in body["cases"] if c["id"] == "EQX")
    dx_wlx = abs(next(n for n in wlx["nodes"] if n["id"] == "N1")["displacement"][0])
    dx_eqx = abs(next(n for n in eqx["nodes"] if n["id"] == "N1")["displacement"][0])
    # Equal lateral load: 0.70 Ig (EQX) must deflect ~0.90/0.70 = 1.286x more than 0.90 Ig (WLX)
    ratio = dx_eqx / max(1e-9, dx_wlx)
    assert 1.22 <= ratio <= 1.35


def test_r2018_structural_dxf_zero_audit_errors_and_pt_layer():
    payload = {
        "buildingName": "MUMBAI BENCHMARK TOWER",
        "cityCode": "mumbai",
        "codeRegime": "NBCS_2026_SP7",
        "totalHeightM": 48.0,
        "concreteGrade": "M35",
        "steelGrade": "Fe500",
        "boundsMm": {"minX": 0, "maxX": 12000, "minY": 0, "maxY": 10000},
        "columns": [
            {"tag": "C1", "floorIndex": 0, "xMm": 0, "yMm": 0, "widthMm": 300, "depthMm": 500, "orientationDeg": 0, "bars": "8-#20", "ties": "8@100"},
            {"tag": "C2", "floorIndex": 0, "xMm": 6000, "yMm": 0, "widthMm": 300, "depthMm": 500, "orientationDeg": 90, "bars": "8-#20", "ties": "8@100"},
        ],
        "beams": [
            {"tag": "B1", "floorIndex": 0, "startMm": [0, 0], "endMm": [6000, 0], "widthMm": 250, "depthMm": 500, "topBottomBars": "3T16 + 3T16", "stirrups": "8@125", "dcRatio": 0.62},
        ],
        "slabs": [
            {"tag": "S1", "floorIndex": 0, "xMm": 0, "yMm": 0, "widthMm": 6000, "depthMm": 5000, "thicknessMm": 150, "panelType": "TWO_WAY"},
        ],
    }
    res = generate_consultant_structural_dxf(payload)
    assert res["auditErrors"] == 0
    assert "S-PT-TENDON" in res["layerNames"]
    doc = ezdxf.read(io.StringIO(res["dxfText"]))
    assert doc.dxfversion == "AC1032"  # AutoCAD R2018
    assert len(doc.audit().errors) == 0
