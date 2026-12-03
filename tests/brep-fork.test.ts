import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { listAgentRuns, loadAgentCheckpoint, loadAgentRun, readAgentEvents } from "../lib/brep/agent-runs";
import { defaultDrawing } from "../lib/brep/drawing";
import { createFeature } from "../lib/brep/features";
import { forkBrepProject } from "../lib/brep/fork";
import { loadBrepProject, projectDirectory, saveBrepProject } from "../lib/brep/storage";
import type { BrepAgentBudget, BrepAgentRunRecord, BrepBuild, BrepProject } from "../lib/brep/types";

let directory: string | null = null;
const original = process.env.CADGO_BREP_DIR;
const sourceId = "brep-aaaaaaaa";
const finishedRunId = "run-aaaaaaaaaaaa";
const runningRunId = "run-bbbbbbbbbbbb";

afterEach(async () => {
  if (directory) await rm(directory, { recursive: true, force: true });
  directory = null;
  if (original === undefined) delete process.env.CADGO_BREP_DIR;
  else process.env.CADGO_BREP_DIR = original;
});

const budget: BrepAgentBudget = { maxSeconds: 60, maxTurns: 4, maxCostUsd: 0.1 };

function buildFixture(): BrepBuild {
  const now = new Date().toISOString();
  return {
    version: 1,
    label: "ui-fork",
    builtAt: now,
    durationMs: 50,
    step: "v1_ui-fork/part.step",
    glb: "v1_ui-fork/part.glb",
    stl: "v1_ui-fork/part.stl",
    metrics: {
      dimensions: { x: 80, y: 50, z: 12 },
      volume: 48000,
      surfaceArea: 8000,
      faces: 6,
      edges: 12,
      triangles: 12,
      valid: true,
    },
    validation: { valid: true, profile: "deliverable", message: "ok", failures: [] },
  };
}

async function fixture(): Promise<BrepProject> {
  directory = await mkdtemp(path.join(os.tmpdir(), "cadgo-fork-"));
  process.env.CADGO_BREP_DIR = directory;
  const projectDir = path.join(directory, sourceId);
  await mkdir(path.join(projectDir, "v1_ui-fork"), { recursive: true });
  await mkdir(path.join(projectDir, "agent-runs"), { recursive: true });
  await writeFile(path.join(projectDir, "v1_ui-fork", "part.step"), "ISO-10303-21;\nFORK-ASSET\n");
  await writeFile(path.join(projectDir, "v1_ui-fork", "part.glb"), "glTF");
  await writeFile(path.join(projectDir, "v1_ui-fork", "part.stl"), "solid fork");
  await writeFile(path.join(projectDir, "uploaded.step"), "ISO-10303-21;\nUPLOADED\n");
  await writeFile(path.join(projectDir, "model.py"), "show_object(Box(80, 50, 12))\n");

  const feature = createFeature("box", "Base box");
  feature.values = { ...feature.values, width: 80, depth: 50, height: 12 };
  const drawing = defaultDrawing("Fork drawing");
  const second = defaultDrawing("A3 detail", "A3-landscape").sheets[0];
  second.id = "sheet-fork-2";
  second.number = "DWG-002";
  drawing.sheets.push(second);
  drawing.activeSheetId = second.id;
  const now = new Date().toISOString();
  const build = buildFixture();
  const project: BrepProject = {
    id: sourceId,
    name: "Original bracket",
    source: "show_object(Box(80, 50, 12))",
    parameters: {},
    features: [feature],
    mode: "features",
    createdAt: now,
    updatedAt: now,
    latest: build,
    history: [build],
    chat: [{ id: "chat-1", role: "assistant", text: "Original chat.", at: now }],
    drawing,
  };
  await writeFile(path.join(projectDir, "project.json"), JSON.stringify(project, null, 2));

  const finished: BrepAgentRunRecord = {
    id: finishedRunId,
    projectId: sourceId,
    status: "done",
    message: "Finish this run",
    budget,
    createdAt: now,
    updatedAt: now,
    finishedAt: now,
    summary: "Forked history.",
    usage: {
      elapsedMs: 100,
      turns: 1,
      toolCalls: 0,
      promptTokens: 10,
      completionTokens: 2,
      costUsd: 0.001,
      budget,
      status: "done",
    },
    eventCount: 2,
    attempt: 1,
  };
  await writeFile(
    path.join(projectDir, "agent-runs", `${finishedRunId}.json`),
    JSON.stringify(finished, null, 2),
  );
  await writeFile(
    path.join(projectDir, "agent-runs", `${finishedRunId}.events.jsonl`),
    [
      JSON.stringify({ seq: 1, at: now, type: "note", summary: "Worker started." }),
      JSON.stringify({ seq: 2, at: now, type: "run_finished", status: "done", summary: "Forked history.", usage: finished.usage }),
      "",
    ].join("\n"),
  );
  await writeFile(
    path.join(projectDir, "agent-runs", `${finishedRunId}.checkpoint.json`),
    JSON.stringify({
      messages: [{ role: "user", content: "Finish this run" }],
      turns: 1,
      toolCalls: 0,
      promptTokens: 10,
      completionTokens: 2,
      costUsd: 0.001,
      trace: [],
      startedAt: Date.now() - 1000,
    }),
  );

  const running: BrepAgentRunRecord = {
    ...finished,
    id: runningRunId,
    status: "running",
    finishedAt: undefined,
    summary: undefined,
    usage: undefined,
    eventCount: 0,
  };
  await writeFile(
    path.join(projectDir, "agent-runs", `${runningRunId}.json`),
    JSON.stringify(running, null, 2),
  );
  await writeFile(
    path.join(projectDir, "agent-runs", `${runningRunId}.worker.json`),
    JSON.stringify({ pid: process.pid, workerId: "w-live", startedAt: now, heartbeatAt: now, attempt: 1 }),
  );
  await writeFile(path.join(projectDir, "agent-runs", `${runningRunId}.cancel`), now);
  return project;
}

describe("B-Rep project forking", () => {
  it("copies features, assets, drawings, chat, history and completed agent runs", async () => {
    const source = await fixture();
    const result = await forkBrepProject(sourceId);
    const forked = result.project;

    expect(forked.id).not.toBe(source.id);
    expect(forked.name).toBe("Original bracket copy");
    expect(result.copiedRuns).toBe(1);
    expect(result.skippedRunningRuns).toBe(1);
    expect(forked.features?.[0].values.width).toBe(80);
    expect(forked.latest?.step).toBe("v1_ui-fork/part.step");
    expect(forked.latest?.metrics.dimensions.x).toBe(80);
    expect(forked.history).toHaveLength(1);
    expect(forked.chat.at(-1)?.text).toContain("Forked from \"Original bracket\"");
    expect(forked.drawing?.sheets).toHaveLength(2);
    expect(forked.drawing?.activeSheetId).toBe("sheet-fork-2");

    const forkDir = projectDirectory(forked.id);
    expect(await readFile(path.join(forkDir, "v1_ui-fork", "part.step"), "utf8")).toContain("FORK-ASSET");
    expect(await readFile(path.join(forkDir, "uploaded.step"), "utf8")).toContain("UPLOADED");
    expect(JSON.parse(await readFile(path.join(forkDir, "project.json"), "utf8")).id).toBe(forked.id);

    const forkRuns = await listAgentRuns(forked.id, 20);
    const copiedRun = forkRuns.find((run) => run.status === "done");
    expect(copiedRun?.projectId).toBe(forked.id);
    expect(copiedRun?.id).not.toBe(finishedRunId);
    expect(copiedRun?.worker).toBeUndefined();
    expect(await readAgentEvents(forked.id, copiedRun!.id, 0)).toHaveLength(2);
    expect((await loadAgentCheckpoint(forked.id, copiedRun!.id))?.turns).toBe(1);
    expect(await loadAgentRun(forked.id, runningRunId)).toBeNull();
    await expect(stat(path.join(forkDir, "agent-runs", `${runningRunId}.worker.json`))).rejects.toThrow();
    await expect(stat(path.join(forkDir, "agent-runs", `${runningRunId}.cancel`))).rejects.toThrow();

    const stillSource = await loadBrepProject(sourceId);
    expect(stillSource?.name).toBe("Original bracket");
    expect(stillSource?.chat).toHaveLength(1);
    expect(stillSource?.drawing?.sheets).toHaveLength(2);
  });

  it("keeps the source unchanged when the fork is edited", async () => {
    const source = await fixture();
    const forked = (await forkBrepProject(sourceId, "Independent copy")).project;
    expect(forked.name).toBe("Independent copy");

    const project = JSON.parse(JSON.stringify(forked)) as BrepProject;
    project.features![0].values.width = 101;
    project.drawing!.sheets[0].title = "Fork drawing edited";
    await saveBrepProject(project);

    const sourceAfter = await loadBrepProject(sourceId);
    const forkAfter = await loadBrepProject(forked.id);
    expect(sourceAfter?.features?.[0].values.width).toBe(80);
    expect(sourceAfter?.drawing?.sheets[0].title).toBe("Fork drawing");
    expect(forkAfter?.features?.[0].values.width).toBe(101);
    expect(forkAfter?.drawing?.sheets[0].title).toBe("Fork drawing edited");
  });
});
