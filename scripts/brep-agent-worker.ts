import { randomUUID } from "node:crypto";
import os from "node:os";
import { runBrepAgent } from "../lib/brep/agent-loop";
import {
  acquireAgentWorkerLock,
  appendAgentEvent,
  clearAgentCancelFlag,
  clearAgentCheckpoint,
  hasAgentCancelFlag,
  heartbeatAgentWorkerLock,
  loadAgentCheckpoint,
  loadAgentRun,
  closeAgentRunStore,
  releaseAgentWorkerLock,
  saveAgentCheckpoint,
  saveAgentRun,
  workerHeartbeatMs,
  type BrepAgentWorkerLock,
} from "../lib/brep/agent-runs";
import { loadBrepProject, projectDirectory, saveBrepProject } from "../lib/brep/storage";
import { readProjectFile } from "../lib/brep/engine";
import {
  closeProjectStore,
  projectStoreEnabled,
  saveProjectDocument,
} from "../lib/brep/project-store-db";
import { closeAgentQueue, heartbeatAgentJob } from "../lib/brep/agent-queue";
import {
  closeProjectBundleStore,
  projectBundlesEnabled,
  uploadProjectBundleFromLocal,
} from "../lib/brep/project-bundles";
import type {
  BrepAgentRunRecord,
  BrepAgentRunStatus,
  BrepAgentUsage,
  BrepChatMessage,
} from "../lib/brep/types";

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

async function main(): Promise<void> {
  const projectId = process.argv[2] ?? "";
  const runId = process.argv[3] ?? "";
  if (!projectId || !runId) throw new Error("Usage: brep-agent-worker <projectId> <runId>");

  let record = await loadAgentRun(projectId, runId);
  if (!record) throw new Error("Agent run not found.");
  const uploadProject = async () => {
    if (!projectBundlesEnabled()) return;
    await uploadProjectBundleFromLocal(
      projectId,
      process.env.CADGO_BREP_DIR?.trim() || undefined,
    ).catch(() => undefined);
  };
  if (record.status !== "running") return;
  if (await hasAgentCancelFlag(projectId, runId)) {
    const summary = "Stopped by user before the worker started.";
    record.status = "running";
    record.error = summary;
    record.summary = summary;
    record.usage = emptyUsage(record, "cancelled");
    record.finishedAt = new Date().toISOString();
    record.updatedAt = record.finishedAt;
    await appendAgentEvent(record, { type: "note", summary });
    await appendAgentEvent(record, {
      type: "run_finished",
      status: "cancelled",
      summary,
      usage: record.usage,
    });
    record.status = "cancelled";
    await saveAgentRun(record);
    await clearAgentCancelFlag(projectId, runId);
    return;
  }

  const attempt = (record.attempt ?? 0) + 1;
  const lock: BrepAgentWorkerLock = {
    pid: process.pid,
    host: process.env.CADGO_AGENT_QUEUE_HOST?.trim() || os.hostname(),
    workerId: `w-${process.pid}-${randomUUID().slice(0, 8)}`,
    startedAt: new Date().toISOString(),
    heartbeatAt: new Date().toISOString(),
    attempt,
  };
  if (!(await acquireAgentWorkerLock(projectId, runId, lock))) return;

  record.attempt = attempt;
  record.worker = lock;
  await saveAgentRun(record);

  let writeChain = Promise.resolve();
  const withWrite = <T>(operation: () => Promise<T>): Promise<T> => {
    const next = writeChain.then(operation, operation);
    writeChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };

  let tokenBuffer = "";
  let lastTokenFlush = 0;
  const flushTokens = async () => {
    if (!tokenBuffer) return;
    const text = tokenBuffer;
    tokenBuffer = "";
    await withWrite(() => appendAgentEvent(record!, { type: "token", text }));
  };
  const onEvent = async (event: Parameters<typeof appendAgentEvent>[1]) => {
    if (event.type === "token") {
      tokenBuffer += event.text;
      if (Date.now() - lastTokenFlush >= 120) {
        lastTokenFlush = Date.now();
        await flushTokens();
      }
      return;
    }
    await flushTokens();
    await withWrite(() => appendAgentEvent(record!, event));
  };

  const controller = new AbortController();
  const cancelPoll = setInterval(() => {
    if (!controller.signal.aborted) {
      void hasAgentCancelFlag(projectId, runId).then((cancelled) => {
        if (cancelled) controller.abort();
      });
    }
  }, Math.max(100, Math.min(1_000, workerHeartbeatMs())));

  const heartbeat = setInterval(() => {
    if (controller.signal.aborted) return;
    void withWrite(async () => {
      const held = await heartbeatAgentJob(projectId, runId, lock.host);
      if (!held) {
        controller.abort();
        return;
      }
      await heartbeatAgentWorkerLock(projectId, runId, lock);
      record!.worker = { ...lock };
      await saveAgentRun(record!);
    }).catch(() => undefined);
  }, workerHeartbeatMs());

  const abort = () => controller.abort();
  process.on("SIGTERM", abort);
  process.on("SIGINT", abort);

  const resume = await loadAgentCheckpoint(projectId, runId);
  await withWrite(() =>
    appendAgentEvent(record!, {
      type: "note",
      summary:
        attempt > 1
          ? `Worker takeover attempt ${attempt} started${resume ? " from the latest checkpoint" : " from the run request"}.`
          : `Worker ${lock.workerId} started.`,
    }),
  );

  try {
    const project = await loadBrepProject(projectId);
    if (!project) throw new Error("The project was deleted before the worker started.");
    const result = await runBrepAgent(
      project,
      record.message,
      record.budget,
      controller.signal,
      onEvent,
      {
        resume: resume ?? undefined,
        onCheckpoint: async (checkpoint) => {
          await saveAgentCheckpoint(projectId, runId, checkpoint);
          if (projectStoreEnabled()) {
            const local = await readProjectFile(
              `${projectDirectory(projectId)}/project.json`,
            ).catch(() => null);
            if (local) await saveProjectDocument(local).catch(() => undefined);
          }
          await uploadProject();
        },
      },
    );
    await flushTokens();
    await uploadProject();
    record.summary = result.summary;
    record.trace = result.trace;
    record.usage = result.usage;
    record.finishedAt = new Date().toISOString();
    record.updatedAt = record.finishedAt;
    record.status = "running";
    await withWrite(() =>
      appendAgentEvent(record!, {
        type: "run_finished",
        status: result.status as BrepAgentUsage["status"],
        summary: result.summary,
        usage: result.usage,
      }),
    );
    record.status = result.status;
    await withWrite(() => saveAgentRun(record!));
    await clearAgentCheckpoint(projectId, runId).catch(() => undefined);
    await clearAgentCancelFlag(projectId, runId).catch(() => undefined);
  } catch (error) {
    await flushTokens();
    const status: BrepAgentRunStatus = controller.signal.aborted ? "cancelled" : "error";
    const summary =
      status === "cancelled"
        ? "Stopped by user."
        : `The agent run failed: ${error instanceof Error ? error.message : "unknown error"}`;
    record.error = error instanceof Error ? error.message : "unknown error";
    const usage = record.usage ?? emptyUsage(record, status);
    record.summary = summary;
    record.usage = { ...usage, status: status as BrepAgentUsage["status"] };
    record.finishedAt = new Date().toISOString();
    record.updatedAt = record.finishedAt;
    await withWrite(() =>
      appendAgentEvent(record!, {
        type: "note",
        summary,
      }),
    );
    await withWrite(() =>
      appendAgentEvent(record!, {
        type: "run_finished",
        status: status as BrepAgentUsage["status"],
        summary,
        usage: record.usage!,
      }),
    );
    record.status = status;
    await withWrite(() => saveAgentRun(record!));
    const project = await loadBrepProject(projectId).catch(() => null);
    if (project) {
      const message: BrepChatMessage = {
        id: `${runId}-worker-finish`,
        role: "assistant",
        text: summary,
        at: new Date().toISOString(),
        status: status as BrepAgentUsage["status"],
        usage: record.usage!,
      };
      project.chat = [...project.chat, message].slice(-40);
      project.updatedAt = new Date().toISOString();
      await saveBrepProject(project).catch(() => undefined);
    }
    await uploadProject();
    await clearAgentCheckpoint(projectId, runId).catch(() => undefined);
    await clearAgentCancelFlag(projectId, runId).catch(() => undefined);
  } finally {
    clearInterval(heartbeat);
    clearInterval(cancelPoll);
    process.removeListener("SIGTERM", abort);
    process.removeListener("SIGINT", abort);
    await releaseAgentWorkerLock(projectId, runId);
    await closeProjectBundleStore().catch(() => undefined);
    await closeProjectStore().catch(() => undefined);
    await closeAgentRunStore().catch(() => undefined);
    await closeAgentQueue().catch(() => undefined);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exitCode = 1;
});
