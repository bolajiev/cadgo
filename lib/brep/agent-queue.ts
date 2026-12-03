import * as files from "./agent-queue-files";
import * as database from "./agent-queue-db";
import { queueDatabaseUrl } from "./agent-queue-types";

export type { BrepAgentQueueJob, BrepAgentQueueStats } from "./agent-queue-types";
export { agentQueueHost, agentQueueRoot } from "./agent-queue-types";

type QueueBackend = typeof files;

function backend(): QueueBackend {
  return queueDatabaseUrl() ? database : files;
}

export function enqueueAgentJob(projectId: string, runId: string): Promise<boolean> {
  return backend().enqueueAgentJob(projectId, runId);
}

export function heartbeatQueueHost(): Promise<void> {
  return backend().heartbeatQueueHost();
}

export function queueHostFresh(host?: string): Promise<boolean> {
  return backend().queueHostFresh(host);
}

export function removeQueueHost(): Promise<void> {
  return backend().removeQueueHost();
}

export function recoverQueueJobs(): Promise<number> {
  return backend().recoverQueueJobs();
}

export function claimAgentJob(host?: string): Promise<import("./agent-queue-types").BrepAgentQueueJob | null> {
  return backend().claimAgentJob(host);
}

export function heartbeatAgentJob(
  projectId: string,
  runId: string,
  host?: string,
): Promise<boolean> {
  return backend().heartbeatAgentJob(projectId, runId, host);
}

export function completeAgentJob(projectId: string, runId: string): Promise<void> {
  return backend().completeAgentJob(projectId, runId);
}

export function queueStats(): Promise<import("./agent-queue-types").BrepAgentQueueStats> {
  return backend().queueStats();
}

export function closeAgentQueue(): Promise<void> {
  return backend().closeAgentQueue();
}
