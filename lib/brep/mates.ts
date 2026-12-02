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

type FrameGeometry = {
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
    mates.push({ type: type as AssemblyMateType, a, b, offset, min, max });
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

function frameGeometry(body: AssemblyBody, anchor: MateAnchor): FrameGeometry | null {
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

function worldPoint(placement: AssemblyPlacement, point: Vec3): Vec3 {
  return vecAdd([placement.x, placement.y, placement.z], quatRotate(placement.rotation, point));
}

function worldDirection(placement: AssemblyPlacement, direction: Vec3): Vec3 {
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
function referenceDirection(localAxis: Vec3, placement: AssemblyPlacement): Vec3 {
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

function signedAngle(from: Vec3, to: Vec3, axis: Vec3): number {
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

function worldFrame(body: AssemblyBody, anchor: MateAnchor, placement: AssemblyPlacement): FrameGeometry | null {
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

function checkLimits(mate: AssemblyMate): string | null {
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

  for (const mate of mates) {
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
  return { ok: true, placements };
}
