import { describe, expect, it } from "vitest";
import { createFeature, featuresToSource } from "../lib/brep/features";
import { solveTimelineSketches } from "../lib/brep/sketch-server";
import { readSketchProfile, writeSketchProfile } from "../lib/sketch/profile";
import { parseEntitySketch, segmentEnd, segmentStart } from "../lib/sketch/entities";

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

  it("solves a true line/arc sketch with two outer loops, a hole and tangent constraints", async () => {
    const loops = [
      {
        role: "outer",
        segments: [
          { type: "line", start: [-50, -20], end: [50, -20] },
          { type: "arc", start: [50, -20], mid: [70, 0], end: [50, 20] },
          { type: "line", start: [50, 20], end: [-50, 20] },
          { type: "arc", start: [-50, 20], mid: [-70, 0], end: [-50, -20] },
        ],
      },
      { role: "outer", segments: [{ type: "circle", center: [0, 30], radius: 15 }] },
      { role: "hole", segments: [{ type: "circle", center: [-40, 0], radius: 5 }] },
    ];
    const constraints = [
      { type: "horizontal", loop: 0, segment: 0 },
      { type: "horizontal", loop: 0, segment: 2 },
      { type: "tangent", a: { loop: 0, segment: 0 }, b: { loop: 0, segment: 1 } },
      { type: "tangent", a: { loop: 0, segment: 1 }, b: { loop: 0, segment: 2 } },
      { type: "tangent", a: { loop: 0, segment: 2 }, b: { loop: 0, segment: 3 } },
      { type: "tangent", a: { loop: 0, segment: 3 }, b: { loop: 0, segment: 0 } },
      { type: "equal", a: { loop: 0, segment: 1 }, b: { loop: 0, segment: 3 } },
    ];
    const feature = createFeature("sketch_entities", "Dog-bone link");
    feature.values = {
      ...feature.values,
      loops: JSON.stringify(loops),
      constraints: JSON.stringify(constraints),
      height: 6,
    };
    const result = await solveTimelineSketches([feature]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const source = featuresToSource(result.features);
    expect(source).toContain("ThreePointArc");
    expect(source).toContain("f1_l1_shape");
    expect(source).toContain("f1_hole0 = Cylinder");
    expect(source).toContain("f1_shape = f1_shape + f1_l1_shape");
    expect(source).toContain("f1_shape = f1_shape - f1_hole0");
  }, 30_000);

  it("applies radius constraints and closes coincident endpoints", async () => {
    const radiusFeature = createFeature("sketch_entities", "Bushed link");
    radiusFeature.values = {
      ...radiusFeature.values,
      loops: JSON.stringify([
        { role: "outer", segments: [{ type: "circle", center: [0, 0], radius: 12 }] },
        { role: "hole", segments: [{ type: "circle", center: [0, 0], radius: 4 }] },
      ]),
      constraints: JSON.stringify([
        { type: "radius", loop: 0, segment: 0, value: 15 },
        { type: "radius", loop: 1, segment: 0, value: 6 },
      ]),
      height: 5,
    };
    const radiusResult = await solveTimelineSketches([radiusFeature]);
    expect(radiusResult.ok).toBe(true);
    if (!radiusResult.ok) return;
    const radiusSketch = parseEntitySketch(radiusResult.features[0].values)!;
    expect((radiusSketch.loops[0].segments[0] as { radius: number }).radius).toBeCloseTo(15, 2);
    expect((radiusSketch.loops[1].segments[0] as { radius: number }).radius).toBeCloseTo(6, 2);

    const gapFeature = createFeature("sketch_entities", "Gap triangle");
    gapFeature.values = {
      ...gapFeature.values,
      loops: JSON.stringify([
        {
          role: "outer",
          segments: [
            { type: "line", start: [-30, -10], end: [30, -10] },
            { type: "line", start: [30.5, -10], end: [30, 25] },
            { type: "line", start: [-30, 25], end: [-30, -10.5] },
          ],
        },
      ]),
      constraints: "[]",
      height: 4,
    };
    const gapResult = await solveTimelineSketches([gapFeature]);
    expect(gapResult.ok).toBe(true);
    if (!gapResult.ok) return;
    const gapSketch = parseEntitySketch(gapResult.features[0].values)!;
    const segments = gapSketch.loops[0].segments;
    for (let index = 0; index < segments.length; index += 1) {
      const current = segments[index];
      const next = segments[(index + 1) % segments.length];
      expect(current.type).not.toBe("circle");
      expect(next.type).not.toBe("circle");
      if (current.type === "circle" || next.type === "circle") continue;
      const currentEnd = segmentEnd(current)!;
      const nextStart = segmentStart(next)!;
      expect(Math.hypot(currentEnd[0] - nextStart[0], currentEnd[1] - nextStart[1])).toBeLessThan(0.01);
    }
  }, 30_000);

  it("solves a spline, per-corner radii, angle and symmetry", async () => {
    const feature = createFeature("sketch_entities", "Curved lever");
    feature.values = {
      ...feature.values,
      loops: JSON.stringify([
        {
          role: "outer",
          segments: [
            { type: "line", start: [-50, -20], end: [50, -20] },
            { type: "line", start: [50, -20], end: [50, 20] },
            { type: "spline", points: [[50, 20], [20, 35], [-20, 35], [-50, 20]] },
            { type: "line", start: [-50, 20], end: [-50, -20] },
          ],
          cornerRadii: [8, 8, 0, 0],
        },
      ]),
      constraints: JSON.stringify([
        { type: "horizontal", loop: 0, segment: 0 },
        { type: "vertical", loop: 0, segment: 1 },
        { type: "vertical", loop: 0, segment: 3 },
        { type: "length", loop: 0, segment: 0, value: 100 },
        { type: "length", loop: 0, segment: 1, value: 40 },
        { type: "length", loop: 0, segment: 3, value: 40 },
        { type: "angle", a: { loop: 0, segment: 0 }, b: { loop: 0, segment: 1 }, value: 90 },
        { type: "symmetry", a: { loop: 0, segment: 1 }, b: { loop: 0, segment: 3 } },
      ]),
      height: 6,
    };
    const result = await solveTimelineSketches([feature]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const solved = parseEntitySketch(result.features[0].values)!;
    expect(solved.loops[0].cornerRadii).toEqual([8, 8, 0, 0]);
    expect(solved.loops[0].segments[2].type).toBe("spline");
    const source = featuresToSource(result.features);
    expect(source).toContain("Spline(");
    expect(source).toContain("fillet([min(");
    expect(source).toContain("f1_l0_corner0_r = 8");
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
