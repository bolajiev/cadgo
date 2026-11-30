import { randomBytes } from "node:crypto";
import { mkdir, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { CadDocument } from "../studio/document/types";
import { validateDocument } from "../studio/document/validate";
import { authState } from "../auth/config";
import type { ProjectSummary } from "./types";

export type { ProjectSummary } from "./types";

type ProjectRecord = {
  version: 1;
  id: string;
  savedAt: string;
  document: CadDocument;
};

type ProjectIndex = {
  version: 1;
  projects: ProjectSummary[];
};

const ID_PATTERN = /^[A-Za-z0-9_-]{1,80}$/;
const MAX_BYTES = 25 * 1024 * 1024;
const INDEX_FILE = "index.json";

export class ProjectStoreError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = "ProjectStoreError";
  }
}

export function isProjectId(id: string): boolean {
  return ID_PATTERN.test(id);
}

export function projectsEnabled(): boolean {
  if (process.env.CADGO_STORE === "off") return false;
  if (process.env.VERCEL) return false;
  if (process.env.CADGO_STORE === "local") return true;
  // The server library is private by default: it follows the login gate.
  return authState() === "on";
}

export function projectsRoot(): string {
  const configured = process.env.CADGO_PROJECTS_DIR?.trim();
  return path.resolve(configured && configured.length > 0 ? configured : path.join(process.cwd(), ".data", "projects"));
}

function documentPath(root: string, id: string): string {
  return path.join(root, `${id}.json`);
}

function indexPath(root: string): string {
  return path.join(root, INDEX_FILE);
}

function ensureId(id: string): void {
  if (!isProjectId(id)) throw new ProjectStoreError(400, "Invalid project id.");
}

function summaryFor(record: ProjectRecord, bytes: number): ProjectSummary {
  return {
    id: record.id,
    name: record.document.name || "Untitled assembly",
    createdAt: record.document.createdAt,
    updatedAt: record.savedAt,
    parts: record.document.definitions.length,
    instances: record.document.instances.length,
    bytes,
  };
}

function sortProjects(projects: ProjectSummary[]): ProjectSummary[] {
  return [...projects].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

async function writeAtomic(file: string, data: string): Promise<void> {
  const temporary = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(temporary, data, { encoding: "utf8", mode: 0o600 });
  await rename(temporary, file);
}

function validateProjectDocument(id: string, document: CadDocument): void {
  if (!document || typeof document !== "object") {
    throw new ProjectStoreError(400, "The request does not contain a Cadgo document.");
  }
  if (document.id !== id) {
    throw new ProjectStoreError(400, "The document id does not match the project id.");
  }
  if (document.schemaVersion !== 2) {
    throw new ProjectStoreError(400, "Only Cadgo schema version 2 documents can be stored.");
  }
  let issues;
  try {
    issues = validateDocument(document).filter((issue) => issue.level === "error");
  } catch {
    throw new ProjectStoreError(400, "The document could not be validated.");
  }
  if (issues.length) {
    throw new ProjectStoreError(
      400,
      `The document is invalid: ${issues
        .slice(0, 3)
        .map((issue) => `${issue.path} ${issue.message}`)
        .join("; ")}`,
    );
  }
}

async function readRecord(file: string): Promise<{ record: ProjectRecord; bytes: number }> {
  const text = await readFile(file, "utf8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ProjectStoreError(500, "Stored project data is not valid JSON.");
  }
  if (!parsed || typeof parsed !== "object") {
    throw new ProjectStoreError(500, "Stored project data is not a project record.");
  }
  const record = parsed as Partial<ProjectRecord>;
  if (record.version !== 1 || typeof record.id !== "string" || !isProjectId(record.id)) {
    throw new ProjectStoreError(500, "Stored project data has an unsupported format.");
  }
  if (!record.document || record.document.id !== record.id) {
    throw new ProjectStoreError(500, "Stored project data is inconsistent.");
  }
  if (typeof record.savedAt !== "string") {
    throw new ProjectStoreError(500, "Stored project data has no save time.");
  }
  return { record: record as ProjectRecord, bytes: Buffer.byteLength(text, "utf8") };
}

async function rebuildIndex(root: string): Promise<ProjectSummary[]> {
  let entries: string[];
  try {
    entries = await readdir(root);
  } catch {
    return [];
  }
  const projects: ProjectSummary[] = [];
  for (const entry of entries) {
    if (!entry.endsWith(".json") || entry === INDEX_FILE) continue;
    const id = entry.slice(0, -".json".length);
    if (!isProjectId(id)) continue;
    try {
      const { record, bytes } = await readRecord(documentPath(root, id));
      projects.push(summaryFor(record, bytes));
    } catch {
      // A corrupt file is skipped in the listing; loading it still reports the error.
    }
  }
  const sorted = sortProjects(projects);
  await writeIndex(root, sorted);
  return sorted;
}

async function writeIndex(root: string, projects: ProjectSummary[]): Promise<void> {
  const index: ProjectIndex = { version: 1, projects: sortProjects(projects) };
  await writeAtomic(indexPath(root), JSON.stringify(index));
}

async function readIndex(root: string): Promise<ProjectSummary[]> {
  try {
    const text = await readFile(indexPath(root), "utf8");
    const parsed = JSON.parse(text) as Partial<ProjectIndex>;
    if (parsed.version !== 1 || !Array.isArray(parsed.projects)) return rebuildIndex(root);
    return sortProjects(
      parsed.projects.filter(
        (project): project is ProjectSummary =>
          Boolean(project) &&
          typeof project.id === "string" &&
          isProjectId(project.id) &&
          typeof project.name === "string" &&
          typeof project.updatedAt === "string",
      ),
    );
  } catch {
    return rebuildIndex(root);
  }
}

// Saves from the browser are debounced per document, but a second tab can
// still overlap. Serialising filesystem writes keeps the index consistent.
let writeChain: Promise<unknown> = Promise.resolve();

function serialise<T>(task: () => Promise<T>): Promise<T> {
  const run = writeChain.then(task, task);
  writeChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export async function listProjects(root = projectsRoot()): Promise<ProjectSummary[]> {
  await mkdir(root, { recursive: true, mode: 0o700 });
  return readIndex(root);
}

export async function loadProject(
  id: string,
  root = projectsRoot(),
): Promise<{ document: CadDocument; summary: ProjectSummary } | null> {
  ensureId(id);
  let loaded;
  try {
    loaded = await readRecord(documentPath(root, id));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  return {
    document: loaded.record.document,
    summary: summaryFor(loaded.record, loaded.bytes),
  };
}

export async function saveProject(
  id: string,
  document: CadDocument,
  root = projectsRoot(),
): Promise<ProjectSummary> {
  ensureId(id);
  validateProjectDocument(id, document);
  return serialise(async () => {
    await mkdir(root, { recursive: true, mode: 0o700 });
    const record: ProjectRecord = {
      version: 1,
      id,
      savedAt: new Date().toISOString(),
      document,
    };
    const text = JSON.stringify(record);
    const bytes = Buffer.byteLength(text, "utf8");
    if (bytes > MAX_BYTES) {
      throw new ProjectStoreError(413, "This project is too large to store (25 MB limit).");
    }
    await writeAtomic(documentPath(root, id), text);
    const summary = summaryFor(record, bytes);
    try {
      const projects = await readIndex(root);
      const next = projects.filter((project) => project.id !== id);
      next.push(summary);
      await writeIndex(root, next);
    } catch (error) {
      // The document is already durable. Drop the index so the next listing rebuilds it.
      await unlink(indexPath(root)).catch(() => {});
      console.error("Cadgo project index update failed", error);
    }
    return summary;
  });
}

export async function deleteProject(id: string, root = projectsRoot()): Promise<boolean> {
  ensureId(id);
  return serialise(async () => {
    let removed = false;
    try {
      await unlink(documentPath(root, id));
      removed = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    try {
      const projects = await readIndex(root);
      const next = projects.filter((project) => project.id !== id);
      if (next.length !== projects.length || removed) await writeIndex(root, next);
    } catch (error) {
      await unlink(indexPath(root)).catch(() => {});
      console.error("Cadgo project index update failed", error);
    }
    return removed;
  });
}
