import { randomUUID } from "node:crypto";
import { appendFile, mkdir, open, readFile, readdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { projectDirectory } from "./storage";
import type { BrepAgentCheckpoint } from "./agent-loop";
import type {
  BrepAgentBudget,
  BrepAgentRunEvent,
  BrepAgentRunRecord,
  BrepAgentStreamEvent,
  BrepProject,
} from "./types";

const RUN_ID = /^run-[a-z0-9]{8,}$/;

function runsDirectory(projectId: string): string {
  return path.join(projectDirectory(projectId), "agent-runs");
}

function runJson(projectId: string, runId: string): string {
  if (!RUN_ID.test(runId)) throw new Error("Invalid agent run id.");
  return path.join(runsDirectory(projectId), `${runId}.json`);
}

function eventsJson(projectId: string, runId: string): string {
  if (!RUN_ID.test(runId)) throw new Error("Invalid agent run id.");
  return path.join(runsDirectory(projectId), `${runId}.events.jsonl`);
}

function checkpointJson(projectId: string, runId: string): string {
  if (!RUN_ID.test(runId)) throw new Error("Invalid agent run id.");
  return path.join(runsDirectory(projectId), `${runId}.checkpoint.json`);
}

function workerLockJson(projectId: string, runId: string): string {
  if (!RUN_ID.test(runId)) throw new Error("Invalid agent run id.");
  return path.join(runsDirectory(projectId), `${runId}.worker.json`);
}

function cancelFlag(projectId: string, runId: string): string {
  if (!RUN_ID.test(runId)) throw new Error("Invalid agent run id.");
  return path.join(runsDirectory(projectId), `${runId}.cancel`);
}

export type BrepAgentWorkerLock = {
  pid: number;
  host?: string;
  workerId: string;
  startedAt: string;
  heartbeatAt: string;
  attempt: number;
};

export function agentLeaseMs(): number {
  const value = Number(process.env.CADGO_AGENT_LEASE_MS ?? 15_000);
  return Number.isFinite(value) && value >= 200 ? value : 15_000;
}

export function workerHeartbeatMs(): number {
  return Math.max(100, Math.min(2_000, Math.floor(agentLeaseMs() / 3)));
}

export function newAgentRunId(): string {
  return `run-${randomUUID().replace(/-/g, "").slice(0, 12)}`;
}

async function atomic(file: string, data: string): Promise<void> {
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temp, data, { encoding: "utf8", mode: 0o600 });
  await rename(temp, file);
}

export async function createAgentRun(
  project: BrepProject,
  message: string,
  budget: BrepAgentBudget,
): Promise<BrepAgentRunRecord> {
  const id = newAgentRunId();
  const now = new Date().toISOString();
  const record: BrepAgentRunRecord = {
    id,
    projectId: project.id,
    status: "running",
    message,
    budget,
    createdAt: now,
    updatedAt: now,
    eventCount: 0,
  };
  await mkdir(runsDirectory(project.id), { recursive: true, mode: 0o700 });
  await atomic(runJson(project.id, id), JSON.stringify(record, null, 2));
  await appendFile(eventsJson(project.id, id), "", { encoding: "utf8", mode: 0o600 });
  return record;
}

export async function saveAgentRun(record: BrepAgentRunRecord): Promise<void> {
  record.eventCount = Math.max(record.eventCount, 0);
  await atomic(runJson(record.projectId, record.id), JSON.stringify(record, null, 2));
}

export async function loadAgentRun(projectId: string, runId: string): Promise<BrepAgentRunRecord | null> {
  try {
    const parsed = JSON.parse(await readFile(runJson(projectId, runId), "utf8")) as BrepAgentRunRecord;
    if (!parsed || parsed.id !== runId || parsed.projectId !== projectId) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function listAgentRuns(projectId: string, limit = 20): Promise<BrepAgentRunRecord[]> {
  let entries: string[];
  try {
    entries = await readdir(runsDirectory(projectId));
  } catch {
    return [];
  }
  const records: BrepAgentRunRecord[] = [];
  for (const entry of entries) {
    if (!entry.endsWith(".json")) continue;
    const runId = entry.slice(0, -5);
    if (!RUN_ID.test(runId)) continue;
    const record = await loadAgentRun(projectId, runId);
    if (record) records.push(record);
  }
  return records.sort((left, right) => right.createdAt.localeCompare(left.createdAt)).slice(0, Math.max(1, limit));
}

export async function appendAgentEvent(
  record: BrepAgentRunRecord,
  event: BrepAgentStreamEvent,
): Promise<BrepAgentRunEvent> {
  const seq = record.eventCount + 1;
  const full = { seq, at: new Date().toISOString(), ...event } as BrepAgentRunEvent;
  record.eventCount = seq;
  record.updatedAt = full.at;
  const file = eventsJson(record.projectId, record.id);
  await appendFile(file, `${JSON.stringify(full)}\n`, { encoding: "utf8", mode: 0o600 });
  await saveAgentRun(record);
  return full;
}

export async function readAgentEvents(
  projectId: string,
  runId: string,
  cursor = 0,
): Promise<BrepAgentRunEvent[]> {
  const file = eventsJson(projectId, runId);
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch {
    return [];
  }
  const events: BrepAgentRunEvent[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const event = JSON.parse(line) as BrepAgentRunEvent;
      if (Number.isInteger(event.seq) && event.seq > cursor) events.push(event);
    } catch {
      // A reader can see the start of an append; the next poll will catch the full line.
    }
  }
  return events;
}


export async function saveAgentCheckpoint(
  projectId: string,
  runId: string,
  checkpoint: BrepAgentCheckpoint,
): Promise<void> {
  await atomic(checkpointJson(projectId, runId), JSON.stringify(checkpoint));
}

export async function loadAgentCheckpoint(
  projectId: string,
  runId: string,
): Promise<BrepAgentCheckpoint | null> {
  try {
    return JSON.parse(await readFile(checkpointJson(projectId, runId), "utf8")) as BrepAgentCheckpoint;
  } catch {
    return null;
  }
}

export async function clearAgentCheckpoint(projectId: string, runId: string): Promise<void> {
  await unlink(checkpointJson(projectId, runId)).catch(() => undefined);
}

export async function readAgentWorkerLock(
  projectId: string,
  runId: string,
): Promise<BrepAgentWorkerLock | null> {
  try {
    const lock = JSON.parse(await readFile(workerLockJson(projectId, runId), "utf8")) as BrepAgentWorkerLock;
    if (!lock || !Number.isInteger(lock.pid) || !lock.heartbeatAt) return null;
    return lock;
  } catch {
    return null;
  }
}

function workerLockFresh(lock: BrepAgentWorkerLock | null): boolean {
  if (!lock) return false;
  const heartbeat = Date.parse(lock.heartbeatAt);
  return Number.isFinite(heartbeat) && Date.now() - heartbeat < agentLeaseMs();
}

export function agentWorkerLockFresh(lock: BrepAgentWorkerLock | null): boolean {
  return workerLockFresh(lock);
}

export async function acquireAgentWorkerLock(
  projectId: string,
  runId: string,
  lock: BrepAgentWorkerLock,
): Promise<boolean> {
  const file = workerLockJson(projectId, runId);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const handle = await open(file, "wx", 0o600);
      await handle.writeFile(JSON.stringify(lock), "utf8");
      await handle.close();
      return true;
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code !== "EEXIST") return false;
      const existing = await readAgentWorkerLock(projectId, runId);
      if (workerLockFresh(existing)) return false;
      const info = await stat(file).catch(() => null);
      if (info && Date.now() - info.mtimeMs < agentLeaseMs()) return false;
      await unlink(file).catch(() => undefined);
    }
  }
  return false;
}

export async function heartbeatAgentWorkerLock(
  projectId: string,
  runId: string,
  lock: BrepAgentWorkerLock,
): Promise<void> {
  lock.heartbeatAt = new Date().toISOString();
  await atomic(workerLockJson(projectId, runId), JSON.stringify(lock));
}

export async function releaseAgentWorkerLock(projectId: string, runId: string): Promise<void> {
  await unlink(workerLockJson(projectId, runId)).catch(() => undefined);
}

export async function writeAgentCancelFlag(projectId: string, runId: string): Promise<void> {
  await writeFile(cancelFlag(projectId, runId), new Date().toISOString(), {
    encoding: "utf8",
    mode: 0o600,
  });
}

export async function hasAgentCancelFlag(projectId: string, runId: string): Promise<boolean> {
  try {
    await readFile(cancelFlag(projectId, runId));
    return true;
  } catch {
    return false;
  }
}

export async function clearAgentCancelFlag(projectId: string, runId: string): Promise<void> {
  await unlink(cancelFlag(projectId, runId)).catch(() => undefined);
}
