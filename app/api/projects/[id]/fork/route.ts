import { z } from "zod";
import { requireSession, sameOrigin } from "@/lib/auth/guard";
import { forkProject, ProjectStoreError, projectsEnabled } from "@/lib/projects/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const NO_STORE = { "Cache-Control": "no-store" };
const schema = z.object({
  name: z.string().trim().max(120).optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requireSession(request);
  if (denied) return denied;
  if (!sameOrigin(request)) {
    return Response.json({ error: "Cross-origin write rejected." }, { status: 403, headers: NO_STORE });
  }
  if (!projectsEnabled()) {
    return Response.json(
      { error: "The VPS project store is disabled on this deployment." },
      { status: 503, headers: NO_STORE },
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
    return Response.json({ error: "A fork name must be 120 characters or fewer." }, { status: 400, headers: NO_STORE });
  }
  try {
    const result = await forkProject(id, parsed.data.name);
    return Response.json(result, { status: 201, headers: NO_STORE });
  } catch (error) {
    if (error instanceof ProjectStoreError) {
      return Response.json({ error: error.message }, { status: error.status, headers: NO_STORE });
    }
    console.error("Cadgo project fork failed", error);
    return Response.json({ error: "Could not fork the project." }, { status: 500, headers: NO_STORE });
  }
}
