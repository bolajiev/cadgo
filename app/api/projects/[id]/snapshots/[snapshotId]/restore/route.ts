import { requireSession, sameOrigin } from "@/lib/auth/guard";
import {
  ProjectStoreError,
  projectsEnabled,
  restoreProjectSnapshot,
} from "@/lib/projects/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string; snapshotId: string }> },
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
  const { id, snapshotId } = await context.params;
  try {
    const result = await restoreProjectSnapshot(id, snapshotId);
    return Response.json(result, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof ProjectStoreError) {
      return Response.json({ error: error.message }, { status: error.status, headers: NO_STORE });
    }
    console.error("Cadgo snapshot restore failed", error);
    return Response.json({ error: "Could not restore that snapshot." }, { status: 500, headers: NO_STORE });
  }
}
