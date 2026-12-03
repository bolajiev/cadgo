import { bodyObb, obbContact } from "./collision";
import {
  quatFromAxisAngle,
  quatMultiply,
  quatNormalize,
  vecAdd,
  vecCross,
  vecDot,
  vecLength,
  vecScale,
  vecSub,
  type Quat,
  type Vec3,
} from "./transform";
import type { AssemblyBody, AssemblyMate, AssemblyPlacement } from "./mates";
import type { BrepViewerMotion } from "./motion";

export type BrepPhysicsMode = "unmated" | "constrained";

export type BrepPhysicsConfig = {
  enabled: boolean;
  mode: BrepPhysicsMode;
  gravity: number;
  restitution: number;
  friction: number;
  damping: number;
  densityKgMm3: number;
  groundZ?: number;
  dynamicBodies: string[];
  fixedBodies?: string[];
  motorStiffness?: number;
  motorDamping?: number;
  jointFriction?: number;
  jointBacklash?: number;
  colliderVoxelMm?: number;
};

export const DEFAULT_PHYSICS: Omit<BrepPhysicsConfig, "enabled" | "dynamicBodies"> = {
  mode: "unmated",
  gravity: -9810,
  restitution: 0.25,
  friction: 0.45,
  damping: 0.08,
  densityKgMm3: 1.2e-6,
  motorStiffness: 5000,
  motorDamping: 100,
  jointFriction: 0.1,
  jointBacklash: 0,
  colliderVoxelMm: 2,
};

export type PhysicsBodyState = {
  body: AssemblyBody;
  placement: AssemblyPlacement;
  velocity: Vec3;
  angularVelocity: Vec3;
  mass: number;
  inverseInertia: Vec3;
};

export type BrepPhysicsWorld = {
  config: BrepPhysicsConfig;
  bodies: Map<string, PhysicsBodyState>;
  groundZ: number;
};

const MAX_STEP_SECONDS = 0.05;
const MAX_SUBSTEP_SECONDS = 0.008;
const POSITION_CORRECTION = 0.85;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function finite(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function bodyVolume(body: AssemblyBody): number {
  if (body.shape === "cylinder") return Math.PI * (body.width / 2) ** 2 * body.height;
  return body.width * body.depth * body.height;
}

function bodyInertia(body: AssemblyBody, mass: number): Vec3 {
  if (body.shape === "cylinder") {
    const radius = body.width / 2;
    return [
      (mass * (3 * radius * radius + body.height * body.height)) / 12,
      (mass * (3 * radius * radius + body.height * body.height)) / 12,
      (mass * radius * radius) / 2,
    ];
  }
  return [
    (mass * (body.depth * body.depth + body.height * body.height)) / 12,
    (mass * (body.width * body.width + body.height * body.height)) / 12,
    (mass * (body.width * body.width + body.depth * body.depth)) / 12,
  ];
}

function bodyCorners(body: AssemblyBody, placement: AssemblyPlacement): Vec3[] {
  const obb = bodyObb(body, placement);
  const corners: Vec3[] = [];
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        corners.push([
          obb.center[0] + obb.axes[0][0] * obb.half[0] * sx + obb.axes[1][0] * obb.half[1] * sy + obb.axes[2][0] * obb.half[2] * sz,
          obb.center[1] + obb.axes[0][1] * obb.half[0] * sx + obb.axes[1][1] * obb.half[1] * sy + obb.axes[2][1] * obb.half[2] * sz,
          obb.center[2] + obb.axes[0][2] * obb.half[0] * sx + obb.axes[1][2] * obb.half[1] * sy + obb.axes[2][2] * obb.half[2] * sz,
        ]);
      }
    }
  }
  return corners;
}

export function readPhysicsConfig(
  raw: unknown,
  bodies: AssemblyBody[],
  mates: AssemblyMate[],
): BrepPhysicsConfig | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const record = raw as Record<string, unknown>;
  if (record.enabled === false) return undefined;
  const mated = new Set<string>();
  for (const mate of mates) {
    mated.add(mate.a.body);
    mated.add(mate.b.body);
  }
  const available = new Set(bodies.map((body) => body.id));
  const requested = Array.isArray(record.dynamicBodies)
    ? record.dynamicBodies.filter((id): id is string => typeof id === "string" && available.has(id))
    : [];
  const dynamicBodies = (requested.length
    ? requested
    : bodies.map((body) => body.id).filter((id) => !mated.has(id))
  ).filter((id, index, all) => all.indexOf(id) === index);
  if (!dynamicBodies.length) return undefined;
  const groundZ = Number(record.groundZ);
  return {
    enabled: true,
    mode: record.mode === "constrained" ? "constrained" : "unmated",
    gravity: clamp(finite(record.gravity, DEFAULT_PHYSICS.gravity), -100_000, 100_000),
    restitution: clamp(finite(record.restitution, DEFAULT_PHYSICS.restitution), 0, 1),
    friction: clamp(finite(record.friction, DEFAULT_PHYSICS.friction), 0, 1),
    damping: clamp(finite(record.damping, DEFAULT_PHYSICS.damping), 0, 10),
    densityKgMm3: clamp(finite(record.densityKgMm3, DEFAULT_PHYSICS.densityKgMm3), 1e-9, 1e-3),
    ...(Number.isFinite(groundZ) ? { groundZ } : {}),
    dynamicBodies,
    motorStiffness: clamp(finite(record.motorStiffness, 5000), 0, 100_000),
    motorDamping: clamp(finite(record.motorDamping, 100), 0, 10_000),
    jointFriction: clamp(finite(record.jointFriction, 0.1), 0, 1),
    jointBacklash: clamp(finite(record.jointBacklash, 0), 0, 45),
    colliderVoxelMm: clamp(finite(record.colliderVoxelMm, 2), 0.25, 20),
    ...(Array.isArray(record.fixedBodies)
      ? {
          fixedBodies: record.fixedBodies.filter(
            (entry): entry is string => typeof entry === "string" && available.has(entry),
          ),
        }
      : {}),
  };
}

export function createPhysicsWorld(motion: BrepViewerMotion): BrepPhysicsWorld | null {
  const config = motion.physics;
  if (!config?.enabled || config.mode === "constrained") return null;
  const built = new Map(motion.built.map((entry) => [entry.id, entry.placement]));
  const dynamics = new Map<string, PhysicsBodyState>();
  let groundZ = config.groundZ;
  for (const body of motion.bodies) {
    const placement = built.get(body.id);
    if (!placement) continue;
    if (groundZ === undefined) {
      const lowest = Math.min(...bodyCorners(body, placement).map((corner) => corner[2]));
      groundZ = groundZ === undefined ? lowest : Math.min(groundZ, lowest);
    }
    if (!config.dynamicBodies.includes(body.id)) continue;
    const mass = Math.max(1e-6, bodyVolume(body) * config.densityKgMm3);
    const inertia = bodyInertia(body, mass);
    dynamics.set(body.id, {
      body,
      placement: { ...placement, rotation: [...placement.rotation] as Quat },
      velocity: [0, 0, 0],
      angularVelocity: [0, 0, 0],
      mass,
      inverseInertia: [
        inertia[0] > 1e-12 ? 1 / inertia[0] : 0,
        inertia[1] > 1e-12 ? 1 / inertia[1] : 0,
        inertia[2] > 1e-12 ? 1 / inertia[2] : 0,
      ],
    });
  }
  if (!dynamics.size) return null;
  return {
    config,
    bodies: dynamics,
    groundZ: groundZ ?? 0,
  };
}

function integrateRotation(rotation: Quat, angularVelocity: Vec3, dt: number): Quat {
  const speed = vecLength(angularVelocity);
  if (speed < 1e-9) return rotation;
  const axis = vecScale(angularVelocity, 1 / speed);
  const delta = quatFromAxisAngle(axis, (speed * dt * 180) / Math.PI);
  return quatNormalize(quatMultiply(delta, rotation));
}

function applyAngular(state: PhysicsBodyState, torque: Vec3): void {
  state.angularVelocity = vecAdd(state.angularVelocity, [
    state.inverseInertia[0] * torque[0],
    state.inverseInertia[1] * torque[1],
    state.inverseInertia[2] * torque[2],
  ]);
}

function contactPoint(a: AssemblyPlacement, b: AssemblyPlacement | null): Vec3 {
  return b
    ? [(a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2]
    : [a.x, a.y, a.z];
}

function resolveContact(
  a: PhysicsBodyState,
  b: PhysicsBodyState | null,
  normal: Vec3,
  penetration: number,
  point: Vec3,
  config: BrepPhysicsConfig,
): void {
  const inverseMassA = 1 / a.mass;
  const inverseMassB = b ? 1 / b.mass : 0;
  const rA = vecSub(point, [a.placement.x, a.placement.y, a.placement.z]);
  const rB = b ? vecSub(point, [b.placement.x, b.placement.y, b.placement.z]) : [0, 0, 0] as Vec3;
  const velocityA = vecAdd(a.velocity, vecCross(a.angularVelocity, rA));
  const velocityB = b ? vecAdd(b.velocity, vecCross(b.angularVelocity, rB)) : ([0, 0, 0] as Vec3);
  const relative = vecSub(velocityB, velocityA);
  const normalVelocity = vecDot(relative, normal);

  if (normalVelocity < 0) {
    const rAxN = vecCross(rA, normal);
    const rBxN = vecCross(rB, normal);
    const angularA = vecDot(
      rAxN,
      [a.inverseInertia[0] * rAxN[0], a.inverseInertia[1] * rAxN[1], a.inverseInertia[2] * rAxN[2]],
    );
    const angularB = b
      ? vecDot(
          rBxN,
          [b.inverseInertia[0] * rBxN[0], b.inverseInertia[1] * rBxN[1], b.inverseInertia[2] * rBxN[2]],
        )
      : 0;
    const denominator = inverseMassA + inverseMassB + angularA + angularB;
    if (denominator > 1e-12) {
      const impulseMagnitude = (-(1 + config.restitution) * normalVelocity) / denominator;
      const impulse = vecScale(normal, impulseMagnitude);
      a.velocity = vecSub(a.velocity, vecScale(impulse, inverseMassA));
      applyAngular(a, vecScale(vecCross(rA, impulse), -1));
      if (b) {
        b.velocity = vecAdd(b.velocity, vecScale(impulse, inverseMassB));
        applyAngular(b, vecCross(rB, impulse));
      }

      const tangent = vecSub(relative, vecScale(normal, normalVelocity));
      const tangentLength = vecLength(tangent);
      if (tangentLength > 1e-7) {
        const direction = vecScale(tangent, 1 / tangentLength);
        const rAxT = vecCross(rA, direction);
        const rBxT = vecCross(rB, direction);
        const angularTA = vecDot(
          rAxT,
          [a.inverseInertia[0] * rAxT[0], a.inverseInertia[1] * rAxT[1], a.inverseInertia[2] * rAxT[2]],
        );
        const angularTB = b
          ? vecDot(
              rBxT,
              [b.inverseInertia[0] * rBxT[0], b.inverseInertia[1] * rBxT[1], b.inverseInertia[2] * rBxT[2]],
            )
          : 0;
        const tangentDenominator = inverseMassA + inverseMassB + angularTA + angularTB;
        const tangentImpulse = clamp(
          -vecDot(relative, direction) / Math.max(1e-12, tangentDenominator),
          -config.friction * impulseMagnitude,
          config.friction * impulseMagnitude,
        );
        const friction = vecScale(direction, tangentImpulse);
        a.velocity = vecSub(a.velocity, vecScale(friction, inverseMassA));
        applyAngular(a, vecScale(vecCross(rA, friction), -1));
        if (b) {
          b.velocity = vecAdd(b.velocity, vecScale(friction, inverseMassB));
          applyAngular(b, vecCross(rB, friction));
        }
      }
    }
  }

  const inverseTotal = inverseMassA + inverseMassB;
  if (inverseTotal > 1e-12) {
    const correction = (Math.max(0, penetration) * POSITION_CORRECTION) / inverseTotal;
    a.placement.x -= normal[0] * correction * inverseMassA;
    a.placement.y -= normal[1] * correction * inverseMassA;
    a.placement.z -= normal[2] * correction * inverseMassA;
    if (b) {
      b.placement.x += normal[0] * correction * inverseMassB;
      b.placement.y += normal[1] * correction * inverseMassB;
      b.placement.z += normal[2] * correction * inverseMassB;
    }
  }
}

function resolveGround(world: BrepPhysicsWorld, body: PhysicsBodyState): void {
  const corners = bodyCorners(body.body, body.placement);
  let lowest = corners[0];
  for (const corner of corners) if (corner[2] < lowest[2]) lowest = corner;
  const penetration = world.groundZ - lowest[2];
  if (penetration <= 0) return;
  resolveContact(body, null, [0, 0, -1], penetration, lowest, world.config);
}

function resolveBodyPair(
  world: BrepPhysicsWorld,
  a: PhysicsBodyState,
  b: PhysicsBodyState | null,
  bPlacement: AssemblyPlacement | null,
  bBody: AssemblyBody | null,
): void {
  if (!bBody || !bPlacement) return;
  const contact = obbContact(bodyObb(a.body, a.placement), bodyObb(bBody, bPlacement));
  if (!contact) return;
  resolveContact(
    a,
    b,
    contact.normal,
    contact.penetration,
    contactPoint(a.placement, bPlacement),
    world.config,
  );
}

export function stepPhysics(
  world: BrepPhysicsWorld,
  motion: BrepViewerMotion,
  kinematicPlacements: Map<string, AssemblyPlacement>,
  deltaSeconds: number,
): void {
  const total = clamp(deltaSeconds, 0, MAX_STEP_SECONDS);
  if (total <= 0 || !world.bodies.size) return;
  const steps = Math.max(1, Math.ceil(total / MAX_SUBSTEP_SECONDS));
  const dt = total / steps;
  const dynamic = new Set(world.bodies.keys());
  const obstacles = motion.bodies
    .filter((body) => !dynamic.has(body.id))
    .map((body) => ({ body, placement: kinematicPlacements.get(body.id) }))
    .filter((entry): entry is { body: AssemblyBody; placement: AssemblyPlacement } => Boolean(entry.placement));

  for (let step = 0; step < steps; step += 1) {
    for (const body of world.bodies.values()) {
      body.velocity = [
        body.velocity[0] * Math.exp(-world.config.damping * dt),
        body.velocity[1] * Math.exp(-world.config.damping * dt),
        body.velocity[2] + world.config.gravity * dt,
      ];
      body.angularVelocity = vecScale(
        body.angularVelocity,
        Math.exp(-world.config.damping * dt),
      );
      body.placement.x += body.velocity[0] * dt;
      body.placement.y += body.velocity[1] * dt;
      body.placement.z += body.velocity[2] * dt;
      body.placement.rotation = integrateRotation(body.placement.rotation, body.angularVelocity, dt);
    }

    for (let iteration = 0; iteration < 2; iteration += 1) {
      for (const body of world.bodies.values()) {
        resolveGround(world, body);
        for (const obstacle of obstacles) resolveBodyPair(world, body, null, obstacle.placement, obstacle.body);
      }
      const bodies = [...world.bodies.values()];
      for (let left = 0; left < bodies.length; left += 1) {
        for (let right = left + 1; right < bodies.length; right += 1) {
          resolveBodyPair(world, bodies[left], bodies[right], bodies[right].placement, bodies[right].body);
        }
      }
    }
  }
}

export function physicsPlacements(world: BrepPhysicsWorld): Map<string, AssemblyPlacement> {
  return new Map([...world.bodies.entries()].map(([id, body]) => [id, body.placement]));
}
