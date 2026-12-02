"use client";

import { useMemo, useRef, useState } from "react";
import {
  DEFAULT_ENTITY_SKETCH,
  ENTITY_PRESETS,
  arcGeometry,
  entitySketchBounds,
  parseEntitySketch,
  segmentEnd,
  segmentStart,
  type EntityConstraint,
  type EntityLoop,
  type EntityPoint,
  type EntityRef,
  type EntitySegment,
  type EntitySketch,
} from "@/lib/sketch/entities";
import type { BrepFeature } from "@/lib/brep/features";

type Tool = "select" | "line" | "arc" | "circle" | "spline";
type Selection = EntityRef;
type DragPart = "start" | "mid" | "end" | "center" | "radius" | `p${number}`;
type DragState = { loop: number; segment: number; part: DragPart };
type Role = "outer" | "hole" | "construction";

const PROJECT = (point: EntityPoint): EntityPoint => [point[0], -point[1]];

function distance(a: EntityPoint, b: EntityPoint): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function midpoint(a: EntityPoint, b: EntityPoint): EntityPoint {
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
}

function segmentMid(segment: EntitySegment): EntityPoint {
  if (segment.type === "line") return midpoint(segment.start, segment.end);
  if (segment.type === "arc") return segment.mid;
  if (segment.type === "spline") return segment.points[Math.floor(segment.points.length / 2)] ?? segment.points[0];
  return segment.center;
}

function catmullRomPath(points: EntityPoint[]): string {
  if (!points.length) return "";
  const projected = points.map(PROJECT);
  if (projected.length === 1) return `M${projected[0][0]} ${projected[0][1]}`;
  if (projected.length === 2) return `M${projected[0][0]} ${projected[0][1]}L${projected[1][0]} ${projected[1][1]}`;
  let path = `M${projected[0][0]} ${projected[0][1]}`;
  for (let index = 0; index < projected.length - 1; index += 1) {
    const p0 = projected[Math.max(0, index - 1)];
    const p1 = projected[index];
    const p2 = projected[index + 1];
    const p3 = projected[Math.min(projected.length - 1, index + 2)];
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    path += `C${c1[0]} ${c1[1]} ${c2[0]} ${c2[1]} ${p2[0]} ${p2[1]}`;
  }
  return path;
}

function segmentPath(segment: EntitySegment): string | null {
  if (segment.type === "circle") return null;
  if (segment.type === "spline") return catmullRomPath(segment.points);
  const [x1, y1] = PROJECT(segment.start);
  if (segment.type === "line") {
    const [x2, y2] = PROJECT(segment.end);
    return `M${x1} ${y1}L${x2} ${y2}`;
  }
  const geometry = arcGeometry(segment);
  if (!geometry) return null;
  const [x2, y2] = PROJECT(segment.end);
  const largeArc = geometry.sweep > Math.PI ? 1 : 0;
  const sweep = geometry.clockwise ? 1 : 0;
  return `M${x1} ${y1}A${geometry.radius} ${geometry.radius} 0 ${largeArc} ${sweep} ${x2} ${y2}`;
}

function isPairConstraint(
  constraint: EntityConstraint,
): constraint is Extract<EntityConstraint, { type: "tangent" | "equal" | "symmetry" }> {
  return constraint.type === "tangent" || constraint.type === "equal" || constraint.type === "symmetry";
}

function constraintText(constraint: EntityConstraint): string {
  const ref = (value: EntityRef) => `L${value.loop + 1}.S${value.segment + 1}`;
  if (constraint.type === "horizontal" || constraint.type === "vertical") {
    return `${constraint.type === "horizontal" ? "H" : "V"} ${ref({ loop: constraint.loop, segment: constraint.segment })}`;
  }
  if (constraint.type === "length") return `${constraint.value} mm length ${ref({ loop: constraint.loop, segment: constraint.segment })}`;
  if (constraint.type === "radius") return `R${constraint.value} ${ref({ loop: constraint.loop, segment: constraint.segment })}`;
  if (constraint.type === "angle") return `Angle ${constraint.value}° ${ref(constraint.a)} ↔ ${ref(constraint.b)}`;
  if (!isPairConstraint(constraint)) return "";
  const label = constraint.type === "tangent" ? "Tangent" : constraint.type === "equal" ? "Equal" : "Symmetric";
  return `${label} ${ref(constraint.a)} ↔ ${ref(constraint.b)}`;
}

function sameRef(a: EntityRef, b: EntityRef): boolean {
  return a.loop === b.loop && a.segment === b.segment;
}

function pairRef(
  a: EntityRef,
  b: EntityRef,
  constraint: Extract<EntityConstraint, { type: "tangent" | "equal" | "symmetry" }>,
): boolean {
  return (sameRef(a, constraint.a) && sameRef(b, constraint.b)) || (sameRef(a, constraint.b) && sameRef(b, constraint.a));
}

function compatiblePair(a: EntitySegment, b: EntitySegment, type: "tangent" | "equal" | "angle" | "symmetry"): boolean {
  if (type === "angle") return a.type === "line" && b.type === "line";
  if (type === "symmetry") return a.type !== "circle" && b.type !== "circle";
  if (type === "tangent") {
    if (a.type === "line" && b.type === "line") return false;
    return true;
  }
  return (a.type === "line") === (b.type === "line");
}

function cloneLoops(loops: EntityLoop[]): EntityLoop[] {
  return loops.map((loop) => ({
    ...loop,
    cornerRadii: [...loop.cornerRadii],
    segments: loop.segments.map((segment) => {
      if (segment.type === "circle") {
        return { ...segment, center: [...segment.center] as EntityPoint };
      }
      if (segment.type === "arc") {
        return {
          ...segment,
          start: [...segment.start] as EntityPoint,
          mid: [...segment.mid] as EntityPoint,
          end: [...segment.end] as EntityPoint,
        };
      }
      if (segment.type === "spline") {
        return { ...segment, points: segment.points.map((point) => [...point] as EntityPoint) };
      }
      return { ...segment, start: [...segment.start] as EntityPoint, end: [...segment.end] as EntityPoint };
    }),
  }));
}

export function EntitySketchEditor({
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
  const initial = parseEntitySketch(feature.values) ?? DEFAULT_ENTITY_SKETCH;
  const [sketch, setSketch] = useState<EntitySketch>(initial);
  const [height, setHeight] = useState(String(feature.values.height ?? 6));
  const [operation, setOperation] = useState(String(feature.values.operation ?? "add"));
  const [tool, setTool] = useState<Tool>("select");
  const [role, setRole] = useState<Role>("outer");
  const [pending, setPending] = useState<EntityPoint[]>([]);
  const [activeLoop, setActiveLoop] = useState<number | null>(null);
  const [selected, setSelected] = useState<Selection | null>(null);
  const [selectedB, setSelectedB] = useState<Selection | null>(null);
  const [hover, setHover] = useState<EntityPoint | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [snap, setSnap] = useState(true);
  const [angleValue, setAngleValue] = useState("90");
  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<DragState | null>(null);

  const bounds = useMemo(() => {
    let minX = -80;
    let maxX = 80;
    let minY = -60;
    let maxY = 60;
    if (sketch.loops.length) {
      const base = entitySketchBounds(sketch);
      minX = base.minX;
      maxX = base.maxX;
      minY = base.minY;
      maxY = base.maxY;
    }
    const margin = Math.max(10, Math.max(maxX - minX, maxY - minY) * 0.18);
    const width = Math.max(180, maxX - minX + margin * 2);
    const depth = Math.max(120, maxY - minY + margin * 2);
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    return {
      minX: centerX - width / 2,
      maxX: centerX + width / 2,
      minY: centerY - depth / 2,
      maxY: centerY + depth / 2,
      width,
      depth,
    };
  }, [sketch]);

  const unit = Math.min(bounds.width, bounds.depth) / 80;
  const gridStep = bounds.width > 220 ? 20 : bounds.width > 100 ? 10 : 5;
  const outerCount = sketch.loops.filter((loop) => loop.role === "outer").length;
  const holeCount = sketch.loops.filter((loop) => loop.role === "hole").length;
  const constructionCount = sketch.loops.filter((loop) => loop.role === "construction").length;
  const arcCount = sketch.loops.reduce((sum, loop) => sum + loop.segments.filter((segment) => segment.type === "arc").length, 0);
  const circleCount = sketch.loops.reduce((sum, loop) => sum + loop.segments.filter((segment) => segment.type === "circle").length, 0);

  const selectedSegment = selected ? sketch.loops[selected.loop]?.segments[selected.segment] ?? null : null;
  const selectedOther = selectedB ? sketch.loops[selectedB.loop]?.segments[selectedB.segment] ?? null : null;
  const selectedLoop = selected ? sketch.loops[selected.loop] : null;

  function worldPoint(event: { clientX: number; clientY: number }): EntityPoint | null {
    const svg = svgRef.current;
    if (!svg) return null;
    const matrix = svg.getScreenCTM();
    if (!matrix) return null;
    const point = svg.createSVGPoint();
    point.x = event.clientX;
    point.y = event.clientY;
    const world = point.matrixTransform(matrix.inverse());
    const x = snap ? Math.round(world.x * 2) / 2 : world.x;
    const y = snap ? Math.round(-world.y * 2) / 2 : -world.y;
    return [x, y];
  }

  function snapPoint(point: EntityPoint): EntityPoint {
    let best: EntityPoint = point;
    let bestDistance = 1.6;
    for (const loop of sketch.loops) {
      for (const segment of loop.segments) {
        if (segment.type === "circle") continue;
        const endpoints = segment.type === "spline" ? segment.points : [segment.start, segment.end];
        for (const endpoint of endpoints) {
          const gap = distance(point, endpoint);
          if (gap < bestDistance) {
            best = endpoint;
            bestDistance = gap;
          }
        }
      }
    }
    return [...best];
  }

  function addSegment(segment: EntitySegment, targetRole: Role = role): Selection {
    const loopIndex = activeLoop ?? sketch.loops.length;
    const segmentIndex = activeLoop === null ? 0 : sketch.loops[activeLoop].segments.length;
    const loops =
      activeLoop === null
        ? [...sketch.loops, { role: targetRole, segments: [segment], cornerRadii: [0] }]
        : sketch.loops.map((loop, index) =>
            index === activeLoop
              ? { ...loop, segments: [...loop.segments, segment], cornerRadii: [...loop.cornerRadii, 0] }
              : loop,
          );
    setSketch({ ...sketch, loops });
    if (activeLoop === null) setActiveLoop(loopIndex);
    return { loop: loopIndex, segment: segmentIndex };
  }

  function addCircle(center: EntityPoint, radius: number) {
    const loopIndex = sketch.loops.length;
    const loops = [...sketch.loops, { role, segments: [{ type: "circle" as const, center, radius }], cornerRadii: [0] }];
    setSketch({ ...sketch, loops });
    setSelected({ loop: loopIndex, segment: 0 });
    setSelectedB(null);
    setActiveLoop(null);
    setPending([]);
  }

  function closeLoop() {
    if (activeLoop === null) return;
    const loop = sketch.loops[activeLoop];
    const first = loop.segments[0];
    const last = loop.segments[loop.segments.length - 1];
    if (first.type === "circle" || last.type === "circle") return;
    const firstStart = segmentStart(first);
    const lastEnd = segmentEnd(last);
    if (!firstStart || !lastEnd) return;
    const loops = [...sketch.loops];
    const segments = [...loop.segments];
    if (distance(firstStart, lastEnd) > 0.1) {
      segments.push({ type: "line", start: [...lastEnd], end: [...firstStart] });
    }
    loops[activeLoop] = { ...loop, segments, cornerRadii: [...loop.cornerRadii, ...(segments.length > loop.segments.length ? [0] : [])] };
    setSketch({ ...sketch, loops });
    setSelected({ loop: activeLoop, segment: segments.length - 1 });
    setSelectedB(null);
    setActiveLoop(null);
    setPending([]);
  }

  function closeIfNear(loopIndex: number, selection: Selection, firstStart: EntityPoint, point: EntityPoint) {
    if (distance(firstStart, point) > 2.5) return false;
    setSketch((current) => {
      const loops = cloneLoops(current.loops);
      const segment = loops[loopIndex]?.segments[selection.segment];
      if (segment?.type === "spline") {
        segment.points[segment.points.length - 1] = [...firstStart] as EntityPoint;
      } else if (segment && segment.type !== "circle") {
        segment.end = [...firstStart] as EntityPoint;
      }
      return { ...current, loops };
    });
    setActiveLoop(null);
    setPending([]);
    return true;
  }

  function handleDrawClick(event: React.MouseEvent<SVGSVGElement>) {
    if (tool === "select") {
      setSelected(null);
      setSelectedB(null);
      return;
    }
    const point = snapPoint(worldPoint(event) ?? [0, 0]);
    if (tool === "line") {
      if (!pending.length) {
        setPending([point]);
        return;
      }
      const start = pending[pending.length - 1];
      if (distance(start, point) < 0.1) return;
      const selection = addSegment({ type: "line", start: [...start], end: [...point] });
      setPending([point]);
      setSelected(selection);
      setSelectedB(null);
      const loopIndex = activeLoop ?? selection.loop;
      const loop = sketch.loops[loopIndex];
      const first = loop?.segments[0];
      const firstStart = first ? segmentStart(first) : null;
      if (activeLoop !== null && firstStart) {
        closeIfNear(loopIndex, selection, firstStart, point);
      }
      return;
    }
    if (tool === "spline") {
      if (pending.length < 16) setPending([...pending, point]);
      return;
    }
    if (tool === "arc") {
      if (pending.length < 2) {
        setPending([...pending, point]);
        return;
      }
      const start = pending[0];
      const mid = pending[1];
      if (distance(start, mid) < 0.1 || distance(mid, point) < 0.1) return;
      const selection = addSegment({ type: "arc", start: [...start], mid: [...mid], end: [...point] });
      setPending([point]);
      setSelected(selection);
      setSelectedB(null);
      const loopIndex = activeLoop ?? selection.loop;
      const loop = sketch.loops[loopIndex];
      const first = loop?.segments[0];
      const firstStart = first ? segmentStart(first) : null;
      if (activeLoop !== null && firstStart) {
        closeIfNear(loopIndex, selection, firstStart, point);
      }
      return;
    }
    if (!pending.length) {
      setPending([point]);
      return;
    }
    const radius = distance(pending[0], point);
    if (radius < 0.5) return;
    addCircle(pending[0], Math.round(radius * 10) / 10);
  }

  function finishSpline() {
    if (pending.length < 2) return;
    const selection = addSegment({ type: "spline", points: pending.map((point) => [...point] as EntityPoint) });
    setSelected(selection);
    setSelectedB(null);
    setPending([]);
    const loopIndex = activeLoop ?? selection.loop;
    const first = sketch.loops[loopIndex]?.segments[0];
    const firstStart = first ? segmentStart(first) : null;
    if (activeLoop !== null && firstStart) {
      closeIfNear(loopIndex, selection, firstStart, pending[pending.length - 1]);
    }
  }

  function setCornerRadius(raw: string) {
    if (!selected) return;
    const value = Number(raw);
    const radius = Number.isFinite(value) && value > 0 ? Math.min(value, 500) : 0;
    setSketch({
      ...sketch,
      loops: sketch.loops.map((loop, loopIndex) =>
        loopIndex === selected.loop
          ? {
              ...loop,
              cornerRadii: loop.cornerRadii.map((item, index) => (index === selected.segment ? radius : item)),
            }
          : loop,
      ),
    });
  }

  function toggleSymmetry() {
    if (!selected || !selectedB || !selectedSegment || !selectedOther) return;
    if (!compatiblePair(selectedSegment, selectedOther, "symmetry")) return;
    const existing = sketch.constraints.findIndex(
      (constraint) =>
        constraint.type === "symmetry" && isPairConstraint(constraint) && pairRef(selected, selectedB, constraint),
    );
    const constraints =
      existing >= 0
        ? sketch.constraints.filter((_, index) => index !== existing)
        : [...sketch.constraints, { type: "symmetry", a: selected, b: selectedB } as EntityConstraint];
    setSketch({ ...sketch, constraints });
  }

  function applyAngle() {
    if (!selected || !selectedB || !selectedSegment || !selectedOther) return;
    if (!compatiblePair(selectedSegment, selectedOther, "angle")) return;
    const value = Number(angleValue);
    if (!Number.isFinite(value) || value <= 0 || value >= 360) {
      setError("Angle must be between 0 and 360 degrees.");
      return;
    }
    const constraints = sketch.constraints.filter(
      (constraint) =>
        !(
          constraint.type === "angle" &&
          ((sameRef(selected, constraint.a) && sameRef(selectedB, constraint.b)) ||
            (sameRef(selected, constraint.b) && sameRef(selectedB, constraint.a)))
        ),
    );
    constraints.push({ type: "angle", a: selected, b: selectedB, value });
    setSketch({ ...sketch, constraints });
    setError(null);
  }

  function handlePointerMove(event: React.PointerEvent<SVGSVGElement>) {
    const point = worldPoint(event);
    if (!point) return;
    if (dragRef.current) {
      const drag = dragRef.current;
      setSketch((current) => moveGeometry(current, drag, point, snap));
      return;
    }
    if (tool !== "select") setHover(point);
  }

  function startDrag(event: React.PointerEvent, drag: DragState, selection: Selection) {
    if (tool !== "select") return;
    event.preventDefault();
    event.stopPropagation();
    svgRef.current?.setPointerCapture(event.pointerId);
    dragRef.current = drag;
    setSelected(selection);
    setSelectedB(null);
    setHover(null);
  }

  function endDrag(event: React.PointerEvent) {
    if (dragRef.current) {
      dragRef.current = null;
      svgRef.current?.releasePointerCapture(event.pointerId);
    }
  }

  function toggleHV(type: "horizontal" | "vertical") {
    if (!selected || !selectedSegment || selectedSegment.type !== "line") return;
    const constraints = sketch.constraints.filter(
      (constraint) =>
        !(
          (constraint.type === "horizontal" || constraint.type === "vertical") &&
          constraint.loop === selected.loop &&
          constraint.segment === selected.segment
        ),
    );
    const current = sketch.constraints.find(
      (constraint) =>
        (constraint.type === "horizontal" || constraint.type === "vertical") &&
        constraint.loop === selected.loop &&
        constraint.segment === selected.segment,
    );
    if (!current || current.type !== type) {
      constraints.push({ type, loop: selected.loop, segment: selected.segment });
    }
    setSketch({ ...sketch, constraints });
  }

  function setDimension(type: "length" | "radius", raw: string) {
    if (!selected) return;
    const constraints = sketch.constraints.filter(
      (constraint) =>
        !(constraint.type === type && constraint.loop === selected.loop && constraint.segment === selected.segment),
    );
    const value = Number(raw);
    if (Number.isFinite(value) && value > 0.01) {
      constraints.push({ type, loop: selected.loop, segment: selected.segment, value });
    }
    setSketch({ ...sketch, constraints });
  }

  function togglePair(type: "tangent" | "equal") {
    if (!selected || !selectedB || !selectedSegment || !selectedOther) return;
    if (!compatiblePair(selectedSegment, selectedOther, type)) return;
    const existing = sketch.constraints.findIndex(
      (constraint) =>
        constraint.type === type && isPairConstraint(constraint) && pairRef(selected, selectedB, constraint),
    );
    const constraints =
      existing >= 0
        ? sketch.constraints.filter((_, index) => index !== existing)
        : [...sketch.constraints, { type, a: selected, b: selectedB }];
    setSketch({ ...sketch, constraints });
  }

  function removeConstraint(index: number) {
    setSketch({ ...sketch, constraints: sketch.constraints.filter((_, item) => item !== index) });
  }

  function toggleLoopRole() {
    if (!selected) return;
    setSketch({
      ...sketch,
      loops: sketch.loops.map((loop, index) =>
        index === selected.loop
          ? {
              ...loop,
              role:
                loop.role === "outer"
                  ? "hole"
                  : loop.role === "hole"
                    ? "construction"
                    : "outer",
            }
          : loop,
      ),
    });
  }

  function applyPreset(preset: EntitySketch) {
    setSketch(preset);
    setActiveLoop(null);
    setPending([]);
    setSelected(null);
    setSelectedB(null);
    setTool("select");
    setError(null);
  }

  function clearSketch() {
    setSketch({ loops: [], constraints: [] });
    setActiveLoop(null);
    setPending([]);
    setSelected(null);
    setSelectedB(null);
    setTool("line");
    setRole("outer");
  }

  function apply() {
    if (!sketch.loops.some((loop) => loop.role === "outer")) {
      setError("Draw at least one outer loop before applying.");
      return;
    }
    if (sketch.loops.some((loop) => !loop.segments.length)) {
      setError("Every loop needs at least one segment.");
      return;
    }
    const heightValue = Number(height);
    if (!Number.isFinite(heightValue) || heightValue <= 0) {
      setError("Extrude height must be greater than zero.");
      return;
    }
    onApply({
      loops: JSON.stringify(sketch.loops),
      constraints: JSON.stringify(sketch.constraints),
      height: Math.min(heightValue, 500),
      operation,
    });
  }

  const hConstraint = selected
    ? sketch.constraints.find(
        (constraint) =>
          (constraint.type === "horizontal" || constraint.type === "vertical") &&
          constraint.loop === selected.loop &&
          constraint.segment === selected.segment,
      )
    : null;
  const dimensionConstraint = selected
    ? sketch.constraints.find(
        (constraint) =>
          (constraint.type === "length" || constraint.type === "radius") &&
          constraint.loop === selected.loop &&
          constraint.segment === selected.segment,
      )
    : null;
  const pairSelected = Boolean(selected && selectedB);
  const pairCompatibleTangent = Boolean(selectedSegment && selectedOther && compatiblePair(selectedSegment, selectedOther, "tangent"));
  const pairCompatibleEqual = Boolean(selectedSegment && selectedOther && compatiblePair(selectedSegment, selectedOther, "equal"));
  const pairCompatibleAngle = Boolean(selectedSegment && selectedOther && compatiblePair(selectedSegment, selectedOther, "angle"));
  const pairCompatibleSymmetry = Boolean(selectedSegment && selectedOther && compatiblePair(selectedSegment, selectedOther, "symmetry"));
  const pairHasTangent = Boolean(
    selected && selectedB && sketch.constraints.some((constraint) => constraint.type === "tangent" && isPairConstraint(constraint) && pairRef(selected, selectedB, constraint)),
  );
  const pairHasEqual = Boolean(
    selected && selectedB && sketch.constraints.some((constraint) => constraint.type === "equal" && isPairConstraint(constraint) && pairRef(selected, selectedB, constraint)),
  );
  const pairHasSymmetry = Boolean(
    selected && selectedB && sketch.constraints.some((constraint) => constraint.type === "symmetry" && isPairConstraint(constraint) && pairRef(selected, selectedB, constraint)),
  );
  const pairHasAngle = Boolean(
    selected &&
      selectedB &&
      sketch.constraints.some(
        (constraint) =>
          constraint.type === "angle" &&
          ((sameRef(selected, constraint.a) && sameRef(selectedB, constraint.b)) ||
            (sameRef(selected, constraint.b) && sameRef(selectedB, constraint.a))),
      ),
  );

  return (
    <div className="sketch-modal" role="dialog" aria-modal="true" aria-label="Entity sketch canvas">
      <div className="sketch-panel entity-canvas-panel">
        <header className="sketch-head">
          <div>
            <span className="eyebrow">Line / arc / spline / circle sketch</span>
            <h2>{feature.name}</h2>
          </div>
          <div className="sketch-head-actions">
            <span className={`sketch-solver-state ${error ? "is-error" : "is-ready"}`}>
              <span className="status-dot" /> {error ? "Needs attention" : "Canvas"}
            </span>
            <button className="btn v2-small" onClick={onClose} aria-label="Close entity sketch canvas">
              Close
            </button>
          </div>
        </header>

        <div className="entity-canvas-body">
          <div className="entity-canvas-wrap">
            <div className="entity-toolbar">
              {(["select", "line", "arc", "circle", "spline"] as Tool[]).map((item) => (
                <button
                  key={item}
                  className={`chip ${tool === item ? "is-active" : ""}`}
                  onClick={() => {
                    setTool(item);
                    setPending([]);
                  }}
                >
                  {item === "select" ? "Select" : item[0].toUpperCase() + item.slice(1)}
                </button>
              ))}
              <span className="entity-toolbar-divider" />
              <button className={`chip ${role === "outer" ? "is-active" : ""}`} onClick={() => setRole("outer")}>
                Outer
              </button>
              <button className={`chip ${role === "hole" ? "is-active" : ""}`} onClick={() => setRole("hole")}>
                Hole
              </button>
              <button
                className={`chip ${role === "construction" ? "is-active" : ""}`}
                onClick={() => setRole("construction")}
              >
                Construction
              </button>
              <button className="chip" onClick={finishSpline} disabled={tool !== "spline" || pending.length < 2}>
                Finish spline
              </button>
              <button className="chip" onClick={closeLoop} disabled={activeLoop === null}>
                Close loop
              </button>
              <button className="chip" onClick={() => { setActiveLoop(null); setPending([]); setTool("line"); }}>
                New loop
              </button>
              <span className="entity-toolbar-spacer" />
              <select
                className="entity-preset-select"
                aria-label="Entity sketch presets"
                defaultValue=""
                onChange={(event) => {
                  const preset = ENTITY_PRESETS.find((item) => item.id === event.target.value);
                  if (preset) applyPreset(preset.sketch);
                  event.target.value = "";
                }}
              >
                <option value="" disabled>Presets…</option>
                {ENTITY_PRESETS.map((preset) => (
                  <option key={preset.id} value={preset.id}>{preset.label}</option>
                ))}
              </select>
              <button className="chip" onClick={clearSketch}>Clear</button>
              <label className="sketch-snap">
                <input type="checkbox" checked={snap} onChange={(event) => setSnap(event.target.checked)} />
                <span>0.5 mm</span>
              </label>
            </div>

            <svg
              ref={svgRef}
              className="entity-canvas"
              viewBox={`${bounds.minX} ${-bounds.maxY} ${bounds.width} ${bounds.depth}`}
              aria-label="Direct entity sketch canvas"
              onClick={handleDrawClick}
              onPointerMove={handlePointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              onPointerLeave={() => {
                if (!dragRef.current) setHover(null);
              }}
            >
              <defs>
                <pattern id="entity-canvas-grid" width={gridStep} height={gridStep} patternUnits="userSpaceOnUse">
                  <path
                    d={`M ${gridStep} 0 H 0 V ${gridStep}`}
                    fill="none"
                    stroke="rgba(255,255,255,.085)"
                    strokeWidth={unit * 0.04}
                  />
                </pattern>
              </defs>
              <rect x={bounds.minX} y={-bounds.maxY} width={bounds.width} height={bounds.depth} fill="url(#entity-canvas-grid)" />
              <line x1={bounds.minX} y1={0} x2={bounds.maxX} y2={0} className="sketch-axis" strokeWidth={unit * 0.06} />
              <line x1={0} y1={-bounds.maxY} x2={0} y2={-bounds.minY} className="sketch-axis" strokeWidth={unit * 0.06} />

              {sketch.loops.map((loop, loopIndex) => (
                <g key={`loop-${loopIndex}`} className={`entity-loop entity-loop-${loop.role}`}>
                  {loop.segments.map((segment, segmentIndex) => {
                    const selection = { loop: loopIndex, segment: segmentIndex };
                    const isSelected = Boolean(selected && sameRef(selected, selection));
                    if (segment.type === "circle") {
                      const [cx, cy] = PROJECT(segment.center);
                      return (
                        <g key={`segment-${loopIndex}-${segmentIndex}`}>
                          <circle
                            cx={cx}
                            cy={cy}
                            r={segment.radius}
                            className={`entity-circle ${loop.role === "hole" ? "is-hole" : ""} ${isSelected ? "is-selected" : ""}`}
                          />
                          <circle
                            cx={cx}
                            cy={cy}
                            r={segment.radius}
                            fill="none"
                            stroke="transparent"
                            strokeWidth={unit * 2}
                            data-segment={`${loopIndex}-${segmentIndex}`}
                            style={{ pointerEvents: tool === "select" ? "stroke" : "none", cursor: "pointer" }}
                            onClick={(event) => {
                              event.stopPropagation();
                              setSelected(selection);
                              setSelectedB(null);
                            }}
                          />
                          <circle
                            cx={cx}
                            cy={cy}
                            r={unit * 0.75}
                            className="entity-handle"
                            data-handle={`${loopIndex}-${segmentIndex}-center`}
                            style={{ pointerEvents: tool === "select" ? "auto" : "none" }}
                            onPointerDown={(event) => startDrag(event, { ...selection, part: "center" }, selection)}
                            onClick={(event) => event.stopPropagation()}
                          />
                          <line
                            x1={cx}
                            y1={cy}
                            x2={cx + segment.radius}
                            y2={cy}
                            className="entity-radius-guide"
                            strokeWidth={unit * 0.08}
                          />
                          <circle
                            cx={cx + segment.radius}
                            cy={cy}
                            r={unit * 0.75}
                            className="entity-handle entity-handle-radius"
                            data-handle={`${loopIndex}-${segmentIndex}-radius`}
                            style={{ pointerEvents: tool === "select" ? "auto" : "none" }}
                            onPointerDown={(event) => startDrag(event, { ...selection, part: "radius" }, selection)}
                            onClick={(event) => event.stopPropagation()}
                          />
                          <text
                            x={cx}
                            y={cy - segment.radius - unit * 0.8}
                            textAnchor="middle"
                            className="sketch-dim-label"
                            fontSize={unit * 1.35}
                          >
                            ⌀{(segment.radius * 2).toFixed(1)}
                          </text>
                        </g>
                      );
                    }
                    const path = segmentPath(segment);
                    if (!path) return null;
                    return (
                      <g key={`segment-${loopIndex}-${segmentIndex}`}>
                        <path
                          d={path}
                          className={`entity-segment ${isSelected ? "is-selected" : ""}`}
                          fill="none"
                          strokeWidth={unit * 0.13}
                        />
                        <path
                          d={path}
                          fill="none"
                          stroke="transparent"
                          strokeWidth={unit * 2}
                          data-segment={`${loopIndex}-${segmentIndex}`}
                          style={{ pointerEvents: tool === "select" ? "stroke" : "none", cursor: "pointer" }}
                          onClick={(event) => {
                            event.stopPropagation();
                            if (event.shiftKey && selected) {
                              if (!sameRef(selected, selection)) setSelectedB(selection);
                            } else {
                              setSelected(selection);
                              setSelectedB(null);
                            }
                          }}
                        />
                        {(() => {
                          const handles: { part: DragPart; point: EntityPoint }[] =
                            segment.type === "spline"
                              ? segment.points.map((point, pointIndex) => ({ part: `p${pointIndex}` as DragPart, point }))
                              : segment.type === "arc"
                                ? [
                                    { part: "start", point: segment.start },
                                    { part: "mid", point: segment.mid },
                                    { part: "end", point: segment.end },
                                  ]
                                : [
                                    { part: "start", point: segment.start },
                                    { part: "end", point: segment.end },
                                  ];
                          return handles.map(({ part, point }) => {
                            const [x, y] = PROJECT(point);
                            return (
                              <circle
                                key={`handle-${loopIndex}-${segmentIndex}-${part}`}
                                cx={x}
                                cy={y}
                                r={unit * 0.75}
                                className={`entity-handle ${isSelected ? "is-selected" : ""}`}
                                data-handle={`${loopIndex}-${segmentIndex}-${part}`}
                                style={{ pointerEvents: tool === "select" ? "auto" : "none" }}
                                onPointerDown={(event) =>
                                  startDrag(
                                    event,
                                    { loop: loopIndex, segment: segmentIndex, part },
                                    selection,
                                  )
                                }
                                onClick={(event) => event.stopPropagation()}
                              />
                            );
                          });
                        })()}
                        {(() => {
                          const mid = segmentMid(segment);
                          const [x, y] = PROJECT(mid);
                          const badges: string[] = [];
                          for (const constraint of sketch.constraints) {
                            if (constraint.type === "horizontal" || constraint.type === "vertical") {
                              if (constraint.loop === loopIndex && constraint.segment === segmentIndex) badges.push(constraint.type === "horizontal" ? "H" : "V");
                            } else if (constraint.type === "length" || constraint.type === "radius") {
                              if (constraint.loop === loopIndex && constraint.segment === segmentIndex) badges.push(`${constraint.type === "radius" ? "R" : "L"}${constraint.value}`);
                            } else if (constraint.type === "tangent" || constraint.type === "equal" || constraint.type === "symmetry") {
                              if (sameRef({ loop: loopIndex, segment: segmentIndex }, constraint.a) || sameRef({ loop: loopIndex, segment: segmentIndex }, constraint.b)) {
                                badges.push(constraint.type === "tangent" ? "T" : constraint.type === "equal" ? "=" : "S");
                              }
                            } else if (constraint.type === "angle") {
                              if (sameRef({ loop: loopIndex, segment: segmentIndex }, constraint.a) || sameRef({ loop: loopIndex, segment: segmentIndex }, constraint.b)) {
                                badges.push(`A${constraint.value}`);
                              }
                            }
                          }
                          return (
                            <>
                              <text x={x} y={y - unit * 1.2} textAnchor="middle" className="sketch-dim-label" fontSize={unit * 1.25}>
                                {segment.type === "line"
                                  ? distance(segment.start, segment.end).toFixed(1)
                                  : segment.type === "arc"
                                    ? `R${arcGeometry(segment)?.radius.toFixed(1) ?? "?"}`
                                    : "SPLINE"}
                              </text>
                              <text x={x} y={y - unit * 2.4} textAnchor="middle" className="sketch-constraint-label" fontSize={unit * 1.15}>
                                {badges.join(" ")}
                              </text>
                            </>
                          );
                        })()}
                      </g>
                    );
                  })}
                </g>
              ))}

              {pending.length ? (
                <g>
                  {pending.map((point, index) => {
                    const [x, y] = PROJECT(point);
                    return <circle key={`pending-${index}`} cx={x} cy={y} r={unit * 0.8} className="entity-pending-point" />;
                  })}
                  {hover ? (() => {
                    if (tool === "circle" && pending.length === 1) {
                      const [cx, cy] = PROJECT(pending[0]);
                      return <circle cx={cx} cy={cy} r={distance(pending[0], hover)} className="entity-rubber" fill="none" strokeDasharray={`${unit * 0.4} ${unit * 0.3}`} strokeWidth={unit * 0.1} />;
                    }
                    if (tool === "line") {
                      const [x1, y1] = PROJECT(pending[pending.length - 1]);
                      const [x2, y2] = PROJECT(hover);
                      return <line x1={x1} y1={y1} x2={x2} y2={y2} className="entity-rubber" strokeDasharray={`${unit * 0.4} ${unit * 0.3}`} strokeWidth={unit * 0.1} />;
                    }
                    if (tool === "arc" && pending.length === 2) {
                      const [x1, y1] = PROJECT(pending[0]);
                      const [xm, ym] = PROJECT(pending[1]);
                      const [x2, y2] = PROJECT(hover);
                      return <path d={`M${x1} ${y1} Q${xm} ${ym} ${x2} ${y2}`} className="entity-rubber" fill="none" strokeDasharray={`${unit * 0.4} ${unit * 0.3}`} strokeWidth={unit * 0.1} />;
                    }
                    if (tool === "spline") {
                      return <path d={catmullRomPath([...pending, hover])} className="entity-rubber" fill="none" strokeDasharray={`${unit * 0.4} ${unit * 0.3}`} strokeWidth={unit * 0.1} />;
                    }
                    return null;
                  })() : null}
                </g>
              ) : null}
            </svg>
            <div className="entity-canvas-hint mono">
              {tool === "select"
                ? "Click a segment; shift-click a second for Tangent/Equal. Drag points, centres and radius handles."
                : tool === "line"
                  ? "Click points to draw lines. Close loop when the outline is complete."
                  : tool === "arc"
                    ? "Click start, a point on the arc, then the end."
                    : `Click centre, then edge for a ${role} circle.`}
            </div>
          </div>

          <aside className="entity-side">
            <section className="sketch-block">
              <span className="eyebrow">Sketch</span>
              <dl className="sketch-stats">
                <div><dt>Outer</dt><dd>{outerCount}</dd></div>
                <div><dt>Holes</dt><dd>{holeCount}</dd></div>
                <div><dt>Construction</dt><dd>{constructionCount}</dd></div>
                <div><dt>Arcs</dt><dd>{arcCount}</dd></div>
                <div><dt>Circles</dt><dd>{circleCount}</dd></div>
              </dl>
              <p className="mono sketch-loop-note">
                {sketch.loops.length} loop{sketch.loops.length === 1 ? "" : "s"} · {sketch.constraints.length} constraints
              </p>
            </section>

            <section className="sketch-block">
              <span className="eyebrow">Selection</span>
              {selected && selectedSegment ? (
                <>
                  <div className="entity-selection-head">
                    <span className="mono">
                      L{selected.loop + 1}.S{selected.segment + 1} · {selectedSegment.type}
                    </span>
                    <button className="chip" onClick={toggleLoopRole}>
                      {selectedLoop?.role === "outer"
                        ? "Make hole"
                        : selectedLoop?.role === "hole"
                          ? "Make construction"
                          : "Make outer"}
                    </button>
                  </div>
                  {selectedSegment.type === "line" ? (
                    <>
                      <div className="sketch-constraint-row">
                        <button className={`chip ${hConstraint?.type === "horizontal" ? "is-active" : ""}`} onClick={() => toggleHV("horizontal")}>
                          Horizontal
                        </button>
                        <button className={`chip ${hConstraint?.type === "vertical" ? "is-active" : ""}`} onClick={() => toggleHV("vertical")}>
                          Vertical
                        </button>
                        <button className="chip" onClick={() => setDimension("length", "")}>
                          Free length
                        </button>
                      </div>
                      <label className="sketch-dimension">
                        <span className="mono">Driving length</span>
                        <div>
                          <input
                            type="number"
                            min="0.1"
                            step="0.1"
                            value={dimensionConstraint?.type === "length" ? dimensionConstraint.value : ""}
                            placeholder={distance(selectedSegment.start, selectedSegment.end).toFixed(1)}
                            onChange={(event) => setDimension("length", event.target.value)}
                          />
                          <span className="mono">mm</span>
                        </div>
                      </label>
                    </>
                  ) : selectedSegment.type === "arc" || selectedSegment.type === "circle" ? (
                    <label className="sketch-dimension">
                      <span className="mono">{selectedSegment.type === "arc" ? "Arc radius" : "Circle radius"}</span>
                      <div>
                        <input
                          type="number"
                          min="0.1"
                          step="0.1"
                          value={dimensionConstraint?.type === "radius" ? dimensionConstraint.value : ""}
                          placeholder={
                            selectedSegment.type === "circle"
                              ? selectedSegment.radius.toFixed(1)
                              : arcGeometry(selectedSegment)?.radius.toFixed(1) ?? ""
                          }
                          onChange={(event) => setDimension("radius", event.target.value)}
                        />
                        <span className="mono">mm</span>
                      </div>
                    </label>
                  ) : (
                    <p className="mono sketch-loop-note">Spline: drag its control points; use the corner radius on the adjacent segment.</p>
                  )}
                  {selectedSegment.type !== "circle" ? (
                    <label className="sketch-dimension">
                      <span className="mono">Start corner R</span>
                      <div>
                        <input
                          type="number"
                          min="0"
                          step="0.1"
                          value={selectedLoop?.cornerRadii[selected.segment] ?? 0}
                          onChange={(event) => setCornerRadius(event.target.value)}
                        />
                        <span className="mono">mm</span>
                      </div>
                    </label>
                  ) : null}
                  <div className="sketch-constraint-row">
                    <button className={`chip ${pairHasTangent ? "is-active" : ""}`} disabled={!pairSelected || !pairCompatibleTangent} onClick={() => togglePair("tangent")}>
                      Tangent
                    </button>
                    <button className={`chip ${pairHasEqual ? "is-active" : ""}`} disabled={!pairSelected || !pairCompatibleEqual} onClick={() => togglePair("equal")}>
                      Equal
                    </button>
                    <button className={`chip ${pairHasSymmetry ? "is-active" : ""}`} disabled={!pairSelected || !pairCompatibleSymmetry} onClick={toggleSymmetry}>
                      Symmetric
                    </button>
                  </div>
                  {pairCompatibleAngle ? (
                    <div className="entity-angle-row">
                      <label className="sketch-dimension">
                        <span className="mono">Angle</span>
                        <div>
                          <input
                            type="number"
                            min="1"
                            max="359"
                            step="1"
                            value={angleValue}
                            onChange={(event) => setAngleValue(event.target.value)}
                          />
                          <span className="mono">°</span>
                        </div>
                      </label>
                      <button className={`chip ${pairHasAngle ? "is-active" : ""}`} onClick={applyAngle}>
                        Set angle
                      </button>
                    </div>
                  ) : null}
                  {!pairSelected ? <p className="mono sketch-loop-note">Shift-click a second segment to add Tangent, Equal, Symmetric or Angle.</p> : null}
                </>
              ) : (
                <p className="brep-muted">Select a line, arc or circle to constrain it.</p>
              )}
            </section>

            <section className="sketch-block entity-constraint-list">
              <span className="eyebrow">Constraints</span>
              {sketch.constraints.length ? (
                sketch.constraints.map((constraint, index) => (
                  <div className="entity-constraint-row" key={`constraint-${index}`}>
                    <span className="mono">{constraintText(constraint)}</span>
                    <button onClick={() => removeConstraint(index)} aria-label={`Remove constraint ${index + 1}`}>×</button>
                  </div>
                ))
              ) : (
                <p className="brep-muted">No constraints yet. Select geometry to add them.</p>
              )}
            </section>

            <section className="sketch-block">
              <span className="eyebrow">Extrude</span>
              <label className="sketch-dimension">
                <span className="mono">Height</span>
                <div>
                  <input type="number" min="0.5" max="500" step="0.1" value={height} onChange={(event) => setHeight(event.target.value)} />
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
            <button className="btn btn-primary sketch-apply" onClick={apply} disabled={busy}>
              {busy ? "Building…" : "Apply & rebuild"}
            </button>
            <p className="mono sketch-attribution">
              Direct line/arc/circle canvas · FreeCAD PlaneGCS solves the constraints on the VPS
            </p>
          </aside>
        </div>
      </div>
    </div>
  );
}

function moveGeometry(sketch: EntitySketch, drag: DragState, point: EntityPoint, snap: boolean): EntitySketch {
  const loops = cloneLoops(sketch.loops);
  const segment = loops[drag.loop]?.segments[drag.segment];
  if (!segment) return sketch;
  const rounded: EntityPoint = snap ? [Math.round(point[0] * 2) / 2, Math.round(point[1] * 2) / 2] : point;
  if (segment.type === "circle") {
    if (drag.part === "center") segment.center = rounded;
    else segment.radius = Math.max(0.5, Math.round(distance(segment.center, rounded) * 10) / 10);
    return { ...sketch, loops };
  }
  if (drag.part === "mid") {
    if (segment.type === "arc") segment.mid = rounded;
    return { ...sketch, loops };
  }
  if (segment.type === "spline" && drag.part.startsWith("p")) {
    const pointIndex = Number(drag.part.slice(1));
    if (Number.isInteger(pointIndex) && segment.points[pointIndex]) {
      segment.points[pointIndex] = rounded;
    }
    return { ...sketch, loops };
  }
  if (segment.type === "spline") return { ...sketch, loops };
  const old = segment[drag.part as "start" | "end"];
  const targets: { loop: number; segment: number; part: "start" | "end" }[] = [];
  if (drag.part === "start" || drag.part === "end") {
    for (let loopIndex = 0; loopIndex < loops.length; loopIndex += 1) {
      for (let segmentIndex = 0; segmentIndex < loops[loopIndex].segments.length; segmentIndex += 1) {
        const candidate = loops[loopIndex].segments[segmentIndex];
        if (candidate.type === "circle" || candidate.type === "spline") continue;
        for (const part of ["start", "end"] as const) {
          if (distance(candidate[part], old) < 0.8) targets.push({ loop: loopIndex, segment: segmentIndex, part });
        }
      }
    }
  }
  if (!targets.length) targets.push({ loop: drag.loop, segment: drag.segment, part: drag.part as "start" | "end" });
  for (const target of targets) {
    const targetSegment = loops[target.loop].segments[target.segment];
    if (targetSegment.type === "circle" || targetSegment.type === "spline") continue;
    targetSegment[target.part] = [...rounded] as EntityPoint;
  }
  return { ...sketch, loops };
}
