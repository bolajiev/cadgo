import * as RAPIER from "@dimforge/rapier3d-compat";
import { anchorGeometry } from "./mates";
import type { AssemblyPlacement } from "./mates";
import type { BrepPhysicsConfig } from "./physics";
import type { BrepViewerMotion } from "./motion";

export type BrepBodyHull = {
  vertices: Float32Array;
};

export type BrepConstrainedWorld = {
  world: RAPIER.World;
  bodies: Map<string, RAPIER.RigidBody>;
  fixed: Set<string>;
  config: BrepPhysicsConfig;
  accumulator: number;
  elapsed: number;
};

const MM = 0.001;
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

export function bodyHullVertices(hulls: Map<string, BrepBodyHull>, id: string): Float32Array | null {
  return hulls.get(id)?.vertices ?? null;
}

export async function createConstrainedWorld(
  motion: BrepViewerMotion,
  hulls: Map<string, BrepBodyHull>,
): Promise<BrepConstrainedWorld | null> {
  const config = motion.physics;
  if (!config?.enabled || config.mode !== "constrained") return null;
  await initRapier();
  const world = new RAPIER.World({ x: 0, y: 0, z: config.gravity * MM });
  world.timestep = 1 / 120;
  const built = new Map(motion.built.map((entry) => [entry.id, entry.placement]));
  const fixed = new Set(
    config.fixedBodies?.length ? config.fixedBodies : [motion.bodies[0]?.id].filter(Boolean),
  );
  const bodies = new Map<string, RAPIER.RigidBody>();
  const bodiesById = new Map(motion.bodies.map((body) => [body.id, body]));

  for (const body of motion.bodies) {
    const placement = built.get(body.id) ?? {
      x: body.x,
      y: body.y,
      z: body.z,
      rotation: [0, 0, 0, 1] as [number, number, number, number],
    };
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
    if (!isFixed) description.setCcdEnabled(true);
    const rigid = world.createRigidBody(description);
    const vertices = hulls.get(body.id)?.vertices ?? boxHull(body);
    const scaled = new Float32Array(vertices.length);
    for (let index = 0; index < vertices.length; index += 1) scaled[index] = vertices[index] * MM;
    let collider = RAPIER.ColliderDesc.convexHull(scaled);
    if (!collider) {
      collider = RAPIER.ColliderDesc.cuboid(
        meters(body.width / 2),
        meters(body.depth / 2),
        meters(body.height / 2),
      );
    }
    collider
      .setDensity(config.densityKgMm3 * 1e9)
      .setFriction(config.friction)
      .setRestitution(config.restitution);
    world.createCollider(collider, rigid);
    bodies.set(body.id, rigid);
  }

  for (const mate of motion.mates) {
    if (mate.type !== "slider" && mate.type !== "revolute") continue;
    const bodyA = bodiesById.get(mate.a.body);
    const bodyB = bodiesById.get(mate.b.body);
    const rigidA = bodies.get(mate.a.body);
    const rigidB = bodies.get(mate.b.body);
    if (!bodyA || !bodyB || !rigidA || !rigidB) continue;
    const anchorA = anchorGeometry(bodyA, mate.a);
    const anchorB = anchorGeometry(bodyB, mate.b);
    if (!anchorA || !anchorB || anchorA.kind !== "axis" || anchorB.kind !== "axis") continue;
    const axis = anchorA.normal;
    const data =
      mate.type === "revolute"
        ? RAPIER.JointData.revolute(
            { x: meters(anchorA.point[0]), y: meters(anchorA.point[1]), z: meters(anchorA.point[2]) },
            { x: meters(anchorB.point[0]), y: meters(anchorB.point[1]), z: meters(anchorB.point[2]) },
            { x: axis[0], y: axis[1], z: axis[2] },
          )
        : RAPIER.JointData.prismatic(
            { x: meters(anchorA.point[0]), y: meters(anchorA.point[1]), z: meters(anchorA.point[2]) },
            { x: meters(anchorB.point[0]), y: meters(anchorB.point[1]), z: meters(anchorB.point[2]) },
            { x: axis[0], y: axis[1], z: axis[2] },
          );
    const joint = world.createImpulseJoint(data, rigidA, rigidB, true);
    joint.setContactsEnabled(false);
  }

  return {
    world,
    bodies,
    fixed,
    config,
    accumulator: 0,
    elapsed: 0,
  };
}

export function stepConstrainedWorld(state: BrepConstrainedWorld, deltaSeconds: number): void {
  const clamped = Math.max(0, Math.min(0.05, deltaSeconds));
  state.accumulator += clamped;
  const step = state.world.timestep;
  let count = 0;
  while (state.accumulator >= step && count < 6) {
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
