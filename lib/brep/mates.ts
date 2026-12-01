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

export type AssemblyMate = {
  type: "coincident" | "concentric" | "distance";
  a: { body: string; anchor: AssemblyAnchor };
  b: { body: string; anchor: AssemblyAnchor };
  offset: number;
};

export type AssemblyPlacement = { x: number; y: number; z: number };

type AnchorGeometry = {
  point: [number, number, number];
  normal: [number, number, number];
  kind: "plane" | "axis";
};

function number(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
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
    const a = record.a as Record<string, unknown> | undefined;
    const b = record.b as Record<string, unknown> | undefined;
    if (type !== "coincident" && type !== "concentric" && type !== "distance") return null;
    if (!a || !b || !ids.has(String(a.body)) || !ids.has(String(b.body))) return null;
    if (String(a.body) === String(b.body)) return null;
    const anchorA = String(a.anchor ?? "");
    const anchorB = String(b.anchor ?? "");
    if (!["top", "bottom", "left", "right", "front", "back", "axis"].includes(anchorA)) return null;
    if (!["top", "bottom", "left", "right", "front", "back", "axis"].includes(anchorB)) return null;
    const offset = record.offset === undefined ? 0 : Number(record.offset);
    if (!Number.isFinite(offset)) return null;
    mates.push({
      type,
      a: { body: String(a.body), anchor: anchorA as AssemblyAnchor },
      b: { body: String(b.body), anchor: anchorB as AssemblyAnchor },
      offset,
    });
  }
  return mates;
}

function anchor(body: AssemblyBody, name: AssemblyAnchor): AnchorGeometry {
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

function dot(a: [number, number, number], b: [number, number, number]): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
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
      const anchorA = anchor(bodyA, mate.a.anchor);
      const anchorB = anchor(bodyB, mate.b.anchor);
      if (mate.type === "concentric") {
        if (anchorA.kind !== "axis" || anchorB.kind !== "axis") {
          return { ok: false, error: "Concentric mates require axis anchors." };
        }
        const dx = posA.x + anchorA.point[0] - (posB.x + anchorB.point[0]);
        const dy = posA.y + anchorA.point[1] - (posB.y + anchorB.point[1]);
        if (mate.b.body !== fixed) {
          posB.x += dx;
          posB.y += dy;
        } else if (mate.a.body !== fixed) {
          posA.x -= dx;
          posA.y -= dy;
        }
        continue;
      }
      if (anchorA.kind !== "plane" || anchorB.kind !== "plane") {
        return { ok: false, error: "Coincident and distance mates require planar face anchors." };
      }
      const facing = dot(anchorA.normal, anchorB.normal);
      if (facing > -0.99) {
        return { ok: false, error: "Coincident and distance mates need opposite-facing planar anchors." };
      }
      const delta =
        (posB.x + anchorB.point[0] - posA.x - anchorA.point[0]) * anchorA.normal[0] +
        (posB.y + anchorB.point[1] - posA.y - anchorA.point[1]) * anchorA.normal[1] +
        (posB.z + anchorB.point[2] - posA.z - anchorA.point[2]) * anchorA.normal[2];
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
    const anchorA = anchor(bodyA, mate.a.anchor);
    const anchorB = anchor(bodyB, mate.b.anchor);
    if (mate.type === "concentric") {
      const dx = posA.x + anchorA.point[0] - (posB.x + anchorB.point[0]);
      const dy = posA.y + anchorA.point[1] - (posB.y + anchorB.point[1]);
      if (Math.hypot(dx, dy) > 0.02) return { ok: false, error: "A concentric mate is over-constrained." };
    } else {
      const delta =
        (posB.x + anchorB.point[0] - posA.x - anchorA.point[0]) * anchorA.normal[0] +
        (posB.y + anchorB.point[1] - posA.y - anchorA.point[1]) * anchorA.normal[1] +
        (posB.z + anchorB.point[2] - posA.z - anchorA.point[2]) * anchorA.normal[2];
      if (Math.abs(delta - mate.offset) > 0.02) return { ok: false, error: "A distance/coincident mate is over-constrained." };
    }
  }
  return { ok: true, placements };
}
