import { requireSession } from "@/lib/auth/guard";
import { getAgentRun } from "@/lib/brep/agent-runner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string; runId: string }> },
) {
  const denied = await requireSession(request);
  if (denied) return denied;
  const { id, runId } = await context.params;
  const run = await getAgentRun(id, runId);
  if (!run) return Response.json({ error: "Agent run not found." }, { status: 404 });
  return Response.json({ run }, { headers: { "Cache-Control": "no-store" } });
}
