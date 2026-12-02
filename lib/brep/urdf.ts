import {
  assemblyKinematics,
  type BrepKinematics,
  type BrepKinematicsJoint,
} from "./kinematics";
import { subassemblyPathLabel } from "./subassemblies";
import {
  IDENTITY_QUAT,
  quatFromAxisAngle,
  quatMultiply,
  quatNormalize,
  quatRotate,
  quatToEulerXYZ,
  vecAdd,
  vecNormalize,
  vecScale,
  vecSub,
  type Quat,
  type Vec3,
} from "./transform";
import type { BrepFeature } from "./features";

export const DEFAULT_URDF_EFFORT = 10;
export const DEFAULT_URDF_VELOCITY = 1;

export type BrepUrdfOptions = {
  name?: string;
  effort?: number;
  velocity?: number;
};

export type BrepUrdfResult =
  | { ok: true; xml: string; warnings: string[] }
  | { ok: false; error: string };

type Pose = { position: Vec3; rotation: [number, number, number, number] };

type MovableJoint = {
  source: BrepKinematicsJoint;
  zeroRotation: Quat;
  axisChild: Vec3;
  origin: Vec3;
};

const DEG = Math.PI / 180;

function number(value: number, digits = 6): string {
  const safe = Math.abs(value) < 1e-9 ? 0 : value;
  return Number(safe.toFixed(digits)).toString();
}

function metres(value: number): number {
  return value / 1000;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function uniqueName(raw: string, fallback: string, used: Set<string>): string {
  let base = raw
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9_.-]+/g, "_")
    .replace(/^[._-]+|[._-]+$/g, "");
  if (!base || /^[0-9]/.test(base)) base = `${fallback}_${base || "body"}`;
  let candidate = base;
  let suffix = 2;
  while (used.has(candidate)) {
    candidate = `${base}_${suffix}`;
    suffix += 1;
  }
  used.add(candidate);
  return candidate;
}

function inverse(q: Quat): Quat {
  return [-q[0], -q[1], -q[2], q[3]];
}

function rotate(q: Quat, value: Vec3): Vec3 {
  return quatRotate(quatNormalize(q), value);
}

function worldPoint(pose: Pose, point: Vec3): Vec3 {
  return vecAdd(pose.position, rotate(pose.rotation as Quat, point));
}

function rpy(q: Quat): Vec3 {
  return quatToEulerXYZ(quatNormalize(q)).map((value) => value * DEG) as Vec3;
}

function geometry(body: BrepKinematics["bodies"][number], warnings: string[]): string {
  if (body.shape === "cylinder") {
    return `<cylinder radius="${number(metres(body.width / 2))}" length="${number(metres(body.height))}"/>`;
  }
  if (body.shape === "step") {
    warnings.push(`Body ${body.id} is an imported STEP; its URDF visual uses the declared ${body.width} × ${body.depth} × ${body.height} mm bounds.`);
  }
  if (body.bore > 0) {
    warnings.push(`Body ${body.id} has a ${body.bore} mm bore that the URDF primitive does not represent.`);
  }
  return `<box size="${number(metres(body.width))} ${number(metres(body.depth))} ${number(metres(body.height))}"/>`;
}

function linkXml(
  body: BrepKinematics["bodies"][number],
  linkName: string,
  frameOffset: Vec3,
  warnings: string[],
): string {
  const origin = vecScale(frameOffset, -0.001);
  const primitive = geometry(body, warnings);
  return [
    `  <link name="${escapeXml(linkName)}">`,
    "    <visual>",
    `      <origin xyz="${number(origin[0])} ${number(origin[1])} ${number(origin[2])}" rpy="0 0 0"/>`,
    `      <geometry>${primitive}</geometry>`,
    '      <material name="cadgo_body"/>',
    "    </visual>",
    "    <collision>",
    `      <origin xyz="${number(origin[0])} ${number(origin[1])} ${number(origin[2])}" rpy="0 0 0"/>`,
    `      <geometry>${primitive}</geometry>`,
    "    </collision>",
    "  </link>",
  ].join("\n");
}

function jointXml(
  name: string,
  type: "revolute" | "prismatic" | "fixed",
  parent: string,
  child: string,
  origin: Vec3,
  rotation: Quat,
  axis: Vec3 | null,
  limit: { lower: number; upper: number } | null,
  effort: number,
  velocity: number,
): string {
  const angles = rpy(rotation);
  const lines = [
    `  <joint name="${escapeXml(name)}" type="${type}">`,
    `    <parent link="${escapeXml(parent)}"/>`,
    `    <child link="${escapeXml(child)}"/>`,
    `    <origin xyz="${number(origin[0])} ${number(origin[1])} ${number(origin[2])}" rpy="${number(angles[0])} ${number(angles[1])} ${number(angles[2])}"/>`,
  ];
  if (type !== "fixed") {
    lines.push(`    <axis xyz="${number(axis?.[0] ?? 0)} ${number(axis?.[1] ?? 0)} ${number(axis?.[2] ?? 1)}"/>`);
    if (!limit) throw new Error(`Joint ${name} has no limits.`);
    lines.push(
      `    <limit lower="${number(limit.lower)}" upper="${number(limit.upper)}" effort="${number(effort)}" velocity="${number(velocity)}"/>`,
    );
  }
  lines.push("  </joint>");
  return lines.join("\n");
}

function checkedOptions(options: BrepUrdfOptions): { effort: number; velocity: number } | null {
  const effort = options.effort ?? DEFAULT_URDF_EFFORT;
  const velocity = options.velocity ?? DEFAULT_URDF_VELOCITY;
  if (!Number.isFinite(effort) || effort <= 0) return null;
  if (!Number.isFinite(velocity) || velocity <= 0) return null;
  return { effort, velocity };
}

/**
 * Render a URDF tree from the existing cadgo-kinematics/1 metadata.
 * URDF uses metres and radians; the source metadata uses millimetres and degrees.
 */
export function assemblyUrdf(
  features: BrepFeature[] | null,
  options: BrepUrdfOptions = {},
): BrepUrdfResult {
  const kinematics = assemblyKinematics(features);
  if (!kinematics) return { ok: false, error: "Add a solved assembly with revolute or slider joints before exporting URDF." };
  const settings = checkedOptions(options);
  if (!settings) return { ok: false, error: "URDF effort and velocity must be positive numbers." };

  const warnings: string[] = [];
  const usedLinks = new Set<string>();
  const usedJoints = new Set<string>();
  const linkNames = new Map<string, string>();
  const groups = kinematics.groups;
  const groupLinkNames = new Map<string, string>();
  const orderedGroups = [...groups].sort(
    (left, right) =>
      subassemblyPathLabel(left.id, groups).split("/").length -
      subassemblyPathLabel(right.id, groups).split("/").length,
  );
  for (const group of orderedGroups) {
    const path = subassemblyPathLabel(group.id, groups).replace(/\//g, "__");
    groupLinkNames.set(group.id, uniqueName(`group_${path}`, "group", usedLinks));
  }
  for (const body of kinematics.bodies) {
    const prefix = body.groupPath ? `${body.groupPath.replace(/\//g, "__")}__` : "";
    linkNames.set(body.id, uniqueName(`${prefix}${body.id}`, "link", usedLinks));
  }
  const linkName = (id: string) => linkNames.get(id) ?? uniqueName(id, "link", usedLinks);
  const root = kinematics.bodies[0].id;
  const poses = new Map<string, Pose>(
    Object.entries(kinematics.builtPose).map(([id, pose]) => [
      id,
      { position: pose.position, rotation: pose.rotation },
    ]),
  );
  // The URDF root frame is the first body's centre. Its global CAD translation
  // only places the robot in the scene, so it does not affect relative joints.
  const mates = kinematics.mates;
  type Mate = (typeof mates)[number];
  const frameOffsets = new Map<string, Vec3>([[root, [0, 0, 0]]]);
  const movable = new Map<string, MovableJoint>();
  const fixedJoints: Array<{
    name: string;
    parent: string;
    child: string;
    origin: Vec3;
    rotation: Quat;
    groupPath: string;
  }> = [];
  const connected = new Set<string>([root]);
  const usedMates = new Set<number>();
  const adjacency = new Map<string, Array<{ other: string; mate: Mate }>>();
  for (const mate of mates) {
    if (!adjacency.has(mate.a)) adjacency.set(mate.a, []);
    if (!adjacency.has(mate.b)) adjacency.set(mate.b, []);
    adjacency.get(mate.a)!.push({ other: mate.b, mate });
    adjacency.get(mate.b)!.push({ other: mate.a, mate });
  }
  const jointByPair = new Map<string, BrepKinematicsJoint>();
  for (const joint of kinematics.joints) {
    jointByPair.set(`${joint.parent}\u0000${joint.child}`, joint);
  }

  const queue = [root];
  while (queue.length) {
    const parent = queue.shift()!;
    const parentPose = poses.get(parent);
    const parentOffset = frameOffsets.get(parent) ?? [0, 0, 0];
    if (!parentPose) continue;
    const entries = [...(adjacency.get(parent) ?? [])].sort(
      (left, right) =>
        Number(Boolean(jointByPair.get(`${parent}\u0000${right.other}`))) -
        Number(Boolean(jointByPair.get(`${parent}\u0000${left.other}`))),
    );
    for (const entry of entries) {
      const child = entry.other;
      if (connected.has(child)) continue;
      const childPose = poses.get(child);
      if (!childPose) continue;
      const joint = jointByPair.get(`${parent}\u0000${child}`);
      if (joint) {
        const parentAnchor = joint.origin;
        const hingeWorld = worldPoint(parentPose, parentAnchor);
        const childAnchor = rotate(inverse(childPose.rotation), vecSub(hingeWorld, childPose.position));
        const relative = quatNormalize(
          quatMultiply(inverse(parentPose.rotation), childPose.rotation),
        );
        const zeroRotation =
          joint.type === "revolute"
            ? quatNormalize(quatMultiply(quatFromAxisAngle(joint.axis, -joint.value), relative))
            : relative;
        const axisChild = vecNormalize(rotate(inverse(zeroRotation), joint.axis));
        frameOffsets.set(child, childAnchor);
        movable.set(joint.name, {
          source: joint,
          zeroRotation,
          axisChild,
          origin: vecSub(parentAnchor, parentOffset),
        });
        usedMates.add(joint.mateIndex);
      } else {
        const inverseParent = inverse(parentPose.rotation);
        const local = rotate(inverseParent, vecSub(childPose.position, parentPose.position));
        const childBody = kinematics.bodies.find((body) => body.id === child);
        const groupId = entry.mate.group ?? childBody?.group ?? "";
        const groupPath = subassemblyPathLabel(groupId, groups);
        const prefix = groupPath ? `${groupPath.replace(/\//g, "__")}__` : "";
        fixedJoints.push({
          name: uniqueName(`${prefix}fixed_${child}`, "fixed", usedJoints),
          parent,
          child,
          origin: vecSub(local, parentOffset),
          rotation: quatNormalize(quatMultiply(inverseParent, childPose.rotation)),
          groupPath,
        });
        frameOffsets.set(child, [0, 0, 0]);
        usedMates.add(entry.mate.index);
      }
      connected.add(child);
      queue.push(child);
    }
  }

  for (const body of kinematics.bodies) {
    if (connected.has(body.id)) continue;
    const childPose = poses.get(body.id);
    const rootPose = poses.get(root);
    if (!childPose || !rootPose) continue;
    const inverseRoot = inverse(rootPose.rotation);
    const groupPath = body.groupPath;
    const prefix = groupPath ? `${groupPath.replace(/\//g, "__")}__` : "";
    fixedJoints.push({
      name: uniqueName(`${prefix}fixed_${body.id}`, "fixed", usedJoints),
      parent: root,
      child: body.id,
      origin: rotate(inverseRoot, vecSub(childPose.position, rootPose.position)),
      rotation: quatNormalize(quatMultiply(inverseRoot, childPose.rotation)),
      groupPath,
    });
    frameOffsets.set(body.id, [0, 0, 0]);
    connected.add(body.id);
    warnings.push(`Body ${body.id} had no mate connection and was fixed to the root.`);
  }

  for (const joint of kinematics.joints) {
    if (!usedMates.has(joint.mateIndex)) {
      warnings.push(`Joint ${joint.name} closes a loop and was omitted from the URDF tree.`);
    }
  }
  const omitted = mates.length - usedMates.size;
  if (omitted > 0) {
    warnings.push(`${omitted} redundant or loop-closing mate(s) were omitted from the URDF tree.`);
  }

  const lines: string[] = [
    '<?xml version="1.0" encoding="utf-8"?>',
    "<!-- Generated by Cadgo from cadgo-kinematics/1. Units: metres, radians. -->",
    `<robot name="${escapeXml(options.name?.trim() || "cadgo_assembly")}">`,
    '  <material name="cadgo_body">',
    '    <color rgba="0.36 0.49 0.65 1"/>',
    "  </material>",
  ];
  for (const group of orderedGroups) {
    const groupLink = groupLinkNames.get(group.id)!;
    const path = subassemblyPathLabel(group.id, groups);
    lines.push(`  <!-- cadgo subassembly: ${path} · ${group.name} -->`);
    lines.push(`  <link name="${escapeXml(groupLink)}"/>`);
  }
  for (const group of orderedGroups) {
    const groupLink = groupLinkNames.get(group.id)!;
    const parentLink = group.parent ? groupLinkNames.get(group.parent)! : linkName(root);
    const path = subassemblyPathLabel(group.id, groups).replace(/\//g, "__");
    lines.push(
      jointXml(
        uniqueName(`group_${path}_mount`, "group_joint", usedJoints),
        "fixed",
        parentLink,
        groupLink,
        [0, 0, 0],
        [...IDENTITY_QUAT] as Quat,
        null,
        null,
        settings.effort,
        settings.velocity,
      ),
    );
  }
  for (const body of kinematics.bodies) {
    const label = body.groupPath ? ` · subassembly: ${body.groupPath}` : "";
    lines.push(`  <!-- cadgo body: ${body.id}${label} -->`);
    lines.push(linkXml(body, linkName(body.id), frameOffsets.get(body.id) ?? [0, 0, 0], warnings));
  }
  for (const joint of movable.values()) {
    const source = joint.source;
    if (!source.limits || source.limits.lower === null || source.limits.upper === null) {
      return {
        ok: false,
        error: `Joint ${source.name} needs both min and max limits before URDF export.`,
      };
    }
    const scale = source.type === "revolute" ? DEG : 0.001;
    const prefix = source.groupPath ? `${source.groupPath.replace(/\//g, "__")}__` : "";
    lines.push(`  <!-- cadgo joint: ${source.name}${source.groupPath ? ` · subassembly: ${source.groupPath}` : ""} -->`);
    lines.push(
      jointXml(
        uniqueName(`${prefix}${source.name}`, "joint", usedJoints),
        source.type,
        linkName(source.parent),
        linkName(source.child),
        vecScale(joint.origin, 0.001),
        joint.zeroRotation,
        joint.axisChild,
        { lower: source.limits.lower * scale, upper: source.limits.upper * scale },
        settings.effort,
        settings.velocity,
      ),
    );
  }
  for (const joint of fixedJoints) {
    lines.push(`  <!-- cadgo fixed joint: ${joint.child}${joint.groupPath ? ` · subassembly: ${joint.groupPath}` : ""} -->`);
    lines.push(
      jointXml(
        joint.name,
        "fixed",
        linkName(joint.parent),
        linkName(joint.child),
        vecScale(joint.origin, 0.001),
        joint.rotation,
        null,
        null,
        settings.effort,
        settings.velocity,
      ),
    );
  }
  lines.push("</robot>", "");
  return { ok: true, xml: lines.join("\n"), warnings: [...new Set(warnings)] };
}
