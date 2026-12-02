"""Project a STEP/BREP file into visible/hidden 2D edge polylines.

Cadgo calls this from the private VPS drawing service. The output is JSON on
stdout; diagnostics go to stderr. Coordinates are millimetres in the
projection plane, with front-view Y flipped so page Y points up.
"""
from __future__ import annotations

import json
import math
import os
import sys

from build123d import Edge, import_brep, import_step
from OCP.HLRAlgo import HLRAlgo_Projector
from OCP.HLRBRep import HLRBRep_Algo, HLRBRep_HLRToShape
from OCP.TopAbs import TopAbs_EDGE
from OCP.TopExp import TopExp_Explorer
from OCP.gp import gp_Ax2, gp_Dir, gp_Pnt

MAX_EDGES = 2000
SAMPLES = 32

VIEWS = {
    "front": {"normal": (0, 1, 0), "x": (1, 0, 0), "flip_y": True},
    "top": {"normal": (0, 0, 1), "x": (1, 0, 0), "flip_y": False},
    "right": {"normal": (1, 0, 0), "x": (0, 1, 0), "flip_y": False},
}


def load_shape(path: str):
    if path.lower().endswith(".brep"):
        return import_brep(path)
    return import_step(path)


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
        if len(points) >= 2 and math.hypot(points[-1][0] - points[0][0], points[-1][1] - points[0][1]) >= 1e-6:
            paths.append(points)
        elif len(points) >= 2:
            paths.append(points)
        explorer.Next()
    return paths


def path_key(path: list[list[float]]) -> tuple:
    return tuple((round(x, 3), round(y, 3)) for x, y in path)


def main() -> int:
    if len(sys.argv) != 2:
        print("usage: brep_hlr.py <step-or-brep>", file=sys.stderr)
        return 2
    path = os.path.abspath(sys.argv[1])
    if not os.path.isfile(path):
        print(f"file not found: {path}", file=sys.stderr)
        return 2
    shape = load_shape(path)
    views: dict[str, dict] = {}
    for name, config in VIEWS.items():
        normal = gp_Dir(*config["normal"])
        x_direction = gp_Dir(*config["x"])
        algorithm = HLRBRep_Algo()
        algorithm.Add(shape.wrapped)
        algorithm.Projector(HLRAlgo_Projector(gp_Ax2(gp_Pnt(0, 0, 0), normal, x_direction)))
        algorithm.Update()
        algorithm.Hide()
        projector = HLRBRep_HLRToShape(algorithm)
        visible = component_paths(projector.VCompound(), config["flip_y"])
        hidden = component_paths(projector.HCompound(), config["flip_y"])
        visible_keys = {path_key(item) for item in visible}
        hidden = [item for item in hidden if path_key(item) not in visible_keys]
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
        views[name] = {"visible": visible, "hidden": hidden, "bounds": bounds}
    print(json.dumps({"format": "cadgo-hlr-v1", "views": views}, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
