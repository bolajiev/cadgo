"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/ui/Icon";
import { BrepViewer, type BrepPickMarker } from "./BrepViewer";
import { ConstrainedSketchEditor } from "./ConstrainedSketchEditor";
import { EntitySketchEditor } from "./EntitySketchEditor";
import { FeatureTimeline } from "./FeatureTimeline";
import {
  cancelBrepAgentRun,
  compileBrepProject,
  deleteBrepProject,
  fetchBrepAgentRuns,
  fetchBrepAssets,
  fetchBrepProject,
  fetchBrepTopologies,
  forkBrepProject,
  renameBrepProject,
  startBrepAgentRun,
  uploadBrepAsset,
  brepAgentRunEventsUrl,
} from "@/lib/brep/client";
import { applyBrepParameters, parseBrepParameters, parameterRecord } from "@/lib/brep/validate";
import {
  createFeature,
  featuresToSource,
  type BrepFeature,
  type BrepFeatureKind,
} from "@/lib/brep/features";
import type {
  BrepAgentBudget,
  BrepAgentLiveUsage,
  BrepAgentRunEvent,
  BrepAgentRunRecord,
  BrepAgentStatus,
  BrepAsset,
  BrepChatMessage,
  BrepProject,
} from "@/lib/brep/types";
import { DEFAULT_BREP_AGENT_BUDGET } from "@/lib/brep/agent-budget";
import {
  bodyFromValues,
  parseMates,
  solveMates,
  type AssemblyMate,
  type Vec3,
} from "@/lib/brep/mates";
import { pickableAnchors } from "@/lib/brep/topology";
import { viewerMotionFor } from "@/lib/brep/motion";
import { planViewerMotion } from "@/lib/brep/motion-plan";
import { IDENTITY_QUAT, quatRotate, type Quat } from "@/lib/brep/transform";

function fmt(value: number | undefined, digits = 1): string {
  if (!Number.isFinite(value ?? NaN)) return "—";
  return (value as number).toFixed(digits);
}

function when(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(undefined, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

function toViewerPoint(point: Vec3): [number, number, number] {
  // The GLB exporter maps CAD Z-up to glTF Y-up by swapping Y and Z.
  return [point[0], point[2], point[1]];
}

function statusLabel(status: BrepAgentStatus): string {
  switch (status) {
    case "done":
      return "done";
    case "cancelled":
      return "stopped by user";
    case "time_budget":
      return "time budget";
    case "cost_budget":
      return "cost budget";
    case "turn_budget":
      return "turn budget";
    case "error":
      return "error";
  }
}

type AnchorPick = {
  featureId: string;
  mateIndex: number;
  side: "a" | "b";
  mateType: AssemblyMate["type"];
};

export function BrepStudio({ id }: { id: string }) {
  const router = useRouter();
  const [project, setProject] = useState<BrepProject | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [forking, setForking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [source, setSource] = useState("");
  const [params, setParams] = useState<Record<string, number>>({});
  const [features, setFeatures] = useState<BrepFeature[] | null>(null);
  const [assets, setAssets] = useState<BrepAsset[]>([]);
  const [selectedFeatureId, setSelectedFeatureId] = useState<string | null>(null);
  const [newFeatureKind, setNewFeatureKind] = useState<BrepFeatureKind>("sketch");
  const [featureDirty, setFeatureDirty] = useState(false);
  const [anchorPick, setAnchorPick] = useState<AnchorPick | null>(null);
  const [pickMarkers, setPickMarkers] = useState<BrepPickMarker[]>([]);
  const [pickLoading, setPickLoading] = useState(false);
  const [sketchEditorId, setSketchEditorId] = useState<string | null>(null);
  const [entityEditorId, setEntityEditorId] = useState<string | null>(null);
  const [chat, setChat] = useState<BrepChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [agentBudget, setAgentBudget] = useState<BrepAgentBudget>({ ...DEFAULT_BREP_AGENT_BUDGET });
  const [agentRunning, setAgentRunning] = useState(false);
  const [agentElapsed, setAgentElapsed] = useState(0);
  const [agentStartedAt, setAgentStartedAt] = useState<number | null>(null);
  const [liveRun, setLiveRun] = useState<BrepAgentRunRecord | null>(null);
  const [liveEvents, setLiveEvents] = useState<BrepAgentRunEvent[]>([]);
  const [liveUsage, setLiveUsage] = useState<BrepAgentLiveUsage | null>(null);
  const [liveTokens, setLiveTokens] = useState("");
  const eventSourceRef = useRef<EventSource | null>(null);
  const runFinishedRef = useRef(false);
  const [title, setTitle] = useState("");
  const [mobileTab, setMobileTab] = useState<"view" | "params" | "agent">("view");
  const chatRef = useRef<HTMLDivElement>(null);
  const pickRequestRef = useRef(0);

  const applyProject = (next: BrepProject) => {
    setProject(next);
    setSource(applyBrepParameters(next.source, next.parameters));
    setParams(next.parameters);
    setFeatures(next.features ?? null);
    setSelectedFeatureId((current) =>
      current && next.features?.some((feature) => feature.id === current) ? current : next.features?.[0]?.id ?? null,
    );
    setFeatureDirty(false);
    setChat(next.chat);
    setTitle(next.name);
  };

  function closeAgentStream() {
    eventSourceRef.current?.close();
    eventSourceRef.current = null;
  }

  async function finishStreamRun(event: Extract<BrepAgentRunEvent, { type: "run_finished" }>) {
    if (runFinishedRef.current) return;
    runFinishedRef.current = true;
    closeAgentStream();
    setAgentRunning(false);
    setBusy(false);
    setLiveRun(null);
    setLiveEvents([]);
    setLiveUsage(null);
    setLiveTokens("");
    setAgentStartedAt(null);
    const next = await fetchBrepProject(id).catch(() => null);
    if (next) applyProject(next);
    if (event.status === "error") {
      setError(event.summary);
      setNotice(null);
    } else {
      setError(null);
      setNotice(
        event.status === "done"
          ? `Agent finished · ${event.usage.turns} turns · ${event.usage.toolCalls} tools · ${(event.usage.elapsedMs / 1000).toFixed(1)}s · $${event.usage.costUsd.toFixed(4)}`
          : event.summary,
      );
    }
  }

  function handleRunEvent(event: BrepAgentRunEvent) {
    if (event.type === "token") {
      setLiveTokens((current) => (current + event.text).slice(-16_000));
      return;
    }
    if (event.type === "usage") {
      setLiveUsage(event.usage);
      return;
    }
    if (event.type === "run_finished") {
      void finishStreamRun(event);
      return;
    }
    setLiveEvents((current) =>
      current.some((entry) => entry.seq === event.seq) ? current : [...current, event].slice(-80),
    );
  }

  function subscribeToRun(run: BrepAgentRunRecord) {
    closeAgentStream();
    runFinishedRef.current = false;
    const source = new EventSource(brepAgentRunEventsUrl(id, run.id));
    eventSourceRef.current = source;
    source.onmessage = (message) => {
      try {
        const event = JSON.parse(message.data) as BrepAgentRunEvent;
        if (event && typeof event.seq === "number" && typeof event.type === "string") handleRunEvent(event);
      } catch {
        // Ignore malformed event frames; the stream keeps its own sequence.
      }
    };
    source.onerror = () => {
      if (eventSourceRef.current === source) {
        setNotice("Agent stream reconnecting — the project run continues on the server.");
      }
    };
  }

  function resumeRun(run: BrepAgentRunRecord) {
    setLiveRun(run);
    setAgentBudget(run.budget);
    setAgentRunning(true);
    setBusy(true);
    setAgentStartedAt(Date.parse(run.createdAt) || Date.now());
    setLiveEvents([]);
    setLiveUsage(null);
    setLiveTokens("");
    subscribeToRun(run);
  }

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetchBrepProject(id)
      .then((next) => {
        if (!cancelled) applyProject(next);
      })
      .catch((loadError) => {
        if (!cancelled) setError(loadError instanceof Error ? loadError.message : "Could not load the B-Rep project.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    let cancelled = false;
    fetchBrepAssets(id)
      .then((next) => {
        if (!cancelled) setAssets(next);
      })
      .catch(() => {
        if (!cancelled) setAssets([]);
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  useEffect(() => {
    pickRequestRef.current += 1;
    setAnchorPick(null);
    setPickMarkers([]);
    setPickLoading(false);
  }, [id]);

  useEffect(() => {
    eventSourceRef.current?.close();
    eventSourceRef.current = null;
    setLiveRun(null);
    setLiveEvents([]);
    setLiveUsage(null);
    setLiveTokens("");
    setAgentRunning(false);
    setAgentStartedAt(null);
    runFinishedRef.current = false;
    return () => {
      eventSourceRef.current?.close();
      eventSourceRef.current = null;
    };
  }, [id]);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const runs = await fetchBrepAgentRuns(id).catch(() => []);
      if (cancelled) return;
      const active = runs.find((run) => run.status === "running");
      if (active) {
        resumeRun(active);
        setNotice("Reconnected to the active project agent run.");
      }
    }, 500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    const node = chatRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [chat, busy, liveEvents, liveTokens]);

  useEffect(() => {
    if (!agentRunning) return;
    const started = agentStartedAt ?? Date.now();
    setAgentElapsed(Math.max(0, Date.now() - started));
    const timer = window.setInterval(() => setAgentElapsed(Math.max(0, Date.now() - started)), 250);
    return () => window.clearInterval(timer);
  }, [agentRunning, agentStartedAt]);

  const rawViewerMotion = useMemo(() => viewerMotionFor(features), [features]);
  const viewerMotion = useMemo(
    () => (rawViewerMotion ? planViewerMotion(rawViewerMotion) : null),
    [rawViewerMotion],
  );
  const hasKinematics = useMemo(
    () => Boolean(features?.some((feature) => feature.kind === "mates")),
    [features],
  );
  const subassemblyCount = useMemo(
    () => features?.filter((feature) => feature.kind === "subassembly").length ?? 0,
    [features],
  );

  const measurable = useMemo(() => {
    const latest = project?.latest;
    if (!latest) return null;
    return [
      { label: "X", value: `${fmt(latest.metrics.dimensions.x)} mm` },
      { label: "Y", value: `${fmt(latest.metrics.dimensions.y)} mm` },
      { label: "Z", value: `${fmt(latest.metrics.dimensions.z)} mm` },
      { label: "Volume", value: `${fmt(latest.metrics.volume / 1000)} cm³` },
      { label: "Faces", value: String(latest.metrics.faces) },
      { label: "Triangles", value: String(latest.metrics.triangles) },
    ];
  }, [project?.latest]);

  async function reload() {
    try {
      applyProject(await fetchBrepProject(id));
    } catch {
      // Keep the current copy if the reload itself fails.
    }
  }

  async function uploadAsset(file: File): Promise<BrepAsset> {
    const asset = await uploadBrepAsset(id, file);
    setAssets((current) =>
      [...current.filter((entry) => entry.name !== asset.name), asset].sort((left, right) =>
        left.name.localeCompare(right.name),
      ),
    );
    setNotice(`Uploaded ${asset.name}. Choose it for an assembly body.`);
    return asset;
  }

  function cancelAnchorPick() {
    pickRequestRef.current += 1;
    setAnchorPick(null);
    setPickMarkers([]);
    setPickLoading(false);
  }

  async function startAnchorPick(
    featureId: string,
    mateIndex: number,
    side: "a" | "b",
    mateType: AssemblyMate["type"],
  ) {
    if (busy) return;
    const builtBodies = JSON.stringify((project?.features ?? []).filter((feature) => feature.kind === "body"));
    const liveBodies = JSON.stringify((features ?? []).filter((feature) => feature.kind === "body"));
    if (!project?.latest || builtBodies !== liveBodies) {
      setError("Build the current body features before picking real B-Rep topology.");
      return;
    }
    setError(null);
    const request = ++pickRequestRef.current;
    setAnchorPick({ featureId, mateIndex, side, mateType });
    setPickMarkers([]);
    setPickLoading(true);
    try {
      const response = await fetchBrepTopologies(id);
      if (pickRequestRef.current !== request) return;
      if (response.warnings.length) setNotice(response.warnings[0]);
      const builtFeatures = project?.features ?? features ?? [];
      const bodies = builtFeatures
        .filter((feature) => feature.kind === "body")
        .map((feature) => bodyFromValues(String(feature.values.body_id ?? ""), feature.values))
        .filter((body): body is NonNullable<typeof body> => Boolean(body));
      const bodyById = new Map(bodies.map((body) => [body.id, body]));
      const placements = new Map(
        bodies.map((body) => [
          body.id,
          { x: body.x, y: body.y, z: body.z, rotation: [...IDENTITY_QUAT] as Quat },
        ]),
      );
      const matesFeature = builtFeatures.find((feature) => feature.kind === "mates");
      if (matesFeature) {
        const mates = parseMates(matesFeature.values.mates, bodies);
        if (mates?.length) {
          const solved = solveMates(bodies, mates);
          if (solved.ok) {
            for (const [bodyId, placement] of solved.placements) placements.set(bodyId, placement);
          }
        }
      }

      const markers: BrepPickMarker[] = [];
      for (const topology of response.topologies) {
        const body = bodyById.get(topology.bodyId);
        const placement = placements.get(topology.bodyId);
        if (!body || !placement) continue;
        for (const pickable of pickableAnchors(topology, mateType)) {
          const local = pickable.anchor.face?.point ?? pickable.anchor.edge?.point;
          if (!local) continue;
          const rotated = quatRotate(placement.rotation, local);
          const global: Vec3 = [
            placement.x + rotated[0],
            placement.y + rotated[1],
            placement.z + rotated[2],
          ];
          const direction =
            pickable.anchor.face?.normal ?? pickable.anchor.face?.axis ?? pickable.anchor.edge?.direction;
          const rotatedDirection = direction ? quatRotate(placement.rotation, direction) : undefined;
          markers.push({
            id: `${topology.bodyId}:${pickable.kind}:${pickable.label}`,
            label: pickable.label,
            bodyId: topology.bodyId,
            kind: pickable.kind,
            position: toViewerPoint(global),
            direction: rotatedDirection ? toViewerPoint(rotatedDirection) : undefined,
            anchor: pickable.anchor,
          });
        }
      }
      if (!markers.length) {
        throw new Error(
          mateType === "concentric" || mateType === "slider" || mateType === "revolute"
            ? "No cylindrical faces or edges are available. Pick a cylindrical face or an edge."
            : "No planar faces are available for this mate.",
        );
      }
      setPickMarkers(markers);
    } catch (pickError) {
      if (pickRequestRef.current !== request) return;
      setError(pickError instanceof Error ? pickError.message : "Could not load the B-Rep topology.");
      cancelAnchorPick();
    } finally {
      if (pickRequestRef.current === request) setPickLoading(false);
    }
  }

  function applyPickedAnchor(marker: BrepPickMarker) {
    if (!anchorPick || !features) return;
    const feature = features.find((entry) => entry.id === anchorPick.featureId);
    if (!feature) {
      cancelAnchorPick();
      return;
    }
    let rows: unknown;
    try {
      rows = JSON.parse(String(feature.values.mates ?? "[]"));
    } catch {
      setError("The mates JSON could not be read.");
      cancelAnchorPick();
      return;
    }
    if (!Array.isArray(rows) || !rows[anchorPick.mateIndex]) {
      setError("That mate no longer exists.");
      cancelAnchorPick();
      return;
    }
    const row = rows[anchorPick.mateIndex] as Record<string, unknown>;
    rows[anchorPick.mateIndex] = { ...row, [anchorPick.side]: marker.anchor };
    updateFeature(feature.id, "mates", JSON.stringify(rows));
    setNotice(`Picked ${marker.label} on ${marker.bodyId}. Apply & rebuild to solve it.`);
    cancelAnchorPick();
  }

  async function build(nextSource = source, nextParams = params) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const next = await compileBrepProject(id, { source: nextSource, parameters: nextParams });
      applyProject(next);
      if (next.latest) {
        setNotice(`Built v${next.latest.version} · ${fmt(next.latest.metrics.dimensions.x)} × ${fmt(next.latest.metrics.dimensions.y)} × ${fmt(next.latest.metrics.dimensions.z)} mm`);
      }
    } catch (buildError) {
      setError(buildError instanceof Error ? buildError.message : "The B-Rep build failed.");
      await reload();
    } finally {
      setBusy(false);
    }
  }

  async function send(event?: FormEvent) {
    event?.preventDefault();
    const text = draft.trim();
    if (!text || busy) return;
    setDraft("");
    setBusy(true);
    setError(null);
    setNotice(null);
    setAgentRunning(true);
    setAgentStartedAt(Date.now());
    setAgentElapsed(0);
    setLiveEvents([]);
    setLiveUsage(null);
    setLiveTokens("");
    runFinishedRef.current = false;
    setChat((current) => [
      ...current,
      { id: `local-${Date.now()}`, role: "user", text, at: new Date().toISOString() },
    ]);
    try {
      const run = await startBrepAgentRun(id, text, agentBudget);
      setLiveRun(run);
      setAgentBudget(run.budget);
      setAgentStartedAt(Date.parse(run.createdAt) || Date.now());
      subscribeToRun(run);
    } catch (startError) {
      const runs = await fetchBrepAgentRuns(id).catch(() => []);
      const active = runs.find((run) => run.status === "running");
      if (active) {
        setChat((current) => current.filter((message) => !message.id.startsWith("local-")));
        resumeRun(active);
        setNotice("A project-scoped run was already active; reconnected to it.");
      } else {
        setError(startError instanceof Error ? startError.message : "The B-Rep agent run could not start.");
        setBusy(false);
        setAgentRunning(false);
        setLiveRun(null);
        setAgentStartedAt(null);
        await reload();
      }
    }
  }

  async function stopAgent() {
    if (!liveRun) {
      setNotice("No live project run is active.");
      return;
    }
    setNotice("Stopping the project agent run…");
    try {
      const cancelled = await cancelBrepAgentRun(id, liveRun.id);
      if (cancelled.status !== "running" && cancelled.usage) {
        void finishStreamRun({
          type: "run_finished",
          seq: 0,
          at: new Date().toISOString(),
          status: cancelled.usage.status,
          summary: cancelled.summary ?? "Stopped.",
          usage: cancelled.usage,
        });
      }
    } catch (cancelError) {
      setError(cancelError instanceof Error ? cancelError.message : "Could not cancel the agent run.");
    }
  }

  function applySource() {
    const defaults = parameterRecord(parseBrepParameters(source));
    setParams(defaults);
    void build(source, defaults);
  }

  async function buildFeatures(next: BrepFeature[] | null = features) {
    if (!next?.length || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await compileBrepProject(id, { features: next });
      applyProject(result);
      setNotice(`Feature timeline built v${result.latest?.version ?? "?"}.`);
    } catch (buildError) {
      setError(buildError instanceof Error ? buildError.message : "The feature timeline did not build.");
      await reload();
    } finally {
      setBusy(false);
    }
  }

  function saveConstrainedSketch(values: Record<string, string | number>) {
    if (!sketchEditorId) return;
    const next = features?.map((feature) =>
      feature.id === sketchEditorId ? { ...feature, values: { ...feature.values, ...values } } : feature,
    ) ?? null;
    setSketchEditorId(null);
    if (!next) return;
    setFeatures(next);
    setFeatureDirty(true);
    void buildFeatures(next);
  }

  function saveEntitySketch(values: Record<string, string | number>) {
    if (!entityEditorId) return;
    const next = features?.map((feature) =>
      feature.id === entityEditorId ? { ...feature, values: { ...feature.values, ...values } } : feature,
    ) ?? null;
    setEntityEditorId(null);
    if (!next) return;
    setFeatures(next);
    setFeatureDirty(true);
    void buildFeatures(next);
  }

  function updateFeature(id: string, key: string, value: string | number) {
    setFeatures((current) =>
      current?.map((feature) =>
        feature.id === id ? { ...feature, values: { ...feature.values, [key]: value } } : feature,
      ) ?? null,
    );
    // Playback is a viewer preview and does not change the built geometry.
    if (key !== "motion") setFeatureDirty(true);
  }

  function addFeature() {
    const feature = createFeature(newFeatureKind);
    setFeatures((current) => [...(current ?? []), feature]);
    setSelectedFeatureId(feature.id);
    setFeatureDirty(true);
  }

  function removeFeature(id: string) {
    setFeatures((current) => {
      const next = current?.filter((feature) => feature.id !== id) ?? null;
      if (selectedFeatureId === id) setSelectedFeatureId(next?.[0]?.id ?? null);
      return next;
    });
    setFeatureDirty(true);
  }

  function moveFeature(id: string, direction: -1 | 1) {
    setFeatures((current) => {
      if (!current) return current;
      const index = current.findIndex((feature) => feature.id === id);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
    setFeatureDirty(true);
  }

  async function switchToScript() {
    if (!features?.length || busy) return;
    setBusy(true);
    setError(null);
    try {
      const generated = featuresToSource(features);
      const result = await compileBrepProject(id, { source: generated });
      applyProject(result);
      setNotice("Switched to editable build123d script mode.");
    } catch (buildError) {
      setError(buildError instanceof Error ? buildError.message : "Could not switch to script mode.");
      await reload();
    } finally {
      setBusy(false);
    }
  }

  function rebuildParams() {
    const updated = applyBrepParameters(source, params);
    const defaults = parameterRecord(parseBrepParameters(updated));
    setSource(updated);
    setParams(defaults);
    void build(updated, defaults);
  }

  async function rename() {
    if (!project || title.trim() === project.name || !title.trim()) return;
    try {
      const next = await renameBrepProject(id, title.trim());
      applyProject(next);
    } catch (renameError) {
      setError(renameError instanceof Error ? renameError.message : "Could not rename the project.");
    }
  }

  async function remove() {
    if (!project || !window.confirm(`Delete "${project.name}" and its STEP history?`)) return;
    try {
      await deleteBrepProject(id);
      router.push("/brep");
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : "Could not delete the project.");
    }
  }

  async function fork() {
    if (!project || forking) return;
    setForking(true);
    setError(null);
    try {
      const result = await forkBrepProject(project.id);
      router.push(`/brep/${result.project.id}`);
    } catch (forkError) {
      setError(forkError instanceof Error ? forkError.message : "Could not fork the project.");
      setForking(false);
    }
  }

  if (loading) {
    return (
      <div className="brep-studio brep-loading">
        <span className="status-dot busy" />
        <span className="mono">Opening the B-Rep kernel…</span>
      </div>
    );
  }

  if (!project) {
    return (
      <div className="brep-studio brep-loading">
        <Icon name="warning" size={20} />
        <span>{error ?? "B-Rep project not found."}</span>
        <Link className="btn" href="/brep">All B-Rep projects</Link>
      </div>
    );
  }

  const latest = project.latest;
  const valid = latest?.validation.valid ?? false;
  const featureMode = Boolean(features?.length);

  return (
    <div className="brep-studio" data-mobile-tab={mobileTab}>
      <header className="brep-top">
        <Link className="brep-brand" href="/brep" aria-label="B-Rep projects">
          <span className="brand-word">cad<span>go</span></span>
          <span className="brep-badge mono">Real CAD</span>
        </Link>
        <input
          className="brep-title"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          onBlur={() => void rename()}
          aria-label="B-Rep project title"
        />
        <div className="brep-top-actions">
          <span className={`brep-valid ${valid ? "is-valid" : "is-error"}`}>
            <span className="status-dot" /> {valid ? "Valid B-Rep" : latest ? "Invalid" : "No build"}
          </span>
          <Link className="btn brep-top-library" href="/brep">
            <Icon name="folder" size={12} /> All parts
          </Link>
          <button className="btn brep-top-library" onClick={() => void fork()} disabled={forking}>
            <Icon name={forking ? "refresh" : "copy"} size={12} /> {forking ? "Forking…" : "Fork"}
          </button>
          {latest ? (
            <>
              <Link className="btn brep-top-export" href={`/brep/${id}/drawing`}>
                <Icon name="layers" size={12} /> Drawing
              </Link>
              <a className="btn brep-top-export" href={`/api/brep/${id}/asset/step`} download>
                <Icon name="download" size={12} /> STEP
              </a>
              <a className="btn brep-top-export" href={`/api/brep/${id}/asset/stl`} download>
                STL
              </a>
              {hasKinematics ? (
                <>
                  <a
                    className="btn brep-top-export"
                    href={`/api/brep/${id}/asset/kinematics`}
                    download
                  >
                    Joints
                  </a>
                  <a
                    className="btn brep-top-export"
                    href={`/api/brep/${id}/asset/urdf`}
                    download
                  >
                    URDF
                  </a>
                  {latest.nestedStep ? (
                    <a
                      className="btn brep-top-export"
                      href={`/api/brep/${id}/asset/assembly`}
                      download
                    >
                      Assembly STEP
                    </a>
                  ) : null}
                </>
              ) : null}
            </>
          ) : null}
        </div>
      </header>

      <nav className="brep-mobile-tabs" aria-label="B-Rep panels">
        <button className={mobileTab === "params" ? "active" : ""} onClick={() => setMobileTab("params")}>
          <Icon name={featureMode ? "layers" : "sliders"} size={13} /> {featureMode ? "Features" : "Parameters"}
        </button>
        <button className={mobileTab === "view" ? "active" : ""} onClick={() => setMobileTab("view")}>
          <Icon name="cube" size={13} /> View
        </button>
        <button className={mobileTab === "agent" ? "active" : ""} onClick={() => setMobileTab("agent")}>
          <Icon name="spark" size={13} /> AI
        </button>
      </nav>

      <main className="brep-main">
        <aside className="brep-side">
          <section className="brep-panel">
            <div className="brep-panel-head">
              <span className="eyebrow">B-Rep model</span>
              <span className="mono">{latest ? `v${latest.version}` : "empty"}</span>
            </div>
            {measurable ? (
              <div className="brep-metrics">
                {measurable.map((item) => (
                  <div key={item.label}>
                    <span>{item.label}</span>
                    <strong>{item.value}</strong>
                  </div>
                ))}
              </div>
            ) : (
              <p className="brep-muted">Build the script to produce OpenCascade geometry.</p>
            )}
            {latest ? (
              <div className={`brep-validation ${valid ? "is-valid" : "is-error"}`}>
                <Icon name={valid ? "check" : "warning"} size={12} />
                <span>{valid ? "OpenCascade validation passed" : latest.validation.message}</span>
              </div>
            ) : null}
            {latest?.collisions?.checked ? (
              <div
                className={`brep-validation ${latest.collisions.collisions ? "is-error" : "is-valid"}`}
              >
                <Icon name={latest.collisions.collisions ? "warning" : "check"} size={12} />
                <span>
                  {latest.collisions.collisions
                    ? `${latest.collisions.collisions} body interference${latest.collisions.collisions === 1 ? "" : "s"} · exact B-Rep`
                    : `No body interference · ${latest.collisions.solidCount} solids checked`}
                  {latest.collisions.touching
                    ? ` · ${latest.collisions.touching} touching`
                    : ""}
                </span>
              </div>
            ) : null}
            {latest?.collisions?.checked && latest.collisions.collisions > 0 ? (
              <p className="brep-muted">
                {latest.collisions.pairs
                  .filter((pair) => pair.status === "collision")
                  .map((pair) => `${pair.a} ↔ ${pair.b} (${pair.overlap.toFixed(2)} mm³)`)
                  .join(" · ")}
              </p>
            ) : null}
            {latest?.nestedStep ? (
              <div className="brep-validation is-valid">
                <Icon name="layers" size={12} />
                <span>
                  Nested assembly STEP · {subassemblyCount} subassembl
                  {subassemblyCount === 1 ? "y" : "ies"}
                </span>
              </div>
            ) : null}
            {subassemblyCount > 0 && latest?.nestedStepError ? (
              <div className="brep-validation is-error">
                <Icon name="warning" size={12} />
                <span>Nested STEP: {latest.nestedStepError.slice(0, 160)}</span>
              </div>
            ) : null}
            {project.lastError ? <pre className="brep-error-log">{project.lastError.slice(0, 1200)}</pre> : null}
            <div className="brep-panel-actions">
              <button className="btn v2-small" onClick={() => void build()} disabled={busy}>
                <Icon name="refresh" size={11} /> {agentRunning ? "Agent working…" : busy ? "Building…" : "Rebuild"}
              </button>
              {latest ? (
                <div className="brep-export-links">
                  <a className="btn v2-small" href={`/api/brep/${id}/asset/step`} download>STEP</a>
                  <a className="btn v2-small" href={`/api/brep/${id}/asset/stl`} download>STL</a>
                  <a className="btn v2-small" href={`/api/brep/${id}/asset/glb`} download>GLB</a>
                  {hasKinematics ? (
                    <>
                      <a className="btn v2-small" href={`/api/brep/${id}/asset/kinematics`} download>Joints</a>
                      <a className="btn v2-small" href={`/api/brep/${id}/asset/urdf`} download>URDF</a>
                    </>
                  ) : null}
                  {latest.nestedStep ? (
                    <a className="btn v2-small" href={`/api/brep/${id}/asset/assembly`} download>
                      Assembly STEP
                    </a>
                  ) : null}
                </div>
              ) : null}
            </div>
          </section>

          {featureMode && features ? (
            <FeatureTimeline
              features={features}
              selectedId={selectedFeatureId}
              assets={assets}
              newKind={newFeatureKind}
              dirty={featureDirty}
              busy={busy}
              onSelect={setSelectedFeatureId}
              onNewKind={setNewFeatureKind}
              onAdd={addFeature}
              onUpdate={updateFeature}
              onRemove={removeFeature}
              onMove={moveFeature}
              onBuild={() => void buildFeatures()}
              onSwitchScript={() => void switchToScript()}
              onEditSketch={setSketchEditorId}
              onEditEntity={setEntityEditorId}
              onUploadAsset={uploadAsset}
              onPickAnchor={startAnchorPick}
            />
          ) : (
            <>
              <section className="brep-panel">
                <div className="brep-panel-head">
                  <span className="eyebrow">Parameters</span>
                  <span className="mono">mm</span>
                </div>
                <div className="brep-params">
                  {Object.entries(params).map(([name, value]) => (
                    <label className="brep-param" key={name}>
                      <span className="mono">{name}</span>
                      <input
                        type="number"
                        step="0.1"
                        value={value}
                        onChange={(event) => {
                          const next = Number(event.target.value);
                          if (Number.isFinite(next)) setParams((current) => ({ ...current, [name]: next }));
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            rebuildParams();
                          }
                        }}
                      />
                    </label>
                  ))}
                  {!Object.keys(params).length ? <p className="brep-muted">No numeric top-level parameters yet.</p> : null}
                </div>
                <button className="btn btn-primary v2-small brep-build-params" onClick={rebuildParams} disabled={busy}>
                  <Icon name="refresh" size={11} /> Rebuild with parameters
                </button>
              </section>

              <section className="brep-panel brep-source-panel">
                <div className="brep-panel-head">
                  <span className="eyebrow">build123d source</span>
                  <span className="mono">Python</span>
                </div>
                <textarea
                  className="brep-code"
                  value={source}
                  onChange={(event) => setSource(event.target.value)}
                  spellCheck={false}
                  aria-label="build123d source"
                />
                <div className="brep-panel-actions">
                  <button className="btn v2-small" onClick={applySource} disabled={busy}>
                    <Icon name="play" size={11} /> Apply & build
                  </button>
                  <span className="mono brep-muted">STEP · mm · OpenCascade</span>
                </div>
              </section>
            </>
          )}

          <section className="brep-panel">
            <div className="brep-panel-head">
              <span className="eyebrow">Build history</span>
              <span className="mono">{project.history.length}</span>
            </div>
            <div className="brep-history">
              {project.history.map((buildItem) => (
                <div className={`brep-history-row ${buildItem.validation.valid ? "is-valid" : ""}`} key={buildItem.label}>
                  <span className="mono">v{buildItem.version}</span>
                  <span>
                    {fmt(buildItem.metrics.dimensions.x)} × {fmt(buildItem.metrics.dimensions.y)} × {fmt(buildItem.metrics.dimensions.z)}
                  </span>
                  <span className="mono">{when(buildItem.builtAt)}</span>
                </div>
              ))}
              {!project.history.length ? <p className="brep-muted">No successful builds yet.</p> : null}
            </div>
            <button className="brep-delete" onClick={() => void remove()} disabled={busy}>
              Delete B-Rep project
            </button>
          </section>
        </aside>

        <section className="brep-view">
          {latest ? (
            <BrepViewer
              url={`/api/brep/${id}/asset/glb`}
              version={latest.label}
              motion={anchorPick ? null : viewerMotion}
              pick={
                anchorPick
                  ? {
                      markers: pickMarkers,
                      loading: pickLoading,
                      onPick: applyPickedAnchor,
                      onCancel: cancelAnchorPick,
                    }
                  : null
              }
            />
          ) : (
            <div className="brep-view-empty">
              <Icon name="cube" size={34} />
              <h2>No B-Rep yet</h2>
              <p>Ask the AI for a part or edit the script and build.</p>
            </div>
          )}
          {busy && !agentRunning ? (
            <div className="brep-build-overlay">
              <span className="brep-build-orb"><Icon name="cube" size={20} /></span>
              <span className="eyebrow">OpenCascade</span>
              <strong>Building a real solid…</strong>
              <p className="mono">STEP · B-Rep validation · GLB mesh</p>
            </div>
          ) : null}
          {latest ? (
            <div className="brep-viewer-meta mono">
              {latest.metrics.faces} faces · {latest.metrics.edges} edges · {fmt(latest.metrics.volume / 1000)} cm³
            </div>
          ) : null}
          {notice ? (
            <button className="brep-notice" onClick={() => setNotice(null)}>
              <Icon name="check" size={11} /> {notice}
            </button>
          ) : null}
        </section>

        <aside className="brep-agent">
          <header className="brep-agent-head">
            <div>
              <span className="eyebrow">B-Rep agent</span>
              <strong>Cadgo · build123d</strong>
            </div>
            <span className="brep-badge mono">AI</span>
          </header>
          <div className="brep-agent-context mono">
            <Icon name="cube" size={11} /> OpenCascade · {latest ? `${latest.metrics.faces} faces` : "no solid"}
          </div>
          <div className="brep-agent-budget">
            <span className="mono">Budget</span>
            <label title="0 means no time limit">
              <input
                type="number"
                min={0}
                max={3600}
                step={30}
                value={agentBudget.maxSeconds}
                disabled={agentRunning}
                onChange={(event) => setAgentBudget((current) => ({ ...current, maxSeconds: Number(event.target.value) }))}
              />
              <span className="mono">s</span>
            </label>
            <label title="0 means unlimited model turns">
              <input
                type="number"
                min={0}
                max={100}
                step={1}
                value={agentBudget.maxTurns}
                disabled={agentRunning}
                onChange={(event) => setAgentBudget((current) => ({ ...current, maxTurns: Number(event.target.value) }))}
              />
              <span className="mono">turns</span>
            </label>
            <label title="0 means no cost limit">
              <input
                type="number"
                min={0}
                max={100}
                step={0.05}
                value={agentBudget.maxCostUsd}
                disabled={agentRunning}
                onChange={(event) => setAgentBudget((current) => ({ ...current, maxCostUsd: Number(event.target.value) }))}
              />
              <span className="mono">$</span>
            </label>
            {agentRunning ? <span className="brep-agent-elapsed mono">{(agentElapsed / 1000).toFixed(1)}s · stop below</span> : null}
          </div>
          <div className="brep-agent-messages" ref={chatRef}>
            {chat.map((message) => (
              <div className={`brep-message ${message.role}`} key={message.id}>
                <span className="mono">{message.role === "user" ? "You" : "Cadgo"}</span>
                <p>{message.text}</p>
                {message.source ? <span className="brep-message-tag mono">script proposed</span> : null}
                {message.trace?.length ? (
                  <details className="brep-agent-trace">
                    <summary className="mono">
                      {message.trace.filter((event) => event.type === "tool").length} tool steps · {message.usage ? statusLabel(message.usage.status) : "trace"}
                    </summary>
                    <div className="brep-agent-trace-list">
                      {message.trace.map((event, index) => (
                        <div className={`brep-agent-trace-row is-${event.type}`} key={`${event.at}-${index}`}>
                          <span className="mono">{event.tool ?? event.type}</span>
                          <span>{event.summary}</span>
                          {event.durationMs !== undefined ? <em className="mono">{Math.round(event.durationMs)}ms</em> : null}
                        </div>
                      ))}
                    </div>
                  </details>
                ) : null}
                {message.usage ? (
                  <span className="brep-message-tag mono">
                    {message.usage.turns} turns · {message.usage.toolCalls} tools · {(message.usage.elapsedMs / 1000).toFixed(1)}s · ${message.usage.costUsd.toFixed(4)} · {statusLabel(message.usage.status)}
                  </span>
                ) : null}
              </div>
            ))}
            {liveRun && agentRunning && liveTokens ? (
              <div className="brep-message assistant is-streaming">
                <span className="mono">Cadgo · streaming</span>
                <p>
                  {liveTokens}
                  <span className="brep-token-cursor" />
                </p>
              </div>
            ) : null}
            {liveRun && agentRunning ? (
              <div className="brep-live-run">
                <div className="brep-live-head">
                  <span className="mono">Project run · live</span>
                  <span className="mono">{(agentElapsed / 1000).toFixed(1)}s / {agentBudget.maxSeconds === 0 ? "∞" : `${agentBudget.maxSeconds}s`}</span>
                </div>
                <div className="brep-live-usage mono">
                  {liveUsage
                    ? `${liveUsage.turns} turns · ${liveUsage.toolCalls} tools · ${(liveUsage.elapsedMs / 1000).toFixed(1)}s · $${liveUsage.costUsd.toFixed(4)} · budget ${liveUsage.budget.maxTurns === 0 ? "∞" : liveUsage.budget.maxTurns} turns / $${liveUsage.budget.maxCostUsd.toFixed(2)}`
                    : `waiting for first tool event · ${liveRun.id}`}
                </div>
                <div className="brep-live-events">
                  {liveEvents
                    .filter((event) => event.type === "model" || event.type === "tool_start" || event.type === "tool_result" || event.type === "note")
                    .slice(-16)
                    .map((event) => (
                      <div className={`brep-agent-trace-row is-${event.type === "tool_start" || event.type === "tool_result" ? "tool" : event.type}`} key={event.seq}>
                        <span className="mono">
                          {event.type === "model" ? "model" : event.type === "tool_start" || event.type === "tool_result" ? event.tool : "note"}
                        </span>
                        <span>
                          {event.type === "model"
                            ? `Turn ${event.turn}: ${event.tools.length ? event.tools.join(", ") : "final answer"}`
                            : event.type === "tool_start"
                              ? "started"
                              : event.summary}
                        </span>
                        {event.type === "tool_result" ? <em className="mono">{Math.round(event.durationMs)}ms</em> : null}
                      </div>
                    ))}
                  {!liveEvents.length ? <span className="mono brep-muted">stream connected · waiting for model events…</span> : null}
                </div>
                <span className="brep-message-tag mono">reconnect-safe · {liveRun.id}</span>
              </div>
            ) : null}
            {busy && !liveRun ? (
              <div className="brep-thinking">
                <span className="status-dot busy" />
                <span className="mono">starting project-scoped agent run…</span>
              </div>
            ) : null}
          </div>
          {chat.length <= 1 ? (
            <div className="brep-prompts">
              {[
                "Add four M4 mounting holes and a 2 mm chamfer.",
                "Make this 20 mm wider and lighten it with two pockets.",
                "Turn this into a NEMA 17 stepper bracket.",
                "Explain which dimensions are driving this model.",
              ].map((prompt) => (
                <button key={prompt} className="chip" onClick={() => setDraft(prompt)}>{prompt}</button>
              ))}
            </div>
          ) : null}
          {error ? (
            <div className="brep-agent-error">
              <Icon name="warning" size={11} />
              <span>{error}</span>
              <button className="chip" onClick={() => setError(null)}>Dismiss</button>
            </div>
          ) : null}
          <form className="brep-composer" onSubmit={send}>
            <textarea
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  void send();
                }
              }}
              placeholder="Ask for a real CAD change…"
              rows={2}
              disabled={busy}
            />
            <div className="brep-composer-actions">
              <span className="mono">B-Rep · tools · step / inspect / edit / rebuild</span>
              {agentRunning ? (
                <button className="btn v2-small brep-agent-stop" type="button" onClick={stopAgent}>
                  <Icon name="close" size={11} /> Stop
                </button>
              ) : (
                <button className="btn btn-primary v2-small" type="submit" disabled={busy || !draft.trim()}>
                  {busy ? "Working…" : "Ask"} <Icon name="arrow" size={11} />
                </button>
              )}
            </div>
          </form>
        </aside>
      </main>

      {sketchEditorId ? (
        (() => {
          const feature = features?.find((item) => item.id === sketchEditorId);
          return feature ? (
            <ConstrainedSketchEditor
              feature={feature}
              busy={busy}
              onClose={() => setSketchEditorId(null)}
              onApply={saveConstrainedSketch}
            />
          ) : null;
        })()
      ) : null}

      {entityEditorId ? (
        (() => {
          const feature = features?.find((item) => item.id === entityEditorId);
          return feature ? (
            <EntitySketchEditor
              feature={feature}
              busy={busy}
              onClose={() => setEntityEditorId(null)}
              onApply={saveEntitySketch}
            />
          ) : null;
        })()
      ) : null}
    </div>
  );
}
