import { describe, expect, it } from "vitest";
import { createFeature, featuresToSource } from "../lib/brep/features";
import { viewerMotionFor } from "../lib/brep/motion";

function sliderFeatures() {
  const base = createFeature("body", "Base");
  base.values = { ...base.values, body_id: "base", shape: "box", width: 20, depth: 20, height: 20, bore: 6 };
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
    motion: JSON.stringify({ mateIndex: 0, from: 0, to: 10, period: 4, playing: true }),
  };
  return { base, pin, mates };
}

describe("kinematic viewer motion", () => {
  it("computes a viewer-space slider translation for named bodies", () => {
    const { base, pin, mates } = sliderFeatures();
    const motion = viewerMotionFor([base, pin, mates]);
    expect(motion).not.toBeNull();
    expect(motion?.bodyId).toBe("pin");
    expect(motion?.axis).toEqual([0, 1, 0]);
    expect(motion?.from).toBe(0);
    expect(motion?.to).toBe(10);
    expect(motion?.builtOffset).toBe(5);
  });

  it("does not animate when playback is paused or no slider exists", () => {
    const { base, pin, mates } = sliderFeatures();
    mates.values.motion = JSON.stringify({ mateIndex: 0, from: 0, to: 10, period: 4, playing: false });
    expect(viewerMotionFor([base, pin, mates])).toBeNull();
    mates.values.motion = "";
    expect(viewerMotionFor([base, pin, mates])).toBeNull();
  });

  it("emits named assembly parts instead of one compound for pure body/mate timelines", () => {
    const { base, pin, mates } = sliderFeatures();
    const source = featuresToSource([base, pin, mates]);
    expect(source).toContain('show_object(f1_body_base_placed, name="base")');
    expect(source).toContain('show_object(f2_body_pin_placed, name="pin")');
    expect(source).not.toContain("show_object(part)");
  });
});
