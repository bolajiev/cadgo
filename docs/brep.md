# Real CAD — B-Rep workbench

Cadgo now has two modelling tracks:

1. **Assembly studio** — local OpenSCAD WASM for fast parametric parts, joints, scenes and URDF/GLB export.
2. **Real CAD workbench** — OpenCascade B-Rep via Python **build123d 0.10**, producing real **STEP** parts, with an editable feature timeline, STEP import, named parameters, an AI feature/script assistant and a browser GLB viewer.

The B-Rep workbench is the answer to “this is not real CAD”. It is not a fork of SolidCraft’s Rust UI; it integrates the same class of kernel (OpenCascade) into Cadgo so the existing auth, project library and AI stay intact.

![Feature timeline](ui/brep-features.jpg)

## Open it

`/projects` → **Real CAD** → **New B-Rep project**, or go directly to `/brep`.

A new project starts with an editable timeline:

```text
1. Sketch & extrude   rectangle 60 × 40 × 6 mm, R6, add material
2. Chamfer            outer edges, 2 mm
3. Hole pattern       2 × 2 through-holes, ⌀4.5 mm, 8 mm inset
```

Select a feature, change its dimensions in the left panel and press **Apply & rebuild**. Reorder or delete features, add a box, cylinder, holes, fillet or chamfer, and rebuild. Every numeric field becomes a named top-level build123d parameter; the generated Python is visible under **Generated build123d source**. **Edit as script instead** converts the project to the full script editor.

## STEP import

![Imported STEP with an added hole feature](ui/brep-imported.jpg)

**Import STEP** on `/brep` accepts `.step`, `.stp` and `.brep` (up to 50 MB). The file is copied into the project as `baseline.step` and becomes an `import_base` feature. Add holes, pockets (box/cylinder cuts), fillets or chamfers after it and rebuild. The original STEP is preserved and remains the first feature. This is the path for an existing supplier/exported part that needs new mounting holes or edge treatment.

## What is real

- **B-Rep kernel:** OpenCascade through build123d / OCP. Fillets, chamfers, booleans, exact cylindrical faces and STEP topology.
- **STEP output:** `ISO-10303-21` file per build, downloadable from the workbench.
- **Validation:** agentcad checks kernel validity, closed shells, manifold mesh, solid structure and advised face tolerances. The UI only says “valid B-Rep” when those checks pass.
- **Editable feature timeline:** sketch/extrude (rectangle or circle), box, cylinder, through-hole pattern, fillet, chamfer and imported STEP base, with add/remove/reorder.
- **Named parameters:** the timeline generator emits top-level numeric assignments; script-mode projects still show a parameter panel that writes values back into the script.
- **Build history:** every successful build is stored with version, dimensions, volume, face/edge counts and timestamp.
- **AI editing:** a build123d-specialised assistant receives the current timeline or script, parameters, build error and recent conversation. In feature mode it returns a complete revised timeline when the change fits; otherwise it returns a complete script. The VPS validates and rebuilds either form.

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

- The sketch feature is a **dimensioned rectangle or circle profile**, not a freeform 2D sketch with a constraint solver. There are no lines, arcs, coincident/tangent constraints or drawing sheets yet.
- The timeline supports the listed feature kinds only. Anything outside them requires **Edit as script instead**.
- STEP import creates a preserved base solid. It does not reconstruct an editable feature tree from the imported model’s history.
- No assembly mates or kinematics in the B-Rep workbench; the assembly studio handles joints/URDF for the OpenSCAD track.
- One AI edit produces one complete timeline or script revision. It is not yet a multi-tool agent that can inspect topology, measure, patch a face and re-render in a loop.
- First build can take ~20–45 seconds on CPU; later builds are typically ~20 seconds.
- Server-side execution is intentionally private to this VPS.

## Next, in order

1. **2D sketch + constraint solver** with lines, arcs, dimensions and profile selection.
2. **More feature kinds:** pocket, slot, counterbore, shell, pattern and mirror.
3. **Assembly mates** in B-Rep, separate from the OpenSCAD URDF track.
4. **Tool-using B-Rep agent** that can measure faces, select topology and verify each feature.
5. **Drawing sheets** and tolerance annotations once the solid workflow is complete.

## Sources

- SolidCraft (benchmark): <https://solidcraft.io/features> and <https://github.com/tangency-labs/solidcraft>
- build123d: <https://build123d.readthedocs.io/>
- Open Cascade: <https://dev.opencascade.org/>
