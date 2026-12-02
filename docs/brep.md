# Real CAD — B-Rep workbench

Cadgo now has two modelling tracks:

1. **Assembly studio** — local OpenSCAD WASM for fast parametric parts, joints, scenes and URDF/GLB export.
2. **Real CAD workbench** — OpenCascade B-Rep via Python **build123d 0.10**, producing real **STEP** parts, with a constrained sketch editor, editable feature timeline, STEP import, named parameters, an AI feature/script assistant and a browser GLB viewer.

The B-Rep workbench is Cadgo’s own UI and pipeline on top of OpenCascade. The constrained sketch solver is forked from FreeCAD’s PlaneGCS through [planegcs](https://github.com/Salusoft89/planegcs); the sketch editor started from [onlineCAD](https://github.com/boraiks/onlineCAD). Both forks and licenses are recorded in [Forks and solver provenance](forks.md).

![Constrained sketch editor](ui/brep-sketch.jpg)

![Line and arc entity sketch](ui/brep-entities.jpg)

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

## Assembly mates

![Multi-body assembly with four simultaneous coincident, concentric and distance mates](ui/brep-assembly-editor.jpg)

A multi-body assembly is a normal part of the feature timeline:

1. Add one **Assembly body** feature per part. A body can be a **Box**, a **Cylinder**, or an **imported STEP** part. Give it a short unique body id, dimensions and an initial X/Y/Z. For a cylinder, width is the diameter. For an imported part, choose **Imported STEP**, then **Upload** a `.step`, `.stp` or `.brep` file or pick an existing project asset. Uploaded files stay with the project. Width, depth and height are the declared anchor dimensions for the imported body.
2. Add one **Assembly mates** feature after all bodies. Add each mate and choose its two bodies and anchors:
   - **Concentric** aligns two axes. You can keep the named Z axis or press **Pick** and choose a measured cylindrical face or edge.
   - **Coincident faces** aligns two planar faces; choose the named faces or press **Pick** on each anchor.
   - **Face distance** is the same planar pair with a positive gap in millimetres.
   - **Coordinate frame · 6-DoF** aligns the full frame of two picked planar faces: origin, outward normal and in-plane secondary direction. Non-parallel faces are rotated into place, so this mate fixes all six degrees of freedom.
3. **Pick** opens real topology in the viewer. The server measures faces and edges from the actual STEP with `agentcad measure --features` and positions a marker at each face centroid or edge midpoint. Green markers are faces, orange markers are edges. The pick list is an accessible alternative to clicking the marker in the 3D view.
4. Press **Apply & rebuild**. The picked face/edge ID, local point, normal/axis and in-plane secondary direction are stored in the mates JSON. Every body placement carries a quaternion. Plane and axis mates rotate bodies until the picked normals/axes align, then translate them; 6-DoF frame mates align both frame directions and the origin. The server rejects a missing body, self-mate, oversized bore, bad anchor geometry or over-constrained combination. OpenCascade then validates every solid and writes one STEP compound with each body preserved as an independent solid. The generated source uses explicit `rotate(Axis.X/Y/Z, …)` calls followed by `translate(...)`, so the STEP keeps exact geometry and volume.

The first body is fixed. Every other body is moved by the solved mates; a body's initial X/Y/Z is its start position and its initial rotation is identity. A picked planar face stores a body-local point, outward normal and in-plane secondary direction; a cylindrical face stores an axis point, direction and radius; an edge stores a point and direction. The solver consumes those anchors directly, so a picked side face can drive an X-distance, a picked vertical edge can centre a boss, and a frame mate can stand a block on a face whose normal was perpendicular. Picked anchors are tied to the current body geometry; re-pick after changing a body's shape, dimensions or STEP file. The editor shows the generated build123d source, and the AI contract preserves picked anchors when it rewrites a timeline. For a quick base-and-pin pair, the older **Two-body assembly** preset remains available; it is not required for general assemblies.

![Real face and edge markers from OpenCascade topology](ui/brep-topology-picker.jpg)

![Picked-face assembly with a picked edge axis](ui/brep-picked-assembly.jpg)

![6-DoF frame picking with non-parallel planar faces](ui/brep-frame-picker.jpg)

![Block stood vertically and boss rotated horizontally by 6-DoF frame mates](ui/brep-frame-assembly.jpg)

![Per-body STEP upload and asset picker](ui/brep-upload-picker.jpg)

![Two uploaded STEP bodies placed on a base by four mates](ui/brep-uploaded-assembly.jpg)

![Three-body assembly with an imported STEP cap](ui/brep-assembly.jpg)

## Line / arc / spline / circle entity sketch

The **Line / arc / spline sketch** feature is a direct-manipulation entity canvas, not a polygon with a fillet parameter:

- **Line** tools: click points to draw and drag endpoint handles.
- **Three-point arcs**: click start, mid and end; drag any of the three handles.
- **Splines**: click 2–16 points and press **Finish spline**. Spline endpoints are wired into the loop; interior points are editable handles.
- **Circles**: click centre and edge; drag the centre or radius handle.
- Multiple **outer** loops are unioned; multiple **hole** loops are subtracted.
- Loop endpoints are wired with coincident constraints.
- **Tangent** constraints support line/arc, line/circle, arc/arc, circle/circle and circle/arc.
- **Equal** constraints support line lengths and arc/circle radii.
- **Per-corner radii** at selected segment starts, including different radii on different corners.
- **Angle** constraints between two lines and **point symmetry** about the sketch origin.
- **Horizontal**, **vertical**, **length** and **radius** dimensions are added from the selection panel.
- FreeCAD PlaneGCS solves the whole graph on the VPS before build123d emits STEP.

Open **Edit line / arc sketch** for the canvas, tool bar, per-corner radius field and constraint panel. The AI can author or rewrite the same loops and constraints; for example, a dog-bone request returns a capsule outer loop with two explicit semicircular arcs, a second circular outer lug and a circular hole. The browser test draws a capsule from scratch with line and three-point-arc tools, adds a circular hole, drags its centre, sets its radius and adds horizontal constraints before rebuilding. A second browser test creates a curved spline lever with two per-corner radii, a 90° angle and point symmetry, changes a corner radius from 8 to 10 mm and rebuilds a valid STEP.

## What is real

- **B-Rep kernel:** OpenCascade through build123d / OCP. Fillets, chamfers, booleans, exact cylindrical faces and STEP topology.
- **STEP output:** `ISO-10303-21` file per build, downloadable from the workbench.
- **Validation:** agentcad checks kernel validity, closed shells, manifold mesh, solid structure and advised face tolerances. The UI only says “valid B-Rep” when those checks pass.
- **Editable feature timeline:** constrained sketch, sketch/extrude (rectangle or circle), box, cylinder, shell, revolve, linear/circular pattern, through-hole pattern, fillet, chamfer and imported STEP base, with add/remove/reorder.
- **Constrained sketching:** FreeCAD PlaneGCS solver, draggable vertices, horizontal/vertical constraints, driving edge lengths, split/delete vertex, conflict detection and a solved polygon extruded to B-Rep.
- **Entity sketching:** line, three-point arc, spline and circle primitives; multiple outer/hole loops; per-corner radii; coincident, tangent, equal, radius, length, angle and point-symmetry constraints solved by PlaneGCS before STEP generation.
- **Named parameters:** the timeline generator emits top-level numeric assignments; script-mode projects still show a parameter panel that writes values back into the script.
- **Shell:** hollow the current body with a wall thickness and open top, bottom, both or a closed cavity.
- **Revolve:** revolve a rectangular XZ profile around Z with a configurable axis offset and angle.
- **Pattern:** repeat the current body linearly or circularly, then union the copies.
- **Multi-body assembly:** add named `body` features for boxes, cylinders or uploaded STEP parts, then one `mates` feature with any number of coincident, distance, concentric and 6-DoF frame mates. The first body is fixed; the solver rotates and translates the others, rejects impossible or over-constrained combinations, and exports every body as an independent solid in one STEP compound. Pick planar faces, cylindrical faces or edges through the viewer; anchors store exact body-local topology and planar frames. The older two-body base/pin `assembly` feature remains as a one-click preset and for existing projects. Imported STEP bodies use declared width/depth/height as their anchor dimensions; the STEP file is uploaded per body and stored with the project.
- **Build history:** every successful build is stored with version, dimensions, volume, face/edge counts and timestamp.
- **AI editing:** a build123d-specialised assistant receives the current timeline or script, parameters, build error and recent conversation. In feature mode it returns a complete revised timeline when the change fits, including new constrained-sketch points, constraints, driving lengths, corner arcs and circular holes, or full line/arc/spline/circle entity loops with per-corner radii and tangent/equal/radius/angle/symmetry constraints. The VPS runs PlaneGCS on the returned sketch before generating STEP. If the request cannot be expressed as features, it returns a complete script instead.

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
- constrained-sketch changes come back as points, H/V constraints, per-edge lengths, a corner radius and circular holes; entity-sketch changes come back as line/arc/spline/circle loops plus per-corner radii and tangent/equal/radius/angle/symmetry constraints. The server solves both with PlaneGCS before the build, so STEP never consumes stale geometry;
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
  uploaded-*.step       per-body STEP assets uploaded from the assembly editor
  model.py              the current generated or edited script
  vN_label/             STEP, GLB, STL, script and metrics per build
```

The API routes are under `/api/brep`, including `/api/brep/<id>/assets` for project STEP assets and `/api/brep/<id>/topology` for measured face/edge topology. Every one requires the private VPS session. The build route writes `model.py`, runs the local `agentcad` CLI in that project directory with:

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

- The visual constrained sketch is one closed outer polygon of straight segments (3–64 vertices) plus circular holes. Corner arcs are a uniform radius at every vertex, not arbitrary arc entities. Use the line/arc entity sketch when explicit arcs or multiple outer loops are needed.
- The line/arc/spline entity sketch is a direct canvas with splines, per-corner radii, tangent/equal/radius/length/angle/point-symmetry constraints. It does not yet support construction geometry or drawing sheets.
- The AI can rewrite the outer polygon, driving lengths, corner radius, circular holes, spline entities and the entity constraints, but it is still a language model: check the returned shape. The server rejects self-intersecting or conflicting profiles, oversized corner radii, per-corner radii at spline endpoints, holes outside the profile and overlapping holes rather than building stale points.
- The visual constrained sketch's constraint set is horizontal, vertical and per-edge driving length; the entity sketch adds tangent, equal, radius, angle and point-symmetry constraints. Point-on-line, projected edges and external references are not implemented yet.
- The simpler **Sketch & extrude** feature remains available for a dimensioned rectangle or circle.
- The timeline supports the listed feature kinds only. Anything outside them requires **Edit as script instead**.
- STEP import creates a preserved base solid. It does not reconstruct an editable feature tree from the imported model’s history.
- No drawing sheets or kinematics in the B-Rep workbench. The body/mates solver rotates and translates from picked or named face/axis anchors, but it is a sequential projection solver with one mates node, not a global nonlinear constraint graph. 6-DoF frame spin comes from a deterministic secondary direction derived from the picked face bbox; circular edges from imported STEP files are not all selectable because their centre is not exposed. Picked anchors are not automatically revalidated when a body is reshaped; re-pick them after geometry changes. STEP assets are uploaded per body and remain project files; there is no external asset library. The assembly studio handles joints/URDF for the OpenSCAD track.
- Patterns repeat the current body; they are not yet a feature-tree pattern that selects an earlier feature and instances only that operation. Shell openings are selected by top/bottom axis, not an arbitrary face pick. The assembly solver places named bodies with one mates feature; it has no mate limits, sub-assembly graph or kinematic simulation.
- One AI edit produces one complete timeline or script revision. It is not yet a multi-tool agent that can inspect topology, measure, patch a face and re-render in a loop.
- First build can take ~20–45 seconds on CPU; later builds are typically ~20 seconds.
- Server-side execution is intentionally private to this VPS.

## Next, in order

1. **Construction geometry, projected edges and point-on-line/symmetry-axis constraints**.
2. **More feature kinds:** pocket, slot, counterbore, mirror and feature-level patterns.
3. **Richer assembly mates:** a global nonlinear constraint graph, mate limits, sub-assemblies and kinematic simulation, separate from the OpenSCAD URDF track.
4. **Tool-using B-Rep agent** that can inspect topology, pick frames, measure the result and iterate autonomously.
5. **Drawing sheets** and tolerance annotations once the solid workflow is complete.

## Sources

- SolidCraft (benchmark): <https://solidcraft.io/features> and <https://github.com/tangency-labs/solidcraft>
- onlineCAD (MIT sketch editor fork): <https://github.com/boraiks/onlineCAD>
- FreeCAD PlaneGCS / planegcs (LGPL solver): <https://github.com/Salusoft89/planegcs>
- Cadgo forks: <https://github.com/bolajiev/onlineCAD> and <https://github.com/bolajiev/planegcs>
- build123d: <https://build123d.readthedocs.io/>
- Open Cascade: <https://dev.opencascade.org/>
