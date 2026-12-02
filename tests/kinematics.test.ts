import { describe, expect, it } from "vitest";
import { assemblyKinematics } from "../lib/brep/kinematics";
import { createFeature, type BrepFeature } from "../lib/brep/features";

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

function assembly(): BrepFeature[] {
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
  return [base, link, lever, mates];
}

describe("kinematics export", () => {
  it("describes revolute joints, limits, drivers and the built pose", () => {
    const kinematics = assemblyKinematics(assembly());
    expect(kinematics).not.toBeNull();
    expect(kinematics?.format).toBe("cadgo-kinematics/1");
    expect(kinematics?.units).toEqual({ length: "mm", angle: "deg" });
    expect(kinematics?.bodies.map((entry) => entry.id)).toEqual(["base", "link", "lever"]);
    expect(kinematics?.joints).toHaveLength(2);
    const [first, second] = kinematics!.joints;
    expect(first).toMatchObject({
      name: "joint-1-revolute",
      mateIndex: 0,
      type: "revolute",
      parent: "base",
      child: "link",
      origin: [0, 0, 0],
      axis: [0, 0, 1],
      value: 30,
      unit: "deg",
      limits: { lower: -90, upper: 90, unit: "deg" },
    });
    expect(second.parent).toBe("link");
    expect(second.child).toBe("lever");
    expect(kinematics?.drivers).toEqual([
      { mateIndex: 0, joint: "joint-1-revolute", from: -60, to: 60, period: 6, unit: "deg" },
      { mateIndex: 1, joint: "joint-2-revolute", from: -90, to: 30, period: 4, unit: "deg" },
    ]);
    expect(kinematics?.playback).toEqual({
      mode: "viewer-preview",
      stepExport: "static-pose",
      playing: true,
    });
    expect(kinematics?.builtPose.link.rotation).toHaveLength(4);
    expect(JSON.stringify(kinematics)).toContain('"joint-2-revolute"');
  });

  it("marks slider joints as prismatic with millimetre limits", () => {
    const base = body("base", 20, 20, 20);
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
        playing: false,
      }),
    };
    const kinematics = assemblyKinematics([base, pin, mates]);
    expect(kinematics?.joints[0]).toMatchObject({
      type: "prismatic",
      unit: "mm",
      limits: { lower: 0, upper: 10, unit: "mm" },
    });
    expect(kinematics?.playback.playing).toBe(false);
  });

  it("returns null for timelines without a solvable assembly", () => {
    expect(assemblyKinematics(null)).toBeNull();
    expect(assemblyKinematics([body("base", 10, 10, 10)])).toBeNull();
  });
});
