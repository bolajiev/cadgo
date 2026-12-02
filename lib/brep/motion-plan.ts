import {
  kinematicFrame,
  motionValuesAt,
  sweptCollisions,
  type BrepMotionKeyframe,
  type BrepViewerMotion,
} from "./motion";

export type BrepMotionPlan = {
  keyframes: BrepMotionKeyframe[];
  inserted: number;
  attempts: number;
  before: number;
  after: number;
  success: boolean;
  reason: string;
};

export type BrepMotionPlanOptions = {
  maxWaypoints?: number;
  samples?: number;
};

const MAX_KEYFRAMES = 16;
const DEFAULT_WAYPOINTS = 4;
const DEFAULT_SWEEP_SAMPLES = 12;
const JOINT_SAMPLES = 9;

function pairKey(a: string, b: string): string {
  return a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
}

function withKeyframes(
  motion: BrepViewerMotion,
  keyframes: BrepMotionKeyframe[],
): BrepViewerMotion {
  return { ...motion, keyframes };
}

function pathPairKeys(
  motion: BrepViewerMotion,
  keyframes: BrepMotionKeyframe[],
  samples: number,
): string[] {
  const planned = withKeyframes(motion, keyframes);
  const pairs = new Set<string>();
  for (const frame of keyframes) {
    const solved = kinematicFrame(planned, frame.time);
    for (const pair of solved?.collisions ?? []) pairs.add(pairKey(pair.a, pair.b));
  }
  for (let index = 1; index < keyframes.length; index += 1) {
    for (const pair of sweptCollisions(
      planned,
      keyframes[index - 1].time,
      keyframes[index].time,
      samples,
    )) {
      pairs.add(pairKey(pair.a, pair.b));
    }
  }
  return [...pairs];
}

function blockedSegmentIndexes(
  motion: BrepViewerMotion,
  keyframes: BrepMotionKeyframe[],
  samples: number,
): number[] {
  const planned = withKeyframes(motion, keyframes);
  const blocked: number[] = [];
  for (let index = 1; index < keyframes.length; index += 1) {
    if (
      sweptCollisions(
        planned,
        keyframes[index - 1].time,
        keyframes[index].time,
        samples,
      ).length > 0
    ) {
      blocked.push(index - 1);
    }
  }
  return blocked;
}

function candidateValues(mate: BrepViewerMotion["mates"][number], baseline: number): number[] {
  const fallback = mate.type === "revolute" ? 180 : 50;
  const min = Number.isFinite(mate.min) ? (mate.min as number) : baseline - fallback;
  const max = Number.isFinite(mate.max) ? (mate.max as number) : baseline + fallback;
  if (max - min < 1e-9) return [];
  const values: number[] = [min, max];
  for (let index = 1; index < JOINT_SAMPLES; index += 1) {
    values.push(min + ((max - min) * index) / JOINT_SAMPLES);
  }
  return [...new Set(values)]
    .filter((value) => Math.abs(value - baseline) > 1e-6)
    .sort((left, right) => Math.abs(left - baseline) - Math.abs(right - baseline));
}

function frameValues(
  values: Map<number, number>,
  time: number,
): BrepMotionKeyframe {
  return {
    time,
    values: [...values.entries()]
      .sort(([left], [right]) => left - right)
      .map(([mateIndex, value]) => ({ mateIndex, value: Number(value.toFixed(6)) })),
  };
}

function insertWaypoint(
  motion: BrepViewerMotion,
  keyframes: BrepMotionKeyframe[],
  blockedIndex: number,
  samples: number,
): { keyframes: BrepMotionKeyframe[]; attempts: number } | null {
  const left = keyframes[blockedIndex];
  const right = keyframes[blockedIndex + 1];
  if (!left || !right || right.time - left.time < 1e-3) return null;
  const time = (left.time + right.time) / 2;
  const baseline = motionValuesAt(withKeyframes(motion, keyframes), time);
  if (!baseline) return null;
  const animated = [...baseline.keys()].sort((a, b) => a - b);
  if (!animated.length) return null;

  const candidates: Map<number, number>[] = [];
  for (const mateIndex of animated) {
    const mate = motion.mates[mateIndex];
    if (!mate) continue;
    const base = baseline.get(mateIndex) ?? mate.offset;
    for (const value of candidateValues(mate, base)) {
      const values = new Map(baseline);
      values.set(mateIndex, value);
      candidates.push(values);
    }
  }
  // A two-joint detour is often required when neither joint alone clears the path.
  if (animated.length > 1) {
    for (let leftIndex = 0; leftIndex < animated.length; leftIndex += 1) {
      for (let rightIndex = leftIndex + 1; rightIndex < animated.length; rightIndex += 1) {
        const mateA = motion.mates[animated[leftIndex]];
        const mateB = motion.mates[animated[rightIndex]];
        if (!mateA || !mateB) continue;
        const baseA = baseline.get(animated[leftIndex]) ?? mateA.offset;
        const baseB = baseline.get(animated[rightIndex]) ?? mateB.offset;
        const valuesA = [candidateValues(mateA, baseA)[0], candidateValues(mateA, baseA).at(-1)].filter(
          (value): value is number => Number.isFinite(value),
        );
        const valuesB = [candidateValues(mateB, baseB)[0], candidateValues(mateB, baseB).at(-1)].filter(
          (value): value is number => Number.isFinite(value),
        );
        for (const valueA of valuesA) {
          for (const valueB of valuesB) {
            const values = new Map(baseline);
            values.set(animated[leftIndex], valueA);
            values.set(animated[rightIndex], valueB);
            candidates.push(values);
          }
        }
      }
    }
  }

  let attempts = 0;
  for (const values of candidates) {
    attempts += 1;
    const middle = frameValues(values, time);
    const next = [...keyframes, middle].sort((a, b) => a.time - b.time);
    if (next.length > MAX_KEYFRAMES) break;
    const planned = withKeyframes(motion, next);
    const middleFrame = kinematicFrame(planned, time);
    if (!middleFrame || middleFrame.collisions.length) continue;
    const leftHits = sweptCollisions(planned, left.time, time, samples);
    const rightHits = sweptCollisions(planned, time, right.time, samples);
    if (!leftHits.length && !rightHits.length) return { keyframes: next, attempts };
  }
  return { keyframes: [], attempts };
}

/**
 * Insert joint-space waypoints until every keyframe segment has a clear swept
 * proxy path. The original keyframes are returned when no plan succeeds.
 */
export function planMotion(
  motion: BrepViewerMotion,
  options: BrepMotionPlanOptions = {},
): BrepMotionPlan {
  const samples = Math.max(4, Math.min(48, Math.round(options.samples ?? DEFAULT_SWEEP_SAMPLES)));
  const maxWaypoints = Math.max(0, Math.min(MAX_KEYFRAMES, Math.round(options.maxWaypoints ?? DEFAULT_WAYPOINTS)));
  const original = motion.keyframes.map((frame) => ({
    time: frame.time,
    values: frame.values.map((value) => ({ ...value })),
  }));
  const before = pathPairKeys(motion, original, samples).length;
  if (!original.length) {
    return {
      keyframes: original,
      inserted: 0,
      attempts: 0,
      before,
      after: before,
      success: false,
      reason: "There are no keyframes to plan.",
    };
  }
  const collidingKeyframe = original.find(
    (frame) => (kinematicFrame(withKeyframes(motion, original), frame.time)?.collisions.length ?? 0) > 0,
  );
  if (collidingKeyframe) {
    return {
      keyframes: original,
      inserted: 0,
      attempts: 0,
      before,
      after: before,
      success: false,
      reason: `Keyframe at ${collidingKeyframe.time.toFixed(2)} s is already colliding; replanning only inserts between frames.`,
    };
  }

  let keyframes = original;
  let inserted = 0;
  let attempts = 0;
  let plan = pathPairKeys(motion, keyframes, samples);
  while (plan.length > 0 && inserted < maxWaypoints) {
    const blocked = blockedSegmentIndexes(motion, keyframes, samples);
    if (!blocked.length) break;
    const result = insertWaypoint(motion, keyframes, blocked[0], samples);
    attempts += result?.attempts ?? 0;
    if (!result || !result.keyframes.length) break;
    keyframes = result.keyframes;
    inserted += 1;
    plan = pathPairKeys(motion, keyframes, samples);
  }

  const success = plan.length === 0;
  return {
    keyframes: success ? keyframes : original,
    inserted,
    attempts,
    before,
    after: plan.length,
    success,
    reason: success
      ? inserted
        ? `Rerouted ${inserted} waypoint${inserted === 1 ? "" : "s"}; swept path is clear.`
        : "The swept path is already clear."
      : "No joint-space waypoint cleared every blocked segment.",
  };
}

export function applyMotionPlan(motion: BrepViewerMotion, plan: BrepMotionPlan): BrepViewerMotion {
  if (!plan.success || plan.inserted === 0) return motion;
  const label = motion.label.replace(/^\d+ keyframes?/, `${plan.keyframes.length} keyframes`);
  return {
    ...motion,
    keyframes: plan.keyframes,
    label: `${label} · replanned ${plan.inserted} waypoint${plan.inserted === 1 ? "" : "s"}`,
  };
}

export function planViewerMotion(
  motion: BrepViewerMotion,
  options: BrepMotionPlanOptions = {},
): BrepViewerMotion {
  if (motion.collisionPolicy !== "replan" || motion.keyframes.length < 2) return motion;
  return applyMotionPlan(motion, planMotion(motion, options));
}
