import { Matrix4, Quaternion, Vector3, type Object3D } from "three";
import type { BrepBodyHull } from "./constrained-physics";

const GLB_TO_CAD = new Quaternion(Math.SQRT1_2, 0, 0, Math.SQRT1_2);

/**
 * Extract each named body's STEP-derived GLB triangles into body-local CAD
 * vertices. Rapier builds the convex collider from these vertices.
 */
export function extractBodyHulls(
  scene: Object3D,
  bodyIds: string[],
): Map<string, BrepBodyHull> {
  scene.updateMatrixWorld(true);
  const hulls = new Map<string, BrepBodyHull>();
  const vertex = new Vector3();
  for (const id of bodyIds) {
    const node = scene.getObjectByName(id);
    if (!node) continue;
    const inverse = new Matrix4().copy(node.matrixWorld).invert();
    const points: number[] = [];
    node.traverse((child) => {
      const mesh = child as Object3D & {
        isMesh?: boolean;
        geometry?: {
          getAttribute?: (name: string) => {
            count: number;
            getX?: (index: number) => number;
            getY?: (index: number) => number;
            getZ?: (index: number) => number;
            itemSize?: number;
          } | undefined;
        };
      };
      if (!mesh.isMesh || !mesh.geometry?.getAttribute) return;
      const position = mesh.geometry.getAttribute("position");
      if (!position || position.itemSize !== 3) return;
      for (let index = 0; index < position.count; index += 1) {
        if (position.getX && position.getY && position.getZ) {
          vertex.set(position.getX(index), position.getY(index), position.getZ(index));
        } else {
          return;
        }
        vertex.applyMatrix4(mesh.matrixWorld).applyMatrix4(inverse).applyQuaternion(GLB_TO_CAD);
        points.push(vertex.x, vertex.y, vertex.z);
      }
    });
    if (points.length >= 12) {
      hulls.set(id, { vertices: new Float32Array(points) });
    }
  }
  return hulls;
}
