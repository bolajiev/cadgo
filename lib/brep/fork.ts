import { randomUUID } from "node:crypto";
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  appendAgentEvent,
  listAgentRuns,
  loadAgentCheckpoint,
  newAgentRunId,
  readAgentEvents,
  saveAgentCheckpoint,
  saveAgentRun,
} from "./agent-runs";
import {
  BrepError,
  loadBrepProject,
  persistProjectArtifacts,
  projectDirectory,
  saveBrepProject,
} from "./storage";
import type { BrepChatMessage, BrepProject } from "./types";

export type BrepForkResult = {
  project: BrepProject;
  copiedRuns: number;
  skippedRunningRuns: number;
};

const SKIPPED_ROOT_ENTRIES = new Set(["project.json", "agent-runs"]);
const MAX_COPY_NAME = 120;

function forkName(source: BrepProject, requested: string | undefined): string {
  const trimmed = requested?.trim();
  if (trimmed) return trimmed.slice(0, MAX_COPY_NAME);
  return `${source.name} copy`.slice(0, MAX_COPY_NAME);
}

function forkId(): string {
  return `brep-${randomUUID().replace(/-/g, "").slice(0, 8)}`;
}

export async function forkBrepProject(
  id: string,
  requestedName?: string,
): Promise<BrepForkResult> {
  const source = await loadBrepProject(id);
  if (!source) throw new BrepError(404, "B-Rep project not found.");
  const sourceDirectory = projectDirectory(id);
  let newId = forkId();
  let destination = projectDirectory(newId);
  for (let attempt = 0; ; attempt += 1) {
    try {
      await mkdir(destination, { recursive: false, mode: 0o700 });
      break;
    } catch (error) {
      if ((error as { code?: string }).code !== "EEXIST" || attempt >= 4) {
        throw new BrepError(500, "Could not allocate a fork project directory.");
      }
      newId = forkId();
      destination = projectDirectory(newId);
    }
  }
  const now = new Date().toISOString();

  try {
    const entries = await readdir(sourceDirectory, { withFileTypes: true });
    for (const entry of entries) {
      if (SKIPPED_ROOT_ENTRIES.has(entry.name)) continue;
      await cp(path.join(sourceDirectory, entry.name), path.join(destination, entry.name), {
        recursive: true,
        force: false,
        errorOnExist: false,
      });
    }

    await mkdir(path.join(destination, "agent-runs"), { recursive: true, mode: 0o700 });
    const runs = await listAgentRuns(id, 1000);
    let copiedRuns = 0;
    let skippedRunningRuns = 0;
    for (const run of runs) {
      if (run.status === "running") {
        skippedRunningRuns += 1;
        continue;
      }
      const sourceRunId = run.id;
      const copy = { ...run, id: newAgentRunId(), projectId: newId };
      delete copy.worker;
      copy.eventCount = 0;
      await saveAgentRun(copy);
      const events = await readAgentEvents(id, sourceRunId, 0);
      for (const event of events) {
        const { seq: _seq, at: _at, ...stream } = event;
        await appendAgentEvent(copy, stream);
      }
      const checkpoint = await loadAgentCheckpoint(id, sourceRunId);
      if (checkpoint) await saveAgentCheckpoint(newId, copy.id, checkpoint);
      copiedRuns += 1;
    }

    const project = JSON.parse(JSON.stringify(source)) as BrepProject;
    project.id = newId;
    project.name = forkName(source, requestedName);
    project.createdAt = now;
    project.updatedAt = now;
    const provenance: BrepChatMessage = {
      id: randomUUID(),
      role: "assistant",
      text: `Forked from "${source.name}" (${source.id}). Features, STEP assets, build history, drawings, chat and completed agent runs were copied; the original project is unchanged.`,
      at: now,
    };
    project.chat = [...(project.chat ?? []), provenance];
    await saveBrepProject(project);
    await persistProjectArtifacts(newId);

    try {
      const configFile = path.join(destination, "agentcad.json");
      const config = JSON.parse(await readFile(configFile, "utf8")) as Record<string, unknown>;
      config.name = newId;
      config.created = now;
      await writeFile(configFile, JSON.stringify(config, null, 2), { encoding: "utf8", mode: 0o600 });
    } catch {
      // A copied project without an agentcad config can be initialized on its next build.
    }

    return { project, copiedRuns, skippedRunningRuns };
  } catch (error) {
    await rm(destination, { recursive: true, force: true }).catch(() => undefined);
    if (error instanceof BrepError) throw error;
    throw new BrepError(
      500,
      `Could not fork the B-Rep project: ${error instanceof Error ? error.message : "unknown error"}`,
    );
  }
}
