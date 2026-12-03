import { Pool } from "pg";
import { agentStateDatabaseSchema, agentStateDatabaseUrl } from "./agent-run-types";
import { queueDatabaseSchema, queueDatabaseUrl } from "./agent-queue-types";
import type { BrepProject, BrepSummary } from "./types";

let pool: Pool | null = null;
let schemaReady: Promise<void> | null = null;

export function projectStoreEnabled(): boolean {
  const mode = process.env.CADGO_BREP_STORAGE?.trim();
  if (mode === "files") return false;
  if (mode === "postgres") return true;
  return Boolean(queueDatabaseUrl() || agentStateDatabaseUrl());
}

function databaseUrl(): string {
  const url = queueDatabaseUrl() || agentStateDatabaseUrl();
  if (!url) throw new Error("PostgreSQL project storage is not configured.");
  return url;
}

function schemaName(): string {
  return process.env.CADGO_QUEUE_SCHEMA?.trim()
    ? queueDatabaseSchema()
    : agentStateDatabaseSchema();
}

function projectsTable(): string {
  return `"${schemaName()}".cadgo_brep_projects`;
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
      const schema = schemaName();
      const table = projectsTable();
      const client = await getPool().connect();
      try {
        await client.query(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
        await client.query(`
          CREATE TABLE IF NOT EXISTS ${table} (
            project_id text PRIMARY KEY,
            document jsonb NOT NULL,
            name text NOT NULL,
            created_at timestamptz NOT NULL,
            updated_at timestamptz NOT NULL,
            valid boolean NOT NULL DEFAULT false,
            dimensions jsonb,
            volume double precision,
            faces integer,
            version integer,
            last_error text,
            mode text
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

export async function saveProjectDocument(project: BrepProject): Promise<void> {
  await ensureSchema();
  const latest = project.latest;
  await getPool().query(
    `INSERT INTO ${projectsTable()} (
       project_id, document, name, created_at, updated_at, valid,
       dimensions, volume, faces, version, last_error, mode
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     ON CONFLICT (project_id) DO UPDATE SET
       document = EXCLUDED.document,
       name = EXCLUDED.name,
       updated_at = EXCLUDED.updated_at,
       valid = EXCLUDED.valid,
       dimensions = EXCLUDED.dimensions,
       volume = EXCLUDED.volume,
       faces = EXCLUDED.faces,
       version = EXCLUDED.version,
       last_error = EXCLUDED.last_error,
       mode = EXCLUDED.mode`,
    [
      project.id,
      JSON.stringify(project),
      project.name,
      project.createdAt,
      project.updatedAt,
      Boolean(latest?.validation.valid),
      latest?.metrics.dimensions ? JSON.stringify(latest.metrics.dimensions) : null,
      latest?.metrics.volume ?? null,
      latest?.metrics.faces ?? null,
      latest?.version ?? null,
      project.lastError ?? null,
      project.mode ?? null,
    ],
  );
}

export async function loadProjectDocument(projectId: string): Promise<BrepProject | null> {
  await ensureSchema();
  const result = await getPool().query(
    `SELECT document FROM ${projectsTable()} WHERE project_id = $1`,
    [projectId],
  );
  return (result.rows[0]?.document as BrepProject | undefined) ?? null;
}

export async function projectDocumentCount(): Promise<number> {
  await ensureSchema();
  const result = await getPool().query(`SELECT count(*)::int AS count FROM ${projectsTable()}`);
  return Number(result.rows[0]?.count ?? 0);
}

export async function listProjectDocuments(): Promise<BrepSummary[]> {
  await ensureSchema();
  const result = await getPool().query(
    `SELECT project_id, name, created_at, updated_at, valid, dimensions,
            volume, faces, version, last_error, mode
     FROM ${projectsTable()}
     ORDER BY updated_at DESC`,
  );
  return (
    result.rows as Array<{
      project_id: string;
      name: string;
      created_at: Date | string;
      updated_at: Date | string;
      valid: boolean;
      dimensions: BrepSummary["dimensions"] | null;
      volume: number | null;
      faces: number | null;
      version: number | null;
      last_error: string | null;
      mode: BrepSummary["mode"] | null;
    }>
  ).map((row) => ({
    id: row.project_id,
    name: row.name,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
    valid: row.valid,
    dimensions: row.dimensions ?? undefined,
    volume: row.volume ?? undefined,
    faces: row.faces ?? undefined,
    version: row.version ?? undefined,
    lastError: row.last_error ?? undefined,
    mode: row.mode ?? undefined,
  }));
}

export async function deleteProjectDocument(projectId: string): Promise<void> {
  await ensureSchema();
  await getPool().query(`DELETE FROM ${projectsTable()} WHERE project_id = $1`, [projectId]);
}

export async function resetProjectStoreForTests(): Promise<void> {
  const url = databaseUrl();
  const database = new URL(url).pathname.replace(/^\//, "");
  if (
    !/test/i.test(database) &&
    !/test/i.test(schemaName()) &&
    process.env.CADGO_QUEUE_TEST !== "1"
  ) {
    throw new Error("Refusing to reset a non-test project database.");
  }
  await ensureSchema();
  await getPool().query(`TRUNCATE ${projectsTable()}`);
}

export async function closeProjectStore(): Promise<void> {
  if (pool) await pool.end();
  pool = null;
  schemaReady = null;
}
