import {
  anchorGeometry,
  bodyFromValues,
  parseMates,
  solveMates,
  type AssemblyBody,
  type AssemblyMate,
  type AssemblyPlacement,
  type Vec3,
} from "./mates";
import { readMotionConfig } from "./motion";
import { readSubassemblies, subassemblyPathLabel, type BrepSubassembly } from "./subassemblies";
import { vecNormalize } from "./transform";
import type { BrepFeature } from "./features";

export type BrepKinematicsJoint = {
  name: string;
  mateIndex: number;
  type: "revolute" | "prismatic";
  parent: string;
  child: string;
  origin: Vec3;
  axis: Vec3;
  value: number;
  unit: "deg" | "mm";
  limits: { lower: number | null; upper: number | null; unit: "deg" | "mm" } | null;
  group: string;
  groupPath: string;
};

export type BrepKinematics = {
  format: "cadgo-kinematics/1";
  generator: "cadgo";
  units: { length: "mm"; angle: "deg" };
  groups: Array<BrepSubassembly & { path: string }>;
  bodies: Array<{
    id: string;
    shape: AssemblyBody["shape"];
    width: number;
    depth: number;
    height: number;
    bore: number;
    file?: string;
    initial: Vec3;
    group: string;
    groupPath: string;
  }>;
  joints: BrepKinematicsJoint[];
  mates: Array<{
    index: number;
    type: AssemblyMate["type"];
    a: string;
    b: string;
    offset: number;
    min?: number;
    max?: number;
    group: string;
  }>;
  drivers: Array<{
    mateIndex: number;
    joint: string;
    from: number;
    to: number;
    period: number;
    unit: "deg" | "mm";
  }>;
  playback: {
    mode: "viewer-preview";
    stepExport: "static-pose";
    playing: boolean;
  };
  builtPose: Record<string, { position: Vec3; rotation: [number, number, number, number] }>;
};

function pose(placement: AssemblyPlacement) {
  return {
    position: [placement.x, placement.y, placement.z] as Vec3,
    rotation: [
      placement.rotation[0],
      placement.rotation[1],
      placement.rotation[2],
      placement.rotation[3],
    ] as [number, number, number, number],
  };
}

function jointFor(
  mates: AssemblyMate[],
  bodies: AssemblyBody[],
  groups: BrepSubassembly[],
): BrepKinematicsJoint[] {
  const byId = new Map(bodies.map((body) => [body.id, body]));
  const joints: BrepKinematicsJoint[] = [];
  const order = new Map(bodies.map((body, index) => [body.id, index]));
  mates.forEach((mate, mateIndex) => {
    if (mate.type !== "slider" && mate.type !== "revolute") return;
    // The body earlier in the timeline is closer to the fixed root.
    const aIndex = order.get(mate.a.body) ?? Number.MAX_SAFE_INTEGER;
    const bIndex = order.get(mate.b.body) ?? Number.MAX_SAFE_INTEGER;
    const parent = aIndex <= bIndex ? mate.a : mate.b;
    const child = parent === mate.a ? mate.b : mate.a;
    const parentBody = byId.get(parent.body);
    if (!parentBody) return;
    const anchor = anchorGeometry(parentBody, parent);
    if (!anchor || anchor.kind !== "axis") return;
    const unit: "deg" | "mm" = mate.type === "revolute" ? "deg" : "mm";
    const childBody = byId.get(child.body);
    const childGroup = childBody?.group ?? "";
    const limits =
      mate.min !== undefined || mate.max !== undefined
        ? { lower: mate.min ?? null, upper: mate.max ?? null, unit }
        : null;
    joints.push({
      name: `joint-${mateIndex + 1}-${mate.type}`,
      mateIndex,
      type: mate.type === "revolute" ? "revolute" : "prismatic",
      parent: parent.body,
      child: child.body,
      origin: [anchor.point[0], anchor.point[1], anchor.point[2]],
      axis: vecNormalize(anchor.normal),
      value: mate.offset,
      unit,
      limits,
      group: mate.group ?? childGroup,
      groupPath: subassemblyPathLabel(mate.group ?? childGroup, groups),
    });
  });
  return joints;
}

function driverUnit(mate: AssemblyMate | undefined): "deg" | "mm" {
  return mate?.type === "revolute" ? "deg" : "mm";
}

export function assemblyKinematics(features: BrepFeature[] | null): BrepKinematics | null {
  if (!features?.length) return null;
  const matesFeature = features.find((feature) => feature.kind === "mates");
  if (!matesFeature) return null;
  const bodies = features
    .filter((feature) => feature.kind === "body")
    .map((feature) => bodyFromValues(String(feature.values.body_id ?? ""), feature.values))
    .filter((body): body is AssemblyBody => Boolean(body));
  if (bodies.length < 2) return null;
  const mates = parseMates(matesFeature.values.mates, bodies);
  if (!mates?.length) return null;
  const solved = solveMates(bodies, mates);
  if (!solved.ok) return null;
  const groups = readSubassemblies(features);
  if (!groups) return null;
  const joints = jointFor(mates, bodies, groups);
  const config = readMotionConfig(matesFeature.values.motion);
  const drivers = (config?.drivers ?? [])
    .map((driver) => {
      const joint = joints.find((entry) => entry.mateIndex === driver.mateIndex);
      if (!joint) return null;
      const mate = mates[driver.mateIndex];
      return {
        mateIndex: driver.mateIndex,
        joint: joint.name,
        from: driver.from,
        to: driver.to,
        period: driver.period,
        unit: driverUnit(mate),
      };
    })
    .filter((driver): driver is NonNullable<typeof driver> => driver !== null);

  const builtPose: BrepKinematics["builtPose"] = {};
  for (const [id, placement] of solved.placements) builtPose[id] = pose(placement);

  return {
    format: "cadgo-kinematics/1",
    generator: "cadgo",
    units: { length: "mm", angle: "deg" },
    groups: groups.map((group) => ({
      ...group,
      path: subassemblyPathLabel(group.id, groups),
    })),
    bodies: bodies.map((body) => ({
      id: body.id,
      shape: body.shape,
      width: body.width,
      depth: body.depth,
      height: body.height,
      bore: body.bore,
      ...(body.file ? { file: body.file } : {}),
      initial: [body.x, body.y, body.z],
      group: body.group ?? "",
      groupPath: subassemblyPathLabel(body.group ?? "", groups),
    })),
    joints,
    mates: mates.map((mate, index) => ({
      index,
      type: mate.type,
      a: mate.a.body,
      b: mate.b.body,
      offset: mate.offset,
      ...(mate.min !== undefined ? { min: mate.min } : {}),
      ...(mate.max !== undefined ? { max: mate.max } : {}),
      group: mate.group ?? "",
    })),
    drivers,
    playback: {
      mode: "viewer-preview",
      stepExport: "static-pose",
      playing: config?.playing ?? false,
    },
    builtPose,
  };
}
