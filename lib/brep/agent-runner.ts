import { spawn } from "node:child_process";
import os from "node:os";
import { closeSync, existsSync, mkdirSync, openSync } from "node:fs";
import path from "node:path";
import { BrepError } from "./engine";
import {
  agentLeaseMs,
  agentWorkerLockFresh,
  appendAgentEvent,
  createAgentRun,
  listAgentRuns,
  loadAgentRun,
  readAgentWorkerLock,
  saveAgentRun,
  writeAgentCancelFlag,
} from "./agent-runs";
import { loadBrepProject, projectDirectory, saveBrepProject } from "./storage";
import {
  agentQueueHost,
  agentQueueRoot,
  enqueueAgentJob,
  heartbeatQueueHost,
  queueStats,
} from "./agent-queue";
import {
  projectBundlesEnabled,
  syncProjectBundleToLocal,
  uploadProjectBundleFromLocal,
} from "./project-bundles";
import type {
  BrepAgentBudget,
  BrepAgentRunRecord,
  BrepAgentRunStatus,
  BrepAgentRunWorker,
  BrepAgentUsage,
  BrepProject,
} from "./types";

const WORKER_SCRIPT = path.join(process.cwd(), "scripts", "brep-agent-worker.ts");
const WORKER_BUNDLE = path.join(process.cwd(), ".worker", "brep-agent-worker.mjs");
const QUEUE_WORKER_SCRIPT = path.join(process.cwd(), "scripts", "brep-agent-queue-worker.ts");
const QUEUE_WORKER_BUNDLE = path.join(process.cwd(), ".worker", "brep-agent-queue-worker.mjs");
const TSX_CLI = path.join(process.cwd(), "node_modules", "tsx", "dist", "cli.mjs");
let queueSpawnPromise: Promise<void> | null = null;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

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

function workerFresh(record: BrepAgentRunRecord): boolean {
  if (!record.worker) return false;
  const heartbeat = Date.parse(record.worker.heartbeatAt);
  if (!Number.isFinite(heartbeat)) return false;
  const grace = record.worker.workerId.startsWith("spawn-")
    ? Math.max(agentLeaseMs(), 15_000)
    : agentLeaseMs();
  return Date.now() - heartbeat < grace;
}

async function finalizeStale(
  record: BrepAgentRunRecord,
  status: BrepAgentRunStatus,
  summary: string,
): Promise<BrepAgentRunRecord> {
  record.summary = summary;
  record.error = status === "error" || status === "cancelled" ? summary : record.error;
  record.usage = record.usage ?? emptyUsage(record, status);
  record.finishedAt = new Date().toISOString();
  record.updatedAt = record.finishedAt;
  record.status = "running";
  await appendAgentEvent(record, {
    type: "run_finished",
    status: status as BrepAgentUsage["status"],
    summary,
    usage: record.usage,
  });
  record.status = status;
  await saveAgentRun(record);
  const project = await loadBrepProject(record.projectId);
  if (project) {
    project.chat = [
      ...project.chat,
      {
        id: `${record.id}-${status}`,
        role: "assistant" as const,
        text: summary,
        at: new Date().toISOString(),
        status: status as BrepAgentUsage["status"],
        usage: record.usage,
      },
    ].slice(-40);
    project.updatedAt = new Date().toISOString();
    await saveBrepProject(project).catch(() => undefined);
  }
  return record;
}

export async function ensureAgentQueueWorker(): Promise<void> {
  if (process.env.CADGO_AGENT_QUEUE_AUTOSTART === "off") return;
  const stats = await queueStats().catch(() => null);
  if (
    stats?.hosts.some(
      (host) => Date.now() - Date.parse(host.heartbeatAt) < agentLeaseMs() * 2,
    )
  ) {
    return;
  }
  if (queueSpawnPromise) return queueSpawnPromise;
  queueSpawnPromise = (async () => {
    mkdirSync(agentQueueRoot(), { recursive: true, mode: 0o700 });
    const log = openSync(
      path.join(agentQueueRoot(), agentQueueHost().replace(/[^A-Za-z0-9_.-]/g, "_") + "-queue.log"),
      "a",
    );
    const bundled = existsSync(QUEUE_WORKER_BUNDLE);
    const child = spawn(
      process.execPath,
      bundled ? [QUEUE_WORKER_BUNDLE] : [TSX_CLI, QUEUE_WORKER_SCRIPT],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          CADGO_AGENT_QUEUE_IDLE_MS: process.env.CADGO_AGENT_QUEUE_AUTOSTART_IDLE_MS ?? "20000",
        },
        detached: true,
        stdio: ["ignore", log, log],
      },
    );
    closeSync(log);
    child.unref();
    await sleep(150);
  })().finally(() => {
    queueSpawnPromise = null;
  });
  return queueSpawnPromise;
}

export async function spawnAgentWorker(
  projectId: string,
  runId: string,
  project: BrepProject | null,
): Promise<BrepAgentRunRecord | null> {
  const record = await loadAgentRun(projectId, runId);
  if (!record || record.status !== "running") return record;
  const log = openSync(
    path.join(projectDirectory(projectId), "agent-runs", `${runId}.worker.log`),
    "a",
  );
  const bundled = existsSync(WORKER_BUNDLE);
  const child = spawn(
    process.execPath,
    bundled
      ? [WORKER_BUNDLE, projectId, runId]
      : [TSX_CLI, WORKER_SCRIPT, projectId, runId],
    {
      cwd: process.cwd(),
      env: process.env,
      detached: true,
      stdio: ["ignore", log, log],
    },
  );
  closeSync(log);
  const now = new Date().toISOString();
  const worker: BrepAgentRunWorker = {
    pid: child.pid ?? 0,
    host: process.env.CADGO_AGENT_QUEUE_HOST?.trim() || os.hostname(),
    workerId: `spawn-${process.pid}-${Date.now()}`,
    startedAt: now,
    heartbeatAt: now,
    attempt: record.attempt ?? 0,
  };
  record.worker = worker;
  const current = await loadAgentRun(projectId, runId);
  if (current && current.status === "running") {
    current.worker = worker;
    await saveAgentRun(current);
    record.worker = current.worker;
  } else {
    await saveAgentRun(record);
  }
  child.on("error", (error) => {
    void (async () => {
      const failed = await loadAgentRun(projectId, runId);
      if (!failed || failed.status !== "running") return;
      await finalizeStale(
        failed,
        "error",
        `The agent worker could not start: ${error.message}`,
      );
    })();
  });
  child.unref();
  return record;
}

async function ensureAgentWorker(record: BrepAgentRunRecord): Promise<BrepAgentRunRecord> {
  if (record.status !== "running") return record;
  const lock = await readAgentWorkerLock(record.projectId, record.id);
  if (agentWorkerLockFresh(lock) || workerFresh(record)) return record;
  const project = await loadBrepProject(record.projectId).catch(() => null);
  if (!project) {
    return finalizeStale(record, "error", "The project was deleted before the worker started.");
  }
  await enqueueAgentJob(record.projectId, record.id);
  await ensureAgentQueueWorker();
  await heartbeatQueueHost().catch(() => undefined);
  return record;
}

export async function startAgentRun(
  project: BrepProject,
  message: string,
  budget: BrepAgentBudget,
): Promise<BrepAgentRunRecord> {
  const running = (await listProjectAgentRuns(project.id, 50)).find(
    (run) => run.status === "running",
  );
  if (running) {
    throw new BrepError(409, `A project-scoped agent run is already active: ${running.id}`);
  }
  if (projectBundlesEnabled()) {
    await uploadProjectBundleFromLocal(project.id);
  }
  const record = await createAgentRun(project, message, budget);
  await appendAgentEvent(record, { type: "run_started", message, budget });
  await enqueueAgentJob(project.id, record.id);
  await ensureAgentQueueWorker();
  await heartbeatQueueHost().catch(() => undefined);
  return record;
}

export async function getAgentRun(projectId: string, runId: string): Promise<BrepAgentRunRecord | null> {
  const record = await loadAgentRun(projectId, runId);
  if (!record) return null;
  if (
    record.status !== "running" &&
    projectBundlesEnabled() &&
    record.worker?.host &&
    record.worker.host !== agentQueueHost()
  ) {
    await syncProjectBundleToLocal(projectId).catch(() => undefined);
  }
  return ensureAgentWorker(record);
}

export async function listProjectAgentRuns(projectId: string, limit = 20): Promise<BrepAgentRunRecord[]> {
  const records = await listAgentRuns(projectId, limit);
  return Promise.all(records.map((record) => ensureAgentWorker(record)));
}

export async function cancelAgentRun(projectId: string, runId: string): Promise<BrepAgentRunRecord | null> {
  const record = await loadAgentRun(projectId, runId);
  if (!record) return null;
  if (record.status !== "running") return record;
  await writeAgentCancelFlag(projectId, runId);
  const lock = await readAgentWorkerLock(projectId, runId);
  const pid = lock?.pid ?? record.worker?.pid ?? 0;
  const workerHost = lock?.host ?? record.worker?.host;
  if (pid > 0 && (!workerHost || workerHost === agentQueueHost())) {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      // The worker may already have exited.
    }
  }
  if (!agentWorkerLockFresh(lock) && !workerFresh(record)) {
    return finalizeStale(record, "cancelled", "Run was cancelled before a live worker claimed it.");
  }
  return record;
}

export async function findActiveProjectRun(projectId: string): Promise<string | null> {
  const records = await listAgentRuns(projectId, 50);
  const running = records.find((record) => record.status === "running");
  return running?.id ?? null;
}
