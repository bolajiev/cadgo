import { BrepError } from "./engine";
import { runBrepAgent } from "./agent-loop";
import {
  appendAgentEvent,
  createAgentRun,
  listAgentRuns,
  loadAgentRun,
  saveAgentRun,
} from "./agent-runs";
import { loadBrepProject, saveBrepProject } from "./storage";
import type {
  BrepAgentBudget,
  BrepAgentRunRecord,
  BrepAgentRunStatus,
  BrepAgentUsage,
  BrepProject,
} from "./types";

const activeRuns = new Map<string, AbortController>();
const activeProjects = new Map<string, string>();

function emptyUsage(record: BrepAgentRunRecord, status: BrepAgentRunStatus): BrepAgentUsage {
  return {
    elapsedMs: Math.max(0, Date.now() - Date.parse(record.createdAt)),
    turns: 0,
    toolCalls: 0,
    promptTokens: 0,
    completionTokens: 0,
    costUsd: 0,
    budget: record.budget,
    status: status === "running" ? "error" : status,
  };
}

async function finalize(
  record: BrepAgentRunRecord,
  status: BrepAgentRunStatus,
  summary: string,
  usage: BrepAgentUsage,
) {
  record.summary = summary;
  record.usage = usage;
  record.finishedAt = new Date().toISOString();
  record.updatedAt = record.finishedAt;
  record.status = "running";
  await appendAgentEvent(record, { type: "run_finished", status: status as BrepAgentUsage["status"], summary, usage });
  record.status = status;
  await saveAgentRun(record);
}

async function execute(project: BrepProject, record: BrepAgentRunRecord, signal: AbortSignal) {
  try {
    const result = await runBrepAgent(project, record.message, record.budget, signal, async (event) => {
      await appendAgentEvent(record, event);
    });
    await finalize(record, result.status, result.summary, result.usage);
    record.trace = result.trace;
    await saveAgentRun(record);
  } catch (error) {
    const status: BrepAgentRunStatus = signal.aborted ? "cancelled" : "error";
    const summary =
      status === "cancelled"
        ? "Stopped by user."
        : `The agent run failed: ${error instanceof Error ? error.message : "unknown error"}`;
    record.error = error instanceof Error ? error.message : "unknown error";
    if (!project.chat.some((message) => message.status === status && message.text === summary)) {
      project.chat = [
        ...project.chat,
        {
          id: `${record.id}-finish`,
          role: "assistant" as const,
          text: summary,
          at: new Date().toISOString(),
          status: status as BrepAgentUsage["status"],
          usage: emptyUsage(record, status),
        },
      ].slice(-40);
      project.updatedAt = new Date().toISOString();
      await saveBrepProject(project).catch(() => undefined);
    }
    await appendAgentEvent(record, { type: "note", summary });
    await finalize(record, status, summary, emptyUsage(record, status));
  } finally {
    activeRuns.delete(record.id);
    if (activeProjects.get(record.projectId) === record.id) activeProjects.delete(record.projectId);
  }
}

export async function startAgentRun(
  project: BrepProject,
  message: string,
  budget: BrepAgentBudget,
): Promise<BrepAgentRunRecord> {
  const active = activeProjects.get(project.id);
  if (active) {
    throw new BrepError(409, `A project-scoped agent run is already active: ${active}`);
  }
  const record = await createAgentRun(project, message, budget);
  const controller = new AbortController();
  activeRuns.set(record.id, controller);
  activeProjects.set(project.id, record.id);
  await appendAgentEvent(record, { type: "run_started", message, budget });
  void execute(project, record, controller.signal);
  return record;
}

async function recoverStale(record: BrepAgentRunRecord): Promise<BrepAgentRunRecord> {
  if (record.status !== "running" || activeRuns.has(record.id)) return record;
  const summary = "This run was interrupted by a server restart. Start a new run to continue.";
  record.error = summary;
  await appendAgentEvent(record, { type: "note", summary });
  await finalize(record, "error", summary, emptyUsage(record, "error"));
  const project = await loadBrepProject(record.projectId);
  if (project) {
    project.chat = [
      ...project.chat,
      {
        id: `${record.id}-interrupted`,
        role: "assistant" as const,
        text: summary,
        at: new Date().toISOString(),
        status: "error" as const,
        usage: emptyUsage(record, "error"),
      },
    ].slice(-40);
    project.updatedAt = new Date().toISOString();
    await saveBrepProject(project).catch(() => undefined);
  }
  return record;
}

export async function getAgentRun(projectId: string, runId: string): Promise<BrepAgentRunRecord | null> {
  const record = await loadAgentRun(projectId, runId);
  if (!record) return null;
  return recoverStale(record);
}

export async function listProjectAgentRuns(projectId: string, limit = 20): Promise<BrepAgentRunRecord[]> {
  const records = await listAgentRuns(projectId, limit);
  return Promise.all(records.map((record) => recoverStale(record)));
}

export async function cancelAgentRun(projectId: string, runId: string): Promise<BrepAgentRunRecord | null> {
  const record = await loadAgentRun(projectId, runId);
  if (!record) return null;
  const controller = activeRuns.get(runId);
  if (controller) {
    controller.abort();
    return record;
  }
  if (record.status === "running") {
    const summary = "Run was not active on this server and was marked cancelled.";
    record.error = summary;
    await appendAgentEvent(record, { type: "note", summary });
    await finalize(record, "cancelled", summary, emptyUsage(record, "cancelled"));
    const project = await loadBrepProject(record.projectId);
    if (project) {
      project.chat = [
        ...project.chat,
        {
          id: `${record.id}-stale-cancel`,
          role: "assistant" as const,
          text: summary,
          at: new Date().toISOString(),
          status: "cancelled" as const,
          usage: emptyUsage(record, "cancelled"),
        },
      ].slice(-40);
      project.updatedAt = new Date().toISOString();
      await saveBrepProject(project).catch(() => undefined);
    }
  }
  return record;
}

export function activeProjectRun(projectId: string): string | null {
  return activeProjects.get(projectId) ?? null;
}
