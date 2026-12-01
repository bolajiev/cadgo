import type { GcsWrapper as PlanegcsWrapper, SketchPrimitive } from "@salusoft89/planegcs";

export type SketchPoint = [number, number];

export type SketchEdgeConstraint = {
  type: "horizontal" | "vertical";
  edge: number;
};

export type SketchProfile = {
  points: SketchPoint[];
  constraints: SketchEdgeConstraint[];
  lengths: (number | null)[];
};

export const MAX_SKETCH_POINTS = 64;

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

export function readSketchProfile(values: Record<string, string | number>): SketchProfile | null {
  const points = parsePoints(values.points);
  if (!points) return null;
  return {
    points,
    constraints: parseConstraints(values.constraints, points.length),
    lengths: parseLengths(values.lengths, points.length),
  };
}

export function writeSketchProfile(profile: SketchProfile): Record<string, string | number> {
  return {
    points: JSON.stringify(profile.points),
    constraints: JSON.stringify(profile.constraints),
    lengths: JSON.stringify(profile.lengths),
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
    if (samePoints(profile.points, solved)) return { ok: true, profile };
    return { ok: true, profile: { ...profile, points: solved } };
  } catch {
    return { ok: false, error: "The constraint solver could not solve this profile." };
  }
}

export function sketchEdgeLengths(points: SketchPoint[]): number[] {
  return points.map((_, index) => edgeLength(points, index));
}
