"""Closed-form elastic reference sections. Dimensions are synthetic benchmark inputs."""
import math
import unittest

from app import ColumnSectionPmRequest, FrameInput, solve, structural_column_pm_section, structural_section_properties
from section_fem import EncasedI, FilledTube, FlushSection, TaperedI


def rectangle(w, h):
    return (w*h, w*h**3/12, h*w**3/12)


class SectionBenchmark(unittest.TestCase):
    def test_moment_axial_equilibrium_for_three_reference_sections(self):
        # Independent plane-section integration: 1000 strips, no section-
        # properties or concreteproperties analysis calls in the reference.
        for w, d, count, dia, composite in [(450,500,8,16,False),
                (600,750,12,25,False),(500,550,8,20,True)]:
            cover = 40 + dia/2
            ends = [(cover,cover),(w-cover,cover),(w-cover,d-cover),(cover,d-cover)]
            count_side = count//4
            centres = [(x+(ends[(i+1)%4][0]-x)*j/count_side, y+(ends[(i+1)%4][1]-y)*j/count_side)
                       for i,(x,y) in enumerate(ends) for j in range(count_side)]
            area = math.pi*dia**2/4
            spec = EncasedI(kind="composite_src",widthMm=w,depthMm=d,coreWidthMm=200,
                coreDepthMm=300,flangeMm=20,webMm=10,concreteEMpa=5000*math.sqrt(30),
                steelEMpa=200000,poissonRatio=.2) if composite else None
            req = ColumnSectionPmRequest(widthMm=w,depthMm=d,barDiaMm=dia,barCount=count,
                sectionType="composite_src" if composite else "rectangular_rcc",
                sectionGeometry=spec,coreDesignYieldMpa=320 if composite else None,barCentresMm=centres)
            pts = structural_column_pm_section(req)["points"]
            def forces(xu):
                def concrete(e):
                    t = min(1,max(0,e/.002))
                    return .67*30/1.5*(2*t-t*t)
                def steel(e, strength):
                    return max(-strength,min(strength,200000*e))
                axial, moment = 0.,0.
                for j in range(1000):
                    y = (j+.5)*d/1000
                    eps = .0035*(1-(d-y)/xu)
                    steel_w = 0
                    if composite and abs(y-d/2)<150:
                        steel_w = 200 if abs(y-d/2)>130 else 10
                    f = ((w-steel_w)*concrete(eps)+steel_w*steel(eps,320))*d/1000
                    axial += f
                    moment += f*(y-d/2)
                for _,y in centres:
                    eps = .0035*(1-(d-y)/xu)
                    f = area*(steel(eps,500/1.15)-concrete(eps))
                    axial += f
                    moment += f*(y-d/2)
                return axial/1000,moment/1e6
            lo,hi = .01,d
            for _ in range(40):
                mid=(lo+hi)/2
                if forces(mid)[0]>0: hi=mid
                else: lo=mid
            pure = min(pts,key=lambda p:abs(p["pKn"]))
            with self.subTest(section=(w,d)):
                self.assertLess(abs(pure["pKn"]),.001)
                self.assertLess(abs(pure["mKnM"]/forces(mid)[1]-1),.01)
                core_area = 2*200*20+260*10 if composite else 0
                tension = (count*area*500/1.15+core_area*320)/1000
                self.assertLess(abs(min(p["pKn"] for p in pts)/tension+1),.01)

    def compare(self, spec, gross_area, transformed):
        result = structural_section_properties(spec)
        self.assertEqual(result["engine"], "sectionproperties")
        for name, expected in zip(("grossAreaMm2", "transformedAreaMm2", "ixxMm4", "iyyMm4"),
                                  (gross_area, *transformed)):
            with self.subTest(section=spec.kind, property=name):
                self.assertLess(abs(result[name] / expected - 1), .02)
        for name in ("gjNmm2", "shearAreaXMm2", "shearAreaYMm2"):
            self.assertGreater(result[name], 0)
        return result

    def test_encased_i(self):
        spec = EncasedI(kind="composite_src", widthMm=500, depthMm=600, coreWidthMm=200,
                        coreDepthMm=300, webMm=10, flangeMm=20, concreteEMpa=30000,
                        steelEMpa=200000, poissonRatio=.2)
        gross = rectangle(500, 600)
        core = [v - cut for v, cut in zip(rectangle(200, 300)[:2], rectangle(190, 260)[:2])]
        core.append(2 * 20 * 200**3/12 + 260 * 10**3/12)
        self.compare(spec, gross[0], [v+(200/30-1)*s for v, s in zip(gross, core)])

    def test_section_used_in_frame_axial_bending_and_torsion(self):
        spec = EncasedI(kind="composite_src", widthMm=500, depthMm=600, coreWidthMm=200,
                        coreDepthMm=300, webMm=10, flangeMm=20, concreteEMpa=30000,
                        steelEMpa=200000, poissonRatio=.2)
        length = 3600
        frame = FrameInput.model_validate({
            "nodes":[{"id":"A","positionMm":[0,0,0],"restraints":[True]*6},
                     {"id":"B","positionMm":[length,0,0],"restraints":[False]*6}],
            "elements":[{"id":"AB","start":"A","end":"B","widthMm":500,"depthMm":600,
                         "elasticModulusMpa":30000,"poissonRatio":.2,"sectionGeometry":spec}],
            "pDelta":False,
            "loadCases":[{"id":"TEST","nodalLoads":[{"nodeId":"B","components":[120000,10000,0,9000000,0,0]}]}]})
        solution = solve(frame)
        tip = next(n for n in solution["cases"][0]["nodes"] if n["id"] == "B")
        props = structural_section_properties(spec)
        expected = [120000*length/props["eaN"], 10000*length**3/(3*props["eiYyNmm2"]),
                    9000000*length/props["gjNmm2"]]
        for idx,ref in zip((0,1,3),expected):
            self.assertLess(abs(tip["displacement"][idx]/ref - 1), 1e-6)

    def test_filled_tube(self):
        spec = FilledTube(kind="composite_cfst", diameterMm=500, wallMm=14,
                          concreteEMpa=30000, steelEMpa=200000, poissonRatio=.2)
        area = lambda d: math.pi*d**2/4
        inertia = lambda d: math.pi*d**4/64
        def transformed(prop):
            return prop(472) + (200/30)*(prop(500)-prop(472))
        i = transformed(inertia)
        result = self.compare(spec, area(500), (transformed(area), i, i))
        self.assertLess(abs(result["jMm4"]/(2*i)-1), .02)

    def test_flush_l_and_t(self):
        for kind in ("l_flush_rc", "t_flush_rc"):
            spec = FlushSection(kind=kind, widthMm=500, depthMm=600, legMm=150,
                                concreteEMpa=30000, poissonRatio=.2)
            flange, web = rectangle(500,150), rectangle(150,450)
            # Parallel-axis theorem for two disjoint rectangles.
            a = flange[0]+web[0]
            ix = flange[1]+web[1]+flange[0]*web[0]/a * 300**2
            iy = flange[2]+web[2]+flange[0]*web[0]/a * (175 if kind=="l_flush_rc" else 0)**2
            self.compare(spec, a, (a, ix, iy))

    def test_tapered_portal_at_three_stations(self):
        for station, depth in ((0,400),(.5,550),(1,700)):
            spec = TaperedI(kind="peb_tapered_i", widthMm=200, startDepthMm=400, endDepthMm=700,
                            station=station, flangeMm=20, webMm=10, steelEMpa=200000, poissonRatio=.3)
            a = 2*200*20+10*(depth-40)
            ix = (200*depth**3-190*(depth-40)**3)/12
            iy = (2*20*200**3+(depth-40)*10**3)/12
            self.compare(spec, a, (a, ix, iy))
