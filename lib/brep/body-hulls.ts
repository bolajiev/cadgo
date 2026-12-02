import { Matrix4, Quaternion, Vector3, type Object3D } from "three";
import type { BrepBodyMesh } from "./constrained-physics";

const GLB_TO_CAD = new Quaternion(Math.SQRT1_2, 0, 0, Math.SQRT1_2);

type GeometryAttribute = {
  count: number;
  itemSize?: number;
  getX?: (index: number) => number;
  getY?: (index: number) => number;
  getZ?: (index: number) => number;
};

type MeshLike = Object3D & {
  isMesh?: boolean;
  geometry?: {
    getAttribute?: (name: string) => GeometryAttribute | undefined;
    getIndex?: () => GeometryAttribute | null;
  };
};

/**
 * Extract each named body's STEP-derived GLB triangles into body-local CAD
 * vertices and indices. Rapier uses the triangle mesh as a non-convex collider.
 */
export function extractBodyMeshes(
  scene: Object3D,
  bodyIds: string[],
): Map<string, BrepBodyMesh> {
  scene.updateMatrixWorld(true);
  const meshes = new Map<string, BrepBodyMesh>();
  const vertex = new Vector3();
  for (const id of bodyIds) {
    const node = scene.getObjectByName(id);
    if (!node) continue;
    const inverse = new Matrix4().copy(node.matrixWorld).invert();
    const points: number[] = [];
    const indices: number[] = [];
    node.traverse((child) => {
      const mesh = child as MeshLike;
      if (!mesh.isMesh || !mesh.geometry?.getAttribute) return;
      const position = mesh.geometry.getAttribute("position");
      if (!position || position.itemSize !== 3 || !position.getX || !position.getY || !position.getZ) {
        return;
      }
      const offset = points.length / 3;
      for (let index = 0; index < position.count; index += 1) {
        vertex.set(position.getX(index), position.getY(index), position.getZ(index));
        vertex.applyMatrix4(mesh.matrixWorld).applyMatrix4(inverse).applyQuaternion(GLB_TO_CAD);
        points.push(vertex.x, vertex.y, vertex.z);
      }
      const indexAttribute = mesh.geometry.getIndex?.();
      if (indexAttribute && indexAttribute.getX) {
        for (let index = 0; index < indexAttribute.count; index += 1) {
          indices.push(offset + indexAttribute.getX(index));
        }
      } else {
        for (let index = 0; index < position.count; index += 1) indices.push(offset + index);
      }
    });
    if (points.length >= 12 && indices.length >= 3) {
      meshes.set(id, {
        vertices: new Float32Array(points),
        indices: new Uint32Array(indices),
      });
    }
  }
  return meshes;
}
