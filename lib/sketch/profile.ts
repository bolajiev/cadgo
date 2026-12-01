import type { GcsWrapper as PlanegcsWrapper, SketchPrimitive } from "@salusoft89/planegcs";

export type SketchPoint = [number, number];

export type SketchEdgeConstraint = {
  type: "horizontal" | "vertical";
  edge: number;
};

export type SketchHole = {
  x: number;
  y: number;
  radius: number;
};

export type SketchProfile = {
  points: SketchPoint[];
  constraints: SketchEdgeConstraint[];
  lengths: (number | null)[];
  cornerRadius: number;
  holes: SketchHole[];
};

export const MAX_SKETCH_POINTS = 64;
export const MAX_SKETCH_HOLES = 24;

export const DEFAULT_SKETCH_PROFILE: SketchProfile = {
  points: [
    [-40, -25],
    [40, -25],
    [40, 25],
    [-40, 25],
  ],
  constraints: [
    { type: "horizontal", edge: 0 },
    { type: "vertical", edge: 1 },
    { type: "horizontal", edge: 2 },
    { type: "vertical", edge: 3 },
  ],
  lengths: [80, 50, null, null],
  cornerRadius: 0,
  holes: [],
};

export const SKETCH_PRESETS: { id: string; label: string; profile: SketchProfile }[] = [
  { id: "rectangle", label: "Rectangle", profile: DEFAULT_SKETCH_PROFILE },
  {
    id: "l-bracket",
    label: "L-bracket",
    profile: {
      points: [
        [-30, -20],
        [30, -20],
        [30, -5],
        [5, -5],
        [5, 20],
        [-30, 20],
      ],
      constraints: [
        { type: "horizontal", edge: 0 },
        { type: "vertical", edge: 1 },
        { type: "horizontal", edge: 2 },
        { type: "vertical", edge: 3 },
        { type: "horizontal", edge: 4 },
        { type: "vertical", edge: 5 },
      ],
      lengths: [60, 15, 25, 25, 35, 40],
      cornerRadius: 0,
      holes: [],
    },
  },
  {
    id: "hexagon",
    label: "Hexagon",
    profile: {
      points: [
        [-30, 0],
        [-15, 25.98],
        [15, 25.98],
        [30, 0],
        [15, -25.98],
        [-15, -25.98],
      ],
      constraints: [],
      lengths: [],
      cornerRadius: 0,
      holes: [],
    },
  },
  {
    id: "rounded-flange",
    label: "Rounded flange",
    profile: {
      points: [
        [-60, -30],
        [60, -30],
        [60, 30],
        [-60, 30],
      ],
      constraints: [
        { type: "horizontal", edge: 0 },
        { type: "vertical", edge: 1 },
        { type: "horizontal", edge: 2 },
        { type: "vertical", edge: 3 },
      ],
      lengths: [120, 60, null, null],
      cornerRadius: 10,
      holes: [
        { x: -45, y: -15, radius: 3 },
        { x: 45, y: -15, radius: 3 },
        { x: -45, y: 15, radius: 3 },
        { x: 45, y: 15, radius: 3 },
      ],
    },
  },
];

function numeric(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function parsePoints(value: unknown): SketchPoint[] | null {
  let raw: unknown = value;
  if (typeof value === "string") {
    try {
      raw = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(raw) || raw.length < 3 || raw.length > MAX_SKETCH_POINTS) return null;
  const points: SketchPoint[] = [];
  for (const entry of raw) {
    if (!Array.isArray(entry) || entry.length !== 2) return null;
    const x = numeric(entry[0]);
    const y = numeric(entry[1]);
    if (x === null || y === null || Math.abs(x) > 1000 || Math.abs(y) > 1000) return null;
    points.push([x, y]);
  }
  return points;
}

function parseConstraints(value: unknown, count: number): SketchEdgeConstraint[] {
  let raw: unknown = value;
  if (typeof value === "string") {
    try {
      raw = JSON.parse(value);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(raw)) return [];
  const seen = new Set<number>();
  const constraints: SketchEdgeConstraint[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const edge = Number(record.edge);
    const type = record.type;
    if (!Number.isInteger(edge) || edge < 0 || edge >= count || seen.has(edge)) continue;
    if (type !== "horizontal" && type !== "vertical") continue;
    seen.add(edge);
    constraints.push({ type, edge });
  }
  return constraints;
}

function parseLengths(value: unknown, count: number): (number | null)[] {
  let raw: unknown = value;
  if (typeof value === "string") {
    try {
      raw = JSON.parse(value);
    } catch {
      return Array.from({ length: count }, () => null);
    }
  }
  const input = Array.isArray(raw) ? raw : [];
  return Array.from({ length: count }, (_, index) => {
    const length = numeric(input[index]);
    return length !== null && length > 0.01 ? Math.min(length, 2000) : null;
  });
}

function parseCornerRadius(value: unknown): number {
  const parsed = numeric(value);
  if (parsed === null || parsed < 0) return 0;
  return Math.min(parsed, 500);
}

function parseHoles(value: unknown): SketchHole[] | null {
  if (value === undefined || value === null || value === "") return [];
  let raw: unknown = value;
  if (typeof value === "string") {
    try {
      raw = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(raw) || raw.length > MAX_SKETCH_HOLES) return null;
  const holes: SketchHole[] = [];
  for (const entry of raw) {
    let x: number | null = null;
    let y: number | null = null;
    let radius: number | null = null;
    if (Array.isArray(entry) && entry.length >= 3) {
      x = numeric(entry[0]);
      y = numeric(entry[1]);
      radius = numeric(entry[2]);
    } else if (entry && typeof entry === "object") {
      const record = entry as Record<string, unknown>;
      x = numeric(record.x);
      y = numeric(record.y);
      radius = numeric(record.radius ?? record.r);
    }
    if (x === null || y === null || radius === null) return null;
    if (Math.abs(x) > 1000 || Math.abs(y) > 1000 || radius <= 0.01 || radius > 1000) return null;
    holes.push({ x, y, radius: Math.min(radius, 500) });
  }
  return holes;
}

export function readSketchProfile(values: Record<string, string | number>): SketchProfile | null {
  const points = parsePoints(values.points);
  if (!points) return null;
  const holes = parseHoles(values.holes);
  if (!holes) return null;
  return {
    points,
    constraints: parseConstraints(values.constraints, points.length),
    lengths: parseLengths(values.lengths, points.length),
    cornerRadius: parseCornerRadius(values.corner_radius),
    holes,
  };
}

export function writeSketchProfile(profile: SketchProfile): Record<string, string | number> {
  return {
    points: JSON.stringify(profile.points),
    constraints: JSON.stringify(profile.constraints),
    lengths: JSON.stringify(profile.lengths),
    corner_radius: profile.cornerRadius,
    holes: JSON.stringify(profile.holes.map((hole) => [hole.x, hole.y, hole.radius])),
  };
}

export function profileBounds(profile: SketchProfile) {
  const xs = profile.points.map(([x]) => x);
  const ys = profile.points.map(([, y]) => y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  return { minX, maxX, minY, maxY, width: maxX - minX, depth: maxY - minY };
}

function roundedOutline(profile: SketchProfile): SketchPoint[] {
  if (profile.cornerRadius <= 0.001) return profile.points;
  const outline: SketchPoint[] = [];
  const points = profile.points;
  for (let index = 0; index < points.length; index += 1) {
    const previous = points[(index - 1 + points.length) % points.length];
    const current = points[index];
    const next = points[(index + 1) % points.length];
    const incoming = Math.hypot(current[0] - previous[0], current[1] - previous[1]);
    const outgoing = Math.hypot(next[0] - current[0], next[1] - current[1]);
    const radius = Math.min(profile.cornerRadius, incoming / 2 - 0.01, outgoing / 2 - 0.01);
    if (radius <= 0.001) {
      outline.push(current);
      continue;
    }
    const start: SketchPoint = [
      current[0] + ((previous[0] - current[0]) * radius) / incoming,
      current[1] + ((previous[1] - current[1]) * radius) / incoming,
    ];
    const end: SketchPoint = [
      current[0] + ((next[0] - current[0]) * radius) / outgoing,
      current[1] + ((next[1] - current[1]) * radius) / outgoing,
    ];
    outline.push(start);
    for (const t of [0.25, 0.5, 0.75]) {
      const u = 1 - t;
      outline.push([
        u * u * start[0] + 2 * u * t * current[0] + t * t * end[0],
        u * u * start[1] + 2 * u * t * current[1] + t * t * end[1],
      ]);
    }
    outline.push(end);
  }
  return outline;
}

export function roundedProfileArea(profile: SketchProfile): number {
  const outer = Math.abs(polygonArea(roundedOutline(profile)));
  const holes = profile.holes.reduce((sum, hole) => sum + Math.PI * hole.radius * hole.radius, 0);
  return Math.max(0, outer - holes);
}

export function polygonArea(points: SketchPoint[]): number {
  let area = 0;
  for (let index = 0; index < points.length; index += 1) {
    const [x1, y1] = points[index];
    const [x2, y2] = points[(index + 1) % points.length];
    area += x1 * y2 - x2 * y1;
  }
  return area / 2;
}

function orientation(a: SketchPoint, b: SketchPoint, c: SketchPoint): number {
  const value = (b[1] - a[1]) * (c[0] - b[0]) - (b[0] - a[0]) * (c[1] - b[1]);
  if (Math.abs(value) < 1e-9) return 0;
  return value > 0 ? 1 : -1;
}

function onSegment(a: SketchPoint, b: SketchPoint, c: SketchPoint): boolean {
  return (
    Math.min(a[0], b[0]) - 1e-9 <= c[0] &&
    c[0] <= Math.max(a[0], b[0]) + 1e-9 &&
    Math.min(a[1], b[1]) - 1e-9 <= c[1] &&
    c[1] <= Math.max(a[1], b[1]) + 1e-9
  );
}

function segmentsIntersect(a: SketchPoint, b: SketchPoint, c: SketchPoint, d: SketchPoint): boolean {
  const o1 = orientation(a, b, c);
  const o2 = orientation(a, b, d);
  const o3 = orientation(c, d, a);
  const o4 = orientation(c, d, b);
  if (o1 !== o2 && o3 !== o4) return true;
  if (o1 === 0 && onSegment(a, b, c)) return true;
  if (o2 === 0 && onSegment(a, b, d)) return true;
  if (o3 === 0 && onSegment(c, d, a)) return true;
  if (o4 === 0 && onSegment(c, d, b)) return true;
  return false;
}

export function polygonIsSimple(points: SketchPoint[]): boolean {
  if (points.length < 3) return false;
  for (let first = 0; first < points.length; first += 1) {
    const a = points[first];
    const b = points[(first + 1) % points.length];
    for (let second = first + 1; second < points.length; second += 1) {
      if (second === first || second === (first + 1) % points.length) continue;
      if (first === 0 && second === points.length - 1) continue;
      const c = points[second];
      const d = points[(second + 1) % points.length];
      if (segmentsIntersect(a, b, c, d)) return false;
    }
  }
  return Math.abs(polygonArea(points)) > 1e-6;
}

function samePoints(left: SketchPoint[], right: SketchPoint[]): boolean {
  return left.every((point, index) => Math.abs(point[0] - right[index][0]) < 0.001 && Math.abs(point[1] - right[index][1]) < 0.001);
}

function edgeLength(points: SketchPoint[], index: number): number {
  const a = points[index];
  const b = points[(index + 1) % points.length];
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

let planegcsPromise: Promise<PlanegcsWrapper> | null = null;
let planegcsWasm = "/vendor/planegcs/planegcs.wasm";

/** Test or server hook for the local WASM binary. */
export function configureSketchSolverWasm(location: string): void {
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

export async function warmUpSketchSolver(): Promise<void> {
  await getPlanegcsWrapper();
}

export function pointInPolygon(points: SketchPoint[], point: SketchPoint): boolean {
  let inside = false;
  for (let index = 0, previous = points.length - 1; index < points.length; previous = index, index += 1) {
    const [xi, yi] = points[index];
    const [xj, yj] = points[previous];
    const intersects = yi > point[1] !== yj > point[1] && point[0] < ((xj - xi) * (point[1] - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function distanceToSegment(point: SketchPoint, a: SketchPoint, b: SketchPoint): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared < 1e-12) return Math.hypot(point[0] - a[0], point[1] - a[1]);
  const t = Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / lengthSquared));
  return Math.hypot(point[0] - (a[0] + t * dx), point[1] - (a[1] + t * dy));
}

export function validateSketchArcsAndHoles(profile: SketchProfile): string | null {
  const minEdge = Math.min(...profile.points.map((_, index) => edgeLength(profile.points, index)));
  if (profile.cornerRadius > minEdge / 2 + 0.001) {
    return "The corner radius is too large for the shortest edge.";
  }
  for (const hole of profile.holes) {
    if (!pointInPolygon(profile.points, [hole.x, hole.y])) {
      return `A ${hole.radius * 2} mm hole lies outside the profile.`;
    }
    const clearance = Math.min(
      ...profile.points.map((_, index) =>
        distanceToSegment([hole.x, hole.y], profile.points[index], profile.points[(index + 1) % profile.points.length]),
      ),
    );
    if (clearance <= hole.radius + 0.01) {
      return `A ${hole.radius * 2} mm hole touches or crosses the profile boundary.`;
    }
  }
  for (let first = 0; first < profile.holes.length; first += 1) {
    for (let second = first + 1; second < profile.holes.length; second += 1) {
      const a = profile.holes[first];
      const b = profile.holes[second];
      if (Math.hypot(a.x - b.x, a.y - b.y) <= a.radius + b.radius + 0.01) {
        return "Two sketch holes overlap.";
      }
    }
  }
  return null;
}

export async function solveSketchProfile(
  profile: SketchProfile,
  options: { preserveCenter?: boolean } = {},
): Promise<{ ok: true; profile: SketchProfile } | { ok: false; error: string }> {
  if (!polygonIsSimple(profile.points)) {
    return { ok: false, error: "The profile crosses itself. Move a point or delete a vertex." };
  }
  let wrapper: PlanegcsWrapper;
  try {
    wrapper = await getPlanegcsWrapper();
  } catch {
    return { ok: false, error: "The constraint solver could not load. Reload the page and try again." };
  }
  const primitives: SketchPrimitive[] = [];
  const pointIds = profile.points.map((_, index) => `p${index}`);
  const lineIds = profile.points.map((_, index) => `l${index}`);
  profile.points.forEach(([x, y], index) => {
    primitives.push({ id: pointIds[index], type: "point", x, y, fixed: false });
  });
  profile.points.forEach((_, index) => {
    primitives.push({
      id: lineIds[index],
      type: "line",
      p1_id: pointIds[index],
      p2_id: pointIds[(index + 1) % pointIds.length],
    });
  });
  profile.constraints.forEach((constraint, index) => {
    if (constraint.edge < 0 || constraint.edge >= lineIds.length) return;
    primitives.push({
      id: `c${index}`,
      type: constraint.type === "horizontal" ? "horizontal_l" : "vertical_l",
      l_id: lineIds[constraint.edge],
    } as SketchPrimitive);
  });
  profile.lengths.forEach((length, index) => {
    if (length === null) return;
    primitives.push({
      id: `d${index}`,
      type: "p2p_distance",
      p1_id: pointIds[index],
      p2_id: pointIds[(index + 1) % pointIds.length],
      distance: length,
    });
  });
  try {
    wrapper.clear_data();
    wrapper.push_primitives_and_params(primitives);
    const status = wrapper.solve();
    const conflict = wrapper.has_gcs_conflicting_constraints();
    wrapper.apply_solution();
    if ((status !== 0 && status !== 1) || conflict) {
      return { ok: false, error: "These constraints conflict. Remove a length or an H/V constraint and try again." };
    }
    const solvedPrimitives = wrapper.sketch_index.get_primitives();
    const pointsById = new Map(
      solvedPrimitives
        .filter((primitive): primitive is Extract<SketchPrimitive, { type: "point" }> => primitive.type === "point")
        .map((primitive) => [primitive.id, primitive]),
    );
    let solved: SketchPoint[] = profile.points.map((_, index) => {
      const point = pointsById.get(pointIds[index]);
      if (!point) throw new Error("missing point");
      return [Math.round(point.x * 1000) / 1000, Math.round(point.y * 1000) / 1000];
    });
    if (options.preserveCenter) {
      const before = profileBounds(profile);
      const after = profileBounds({ ...profile, points: solved });
      const dx = (before.minX + before.maxX) / 2 - (after.minX + after.maxX) / 2;
      const dy = (before.minY + before.maxY) / 2 - (after.minY + after.maxY) / 2;
      solved = solved.map(([x, y]) => [
        Math.round((x + dx) * 1000) / 1000,
        Math.round((y + dy) * 1000) / 1000,
      ]);
    }
    for (const constraint of profile.constraints) {
      const index = constraint.edge;
      const a = solved[index];
      const b = solved[(index + 1) % solved.length];
      if (constraint.type === "horizontal" && Math.abs(a[1] - b[1]) > 0.02) {
        return { ok: false, error: "A horizontal constraint conflicts with a dimension. Remove one." };
      }
      if (constraint.type === "vertical" && Math.abs(a[0] - b[0]) > 0.02) {
        return { ok: false, error: "A vertical constraint conflicts with a dimension. Remove one." };
      }
    }
    for (let index = 0; index < profile.lengths.length; index += 1) {
      const dimension = profile.lengths[index];
      if (dimension === null) continue;
      const actual = edgeLength(solved, index);
      if (Math.abs(actual - dimension) > 0.02) {
        return { ok: false, error: "A length dimension conflicts with another constraint. Remove one." };
      }
    }
    if (!polygonIsSimple(solved)) {
      return { ok: false, error: "The solved profile crosses itself. Move a point or remove a constraint." };
    }
    const arcError = validateSketchArcsAndHoles({ ...profile, points: solved });
    if (arcError) return { ok: false, error: arcError };
    if (samePoints(profile.points, solved)) return { ok: true, profile };
    return { ok: true, profile: { ...profile, points: solved } };
  } catch {
    return { ok: false, error: "The constraint solver could not solve this profile." };
  }
}

export function sketchEdgeLengths(points: SketchPoint[]): number[] {
  return points.map((_, index) => edgeLength(points, index));
}
