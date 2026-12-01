import { requireSession } from "@/lib/auth/guard";
import { BrepError, brepEnabled, loadBrepProject } from "@/lib/brep/storage";
import { projectTopologies } from "@/lib/brep/topology-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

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
  try {
    const response = await projectTopologies(project);
    return Response.json(response, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof BrepError) return Response.json({ error: error.message }, { status: error.status });
    console.error("B-Rep topology read failed", error);
    return Response.json({ error: "Could not read the B-Rep topology." }, { status: 500 });
  }
}
