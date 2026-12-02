import { describe, expect, it } from "vitest";
import {
  anchorGeometry,
  bodyFromValues,
  parseMates,
  solveMates,
  worldPoint,
  type AssemblyBody,
  type AssemblyMate,
} from "../lib/brep/mates";
import { createFeature, featuresToSource, type BrepFeature } from "../lib/brep/features";
import { quatToEulerXYZ, vecLength, vecSub } from "../lib/brep/transform";
import { kinematicPlacements, viewerMotionFor } from "../lib/brep/motion";
import { proxyCollisions } from "../lib/brep/collision";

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

function edge(bodyId: string, id: string, point: [number, number, number]) {
  return { body: bodyId, edge: { id, kind: "line" as const, point, direction: [0, 0, 1] as [number, number, number] } };
}

function fourBarFeatures(tipX = 15): BrepFeature[] {
  const base = body("base", 100, 4, 6);
  const crank = body("crank", 30, 8, 6);
  const coupler = body("coupler", 80, 8, 6);
  const rocker = body("rocker", 30, 8, 6);
  const mates = createFeature("mates", "Four-bar loop");
  mates.values = {
    mates: JSON.stringify([
      {
        type: "revolute",
        a: edge("base", "A", [-50, 0, 0]),
        b: edge("crank", "root", [-15, 0, 0]),
        offset: 60,
        min: -180,
        max: 180,
      },
      {
        type: "revolute",
        a: edge("crank", "tip", [15, 0, 0]),
        b: edge("coupler", "root", [-40, 0, 0]),
        offset: -57.431,
        min: -180,
        max: 180,
      },
      {
        type: "revolute",
        a: edge("coupler", "tip", [40, 0, 0]),
        b: edge("rocker", "root", [-15, 0, 0]),
        offset: -82.819,
        min: -180,
        max: 180,
      },
      {
        type: "revolute",
        a: edge("base", "D", [50, 0, 0]),
        b: edge("rocker", "tip", [tipX, 0, 0]),
        offset: -80.25,
        min: -180,
        max: 180,
      },
    ]),
    motion: JSON.stringify({
      drivers: [{ mateIndex: 0, from: 20, to: 100, period: 8 }],
      playing: true,
    }),
  };
  return [base, crank, coupler, rocker, mates];
}

function bodiesOf(features: BrepFeature[]): AssemblyBody[] {
  return features
    .filter((feature) => feature.kind === "body")
    .map((feature) => bodyFromValues(String(feature.values.body_id), feature.values))
    .filter((entry): entry is AssemblyBody => Boolean(entry));
}

function matesOf(features: BrepFeature[], bodies: AssemblyBody[]): AssemblyMate[] {
  const feature = features.find((entry) => entry.kind === "mates")!;
  return parseMates(feature.values.mates, bodies)!;
}

describe("global loop-closure solver", () => {
  it("closes a four-bar loop with all revolute anchors coincident", () => {
    const features = fourBarFeatures();
    const bodies = bodiesOf(features);
    const mates = matesOf(features, bodies);
    const result = solveMates(bodies, mates);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.solver.mode).toBe("global");
    expect(result.solver.iterations).toBeGreaterThanOrEqual(1);
    expect(result.solver.maxResidual).toBeLessThan(0.01);

    const byId = new Map(bodies.map((entry) => [entry.id, entry]));
    for (const mate of mates) {
      const bodyA = byId.get(mate.a.body)!;
      const bodyB = byId.get(mate.b.body)!;
      const anchorA = anchorGeometry(bodyA, mate.a)!;
      const anchorB = anchorGeometry(bodyB, mate.b)!;
      const posA = result.placements.get(mate.a.body)!;
      const posB = result.placements.get(mate.b.body)!;
      const gap = vecLength(vecSub(worldPoint(posA, anchorA.point), worldPoint(posB, anchorB.point)));
      expect(gap).toBeLessThan(0.01);
    }
    expect(quatToEulerXYZ(result.placements.get("rocker")!.rotation)[2]).toBeCloseTo(-80.25, 1);
  });

  it("does not use the global path for a tree", () => {
    const base = body("base", 80, 50, 8);
    const link = body("link", 40, 10, 6);
    const mates = createFeature("mates", "Chain");
    mates.values = {
      mates: JSON.stringify([
        {
          type: "revolute",
          a: edge("base", "hinge", [40, 25, 4]),
          b: edge("link", "root", [-20, -5, -3]),
          offset: 30,
          min: -90,
          max: 90,
        },
      ]),
    };
    const bodies = bodiesOf([base, link, mates]);
    const result = solveMates(bodies, matesOf([base, link, mates], bodies));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.solver.mode).toBe("sequential");
  });

  it("fails a four-bar with an inconsistent closing link", () => {
    const features = fourBarFeatures(25);
    const bodies = bodiesOf(features);
    const result = solveMates(bodies, matesOf(features, bodies));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/Global loop solve|over-constrained/);
  });

  it("animates the full four-bar stroke without proxy collisions", () => {
    const features = fourBarFeatures();
    const bodies = bodiesOf(features);
    const mates = matesOf(features, bodies);
    const motion = viewerMotionFor(features);
    expect(motion).not.toBeNull();
    if (!motion) return;
    let previous = new Map(motion.built.map((entry) => [entry.id, entry.placement]));
    let worstClearance = Number.POSITIVE_INFINITY;
    for (let step = 0; step <= 40; step += 1) {
      const placements = kinematicPlacements(motion, step * 0.2, previous);
      expect(placements).not.toBeNull();
      if (!placements) return;
      previous = placements;
      const pairs = proxyCollisions(bodies, placements, mates);
      expect(pairs.some((pair) => pair.status === "collision")).toBe(false);
      for (const pair of pairs) {
        if (pair.status === "clear") worstClearance = Math.min(worstClearance, pair.clearance);
      }
    }
    expect(worstClearance).toBeGreaterThan(1);
  }, 20_000);

  it("annotates generated source with global solve evidence", () => {
    const features = fourBarFeatures();
    const source = featuresToSource(features);
    expect(source).toContain("# Assembly solve: global mode");
    expect(source).toContain('name="base"');
    expect(source).toContain('name="rocker"');
  });
});
