import {
  bodyFromValues,
  cyclicMateIndices,
  parseMates,
  solveMates,
  type AssemblyBody,
  type AssemblyMate,
  type AssemblyPlacement,
} from "./mates";
import { proxyCollisions, sweptProxyCollisions, type BrepProxyCollision } from "./collision";
import type { BrepFeature } from "./features";
import { readPhysicsConfig, type BrepPhysicsConfig } from "./physics";

export type BrepMotionDriver = {
  mateIndex: number;
  from: number;
  to: number;
  period: number;
};

export type BrepMotionKeyframeValue = {
  mateIndex: number;
  value: number;
};

export type BrepMotionKeyframe = {
  time: number;
  values: BrepMotionKeyframeValue[];
};

export type BrepCollisionPolicy = "reject" | "stop" | "ignore" | "replan";

export type BrepMotionConfig = {
  drivers?: BrepMotionDriver[];
  keyframes?: BrepMotionKeyframe[];
  duration?: number;
  loop?: boolean;
  collisionPolicy?: BrepCollisionPolicy;
  physics?: unknown;
  playing: boolean;
};

export type BrepViewerMotion = {
  bodies: AssemblyBody[];
  mates: AssemblyMate[];
  drivers: BrepMotionDriver[];
  keyframes: BrepMotionKeyframe[];
  duration: number;
  loop: boolean;
  collisionPolicy: BrepCollisionPolicy;
  physics?: BrepPhysicsConfig;
  built: Array<{ id: string; placement: AssemblyPlacement }>;
  label: string;
};

export type BrepMotionFrame = {
  placements: Map<string, AssemblyPlacement>;
  collisions: BrepProxyCollision[];
  time: number;
  blocked: boolean;
  swept: boolean;
};

const MAX_DRIVERS = 8;
const MAX_KEYFRAMES = 16;
const MAX_KEYFRAME_VALUES = 32;
const MIN_PERIOD = 0.2;
const MAX_PERIOD = 60;

function driverNumber(record: Record<string, unknown>, key: string): number | null {
  const value = Number(record[key]);
  return Number.isFinite(value) ? value : null;
}

function readDriver(raw: unknown): BrepMotionDriver | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const mateIndex = driverNumber(record, "mateIndex");
  const from = driverNumber(record, "from");
  const to = driverNumber(record, "to");
  const period = driverNumber(record, "period");
  if (mateIndex === null || !Number.isInteger(mateIndex) || mateIndex < 0) return null;
  if (from === null || to === null || period === null || period <= 0) return null;
  return {
    mateIndex,
    from,
    to,
    period: Math.min(MAX_PERIOD, Math.max(MIN_PERIOD, period)),
  };
}

function readKeyframe(raw: unknown): BrepMotionKeyframe | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const time = Number(record.time);
  if (!Number.isFinite(time) || time < 0) return null;
  if (!Array.isArray(record.values) || record.values.length < 1 || record.values.length > MAX_KEYFRAME_VALUES) {
    return null;
  }
  const values: BrepMotionKeyframeValue[] = [];
  const seen = new Set<number>();
  for (const entry of record.values) {
    if (!entry || typeof entry !== "object") return null;
    const valueRecord = entry as Record<string, unknown>;
    const mateIndex = Number(valueRecord.mateIndex);
    const value = Number(valueRecord.value);
    if (!Number.isInteger(mateIndex) || mateIndex < 0 || seen.has(mateIndex)) return null;
    if (!Number.isFinite(value)) return null;
    seen.add(mateIndex);
    values.push({ mateIndex, value });
  }
  return { time, values };
}

function readCollisionPolicy(raw: unknown): BrepCollisionPolicy {
  return raw === "stop" || raw === "ignore" || raw === "replan" ? raw : "reject";
}

export function readMotionConfig(raw: unknown): BrepMotionConfig | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const record = parsed as Record<string, unknown>;
  const playing = record.playing === true;
  const loop = record.loop !== false;
  const collisionPolicy = readCollisionPolicy(record.collisionPolicy);
  if (
    !Array.isArray(record.keyframes) &&
    !Array.isArray(record.drivers) &&
    record.playing === true &&
    record.physics &&
    typeof record.physics === "object" &&
    (record.physics as Record<string, unknown>).mode === "constrained"
  ) {
    const requested = Number(record.duration);
    return {
      drivers: [],
      keyframes: [],
      duration: Number.isFinite(requested) && requested > 0 ? requested : 4,
      loop,
      collisionPolicy,
      physics: record.physics,
      playing: true,
    };
  }
  if (Array.isArray(record.keyframes)) {
    if (record.keyframes.length < 1 || record.keyframes.length > MAX_KEYFRAMES) return null;
    const keyframes = record.keyframes.map(readKeyframe);
    if (keyframes.some((frame) => frame === null)) return null;
    const sorted = (keyframes as BrepMotionKeyframe[]).sort((left, right) => left.time - right.time);
    for (let index = 1; index < sorted.length; index += 1) {
      if (sorted[index].time <= sorted[index - 1].time) return null;
    }
    const lastTime = sorted[sorted.length - 1].time;
    const requested = Number(record.duration);
    const duration = Number.isFinite(requested) && requested > 0 ? Math.max(requested, lastTime, 0.1) : Math.max(lastTime, 1);
    return { keyframes: sorted, duration, loop, collisionPolicy, physics: record.physics, playing };
  }
  if (Array.isArray(record.drivers)) {
    if (record.drivers.length > MAX_DRIVERS) return null;
    const drivers = record.drivers.map(readDriver);
    if (drivers.some((driver) => driver === null)) return null;
    const duration = Math.max(
      ...(drivers as BrepMotionDriver[]).map((driver) => driver.period),
      1,
    );
    return { drivers: drivers as BrepMotionDriver[], duration, loop, collisionPolicy, physics: record.physics, playing };
  }
  // Legacy single-slider shape: {mateIndex, from, to, period, playing}.
  const driver = readDriver(record);
  return driver
    ? { drivers: [driver], duration: driver.period, loop, collisionPolicy, physics: record.physics, playing }
    : null;
}

export function motionDriverFor(mate: AssemblyMate, mateIndex: number): BrepMotionDriver {
  if (mate.type === "revolute") {
    return {
      mateIndex,
      from: mate.min ?? -90,
      to: mate.max ?? 90,
      period: 6,
    };
  }
  return {
    mateIndex,
    from: mate.min ?? mate.offset - 10,
    to: mate.max ?? mate.offset + 10,
    period: 4,
  };
}

function clampToLimits(mate: AssemblyMate, value: number): number {
  let result = value;
  if (mate.min !== undefined) result = Math.max(mate.min, result);
  if (mate.max !== undefined) result = Math.min(mate.max, result);
  return result;
}

function driverLabel(mate: AssemblyMate, driver: BrepMotionDriver): string {
  const unit = mate.type === "revolute" ? "°" : " mm";
  const from = clampToLimits(mate, driver.from);
  const to = clampToLimits(mate, driver.to);
  return `${mate.a.body}→${mate.b.body} ${from}–${to}${unit}`;
}

function isDrivenMate(mate: AssemblyMate): boolean {
  return mate.type === "slider" || mate.type === "revolute";
}

export function viewerMotionFor(features: BrepFeature[] | null): BrepViewerMotion | null {
  if (!features?.length) return null;
  const matesFeature = features.find((feature) => feature.kind === "mates");
  if (!matesFeature) return null;
  const config = readMotionConfig(matesFeature.values.motion);
  if (!config?.playing) return null;
  const hasKeyframes = Boolean(config.keyframes?.length);
  const hasDrivers = Boolean(config.drivers?.length);
  const physicsOnly = !hasKeyframes && !hasDrivers;
  if (!hasKeyframes && !hasDrivers) {
    const physics = config.physics && typeof config.physics === "object"
      ? (config.physics as Record<string, unknown>)
      : null;
    if (physics?.mode !== "constrained") return null;
  }
  const bodies = features
    .filter((feature) => feature.kind === "body")
    .map((feature) => bodyFromValues(String(feature.values.body_id ?? ""), feature.values))
    .filter((body): body is AssemblyBody => Boolean(body));
  if (bodies.length < 2) return null;
  const mates = parseMates(matesFeature.values.mates, bodies);
  if (!mates) return null;

  if (physicsOnly) {
    const solved = solveMates(bodies, mates);
    if (!solved.ok) return null;
    const built = [...solved.placements.entries()].map(([id, placement]) => ({ id, placement }));
    const physics = readPhysicsConfig(config.physics, bodies, mates);
    if (!physics) return null;
    return {
      bodies,
      mates,
      drivers: [],
      keyframes: [],
      duration: config.duration ?? 4,
      loop: config.loop !== false,
      collisionPolicy: config.collisionPolicy ?? "reject",
      physics,
      built,
      label: `physics-only · ${physics.mode}`,
    };
  }

  if (hasKeyframes) {
    const keyframes = config.keyframes!.map((frame) => ({
      time: frame.time,
      values: frame.values.map((entry) => {
        const mate = mates[entry.mateIndex];
        if (!mate || !isDrivenMate(mate)) return null;
        return { mateIndex: entry.mateIndex, value: clampToLimits(mate, entry.value) };
      }),
    }));
    if (keyframes.some((frame) => frame.values.some((entry) => entry === null))) return null;
    const solved = solveMates(bodies, mates);
    if (!solved.ok) return null;
    const built = [...solved.placements.entries()].map(([id, placement]) => ({ id, placement }));
    const loop = cyclicMateIndices(bodies, mates).size > 0;
    const physics = readPhysicsConfig(config.physics, bodies, mates);
    return {
      bodies,
      mates,
      drivers: [],
      keyframes: keyframes as BrepMotionKeyframe[],
      duration: config.duration ?? Math.max(...keyframes.map((frame) => frame.time), 1),
      loop: config.loop !== false,
      collisionPolicy: config.collisionPolicy ?? "reject",
      ...(physics ? { physics } : {}),
      built,
      label: `${keyframes.length} keyframes · ${Number((config.duration ?? 1).toFixed(1))} s${config.loop === false ? "" : " · loop"}${loop ? " · loop closure" : ""}${physics ? (physics.mode === "constrained" ? " · constrained physics" : ` · physics ${physics.dynamicBodies.length}`) : ""}`,
    };
  }

  const seen = new Set<number>();
  const drivers: BrepMotionDriver[] = [];
  for (const driver of config.drivers ?? []) {
    const mate = mates[driver.mateIndex];
    if (!mate || !isDrivenMate(mate) || seen.has(driver.mateIndex)) return null;
    seen.add(driver.mateIndex);
    drivers.push({
      ...driver,
      from: clampToLimits(mate, driver.from),
      to: clampToLimits(mate, driver.to),
    });
  }
  const solved = solveMates(bodies, mates);
  if (!solved.ok) return null;
  const built = [...solved.placements.entries()].map(([id, placement]) => ({ id, placement }));
  const loop = cyclicMateIndices(bodies, mates).size > 0;
  const physics = readPhysicsConfig(config.physics, bodies, mates);
  return {
    bodies,
    mates,
    drivers,
    keyframes: [],
    duration: config.duration ?? Math.max(...drivers.map((driver) => driver.period), 1),
    loop: config.loop !== false,
    collisionPolicy: config.collisionPolicy ?? "reject",
    ...(physics ? { physics } : {}),
    built,
    label: `${drivers
      .map((driver) => driverLabel(mates[driver.mateIndex], driver))
      .join(" · ")}${loop ? " · loop closure" : ""}${physics ? (physics.mode === "constrained" ? " · constrained physics" : ` · physics ${physics.dynamicBodies.length}`) : ""}`,
  };
}

/** Smooth 0..1 phase used by both the viewer and tests. */
export function motionPhase(timeSeconds: number, period: number): number {
  return 0.5 - 0.5 * Math.cos((timeSeconds / Math.max(MIN_PERIOD, period)) * Math.PI * 2);
}

function smoothstep(value: number): number {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

function keyframeValuesAt(motion: BrepViewerMotion, time: number): Map<number, number> | null {
  const frames = motion.keyframes;
  if (!frames.length) return null;
  const indices = new Set<number>();
  for (const frame of frames) for (const value of frame.values) indices.add(value.mateIndex);
  const valueFor = (frame: BrepMotionKeyframe, mateIndex: number): number => {
    const entry = frame.values.find((value) => value.mateIndex === mateIndex);
    return entry ? entry.value : motion.mates[mateIndex]?.offset ?? 0;
  };
  if (time <= frames[0].time) {
    return new Map([...indices].map((index) => [index, valueFor(frames[0], index)]));
  }
  if (time >= frames[frames.length - 1].time) {
    return new Map([...indices].map((index) => [index, valueFor(frames[frames.length - 1], index)]));
  }
  let right = 1;
  while (right < frames.length && frames[right].time < time) right += 1;
  const left = right - 1;
  const span = frames[right].time - frames[left].time;
  const phase = span > 0 ? smoothstep((time - frames[left].time) / span) : 0;
  return new Map(
    [...indices].map((index) => {
      const from = valueFor(frames[left], index);
      const to = valueFor(frames[right], index);
      return [index, from + (to - from) * phase];
    }),
  );
}

export function motionValuesAt(
  motion: BrepViewerMotion,
  time: number,
): Map<number, number> | null {
  return keyframeValuesAt(motion, time);
}

export function motionJointValuesAt(
  motion: BrepViewerMotion,
  time: number,
): Map<number, number> {
  if (motion.keyframes.length) {
    const frameTime = motion.loop
      ? ((time % motion.duration) + motion.duration) % motion.duration
      : Math.max(0, Math.min(motion.duration, time));
    return keyframeValuesAt(motion, frameTime) ?? new Map();
  }
  const values = new Map<number, number>();
  for (const driver of motion.drivers) {
    const phase = motionPhase(time, driver.period);
    values.set(driver.mateIndex, driver.from + (driver.to - driver.from) * phase);
  }
  return values;
}

type SolvedMotion = {
  placements: Map<string, AssemblyPlacement>;
  frameTime: number;
};

function solveMotion(
  motion: BrepViewerMotion,
  timeSeconds: number,
  initial?: Map<string, AssemblyPlacement>,
): SolvedMotion | null {
  const frameTime = motion.keyframes.length
    ? motion.loop
      ? ((timeSeconds % motion.duration) + motion.duration) % motion.duration
      : Math.max(0, Math.min(motion.duration, timeSeconds))
    : timeSeconds;
  const keyframeValues = keyframeValuesAt(motion, frameTime);
  const byMate = new Map(motion.drivers.map((driver) => [driver.mateIndex, driver]));
  const animated = new Set<number>(keyframeValues?.keys() ?? byMate.keys());
  const mates = motion.mates.map((mate, index) => {
    if (keyframeValues) {
      if (!keyframeValues.has(index)) return mate;
      return { ...mate, offset: keyframeValues.get(index)! };
    }
    const driver = byMate.get(index);
    if (!driver) return mate;
    const phase = motionPhase(timeSeconds, driver.period);
    return { ...mate, offset: driver.from + (driver.to - driver.from) * phase };
  });
  const freeMates = new Set<number>();
  const cyclic = cyclicMateIndices(motion.bodies, motion.mates);
  motion.mates.forEach((mate, index) => {
    if (mate.type === "revolute" && cyclic.has(index) && !animated.has(index)) freeMates.add(index);
  });
  const solved = solveMates(motion.bodies, mates, { freeMates, initial });
  if (!solved.ok) return null;
  return { placements: solved.placements, frameTime };
}

function collisionKey(pair: BrepProxyCollision): string {
  return pair.a < pair.b ? `${pair.a}\u0000${pair.b}` : `${pair.b}\u0000${pair.a}`;
}

/**
 * Sweep the keyed/driven motion between two raw times and report pairs whose
 * conservative swept bounds intersect. Raw times may cross a loop boundary.
 */
export function sweptCollisions(
  motion: BrepViewerMotion,
  fromTime: number,
  toTime: number,
  samples = 16,
): BrepProxyCollision[] {
  if (!Number.isFinite(fromTime) || !Number.isFinite(toTime) || fromTime === toTime) return [];
  const count = Math.max(2, Math.min(64, Math.round(samples)));
  const placements: Map<string, AssemblyPlacement>[] = [];
  for (let index = 0; index <= count; index += 1) {
    const time = fromTime + ((toTime - fromTime) * index) / count;
    const solved = solveMotion(motion, time);
    if (!solved) return [];
    placements.push(solved.placements);
  }
  return sweptProxyCollisions(motion.bodies, placements, motion.mates);
}

export function kinematicFrame(
  motion: BrepViewerMotion,
  timeSeconds: number,
  initial?: Map<string, AssemblyPlacement>,
  sweepFrom?: number,
): BrepMotionFrame | null {
  const solved = solveMotion(motion, timeSeconds, initial);
  if (!solved) return null;
  const collisions = proxyCollisions(motion.bodies, solved.placements, motion.mates).filter(
    (pair) => pair.status === "collision",
  );
  const swept =
    sweepFrom !== undefined && Number.isFinite(sweepFrom) && Math.abs(sweepFrom - timeSeconds) > 1e-9
      ? sweptCollisions(motion, sweepFrom, timeSeconds, 12)
      : [];
  const currentKeys = new Set(collisions.map(collisionKey));
  const merged = new Map<string, BrepProxyCollision>();
  for (const pair of collisions) merged.set(collisionKey(pair), pair);
  let sweptOnly = false;
  for (const pair of swept) {
    const key = collisionKey(pair);
    if (!currentKeys.has(key)) sweptOnly = true;
    if (!merged.has(key)) merged.set(key, pair);
  }
  const all = [...merged.values()];
  return {
    placements: solved.placements,
    collisions: all,
    time: solved.frameTime,
    blocked: all.length > 0 && motion.collisionPolicy !== "ignore",
    swept: sweptOnly,
  };
}

export function kinematicPlacements(
  motion: BrepViewerMotion,
  timeSeconds: number,
  initial?: Map<string, AssemblyPlacement>,
): Map<string, AssemblyPlacement> | null {
  return kinematicFrame(motion, timeSeconds, initial)?.placements ?? null;
}
