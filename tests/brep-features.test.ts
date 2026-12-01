import { describe, expect, it } from "vitest";
import {
  createFeature,
  defaultFeatures,
  featureSummary,
  featuresToSource,
  validateFeatureTimeline,
  type BrepFeature,
} from "../lib/brep/features";

describe("B-Rep feature timeline", () => {
  it("compiles the starter timeline into named build123d parameters", () => {
    const source = featuresToSource(defaultFeatures());
    expect(source).toContain("f1_p0_x = -40");
    expect(source).toContain("f1_height = 6");
    expect(source).toContain("Polyline(*f1_points, close=True)");
    expect(source).toContain("make_face(f1_profile)");
    expect(source).toContain("f2_size = 2");
    expect(source).toContain("f3_diameter = 4.5");
    expect(source).toContain("part = part - Cylinder");
    expect(source).toContain("show_object(part)");
  });

  it("centres through-holes on the current bounding box", () => {
    const source = featuresToSource(defaultFeatures());
    expect(source).toContain("_z = (f3_bb.min.Z + f3_bb.max.Z) / 2");
    expect(source).not.toContain("_z = f3_bb.min.Z - f3_overshoot / 2");
  });

  it("chamfers the outer wire, not hole rims", () => {
    const source = featuresToSource(defaultFeatures());
    expect(source).toContain("face.outer_wire().edges()");
    expect(source).not.toContain("part.faces().filter_by(Axis.Z).edges()");
  });

  it("supports circle sketches and cut operations after a base", () => {
    const features: BrepFeature[] = [
      { id: "a", kind: "sketch", name: "Plate", values: { mode: "rectangle", width: 50, depth: 50, height: 5, corner_radius: 0, x: 0, y: 0, z: 0, operation: "add" } },
      { id: "b", kind: "sketch", name: "Bore", values: { mode: "circle", diameter: 20, width: 0, depth: 0, corner_radius: 0, height: 10, x: 0, y: 0, z: -2, operation: "cut" } },
    ];
    const source = featuresToSource(features);
    expect(source).toContain("f2_profile = Circle(f2_diameter / 2)");
    expect(source).toContain("part = part - f2_shape");
  });

  it("keeps integer counts as integers", () => {
    const source = featuresToSource(defaultFeatures());
    expect(source).toContain("f3_count_x = 2");
    expect(source).not.toContain("f3_count_x = 2.0");
  });

  it("refuses a cut or a hole pattern as the first feature", () => {
    const hole = createFeature("hole_pattern");
    expect(() => featuresToSource([hole])).toThrow(/base feature before holes/i);
    const cut = createFeature("box");
    cut.values.operation = "cut";
    expect(() => featuresToSource([cut])).toThrow(/first feature/i);
  });

  it("validates imported bases and rejects malformed timelines", () => {
    const base = createFeature("import_base");
    base.values.file = "baseline.step";
    const holes = createFeature("hole_pattern");
    const accepted = validateFeatureTimeline([base, holes]);
    expect(accepted.ok).toBe(true);

    const brep = createFeature("import_base");
    brep.values.file = "baseline.brep";
    const source = featuresToSource([brep]);
    expect(source).toContain('part = import_brep("baseline.brep")');

    expect(validateFeatureTimeline([]).ok).toBe(false);
    expect(validateFeatureTimeline([{ id: "x", kind: "unknown", name: "Bad", values: {} }]).ok).toBe(false);
    expect(
      validateFeatureTimeline([{ id: "x", kind: "box", name: "Bad", values: { width: Number.POSITIVE_INFINITY } }]).ok,
    ).toBe(false);
  });

  it("summarises features for the timeline rows", () => {
    const hole = createFeature("hole_pattern");
    expect(featureSummary(hole)).toBe("2 × 2 · ⌀4.5 mm");
    const circle = createFeature("sketch");
    circle.values.mode = "circle";
    expect(featureSummary(circle)).toBe("⌀24 × 6 mm");
  });
});
