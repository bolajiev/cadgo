import { describe, expect, it } from "vitest";
import { createConstrainedWorld, constrainedPlacements, stepConstrainedWorld, type BrepBodyMesh } from "../lib/brep/constrained-physics";
import type { AssemblyBody, AssemblyMate, AssemblyPlacement } from "../lib/brep/mates";
import { quatRotate } from "../lib/brep/transform";
import type { BrepViewerMotion } from "../lib/brep/motion";

function body(id: string, width: number, depth: number, height: number): AssemblyBody {
  return { id, shape: "box", width, depth, height, bore: 0, x: 0, y: 0, z: 0, group: "" };
}

function placement(x: number, y: number, z: number): AssemblyPlacement {
  return { x, y, z, rotation: [0, 0, 0, 1] };
}

function mesh(bodyValue: AssemblyBody): BrepBodyMesh {
  const x = bodyValue.width / 2;
  const y = bodyValue.depth / 2;
  const z = bodyValue.height / 2;
  const points: number[] = [];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) points.push(x * sx, y * sy, z * sz);
  return {
    vertices: new Float32Array(points),
    indices: new Uint32Array([
      0, 1, 3, 0, 3, 2,
      4, 6, 7, 4, 7, 5,
      0, 4, 5, 0, 5, 1,
      2, 3, 7, 2, 7, 6,
      0, 2, 6, 0, 6, 4,
      1, 5, 7, 1, 7, 3,
    ]),
  };
}

function boxTriangles(
  width: number,
  depth: number,
  height: number,
  x = 0,
  y = 0,
  z = 0,
): { vertices: number[]; indices: number[] } {
  const hx = width / 2;
  const hy = depth / 2;
  const hz = height / 2;
  const vertices: number[] = [];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    vertices.push(x + hx * sx, y + hy * sy, z + hz * sz);
  }
  return {
    vertices,
    indices: [
      0, 1, 3, 0, 3, 2,
      4, 6, 7, 4, 7, 5,
      0, 4, 5, 0, 5, 1,
      2, 3, 7, 2, 7, 6,
      0, 2, 6, 0, 6, 4,
      1, 5, 7, 1, 7, 3,
    ],
  };
}

function combinedMesh(
  boxes: Array<{ width: number; depth: number; height: number; x: number; y: number; z: number }>,
): BrepBodyMesh {
  const vertices: number[] = [];
  const indices: number[] = [];
  for (const entry of boxes) {
    const box = boxTriangles(entry.width, entry.depth, entry.height, entry.x, entry.y, entry.z);
    const offset = vertices.length / 3;
    vertices.push(...box.vertices);
    for (const index of box.indices) indices.push(offset + index);
  }
  return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices) };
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
        ["base", mesh(base)],
        ["link", mesh(link)],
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

  it("resolves STEP-derived triangle-mesh contact without sinking", async () => {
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
        ["base", mesh(base)],
        ["ball", mesh(ball)],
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
        ["ball", mesh(ball)],
        ["wall", mesh(wall)],
      ]),
    );
    expect(world).not.toBeNull();
    const rigid = world!.bodies.get("ball")!;
    rigid.setLinvel({ x: 50, y: 0, z: 0 }, true);
    for (let index = 0; index < 120; index += 1) stepConstrainedWorld(world!, 1 / 120);
    const ballPlacement = constrainedPlacements(world!).get("ball")!;
    expect(ballPlacement.x).toBeLessThan(-1);
  });

  it("passes a dynamic body through a non-convex STEP triangle-mesh opening", async () => {
    const frame = body("frame", 22, 22, 10);
    const ball = body("ball", 4, 4, 4);
    const frameMesh = combinedMesh([
      { width: 2, depth: 20, height: 10, x: -9, y: 0, z: 0 },
      { width: 2, depth: 20, height: 10, x: 9, y: 0, z: 0 },
      { width: 16, depth: 2, height: 10, x: 0, y: -9, z: 0 },
      { width: 16, depth: 2, height: 10, x: 0, y: 9, z: 0 },
    ]);
    const motion = scene(
      [frame, ball],
      [],
      [
        { id: "frame", placement: placement(0, 0, 0) },
        { id: "ball", placement: placement(0, 0, 20) },
      ],
      ["frame"],
    );
    const world = await createConstrainedWorld(
      motion,
      new Map([
        ["frame", frameMesh],
        ["ball", mesh(ball)],
      ]),
    );
    expect(world).not.toBeNull();
    for (let index = 0; index < 240; index += 1) stepConstrainedWorld(world!, 1 / 120);
    const ballPlacement = constrainedPlacements(world!).get("ball")!;
    expect(ballPlacement.z).toBeLessThan(-10);
  });

  it("maps all mate types and applies revolute limits", async () => {
    const base = body("base", 20, 20, 8);
    const link = body("link", 30, 6, 6);
    const types = ["coincident", "concentric", "distance", "slider", "revolute", "frame"] as const;
    for (const type of types) {
      const mate: AssemblyMate = {
        type,
        a: { body: "base", edge: { id: "a", kind: "line", point: [0, 0, 0], direction: [0, 1, 0] } },
        b: { body: "link", edge: { id: "b", kind: "line", point: [-15, 0, 0], direction: [0, 1, 0] } },
        offset: type === "distance" ? 20 : 0,
        min: type === "revolute" ? -20 : undefined,
        max: type === "revolute" ? 20 : undefined,
      };
      const motion = scene(
        [base, link],
        [mate],
        [
          { id: "base", placement: placement(0, 0, 0) },
          { id: "link", placement: placement(15, 0, 0) },
        ],
        ["base"],
      );
      const world = await createConstrainedWorld(
        motion,
        new Map([
          ["base", mesh(base)],
          ["link", mesh(link)],
        ]),
      );
      expect(world?.jointTypes).toEqual([type]);
      if (type === "revolute") {
        for (let index = 0; index < 240; index += 1) stepConstrainedWorld(world!, 1 / 120);
        const rotation = constrainedPlacements(world!).get("link")!.rotation;
        const angle = Math.abs((2 * Math.atan2(rotation[1], rotation[3]) * 180) / Math.PI);
        expect(angle).toBeLessThanOrEqual(21);
      }
    }
  });

  it("tracks keyframe targets with revolute and prismatic motors", async () => {
    const base = body("base", 20, 20, 8);
    const revoluteLink = body("link", 30, 6, 6);
    const revoluteMate: AssemblyMate = {
      type: "revolute",
      a: { body: "base", edge: { id: "a", kind: "line", point: [0, 0, 0], direction: [0, 1, 0] } },
      b: { body: "link", edge: { id: "b", kind: "line", point: [-15, 0, 0], direction: [0, 1, 0] } },
      offset: 0,
      min: -90,
      max: 90,
    };
    const revoluteScene = {
      ...scene(
        [base, revoluteLink],
        [revoluteMate],
        [
          { id: "base", placement: placement(0, 0, 0) },
          { id: "link", placement: placement(15, 0, 0) },
        ],
        ["base"],
      ),
      duration: 1,
      keyframes: [
        { time: 0, values: [{ mateIndex: 0, value: 0 }] },
        { time: 1, values: [{ mateIndex: 0, value: 90 }] },
      ],
      physics: {
        ...scene([], [], [], []).physics!,
        motorStiffness: 8000,
        motorDamping: 200,
        jointFriction: 0,
      },
    };
    const revoluteWorld = await createConstrainedWorld(
      revoluteScene,
      new Map([
        ["base", mesh(base)],
        ["link", mesh(revoluteLink)],
      ]),
    );
    for (let index = 0; index < 120; index += 1) {
      stepConstrainedWorld(revoluteWorld!, 1 / 120, revoluteScene);
    }
    const rotation = constrainedPlacements(revoluteWorld!).get("link")!.rotation;
    const angle = (2 * Math.atan2(rotation[1], rotation[3]) * 180) / Math.PI;
    expect(angle).toBeGreaterThan(65);
    expect(angle).toBeLessThanOrEqual(90.5);

    const sliderBase = body("slider-base", 20, 20, 8);
    const pin = body("pin", 4, 4, 4);
    const sliderMate: AssemblyMate = {
      type: "slider",
      a: { body: "slider-base", anchor: "axis" },
      b: { body: "pin", anchor: "axis" },
      offset: 0,
      min: 0,
      max: 20,
    };
    const sliderScene = {
      ...scene(
        [sliderBase, pin],
        [sliderMate],
        [
          { id: "slider-base", placement: placement(0, 0, 0) },
          { id: "pin", placement: placement(0, 0, 0) },
        ],
        ["slider-base"],
      ),
      duration: 1,
      keyframes: [
        { time: 0, values: [{ mateIndex: 0, value: 0 }] },
        { time: 1, values: [{ mateIndex: 0, value: 20 }] },
      ],
      physics: {
        ...scene([], [], [], []).physics!,
        motorStiffness: 8000,
        motorDamping: 200,
        jointFriction: 0,
      },
    };
    const sliderWorld = await createConstrainedWorld(
      sliderScene,
      new Map([
        ["slider-base", mesh(sliderBase)],
        ["pin", mesh(pin)],
      ]),
    );
    for (let index = 0; index < 120; index += 1) {
      stepConstrainedWorld(sliderWorld!, 1 / 120, sliderScene);
    }
    expect(constrainedPlacements(sliderWorld!).get("pin")!.z).toBeGreaterThan(14);
  });

  it("honors motor limits and applies a backlash deadband", async () => {
    const base = body("base", 20, 20, 8);
    const link = body("link", 30, 6, 6);
    const mate: AssemblyMate = {
      type: "revolute",
      a: { body: "base", edge: { id: "a", kind: "line", point: [0, 0, 0], direction: [0, 1, 0] } },
      b: { body: "link", edge: { id: "b", kind: "line", point: [-15, 0, 0], direction: [0, 1, 0] } },
      offset: 0,
      min: -30,
      max: 30,
    };
    const motorScene = {
      ...scene(
        [base, link],
        [mate],
        [
          { id: "base", placement: placement(0, 0, 0) },
          { id: "link", placement: placement(15, 0, 0) },
        ],
        ["base"],
      ),
      duration: 1,
      keyframes: [
        { time: 0, values: [{ mateIndex: 0, value: 0 }] },
        { time: 1, values: [{ mateIndex: 0, value: 90 }] },
      ],
      physics: {
        ...scene([], [], [], []).physics!,
        motorStiffness: 8000,
        motorDamping: 200,
        jointFriction: 0.4,
        jointBacklash: 10,
      },
    };
    const world = await createConstrainedWorld(
      motorScene,
      new Map([
        ["base", mesh(base)],
        ["link", mesh(link)],
      ]),
    );
    for (let index = 0; index < 120; index += 1) {
      stepConstrainedWorld(world!, 1 / 120, motorScene);
    }
    const rotation = constrainedPlacements(world!).get("link")!.rotation;
    const angle = Math.abs((2 * Math.atan2(rotation[1], rotation[3]) * 180) / Math.PI);
    expect(angle).toBeLessThanOrEqual(31);
    expect((world!.motors[0].commanded ?? 0) * (180 / Math.PI)).toBeLessThanOrEqual(81);
  });
});
