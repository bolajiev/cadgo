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
    expect(source).toContain("f3_holes = Compound(f3_holes)");
    expect(source).toContain("part = part - f3_holes");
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

describe("feature-level patterns and construction loops", () => {
  it("patterns a selected cut operation instead of the whole part", () => {
    const base = createFeature("box", "Plate");
    base.values = { ...base.values, width: 80, depth: 40, height: 6, x: 0, y: 0, z: 0, operation: "add" };
    const cut = createFeature("cylinder", "Seed hole");
    cut.values = { ...cut.values, diameter: 6, height: 10, x: -20, y: 0, z: 0, operation: "cut" };
    const pattern = createFeature("feature_pattern", "Hole row");
    pattern.values = { ...pattern.values, target: cut.id, mode: "linear", count: 3, spacing_x: 20 };
    const source = featuresToSource([base, cut, pattern]);
    expect(source).toContain("f3_seed = f2_shape");
    expect(source).toContain("f3_copy = f3_seed.translate((f3_spacing_x * f3_index, f3_spacing_y * f3_index, 0))");
    expect(source).toContain("part = part - f3_copy");
    expect(source).not.toContain("f3_seed = part");
    const timeline = validateFeatureTimeline([base, cut, pattern]);
    expect(timeline.ok).toBe(true);
  });

  it("excludes construction loops from the solid source", () => {
    const sketch = createFeature("sketch_entities", "Construction reference");
    sketch.values = {
      ...sketch.values,
      loops: JSON.stringify([
        {
          role: "outer",
          segments: [
            { type: "line", start: [-40, -20], end: [40, -20] },
            { type: "line", start: [40, -20], end: [40, 20] },
            { type: "line", start: [40, 20], end: [-40, 20] },
            { type: "line", start: [-40, 20], end: [-40, -20] },
          ],
          corner_radii: [0, 0, 0, 0],
        },
        {
          role: "construction",
          segments: [{ type: "circle", center: [0, 0], radius: 30 }],
          corner_radii: [0],
        },
      ]),
      constraints: "[]",
    };
    const source = featuresToSource([sketch]);
    expect(source).toContain("f1_l0_shape");
    expect(source).not.toContain("f1_l1_shape");
    expect(source).not.toContain("f1_l1_face");
    expect(featureSummary(sketch)).toContain("1 construction");
    expect(validateFeatureTimeline([sketch]).ok).toBe(true);
  });

  it("requires a feature pattern to reference an earlier patternable operation", () => {
    const base = createFeature("box", "Plate");
    const pattern = createFeature("feature_pattern", "Pattern");
    expect(() => featuresToSource([base, pattern])).toThrow(/earlier box/i);
    const future = createFeature("box", "Future seed");
    future.values = { ...future.values, x: 40 };
    pattern.values.target = future.id;
    expect(() => featuresToSource([base, pattern, future])).toThrow(/earlier box/i);
  });
});

describe("open construction geometry", () => {
  it("accepts an open construction line and keeps it out of the solid", () => {
    const sketch = createFeature("sketch_entities", "Open construction line");
    sketch.values = {
      ...sketch.values,
      loops: JSON.stringify([
        {
          role: "outer",
          segments: [
            { type: "line", start: [-30, -15], end: [30, -15] },
            { type: "line", start: [30, -15], end: [30, 15] },
            { type: "line", start: [30, 15], end: [-30, 15] },
            { type: "line", start: [-30, 15], end: [-30, -15] },
          ],
          corner_radii: [0, 0, 0, 0],
        },
        {
          role: "construction",
          segments: [{ type: "line", start: [0, -30], end: [0, 30] }],
          corner_radii: [0],
        },
      ]),
      constraints: "[]",
    };
    expect(validateFeatureTimeline([sketch]).ok).toBe(true);
    const source = featuresToSource([sketch]);
    expect(source).not.toContain("f1_l1");
    expect(featureSummary(sketch)).toContain("1 construction");
  });
});

describe("feature-pattern targets", () => {
  it("can pattern a hole-pattern cutter", () => {
    const base = createFeature("box", "Plate");
    base.values = { ...base.values, width: 80, depth: 40, height: 6 };
    const holes = createFeature("hole_pattern", "Corner holes");
    const pattern = createFeature("feature_pattern", "Hole groups");
    pattern.values = { ...pattern.values, target: holes.id, count: 2, spacing_x: 40 };
    const source = featuresToSource([base, holes, pattern]);
    expect(source).toContain("f3_seed = f2_holes");
    expect(source).toContain("part = part - f3_copy");
    expect(validateFeatureTimeline([base, holes, pattern]).ok).toBe(true);
  });
});
