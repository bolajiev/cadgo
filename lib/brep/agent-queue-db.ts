import os from "node:os";
import { Pool } from "pg";
import { agentLeaseMs } from "./agent-runs";
import {
  agentQueueHost,
  queueDatabaseSchema,
  queueDatabaseUrl,
  type BrepAgentQueueJob,
  type BrepAgentQueueStats,
} from "./agent-queue-types";

type JobRow = {
  run_id: string;
  project_id: string;
  enqueued_at: Date | string;
  host: string | null;
};

let pool: Pool | null = null;
let schemaReady: Promise<void> | null = null;

function databaseUrl(): string {
  const url = queueDatabaseUrl();
  if (!url) throw new Error("CADGO_QUEUE_DATABASE_URL is not configured.");
  return url;
}

function tables(): { jobs: string; hosts: string } {
  const schema = queueDatabaseSchema();
  return {
    jobs: `"${schema}".cadgo_agent_jobs`,
    hosts: `"${schema}".cadgo_agent_hosts`,
  };
}

function getPool(): Pool {
  if (!pool) {
    pool = new Pool({
      connectionString: databaseUrl(),
      max: 4,
      connectionTimeoutMillis: 5_000,
      idleTimeoutMillis: 30_000,
      ...(process.env.CADGO_QUEUE_DATABASE_SSL === "1"
        ? { ssl: { rejectUnauthorized: false } }
        : {}),
    });
  }
  return pool;
}

async function ensureSchema(): Promise<void> {
  if (!schemaReady) {
    schemaReady = (async () => {
      const schema = queueDatabaseSchema();
      const { jobs, hosts } = tables();
      const client = await getPool().connect();
      try {
        await client.query(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
        await client.query(`
          CREATE TABLE IF NOT EXISTS ${jobs} (
            run_id text PRIMARY KEY,
            project_id text NOT NULL,
            status text NOT NULL DEFAULT 'pending',
            host text,
            enqueued_at timestamptz NOT NULL DEFAULT now(),
            claimed_at timestamptz,
            lease_expires_at timestamptz,
            attempt integer NOT NULL DEFAULT 0
          )
        `);
        await client.query(`
          CREATE INDEX IF NOT EXISTS cadgo_agent_jobs_claim_idx
          ON ${jobs} (status, lease_expires_at, enqueued_at)
        `);
        await client.query(`
          CREATE TABLE IF NOT EXISTS ${hosts} (
            host text PRIMARY KEY,
            pid integer NOT NULL,
            heartbeat_at timestamptz NOT NULL DEFAULT now()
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

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export async function enqueueAgentJob(projectId: string, runId: string): Promise<boolean> {
  await ensureSchema();
  const { jobs } = tables();
  const result = await getPool().query(
    `INSERT INTO ${jobs} (run_id, project_id, status)
     VALUES ($1, $2, 'pending')
     ON CONFLICT (run_id) DO NOTHING`,
    [runId, projectId],
  );
  return result.rowCount === 1;
}

export async function heartbeatQueueHost(): Promise<void> {
  await ensureSchema();
  const { hosts } = tables();
  await getPool().query(
    `INSERT INTO ${hosts} (host, pid, heartbeat_at)
     VALUES ($1, $2, now())
     ON CONFLICT (host) DO UPDATE SET pid = EXCLUDED.pid, heartbeat_at = now()`,
    [agentQueueHost(), process.pid],
  );
}

export async function queueHostFresh(host = agentQueueHost()): Promise<boolean> {
  await ensureSchema();
  const { hosts } = tables();
  const result = await getPool().query(
    `SELECT pid, heartbeat_at FROM ${hosts} WHERE host = $1`,
    [host],
  );
  const row = result.rows[0] as { pid: number; heartbeat_at: Date | string } | undefined;
  if (!row) return false;
  const heartbeat = new Date(row.heartbeat_at).getTime();
  if (!Number.isFinite(heartbeat) || Date.now() - heartbeat >= agentLeaseMs() * 2) return false;
  if (host === os.hostname() && Number.isInteger(row.pid)) {
    try {
      process.kill(row.pid, 0);
    } catch {
      return false;
    }
  }
  return true;
}

export async function removeQueueHost(): Promise<void> {
  await ensureSchema();
  const { hosts } = tables();
  await getPool().query(`DELETE FROM ${hosts} WHERE host = $1`, [agentQueueHost()]);
}

export async function recoverQueueJobs(): Promise<number> {
  await ensureSchema();
  const { jobs } = tables();
  const result = await getPool().query(
    `UPDATE ${jobs}
     SET status = 'pending', host = NULL, claimed_at = NULL, lease_expires_at = NULL
     WHERE status = 'processing' AND lease_expires_at IS NOT NULL AND lease_expires_at < now()`,
  );
  return result.rowCount ?? 0;
}

export async function claimAgentJob(host = agentQueueHost()): Promise<BrepAgentQueueJob | null> {
  await ensureSchema();
  const { jobs } = tables();
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const result = await client.query(
      `WITH candidate AS (
         SELECT run_id
         FROM ${jobs}
         WHERE status = 'pending'
            OR (status = 'processing' AND lease_expires_at IS NOT NULL AND lease_expires_at < now())
         ORDER BY enqueued_at
         FOR UPDATE SKIP LOCKED
         LIMIT 1
       )
       UPDATE ${jobs} AS job
       SET status = 'processing',
           host = $1,
           claimed_at = now(),
           lease_expires_at = now() + make_interval(secs => $2),
           attempt = job.attempt + 1
       FROM candidate
       WHERE job.run_id = candidate.run_id
       RETURNING job.run_id, job.project_id, job.enqueued_at, job.host`,
      [host, agentLeaseMs() / 1000],
    );
    await client.query("COMMIT");
    const row = result.rows[0] as JobRow | undefined;
    if (!row) return null;
    return {
      version: 1,
      runId: row.run_id,
      projectId: row.project_id,
      enqueuedAt: iso(row.enqueued_at),
      ...(row.host ? { host: row.host } : {}),
    };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function heartbeatAgentJob(
  projectId: string,
  runId: string,
  host = agentQueueHost(),
): Promise<boolean> {
  await ensureSchema();
  const { jobs } = tables();
  const result = await getPool().query(
    `UPDATE ${jobs}
     SET lease_expires_at = now() + make_interval(secs => $3)
     WHERE run_id = $1 AND project_id = $2 AND status = 'processing' AND host = $4`,
    [runId, projectId, agentLeaseMs() / 1000, host],
  );
  return (result.rowCount ?? 0) > 0;
}

export async function completeAgentJob(projectId: string, runId: string): Promise<void> {
  await ensureSchema();
  const { jobs } = tables();
  await getPool().query(`DELETE FROM ${jobs} WHERE run_id = $1 AND project_id = $2`, [
    runId,
    projectId,
  ]);
}

export async function queueStats(): Promise<BrepAgentQueueStats> {
  await ensureSchema();
  const { jobs, hosts } = tables();
  const [counts, hostRows] = await Promise.all([
    getPool().query(
      `SELECT
         count(*) FILTER (WHERE status = 'pending')::int AS pending,
         count(*) FILTER (WHERE status = 'processing')::int AS processing
       FROM ${jobs}`,
    ),
    getPool().query(`SELECT host, pid, heartbeat_at FROM ${hosts} ORDER BY host`),
  ]);
  const row = counts.rows[0] as { pending: number; processing: number } | undefined;
  return {
    pending: row?.pending ?? 0,
    processing: row?.processing ?? 0,
    hosts: (hostRows.rows as Array<{ host: string; pid: number; heartbeat_at: Date | string }>).map(
      (host) => ({
        host: host.host,
        pid: host.pid,
        heartbeatAt: iso(host.heartbeat_at),
      }),
    ),
  };
}

export async function resetAgentQueueForTests(): Promise<void> {
  const url = databaseUrl();
  const database = new URL(url).pathname.replace(/^\//, "");
  if (!/test/i.test(database) && !/test/i.test(queueDatabaseSchema()) && process.env.CADGO_QUEUE_TEST !== "1") {
    throw new Error("Refusing to reset a non-test queue database.");
  }
  await ensureSchema();
  const { jobs, hosts } = tables();
  await getPool().query(`TRUNCATE ${jobs}, ${hosts}`);
}

export async function closeAgentQueue(): Promise<void> {
  if (pool) await pool.end();
  pool = null;
  schemaReady = null;
}

export const closeAgentQueueForTests = closeAgentQueue;
