import { mkdtemp, readFile, rm, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createEmptyDocument, newId } from "../lib/studio/document/defaults";
import {
  deleteProject,
  listProjects,
  loadProject,
  ProjectStoreError,
  saveProject,
} from "../lib/projects/storage";

let directory: string | null = null;

async function tempRoot() {
  directory = await mkdtemp(path.join(os.tmpdir(), "cadgo-projects-"));
  return directory;
}

afterEach(async () => {
  if (directory) {
    await rm(directory, { recursive: true, force: true });
    directory = null;
  }
});

describe("VPS project storage", () => {
  it("saves, lists and reloads a document", async () => {
    const root = await tempRoot();
    const document = createEmptyDocument("Gripper v1");
    const summary = await saveProject(document.id, document, root);
    expect(summary.name).toBe("Gripper v1");
    expect(summary.updatedAt).toBeTruthy();
    expect(summary.bytes).toBeGreaterThan(0);

    const list = await listProjects(root);
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe(document.id);

    const loaded = await loadProject(document.id, root);
    expect(loaded?.document.name).toBe("Gripper v1");
    expect(loaded?.document.id).toBe(document.id);
  });

  it("updates one project instead of duplicating the index entry", async () => {
    const root = await tempRoot();
    const document = createEmptyDocument("Servo bracket");
    await saveProject(document.id, document, root);
    await saveProject(document.id, { ...document, name: "Servo bracket v2" }, root);
    const list = await listProjects(root);
    expect(list).toHaveLength(1);
    expect(list[0].name).toBe("Servo bracket v2");
  });

  it("rebuilds the index when it is missing or corrupt", async () => {
    const root = await tempRoot();
    const document = createEmptyDocument("NEMA 17 plate");
    await saveProject(document.id, document, root);
    await unlink(path.join(root, "index.json"));
    expect(await listProjects(root)).toHaveLength(1);
    await writeFile(path.join(root, "index.json"), "not json", "utf8");
    expect(await listProjects(root)).toHaveLength(1);
  });

  it("deletes a project and its index entry", async () => {
    const root = await tempRoot();
    const document = createEmptyDocument("Old plate");
    await saveProject(document.id, document, root);
    expect(await deleteProject(document.id, root)).toBe(true);
    expect(await loadProject(document.id, root)).toBeNull();
    expect(await listProjects(root)).toHaveLength(0);
  });

  it("rejects path traversal, mismatched ids and invalid documents", async () => {
    const root = await tempRoot();
    const document = createEmptyDocument("Valid");
    await expect(saveProject("../escape", document, root)).rejects.toBeInstanceOf(ProjectStoreError);
    await expect(saveProject(document.id, { ...document, id: newId("doc") }, root)).rejects.toBeInstanceOf(
      ProjectStoreError,
    );
    await expect(
      saveProject(document.id, { ...document, name: "" }, root),
    ).rejects.toBeInstanceOf(ProjectStoreError);
    await expect(saveProject("missing-doc", undefined as never, root)).rejects.toBeInstanceOf(
      ProjectStoreError,
    );
  });

  it("skips corrupt files in listings but reports them on load", async () => {
    const root = await tempRoot();
    const document = createEmptyDocument("Good");
    await saveProject(document.id, document, root);
    await writeFile(path.join(root, "broken-doc.json"), "{", "utf8");
    const list = await listProjects(root);
    expect(list.map((item) => item.id)).toEqual([document.id]);
    await expect(loadProject("broken-doc", root)).rejects.toBeInstanceOf(ProjectStoreError);
  });

  it("writes the stored record without touching other documents", async () => {
    const root = await tempRoot();
    const first = createEmptyDocument("First");
    const second = createEmptyDocument("Second");
    await saveProject(first.id, first, root);
    await saveProject(second.id, second, root);
    const raw = JSON.parse(await readFile(path.join(root, `${first.id}.json`), "utf8")) as {
      document: { name: string };
    };
    expect(raw.document.name).toBe("First");
    expect((await listProjects(root)).map((item) => item.name).sort()).toEqual(["First", "Second"]);
  });
});
