import { z } from "zod";
import { requireSession, sameOrigin } from "@/lib/auth/guard";
import {
  BrepError,
  loadBrepProject,
  projectDirectory,
  runBrepBuild,
  saveBrepProject,
  validateBrepSource,
} from "@/lib/brep/storage";
import { applyBrepParameters, parseBrepParameters, parameterRecord } from "@/lib/brep/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const schema = z.object({
  source: z.string().max(120_000).optional(),
  parameters: z.record(z.string(), z.number()).optional(),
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
  const source = parsed.data.source ?? project.source;
  const validation = validateBrepSource(source);
  if (!validation.ok) {
    project.source = source;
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
  const effectiveSource = applyBrepParameters(source, parameters);
  const projectPath = projectDirectory(id);
  try {
    const result = await runBrepBuild(project, projectPath, effectiveSource, parameters);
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
