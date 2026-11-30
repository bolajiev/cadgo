import { Matrix4, Quaternion, Vector3 } from "three";
import { strToU8, zipSync } from "fflate";
import type { CadDocument, Joint } from "../document/types";
import type { CompiledVariant } from "../compile/types";
import { groupMatrix, instanceMatrix, instanceStl } from "./geometry";
import { safeFileName } from "./bundle";
import { resolvePlacedMaterial } from "./material";

export type UrdfOptions = {
  /** ROS package name. Defaults to a sanitised document name. */
  packageName?: string;
};

export type UrdfResult = {
  buffer: Uint8Array;
  urdf: string;
  packageXml: string;
  warnings: string[];
  meshCount: number;
};

type Frame = {
  world: Matrix4;
  rigid: Matrix4;
};

function rigid(matrix: Matrix4): Matrix4 {
  const position = new Vector3();
  const quaternion = new Quaternion();
  const scale = new Vector3();
  matrix.decompose(position, quaternion, scale);
  return new Matrix4().compose(position, quaternion, new Vector3(1, 1, 1));
}

function round(value: number): string {
  const rounded = Math.abs(value) < 0.0000005 ? 0 : Math.round(value * 1e6) / 1e6;
  return String(rounded);
}

function xyz(matrix: Matrix4): string {
  const value = new Vector3().setFromMatrixPosition(matrix);
  return `${round(value.x)} ${round(value.y)} ${round(value.z)}`;
}

function rpy(matrix: Matrix4): string {
  const e = new Matrix4().extractRotation(matrix).elements;
  const pitch = Math.asin(Math.max(-1, Math.min(1, -e[2])));
  const roll = Math.atan2(e[6], e[10]);
  const yaw = Math.atan2(e[1], e[0]);
  const degrees = (angle: number) => (angle * 180) / Math.PI;
  return `${round(degrees(roll))} ${round(degrees(pitch))} ${round(degrees(yaw))}`;
}

function axisText(value: Vector3): string {
  return `${round(value.x)} ${round(value.y)} ${round(value.z)}`;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function rosName(value: string, fallback: string): string {
  const base = value
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 44) || fallback;
  return /^[a-z]/.test(base) ? base : `${fallback}_${base}`;
}

function uniqueName(value: string, used: Set<string>, fallback: string): string {
  const base = rosName(value, fallback);
  let name = base;
  let index = 2;
  while (used.has(name)) {
    name = `${base}_${index}`;
    index += 1;
  }
  used.add(name);
  return name;
}

function colorRgba(color: string, opacity: number): string {
  const hex = color.replace("#", "");
  const size = hex.length === 3 ? 1 : 2;
  const channels = [0, 1, 2].map((index) => {
    const value = hex.slice(index * size, index * size + size);
    const channel = Number.parseInt(value.length === 1 ? `${value}${value}` : value, 16);
    return Number.isFinite(channel) ? channel / 255 : 1;
  });
  const alpha = Number.isFinite(opacity) ? Math.max(0, Math.min(1, opacity)) : 1;
  return `${round(channels[0])} ${round(channels[1])} ${round(channels[2])} ${round(alpha)}`;
}

function driverFor(document: CadDocument, joint: Joint) {
  const driverId = "driverId" in joint ? joint.driverId : undefined;
  return driverId ? document.drivers.find((driver) => driver.id === driverId) : undefined;
}

function limitsFor(document: CadDocument, joint: Joint): [number, number] | null {
  const limits = "limits" in joint ? joint.limits : undefined;
  if (limits) return [limits[0], limits[1]];
  const driver = driverFor(document, joint);
  if (driver) return [driver.min, driver.max];
  return null;
}

function motionJoint(joint: Joint): boolean {
  return joint.type === "revolute" || joint.type === "prismatic";
}

/**
 * Convert the assembly graph into a practical URDF package. Link frames are
 * placed at the rest pose. A movable joint's frame is the joint pivot, and its
 * mesh is baked into that frame; a group becomes a visual-less link so a group
 * joint can carry a subassembly. Link joints become fixed joints with a warning.
 */
export function buildUrdfBundle(
  document: CadDocument,
  variants: Record<string, CompiledVariant>,
  instanceVariants: Record<string, CompiledVariant> = {},
  options: UrdfOptions = {},
): UrdfResult {
  const warnings: string[] = [];
  const attachments = new Map<string, Uint8Array>();
  const usedNames = new Set<string>(["base_link"]);
  const linkNames = new Map<string, string>();
  const jointByChild = new Map<string, Joint>();
  const packageName = rosName(options.packageName ?? document.name, "cadgo_robot");

  for (const joint of document.joints) {
    const child = joint.childInstanceId ?? ("childGroupId" in joint ? joint.childGroupId : undefined);
    if (!child) continue;
    if (jointByChild.has(child)) {
      warnings.push(`Node ${child} has more than one joint; only the first is exported.`);
      continue;
    }
    jointByChild.set(child, joint);
  }

  const groupNames = new Map<string, string>();
  for (const group of document.groups) {
    groupNames.set(group.id, uniqueName(group.name, usedNames, "group"));
  }
  const instanceNames = new Map<string, string>();
  for (const instance of document.instances) {
    instanceNames.set(instance.id, uniqueName(instance.name, usedNames, "part"));
  }

  const groupFrames = new Map<string, Frame>();
  for (const group of document.groups) {
    const world = groupMatrix(document, group.id);
    groupFrames.set(group.id, { world, rigid: rigid(world) });
  }
  const instanceFrames = new Map<string, Frame>();
  for (const instance of document.instances) {
    const world = instanceMatrix(document, instance);
    instanceFrames.set(instance.id, { world, rigid: rigid(world) });
  }

  const frames = new Map<string, Matrix4>();
  const frameFor = (id: string, world: Frame, joint?: Joint): Matrix4 => {
    if (!joint || !motionJoint(joint) || !("origin" in joint)) return world.rigid;
    const quaternion = new Quaternion().setFromRotationMatrix(world.rigid);
    return new Matrix4().compose(new Vector3(...joint.origin), quaternion, new Vector3(1, 1, 1));
  };
  for (const group of document.groups) {
    const frame = groupFrames.get(group.id);
    if (!frame) continue;
    frames.set(group.id, frameFor(group.id, frame, jointByChild.get(group.id)));
  }
  for (const instance of document.instances) {
    const frame = instanceFrames.get(instance.id);
    if (!frame) continue;
    frames.set(instance.id, frameFor(instance.id, frame, jointByChild.get(instance.id)));
  }

  const usesBase = new Set<string>();
  const linkFor = (id: string): string => instanceNames.get(id) ?? groupNames.get(id) ?? "base_link";

  const parentFor = (id: string): { parent: string; joint?: Joint } => {
    const joint = jointByChild.get(id);
    if (joint) {
      if (!document.instances.some((item) => item.id === joint.parentInstanceId)) {
        warnings.push(`Joint ${joint.name} has a missing parent instance; attached to base_link.`);
        return { parent: "base_link" };
      }
      return { parent: linkFor(joint.parentInstanceId), joint };
    }
    const group = document.groups.find((item) => item.id === id);
    if (group?.parentId) return { parent: linkFor(group.parentId) };
    const instance = document.instances.find((item) => item.id === id);
    if (instance?.parentId) return { parent: linkFor(instance.parentId) };
    return { parent: "base_link" };
  };

  const jointsXml: string[] = [];
  const fixedJoint = (parent: string, child: string, relative: Matrix4) => {
    if (parent === child) {
      warnings.push(`Skipped a fixed joint with the same parent and child: ${child}.`);
      return;
    }
    const name = uniqueName(`${child}_fixed`, usedNames, "joint");
    jointsXml.push(
      [
        `  <joint name="${escapeXml(name)}" type="fixed">`,
        `    <parent link="${escapeXml(parent)}"/>`,
        `    <child link="${escapeXml(child)}"/>`,
        `    <origin xyz="${xyz(relative)}" rpy="${rpy(relative)}"/>`,
        `  </joint>`,
      ].join("\n"),
    );
  };

  for (const group of document.groups) {
    const child = linkFor(group.id);
    const { parent, joint } = parentFor(group.id);
    const parentFrame = parent === "base_link" ? new Matrix4() : frames.get(
      document.instances.find((item) => linkFor(item.id) === parent)?.id ??
        document.groups.find((item) => linkFor(item.id) === parent)?.id ??
        "",
    ) ?? new Matrix4();
    const relative = parentFrame.clone().invert().multiply(frames.get(group.id) ?? new Matrix4());
    if (joint && motionJoint(joint)) {
      // A movable group joint is emitted below with its own limits and axis.
      continue;
    }
    fixedJoint(parent, child, relative);
  }

  const linksXml: string[] = ['  <link name="base_link"/>'];
  let meshCount = 0;
  for (const instance of document.instances) {
    const link = linkFor(instance.id);
    const world = instanceFrames.get(instance.id)?.world;
    const frame = frames.get(instance.id);
    if (!world || !frame) continue;
    const variant = instanceVariants[instance.id] ?? variants[instance.definitionId];
    const definition = document.definitions.find((item) => item.id === instance.definitionId);
    let visual = "";
    if (variant) {
      const content = frame.clone().invert().multiply(world);
      const file = `meshes/${safeFileName(instance.name)}-${safeFileName(instance.id)}.stl`;
      const material = resolvePlacedMaterial(
        definition?.material,
        definition?.materialMode,
        instance.material,
        instance.materialMode,
      );
      meshCount += 1;
      const mesh = instanceStl(variant, content);
      attachments.set(file, mesh);
      visual = [
        `    <visual>`,
        `      <origin xyz="0 0 0" rpy="0 0 0"/>`,
        `      <geometry><mesh filename="package://${escapeXml(packageName)}/${file}"/></geometry>`,
        `      <material name="mat_${escapeXml(link)}">`,
        `        <color rgba="${colorRgba(material.color, material.opacity)}"/>`,
        `      </material>`,
        `    </visual>`,
        `    <collision>`,
        `      <origin xyz="0 0 0" rpy="0 0 0"/>`,
        `      <geometry><mesh filename="package://${escapeXml(packageName)}/${file}"/></geometry>`,
        `    </collision>`,
      ].join("\n");
    } else {
      warnings.push(`No compiled mesh for ${instance.name}; the URDF link has no visual.`);
    }
    linksXml.push(
      [`  <link name="${escapeXml(link)}">`, visual, `  </link>`].filter(Boolean).join("\n"),
    );
  }
  for (const group of document.groups) {
    const link = linkFor(group.id);
    linksXml.push(`  <link name="${escapeXml(link)}"/>`);
  }

  for (const instance of document.instances) {
    const child = linkFor(instance.id);
    const { parent, joint } = parentFor(instance.id);
    if (!joint) {
      const parentFrame = parent === "base_link" ? new Matrix4() : frames.get(
        document.instances.find((item) => linkFor(item.id) === parent)?.id ??
          document.groups.find((item) => linkFor(item.id) === parent)?.id ??
          "",
      ) ?? new Matrix4();
      const relative = parentFrame.clone().invert().multiply(frames.get(instance.id) ?? new Matrix4());
      fixedJoint(parent, child, relative);
      continue;
    }
    const parentFrame = parent === "base_link" ? new Matrix4() : frames.get(
      document.instances.find((item) => linkFor(item.id) === parent)?.id ??
        document.groups.find((item) => linkFor(item.id) === parent)?.id ??
        "",
    ) ?? new Matrix4();
    const relative = parentFrame.clone().invert().multiply(frames.get(instance.id) ?? new Matrix4());
    if (joint.type === "link") {
      warnings.push(`Link joint ${joint.name} is exported as a fixed joint; URDF has no length actuator.`);
      fixedJoint(parent, child, relative);
      continue;
    }
    const limits = limitsFor(document, joint);
    const isRevolute = joint.type === "revolute";
    const type = isRevolute ? (limits ? "revolute" : "continuous") : "prismatic";
    if (!limits && !isRevolute) {
      warnings.push(`Prismatic joint ${joint.name} has no limits; lower and upper are 0.`);
    }
    const axis = new Vector3(...joint.axis);
    if (axis.lengthSq() < 0.0000001) {
      axis.set(1, 0, 0);
      warnings.push(`Joint ${joint.name} has a zero axis; using X.`);
    }
    axis.normalize();
    const frameRotation = new Quaternion().setFromRotationMatrix(
      new Matrix4().extractRotation(frames.get(instance.id) ?? new Matrix4()),
    );
    axis.applyQuaternion(frameRotation.invert());
    const name = uniqueName(joint.name, usedNames, "joint");
    const limit = limits
      ? `    <limit lower="${round(limits[0])}" upper="${round(limits[1])}" effort="0" velocity="0"/>\n`
      : isRevolute
        ? `    <limit effort="0" velocity="0"/>\n`
        : `    <limit lower="0" upper="0" effort="0" velocity="0"/>\n`;
    jointsXml.push(
      [
        `  <joint name="${escapeXml(name)}" type="${type}">`,
        `    <parent link="${escapeXml(parent)}"/>`,
        `    <child link="${escapeXml(child)}"/>`,
        `    <origin xyz="${xyz(relative)}" rpy="${rpy(relative)}"/>`,
        `    <axis xyz="${axisText(axis)}"/>`,
        limit.trimEnd(),
        `  </joint>`,
      ].join("\n"),
    );
  }

  // A group joint is attached after the group loop so the group link exists.
  for (const joint of document.joints) {
    if (!("childGroupId" in joint) || !joint.childGroupId || !motionJoint(joint)) continue;
    const child = linkFor(joint.childGroupId);
    const { parent } = parentFor(joint.childGroupId);
    const parentFrame = parent === "base_link" ? new Matrix4() : frames.get(
      document.instances.find((item) => linkFor(item.id) === parent)?.id ??
        document.groups.find((item) => linkFor(item.id) === parent)?.id ??
        "",
    ) ?? new Matrix4();
    const relative = parentFrame.clone().invert().multiply(frames.get(joint.childGroupId) ?? new Matrix4());
    const limits = limitsFor(document, joint);
    const isRevolute = joint.type === "revolute";
    const type = isRevolute ? (limits ? "revolute" : "continuous") : "prismatic";
    const axis = new Vector3(...joint.axis);
    if (axis.lengthSq() < 0.0000001) {
      axis.set(1, 0, 0);
      warnings.push(`Joint ${joint.name} has a zero axis; using X.`);
    }
    axis.normalize();
    const frameRotation = new Quaternion().setFromRotationMatrix(
      new Matrix4().extractRotation(frames.get(joint.childGroupId) ?? new Matrix4()),
    );
    axis.applyQuaternion(frameRotation.invert());
    const name = uniqueName(joint.name, usedNames, "joint");
    const limit = limits
      ? `    <limit lower="${round(limits[0])}" upper="${round(limits[1])}" effort="0" velocity="0"/>\n`
      : isRevolute
        ? `    <limit effort="0" velocity="0"/>\n`
        : `    <limit lower="0" upper="0" effort="0" velocity="0"/>\n`;
    jointsXml.push(
      [
        `  <joint name="${escapeXml(name)}" type="${type}">`,
        `    <parent link="${escapeXml(parent)}"/>`,
        `    <child link="${escapeXml(child)}"/>`,
        `    <origin xyz="${xyz(relative)}" rpy="${rpy(relative)}"/>`,
        `    <axis xyz="${axisText(axis)}"/>`,
        limit.trimEnd(),
        `  </joint>`,
      ].join("\n"),
    );
  }

  const robotName = rosName(document.name, "cadgo_robot");
  const urdf = [
    '<?xml version="1.0"?>',
    `<robot name="${escapeXml(robotName)}">`,
    ...linksXml,
    ...jointsXml,
    "</robot>",
    "",
  ].join("\n");
  const packageXml = [
    '<?xml version="1.0"?>',
    '<package format="3">',
    `  <name>${escapeXml(packageName)}</name>`,
    "  <version>0.1.0</version>",
    `  <description>${escapeXml(document.name)} exported from Cadgo</description>`,
    '  <maintainer email="cadgo@localhost">Cadgo</maintainer>',
    "  <license>GPL-3.0-only</license>",
    "</package>",
    "",
  ].join("\n");
  const readme = [
    "Cadgo URDF export",
    "",
    `Document: ${document.name}`,
    `Package: ${packageName}`,
    `Links: ${document.instances.length + document.groups.length + 1}`,
    `Joints: ${document.joints.length}`,
    `Meshes: ${meshCount}`,
    "",
    "Meshes are millimetres in each link frame. Start from the rest pose.",
    `Extract this archive into a ROS package folder named "${packageName}" so package:// paths resolve.`,
    "The URDF has no inertial data and uses effort=0, velocity=0; add real actuator data in your robot description.",
    "Link joints are exported as fixed joints. Group links have no visual mesh.",
    "This is a research preview, not a validated robot model.",
    "",
    ...warnings.map((warning) => `WARN: ${warning}`),
    "",
  ].join("\n");

  const files: Record<string, Uint8Array> = {
    [`${packageName}.urdf`]: strToU8(urdf),
    "package.xml": strToU8(packageXml),
    "README.txt": strToU8(readme),
    "document.cadgo.json": strToU8(JSON.stringify(document, null, 2)),
  };
  for (const [file, data] of attachments) files[file] = data;
  return { buffer: zipSync(files, { level: 6 }), urdf, packageXml, warnings, meshCount };
}
