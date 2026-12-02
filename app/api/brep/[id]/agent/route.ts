import { randomUUID } from "node:crypto";
import { z } from "zod";
import { requireSession, sameOrigin } from "@/lib/auth/guard";
import { runBrepAgent } from "@/lib/brep/agent-loop";
import { normalizeAgentBudget } from "@/lib/brep/agent-budget";
import { BrepError, loadBrepProject, saveBrepProject } from "@/lib/brep/storage";
import type { BrepChatMessage } from "@/lib/brep/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 3600;

const budgetSchema = z.object({
  maxSeconds: z.number().min(0).max(3600),
  maxTurns: z.number().int().min(0).max(100),
  maxCostUsd: z.number().min(0).max(100),
});

const schema = z.object({
  message: z.string().trim().min(1).max(2000),
  budget: budgetSchema.partial().optional(),
});

export async function POST(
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
    return Response.json({ error: "Write a message first." }, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "Write a message first." }, { status: 400 });
  const project = await loadBrepProject(id);
  if (!project) return Response.json({ error: "B-Rep project not found." }, { status: 404 });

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
    const result = await runBrepAgent(project, parsed.data.message, budget, request.signal);
    return Response.json(
      {
        project: result.project,
        summary: result.summary,
        trace: result.trace,
        usage: result.usage,
        status: result.status,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    const message =
      error instanceof BrepError
        ? error.message
        : error instanceof Error
          ? error.message
          : "The B-Rep agent failed.";
    const assistant: BrepChatMessage = {
      id: randomUUID(),
      role: "assistant",
      text: message,
      at: new Date().toISOString(),
      status: "error",
    };
    project.chat = [...project.chat, assistant].slice(-40);
    project.updatedAt = new Date().toISOString();
    await saveBrepProject(project).catch(() => undefined);
    return Response.json({ error: message, project }, { status: 502 });
  }
}
