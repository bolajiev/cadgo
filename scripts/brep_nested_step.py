#!/usr/bin/env python3
"""Write a nested STEP assembly from a flat solved Cadgo STEP compound.

The flat STEP supplies one placed solid per body in body order. This script
rebuilds those solids inside an XCAF document with named subassembly labels,
then writes a STEP AP214 file that preserves the component hierarchy.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from OCP.IFSelect import IFSelect_RetDone
from OCP.STEPCAFControl import STEPCAFControl_Reader, STEPCAFControl_Writer
from OCP.STEPControl import STEPControl_AsIs, STEPControl_Reader
from OCP.TCollection import TCollection_ExtendedString
from OCP.TDataStd import TDataStd_Name
from OCP.TDF import TDF_Label, TDF_LabelSequence
from OCP.TDocStd import TDocStd_Document
from OCP.TopAbs import TopAbs_SOLID
from OCP.TopExp import TopExp_Explorer
from OCP.TopLoc import TopLoc_Location
from OCP.XCAFApp import XCAFApp_Application
from OCP.XCAFDoc import XCAFDoc_DocumentTool


def set_name(label: TDF_Label, name: str) -> None:
    TDataStd_Name.Set_s(label, TCollection_ExtendedString(name))


def get_name(label: TDF_Label) -> str:
    attribute = TDataStd_Name()
    if label.FindAttribute(TDataStd_Name.GetID_s(), attribute):
        return attribute.Get().ToExtString()
    return ""


def read_solids(path: str) -> list:
    reader = STEPControl_Reader()
    if reader.ReadFile(path) != IFSelect_RetDone:
        raise RuntimeError("Could not read the flat STEP file.")
    reader.TransferRoots()
    solids = []
    explorer = TopExp_Explorer(reader.OneShape(), TopAbs_SOLID)
    while explorer.More():
        solids.append(explorer.Current())
        explorer.Next()
    return solids


def read_hierarchy(path: str) -> list[dict]:
    app = XCAFApp_Application.GetApplication_s()
    doc = TDocStd_Document(TCollection_ExtendedString("XmlXCAF"))
    app.InitDocument(doc)
    reader = STEPCAFControl_Reader()
    reader.SetNameMode(True)
    if reader.ReadFile(path) != IFSelect_RetDone:
        raise RuntimeError("Could not re-read the nested STEP file.")
    if not reader.Transfer(doc):
        raise RuntimeError("Could not transfer the nested STEP document.")
    shape_tool = XCAFDoc_DocumentTool.ShapeTool_s(doc.Main())
    hierarchy: list[dict] = []

    def walk(label: TDF_Label, depth: int) -> None:
        hierarchy.append({"name": get_name(label), "depth": depth})
        components = TDF_LabelSequence()
        if not shape_tool.GetComponents_s(label, components):
            return
        for index in range(1, components.Length() + 1):
            component = components.Value(index)
            referred = TDF_Label()
            if shape_tool.GetReferredShape_s(component, referred):
                walk(referred, depth + 1)
            else:
                walk(component, depth + 1)

    roots = TDF_LabelSequence()
    shape_tool.GetFreeShapes(roots)
    for index in range(1, roots.Length() + 1):
        walk(roots.Value(index), 0)
    return hierarchy


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--step", required=True, help="flat solved STEP compound")
    parser.add_argument("--output", required=True, help="nested STEP output")
    parser.add_argument("--spec", required=True, help="JSON group/body hierarchy")
    args = parser.parse_args()

    try:
        spec = json.loads(Path(args.spec).read_text(encoding="utf-8"))
        solids = read_solids(args.step)
        bodies = spec.get("bodies") or []
        groups = spec.get("groups") or []
        if len(solids) != len(bodies):
            raise RuntimeError(
                f"The STEP has {len(solids)} solids but the hierarchy describes {len(bodies)} bodies."
            )

        app = XCAFApp_Application.GetApplication_s()
        doc = TDocStd_Document(TCollection_ExtendedString("XmlXCAF"))
        app.InitDocument(doc)
        shape_tool = XCAFDoc_DocumentTool.ShapeTool_s(doc.Main())
        location = TopLoc_Location()

        root = shape_tool.NewShape()
        set_name(root, str(spec.get("name") or "Cadgo assembly"))

        group_labels: dict[str, TDF_Label] = {}
        for group in groups:
            label = shape_tool.NewShape()
            set_name(label, str(group.get("name") or group.get("id") or "Subassembly"))
            group_labels[str(group["id"])] = label

        group_by_id = {str(group["id"]): group for group in groups}

        def group_depth(group: dict) -> int:
            depth = 0
            current = group
            seen: set[str] = set()
            while current.get("parent"):
                if current["id"] in seen:
                    raise RuntimeError("The subassembly hierarchy contains a cycle.")
                seen.add(current["id"])
                current = group_by_id.get(str(current["parent"]))
                if current is None:
                    raise RuntimeError(f"Unknown parent subassembly {group.get('parent')}.")
                depth += 1
            return depth

        for group in sorted(groups, key=group_depth):
            group_id = str(group["id"])
            parent_id = str(group.get("parent") or "")
            parent_label = group_labels.get(parent_id) if parent_id else root
            if parent_label is None:
                raise RuntimeError(f"Unknown parent subassembly {parent_id}.")
            shape_tool.AddComponent(parent_label, group_labels[group_id], location)

        for body, solid in zip(bodies, solids):
            label = shape_tool.AddShape(solid)
            set_name(label, str(body.get("name") or body.get("id") or "Body"))
            group_id = str(body.get("group") or "")
            parent_label = group_labels.get(group_id) if group_id else root
            if parent_label is None:
                raise RuntimeError(f"Unknown subassembly {group_id} for body {body.get('id')}.")
            shape_tool.AddComponent(parent_label, label, location)

        shape_tool.UpdateAssemblies()
        writer = STEPCAFControl_Writer()
        writer.SetNameMode(True)
        if not writer.Transfer(doc, STEPControl_AsIs):
            raise RuntimeError("Could not transfer the nested assembly to STEP.")
        if writer.Write(args.output) != IFSelect_RetDone:
            raise RuntimeError("Could not write the nested STEP file.")

        hierarchy = read_hierarchy(args.output)
        print(
            json.dumps(
                {
                    "ok": True,
                    "output": args.output,
                    "solidCount": len(solids),
                    "groupCount": len(groups),
                    "hierarchy": hierarchy,
                }
            )
        )
        return 0
    except Exception as exc:  # noqa: BLE001 - the CLI must return machine-readable errors
        print(json.dumps({"ok": False, "error": str(exc)}))
        return 1


if __name__ == "__main__":
    sys.exit(main())
