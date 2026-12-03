import { randomUUID } from "node:crypto";
import { mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseBrepParameters, parameterRecord, validateBrepSource } from "./validate";
import {
  createFeature,
  defaultFeatures,
  featuresToSource,
  validateFeatureTimeline,
  type BrepFeature,
} from "./features";
import {
  assetPath,
  BrepError,
  brepEnabled,
  brepRoot,
  initBrepProject,
  isBrepId,
  readProjectFile,
  runBrepBuild,
  writeProjectFile,
} from "./engine";
import type { BrepAsset, BrepChatMessage, BrepProject, BrepSummary } from "./types";
import {
  deleteProjectDocument,
  listProjectDocuments,
  loadProjectDocument,
  projectDocumentCount,
  projectStoreEnabled,
  saveProjectDocument,
} from "./project-store-db";
import {
  deleteProjectBundle,
  projectBundlesEnabled,
  syncProjectBundleToLocal,
  uploadProjectBundleFromLocal,
} from "./project-bundles";

export function projectDirectory(id: string): string {
  if (!isBrepId(id)) throw new BrepError(400, "Invalid B-Rep project id.");
  return path.join(brepRoot(), id);
}

export function projectFile(id: string): string {
  return path.join(projectDirectory(id), "project.json");
}

export async function loadBrepProject(id: string): Promise<BrepProject | null> {
  if (!projectStoreEnabled()) return readProjectFile(projectFile(id));
  const document = await loadProjectDocument(id);
  if (document) {
    await syncProjectBundleToLocal(id).catch(() => undefined);
    await mkdir(projectDirectory(id), { recursive: true, mode: 0o700 });
    await writeProjectFile(projectFile(id), document);
    return document;
  }
  if (await syncProjectBundleToLocal(id)) {
    const local = await readProjectFile(projectFile(id));
    if (local) {
      await saveProjectDocument(local);
      return local;
    }
  }
  if ((await projectDocumentCount()) > 0) return null;
  const local = await readProjectFile(projectFile(id));
  if (!local) return null;
  await saveProjectDocument(local);
  await persistProjectArtifacts(id).catch(() => undefined);
  return local;
}

export async function persistProjectArtifacts(id: string): Promise<void> {
  if (!projectBundlesEnabled()) return;
  await uploadProjectBundleFromLocal(id);
}

export async function migrateBrepProjectsToStore(): Promise<number> {
  if (!projectStoreEnabled()) return 0;
  let entries: string[];
  try {
    entries = await readdir(brepRoot());
  } catch {
    return 0;
  }
  let migrated = 0;
  for (const entry of entries) {
    if (!isBrepId(entry)) continue;
    const local = await readProjectFile(path.join(brepRoot(), entry, "project.json"));
    if (!local) continue;
    await saveProjectDocument(local);
    await persistProjectArtifacts(entry).catch(() => undefined);
    migrated += 1;
  }
  return migrated;
}

export async function saveBrepProject(project: BrepProject): Promise<void> {
  await writeProjectFile(projectFile(project.id), project);
  if (projectStoreEnabled()) await saveProjectDocument(project);
}

export async function listBrepProjects(): Promise<BrepSummary[]> {
  if (!brepEnabled()) return [];
  if (projectStoreEnabled()) {
    let projects = await listProjectDocuments();
    if (!projects.length) {
      await migrateBrepProjectsToStore();
      projects = await listProjectDocuments();
    }
    return projects;
  }
  let entries: string[];
  try {
    entries = await readdir(brepRoot());
  } catch {
    return [];
  }
  const projects: BrepSummary[] = [];
  for (const entry of entries) {
    if (!isBrepId(entry)) continue;
    const project = await readProjectFile(path.join(brepRoot(), entry, "project.json"));
    if (!project) continue;
    projects.push({
      id: project.id,
      name: project.name,
      createdAt: project.createdAt,
      updatedAt: project.updatedAt,
      valid: Boolean(project.latest?.validation.valid),
      dimensions: project.latest?.metrics.dimensions,
      volume: project.latest?.metrics.volume,
      faces: project.latest?.metrics.faces,
      version: project.latest?.version,
      lastError: project.lastError,
      mode: project.mode,
    });
  }
  return projects.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

export async function createBrepProject(
  name: string,
  features: BrepFeature[] = defaultFeatures(),
): Promise<BrepProject> {
  if (!brepEnabled()) throw new BrepError(503, "The B-Rep workbench is disabled on this deployment.");
  const timeline = validateFeatureTimeline(features);
  if (!timeline.ok) throw new BrepError(400, timeline.error);
  const source = featuresToSource(timeline.features);
  const validation = validateBrepSource(source);
  if (!validation.ok) throw new BrepError(400, validation.error ?? "The starter timeline is invalid.");
  const id = `brep-${randomUUID().replace(/-/g, "").slice(0, 8)}`;
  const directory = projectDirectory(id);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await initBrepProject(directory, id);
  const now = new Date().toISOString();
  const initialChat: BrepChatMessage[] = [
    {
      id: randomUUID(),
      role: "assistant",
      text:
        "This is a real B-Rep project with an editable feature timeline and constrained sketches. Edit a feature, drag the profile, or ask me to reshape it; the VPS solves with FreeCAD PlaneGCS and rebuilds OpenCascade STEP.",
      at: now,
    },
  ];
  const project: BrepProject = {
    id,
    name: name.trim().slice(0, 120) || "B-Rep project",
    source,
    parameters: parameterRecord(parseBrepParameters(source)),
    features: timeline.features,
    mode: "features",
    createdAt: now,
    updatedAt: now,
    history: [],
    chat: initialChat,
  };
  const result = await runBrepBuild(project, directory, source, project.parameters);
  await saveBrepProject(result.project);
  await persistProjectArtifacts(result.project.id);
  return result.project;
}

const ASSET_EXTENSIONS = new Set([".step", ".stp", ".brep"]);
const ASSET_NAME = /\.(step|stp|brep)$/i;
export const MAX_ASSET_BYTES = 50 * 1024 * 1024;

function assetNameParts(originalName: string): { stem: string; extension: string } {
  const base = path.basename(originalName);
  const extension = path.extname(base).toLowerCase();
  if (!ASSET_EXTENSIONS.has(extension)) {
    throw new BrepError(400, "Only .step, .stp and .brep files can be uploaded.");
  }
  const rawStem = base.slice(0, -extension.length);
  const stem = rawStem
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[._-]+/, "")
    .replace(/[._-]{2,}/g, "-")
    .slice(0, 60);
  return { stem: stem || "part", extension };
}

export async function listBrepAssets(id: string): Promise<BrepAsset[]> {
  const directory = projectDirectory(id);
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
  const assets: BrepAsset[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || !ASSET_NAME.test(entry.name)) continue;
    try {
      const info = await stat(path.join(directory, entry.name));
      assets.push({ name: entry.name, size: info.size, updatedAt: info.mtime.toISOString() });
    } catch {
      // A file can disappear while the project is being cleaned up.
    }
  }
  return assets.sort((left, right) => left.name.localeCompare(right.name));
}

export async function saveBrepAsset(id: string, originalName: string, data: Uint8Array): Promise<BrepAsset> {
  if (!brepEnabled()) throw new BrepError(503, "The B-Rep workbench is disabled on this deployment.");
  if (data.length === 0) throw new BrepError(400, "The CAD file is empty.");
  if (data.length > MAX_ASSET_BYTES) throw new BrepError(400, "The CAD file must be 50 MB or smaller.");
  const directory = projectDirectory(id);
  const { stem, extension } = assetNameParts(originalName);
  for (let attempt = 1; attempt <= 100; attempt += 1) {
    const name = attempt === 1 ? `${stem}${extension}` : `${stem}-${attempt}${extension}`;
    const file = path.join(directory, name);
    try {
      await writeFile(file, data, { mode: 0o600, flag: "wx" });
      const info = await stat(file);
      await persistProjectArtifacts(id);
      return { name, size: info.size, updatedAt: info.mtime.toISOString() };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  throw new BrepError(409, "Too many uploaded files with that name.");
}

export async function importBrepProject(
  name: string,
  data: Uint8Array,
  extension: string,
): Promise<BrepProject> {
  if (!brepEnabled()) throw new BrepError(503, "The B-Rep workbench is disabled on this deployment.");
  const safeExtension = extension.toLowerCase().replace(/^\./, "");
  if (!["step", "stp", "brep"].includes(safeExtension)) {
    throw new BrepError(400, "Only STEP, STP and BREP files can be imported.");
  }
  const id = `brep-${randomUUID().replace(/-/g, "").slice(0, 8)}`;
  const directory = projectDirectory(id);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await initBrepProject(directory, id);
  const file = `baseline.${safeExtension}`;
  await writeFile(path.join(directory, file), data, { mode: 0o600 });
  const base = createFeature("import_base", "Imported STEP base");
  base.values.file = file;
  const features = [base];
  const source = featuresToSource(features);
  const now = new Date().toISOString();
  const project: BrepProject = {
    id,
    name: name.trim().slice(0, 120) || "Imported STEP",
    source,
    parameters: {},
    features,
    mode: "imported",
    createdAt: now,
    updatedAt: now,
    history: [],
    chat: [
      {
        id: randomUUID(),
        role: "assistant",
        text:
          "I imported the STEP as a B-Rep base feature. Add holes, fillets or chamfers to the timeline, then rebuild. The original STEP is preserved.",
        at: now,
      },
    ],
  };
  const result = await runBrepBuild(project, directory, source, {});
  await saveBrepProject(result.project);
  await persistProjectArtifacts(result.project.id);
  return result.project;
}

export async function deleteBrepProject(id: string): Promise<void> {
  if (projectStoreEnabled()) {
    await deleteProjectDocument(id);
    await deleteProjectBundle(id);
  }
  const directory = projectDirectory(id);
  await rm(directory, { recursive: true, force: true });
}

export async function renameBrepProject(id: string, name: string): Promise<BrepProject> {
  const project = await loadBrepProject(id);
  if (!project) throw new BrepError(404, "B-Rep project not found.");
  project.name = name.trim().slice(0, 120) || project.name;
  project.updatedAt = new Date().toISOString();
  await saveBrepProject(project);
  return project;
}

export { assetPath, BrepError, brepEnabled, isBrepId, runBrepBuild, validateBrepSource };
