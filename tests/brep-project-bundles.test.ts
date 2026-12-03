import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  closeProjectBundleStore,
  downloadProjectBundle,
  resetProjectBundleStoreForTests,
  syncProjectBundleToLocal,
  uploadProjectBundleFromLocal,
} from "../lib/brep/project-bundles";

const databaseUrl = process.env.CADGO_QUEUE_TEST_URL;
const suite = databaseUrl ? describe : describe.skip;
const originalRoot = process.env.CADGO_BREP_DIR;
const originalDatabaseUrl = process.env.CADGO_QUEUE_DATABASE_URL;
const originalSchema = process.env.CADGO_QUEUE_SCHEMA;
let root: string;
const projectId = "brep-abcdef01";

suite("PostgreSQL project bundles", () => {
  beforeAll(async () => {
    process.env.CADGO_QUEUE_DATABASE_URL = databaseUrl!;
    process.env.CADGO_QUEUE_SCHEMA = "queue_bundle_test";
    root = await mkdtemp(path.join(os.tmpdir(), "cadgo-bundle-test-"));
    process.env.CADGO_BREP_DIR = root;
  });

  beforeEach(async () => {
    await resetProjectBundleStoreForTests();
    const directory = path.join(root, projectId);
    await rm(directory, { recursive: true, force: true });
    await mkdir(path.join(directory, "v1-test"), { recursive: true });
    await writeFile(path.join(directory, "project.json"), '{"id":"brep-abcdef01","name":"one"}');
    await writeFile(path.join(directory, "model.py"), "box = 1\n");
    await writeFile(path.join(directory, "v1-test", "output.step"), "ISO-10303-21;\n");
    await mkdir(path.join(directory, "agent-runs"), { recursive: true });
    await writeFile(path.join(directory, "agent-runs", "run.json"), '{"status":"running"}');
  });

  afterAll(async () => {
    await resetProjectBundleStoreForTests().catch(() => undefined);
    await closeProjectBundleStore().catch(() => undefined);
    await rm(root, { recursive: true, force: true });
    if (originalRoot === undefined) delete process.env.CADGO_BREP_DIR;
    else process.env.CADGO_BREP_DIR = originalRoot;
    if (originalDatabaseUrl === undefined) delete process.env.CADGO_QUEUE_DATABASE_URL;
    else process.env.CADGO_QUEUE_DATABASE_URL = originalDatabaseUrl;
    if (originalSchema === undefined) delete process.env.CADGO_QUEUE_SCHEMA;
    else process.env.CADGO_QUEUE_SCHEMA = originalSchema;
  });

  it("uploads a project bundle and materializes it on a fresh root", async () => {
    const first = await uploadProjectBundleFromLocal(projectId);
    expect(first).toBe(1);
    const downloaded = await downloadProjectBundle(projectId);
    expect(downloaded?.revision).toBe(1);
    expect(downloaded?.data.length).toBeGreaterThan(0);

    await writeFile(path.join(root, projectId, "model.py"), "box = 2\n");
    const second = await uploadProjectBundleFromLocal(projectId);
    expect(second).toBe(2);

    await rm(path.join(root, projectId), { recursive: true, force: true });
    expect(await syncProjectBundleToLocal(projectId)).toBe(true);
    expect(await readFile(path.join(root, projectId, "model.py"), "utf8")).toBe("box = 2\n");
    expect(await readFile(path.join(root, projectId, "v1-test", "output.step"), "utf8")).toContain(
      "ISO-10303-21",
    );
    expect(existsSync(path.join(root, projectId, "agent-runs"))).toBe(false);
  });

  it("does not overwrite a newer local revision", async () => {
    await uploadProjectBundleFromLocal(projectId);
    expect(await syncProjectBundleToLocal(projectId)).toBe(false);
    await writeFile(path.join(root, projectId, "project.json"), '{"id":"brep-abcdef01","name":"local"}');
    expect(await syncProjectBundleToLocal(projectId)).toBe(false);
    expect(await readFile(path.join(root, projectId, "project.json"), "utf8")).toContain("local");
  });
});
