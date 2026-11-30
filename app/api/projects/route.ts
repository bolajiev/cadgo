import { requireSession, sameOrigin } from "@/lib/auth/guard";
import { authState } from "@/lib/auth/config";
import { createEmptyDocument } from "@/lib/studio/document/defaults";
import { listProjects, projectsEnabled, saveProject } from "@/lib/projects/storage";
import { z } from "zod";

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

const createSchema = z.object({ name: z.string().trim().min(1).max(120) });

export async function POST(request: Request) {
  const denied = await requireSession(request);
  if (denied) return denied;
  if (!sameOrigin(request)) {
    return Response.json({ error: "Cross-origin write rejected." }, { status: 403 });
  }
  if (!projectsEnabled()) {
    return Response.json(
      { error: "The VPS project store is disabled on this deployment." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "A project name is required." }, { status: 400 });
  }
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "A project name is required." }, { status: 400 });
  try {
    const document = createEmptyDocument(parsed.data.name);
    const project = await saveProject(document.id, document);
    return Response.json(
      { projectId: document.id, project },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("Cadgo project create failed", error);
    return Response.json(
      { error: "Could not create the project." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
