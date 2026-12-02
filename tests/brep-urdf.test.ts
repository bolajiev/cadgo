import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { createFeature, type BrepFeature } from "../lib/brep/features";
import { assemblyKinematics } from "../lib/brep/kinematics";
import { assemblyUrdf, DEFAULT_URDF_EFFORT, DEFAULT_URDF_VELOCITY } from "../lib/brep/urdf";

const execFileAsync = promisify(execFile);
const CHECK_URDF = process.env.CADGO_CHECK_URDF_BIN ?? "/usr/bin/check_urdf";
const validatorAvailable = existsSync(CHECK_URDF);

function body(id: string, width: number, depth: number, height: number, bore = 0): BrepFeature {
  const feature = createFeature("body", id);
  feature.values = {
    ...feature.values,
    body_id: id,
    shape: "box",
    width,
    depth,
    height,
    bore,
  };
  return feature;
}

function revoluteChain(): BrepFeature[] {
  const base = body("base", 80, 50, 8);
  const link = body("link", 40, 10, 6);
  const lever = body("lever", 24, 8, 6);
  const mates = createFeature("mates", "Revolute chain");
  mates.values = {
    mates: JSON.stringify([
      {
        type: "revolute",
        a: { body: "base", edge: { id: "base-hinge", kind: "line", point: [40, 25, 4], direction: [0, 0, 1] } },
        b: { body: "link", edge: { id: "link-root", kind: "line", point: [-20, -5, -3], direction: [0, 0, 1] } },
        offset: 15,
        min: -45,
        max: 45,
      },
      {
        type: "revolute",
        a: { body: "link", edge: { id: "link-tip", kind: "line", point: [20, 5, 3], direction: [0, 0, 1] } },
        b: { body: "lever", edge: { id: "lever-root", kind: "line", point: [-12, -4, -3], direction: [0, 0, 1] } },
        offset: -30,
        min: -60,
        max: 60,
      },
    ]),
    motion: JSON.stringify({
      drivers: [
        { mateIndex: 0, from: -45, to: 45, period: 8 },
        { mateIndex: 1, from: -60, to: 15, period: 5 },
      ],
      playing: true,
    }),
  };
  return [base, link, lever, mates];
}

describe("URDF export", () => {
  it("renders a revolute chain in metres and radians", () => {
    const result = assemblyUrdf(revoluteChain(), { name: "revolute_chain" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.xml).toContain('<robot name="revolute_chain">');
    expect(result.xml).toContain('<link name="base">');
    expect(result.xml).toContain('<link name="link">');
    expect(result.xml).toContain('<link name="lever">');
    expect(result.xml).toContain('<joint name="joint-1-revolute" type="revolute">');
    expect(result.xml).toContain('<joint name="joint-2-revolute" type="revolute">');
    expect(result.xml).toContain('<parent link="base"/>');
    expect(result.xml).toContain('<child link="link"/>');
    expect(result.xml).toContain('<parent link="link"/>');
    expect(result.xml).toContain('<child link="lever"/>');
    expect(result.xml).toContain('xyz="0.04 0.025 0.004" rpy="0 0 0"');
    expect(result.xml).toContain('xyz="0.04 0.01 0.006" rpy="0 0 0"');
    expect(result.xml).toContain('axis xyz="0 0 1"');
    expect(result.xml).toContain('lower="-0.785398" upper="0.785398"');
    expect(result.xml).toContain('lower="-1.047198" upper="1.047198"');
    expect(result.xml).toContain(
      `<limit lower="-0.785398" upper="0.785398" effort="${DEFAULT_URDF_EFFORT}" velocity="${DEFAULT_URDF_VELOCITY}"/>`,
    );
    expect(result.xml).toContain('xyz="0.02 0.005 0.003"');
    expect(result.xml).toContain('xyz="0.012 0.004 0.003"');
    expect(result.warnings).toEqual([]);
  });

  it("reproduces the solver's built body centres from the URDF joint frames", () => {
    const features = revoluteChain();
    const kinematics = assemblyKinematics(features);
    expect(kinematics).not.toBeNull();
    const rotateZ = (x: number, y: number, degrees: number): [number, number] => {
      const radians = (degrees * Math.PI) / 180;
      return [x * Math.cos(radians) - y * Math.sin(radians), x * Math.sin(radians) + y * Math.cos(radians)];
    };
    const base = [40, 25, 4];
    const linkVisual = [20, 5, 3];
    const [linkX, linkY] = rotateZ(linkVisual[0], linkVisual[1], 15);
    const linkCentre = [base[0] + linkX, base[1] + linkY, base[2] + linkVisual[2]];
    const joint2 = [40, 10, 6];
    const [joint2X, joint2Y] = rotateZ(joint2[0], joint2[1], 15);
    const leverFrame = [base[0] + joint2X, base[1] + joint2Y, base[2] + joint2[2]];
    const leverVisual = [12, 4, 3];
    const [leverX, leverY] = rotateZ(leverVisual[0], leverVisual[1], 15 - 30);
    const leverCentre = [leverFrame[0] + leverX, leverFrame[1] + leverY, leverFrame[2] + leverVisual[2]];
    const builtLink = kinematics!.builtPose.link.position;
    const builtLever = kinematics!.builtPose.lever.position;
    expect(linkCentre[0]).toBeCloseTo(builtLink[0], 2);
    expect(linkCentre[1]).toBeCloseTo(builtLink[1], 2);
    expect(linkCentre[2]).toBeCloseTo(builtLink[2], 2);
    expect(leverCentre[0]).toBeCloseTo(builtLever[0], 2);
    expect(leverCentre[1]).toBeCloseTo(builtLever[1], 2);
    expect(leverCentre[2]).toBeCloseTo(builtLever[2], 2);
  });

  it("renders a slider as a prismatic joint with millimetre limits in metres", () => {
    const base = body("base", 20, 20, 20, 6);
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
    };
    const result = assemblyUrdf([base, pin, mates], { effort: 12, velocity: 2 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.xml).toContain('type="prismatic"');
    expect(result.xml).toContain('lower="0" upper="0.01" effort="12" velocity="2"');
    expect(result.xml).toContain('<cylinder radius="0.003" length="0.04"/>');
  });

  it("connects a fixed bracket before a movable joint in the same tree", async () => {
    const base = body("base", 40, 40, 10);
    const bracket = body("bracket", 20, 20, 10);
    const arm = body("arm", 30, 6, 6);
    const mates = createFeature("mates", "Mixed tree");
    mates.values = {
      mates: JSON.stringify([
        {
          type: "coincident",
          a: { body: "base", anchor: "top" },
          b: { body: "bracket", anchor: "bottom" },
          offset: 0,
        },
        {
          type: "revolute",
          a: { body: "bracket", anchor: "axis" },
          b: { body: "arm", anchor: "axis" },
          offset: 20,
          min: -90,
          max: 90,
        },
      ]),
    };
    const result = assemblyUrdf([base, bracket, arm, mates], { name: "mixed_tree" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.xml).toContain('<joint name="fixed_bracket" type="fixed">');
    expect(result.xml).toContain('<parent link="base"/>');
    expect(result.xml).toContain('<child link="bracket"/>');
    expect(result.xml).toContain('<joint name="joint-2-revolute" type="revolute">');
    expect(result.xml).toContain('<parent link="bracket"/>');
    expect(result.xml).toContain('<child link="arm"/>');
    if (validatorAvailable) {
      const directory = await mkdtemp(path.join(os.tmpdir(), "cadgo-urdf-mixed-"));
      try {
        const file = path.join(directory, "mixed.urdf");
        await writeFile(file, result.xml, "utf8");
        const { stdout } = await execFileAsync(CHECK_URDF, [file]);
        expect(stdout).toContain("Successfully Parsed XML");
        expect(stdout).toContain("child(1):  bracket");
        expect(stdout).toContain("child(1):  arm");
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    }
  });

  it("requires both limits on every driving joint", () => {
    const base = body("base", 20, 20, 20);
    const link = body("link", 40, 10, 6);
    const mates = createFeature("mates", "Open joint");
    mates.values = {
      mates: JSON.stringify([
        { type: "revolute", a: { body: "base", anchor: "axis" }, b: { body: "link", anchor: "axis" }, offset: 0 },
      ]),
    };
    const result = assemblyUrdf([base, link, mates]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/min and max/);
  });

  it.skipIf(!validatorAvailable)("passes the urdfdom check_urdf validator", async () => {
    const result = assemblyUrdf(revoluteChain(), { name: "revolute_chain" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const directory = await mkdtemp(path.join(os.tmpdir(), "cadgo-urdf-"));
    try {
      const file = path.join(directory, "revolute-chain.urdf");
      await writeFile(file, result.xml, "utf8");
      const { stdout } = await execFileAsync(CHECK_URDF, [file]);
      expect(stdout).toContain("Successfully Parsed XML");
      expect(stdout).toContain("root Link: base has 1 child(ren)");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
