import { describe, expect, it } from "vitest";
import { createFeature, featuresToSource, type BrepFeature } from "../lib/brep/features";
import { kinematicPlacements, viewerMotionFor } from "../lib/brep/motion";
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
