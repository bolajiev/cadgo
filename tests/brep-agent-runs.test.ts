import { mkdtemp, mkdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  appendAgentEvent,
  clearAgentCheckpoint,
  createAgentRun,
  listAgentRuns,
  loadAgentCheckpoint,
  loadAgentRun,
  readAgentEvents,
  saveAgentCheckpoint,
} from "../lib/brep/agent-runs";
import type { BrepProject } from "../lib/brep/types";

let directory: string | null = null;
const original = process.env.CADGO_BREP_DIR;
const projectId = "brep-cccccccc";

afterEach(async () => {
  if (directory) await rm(directory, { recursive: true, force: true });
  directory = null;
  if (original === undefined) delete process.env.CADGO_BREP_DIR;
  else process.env.CADGO_BREP_DIR = original;
});

async function fixture(): Promise<BrepProject> {
  directory = await mkdtemp(path.join(os.tmpdir(), "cadgo-agent-runs-"));
  process.env.CADGO_BREP_DIR = directory;
  await mkdir(path.join(directory, projectId), { recursive: true });
  return {
    id: projectId,
    name: "Run store fixture",
    source: "show_object(Box(10, 10, 10))",
    parameters: {},
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    history: [],
    chat: [],
  };
}

describe("durable agent run records", () => {
  it("stores append-only events with resumable cursors", async () => {
    const project = await fixture();
    const run = await createAgentRun(project, "inspect the model", {
      maxSeconds: 60,
      maxTurns: 4,
      maxCostUsd: 0.1,
    });
    const first = await appendAgentEvent(run, { type: "run_started", message: "inspect the model", budget: run.budget });
    const second = await appendAgentEvent(run, { type: "model", turn: 1, tools: ["inspect_assembly"] });
    const third = await appendAgentEvent(run, { type: "tool_result", tool: "inspect_assembly", ok: true, summary: "3 solids", durationMs: 120 });
    expect([first.seq, second.seq, third.seq]).toEqual([1, 2, 3]);
    expect((await readAgentEvents(projectId, run.id, 0)).map((event) => event.seq)).toEqual([1, 2, 3]);
    expect((await readAgentEvents(projectId, run.id, 2)).map((event) => event.seq)).toEqual([3]);
    const loaded = await loadAgentRun(projectId, run.id);
    expect(loaded?.eventCount).toBe(3);
    expect(loaded?.status).toBe("running");
    expect((await listAgentRuns(projectId)).map((record) => record.id)).toEqual([run.id]);
  });

  it("persists a resumable checkpoint independently of the run record", async () => {
    const project = await fixture();
    const run = await createAgentRun(project, "resume me", { maxSeconds: 60, maxTurns: 4, maxCostUsd: 0.1 });
    await saveAgentCheckpoint(projectId, run.id, {
      messages: [
        { role: "system", content: "system" },
        { role: "user", content: "resume me" },
        { role: "assistant", content: "working", tool_calls: [] },
      ],
      turns: 2,
      toolCalls: 1,
      promptTokens: 100,
      completionTokens: 20,
      costUsd: 0.001,
      trace: [{ at: new Date().toISOString(), type: "model", summary: "turn" }],
      startedAt: Date.now() - 1000,
    });
    const checkpoint = await loadAgentCheckpoint(projectId, run.id);
    expect(checkpoint?.turns).toBe(2);
    expect(checkpoint?.messages).toHaveLength(3);
    expect(checkpoint?.promptTokens).toBe(100);
    await clearAgentCheckpoint(projectId, run.id);
    expect(await loadAgentCheckpoint(projectId, run.id)).toBeNull();
  });

  it("rejects unsafe run ids when reading events", async () => {
    const project = await fixture();
    const run = await createAgentRun(project, "hello", { maxSeconds: 10, maxTurns: 2, maxCostUsd: 0.01 });
    await expect(readAgentEvents(projectId, "../../project", 0)).rejects.toThrow(/Invalid agent run id/);
    expect((await readAgentEvents(projectId, run.id, 0)).length).toBe(0);
  });
});
