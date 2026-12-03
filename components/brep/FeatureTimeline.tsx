"use client";

import { useRef, useState } from "react";
import { Icon } from "@/components/ui/Icon";
import {
  FEATURE_ICONS,
  FEATURE_LABELS,
  featureSummary,
  featuresToSource,
  fieldsFor,
  isPatternableFeature,
  type BrepFeature,
  type BrepFeatureKind,
} from "@/lib/brep/features";
import { profileBounds, readSketchProfile } from "@/lib/sketch/profile";
import { parseEntitySketch } from "@/lib/sketch/entities";
import type { BrepAsset } from "@/lib/brep/types";
import type { AssemblyMate, MateAnchor } from "@/lib/brep/mates";
import {
  motionDriverFor,
  readMotionConfig,
  type BrepMotionConfig,
  type BrepMotionKeyframe,
} from "@/lib/brep/motion";
import { DEFAULT_PHYSICS, type BrepPhysicsConfig } from "@/lib/brep/physics";
import { EntitySketchPreview } from "./EntitySketchPreview";

const ADDABLE: BrepFeatureKind[] = ["sketch", "constrained_sketch", "sketch_entities", "box", "cylinder", "shell", "revolve", "pattern", "feature_pattern", "assembly", "body", "mates", "hole_pattern", "fillet", "chamfer"];

const FACE_ANCHORS = [
  { value: "top", label: "Top" },
  { value: "bottom", label: "Bottom" },
  { value: "left", label: "Left" },
  { value: "right", label: "Right" },
  { value: "front", label: "Front" },
  { value: "back", label: "Back" },
];

type MateRow = AssemblyMate;

function readMateRows(raw: unknown): MateRow[] {
  if (typeof raw !== "string" || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((entry): entry is MateRow => {
      if (!entry || typeof entry !== "object") return false;
      const mate = entry as Partial<MateRow>;
      return (
        (mate.type === "concentric" ||
          mate.type === "coincident" ||
          mate.type === "distance" ||
          mate.type === "slider" ||
          mate.type === "revolute" ||
          mate.type === "frame") &&
        Boolean(mate.a?.body && mate.b?.body) &&
        Boolean(mate.a?.anchor || mate.a?.face || mate.a?.edge) &&
        Boolean(mate.b?.anchor || mate.b?.face || mate.b?.edge)
      );
    });
  } catch {
    return [];
  }
}

function pickedAnchorLabel(anchor: MateAnchor): string | null {
  if (anchor.face) return `Face ${anchor.face.id}`;
  if (anchor.edge) return `Edge ${anchor.edge.id}`;
  return null;
}

function namedAnchor(anchor: MateAnchor, type: MateRow["type"], side: "a" | "b"): MateAnchor {
  return {
    body: anchor.body,
    anchor:
      type === "concentric" || type === "slider" || type === "revolute"
        ? "axis"
        : side === "a"
          ? "top"
          : "bottom",
  };
}

function MateEditor({
  feature,
  bodies,
  groups,
  onChange,
  onPickAnchor,
}: {
  feature: BrepFeature;
  bodies: string[];
  groups: string[];
  onChange: (value: string) => void;
  onPickAnchor: (mateIndex: number, side: "a" | "b", mateType: MateRow["type"]) => void;
}) {
  const mates = readMateRows(feature.values.mates);
  const commit = (next: MateRow[]) => onChange(JSON.stringify(next));
  const update = (index: number, patch: Partial<MateRow>) => {
    commit(mates.map((mate, mateIndex) => (mateIndex === index ? { ...mate, ...patch } : mate)));
  };
  const changeType = (index: number, type: MateRow["type"]) => {
    const mate = mates[index];
    update(index, {
      type,
      a: namedAnchor(mate.a, type, "a"),
      b: namedAnchor(mate.b, type, "b"),
      offset:
        type === "distance" || type === "slider" || type === "revolute" || type === "frame"
          ? mate.offset
          : 0,
      min:
        type === "revolute"
          ? mate.min ?? -90
          : type === "slider"
            ? mate.min ?? -20
            : mate.min,
      max:
        type === "revolute"
          ? mate.max ?? 90
          : type === "slider"
            ? mate.max ?? 20
            : mate.max,
    });
  };
  const add = () => {
    const [first, second] = bodies;
    if (!first || !second) return;
    commit([
      ...mates,
      {
        type: "concentric",
        a: { body: second, anchor: "axis" },
        b: { body: first, anchor: "axis" },
        offset: 0,
      },
    ]);
  };

  return (
    <div className="brep-mate-editor">
      {bodies.length < 2 ? (
        <p className="brep-muted">Add two or more assembly bodies above the mates feature, then add a mate here.</p>
      ) : null}
      <div className="brep-mate-list">
        {mates.map((mate, index) => {
          const axisMate =
            mate.type === "concentric" || mate.type === "slider" || mate.type === "revolute";
          const angular = mate.type === "revolute";
          const pickedA = pickedAnchorLabel(mate.a);
          const pickedB = pickedAnchorLabel(mate.b);
          return (
            <div className="brep-mate-card" key={index}>
              <div className="brep-mate-head">
                <span className="mono">MATE {index + 1}</span>
                <select
                  aria-label={`Mate ${index + 1} type`}
                  value={mate.type}
                  onChange={(event) => changeType(index, event.target.value as MateRow["type"])}
                >
                  <option value="concentric">Concentric</option>
                  <option value="coincident">Coincident faces</option>
                  <option value="distance">Face distance</option>
                  <option value="slider">Slider · axis</option>
                  <option value="revolute">Revolute · axis</option>
                  <option value="frame">Coordinate frame · 6-DoF</option>
                </select>
                <button
                  aria-label={`Delete mate ${index + 1}`}
                  onClick={() => commit(mates.filter((_, mateIndex) => mateIndex !== index))}
                >
                  <Icon name="close" size={9} />
                </button>
              </div>
              <div className="brep-mate-pair">
                <label>
                  <span className="mono">A · body</span>
                  <select
                    aria-label={`Mate ${index + 1} body A`}
                    value={mate.a.body}
                    disabled={Boolean(pickedA)}
                    onChange={(event) => update(index, { a: { ...mate.a, body: event.target.value } })}
                  >
                    {bodies.map((body) => <option key={body} value={body}>{body}</option>)}
                  </select>
                </label>
                <label>
                  <span className="mono">A · anchor</span>
                  <div className="brep-anchor-control">
                    {pickedA ? (
                      <span className="brep-picked-anchor mono">{pickedA}</span>
                    ) : axisMate ? (
                      <input value="axis" readOnly />
                    ) : (
                      <select
                        aria-label={`Mate ${index + 1} anchor A`}
                        value={mate.a.anchor ?? "top"}
                        onChange={(event) => update(index, { a: { ...mate.a, anchor: event.target.value as MateAnchor["anchor"] } })}
                      >
                        {FACE_ANCHORS.map((anchor) => <option key={anchor.value} value={anchor.value}>{anchor.label}</option>)}
                      </select>
                    )}
                    <button
                      type="button"
                      className="brep-anchor-pick"
                      aria-label={`Pick mate ${index + 1} anchor A`}
                      onClick={() => onPickAnchor(index, "a", mate.type)}
                    >
                      Pick
                    </button>
                    {pickedA ? (
                      <button
                        type="button"
                        aria-label={`Clear mate ${index + 1} anchor A`}
                        onClick={() => update(index, { a: namedAnchor(mate.a, mate.type, "a") })}
                      >
                        <Icon name="close" size={8} />
                      </button>
                    ) : null}
                  </div>
                </label>
                <label>
                  <span className="mono">B · body</span>
                  <select
                    aria-label={`Mate ${index + 1} body B`}
                    value={mate.b.body}
                    disabled={Boolean(pickedB)}
                    onChange={(event) => update(index, { b: { ...mate.b, body: event.target.value } })}
                  >
                    {bodies.map((body) => <option key={body} value={body}>{body}</option>)}
                  </select>
                </label>
                <label>
                  <span className="mono">B · anchor</span>
                  <div className="brep-anchor-control">
                    {pickedB ? (
                      <span className="brep-picked-anchor mono">{pickedB}</span>
                    ) : axisMate ? (
                      <input value="axis" readOnly />
                    ) : (
                      <select
                        aria-label={`Mate ${index + 1} anchor B`}
                        value={mate.b.anchor ?? "bottom"}
                        onChange={(event) => update(index, { b: { ...mate.b, anchor: event.target.value as MateAnchor["anchor"] } })}
                      >
                        {FACE_ANCHORS.map((anchor) => <option key={anchor.value} value={anchor.value}>{anchor.label}</option>)}
                      </select>
                    )}
                    <button
                      type="button"
                      className="brep-anchor-pick"
                      aria-label={`Pick mate ${index + 1} anchor B`}
                      onClick={() => onPickAnchor(index, "b", mate.type)}
                    >
                      Pick
                    </button>
                    {pickedB ? (
                      <button
                        type="button"
                        aria-label={`Clear mate ${index + 1} anchor B`}
                        onClick={() => update(index, { b: namedAnchor(mate.b, mate.type, "b") })}
                      >
                        <Icon name="close" size={8} />
                      </button>
                    ) : null}
                  </div>
                </label>
              </div>
              <label className="brep-feature-field">
                <span className="mono">Subassembly scope</span>
                <select
                  aria-label={`Mate ${index + 1} subassembly`}
                  value={mate.group ?? ""}
                  onChange={(event) =>
                    update(index, {
                      group: event.target.value || undefined,
                    })
                  }
                >
                  <option value="">Root / global</option>
                  {groups.map((group) => (
                    <option key={group} value={group}>{group}</option>
                  ))}
                </select>
              </label>
              {mate.type === "distance" ||
              mate.type === "slider" ||
              mate.type === "revolute" ||
              mate.type === "frame" ? (
                <label className="brep-mate-offset">
                  <span className="mono">{angular ? "Angle" : "Offset"}</span>
                  <input
                    type="number"
                    step={angular ? 1 : 0.5}
                    aria-label={`Mate ${index + 1} ${angular ? "angle" : "offset"}`}
                    value={mate.offset}
                    onChange={(event) => update(index, { offset: Number(event.target.value) })}
                  />
                  <em className="mono">{angular ? "°" : "mm"}</em>
                </label>
              ) : null}
              {mate.type === "distance" || mate.type === "slider" || angular ? (
                <div className="brep-mate-limits">
                  <label>
                    <span className="mono">Min</span>
                    <input
                      type="number"
                      step={angular ? 1 : 0.5}
                      aria-label={`Mate ${index + 1} minimum`}
                      value={mate.min ?? ""}
                      placeholder="none"
                      onChange={(event) =>
                        update(index, {
                          min: event.target.value === "" ? undefined : Number(event.target.value),
                        })
                      }
                    />
                  </label>
                  <label>
                    <span className="mono">Max</span>
                    <input
                      type="number"
                      step={angular ? 1 : 0.5}
                      aria-label={`Mate ${index + 1} maximum`}
                      value={mate.max ?? ""}
                      placeholder="none"
                      onChange={(event) =>
                        update(index, {
                          max: event.target.value === "" ? undefined : Number(event.target.value),
                        })
                      }
                    />
                  </label>
                  <em className="mono">
                    {angular ? "angle limits · deg" : "offset limits · mm"}
                  </em>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      <button className="btn v2-small brep-mate-add" onClick={add} disabled={bodies.length < 2}>
        <Icon name="plus" size={10} /> Add mate
      </button>
      <p className="brep-muted">The first assembly body is fixed. Pick opens real topology markers in the viewer. Slider mates lock two axes and expose a limited axial offset; revolute mates lock two axes and expose a limited angle. Frame mates align full picked frames.</p>
    </div>
  );
}

function MotionEditor({
  feature,
  mates,
  bodies,
  onChange,
}: {
  feature: BrepFeature;
  mates: MateRow[];
  bodies: string[];
  onChange: (value: string) => void;
}) {
  const [mode, setMode] = useState<"drivers" | "keyframes" | null>(null);
  const joints = mates
    .map((mate, index) => ({ mate, index }))
    .filter((entry) => entry.mate.type === "slider" || entry.mate.type === "revolute");
  if (!joints.length) {
    return (
      <div className="brep-motion-editor">
        <span className="eyebrow">Kinematic drivers</span>
        <p className="brep-muted">
          Add a Slider or Revolute mate to enable assembly motion.
        </p>
      </div>
    );
  }
  const stored = readMotionConfig(feature.values.motion);
  const drivers = stored?.drivers ?? [];
  const keyframes = stored?.keyframes ?? [];
  const effectiveMode = mode ?? (keyframes.length ? "keyframes" : "drivers");
  const duration = stored?.duration ?? Math.max(...keyframes.map((frame) => frame.time), 8);
  const loop = stored?.loop ?? false;
  const collisionPolicy = stored?.collisionPolicy ?? "reject";
  const playing = stored?.playing ?? false;
  const physics = stored?.physics as BrepPhysicsConfig | undefined;
  const defaultDynamic = bodies.filter(
    (id) => !mates.some((mate) => mate.a.body === id || mate.b.body === id),
  );
  const labelFor = (entry: { mate: MateRow; index: number }) =>
    `#${entry.index + 1} ${entry.mate.a.body} → ${entry.mate.b.body}`;
  const commit = (next: BrepMotionConfig) => {
    const value: BrepMotionConfig = { ...next };
    if (!("physics" in next) && physics) value.physics = physics;
    onChange(JSON.stringify(value));
  };
  const updatePhysics = (patch: Partial<BrepPhysicsConfig>, enabled = true) =>
    commit({
      keyframes,
      drivers: [],
      duration,
      loop,
      collisionPolicy,
      playing,
      physics: {
        ...DEFAULT_PHYSICS,
        dynamicBodies: defaultDynamic,
        ...(physics ?? {}),
        ...patch,
        enabled,
      },
    });
  const commitDrivers = (nextDrivers: typeof drivers, nextPlaying = playing) =>
    commit({
      drivers: nextDrivers,
      keyframes: [],
      duration,
      loop,
      collisionPolicy,
      playing: nextPlaying,
    });
  const commitKeyframes = (
    nextKeyframes: BrepMotionKeyframe[],
    patch: Partial<BrepMotionConfig> = {},
  ) =>
    commit({
      keyframes: nextKeyframes,
      drivers: [],
      duration,
      loop,
      collisionPolicy,
      playing,
      ...patch,
    });
  const driverFor = (entry: { mate: MateRow; index: number }) =>
    drivers.find((driver) => driver.mateIndex === entry.index) ?? null;
  const updateDriver = (
    entry: { mate: MateRow; index: number },
    patch: Partial<{ from: number; to: number; period: number }>,
  ) => {
    const existing = driverFor(entry);
    if (existing) {
      commitDrivers(
        drivers.map((driver) =>
          driver.mateIndex === entry.index ? { ...driver, ...patch } : driver,
        ),
      );
      return;
    }
    commitDrivers([...drivers, { ...motionDriverFor(entry.mate, entry.index), ...patch }]);
  };
  const toggleDriver = (entry: { mate: MateRow; index: number }, on: boolean) => {
    if (on) {
      updateDriver(entry, {});
    } else {
      commitDrivers(drivers.filter((driver) => driver.mateIndex !== entry.index));
    }
  };
  const keyframeValue = (frame: BrepMotionKeyframe, mateIndex: number) => {
    const entry = frame.values.find((value) => value.mateIndex === mateIndex);
    if (entry) return entry.value;
    return joints.find((joint) => joint.index === mateIndex)?.mate.offset ?? 0;
  };
  const switchToKeyframes = () => {
    if (effectiveMode === "keyframes") return;
    setMode("keyframes");
    if (keyframes.length) {
      commit({ keyframes, drivers: [], duration, loop, collisionPolicy, playing });
      return;
    }
    const first = joints.map((entry) => ({
      mateIndex: entry.index,
      value: motionDriverFor(entry.mate, entry.index).from,
    }));
    const last = joints.map((entry) => ({
      mateIndex: entry.index,
      value: motionDriverFor(entry.mate, entry.index).to,
    }));
    commit({
      keyframes: [
        { time: 0, values: first },
        { time: 8, values: last },
      ],
      drivers: [],
      duration: 8,
      loop: false,
      collisionPolicy,
      playing,
    });
  };
  const switchToDrivers = () => {
    if (effectiveMode === "drivers") return;
    setMode("drivers");
    const nextDrivers = drivers.length
      ? drivers
      : [motionDriverFor(joints[0].mate, joints[0].index)];
    commit({
      drivers: nextDrivers,
      keyframes: [],
      duration,
      loop,
      collisionPolicy,
      playing,
    });
  };
  const updateKeyframeTime = (index: number, time: number) => {
    if (!Number.isFinite(time) || time < 0) return;
    if (keyframes.some((frame, frameIndex) => frameIndex !== index && Math.abs(frame.time - time) < 1e-6)) {
      return;
    }
    commitKeyframes(
      keyframes.map((frame, frameIndex) => (frameIndex === index ? { ...frame, time } : frame)),
    );
  };
  const updateKeyframeValue = (frameIndex: number, mateIndex: number, value: number) => {
    commitKeyframes(
      keyframes.map((frame, index) => {
        if (index !== frameIndex) return frame;
        const values = frame.values.some((entry) => entry.mateIndex === mateIndex)
          ? frame.values.map((entry) => (entry.mateIndex === mateIndex ? { ...entry, value } : entry))
          : [...frame.values, { mateIndex, value }];
        return { ...frame, values };
      }),
    );
  };
  const addKeyframe = () => {
    const time = keyframes.length ? Math.max(...keyframes.map((frame) => frame.time)) + 1 : 0;
    const previous = keyframes[keyframes.length - 1];
    const values = joints.map((entry) => ({
      mateIndex: entry.index,
      value: previous ? keyframeValue(previous, entry.index) : entry.mate.offset,
    }));
    commitKeyframes([...keyframes, { time, values }].sort((left, right) => left.time - right.time));
  };
  const removeKeyframe = (index: number) => {
    commitKeyframes(keyframes.filter((_, frameIndex) => frameIndex !== index));
  };
  const togglePlay = () => {
    if (effectiveMode === "keyframes") {
      commit({ keyframes, drivers: [], duration, loop, collisionPolicy, playing: !playing });
    } else {
      commit({ drivers, keyframes: [], duration, loop, collisionPolicy, playing: !playing });
    }
  };

  return (
    <div className="brep-motion-editor">
      <div className="brep-motion-head">
        <span className="eyebrow">Kinematic motion</span>
        <button
          className={`btn v2-small ${playing ? "brep-motion-pause" : "brep-motion-play"}`}
          type="button"
          disabled={effectiveMode === "keyframes" ? keyframes.length < 1 : !drivers.length}
          onClick={togglePlay}
        >
          <Icon name={playing ? "pause" : "play"} size={10} /> {playing ? "Pause" : "Play"}
        </button>
      </div>
      <div className="brep-motion-modes">
        <button
          type="button"
          className={effectiveMode === "drivers" ? "is-active" : ""}
          onClick={switchToDrivers}
        >
          Drivers
        </button>
        <button
          type="button"
          className={effectiveMode === "keyframes" ? "is-active" : ""}
          onClick={switchToKeyframes}
        >
          Keyframes
        </button>
      </div>
      {effectiveMode === "keyframes" ? (
        <>
          <div className="brep-motion-range">
            <label>
              <span className="mono">Duration</span>
              <input
                type="number"
                min={0.2}
                max={120}
                step={0.5}
                aria-label="Motion duration"
                value={duration}
                onChange={(event) =>
                  commit({
                    keyframes,
                    drivers: [],
                    duration: Math.max(0.2, Number(event.target.value)),
                    loop,
                    collisionPolicy,
                    playing,
                  })
                }
              />
            </label>
            <label className="brep-motion-check">
              <span className="mono">Loop</span>
              <input
                type="checkbox"
                checked={loop}
                onChange={(event) =>
                  commit({
                    keyframes,
                    drivers: [],
                    duration,
                    loop: event.target.checked,
                    collisionPolicy,
                    playing,
                  })
                }
              />
            </label>
            <label>
              <span className="mono">Collision</span>
              <select
                aria-label="Collision policy"
                value={collisionPolicy}
                onChange={(event) =>
                  commit({
                    keyframes,
                    drivers: [],
                    duration,
                    loop,
                    collisionPolicy: event.target.value as BrepMotionConfig["collisionPolicy"],
                    playing,
                  })
                }
              >
                <option value="reject">Reject</option>
                <option value="stop">Stop</option>
                <option value="replan">Replan</option>
                <option value="ignore">Ignore</option>
              </select>
            </label>
          </div>
          <div className="brep-motion-joints">
            {keyframes.map((frame, frameIndex) => (
              <div className="brep-motion-joint is-active" key={frameIndex}>
                <div className="brep-motion-joint-head">
                  <span className="mono">KEY {frameIndex + 1}</span>
                  <div className="brep-motion-keyframe-head">
                    <label>
                      <span className="mono">t</span>
                      <input
                        type="number"
                        min={0}
                        step={0.1}
                        aria-label={`Keyframe ${frameIndex + 1} time`}
                        value={frame.time}
                        onChange={(event) => updateKeyframeTime(frameIndex, Number(event.target.value))}
                      />
                    </label>
                    <button
                      type="button"
                      className="drawing-remove"
                      aria-label={`Remove keyframe ${frameIndex + 1}`}
                      onClick={() => removeKeyframe(frameIndex)}
                    >
                      <Icon name="close" size={8} />
                    </button>
                  </div>
                </div>
                <div className="brep-keyframe-values">
                  {joints.map((entry) => (
                    <label key={entry.index}>
                      <span className="mono">{labelFor(entry)}</span>
                      <input
                        type="number"
                        step={entry.mate.type === "revolute" ? 1 : 0.5}
                        aria-label={`Keyframe ${frameIndex + 1} ${labelFor(entry)}`}
                        value={keyframeValue(frame, entry.index)}
                        onChange={(event) =>
                          updateKeyframeValue(frameIndex, entry.index, Number(event.target.value))
                        }
                      />
                    </label>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <button className="btn v2-small brep-mate-add" type="button" onClick={addKeyframe}>
            <Icon name="plus" size={9} /> Add keyframe
          </button>
          <p className="brep-muted">
            Keyframes interpolate all listed joints. Collision policy rejects a colliding frame and holds
            the last clear pose; Stop freezes playback, Ignore previews through it.
          </p>
        </>
      ) : (
        <>
          <div className="brep-motion-joints">
            {joints.map((entry) => {
              const driver = driverFor(entry);
              const angular = entry.mate.type === "revolute";
              const unit = angular ? "°" : " mm";
              const limits =
                entry.mate.min !== undefined || entry.mate.max !== undefined
                  ? `limit ${entry.mate.min ?? "—"} … ${entry.mate.max ?? "—"}${unit.trim()}`
                  : "unlimited";
              return (
                <div className={`brep-motion-joint ${driver ? "is-active" : ""}`} key={entry.index}>
                  <div className="brep-motion-joint-head">
                    <label className="brep-motion-toggle">
                      <input
                        type="checkbox"
                        checked={Boolean(driver)}
                        aria-label={`Drive ${labelFor(entry)}`}
                        onChange={(event) => toggleDriver(entry, event.target.checked)}
                      />
                      <span className="mono">{labelFor(entry)}</span>
                    </label>
                    <em className="mono">
                      {entry.mate.type} · {limits}
                    </em>
                  </div>
                  {driver ? (
                    <div className="brep-motion-range">
                      <label>
                        <span className="mono">From</span>
                        <input
                          type="number"
                          step={angular ? 1 : 0.5}
                          aria-label={`Motion from ${labelFor(entry)}`}
                          value={driver.from}
                          onChange={(event) => updateDriver(entry, { from: Number(event.target.value) })}
                        />
                      </label>
                      <label>
                        <span className="mono">To</span>
                        <input
                          type="number"
                          step={angular ? 1 : 0.5}
                          aria-label={`Motion to ${labelFor(entry)}`}
                          value={driver.to}
                          onChange={(event) => updateDriver(entry, { to: Number(event.target.value) })}
                        />
                      </label>
                      <label>
                        <span className="mono">Period</span>
                        <input
                          type="number"
                          min={0.2}
                          max={30}
                          step={0.2}
                          aria-label={`Motion period ${labelFor(entry)}`}
                          value={driver.period}
                          onChange={(event) =>
                            updateDriver(entry, { period: Number(event.target.value) })
                          }
                        />
                      </label>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
          <p className="brep-muted">
            Sinusoidal preview across {drivers.length} joint{drivers.length === 1 ? "" : "s"} with per-frame
            collision rejection. STEP exports the static mate offsets.
          </p>
        </>
      )}
      <div className="brep-motion-range">
        <label className="brep-motion-check">
          <span className="mono">Physics</span>
          <input
            type="checkbox"
            aria-label="Enable physics"
            checked={Boolean(physics?.enabled)}
            onChange={(event) => updatePhysics({}, event.target.checked)}
          />
        </label>
        {physics?.enabled ? (
          <>
            <label>
              <span className="mono">Mode</span>
              <select
                aria-label="Physics mode"
                value={physics.mode ?? "unmated"}
                onChange={(event) =>
                  updatePhysics({ mode: event.target.value as BrepPhysicsConfig["mode"] })
                }
              >
                <option value="unmated">Unmated bodies</option>
                <option value="constrained">Constrained joints</option>
              </select>
            </label>
            <label>
              <span className="mono">Gravity</span>
              <input
                type="number"
                step={100}
                aria-label="Physics gravity"
                value={physics.gravity}
                onChange={(event) => updatePhysics({ gravity: Number(event.target.value) })}
              />
            </label>
            <label>
              <span className="mono">Restitution</span>
              <input
                type="number"
                min={0}
                max={1}
                step={0.05}
                aria-label="Physics restitution"
                value={physics.restitution}
                onChange={(event) => updatePhysics({ restitution: Number(event.target.value) })}
              />
            </label>
            <label>
              <span className="mono">Friction</span>
              <input
                type="number"
                min={0}
                max={1}
                step={0.05}
                aria-label="Physics friction"
                value={physics.friction}
                onChange={(event) => updatePhysics({ friction: Number(event.target.value) })}
              />
            </label>
            <label>
              <span className="mono">Damping</span>
              <input
                type="number"
                min={0}
                max={5}
                step={0.02}
                aria-label="Physics damping"
                value={physics.damping}
                onChange={(event) => updatePhysics({ damping: Number(event.target.value) })}
              />
            </label>
            <label>
              <span className="mono">Collider voxel mm</span>
              <input
                type="number"
                min={0.25}
                max={20}
                step={0.25}
                aria-label="Collider voxel mm"
                value={physics.colliderVoxelMm ?? 2}
                onChange={(event) =>
                  updatePhysics({ colliderVoxelMm: Number(event.target.value) })
                }
              />
            </label>
            <label>
              <span className="mono">Motor K</span>
              <input
                type="number"
                min={0}
                max={100000}
                step={100}
                aria-label="Motor stiffness"
                value={physics.motorStiffness ?? 5000}
                onChange={(event) => updatePhysics({ motorStiffness: Number(event.target.value) })}
              />
            </label>
            <label>
              <span className="mono">Motor D</span>
              <input
                type="number"
                min={0}
                max={10000}
                step={10}
                aria-label="Motor damping"
                value={physics.motorDamping ?? 100}
                onChange={(event) => updatePhysics({ motorDamping: Number(event.target.value) })}
              />
            </label>
            <label>
              <span className="mono">Joint friction</span>
              <input
                type="number"
                min={0}
                max={1}
                step={0.05}
                aria-label="Joint friction"
                value={physics.jointFriction ?? 0.1}
                onChange={(event) => updatePhysics({ jointFriction: Number(event.target.value) })}
              />
            </label>
            <label>
              <span className="mono">Backlash deg/mm</span>
              <input
                type="number"
                min={0}
                max={45}
                step={0.5}
                aria-label="Joint backlash"
                value={physics.jointBacklash ?? 0}
                onChange={(event) => updatePhysics({ jointBacklash: Number(event.target.value) })}
              />
            </label>
            {physics.mode === "unmated" ? (
              <label>
                <span className="mono">Dynamic bodies</span>
                <input
                  type="text"
                  aria-label="Dynamic body ids"
                  value={physics.dynamicBodies.join(", ")}
                  onChange={(event) =>
                    updatePhysics({
                      dynamicBodies: event.target.value
                        .split(",")
                        .map((id) => id.trim())
                        .filter(Boolean),
                    })
                  }
                />
              </label>
            ) : (
              <p className="brep-muted">
                Rapier revolute/prismatic joints · first body fixed · STEP-mesh convex decomposition · CCD.
              </p>
            )}
          </>
        ) : null}
      </div>
    </div>
  );
}

function BodyAssetPicker({
  feature,
  assets,
  onChange,
  onUpload,
}: {
  feature: BrepFeature;
  assets: BrepAsset[];
  onChange: (name: string) => void;
  onUpload: (file: File) => Promise<BrepAsset>;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = String(feature.values.file ?? "");
  const known = assets.some((asset) => asset.name === current);

  async function upload(file: File | undefined) {
    if (!file || uploading) return;
    setUploading(true);
    setError(null);
    try {
      const asset = await onUpload(file);
      onChange(asset.name);
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : "Could not upload that STEP file.");
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="brep-asset-field">
      <span className="mono">STEP part</span>
      <div className="brep-asset-picker">
        <select
          aria-label="STEP asset"
          value={current}
          onChange={(event) => onChange(event.target.value)}
        >
          <option value="">Choose a STEP…</option>
          {current && !known ? <option value={current}>{current} (missing)</option> : null}
          {assets.map((asset) => (
            <option key={asset.name} value={asset.name}>{asset.name}</option>
          ))}
        </select>
        <button type="button" className="btn v2-small" onClick={() => inputRef.current?.click()} disabled={uploading}>
          <Icon name="upload" size={10} /> {uploading ? "Uploading…" : "Upload"}
        </button>
        <input
          ref={inputRef}
          type="file"
          accept=".step,.stp,.brep"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            void upload(file);
          }}
        />
      </div>
      {error ? <p className="brep-asset-error">{error}</p> : null}
      <p className="brep-muted">Uploaded files stay with this project. Width, depth and height are the declared anchor dimensions for the imported body.</p>
    </div>
  );
}

function ConstrainedPreview({ feature }: { feature: BrepFeature }) {
  const profile = readSketchProfile(feature.values);
  if (!profile) return <p className="brep-muted">The constrained profile is invalid. Open the editor to repair it.</p>;
  const bounds = profileBounds(profile);
  const scale = 130 / Math.max(1, bounds.width, bounds.depth);
  const w = bounds.width * scale;
  const d = bounds.depth * scale;
  const ox = (160 - w) / 2 - bounds.minX * scale;
  const oy = (86 - d) / 2 + bounds.maxY * scale;
  const points = profile.points
    .map(([x, y]) => `${(ox + x * scale).toFixed(2)},${(oy - y * scale).toFixed(2)}`)
    .join(" ");
  return (
    <div className="brep-sketch-preview">
      <svg viewBox="0 0 160 86" aria-label="Constrained sketch preview">
        <defs>
          <pattern id="sketch-constrained-grid" width="10" height="10" patternUnits="userSpaceOnUse">
            <path d="M10 0H0V10" fill="none" stroke="rgba(139,144,132,.22)" strokeWidth=".4" />
          </pattern>
        </defs>
        <rect width="160" height="86" fill="url(#sketch-constrained-grid)" />
        <polygon points={points} className="brep-sketch-profile" />
        {profile.holes.map((hole, index) => (
          <circle
            key={`preview-hole-${index}`}
            cx={(ox + hole.x * scale).toFixed(2)}
            cy={(oy - hole.y * scale).toFixed(2)}
            r={Math.max(0.8, hole.radius * scale).toFixed(2)}
            className="brep-sketch-hole"
          />
        ))}
      </svg>
      <span className="mono">{profile.points.length} vertices · {profile.holes.length} holes</span>
    </div>
  );
}

function SketchPreview({ feature }: { feature: BrepFeature }) {
  const width = Math.max(1, Number(feature.values.width ?? 60));
  const depth = Math.max(1, Number(feature.values.depth ?? 40));
  const radius = Math.max(0, Number(feature.values.corner_radius ?? 0));
  const mode = String(feature.values.mode ?? "rectangle");
  const scale = 120 / Math.max(width, depth);
  const w = width * scale;
  const d = depth * scale;
  const x = (160 - w) / 2;
  const y = (86 - d) / 2;
  return (
    <div className="brep-sketch-preview">
      <svg viewBox="0 0 160 86" aria-label="Sketch preview">
        <defs>
          <pattern id="sketch-grid" width="10" height="10" patternUnits="userSpaceOnUse">
            <path d="M10 0H0V10" fill="none" stroke="rgba(139,144,132,.22)" strokeWidth=".4" />
          </pattern>
        </defs>
        <rect width="160" height="86" fill="url(#sketch-grid)" />
        {mode === "circle" ? (
          <circle cx="80" cy="43" r={Math.min(w, d) / 2} className="brep-sketch-profile" />
        ) : (
          <rect x={x} y={y} width={w} height={d} rx={Math.min(radius * scale, Math.min(w, d) / 3)} className="brep-sketch-profile" />
        )}
        <path d={`M${x} 79H${x + w}M${x} 75v8M${x + w} 75v8`} className="brep-sketch-dim" />
        <text x={x + w / 2} y="83" textAnchor="middle" className="brep-sketch-text">
          {width}
        </text>
        <path d={`M${x - 4} ${y}V${y + d}M${x - 8} ${y}h8M${x - 8} ${y + d}h8`} className="brep-sketch-dim" />
        <text x="7" y={y + d / 2 + 2} textAnchor="middle" className="brep-sketch-text" transform={`rotate(-90 7 ${y + d / 2})`}>
          {depth}
        </text>
      </svg>
      <span className="mono">{mode === "circle" ? `⌀${feature.values.diameter}` : `R${radius}`}</span>
    </div>
  );
}

export function FeatureTimeline({
  features,
  selectedId,
  assets,
  newKind,
  dirty,
  busy,
  onSelect,
  onNewKind,
  onAdd,
  onUpdate,
  onRemove,
  onMove,
  onBuild,
  onSwitchScript,
  onEditSketch,
  onEditEntity,
  onUploadAsset,
  onPickAnchor,
}: {
  features: BrepFeature[];
  selectedId: string | null;
  assets: BrepAsset[];
  newKind: BrepFeatureKind;
  dirty: boolean;
  busy: boolean;
  onSelect: (id: string) => void;
  onNewKind: (kind: BrepFeatureKind) => void;
  onAdd: () => void;
  onUpdate: (id: string, key: string, value: string | number) => void;
  onRemove: (id: string) => void;
  onMove: (id: string, direction: -1 | 1) => void;
  onBuild: () => void;
  onSwitchScript: () => void;
  onEditSketch: (id: string) => void;
  onEditEntity: (id: string) => void;
  onUploadAsset: (file: File) => Promise<BrepAsset>;
  onPickAnchor: (featureId: string, mateIndex: number, side: "a" | "b", mateType: MateRow["type"]) => void;
}) {
  const selected = features.find((feature) => feature.id === selectedId) ?? null;
  const selectedIndex = selected ? features.indexOf(selected) : -1;
  const bodyIds =
    selectedIndex < 0
      ? []
      : features
          .slice(0, selectedIndex)
          .filter((feature) => feature.kind === "body")
          .map((feature) => String(feature.values.body_id ?? ""))
          .filter(Boolean);
  const subassemblyIds = features
    .filter((feature) => feature.kind === "subassembly")
    .map((feature) => String(feature.values.group_id ?? ""))
    .filter(Boolean);
  let generated = "";
  try {
    generated = featuresToSource(features);
  } catch {
    generated = "Timeline is incomplete.";
  }

  return (
    <section className="brep-panel brep-feature-panel">
      <div className="brep-panel-head">
        <span className="eyebrow">Feature timeline</span>
        <span className={`brep-mode-badge mono ${dirty ? "is-dirty" : ""}`}>{dirty ? "edited" : "live"}</span>
      </div>

      <div className="brep-feature-list">
        {features.map((feature, index) => (
          <div className={`brep-feature-row ${selectedId === feature.id ? "is-selected" : ""}`} key={feature.id}>
            <button className="brep-feature-main" onClick={() => onSelect(feature.id)}>
              <span className="brep-feature-number mono">{index + 1}</span>
              <span className="brep-feature-icon"><Icon name={FEATURE_ICONS[feature.kind]} size={12} /></span>
              <span className="brep-feature-copy">
                <strong>{feature.name}</strong>
                <small>{featureSummary(feature, features)}</small>
              </span>
            </button>
            <div className="brep-feature-actions">
              <button onClick={() => onMove(feature.id, -1)} aria-label={`Move ${feature.name} up`} disabled={index === 0}>
                <span className="mono">↑</span>
              </button>
              <button onClick={() => onMove(feature.id, 1)} aria-label={`Move ${feature.name} down`} disabled={index === features.length - 1}>
                <span className="mono">↓</span>
              </button>
              <button onClick={() => onRemove(feature.id)} aria-label={`Delete ${feature.name}`} disabled={features.length <= 1}>
                <Icon name="close" size={10} />
              </button>
            </div>
          </div>
        ))}
      </div>

      <div className="brep-feature-add">
        <select value={newKind} onChange={(event) => onNewKind(event.target.value as BrepFeatureKind)} aria-label="Feature type">
          {ADDABLE.map((kind) => (
            <option key={kind} value={kind}>{FEATURE_LABELS[kind]}</option>
          ))}
        </select>
        <button className="btn v2-small" onClick={onAdd}>
          <Icon name="plus" size={11} /> Add feature
        </button>
      </div>

      {selected ? (
        <div className="brep-feature-editor">
          <div className="brep-feature-editor-head">
            <span className="eyebrow">{FEATURE_LABELS[selected.kind]}</span>
            <span className="mono">#{features.indexOf(selected) + 1}</span>
          </div>
          {selected.kind === "import_base" ? (
            <p className="brep-muted">Imported STEP is the base feature. Add holes, fillets or chamfers, then rebuild.</p>
          ) : null}
          {selected.kind === "body" && selected.values.shape === "step" ? (
            <p className="brep-muted">Upload a STEP part for this body. Width, depth and height are its declared anchor dimensions, not a replacement for the imported geometry.</p>
          ) : null}
          {selected.kind === "sketch" ? <SketchPreview feature={selected} /> : null}
          {selected.kind === "constrained_sketch" ? (
            <>
              <ConstrainedPreview feature={selected} />
              <button className="btn v2-small brep-edit-sketch" onClick={() => onEditSketch(selected.id)}>
                <Icon name="cursor" size={11} /> Edit constrained profile
              </button>
            </>
          ) : null}
          {selected.kind === "sketch_entities" ? (
            <>
              {(() => {
                const sketch = parseEntitySketch(selected.values);
                return sketch ? <EntitySketchPreview sketch={sketch} /> : <p className="brep-muted">The line/arc sketch is invalid.</p>;
              })()}
              <button className="btn v2-small brep-edit-sketch" onClick={() => onEditEntity(selected.id)}>
                <Icon name="grid" size={11} /> Edit line / arc sketch
              </button>
            </>
          ) : null}
          {selected.kind === "feature_pattern" ? (
            <div className="brep-pattern-target">
              <label className="brep-feature-field">
                <span className="mono">Target feature</span>
                <select
                  aria-label="Pattern target"
                  value={String(selected.values.target ?? "")}
                  onChange={(event) => onUpdate(selected.id, "target", event.target.value)}
                >
                  <option value="">Choose an earlier operation…</option>
                  {features
                    .slice(0, selectedIndex)
                    .filter(isPatternableFeature)
                    .map((feature) => (
                      <option key={feature.id} value={feature.id}>
                        {feature.name}
                      </option>
                    ))}
                </select>
              </label>
              <p className="brep-muted">Patterns only the selected operation. The total count includes the original seed.</p>
            </div>
          ) : null}
          {selected.kind === "mates" ? (
            <>
              <MateEditor
                feature={selected}
                bodies={bodyIds}
                groups={subassemblyIds}
                onChange={(value) => onUpdate(selected.id, "mates", value)}
                onPickAnchor={(mateIndex, side, mateType) =>
                  onPickAnchor(selected.id, mateIndex, side, mateType)
                }
              />
              <MotionEditor
                key={selected.id}
                feature={selected}
                mates={readMateRows(selected.values.mates)}
                bodies={features
                  .filter((feature) => feature.kind === "body")
                  .map((feature) => String(feature.values.body_id ?? ""))
                  .filter(Boolean)}
                onChange={(value) => onUpdate(selected.id, "motion", value)}
              />
            </>
          ) : (
            <div className="brep-feature-fields">
              {fieldsFor(selected).map((field) => {
                if (selected.kind === "body" && field.key === "group") {
                  return (
                    <label className="brep-feature-field" key={field.key}>
                      <span className="mono">{field.label}</span>
                      <select
                        aria-label={`${selected.name} subassembly`}
                        value={String(selected.values.group ?? "")}
                        onChange={(event) => onUpdate(selected.id, "group", event.target.value)}
                      >
                        <option value="">Root assembly</option>
                        {subassemblyIds.map((group) => (
                          <option key={group} value={group}>{group}</option>
                        ))}
                      </select>
                    </label>
                  );
                }
                if (selected.kind === "body" && field.key === "file") {
                  return selected.values.shape === "step" ? (
                    <BodyAssetPicker
                      key={field.key}
                      feature={selected}
                      assets={assets}
                      onChange={(name) => onUpdate(selected.id, "file", name)}
                      onUpload={onUploadAsset}
                    />
                  ) : null;
                }
                return (
                  <label className="brep-feature-field" key={field.key}>
                    <span className="mono">{field.label}</span>
                    {field.type === "select" ? (
                      <select
                        value={String(selected.values[field.key] ?? "")}
                        onChange={(event) => {
                          onUpdate(selected.id, field.key, event.target.value);
                          if (
                            selected.kind === "body" &&
                            field.key === "shape" &&
                            event.target.value === "step" &&
                            !selected.values.file &&
                            assets[0]
                          ) {
                            onUpdate(selected.id, "file", assets[0].name);
                          }
                        }}
                      >
                        {field.options?.map((option) => (
                          <option key={option.value} value={option.value}>{option.label}</option>
                        ))}
                      </select>
                    ) : field.type === "textarea" ? (
                      <textarea
                        value={String(selected.values[field.key] ?? "")}
                        onChange={(event) => onUpdate(selected.id, field.key, event.target.value)}
                      />
                    ) : (
                      <input
                        type={field.type === "number" ? "number" : "text"}
                        value={String(selected.values[field.key] ?? "")}
                        min={field.min}
                        max={field.max}
                        step={field.step}
                        readOnly={field.readOnly}
                        onChange={(event) =>
                          onUpdate(
                            selected.id,
                            field.key,
                            field.type === "number" ? Number(event.target.value) : event.target.value,
                          )
                        }
                      />
                    )}
                  </label>
                );
              })}
            </div>
          )}
          <button className="btn btn-primary v2-small brep-feature-build" onClick={onBuild} disabled={busy || !features.length}>
            <Icon name="refresh" size={11} /> {busy ? "Building…" : "Apply & rebuild"}
          </button>
        </div>
      ) : null}

      <details className="brep-generated">
        <summary className="mono">Generated build123d source</summary>
        <pre>{generated}</pre>
      </details>
      <button className="brep-switch-script" onClick={onSwitchScript} disabled={busy}>
        Edit as script instead
      </button>
    </section>
  );
}
