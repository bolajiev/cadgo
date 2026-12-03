import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  assetPath,
  deleteBrepProject,
  listBrepProjects,
  loadBrepProject,
  persistProjectArtifacts,
  projectDirectory,
  runBrepBuild,
  saveBrepProject,
} from "../lib/brep/storage";
import { forkBrepProject } from "../lib/brep/fork";
import {
  closeProjectStore,
  resetProjectStoreForTests,
} from "../lib/brep/project-store-db";
import {
  closeProjectBundleStore,
  resetProjectBundleStoreForTests,
} from "../lib/brep/project-bundles";
import type { BrepProject } from "../lib/brep/types";

const databaseUrl = process.env.CADGO_QUEUE_TEST_URL;
const suite = databaseUrl ? describe : describe.skip;
const originalRoot = process.env.CADGO_BREP_DIR;
const originalDatabaseUrl = process.env.CADGO_QUEUE_DATABASE_URL;
const originalSchema = process.env.CADGO_QUEUE_SCHEMA;
const projectId = "brep-abcdef01";
let hostA: string;
let hostB: string;

function project(name: string): BrepProject {
  const now = new Date().toISOString();
  return {
    id: projectId,
    name,
    source: "box = Box(10, 10, 10)\nshow_object(box)",
    parameters: {},
    mode: "script",
    createdAt: now,
    updatedAt: now,
    history: [],
    chat: [],
  };
}

suite("PostgreSQL project library", () => {
  beforeAll(async () => {
    process.env.CADGO_QUEUE_DATABASE_URL = databaseUrl!;
    process.env.CADGO_QUEUE_SCHEMA = "queue_project_test";
    hostA = await mkdtemp(path.join(os.tmpdir(), "cadgo-project-host-a-"));
    hostB = await mkdtemp(path.join(os.tmpdir(), "cadgo-project-host-b-"));
  });

  beforeEach(async () => {
    await resetProjectStoreForTests();
    await resetProjectBundleStoreForTests();
    await rm(path.join(hostA, projectId), { recursive: true, force: true });
    await rm(path.join(hostB, projectId), { recursive: true, force: true });
    for (const entry of await readdir(hostA).catch(() => [] as string[])) {
      if (entry.startsWith("brep-")) await rm(path.join(hostA, entry), { recursive: true, force: true });
    }
    for (const entry of await readdir(hostB).catch(() => [] as string[])) {
      if (entry.startsWith("brep-")) await rm(path.join(hostB, entry), { recursive: true, force: true });
    }
  });

  afterAll(async () => {
    await resetProjectStoreForTests().catch(() => undefined);
    await resetProjectBundleStoreForTests().catch(() => undefined);
    await closeProjectStore().catch(() => undefined);
    await closeProjectBundleStore().catch(() => undefined);
    await rm(hostA, { recursive: true, force: true });
    await rm(hostB, { recursive: true, force: true });
    if (originalRoot === undefined) delete process.env.CADGO_BREP_DIR;
    else process.env.CADGO_BREP_DIR = originalRoot;
    if (originalDatabaseUrl === undefined) delete process.env.CADGO_QUEUE_DATABASE_URL;
    else process.env.CADGO_QUEUE_DATABASE_URL = originalDatabaseUrl;
    if (originalSchema === undefined) delete process.env.CADGO_QUEUE_SCHEMA;
    else process.env.CADGO_QUEUE_SCHEMA = originalSchema;
  });

  it("browses, edits and forks a project from a second host with no shared files", async () => {
    process.env.CADGO_BREP_DIR = hostA;
    await mkdir(path.join(hostA, projectId, "v1-test"), { recursive: true });
    await writeFile(
      path.join(hostA, projectId, "project.json"),
      JSON.stringify(project("Host A project"), null, 2),
    );
    await writeFile(path.join(hostA, projectId, "model.py"), "box = 1\n");
    await writeFile(path.join(hostA, projectId, "v1-test", "output.step"), "ISO-10303-21;\n");
    await saveBrepProject(project("Host A project"));
    await persistProjectArtifacts(projectId);

    process.env.CADGO_BREP_DIR = hostB;
    const summaries = await listBrepProjects();
    expect(summaries.map((summary) => summary.id)).toContain(projectId);

    const loaded = await loadBrepProject(projectId);
    expect(loaded?.name).toBe("Host A project");
    expect(existsSync(path.join(hostB, projectId, "v1-test", "output.step"))).toBe(true);
    expect(await readFile(path.join(hostB, projectId, "model.py"), "utf8")).toBe("box = 1\n");

    loaded!.name = "Edited on host B";
    await saveBrepProject(loaded!);
    process.env.CADGO_BREP_DIR = hostA;
    expect((await loadBrepProject(projectId))?.name).toBe("Edited on host B");

    process.env.CADGO_BREP_DIR = hostB;
    const fork = await forkBrepProject(projectId, "Fork from host B");
    expect(fork.project.name).toBe("Fork from host B");
    expect(fork.project.id).not.toBe(projectId);
    expect((await listBrepProjects()).map((summary) => summary.id)).toContain(fork.project.id);
    const forkLoaded = await loadBrepProject(fork.project.id);
    expect(forkLoaded?.name).toBe("Fork from host B");
    expect(existsSync(path.join(hostB, fork.project.id, "v1-test", "output.step"))).toBe(true);

    await deleteBrepProject(fork.project.id);
    expect((await listBrepProjects()).map((summary) => summary.id)).not.toContain(fork.project.id);
  }, 60_000);

  it("rebuilds on the second host and syncs the new artifacts back", async () => {
    process.env.CADGO_BREP_DIR = hostA;
    await mkdir(path.join(hostA, projectId), { recursive: true });
    await writeFile(
      path.join(hostA, projectId, "project.json"),
      JSON.stringify(project("Rebuild source"), null, 2),
    );
    await writeFile(path.join(hostA, projectId, "model.py"), "box = 1\n");
    await saveBrepProject(project("Rebuild source"));
    await persistProjectArtifacts(projectId);

    process.env.CADGO_BREP_DIR = hostB;
    const loaded = await loadBrepProject(projectId);
    expect(loaded).not.toBeNull();
    const result = await runBrepBuild(
      loaded!,
      projectDirectory(projectId),
      loaded!.source,
      loaded!.parameters,
    );
    expect(result.ok).toBe(true);
    await saveBrepProject(result.project);
    await persistProjectArtifacts(projectId);

    process.env.CADGO_BREP_DIR = hostA;
    const synced = await loadBrepProject(projectId);
    expect(synced?.latest?.version).toBeGreaterThan(0);
    const step = assetPath(projectDirectory(projectId), synced!, "step");
    expect(step).toBeTruthy();
    expect(existsSync(step!)).toBe(true);
  }, 180_000);
});
