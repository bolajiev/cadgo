# Real CAD — B-Rep workbench

Cadgo now has two modelling tracks:

1. **Assembly studio** — local OpenSCAD WASM for fast parametric parts, joints, scenes and URDF/GLB export.
2. **Real CAD workbench** — OpenCascade B-Rep via Python **build123d 0.10**, producing real **STEP** parts, with a constrained sketch editor, editable feature timeline, STEP import, named parameters, an AI feature/script assistant and a browser GLB viewer.

The B-Rep workbench is Cadgo’s own UI and pipeline on top of OpenCascade. The constrained sketch solver is forked from FreeCAD’s PlaneGCS through [planegcs](https://github.com/Salusoft89/planegcs); the sketch editor started from [onlineCAD](https://github.com/boraiks/onlineCAD). Both forks and licenses are recorded in [Forks and solver provenance](forks.md).

![Constrained sketch editor](ui/brep-sketch.jpg)

## Open it

`/projects` → **Real CAD** → **New B-Rep project**, or go directly to `/brep`.

A new project starts with an editable timeline:

```text
1. Constrained sketch  80 × 50 mm rectangle, H/V constraints, 80/50 mm driving lengths, extrude 6 mm
2. Chamfer             outer edges, 2 mm
3. Hole pattern        2 × 2 through-holes, ⌀4.5 mm, 8 mm inset
```

Select a feature, change its dimensions in the left panel and press **Apply & rebuild**. Reorder or delete features, add a constrained sketch, box, cylinder, holes, fillet or chamfer, and rebuild. Every numeric field becomes a named top-level build123d parameter; the generated Python is visible under **Generated build123d source**. **Edit as script instead** converts the project to the full script editor.

## Constrained sketch editor

Open the base sketch and press **Edit constrained profile**.

- Drag vertices on the sketch canvas with 0.5 mm snapping.
- Select an edge and apply **horizontal** or **vertical**, or leave it free.
- Enter a **driving length** for the selected edge. The solver re-solves the closed profile.
- Set a **corner arc radius** applied to every polygon vertex (0 for sharp corners).
- Add, edit and remove **circular hole loops** with X, Y and radius fields; holes are cut through the extrusion.
- **Split edge** adds a vertex; **Delete vertex** removes one (minimum three).
- Presets: rectangle, L-bracket, hexagon and rounded flange.
- Set the extrusion height and add/cut operation, then **Apply profile & rebuild**.

The outer profile is one closed polygon of straight segments, 3–64 vertices. The browser sends the solved points, uniform corner radius and circular hole loops to the VPS. build123d creates `Polyline` → `make_face`, applies `fillet` for the corner arcs, subtracts `Circle` loops and extrudes the faces; OpenCascade validates the solid. The solver is FreeCAD’s PlaneGCS compiled to WebAssembly (`@salusoft89/planegcs`), not a hand-rolled relaxation loop. Conflicting constraints (for example, two different lengths on opposite sides of a rectangle), oversized corner radii, holes outside the profile and overlapping holes are rejected before a build.

![Mobile constrained sketch](ui/brep-sketch-mobile.jpg)

## STEP import

![Imported STEP with an added hole feature](ui/brep-imported.jpg)

**Import STEP** on `/brep` accepts `.step`, `.stp` and `.brep` (up to 50 MB). The file is copied into the project as `baseline.step` and becomes an `import_base` feature. Add holes, pockets (box/cylinder cuts), fillets or chamfers after it and rebuild. The original STEP is preserved and remains the first feature. This is the path for an existing supplier/exported part that needs new mounting holes or edge treatment.

## What is real

- **B-Rep kernel:** OpenCascade through build123d / OCP. Fillets, chamfers, booleans, exact cylindrical faces and STEP topology.
- **STEP output:** `ISO-10303-21` file per build, downloadable from the workbench.
- **Validation:** agentcad checks kernel validity, closed shells, manifold mesh, solid structure and advised face tolerances. The UI only says “valid B-Rep” when those checks pass.
- **Editable feature timeline:** constrained sketch, sketch/extrude (rectangle or circle), box, cylinder, through-hole pattern, fillet, chamfer and imported STEP base, with add/remove/reorder.
- **Constrained sketching:** FreeCAD PlaneGCS solver, draggable vertices, horizontal/vertical constraints, driving edge lengths, split/delete vertex, conflict detection and a solved polygon extruded to B-Rep.
- **Named parameters:** the timeline generator emits top-level numeric assignments; script-mode projects still show a parameter panel that writes values back into the script.
- **Build history:** every successful build is stored with version, dimensions, volume, face/edge counts and timestamp.
- **AI editing:** a build123d-specialised assistant receives the current timeline or script, parameters, build error and recent conversation. In feature mode it returns a complete revised timeline when the change fits, including new constrained-sketch points, constraints, driving lengths, corner arcs and circular holes. The VPS runs PlaneGCS on the returned sketch before generating STEP. If the request cannot be expressed as features, it returns a complete script instead.

## AI contract

In feature mode the assistant returns one of:

```json
{ "features": [ ...complete revised timeline... ], "summary": "one to three sentences" }
```

```json
{ "source": "...complete build123d script...", "summary": "one to three sentences" }
```

In script mode it returns the second form. Rules enforced by the prompt and server:

- complete timeline or build123d script, in build order, with one `show_object()` / `show_assembly()`;
- every driving dimension is named or lives in a feature value;
- constrained-sketch changes come back as points, H/V constraints, per-edge lengths, a corner radius and circular holes; the server solves the outer profile with PlaneGCS and validates arc/hole clearances, so the build never consumes stale points;
- current timeline/parameters are authoritative for relative edits (“20 mm wider” applies to the current value);
- no file, shell, network or dynamic imports;
- no manufacturing/tolerance claims.

The route stores the conversation with the project, so the workbench reopens with its history.

## Data and execution

Per project:

```text
.data/brep/<brep-id>/
  project.json          name, source, parameters, features, chat, latest, history
  agentcad.json         agentcad/build123d project manifest
  baseline.step         imported STEP base, when the project was imported
  model.py              the current generated or edited script
  vN_label/             STEP, GLB, STL, script and metrics per build
```

The API routes are under `/api/brep`. Every one requires the private VPS session. The build route writes `model.py`, runs the local `agentcad` CLI in that project directory with:

```text
agentcad run model.py --export glb,stl --no-preview --no-diff --no-view --no-daemon
```

and parses the JSON report for STEP/GLB/STL paths, dimensions, volume, faces, edges, triangles and validation.

**Execution isolation:** each build is forced to the project directory with `--no-daemon`; this prevents the agentcad daemon from routing a build to a different project. A conservative source allowlist rejects `os`, `sys`, `subprocess`, file/network access, `open(`, `eval(`, `exec(`, dunder access and non-build123d imports. Builds have a configurable timeout. This is a private single-user VPS service, not a public code sandbox; do not expose it on the public internet or on Vercel.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `CADGO_BREP` | auto | `off` disables the workbench; auto is on outside Vercel |
| `CADGO_BREP_DIR` | `.data/brep` | project and STEP history |
| `CADGO_AGENTCAD_BIN` | `/root/cad/.venv/bin/agentcad` | build123d/OpenCascade CLI |
| `CADGO_BREP_TIMEOUT_MS` | `120000` | hard build timeout |

The B-Rep workbench is disabled on Vercel because it needs a Python/OpenCascade runtime and server-side geometry execution.

## Limits

- The constrained sketch is one closed outer polygon of straight segments (3–64 vertices) plus circular holes. Corner arcs are a uniform radius at every vertex, not arbitrary arc entities between two edges. It does not yet support splines, construction geometry, multiple outer loops, per-corner radii or internal profiles beyond circular holes.
- The AI can rewrite the outer polygon, driving lengths, corner radius and circular holes, but it is still a language model: check the returned shape. The server rejects self-intersecting or conflicting profiles, oversized corner radii, holes outside the profile and overlapping holes rather than building stale points.
- The sketch constraint set is horizontal, vertical and per-edge driving length. Equal, tangent, angle, symmetry, point-on-line, projected edges and external references are not implemented yet.
- The simpler **Sketch & extrude** feature remains available for a dimensioned rectangle or circle.
- The timeline supports the listed feature kinds only. Anything outside them requires **Edit as script instead**.
- STEP import creates a preserved base solid. It does not reconstruct an editable feature tree from the imported model’s history.
- No drawing sheets, assembly mates or kinematics in the B-Rep workbench; the assembly studio handles joints/URDF for the OpenSCAD track.
- One AI edit produces one complete timeline or script revision. It is not yet a multi-tool agent that can inspect topology, measure, patch a face and re-render in a loop.
- First build can take ~20–45 seconds on CPU; later builds are typically ~20 seconds.
- Server-side execution is intentionally private to this VPS.

## Next, in order

1. **Arbitrary arcs and splines** between edges, multiple outer loops and per-corner radii.
2. **More constraints:** equal, angle, tangent, symmetry, point-on-line and projected edges.
3. **More feature kinds:** pocket, slot, counterbore, shell, pattern and mirror.
4. **Assembly mates** in B-Rep, separate from the OpenSCAD URDF track.
5. **Tool-using B-Rep agent** that can measure faces, select topology and verify each feature.
6. **Drawing sheets** and tolerance annotations once the solid workflow is complete.

## Sources

- SolidCraft (benchmark): <https://solidcraft.io/features> and <https://github.com/tangency-labs/solidcraft>
- onlineCAD (MIT sketch editor fork): <https://github.com/boraiks/onlineCAD>
- FreeCAD PlaneGCS / planegcs (LGPL solver): <https://github.com/Salusoft89/planegcs>
- Cadgo forks: <https://github.com/bolajiev/onlineCAD> and <https://github.com/bolajiev/planegcs>
- build123d: <https://build123d.readthedocs.io/>
- Open Cascade: <https://dev.opencascade.org/>
