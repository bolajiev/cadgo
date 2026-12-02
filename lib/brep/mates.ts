import {
  IDENTITY_QUAT,
  basisRows,
  matrixMultiply,
  matrixTranspose,
  quatFromAxisAngle,
  quatFromMatrixRows,
  quatFromUnitVectors,
  quatMultiply,
  quatNormalize,
  quatRotate,
  vecAdd,
  vecCross,
  vecDot,
  vecLength,
  vecNormalize,
  vecScale,
  vecSub,
  type Quat,
  type Vec3,
} from "./transform";

export type { Vec3 } from "./transform";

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
  group?: string;
};

export type AssemblyAnchor = "top" | "bottom" | "left" | "right" | "front" | "back" | "axis";

export type PickedFaceAnchor = {
  id: string;
  kind: "plane" | "cylinder";
  point: Vec3;
  normal?: Vec3;
  axis?: Vec3;
  secondary?: Vec3;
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

export type AssemblyMateType = "coincident" | "concentric" | "distance" | "slider" | "revolute" | "frame";

export type AssemblyMate = {
  type: AssemblyMateType;
  a: MateAnchor;
  b: MateAnchor;
  offset: number;
  min?: number;
  max?: number;
  group?: string;
};

export type AssemblyPlacement = {
  x: number;
  y: number;
  z: number;
  rotation: Quat;
};

export type AnchorGeometry = {
  point: Vec3;
  normal: Vec3;
  secondary?: Vec3;
  kind: "plane" | "axis";
};

export type FrameGeometry = {
  origin: Vec3;
  primary: Vec3;
  secondary: Vec3;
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
    group: String(values.group ?? "").trim().slice(0, 40),
  };
}

const NAMED_ANCHORS: AssemblyAnchor[] = ["top", "bottom", "left", "right", "front", "back", "axis"];
const MATE_TYPES: AssemblyMateType[] = ["coincident", "concentric", "distance", "slider", "revolute", "frame"];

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
        face: {
          id: String(face.id ?? "picked"),
          kind,
          point,
          normal,
          secondary: vec3(face.secondary) ?? undefined,
        },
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
    if (!MATE_TYPES.includes(type as AssemblyMateType)) return null;
    const a = readAnchor(record.a, ids);
    const b = readAnchor(record.b, ids);
    if (!a || !b || a.body === b.body) return null;
    const offset = record.offset === undefined ? 0 : Number(record.offset);
    if (!Number.isFinite(offset)) return null;
    const min = record.min === undefined ? undefined : Number(record.min);
    const max = record.max === undefined ? undefined : Number(record.max);
    if ((min !== undefined && !Number.isFinite(min)) || (max !== undefined && !Number.isFinite(max))) return null;
    if (min !== undefined && max !== undefined && min > max) return null;
    const group = record.group === undefined ? undefined : String(record.group).trim().slice(0, 40) || undefined;
    mates.push({ type: type as AssemblyMateType, a, b, offset, min, max, ...(group ? { group } : {}) });
  }
  return mates;
}

function namedAnchor(body: AssemblyBody, name: AssemblyAnchor): AnchorGeometry {
  const halfX = body.width / 2;
  const halfY = body.depth / 2;
  const halfZ = body.height / 2;
  switch (name) {
    case "top":
      return { point: [0, 0, halfZ], normal: [0, 0, 1], secondary: [1, 0, 0], kind: "plane" };
    case "bottom":
      return { point: [0, 0, -halfZ], normal: [0, 0, -1], secondary: [1, 0, 0], kind: "plane" };
    case "left":
      return { point: [-halfX, 0, 0], normal: [-1, 0, 0], secondary: [0, 1, 0], kind: "plane" };
    case "right":
      return { point: [halfX, 0, 0], normal: [1, 0, 0], secondary: [0, 1, 0], kind: "plane" };
    case "front":
      return { point: [0, -halfY, 0], normal: [0, -1, 0], secondary: [1, 0, 0], kind: "plane" };
    case "back":
      return { point: [0, halfY, 0], normal: [0, 1, 0], secondary: [1, 0, 0], kind: "plane" };
    case "axis":
      return { point: [0, 0, 0], normal: [0, 0, 1], kind: "axis" };
  }
}

export function anchorGeometry(body: AssemblyBody, anchor: MateAnchor): AnchorGeometry | null {
  if (anchor.face) {
    if (anchor.face.kind === "plane") {
      if (!anchor.face.normal) return null;
      return {
        point: anchor.face.point,
        normal: vecNormalize(anchor.face.normal),
        secondary: anchor.face.secondary ? vecNormalize(anchor.face.secondary) : undefined,
        kind: "plane",
      };
    }
    if (!anchor.face.axis) return null;
    return { point: anchor.face.point, normal: vecNormalize(anchor.face.axis), kind: "axis" };
  }
  if (anchor.edge) {
    return { point: anchor.edge.point, normal: vecNormalize(anchor.edge.direction), kind: "axis" };
  }
  return namedAnchor(body, anchor.anchor ?? "axis");
}

export function frameGeometry(body: AssemblyBody, anchor: MateAnchor): FrameGeometry | null {
  if (anchor.face) {
    if (anchor.face.kind !== "plane" || !anchor.face.normal || !anchor.face.secondary) return null;
    const primary = vecNormalize(anchor.face.normal);
    let secondary = vecSub(anchor.face.secondary, vecScale(primary, vecDot(anchor.face.secondary, primary)));
    if (vecLength(secondary) < 1e-7) return null;
    secondary = vecNormalize(secondary);
    return { origin: anchor.face.point, primary, secondary };
  }
  if (anchor.edge) return null;
  const named = namedAnchor(body, anchor.anchor ?? "axis");
  if (named.kind !== "plane" || !named.secondary) return null;
  let secondary = vecSub(named.secondary, vecScale(named.normal, vecDot(named.secondary, named.normal)));
  if (vecLength(secondary) < 1e-7) return null;
  secondary = vecNormalize(secondary);
  return { origin: named.point, primary: vecNormalize(named.normal), secondary };
}

export function worldPoint(placement: AssemblyPlacement, point: Vec3): Vec3 {
  return vecAdd([placement.x, placement.y, placement.z], quatRotate(placement.rotation, point));
}

export function worldDirection(placement: AssemblyPlacement, direction: Vec3): Vec3 {
  return quatRotate(placement.rotation, direction);
}

function rotatePlacement(placement: AssemblyPlacement, worldRotation: Quat) {
  placement.rotation = quatNormalize(quatMultiply(worldRotation, placement.rotation));
}

function translatePlacement(placement: AssemblyPlacement, delta: Vec3) {
  placement.x += delta[0];
  placement.y += delta[1];
  placement.z += delta[2];
}

/** A body-fixed direction perpendicular to a local joint axis. */
export function referenceDirection(localAxis: Vec3, placement: AssemblyPlacement): Vec3 {
  const axis = vecNormalize(localAxis);
  const candidates: Vec3[] = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  let best: Vec3 = candidates[0];
  let bestDot = 1;
  for (const candidate of candidates) {
    const dot = Math.abs(vecDot(candidate, axis));
    if (dot < bestDot) {
      best = candidate;
      bestDot = dot;
    }
  }
  const worldAxis = worldDirection(placement, axis);
  const worldReference = worldDirection(placement, best);
  return vecNormalize(vecSub(worldReference, vecScale(worldAxis, vecDot(worldReference, worldAxis))));
}

export function signedAngle(from: Vec3, to: Vec3, axis: Vec3): number {
  return (Math.atan2(vecDot(axis, vecCross(from, to)), vecDot(from, to)) * 180) / Math.PI;
}

function rotatePlacementAbout(
  placement: AssemblyPlacement,
  pivot: Vec3,
  axis: Vec3,
  degrees: number,
) {
  const rotation = quatFromAxisAngle(axis, degrees);
  const position: Vec3 = [placement.x, placement.y, placement.z];
  const moved = vecAdd(pivot, quatRotate(rotation, vecSub(position, pivot)));
  translatePlacement(placement, vecSub(moved, position));
  placement.rotation = quatNormalize(quatMultiply(rotation, placement.rotation));
}

export function worldFrame(body: AssemblyBody, anchor: MateAnchor, placement: AssemblyPlacement): FrameGeometry | null {
  const local = frameGeometry(body, anchor);
  if (!local) return null;
  return {
    origin: worldPoint(placement, local.origin),
    primary: worldDirection(placement, local.primary),
    secondary: worldDirection(placement, local.secondary),
  };
}

function targetBasis(primary: Vec3, secondary: Vec3): [Vec3, Vec3, Vec3] {
  const x = vecNormalize(secondary);
  const z = vecNormalize(primary);
  return basisRows(x, z);
}

function alignFrame(
  moving: AssemblyPlacement,
  movingFrame: FrameGeometry,
  targetPrimary: Vec3,
  targetSecondary: Vec3,
) {
  const currentBasis = basisRows(movingFrame.secondary, movingFrame.primary);
  const target = targetBasis(targetPrimary, targetSecondary);
  const rotation = matrixMultiply(target, matrixTranspose(currentBasis));
  rotatePlacement(moving, quatFromMatrixRows(rotation));
}

function frameMate(
  bodyA: AssemblyBody,
  anchorA: MateAnchor,
  posA: AssemblyPlacement,
  bodyB: AssemblyBody,
  anchorB: MateAnchor,
  posB: AssemblyPlacement,
  offset: number,
  fixed: string,
): { ok: true } | { ok: false; error: string } {
  const frameA = worldFrame(bodyA, anchorA, posA);
  const frameB = worldFrame(bodyB, anchorB, posB);
  if (!frameA || !frameB) {
    return { ok: false, error: "Frame mates need two picked planar faces with an in-plane direction." };
  }
  const bMovable = bodyB.id !== fixed;
  if (bMovable) {
    const targetPrimary = vecScale(frameA.primary, -1);
    alignFrame(posB, frameB, targetPrimary, frameA.secondary);
    const current = worldFrame(bodyB, anchorB, posB)!;
    const targetOrigin = vecAdd(frameA.origin, vecScale(frameA.primary, offset));
    translatePlacement(posB, vecSub(targetOrigin, current.origin));
  } else if (bodyA.id !== fixed) {
    const targetPrimary = vecScale(frameB.primary, -1);
    alignFrame(posA, frameA, targetPrimary, frameB.secondary);
    const current = worldFrame(bodyA, anchorA, posA)!;
    const targetOrigin = vecSub(frameB.origin, vecScale(targetPrimary, offset));
    translatePlacement(posA, vecSub(targetOrigin, current.origin));
  }
  return { ok: true };
}

export function checkLimits(mate: AssemblyMate): string | null {
  const linear = mate.type === "distance" || mate.type === "slider";
  const angular = mate.type === "revolute";
  if (linear && mate.min !== undefined && mate.offset < mate.min - 0.001) {
    return `${mate.type === "slider" ? "Slider" : "Distance"} offset ${mate.offset} is below its minimum ${mate.min}.`;
  }
  if (linear && mate.max !== undefined && mate.offset > mate.max + 0.001) {
    return `${mate.type === "slider" ? "Slider" : "Distance"} offset ${mate.offset} is above its maximum ${mate.max}.`;
  }
  if (angular && mate.min !== undefined && mate.offset < mate.min - 0.001) {
    return `Revolute angle ${mate.offset}° is below its minimum ${mate.min}°.`;
  }
  if (angular && mate.max !== undefined && mate.offset > mate.max + 0.001) {
    return `Revolute angle ${mate.offset}° is above its maximum ${mate.max}°.`;
  }
  return null;
}

export function projectMates(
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
    bodies.map((body) => [body.id, { x: body.x, y: body.y, z: body.z, rotation: [...IDENTITY_QUAT] as Quat }]),
  );
  const fixed = bodies[0].id;

  for (let pass = 0; pass < 60; pass += 1) {
    for (const mate of mates) {
      const bodyA = byId.get(mate.a.body);
      const bodyB = byId.get(mate.b.body);
      const posA = placements.get(mate.a.body)!;
      const posB = placements.get(mate.b.body)!;
      if (!bodyA || !bodyB) return { ok: false, error: "A mate references a missing body." };
      const anchorA = anchorGeometry(bodyA, mate.a);
      const anchorB = anchorGeometry(bodyB, mate.b);
      if (!anchorA || !anchorB) return { ok: false, error: "A picked mate anchor is invalid." };
      const limitError = checkLimits(mate);
      if (limitError) return { ok: false, error: limitError };

      if (mate.type === "frame") {
        const result = frameMate(bodyA, mate.a, posA, bodyB, mate.b, posB, mate.offset, fixed);
        if (!result.ok) return result;
        continue;
      }

      if (mate.type === "slider") {
        if (anchorA.kind !== "axis" || anchorB.kind !== "axis") {
          return {
            ok: false,
            error: "Slider mates need two axes: pick a cylindrical face or straight/circular edge.",
          };
        }
        const bMovable = bodyB.id !== fixed;
        if (bMovable) {
          const current = worldDirection(posB, anchorB.normal);
          let target = worldDirection(posA, anchorA.normal);
          if (vecDot(current, target) < 0) target = vecScale(target, -1);
          rotatePlacement(posB, quatFromUnitVectors(current, target));
          const axis = worldDirection(posA, anchorA.normal);
          const targetPoint = vecAdd(worldPoint(posA, anchorA.point), vecScale(axis, mate.offset));
          translatePlacement(posB, vecSub(targetPoint, worldPoint(posB, anchorB.point)));
        } else if (bodyA.id !== fixed) {
          const current = worldDirection(posA, anchorA.normal);
          let target = worldDirection(posB, anchorB.normal);
          if (vecDot(current, target) < 0) target = vecScale(target, -1);
          rotatePlacement(posA, quatFromUnitVectors(current, target));
          const axis = worldDirection(posB, anchorB.normal);
          const targetPoint = vecSub(worldPoint(posB, anchorB.point), vecScale(axis, mate.offset));
          translatePlacement(posA, vecSub(targetPoint, worldPoint(posA, anchorA.point)));
        }
        continue;
      }

      if (mate.type === "revolute") {
        if (anchorA.kind !== "axis" || anchorB.kind !== "axis") {
          return {
            ok: false,
            error: "Revolute mates need two axes: pick a cylindrical face, circular edge or straight edge.",
          };
        }
        const bMovable = bodyB.id !== fixed;
        if (bMovable) {
          const target = worldDirection(posA, anchorA.normal);
          rotatePlacement(
            posB,
            quatFromUnitVectors(worldDirection(posB, anchorB.normal), target),
          );
          const pivot = worldPoint(posA, anchorA.point);
          translatePlacement(posB, vecSub(pivot, worldPoint(posB, anchorB.point)));
          const axis = vecNormalize(worldDirection(posA, anchorA.normal));
          const measured = signedAngle(
            referenceDirection(anchorA.normal, posA),
            referenceDirection(anchorB.normal, posB),
            axis,
          );
          rotatePlacementAbout(posB, pivot, axis, mate.offset - measured);
        } else if (bodyA.id !== fixed) {
          const target = worldDirection(posB, anchorB.normal);
          rotatePlacement(
            posA,
            quatFromUnitVectors(worldDirection(posA, anchorA.normal), target),
          );
          const pivot = worldPoint(posB, anchorB.point);
          translatePlacement(posA, vecSub(pivot, worldPoint(posA, anchorA.point)));
          const axis = vecNormalize(worldDirection(posB, anchorB.normal));
          const measured = signedAngle(
            referenceDirection(anchorA.normal, posA),
            referenceDirection(anchorB.normal, posB),
            axis,
          );
          rotatePlacementAbout(posA, pivot, axis, measured - mate.offset);
        }
        continue;
      }

      if (mate.type === "concentric") {
        if (anchorA.kind !== "axis" || anchorB.kind !== "axis") {
          return {
            ok: false,
            error: "Concentric mates need two axes: pick a cylindrical face, circular edge or straight edge.",
          };
        }
        const bMovable = bodyB.id !== fixed;
        if (bMovable) {
          const current = worldDirection(posB, anchorB.normal);
          let target = worldDirection(posA, anchorA.normal);
          if (vecDot(current, target) < 0) target = vecScale(target, -1);
          rotatePlacement(posB, quatFromUnitVectors(current, target));
          const delta = vecSub(worldPoint(posA, anchorA.point), worldPoint(posB, anchorB.point));
          const axis = worldDirection(posA, anchorA.normal);
          translatePlacement(posB, vecSub(delta, vecScale(axis, vecDot(delta, axis))));
        } else if (bodyA.id !== fixed) {
          const current = worldDirection(posA, anchorA.normal);
          let target = worldDirection(posB, anchorB.normal);
          if (vecDot(current, target) < 0) target = vecScale(target, -1);
          rotatePlacement(posA, quatFromUnitVectors(current, target));
          const delta = vecSub(worldPoint(posA, anchorA.point), worldPoint(posB, anchorB.point));
          const axis = worldDirection(posB, anchorB.normal);
          translatePlacement(posA, vecScale(vecSub(delta, vecScale(axis, vecDot(delta, axis))), -1));
        }
        continue;
      }

      if (anchorA.kind !== "plane" || anchorB.kind !== "plane") {
        return { ok: false, error: "Coincident and distance mates require two planar faces." };
      }
      const bMovable = bodyB.id !== fixed;
      if (bMovable) {
        const current = worldDirection(posB, anchorB.normal);
        const target = vecScale(worldDirection(posA, anchorA.normal), -1);
        rotatePlacement(posB, quatFromUnitVectors(current, target));
        const normal = worldDirection(posA, anchorA.normal);
        const delta = vecDot(vecSub(worldPoint(posB, anchorB.point), worldPoint(posA, anchorA.point)), normal);
        translatePlacement(posB, vecScale(normal, mate.offset - delta));
      } else if (bodyA.id !== fixed) {
        const current = worldDirection(posA, anchorA.normal);
        const target = vecScale(worldDirection(posB, anchorB.normal), -1);
        rotatePlacement(posA, quatFromUnitVectors(current, target));
        const normal = worldDirection(posA, anchorA.normal);
        const pointA = worldPoint(posA, anchorA.point);
        const pointB = worldPoint(posB, anchorB.point);
        const targetA = vecSub(pointB, vecScale(normal, mate.offset));
        translatePlacement(posA, vecSub(targetA, pointA));
      }
    }
  }
  return { ok: true, placements };
}

export function verifyMates(
  bodies: AssemblyBody[],
  mates: AssemblyMate[],
  placements: Map<string, AssemblyPlacement>,
  options: MateSolveOptions = {},
): { ok: true } | { ok: false; error: string } {
  const byId = new Map(bodies.map((body) => [body.id, body]));
  for (const [mateIndex, mate] of mates.entries()) {
    const bodyA = byId.get(mate.a.body)!;
    const bodyB = byId.get(mate.b.body)!;
    const posA = placements.get(mate.a.body)!;
    const posB = placements.get(mate.b.body)!;
    const anchorA = anchorGeometry(bodyA, mate.a);
    const anchorB = anchorGeometry(bodyB, mate.b);
    if (!anchorA || !anchorB) return { ok: false, error: "A picked mate anchor is invalid." };

    if (mate.type === "frame") {
      const frameA = worldFrame(bodyA, mate.a, posA);
      const frameB = worldFrame(bodyB, mate.b, posB);
      if (!frameA || !frameB) return { ok: false, error: "A frame mate is missing its picked face frames." };
      const primary = vecDot(frameB.primary, vecScale(frameA.primary, -1));
      const secondary = vecDot(frameB.secondary, frameA.secondary);
      const origin = vecLength(vecSub(frameB.origin, vecAdd(frameA.origin, vecScale(frameA.primary, mate.offset))));
      if (primary < 0.999 || secondary < 0.999 || origin > 0.03) {
        return { ok: false, error: "A frame mate is over-constrained." };
      }
      continue;
    }

    if (mate.type === "slider") {
      const direction = worldDirection(posA, anchorA.normal);
      const delta = vecSub(worldPoint(posB, anchorB.point), worldPoint(posA, anchorA.point));
      const along = vecDot(delta, direction);
      const perpendicular = vecSub(delta, vecScale(direction, along));
      if (vecLength(perpendicular) > 0.03) return { ok: false, error: "A slider mate is not coaxial." };
      if (Math.abs(vecDot(direction, worldDirection(posB, anchorB.normal))) < 0.999) {
        return { ok: false, error: "A slider mate is not parallel." };
      }
      if (Math.abs(along - mate.offset) > 0.03) return { ok: false, error: "A slider mate is over-constrained." };
      const limitError = checkLimits(mate);
      if (limitError) return { ok: false, error: limitError };
      continue;
    }

    if (mate.type === "revolute") {
      const direction = worldDirection(posA, anchorA.normal);
      if (Math.abs(vecDot(direction, worldDirection(posB, anchorB.normal))) < 0.999) {
        return { ok: false, error: "A revolute mate is not parallel." };
      }
      const gap = vecLength(vecSub(worldPoint(posA, anchorA.point), worldPoint(posB, anchorB.point)));
      if (gap > 0.03) return { ok: false, error: "A revolute mate is not coaxial." };
      const measured = signedAngle(
        referenceDirection(anchorA.normal, posA),
        referenceDirection(anchorB.normal, posB),
        vecNormalize(direction),
      );
      if (options.freeMates?.has(mateIndex)) {
        if (mate.min !== undefined && measured < mate.min - 0.2) {
          return { ok: false, error: `Free revolute angle ${measured.toFixed(2)}° is below its minimum ${mate.min}°.` };
        }
        if (mate.max !== undefined && measured > mate.max + 0.2) {
          return { ok: false, error: `Free revolute angle ${measured.toFixed(2)}° is above its maximum ${mate.max}°.` };
        }
        continue;
      }
      if (Math.abs(measured - mate.offset) > 0.2) {
        return { ok: false, error: "A revolute mate is over-constrained." };
      }
      const limitError = checkLimits(mate);
      if (limitError) return { ok: false, error: limitError };
      continue;
    }

    if (mate.type === "concentric") {
      const direction = worldDirection(posA, anchorA.normal);
      const delta = vecSub(worldPoint(posA, anchorA.point), worldPoint(posB, anchorB.point));
      const perpendicular = vecSub(delta, vecScale(direction, vecDot(delta, direction)));
      if (vecLength(perpendicular) > 0.03) return { ok: false, error: "An axis mate is over-constrained." };
      if (Math.abs(vecDot(direction, worldDirection(posB, anchorB.normal))) < 0.999) {
        return { ok: false, error: "An axis mate is not parallel." };
      }
      continue;
    }

    const normal = worldDirection(posA, anchorA.normal);
    if (vecDot(normal, worldDirection(posB, anchorB.normal)) > -0.999) {
      return { ok: false, error: "A plane mate is not aligned." };
    }
    const delta = vecDot(vecSub(worldPoint(posB, anchorB.point), worldPoint(posA, anchorA.point)), normal);
    if (Math.abs(delta - mate.offset) > 0.03) {
      return { ok: false, error: "A distance/coincident mate is over-constrained." };
    }
  }

  return { ok: true };
}

export function solveMates(
  bodies: AssemblyBody[],
  mates: AssemblyMate[],
  options: MateSolveOptions = {},
): MateSolveResult {
  const projected = projectMates(bodies, mates);
  if (!projected.ok) return projected;
  const verified = verifyMates(bodies, mates, projected.placements, options);
  const sequentialResidual = mateResiduals(bodies, mates, projected.placements, options);
  const sequential: AssemblySolveInfo = {
    mode: "sequential",
    iterations: 0,
    maxResidual: sequentialResidual ? maxAbs(sequentialResidual) : 0,
  };
  if (!hasMateCycle(bodies, mates)) {
    if (!verified.ok) return verified;
    return { ok: true, placements: projected.placements, solver: sequential };
  }

  const seed =
    options.initial && options.initial.size === bodies.length
      ? options.initial
      : projected.placements;
  const refined = refineMates(bodies, mates, seed, options);
  if (refined.ok) {
    const finalVerified = verifyMates(bodies, mates, refined.placements, options);
    if (!finalVerified.ok) {
      return { ok: false, error: `Global loop solve did not satisfy the mates: ${finalVerified.error}` };
    }
    return { ok: true, placements: refined.placements, solver: refined.info };
  }
  if (verified.ok) {
    return { ok: true, placements: projected.placements, solver: sequential };
  }
  return {
    ok: false,
    error: `${verified.error} ${refined.error}`,
  };
}

export type MateSolveOptions = {
  freeMates?: Set<number>;
  initial?: Map<string, AssemblyPlacement>;
};

export type AssemblySolveInfo = {
  mode: "sequential" | "global";
  iterations: number;
  maxResidual: number;
};

type MateSolveResult =
  | { ok: true; placements: Map<string, AssemblyPlacement>; solver: AssemblySolveInfo }
  | { ok: false; error: string };

export function hasMateCycle(bodies: AssemblyBody[], mates: AssemblyMate[]): boolean {
  const parent = new Map(bodies.map((body) => [body.id, body.id]));
  const find = (id: string): string => {
    let current = id;
    while (parent.get(current) !== current) current = parent.get(current)!;
    while (parent.get(id) !== id) {
      const next = parent.get(id)!;
      parent.set(id, current);
      id = next;
    }
    return current;
  };
  for (const mate of mates) {
    const a = find(mate.a.body);
    const b = find(mate.b.body);
    if (a === b) return true;
    parent.set(a, b);
  }
  return false;
}

export function cyclicMateIndices(bodies: AssemblyBody[], mates: AssemblyMate[]): Set<number> {
  const result = new Set<number>();
  for (let skipped = 0; skipped < mates.length; skipped += 1) {
    const start = mates[skipped].a.body;
    const goal = mates[skipped].b.body;
    const queue = [start];
    const seen = new Set<string>([start]);
    let found = false;
    while (queue.length && !found) {
      const current = queue.shift()!;
      for (let index = 0; index < mates.length; index += 1) {
        if (index === skipped) continue;
        const mate = mates[index];
        const next =
          mate.a.body === current ? mate.b.body : mate.b.body === current ? mate.a.body : null;
        if (!next || seen.has(next)) continue;
        if (next === goal) {
          found = true;
          break;
        }
        seen.add(next);
        queue.push(next);
      }
    }
    if (found) result.add(skipped);
  }
  return result;
}

function rotationVectorToQuat(vector: Vec3): Quat {
  const angle = vecLength(vector);
  if (angle < 1e-12) return [...IDENTITY_QUAT] as Quat;
  const sine = Math.sin(angle / 2);
  return [
    (vector[0] / angle) * sine,
    (vector[1] / angle) * sine,
    (vector[2] / angle) * sine,
    Math.cos(angle / 2),
  ];
}

function quatToRotationVector(value: Quat): Vec3 {
  const q = value[3] < 0 ? ([-value[0], -value[1], -value[2], -value[3]] as Quat) : value;
  const w = Math.max(-1, Math.min(1, q[3]));
  const angle = 2 * Math.acos(w);
  const sine = Math.sqrt(Math.max(0, 1 - w * w));
  if (sine < 1e-9) return [0, 0, 0];
  return [(q[0] / sine) * angle, (q[1] / sine) * angle, (q[2] / sine) * angle];
}

function withDelta(
  base: Map<string, AssemblyPlacement>,
  movers: AssemblyBody[],
  delta: number[],
): Map<string, AssemblyPlacement> {
  const placements = new Map<string, AssemblyPlacement>();
  for (const [id, placement] of base) placements.set(id, { ...placement, rotation: [...placement.rotation] as Quat });
  movers.forEach((body, index) => {
    const offset = index * 6;
    const placement = placements.get(body.id)!;
    placement.x += delta[offset];
    placement.y += delta[offset + 1];
    placement.z += delta[offset + 2];
    const rotation = rotationVectorToQuat([delta[offset + 3], delta[offset + 4], delta[offset + 5]]);
    placement.rotation = quatNormalize(quatMultiply(placement.rotation, rotation));
  });
  return placements;
}

const GLOBAL_ANGULAR_SCALE = 50;

function mateResiduals(
  bodies: AssemblyBody[],
  mates: AssemblyMate[],
  placements: Map<string, AssemblyPlacement>,
  options: MateSolveOptions = {},
): number[] | null {
  const byId = new Map(bodies.map((body) => [body.id, body]));
  const values: number[] = [];
  for (const [mateIndex, mate] of mates.entries()) {
    const bodyA = byId.get(mate.a.body);
    const bodyB = byId.get(mate.b.body);
    const posA = placements.get(mate.a.body);
    const posB = placements.get(mate.b.body);
    if (!bodyA || !bodyB || !posA || !posB) return null;
    const anchorA = anchorGeometry(bodyA, mate.a);
    const anchorB = anchorGeometry(bodyB, mate.b);
    if (!anchorA || !anchorB) return null;

    if (mate.type === "frame") {
      const frameA = worldFrame(bodyA, mate.a, posA);
      const frameB = worldFrame(bodyB, mate.b, posB);
      if (!frameA || !frameB) return null;
      const targetPrimary = vecScale(frameA.primary, -1);
      const targetBasis = basisRows(frameA.secondary, targetPrimary);
      const currentBasis = basisRows(frameB.secondary, frameB.primary);
      const errorBasis = matrixMultiply(targetBasis, matrixTranspose(currentBasis));
      const rotation = quatToRotationVector(quatFromMatrixRows(errorBasis));
      values.push(
        rotation[0] * GLOBAL_ANGULAR_SCALE,
        rotation[1] * GLOBAL_ANGULAR_SCALE,
        rotation[2] * GLOBAL_ANGULAR_SCALE,
      );
      const targetOrigin = vecAdd(frameA.origin, vecScale(frameA.primary, mate.offset));
      const origin = vecSub(frameB.origin, targetOrigin);
      values.push(origin[0], origin[1], origin[2]);
      continue;
    }

    if (mate.type === "concentric" || mate.type === "slider" || mate.type === "revolute") {
      if (anchorA.kind !== "axis" || anchorB.kind !== "axis") return null;
      const axisA = vecNormalize(worldDirection(posA, anchorA.normal));
      const axisB = vecNormalize(worldDirection(posB, anchorB.normal));
      const cross = vecCross(axisA, axisB);
      values.push(
        cross[0] * GLOBAL_ANGULAR_SCALE,
        cross[1] * GLOBAL_ANGULAR_SCALE,
        cross[2] * GLOBAL_ANGULAR_SCALE,
      );
      const delta = vecSub(worldPoint(posB, anchorB.point), worldPoint(posA, anchorA.point));
      const along = vecDot(delta, axisA);
      const perpendicular = vecSub(delta, vecScale(axisA, along));
      values.push(perpendicular[0], perpendicular[1], perpendicular[2]);
      if (mate.type === "slider") {
        values.push(along - mate.offset);
      } else if (mate.type === "revolute") {
        if (!options.freeMates?.has(mateIndex)) {
          const measured = signedAngle(
            referenceDirection(anchorA.normal, posA),
            referenceDirection(anchorB.normal, posB),
            axisA,
          );
          values.push(((measured - mate.offset) * Math.PI * GLOBAL_ANGULAR_SCALE) / 180);
        }
      }
      continue;
    }

    if (anchorA.kind !== "plane" || anchorB.kind !== "plane") return null;
    const normalA = vecNormalize(worldDirection(posA, anchorA.normal));
    const normalB = vecNormalize(worldDirection(posB, anchorB.normal));
    const cross = vecCross(normalA, normalB);
    values.push(
      cross[0] * GLOBAL_ANGULAR_SCALE,
      cross[1] * GLOBAL_ANGULAR_SCALE,
      cross[2] * GLOBAL_ANGULAR_SCALE,
      ((vecDot(normalA, normalB) + 1) * GLOBAL_ANGULAR_SCALE) / 2,
    );
    const delta = vecSub(worldPoint(posB, anchorB.point), worldPoint(posA, anchorA.point));
    values.push(vecDot(delta, normalA) - mate.offset);
  }
  return values;
}

function maxAbs(values: number[]): number {
  let result = 0;
  for (const value of values) result = Math.max(result, Math.abs(value));
  return result;
}

function solveDense(matrix: number[][], rhs: number[]): number[] | null {
  const size = rhs.length;
  const rows = matrix.map((row, index) => [...row, rhs[index]]);
  for (let column = 0; column < size; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < size; row += 1) {
      if (Math.abs(rows[row][column]) > Math.abs(rows[pivot][column])) pivot = row;
    }
    if (Math.abs(rows[pivot][column]) < 1e-12) return null;
    [rows[column], rows[pivot]] = [rows[pivot], rows[column]];
    const divisor = rows[column][column];
    for (let index = column; index <= size; index += 1) rows[column][index] /= divisor;
    for (let row = 0; row < size; row += 1) {
      if (row === column) continue;
      const factor = rows[row][column];
      if (Math.abs(factor) < 1e-16) continue;
      for (let index = column; index <= size; index += 1) {
        rows[row][index] -= factor * rows[column][index];
      }
    }
  }
  return rows.map((row) => row[size]);
}

function refineMates(
  bodies: AssemblyBody[],
  mates: AssemblyMate[],
  initial: Map<string, AssemblyPlacement>,
  options: MateSolveOptions = {},
): { ok: true; placements: Map<string, AssemblyPlacement>; info: AssemblySolveInfo } | { ok: false; error: string } {
  const movers = bodies.slice(1);
  const size = movers.length * 6;
  if (size === 0) {
    const residual = mateResiduals(bodies, mates, initial, options);
    if (!residual) return { ok: false, error: "A mate anchor is invalid." };
    return { ok: true, placements: initial, info: { mode: "global", iterations: 0, maxResidual: maxAbs(residual) } };
  }

  const delta = new Array<number>(size).fill(0);
  let damping = 1e-3;
  let lastResidual = Number.POSITIVE_INFINITY;
  const epsilon = 1e-4;
  let iterations = 0;

  for (let iteration = 0; iteration < 100; iteration += 1) {
    const placements = withDelta(initial, movers, delta);
    const residual = mateResiduals(bodies, mates, placements, options);
    if (!residual) return { ok: false, error: "A mate anchor is invalid during global solve." };
    const residualNorm = maxAbs(residual);
    lastResidual = residualNorm;
    if (residualNorm < 1e-4) break;

    const jacobian: number[][] = [];
    for (let column = 0; column < size; column += 1) {
      const perturbed = [...delta];
      perturbed[column] += epsilon;
      const shifted = mateResiduals(bodies, mates, withDelta(initial, movers, perturbed), options);
      if (!shifted) return { ok: false, error: "A mate anchor is invalid during global Jacobian." };
      jacobian.push(residual.map((value, index) => (shifted[index] - value) / epsilon));
    }

    const jtj: number[][] = Array.from({ length: size }, () => new Array<number>(size).fill(0));
    const jtr = new Array<number>(size).fill(0);
    for (let row = 0; row < residual.length; row += 1) {
      for (let a = 0; a < size; a += 1) {
        jtr[a] += jacobian[a][row] * residual[row];
        for (let b = a; b < size; b += 1) {
          jtj[a][b] += jacobian[a][row] * jacobian[b][row];
        }
      }
    }
    for (let a = 0; a < size; a += 1) {
      for (let b = 0; b < a; b += 1) jtj[a][b] = jtj[b][a];
    }

    let accepted = false;
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const matrix = jtj.map((row, index) => {
        const next = [...row];
        next[index] += damping;
        return next;
      });
      const step = solveDense(matrix, jtr.map((value) => -value));
      if (!step) {
        damping *= 10;
        continue;
      }
      const trial = delta.map((value, index) => value + step[index]);
      const trialResidual = mateResiduals(bodies, mates, withDelta(initial, movers, trial), options);
      if (!trialResidual) return { ok: false, error: "A mate anchor is invalid during global step." };
      const trialNorm = maxAbs(trialResidual);
      if (trialNorm < residualNorm) {
        for (let index = 0; index < size; index += 1) delta[index] = trial[index];
        damping = Math.max(1e-9, damping * 0.3);
        accepted = true;
        break;
      }
      damping *= 10;
    }
    if (!accepted) break;
    iterations += 1;
  }

  const placements = withDelta(initial, movers, delta);
  const residual = mateResiduals(bodies, mates, placements, options);
  if (!residual) return { ok: false, error: "A mate anchor is invalid after global solve." };
  const residualNorm = maxAbs(residual);
  if (residualNorm > 0.02) {
    return {
      ok: false,
      error: `Global loop solve did not converge (max residual ${residualNorm.toFixed(4)} mm).`,
    };
  }
  return {
    ok: true,
    placements,
    info: { mode: "global", iterations, maxResidual: residualNorm },
  };
}
