import { parseParameters } from "../../../scad/params";
import type { CadDocument, MaterialRef, PartDefinition, PartInstance, Vec3 } from "../../../studio/document/types";
import { createEmptyDocument, identityTransform } from "../../../studio/document/defaults";

const MATERIALS: Record<string, MaterialRef> = {
  base: { color: "#3b4148", metalness: 0.35, roughness: 0.45, opacity: 1 },
  arm: { color: "#c9822f", metalness: 0.3, roughness: 0.4, opacity: 1 },
  gripper: { color: "#3f9aa3", metalness: 0.3, roughness: 0.4, opacity: 1 },
};

const baseSource = `// Robot base
base_diameter = 90; // [60:140]
base_height = 18; // [8:30]
boss_diameter = 42; // [30:60]
boss_height = 32; // [20:60]
shaft_bore = 8; // [4:14]
$fn = 64;
module robot_base() {
  difference() {
    union() {
      cylinder(h = base_height, d = base_diameter);
      translate([0, 0, base_height]) cylinder(h = boss_height, d = boss_diameter);
    }
    translate([0, 0, -1]) cylinder(h = base_height + boss_height + 2, d = shaft_bore);
  }
}
color([0.24, 0.26, 0.28]) robot_base();`;

const armSource = `// Robot upper arm
length = 120; // [60:200]
width = 26; // [16:50]
thickness = 14; // [6:30]
bore = 8; // [4:14]
$fn = 48;
module robot_arm() {
  difference() {
    hull() {
      cylinder(h = thickness, d = width);
      translate([length, 0, 0]) cylinder(h = thickness, d = width);
    }
    translate([0, 0, -1]) cylinder(h = thickness + 2, d = bore);
    translate([length, 0, -1]) cylinder(h = thickness + 2, d = bore);
  }
}
color([0.78, 0.46, 0.16]) robot_arm();`;

const gripperSource = `// Robot gripper body
length = 54; // [30:90]
width = 34; // [20:60]
thickness = 16; // [8:30]
bore = 8; // [4:14]
jaw_gap = 14; // [6:30]
$fn = 48;
module robot_gripper() {
  difference() {
    cube([length, width, thickness], center = true);
    translate([0, 0, -1]) cylinder(h = thickness + 2, d = bore);
    translate([length / 2, 0, 0]) cube([length, jaw_gap, thickness + 2], center = true);
  }
}
color([0.22, 0.55, 0.62]) robot_gripper();`;

function definition(id: string, name: string, source: string, material: string): PartDefinition {
  return {
    id,
    name,
    source,
    params: parseParameters(source),
    material: MATERIALS[material],
    materialMode: "override",
    locked: false,
    revision: 1,
  };
}

function instance(
  id: string,
  definitionId: string,
  name: string,
  position: Vec3,
): PartInstance {
  const transform = identityTransform();
  transform.position = position;
  return {
    id,
    definitionId,
    name,
    parentId: null,
    transform,
    visible: true,
    locked: false,
    suppressed: false,
    revision: 1,
  };
}

export function createRobotArmStudy(): CadDocument {
  const document = createEmptyDocument("2-link robot arm");
  document.definitions = [
    definition("def-arm-base", "Robot base", baseSource, "base"),
    definition("def-arm-upper", "Upper arm", armSource, "arm"),
    definition("def-arm-gripper", "Gripper", gripperSource, "gripper"),
  ];
  document.instances = [
    instance("inst-arm-base", "def-arm-base", "Robot base", [0, 0, 0]),
    instance("inst-arm-upper", "def-arm-upper", "Upper arm", [0, 0, 50]),
    instance("inst-arm-gripper", "def-arm-gripper", "Gripper", [120, 0, 50]),
  ];
  document.drivers = [
    {
      id: "drv-arm-shoulder",
      name: "shoulder_angle",
      value: 0,
      min: -90,
      max: 90,
      step: 1,
      unit: "deg",
      revision: 1,
    },
    {
      id: "drv-arm-elbow",
      name: "elbow_angle",
      value: 0,
      min: -120,
      max: 120,
      step: 1,
      unit: "deg",
      revision: 1,
    },
  ];
  document.joints = [
    {
      id: "joint-arm-shoulder",
      name: "shoulder_joint",
      type: "revolute",
      enabled: true,
      parentInstanceId: "inst-arm-base",
      childInstanceId: "inst-arm-upper",
      origin: [0, 0, 50],
      axis: [0, 0, 1],
      limits: [-90, 90],
      driverId: "drv-arm-shoulder",
      expression: "shoulder_angle",
      revision: 1,
    },
    {
      id: "joint-arm-elbow",
      name: "elbow_joint",
      type: "revolute",
      enabled: true,
      parentInstanceId: "inst-arm-upper",
      childInstanceId: "inst-arm-gripper",
      origin: [120, 0, 50],
      axis: [0, 0, 1],
      limits: [-120, 120],
      driverId: "drv-arm-elbow",
      expression: "elbow_angle",
      revision: 1,
    },
  ];
  return document;
}
