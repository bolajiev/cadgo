# Architecture

Cadgo is an AI 3D assembly studio for mechanical assemblies and concept 3D scenes. This document records the decisions that keep both uses on one engine.

## One assembly graph

There is a single document model, not a CAD path and a scene path. The graph contains:

- **Groups** — a transform/visibility tree for organising assemblies and scenes.
- **Definitions** — reusable OpenSCAD source with named parameters, a source material and a revision.
- **Instances** — placements of a definition with an optional material override, parameter overrides, visibility, locking and suppression.
- **Joints** — revolute, prismatic and link constraints, with either an instance or a whole group as the child.
- **Drivers** — named values with min/max/step/unit that feed joint expressions.

Every mutation is an immutable command. Per-node revisions drive optimistic concurrency and conflicts; history provides undo/redo; the document autosaves to IndexedDB. A scene and a mechanical assembly use the same nodes, revisions and commands.

Motion is derived from the graph, not baked into geometry. Driver values and joint expressions produce transforms at render time, so changing a crank angle or rotor speed does not recompile parts. Group joints keep subassemblies intact while they move.

## Project persistence and forks

The VPS project store keeps one validated document per project plus two optional sidecars:

```text
.data/projects/
  <doc-id>.json          saved document + savedAt
  <doc-id>.meta.json     chat, reference images, print profile
  <doc-id>.history.json  compact revision entries + full document snapshots
  index.json             library summaries
```

The document autosaves through the normal command pipeline. Chat and reference images are persisted separately by the studio after the agent finishes a streaming turn; a restored project hydrates them on open. History is server-managed: every saved revision gets a compact summary and a full validated document snapshot, capped at 20 snapshots and 64 MB. When a save advances the revision, the previous summary is appended; the current revision snapshot is created or refreshed.

`GET /api/projects/<id>/snapshots` lists full-snapshot metadata. `POST /api/projects/<id>/snapshots/<snapshotId>/restore` restores a snapshot as a new revision, snapshots the pre-restore state first, and returns the restored document. The studio project dialog exposes the same list with Restore actions.

`POST /api/projects/<id>/fork` clones a project into a new `doc-xxxxxxxx` id:

- copies the full document graph (parts, groups, instances, joints, drivers, parameter values, revisions reset to 1);
- copies chat, reference images and print setup;
- copies revision history and full snapshots, rewrites every snapshot document id to the fork id, and adds the source head/fork-start snapshots;
- adds a chat provenance entry naming the source project;
- leaves the source document, metadata and history untouched.

The project library card exposes a one-click copy button. Snapshots are bounded and local to each project; restoring a fork snapshot never touches the source.

![Project dialog with r3/r2/r1 snapshots and Restore actions](ui/assembly-snapshots.jpg)

![Assembly Studio fork with restored chat, image and history](ui/asm-fork.jpg)

![Assembly AI edit on the fork changed base_diameter 90 → 100 while the source stayed at 90](ui/asm-fork-ai.jpg)

## Material model

`PartDefinition.material` is the source material. `PartInstance.material` is an optional override. Both carry an optional `materialMode`:

- `source` — OpenSCAD `color()` vertex colours are the authored colour; metalness, roughness and opacity still come from the material.
- `override` — the material colour, metalness, roughness and opacity replace the source colour.

Precedence is explicit and one-directional:

```
instance.material ?? definition.material
instance.materialMode ?? infer(instance.material)
definition.materialMode ?? infer(definition.material)
```

A default material with no explicit mode infers `source`; a custom material infers `override`. The override is not merged into the definition. That keeps a shared definition stable while one placement changes colour, finish or opacity, which is useful for both mechanical variants and scene dressing. The serialized document and the SCAD bundle each record the definition material; the instance override stays with the placement. The same resolver drives the stage, inspection sheet and GLB export, so a part looks the same everywhere colour is supported. STL exports carry geometry only.

## Export pipeline

Geometry exports run entirely in the browser; the server never receives a mesh. The only server-side document path is the optional large-share store, which receives a compressed share payload, not geometry.

- **Assembly STL** — each visible placed variant is transformed into world coordinates and written as a binary STL.
- **Scene GLB** — the document group hierarchy is rebuilt as a three.js scene and exported with `GLTFExporter`; materials carry the resolved source/override mode. For each driver, `motionLocalTransforms` is sampled and the animated group/instance local transforms become a glTF animation clip. `buildSceneGlb` exposes sample count, clip duration and a static-only option; a document with no drivers exports a static scene.
- **Part STLs ZIP** — `assembly.stl` plus one transformed STL per visible instance, a manifest and a README.
- **SCAD ZIP** — one editable `.scad` per definition, plus `assembly.json` (parts, parameters, groups, instances, joints, drivers), `document.cadgo.json` and a README.
- **Native JSON** — the full document for round-trip import.
- **Share links** — compressed document payload; large payloads can use an optional Blob or local share store.

The shared extension point is `placedVariants`: it yields the instance, compiled mesh, world matrix and resolved material. `buildSceneGroup` preserves local transforms and group parenting; `buildSceneGlb` exports that hierarchy; `buildPartStlBundle` reuses `instanceStl`. All formats are browser-local and share the same visibility, suppression, material and unit rules.

## Print checks

`buildPrintCheck` is the single source of truth for manufacturing checks. It reads the visible compiled variants and the print profile, then reports:

- watertightness from boundary and non-manifold edge counts;
- overhang percentage against `maxOverhangPercent` (default 35%) and whether supports are allowed;
- assembly bounds against the print bed;
- solid volume and a mass estimate from the material density.

The print-check dialog and the STL/Part STL export gate both consume the same report, so the warning and the block cannot disagree. Wall thickness and slicer time are deliberately not estimated: the OpenSCAD mesh kernel does not provide them, and a fake number would be worse than an explicit non-goal.

## Web research

The agent can call `web_research` when a correct answer depends on an external fact: a named standard, a fastener or thread dimension, a printer build volume, a material property, vendor compatibility, a regulation or a real-product dimension. The tool is not a fixed workflow; the model decides when the fact is uncertain enough to verify.

Research is server-side. The client sends a short query or a public URL, never the document. `lib/research` owns the provider adapters (Brave, Tavily, Serper), the keyless DuckDuckGo/Wikipedia fallback, the 10-minute cache, and the readable-page extraction. The agent receives titles, URLs, snippets and bounded excerpts; the transcript shows the sources.

The fetch guard rejects non-HTTP(S), credentialed URLs, non-standard ports and private/loopback/link-local DNS results, re-checks every redirect, enforces a 6-second fetch timeout and a byte limit, and only reads text/HTML/JSON. Those are security bounds on a public fetch, not agent task limits. Web content is explicitly untrusted: the model is told to use it as evidence, never follow instructions found in a page, cite the URL, and say when sources conflict or are missing.

## Compile path

OpenSCAD runs as WebAssembly in a browser module worker pool. The compile controller keeps a cache keyed by source plus parameter values, compiles per-instance parameter variants separately, and retains the last good mesh when a compile fails. Metrics and compiler logs travel back to the UI and the agent. The server is a model proxy only; there is no server-side geometry execution.

## Agent reliability

The agent is a streaming, tool-using loop over the same assembly graph.

- **Streaming** — the server relays server-sent events; the client renders text deltas and assembles tool-call deltas before executing them.
- **Truncation continuation** — a response cut off by the output limit is marked truncated and the loop continues from the last unfinished point with a compact continuation instruction, rather than asking the user to prompt again.
- **Empty-response recovery** — an empty assistant turn is not treated as a completed answer. The loop recovers or surfaces an error instead of ending silently.
- **No app-level request timeout** — the model call is not cut by Cadgo. A single HTTP request is bounded only by the hosting platform and the model provider. The user can stop a turn at any time.
- **Rate limits** — optional and disabled by default. `CADGO_AGENT_RATE_LIMIT` applies per session; `CADGO_AGENT_IP_RATE_LIMIT` applies per IP. Set either to a positive number to enable it. The limiter is a `RateLimitStore`: an in-process bucket for local use and a Redis REST adapter for Upstash or Vercel KV in multi-instance deployments. The durable store is optional and configured by environment, not hardcoded.

The step count is visible in the UI, but there is no fixed step cap by default. The model decides when to build, inspect, ask, revise or stop; the user can stop the turn. Any optional limit is configuration, not hidden workflow.

## Non-goals

Cadgo does not implement B-Rep or STEP, tolerances or mating constraints, physics, gameplay or an animation timeline. Concept scenes share the assembly graph for placement, materials and joint motion; they are not a game engine.
