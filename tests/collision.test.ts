import { describe, expect, it } from "vitest";
import { proxyCollisions } from "../lib/brep/collision";
import { bodyFromValues, parseMates, type AssemblyPlacement } from "../lib/brep/mates";
import { IDENTITY_QUAT } from "../lib/brep/transform";

function placement(x: number): AssemblyPlacement {
  return { x, y: 0, z: 0, rotation: [...IDENTITY_QUAT] };
}

describe("oriented-bounding-box collision proxy", () => {
  const a = bodyFromValues("a", { shape: "box", width: 20, depth: 20, height: 10 })!;
  const b = bodyFromValues("b", { shape: "box", width: 20, depth: 20, height: 10 })!;

  it("detects overlapping boxes and reports their penetration", () => {
    const pairs = proxyCollisions([a, b], new Map([["a", placement(0)], ["b", placement(8)]]), []);
    expect(pairs).toHaveLength(1);
    expect(pairs[0].status).toBe("collision");
    expect(pairs[0].penetration).toBeCloseTo(10, 5);
  });

  it("reports clearance for separated boxes", () => {
    const pairs = proxyCollisions([a, b], new Map([["a", placement(0)], ["b", placement(30)]]), []);
    expect(pairs[0].status).toBe("clear");
    expect(pairs[0].clearance).toBeCloseTo(10, 5);
  });

  it("ignores mated pairs because hinge contact is intentional", () => {
    const mates = parseMates(JSON.stringify([
      { type: "coincident", a: { body: "a", anchor: "top" }, b: { body: "b", anchor: "bottom" }, offset: 0 },
    ]), [a, b])!;
    const pairs = proxyCollisions(
      [a, b],
      new Map([["a", placement(0)], ["b", placement(0)]]),
      mates,
    );
    expect(pairs).toEqual([]);
  });
});
