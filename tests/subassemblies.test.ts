import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { createFeature, featuresToSource, type BrepFeature } from "../lib/brep/features";
import { assemblyKinematics } from "../lib/brep/kinematics";
import { readSubassemblies } from "../lib/brep/subassemblies";
import { assemblyUrdf } from "../lib/brep/urdf";

const execFileAsync = promisify(execFile);
const CHECK_URDF = process.env.CADGO_CHECK_URDF_BIN ?? "/usr/bin/check_urdf";
const validatorAvailable = existsSync(CHECK_URDF);

function body(id: string, width: number, depth: number, height: number, group = ""): BrepFeature {
  const feature = createFeature("body", id);
  feature.values = {
    ...feature.values,
    body_id: id,
    shape: "box",
    width,
    depth,
    height,
    bore: 0,
    group,
  };
  return feature;
}

function group(id: string, name: string, parent = ""): BrepFeature {
  const feature = createFeature("subassembly", name);
  feature.values = { group_id: id, parent_id: parent };
  return feature;
}

function edge(bodyId: string, id: string, point: [number, number, number]) {
  return {
    body: bodyId,
    edge: { id, kind: "line" as const, point, direction: [0, 0, 1] as [number, number, number] },
  };
}

function nestedFeatures(): BrepFeature[] {
  const arm = group("arm", "Arm");
  const hand = group("hand", "Hand", "arm");
  const base = body("base", 40, 40, 8);
  const upper = body("upper_arm", 60, 10, 6, "arm");
  const palm = body("palm", 20, 20, 8, "hand");
  const finger = body("finger", 30, 6, 6, "hand");
  const mates = createFeature("mates", "Nested joints");
  mates.values = {
    mates: JSON.stringify([
      {
        type: "revolute",
        group: "arm",
        a: edge("base", "mount", [20, 0, 0]),
        b: edge("upper_arm", "root", [-30, 0, 0]),
        offset: 30,
        min: -120,
        max: 120,
      },
      {
        type: "revolute",
        group: "hand",
        a: edge("upper_arm", "tip", [30, 0, 0]),
        b: edge("palm", "root", [-10, 0, 0]),
        offset: -40,
        min: -120,
        max: 120,
      },
      {
        type: "revolute",
        group: "hand",
        a: edge("palm", "tip", [10, 0, 0]),
        b: edge("finger", "root", [-15, 0, 0]),
        offset: 20,
        min: -120,
        max: 120,
      },
    ]),
    motion: JSON.stringify({
      drivers: [
        { mateIndex: 0, from: 0, to: 60, period: 6 },
        { mateIndex: 1, from: -80, to: 0, period: 6 },
        { mateIndex: 2, from: 0, to: 40, period: 6 },
      ],
      playing: true,
    }),
  };
  return [arm, hand, base, upper, palm, finger, mates];
}

describe("hierarchical subassemblies", () => {
  it("reads and validates nested groups", () => {
    const groups = readSubassemblies(nestedFeatures());
    expect(groups?.map((entry) => [entry.id, entry.parent])).toEqual([
      ["arm", ""],
      ["hand", "arm"],
    ]);
    const cycle = [
      group("a", "A", "b"),
      group("b", "B", "a"),
    ];
    expect(readSubassemblies(cycle)).toBeNull();
    expect(readSubassemblies([group("a", "A", "missing")])).toBeNull();
  });

  it("writes subassembly scopes into the generated source", () => {
    const source = featuresToSource(nestedFeatures());
    expect(source).toContain("# Subassembly arm — Arm");
    expect(source).toContain("# Subassembly arm/hand — Hand");
    expect(source).toContain('show_object(f3_body_base_placed, name="base")');
    expect(source).toContain('show_object(f4_body_upper_arm_placed, name="upper_arm")');
  });

  it("rejects unknown body and mate scopes", () => {
    const features = nestedFeatures();
    const bodyFeature = features.find((entry) => entry.values.body_id === "palm")!;
    bodyFeature.values = { ...bodyFeature.values, group: "missing" };
    expect(() => featuresToSource(features)).toThrow(/unknown subassembly/i);

    const repaired = nestedFeatures();
    const mates = repaired.find((entry) => entry.kind === "mates")!;
    const rows = JSON.parse(String(mates.values.mates));
    rows[0].group = "hand";
    mates.values = { ...mates.values, mates: JSON.stringify(rows) };
    expect(() => featuresToSource(repaired)).toThrow(/neither body belongs/i);
  });

  it("exports group, body and joint paths in kinematics", () => {
    const kinematics = assemblyKinematics(nestedFeatures());
    expect(kinematics).not.toBeNull();
    expect(kinematics?.groups).toEqual([
      { id: "arm", name: "Arm", parent: "", path: "arm" },
      { id: "hand", name: "Hand", parent: "arm", path: "arm/hand" },
    ]);
    expect(kinematics?.bodies.map((entry) => [entry.id, entry.groupPath])).toEqual([
      ["base", ""],
      ["upper_arm", "arm"],
      ["palm", "arm/hand"],
      ["finger", "arm/hand"],
    ]);
    expect(kinematics?.joints.map((entry) => [entry.name, entry.groupPath])).toEqual([
      ["joint-1-revolute", "arm"],
      ["joint-2-revolute", "arm/hand"],
      ["joint-3-revolute", "arm/hand"],
    ]);
  });

  it("exports nested URDF group links and prefixed body/joint names", async () => {
    const result = assemblyUrdf(nestedFeatures(), { name: "nested_arm" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.xml).toContain('<link name="group_arm"/>');
    expect(result.xml).toContain('<link name="group_arm__hand"/>');
    expect(result.xml).toContain('<joint name="group_arm_mount" type="fixed">');
    expect(result.xml).toContain('<parent link="base"/>');
    expect(result.xml).toContain('<child link="group_arm"/>');
    expect(result.xml).toContain('<joint name="group_arm__hand_mount" type="fixed">');
    expect(result.xml).toContain('<parent link="group_arm"/>');
    expect(result.xml).toContain('<child link="group_arm__hand"/>');
    expect(result.xml).toContain('<link name="arm__upper_arm">');
    expect(result.xml).toContain('<link name="arm__hand__palm">');
    expect(result.xml).toContain('<link name="arm__hand__finger">');
    expect(result.xml).toContain('<joint name="arm__joint-1-revolute" type="revolute">');
    expect(result.xml).toContain('<joint name="arm__hand__joint-2-revolute" type="revolute">');
    expect(result.xml).toContain('<joint name="arm__hand__joint-3-revolute" type="revolute">');
    expect(result.xml).toContain("<!-- cadgo subassembly: arm/hand · Hand -->");
    if (validatorAvailable) {
      const directory = await mkdtemp(path.join(os.tmpdir(), "cadgo-subassembly-urdf-"));
      try {
        const file = path.join(directory, "nested.urdf");
        await writeFile(file, result.xml, "utf8");
        const { stdout } = await execFileAsync(CHECK_URDF, [file]);
        expect(stdout).toContain("Successfully Parsed XML");
        expect(stdout).toContain("group_arm");
        expect(stdout).toContain("group_arm__hand");
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    }
  });
});
