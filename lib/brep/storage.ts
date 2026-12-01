import { randomUUID } from "node:crypto";
import { mkdir, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { parseBrepParameters, parameterRecord, validateBrepSource } from "./validate";
import {
  assetPath,
  BrepError,
  brepEnabled,
  brepRoot,
  DEFAULT_BREP_SOURCE,
  initBrepProject,
  isBrepId,
  readProjectFile,
  runBrepBuild,
  writeProjectFile,
} from "./engine";
import type { BrepChatMessage, BrepProject, BrepSummary } from "./types";

export function projectDirectory(id: string): string {
  if (!isBrepId(id)) throw new BrepError(400, "Invalid B-Rep project id.");
  return path.join(brepRoot(), id);
}

export function projectFile(id: string): string {
  return path.join(projectDirectory(id), "project.json");
}

export async function loadBrepProject(id: string): Promise<BrepProject | null> {
  return readProjectFile(projectFile(id));
}

export async function saveBrepProject(project: BrepProject): Promise<void> {
  await writeProjectFile(projectFile(project.id), project);
}

export async function listBrepProjects(): Promise<BrepSummary[]> {
  if (!brepEnabled()) return [];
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
    });
  }
  return projects.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

export async function createBrepProject(name: string, source = DEFAULT_BREP_SOURCE): Promise<BrepProject> {
  if (!brepEnabled()) throw new BrepError(503, "The B-Rep workbench is disabled on this deployment.");
  const validation = validateBrepSource(source);
  if (!validation.ok) throw new BrepError(400, validation.error ?? "The starter script is invalid.");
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
        "This is a real B-Rep project: OpenCascade geometry, STEP export and named build123d parameters. Ask for a change and I will return an edited script; the VPS rebuilds the solid.",
      at: now,
    },
  ];
  const project: BrepProject = {
    id,
    name: name.trim().slice(0, 120) || "B-Rep project",
    source,
    parameters: parameterRecord(parseBrepParameters(source)),
    createdAt: now,
    updatedAt: now,
    history: [],
    chat: initialChat,
  };
  const result = await runBrepBuild(project, directory, source, project.parameters);
  return result.project;
}

export async function deleteBrepProject(id: string): Promise<void> {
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
