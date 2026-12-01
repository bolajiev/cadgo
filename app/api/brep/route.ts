import { z } from "zod";
import { requireSession, sameOrigin } from "@/lib/auth/guard";
import { createBrepProject, BrepError, brepEnabled, listBrepProjects } from "@/lib/brep/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request) {
  const denied = await requireSession(request);
  if (denied) return denied;
  if (!brepEnabled()) {
    return Response.json(
      { enabled: false, projects: [] },
      { headers: { "Cache-Control": "no-store" } },
    );
  }
  try {
    const projects = await listBrepProjects();
    return Response.json({ enabled: true, projects }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Could not read B-Rep projects." }, { status: 500 });
  }
}

const createSchema = z.object({ name: z.string().trim().min(1).max(120) });

export async function POST(request: Request) {
  const denied = await requireSession(request);
  if (denied) return denied;
  if (!sameOrigin(request)) return Response.json({ error: "Cross-origin write rejected." }, { status: 403 });
  if (!brepEnabled()) {
    return Response.json(
      { error: "The B-Rep workbench is a private VPS feature and is not enabled here." },
      { status: 503 },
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
    const project = await createBrepProject(parsed.data.name);
    return Response.json({ project }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof BrepError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    console.error("B-Rep create failed", error);
    return Response.json({ error: "Could not create the B-Rep project." }, { status: 500 });
  }
}
