import { z } from "zod";
import { requireSession, sameOrigin } from "@/lib/auth/guard";
import { brepEnabled } from "@/lib/brep/storage";
import { forkBrepProject } from "@/lib/brep/fork";
import { BrepError } from "@/lib/brep/engine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const schema = z.object({
  name: z.string().trim().max(120).optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requireSession(request);
  if (denied) return denied;
  if (!sameOrigin(request)) return Response.json({ error: "Cross-origin write rejected." }, { status: 403 });
  if (!brepEnabled()) {
    return Response.json(
      { error: "The B-Rep workbench is a private VPS feature and is not enabled here." },
      { status: 503 },
    );
  }
  const { id } = await context.params;
  let body: unknown = {};
  try {
    body = await request.json();
  } catch {
    // An empty body forks with the default "<source> copy" name.
  }
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) {
    return Response.json({ error: "A fork name must be 120 characters or fewer." }, { status: 400 });
  }
  try {
    const result = await forkBrepProject(id, parsed.data.name);
    return Response.json(result, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof BrepError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    console.error("B-Rep fork failed", error);
    return Response.json({ error: "Could not fork the B-Rep project." }, { status: 500 });
  }
}
