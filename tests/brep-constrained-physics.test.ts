import { describe, expect, it } from "vitest";
import { createConstrainedWorld, constrainedPlacements, stepConstrainedWorld, type BrepBodyHull } from "../lib/brep/constrained-physics";
import type { AssemblyBody, AssemblyMate, AssemblyPlacement } from "../lib/brep/mates";
import { quatRotate } from "../lib/brep/transform";
import type { BrepViewerMotion } from "../lib/brep/motion";

function body(id: string, width: number, depth: number, height: number): AssemblyBody {
  return { id, shape: "box", width, depth, height, bore: 0, x: 0, y: 0, z: 0, group: "" };
}

function placement(x: number, y: number, z: number): AssemblyPlacement {
  return { x, y, z, rotation: [0, 0, 0, 1] };
}

function hull(bodyValue: AssemblyBody): BrepBodyHull {
  const x = bodyValue.width / 2;
  const y = bodyValue.depth / 2;
  const z = bodyValue.height / 2;
  const points: number[] = [];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) points.push(x * sx, y * sy, z * sz);
  return { vertices: new Float32Array(points) };
}

function scene(
  bodies: AssemblyBody[],
  mates: AssemblyMate[],
  built: Array<{ id: string; placement: AssemblyPlacement }>,
  fixedBodies: string[],
): BrepViewerMotion {
  return {
    bodies,
    mates,
    drivers: [],
    keyframes: [],
    duration: 4,
    loop: false,
    collisionPolicy: "ignore",
    physics: {
      enabled: true,
      mode: "constrained",
      gravity: -9810,
      restitution: 0.1,
      friction: 0.6,
      damping: 0.02,
      densityKgMm3: 1.2e-6,
      dynamicBodies: bodies.map((entry) => entry.id),
      fixedBodies,
    },
    built,
    label: "constrained physics test",
  };
}

describe("constrained multibody physics", () => {
  it("keeps a revolute joint constrained while gravity swings the link", async () => {
    const base = body("base", 20, 20, 8);
    const link = body("link", 40, 8, 6);
    const mate: AssemblyMate = {
      type: "revolute",
      a: { body: "base", edge: { id: "hinge", kind: "line", point: [0, 0, 0], direction: [0, 1, 0] } },
      b: { body: "link", edge: { id: "root", kind: "line", point: [-20, 0, 0], direction: [0, 1, 0] } },
      offset: 0,
      min: -180,
      max: 180,
    };
    const motion = scene(
      [base, link],
      [mate],
      [
        { id: "base", placement: placement(0, 0, 0) },
        { id: "link", placement: placement(20, 0, 0) },
      ],
      ["base"],
    );
    const world = await createConstrainedWorld(
      motion,
      new Map([
        ["base", hull(base)],
        ["link", hull(link)],
      ]),
    );
    expect(world).not.toBeNull();
    for (let index = 0; index < 120; index += 1) stepConstrainedWorld(world!, 1 / 120);
    const placements = constrainedPlacements(world!);
    const linkPlacement = placements.get("link")!;
    const anchor = quatRotate(linkPlacement.rotation, [-20, 0, 0]);
    anchor[0] += linkPlacement.x;
    anchor[1] += linkPlacement.y;
    anchor[2] += linkPlacement.z;
    expect(Math.hypot(anchor[0], anchor[1], anchor[2])).toBeLessThan(1);
    expect(
      Math.hypot(linkPlacement.x - 20, linkPlacement.y, linkPlacement.z),
    ).toBeGreaterThan(1);
  });

  it("resolves STEP-derived convex hull contact without sinking", async () => {
    const base = body("base", 30, 30, 4);
    const ball = body("ball", 8, 8, 8);
    const motion = scene(
      [base, ball],
      [],
      [
        { id: "base", placement: placement(0, 0, 0) },
        { id: "ball", placement: placement(0, 0, 30) },
      ],
      ["base"],
    );
    const world = await createConstrainedWorld(
      motion,
      new Map([
        ["base", hull(base)],
        ["ball", hull(ball)],
      ]),
    );
    expect(world).not.toBeNull();
    for (let index = 0; index < 240; index += 1) stepConstrainedWorld(world!, 1 / 120);
    const ballPlacement = constrainedPlacements(world!).get("ball")!;
    expect(ballPlacement.z).toBeGreaterThan(4);
    expect(ballPlacement.z).toBeLessThan(12);
  });

  it("uses CCD to stop a fast body before a thin obstacle", async () => {
    const ball = body("ball", 4, 4, 4);
    const wall = body("wall", 1, 20, 20);
    const motion = scene(
      [ball, wall],
      [],
      [
        { id: "ball", placement: placement(-10, 0, 0) },
        { id: "wall", placement: placement(0, 0, 0) },
      ],
      ["wall"],
    );
    const world = await createConstrainedWorld(
      motion,
      new Map([
        ["ball", hull(ball)],
        ["wall", hull(wall)],
      ]),
    );
    expect(world).not.toBeNull();
    const rigid = world!.bodies.get("ball")!;
    rigid.setLinvel({ x: 50, y: 0, z: 0 }, true);
    for (let index = 0; index < 120; index += 1) stepConstrainedWorld(world!, 1 / 120);
    const ballPlacement = constrainedPlacements(world!).get("ball")!;
    expect(ballPlacement.x).toBeLessThan(-1);
  });
});
