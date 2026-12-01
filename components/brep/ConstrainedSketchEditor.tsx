"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_SKETCH_PROFILE,
  SKETCH_PRESETS,
  polygonIsSimple,
  profileBounds,
  readSketchProfile,
  roundedProfileArea,
  solveSketchProfile,
  warmUpSketchSolver,
  writeSketchProfile,
  type SketchEdgeConstraint,
  type SketchPoint,
  type SketchProfile,
} from "@/lib/sketch/profile";
import type { BrepFeature } from "@/lib/brep/features";

function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function midpoint(a: SketchPoint, b: SketchPoint): SketchPoint {
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
}

function roundedPath(points: SketchPoint[], radius: number): string {
  if (radius <= 0.001) {
    return `${points.map(([x, y], index) => `${index === 0 ? "M" : "L"}${x} ${y}`).join(" ")} Z`;
  }
  let path = "";
  for (let index = 0; index < points.length; index += 1) {
    const previous = points[(index - 1 + points.length) % points.length];
    const current = points[index];
    const next = points[(index + 1) % points.length];
    const incoming = Math.hypot(current[0] - previous[0], current[1] - previous[1]);
    const outgoing = Math.hypot(next[0] - current[0], next[1] - current[1]);
    const r = Math.min(radius, incoming / 2 - 0.01, outgoing / 2 - 0.01);
    if (r <= 0.001) {
      path += `${index === 0 ? "M" : "L"}${current[0]} ${current[1]} `;
      continue;
    }
    const start: SketchPoint = [
      current[0] + ((previous[0] - current[0]) * r) / incoming,
      current[1] + ((previous[1] - current[1]) * r) / incoming,
    ];
    const end: SketchPoint = [
      current[0] + ((next[0] - current[0]) * r) / outgoing,
      current[1] + ((next[1] - current[1]) * r) / outgoing,
    ];
    path += `${index === 0 ? "M" : "L"}${start[0]} ${start[1]} `;
    path += `Q${current[0]} ${current[1]} ${end[0]} ${end[1]} `;
  }
  return `${path}Z`;
}

function splitSketch(profile: SketchProfile, edge: number): SketchProfile {
  const count = profile.points.length;
  const start = profile.points[edge];
  const end = profile.points[(edge + 1) % count];
  const points = [...profile.points];
  points.splice(edge + 1, 0, midpoint(start, end));
  const constraints: SketchEdgeConstraint[] = [];
  for (const constraint of profile.constraints) {
    if (constraint.edge === edge) {
      constraints.push({ type: constraint.type, edge });
      constraints.push({ type: constraint.type, edge: edge + 1 });
    } else if (constraint.edge > edge) {
      constraints.push({ type: constraint.type, edge: constraint.edge + 1 });
    } else {
      constraints.push(constraint);
    }
  }
  const lengths = [...profile.lengths];
  lengths.splice(edge + 1, 0, null);
  lengths[edge] = null;
  return { ...profile, points, constraints, lengths };
}

function removeSketchPoint(profile: SketchProfile, vertex: number): SketchProfile {
  const count = profile.points.length;
  if (count <= 3) return profile;
  const points = profile.points.filter((_, index) => index !== vertex);
  const mergedA = (vertex - 1 + count) % count;
  const mergedB = vertex;
  const constraints: SketchEdgeConstraint[] = [];
  for (const constraint of profile.constraints) {
    if (constraint.edge === mergedA || constraint.edge === mergedB) continue;
    const edge = constraint.edge > vertex ? constraint.edge - 1 : constraint.edge;
    if (edge >= 0 && edge < points.length) constraints.push({ type: constraint.type, edge });
  }
  const lengths = profile.lengths
    .filter((_, index) => index !== mergedA && index !== mergedB)
    .map((value) => value);
  lengths.splice(Math.min(mergedA, lengths.length), 0, null);
  return { ...profile, points, constraints, lengths };
}

export function ConstrainedSketchEditor({
  feature,
  busy,
  onClose,
  onApply,
}: {
  feature: BrepFeature;
  busy: boolean;
  onClose: () => void;
  onApply: (values: Record<string, string | number>) => void;
}) {
  const initial = readSketchProfile(feature.values) ?? DEFAULT_SKETCH_PROFILE;
  const [profile, setProfile] = useState<SketchProfile>(initial);
  const [selected, setSelected] = useState<{ kind: "edge" | "vertex"; index: number }>({ kind: "edge", index: 0 });
  const [height, setHeight] = useState(String(feature.values.height ?? 6));
  const [operation, setOperation] = useState(String(feature.values.operation ?? "add"));
  const [snap, setSnap] = useState(true);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<number | null>(null);
  const solveVersion = useRef(0);

  useEffect(() => {
    let cancelled = false;
    warmUpSketchSolver()
      .then(async () => {
        if (cancelled) return;
        setReady(true);
        const result = await solveSketchProfile(initial);
        if (cancelled) return;
        if (result.ok) setProfile(result.profile);
        else setError(result.error);
      })
      .catch((loadError) => {
        if (!cancelled) setError(loadError instanceof Error ? loadError.message : "Could not load the sketch solver.");
      });
    return () => {
      cancelled = true;
    };
    // The feature id is the identity of this editing session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feature.id]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const bounds = useMemo(() => profileBounds(profile), [profile]);
  const margin = Math.max(12, Math.max(bounds.width, bounds.depth) * 0.2);
  const view = {
    x: bounds.minX - margin,
    y: bounds.minY - margin,
    width: Math.max(60, bounds.width + margin * 2),
    height: Math.max(45, bounds.depth + margin * 2),
  };
  const unit = Math.min(view.width, view.height) / 70;
  const gridStep = view.width > 220 ? 20 : view.width > 120 ? 10 : 5;
  const area = roundedProfileArea(profile);

  async function commit(next: SketchProfile, preserveCenter = true) {
    const version = solveVersion.current + 1;
    solveVersion.current = version;
    setProfile(next);
    if (!ready) return;
    const result = await solveSketchProfile(next, { preserveCenter });
    if (version !== solveVersion.current) return;
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setError(null);
    setProfile(result.profile);
  }

  function worldPoint(event: React.PointerEvent): SketchPoint | null {
    const svg = svgRef.current;
    if (!svg) return null;
    const matrix = svg.getScreenCTM();
    if (!matrix) return null;
    const point = svg.createSVGPoint();
    point.x = event.clientX;
    point.y = event.clientY;
    const world = point.matrixTransform(matrix.inverse());
    const x = snap ? Math.round(world.x * 2) / 2 : world.x;
    const y = snap ? Math.round(world.y * 2) / 2 : world.y;
    return [Number(x.toFixed(3)), Number(y.toFixed(3))];
  }

  function dragVertex(event: React.PointerEvent, index: number) {
    if (dragRef.current !== index) return;
    const next = worldPoint(event);
    if (!next) return;
    void commit(
      {
        ...profile,
        points: profile.points.map((point, pointIndex) => (pointIndex === index ? next : point)),
      },
      false,
    );
  }

  function setConstraint(type: "horizontal" | "vertical" | null, edge: number) {
    const constraints = profile.constraints.filter((constraint) => constraint.edge !== edge);
    if (type) constraints.push({ type, edge });
    void commit({ ...profile, constraints });
  }

  function setLength(edge: number, raw: string) {
    const value = Number(raw);
    const lengths = [...profile.lengths];
    lengths[edge] = Number.isFinite(value) && value > 0 ? Math.min(value, 2000) : null;
    void commit({ ...profile, lengths });
  }

  function setCornerRadius(raw: string) {
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0) return;
    void commit({ ...profile, cornerRadius: Math.min(value, 500) });
  }

  function updateHole(index: number, key: "x" | "y" | "radius", raw: string) {
    const value = Number(raw);
    if (!Number.isFinite(value)) return;
    if (key === "radius" && value <= 0) return;
    const holes = profile.holes.map((hole, holeIndex) =>
      holeIndex === index ? { ...hole, [key]: value } : hole,
    );
    void commit({ ...profile, holes });
  }

  function addHole() {
    if (profile.holes.length >= 24) return;
    void commit({ ...profile, holes: [...profile.holes, { x: 0, y: 0, radius: 4 }] });
  }

  function removeHole(index: number) {
    void commit({ ...profile, holes: profile.holes.filter((_, holeIndex) => holeIndex !== index) });
  }

  function apply() {
    if (error || !ready) return;
    const heightValue = Number(height);
    if (!Number.isFinite(heightValue) || heightValue <= 0) {
      setError("Extrude height must be greater than zero.");
      return;
    }
    if (!polygonIsSimple(profile.points)) {
      setError("The profile crosses itself.");
      return;
    }
    onApply({
      ...writeSketchProfile(profile),
      height: Math.min(heightValue, 500),
      operation,
    });
  }

  const selectedEdge = selected.kind === "edge" ? selected.index : selected.index % profile.points.length;
  const selectedConstraint = profile.constraints.find((constraint) => constraint.edge === selectedEdge)?.type ?? null;
  const selectedLength = profile.lengths[selectedEdge] ?? "";
  const activeLength = Math.hypot(
    profile.points[(selectedEdge + 1) % profile.points.length][0] - profile.points[selectedEdge][0],
    profile.points[(selectedEdge + 1) % profile.points.length][1] - profile.points[selectedEdge][1],
  );

  return (
    <div className="sketch-modal" role="dialog" aria-modal="true" aria-label="Constrained sketch editor">
      <div className="sketch-panel">
        <header className="sketch-head">
          <div>
            <span className="eyebrow">Constrained sketch</span>
            <h2>{feature.name}</h2>
          </div>
          <div className="sketch-head-actions">
            <span className={`sketch-solver-state ${error ? "is-error" : ready ? "is-ready" : ""}`}>
              <span className="status-dot" /> {error ? "Needs attention" : ready ? "Solver ready" : "Loading solver"}
            </span>
            <button className="btn v2-small" onClick={onClose} aria-label="Close sketch editor">
              Close
            </button>
          </div>
        </header>

        <div className="sketch-body">
          <div className="sketch-canvas-wrap">
            <svg
              ref={svgRef}
              className="sketch-canvas"
              viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`}
              role="img"
              aria-label="Constrained sketch profile"
            >
              <defs>
                <pattern
                  id="cadgo-sketch-grid"
                  width={gridStep}
                  height={gridStep}
                  patternUnits="userSpaceOnUse"
                >
                  <path
                    d={`M ${gridStep} 0 L 0 0 0 ${gridStep}`}
                    fill="none"
                    stroke="rgba(255,255,255,.075)"
                    strokeWidth={unit * 0.04}
                  />
                </pattern>
              </defs>
              <rect x={view.x} y={view.y} width={view.width} height={view.height} fill="url(#cadgo-sketch-grid)" />
              <line
                x1={view.x}
                y1={0}
                x2={view.x + view.width}
                y2={0}
                className="sketch-axis"
                strokeWidth={unit * 0.06}
              />
              <line
                x1={0}
                y1={view.y}
                x2={0}
                y2={view.y + view.height}
                className="sketch-axis"
                strokeWidth={unit * 0.06}
              />
              <path d={roundedPath(profile.points, profile.cornerRadius)} className="sketch-profile-fill" />
              {profile.holes.map((hole, index) => (
                <g key={`hole-${index}`}>
                  <circle
                    cx={hole.x}
                    cy={hole.y}
                    r={hole.radius}
                    className="sketch-hole"
                    strokeWidth={unit * 0.14}
                  />
                  <text
                    x={hole.x}
                    y={hole.y - hole.radius - unit * 0.5}
                    textAnchor="middle"
                    className="sketch-dim-label"
                    fontSize={unit * 1.3}
                  >
                    ⌀{formatNumber(hole.radius * 2)}
                  </text>
                </g>
              ))}
              {profile.points.map((point, index) => {
                const next = profile.points[(index + 1) % profile.points.length];
                const label = midpoint(point, next);
                const dx = next[0] - point[0];
                const dy = next[1] - point[1];
                const length = Math.hypot(dx, dy);
                const nx = length > 0.001 ? -dy / length : 0;
                const ny = length > 0.001 ? dx / length : 0;
                const constraint = profile.constraints.find((item) => item.edge === index)?.type;
                return (
                  <g key={`edge-${index}`}>
                    <line
                      x1={point[0]}
                      y1={point[1]}
                      x2={next[0]}
                      y2={next[1]}
                      className={`sketch-edge-hit ${selectedEdge === index ? "is-selected" : ""}`}
                      strokeWidth={unit * 1.8}
                      onClick={() => setSelected({ kind: "edge", index })}
                    />
                    <line
                      x1={point[0]}
                      y1={point[1]}
                      x2={next[0]}
                      y2={next[1]}
                      className={`sketch-edge ${selectedEdge === index ? "is-selected" : ""}`}
                      strokeWidth={unit * 0.14}
                    />
                    <text
                      x={label[0] + nx * unit * 1.3}
                      y={label[1] + ny * unit * 1.3}
                      textAnchor="middle"
                      dominantBaseline="middle"
                      className="sketch-dim-label"
                      fontSize={unit * 1.6}
                    >
                      {formatNumber(profile.lengths[index] ?? length)}
                    </text>
                    {constraint ? (
                      <text
                        x={label[0] - nx * unit * 1.2}
                        y={label[1] - ny * unit * 1.2}
                        textAnchor="middle"
                        dominantBaseline="middle"
                        className="sketch-constraint-label"
                        fontSize={unit * 1.35}
                      >
                        {constraint === "horizontal" ? "H" : "V"}
                      </text>
                    ) : null}
                  </g>
                );
              })}
              {profile.points.map((point, index) => (
                <circle
                  key={`vertex-${index}`}
                  cx={point[0]}
                  cy={point[1]}
                  r={selected.kind === "vertex" && selected.index === index ? unit * 1.15 : unit * 0.85}
                  className={`sketch-vertex ${selected.kind === "vertex" && selected.index === index ? "is-selected" : ""}`}
                  strokeWidth={unit * 0.14}
                  onPointerDown={(event) => {
                    event.currentTarget.setPointerCapture(event.pointerId);
                    dragRef.current = index;
                    setSelected({ kind: "vertex", index });
                  }}
                  onPointerMove={(event) => dragVertex(event, index)}
                  onPointerUp={() => {
                    dragRef.current = null;
                  }}
                  onPointerCancel={() => {
                    dragRef.current = null;
                  }}
                />
              ))}
            </svg>
            <div className="sketch-canvas-foot">
              <span className="mono">Drag vertices · click an edge · 1 unit = 1 mm</span>
              <label className="sketch-snap">
                <input type="checkbox" checked={snap} onChange={(event) => setSnap(event.target.checked)} />
                <span>0.5 mm snap</span>
              </label>
            </div>
          </div>

          <aside className="sketch-side">
            <section className="sketch-block">
              <span className="eyebrow">Profile</span>
              <div className="sketch-presets">
                {SKETCH_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    className="chip"
                    onClick={() => {
                      void commit(preset.profile);
                      setSelected({ kind: "edge", index: 0 });
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <dl className="sketch-stats">
                <div>
                  <dt>Vertices</dt>
                  <dd>{profile.points.length}</dd>
                </div>
                <div>
                  <dt>Area</dt>
                  <dd>{Math.abs(area).toFixed(1)} mm²</dd>
                </div>
                <div>
                  <dt>Bounds</dt>
                  <dd>
                    {bounds.width} × {bounds.depth} mm
                  </dd>
                </div>
              </dl>
              <label className="sketch-dimension">
                <span className="mono">Corner arcs</span>
                <div>
                  <input
                    type="number"
                    min="0"
                    max="500"
                    step="0.1"
                    value={profile.cornerRadius}
                    onChange={(event) => setCornerRadius(event.target.value)}
                  />
                  <span className="mono">mm</span>
                </div>
              </label>
              <p className="mono sketch-loop-note">
                {profile.holes.length} circular loop{profile.holes.length === 1 ? "" : "s"} · corner arcs R{profile.cornerRadius}
              </p>
            </section>

            <section className="sketch-block">
              <div className="sketch-block-head">
                <span className="eyebrow">Edge {selectedEdge + 1}</span>
                <span className="mono">{activeLength.toFixed(2)} mm</span>
              </div>
              <div className="sketch-constraint-row">
                <button
                  className={`chip ${selectedConstraint === "horizontal" ? "is-active" : ""}`}
                  onClick={() => setConstraint(selectedConstraint === "horizontal" ? null : "horizontal", selectedEdge)}
                >
                  Horizontal
                </button>
                <button
                  className={`chip ${selectedConstraint === "vertical" ? "is-active" : ""}`}
                  onClick={() => setConstraint(selectedConstraint === "vertical" ? null : "vertical", selectedEdge)}
                >
                  Vertical
                </button>
                <button className="chip" onClick={() => setConstraint(null, selectedEdge)}>
                  Free
                </button>
              </div>
              <label className="sketch-dimension">
                <span className="mono">Driving length</span>
                <div>
                  <input
                    type="number"
                    min="0.1"
                    max="2000"
                    step="0.1"
                    value={selectedLength}
                    placeholder="free"
                    onChange={(event) => setLength(selectedEdge, event.target.value)}
                  />
                  <span className="mono">mm</span>
                </div>
              </label>
              <div className="sketch-vertex-actions">
                <button className="btn v2-small" onClick={() => void commit(splitSketch(profile, selectedEdge))}>
                  Split edge
                </button>
                <button
                  className="btn v2-small"
                  disabled={profile.points.length <= 3 || selected.kind !== "vertex"}
                  onClick={() => {
                    if (selected.kind !== "vertex") return;
                    void commit(removeSketchPoint(profile, selected.index));
                    setSelected({ kind: "edge", index: Math.max(0, selected.index - 1) });
                  }}
                >
                  Delete vertex
                </button>
              </div>
            </section>

            <section className="sketch-block">
              <div className="sketch-block-head">
                <span className="eyebrow">Circular loops</span>
                <button className="btn v2-small" onClick={addHole} disabled={profile.holes.length >= 24}>
                  Add hole
                </button>
              </div>
              {profile.holes.length ? (
                profile.holes.map((hole, index) => (
                  <div className="sketch-hole-row" key={`hole-row-${index}`}>
                    <label>
                      <span className="mono">X</span>
                      <input
                        type="number"
                        step="0.1"
                        value={hole.x}
                        onChange={(event) => updateHole(index, "x", event.target.value)}
                      />
                    </label>
                    <label>
                      <span className="mono">Y</span>
                      <input
                        type="number"
                        step="0.1"
                        value={hole.y}
                        onChange={(event) => updateHole(index, "y", event.target.value)}
                      />
                    </label>
                    <label>
                      <span className="mono">R</span>
                      <input
                        type="number"
                        min="0.1"
                        step="0.1"
                        value={hole.radius}
                        onChange={(event) => updateHole(index, "radius", event.target.value)}
                      />
                    </label>
                    <button className="sketch-hole-delete" onClick={() => removeHole(index)} aria-label={`Delete hole ${index + 1}`}>
                      ×
                    </button>
                  </div>
                ))
              ) : (
                <p className="brep-muted">No circular loops. Add a hole to cut a circle from the extruded face.</p>
              )}
            </section>

            <section className="sketch-block">
              <span className="eyebrow">Extrude</span>
              <label className="sketch-dimension">
                <span className="mono">Height</span>
                <div>
                  <input
                    type="number"
                    min="0.5"
                    max="500"
                    step="0.1"
                    value={height}
                    onChange={(event) => setHeight(event.target.value)}
                  />
                  <span className="mono">mm</span>
                </div>
              </label>
              <label className="sketch-dimension">
                <span className="mono">Operation</span>
                <select value={operation} onChange={(event) => setOperation(event.target.value)}>
                  <option value="add">Add material</option>
                  <option value="cut">Cut material</option>
                </select>
              </label>
            </section>

            {error ? <p className="sketch-error">{error}</p> : null}
            <button className="btn btn-primary sketch-apply" onClick={apply} disabled={busy || !ready || Boolean(error)}>
              {busy ? "Building…" : "Apply profile & rebuild"}
            </button>
            <p className="mono sketch-attribution">
              FreeCAD PlaneGCS solver · OpenCascade extrusion by Cadgo · fork provenance in docs/forks.md
            </p>
          </aside>
        </div>
      </div>
    </div>
  );
}
