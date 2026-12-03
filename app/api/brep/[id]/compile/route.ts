import { z } from "zod";
import { requireSession, sameOrigin } from "@/lib/auth/guard";
import {
  BrepError,
  loadBrepProject,
  persistProjectArtifacts,
  projectDirectory,
  runBrepBuild,
  saveBrepProject,
  validateBrepSource,
} from "@/lib/brep/storage";
import { applyBrepParameters, parseBrepParameters, parameterRecord } from "@/lib/brep/validate";
import { featuresToSource, validateFeatureTimeline } from "@/lib/brep/features";
import { solveTimelineSketches } from "@/lib/brep/sketch-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const schema = z.object({
  source: z.string().max(120_000).optional(),
  parameters: z.record(z.string(), z.number()).optional(),
  features: z.array(z.unknown()).max(60).optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requireSession(request);
  if (denied) return denied;
  if (!sameOrigin(request)) return Response.json({ error: "Cross-origin write rejected." }, { status: 403 });
  const { id } = await context.params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid build request." }, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "Invalid build request." }, { status: 400 });
  const project = await loadBrepProject(id);
  if (!project) return Response.json({ error: "B-Rep project not found." }, { status: 404 });

  let source = parsed.data.source ?? project.source;
  let features = project.features;
  let mode = project.mode ?? "script";

  if (parsed.data.features !== undefined) {
    const timeline = validateFeatureTimeline(parsed.data.features);
    if (!timeline.ok) {
      return Response.json({ error: timeline.error }, { status: 422 });
    }
    const solved = await solveTimelineSketches(timeline.features);
    if (!solved.ok) {
      return Response.json({ error: solved.error }, { status: 422 });
    }
    features = solved.features;
    mode = features[0]?.kind === "import_base" ? "imported" : "features";
    try {
      source = featuresToSource(features);
    } catch (error) {
      return Response.json(
        { error: error instanceof Error ? error.message : "The feature timeline is invalid." },
        { status: 422 },
      );
    }
  } else if (parsed.data.source !== undefined) {
    features = undefined;
    mode = "script";
    source = parsed.data.source;
  } else if (project.features?.length) {
    const solved = await solveTimelineSketches(project.features);
    if (!solved.ok) {
      return Response.json({ error: solved.error }, { status: 422 });
    }
    features = solved.features;
    try {
      source = featuresToSource(features);
    } catch (error) {
      return Response.json(
        { error: error instanceof Error ? error.message : "The feature timeline is invalid." },
        { status: 422 },
      );
    }
  }

  const validation = validateBrepSource(source);
  if (!validation.ok) {
    project.source = source;
    project.features = features;
    project.mode = mode;
    project.lastError = validation.error;
    project.updatedAt = new Date().toISOString();
    await saveBrepProject(project);
    return Response.json({ error: validation.error, project }, { status: 422 });
  }

  const defaults = parameterRecord(parseBrepParameters(source));
  const parameters = { ...defaults };
  for (const [name, value] of Object.entries(parsed.data.parameters ?? {})) {
    if (name in defaults && Number.isFinite(value)) parameters[name] = value;
  }
  const effectiveSource =
    mode === "script" ? applyBrepParameters(source, parameters) : source;
  project.features = features;
  project.mode = mode;
  const projectPath = projectDirectory(id);
  try {
    const result = await runBrepBuild(project, projectPath, effectiveSource, parameters);
    await saveBrepProject(result.project);
    await persistProjectArtifacts(id);
    if (!result.ok) {
      return Response.json({ error: result.error, project: result.project }, { status: 422 });
    }
    return Response.json({ project: result.project, build: result.build });
  } catch (error) {
    if (error instanceof BrepError) return Response.json({ error: error.message }, { status: error.status });
    console.error("B-Rep build failed", error);
    return Response.json({ error: "The B-Rep build failed." }, { status: 500 });
  }
}
