import { z } from "zod";
import { requireSession, sameOrigin } from "@/lib/auth/guard";
import { assetPath, brepEnabled, loadBrepProject, projectDirectory, saveBrepProject } from "@/lib/brep/storage";
import { defaultDrawing, drawingProjectionSpecs, normalizeDrawing } from "@/lib/brep/drawing";
import { projectStepDrawing } from "@/lib/brep/drawing-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const saveSchema = z.object({ drawing: z.unknown() });

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requireSession(request);
  if (denied) return denied;
  if (!brepEnabled()) {
    return Response.json(
      { error: "The B-Rep workbench is a private VPS feature and is not enabled here." },
      { status: 503 },
    );
  }
  const { id } = await context.params;
  const project = await loadBrepProject(id);
  if (!project) return Response.json({ error: "B-Rep project not found." }, { status: 404 });
  if (!project.latest) return Response.json({ error: "Build the B-Rep before opening a drawing." }, { status: 409 });
  const step = assetPath(projectDirectory(id), project, "step");
  if (!step) return Response.json({ error: "The latest build has no STEP file." }, { status: 409 });
  try {
    const drawing = normalizeDrawing(project.drawing) ?? defaultDrawing(project.name);
    const projections = await projectStepDrawing(step, drawingProjectionSpecs(drawing), request.signal);
    return Response.json(
      { project, drawing, projections, version: project.latest.version },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Could not project the drawing." },
      { status: 422 },
    );
  }
}

export async function PUT(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requireSession(request);
  if (denied) return denied;
  if (!sameOrigin(request)) return Response.json({ error: "Cross-origin write rejected." }, { status: 403 });
  const { id } = await context.params;
  const project = await loadBrepProject(id);
  if (!project) return Response.json({ error: "B-Rep project not found." }, { status: 404 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid drawing document." }, { status: 400 });
  }
  const parsed = saveSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "Invalid drawing document." }, { status: 400 });
  const drawing = normalizeDrawing(parsed.data.drawing);
  if (!drawing) return Response.json({ error: "The drawing document is invalid." }, { status: 422 });
  drawing.updatedAt = new Date().toISOString();
  project.drawing = drawing;
  project.updatedAt = drawing.updatedAt;
  await saveBrepProject(project);
  return Response.json({ drawing }, { headers: { "Cache-Control": "no-store" } });
}
