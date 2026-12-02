import type {
  AssemblyBody,
  AssemblyMate,
  AssemblyPlacement,
} from "./mates";
import { quatToMatrixRows, vecCross, vecDot, vecLength, vecNormalize, vecSub, type Vec3 } from "./transform";

export type BrepProxyCollision = {
  a: string;
  b: string;
  status: "clear" | "touching" | "collision";
  clearance: number;
  penetration: number;
};

type Obb = {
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
