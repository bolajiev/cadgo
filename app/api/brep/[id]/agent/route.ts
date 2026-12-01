import { randomUUID } from "node:crypto";
import { z } from "zod";
import { requireSession, sameOrigin } from "@/lib/auth/guard";
import { generateBrepSource } from "@/lib/brep/agent";
import { BrepError, loadBrepProject, saveBrepProject } from "@/lib/brep/storage";
import type { BrepChatMessage } from "@/lib/brep/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const schema = z.object({ message: z.string().trim().min(1).max(2000) });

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
  const userMessage: BrepChatMessage = {
    id: randomUUID(),
    role: "user",
    text: parsed.data.message,
    at: new Date().toISOString(),
  };
  try {
    const generated = await generateBrepSource(project, parsed.data.message, request.signal);
    const assistant: BrepChatMessage = {
      id: randomUUID(),
      role: "assistant",
      text: generated.summary,
      at: new Date().toISOString(),
      source: generated.source,
    };
    project.chat = [...project.chat, userMessage, assistant].slice(-40);
    project.updatedAt = new Date().toISOString();
    await saveBrepProject(project);
    return Response.json({
      source: generated.source,
      features: generated.features,
      summary: generated.summary,
      chat: project.chat,
    });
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
    };
    project.chat = [...project.chat, userMessage, assistant].slice(-40);
    project.updatedAt = new Date().toISOString();
    await saveBrepProject(project).catch(() => undefined);
    return Response.json(
      { error: message, chat: project.chat },
      { status: error instanceof BrepError ? error.status : 502 },
    );
  }
}
