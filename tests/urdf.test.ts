import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import type { CompiledVariant } from "../lib/studio/compile/types";
import type {
  CadDocument,
  Joint,
  PartDefinition,
  PartInstance,
  Transform,
} from "../lib/studio/document/types";
import { buildUrdfBundle } from "../lib/studio/v2/urdf";

function transform(position: [number, number, number]): Transform {
  return { position, rotation: [0, 0, 0], scale: [1, 1, 1] };
}

function variant(key: string, offset: number): CompiledVariant {
  const positions = new Float32Array([
    offset, 0, 0,
    offset + 1, 0, 0,
    offset, 1, 0,
  ]);
  const colors = new Float32Array([1, 0, 0, 1, 0, 0, 1, 0, 0]);
  const bounds = {
    min: [offset, 0, 0] as [number, number, number],
    max: [offset + 1, 1, 0] as [number, number, number],
  };
  return {
    key,
    mesh: {
      positions,
      colors,
      triangles: 1,
      components: 1,
      floating: 0,
      boundaryEdges: 3,
      nonManifoldEdges: 0,
      volume: 0,
      surfaceArea: 0,
      overhangArea: 0,
      overhangPercent: 0,
      componentIds: new Uint32Array([0]),
      bounds,
    },
    metrics: {
      triangles: 1,
      components: 1,
      bounds,
      volume: 0,
      surfaceArea: 0,
      boundaryEdges: 3,
      nonManifoldEdges: 0,
      overhangArea: 0,
      overhangPercent: 0,
      compileMs: 1,
    },
    params: {},
    logs: "",
    duration: 1,
  };
}

function definition(id: string, name: string): PartDefinition {
  return {
    id,
    name,
    source: "width = 20;\nmodule part() { cube([width, width, width], center = true); }\npart();",
    params: [],
    material: { color: "#c8ff4a", metalness: 0.2, roughness: 0.5, opacity: 1 },
    materialMode: "override",
    locked: false,
    revision: 1,
  };
}

function instance(
  id: string,
  definitionId: string,
  name: string,
  parentId: string | null,
  position: [number, number, number],
): PartInstance {
  return {
    id,
    definitionId,
    name,
    parentId,
    transform: transform(position),
    visible: true,
    locked: false,
    suppressed: false,
    revision: 1,
  };
}

function document(): CadDocument {
  return {
    schemaVersion: 2,
    id: "doc-urdf",
    name: "2-link arm",
    revision: 1,
    units: "mm",
    library: "",
    groups: [],
    definitions: [definition("def-base", "Base"), definition("def-arm", "Arm")],
    instances: [
      instance("inst-base", "def-base", "Base", null, [0, 0, 0]),
      instance("inst-arm", "def-arm", "Arm", null, [0, 0, 50]),
    ],
    joints: [],
    drivers: [],
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
  };
}

describe("URDF export", () => {
  it("writes a package with links, meshes and a revolute joint", () => {
    const doc = document();
    doc.joints = [
      {
        id: "joint-shoulder",
        name: "shoulder",
        type: "revolute",
        enabled: true,
        parentInstanceId: "inst-base",
        childInstanceId: "inst-arm",
        origin: [0, 0, 50],
        axis: [0, 0, 1],
        limits: [-90, 90],
        expression: "angle",
        revision: 1,
      },
    ];
    const result = buildUrdfBundle(doc, {
      "def-base": variant("base", 0),
      "def-arm": variant("arm", 10),
    });
    expect(result.meshCount).toBe(2);
    expect(result.urdf).toContain('<joint name="shoulder" type="revolute">');
    expect(result.urdf).toContain('<parent link="base"/>');
    expect(result.urdf).toContain('<child link="arm"/>');
    expect(result.urdf).toContain('<origin xyz="0 0 50" rpy="0 0 0"/>');
    expect(result.urdf).toContain('<axis xyz="0 0 1"/>');
    expect(result.urdf).toContain('<limit lower="-90" upper="90" effort="0" velocity="0"/>');
    expect(result.packageXml).toContain("<name>cadgo_robot_2_link_arm</name>");

    const files = unzipSync(result.buffer);
    expect(Object.keys(files)).toContain("cadgo_robot_2_link_arm.urdf");
    expect(Object.keys(files).some((name) => name.startsWith("meshes/"))).toBe(true);
    const stl = Object.entries(files).find(([name]) => name.endsWith(".stl"));
    expect(stl).toBeTruthy();
    expect(stl![1].byteLength).toBeGreaterThan(84);
    expect(strFromU8(files["package.xml"])).toContain("<license>GPL-3.0-only</license>");
  });

  it("uses a continuous joint when there are no limits", () => {
    const doc = document();
    doc.joints = [
      {
        id: "joint-shoulder",
        name: "shoulder",
        type: "revolute",
        enabled: true,
        parentInstanceId: "inst-base",
        childInstanceId: "inst-arm",
        origin: [0, 0, 50],
        axis: [0, 0, 1],
        expression: "angle",
        revision: 1,
      },
    ];
    const result = buildUrdfBundle(doc, {
      "def-base": variant("base", 0),
      "def-arm": variant("arm", 10),
    });
    expect(result.urdf).toContain('type="continuous"');
    expect(result.urdf).not.toContain("lower=");
  });

  it("turns a group joint into a link with fixed children", () => {
    const doc = document();
    doc.groups = [
      {
        id: "group-tool",
        name: "Tool",
        parentId: null,
        transform: transform([120, 0, 50]),
        visible: true,
        locked: false,
        expanded: true,
        revision: 1,
      },
    ];
    doc.instances[1].parentId = "group-tool";
    doc.instances[1].transform = transform([0, 0, 0]);
    doc.joints = [
      {
        id: "joint-wrist",
        name: "wrist",
        type: "revolute",
        enabled: true,
        parentInstanceId: "inst-base",
        childGroupId: "group-tool",
        origin: [120, 0, 50],
        axis: [0, 0, 1],
        limits: [-45, 45],
        expression: "angle",
        revision: 1,
      } as Joint,
    ];
    const result = buildUrdfBundle(doc, {
      "def-base": variant("base", 0),
      "def-arm": variant("arm", 10),
    });
    expect(result.urdf).toContain('<link name="tool"/>');
    expect(result.urdf).toContain('<joint name="wrist" type="revolute">');
    expect(result.urdf).toContain('<parent link="base"/>');
    expect(result.urdf).toContain('<child link="tool"/>');
    expect(result.urdf).toContain('<child link="arm"/>');
  });

  it("warns instead of inventing a mesh when a variant is missing", () => {
    const doc = document();
    const result = buildUrdfBundle(doc, { "def-base": variant("base", 0) });
    expect(result.meshCount).toBe(1);
    expect(result.warnings.some((warning) => warning.includes("No compiled mesh for Arm"))).toBe(true);
    expect(result.urdf).not.toContain("meshes/arm-");
  });
});
