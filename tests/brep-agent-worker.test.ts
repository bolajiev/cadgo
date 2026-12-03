import { randomUUID } from "node:crypto";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server, type ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  cancelAgentRun,
  getAgentRun,
  startAgentRun,
} from "../lib/brep/agent-runner";
import {
  closeAgentRunStore,
  loadAgentRun,
  readAgentEvents,
  readAgentWorkerLock,
} from "../lib/brep/agent-runs";
import { resetAgentRunStoreForTests } from "../lib/brep/agent-runs-db";
import {
  closeProjectBundleStore,
  resetProjectBundleStoreForTests,
} from "../lib/brep/project-bundles";
import { queueStats } from "../lib/brep/agent-queue";
import { closeAgentQueueForTests, resetAgentQueueForTests } from "../lib/brep/agent-queue-db";
import { loadBrepProject, saveBrepProject } from "../lib/brep/storage";
import type { BrepAgentBudget, BrepProject } from "../lib/brep/types";

type ModelMode = "tokens" | "slow" | "tool";

const budget: BrepAgentBudget = { maxSeconds: 60, maxTurns: 6, maxCostUsd: 0.2 };
let root: string;
let previousRoot: string | undefined;
let previousBase: string | undefined;
let previousKey: string | undefined;
let previousLease: string | undefined;
let server: Server;
let baseUrl: string;
let mode: ModelMode = "tokens";
let hold = false;
let requests = 0;
let project: BrepProject;
let queueWorkers: ChildProcess[] = [];
const previousAutostart = process.env.CADGO_AGENT_QUEUE_AUTOSTART;
const queueTestUrl = process.env.CADGO_QUEUE_TEST_URL;
const previousDatabaseUrl = process.env.CADGO_QUEUE_DATABASE_URL;
const previousSchema = process.env.CADGO_QUEUE_SCHEMA;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function chunk(response: ServerResponse, content: string): void {
  response.write(
    `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`,
  );
}

function finish(response: ServerResponse): void {
  response.write(
    `data: ${JSON.stringify({
      choices: [{ delta: {}, finish_reason: "stop" }],
      usage: { prompt_tokens: 12, completion_tokens: 5, cost: 0.0002 },
    })}\n\n`,
  );
  response.write("data: [DONE]\n\n");
  response.end();
}

async function serve(response: ServerResponse): Promise<void> {
  response.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });
  if (mode === "tool" && requests === 1) {
    response.write(
      `data: ${JSON.stringify({
        choices: [{ delta: { tool_calls: [{ index: 0, id: "call-read", function: { name: "read_state", arguments: "" } }] } }],
      })}\n\n`,
    );
    response.write(
      `data: ${JSON.stringify({
        choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: "{}" } }] } }],
      })}\n\n`,
    );
    response.write(
      `data: ${JSON.stringify({
        choices: [{ delta: {}, finish_reason: "tool_calls" }],
        usage: { prompt_tokens: 10, completion_tokens: 4, cost: 0.0001 },
      })}\n\n`,
    );
    response.write("data: [DONE]\n\n");
    response.end();
    return;
  }
  chunk(response, "Hello");
  while (hold) await sleep(100);
  if (mode === "slow") {
    for (let index = 0; index < 20; index += 1) {
      await sleep(150);
      chunk(response, ` ${index}`);
    }
    finish(response);
    return;
  }
  await sleep(40);
  chunk(response, " from");
  await sleep(40);
  chunk(response, " the worker");
  finish(response);
}

async function waitForWorkerPid(runId: string, timeout = 30_000): Promise<number> {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const lock = await readAgentWorkerLock(project.id, runId);
    if (lock?.pid) return lock.pid;
    await sleep(100);
  }
  throw new Error(`Timed out waiting for a worker lock on ${runId}.`);
}

async function waitFor(
  runId: string,
  predicate: (run: Awaited<ReturnType<typeof getAgentRun>>) => boolean,
  timeout = 20_000,
) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const run = await getAgentRun(project.id, runId);
    if (run && predicate(run)) return run;
    await sleep(120);
  }
  throw new Error(`Timed out waiting for run ${runId}.`);
}

async function waitForLockRelease(
  projectId: string,
  runId: string,
  timeout = 10_000,
): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (!(await readAgentWorkerLock(projectId, runId))) return;
    await sleep(25);
  }
  expect(await readAgentWorkerLock(projectId, runId)).toBeNull();
}

beforeAll(async () => {
  execFileSync(process.execPath, ["scripts/build-agent-worker.mjs"], { cwd: process.cwd() });
  if (queueTestUrl) {
    process.env.CADGO_QUEUE_DATABASE_URL = queueTestUrl;
    process.env.CADGO_QUEUE_SCHEMA = "queue_worker_test";
    await resetAgentQueueForTests();
    await resetAgentRunStoreForTests();
    await resetProjectBundleStoreForTests();
  }
  root = await mkdtemp(path.join(os.tmpdir(), "cadgo-worker-test-"));
  previousRoot = process.env.CADGO_BREP_DIR;
  previousBase = process.env.OPENCODE_GO_BASE_URL;
  previousKey = process.env.OPENCODE_GO_API_KEY;
  previousLease = process.env.CADGO_AGENT_LEASE_MS;
  process.env.CADGO_BREP_DIR = root;
  process.env.OPENCODE_GO_API_KEY = "test-key";
  process.env.CADGO_AGENT_LEASE_MS = "2000";
  process.env.CADGO_AGENT_QUEUE_AUTOSTART = "off";
  server = createServer((request, response) => {
    if (request.url?.endsWith("/chat/completions")) {
      requests += 1;
      void serve(response);
      return;
    }
    response.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No model server address.");
  baseUrl = `http://127.0.0.1:${address.port}/v1`;
  process.env.OPENCODE_GO_BASE_URL = baseUrl;
  const queueBundle = path.join(process.cwd(), ".worker", "brep-agent-queue-worker.mjs");
  for (const host of ["worker-host-a", "worker-host-b"]) {
    queueWorkers.push(
      spawn(process.execPath, [queueBundle], {
        cwd: process.cwd(),
        env: {
          ...process.env,
          CADGO_AGENT_QUEUE_HOST: host,
          CADGO_AGENT_QUEUE_CONCURRENCY: "2",
          CADGO_AGENT_QUEUE_IDLE_MS: "0",
          CADGO_AGENT_REMOTE: "1",
          CADGO_AGENT_REMOTE_DIR: path.join(root, `remote-${host}`),
        },
        stdio: "ignore",
      }),
    );
  }
  const queueStart = Date.now();
  while (Date.now() - queueStart < 10_000) {
    const stats = await queueStats();
    if (
      stats.hosts.some((host) => host.host === "worker-host-a") &&
      stats.hosts.some((host) => host.host === "worker-host-b")
    ) {
      break;
    }
    await sleep(100);
  }
}, 30_000);

afterAll(async () => {
  for (const worker of queueWorkers) {
    try {
      worker.kill("SIGTERM");
    } catch {
      // Already exited.
    }
  }
  await Promise.all(
    queueWorkers.map(
      (worker) =>
        new Promise<void>((resolve) => {
          if (worker.exitCode !== null) resolve();
          else worker.once("exit", () => resolve());
        }),
    ),
  );
  queueWorkers = [];
  if (queueTestUrl) {
    await resetAgentQueueForTests().catch(() => undefined);
    await resetAgentRunStoreForTests().catch(() => undefined);
    await resetProjectBundleStoreForTests().catch(() => undefined);
    await closeAgentQueueForTests().catch(() => undefined);
    await closeAgentRunStore().catch(() => undefined);
    await closeProjectBundleStore().catch(() => undefined);
  }
  await new Promise<void>((resolve) => server.close(() => resolve()));
  server.closeAllConnections?.();
  await rm(root, { recursive: true, force: true });
  if (previousRoot === undefined) delete process.env.CADGO_BREP_DIR;
  else process.env.CADGO_BREP_DIR = previousRoot;
  if (previousBase === undefined) delete process.env.OPENCODE_GO_BASE_URL;
  else process.env.OPENCODE_GO_BASE_URL = previousBase;
  if (previousKey === undefined) delete process.env.OPENCODE_GO_API_KEY;
  else process.env.OPENCODE_GO_API_KEY = previousKey;
  if (previousLease === undefined) delete process.env.CADGO_AGENT_LEASE_MS;
  else process.env.CADGO_AGENT_LEASE_MS = previousLease;
  if (previousAutostart === undefined) delete process.env.CADGO_AGENT_QUEUE_AUTOSTART;
  else process.env.CADGO_AGENT_QUEUE_AUTOSTART = previousAutostart;
  if (previousDatabaseUrl === undefined) delete process.env.CADGO_QUEUE_DATABASE_URL;
  else process.env.CADGO_QUEUE_DATABASE_URL = previousDatabaseUrl;
  if (previousSchema === undefined) delete process.env.CADGO_QUEUE_SCHEMA;
  else process.env.CADGO_QUEUE_SCHEMA = previousSchema;
}, 60_000);

beforeEach(async () => {
  mode = "tokens";
  hold = false;
  requests = 0;
  const id = `brep-${randomUUID().replace(/-/g, "").slice(0, 8)}`;
  const directory = path.join(root, id);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const now = new Date().toISOString();
  project = {
    id,
    name: "Worker test project",
    source: "box = Box(10, 10, 10)\nshow_object(box)",
    parameters: {},
    mode: "script",
    createdAt: now,
    updatedAt: now,
    history: [],
    chat: [],
  };
  await saveBrepProject(project);
});

afterEach(async () => {
  hold = false;
  const runs = await (await import("../lib/brep/agent-runs")).listAgentRuns(project.id, 20);
  for (const run of runs) {
    if (run.status === "running") {
      await cancelAgentRun(project.id, run.id).catch(() => undefined);
    }
  }
});

describe("multi-process durable agent runs", () => {
  it("streams tokens from a detached worker and persists them", async () => {
    const record = await startAgentRun(project, "Say hello", budget);
    const workerPid = await waitForWorkerPid(record.id);
    expect(workerPid).toBeTruthy();
    expect(workerPid).not.toBe(process.pid);
    expect(["worker-host-a", "worker-host-b"]).toContain(
      (await readAgentWorkerLock(project.id, record.id))?.host,
    );
    const finished = await waitFor(record.id, (run) => run?.status !== "running");
    expect(finished?.status).toBe("done");
    const events = await readAgentEvents(project.id, record.id, 0);
    const text = events
      .filter((event) => event.type === "token")
      .map((event) => event.text)
      .join("");
    expect(text).toContain("Hello from the worker");
    expect(events.some((event) => event.type === "run_finished" && event.status === "done")).toBe(true);
    const synced = await loadBrepProject(project.id);
    expect(
      synced?.chat.some(
        (message) => message.role === "assistant" && message.text.includes("Hello from the worker"),
      ),
    ).toBe(true);
    await waitForLockRelease(project.id, record.id);
  }, 60_000);

  it("streams a tool call, executes it and finishes the turn", async () => {
    mode = "tool";
    const record = await startAgentRun(project, "Inspect the project", budget);
    const finished = await waitFor(record.id, (run) => run?.status !== "running");
    expect(finished?.status).toBe("done");
    const events = await readAgentEvents(project.id, record.id, 0);
    expect(events.some((event) => event.type === "tool_start" && event.tool === "read_state")).toBe(true);
    expect(events.some((event) => event.type === "tool_result" && event.tool === "read_state")).toBe(true);
    expect(requests).toBeGreaterThanOrEqual(2);
  }, 30_000);

  it("replays run events from a cursor without duplicates", async () => {
    const record = await startAgentRun(project, "Say hello again", budget);
    await waitFor(record.id, (run) => run?.status !== "running");
    const events = await readAgentEvents(project.id, record.id, 0);
    expect(events.length).toBeGreaterThan(3);
    const middle = events[Math.floor(events.length / 2)];
    const tail = await readAgentEvents(project.id, record.id, middle.seq);
    expect(tail.every((event) => event.seq > middle.seq)).toBe(true);
    const again = await readAgentEvents(project.id, record.id, events[events.length - 1].seq);
    expect(again).toEqual([]);
    const all = await readAgentEvents(project.id, record.id, 0);
    expect(all.map((event) => event.seq)).toEqual(events.map((event) => event.seq));
  }, 30_000);

  it("cancels a streaming worker and persists the cancellation", async () => {
    mode = "slow";
    const record = await startAgentRun(project, "Stream slowly", budget);
    const pid = await waitForWorkerPid(record.id);
    await waitFor(record.id, (run) => run?.status === "running", 5_000);
    const started = Date.now();
    while (Date.now() - started < 10_000) {
      const events = await readAgentEvents(project.id, record.id, 0);
      if (events.some((event) => event.type === "token")) break;
      await sleep(100);
    }
    await cancelAgentRun(project.id, record.id);
    const finished = await waitFor(record.id, (run) => run?.status === "cancelled", 15_000);
    expect(finished?.status).toBe("cancelled");
    const events = await readAgentEvents(project.id, record.id, 0);
    expect(events.some((event) => event.type === "run_finished" && event.status === "cancelled")).toBe(true);
    if (pid) {
      const exited = await (async () => {
        for (let attempt = 0; attempt < 30; attempt += 1) {
          try {
            process.kill(pid, 0);
          } catch {
            return true;
          }
          await sleep(100);
        }
        return false;
      })();
      expect(exited).toBe(true);
    }
  }, 30_000);

  it("takes over a killed worker after its lease expires", async () => {
    mode = "tokens";
    hold = true;
    const record = await startAgentRun(project, "Take over this run", budget);
    const firstPid = await waitForWorkerPid(record.id);
    expect(firstPid).toBeTruthy();
    const requestStarted = Date.now();
    while (requests < 1 && Date.now() - requestStarted < 10_000) await sleep(100);
    expect(requests).toBeGreaterThanOrEqual(1);
    const tokenStarted = Date.now();
    while (Date.now() - tokenStarted < 10_000) {
      const events = await readAgentEvents(project.id, record.id, 0);
      if (events.some((event) => event.type === "token")) break;
      await sleep(100);
    }
    process.kill(firstPid, "SIGKILL");
    hold = false;
    await sleep(2600);
    await getAgentRun(project.id, record.id);
    const resumed = await waitFor(
      record.id,
      (run) => Boolean(run?.attempt && run.attempt >= 2),
      12_000,
    );
    expect(resumed?.attempt && resumed.attempt >= 2).toBe(true);
    const secondPid = resumed?.worker?.pid ?? (await readAgentWorkerLock(project.id, record.id))?.pid;
    expect(secondPid).toBeTruthy();
    expect(secondPid).not.toBe(firstPid);
    const events = await readAgentEvents(project.id, record.id, 0);
    const noteStarted = Date.now();
    let takeoverNote = events.some(
      (event) => event.type === "note" && /Worker takeover/.test(event.summary),
    );
    while (!takeoverNote && Date.now() - noteStarted < 10_000) {
      await sleep(100);
      const next = await readAgentEvents(project.id, record.id, 0);
      takeoverNote = next.some(
        (event) => event.type === "note" && /Worker takeover/.test(event.summary),
      );
    }
    expect(takeoverNote).toBe(true);
    await cancelAgentRun(project.id, record.id);
    const final = await waitFor(record.id, (run) => run?.status !== "running", 12_000);
    expect(["cancelled", "done"]).toContain(final?.status);
    await sleep(300);
  }, 40_000);
});
