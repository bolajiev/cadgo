import { randomUUID } from "node:crypto";
import { appendFile, mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { projectDirectory } from "./storage";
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
