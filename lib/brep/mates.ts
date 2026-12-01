export type Vec3 = [number, number, number];

export type AssemblyBodyShape = "box" | "cylinder" | "step";

export type AssemblyBody = {
  id: string;
  shape: AssemblyBodyShape;
  width: number;
  depth: number;
  height: number;
  bore: number;
  file?: string;
  x: number;
  y: number;
  z: number;
};

export type AssemblyAnchor = "top" | "bottom" | "left" | "right" | "front" | "back" | "axis";

export type PickedFaceAnchor = {
  id: string;
  kind: "plane" | "cylinder";
  point: Vec3;
  normal?: Vec3;
  axis?: Vec3;
  radius?: number;
};

export type PickedEdgeAnchor = {
  id: string;
  kind: "line" | "circle";
  point: Vec3;
  direction: Vec3;
  radius?: number;
};

export type MateAnchor = {
  body: string;
  anchor?: AssemblyAnchor;
  face?: PickedFaceAnchor;
  edge?: PickedEdgeAnchor;
};

export type AssemblyMate = {
  type: "coincident" | "concentric" | "distance";
  a: MateAnchor;
  b: MateAnchor;
  offset: number;
};

export type AssemblyPlacement = { x: number; y: number; z: number };

type AnchorGeometry = {
  point: Vec3;
  normal: Vec3;
  kind: "plane" | "axis";
};

function number(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function vec3(value: unknown): Vec3 | null {
  if (!Array.isArray(value) || value.length !== 3) return null;
  const parsed = value.map((entry) => Number(entry));
  if (!parsed.every((entry) => Number.isFinite(entry))) return null;
  return [parsed[0], parsed[1], parsed[2]];
}

function positive(value: unknown): number | undefined {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function normalize(value: Vec3): Vec3 {
  const length = Math.hypot(value[0], value[1], value[2]);
  if (length < 1e-9) return [0, 0, 1];
  return [value[0] / length, value[1] / length, value[2] / length];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function add(placement: AssemblyPlacement, point: Vec3): Vec3 {
  return [placement.x + point[0], placement.y + point[1], placement.z + point[2]];
}

export function bodyFromValues(id: string, values: Record<string, string | number>): AssemblyBody | null {
  const shape = String(values.shape ?? "box");
  if (!["box", "cylinder", "step"].includes(shape)) return null;
  if (!id) return null;
  if (shape === "step" && !String(values.file ?? "")) return null;
  const width = number(values.width, 20);
  const depth = number(values.depth, 20);
  const height = number(values.height, 20);
  if (width <= 0 || depth <= 0 || height <= 0) return null;
  const bore = Math.max(0, number(values.bore, 0));
  if (shape === "cylinder" && bore >= width) return null;
  if (shape === "box" && bore >= Math.min(width, depth)) return null;
  return {
    id: id.slice(0, 80),
    shape: shape as AssemblyBodyShape,
    width,
    depth,
    height,
    bore,
    file: shape === "step" ? String(values.file) : undefined,
    x: number(values.x, 0),
    y: number(values.y, 0),
    z: number(values.z, 0),
  };
}

const NAMED_ANCHORS: AssemblyAnchor[] = ["top", "bottom", "left", "right", "front", "back", "axis"];

function readAnchor(raw: unknown, ids: Set<string>): MateAnchor | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const body = String(record.body ?? "");
  if (!ids.has(body)) return null;

  if (record.face && typeof record.face === "object") {
    const face = record.face as Record<string, unknown>;
    const kind = face.kind;
    if (kind !== "plane" && kind !== "cylinder") return null;
    const point = vec3(face.point);
    if (!point) return null;
    if (kind === "plane") {
      const normal = vec3(face.normal);
      if (!normal) return null;
      return {
        body,
        face: { id: String(face.id ?? "picked"), kind, point, normal },
      };
    }
    const axis = vec3(face.axis);
    if (!axis) return null;
    return {
      body,
      face: { id: String(face.id ?? "picked"), kind, point, axis, radius: positive(face.radius) },
    };
  }

  if (record.edge && typeof record.edge === "object") {
    const edge = record.edge as Record<string, unknown>;
    const kind = edge.kind;
    if (kind !== "line" && kind !== "circle") return null;
    const point = vec3(edge.point);
    const direction = vec3(edge.direction);
    if (!point || !direction) return null;
    return {
      body,
      edge: { id: String(edge.id ?? "picked"), kind, point, direction, radius: positive(edge.radius) },
    };
  }

  if (typeof record.anchor === "string") {
    if (!NAMED_ANCHORS.includes(record.anchor as AssemblyAnchor)) return null;
    return { body, anchor: record.anchor as AssemblyAnchor };
  }
  return null;
}

export function parseMates(raw: unknown, bodies: AssemblyBody[]): AssemblyMate[] | null {
  let value: unknown = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(value) || value.length > 32) return null;
  const ids = new Set(bodies.map((body) => body.id));
  const mates: AssemblyMate[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") return null;
    const record = entry as Record<string, unknown>;
    const type = record.type;
    if (type !== "coincident" && type !== "concentric" && type !== "distance") return null;
    const a = readAnchor(record.a, ids);
    const b = readAnchor(record.b, ids);
    if (!a || !b || a.body === b.body) return null;
    const offset = record.offset === undefined ? 0 : Number(record.offset);
    if (!Number.isFinite(offset)) return null;
    mates.push({ type, a, b, offset });
  }
  return mates;
}

function namedAnchor(body: AssemblyBody, name: AssemblyAnchor): AnchorGeometry {
  const halfX = body.width / 2;
  const halfY = body.depth / 2;
  const halfZ = body.height / 2;
  switch (name) {
    case "top":
      return { point: [0, 0, halfZ], normal: [0, 0, 1], kind: "plane" };
    case "bottom":
      return { point: [0, 0, -halfZ], normal: [0, 0, -1], kind: "plane" };
    case "left":
      return { point: [-halfX, 0, 0], normal: [-1, 0, 0], kind: "plane" };
    case "right":
      return { point: [halfX, 0, 0], normal: [1, 0, 0], kind: "plane" };
    case "front":
      return { point: [0, -halfY, 0], normal: [0, -1, 0], kind: "plane" };
    case "back":
      return { point: [0, halfY, 0], normal: [0, 1, 0], kind: "plane" };
    case "axis":
      return { point: [0, 0, 0], normal: [0, 0, 1], kind: "axis" };
  }
}

function anchorGeometry(anchor: MateAnchor): AnchorGeometry | null {
  if (anchor.face) {
    if (anchor.face.kind === "plane") {
      if (!anchor.face.normal) return null;
      return { point: anchor.face.point, normal: normalize(anchor.face.normal), kind: "plane" };
    }
    if (!anchor.face.axis) return null;
    return { point: anchor.face.point, normal: normalize(anchor.face.axis), kind: "axis" };
  }
  if (anchor.edge) {
    return { point: anchor.edge.point, normal: normalize(anchor.edge.direction), kind: "axis" };
  }
  return null;
}

export function solveMates(
  bodies: AssemblyBody[],
  mates: AssemblyMate[],
): { ok: true; placements: Map<string, AssemblyPlacement> } | { ok: false; error: string } {
  if (!bodies.length) return { ok: false, error: "Add at least one body to the assembly." };
  if (!mates.length) return { ok: false, error: "Add at least one mate to the assembly." };
  if (new Set(bodies.map((body) => body.id)).size !== bodies.length) {
    return { ok: false, error: "Assembly body ids must be unique." };
  }
  const byId = new Map(bodies.map((body) => [body.id, body]));
  const placements = new Map<string, AssemblyPlacement>(
    bodies.map((body) => [body.id, { x: body.x, y: body.y, z: body.z }]),
  );
  const fixed = bodies[0].id;

  for (let pass = 0; pass < 40; pass += 1) {
    for (const mate of mates) {
      const bodyA = byId.get(mate.a.body);
      const bodyB = byId.get(mate.b.body);
      const posA = placements.get(mate.a.body)!;
      const posB = placements.get(mate.b.body)!;
      if (!bodyA || !bodyB) return { ok: false, error: "A mate references a missing body." };
      const namedA = !mate.a.face && !mate.a.edge;
      const namedB = !mate.b.face && !mate.b.edge;
      const anchorA = namedA ? namedAnchor(bodyA, mate.a.anchor ?? "axis") : anchorGeometry(mate.a);
      const anchorB = namedB ? namedAnchor(bodyB, mate.b.anchor ?? "axis") : anchorGeometry(mate.b);
      if (!anchorA || !anchorB) return { ok: false, error: "A picked mate anchor is invalid." };

      if (mate.type === "concentric") {
        if (anchorA.kind !== "axis" || anchorB.kind !== "axis") {
          return {
            ok: false,
            error: "Concentric mates need two axes: pick a cylindrical face, circular edge or straight edge.",
          };
        }
        const direction = normalize(anchorA.normal);
        if (Math.abs(dot(direction, normalize(anchorB.normal))) < 0.99) {
          return { ok: false, error: "Picked axes must be parallel for a concentric mate." };
        }
        const worldA = add(posA, anchorA.point);
        const worldB = add(posB, anchorB.point);
        const delta = sub(worldA, worldB);
        const along = dot(delta, direction);
        const perpendicular: Vec3 = [
          delta[0] - direction[0] * along,
          delta[1] - direction[1] * along,
          delta[2] - direction[2] * along,
        ];
        if (mate.b.body !== fixed) {
          posB.x += perpendicular[0];
          posB.y += perpendicular[1];
          posB.z += perpendicular[2];
        } else if (mate.a.body !== fixed) {
          posA.x -= perpendicular[0];
          posA.y -= perpendicular[1];
          posA.z -= perpendicular[2];
        }
        continue;
      }

      if (anchorA.kind !== "plane" || anchorB.kind !== "plane") {
        return { ok: false, error: "Coincident and distance mates require two planar faces." };
      }
      const facing = dot(anchorA.normal, anchorB.normal);
      if (facing > -0.99) {
        return { ok: false, error: "Coincident and distance mates need opposite-facing planar faces." };
      }
      const worldA = add(posA, anchorA.point);
      const worldB = add(posB, anchorB.point);
      const delta = dot(sub(worldB, worldA), anchorA.normal);
      const move = mate.offset - delta;
      if (mate.b.body !== fixed) {
        posB.x += anchorA.normal[0] * move;
        posB.y += anchorA.normal[1] * move;
        posB.z += anchorA.normal[2] * move;
      } else if (mate.a.body !== fixed) {
        posA.x -= anchorA.normal[0] * move;
        posA.y -= anchorA.normal[1] * move;
        posA.z -= anchorA.normal[2] * move;
      }
    }
  }

  for (const mate of mates) {
    const bodyA = byId.get(mate.a.body)!;
    const bodyB = byId.get(mate.b.body)!;
    const posA = placements.get(mate.a.body)!;
    const posB = placements.get(mate.b.body)!;
    const namedA = !mate.a.face && !mate.a.edge;
    const namedB = !mate.b.face && !mate.b.edge;
    const anchorA = namedA ? namedAnchor(bodyA, mate.a.anchor ?? "axis") : anchorGeometry(mate.a);
    const anchorB = namedB ? namedAnchor(bodyB, mate.b.anchor ?? "axis") : anchorGeometry(mate.b);
    if (!anchorA || !anchorB) return { ok: false, error: "A picked mate anchor is invalid." };
    if (mate.type === "concentric") {
      const direction = normalize(anchorA.normal);
      const delta = sub(add(posA, anchorA.point), add(posB, anchorB.point));
      const along = dot(delta, direction);
      const perpendicular: Vec3 = [
        delta[0] - direction[0] * along,
        delta[1] - direction[1] * along,
        delta[2] - direction[2] * along,
      ];
      if (Math.hypot(...perpendicular) > 0.02) {
        return { ok: false, error: "An axis mate is over-constrained." };
      }
    } else {
      const delta = dot(sub(add(posB, anchorB.point), add(posA, anchorA.point)), anchorA.normal);
      if (Math.abs(delta - mate.offset) > 0.02) {
        return { ok: false, error: "A distance/coincident mate is over-constrained." };
      }
    }
  }
  return { ok: true, placements };
}
