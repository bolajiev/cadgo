import { requireSession, sameOrigin } from "@/lib/auth/guard";
import type { CadDocument } from "@/lib/studio/document/types";
import {
  deleteProject,
  isProjectId,
  loadProject,
  ProjectStoreError,
  projectsEnabled,
  saveProject,
} from "@/lib/projects/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

function failure(error: unknown) {
  if (error instanceof ProjectStoreError) {
    return Response.json({ error: error.message }, { status: error.status, headers: NO_STORE });
  }
  console.error("Cadgo project request failed", error);
  return Response.json(
    { error: "Could not reach the VPS project store." },
    { status: 500, headers: NO_STORE },
  );
}

function disabled() {
  return Response.json(
    { error: "The VPS project store is disabled on this deployment." },
    { status: 503, headers: NO_STORE },
  );
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requireSession(request);
  if (denied) return denied;
  if (!projectsEnabled()) return disabled();
  const { id } = await context.params;
  if (!isProjectId(id)) {
    return Response.json({ error: "Project not found." }, { status: 404, headers: NO_STORE });
  }
  try {
    const project = await loadProject(id);
    if (!project) {
      return Response.json({ error: "Project not found." }, { status: 404, headers: NO_STORE });
    }
    return Response.json(
      { document: project.document, summary: project.summary },
      { headers: NO_STORE },
    );
  } catch (error) {
    return failure(error);
  }
}

export async function PUT(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requireSession(request);
  if (denied) return denied;
  if (!sameOrigin(request)) {
    return Response.json({ error: "Cross-origin write rejected." }, { status: 403, headers: NO_STORE });
  }
  if (!projectsEnabled()) return disabled();
  const { id } = await context.params;
  if (!isProjectId(id)) {
    return Response.json({ error: "Invalid project id." }, { status: 400, headers: NO_STORE });
  }
  const length = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(length) && length > 26 * 1024 * 1024) {
    return Response.json({ error: "This project is too large." }, { status: 413, headers: NO_STORE });
  }
  let document: CadDocument;
  try {
    document = (await request.json()) as CadDocument;
  } catch {
    return Response.json({ error: "The request is not valid JSON." }, { status: 400, headers: NO_STORE });
  }
  try {
    const summary = await saveProject(id, document);
    return Response.json({ ok: true, summary }, { headers: NO_STORE });
  } catch (error) {
    return failure(error);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requireSession(request);
  if (denied) return denied;
  if (!sameOrigin(request)) {
    return Response.json({ error: "Cross-origin write rejected." }, { status: 403, headers: NO_STORE });
  }
  if (!projectsEnabled()) return disabled();
  const { id } = await context.params;
  if (!isProjectId(id)) {
    return Response.json({ error: "Invalid project id." }, { status: 400, headers: NO_STORE });
  }
  try {
    const removed = await deleteProject(id);
    return Response.json({ ok: true, removed }, { headers: NO_STORE });
  } catch (error) {
    return failure(error);
  }
}
