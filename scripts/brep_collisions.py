#!/usr/bin/env python3
"""Pairwise exact B-Rep interference check for a solved Cadgo assembly.

Input: a STEP compound with one solid per assembly body, in body order.
Output: one JSON object with the per-pair distance, intersection volume and
status. Pairs connected by a mate are normally excluded by the caller because
hinge contact is intentional.
"""
from __future__ import annotations

import argparse
import json
import sys

from OCP.BRepAlgoAPI import BRepAlgoAPI_Common
from OCP.BRepExtrema import BRepExtrema_DistShapeShape
from OCP.BRepGProp import BRepGProp
from OCP.GProp import GProp_GProps
from OCP.IFSelect import IFSelect_RetDone
from OCP.STEPControl import STEPControl_Reader
from OCP.TopAbs import TopAbs_SOLID
from OCP.TopExp import TopExp_Explorer


def parse_pairs(raw: str | None) -> set[tuple[int, int]]:
    pairs: set[tuple[int, int]] = set()
    if not raw:
        return pairs
    for chunk in raw.split(","):
        if not chunk.strip():
            continue
        left, right = chunk.split(":")
        a, b = int(left), int(right)
        pairs.add((min(a, b), max(a, b)))
    return pairs


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("step")
    parser.add_argument("--ignore", default="", help="semicolon-free comma list of a:b solid indices")
    parser.add_argument("--tolerance", type=float, default=0.01, help="contact tolerance in mm")
    parser.add_argument("--volume-tolerance", type=float, default=0.001, help="minimum overlap volume in mm^3")
    args = parser.parse_args()

    reader = STEPControl_Reader()
    if reader.ReadFile(args.step) != IFSelect_RetDone:
        print(json.dumps({"ok": False, "error": "Could not read the STEP file."}))
        return 2
    reader.TransferRoots()
    shape = reader.OneShape()

    solids = []
    explorer = TopExp_Explorer(shape, TopAbs_SOLID)
    while explorer.More():
        solids.append(explorer.Current())
        explorer.Next()

    ignore = parse_pairs(args.ignore)
    pairs = []
    collisions = 0
    touching = 0
    for left in range(len(solids)):
        for right in range(left + 1, len(solids)):
            if (left, right) in ignore:
                continue
            distance = BRepExtrema_DistShapeShape(solids[left], solids[right])
            distance.Perform()
            gap = distance.Value() if distance.IsDone() else 0.0
            overlap = 0.0
            if gap <= args.tolerance:
                common = BRepAlgoAPI_Common(solids[left], solids[right])
                common.Build()
                if common.IsDone():
                    properties = GProp_GProps()
                    BRepGProp.VolumeProperties_s(common.Shape(), properties)
                    overlap = abs(properties.Mass())
            if overlap > args.volume_tolerance:
                status = "collision"
                collisions += 1
            elif gap <= args.tolerance:
                status = "touching"
                touching += 1
            else:
                status = "clear"
            pairs.append(
                {
                    "a": left,
                    "b": right,
                    "distance": round(gap, 6),
                    "overlap": round(overlap, 6),
                    "status": status,
                }
            )

    print(
        json.dumps(
            {
                "ok": True,
                "solidCount": len(solids),
                "ignoredPairs": sorted([list(pair) for pair in ignore]),
                "collisions": collisions,
                "touching": touching,
                "pairs": pairs,
            }
        )
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
