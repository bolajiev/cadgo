import { bodyFromValues, parseMates, solveMates, type AssemblyAnchor, type MateAnchor, type Vec3 } from "./mates";
import { quatRotate } from "./transform";
import type { BrepFeature } from "./features";

export type BrepMotionConfig = {
  mateIndex: number;
  from: number;
  to: number;
  period: number;
  playing: boolean;
};

export type BrepViewerMotion = {
  bodyId: string;
  axis: [number, number, number];
  from: number;
  to: number;
  period: number;
  builtOffset: number;
  label: string;
};

export function readMotionConfig(raw: unknown): BrepMotionConfig | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const mateIndex = Number(parsed.mateIndex);
    const from = Number(parsed.from);
    const to = Number(parsed.to);
    const period = Number(parsed.period);
    if (!Number.isInteger(mateIndex) || mateIndex < 0) return null;
    if (![from, to, period].every(Number.isFinite) || period <= 0) return null;
    return { mateIndex, from, to, period: Math.max(0.1, Math.min(60, period)), playing: parsed.playing === true };
  } catch {
    return null;
  }
}

function anchorAxis(anchor: MateAnchor): Vec3 | null {
  if (anchor.face?.kind === "cylinder" && anchor.face.axis) return anchor.face.axis;
  if (anchor.edge) return anchor.edge.direction;
  if (anchor.anchor === "axis") return [0, 0, 1];
  return null;
}

function namedAnchorAxis(anchor: AssemblyAnchor): Vec3 | null {
  return anchor === "axis" ? [0, 0, 1] : null;
}

export function viewerMotionFor(features: BrepFeature[] | null): BrepViewerMotion | null {
  if (!features?.length) return null;
  const matesFeature = features.find((feature) => feature.kind === "mates");
  if (!matesFeature) return null;
  const config = readMotionConfig(matesFeature.values.motion);
  if (!config?.playing) return null;
  const bodies = features
    .filter((feature) => feature.kind === "body")
    .map((feature) => bodyFromValues(String(feature.values.body_id ?? ""), feature.values))
    .filter((body): body is NonNullable<typeof body> => Boolean(body));
  if (bodies.length < 2) return null;
  const mates = parseMates(matesFeature.values.mates, bodies);
  if (!mates || !mates[config.mateIndex]) return null;
  const mate = mates[config.mateIndex];
  if (mate.type !== "slider") return null;
  const fixed = bodies[0].id;
  if (mate.b.body === fixed || mate.a.body !== fixed) return null;
  const solved = solveMates(bodies, mates);
  if (!solved.ok) return null;
  const fixedPlacement = solved.placements.get(fixed);
  if (!fixedPlacement) return null;
  const localAxis = anchorAxis(mate.a) ?? (mate.a.anchor ? namedAnchorAxis(mate.a.anchor) : null);
  if (!localAxis) return null;
  const axis = quatRotate(fixedPlacement.rotation, localAxis);
  const moving = mate.b.body;
  return {
    bodyId: moving,
    axis: [axis[0], axis[2], axis[1]],
    from: config.from,
    to: config.to,
    period: config.period,
    builtOffset: mate.offset,
    label: `${moving} · slider ${config.from}–${config.to} mm`,
  };
}
