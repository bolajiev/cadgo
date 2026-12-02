import type { GcsWrapper as PlanegcsWrapper, SketchPrimitive } from "@salusoft89/planegcs";
import { configureSketchSolverWasm } from "./profile";

export type EntityPoint = [number, number];

export type EntityLine = {
  type: "line";
  start: EntityPoint;
  end: EntityPoint;
};

export type EntityArc = {
  type: "arc";
  start: EntityPoint;
  mid: EntityPoint;
  end: EntityPoint;
  clockwise?: boolean;
};

export type EntityCircle = {
  type: "circle";
  center: EntityPoint;
  radius: number;
};

export type EntitySpline = {
  type: "spline";
  points: EntityPoint[];
};

export type EntitySegment = EntityLine | EntityArc | EntityCircle | EntitySpline;

export type EntityLoopRole = "outer" | "hole" | "construction";

export type EntityLoop = {
  role: EntityLoopRole;
  segments: EntitySegment[];
  cornerRadii: number[];
};

export type EntityRef = {
  loop: number;
  segment: number;
};

export type EntityConstraint =
  | { type: "horizontal" | "vertical"; loop: number; segment: number }
  | { type: "length" | "radius"; loop: number; segment: number; value: number }
  | { type: "angle"; a: EntityRef; b: EntityRef; value: number }
  | { type: "tangent" | "equal" | "symmetry"; a: EntityRef; b: EntityRef };

export type EntitySketch = {
  loops: EntityLoop[];
  constraints: EntityConstraint[];
};

export function segmentStart(segment: EntitySegment): EntityPoint | null {
  if (segment.type === "circle") return null;
  if (segment.type === "spline") return segment.points[0] ?? null;
  return segment.start;
}

export function segmentEnd(segment: EntitySegment): EntityPoint | null {
  if (segment.type === "circle") return null;
  if (segment.type === "spline") return segment.points[segment.points.length - 1] ?? null;
  return segment.end;
}

export function segmentLength(segment: EntitySegment): number {
  if (segment.type === "circle") return Math.PI * 2 * segment.radius;
  if (segment.type === "spline") {
    let total = 0;
    for (let index = 1; index < segment.points.length; index += 1) {
      total += Math.hypot(
        segment.points[index][0] - segment.points[index - 1][0],
        segment.points[index][1] - segment.points[index - 1][1],
      );
    }
    return total;
  }
  if (segment.type === "arc") {
    const geometry = arcGeometry(segment);
    return geometry ? geometry.radius * geometry.sweep : 0;
  }
  return Math.hypot(segment.end[0] - segment.start[0], segment.end[1] - segment.start[1]);
}

export const MAX_ENTITY_LOOPS = 8;
export const MAX_ENTITY_SEGMENTS = 48;

export const DEFAULT_ENTITY_SKETCH: EntitySketch = {
  loops: [
    {
      role: "outer",
      segments: [
        { type: "line", start: [-40, -20], end: [40, -20] },
        { type: "arc", start: [40, -20], mid: [60, 0], end: [40, 20] },
        { type: "line", start: [40, 20], end: [-40, 20] },
        { type: "arc", start: [-40, 20], mid: [-60, 0], end: [-40, -20] },
      ],
      cornerRadii: [0, 0, 0, 0],
    },
  ],
  constraints: [
    { type: "horizontal", loop: 0, segment: 0 },
    { type: "horizontal", loop: 0, segment: 2 },
    { type: "tangent", a: { loop: 0, segment: 0 }, b: { loop: 0, segment: 1 } },
    { type: "tangent", a: { loop: 0, segment: 1 }, b: { loop: 0, segment: 2 } },
    { type: "tangent", a: { loop: 0, segment: 2 }, b: { loop: 0, segment: 3 } },
    { type: "tangent", a: { loop: 0, segment: 3 }, b: { loop: 0, segment: 0 } },
    { type: "equal", a: { loop: 0, segment: 1 }, b: { loop: 0, segment: 3 } },
  ],
};

export const ENTITY_PRESETS: { id: string; label: string; sketch: EntitySketch }[] = [
  { id: "capsule", label: "Capsule", sketch: DEFAULT_ENTITY_SKETCH },
  {
    id: "dogbone",
    label: "Dog-bone",
    sketch: {
      loops: [
        DEFAULT_ENTITY_SKETCH.loops[0],
        { role: "outer", segments: [{ type: "circle", center: [0, 30], radius: 15 }], cornerRadii: [0] },
        { role: "hole", segments: [{ type: "circle", center: [-50, 0], radius: 5 }], cornerRadii: [0] },
      ],
      constraints: DEFAULT_ENTITY_SKETCH.constraints,
    },
  },
  {
    id: "plate",
    label: "Rounded plate",
    sketch: {
      loops: [
        {
          role: "outer",
          segments: [
            { type: "line", start: [-60, -30], end: [60, -30] },
            { type: "arc", start: [60, -30], mid: [78, 0], end: [60, 30] },
            { type: "line", start: [60, 30], end: [-60, 30] },
            { type: "arc", start: [-60, 30], mid: [-78, 0], end: [-60, -30] },
          ],
          cornerRadii: [0, 0, 0, 0],
        },
        { role: "hole", segments: [{ type: "circle", center: [-35, 0], radius: 5 }], cornerRadii: [0] },
        { role: "hole", segments: [{ type: "circle", center: [35, 0], radius: 5 }], cornerRadii: [0] },
      ],
      constraints: DEFAULT_ENTITY_SKETCH.constraints,
    },
  },
];

function point(raw: unknown): EntityPoint | null {
  if (!Array.isArray(raw) || raw.length < 2) return null;
  const x = Number(raw[0]);
  const y = Number(raw[1]);
  if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 2000 || Math.abs(y) > 2000) return null;
  return [x, y];
}

function parseSegment(raw: unknown): EntitySegment | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  if (record.type === "line") {
    const start = point(record.start);
    const end = point(record.end);
    return start && end ? { type: "line", start, end } : null;
  }
  if (record.type === "arc") {
    const start = point(record.start);
    const mid = point(record.mid);
    const end = point(record.end);
    if (!start || !mid || !end) return null;
    const geometry = arcGeometry({ type: "arc", start, mid, end });
    if (!geometry) return null;
    return { type: "arc", start, mid, end, clockwise: geometry.clockwise };
  }
  if (record.type === "circle") {
    const center = point(record.center);
    const radius = Number(record.radius);
    return center && Number.isFinite(radius) && radius > 0.01 && radius <= 1000
      ? { type: "circle", center, radius }
      : null;
  }
  if (record.type === "spline") {
    if (!Array.isArray(record.points) || record.points.length < 2 || record.points.length > 16) return null;
    const points: EntityPoint[] = [];
    for (const entry of record.points) {
      const parsed = point(entry);
      if (!parsed) return null;
      points.push(parsed);
    }
    return { type: "spline", points };
  }
  return null;
}

function parseLoop(raw: unknown): EntityLoop | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const role =
    record.role === "hole"
      ? "hole"
      : record.role === "construction"
        ? "construction"
        : record.role === "outer"
          ? "outer"
          : null;
  if (!role || !Array.isArray(record.segments) || !record.segments.length) return null;
  const segments: EntitySegment[] = [];
  for (const entry of record.segments) {
    const segment = parseSegment(entry);
    if (!segment) return null;
    segments.push(segment);
  }
  if (segments.some((segment) => segment.type === "circle") && segments.length !== 1) return null;
  const rawRadii = Array.isArray(record.corner_radii)
    ? record.corner_radii
    : Array.isArray(record.cornerRadii)
      ? record.cornerRadii
      : [];
  const cornerRadii = segments.map((_, index) => {
    const value = Number(rawRadii[index] ?? 0);
    return Number.isFinite(value) && value > 0.01 ? Math.min(value, 500) : 0;
  });
  return { role, segments, cornerRadii };
}

function parseRef(raw: unknown): EntityRef | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const loop = Number(record.loop);
  const segment = Number(record.segment);
  return Number.isInteger(loop) && loop >= 0 && Number.isInteger(segment) && segment >= 0 ? { loop, segment } : null;
}

function parseEntityConstraint(raw: unknown, loops: EntityLoop[]): EntityConstraint | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const validRef = (ref: EntityRef) =>
    ref.loop >= 0 && ref.loop < loops.length && ref.segment >= 0 && ref.segment < loops[ref.loop].segments.length;
  if (record.type === "horizontal" || record.type === "vertical") {
    const loop = Number(record.loop);
    const segment = Number(record.segment);
    if (!Number.isInteger(loop) || !Number.isInteger(segment)) return null;
    if (loop < 0 || loop >= loops.length || segment < 0 || segment >= loops[loop].segments.length) return null;
    if (loops[loop].segments[segment].type !== "line") return null;
    return { type: record.type, loop, segment };
  }
  if (record.type === "length" || record.type === "radius") {
    const loop = Number(record.loop);
    const segment = Number(record.segment);
    const value = Number(record.value);
    if (!Number.isInteger(loop) || !Number.isInteger(segment) || !Number.isFinite(value) || value <= 0.01) return null;
    if (loop < 0 || loop >= loops.length || segment < 0 || segment >= loops[loop].segments.length) return null;
    const target = loops[loop].segments[segment];
    if (record.type === "length" && target.type !== "line") return null;
    if (record.type === "radius" && target.type === "line") return null;
    return { type: record.type, loop, segment, value: Math.min(value, 2000) };
  }
  if (record.type === "angle") {
    const a = parseRef(record.a);
    const b = parseRef(record.b);
    const value = Number(record.value);
    if (!a || !b || !validRef(a) || !validRef(b) || !Number.isFinite(value) || value <= 0 || value >= 360) return null;
    if (loops[a.loop].segments[a.segment].type !== "line" || loops[b.loop].segments[b.segment].type !== "line") return null;
    return { type: "angle", a, b, value };
  }
  if (record.type === "tangent" || record.type === "equal" || record.type === "symmetry") {
    const a = parseRef(record.a);
    const b = parseRef(record.b);
    if (!a || !b || !validRef(a) || !validRef(b)) return null;
    const segmentA = loops[a.loop].segments[a.segment];
    const segmentB = loops[b.loop].segments[b.segment];
    if (record.type === "symmetry") {
      return segmentA.type === "circle" || segmentB.type === "circle" ? null : { type: "symmetry", a, b };
    }
    if (record.type === "equal") {
      if (segmentA.type === "line" && segmentB.type === "line") return { type: "equal", a, b };
      if (segmentA.type !== "line" && segmentB.type !== "line") return { type: "equal", a, b };
      return null;
    }
    if (segmentA.type !== "line" && segmentB.type !== "line") return { type: "tangent", a, b };
    if (segmentA.type === "line" || segmentB.type === "line") {
      const other = segmentA.type === "line" ? segmentB : segmentA;
      return other.type === "line" ? null : { type: "tangent", a, b };
    }
    return null;
  }
  return null;
}

export function parseEntitySketch(values: Record<string, string | number>): EntitySketch | null {
  let loopsRaw: unknown = values.loops;
  let constraintsRaw: unknown = values.constraints;
  try {
    if (typeof loopsRaw === "string") loopsRaw = JSON.parse(loopsRaw);
    if (typeof constraintsRaw === "string") constraintsRaw = JSON.parse(constraintsRaw);
  } catch {
    return null;
  }
  if (!Array.isArray(loopsRaw) || loopsRaw.length < 1 || loopsRaw.length > MAX_ENTITY_LOOPS) return null;
  const loops: EntityLoop[] = [];
  let segments = 0;
  for (const entry of loopsRaw) {
    const loop = parseLoop(entry);
    if (!loop) return null;
    segments += loop.segments.length;
    if (segments > MAX_ENTITY_SEGMENTS) return null;
    loops.push(loop);
  }
  if (!loops.some((loop) => loop.role === "outer")) return null;
  const constraints: EntityConstraint[] = [];
  if (Array.isArray(constraintsRaw)) {
    for (const entry of constraintsRaw) {
      const constraint = parseEntityConstraint(entry, loops);
      if (!constraint) return null;
      constraints.push(constraint);
    }
  }
  return { loops, constraints };
}

export function writeEntitySketch(sketch: EntitySketch): Record<string, string> {
  return {
    loops: JSON.stringify(
      sketch.loops.map((loop) => ({
        role: loop.role,
        segments: loop.segments,
        corner_radii: loop.cornerRadii,
      })),
    ),
    constraints: JSON.stringify(sketch.constraints),
  };
}

export function entitySketchBounds(sketch: EntitySketch) {
  const points: EntityPoint[] = [];
  for (const loop of sketch.loops) {
    for (const segment of loop.segments) {
      if (segment.type === "circle") {
        points.push(
          [segment.center[0] - segment.radius, segment.center[1] - segment.radius],
          [segment.center[0] + segment.radius, segment.center[1] + segment.radius],
        );
      } else if (segment.type === "spline") {
        points.push(...segment.points);
      } else {
        points.push(segment.start, segment.end);
        if (segment.type === "arc") {
          for (let step = 0; step <= 8; step += 1) {
            const geometry = arcGeometry(segment);
            if (!geometry) continue;
            const angle = geometry.startAngle + (geometry.sweep * step) / 8 * (geometry.clockwise ? -1 : 1);
            points.push([
              geometry.center[0] + geometry.radius * Math.cos(angle),
              geometry.center[1] + geometry.radius * Math.sin(angle),
            ]);
          }
        }
      }
    }
  }
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  return { minX, maxX, minY, maxY, width: maxX - minX, depth: maxY - minY };
}

export function entitySketchSummary(sketch: EntitySketch): string {
  const outer = sketch.loops.filter((loop) => loop.role === "outer").length;
  const holes = sketch.loops.filter((loop) => loop.role === "hole").length;
  const construction = sketch.loops.filter((loop) => loop.role === "construction").length;
  const arcs = sketch.loops.reduce(
    (sum, loop) => sum + loop.segments.filter((segment) => segment.type === "arc").length,
    0,
  );
  const circles = sketch.loops.reduce(
    (sum, loop) => sum + loop.segments.filter((segment) => segment.type === "circle").length,
    0,
  );
  const splines = sketch.loops.reduce(
    (sum, loop) => sum + loop.segments.filter((segment) => segment.type === "spline").length,
    0,
  );
  const bounds = entitySketchBounds(sketch);
  const constructionText = construction ? ` · ${construction} construction` : "";
  return `${outer} outer · ${holes} holes${constructionText} · ${arcs} arcs · ${circles} circles · ${splines} splines · ${bounds.width} × ${bounds.depth} mm`;
}

type ArcGeometry = {
  center: EntityPoint;
  radius: number;
  startAngle: number;
  endAngle: number;
  clockwise: boolean;
  sweep: number;
};

function norm(angle: number): number {
  const tau = Math.PI * 2;
  return ((angle % tau) + tau) % tau;
}

export function arcGeometry(segment: EntityArc): ArcGeometry | null {
  const [ax, ay] = segment.start;
  const [bx, by] = segment.mid;
  const [cx, cy] = segment.end;
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (Math.abs(d) < 1e-7) return null;
  const a2 = ax * ax + ay * ay;
  const b2 = bx * bx + by * by;
  const c2 = cx * cx + cy * cy;
  const center: EntityPoint = [
    (a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / d,
    (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d,
  ];
  const radius = Math.hypot(ax - center[0], ay - center[1]);
  const startAngle = Math.atan2(ay - center[1], ax - center[0]);
  const endAngle = Math.atan2(cy - center[1], cx - center[0]);
  const midAngle = Math.atan2(by - center[1], bx - center[0]);
  const ccwSweep = norm(endAngle - startAngle);
  const midSweep = norm(midAngle - startAngle);
  const clockwise = midSweep > ccwSweep + 1e-6;
  const sweep = clockwise ? norm(startAngle - endAngle) : ccwSweep;
  return { center, radius, startAngle, endAngle, clockwise, sweep };
}

function pointOnArc(geometry: ArcGeometry, angle: number): EntityPoint {
  return [
    Math.round((geometry.center[0] + geometry.radius * Math.cos(angle)) * 1000) / 1000,
    Math.round((geometry.center[1] + geometry.radius * Math.sin(angle)) * 1000) / 1000,
  ];
}

let planegcsPromise: Promise<PlanegcsWrapper> | null = null;
let planegcsWasm = "/vendor/planegcs/planegcs.wasm";

export function configureEntitySolverWasm(location: string): void {
  planegcsWasm = location;
  planegcsPromise = null;
}

async function getPlanegcsWrapper(): Promise<PlanegcsWrapper> {
  if (!planegcsPromise) {
    planegcsPromise = (async () => {
      const { GcsWrapper, init_planegcs_module } = await import("@salusoft89/planegcs");
      const module = await init_planegcs_module({
        locateFile: (file: string) => (file.endsWith(".wasm") ? planegcsWasm : file),
      });
      return new GcsWrapper(new module.GcsSystem(), module);
    })().catch((error) => {
      planegcsPromise = null;
      throw error;
    });
  }
  return planegcsPromise;
}

export async function warmUpEntitySolver(): Promise<void> {
  await getPlanegcsWrapper();
}

type SegmentRecord = {
  segment: EntitySegment;
  id: string;
  startId?: string;
  endId?: string;
  centerId?: string;
  arcId?: string;
  circleId?: string;
};

export function validateEntitySketch(sketch: EntitySketch): string | null {
  if (!sketch.loops.some((loop) => loop.role === "outer")) return "The entity sketch needs at least one outer loop.";
  for (const loop of sketch.loops) {
    const construction = loop.role === "construction";
    if (!construction && loop.segments.length === 1 && loop.segments[0].type === "circle") continue;
    if (!construction && loop.segments.length < 2) return "A line/arc loop needs at least two segments.";
    for (let index = 0; index < loop.segments.length; index += 1) {
      const current = loop.segments[index];
      const next = loop.segments[(index + 1) % loop.segments.length];
      if (current.type === "circle" || next.type === "circle") {
        if (loop.segments.length !== 1) return "A circular segment must be its own loop.";
        continue;
      }
      if (current.type === "arc" && !arcGeometry(current)) return "An arc has collinear start, mid and end points.";
      if (current.type === "spline" && current.points.length < 2) return "A spline needs at least two points.";
      if (construction) continue;
      const currentEnd = segmentEnd(current);
      const nextStart = segmentStart(next);
      if (!currentEnd || !nextStart) return "A sketch segment has no endpoint.";
      const distance = Math.hypot(currentEnd[0] - nextStart[0], currentEnd[1] - nextStart[1]);
      if (distance > 0.05) return "A sketch loop is not closed.";
    }
    if (construction) continue;
    for (let index = 0; index < loop.segments.length; index += 1) {
      const radius = loop.cornerRadii[index] ?? 0;
      if (radius <= 0.01) continue;
      const current = loop.segments[index];
      const previous = loop.segments[(index - 1 + loop.segments.length) % loop.segments.length];
      if (current.type === "spline" || previous.type === "spline") {
        return "Per-corner radii are not supported at spline endpoints.";
      }
      const incoming = segmentLength(previous);
      const outgoing = segmentLength(current);
      if (radius > Math.min(incoming, outgoing) / 2 + 0.01) {
        return "A per-corner radius is too large for its adjacent edge.";
      }
    }
  }
  return null;
}

export async function solveEntitySketch(
  sketch: EntitySketch,
): Promise<{ ok: true; sketch: EntitySketch } | { ok: false; error: string }> {
  let wrapper: PlanegcsWrapper;
  try {
    wrapper = await getPlanegcsWrapper();
  } catch {
    return { ok: false, error: "The advanced sketch solver could not load." };
  }
  const primitives: SketchPrimitive[] = [];
  const records: SegmentRecord[] = [];
  const byId = new Map<string, SketchPrimitive>();
  const radiusControlled = new Set<string>();
  for (const constraint of sketch.constraints) {
    if (constraint.type === "radius") {
      radiusControlled.add(`seg_${constraint.loop}_${constraint.segment}`);
    } else if (constraint.type === "equal") {
      radiusControlled.add(`seg_${constraint.a.loop}_${constraint.a.segment}`);
      radiusControlled.add(`seg_${constraint.b.loop}_${constraint.b.segment}`);
    }
  }
  if (sketch.constraints.some((constraint) => constraint.type === "symmetry")) {
    const origin = { id: "symmetry_origin", type: "point" as const, x: 0, y: 0, fixed: true };
    primitives.push(origin);
    byId.set(origin.id, origin);
  }
  const addPoint = (id: string, [x, y]: EntityPoint) => {
    const primitive = { id, type: "point" as const, x, y, fixed: false };
    primitives.push(primitive);
    byId.set(id, primitive);
    return id;
  };
  const addPrimitive = (primitive: SketchPrimitive) => {
    primitives.push(primitive);
    byId.set(primitive.id, primitive);
  };

  sketch.loops.forEach((loop, loopIndex) => {
    loop.segments.forEach((segment, segmentIndex) => {
      const id = `seg_${loopIndex}_${segmentIndex}`;
      if (segment.type === "line") {
        addPoint(`${id}_start`, segment.start);
        addPoint(`${id}_end`, segment.end);
        addPrimitive({ id, type: "line", p1_id: `${id}_start`, p2_id: `${id}_end` });
        records.push({ segment, id, startId: `${id}_start`, endId: `${id}_end` });
      } else if (segment.type === "circle") {
        addPoint(`${id}_center`, segment.center);
        addPrimitive({ id, type: "circle", c_id: `${id}_center`, radius: segment.radius });
        if (!radiusControlled.has(id)) {
          addPrimitive({ id: `${id}_radius`, type: "circle_radius", c_id: id, radius: segment.radius } as SketchPrimitive);
        }
        records.push({ segment, id, centerId: `${id}_center`, circleId: id });
      } else if (segment.type === "spline") {
        addPoint(`${id}_start`, segment.points[0]);
        addPoint(`${id}_end`, segment.points[segment.points.length - 1]);
        records.push({ segment, id, startId: `${id}_start`, endId: `${id}_end` });
      } else {
        const geometry = arcGeometry(segment);
        if (!geometry) return;
        addPoint(`${id}_start`, segment.start);
        addPoint(`${id}_end`, segment.end);
        addPoint(`${id}_center`, geometry.center);
        const startOnCCW = !geometry.clockwise;
        const startId = `${id}_start`;
        const endId = `${id}_end`;
        addPrimitive({
          id,
          type: "arc",
          c_id: `${id}_center`,
          radius: geometry.radius,
          start_angle: startOnCCW ? geometry.startAngle : geometry.endAngle,
          end_angle: startOnCCW ? geometry.endAngle : geometry.startAngle,
          start_id: startOnCCW ? startId : endId,
          end_id: startOnCCW ? endId : startId,
        } as SketchPrimitive);
        addPrimitive({ id: `${id}_rules`, type: "arc_rules", a_id: id } as SketchPrimitive);
        records.push({ segment, id, startId, endId, centerId: `${id}_center`, arcId: id });
      }
    });
  });

  if (records.length !== sketch.loops.reduce((sum, loop) => sum + loop.segments.length, 0)) {
    return { ok: false, error: "One or more arcs are collinear and cannot form a circle." };
  }

  // Every non-circular loop is closed by coincident endpoints.
  const refs = (loopIndex: number) => {
    const loop = sketch.loops[loopIndex];
    return loop.segments.map((segment, segmentIndex) => records.find((record) => record.id === `seg_${loopIndex}_${segmentIndex}`)!);
  };
  for (let loopIndex = 0; loopIndex < sketch.loops.length; loopIndex += 1) {
    const loop = sketch.loops[loopIndex];
    if (loop.role === "construction") continue;
    if (loop.segments.length === 1 && loop.segments[0].type === "circle") continue;
    const loopRecords = refs(loopIndex);
    for (let index = 0; index < loopRecords.length; index += 1) {
      const current = loopRecords[index];
      const next = loopRecords[(index + 1) % loopRecords.length];
      addPrimitive({
        id: `coincident_${loopIndex}_${index}`,
        type: "p2p_coincident",
        p1_id: current.endId!,
        p2_id: next.startId!,
      } as SketchPrimitive);
    }
  }

  for (const constraint of sketch.constraints) {
    const target =
      "loop" in constraint
        ? records.find((record) => record.id === `seg_${constraint.loop}_${constraint.segment}`)
        : records.find((record) => record.id === `seg_${constraint.a.loop}_${constraint.a.segment}`);
    if (!target) continue;
    if (constraint.type === "horizontal" || constraint.type === "vertical") {
      addPrimitive({
        id: `hv_${constraint.loop}_${constraint.segment}`,
        type: constraint.type === "horizontal" ? "horizontal_l" : "vertical_l",
        l_id: target.id,
      } as SketchPrimitive);
    } else if (constraint.type === "length") {
      addPrimitive({
        id: `len_${constraint.loop}_${constraint.segment}`,
        type: "p2p_distance",
        p1_id: target.startId!,
        p2_id: target.endId!,
        distance: constraint.value,
      } as SketchPrimitive);
    } else if (constraint.type === "radius") {
      addPrimitive({
        id: `rad_${constraint.loop}_${constraint.segment}`,
        type: target.segment.type === "circle" ? "circle_radius" : "arc_radius",
        c_id: target.circleId ?? target.arcId,
        a_id: target.arcId,
        radius: constraint.value,
      } as SketchPrimitive);
    } else if (constraint.type === "angle") {
      const a = records.find((record) => record.id === `seg_${constraint.a.loop}_${constraint.a.segment}`);
      const b = records.find((record) => record.id === `seg_${constraint.b.loop}_${constraint.b.segment}`);
      if (a?.segment.type !== "line" || b?.segment.type !== "line") continue;
      addPrimitive({
        id: `angle_${constraint.a.loop}_${constraint.a.segment}_${constraint.b.loop}_${constraint.b.segment}`,
        type: "l2l_angle_ll",
        l1_id: a.id,
        l2_id: b.id,
        angle: (constraint.value * Math.PI) / 180,
      } as SketchPrimitive);
    } else if (constraint.type === "symmetry") {
      const a = records.find((record) => record.id === `seg_${constraint.a.loop}_${constraint.a.segment}`);
      const b = records.find((record) => record.id === `seg_${constraint.b.loop}_${constraint.b.segment}`);
      if (!a || !b || !a.startId || !a.endId || !b.startId || !b.endId) continue;
      addPrimitive({
        id: `sym_a_${constraint.a.loop}_${constraint.a.segment}_${constraint.b.loop}_${constraint.b.segment}`,
        type: "p2p_symmetric_ppp",
        p1_id: a.startId,
        p2_id: b.endId,
        p_id: "symmetry_origin",
      } as SketchPrimitive);
      addPrimitive({
        id: `sym_b_${constraint.a.loop}_${constraint.a.segment}_${constraint.b.loop}_${constraint.b.segment}`,
        type: "p2p_symmetric_ppp",
        p1_id: a.endId,
        p2_id: b.startId,
        p_id: "symmetry_origin",
      } as SketchPrimitive);
    } else if (constraint.type === "tangent") {
      const a = records.find((record) => record.id === `seg_${constraint.a.loop}_${constraint.a.segment}`);
      const b = records.find((record) => record.id === `seg_${constraint.b.loop}_${constraint.b.segment}`);
      if (!a || !b) continue;
      if (a.segment.type === "line" && b.segment.type !== "line") {
        addPrimitive({ id: `tan_${constraint.a.loop}_${constraint.a.segment}_${constraint.b.loop}_${constraint.b.segment}`, type: b.segment.type === "circle" ? "tangent_lc" : "tangent_la", l_id: a.id, c_id: b.circleId, a_id: b.arcId } as SketchPrimitive);
      } else if (b.segment.type === "line" && a.segment.type !== "line") {
        addPrimitive({ id: `tan_${constraint.a.loop}_${constraint.a.segment}_${constraint.b.loop}_${constraint.b.segment}`, type: a.segment.type === "circle" ? "tangent_lc" : "tangent_la", l_id: b.id, c_id: a.circleId, a_id: a.arcId } as SketchPrimitive);
      } else if (a.segment.type === "arc" && b.segment.type === "arc") {
        addPrimitive({ id: `tan_${constraint.a.loop}_${constraint.a.segment}_${constraint.b.loop}_${constraint.b.segment}`, type: "tangent_aa", a1_id: a.id, a2_id: b.id } as SketchPrimitive);
      } else if (a.segment.type === "circle" && b.segment.type === "circle") {
        addPrimitive({ id: `tan_${constraint.a.loop}_${constraint.a.segment}_${constraint.b.loop}_${constraint.b.segment}`, type: "tangent_cc", c1_id: a.id, c2_id: b.id } as SketchPrimitive);
      } else {
        const circle = a.segment.type === "circle" ? a : b;
        const arc = a.segment.type === "arc" ? a : b;
        if (circle.segment.type === "circle" && arc.segment.type === "arc") {
          addPrimitive({ id: `tan_${constraint.a.loop}_${constraint.a.segment}_${constraint.b.loop}_${constraint.b.segment}`, type: "tangent_ca", c_id: circle.id, a_id: arc.id } as SketchPrimitive);
        }
      }
    } else if (constraint.type === "equal") {
      const a = records.find((record) => record.id === `seg_${constraint.a.loop}_${constraint.a.segment}`);
      const b = records.find((record) => record.id === `seg_${constraint.b.loop}_${constraint.b.segment}`);
      if (!a || !b) continue;
      if (a.segment.type === "line" && b.segment.type === "line") {
        addPrimitive({ id: `eq_${constraint.a.loop}_${constraint.a.segment}_${constraint.b.loop}_${constraint.b.segment}`, type: "equal_length", l1_id: a.id, l2_id: b.id } as SketchPrimitive);
      } else if (a.segment.type === "arc" && b.segment.type === "arc") {
        addPrimitive({ id: `eq_${constraint.a.loop}_${constraint.a.segment}_${constraint.b.loop}_${constraint.b.segment}`, type: "equal_radius_aa", a1_id: a.id, a2_id: b.id } as SketchPrimitive);
      } else if (a.segment.type === "circle" && b.segment.type === "circle") {
        addPrimitive({ id: `eq_${constraint.a.loop}_${constraint.a.segment}_${constraint.b.loop}_${constraint.b.segment}`, type: "equal_radius_cc", c1_id: a.id, c2_id: b.id } as SketchPrimitive);
      } else {
        const circle = a.segment.type === "circle" ? a : b;
        const arc = a.segment.type === "arc" ? a : b;
        if (circle.segment.type === "circle" && arc.segment.type === "arc") {
          addPrimitive({ id: `eq_${constraint.a.loop}_${constraint.a.segment}_${constraint.b.loop}_${constraint.b.segment}`, type: "equal_radius_ca", c1_id: circle.id, a2_id: arc.id } as SketchPrimitive);
        }
      }
    }
  }

  try {
    wrapper.clear_data();
    wrapper.push_primitives_and_params(primitives);
    const status = wrapper.solve();
    const conflict = wrapper.has_gcs_conflicting_constraints();
    wrapper.apply_solution();
    if ((status !== 0 && status !== 1) || conflict) {
      return { ok: false, error: "The sketch constraints conflict. Remove an equal, tangent or radius constraint." };
    }
    const solvedPrimitives = wrapper.sketch_index.get_primitives();
    const solvedById = new Map(solvedPrimitives.map((primitive) => [primitive.id, primitive]));
    const solvedLoops: EntityLoop[] = [];
    for (let loopIndex = 0; loopIndex < sketch.loops.length; loopIndex += 1) {
      const original = sketch.loops[loopIndex];
      const segments: EntitySegment[] = [];
      for (let segmentIndex = 0; segmentIndex < original.segments.length; segmentIndex += 1) {
        const record = records.find((item) => item.id === `seg_${loopIndex}_${segmentIndex}`)!;
        const originalSegment = original.segments[segmentIndex];
        if (originalSegment.type === "circle") {
          const circle = solvedById.get(record.id) as { radius: number } | undefined;
          const center = solvedById.get(record.centerId!) as { x: number; y: number } | undefined;
          if (!circle || !center) return { ok: false, error: "A circle could not be solved." };
          segments.push({
            type: "circle",
            center: [Math.round(center.x * 1000) / 1000, Math.round(center.y * 1000) / 1000],
            radius: Math.round(circle.radius * 1000) / 1000,
          });
          continue;
        }
        const start = solvedById.get(record.startId!) as { x: number; y: number } | undefined;
        const end = solvedById.get(record.endId!) as { x: number; y: number } | undefined;
        if (!start || !end) return { ok: false, error: "A sketch point could not be solved." };
        if (originalSegment.type === "spline") {
          segments.push({
            type: "spline",
            points: [
              [Math.round(start.x * 1000) / 1000, Math.round(start.y * 1000) / 1000],
              ...originalSegment.points.slice(1, -1).map((point) => [...point] as EntityPoint),
              [Math.round(end.x * 1000) / 1000, Math.round(end.y * 1000) / 1000],
            ],
          });
          continue;
        }
        if (originalSegment.type === "line") {
          segments.push({
            type: "line",
            start: [Math.round(start.x * 1000) / 1000, Math.round(start.y * 1000) / 1000],
            end: [Math.round(end.x * 1000) / 1000, Math.round(end.y * 1000) / 1000],
          });
        } else {
          const arc = solvedById.get(record.arcId!) as { radius: number } | undefined;
          const center = solvedById.get(record.centerId!) as { x: number; y: number } | undefined;
          if (!arc || !center) return { ok: false, error: "An arc could not be solved." };
          const centerPoint: EntityPoint = [center.x, center.y];
          const startAngle = Math.atan2(start.y - centerPoint[1], start.x - centerPoint[0]);
          const endAngle = Math.atan2(end.y - centerPoint[1], end.x - centerPoint[0]);
          const clockwise = Boolean((originalSegment as EntityArc).clockwise);
          const sweep = clockwise ? norm(startAngle - endAngle) : norm(endAngle - startAngle);
          const midAngle = startAngle + (clockwise ? -sweep / 2 : sweep / 2);
          const solvedArc: EntityArc = {
            type: "arc",
            start: [Math.round(start.x * 1000) / 1000, Math.round(start.y * 1000) / 1000],
            mid: pointOnArc(
              { center: centerPoint, radius: arc.radius, startAngle, endAngle, clockwise, sweep },
              midAngle,
            ),
            end: [Math.round(end.x * 1000) / 1000, Math.round(end.y * 1000) / 1000],
            clockwise,
          };
          segments.push(solvedArc);
        }
      }
      solvedLoops.push({ ...original, segments });
    }
    for (let loopIndex = 0; loopIndex < solvedLoops.length; loopIndex += 1) {
      const loop = solvedLoops[loopIndex];
      if (loop.segments.length === 1 && loop.segments[0].type === "circle") continue;
      for (let index = 0; index < loop.segments.length; index += 1) {
        const current = loop.segments[index];
        const next = loop.segments[(index + 1) % loop.segments.length];
        if (current.type === "circle" || next.type === "circle") continue;
        const currentEnd = segmentEnd(current);
        const nextStart = segmentStart(next);
        if (!currentEnd || !nextStart) return { ok: false, error: "A sketch segment has no endpoint." };
        const distance = Math.hypot(currentEnd[0] - nextStart[0], currentEnd[1] - nextStart[1]);
        if (distance > 0.05) return { ok: false, error: "A sketch loop is not closed after solving." };
      }
    }
    return { ok: true, sketch: { loops: solvedLoops, constraints: sketch.constraints } };
  } catch {
    return { ok: false, error: "The advanced sketch could not be solved." };
  }
}
