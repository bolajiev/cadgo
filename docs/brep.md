# Real CAD — B-Rep workbench

Cadgo now has two modelling tracks:

1. **Assembly studio** — local OpenSCAD WASM for fast parametric parts, joints, scenes and URDF/GLB export.
2. **Real CAD workbench** — OpenCascade B-Rep via Python **build123d 0.10**, producing real **STEP** parts, with named parameters, an AI script assistant and a browser GLB viewer.

The B-Rep workbench is the answer to “this is not real CAD”. It is not a fork of SolidCraft’s Rust UI; it integrates the same class of kernel (OpenCascade) into Cadgo so the existing auth, project library and AI stay intact.

## Open it

`/projects` → **Real CAD** → **New B-Rep project**, or go directly to `/brep`.

The starter is a parametric mounting bracket with filleted corners and four through-holes. Open it, change `width` from 60 to 90 and press **Rebuild with parameters**. The result is a new STEP solid, not a remeshed triangle blob.

## What is real

- **B-Rep kernel:** OpenCascade through build123d / OCP. Fillets, chamfers, booleans, exact cylindrical faces and STEP topology.
- **STEP output:** `ISO-10303-21` file per build, downloadable from the workbench.
- **Validation:** agentcad checks kernel validity, closed shells, manifold mesh, solid structure and advised face tolerances. The UI only says “valid B-Rep” when those checks pass.
- **Named parameters:** top-level numeric assignments such as `width = 60.0  # [30:160]`. The parameter panel writes the value back into the script, then rebuilds.
- **Build history:** every successful build is stored with version, dimensions, volume, face/edge counts and timestamp.
- **AI editing:** a build123d-specialised assistant receives the current parameters, script, build error and recent conversation. It returns a complete revised script; the VPS validates and rebuilds it.

## Data and execution

Per project:

```text
.data/brep/<brep-id>/
  project.json          name, source, parameters, chat, latest, history
  agentcad.json         agentcad/build123d project manifest
  model.py              the current script
  vN_label/             STEP, GLB, STL, script and metrics per build
```

The API routes are under `/api/brep`. Every one requires the private VPS session. The build route writes `model.py`, runs the local `agentcad` CLI in that project directory with:

```text
agentcad run model.py --export glb,stl --no-preview --no-diff --no-view --no-daemon
```

and parses the JSON report for STEP/GLB/STL paths, dimensions, volume, faces, edges, triangles and validation.

**Execution isolation:** each build is forced to the project directory with `--no-daemon`; this prevents the agentcad daemon from routing a build to a different project. A conservative source allowlist rejects `os`, `sys`, `subprocess`, file/network access, `open(`, `eval(`, `exec(`, dunder access and non-build123d imports. Builds have a configurable timeout. This is a private single-user VPS service, not a public code sandbox; do not expose it on the public internet or on Vercel.

## AI contract

The B-Rep assistant returns only:

```json
{ "source": "...complete build123d script...", "summary": "one to three sentences" }
```

Rules enforced by the prompt and server:

- complete build123d script with one `show_object()` / `show_assembly()`;
- every driving dimension is a named top-level numeric parameter;
- current parameters are authoritative for relative edits (“20 mm wider” applies to the current value);
- no file, shell, network or dynamic imports;
- no manufacturing/tolerance claims.

The route stores the conversation with the project, so the workbench reopens with its history.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `CADGO_BREP` | auto | `off` disables the workbench; auto is on outside Vercel |
| `CADGO_BREP_DIR` | `.data/brep` | project and STEP history |
| `CADGO_AGENTCAD_BIN` | `/root/cad/.venv/bin/agentcad` | build123d/OpenCascade CLI |
| `CADGO_BREP_TIMEOUT_MS` | `120000` | hard build timeout |

The B-Rep workbench is disabled on Vercel because it needs a Python/OpenCascade runtime and server-side geometry execution.

## Limits

- No 2D sketch solver, constraints, drawing sheets or feature-tree editor yet. The editable unit is the build123d script plus parameters; the timeline is build history, not a SolidWorks-style feature tree.
- No STEP import yet. STEP export is real.
- No assembly mates or kinematics in the B-Rep workbench; the assembly studio handles joints/URDF for the OpenSCAD track.
- One AI edit produces one complete script revision. It is not yet a multi-tool agent that can inspect topology, measure, patch a face and re-render in a loop.
- First build can take ~20–45 seconds on CPU; later builds are typically ~20 seconds.
- Server-side execution is intentionally private to this VPS.

## Next, in order

1. **STEP import as a base feature**, then sketches/bores/pockets on top.
2. **Feature timeline** with editable operations, not a flat script.
3. **2D sketch + constraint solver** and dimension-driven profiles.
4. **Assembly mates** in B-Rep, separate from the OpenSCAD URDF track.
5. **Tool-using B-Rep agent** that can measure faces, select topology and verify each feature.

## Sources

- SolidCraft (benchmark): <https://solidcraft.io/features> and <https://github.com/tangency-labs/solidcraft>
- build123d: <https://build123d.readthedocs.io/>
- Open Cascade: <https://dev.opencascade.org/>
