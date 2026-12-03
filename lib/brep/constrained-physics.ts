import * as RAPIER from "@dimforge/rapier3d-compat";
import { anchorGeometry } from "./mates";
import type { AssemblyPlacement } from "./mates";
import type { BrepPhysicsConfig } from "./physics";
import { motionJointValuesAt, type BrepViewerMotion } from "./motion";
import { decomposeBodyMesh, type BrepBoxCollider } from "./convex-decomposition";
import { quatRotate } from "./transform";

export type BrepBodyMesh = {
  vertices: Float32Array;
  indices: Uint32Array;
};

type MotorState = {
  mateIndex: number;
  type: "revolute" | "slider";
  joint: RAPIER.ImpulseJoint & {
    configureMotorPosition?: (target: number, stiffness: number, damping: number) => void;
  };
  commanded?: number;
};

export type BrepConstrainedWorld = {
  world: RAPIER.World;
  bodies: Map<string, RAPIER.RigidBody>;
  fixed: Set<string>;
  config: BrepPhysicsConfig;
  jointTypes: string[];
  motors: MotorState[];
  accumulator: number;
  elapsed: number;
};

const MM = 0.001;
const TRIMESH_FLAGS =
  RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES | RAPIER.TriMeshFlags.MERGE_DUPLICATE_VERTICES;
let rapierReady: Promise<void> | null = null;

async function initRapier(): Promise<void> {
  if (!rapierReady) rapierReady = RAPIER.init();
  await rapierReady;
}

function meters(value: number): number {
  return value * MM;
}

function boxHull(body: { width: number; depth: number; height: number }): Float32Array {
  const x = body.width / 2;
  const y = body.depth / 2;
  const z = body.height / 2;
  const points: number[] = [];
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) points.push(x * sx, y * sy, z * sz);
    }
  }
  return new Float32Array(points);
}

type CollisionPair = [string, string];

function uniqueCollisionPairs(
  motion: BrepViewerMotion,
  ids: Set<string>,
): CollisionPair[] {
  const pairs: CollisionPair[] = [];
  const seen = new Set<string>();
  for (const mate of motion.mates) {
    const a = mate.a.body;
    const b = mate.b.body;
    if (a === b || !ids.has(a) || !ids.has(b)) continue;
    const key = a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
    if (seen.has(key)) continue;
    seen.add(key);
    pairs.push([a, b]);
  }
  return pairs;
}

function bodyCollisionGroups(
  ids: string[],
  pairs: CollisionPair[],
): Map<string, number> | null {
  if (ids.length > 16) return null;
  const bit = new Map(ids.map((id, index) => [id, 1 << index]));
  const neighbours = new Map<string, Set<string>>();
  for (const [a, b] of pairs) {
    if (!neighbours.has(a)) neighbours.set(a, new Set());
    if (!neighbours.has(b)) neighbours.set(b, new Set());
    neighbours.get(a)!.add(b);
    neighbours.get(b)!.add(a);
  }
  const groups = new Map<string, number>();
  for (const id of ids) {
    let filter = 0xffff;
    for (const neighbour of neighbours.get(id) ?? []) {
      filter &= ~(bit.get(neighbour) ?? 0);
    }
    groups.set(id, (((bit.get(id) ?? 0) << 16) | filter) >>> 0);
  }
  return groups;
}

function pairCollisionGroups(
  ids: string[],
  pairs: CollisionPair[],
): Map<string, number> | null {
  if (pairs.length > 16) return null;
  const membership = new Map(ids.map((id) => [id, 0]));
  const filter = new Map(ids.map((id) => [id, 0xffff]));
  pairs.forEach(([a, b], index) => {
    const bit = 1 << index;
    membership.set(a, membership.get(a)! | bit);
    membership.set(b, membership.get(b)! | bit);
    filter.set(a, filter.get(a)! & ~bit);
    filter.set(b, filter.get(b)! & ~bit);
  });
  const groups = new Map<string, number>();
  for (const id of ids) {
    const bits = membership.get(id) || 0xffff;
    const allowed = filter.get(id) ?? 0xffff;
    if (allowed === 0) return null;
    groups.set(id, (((bits << 16) | allowed) >>> 0));
  }
  return groups;
}

function collisionGroups(
  motion: BrepViewerMotion,
): Map<string, number> | null {
  const ids = [...new Set(motion.bodies.map((body) => body.id))];
  const pairs = uniqueCollisionPairs(motion, new Set(ids));
  if (ids.length <= 16) return bodyCollisionGroups(ids, pairs);
  return pairCollisionGroups(ids, pairs);
}

function boxWorldAabb(
  box: BrepBoxCollider,
  placement: AssemblyPlacement,
): [number, number, number, number, number, number] {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const point = quatRotate(placement.rotation, [
          box.center[0] + box.halfExtents[0] * sx,
          box.center[1] + box.halfExtents[1] * sy,
          box.center[2] + box.halfExtents[2] * sz,
        ]);
        const x = point[0] + placement.x;
        const y = point[1] + placement.y;
        const z = point[2] + placement.z;
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
        minZ = Math.min(minZ, z);
        maxZ = Math.max(maxZ, z);
      }
    }
  }
  return [minX, minY, minZ, maxX, maxY, maxZ];
}

function aabbOverlap(
  a: [number, number, number, number, number, number],
  b: [number, number, number, number, number, number],
  clearance: number,
): boolean {
  return (
    a[0] <= b[3] + clearance &&
    a[3] >= b[0] - clearance &&
    a[1] <= b[4] + clearance &&
    a[4] >= b[1] - clearance &&
    a[2] <= b[5] + clearance &&
    a[5] >= b[2] - clearance
  );
}

function mateIdsByBody(motion: BrepViewerMotion): Map<string, Set<string>> {
  const mates = new Map<string, Set<string>>();
  for (const mate of motion.mates) {
    if (!mates.has(mate.a.body)) mates.set(mate.a.body, new Set());
    if (!mates.has(mate.b.body)) mates.set(mate.b.body, new Set());
    mates.get(mate.a.body)!.add(mate.b.body);
    mates.get(mate.b.body)!.add(mate.a.body);
  }
  return mates;
}

function solidMassProperties(
  body: { shape: string; width: number; depth: number; height: number },
  densityKgMm3: number,
): { mass: number; inertia: [number, number, number] } {
  const width = meters(body.width);
  const depth = meters(body.depth);
  const height = meters(body.height);
  const volume =
    body.shape === "cylinder"
      ? Math.PI * (width / 2) ** 2 * height
      : width * depth * height;
  const mass = Math.max(1e-9, volume * densityKgMm3 * 1e9);
  if (body.shape === "cylinder") {
    const radius = width / 2;
    const side = (mass * (3 * radius * radius + height * height)) / 12;
    return { mass, inertia: [side, side, (mass * radius * radius) / 2] };
  }
  return {
    mass,
    inertia: [
      (mass * (depth * depth + height * height)) / 12,
      (mass * (width * width + height * height)) / 12,
      (mass * (width * width + depth * depth)) / 12,
    ],
  };
}

export async function createConstrainedWorld(
  motion: BrepViewerMotion,
  meshes: Map<string, BrepBodyMesh>,
): Promise<BrepConstrainedWorld | null> {
  const config = motion.physics;
  if (!config?.enabled || config.mode !== "constrained") return null;
  await initRapier();
  const world = new RAPIER.World({ x: 0, y: 0, z: config.gravity * MM });
  world.timestep = 1 / 120;
  world.integrationParameters.numSolverIterations = 12;
  world.integrationParameters.numInternalPgsIterations = 2;
  world.integrationParameters.contact_natural_frequency = 30;
  const built = new Map(motion.built.map((entry) => [entry.id, entry.placement]));
  const placements = new Map<string, AssemblyPlacement>(built);
  for (const body of motion.bodies) {
    if (!placements.has(body.id)) {
      placements.set(body.id, {
        x: body.x,
        y: body.y,
        z: body.z,
        rotation: [0, 0, 0, 1],
      });
    }
  }
  const groups = collisionGroups(motion);
  const fixed = new Set(
    config.fixedBodies?.length ? config.fixedBodies : [motion.bodies[0]?.id].filter(Boolean),
  );
  const bodies = new Map<string, RAPIER.RigidBody>();
  const bodiesById = new Map(motion.bodies.map((body) => [body.id, body]));
  const jointed = new Set(
    motion.mates.flatMap((mate) => [mate.a.body, mate.b.body]),
  );
  const matesById = mateIdsByBody(motion);
  const voxelMm = config.colliderVoxelMm ?? 2;
  const decompositionSource = new Map<string, BrepBoxCollider[]>();
  for (const body of motion.bodies) {
    if (!jointed.has(body.id)) continue;
    if (groups && fixed.has(body.id)) continue;
    const mesh = meshes.get(body.id);
    if (!mesh) continue;
    const boxes = decomposeBodyMesh(mesh, voxelMm);
    if (boxes.length) decompositionSource.set(body.id, boxes);
  }
  const decomposition = new Map<string, BrepBoxCollider[]>();
  if (groups) {
    for (const body of motion.bodies) {
      if (fixed.has(body.id)) continue;
      const boxes = decompositionSource.get(body.id);
      if (boxes) decomposition.set(body.id, boxes);
    }
  } else {
    const worldAabbs = new Map<string, Array<[number, number, number, number, number, number]>>();
    for (const [id, boxes] of decompositionSource) {
      const placement = placements.get(id)!;
      worldAabbs.set(
        id,
        boxes.map((box) => boxWorldAabb(box, placement)),
      );
    }
    for (const body of motion.bodies) {
      if (fixed.has(body.id)) continue;
      const boxes = decompositionSource.get(body.id);
      if (!boxes) continue;
      const placement = placements.get(body.id)!;
      const mateAabbs = [...(matesById.get(body.id) ?? [])].flatMap(
        (mate) => worldAabbs.get(mate) ?? [],
      );
      const kept = boxes.filter((box) => {
        const aabb = boxWorldAabb(box, placement);
        return !mateAabbs.some((mate) => aabbOverlap(aabb, mate, voxelMm / 2));
      });
      decomposition.set(body.id, kept.length ? kept : boxes);
    }
  }
  const jointTypes: string[] = [];
  const motors: MotorState[] = [];

  for (const body of motion.bodies) {
    const placement = placements.get(body.id)!;
    const isFixed = fixed.has(body.id);
    const description = isFixed ? RAPIER.RigidBodyDesc.fixed() : RAPIER.RigidBodyDesc.dynamic();
    description
      .setTranslation(meters(placement.x), meters(placement.y), meters(placement.z))
      .setRotation({
        x: placement.rotation[0],
        y: placement.rotation[1],
        z: placement.rotation[2],
        w: placement.rotation[3],
      })
      .setLinearDamping(config.damping)
      .setAngularDamping(config.damping);
    if (!isFixed) description.setSoftCcdPrediction(0.01);
    const rigid = world.createRigidBody(description);
    const group = groups?.get(body.id);
    const boxes = decomposition.get(body.id);
    if (boxes && boxes.length) {
      for (const box of boxes) {
        const collider = RAPIER.ColliderDesc.cuboid(
          meters(box.halfExtents[0]),
          meters(box.halfExtents[1]),
          meters(box.halfExtents[2]),
        )
          .setTranslation(
            meters(box.center[0]),
            meters(box.center[1]),
            meters(box.center[2]),
          )
          .setFriction(config.friction)
          .setRestitution(config.restitution)
          .setDensity(0);
        if (group !== undefined) collider.setCollisionGroups(group);
        world.createCollider(collider, rigid);
      }
      if (!isFixed) {
        const solid = solidMassProperties(body, config.densityKgMm3);
        rigid.setAdditionalMassProperties(
          solid.mass,
          { x: 0, y: 0, z: 0 },
          { x: solid.inertia[0], y: solid.inertia[1], z: solid.inertia[2] },
          { x: 0, y: 0, z: 0, w: 1 },
          true,
        );
      }
    } else {
      const mesh = meshes.get(body.id);
      let collider: RAPIER.ColliderDesc | null = null;
      if (mesh && mesh.vertices.length >= 12 && mesh.indices.length >= 3) {
        const vertices = new Float32Array(mesh.vertices.length);
        for (let index = 0; index < mesh.vertices.length; index += 1) {
          vertices[index] = mesh.vertices[index] * MM;
        }
        collider = RAPIER.ColliderDesc.trimesh(
          vertices,
          new Uint32Array(mesh.indices),
          TRIMESH_FLAGS,
        );
      }
      if (!collider) {
        collider = RAPIER.ColliderDesc.cuboid(
          meters(body.width / 2),
          meters(body.depth / 2),
          meters(body.height / 2),
        );
      }
      collider.setFriction(config.friction).setRestitution(config.restitution);
      if (group !== undefined) collider.setCollisionGroups(group);
      if (!isFixed) {
        const solid = solidMassProperties(body, config.densityKgMm3);
        collider.setMassProperties(
          solid.mass,
          { x: 0, y: 0, z: 0 },
          { x: solid.inertia[0], y: solid.inertia[1], z: solid.inertia[2] },
          { x: 0, y: 0, z: 0, w: 1 },
        );
      }
      world.createCollider(collider, rigid);
    }
    if (!isFixed && (groups || !jointed.has(body.id) || (boxes?.length ?? 0) > 0)) {
      rigid.enableCcd(true);
    }
    bodies.set(body.id, rigid);
  }

  for (const mate of motion.mates) {
    const bodyA = bodiesById.get(mate.a.body);
    const bodyB = bodiesById.get(mate.b.body);
    const rigidA = bodies.get(mate.a.body);
    const rigidB = bodies.get(mate.b.body);
    if (!bodyA || !bodyB || !rigidA || !rigidB) continue;
    const anchorA = anchorGeometry(bodyA, mate.a);
    const anchorB = anchorGeometry(bodyB, mate.b);
    if (!anchorA || !anchorB) continue;
    const pointA = {
      x: meters(anchorA.point[0]),
      y: meters(anchorA.point[1]),
      z: meters(anchorA.point[2]),
    };
    const pointB = {
      x: meters(anchorB.point[0]),
      y: meters(anchorB.point[1]),
      z: meters(anchorB.point[2]),
    };
    const axis = {
      x: anchorA.normal[0],
      y: anchorA.normal[1],
      z: anchorA.normal[2],
    };
    const identity = { x: 0, y: 0, z: 0, w: 1 };
    let data: RAPIER.JointData | null = null;
    let limits: { min: number; max: number } | null = null;
    if (mate.type === "revolute") {
      data = RAPIER.JointData.revolute(pointA, pointB, axis);
      if (mate.min !== undefined && mate.max !== undefined) {
        limits = {
          min: (mate.min * Math.PI) / 180,
          max: (mate.max * Math.PI) / 180,
        };
      }
    } else if (mate.type === "slider") {
      data = RAPIER.JointData.prismatic(pointA, pointB, axis);
      if (mate.min !== undefined && mate.max !== undefined) {
        limits = { min: meters(mate.min), max: meters(mate.max) };
      }
    } else if (mate.type === "coincident" || mate.type === "frame") {
      data = RAPIER.JointData.fixed(pointA, identity, pointB, identity);
    } else if (mate.type === "distance") {
      data = RAPIER.JointData.spring(
        Math.max(0.001, Math.abs(meters(mate.offset))),
        1_000_000,
        1_000,
        pointA,
        pointB,
      );
    } else if (mate.type === "concentric") {
      data = RAPIER.JointData.generic(
        pointA,
        pointB,
        axis,
        RAPIER.JointAxesMask.LinX |
          RAPIER.JointAxesMask.LinY |
          RAPIER.JointAxesMask.AngX |
          RAPIER.JointAxesMask.AngY,
      );
    }
    if (!data) continue;
    const joint = world.createImpulseJoint(data, rigidA, rigidB, true);
    joint.setContactsEnabled(false);
    if (limits) {
      const limited = joint as RAPIER.ImpulseJoint & {
        setLimits?: (min: number, max: number) => void;
      };
      limited.setLimits?.(limits.min, limits.max);
    }
    jointTypes.push(mate.type);
    if (mate.type === "revolute" || mate.type === "slider") {
      motors.push({ mateIndex: motion.mates.indexOf(mate), type: mate.type, joint });
    }
  }

  return {
    world,
    bodies,
    fixed,
    config,
    jointTypes,
    motors,
    accumulator: 0,
    elapsed: 0,
  };
}

export function stepConstrainedWorld(
  state: BrepConstrainedWorld,
  deltaSeconds: number,
  motion?: BrepViewerMotion,
): void {
  const clamped = Math.max(0, Math.min(0.05, deltaSeconds));
  state.accumulator += clamped;
  const step = state.world.timestep;
  let count = 0;
  while (state.accumulator >= step && count < 6) {
    if (motion && state.motors.length) {
      const values = motionJointValuesAt(motion, state.elapsed);
      const stiffness = state.config.motorStiffness ?? 5000;
      const damping = (state.config.motorDamping ?? 100) + (state.config.jointFriction ?? 0) * 100;
      for (const motor of state.motors) {
        const native = values.get(motor.mateIndex);
        if (!Number.isFinite(native)) continue;
        const desired = motor.type === "revolute" ? (native! * Math.PI) / 180 : native! * MM;
        const backlash =
          motor.type === "revolute"
            ? ((state.config.jointBacklash ?? 0) * Math.PI) / 180
            : (state.config.jointBacklash ?? 0) * MM;
        if (motor.commanded === undefined) {
          motor.commanded = desired;
        } else if (Math.abs(desired - motor.commanded) > backlash) {
          motor.commanded +=
            Math.sign(desired - motor.commanded) * (Math.abs(desired - motor.commanded) - backlash);
        }
        motor.joint.configureMotorPosition?.(motor.commanded, stiffness, damping);
      }
    }
    state.world.step();
    state.accumulator -= step;
    state.elapsed += step;
    count += 1;
  }
}

export function constrainedPlacements(
  state: BrepConstrainedWorld,
): Map<string, AssemblyPlacement> {
  const placements = new Map<string, AssemblyPlacement>();
  for (const [id, body] of state.bodies) {
    const translation = body.translation();
    const rotation = body.rotation();
    placements.set(id, {
      x: translation.x / MM,
      y: translation.y / MM,
      z: translation.z / MM,
      rotation: [rotation.x, rotation.y, rotation.z, rotation.w],
    });
  }
  return placements;
}

export function disposeConstrainedWorld(state: BrepConstrainedWorld | null): void {
  if (!state) return;
  state.world.free();
}
