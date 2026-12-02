import { randomBytes } from "node:crypto";
import { mkdir, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { CadDocument } from "../studio/document/types";
import { validateDocument } from "../studio/document/validate";
import type { ChatEntry } from "../studio/v2/agent-types";
import { authState } from "../auth/config";
import type {
  ProjectAssets,
  ProjectHistory,
  ProjectHistoryEntry,
  ProjectMeta,
  ProjectMetaUpdate,
  ProjectSnapshot,
  ProjectSnapshotSummary,
  ProjectSummary,
} from "./types";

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
const MAX_META_BYTES = 24 * 1024 * 1024;
const MAX_CHAT_ENTRIES = 120;
const MAX_REFERENCE_IMAGES = 12;
const MAX_HISTORY_ENTRIES = 40;
const MAX_SNAPSHOTS = 20;
const MAX_HISTORY_BYTES = 64 * 1024 * 1024;
const SNAPSHOT_ID = /^snap-[a-f0-9]{12}$/;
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

function metaPath(root: string, id: string): string {
  return path.join(root, `${id}.meta.json`);
}

function historyPath(root: string, id: string): string {
  return path.join(root, `${id}.history.json`);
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

function sanitizeChat(value: unknown): ChatEntry[] {
  if (!Array.isArray(value)) return [];
  const entries: ChatEntry[] = [];
  for (const raw of value.slice(-MAX_CHAT_ENTRIES)) {
    if (!raw || typeof raw !== "object") continue;
    const entry = raw as Record<string, unknown>;
    if (typeof entry.text !== "string") continue;
    const role =
      entry.role === "user" || entry.role === "assistant" || entry.role === "system"
        ? entry.role
        : "system";
    entries.push({
      id:
        typeof entry.id === "string" && entry.id
          ? entry.id.slice(0, 80)
          : `chat-restored-${randomBytes(4).toString("hex")}`,
      role,
      text: entry.text.slice(0, 200_000),
      ...(typeof entry.note === "string" ? { note: entry.note.slice(0, 500) } : {}),
      ...(typeof entry.reasoning === "string" ? { reasoning: entry.reasoning.slice(0, 200_000) } : {}),
      ...(Array.isArray(entry.images)
        ? {
            images: entry.images
              .filter((image): image is string => typeof image === "string")
              .slice(0, 8)
              .map((image) => image.slice(0, 4_000_000)),
          }
        : {}),
      ...(Array.isArray(entry.sources) ? { sources: entry.sources.slice(0, 12) as ChatEntry["sources"] } : {}),
    });
  }
  return entries;
}

function sanitizeAssets(value: unknown): ProjectAssets {
  const record = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const referenceImages = Array.isArray(record.referenceImages)
    ? record.referenceImages
        .filter((image): image is Record<string, unknown> => Boolean(image) && typeof image === "object")
        .map((image) => ({
          dataUrl: typeof image.dataUrl === "string" ? image.dataUrl.slice(0, 4_000_000) : "",
          name: typeof image.name === "string" ? image.name.slice(0, 120) : "Reference",
          width: Number(image.width),
          height: Number(image.height),
        }))
        .filter((image) => image.dataUrl && Number.isFinite(image.width) && Number.isFinite(image.height))
        .slice(0, MAX_REFERENCE_IMAGES)
    : [];
  const printProfile =
    record.printProfile && typeof record.printProfile === "object"
      ? (record.printProfile as ProjectAssets["printProfile"])
      : null;
  return { referenceImages, printProfile };
}

function emptyMeta(): ProjectMeta {
  return { version: 1, chat: [], assets: { referenceImages: [], printProfile: null } };
}

function emptyHistory(): ProjectHistory {
  return { version: 1, entries: [], snapshots: [] };
}

function snapshotId(): string {
  return `snap-${randomBytes(6).toString("hex")}`;
}

function snapshotSummary(snapshot: ProjectSnapshot): ProjectSnapshotSummary {
  return {
    id: snapshot.id,
    at: snapshot.at,
    revision: snapshot.revision,
    name: snapshot.name,
    parts: snapshot.parts,
    instances: snapshot.instances,
    bytes: snapshot.bytes,
  };
}

function snapshotBytes(document: CadDocument): number {
  return Buffer.byteLength(JSON.stringify(document), "utf8");
}

async function readMetaFile(root: string, id: string): Promise<ProjectMeta> {
  try {
    const parsed = JSON.parse(await readFile(metaPath(root, id), "utf8")) as Record<string, unknown>;
    if (parsed.version !== 1) return emptyMeta();
    return {
      version: 1,
      chat: sanitizeChat(parsed.chat),
      assets: sanitizeAssets(parsed.assets),
    };
  } catch {
    return emptyMeta();
  }
}

async function readHistoryFile(root: string, id: string): Promise<ProjectHistory> {
  try {
    const parsed = JSON.parse(await readFile(historyPath(root, id), "utf8")) as Record<string, unknown>;
    if (parsed.version !== 1) return emptyHistory();
    const entries: ProjectHistoryEntry[] = [];
    if (Array.isArray(parsed.entries)) {
      for (const raw of parsed.entries) {
        if (!raw || typeof raw !== "object") continue;
        const entry = raw as Record<string, unknown>;
        const revision = Number(entry.revision);
        if (!Number.isFinite(revision) || typeof entry.at !== "string" || typeof entry.name !== "string") continue;
        entries.push({
          at: entry.at.slice(0, 40),
          revision,
          name: entry.name.slice(0, 120),
          parts: Math.max(0, Number(entry.parts) || 0),
          instances: Math.max(0, Number(entry.instances) || 0),
        });
      }
    }
    const snapshots: ProjectSnapshot[] = [];
    if (Array.isArray(parsed.snapshots)) {
      for (const raw of parsed.snapshots) {
        if (!raw || typeof raw !== "object") continue;
        const snapshot = raw as Record<string, unknown>;
        const document = snapshot.document as CadDocument | undefined;
        if (
          typeof snapshot.id !== "string" ||
          !SNAPSHOT_ID.test(snapshot.id) ||
          typeof snapshot.at !== "string" ||
          typeof snapshot.name !== "string" ||
          !document ||
          document.id !== id ||
          document.schemaVersion !== 2
        ) {
          continue;
        }
        try {
          if (validateDocument(document).some((issue) => issue.level === "error")) continue;
        } catch {
          continue;
        }
        const revision = Number(snapshot.revision);
        if (!Number.isFinite(revision)) continue;
        snapshots.push({
          id: snapshot.id,
          at: snapshot.at.slice(0, 40),
          revision,
          name: snapshot.name.slice(0, 120),
          parts: document.definitions.length,
          instances: document.instances.length,
          bytes: snapshotBytes(document),
          document,
        });
      }
    }
    return {
      version: 1,
      entries: entries.slice(-MAX_HISTORY_ENTRIES),
      snapshots: snapshots.slice(-MAX_SNAPSHOTS),
    };
  } catch {
    return emptyHistory();
  }
}

async function writeMeta(root: string, id: string, meta: ProjectMeta): Promise<void> {
  const text = JSON.stringify(meta);
  if (Buffer.byteLength(text, "utf8") > MAX_META_BYTES) {
    throw new ProjectStoreError(413, "Project chat and reference images are too large to store.");
  }
  await writeAtomic(metaPath(root, id), text);
}

async function writeHistory(root: string, id: string, history: ProjectHistory): Promise<void> {
  history.snapshots = history.snapshots.slice(-MAX_SNAPSHOTS);
  history.entries = history.entries.slice(-MAX_HISTORY_ENTRIES);
  let text = JSON.stringify(history);
  while (Buffer.byteLength(text, "utf8") > MAX_HISTORY_BYTES && history.snapshots.length > 1) {
    history.snapshots.shift();
    text = JSON.stringify(history);
  }
  await writeAtomic(historyPath(root, id), text);
}

export async function loadProjectMeta(id: string, root = projectsRoot()): Promise<ProjectMeta> {
  ensureId(id);
  return readMetaFile(root, id);
}

export async function loadProjectHistory(id: string, root = projectsRoot()): Promise<ProjectHistoryEntry[]> {
  ensureId(id);
  return (await readHistoryFile(root, id)).entries;
}

export async function loadProjectSnapshots(
  id: string,
  root = projectsRoot(),
): Promise<ProjectSnapshotSummary[]> {
  ensureId(id);
  return (await readHistoryFile(root, id)).snapshots.map(snapshotSummary).reverse();
}

export async function loadProjectSnapshot(
  id: string,
  snapshot: string,
  root = projectsRoot(),
): Promise<ProjectSnapshot | null> {
  ensureId(id);
  if (!SNAPSHOT_ID.test(snapshot)) return null;
  return (await readHistoryFile(root, id)).snapshots.find((entry) => entry.id === snapshot) ?? null;
}

export async function saveProjectMeta(
  id: string,
  update: ProjectMetaUpdate,
  root = projectsRoot(),
): Promise<ProjectMeta> {
  ensureId(id);
  try {
    await readRecord(documentPath(root, id));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new ProjectStoreError(404, "Project not found.");
    }
    throw error;
  }
  const current = await readMetaFile(root, id);
  const next: ProjectMeta = {
    version: 1,
    chat: update.chat !== undefined ? sanitizeChat(update.chat) : current.chat,
    assets: update.assets !== undefined ? sanitizeAssets(update.assets) : current.assets,
  };
  return serialise(async () => {
    await writeMeta(root, id, next);
    return next;
  });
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
    let previous: ProjectRecord | null = null;
    try {
      previous = (await readRecord(documentPath(root, id))).record;
    } catch {
      // A new project has no previous record; a corrupt one is overwritten below.
    }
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
    const revisionChanged = !previous || previous.document.revision !== document.revision;
    try {
      const history = await readHistoryFile(root, id);
      const hasCurrentSnapshot = history.snapshots.some(
        (item) => item.revision === document.revision,
      );
      if (revisionChanged) {
        const superseded = previous ?? record;
        const entry: ProjectHistoryEntry = {
          at: superseded.savedAt,
          revision: superseded.document.revision,
          name: superseded.document.name,
          parts: superseded.document.definitions.length,
          instances: superseded.document.instances.length,
        };
        history.entries = [...history.entries, entry].slice(-MAX_HISTORY_ENTRIES);
      }
      const currentDocument = JSON.parse(JSON.stringify(record.document)) as CadDocument;
      const currentSnapshot: ProjectSnapshot = {
        id: snapshotId(),
        at: record.savedAt,
        revision: currentDocument.revision,
        name: currentDocument.name,
        parts: currentDocument.definitions.length,
        instances: currentDocument.instances.length,
        bytes: snapshotBytes(currentDocument),
        document: currentDocument,
      };
      const existing = history.snapshots.findIndex(
        (item) => item.revision === currentSnapshot.revision,
      );
      const snapshotOutdated =
        existing < 0 ||
        history.snapshots[existing].document.updatedAt !== currentDocument.updatedAt ||
        history.snapshots[existing].bytes !== currentSnapshot.bytes;
      if (snapshotOutdated) {
        if (existing >= 0) {
          currentSnapshot.id = history.snapshots[existing].id;
          history.snapshots[existing] = currentSnapshot;
        } else {
          history.snapshots = [...history.snapshots, currentSnapshot].slice(-MAX_SNAPSHOTS);
        }
      }
      if (revisionChanged || snapshotOutdated) await writeHistory(root, id, history);
    } catch (error) {
      console.error("Cadgo project history update failed", error);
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
    await unlink(metaPath(root, id)).catch(() => undefined);
    await unlink(historyPath(root, id)).catch(() => undefined);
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

async function availableProjectId(root: string): Promise<string> {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const id = `doc-${randomBytes(4).toString("hex")}`;
    try {
      await readFile(documentPath(root, id), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return id;
    }
  }
  throw new ProjectStoreError(500, "Could not allocate a fork project id.");
}

export type ProjectForkResult = {
  projectId: string;
  project: ProjectSummary;
  document: CadDocument;
  copiedChat: number;
  copiedAssets: number;
  copiedHistory: number;
  copiedSnapshots: number;
};

export async function forkProject(
  id: string,
  requestedName?: string,
  root = projectsRoot(),
): Promise<ProjectForkResult> {
  ensureId(id);
  let source: ProjectRecord;
  try {
    source = (await readRecord(documentPath(root, id))).record;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new ProjectStoreError(404, "Project not found.");
    }
    throw error;
  }
  const now = new Date().toISOString();
  const newId = await availableProjectId(root);
  const document = JSON.parse(JSON.stringify(source.document)) as CadDocument;
  document.id = newId;
  document.name = (requestedName?.trim() || `${source.document.name} copy`).slice(0, 120);
  document.revision = 1;
  document.createdAt = now;
  document.updatedAt = now;

  const summary = await saveProject(newId, document, root);
  const meta = await readMetaFile(root, id);
  const history = await readHistoryFile(root, id);
  const provenance: ChatEntry = {
    id: `chat-${randomBytes(4).toString("hex")}`,
    role: "assistant",
    text: `Forked from "${source.document.name}" (${source.id}). Parts, groups, instances, joints, drivers, chat, reference images, revision history and restorable snapshots were copied; the original project is unchanged.`,
  };
  const entries = [
    ...history.entries,
    {
      at: source.savedAt,
      revision: source.document.revision,
      name: source.document.name,
      parts: source.document.definitions.length,
      instances: source.document.instances.length,
    },
    {
      at: now,
      revision: document.revision,
      name: document.name,
      parts: document.definitions.length,
      instances: document.instances.length,
    },
  ].slice(-MAX_HISTORY_ENTRIES);
  const forkSnapshot = (
    sourceDocument: CadDocument,
    entry: { at: string; revision: number; name: string },
  ): ProjectSnapshot => {
    const snapshotDocument = JSON.parse(JSON.stringify(sourceDocument)) as CadDocument;
    snapshotDocument.id = newId;
    return {
      id: snapshotId(),
      at: entry.at,
      revision: entry.revision,
      name: entry.name,
      parts: snapshotDocument.definitions.length,
      instances: snapshotDocument.instances.length,
      bytes: snapshotBytes(snapshotDocument),
      document: snapshotDocument,
    };
  };
  const snapshots = [
    ...history.snapshots.map((snapshot) => forkSnapshot(snapshot.document, snapshot)),
    ...(history.snapshots.some((snapshot) => snapshot.revision === source.document.revision)
      ? []
      : [
          forkSnapshot(source.document, {
            at: source.savedAt,
            revision: source.document.revision,
            name: source.document.name,
          }),
        ]),
    forkSnapshot(document, {
      at: now,
      revision: document.revision,
      name: document.name,
    }),
  ].slice(-MAX_SNAPSHOTS);
  try {
    await writeMeta(root, newId, {
      version: 1,
      chat: [...meta.chat, provenance],
      assets: meta.assets,
    });
    await writeHistory(root, newId, { version: 1, entries, snapshots });
  } catch (error) {
    await deleteProject(newId, root).catch(() => undefined);
    throw error;
  }
  return {
    projectId: newId,
    project: summary,
    document,
    copiedChat: meta.chat.length,
    copiedAssets: meta.assets.referenceImages.length + (meta.assets.printProfile ? 1 : 0),
    copiedHistory: history.entries.length + 1,
    copiedSnapshots: history.snapshots.length,
  };
}

export type ProjectRestoreResult = {
  document: CadDocument;
  summary: ProjectSummary;
  restoredFrom: ProjectSnapshotSummary;
  snapshots: ProjectSnapshotSummary[];
};

export async function restoreProjectSnapshot(
  id: string,
  snapshotIdValue: string,
  root = projectsRoot(),
): Promise<ProjectRestoreResult> {
  ensureId(id);
  if (!SNAPSHOT_ID.test(snapshotIdValue)) {
    throw new ProjectStoreError(404, "Snapshot not found.");
  }
  const history = await readHistoryFile(root, id);
  const snapshot = history.snapshots.find((entry) => entry.id === snapshotIdValue);
  if (!snapshot) throw new ProjectStoreError(404, "Snapshot not found.");
  let current: ProjectRecord;
  try {
    current = (await readRecord(documentPath(root, id))).record;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new ProjectStoreError(404, "Project not found.");
    }
    throw error;
  }
  if (snapshot.document.id !== id) {
    throw new ProjectStoreError(409, "This snapshot belongs to a different project.");
  }
  const now = new Date().toISOString();
  const document = JSON.parse(JSON.stringify(snapshot.document)) as CadDocument;
  document.id = id;
  document.revision = Math.max(current.document.revision, snapshot.revision) + 1;
  document.createdAt = current.document.createdAt;
  document.updatedAt = now;
  const summary = await saveProject(id, document, root);
  return {
    document,
    summary,
    restoredFrom: snapshotSummary(snapshot),
    snapshots: await loadProjectSnapshots(id, root),
  };
}
