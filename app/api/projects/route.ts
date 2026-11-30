import { requireSession } from "@/lib/auth/guard";
import { authState } from "@/lib/auth/config";
import { listProjects, projectsEnabled } from "@/lib/projects/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const denied = await requireSession(request);
  if (denied) return denied;
  const auth = authState() === "on";
  if (!projectsEnabled()) {
    return Response.json(
      { enabled: false, auth, projects: [] },
      { headers: { "Cache-Control": "no-store" } },
    );
  }
  try {
    const projects = await listProjects();
    return Response.json(
      { enabled: true, auth, projects },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("Cadgo project list failed", error);
    return Response.json(
      { error: "Could not read the VPS project library." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
