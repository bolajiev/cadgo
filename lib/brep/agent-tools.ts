import { z } from "zod";
import { assetPath, BrepError, listBrepAssets, projectDirectory, runBrepBuild, saveBrepProject, validateBrepSource } from "./storage";
import { createFeature, featuresToSource, validateFeatureTimeline, type BrepFeature } from "./features";
import { bodyFromValues, parseMates } from "./mates";
import { solveTimelineSketches } from "./sketch-server";
import { applyBrepParameters, parseBrepParameters, parameterRecord } from "./validate";
import { projectTopologies, inspectStepFile } from "./topology-server";
import type { BrepProject } from "./types";

export type BrepToolDefinition = {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
};

export type BrepToolResult = {
  ok: boolean;
  summary: string;
  result: unknown;
};

const DETAILS = ["summary", "faces", "edges", "all"] as const;

const readStateArgs = z.object({});
const inspectAssemblyArgs = z.object({
  detail: z.enum(DETAILS).optional(),
  limit: z.number().int().min(1).max(2000).optional(),
});
const inspectTopologyArgs = z.object({
  body: z.string().trim().max(80).optional(),
  limit: z.number().int().min(1).max(2000).optional(),
});
const editFeaturesArgs = z.object({
  features: z.array(z.unknown()).min(1).max(60),
  note: z.string().max(500).optional(),
});
const editMatesArgs = z.object({
  mates: z.array(z.unknown()).max(32),
  featureId: z.string().max(80).optional(),
  note: z.string().max(500).optional(),
});
const editScriptArgs = z.object({
  source: z.string().min(20).max(120_000),
  note: z.string().max(500).optional(),
});
const rebuildArgs = z.object({ note: z.string().max(500).optional() });

export const BREP_AGENT_TOOLS: BrepToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "read_state",
      description:
        "Read the current project timeline, parameters, generated source, latest build metrics/validation, assets and last error. Use this after edits or when you need the authoritative current state.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "inspect_assembly",
      description:
        "Inspect the latest built STEP with agentcad/OpenCascade. Returns validity, solids, shells, faces, edges and optionally face/edge geometry and topology clusters. This is a measurement tool, not an edit.",
      parameters: {
        type: "object",
        properties: {
          detail: { type: "string", enum: DETAILS, description: "summary (default), faces, edges or all" },
          limit: { type: "integer", minimum: 1, maximum: 2000, description: "Maximum face and edge records to return." },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "inspect_body_topology",
      description:
        "Read measured local B-Rep topology for assembly bodies: face IDs, centroids, normals/axes, secondary frame directions, edges and radii. Use this to create or repair picked face/edge mates. Imported STEP bodies are measured with OpenCascade.",
      parameters: {
        type: "object",
        properties: {
          body: { type: "string", description: "Optional body id. Omit to inspect every assembly body." },
          limit: { type: "integer", minimum: 1, maximum: 2000, description: "Maximum faces/edges per body." },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "edit_features",
      description:
        "Replace the complete feature timeline. This validates the timeline, solves constrained/entity sketches and safety-checks the generated build123d source, but does NOT rebuild. Call rebuild afterwards.",
      parameters: {
        type: "object",
        properties: {
          features: { type: "array", items: { type: "object" }, minItems: 1, maxItems: 60 },
          note: { type: "string", description: "Short reason for the change." },
        },
        required: ["features"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "edit_mates",
      description:
        "Replace the complete mates array in the current mates feature (or create one at the end of the timeline). Validates body references and picked anchors. Does NOT rebuild.",
      parameters: {
        type: "object",
        properties: {
          mates: { type: "array", items: { type: "object" }, maxItems: 32 },
          featureId: { type: "string", description: "Optional id of the mates feature to replace." },
          note: { type: "string", description: "Short reason for the change." },
        },
        required: ["mates"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "edit_script",
      description:
        "Replace the complete build123d script and switch the project to script mode. Safety-checks the source. Does NOT rebuild.",
      parameters: {
        type: "object",
        properties: {
          source: { type: "string", minLength: 20, maxLength: 120000 },
          note: { type: "string" },
        },
        required: ["source"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "rebuild",
      description:
        "Build the current source with build123d/OpenCascade. Returns exact dimensions, volume, face/edge counts and validation. Call this after any edit before claiming success.",
      parameters: {
        type: "object",
        properties: { note: { type: "string" } },
        additionalProperties: false,
      },
    },
  },
];

function toolError(message: string): BrepToolResult {
  return { ok: false, summary: message, result: { ok: false, error: message } };
}

function parseArgs<T>(schema: z.ZodType<T>, raw: unknown): T | string {
  const parsed = schema.safeParse(raw ?? {});
  if (parsed.success) return parsed.data;
  return parsed.error.issues.map((issue) => `${issue.path.join(".") || "arguments"}: ${issue.message}`).join("; ");
}

async function readState(project: BrepProject): Promise<BrepToolResult> {
  const assets = await listBrepAssets(project.id).catch(() => []);
  return {
    ok: true,
    summary: "Read current project state.",
    result: {
      project: { id: project.id, name: project.name, mode: project.mode ?? "script", updatedAt: project.updatedAt },
      features: project.features ?? null,
      parameters: project.parameters,
      source: project.source,
      latest: project.latest
        ? {
            version: project.latest.version,
            builtAt: project.latest.builtAt,
            metrics: project.latest.metrics,
            validation: project.latest.validation,
            step: project.latest.step,
          }
        : null,
      lastError: project.lastError ?? null,
      assets,
    },
  };
}

async function inspectAssembly(project: BrepProject, raw: unknown, signal: AbortSignal): Promise<BrepToolResult> {
  const parsed = parseArgs(inspectAssemblyArgs, raw);
  if (typeof parsed === "string") return toolError(parsed);
  if (!project.latest) return toolError("No built STEP yet. Call rebuild first.");
  const step = assetPath(projectDirectory(project.id), project, "step");
  if (!step) return toolError("The latest build has no STEP file.");
  try {
    const inspection = await inspectStepFile(step, parsed.limit ?? 200, signal);
    const detail = parsed.detail ?? "summary";
    const faces = detail === "faces" || detail === "all" ? inspection.faces : undefined;
    const edges = detail === "edges" || detail === "all" ? inspection.edges : undefined;
    return {
      ok: true,
      summary: `Inspected v${project.latest.version}: ${inspection.solid_count} solids, ${inspection.face_count} faces, valid=${inspection.is_valid}.`,
      result: {
        ok: true,
        version: project.latest.version,
        metrics: project.latest.metrics,
        is_valid: inspection.is_valid,
        solid_count: inspection.solid_count,
        shell_count: inspection.shell_count,
        face_count: inspection.face_count,
        edge_count: inspection.edge_count,
        free_edge_count: inspection.free_edge_count,
        validation: inspection.validation,
        summary: inspection.summary,
        solids: inspection.solids,
        faces,
        edges,
        returnedFaces: inspection.returnedFaces,
        returnedEdges: inspection.returnedEdges,
        truncated: inspection.truncated,
      },
    };
  } catch (error) {
    return toolError(error instanceof Error ? error.message : "Could not inspect the STEP.");
  }
}

async function inspectBodyTopology(project: BrepProject, raw: unknown, signal: AbortSignal): Promise<BrepToolResult> {
  const parsed = parseArgs(inspectTopologyArgs, raw);
  if (typeof parsed === "string") return toolError(parsed);
  try {
    const response = await projectTopologies(project, signal);
    let topologies = response.topologies;
    if (parsed.body) topologies = topologies.filter((topology) => topology.bodyId === parsed.body);
    if (!topologies.length) return toolError(parsed.body ? `No body named ${parsed.body}.` : "No assembly bodies found.");
    const limit = parsed.limit ?? 120;
    return {
      ok: true,
      summary: `Inspected local topology for ${topologies.map((topology) => topology.bodyId).join(", ")}.`,
      result: {
        ok: true,
        builtVersion: project.latest?.version ?? null,
        warnings: response.warnings,
        bodies: topologies.map((topology) => ({
          ...topology,
          faces: topology.faces.slice(0, limit),
          edges: topology.edges.slice(0, limit),
          faceCount: topology.faces.length,
          edgeCount: topology.edges.length,
          truncated: topology.faces.length > limit || topology.edges.length > limit,
        })),
      },
    };
  } catch (error) {
    return toolError(error instanceof Error ? error.message : "Could not inspect body topology.");
  }
}

async function commitFeatures(project: BrepProject, features: BrepFeature[]): Promise<BrepToolResult> {
  const timeline = validateFeatureTimeline(features);
  if (!timeline.ok) return toolError(timeline.error);
  const solved = await solveTimelineSketches(timeline.features);
  if (!solved.ok) return toolError(solved.error);
  let source: string;
  try {
    source = featuresToSource(solved.features);
  } catch (error) {
    return toolError(error instanceof Error ? error.message : "The feature timeline is invalid.");
  }
  const validation = validateBrepSource(source);
  if (!validation.ok) return toolError(validation.error ?? "The generated source failed safety validation.");
  project.features = solved.features;
  project.source = source;
  project.mode = solved.features[0]?.kind === "import_base" ? "imported" : "features";
  project.parameters = parameterRecord(parseBrepParameters(source));
  project.lastError = undefined;
  project.updatedAt = new Date().toISOString();
  await saveBrepProject(project);
  return {
    ok: true,
    summary: `Edited timeline: ${solved.features.length} features, not rebuilt.`,
    result: {
      ok: true,
      featureCount: solved.features.length,
      mode: project.mode,
      rebuilt: false,
      note: "Call rebuild to validate the geometry, then inspect_assembly.",
    },
  };
}

async function editFeatures(project: BrepProject, raw: unknown): Promise<BrepToolResult> {
  const parsed = parseArgs(editFeaturesArgs, raw);
  if (typeof parsed === "string") return toolError(parsed);
  try {
    return await commitFeatures(project, parsed.features as BrepFeature[]);
  } catch (error) {
    return toolError(error instanceof Error ? error.message : "Could not edit the feature timeline.");
  }
}

async function editMates(project: BrepProject, raw: unknown): Promise<BrepToolResult> {
  const parsed = parseArgs(editMatesArgs, raw);
  if (typeof parsed === "string") return toolError(parsed);
  if (!project.features?.length) return toolError("Mate editing requires a feature timeline.");
  const bodies = project.features
    .filter((feature) => feature.kind === "body")
    .map((feature) => bodyFromValues(String(feature.values.body_id ?? ""), feature.values))
    .filter((body): body is NonNullable<typeof body> => Boolean(body));
  if (!bodies.length) return toolError("Add at least two assembly bodies before editing mates.");
  const mates = parseMates(parsed.mates, bodies);
  if (!mates) return toolError("The mates array is invalid or references a missing body.");
  const features = project.features.map((feature) => ({ ...feature, values: { ...feature.values } }));
  let target = parsed.featureId
    ? features.find((feature) => feature.id === parsed.featureId)
    : features.find((feature) => feature.kind === "mates");
  if (parsed.featureId && !target) return toolError(`No feature ${parsed.featureId}.`);
  if (target && target.kind !== "mates") return toolError(`${target.name} is not a mates feature.`);
  if (!target) {
    target = createFeature("mates", "Assembly mates");
    features.push(target);
  }
  target.values.mates = JSON.stringify(mates);
  const result = await commitFeatures(project, features);
  if (!result.ok) return result;
  return {
    ...result,
    summary: `Edited ${mates.length} mates, not rebuilt.`,
    result: { ...(result.result as Record<string, unknown>), mateCount: mates.length, featureId: target.id },
  };
}

async function editScript(project: BrepProject, raw: unknown): Promise<BrepToolResult> {
  const parsed = parseArgs(editScriptArgs, raw);
  if (typeof parsed === "string") return toolError(parsed);
  const validation = validateBrepSource(parsed.source);
  if (!validation.ok) return toolError(validation.error ?? "The script failed safety validation.");
  project.source = parsed.source;
  project.features = undefined;
  project.mode = "script";
  project.parameters = parameterRecord(parseBrepParameters(parsed.source));
  project.lastError = undefined;
  project.updatedAt = new Date().toISOString();
  await saveBrepProject(project);
  return {
    ok: true,
    summary: "Edited build123d script, not rebuilt.",
    result: { ok: true, rebuilt: false, note: "Call rebuild to validate the geometry." },
  };
}

async function rebuild(project: BrepProject, signal: AbortSignal): Promise<BrepToolResult> {
  if (!project.source.trim()) return toolError("The project has no source to build.");
  let source = project.source;
  let mode = project.mode ?? "script";
  if (project.features?.length) {
    const solved = await solveTimelineSketches(project.features);
    if (!solved.ok) return toolError(solved.error);
    try {
      source = featuresToSource(solved.features);
    } catch (error) {
      return toolError(error instanceof Error ? error.message : "The feature timeline is invalid.");
    }
    project.features = solved.features;
    mode = solved.features[0]?.kind === "import_base" ? "imported" : "features";
  }
  const validation = validateBrepSource(source);
  if (!validation.ok) return toolError(validation.error ?? "The generated source failed safety validation.");
  const defaults = parameterRecord(parseBrepParameters(source));
  const parameters = { ...defaults };
  for (const [name, value] of Object.entries(project.parameters)) {
    if (name in defaults && Number.isFinite(value)) parameters[name] = value;
  }
  const effectiveSource = mode === "script" ? applyBrepParameters(source, parameters) : source;
  try {
    const result = await runBrepBuild(project, projectDirectory(project.id), effectiveSource, parameters, signal);
    if (!result.ok) {
      return {
        ok: false,
        summary: `Rebuild failed: ${result.error.slice(0, 240)}`,
        result: { ok: false, error: result.error, lastError: result.project.lastError ?? null },
      };
    }
    const build = result.build;
    return {
      ok: true,
      summary: `Rebuilt v${build.version}: ${build.metrics.dimensions.x} × ${build.metrics.dimensions.y} × ${build.metrics.dimensions.z} mm, ${build.metrics.faces} faces, valid=${build.validation.valid}.`,
      result: {
        ok: true,
        version: build.version,
        dimensions: build.metrics.dimensions,
        volume: build.metrics.volume,
        faces: build.metrics.faces,
        edges: build.metrics.edges,
        valid: build.validation.valid,
        validation: build.validation,
        step: build.step,
        durationMs: build.durationMs,
      },
    };
  } catch (error) {
    if (error instanceof BrepError) return toolError(error.message);
    return toolError(error instanceof Error ? error.message : "The rebuild failed.");
  }
}

export async function executeBrepTool(
  name: string,
  rawArgs: unknown,
  project: BrepProject,
  signal: AbortSignal,
): Promise<BrepToolResult> {
  if (signal.aborted) return toolError("Stopped by user.");
  try {
    switch (name) {
      case "read_state":
        parseArgs(readStateArgs, rawArgs);
        return await readState(project);
      case "inspect_assembly":
        return await inspectAssembly(project, rawArgs, signal);
      case "inspect_body_topology":
        return await inspectBodyTopology(project, rawArgs, signal);
      case "edit_features":
        return await editFeatures(project, rawArgs);
      case "edit_mates":
        return await editMates(project, rawArgs);
      case "edit_script":
        return await editScript(project, rawArgs);
      case "rebuild":
        parseArgs(rebuildArgs, rawArgs);
        return await rebuild(project, signal);
      default:
        return toolError(`Unknown tool: ${name}`);
    }
  } catch (error) {
    return toolError(error instanceof Error ? error.message : "The tool failed.");
  }
}
