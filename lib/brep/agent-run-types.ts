import { randomUUID } from "node:crypto";

export const RUN_ID = /^run-[a-z0-9]{8,}$/;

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

export function agentStateDatabaseUrl(): string | null {
  const url =
    process.env.CADGO_AGENT_STATE_DATABASE_URL?.trim() ||
    process.env.CADGO_QUEUE_DATABASE_URL?.trim();
  return url || null;
}

export function agentStateDatabaseSchema(): string {
  const schema =
    process.env.CADGO_AGENT_STATE_SCHEMA?.trim() ||
    process.env.CADGO_QUEUE_SCHEMA?.trim() ||
    "public";
  if (!/^[a-z_][a-z0-9_]*$/.test(schema)) {
    throw new Error("CADGO_AGENT_STATE_SCHEMA must be a lowercase PostgreSQL identifier.");
  }
  return schema;
}
