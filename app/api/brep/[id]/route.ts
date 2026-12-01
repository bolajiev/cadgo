import { z } from "zod";
import { requireSession, sameOrigin } from "@/lib/auth/guard";
import {
  BrepError,
  deleteBrepProject,
  loadBrepProject,
  renameBrepProject,
} from "@/lib/brep/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requireSession(request);
  if (denied) return denied;
  const { id } = await context.params;
  try {
    const project = await loadBrepProject(id);
    if (!project) return Response.json({ error: "B-Rep project not found." }, { status: 404 });
    return Response.json({ project }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Could not read the B-Rep project." }, { status: 500 });
  }
}

const patchSchema = z.object({ name: z.string().trim().min(1).max(120) });

export async function PATCH(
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
    return Response.json({ error: "A name is required." }, { status: 400 });
  }
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "A name is required." }, { status: 400 });
  try {
    return Response.json({ project: await renameBrepProject(id, parsed.data.name) });
  } catch (error) {
    if (error instanceof BrepError) return Response.json({ error: error.message }, { status: error.status });
    return Response.json({ error: "Could not rename the project." }, { status: 500 });
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requireSession(request);
  if (denied) return denied;
  if (!sameOrigin(request)) return Response.json({ error: "Cross-origin write rejected." }, { status: 403 });
  const { id } = await context.params;
  try {
    await deleteBrepProject(id);
    return Response.json({ ok: true });
  } catch (error) {
    if (error instanceof BrepError) return Response.json({ error: error.message }, { status: error.status });
    return Response.json({ error: "Could not delete the project." }, { status: 500 });
  }
}
