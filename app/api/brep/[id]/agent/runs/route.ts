import { randomUUID } from "node:crypto";
import { z } from "zod";
import { requireSession, sameOrigin } from "@/lib/auth/guard";
import { normalizeAgentBudget } from "@/lib/brep/agent-budget";
import {
  findActiveProjectRun,
  listProjectAgentRuns,
  startAgentRun,
} from "@/lib/brep/agent-runner";
import { BrepError, loadBrepProject, saveBrepProject } from "@/lib/brep/storage";
import type { BrepChatMessage } from "@/lib/brep/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const budgetSchema = z.object({
  maxSeconds: z.number().min(0).max(3600),
  maxTurns: z.number().int().min(0).max(100),
  maxCostUsd: z.number().min(0).max(100),
});
const startSchema = z.object({
  message: z.string().trim().min(1).max(2000),
  budget: budgetSchema.partial().optional(),
});

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requireSession(request);
  if (denied) return denied;
  const { id } = await context.params;
  const project = await loadBrepProject(id);
  if (!project) return Response.json({ error: "B-Rep project not found." }, { status: 404 });
  const runs = await listProjectAgentRuns(id);
  return Response.json({ runs }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requireSession(request);
  if (denied) return denied;
  if (!sameOrigin(request)) return Response.json({ error: "Cross-origin write rejected." }, { status: 403 });
  const { id } = await context.params;
  const project = await loadBrepProject(id);
  if (!project) return Response.json({ error: "B-Rep project not found." }, { status: 404 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Write a message first." }, { status: 400 });
  }
  const parsed = startSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "Write a message first." }, { status: 400 });
  const active = await findActiveProjectRun(id);
  if (active) {
    return Response.json(
      { error: "A project-scoped agent run is already active. Reconnect to it or stop it.", runId: active },
      { status: 409 },
    );
  }
  const budget = normalizeAgentBudget(parsed.data.budget);
  const userMessage: BrepChatMessage = {
    id: randomUUID(),
    role: "user",
    text: parsed.data.message,
    at: new Date().toISOString(),
  };
  project.chat = [...project.chat, userMessage].slice(-40);
  project.updatedAt = new Date().toISOString();
  await saveBrepProject(project);
  try {
    const run = await startAgentRun(project, parsed.data.message, budget);
    return Response.json({ run }, { status: 202, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof BrepError) {
      return Response.json({ error: error.message, runId: await findActiveProjectRun(id) }, { status: error.status });
    }
    return Response.json(
      { error: error instanceof Error ? error.message : "Could not start the agent run." },
      { status: 500 },
    );
  }
}
