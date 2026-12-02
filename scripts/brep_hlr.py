"""Project a STEP/BREP file into visible/hidden 2D edge polylines.

Cadgo calls this from the private VPS drawing service. The output is JSON on
stdout; diagnostics go to stderr. Coordinates are millimetres in the
projection plane, with front-view Y flipped so page Y points up.

An optional second argument is a JSON array of view specs. Each spec can be a
standard orthographic view or a section with a half-space cut plus hatch lines.
"""
from __future__ import annotations

import json
import math
import os
import sys

from build123d import Compound, Edge, Face, Shape, import_brep, import_step
from OCP.BRepAlgoAPI import BRepAlgoAPI_Cut
from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox
from OCP.HLRAlgo import HLRAlgo_Projector
from OCP.HLRBRep import HLRBRep_Algo, HLRBRep_HLRToShape
from OCP.TopAbs import TopAbs_EDGE, TopAbs_FACE, TopAbs_SOLID
from OCP.TopExp import TopExp_Explorer
from OCP.gp import gp_Ax2, gp_Dir, gp_Pnt

MAX_EDGES = 4000
SAMPLES = 32
HATCH_SAMPLES = 24

DEFAULT_SPECS = [
    {"key": "front", "normal": [0, 1, 0], "x": [1, 0, 0], "flipY": True},
    {"key": "top", "normal": [0, 0, 1], "x": [1, 0, 0], "flipY": False},
    {"key": "right", "normal": [1, 0, 0], "x": [0, 1, 0], "flipY": False},
]


def load_shape(path: str):
    if path.lower().endswith(".brep"):
        return import_brep(path)
    return import_step(path)


def dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def unit(value, fallback):
    length = math.sqrt(dot(value, value))
    if length < 1e-9:
        return fallback
    return (value[0] / length, value[1] / length, value[2] / length)


def normalized_spec(spec: dict) -> dict:
    normal = unit(tuple(float(v) for v in spec.get("normal", [0, 0, 1])), (0, 0, 1))
    x_raw = tuple(float(v) for v in spec.get("x", [1, 0, 0]))
    projection = tuple(x_raw[i] - normal[i] * dot(x_raw, normal) for i in range(3))
    x_direction = unit(projection, (0, 1, 0) if abs(normal[0]) > 0.9 else (1, 0, 0))
    flip_y = spec.get("flipY", spec.get("flip_y", False)) is True
    section = spec.get("section")
    if section is not None:
        section = {
            "axis": str(section.get("axis", "x")).lower(),
            "offset": float(section.get("offset", 0)),
            "side": str(section.get("side", "positive")).lower(),
            "hatchSpacing": max(0.5, min(20.0, float(section.get("hatchSpacing", section.get("hatch_spacing", 2.5))))),
        }
        if section["axis"] not in ("x", "y", "z"):
            raise ValueError("section axis must be x, y or z")
        if section["side"] not in ("positive", "negative"):
            raise ValueError("section side must be positive or negative")
    return {
        "key": str(spec.get("key") or "view"),
        "normal": normal,
        "x": x_direction,
        "flipY": flip_y,
        "section": section,
    }


def edge_points(edge: Edge, flip_y: bool) -> list[list[float]]:
    points: list[list[float]] = []
    for index in range(SAMPLES + 1):
        vector = edge.position_at(index / SAMPLES)
        x = float(vector.X)
        y = float(vector.Y)
        if flip_y:
            y = -y
        points.append([round(x, 5), round(y, 5)])
    return points


def component_paths(component, flip_y: bool) -> list[list[list[float]]]:
    if component is None or component.IsNull():
        return []
    paths: list[list[list[float]]] = []
    explorer = TopExp_Explorer(component, TopAbs_EDGE)
    while explorer.More() and len(paths) < MAX_EDGES:
        edge = Edge(explorer.Current())
        points = edge_points(edge, flip_y)
        if len(points) >= 2:
            paths.append(points)
        explorer.Next()
    return paths


def path_key(path: list[list[float]]) -> tuple:
    return tuple((round(x, 3), round(y, 3)) for x, y in path)


def section_cut(shape, section: dict):
    axis = section["axis"]
    offset = section["offset"]
    side = section["side"]
    box = shape.bounding_box()
    span = max(box.size.X, box.size.Y, box.size.Z)
    margin = max(1.0, span * 0.1)
    low = [box.min.X - margin, box.min.Y - margin, box.min.Z - margin]
    high = [box.max.X + margin, box.max.Y + margin, box.max.Z + margin]
    index = "xyz".index(axis)
    if side == "positive":
        high[index] = offset
    else:
        low[index] = offset
    cutter = BRepPrimAPI_MakeBox(gp_Pnt(*low), gp_Pnt(*high)).Shape()
    solids = []
    explorer = TopExp_Explorer(shape.wrapped, TopAbs_SOLID)
    while explorer.More():
        solids.append(explorer.Current())
        explorer.Next()
    if not solids:
        solids = [shape.wrapped]
    pieces = []
    for solid in solids:
        operation = BRepAlgoAPI_Cut(solid, cutter)
        operation.Build()
        if operation.IsDone() and not operation.Shape().IsNull():
            pieces.append(operation.Shape())
    if not pieces:
        raise RuntimeError("OpenCascade could not cut the section solid.")
    if len(pieces) == 1:
        return pieces[0]
    return Compound(children=[Shape(piece) for piece in pieces]).wrapped


def wire_points(wire) -> list[tuple[float, float, float]]:
    points: list[tuple[float, float, float]] = []
    for edge in wire.order_edges():
        for index in range(HATCH_SAMPLES + 1):
            vector = edge.position_at(index / HATCH_SAMPLES)
            point = (float(vector.X), float(vector.Y), float(vector.Z))
            if not points or math.dist(point, points[-1]) > 1e-6:
                points.append(point)
    if len(points) > 1 and math.dist(points[0], points[-1]) < 1e-6:
        points.pop()
    return points


def section_hatch(shape, spec: dict) -> list[list[list[float]]]:
    section = spec["section"]
    if section is None:
        return []
    axis = (1.0, 0.0, 0.0) if section["axis"] == "x" else (0.0, 1.0, 0.0) if section["axis"] == "y" else (0.0, 0.0, 1.0)
    offset = section["offset"]
    normal = spec["normal"]
    x_direction = spec["x"]
    y_direction = unit(cross(normal, x_direction), (0, 0, -1))
    spacing = section["hatchSpacing"]
    hatch: list[list[list[float]]] = []

    explorer = TopExp_Explorer(shape, TopAbs_FACE)
    while explorer.More():
        face = Face(explorer.Current())
        face_normal = face.normal_at()
        center = face.center()
        face_normal_tuple = (float(face_normal.X), float(face_normal.Y), float(face_normal.Z))
        center_tuple = (float(center.X), float(center.Y), float(center.Z))
        if abs(dot(face_normal_tuple, axis)) > 0.999 and abs(dot(center_tuple, axis) - offset) < 1e-3:
            rings = []
            for wire in [face.outer_wire(), *face.inner_wires()]:
                points = wire_points(wire)
                if len(points) < 3:
                    continue
                rings.append(
                    [
                        (
                            dot(point, x_direction),
                            -dot(point, y_direction) if spec["flipY"] else dot(point, y_direction),
                        )
                        for point in points
                    ]
                )
            if not rings:
                explorer.Next()
                continue
            values = [v for ring in rings for _, v in ring]
            minimum = min(values)
            maximum = max(values)
            start = math.ceil((minimum + 1e-6) / spacing) * spacing
            v = start
            while v <= maximum:
                intersections = []
                for ring in rings:
                    for index in range(len(ring)):
                        u1, v1 = ring[index]
                        u2, v2 = ring[(index + 1) % len(ring)]
                        if (v1 <= v < v2) or (v2 <= v < v1):
                            t = (v - v1) / (v2 - v1)
                            intersections.append(u1 + t * (u2 - u1))
                intersections.sort()
                for index in range(0, len(intersections) - 1, 2):
                    if abs(intersections[index + 1] - intersections[index]) > 1e-6:
                        hatch.append(
                            [
                                [round(intersections[index], 5), round(v, 5)],
                                [round(intersections[index + 1], 5), round(v, 5)],
                            ]
                        )
                v += spacing
        explorer.Next()
    return hatch


def project_shape(shape, spec: dict, flip_y: bool):
    algorithm = HLRBRep_Algo()
    algorithm.Add(shape.wrapped if hasattr(shape, "wrapped") else shape)
    algorithm.Projector(
        HLRAlgo_Projector(gp_Ax2(gp_Pnt(0, 0, 0), gp_Dir(*spec["normal"]), gp_Dir(*spec["x"])))
    )
    algorithm.Update()
    algorithm.Hide()
    projector = HLRBRep_HLRToShape(algorithm)
    visible = component_paths(projector.VCompound(), flip_y)
    hidden = component_paths(projector.HCompound(), flip_y)
    visible_keys = {path_key(item) for item in visible}
    hidden = [item for item in hidden if path_key(item) not in visible_keys]
    return visible, hidden


def main() -> int:
    if len(sys.argv) not in (2, 3):
        print("usage: brep_hlr.py <step-or-brep> [view-specs-json]", file=sys.stderr)
        return 2
    path = os.path.abspath(sys.argv[1])
    if not os.path.isfile(path):
        print(f"file not found: {path}", file=sys.stderr)
        return 2
    raw_specs = DEFAULT_SPECS
    if len(sys.argv) == 3:
        try:
            raw_specs = json.loads(sys.argv[2])
        except json.JSONDecodeError as error:
            print(f"invalid view specs: {error}", file=sys.stderr)
            return 2
        if not isinstance(raw_specs, list) or not raw_specs:
            print("view specs must be a non-empty array", file=sys.stderr)
            return 2
    try:
        specs = [normalized_spec(item) for item in raw_specs]
    except (TypeError, ValueError) as error:
        print(f"invalid view spec: {error}", file=sys.stderr)
        return 2

    base_shape = load_shape(path)
    views: dict[str, dict] = {}
    for spec in specs:
        flip_y = spec["flipY"]
        shape = base_shape
        hatch: list[list[list[float]]] = []
        if spec["section"] is not None:
            shape = section_cut(base_shape, spec["section"])
            hatch = section_hatch(shape, spec)
        visible, hidden = project_shape(shape, spec, flip_y)
        xs = [point[0] for path in visible + hidden for point in path]
        ys = [point[1] for path in visible + hidden for point in path]
        bounds = {
            "minX": min(xs) if xs else 0.0,
            "maxX": max(xs) if xs else 0.0,
            "minY": min(ys) if ys else 0.0,
            "maxY": max(ys) if ys else 0.0,
            "width": (max(xs) - min(xs)) if xs else 0.0,
            "height": (max(ys) - min(ys)) if ys else 0.0,
        }
        views[spec["key"]] = {
            "visible": visible,
            "hidden": hidden,
            "hatch": hatch,
            "section": spec["section"] is not None,
            "bounds": bounds,
        }
    print(json.dumps({"format": "cadgo-hlr-v2", "views": views}, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
