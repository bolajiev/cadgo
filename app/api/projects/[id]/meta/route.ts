import { z } from "zod";
import { requireSession, sameOrigin } from "@/lib/auth/guard";
import {
  loadProject,
  loadProjectHistory,
  loadProjectMeta,
  ProjectStoreError,
  projectsEnabled,
  saveProjectMeta,
} from "@/lib/projects/storage";
import type { ProjectMetaUpdate } from "@/lib/projects/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const NO_STORE = { "Cache-Control": "no-store" };
const schema = z.object({
  chat: z.array(z.unknown()).max(200).optional(),
  assets: z.unknown().optional(),
});

function failure(error: unknown) {
  if (error instanceof ProjectStoreError) {
    return Response.json({ error: error.message }, { status: error.status, headers: NO_STORE });
  }
  console.error("Cadgo project metadata request failed", error);
  return Response.json({ error: "Could not reach the project metadata store." }, { status: 500, headers: NO_STORE });
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requireSession(request);
  if (denied) return denied;
  if (!projectsEnabled()) {
    return Response.json({ error: "The VPS project store is disabled on this deployment." }, { status: 503, headers: NO_STORE });
  }
  const { id } = await context.params;
  try {
    const project = await loadProject(id);
    if (!project) return Response.json({ error: "Project not found." }, { status: 404, headers: NO_STORE });
    return Response.json(
      { meta: await loadProjectMeta(id), history: await loadProjectHistory(id) },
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
  if (!projectsEnabled()) {
    return Response.json({ error: "The VPS project store is disabled on this deployment." }, { status: 503, headers: NO_STORE });
  }
  const { id } = await context.params;
  const length = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(length) && length > 26 * 1024 * 1024) {
    return Response.json({ error: "Project metadata is too large." }, { status: 413, headers: NO_STORE });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "The request is not valid JSON." }, { status: 400, headers: NO_STORE });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "Invalid project metadata." }, { status: 400, headers: NO_STORE });
  }
  try {
    const meta = await saveProjectMeta(id, {
      ...(parsed.data.chat !== undefined ? { chat: parsed.data.chat as ProjectMetaUpdate["chat"] } : {}),
      ...(parsed.data.assets !== undefined ? { assets: parsed.data.assets as ProjectMetaUpdate["assets"] } : {}),
    });
    return Response.json({ meta }, { headers: NO_STORE });
  } catch (error) {
    return failure(error);
  }
}
