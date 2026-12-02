import { requireSession } from "@/lib/auth/guard";
import {
  loadProject,
  loadProjectSnapshots,
  ProjectStoreError,
  projectsEnabled,
} from "@/lib/projects/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requireSession(request);
  if (denied) return denied;
  if (!projectsEnabled()) {
    return Response.json(
      { error: "The VPS project store is disabled on this deployment." },
      { status: 503, headers: NO_STORE },
    );
  }
  const { id } = await context.params;
  try {
    const project = await loadProject(id);
    if (!project) return Response.json({ error: "Project not found." }, { status: 404, headers: NO_STORE });
    const snapshots = await loadProjectSnapshots(id);
    return Response.json({ snapshots }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof ProjectStoreError) {
      return Response.json({ error: error.message }, { status: error.status, headers: NO_STORE });
    }
    console.error("Cadgo snapshot list failed", error);
    return Response.json({ error: "Could not read project snapshots." }, { status: 500, headers: NO_STORE });
  }
}
