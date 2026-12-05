"""Elastic section properties, in N and mm, for an explicitly dimensioned section."""
from functools import lru_cache
from math import isfinite
from typing import Annotated, Literal, Union

from pydantic import BaseModel, ConfigDict, Field
from sectionproperties.analysis.section import Section
from sectionproperties.pre import Material
from sectionproperties.pre.library import angle_section, circular_section, i_section, rectangular_section, tee_section

Dimension = Annotated[float, Field(gt=0, le=12000, allow_inf_nan=False)]
Modulus = Annotated[float, Field(gt=0, le=300000, allow_inf_nan=False)]


class SectionInput(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")
    # Composite transformation uses this common nu for every constituent.
    poissonRatio: Annotated[float, Field(ge=0, lt=0.5, allow_inf_nan=False)]


class EncasedI(SectionInput):
    kind: Literal["composite_src"]
    widthMm: Dimension
    depthMm: Dimension
    coreWidthMm: Dimension
    coreDepthMm: Dimension
    flangeMm: Dimension
    webMm: Dimension
    concreteEMpa: Modulus
    steelEMpa: Modulus


class FilledTube(SectionInput):
    kind: Literal["composite_cfst"]
    diameterMm: Dimension
    wallMm: Dimension
    concreteEMpa: Modulus
    steelEMpa: Modulus


class FlushSection(SectionInput):
    kind: Literal["l_flush_rc", "t_flush_rc"]
    widthMm: Dimension
    depthMm: Dimension
    legMm: Dimension
    concreteEMpa: Modulus


class TaperedI(SectionInput):
    kind: Literal["peb_tapered_i"]
    widthMm: Dimension
    startDepthMm: Dimension
    endDepthMm: Dimension
    station: Annotated[float, Field(ge=0, le=1, allow_inf_nan=False)]
    flangeMm: Dimension
    webMm: Dimension
    steelEMpa: Modulus


SectionSpec = Annotated[Union[EncasedI, FilledTube, FlushSection, TaperedI], Field(discriminator="kind")]


def _steel_i(width, depth, flange, web, material):
    if 2 * flange >= depth or web >= width:
        raise ValueError("Flanges and web must fit the I-section envelope")
    return i_section(depth, width, flange, web, 0, 1, material)


def section_geometry(spec: SectionSpec, material):
    if isinstance(spec, EncasedI):
        if spec.coreWidthMm >= spec.widthMm or spec.coreDepthMm >= spec.depthMm:
            raise ValueError("The steel core must fit inside its concrete encasement")
        ref = spec.concreteEMpa
        gross = rectangular_section(spec.depthMm, spec.widthMm, material("concrete", ref))
        core = _steel_i(spec.coreWidthMm, spec.coreDepthMm, spec.flangeMm, spec.webMm,
                        material("steel", spec.steelEMpa)).align_center(gross)
        geom = (gross - core) + core
    elif isinstance(spec, FilledTube):
        if 2 * spec.wallMm >= spec.diameterMm:
            raise ValueError("The tube must contain a positive concrete core")
        ref = spec.concreteEMpa
        gross = circular_section(spec.diameterMm, 128, material("steel", spec.steelEMpa))
        core = circular_section(spec.diameterMm - 2 * spec.wallMm, 128, material("concrete", ref))
        geom = (gross - core) + core
    elif isinstance(spec, FlushSection):
        if spec.legMm >= min(spec.widthMm, spec.depthMm):
            raise ValueError("Leg thickness must be smaller than each outer dimension")
        ref = spec.concreteEMpa
        conc = material("concrete", ref)
        if spec.kind == "l_flush_rc":
            geom = angle_section(spec.depthMm, spec.widthMm, spec.legMm, 0, 0, 1, conc)
        else:
            geom = tee_section(spec.depthMm, spec.widthMm, spec.legMm, spec.legMm, 0, 1, conc)
    else:
        ref = spec.steelEMpa
        if 2 * spec.flangeMm >= min(spec.startDepthMm, spec.endDepthMm):
            raise ValueError("Flanges must fit at both ends of the tapered member")
        depth = spec.startDepthMm + spec.station * (spec.endDepthMm - spec.startDepthMm)
        geom = _steel_i(spec.widthMm, depth, spec.flangeMm, spec.webMm, material("steel", ref))

    return geom, ref


@lru_cache(maxsize=512)
def elastic_properties(spec: SectionSpec):
    # Unit yield and density keep auxiliary calculations finite. These outputs
    # use only constituent moduli and Poisson's ratio.
    def material(name, modulus):
        return Material(name, modulus, spec.poissonRatio, 1, 1, "grey")

    geom, ref = section_geometry(spec, material)
    section = Section(geom.create_mesh(mesh_sizes=geom.calculate_area() / 800))
    section.calculate_geometric_properties()
    section.calculate_warping_properties()
    ixx, iyy, ixy = section.get_eic(e_ref=ref)
    j = section.get_ej(e_ref=ref)
    asx, asy = section.get_eas(e_ref=ref)
    values = {
        "grossAreaMm2": section.get_area(), "transformedAreaMm2": section.get_ea(e_ref=ref),
        "ixxMm4": ixx, "iyyMm4": iyy, "ixyMm4": ixy, "jMm4": j,
        "shearAreaXMm2": asx, "shearAreaYMm2": asy, "referenceEMpa": ref,
        "eaN": section.get_ea(), "eiXxNmm2": ref * ixx, "eiYyNmm2": ref * iyy,
        "gjNmm2": ref * j / (2 * (1 + spec.poissonRatio)),
    }
    if not all(isfinite(v) for v in values.values()) or any(
        v <= 0 for key, v in values.items() if key != "ixyMm4"
    ):
        raise ValueError("Finite-element section returned invalid stiffness")
    return {"engine": "sectionproperties", **values}
