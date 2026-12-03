import { Pool } from "pg";
import type { BrepAgentCheckpoint } from "./agent-loop";
import {
  agentLeaseMs,
  agentStateDatabaseSchema,
  agentStateDatabaseUrl,
  newAgentRunId,
  type BrepAgentWorkerLock,
} from "./agent-run-types";
import type {
  BrepAgentBudget,
  BrepAgentRunEvent,
  BrepAgentRunRecord,
  BrepAgentStreamEvent,
  BrepProject,
} from "./types";

let pool: Pool | null = null;
let schemaReady: Promise<void> | null = null;

function databaseUrl(): string {
  const url = agentStateDatabaseUrl();
  if (!url) throw new Error("CADGO_AGENT_STATE_DATABASE_URL is not configured.");
  return url;
}

function tables(): {
  runs: string;
  events: string;
  checkpoints: string;
  cancels: string;
  locks: string;
} {
  const schema = agentStateDatabaseSchema();
  return {
    runs: `"${schema}".cadgo_agent_runs`,
    events: `"${schema}".cadgo_agent_events`,
    checkpoints: `"${schema}".cadgo_agent_checkpoints`,
    cancels: `"${schema}".cadgo_agent_cancels`,
    locks: `"${schema}".cadgo_agent_worker_locks`,
  };
}

function getPool(): Pool {
  if (!pool) {
    pool = new Pool({
      connectionString: databaseUrl(),
      max: 4,
      connectionTimeoutMillis: 5_000,
      idleTimeoutMillis: 30_000,
      ...(process.env.CADGO_QUEUE_DATABASE_SSL === "1" ||
      process.env.CADGO_AGENT_STATE_DATABASE_SSL === "1"
        ? { ssl: { rejectUnauthorized: false } }
        : {}),
    });
  }
  return pool;
}

async function ensureSchema(): Promise<void> {
  if (!schemaReady) {
    schemaReady = (async () => {
      const schema = agentStateDatabaseSchema();
      const { runs, events, checkpoints, cancels, locks } = tables();
      const client = await getPool().connect();
      try {
        await client.query(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
        await client.query(`
          CREATE TABLE IF NOT EXISTS ${runs} (
            run_id text PRIMARY KEY,
            project_id text NOT NULL,
            status text NOT NULL,
            record jsonb NOT NULL,
            event_count integer NOT NULL DEFAULT 0,
            created_at timestamptz NOT NULL,
            updated_at timestamptz NOT NULL
          )
        `);
        await client.query(`
          CREATE INDEX IF NOT EXISTS cadgo_agent_runs_project_idx
          ON ${runs} (project_id, created_at DESC)
        `);
        await client.query(`
          CREATE TABLE IF NOT EXISTS ${events} (
            run_id text NOT NULL,
            seq integer NOT NULL,
            event jsonb NOT NULL,
            PRIMARY KEY (run_id, seq)
          )
        `);
        await client.query(`
          CREATE TABLE IF NOT EXISTS ${checkpoints} (
            run_id text PRIMARY KEY,
            project_id text NOT NULL,
            checkpoint jsonb NOT NULL,
            updated_at timestamptz NOT NULL
          )
        `);
        await client.query(`
          CREATE TABLE IF NOT EXISTS ${cancels} (
            run_id text PRIMARY KEY,
            project_id text NOT NULL,
            created_at timestamptz NOT NULL
          )
        `);
        await client.query(`
          CREATE TABLE IF NOT EXISTS ${locks} (
            run_id text PRIMARY KEY,
            project_id text NOT NULL,
            lock jsonb NOT NULL,
            heartbeat_at timestamptz NOT NULL
          )
        `);
      } finally {
        client.release();
      }
    })().catch((error) => {
      schemaReady = null;
      throw error;
    });
  }
  return schemaReady;
}

async function writeRecord(record: BrepAgentRunRecord): Promise<void> {
  await ensureSchema();
  const { runs } = tables();
  await getPool().query(
    `INSERT INTO ${runs} (run_id, project_id, status, record, event_count, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (run_id) DO UPDATE SET
       project_id = EXCLUDED.project_id,
       status = EXCLUDED.status,
       record = EXCLUDED.record,
       event_count = EXCLUDED.event_count,
       updated_at = EXCLUDED.updated_at`,
    [
      record.id,
      record.projectId,
      record.status,
      JSON.stringify(record),
      record.eventCount,
      record.createdAt,
      record.updatedAt,
    ],
  );
}

export async function createAgentRun(
  project: BrepProject,
  message: string,
  budget: BrepAgentBudget,
): Promise<BrepAgentRunRecord> {
  const now = new Date().toISOString();
  const record: BrepAgentRunRecord = {
    id: newAgentRunId(),
    projectId: project.id,
    status: "running",
    message,
    budget,
    createdAt: now,
    updatedAt: now,
    eventCount: 0,
  };
  await writeRecord(record);
  return record;
}

export async function saveAgentRun(record: BrepAgentRunRecord): Promise<void> {
  record.eventCount = Math.max(record.eventCount, 0);
  await writeRecord(record);
}

export async function loadAgentRun(
  projectId: string,
  runId: string,
): Promise<BrepAgentRunRecord | null> {
  await ensureSchema();
  const { runs } = tables();
  const result = await getPool().query(
    `SELECT record FROM ${runs} WHERE run_id = $1 AND project_id = $2`,
    [runId, projectId],
  );
  const record = result.rows[0]?.record as BrepAgentRunRecord | undefined;
  if (!record || record.id !== runId || record.projectId !== projectId) return null;
  return record;
}

export async function listAgentRuns(projectId: string, limit = 20): Promise<BrepAgentRunRecord[]> {
  await ensureSchema();
  const { runs } = tables();
  const result = await getPool().query(
    `SELECT record FROM ${runs} WHERE project_id = $1 ORDER BY created_at DESC LIMIT $2`,
    [projectId, Math.max(1, limit)],
  );
  return (result.rows as Array<{ record: BrepAgentRunRecord }>).map((row) => row.record);
}

export async function appendAgentEvent(
  record: BrepAgentRunRecord,
  event: BrepAgentStreamEvent,
): Promise<BrepAgentRunEvent> {
  await ensureSchema();
  const { runs, events } = tables();
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const existing = await client.query(
      `SELECT event_count FROM ${runs} WHERE run_id = $1 AND project_id = $2 FOR UPDATE`,
      [record.id, record.projectId],
    );
    if (!existing.rows[0]) throw new Error("Agent run not found.");
    const seq = Number(existing.rows[0].event_count) + 1;
    const full = { seq, at: new Date().toISOString(), ...event } as BrepAgentRunEvent;
    await client.query(
      `INSERT INTO ${events} (run_id, seq, event) VALUES ($1, $2, $3)`,
      [record.id, seq, JSON.stringify(full)],
    );
    record.eventCount = seq;
    record.updatedAt = full.at;
    await client.query(
      `UPDATE ${runs}
       SET record = $3, event_count = $4, updated_at = $5
       WHERE run_id = $1 AND project_id = $2`,
      [record.id, record.projectId, JSON.stringify(record), seq, full.at],
    );
    await client.query("COMMIT");
    return full;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function readAgentEvents(
  projectId: string,
  runId: string,
  cursor = 0,
): Promise<BrepAgentRunEvent[]> {
  await ensureSchema();
  const { events } = tables();
  const result = await getPool().query(
    `SELECT event FROM ${events}
     WHERE run_id = $1 AND seq > $2
     ORDER BY seq ASC`,
    [runId, cursor],
  );
  return (result.rows as Array<{ event: BrepAgentRunEvent }>).map((row) => row.event);
}

export async function saveAgentCheckpoint(
  projectId: string,
  runId: string,
  checkpoint: BrepAgentCheckpoint,
): Promise<void> {
  await ensureSchema();
  const { checkpoints } = tables();
  await getPool().query(
    `INSERT INTO ${checkpoints} (run_id, project_id, checkpoint, updated_at)
     VALUES ($1, $2, $3, now())
     ON CONFLICT (run_id) DO UPDATE SET
       project_id = EXCLUDED.project_id,
       checkpoint = EXCLUDED.checkpoint,
       updated_at = now()`,
    [runId, projectId, JSON.stringify(checkpoint)],
  );
}

export async function loadAgentCheckpoint(
  projectId: string,
  runId: string,
): Promise<BrepAgentCheckpoint | null> {
  await ensureSchema();
  const { checkpoints } = tables();
  const result = await getPool().query(
    `SELECT checkpoint FROM ${checkpoints} WHERE run_id = $1 AND project_id = $2`,
    [runId, projectId],
  );
  return (result.rows[0]?.checkpoint as BrepAgentCheckpoint | undefined) ?? null;
}

export async function clearAgentCheckpoint(projectId: string, runId: string): Promise<void> {
  await ensureSchema();
  const { checkpoints } = tables();
  await getPool().query(`DELETE FROM ${checkpoints} WHERE run_id = $1 AND project_id = $2`, [
    runId,
    projectId,
  ]);
}

export async function readAgentWorkerLock(
  projectId: string,
  runId: string,
): Promise<BrepAgentWorkerLock | null> {
  await ensureSchema();
  const { locks } = tables();
  const result = await getPool().query(
    `SELECT lock FROM ${locks} WHERE run_id = $1 AND project_id = $2`,
    [runId, projectId],
  );
  const lock = result.rows[0]?.lock as BrepAgentWorkerLock | undefined;
  if (!lock || !Number.isInteger(lock.pid) || !lock.heartbeatAt) return null;
  return lock;
}

export function agentWorkerLockFresh(lock: BrepAgentWorkerLock | null): boolean {
  if (!lock) return false;
  const heartbeat = Date.parse(lock.heartbeatAt);
  return Number.isFinite(heartbeat) && Date.now() - heartbeat < agentLeaseMs();
}

export async function acquireAgentWorkerLock(
  projectId: string,
  runId: string,
  lock: BrepAgentWorkerLock,
): Promise<boolean> {
  await ensureSchema();
  const { locks } = tables();
  const result = await getPool().query(
    `INSERT INTO ${locks} (run_id, project_id, lock, heartbeat_at)
     VALUES ($1, $2, $3, now())
     ON CONFLICT (run_id) DO UPDATE SET
       project_id = EXCLUDED.project_id,
       lock = EXCLUDED.lock,
       heartbeat_at = now()
     WHERE ${locks}.heartbeat_at < now() - make_interval(secs => $4)
     RETURNING run_id`,
    [runId, projectId, JSON.stringify(lock), agentLeaseMs() / 1000],
  );
  return result.rowCount === 1;
}

export async function heartbeatAgentWorkerLock(
  projectId: string,
  runId: string,
  lock: BrepAgentWorkerLock,
): Promise<void> {
  await ensureSchema();
  const { locks } = tables();
  lock.heartbeatAt = new Date().toISOString();
  await getPool().query(
    `UPDATE ${locks}
     SET lock = $3, heartbeat_at = now()
     WHERE run_id = $1 AND project_id = $2`,
    [runId, projectId, JSON.stringify(lock)],
  );
}

export async function releaseAgentWorkerLock(projectId: string, runId: string): Promise<void> {
  await ensureSchema();
  const { locks } = tables();
  await getPool().query(`DELETE FROM ${locks} WHERE run_id = $1 AND project_id = $2`, [
    runId,
    projectId,
  ]);
}

export async function writeAgentCancelFlag(projectId: string, runId: string): Promise<void> {
  await ensureSchema();
  const { cancels } = tables();
  await getPool().query(
    `INSERT INTO ${cancels} (run_id, project_id, created_at)
     VALUES ($1, $2, now())
     ON CONFLICT (run_id) DO NOTHING`,
    [runId, projectId],
  );
}

export async function hasAgentCancelFlag(projectId: string, runId: string): Promise<boolean> {
  await ensureSchema();
  const { cancels } = tables();
  const result = await getPool().query(
    `SELECT 1 FROM ${cancels} WHERE run_id = $1 AND project_id = $2`,
    [runId, projectId],
  );
  return result.rowCount === 1;
}

export async function clearAgentCancelFlag(projectId: string, runId: string): Promise<void> {
  await ensureSchema();
  const { cancels } = tables();
  await getPool().query(`DELETE FROM ${cancels} WHERE run_id = $1 AND project_id = $2`, [
    runId,
    projectId,
  ]);
}

export async function resetAgentRunStoreForTests(): Promise<void> {
  const url = databaseUrl();
  const database = new URL(url).pathname.replace(/^\//, "");
  if (
    !/test/i.test(database) &&
    !/test/i.test(agentStateDatabaseSchema()) &&
    process.env.CADGO_QUEUE_TEST !== "1"
  ) {
    throw new Error("Refusing to reset a non-test agent run database.");
  }
  await ensureSchema();
  const { runs, events, checkpoints, cancels, locks } = tables();
  await getPool().query(`TRUNCATE ${runs}, ${events}, ${checkpoints}, ${cancels}, ${locks}`);
}

export async function closeAgentRunStore(): Promise<void> {
  if (pool) await pool.end();
  pool = null;
  schemaReady = null;
}

export const closeAgentRunStoreForTests = closeAgentRunStore;
