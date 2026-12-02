import { describe, expect, it } from "vitest";
import { createFeature, featuresToSource, type BrepFeature } from "../lib/brep/features";
import { kinematicFrame, kinematicPlacements, readMotionConfig, sweptCollisions, viewerMotionFor } from "../lib/brep/motion";
import { quatToEulerXYZ } from "../lib/brep/transform";

function body(id: string, width: number, depth: number, height: number): BrepFeature {
  const feature = createFeature("body", id);
  feature.values = {
    ...feature.values,
    body_id: id,
    shape: "box",
    width,
    depth,
    height,
    bore: 0,
  };
  return feature;
}

function sliderFeatures() {
  const base = body("base", 20, 20, 20);
  base.values.bore = 6;
  const pin = createFeature("body", "Pin");
  pin.values = { ...pin.values, body_id: "pin", shape: "cylinder", width: 6, depth: 6, height: 40, bore: 0 };
  const mates = createFeature("mates", "Slider");
  mates.values = {
    mates: JSON.stringify([
      {
        type: "slider",
        a: { body: "base", anchor: "axis" },
        b: { body: "pin", anchor: "axis" },
        offset: 5,
        min: 0,
        max: 10,
      },
    ]),
    motion: JSON.stringify({
      drivers: [{ mateIndex: 0, from: 0, to: 10, period: 4 }],
      playing: true,
    }),
  };
  return { base, pin, mates };
}

function revoluteFeatures() {
  const base = body("base", 80, 50, 8);
  const link = body("link", 40, 10, 6);
  const lever = body("lever", 24, 8, 6);
  const mates = createFeature("mates", "Revolute chain");
  mates.values = {
    mates: JSON.stringify([
      {
        type: "revolute",
        a: { body: "base", anchor: "axis" },
        b: { body: "link", anchor: "axis" },
        offset: 30,
        min: -90,
        max: 90,
      },
      {
        type: "revolute",
        a: { body: "link", anchor: "axis" },
        b: { body: "lever", anchor: "axis" },
        offset: -45,
        min: -120,
        max: 120,
      },
    ]),
    motion: JSON.stringify({
      drivers: [
        { mateIndex: 0, from: -60, to: 60, period: 6 },
        { mateIndex: 1, from: -90, to: 30, period: 4 },
      ],
      playing: true,
    }),
  };
  return { base, link, lever, mates };
}

describe("kinematic viewer motion", () => {
  it("solves a slider pose at each phase of the driver", () => {
    const { base, pin, mates } = sliderFeatures();
    const motion = viewerMotionFor([base, pin, mates]);
    expect(motion).not.toBeNull();
    expect(motion?.drivers).toEqual([{ mateIndex: 0, from: 0, to: 10, period: 4 }]);
    expect(motion?.label).toContain("0–10 mm");
    const start = kinematicPlacements(motion!, 0);
    const middle = kinematicPlacements(motion!, 2);
    expect(start?.get("pin")?.z).toBeCloseTo(0, 2);
    expect(middle?.get("pin")?.z).toBeCloseTo(10, 2);
  });

  it("does not animate when playback is paused or no driver exists", () => {
    const { base, pin, mates } = sliderFeatures();
    mates.values.motion = JSON.stringify({
      drivers: [{ mateIndex: 0, from: 0, to: 10, period: 4 }],
      playing: false,
    });
    expect(viewerMotionFor([base, pin, mates])).toBeNull();
    mates.values.motion = "";
    expect(viewerMotionFor([base, pin, mates])).toBeNull();
  });

  it("drives two revolute joints simultaneously", () => {
    const { base, link, lever, mates } = revoluteFeatures();
    const motion = viewerMotionFor([base, link, lever, mates]);
    expect(motion).not.toBeNull();
    expect(motion?.drivers).toHaveLength(2);
    expect(motion?.label).toContain("°");

    const start = kinematicPlacements(motion!, 0);
    expect(start).not.toBeNull();
    expect(quatToEulerXYZ(start!.get("link")!.rotation)[2]).toBeCloseTo(-60, 1);
    expect(quatToEulerXYZ(start!.get("lever")!.rotation)[2]).toBeCloseTo(-150, 1);

    const middle = kinematicPlacements(motion!, 3);
    expect(middle).not.toBeNull();
    expect(quatToEulerXYZ(middle!.get("link")!.rotation)[2]).toBeCloseTo(60, 1);
    expect(quatToEulerXYZ(middle!.get("lever")!.rotation)[2]).toBeCloseTo(30, 1);
  });

  it("clamps a driver range to the mate limits", () => {
    const { base, pin, mates } = sliderFeatures();
    mates.values.motion = JSON.stringify({
      drivers: [{ mateIndex: 0, from: -50, to: 50, period: 4 }],
      playing: true,
    });
    const motion = viewerMotionFor([base, pin, mates]);
    expect(motion?.drivers[0].from).toBe(0);
    expect(motion?.drivers[0].to).toBe(10);
  });

  it("emits named assembly parts instead of one compound for pure body/mate timelines", () => {
    const { base, pin, mates } = sliderFeatures();
    const source = featuresToSource([base, pin, mates]);
    expect(source).toContain('show_object(f1_body_base_placed, name="base")');
    expect(source).toContain('show_object(f2_body_pin_placed, name="pin")');
    expect(source).not.toContain("show_object(part)");
  });
});
function keyframedFourBar() {
  const base = body("base", 100, 4, 6);
  const crank = body("crank", 30, 8, 6);
  const coupler = body("coupler", 80, 8, 6);
  const rocker = body("rocker", 30, 8, 6);
  const mates = createFeature("mates", "Four-bar loop");
  mates.values = {
    mates: JSON.stringify([
      {
        type: "revolute",
        a: { body: "base", edge: { id: "A", kind: "line", point: [-50, 0, 0], direction: [0, 0, 1] } },
        b: { body: "crank", edge: { id: "root", kind: "line", point: [-15, 0, 0], direction: [0, 0, 1] } },
        offset: 60,
        min: -180,
        max: 180,
      },
      {
        type: "revolute",
        a: { body: "crank", edge: { id: "tip", kind: "line", point: [15, 0, 0], direction: [0, 0, 1] } },
        b: { body: "coupler", edge: { id: "root", kind: "line", point: [-40, 0, 0], direction: [0, 0, 1] } },
        offset: -57.431,
        min: -180,
        max: 180,
      },
      {
        type: "revolute",
        a: { body: "coupler", edge: { id: "tip", kind: "line", point: [40, 0, 0], direction: [0, 0, 1] } },
        b: { body: "rocker", edge: { id: "root", kind: "line", point: [-15, 0, 0], direction: [0, 0, 1] } },
        offset: -82.819,
        min: -180,
        max: 180,
      },
      {
        type: "revolute",
        a: { body: "base", edge: { id: "D", kind: "line", point: [50, 0, 0], direction: [0, 0, 1] } },
        b: { body: "rocker", edge: { id: "tip", kind: "line", point: [15, 0, 0], direction: [0, 0, 1] } },
        offset: -80.25,
        min: -180,
        max: 180,
      },
    ]),
    motion: JSON.stringify({
      duration: 8,
      loop: false,
      collisionPolicy: "reject",
      playing: true,
      keyframes: [
        { time: 0, values: [{ mateIndex: 0, value: 20 }] },
        { time: 8, values: [{ mateIndex: 0, value: 100 }] },
      ],
    }),
  };
  return [base, crank, coupler, rocker, mates];
}

function collisionKeyframeFeatures(policy: "reject" | "ignore" = "reject") {
  const base = body("base", 40, 40, 8);
  const arm = body("arm", 60, 10, 6);
  const wall = body("wall", 10, 20, 6);
  wall.values.x = 83;
  const mates = createFeature("mates", "Arm and wall");
  mates.values = {
    mates: JSON.stringify([
      {
        type: "revolute",
        a: { body: "base", edge: { id: "hinge", kind: "line", point: [20, 0, 0], direction: [0, 0, 1] } },
        b: { body: "arm", edge: { id: "root", kind: "line", point: [-30, 0, 0], direction: [0, 0, 1] } },
        offset: 90,
        min: -180,
        max: 180,
      },
    ]),
    motion: JSON.stringify({
      duration: 8,
      loop: false,
      collisionPolicy: policy,
      playing: true,
      keyframes: [
        { time: 0, values: [{ mateIndex: 0, value: 90 }] },
        { time: 4, values: [{ mateIndex: 0, value: 45 }] },
        { time: 8, values: [{ mateIndex: 0, value: 0 }] },
      ],
    }),
  };
  return [base, arm, wall, mates];
}

function sweptCollisionFeatures(policy: "reject" | "ignore" = "reject") {
  const base = body("base", 40, 40, 8);
  const arm = body("arm", 60, 10, 6);
  const wall = body("wall", 10, 20, 6);
  wall.values.x = 83;
  const mates = createFeature("mates", "Swept arm and wall");
  mates.values = {
    mates: JSON.stringify([
      {
        type: "revolute",
        a: { body: "base", edge: { id: "hinge", kind: "line", point: [20, 0, 0], direction: [0, 0, 1] } },
        b: { body: "arm", edge: { id: "root", kind: "line", point: [-30, 0, 0], direction: [0, 0, 1] } },
        offset: 90,
        min: -180,
        max: 180,
      },
    ]),
    motion: JSON.stringify({
      duration: 4,
      loop: false,
      collisionPolicy: policy,
      playing: true,
      keyframes: [
        { time: 0, values: [{ mateIndex: 0, value: 90 }] },
        { time: 4, values: [{ mateIndex: 0, value: -90 }] },
      ],
    }),
  };
  return [base, arm, wall, mates];
}

describe("keyframed motion and collision rejection", () => {
  it("parses keyframes and interpolates with smoothstep", () => {
    const config = readMotionConfig(JSON.stringify({
      duration: 8,
      loop: false,
      collisionPolicy: "reject",
      playing: true,
      keyframes: [
        { time: 0, values: [{ mateIndex: 0, value: 20 }] },
        { time: 8, values: [{ mateIndex: 0, value: 100 }] },
      ],
    }));
    expect(config?.keyframes).toHaveLength(2);
    expect(config?.duration).toBe(8);
    const motion = viewerMotionFor(keyframedFourBar());
    expect(motion).not.toBeNull();
    if (!motion) return;
    expect(motion.keyframes).toHaveLength(2);
    expect(motion.collisionPolicy).toBe("reject");
    const start = kinematicFrame(motion, 0);
    const middle = kinematicFrame(motion, 4);
    const end = kinematicFrame(motion, 8);
    expect(start).not.toBeNull();
    expect(middle).not.toBeNull();
    expect(end).not.toBeNull();
    expect(start?.collisions).toEqual([]);
    expect(middle?.collisions).toEqual([]);
    expect(end?.collisions).toEqual([]);
    expect(quatToEulerXYZ(start!.placements.get("crank")!.rotation)[2]).toBeCloseTo(20, 1);
    expect(quatToEulerXYZ(middle!.placements.get("crank")!.rotation)[2]).toBeCloseTo(60, 1);
    expect(quatToEulerXYZ(end!.placements.get("crank")!.rotation)[2]).toBeCloseTo(100, 1);
  });

  it("wraps keyframe time when looping", () => {
    const features = keyframedFourBar();
    const mates = features.find((feature) => feature.kind === "mates")!;
    const config = JSON.parse(String(mates.values.motion));
    config.loop = true;
    mates.values.motion = JSON.stringify(config);
    const motion = viewerMotionFor(features);
    expect(motion).not.toBeNull();
    if (!motion) return;
    expect(kinematicFrame(motion, 8)?.time).toBe(0);
    expect(kinematicFrame(motion, 9)?.time).toBe(1);
    expect(kinematicFrame(motion, -1)?.time).toBe(7);
  });

  it("rejects a colliding keyframe frame and reports the pair", () => {
    const motion = viewerMotionFor(collisionKeyframeFeatures("reject"));
    expect(motion).not.toBeNull();
    if (!motion) return;
    const clear = kinematicFrame(motion, 0);
    expect(clear?.blocked).toBe(false);
    const blocked = kinematicFrame(motion, 8);
    expect(blocked?.blocked).toBe(true);
    expect(blocked?.collisions.some((pair) => pair.a === "arm" && pair.b === "wall")).toBe(true);
  });

  it("can preview through collisions when the policy is ignore", () => {
    const motion = viewerMotionFor(collisionKeyframeFeatures("ignore"));
    expect(motion).not.toBeNull();
    if (!motion) return;
    const frame = kinematicFrame(motion, 8);
    expect(frame?.collisions.length).toBeGreaterThan(0);
    expect(frame?.blocked).toBe(false);
  });

  it("detects a swept collision between clear keyframes", () => {
    const motion = viewerMotionFor(sweptCollisionFeatures());
    expect(motion).not.toBeNull();
    if (!motion) return;
    const start = kinematicFrame(motion, 0);
    const end = kinematicFrame(motion, 4);
    expect(start?.blocked).toBe(false);
    expect(end?.blocked).toBe(false);
    expect(sweptCollisions(motion, 0, 4, 16).some((pair) => pair.a === "arm" && pair.b === "wall")).toBe(true);
    const sweptFrame = kinematicFrame(motion, 4, undefined, 0);
    expect(sweptFrame?.blocked).toBe(true);
    expect(sweptFrame?.swept).toBe(true);
    expect(sweptFrame?.collisions.some((pair) => pair.a === "arm" && pair.b === "wall")).toBe(true);
    expect(kinematicFrame(motion, 4)?.blocked).toBe(false);
  });

  it("keeps swept checks clear on the four-bar's early clear frames", () => {
    const motion = viewerMotionFor(keyframedFourBar());
    expect(motion).not.toBeNull();
    if (!motion) return;
    expect(sweptCollisions(motion, 0, 0.2, 12)).toEqual([]);
    expect(kinematicFrame(motion, 0.2, undefined, 0)?.blocked).toBe(false);
  });

  it("can sweep through collisions when the policy is ignore", () => {
    const motion = viewerMotionFor(sweptCollisionFeatures("ignore"));
    expect(motion).not.toBeNull();
    if (!motion) return;
    const frame = kinematicFrame(motion, 4, undefined, 0);
    expect(frame?.blocked).toBe(false);
    expect(frame?.swept).toBe(true);
    expect(frame?.collisions.length).toBeGreaterThan(0);
  });
});
