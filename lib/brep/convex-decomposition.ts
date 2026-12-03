import type { BrepBodyMesh } from "./constrained-physics";

export type BrepBoxCollider = {
  center: [number, number, number];
  halfExtents: [number, number, number];
};

const MIN_VOXEL_MM = 0.25;
const RAY: [number, number, number] = [1, 0.00013, 0.00027];
const cache = new WeakMap<BrepBodyMesh, Map<number, BrepBoxCollider[]>>();

function pointInside(mesh: BrepBodyMesh, px: number, py: number, pz: number): boolean {
  const vertices = mesh.vertices;
  const indices = mesh.indices;
  let hits = 0;
  for (let triangle = 0; triangle < indices.length; triangle += 3) {
    const a = indices[triangle] * 3;
    const b = indices[triangle + 1] * 3;
    const c = indices[triangle + 2] * 3;
    const ax = vertices[a];
    const ay = vertices[a + 1];
    const az = vertices[a + 2];
    const e1x = vertices[b] - ax;
    const e1y = vertices[b + 1] - ay;
    const e1z = vertices[b + 2] - az;
    const e2x = vertices[c] - ax;
    const e2y = vertices[c + 1] - ay;
    const e2z = vertices[c + 2] - az;
    const hx = RAY[1] * e2z - RAY[2] * e2y;
    const hy = RAY[2] * e2x - RAY[0] * e2z;
    const hz = RAY[0] * e2y - RAY[1] * e2x;
    const determinant = e1x * hx + e1y * hy + e1z * hz;
    if (Math.abs(determinant) < 1e-12) continue;
    const inverse = 1 / determinant;
    const sx = px - ax;
    const sy = py - ay;
    const sz = pz - az;
    const u = (sx * hx + sy * hy + sz * hz) * inverse;
    if (u < 0 || u > 1) continue;
    const qx = sy * e1z - sz * e1y;
    const qy = sz * e1x - sx * e1z;
    const qz = sx * e1y - sy * e1x;
    const v = (RAY[0] * qx + RAY[1] * qy + RAY[2] * qz) * inverse;
    if (v < 0 || u + v > 1) continue;
    const distance = (e2x * qx + e2y * qy + e2z * qz) * inverse;
    if (distance > 1e-9) hits += 1;
  }
  return (hits & 1) === 1;
}

/**
 * Voxel convex decomposition: sample the solid at a configurable resolution,
 * merge occupied cells into axis-aligned boxes, and return body-local convex
 * pieces. The original triangle mesh remains the visual and STEP artifact.
 */
export function decomposeBodyMesh(
  mesh: BrepBodyMesh,
  voxelMm: number,
): BrepBoxCollider[] {
  const voxel = Math.max(MIN_VOXEL_MM, voxelMm);
  const cached = cache.get(mesh)?.get(voxel);
  if (cached) return cached;
  if (mesh.vertices.length < 12 || mesh.indices.length < 3) return [];

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let index = 0; index < mesh.vertices.length; index += 3) {
    minX = Math.min(minX, mesh.vertices[index]);
    maxX = Math.max(maxX, mesh.vertices[index]);
    minY = Math.min(minY, mesh.vertices[index + 1]);
    maxY = Math.max(maxY, mesh.vertices[index + 1]);
    minZ = Math.min(minZ, mesh.vertices[index + 2]);
    maxZ = Math.max(maxZ, mesh.vertices[index + 2]);
  }
  if (![minX, minY, minZ, maxX, maxY, maxZ].every(Number.isFinite)) return [];

  const nx = Math.max(1, Math.ceil((maxX - minX) / voxel));
  const ny = Math.max(1, Math.ceil((maxY - minY) / voxel));
  const nz = Math.max(1, Math.ceil((maxZ - minZ) / voxel));
  const cells = nx * ny * nz;
  const occupied = new Uint8Array(cells);
  const cell = (x: number, y: number, z: number): number => x + nx * (y + ny * z);
  for (let z = 0; z < nz; z += 1) {
    for (let y = 0; y < ny; y += 1) {
      for (let x = 0; x < nx; x += 1) {
        if (
          pointInside(
            mesh,
            minX + (x + 0.5) * voxel,
            minY + (y + 0.5) * voxel,
            minZ + (z + 0.5) * voxel,
          )
        ) {
          occupied[cell(x, y, z)] = 1;
        }
      }
    }
  }

  const used = new Uint8Array(cells);
  const boxes: BrepBoxCollider[] = [];
  for (let z = 0; z < nz; z += 1) {
    for (let y = 0; y < ny; y += 1) {
      for (let x = 0; x < nx; x += 1) {
        if (!occupied[cell(x, y, z)] || used[cell(x, y, z)]) continue;
        let x2 = x;
        while (x2 + 1 < nx && occupied[cell(x2 + 1, y, z)] && !used[cell(x2 + 1, y, z)]) {
          x2 += 1;
        }
        let y2 = y;
        growY: while (y2 + 1 < ny) {
          for (let xx = x; xx <= x2; xx += 1) {
            if (!occupied[cell(xx, y2 + 1, z)] || used[cell(xx, y2 + 1, z)]) break growY;
          }
          y2 += 1;
        }
        let z2 = z;
        growZ: while (z2 + 1 < nz) {
          for (let yy = y; yy <= y2; yy += 1) {
            for (let xx = x; xx <= x2; xx += 1) {
              if (!occupied[cell(xx, yy, z2 + 1)] || used[cell(xx, yy, z2 + 1)]) break growZ;
            }
          }
          z2 += 1;
        }
        for (let zz = z; zz <= z2; zz += 1) {
          for (let yy = y; yy <= y2; yy += 1) {
            for (let xx = x; xx <= x2; xx += 1) used[cell(xx, yy, zz)] = 1;
          }
        }
        boxes.push({
          center: [
            minX + ((x + x2 + 1) * voxel) / 2,
            minY + ((y + y2 + 1) * voxel) / 2,
            minZ + ((z + z2 + 1) * voxel) / 2,
          ],
          halfExtents: [
            ((x2 - x + 1) * voxel) / 2,
            ((y2 - y + 1) * voxel) / 2,
            ((z2 - z + 1) * voxel) / 2,
          ],
        });
      }
    }
  }

  if (!cache.has(mesh)) cache.set(mesh, new Map());
  cache.get(mesh)!.set(voxel, boxes);
  return boxes;
}
