import { describe, expect, it } from "vitest";
import { createFeature, featuresToSource } from "../lib/brep/features";
import { solveTimelineSketches } from "../lib/brep/sketch-server";
import { readSketchProfile, writeSketchProfile } from "../lib/sketch/profile";

function featureWith(profile: ReturnType<typeof readSketchProfile>) {
  const feature = createFeature("constrained_sketch", "Base sketch");
  if (!profile) throw new Error("profile");
  feature.values = { ...feature.values, ...writeSketchProfile(profile), height: 10 };
  return feature;
}

describe("server-side sketch solving for AI features", () => {
  it("turns changed driving lengths into solved points before a build", async () => {
    const feature = createFeature("constrained_sketch", "Base sketch");
    const profile = readSketchProfile(feature.values)!;
    feature.values = {
      ...feature.values,
      ...writeSketchProfile({ ...profile, lengths: [100, 60, null, null] }),
      height: 10,
    };
    const result = await solveTimelineSketches([feature]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const solved = readSketchProfile(result.features[0].values)!;
    expect(result.features[0].values.height).toBe(10);
    expect(solved.points[1][0] - solved.points[0][0]).toBeCloseTo(100, 2);
    expect(solved.points[2][1] - solved.points[1][1]).toBeCloseTo(60, 2);
    expect(() => featuresToSource(result.features)).not.toThrow();
  }, 30_000);

  it("accepts the AI L-bracket shape and solves it into B-Rep source", async () => {
    const feature = featureWith({
      points: [
        [-50, -25],
        [50, -25],
        [50, 0],
        [25, 0],
        [25, 25],
        [-50, 25],
      ],
      constraints: [
        { type: "horizontal", edge: 0 },
        { type: "vertical", edge: 1 },
        { type: "horizontal", edge: 2 },
        { type: "vertical", edge: 3 },
        { type: "horizontal", edge: 4 },
        { type: "vertical", edge: 5 },
      ],
      lengths: [100, 25, 25, 25, 75, 50],
      cornerRadius: 0,
      holes: [],
    });
    const result = await solveTimelineSketches([feature]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const profile = readSketchProfile(result.features[0].values)!;
    expect(profile.points).toHaveLength(6);
    expect(profile.points[1][0] - profile.points[0][0]).toBeCloseTo(100, 2);
    const source = featuresToSource(result.features);
    expect(source).toContain("Polyline(*f1_points, close=True)");
    expect(source).toContain("f1_height = 10");
  }, 30_000);

  it("solves rounded corners and circular loops into an arc-based B-Rep source", async () => {
    const feature = featureWith({
      points: [
        [-60, -30],
        [60, -30],
        [60, 30],
        [-60, 30],
      ],
      constraints: [
        { type: "horizontal", edge: 0 },
        { type: "vertical", edge: 1 },
        { type: "horizontal", edge: 2 },
        { type: "vertical", edge: 3 },
      ],
      lengths: [120, 60, null, null],
      cornerRadius: 10,
      holes: [
        { x: -45, y: -15, radius: 3 },
        { x: 45, y: -15, radius: 3 },
        { x: -45, y: 15, radius: 3 },
        { x: 45, y: 15, radius: 3 },
      ],
    });
    const result = await solveTimelineSketches([feature]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const profile = readSketchProfile(result.features[0].values)!;
    expect(profile.cornerRadius).toBe(10);
    expect(profile.holes).toHaveLength(4);
    const source = featuresToSource(result.features);
    expect(source).toContain("fillet(f1_face.vertices(), radius=f1_corner_radius)");
    expect(source).toContain("Circle(f1_hole0_r)");
    expect(source).toContain("Circle(f1_hole3_r)");
  }, 30_000);

  it("rejects a circular loop that is outside the outer profile", async () => {
    const feature = featureWith({
      points: [
        [-40, -25],
        [40, -25],
        [40, 25],
        [-40, 25],
      ],
      constraints: [
        { type: "horizontal", edge: 0 },
        { type: "vertical", edge: 1 },
        { type: "horizontal", edge: 2 },
        { type: "vertical", edge: 3 },
      ],
      lengths: [80, 50, null, null],
      cornerRadius: 0,
      holes: [{ x: 60, y: 0, radius: 3 }],
    });
    const result = await solveTimelineSketches([feature]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/outside/i);
  }, 30_000);

  it("rejects a profile whose dimensions conflict instead of building stale points", async () => {
    const feature = featureWith({
      points: [
        [-50, -25],
        [50, -25],
        [50, 25],
        [-50, 25],
      ],
      constraints: [
        { type: "horizontal", edge: 0 },
        { type: "vertical", edge: 1 },
        { type: "horizontal", edge: 2 },
        { type: "vertical", edge: 3 },
      ],
      lengths: [100, 50, 80, null],
      cornerRadius: 0,
      holes: [],
    });
    const result = await solveTimelineSketches([feature]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/conflict/i);
  }, 30_000);
});
