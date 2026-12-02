import { randomBytes } from "node:crypto";
import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { brepRoot } from "./engine";
import { agentLeaseMs, agentWorkerLockFresh, loadAgentRun, readAgentWorkerLock } from "./agent-runs";

export type BrepAgentQueueJob = {
  version: 1;
  runId: string;
  projectId: string;
  enqueuedAt: string;
  host?: string;
};

export type BrepAgentQueueStats = {
  pending: number;
  processing: number;
  hosts: Array<{ host: string; pid: number; heartbeatAt: string }>;
};

export function agentQueueRoot(): string {
  const configured = process.env.CADGO_AGENT_QUEUE_DIR?.trim();
  return path.resolve(configured || path.join(brepRoot(), ".agent-queue"));
}

export function agentQueueHost(): string {
  return (process.env.CADGO_AGENT_QUEUE_HOST?.trim() || os.hostname()).slice(0, 120);
}

function queuePath(...parts: string[]): string {
  return path.join(agentQueueRoot(), ...parts);
}

function jobFile(job: BrepAgentQueueJob): string {
  return queuePath("pending", `${job.runId}.json`);
}

async function atomic(file: string, text: string): Promise<void> {
  const temporary = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(temporary, text, { encoding: "utf8", mode: 0o600 });
  await rename(temporary, file);
}

async function readJob(file: string): Promise<BrepAgentQueueJob | null> {
  try {
    const parsed = JSON.parse(await readFile(file, "utf8")) as Partial<BrepAgentQueueJob>;
    if (
      parsed.version !== 1 ||
      typeof parsed.runId !== "string" ||
      typeof parsed.projectId !== "string"
    ) {
      return null;
    }
    return {
      version: 1,
      runId: parsed.runId,
      projectId: parsed.projectId,
      enqueuedAt: typeof parsed.enqueuedAt === "string" ? parsed.enqueuedAt : new Date().toISOString(),
      ...(typeof parsed.host === "string" ? { host: parsed.host } : {}),
    };
  } catch {
    return null;
  }
}

export async function enqueueAgentJob(projectId: string, runId: string): Promise<boolean> {
  await mkdir(queuePath("pending"), { recursive: true, mode: 0o700 });
  await mkdir(queuePath("processing"), { recursive: true, mode: 0o700 });
  const job: BrepAgentQueueJob = {
    version: 1,
    runId,
    projectId,
    enqueuedAt: new Date().toISOString(),
  };
  const pending = jobFile(job);
  try {
    await stat(pending);
    return false;
  } catch {
    // Not pending; check processing before writing.
  }
  try {
    await stat(queuePath("processing", `${runId}.json`));
    return false;
  } catch {
    // Not processing.
  }
  try {
    await writeFile(pending, JSON.stringify(job, null, 2), {
      encoding: "utf8",
      mode: 0o600,
      flag: "wx",
    });
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw error;
  }
}

export async function heartbeatQueueHost(): Promise<void> {
  const host = agentQueueHost();
  await mkdir(queuePath("hosts"), { recursive: true, mode: 0o700 });
  const file = queuePath("hosts", `${host.replace(/[^A-Za-z0-9_.-]/g, "_")}.json`);
  await atomic(
    file,
    JSON.stringify(
      {
        host,
        pid: process.pid,
        heartbeatAt: new Date().toISOString(),
      },
      null,
      2,
    ),
  );
}

export async function queueHostFresh(host = agentQueueHost()): Promise<boolean> {
  try {
    const file = queuePath("hosts", `${host.replace(/[^A-Za-z0-9_.-]/g, "_")}.json`);
    const parsed = JSON.parse(await readFile(file, "utf8")) as { heartbeatAt?: string; pid?: number };
    const at = Date.parse(parsed.heartbeatAt ?? "");
    if (!Number.isFinite(at) || Date.now() - at >= agentLeaseMs() * 2) return false;
    if (host === os.hostname() && Number.isInteger(parsed.pid)) {
      try {
        process.kill(parsed.pid as number, 0);
      } catch {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

export async function removeQueueHost(): Promise<void> {
  const host = agentQueueHost();
  await unlink(queuePath("hosts", `${host.replace(/[^A-Za-z0-9_.-]/g, "_")}.json`)).catch(
    () => undefined,
  );
}

async function staleJob(file: string): Promise<boolean> {
  try {
    const info = await stat(file);
    const cutover = Number(process.env.CADGO_AGENT_QUEUE_RECLAIM_MS ?? agentLeaseMs() * 2);
    return Date.now() - info.mtimeMs > cutover;
  } catch {
    return false;
  }
}

export async function recoverQueueJobs(): Promise<number> {
  const processing = queuePath("processing");
  await mkdir(processing, { recursive: true, mode: 0o700 });
  await mkdir(queuePath("pending"), { recursive: true, mode: 0o700 });
  let recovered = 0;
  const entries = await readdir(processing).catch(() => []);
  for (const entry of entries) {
    if (!entry.endsWith(".json")) continue;
    const file = path.join(processing, entry);
    const job = await readJob(file);
    if (!job) {
      await unlink(file).catch(() => undefined);
      continue;
    }
    const record = await loadAgentRun(job.projectId, job.runId);
    if (!record || record.status !== "running") {
      await unlink(file).catch(() => undefined);
      continue;
    }
    const lock = await readAgentWorkerLock(job.projectId, job.runId);
    if (agentWorkerLockFresh(lock)) continue;
    if (!(await staleJob(file))) continue;
    try {
      await rename(file, queuePath("pending", entry));
      recovered += 1;
    } catch {
      // Another host reclaimed it.
    }
  }
  return recovered;
}

export async function claimAgentJob(host = agentQueueHost()): Promise<BrepAgentQueueJob | null> {
  const pending = queuePath("pending");
  const processing = queuePath("processing");
  await mkdir(pending, { recursive: true, mode: 0o700 });
  await mkdir(processing, { recursive: true, mode: 0o700 });
  const entries = await readdir(pending).catch(() => []);
  for (const entry of entries) {
    if (!entry.endsWith(".json")) continue;
    const source = path.join(pending, entry);
    const target = path.join(processing, entry);
    try {
      await rename(source, target);
    } catch {
      continue;
    }
    const job = await readJob(target);
    if (!job) {
      await unlink(target).catch(() => undefined);
      continue;
    }
    await writeFile(
      target,
      JSON.stringify({ ...job, host, claimedAt: new Date().toISOString() }, null, 2),
      { encoding: "utf8", mode: 0o600 },
    );
    return job;
  }
  return null;
}

export async function completeAgentJob(projectId: string, runId: string): Promise<void> {
  await unlink(queuePath("processing", `${runId}.json`)).catch(() => undefined);
  await unlink(queuePath("pending", `${runId}.json`)).catch(() => undefined);
}

export async function queueStats(): Promise<BrepAgentQueueStats> {
  const pending = await readdir(queuePath("pending")).catch(() => []);
  const processing = await readdir(queuePath("processing")).catch(() => []);
  const hosts: BrepAgentQueueStats["hosts"] = [];
  const entries = await readdir(queuePath("hosts")).catch(() => []);
  for (const entry of entries) {
    if (!entry.endsWith(".json")) continue;
    try {
      const parsed = JSON.parse(await readFile(queuePath("hosts", entry), "utf8")) as {
        host?: string;
        pid?: number;
        heartbeatAt?: string;
      };
      if (parsed.host && Number.isInteger(parsed.pid) && parsed.heartbeatAt) {
        hosts.push({ host: parsed.host, pid: parsed.pid ?? 0, heartbeatAt: parsed.heartbeatAt });
      }
    } catch {
      // Ignore a partial host heartbeat.
    }
  }
  return {
    pending: pending.filter((entry) => entry.endsWith(".json")).length,
    processing: processing.filter((entry) => entry.endsWith(".json")).length,
    hosts,
  };
}
