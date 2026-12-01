import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createBrepProject,
  loadBrepProject,
  projectDirectory,
  runBrepBuild,
} from "../lib/brep/storage";
import { AGENTCAD_BIN } from "../lib/brep/engine";

const available = existsSync(AGENTCAD_BIN);
let directory: string | null = null;
const original = process.env.CADGO_BREP_DIR;

afterEach(async () => {
  if (directory) await rm(directory, { recursive: true, force: true });
  directory = null;
  if (original === undefined) delete process.env.CADGO_BREP_DIR;
  else process.env.CADGO_BREP_DIR = original;
});

describe.skipIf(!available)("OpenCascade B-Rep build", () => {
  it("creates a valid STEP part and rebuilds with parameters", async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "cadgo-brep-"));
    process.env.CADGO_BREP_DIR = directory;
    const project = await createBrepProject("Kernel test");
    expect(project.latest?.validation.valid).toBe(true);
    expect(project.latest?.step.endsWith(".step")).toBe(true);
    const step = await readFile(path.join(projectDirectory(project.id), project.latest!.step), "utf8");
    expect(step.startsWith("ISO-10303-21;")).toBe(true);
    expect(await stat(path.join(projectDirectory(project.id), project.latest!.glb))).toBeTruthy();

    const loaded = await loadBrepProject(project.id);
    const result = await runBrepBuild(
      loaded!,
      projectDirectory(project.id),
      loaded!.source,
      { ...loaded!.parameters, width: 90 },
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.build.metrics.dimensions.x).toBe(90);
      expect(result.build.validation.valid).toBe(true);
      expect(result.project.history.length).toBeGreaterThan(1);
    }
  }, 180_000);
});
