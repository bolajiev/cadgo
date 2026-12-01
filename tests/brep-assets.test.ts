import { mkdtemp, mkdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { listBrepAssets, saveBrepAsset } from "../lib/brep/storage";

let directory: string | null = null;
const original = process.env.CADGO_BREP_DIR;
const projectId = "brep-aaaaaaaa";

afterEach(async () => {
  if (directory) await rm(directory, { recursive: true, force: true });
  directory = null;
  if (original === undefined) delete process.env.CADGO_BREP_DIR;
  else process.env.CADGO_BREP_DIR = original;
});

describe("B-Rep project assets", () => {
  it("stores uploaded STEP files under safe unique names", async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "cadgo-brep-assets-"));
    process.env.CADGO_BREP_DIR = directory;
    await mkdir(path.join(directory, projectId), { recursive: true });

    const first = await saveBrepAsset(projectId, "Bracket v2.step", new Uint8Array([1, 2, 3]));
    const second = await saveBrepAsset(projectId, "Bracket v2.step", new Uint8Array([4, 5]));
    expect(first.name).toBe("Bracket-v2.step");
    expect(second.name).toBe("Bracket-v2-2.step");
    expect((await listBrepAssets(projectId)).map((asset) => asset.name)).toEqual([
      "Bracket-v2-2.step",
      "Bracket-v2.step",
    ]);
  });

  it("strips directories and rejects non-CAD extensions", async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "cadgo-brep-assets-"));
    process.env.CADGO_BREP_DIR = directory;
    await mkdir(path.join(directory, projectId), { recursive: true });

    const asset = await saveBrepAsset(projectId, "../../evil.step", new Uint8Array([1]));
    expect(asset.name).toBe("evil.step");
    await expect(saveBrepAsset(projectId, "notes.txt", new Uint8Array([1]))).rejects.toThrow(
      "Only .step, .stp and .brep files can be uploaded.",
    );
    await expect(saveBrepAsset(projectId, "empty.step", new Uint8Array())).rejects.toThrow(
      "The CAD file is empty.",
    );
  });
});
