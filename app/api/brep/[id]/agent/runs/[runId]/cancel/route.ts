import { requireSession, sameOrigin } from "@/lib/auth/guard";
import { cancelAgentRun } from "@/lib/brep/agent-runner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string; runId: string }> },
) {
  const denied = await requireSession(request);
  if (denied) return denied;
  if (!sameOrigin(request)) return Response.json({ error: "Cross-origin write rejected." }, { status: 403 });
  const { id, runId } = await context.params;
  const run = await cancelAgentRun(id, runId);
  if (!run) return Response.json({ error: "Agent run not found." }, { status: 404 });
  return Response.json({ run }, { headers: { "Cache-Control": "no-store" } });
}
