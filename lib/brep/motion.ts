import {
  bodyFromValues,
  cyclicMateIndices,
  parseMates,
  solveMates,
  type AssemblyBody,
  type AssemblyMate,
  type AssemblyPlacement,
} from "./mates";
import type { BrepFeature } from "./features";

export type BrepMotionDriver = {
  mateIndex: number;
  from: number;
  to: number;
  period: number;
};

export type BrepMotionConfig = {
  drivers: BrepMotionDriver[];
  playing: boolean;
};

export type BrepViewerMotion = {
  bodies: AssemblyBody[];
  mates: AssemblyMate[];
  drivers: BrepMotionDriver[];
  built: Array<{ id: string; placement: AssemblyPlacement }>;
  label: string;
};

const MAX_DRIVERS = 8;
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
  if (Array.isArray(record.drivers)) {
    if (record.drivers.length > MAX_DRIVERS) return null;
    const drivers = record.drivers.map(readDriver);
    if (drivers.some((driver) => driver === null)) return null;
    return { drivers: drivers as BrepMotionDriver[], playing };
  }
  // Legacy single-slider shape: {mateIndex, from, to, period, playing}.
  const driver = readDriver(record);
  return driver ? { drivers: [driver], playing } : null;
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

export function viewerMotionFor(features: BrepFeature[] | null): BrepViewerMotion | null {
  if (!features?.length) return null;
  const matesFeature = features.find((feature) => feature.kind === "mates");
  if (!matesFeature) return null;
  const config = readMotionConfig(matesFeature.values.motion);
  if (!config?.playing || !config.drivers.length) return null;
  const bodies = features
    .filter((feature) => feature.kind === "body")
    .map((feature) => bodyFromValues(String(feature.values.body_id ?? ""), feature.values))
    .filter((body): body is AssemblyBody => Boolean(body));
  if (bodies.length < 2) return null;
  const mates = parseMates(matesFeature.values.mates, bodies);
  if (!mates) return null;
  const seen = new Set<number>();
  const drivers: BrepMotionDriver[] = [];
  for (const driver of config.drivers) {
    const mate = mates[driver.mateIndex];
    if (!mate || !["slider", "revolute"].includes(mate.type) || seen.has(driver.mateIndex)) return null;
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
  return {
    bodies,
    mates,
    drivers,
    built,
    label: `${drivers
      .map((driver) => driverLabel(mates[driver.mateIndex], driver))
      .join(" · ")}${loop ? " · loop closure" : ""}`,
  };
}

/** Smooth 0..1 phase used by both the viewer and tests. */
export function motionPhase(timeSeconds: number, period: number): number {
  return 0.5 - 0.5 * Math.cos((timeSeconds / Math.max(MIN_PERIOD, period)) * Math.PI * 2);
}

export function kinematicPlacements(
  motion: BrepViewerMotion,
  timeSeconds: number,
  initial?: Map<string, AssemblyPlacement>,
): Map<string, AssemblyPlacement> | null {
  const byMate = new Map(motion.drivers.map((driver) => [driver.mateIndex, driver]));
  const mates = motion.mates.map((mate, index) => {
    const driver = byMate.get(index);
    if (!driver) return mate;
    const phase = motionPhase(timeSeconds, driver.period);
    return { ...mate, offset: driver.from + (driver.to - driver.from) * phase };
  });
  const freeMates = new Set<number>();
  const cyclic = cyclicMateIndices(motion.bodies, motion.mates);
  motion.mates.forEach((mate, index) => {
    if (mate.type === "revolute" && cyclic.has(index) && !byMate.has(index)) freeMates.add(index);
  });
  const solved = solveMates(motion.bodies, mates, { freeMates, initial });
  return solved.ok ? solved.placements : null;
}
