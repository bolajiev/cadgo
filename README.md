# Cadgo

**Describe a part or scene. Get editable 3D.**

Cadgo is an AI CAD workspace for mechanical parts, robots and concept scenes. It has two real tracks: a parametric **Assembly Studio** with OpenSCAD, joints, drivers, URDF and GLB; and a **Real CAD B-Rep workbench** using OpenCascade/build123d with an editable feature timeline, STEP import and STEP export. A plain-language brief becomes editable geometry, not a frozen mesh.

[Live studio](https://cadgo-3d.vercel.app/studio) · [Landing page](https://cadgo-3d.vercel.app/) · [50-second demo](https://youtu.be/6aKCK4-1P20?feature=shared) · [Repository](https://github.com/bolajiev/cadgo)

[![Cadgo assembly studio](docs/studio.png)](https://cadgo-3d.vercel.app/studio)

## Demo

[Watch the 50-second FlexStand build](https://youtu.be/6aKCK4-1P20?feature=shared) — a real agent build, speed-ramped and edited for time. It covers the build, refinement, editable parameters, print check and driver showcase. The physical print is still pending and is labelled as such.

Earlier humanoid backup: [`docs/cadgo-demo.mp4`](docs/cadgo-demo.mp4).

## Why Cadgo

Most AI 3D tools stop at a pretty mesh. Cadgo keeps the model editable:

- **Real parametric geometry** — the agent writes OpenSCAD source with named top-level dimensions, not a one-off voxel or image.
- **Two kernels** — OpenSCAD WebAssembly for fast assembly editing in the browser; an optional private-VPS OpenCascade/build123d workbench for exact B-Rep STEP.
- **One assembly graph** — parts, instances, groups, transforms, joints and drivers share the same document model for mechanical assemblies and concept scenes.
- **Edit while the agent works** — select a part, change a dimension, move it, hide it or edit its source while the agent continues. Revisions prevent silent conflicts.
- **Standard outputs** — STL, Part STLs, Scene GLB with driver clips, editable SCAD, `.cadgo.json` and share links.

## Features

### Agent and modelling
- DeepSeek V4.1 Flash agent with tool calling, optional reference images and inspection renders.
- Creates and edits definitions, instances, groups, joints and drivers.
- Writes editable OpenSCAD source with named parameters and keeps dimensions in the inspector.
- Compiles, inspects orthographic views and corrects compile or geometry errors.
- Optional guarded web research for standards, fasteners, printer volumes and material data, with sources shown in the transcript.
- **MCP server** so OpenCode or another MCP client can create projects, add audited parts, set named parameters, place instances, add drivers and joints, pose drivers, and export files on the VPS. See [MCP control](docs/mcp.md).

### Studio
- Project library at `/projects` with searchable cards, create/delete, deep links and a one-click studio handoff.
- Persistent agent panel with project/selection context, reasoning, a live working plan and context-aware starter cards.
- Three.js / React Three Fiber stage with orthographic views, dimension lines, axis gizmo and presentation lighting.
- Assembly tree, property inspector drawer, transform gizmo, isolate, visibility, locking and suppression.
- Per-instance parameter overrides and material overrides without changing the shared definition.
- Per-node revisions, immutable commands, undo/redo and agent/user conflict handling.
- Driver animations for rotors, beacons, V8 studies and other mechanism concepts.

### Real CAD — B-Rep
- **OpenCascade/build123d** workbench at `/brep`: exact solids, fillets, chamfers, bores and booleans.
- **Constrained sketch editor**: drag vertices, horizontal/vertical constraints, driving edge lengths, uniform corner arcs, multiple circular hole loops, split/delete vertices, presets and conflict detection, solved by FreeCAD's PlaneGCS WASM solver.
- **Line / arc / spline / circle entity sketch**: direct canvas for drawing and dragging lines, three-point arcs, splines and circles; per-corner radii; multiple outer and hole loops; coincident endpoint wiring; H/V, driving length/radius, tangent, equal, angle and point-symmetry constraints, solved server-side by PlaneGCS.
- **Editable feature timeline**: constrained sketch, sketch/extrude, box, cylinder, **shell**, **revolve**, body and **feature-level patterns**, **construction sketch geometry**, **multi-body assembly mates** (coincident, concentric, distance) with **per-body STEP upload**, **real B-Rep face/edge picking from the viewer**, and **6-DoF picked-frame mates that rotate and translate**, through-hole pattern, fillet and chamfer, with add/delete/reorder and live sketch previews.
- **STEP import** as a preserved base feature, then new holes, pockets, fillets and chamfers on the imported solid. **Per-body STEP assets** can be uploaded from an assembly body editor and chosen from the project asset picker.
- **STEP export** plus GLB/STL, with kernel validity, closed-shell and manifold validation.
- Named build123d parameters, build history and a script-mode escape hatch.
- **Tool-using B-Rep agent**: the model can inspect the project, measure the built STEP, read measured body topology, edit features or mates, choose a complete build123d script, rebuild with OpenCascade, validate and iterate. Time, turn and cost budgets are visible and configurable, and **Stop** aborts the run and running geometry subprocesses.
- **PostgreSQL-backed multi-worker agent queue**: every run is inserted into PostgreSQL and claimed with `SELECT … FOR UPDATE SKIP LOCKED`, so multiple hosts can share one queue without a shared queue directory. Run records, events, checkpoints, cancel flags, worker locks and project bundles are also stored in PostgreSQL. Queue daemons publish host heartbeats; each claimed run executes in a detached process with a host-labelled lease, heartbeat and resumable checkpoint. A DB lease heartbeat runs in both the daemon and the per-run worker, so a dead worker is reclaimed and taken over after expiry. Remote workers materialize the project bundle into a node-local directory and upload the final state; no shared `CADGO_BREP_DIR` is needed to execute the run. Model tokens stream over SSE and replay from a cursor. Cancel writes a cross-process flag and aborts the worker. Without `CADGO_QUEUE_DATABASE_URL`, the file queue remains a local fallback. One active run is allowed per project.
- **PostgreSQL project library**: B-Rep project documents are canonical in PostgreSQL and artifact bundles are stored alongside them. Each web or worker host keeps only a node-local `CADGO_BREP_DIR` cache: loading a project materializes its bundle on demand, saving updates the database document, and builds/assets/forks upload new artifacts. `npm run migrate:brep` imports an existing local library. A second web host can browse, edit, fork and rebuild without a shared `CADGO_BREP_DIR`.
- **One-click project forks**: duplicate either a Real CAD B-Rep project or an Assembly Studio project. B-Rep forks copy features, STEP/GLB/STL assets, build history, drawings, chat and completed agent-run history; live worker leases are skipped. Assembly forks copy the full CadDocument (parts, groups, instances, joints, drivers), persisted chat, reference images, print setup, revision history and restorable snapshots. Each fork gets a new id and provenance note, and edits to the fork never touch the source.
- **Restorable Assembly snapshots:** every saved revision is stored as a full validated document, capped at 20 snapshots / 64 MB. The studio project dialog lists snapshots and can restore one; the pre-restore current state is snapshotted first, so a restore is reversible. Forks copy the snapshots and rewrite their document ids to the fork.
- **Multi-sheet drawings with details, GD&T and driving dimensions**: OpenCascade hidden-line projections of the latest STEP into front/top/right views, axis-aligned section views with half-space cuts and hatch, arbitrary-direction auxiliary views, and circular detail views cropped from a parent view with a scale callout. Up to eight A4/A3 sheets keep their own title, number, scale, views and annotations. Dimensions can be bound to feature fields: editing the drawing value rebuilds the OpenCascade model, and the projected dimension follows the rebuilt geometry. Semantic feature control frames carry material-condition modifiers and datum references that are checked against datum features on the sheet. Export per-sheet SVG or a multi-page vector PDF.
- **Revolute joints and multi-joint preview**: distance, slider and revolute mates accept min/max limits (millimetres or degrees). Any slider or revolute mate can become a driver with from/to/period controls, and up to eight joints play together. Pure body+mates assemblies export named GLB body nodes, so the viewer rotates and translates each body from the solved pose. A **Joints** export writes parent/child joints, local origins and axes, limits, drivers, the built pose and the static-STEP contract as `cadgo-kinematics/1` JSON. A **URDF** export converts that metadata into a `check_urdf`-clean ROS tree in metres/radians with revolute/prismatic axes, limits and fixed tree connections.
- **Loop closure and exact interference checks**: a mate graph with a cycle is solved by a Levenberg–Marquardt pose solver over every free body, with residuals for plane, concentric, slider, revolute and frame mates. Non-driven revolute joints become free during loop playback, and each frame is seeded from the previous solved pose. Builds run an exact OpenCascade pairwise interference check on the solved STEP, excluding mated hinge pairs, and the workbench reports the status. A four-bar demo closes at a 2.2e-5 mm residual with zero body interference.
- **Keyframed motion and collision rejection**: store duration, loop and collision policy plus timed keyframes of joint values. Keyframes interpolate with smoothstep, and the viewer checks every solved frame with the OBB collision proxy. `Reject` holds the last clear pose, `Stop` freezes playback, and `Ignore` previews through. A blocked badge names the colliding bodies, and play restarts a non-looping timeline from zero.
- **Hierarchical subassemblies**: add subassembly groups with parent groups, assign bodies to a group, and scope mates to a group. The solver still solves the whole assembly, while exports preserve the hierarchy. The **Assembly STEP** download is a nested XCAF STEP with named group and body components; URDF gets nested group links, group-mount fixed joints and prefixed body/joint names. A two-level Arm → Hand demo exports 6 STEP assembly occurrences and passes `check_urdf`.
- Source allowlist, per-project isolation, build timeout and private-VPS-only execution. See [Real CAD](docs/brep.md).


### Print and export
- Print check for watertightness, overhang, bed fit, solid volume and material-mass estimate.
- Configurable printer, bed, material, supports and overhang warning limit.
- Assembly STL, one STL per visible instance, Scene GLB with animation clips, SCAD bundle, `.cadgo.json` and compressed share links.
- **Robot URDF** ZIP for the OpenSCAD assembly track, with one link per part/group, revolute/prismatic joints, limits, axes, per-link STL meshes and a ROS `package.xml`.
- Import `.scad` as a new part or `.cadgo.json` to restore an assembly.
- Autosave to IndexedDB; optional Blob or local storage for large share links.

### Benchbook and labs
- Fully parametric mounting plate, honeycomb bracket, knurled knob, spur gear, project box cover, pipe adapter, furniture foot, desk cable clip and NEMA 17 stepper mount.
- Concept labs: 2-link robot arm, driven wind turbine, lighthouse scene, V8, transparent rotary mechanism and phase-driven humanoid walk cycle.

## How it works

```text
prompt / image / print setup
            │
            ▼
DeepSeek V4.1 Flash agent
  tools: create/update definition, place instance, group,
         joint, driver, compile, inspect, research
            │
            ▼
immutable assembly document  ──►  IndexedDB autosave
            │
            ▼
OpenSCAD WASM compile pool
  browser workers · source + parameter hash cache
            │
            ▼
three.js stage · tree · inspector · motion · print check
            │
            ▼
STL · Scene GLB · Part STLs · SCAD · .cadgo.json · share
```

The assembly studio's server is a model proxy. It never executes OpenSCAD geometry; OpenSCAD runs in the browser. The optional private B-Rep workbench runs build123d/OpenCascade on the authenticated VPS to produce STEP.

```text
B-Rep workbench
feature edit / STEP import / source / parameter edit
            │
            ▼
DeepSeek B-Rep assistant ──► revised feature timeline or allowlisted build123d script
            │
            ▼
agentcad + OpenCascade on the private VPS
            │
            ▼
STEP · GLB · STL · kernel validation · build history
```

## Tech stack

| Layer | Used |
|---|---|
| App | Next.js 16, React 19, TypeScript 5.9 |
| 3D | three.js 0.186, React Three Fiber 9, Drei 10 |
| CAD | OpenSCAD 2025.03.25 WASM, Manifold 3.5.4 |
| Real CAD | build123d 0.10 / OpenCascade via agentcad, STEP/STL/GLB |
| AI | DeepSeek V4.1 Flash via OpenCode Go (OpenAI-compatible API); no model fallback |
| Control | Model Context Protocol server (`@modelcontextprotocol/sdk`), local stdio |
| State/data | Zustand, Zod, IndexedDB, lz-string, fflate, jsonrepair |
| Hosting | Vercel; optional Vercel Blob and Upstash |
| Testing | Vitest, Playwright |
| Demo media | screen recording; locally generated music; guide voice via edge-tts / Microsoft neural TTS |

## Getting started

Requirements: Node.js 20.10+.

```sh
npm install
cp .env.example .env.local
# add OPENCODE_GO_API_KEY to .env.local
npm run dev
```

- Landing page: `http://localhost:3000/`
- Studio: `http://localhost:3000/studio`

### Private VPS mode

On a personal server, Cadgo can run as a single-user private studio. Set `CADGO_AUTH_SECRET` and `CADGO_AUTH_PASSWORD_HASH`, and documents are stored under `.data/projects` instead of only in the browser.

```sh
npm run auth:password          # generated password -> .cadgo-credentials (mode 600)
npm run build
npm run start -- -p 3050
```

The login gate covers pages and APIs. The header **Projects** dialog opens, creates and deletes documents on the VPS; the current edit autosaves there, with IndexedDB as an offline cache. `npm run backup` writes a dated archive of `.data/projects` and `.data/brep`. See [Private VPS mode](docs/personal-vps.md) for the systemd unit, tunnel, backup timer and the design rationale.

Leave the auth variables empty for the public hackathon deployment; login is off and the server library is disabled on Vercel.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `OPENCODE_GO_API_KEY` | — | Server-side AI key; never sent to the browser |
| `OPENCODE_GO_BASE_URL` | `https://opencode.ai/zen/go/v1` | OpenAI-compatible endpoint |
| `OPENCODE_GO_DESIGN_MODEL` | `deepseek-v4.1-flash` | Agent and vision model |
| `BRAVE_SEARCH_API_KEY` | — | Optional Brave Search key |
| `TAVILY_API_KEY` | — | Optional Tavily key |
| `SERPER_API_KEY` | — | Optional Serper key |
| `WEB_SEARCH_PROVIDER` | — | Preferred research provider |
| `CADGO_AGENT_MAX_TOKENS` | `24000` | Agent output cap |
| `CADGO_AGENT_REASONING_EFFORT` | — | Optional `low`, `medium` or `high` |
| `CADGO_AGENT_RATE_LIMIT` | `0` | Optional per-session request limit; `0` disables |
| `CADGO_AGENT_RATE_WINDOW_MS` | `3600000` | Rate-limit window |
| `CADGO_AGENT_IP_RATE_LIMIT` | `0` | Optional per-IP request limit; `0` disables |
| `UPSTASH_REDIS_REST_URL` | — | Optional durable rate-limit store |
| `UPSTASH_REDIS_REST_TOKEN` | — | Optional durable rate-limit token |
| `BLOB_READ_WRITE_TOKEN` | — | Optional large-share storage |
| `CADGO_SHARE_DIR` | `.data/shares` | Local large-share directory |
| `CADGO_SHARE_TTL_DAYS` | `30` | Large-share expiry |
| `CADGO_AUTH_SECRET` | — | HMAC secret for the private-mode session cookie |
| `CADGO_AUTH_PASSWORD_HASH` | — | scrypt password hash from `npm run auth:password` |
| `CADGO_AUTH_PASSWORD` | — | Plaintext local fallback; the hash takes precedence |
| `CADGO_AUTH_SESSION_DAYS` | `30` | Private-mode session lifetime |
| `CADGO_AUTH` | auto | `on`, `off`, or auto when credentials exist |
| `CADGO_STORE` | follows private login | `local` forces the VPS project folder on; `off` disables it |
| `CADGO_PROJECTS_DIR` | `.data/projects` | Server-side project directory |
| `CADGO_BACKUP_DIR` | `.data/backups` | Backup archive directory |
| `CADGO_BACKUP_DAYS` | `14` | Backup retention in days |
| `CADGO_BREP` | auto | `off` disables the private B-Rep workbench |
| `CADGO_BREP_DIR` | `.data/brep` | B-Rep projects and STEP build history |
| `CADGO_AGENTCAD_BIN` | `/root/cad/.venv/bin/agentcad` | build123d/OpenCascade CLI |
| `CADGO_BREP_TIMEOUT_MS` | `120000` | B-Rep build timeout |

Without a durable rate-limit store, limits are in-process and suitable for local or single-instance use. Agent rate limits default to disabled.

## Scripts

```sh
npm run dev          # development server
npm run build        # production build
npm run start        # production server
npm run typecheck    # TypeScript
npm test             # Vitest
npm run test:e2e     # build + Playwright
npm run auth:password # set or rotate the private-mode password
npm run backup       # archive .data/projects with retention
```

## Repository layout

```text
app/          Next.js routes and API handlers
components/   Studio, stage, inspector, agent chat and UI
lib/          document model, compiler, agent tools, print checks, URDF, research
mcp/          local Model Context Protocol server for the VPS library
public/       OpenSCAD/Manifold WASM, landing assets
tests/        Vitest and Playwright tests
docs/         screenshots, deployment notes, demo assets and attribution
```

## Screenshots

| Project library | Studio |
|---|---|
| ![Project library with cards](docs/ui/projects.jpg) | ![Persistent agent, stage and inspector](docs/ui/studio.jpg) |

| Real CAD library | Imported STEP with new holes |
|---|---|
| ![OpenCascade B-Rep projects with STEP import](docs/ui/brep-library.jpg) | ![Imported STEP base plus a hole pattern feature](docs/ui/brep-imported.jpg) |

| Editable feature timeline | Phone B-Rep |
|---|---|
| ![Constrained sketch, chamfer and hole features with dimensions](docs/ui/brep-features.jpg) | ![Mobile feature timeline and B-Rep viewer](docs/ui/brep-mobile.jpg) |

| Constrained sketch editor | Phone constrained sketch |
|---|---|
| ![Draggable vertices, H/V constraints and driving lengths](docs/ui/brep-sketch.jpg) | ![Mobile constrained sketch with the PlaneGCS solver](docs/ui/brep-sketch-mobile.jpg) |

| Line / arc / spline canvas | AI-built curved lever |
|---|---|
| ![Spline, constraints and per-corner radii on the direct canvas](docs/ui/brep-entities.jpg) | ![Curved spline lever built through the AI timeline](docs/ui/brep-entities-ai.jpg) |

| Shell settings | Shelled enclosure |
|---|---|
| ![Shell thickness and open-top feature fields](docs/ui/brep-shell-editor.jpg) | ![Open-top 3 mm shell built in OpenCascade](docs/ui/brep-shell.jpg) |

| Assembly mates | Three-body STEP assembly |
|---|---|
| ![Named bodies, imported STEP body and four simultaneous coincident, concentric and distance mates](docs/ui/brep-assembly-editor.jpg) | ![Bored base, pin and imported cap placed by solved mates](docs/ui/brep-assembly.jpg) |

| Per-body STEP upload | Two uploaded STEP bodies |
|---|---|
| ![Uploading a STEP part directly on an assembly body and choosing it from the project assets](docs/ui/brep-upload-picker.jpg) | ![Base, uploaded block and uploaded boss placed by four mates with a valid three-solid STEP](docs/ui/brep-uploaded-assembly.jpg) |

| Topology face/edge picking | Picked-face assembly |
|---|---|
| ![Face and edge markers measured from OpenCascade topology, with a pick list](docs/ui/brep-topology-picker.jpg) | ![Base, uploaded block and uploaded boss placed by picked faces and an edge](docs/ui/brep-picked-assembly.jpg) |

| 6-DoF frame picking | Rotated frame assembly |
|---|---|
| ![Picking planar face frames for a non-parallel 6-DoF mate](docs/ui/brep-frame-picker.jpg) | ![Block standing vertically and boss lying horizontally after 6-DoF frame mates](docs/ui/brep-frame-assembly.jpg) |

| Construction geometry | Feature-level pattern |
|---|---|
| ![Dashed construction circle solved with the sketch but excluded from the solid](docs/ui/brep-construction.jpg) | ![A feature pattern targeting an earlier seed hole, not the whole body](docs/ui/brep-feature-pattern.jpg) |

![Four feature-patterned holes from one seed cut](docs/ui/brep-feature-pattern-built.jpg)

| Agent tool trace and budget | User interruption |
|---|---|
| ![Visible time, turn and cost budget with a model-driven edit, rebuild and inspect trace](docs/ui/brep-agent-tools.jpg) | ![Stopped agent with saved cancellation and usage](docs/ui/brep-agent-stop.jpg) |

| Live agent tool stream | Reconnected project run |
|---|---|
| ![Live project-scoped run with streaming model and tool events](docs/ui/brep-agent-live.jpg) | ![Run continuing after leaving and reopening the project](docs/ui/brep-agent-reconnect.jpg) |

| Slider limits and motion driver | Moving pin in the B-Rep viewer |
|---|---|
| ![Slider mate with min/max limits and a kinematic driver](docs/ui/brep-kinematic.jpg) | ![Pin sliding through the bore at two positions](docs/ui/brep-kinematic-motion.jpg) |

| Two revolute joints and AI edit | Chain rotating in the viewer |
|---|---|
| ![Two revolute joints with angular limits and two drivers](docs/ui/brep-revolute.jpg) | ![Crank link and follower lever at two animated poses](docs/ui/brep-revolute-motion.jpg) |

| Closed-loop four-bar and exact interference status | Four-bar stroke at two poses |
|---|---|
| ![Four-bar loop with global solve and no body interference](docs/ui/brep-loop-closure.jpg) | ![Four-bar linkage at two points in its stroke](docs/ui/brep-loop-motion.jpg) |

| Two-level subassembly with nested STEP and URDF | Subassembly-scoped mates |
|---|---|
| ![Nested Arm and Hand subassemblies with no interference](docs/ui/brep-subassembly.jpg) | ![Mates scoped to the Arm and Hand groups](docs/ui/brep-subassembly-groups.jpg) |

| Section and auxiliary drawing views | Editable dimensions and GD&T annotations |
|---|---|
| ![A4 sheet with a hatched section, auxiliary view and dimensions](docs/ui/brep-drawing-section.jpg) | ![Feature control frames, datum symbols and editable annotation values](docs/ui/brep-drawing-gdt.jpg) |

| Assembly fork with copied chat and history | Assembly AI edit on the fork (90 → 100 mm) |
|---|---|
| ![Assembly Studio fork with restored chat, reference image and two-sheet history](docs/ui/asm-fork.jpg) | ![Fork after the agent changed only its Robot base diameter to 100 mm](docs/ui/asm-fork-ai.jpg) |

| Swept collision rejection in the viewer | One-click B-Rep fork with copied history |
|---|---|
| ![Swept collision badge after a fast pin crosses a thin wall between frames](docs/ui/brep-swept-collision.jpg) | ![Forked project with copied 95 mm model, drawing and agent history](docs/ui/brep-fork.jpg) |

| B-Rep fork after the AI edit (101 mm) | Multi-sheet drawing with an A3 detail view |
|---|---|
| ![Fork after the AI changed width to 101 mm](docs/ui/brep-fork-ai.jpg) | ![Two drawing sheets with an A3 detail view, datum and position frame](docs/ui/brep-drawing-sheets.jpg) |

| Driving dimension rebuilt the model |
|---|
| ![Width dimension bound to a feature and rebuilt from 80 to 95 mm](docs/ui/brep-drawing-driver.jpg) |

| Restorable Assembly snapshots | Keyframe planner rerouted the tool around the post |
|---|---|
| ![Project dialog listing r3, r2 and r1 snapshots with Restore actions](docs/ui/assembly-snapshots.jpg) | ![Kinematic badge shows replanned 1 waypoint with no rejection badge](docs/ui/brep-motion-replan.jpg) |

| Physics ball on a keyframed assembly | Constrained pendulum with STEP-mesh contact |
|---|---|
| ![Unmated ball falls onto the platform while the keyframed arm moves](docs/ui/brep-physics.jpg) | ![Mated link swings about its revolute joint and rests on a static stop](docs/ui/brep-constrained-physics.jpg) |

| Non-convex STEP through-hole contact | Motorized constrained dynamics |
|---|---|
| ![Ball falls through the bore of a fixed STEP plate](docs/ui/brep-nonconvex-contact.jpg) | ![Motorized revolute link follows keyframes and contacts the stop](docs/ui/brep-physics-motor.jpg) |

| Dynamic bored STEP ring on a plate |
|---|
| ![14 mm through-bore ring settles on top of a 4 mm plate after a fast drop](docs/ui/brep-bored-ring-contact.jpg) |

| Keyframed motion and collision policy | Clear pose vs rejected colliding pose |
|---|---|
| ![Three keyframes, collision policy and a blocked motion badge](docs/ui/brep-keyframes.jpg) | ![Arm moving toward a wall and holding the last clear pose after rejection](docs/ui/brep-keyframe-collision.jpg) |

![Reconnected run completed and saved](docs/ui/brep-agent-reconnect-done.jpg)

| Drawing sheet | Edited drawing view |
|---|---|
| ![OpenCascade hidden-line front, top and right views with dimensions and title block](docs/ui/brep-drawing.jpg) | ![Moved top view with hidden lines and dimensions enabled](docs/ui/brep-drawing-edited.jpg) |

## Limits

Cadgo is a concept CAD and concept-scene tool, not certified engineering software.

- The Assembly Studio is a concept CAD and concept-scene tool, not certified engineering software: no B-Rep in the OpenSCAD track, no tolerances, mating constraints or manufacturing certification.
- The Real CAD workbench has two sketch paths, a feature timeline, uploaded STEP bodies, construction sketch geometry, feature-level patterns, editable drawing sheets, one-click project forks, a multi-joint revolute/slider kinematic preview and project-scoped streaming agent runs. Drawing views are true OpenCascade hidden-line projections of the latest STEP with overall dimensions, movable views, hidden-line toggles, circular detail views, multi-sheet A4/A3 sets and SVG/multi-page PDF export. Distance, slider and revolute mates have min/max limits; up to eight slider/revolute drivers animate named body nodes in the viewer, and a Joints export records joint metadata. Motion is still a client preview: keyframes interpolate joint values in the viewer, rejection latches the last clear pose, and an optional replan policy inserts joint-space waypoints around blocked swept segments. STEP exports the static mate pose, there is no exported animation or physics, and the URDF export describes the joint tree with primitive visuals rather than the animated pose. The collision proxy uses oriented bounding boxes at each frame plus a conservative swept AABB envelope between display frames, excludes mated pairs, and latches the last clear pose on rejection. A `replan` policy can insert joint-space waypoints that detour around blocked swept segments. An optional physics step has two modes: unmated-body OBB dynamics, and a constrained Rapier mode with body-local STEP-derived triangle colliders, hard CCD for dynamic bodies, voxel convex decomposition and joint-local trimming for jointed bodies, collision-group mate exclusion where the 16-bit budget allows, stable contact manifolds and contact response. The constrained mode maps coincident, concentric, distance, frame, slider and revolute mates, applies slider/revolute limits, and can motorize revolute/prismatic joints to follow keyframes with stiffness, damping, viscous friction and a backlash deadband. The first body is fixed by default and mated bodies remain constrained during gravity/contact simulation. The constrained colliders preserve non-convex STEP features such as through-holes; contact is still a preview solver rather than a manufacturing simulation. Trees are solved by sequential projection; cyclic mate graphs use a local Levenberg–Marquardt refinement seeded by projection, not a global optimum search. Loop playback infers free non-driven revolute joints instead of exposing an explicit joint-coupling editor. Exact interference is checked at the built pose only; the animated preview uses oriented-bounding-box proxies plus swept envelopes in its lightweight mode, while constrained physics uses body-local STEP triangle meshes, all supported mate types, joint limits, hard CCD for dynamic bodies, voxel convex decomposition with joint-local trimming for large assemblies, and collision-group mate exclusion where it fits. Contact is still preview-level, not manufacturing-exact continuous contact, and the waypoint planner does not do mesh-exact path optimization. Subassemblies are organizational/kinematic scopes, not independent solver islands. URDF has no native subassembly node, so group links are marker branches; nested STEP hierarchy is written through XCAF. The B-Rep agent runs through a PostgreSQL-backed multi-worker queue with visible time/turn/cost budgets and a Stop button; model tokens and tool events stream over SSE, survive page disconnects and replay from a run cursor. Queue daemons claim jobs with row-level locks; each run has a host-labelled heartbeat lease, and a dead worker is reclaimed and taken over after the lease. Queue, run event/checkpoint state, cancel flags, project documents and artifact bundles are in PostgreSQL. Every web/worker host keeps a node-local project cache, and remote workers materialize a bundle and upload the result. It keeps one active run per project, can repeat a tool call that had not checkpointed, and does not implement priority classes or dynamic autoscaling. Construction geometry is 2D sketch reference lines/loops, not 3D datum planes; feature patterns target selected box/cylinder/sketch/revolve/hole operations, not arbitrary features. Drawings include axis-aligned section views with hatching, arbitrary-direction auxiliary views, circular detail views, multi-sheet A4/A3 sets, width/height dimensions that drive named feature fields through a rebuild, and semantic feature control frames with material-condition modifiers and datum references. They still lack section-line arrows on parent views, non-axis-aligned section planes, arbitrary detail shapes and tolerance-aware manufacturing checks; frame spin comes from a deterministic secondary direction in the picked face, and circular edges from imported STEP are not all selectable. Forks clone the project directory and therefore duplicate its build artifacts on disk; they do not share storage, merge changes back, or resume a source run that was still running when forked. There is no cross-project ancestry graph beyond the chat provenance note. Assembly Studio snapshots keep the last 20 full document revisions (64 MB cap); older revisions are pruned. Restored chat is visible but the agent’s internal tool-call transcript is not replayed on reload.
- The OpenSCAD Assembly Studio's URDF ZIP is a separate research preview: no inertial data, effort/velocity are `0`, link joints become fixed, and group links have no visual mesh. The Real CAD B-Rep workbench has its own URDF tree export described above.
- No physics, gameplay, animation timeline or scene scripting.
- OpenSCAD is a mesh/CSG kernel; organic surfaces and tight fits are approximations.
- Print check does not measure wall thickness or slicer time; mass assumes 100% infill.
- Web research returns excerpts and sources, not certification.
- The physical FlexStand print is still pending; the current demo does not claim a tested phone/cable fit.
- The private VPS library is single-user and last-write-wins across tabs or devices; it is not a collaborative merge engine.

## License and attribution

Cadgo is **GPL-3.0**. It distributes an OpenSCAD WebAssembly build (GPL-2.0-or-later), so the combined work is GPL-3.0.

- [LICENSE](LICENSE)
- [Third-party notices](THIRD_PARTY.md)
- [OpenSCAD source offer](public/openscad/SOURCE-OFFER.txt)
- [Deployment guide](docs/deployment.md)
- [Private VPS mode](docs/personal-vps.md)
- [Real CAD — B-Rep workbench](docs/brep.md)
- [Forks and solver provenance](docs/forks.md)
- [Cadgo for day-to-day robotics](docs/robotics-workflow.md)
- [MCP control](docs/mcp.md)

The design language is informed by the [Anatomy](https://github.com/wheresryan22/anatomy) skill (MIT). OpenSCAD WASM distribution comes from CADAM. The constrained sketch editor is forked from onlineCAD (MIT), and the solver is FreeCAD's PlaneGCS via planegcs (LGPL-2.0-or-later). Full asset and service terms are listed in `THIRD_PARTY.md`.

## Submission

- [Written submission](SUBMISSION.md)
- Category: **AI-assisted 3D editing**
- Victoria VR AI Builder Hackathon 2026
