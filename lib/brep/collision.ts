import type {
  AssemblyBody,
  AssemblyMate,
  AssemblyPlacement,
} from "./mates";
import { quatToMatrixRows, vecCross, vecDot, vecLength, vecNormalize, vecSub, type Quat, type Vec3 } from "./transform";

export type BrepProxyCollision = {
  a: string;
  b: string;
  status: "clear" | "touching" | "collision";
  clearance: number;
  penetration: number;
};

export type Obb = {
  center: Vec3;
  axes: [Vec3, Vec3, Vec3];
  half: Vec3;
};

function halfExtents(body: AssemblyBody): Vec3 {
  if (body.shape === "cylinder") return [body.width / 2, body.width / 2, body.height / 2];
  return [body.width / 2, body.depth / 2, body.height / 2];
}

export function bodyObb(body: AssemblyBody, placement: AssemblyPlacement): Obb {
  const rows = quatToMatrixRows(placement.rotation);
  const axes: [Vec3, Vec3, Vec3] = [
    [rows[0][0], rows[1][0], rows[2][0]],
    [rows[0][1], rows[1][1], rows[2][1]],
    [rows[0][2], rows[1][2], rows[2][2]],
  ];
  return {
    center: [placement.x, placement.y, placement.z],
    axes,
    half: halfExtents(body),
  };
}

function radius(obb: Obb, axis: Vec3): number {
  return (
    obb.half[0] * Math.abs(vecDot(obb.axes[0], axis)) +
    obb.half[1] * Math.abs(vecDot(obb.axes[1], axis)) +
    obb.half[2] * Math.abs(vecDot(obb.axes[2], axis))
  );
}

export type BrepObbContact = {
  normal: Vec3;
  penetration: number;
};

export function obbContact(a: Obb, b: Obb, tolerance = 0.01): BrepObbContact | null {
  const delta = vecSub(b.center, a.center);
  const axes: Vec3[] = [...a.axes, ...b.axes];
  for (const left of a.axes) {
    for (const right of b.axes) {
      const cross = vecCross(left, right);
      if (vecLength(cross) > 1e-7) axes.push(vecNormalize(cross));
    }
  }
  let minimumOverlap = Number.POSITIVE_INFINITY;
  let minimumAxis: Vec3 | null = null;
  for (const raw of axes) {
    const axis = vecNormalize(raw);
    const distance = Math.abs(vecDot(delta, axis));
    const overlap = radius(a, axis) + radius(b, axis) - distance;
    if (overlap < -tolerance) return null;
    if (overlap < minimumOverlap) {
      minimumOverlap = overlap;
      minimumAxis = axis;
    }
  }
  if (!minimumAxis) return null;
  const sign = vecDot(delta, minimumAxis) >= 0 ? 1 : -1;
  return {
    normal: [minimumAxis[0] * sign, minimumAxis[1] * sign, minimumAxis[2] * sign],
    penetration: Math.max(0, minimumOverlap),
  };
}

export function obbPair(
  a: Obb,
  b: Obb,
  tolerance = 0.01,
): { status: "clear" | "touching" | "collision"; clearance: number; penetration: number } {
  const delta = vecSub(b.center, a.center);
  const axes: Vec3[] = [...a.axes, ...b.axes];
  for (const left of a.axes) {
    for (const right of b.axes) {
      const cross = vecCross(left, right);
      if (vecLength(cross) > 1e-7) axes.push(vecNormalize(cross));
    }
  }
  let minimumOverlap = Number.POSITIVE_INFINITY;
  let maximumSeparation = 0;
  for (const raw of axes) {
    const axis = vecNormalize(raw);
    const distance = Math.abs(vecDot(delta, axis));
    const overlap = radius(a, axis) + radius(b, axis) - distance;
    if (overlap < -tolerance) return { status: "clear", clearance: -overlap, penetration: 0 };
    minimumOverlap = Math.min(minimumOverlap, overlap);
    maximumSeparation = Math.max(maximumSeparation, -overlap);
  }
  if (minimumOverlap <= tolerance) {
    return { status: "touching", clearance: 0, penetration: Math.max(0, minimumOverlap) };
  }
  return { status: "collision", clearance: 0, penetration: minimumOverlap };
}

function pairKey(a: string, b: string): string {
  return a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
}

export function proxyCollisions(
  bodies: AssemblyBody[],
  placements: Map<string, AssemblyPlacement>,
  mates: AssemblyMate[],
): BrepProxyCollision[] {
  const ignored = new Set(mates.map((mate) => pairKey(mate.a.body, mate.b.body)));
  const result: BrepProxyCollision[] = [];
  for (let left = 0; left < bodies.length; left += 1) {
    for (let right = left + 1; right < bodies.length; right += 1) {
      const bodyA = bodies[left];
      const bodyB = bodies[right];
      if (ignored.has(pairKey(bodyA.id, bodyB.id))) continue;
      const placementA = placements.get(bodyA.id);
      const placementB = placements.get(bodyB.id);
      if (!placementA || !placementB) continue;
      const pair = obbPair(bodyObb(bodyA, placementA), bodyObb(bodyB, placementB));
      result.push({ a: bodyA.id, b: bodyB.id, ...pair });
    }
  }
  return result;
}

type Aabb = {
  min: Vec3;
  max: Vec3;
};

function obbCorners(obb: Obb): Vec3[] {
  const corners: Vec3[] = [];
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const hx = obb.half[0] * sx;
        const hy = obb.half[1] * sy;
        const hz = obb.half[2] * sz;
        corners.push([
          obb.center[0] + obb.axes[0][0] * hx + obb.axes[1][0] * hy + obb.axes[2][0] * hz,
          obb.center[1] + obb.axes[0][1] * hx + obb.axes[1][1] * hy + obb.axes[2][1] * hz,
          obb.center[2] + obb.axes[0][2] * hx + obb.axes[1][2] * hy + obb.axes[2][2] * hz,
        ]);
      }
    }
  }
  return corners;
}

function midpointPlacement(a: AssemblyPlacement, b: AssemblyPlacement): AssemblyPlacement {
  let dot = a.rotation[0] * b.rotation[0] + a.rotation[1] * b.rotation[1] + a.rotation[2] * b.rotation[2] + a.rotation[3] * b.rotation[3];
  const sign = dot < 0 ? -1 : 1;
  const rotation: Quat = [
    a.rotation[0] + (b.rotation[0] * sign - a.rotation[0]) * 0.5,
    a.rotation[1] + (b.rotation[1] * sign - a.rotation[1]) * 0.5,
    a.rotation[2] + (b.rotation[2] * sign - a.rotation[2]) * 0.5,
    a.rotation[3] + (b.rotation[3] * sign - a.rotation[3]) * 0.5,
  ];
  const length = Math.hypot(rotation[0], rotation[1], rotation[2], rotation[3]) || 1;
  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
    z: (a.z + b.z) / 2,
    rotation: [rotation[0] / length, rotation[1] / length, rotation[2] / length, rotation[3] / length],
  };
}

function sweepAabb(body: AssemblyBody, placements: AssemblyPlacement[]): Aabb {
  const min: Vec3 = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  const max: Vec3 = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
  for (const placement of placements) {
    for (const corner of obbCorners(bodyObb(body, placement))) {
      for (let axis = 0; axis < 3; axis += 1) {
        min[axis] = Math.min(min[axis], corner[axis]);
        max[axis] = Math.max(max[axis], corner[axis]);
      }
    }
  }
  return { min, max };
}

function aabbPair(
  a: Aabb,
  b: Aabb,
  tolerance = 0.01,
): { status: "clear" | "touching" | "collision"; clearance: number; penetration: number } {
  let minimumOverlap = Number.POSITIVE_INFINITY;
  for (let axis = 0; axis < 3; axis += 1) {
    const overlap = Math.min(a.max[axis], b.max[axis]) - Math.max(a.min[axis], b.min[axis]);
    if (overlap < -tolerance) {
      return { status: "clear", clearance: -overlap, penetration: 0 };
    }
    minimumOverlap = Math.min(minimumOverlap, overlap);
  }
  if (minimumOverlap <= tolerance) {
    return { status: "touching", clearance: 0, penetration: Math.max(0, minimumOverlap) };
  }
  return { status: "collision", clearance: 0, penetration: minimumOverlap };
}

/**
 * Conservative swept proxy: for each consecutive pair of sampled poses, the
 * union of the body's world AABBs is intersected with the other body's union.
 * This catches a body crossing a thin obstacle between two clear samples.
 */
export function sweptProxyCollisions(
  bodies: AssemblyBody[],
  samples: Map<string, AssemblyPlacement>[],
  mates: AssemblyMate[],
  tolerance = 0.01,
): BrepProxyCollision[] {
  if (samples.length < 2) return [];
  const ignored = new Set(mates.map((mate) => pairKey(mate.a.body, mate.b.body)));
  const hit = new Set<string>();
  const result: BrepProxyCollision[] = [];
  for (let left = 0; left < bodies.length; left += 1) {
    for (let right = left + 1; right < bodies.length; right += 1) {
      const bodyA = bodies[left];
      const bodyB = bodies[right];
      const key = pairKey(bodyA.id, bodyB.id);
      if (ignored.has(key) || hit.has(key)) continue;
      let worst: { status: "clear" | "touching" | "collision"; clearance: number; penetration: number } | null = null;
      for (let index = 1; index < samples.length; index += 1) {
        const a0 = samples[index - 1].get(bodyA.id);
        const a1 = samples[index].get(bodyA.id);
        const b0 = samples[index - 1].get(bodyB.id);
        const b1 = samples[index].get(bodyB.id);
        if (!a0 || !a1 || !b0 || !b1) continue;
        const pair = aabbPair(
          sweepAabb(bodyA, [a0, midpointPlacement(a0, a1), a1]),
          sweepAabb(bodyB, [b0, midpointPlacement(b0, b1), b1]),
          tolerance,
        );
        if (pair.status === "collision" && (!worst || pair.penetration > worst.penetration)) {
          worst = pair;
        }
      }
      if (worst) {
        hit.add(key);
        result.push({ a: bodyA.id, b: bodyB.id, ...worst });
      }
    }
  }
  return result;
}
