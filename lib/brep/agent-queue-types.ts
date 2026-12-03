import os from "node:os";
import path from "node:path";
import { brepRoot } from "./engine";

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

export function agentQueueHost(): string {
  return (process.env.CADGO_AGENT_QUEUE_HOST?.trim() || os.hostname()).slice(0, 120);
}

export function agentQueueRoot(): string {
  const configured = process.env.CADGO_AGENT_QUEUE_DIR?.trim();
  return path.resolve(configured || path.join(brepRoot(), ".agent-queue"));
}

export function queueDatabaseUrl(): string | null {
  const url = process.env.CADGO_QUEUE_DATABASE_URL?.trim();
  return url || null;
}

export function queueDatabaseSchema(): string {
  const schema = process.env.CADGO_QUEUE_SCHEMA?.trim() || "public";
  if (!/^[a-z_][a-z0-9_]*$/.test(schema)) {
    throw new Error("CADGO_QUEUE_SCHEMA must be a lowercase PostgreSQL identifier.");
  }
  return schema;
}
