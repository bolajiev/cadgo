import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  deleteProject,
  forkProject,
  loadProject,
  loadProjectHistory,
  loadProjectMeta,
  loadProjectSnapshots,
  restoreProjectSnapshot,
  saveProject,
  saveProjectMeta,
} from "../lib/projects/storage";
import { createEmptyDocument, defaultMaterial, identityTransform } from "../lib/studio/document/defaults";
import type { CadDocument } from "../lib/studio/document/types";
import type { ProjectAssets } from "../lib/projects/types";

let directory: string | null = null;

afterEach(async () => {
  if (directory) {
    await rm(directory, { recursive: true, force: true });
    directory = null;
  }
});

async function tempRoot() {
  directory = await mkdtemp(path.join(os.tmpdir(), "cadgo-project-fork-"));
  return directory;
}

function assembly(name: string): CadDocument {
  const document = createEmptyDocument(name);
  document.revision = 3;
  document.definitions.push({
    id: "def-arm",
    name: "Arm",
    source: "length = 80; // [20:120]\ncube([length, 10, 6]);",
    params: [],
    material: defaultMaterial(),
    locked: false,
    revision: 1,
  });
  document.instances.push({
    id: "inst-arm",
    definitionId: "def-arm",
    name: "Arm",
    parentId: null,
    transform: identityTransform(),
    visible: true,
    locked: false,
    suppressed: false,
    revision: 1,
  });
  return document;
}

const assets: ProjectAssets = {
  referenceImages: [
    { dataUrl: "data:image/jpeg;base64,Zm9yaw==", name: "reference.jpg", width: 800, height: 600 },
  ],
  printProfile: {
    purpose: "3d-print",
    printer: "Voron 2.4",
    bed: { x: 350, y: 350, z: 330 },
  },
};

describe("Assembly Studio project forking", () => {
  it("copies the document, chat, reference images and revision history", async () => {
    const root = await tempRoot();
    const source = assembly("Original arm");
    await saveProject(source.id, source, root);
    await saveProject(source.id, { ...source, revision: 4, name: "Original arm v2" }, root);
    await saveProjectMeta(
      source.id,
      {
        chat: [
          { id: "chat-1", role: "user", text: "Make the arm longer." },
          { id: "chat-2", role: "assistant", text: "I increased the length to 80 mm." },
        ],
        assets,
      },
      root,
    );
    const sourceHistory = await loadProjectHistory(source.id, root);
    expect(sourceHistory.length).toBeGreaterThanOrEqual(2);
    const sourceSnapshots = await loadProjectSnapshots(source.id, root);
    expect(sourceSnapshots.length).toBeGreaterThanOrEqual(2);

    const result = await forkProject(source.id, "Arm experiment", root);
    expect(result.document.id).toBe(result.projectId);
    expect(result.document.name).toBe("Arm experiment");
    expect(result.document.revision).toBe(1);
    expect(result.document.definitions[0].source).toContain("length = 80");
    expect(result.document.instances).toHaveLength(1);
    expect(result.copiedChat).toBe(2);
    expect(result.copiedAssets).toBe(2);
    expect(result.copiedHistory).toBe(sourceHistory.length + 1);
    expect(result.copiedSnapshots).toBe(sourceSnapshots.length);

    const meta = await loadProjectMeta(result.projectId, root);
    expect(meta.chat).toHaveLength(3);
    expect(meta.chat[0].text).toBe("Make the arm longer.");
    expect(meta.chat.at(-1)?.text).toContain('Forked from "Original arm v2"');
    expect(meta.assets.referenceImages).toEqual(assets.referenceImages);
    expect(meta.assets.printProfile).toEqual(assets.printProfile);
    const history = await loadProjectHistory(result.projectId, root);
    expect(history.length).toBe(sourceHistory.length + 2);
    expect(history.some((entry) => entry.name === "Original arm v2")).toBe(true);
    const forkSnapshots = await loadProjectSnapshots(result.projectId, root);
    expect(forkSnapshots.length).toBeGreaterThanOrEqual(sourceSnapshots.length + 1);

    const sourceAfter = await loadProject(source.id, root);
    expect(sourceAfter?.document.name).toBe("Original arm v2");
    expect(sourceAfter?.document.definitions[0].source).toContain("length = 80");
    expect(await loadProjectMeta(source.id, root)).toMatchObject({ chat: [{ id: "chat-1" }, { id: "chat-2" }] });
  });

  it("keeps the source unchanged when the fork is edited", async () => {
    const root = await tempRoot();
    const source = assembly("Independent source");
    await saveProject(source.id, source, root);
    await saveProjectMeta(
      source.id,
      { chat: [{ id: "source-chat", role: "assistant", text: "Source chat." }], assets },
      root,
    );
    const forked = await forkProject(source.id, "Independent fork", root);

    const edited = { ...forked.document, revision: 2, name: "Independent fork edited" };
    edited.definitions = edited.definitions.map((definition) => ({
      ...definition,
      source: "length = 120; // [20:120]\ncube([length, 10, 6]);",
    }));
    await saveProject(forked.projectId, edited, root);
    await saveProjectMeta(forked.projectId, {
      chat: [{ id: "fork-chat", role: "assistant", text: "Fork edited." }],
    }, root);

    const sourceAfter = await loadProject(source.id, root);
    const forkAfter = await loadProject(forked.projectId, root);
    expect(sourceAfter?.document.definitions[0].source).toContain("length = 80");
    expect(sourceAfter?.document.name).toBe("Independent source");
    expect(forkAfter?.document.definitions[0].source).toContain("length = 120");
    expect(forkAfter?.document.name).toBe("Independent fork edited");
    expect((await loadProjectMeta(source.id, root)).chat[0].text).toBe("Source chat.");
    expect((await loadProjectMeta(forked.projectId, root)).chat[0].text).toBe("Fork edited.");
  });

  it("removes metadata and history when a project is deleted", async () => {
    const root = await tempRoot();
    const source = assembly("Delete me");
    await saveProject(source.id, source, root);
    await saveProjectMeta(source.id, { chat: [{ id: "chat", role: "user", text: "hi" }], assets }, root);
    await deleteProject(source.id, root);
    expect(await loadProjectMeta(source.id, root)).toEqual({
      version: 1,
      chat: [],
      assets: { referenceImages: [], printProfile: null },
    });
    expect(await loadProjectHistory(source.id, root)).toEqual([]);
  });

  it("restores a full document snapshot and preserves the pre-restore state", async () => {
    const root = await tempRoot();
    const document = createEmptyDocument("Snapshot source");
    document.revision = 1;
    await saveProject(document.id, document, root);
    const second = { ...document, revision: 2, name: "Snapshot source v2" };
    second.definitions = [
      {
        id: "def-arm",
        name: "Arm",
        source: "length = 120; // [20:120]\ncube([length, 10, 6]);",
        params: [],
        material: defaultMaterial(),
        locked: false,
        revision: 1,
      },
    ];
    await saveProject(document.id, second, root);
    const third = { ...second, revision: 3, name: "Snapshot source v3" };
    third.definitions = [{ ...second.definitions[0], source: "length = 60; // [20:120]\ncube([length, 10, 6]);" }];
    await saveProject(document.id, third, root);

    const snapshots = await loadProjectSnapshots(document.id, root);
    const oldest = snapshots.at(-1)!;
    const restored = await restoreProjectSnapshot(document.id, oldest.id, root);
    expect(restored.document.revision).toBeGreaterThan(3);
    expect(restored.document.name).toBe("Snapshot source");
    expect(restored.document.definitions).toHaveLength(0);
    const loaded = await loadProject(document.id, root);
    expect(loaded?.document.revision).toBe(restored.document.revision);
    expect(loaded?.document.name).toBe("Snapshot source");
    expect(loaded?.document.definitions).toHaveLength(0);
    const after = await loadProjectSnapshots(document.id, root);
    expect(after.some((snapshot) => snapshot.name === "Snapshot source v3")).toBe(true);
    expect(after.length).toBeGreaterThan(snapshots.length - 1);
  });

  it("restores a fork snapshot without changing the source", async () => {
    const root = await tempRoot();
    const document = createEmptyDocument("Fork snapshot source");
    document.revision = 1;
    await saveProject(document.id, document, root);
    const edited = { ...document, revision: 2, name: "Fork snapshot source edited" };
    await saveProject(document.id, edited, root);
    const snapshots = await loadProjectSnapshots(document.id, root);
    const oldest = snapshots.at(-1)!;
    const forked = await forkProject(document.id, "Fork snapshot copy", root);
    expect(forked.copiedSnapshots).toBeGreaterThanOrEqual(1);
    const forkSnapshots = await loadProjectSnapshots(forked.projectId, root);
    const forkOldest = forkSnapshots.find((snapshot) => snapshot.name === "Fork snapshot source")!;
    expect(forkOldest).toBeTruthy();
    const restoredFork = await restoreProjectSnapshot(forked.projectId, forkOldest.id, root);
    expect(restoredFork.document.id).toBe(forked.projectId);
    expect(restoredFork.document.name).toBe("Fork snapshot source");
    const sourceAfter = await loadProject(document.id, root);
    expect(sourceAfter?.document.name).toBe("Fork snapshot source edited");
    expect(sourceAfter?.document.revision).toBe(2);
    const forkAfter = await loadProject(forked.projectId, root);
    expect(forkAfter?.document.name).toBe("Fork snapshot source");
  });
});
