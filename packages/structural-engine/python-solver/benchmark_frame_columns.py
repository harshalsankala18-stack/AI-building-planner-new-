"""Cross-check production frame P-M capacities and stiffness against the sidecar."""
import json
import math
import sys
from pathlib import Path
from app import ColumnSectionPmRequest, structural_column_pm_section, structural_section_properties
from section_fem import EncasedI


def compare(project):
    c = project["column"]
    w, d, count = c["widthMm"], c["depthMm"], c["count"]
    cover = c["cover"]+c["barDiaMm"]/2
    corners = [(cover,cover),(w-cover,cover),(w-cover,d-cover),(cover,d-cover)]
    points = [(x+(corners[(i+1)%4][0]-x)*j/(count//4),y+(corners[(i+1)%4][1]-y)*j/(count//4))
              for i,(x,y) in enumerate(corners) for j in range(count//4)]
    spec = EncasedI(**c["geometry"]) if c.get("geometry") else None
    errors = []
    for angle, key in [(0,"mux1KnM"),(90,"muy1KnM")]:
        req = ColumnSectionPmRequest(sectionType=c["type"],widthMm=w,depthMm=d,
            fckMpa=c["fck"],fyMpa=c["fy"],barDiaMm=c["barDiaMm"],barCount=count,
            barCentresMm=points,sectionGeometry=spec,coreDesignYieldMpa=320 if spec else None,
            axisDeg=angle,axialLoadKn=c["puKn"])
        expected = structural_column_pm_section(req)["momentCapacityKnM"]
        errors.append(100*abs(c[key]/expected-1))
    ix,iy = w*d**3/12,d*w**3/12
    if spec:
        h,b,t,s = spec.coreDepthMm,spec.coreWidthMm,spec.flangeMm,spec.webMm
        n = spec.steelEMpa/spec.concreteEMpa
        ix += (n-1)*(b*h**3-(b-s)*(h-2*t)**3)/12
        iy += (n-1)*(2*t*b**3+(h-2*t)*s**3)/12
        fem = structural_section_properties(spec)
    else:
        from sectionproperties.analysis.section import Section
        from sectionproperties.pre.library import rectangular_section
        mesh = rectangular_section(d,w).create_mesh(mesh_sizes=w*d/500)
        section = Section(mesh)
        section.calculate_geometric_properties()
        fem = dict(zip(("ixxMm4","iyyMm4","ixyMm4"),section.get_ic()))
    return {"project":project["project"],"pmXErrorPct":errors[0],"pmYErrorPct":errors[1],
            "ixErrorPct":100*abs(fem["ixxMm4"]/ix-1),"iyErrorPct":100*abs(fem["iyyMm4"]/iy-1)}


if __name__ == "__main__":
    source = Path(sys.argv[1])
    rows = [compare(p) for p in json.loads(source.read_text())]
    print(json.dumps(rows,indent=2))
    assert len(rows)==3 and all(max(r["pmXErrorPct"],r["pmYErrorPct"])<=1 and
                                max(r["ixErrorPct"],r["iyErrorPct"])<=2 for r in rows)
    source.with_name("reference-sections.json").write_text(json.dumps(rows,indent=2)+"\n")
