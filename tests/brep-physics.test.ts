import { describe, expect, it } from "vitest";
import { createPhysicsWorld, stepPhysics } from "../lib/brep/physics";
import type { AssemblyBody, AssemblyPlacement } from "../lib/brep/mates";
import type { BrepViewerMotion } from "../lib/brep/motion";

function body(id: string, width: number, depth: number, height: number): AssemblyBody {
  return {
    id,
    shape: "box",
    width,
    depth,
    height,
    bore: 0,
    x: 0,
    y: 0,
    z: 0,
    group: "",
  };
}

function placement(x: number, y: number, z: number): AssemblyPlacement {
  return { x, y, z, rotation: [0, 0, 0, 1] };
}

function motion(
  bodies: AssemblyBody[],
  built: Array<{ id: string; placement: AssemblyPlacement }>,
  config: Partial<BrepViewerMotion["physics"]> = {},
): BrepViewerMotion {
  return {
    bodies,
    mates: [],
    drivers: [],
    keyframes: [],
    duration: 1,
    loop: false,
    collisionPolicy: "ignore",
    physics: {
      enabled: true,
      mode: "unmated",
      gravity: -9810,
      restitution: 0.3,
      friction: 0.5,
      damping: 0.02,
      densityKgMm3: 1.2e-6,
      groundZ: 0,
      dynamicBodies: ["ball"],
      ...config,
    },
    built,
    label: "physics test",
  };
}

describe("rigid-body physics step", () => {
  it("derives mass and inertia and integrates gravity", () => {
    const ball = body("ball", 10, 10, 10);
    const world = createPhysicsWorld(
      motion([ball], [{ id: "ball", placement: placement(0, 0, 100) }]),
    );
    expect(world).not.toBeNull();
    const state = world!.bodies.get("ball");
    expect(state?.mass).toBeGreaterThan(0);
    expect(state?.inverseInertia.every((value) => value > 0)).toBe(true);
    stepPhysics(world!, motion([ball], [{ id: "ball", placement: placement(0, 0, 100) }]), new Map(), 0.1);
    expect(state!.placement.z).toBeLessThan(100);
    expect(state!.velocity[2]).toBeLessThan(0);
  });

  it("bounces on the ground without falling through it", () => {
    const ball = body("ball", 10, 10, 10);
    const scene = motion([ball], [{ id: "ball", placement: placement(0, 0, 30) }]);
    const world = createPhysicsWorld(scene)!;
    let lowest = Infinity;
    for (let index = 0; index < 240; index += 1) {
      stepPhysics(world, scene, new Map(), 1 / 120);
      const state = world.bodies.get("ball")!;
      lowest = Math.min(lowest, state.placement.z - 5);
    }
    const state = world.bodies.get("ball")!;
    expect(lowest).toBeGreaterThan(-0.2);
    expect(state.placement.z).toBeGreaterThan(4.9);
    expect(Math.abs(state.velocity[2])).toBeLessThan(200);
  });

  it("applies a contact impulse against a kinematic wall", () => {
    const ball = body("ball", 4, 4, 4);
    const wall = body("wall", 4, 20, 20);
    const wallPlacement = placement(20, 0, 0);
    const scene = motion(
      [ball, wall],
      [
        { id: "ball", placement: placement(0, 0, 0) },
        { id: "wall", placement: wallPlacement },
      ],
      { gravity: 0, groundZ: -1000, restitution: 0.2, damping: 0, dynamicBodies: ["ball"] },
    );
    const world = createPhysicsWorld(scene)!;
    const state = world.bodies.get("ball")!;
    state.velocity = [80, 0, 0];
    for (let index = 0; index < 120; index += 1) {
      stepPhysics(world, scene, new Map([["wall", wallPlacement]]), 1 / 120);
    }
    expect(state.placement.x).toBeLessThan(18);
    expect(state.velocity[0]).toBeLessThan(0);
  });

  it("gives a heavier body a smaller velocity change", () => {
    const light = body("light", 4, 4, 4);
    const heavy = body("heavy", 20, 20, 20);
    const scene = motion(
      [light, heavy],
      [
        { id: "light", placement: placement(-10, 0, 0) },
        { id: "heavy", placement: placement(10, 0, 0) },
      ],
      { gravity: 0, groundZ: -1000, restitution: 0, damping: 0, dynamicBodies: ["light", "heavy"] },
    );
    const world = createPhysicsWorld(scene)!;
    const lightState = world.bodies.get("light")!;
    const heavyState = world.bodies.get("heavy")!;
    expect(heavyState.mass).toBeGreaterThan(lightState.mass * 10);
    lightState.velocity = [50, 0, 0];
    const initialHeavy = heavyState.velocity[0];
    for (let index = 0; index < 60; index += 1) {
      stepPhysics(world, scene, new Map(), 1 / 120);
    }
    expect(lightState.velocity[0]).toBeLessThan(50);
    expect(heavyState.velocity[0]).toBeGreaterThan(initialHeavy);
    expect(heavyState.velocity[0]).toBeLessThan(lightState.velocity[0] + 50);
  });
});
