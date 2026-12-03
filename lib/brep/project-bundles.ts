import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Pool } from "pg";
import { unzipSync, zipSync } from "fflate";
import { brepRoot } from "./engine";
import { queueDatabaseSchema, queueDatabaseUrl } from "./agent-queue-types";
import { agentStateDatabaseSchema, agentStateDatabaseUrl } from "./agent-run-types";

const REVISION_FILE = ".bundle-revision";
const EXCLUDED = new Set(["agent-runs", REVISION_FILE]);
let pool: Pool | null = null;
let schemaReady: Promise<void> | null = null;

export function projectBundlesEnabled(): boolean {
  return Boolean(queueDatabaseUrl() || agentStateDatabaseUrl() || process.env.CADGO_PROJECT_BUNDLE_STORAGE === "1");
}

function databaseUrl(): string {
  const url = queueDatabaseUrl() || agentStateDatabaseUrl();
  if (!url) throw new Error("Project bundle storage requires PostgreSQL.");
  return url;
}

function schemaName(): string {
  return process.env.CADGO_QUEUE_SCHEMA?.trim()
    ? queueDatabaseSchema()
    : agentStateDatabaseSchema();
}

function bundlesTable(): string {
  return `"${schemaName()}".cadgo_brep_project_bundles`;
}

function getPool(): Pool {
  if (!pool) {
    pool = new Pool({
      connectionString: databaseUrl(),
      max: 3,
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
      const table = bundlesTable();
      const client = await getPool().connect();
      try {
        await client.query(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
        await client.query(`
          CREATE TABLE IF NOT EXISTS ${table} (
            project_id text PRIMARY KEY,
            revision bigint NOT NULL DEFAULT 1,
            bundle bytea NOT NULL,
            updated_at timestamptz NOT NULL DEFAULT now()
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

async function collectFiles(
  directory: string,
  prefix: string,
  files: Record<string, Uint8Array>,
): Promise<void> {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    if (!prefix && EXCLUDED.has(entry.name)) continue;
    const full = path.join(directory, entry.name);
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      await collectFiles(full, relative, files);
    } else if (entry.isFile()) {
      files[relative] = new Uint8Array(await readFile(full));
    }
  }
}

export async function packProjectBundle(
  projectId: string,
  root = brepRoot(),
): Promise<Uint8Array> {
  const directory = path.join(root, projectId);
  const files: Record<string, Uint8Array> = {};
  await collectFiles(directory, "", files);
  if (!files["project.json"]) throw new Error(`Project ${projectId} has no project.json.`);
  return zipSync(files, { level: 6 });
}

export async function unpackProjectBundle(
  projectId: string,
  data: Uint8Array,
  revision: number,
  root = brepRoot(),
): Promise<void> {
  const directory = path.join(root, projectId);
  const staging = `${directory}.bundle-${process.pid}-${Date.now()}`;
  const files = unzipSync(data);
  await rm(staging, { recursive: true, force: true });
  await mkdir(staging, { recursive: true, mode: 0o700 });
  for (const [relative, bytes] of Object.entries(files)) {
    const normalized = path.posix.normalize(relative);
    if (
      normalized.startsWith("../") ||
      normalized === ".." ||
      path.posix.isAbsolute(normalized) ||
      EXCLUDED.has(normalized)
    ) {
      throw new Error(`Unsafe project bundle entry: ${relative}`);
    }
    const target = path.resolve(staging, normalized);
    if (!target.startsWith(`${path.resolve(staging)}${path.sep}`)) {
      throw new Error(`Unsafe project bundle entry: ${relative}`);
    }
    await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
    await writeFile(target, bytes, { mode: 0o600 });
  }
  await writeFile(path.join(staging, REVISION_FILE), String(revision), {
    encoding: "utf8",
    mode: 0o600,
  });
  await rm(directory, { recursive: true, force: true });
  await rename(staging, directory);
}

async function localRevision(projectId: string, root: string): Promise<number> {
  try {
    const text = await readFile(path.join(root, projectId, REVISION_FILE), "utf8");
    const value = Number(text.trim());
    return Number.isFinite(value) ? value : 0;
  } catch {
    return 0;
  }
}

export async function uploadProjectBundleFromLocal(
  projectId: string,
  root = brepRoot(),
): Promise<number> {
  await ensureSchema();
  const bundle = await packProjectBundle(projectId, root);
  const result = await getPool().query(
    `INSERT INTO ${bundlesTable()} (project_id, revision, bundle, updated_at)
     VALUES ($1, 1, $2, now())
     ON CONFLICT (project_id) DO UPDATE SET
       revision = ${bundlesTable()}.revision + 1,
       bundle = EXCLUDED.bundle,
       updated_at = now()
     RETURNING revision`,
    [projectId, Buffer.from(bundle)],
  );
  const revision = Number(result.rows[0].revision);
  await writeFile(path.join(root, projectId, REVISION_FILE), String(revision), {
    encoding: "utf8",
    mode: 0o600,
  });
  return revision;
}

export async function downloadProjectBundle(
  projectId: string,
): Promise<{ revision: number; data: Uint8Array } | null> {
  await ensureSchema();
  const result = await getPool().query(
    `SELECT revision, bundle FROM ${bundlesTable()} WHERE project_id = $1`,
    [projectId],
  );
  const row = result.rows[0] as { revision: string | number; bundle: Buffer } | undefined;
  if (!row) return null;
  return {
    revision: Number(row.revision),
    data: new Uint8Array(row.bundle),
  };
}

export async function deleteProjectBundle(projectId: string): Promise<void> {
  await ensureSchema();
  await getPool().query(`DELETE FROM ${bundlesTable()} WHERE project_id = $1`, [projectId]);
}

export async function syncProjectBundleToLocal(
  projectId: string,
  root = brepRoot(),
): Promise<boolean> {
  if (!projectBundlesEnabled()) return false;
  const remote = await downloadProjectBundle(projectId);
  if (!remote) return false;
  const local = await localRevision(projectId, root);
  if (local >= remote.revision) {
    try {
      await stat(path.join(root, projectId, "project.json"));
      return false;
    } catch {
      // Missing local project: materialize even if the revision matches.
    }
  }
  await unpackProjectBundle(projectId, remote.data, remote.revision, root);
  return true;
}

export async function materializeProjectBundle(
  projectId: string,
  root = brepRoot(),
): Promise<number> {
  const remote = await downloadProjectBundle(projectId);
  if (!remote) throw new Error(`No project bundle is stored for ${projectId}.`);
  await unpackProjectBundle(projectId, remote.data, remote.revision, root);
  return remote.revision;
}

export async function resetProjectBundleStoreForTests(): Promise<void> {
  const url = databaseUrl();
  const database = new URL(url).pathname.replace(/^\//, "");
  if (
    !/test/i.test(database) &&
    !/test/i.test(schemaName()) &&
    process.env.CADGO_QUEUE_TEST !== "1"
  ) {
    throw new Error("Refusing to reset a non-test project bundle database.");
  }
  await ensureSchema();
  await getPool().query(`TRUNCATE ${bundlesTable()}`);
}

export async function closeProjectBundleStore(): Promise<void> {
  if (pool) await pool.end();
  pool = null;
  schemaReady = null;
}
