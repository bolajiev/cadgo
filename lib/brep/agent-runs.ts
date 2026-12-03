import * as files from "./agent-runs-files";
import * as database from "./agent-runs-db";
import { agentStateDatabaseUrl } from "./agent-run-types";
import type { BrepAgentCheckpoint } from "./agent-loop";
import type {
  BrepAgentBudget,
  BrepAgentRunEvent,
  BrepAgentRunRecord,
  BrepAgentStreamEvent,
  BrepProject,
} from "./types";
import type { BrepAgentWorkerLock } from "./agent-run-types";

export type { BrepAgentWorkerLock } from "./agent-run-types";
export { agentLeaseMs, newAgentRunId, workerHeartbeatMs } from "./agent-run-types";
export { closeAgentRunStore } from "./agent-runs-db";

type RunBackend = typeof files;

function backend(): RunBackend {
  return agentStateDatabaseUrl() ? database : files;
}

export function createAgentRun(
  project: BrepProject,
  message: string,
  budget: BrepAgentBudget,
): Promise<BrepAgentRunRecord> {
  return backend().createAgentRun(project, message, budget);
}

export function saveAgentRun(record: BrepAgentRunRecord): Promise<void> {
  return backend().saveAgentRun(record);
}

export function loadAgentRun(
  projectId: string,
  runId: string,
): Promise<BrepAgentRunRecord | null> {
  return backend().loadAgentRun(projectId, runId);
}

export function listAgentRuns(projectId: string, limit?: number): Promise<BrepAgentRunRecord[]> {
  return backend().listAgentRuns(projectId, limit);
}

export function appendAgentEvent(
  record: BrepAgentRunRecord,
  event: BrepAgentStreamEvent,
): Promise<BrepAgentRunEvent> {
  return backend().appendAgentEvent(record, event);
}

export function readAgentEvents(
  projectId: string,
  runId: string,
  cursor?: number,
): Promise<BrepAgentRunEvent[]> {
  return backend().readAgentEvents(projectId, runId, cursor);
}

export function saveAgentCheckpoint(
  projectId: string,
  runId: string,
  checkpoint: BrepAgentCheckpoint,
): Promise<void> {
  return backend().saveAgentCheckpoint(projectId, runId, checkpoint);
}

export function loadAgentCheckpoint(
  projectId: string,
  runId: string,
): Promise<BrepAgentCheckpoint | null> {
  return backend().loadAgentCheckpoint(projectId, runId);
}

export function clearAgentCheckpoint(projectId: string, runId: string): Promise<void> {
  return backend().clearAgentCheckpoint(projectId, runId);
}

export function readAgentWorkerLock(
  projectId: string,
  runId: string,
): Promise<BrepAgentWorkerLock | null> {
  return backend().readAgentWorkerLock(projectId, runId);
}

export function agentWorkerLockFresh(lock: BrepAgentWorkerLock | null): boolean {
  return backend().agentWorkerLockFresh(lock);
}

export function acquireAgentWorkerLock(
  projectId: string,
  runId: string,
  lock: BrepAgentWorkerLock,
): Promise<boolean> {
  return backend().acquireAgentWorkerLock(projectId, runId, lock);
}

export function heartbeatAgentWorkerLock(
  projectId: string,
  runId: string,
  lock: BrepAgentWorkerLock,
): Promise<void> {
  return backend().heartbeatAgentWorkerLock(projectId, runId, lock);
}

export function releaseAgentWorkerLock(projectId: string, runId: string): Promise<void> {
  return backend().releaseAgentWorkerLock(projectId, runId);
}

export function writeAgentCancelFlag(projectId: string, runId: string): Promise<void> {
  return backend().writeAgentCancelFlag(projectId, runId);
}

export function hasAgentCancelFlag(projectId: string, runId: string): Promise<boolean> {
  return backend().hasAgentCancelFlag(projectId, runId);
}

export function clearAgentCancelFlag(projectId: string, runId: string): Promise<void> {
  return backend().clearAgentCancelFlag(projectId, runId);
}
