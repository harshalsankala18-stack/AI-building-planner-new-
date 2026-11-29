
"""Local HTTP runner for linear-elastic 3D frames with explicit nodal loads."""

from math import cos, dist, hypot, isfinite, radians, sin
from threading import Lock

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, ConfigDict, Field, FiniteFloat, StrictBool
import openseespy.opensees as ops


class InputModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Node(InputModel):
    id: str = Field(min_length=1)
    positionMm: tuple[FiniteFloat, FiniteFloat, FiniteFloat]
    restraints: tuple[StrictBool, StrictBool, StrictBool, StrictBool, StrictBool, StrictBool]


class Element(InputModel):
    id: str = Field(min_length=1)
    start: str
    end: str
    widthMm: FiniteFloat = Field(gt=0)
    depthMm: FiniteFloat = Field(gt=0)
    elasticModulusMpa: FiniteFloat = Field(gt=0)
    poissonRatio: FiniteFloat = Field(gt=-1, lt=0.5)
    localAxisAngleDeg: FiniteFloat = 0


class NodalLoad(InputModel):
    nodeId: str
    components: tuple[FiniteFloat, FiniteFloat, FiniteFloat, FiniteFloat, FiniteFloat, FiniteFloat]


class LoadCase(InputModel):
    id: str = Field(min_length=1)
    nodalLoads: list[NodalLoad] = Field(max_length=10_000)


class Frame(InputModel):
    nodes: list[Node] = Field(min_length=1, max_length=200)
    elements: list[Element] = Field(min_length=1, max_length=2000)
    loadCases: list[LoadCase] = Field(min_length=1, max_length=60)


app = FastAPI(title="Structural Frame Solver", version="1.0")
_domain_lock = Lock()


def cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def normalize(vector):
    magnitude = hypot(*vector)
    return tuple(value / magnitude for value in vector)


def section_axis(start, end, angle):
    local_x = normalize(tuple(b - a for a, b in zip(start, end)))
    reference = (0, 1, 0) if abs(local_x[2]) > 0.99 else (0, 0, 1)
    local_y = normalize(cross(reference, local_x))
    local_z = cross(local_x, local_y)
    roll = radians(angle)
    return tuple(z * cos(roll) - y * sin(roll) for y, z in zip(local_y, local_z))


def assemble(frame, nodes):
    ops.model("basic", "-ndm", 3, "-ndf", 6)
    for tag, node in nodes.values():
        ops.node(tag, *node.positionMm)
        ops.fix(tag, *map(int, node.restraints))
    lengths = []
    for tag, member in enumerate(frame.elements, start=1):
        from_tag, start = nodes[member.start]
        to_tag, end = nodes[member.end]
        width, depth = member.widthMm, member.depthMm
        short_side, long_side = sorted((width, depth))
        ratio = short_side / long_side
        torsion = long_side * short_side ** 3 * (1 / 3 - 0.21 * ratio * (1 - ratio ** 4 / 12))
        young = member.elasticModulusMpa
        lengths.append(dist(start.positionMm, end.positionMm))
        ops.geomTransf("Linear", tag, *section_axis(start.positionMm, end.positionMm, member.localAxisAngleDeg))
        ops.element("elasticBeamColumn", tag, from_tag, to_tag, width * depth, young,
                    young / (2 * (1 + member.poissonRatio)), torsion, width * depth ** 3 / 12, depth * width ** 3 / 12, tag)
    return lengths


def solve_load_case(frame, nodes, case):
    lengths = assemble(frame, nodes)
    ops.timeSeries("Linear", 1)
    ops.pattern("Plain", 1, 1)
    loads = {}
    for load in case.nodalLoads:
        totals = loads.setdefault(load.nodeId, [0.0] * 6)
        for i, value in enumerate(load.components):
            totals[i] += value
    for node_id, components in loads.items():
        ops.load(nodes[node_id][0], *components)

    ops.constraints("Plain")
    ops.numberer("RCM")
    ops.system("ProfileSPD")
    ops.integrator("LoadControl", 1.0)
    ops.algorithm("Linear")
    ops.analysis("Static")
    if ops.analyze(1) != 0:
        raise HTTPException(422, "The frame is singular or the elastic solution failed.")
    ops.reactions()
    displacements = []
    free_residual = 0.0
    force_scale = max([1.0] + [abs(value) for comp in loads.values() for value in comp[:3]])
    moment_scale = max([1000.0] + [abs(value) for comp in loads.values() for value in comp[3:]])
    for tag, node in nodes.values():
        displacement = ops.nodeDisp(tag)
        reaction = ops.nodeReaction(tag)
        for dof, fixed in enumerate(node.restraints):
            if not fixed:
                free_residual = max(free_residual, abs(reaction[dof]) / (force_scale if dof < 3 else moment_scale))
        displacements.append({
            "id": node.id, "displacement": displacement,
            "reactions": [value if fixed else 0 for value, fixed in zip(reaction, node.restraints)],
        })
    members = []
    for tag, (element, length) in enumerate(zip(frame.elements, lengths), start=1):
        forces = ops.eleResponse(tag, "localForce")
        if not forces or len(forces) != 12 or not all(map(isfinite, forces)):
            raise HTTPException(422, "The solver did not return finite member forces.")
        members.append({"id": element.id, "lengthMm": length, "startForces": forces[:6], "endForces": forces[6:]})

    if not isfinite(free_residual) or free_residual > 1e-6 or any(
        not all(map(isfinite, node["displacement"] + node["reactions"])) for node in displacements
    ):
        raise HTTPException(422, "The frame solution did not pass equilibrium validation.")
    return {"id": case.id, "normalizedFreeResidual": free_residual, "nodes": displacements, "members": members}


@app.get("/health")
def health():
    return {"status": "available"}


@app.post("/analyze")
def analyze(frame: Frame):
    nodes = {node.id: (tag, node) for tag, node in enumerate(frame.nodes, start=1)}
    if len(nodes) != len(frame.nodes) or len({member.id for member in frame.elements}) != len(frame.elements) \
            or len({case.id for case in frame.loadCases}) != len(frame.loadCases):
        raise HTTPException(422, "Node, member and load case identifiers must be unique.")
    if any(member.start not in nodes or member.end not in nodes
           or nodes[member.start][1].positionMm == nodes[member.end][1].positionMm for member in frame.elements):
        raise HTTPException(422, "One or more members has invalid connectivity.")
    if any(load.nodeId not in nodes for case in frame.loadCases for load in case.nodalLoads):
        raise HTTPException(422, "One or more nodal loads has invalid connectivity.")

    # OpenSees uses a process-wide domain. Serialize requests, including wipes.
    with _domain_lock:
        output = []
        try:
            for case in frame.loadCases:
                ops.wipe()
                output.append(solve_load_case(frame, nodes, case))
        except (ValueError, ArithmeticError, ops.OpenSeesError):
            raise HTTPException(422, "The frame could not be solved with the supplied geometry and loads.") from None
        finally:
            ops.wipe()
    return {"backend": "opensees", "cases": output}

