import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  claimAgentJob,
  completeAgentJob,
  enqueueAgentJob,
  heartbeatQueueHost,
  queueHostFresh,
  queueStats,
  recoverQueueJobs,
  removeQueueHost,
} from "../lib/brep/agent-queue";
import { createAgentRun, loadAgentRun } from "../lib/brep/agent-runs";
import { saveBrepProject } from "../lib/brep/storage";
import type { BrepAgentBudget, BrepProject } from "../lib/brep/types";

let directory: string | null = null;
const originalRoot = process.env.CADGO_BREP_DIR;
const originalAutostart = process.env.CADGO_AGENT_QUEUE_AUTOSTART;
const originalReclaim = process.env.CADGO_AGENT_QUEUE_RECLAIM_MS;
const originalHost = process.env.CADGO_AGENT_QUEUE_HOST;
const originalDatabaseUrl = process.env.CADGO_QUEUE_DATABASE_URL;
const originalSchema = process.env.CADGO_QUEUE_SCHEMA;

const budget: BrepAgentBudget = { maxSeconds: 30, maxTurns: 2, maxCostUsd: 0.05 };

afterEach(async () => {
  await removeQueueHost().catch(() => undefined);
  if (directory) await rm(directory, { recursive: true, force: true });
  directory = null;
  if (originalRoot === undefined) delete process.env.CADGO_BREP_DIR;
  else process.env.CADGO_BREP_DIR = originalRoot;
  if (originalAutostart === undefined) delete process.env.CADGO_AGENT_QUEUE_AUTOSTART;
  else process.env.CADGO_AGENT_QUEUE_AUTOSTART = originalAutostart;
  if (originalReclaim === undefined) delete process.env.CADGO_AGENT_QUEUE_RECLAIM_MS;
  else process.env.CADGO_AGENT_QUEUE_RECLAIM_MS = originalReclaim;
  if (originalHost === undefined) delete process.env.CADGO_AGENT_QUEUE_HOST;
  else process.env.CADGO_AGENT_QUEUE_HOST = originalHost;
  if (originalDatabaseUrl === undefined) delete process.env.CADGO_QUEUE_DATABASE_URL;
  else process.env.CADGO_QUEUE_DATABASE_URL = originalDatabaseUrl;
  if (originalSchema === undefined) delete process.env.CADGO_QUEUE_SCHEMA;
  else process.env.CADGO_QUEUE_SCHEMA = originalSchema;
});

async function fixture(): Promise<BrepProject> {
  directory = await mkdtemp(path.join(os.tmpdir(), "cadgo-agent-queue-"));
  process.env.CADGO_BREP_DIR = directory;
  process.env.CADGO_AGENT_QUEUE_AUTOSTART = "off";
  process.env.CADGO_AGENT_QUEUE_RECLAIM_MS = "0";
  delete process.env.CADGO_QUEUE_DATABASE_URL;
  delete process.env.CADGO_QUEUE_SCHEMA;
  const id = "brep-abcdef01";
  await mkdir(path.join(directory, id), { recursive: true });
  const now = new Date().toISOString();
  const project: BrepProject = {
    id,
    name: "Queue fixture",
    source: "box = Box(10, 10, 10)\nshow_object(box)",
    parameters: {},
    mode: "script",
    createdAt: now,
    updatedAt: now,
    history: [],
    chat: [],
  };
  await saveBrepProject(project);
  return project;
}

describe("shared agent queue", () => {
  it("atomically claims a job for one host only", async () => {
    const project = await fixture();
    const run = await createAgentRun(project, "queue me", budget);
    expect(await enqueueAgentJob(project.id, run.id)).toBe(true);
    expect(await enqueueAgentJob(project.id, run.id)).toBe(false);

    const first = await claimAgentJob("host-a");
    expect(first?.runId).toBe(run.id);
    expect(await claimAgentJob("host-b")).toBeNull();
    const stats = await queueStats();
    expect(stats.pending).toBe(0);
    expect(stats.processing).toBe(1);
    await completeAgentJob(project.id, run.id);
    expect((await queueStats()).processing).toBe(0);
  });

  it("reclaims a stale processing job for another host", async () => {
    const project = await fixture();
    const run = await createAgentRun(project, "take over", budget);
    await enqueueAgentJob(project.id, run.id);
    expect((await claimAgentJob("host-a"))?.runId).toBe(run.id);
    expect(await claimAgentJob("host-b")).toBeNull();

    const recovered = await recoverQueueJobs();
    expect(recovered).toBe(1);
    const second = await claimAgentJob("host-b");
    expect(second?.runId).toBe(run.id);
    expect((await loadAgentRun(project.id, run.id))?.status).toBe("running");
    await completeAgentJob(project.id, run.id);
  });

  it("publishes host heartbeats for cross-host discovery", async () => {
    await fixture();
    process.env.CADGO_AGENT_QUEUE_HOST = "remote-test-host";
    await heartbeatQueueHost();
    expect(await queueHostFresh("remote-test-host")).toBe(true);
    const stats = await queueStats();
    expect(stats.hosts.some((host) => host.host === "remote-test-host")).toBe(true);
    await removeQueueHost();
    expect(await queueHostFresh("remote-test-host")).toBe(false);
  });
});
