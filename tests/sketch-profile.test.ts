import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_SKETCH_PROFILE,
  polygonArea,
  polygonIsSimple,
  roundedProfileArea,
  configureSketchSolverWasm,
  profileBounds,
  readSketchProfile,
  solveSketchProfile,
  warmUpSketchSolver,
  writeSketchProfile,
  type SketchProfile,
} from "../lib/sketch/profile";
import { createFeature, featureSummary, featuresToSource } from "../lib/brep/features";

describe("constrained sketch profile", () => {
  it("round-trips feature values", () => {
    const feature = createFeature("constrained_sketch");
    const profile = readSketchProfile(feature.values);
    expect(profile).toEqual(DEFAULT_SKETCH_PROFILE);
    expect(writeSketchProfile(profile!)).toEqual({
      points: JSON.stringify(DEFAULT_SKETCH_PROFILE.points),
      constraints: JSON.stringify(DEFAULT_SKETCH_PROFILE.constraints),
      lengths: JSON.stringify(DEFAULT_SKETCH_PROFILE.lengths),
      corner_radius: 0,
      holes: "[]",
    });
    expect(featureSummary(feature)).toContain("80 × 50 × 6 mm");
  });

  it("rejects malformed circular loops instead of silently dropping them", () => {
    const feature = createFeature("constrained_sketch");
    expect(readSketchProfile({ ...feature.values, holes: "[[0,0,-1]]" })).toBeNull();
    expect(readSketchProfile({ ...feature.values, holes: "not json" })).toBeNull();
  });

  it("detects area and self-intersection", () => {
    expect(polygonArea(DEFAULT_SKETCH_PROFILE.points)).toBe(4000);
    expect(polygonIsSimple(DEFAULT_SKETCH_PROFILE.points)).toBe(true);
    expect(
      roundedProfileArea({
        ...DEFAULT_SKETCH_PROFILE,
        points: [
          [-60, -30],
          [60, -30],
          [60, 30],
          [-60, 30],
        ],
        lengths: [120, 60, null, null],
        cornerRadius: 10,
        holes: [
          { x: -45, y: -15, radius: 3 },
          { x: 45, y: -15, radius: 3 },
          { x: -45, y: 15, radius: 3 },
          { x: 45, y: 15, radius: 3 },
        ],
      }),
    ).toBeCloseTo(7011.9, 0);
    expect(
      polygonIsSimple([
        [-10, -10],
        [10, 10],
        [10, -10],
        [-10, 10],
      ]),
    ).toBe(false);
  });

  it("solves a dimensioned rectangle with FreeCAD PlaneGCS", async () => {
    configureSketchSolverWasm(path.join(process.cwd(), "public/vendor/planegcs/planegcs.wasm"));
    await warmUpSketchSolver();
    const next: SketchProfile = {
      ...DEFAULT_SKETCH_PROFILE,
      lengths: [100, 50, null, null],
    };
    const result = await solveSketchProfile(next, { preserveCenter: true });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const before = profileBounds(DEFAULT_SKETCH_PROFILE);
    const after = profileBounds(result.profile);
    expect(after.width).toBeCloseTo(100, 2);
    expect(after.depth).toBeCloseTo(50, 2);
    expect((after.minX + after.maxX) / 2).toBeCloseTo((before.minX + before.maxX) / 2, 2);
    expect((after.minY + after.maxY) / 2).toBeCloseTo((before.minY + before.maxY) / 2, 2);
    expect(Math.hypot(result.profile.points[1][0] - result.profile.points[0][0], result.profile.points[1][1] - result.profile.points[0][1])).toBeCloseTo(100, 2);
  }, 30_000);

  it("rejects conflicting opposite-edge dimensions", async () => {
    const result = await solveSketchProfile({
      ...DEFAULT_SKETCH_PROFILE,
      lengths: [100, 50, 80, null],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/conflict/i);
  }, 30_000);

  it("rejects a solved profile whose dimensions no longer match", () => {
    const feature = createFeature("constrained_sketch");
    const profile = readSketchProfile(feature.values)!;
    feature.values = {
      ...feature.values,
      ...writeSketchProfile({
        ...profile,
        points: profile.points.map(([x, y]) => [x * 1.2, y]),
      }),
    };
    expect(() => featuresToSource([feature])).toThrow(/does not match|not solved/i);
  });

  it("compiles a constrained polygon into build123d extrude code", () => {
    const source = featuresToSource([
      createFeature("constrained_sketch", "L profile"),
      { ...createFeature("hole_pattern"), values: { diameter: 4, inset_x: 8, inset_y: 8, count_x: 1, count_y: 1, overshoot: 1 } },
    ]);
    expect(source).toContain("Polyline(*f1_points, close=True)");
    expect(source).toContain("make_face(f1_profile)");
    expect(source).toContain("extrude(f1_face, amount=f1_height)");
    expect(source).toContain("f2_bb = part.bounding_box()");
  });
});
