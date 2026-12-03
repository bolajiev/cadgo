import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  agentQueueHost,
  claimAgentJob,
  closeAgentQueue,
  completeAgentJob,
  enqueueAgentJob,
  heartbeatAgentJob,
  heartbeatQueueHost,
  queueStats,
  recoverQueueJobs,
  removeQueueHost,
} from "../lib/brep/agent-queue";
import {
  closeAgentRunStore,
  loadAgentRun,
  readAgentWorkerLock,
  agentWorkerLockFresh,
} from "../lib/brep/agent-runs";
import {
  closeProjectBundleStore,
  materializeProjectBundle,
  uploadProjectBundleFromLocal,
} from "../lib/brep/project-bundles";

const WORKER_SCRIPT = path.join(process.cwd(), "scripts", "brep-agent-worker.ts");
const WORKER_BUNDLE = path.join(process.cwd(), ".worker", "brep-agent-worker.mjs");
const TSX_CLI = path.join(process.cwd(), "node_modules", "tsx", "dist", "cli.mjs");
const POLL_MS = Number(process.env.CADGO_AGENT_QUEUE_POLL_MS ?? 250);
const CONCURRENCY = Math.max(1, Math.min(16, Number(process.env.CADGO_AGENT_QUEUE_CONCURRENCY ?? 2)));
const IDLE_MS = Math.max(0, Number(process.env.CADGO_AGENT_QUEUE_IDLE_MS ?? 0));
const REMOTE = process.env.CADGO_AGENT_REMOTE === "1";
const REMOTE_ROOT =
  process.env.CADGO_AGENT_REMOTE_DIR?.trim() || path.join(os.tmpdir(), "cadgo-agent-remote");

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function spawnJob(projectId: string, runId: string, brepDir?: string): ChildProcess {
  const bundled = existsSync(WORKER_BUNDLE);
  const child = spawn(
    process.execPath,
    bundled
      ? [WORKER_BUNDLE, projectId, runId]
      : [TSX_CLI, WORKER_SCRIPT, projectId, runId],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        CADGO_AGENT_QUEUE_WORKER: "1",
        ...(brepDir ? { CADGO_BREP_DIR: brepDir } : {}),
      },
      stdio: ["ignore", "ignore", "ignore"],
    },
  );
  return child;
}

async function main(): Promise<void> {
  const running = new Map<
    string,
    { child: ChildProcess; projectId: string; runId: string; brepDir?: string }
  >();
  let stopped = false;
  let idleSince = Date.now();
  const stop = () => {
    stopped = true;
    for (const job of running.values()) job.child.kill("SIGTERM");
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);

  console.log(`agent-queue worker ${agentQueueHost()} pid=${process.pid} concurrency=${CONCURRENCY}`);
  while (!stopped) {
    await heartbeatQueueHost();
    const lost: string[] = [];
    for (const [key, job] of running) {
      const held = await heartbeatAgentJob(job.projectId, job.runId, agentQueueHost()).catch(
        () => true,
      );
      if (held) continue;
      lost.push(key);
      job.child.kill("SIGTERM");
    }
    for (const key of lost) running.delete(key);
    await recoverQueueJobs();

    while (running.size < CONCURRENCY && !stopped) {
      const job = await claimAgentJob();
      if (!job) break;
      const record = await loadAgentRun(job.projectId, job.runId);
      if (!record || record.status !== "running") {
        await completeAgentJob(job.projectId, job.runId);
        continue;
      }
      let brepDir: string | undefined;
      if (REMOTE) {
        try {
          await materializeProjectBundle(job.projectId, REMOTE_ROOT);
          brepDir = REMOTE_ROOT;
        } catch (error) {
          console.error("agent-queue remote materialization failed", error);
          await completeAgentJob(job.projectId, job.runId);
          continue;
        }
      }
      const key = `${job.projectId}/${job.runId}`;
      const child = spawnJob(job.projectId, job.runId, brepDir);
      running.set(key, { child, projectId: job.projectId, runId: job.runId, brepDir });
      idleSince = Date.now();
      child.on("exit", () => {
        running.delete(key);
        void (async () => {
          if (brepDir) {
            await uploadProjectBundleFromLocal(job.projectId, brepDir).catch((error) =>
              console.error("agent-queue bundle upload failed", error),
            );
          }
          const current = await loadAgentRun(job.projectId, job.runId);
          if (current?.status === "running") {
            const lock = await readAgentWorkerLock(job.projectId, job.runId);
            if (!agentWorkerLockFresh(lock)) {
              await completeAgentJob(job.projectId, job.runId);
              await enqueueAgentJob(job.projectId, job.runId);
            } else {
              await completeAgentJob(job.projectId, job.runId);
            }
          } else {
            await completeAgentJob(job.projectId, job.runId);
          }
        })().catch((error) => console.error("agent-queue completion failed", error));
      });
    }

    const stats = await queueStats();
    if (IDLE_MS > 0 && !running.size && !stats.pending && !stats.processing) {
      if (Date.now() - idleSince > IDLE_MS) break;
    } else {
      idleSince = Date.now();
    }
    await sleep(POLL_MS);
  }

  while (running.size) {
    await Promise.all(
      [...running.values()].map(
        (job) =>
          new Promise<void>((resolve) => {
            job.child.once("exit", () => resolve());
            job.child.kill("SIGTERM");
          }),
      ),
    );
  }
  await removeQueueHost().catch(() => undefined);
  await closeProjectBundleStore().catch(() => undefined);
  await closeAgentRunStore().catch(() => undefined);
  await closeAgentQueue().catch(() => undefined);
  console.log(`agent-queue worker ${agentQueueHost()} stopped`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exitCode = 1;
});
