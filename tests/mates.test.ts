import { describe, expect, it } from "vitest";
import { bodyFromValues, parseMates, solveMates } from "../lib/brep/mates";
import { createFeature, featuresToSource } from "../lib/brep/features";
import { quatRotate, quatToEulerXYZ } from "../lib/brep/transform";

const base = bodyFromValues("base", { body_id: "base", shape: "box", width: 60, depth: 40, height: 10, bore: 12 })!;
const pin = bodyFromValues("pin", { body_id: "pin", shape: "cylinder", width: 10, depth: 10, height: 40 })!;
const cap = bodyFromValues("cap", { body_id: "cap", shape: "box", width: 30, depth: 20, height: 6 })!;

describe("multi-body mate solver", () => {
  it("solves coincident, concentric and distance placements", () => {
    const mates = parseMates(JSON.stringify([
      { type: "concentric", a: { body: "pin", anchor: "axis" }, b: { body: "base", anchor: "axis" } },
      { type: "coincident", a: { body: "pin", anchor: "bottom" }, b: { body: "base", anchor: "top" } },
      { type: "concentric", a: { body: "pin", anchor: "axis" }, b: { body: "cap", anchor: "axis" } },
      { type: "distance", a: { body: "pin", anchor: "top" }, b: { body: "cap", anchor: "bottom" }, offset: 5 },
    ]), [base, pin, cap]);
    expect(mates).toHaveLength(4);
    const result = solveMates([base, pin, cap], mates!);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.placements.get("pin")?.z).toBeCloseTo(25, 2);
    expect(result.placements.get("cap")?.z).toBeCloseTo(53, 2);
  });

  it("rejects a mate graph that cannot satisfy its distance", () => {
    const mates = parseMates(JSON.stringify([
      { type: "coincident", a: { body: "pin", anchor: "bottom" }, b: { body: "base", anchor: "top" }, offset: 0 },
      { type: "distance", a: { body: "pin", anchor: "bottom" }, b: { body: "base", anchor: "top" }, offset: 10 },
    ]), [base, pin]);
    const result = solveMates([base, pin], mates!);
    expect(result.ok).toBe(false);
  });

  it("rejects self-mates and oversized bores", () => {
    expect(parseMates(JSON.stringify([
      { type: "concentric", a: { body: "pin", anchor: "axis" }, b: { body: "pin", anchor: "axis" } },
    ]), [base, pin])).toBeNull();
    expect(bodyFromValues("bad", { shape: "box", width: 20, depth: 20, height: 10, bore: 20 })).toBeNull();
  });

  it("places bodies on side faces as well as top and bottom", () => {
    const left = bodyFromValues("left", { shape: "box", width: 20, depth: 20, height: 20 })!;
    const right = bodyFromValues("right", { shape: "box", width: 10, depth: 10, height: 10 })!;
    const mates = parseMates(JSON.stringify([
      { type: "distance", a: { body: "left", anchor: "right" }, b: { body: "right", anchor: "left" }, offset: 5 },
    ]), [left, right])!;
    const result = solveMates([left, right], mates);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.placements.get("right")?.x).toBeCloseTo(20, 2);
  });

  it("stitches an independent body into an existing part", () => {
    const box = createFeature("box", "Base");
    const body = createFeature("body", "Loose plate");
    body.values = { ...body.values, body_id: "plate", shape: "box", width: 20, depth: 20, height: 4 };
    const source = featuresToSource([box, body]);
    expect(source).toContain("part = part + part_assembly");
    expect(source).toContain("Compound([f2_body_plate_placed])");
  });
});

describe("picked B-Rep anchors", () => {
  const base = bodyFromValues("base", { shape: "box", width: 20, depth: 20, height: 20 })!;
  const block = bodyFromValues("block", { shape: "box", width: 10, depth: 10, height: 10 })!;

  it("solves distance from two picked planar faces", () => {
    const mates = parseMates(JSON.stringify([
      {
        type: "distance",
        a: { body: "base", face: { id: "right", kind: "plane", point: [10, 0, 0], normal: [1, 0, 0] } },
        b: { body: "block", face: { id: "left", kind: "plane", point: [-5, 0, 0], normal: [-1, 0, 0] } },
        offset: 5,
      },
    ]), [base, block]);
    expect(mates).not.toBeNull();
    const result = solveMates([base, block], mates!);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.placements.get("block")?.x).toBeCloseTo(20, 2);
  });

  it("solves concentric picked axes away from the body centre", () => {
    const mates = parseMates(JSON.stringify([
      {
        type: "concentric",
        a: { body: "base", face: { id: "boss", kind: "cylinder", point: [5, 3, 0], axis: [0, 0, 1], radius: 2 } },
        b: { body: "block", edge: { id: "edge-1", kind: "line", point: [0, 0, 0], direction: [0, 0, 1] } },
        offset: 0,
      },
    ]), [base, block]);
    expect(mates).not.toBeNull();
    const result = solveMates([base, block], mates!);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.placements.get("block")?.x).toBeCloseTo(5, 2);
    expect(result.placements.get("block")?.y).toBeCloseTo(3, 2);
  });

  it("rotates picked axes until they are parallel", () => {
    const mates = parseMates(JSON.stringify([
      {
        type: "concentric",
        a: { body: "base", edge: { id: "a", kind: "line", point: [0, 0, 0], direction: [0, 0, 1] } },
        b: { body: "block", edge: { id: "b", kind: "line", point: [0, 0, 0], direction: [1, 0, 0] } },
        offset: 0,
      },
    ]), [base, block]);
    const result = solveMates([base, block], mates!);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const placement = result.placements.get("block")!;
    const direction = quatRotate(placement.rotation, [1, 0, 0]);
    expect(direction[0]).toBeCloseTo(0, 2);
    expect(direction[1]).toBeCloseTo(0, 2);
    expect(direction[2]).toBeCloseTo(1, 2);
  });
});

describe("6-DoF frame mates", () => {
  const base = bodyFromValues("base", { shape: "box", width: 20, depth: 20, height: 20 })!;
  const block = bodyFromValues("block", { shape: "box", width: 10, depth: 10, height: 10 })!;

  it("rotates and translates a non-parallel face frame", () => {
    const mates = parseMates(JSON.stringify([
      {
        type: "frame",
        a: {
          body: "base",
          face: { id: "top", kind: "plane", point: [0, 0, 10], normal: [0, 0, 1], secondary: [1, 0, 0] },
        },
        b: {
          body: "block",
          face: { id: "right", kind: "plane", point: [5, 0, 0], normal: [1, 0, 0], secondary: [0, 1, 0] },
        },
        offset: 0,
      },
    ]), [base, block]);
    expect(mates).not.toBeNull();
    const result = solveMates([base, block], mates!);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const placement = result.placements.get("block")!;
    expect(placement.x).toBeCloseTo(0, 2);
    expect(placement.y).toBeCloseTo(0, 2);
    expect(placement.z).toBeCloseTo(15, 2);
    const primary = quatRotate(placement.rotation, [1, 0, 0]);
    const secondary = quatRotate(placement.rotation, [0, 1, 0]);
    const rotatedOrigin = quatRotate(placement.rotation, [5, 0, 0]);
    const origin = [placement.x + rotatedOrigin[0], placement.y + rotatedOrigin[1], placement.z + rotatedOrigin[2]];
    expect(primary[0]).toBeCloseTo(0, 2);
    expect(primary[1]).toBeCloseTo(0, 2);
    expect(primary[2]).toBeCloseTo(-1, 2);
    expect(secondary[0]).toBeCloseTo(1, 2);
    expect(secondary[1]).toBeCloseTo(0, 2);
    expect(secondary[2]).toBeCloseTo(0, 2);
    expect(origin[0]).toBeCloseTo(0, 2);
    expect(origin[1]).toBeCloseTo(0, 2);
    expect(origin[2]).toBeCloseTo(10, 2);
  });

  it("generates a rotation matrix in build123d source", () => {
    const baseFeature = createFeature("body", "Base");
    baseFeature.values = { ...baseFeature.values, body_id: "base", shape: "box", width: 20, depth: 20, height: 20 };
    const blockFeature = createFeature("body", "Block");
    blockFeature.values = { ...blockFeature.values, body_id: "block", shape: "box", width: 10, depth: 10, height: 10 };
    const matesFeature = createFeature("mates", "Frame mate");
    matesFeature.values = {
      mates: JSON.stringify([
        {
          type: "frame",
          a: {
            body: "base",
            face: { id: "top", kind: "plane", point: [0, 0, 10], normal: [0, 0, 1], secondary: [1, 0, 0] },
          },
          b: {
            body: "block",
            face: { id: "right", kind: "plane", point: [5, 0, 0], normal: [1, 0, 0], secondary: [0, 1, 0] },
          },
          offset: 0,
        },
      ]),
    };
    const source = featuresToSource([baseFeature, blockFeature, matesFeature]);
    expect(source).toContain(".rotate(Axis.X,");
  });
});

describe("slider mates and limits", () => {
  const base = bodyFromValues("base", { shape: "box", width: 20, depth: 20, height: 20, bore: 6 })!;
  const pin = bodyFromValues("pin", { shape: "cylinder", width: 6, depth: 6, height: 40 })!;

  it("solves an axial slider inside distance limits", () => {
    const mates = parseMates(JSON.stringify([
      {
        type: "slider",
        a: { body: "base", face: { id: "bore", kind: "cylinder", point: [0, 0, 0], axis: [0, 0, 1], radius: 3 } },
        b: { body: "pin", face: { id: "side", kind: "cylinder", point: [0, 0, 0], axis: [0, 0, 1], radius: 3 } },
        offset: 5,
        min: 0,
        max: 10,
      },
    ]), [base, pin]);
    expect(mates).not.toBeNull();
    const result = solveMates([base, pin], mates!);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.placements.get("pin")?.z).toBeCloseTo(5, 2);
  });

  it("rejects a slider or distance outside its limits", () => {
    const slider = parseMates(JSON.stringify([
      {
        type: "slider",
        a: { body: "base", anchor: "axis" },
        b: { body: "pin", anchor: "axis" },
        offset: 12,
        min: 0,
        max: 10,
      },
    ]), [base, pin])!;
    expect(solveMates([base, pin], slider).ok).toBe(false);
    const distance = parseMates(JSON.stringify([
      {
        type: "distance",
        a: { body: "base", anchor: "top" },
        b: { body: "pin", anchor: "bottom" },
        offset: 5,
        min: 0,
        max: 3,
      },
    ]), [base, pin])!;
    const result = solveMates([base, pin], distance);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/maximum/);
  });
});

describe("revolute mates and angular limits", () => {
  const base = bodyFromValues("base", { shape: "box", width: 60, depth: 40, height: 10 })!;
  const link = bodyFromValues("link", { shape: "box", width: 40, depth: 10, height: 6 })!;
  const lever = bodyFromValues("lever", { shape: "box", width: 24, depth: 8, height: 6 })!;

  it("rotates a body to the requested angle about a shared axis", () => {
    const mates = parseMates(JSON.stringify([
      {
        type: "revolute",
        a: { body: "base", anchor: "axis" },
        b: { body: "link", anchor: "axis" },
        offset: 90,
        min: -180,
        max: 180,
      },
    ]), [base, link]);
    expect(mates).not.toBeNull();
    const result = solveMates([base, link], mates!);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const placement = result.placements.get("link")!;
    expect(placement.x).toBeCloseTo(0, 2);
    expect(placement.y).toBeCloseTo(0, 2);
    expect(quatToEulerXYZ(placement.rotation)[2]).toBeCloseTo(90, 1);
  });

  it("solves a chain of revolute joints with relative angles", () => {
    const mates = parseMates(JSON.stringify([
      { type: "revolute", a: { body: "base", anchor: "axis" }, b: { body: "link", anchor: "axis" }, offset: 30 },
      { type: "revolute", a: { body: "link", anchor: "axis" }, b: { body: "lever", anchor: "axis" }, offset: -45 },
    ]), [base, link, lever])!;
    const result = solveMates([base, link, lever], mates);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(quatToEulerXYZ(result.placements.get("link")!.rotation)[2]).toBeCloseTo(30, 1);
    expect(quatToEulerXYZ(result.placements.get("lever")!.rotation)[2]).toBeCloseTo(-15, 1);
  });

  it("solves when the revolute moving body is anchor A", () => {
    const mates = parseMates(JSON.stringify([
      { type: "revolute", a: { body: "link", anchor: "axis" }, b: { body: "base", anchor: "axis" }, offset: 40 },
    ]), [base, link])!;
    const result = solveMates([base, link], mates);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(quatToEulerXYZ(result.placements.get("link")!.rotation)[2]).toBeCloseTo(-40, 1);
  });

  it("rejects an angle outside its min/max limits", () => {
    const under = parseMates(JSON.stringify([
      { type: "revolute", a: { body: "base", anchor: "axis" }, b: { body: "link", anchor: "axis" }, offset: -10, min: 0, max: 90 },
    ]), [base, link])!;
    const underResult = solveMates([base, link], under);
    expect(underResult.ok).toBe(false);
    if (!underResult.ok) expect(underResult.error).toMatch(/minimum/);
    const over = parseMates(JSON.stringify([
      { type: "revolute", a: { body: "base", anchor: "axis" }, b: { body: "link", anchor: "axis" }, offset: 120, min: 0, max: 90 },
    ]), [base, link])!;
    const overResult = solveMates([base, link], over);
    expect(overResult.ok).toBe(false);
    if (!overResult.ok) expect(overResult.error).toMatch(/maximum/);
  });
});
