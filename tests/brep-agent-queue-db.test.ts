import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  claimAgentJob,
  completeAgentJob,
  enqueueAgentJob,
  heartbeatAgentJob,
  heartbeatQueueHost,
  queueHostFresh,
  queueStats,
  recoverQueueJobs,
  removeQueueHost,
} from "../lib/brep/agent-queue";
import {
  closeAgentQueueForTests,
  resetAgentQueueForTests,
} from "../lib/brep/agent-queue-db";

const databaseUrl = process.env.CADGO_QUEUE_TEST_URL;
const suite = databaseUrl ? describe : describe.skip;
const originalDatabaseUrl = process.env.CADGO_QUEUE_DATABASE_URL;
const originalSchema = process.env.CADGO_QUEUE_SCHEMA;
const originalLease = process.env.CADGO_AGENT_LEASE_MS;
const originalHost = process.env.CADGO_AGENT_QUEUE_HOST;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

suite("PostgreSQL agent queue", () => {
  beforeAll(() => {
    process.env.CADGO_QUEUE_DATABASE_URL = databaseUrl!;
    process.env.CADGO_QUEUE_SCHEMA = "queue_unit_test";
    process.env.CADGO_AGENT_LEASE_MS = "200";
  });

  beforeEach(async () => {
    await resetAgentQueueForTests();
  });

  afterAll(async () => {
    await resetAgentQueueForTests().catch(() => undefined);
    await closeAgentQueueForTests().catch(() => undefined);
    if (originalDatabaseUrl === undefined) delete process.env.CADGO_QUEUE_DATABASE_URL;
    else process.env.CADGO_QUEUE_DATABASE_URL = originalDatabaseUrl;
    if (originalSchema === undefined) delete process.env.CADGO_QUEUE_SCHEMA;
    else process.env.CADGO_QUEUE_SCHEMA = originalSchema;
    if (originalLease === undefined) delete process.env.CADGO_AGENT_LEASE_MS;
    else process.env.CADGO_AGENT_LEASE_MS = originalLease;
    if (originalHost === undefined) delete process.env.CADGO_AGENT_QUEUE_HOST;
    else process.env.CADGO_AGENT_QUEUE_HOST = originalHost;
  });

  it("claims a job for one host only and completes it", async () => {
    expect(await enqueueAgentJob("brep-abcdef01", "run-12345678")).toBe(true);
    expect(await enqueueAgentJob("brep-abcdef01", "run-12345678")).toBe(false);

    const first = await claimAgentJob("db-host-a");
    expect(first?.runId).toBe("run-12345678");
    expect(first?.host).toBe("db-host-a");
    expect(await claimAgentJob("db-host-b")).toBeNull();

    const processing = await queueStats();
    expect(processing.pending).toBe(0);
    expect(processing.processing).toBe(1);

    await completeAgentJob("brep-abcdef01", "run-12345678");
    const done = await queueStats();
    expect(done.pending).toBe(0);
    expect(done.processing).toBe(0);
  });

  it("extends a lease and lets another host take over an expired job", async () => {
    await enqueueAgentJob("brep-abcdef01", "run-12345678");
    expect((await claimAgentJob("db-host-a"))?.runId).toBe("run-12345678");
    expect(await heartbeatAgentJob("brep-abcdef01", "run-12345678", "db-host-a")).toBe(true);
    expect(await heartbeatAgentJob("brep-abcdef01", "run-12345678", "db-host-x")).toBe(false);
    expect(await claimAgentJob("db-host-b")).toBeNull();

    await sleep(250);
    const takeover = await claimAgentJob("db-host-b");
    expect(takeover?.runId).toBe("run-12345678");
    expect(takeover?.host).toBe("db-host-b");
    expect((await queueStats()).processing).toBe(1);

    await sleep(250);
    expect(await recoverQueueJobs()).toBe(1);
    const recovered = await queueStats();
    expect(recovered.pending).toBe(1);
    expect(recovered.processing).toBe(0);
  });

  it("publishes host heartbeats for cross-host discovery", async () => {
    process.env.CADGO_AGENT_QUEUE_HOST = "db-remote-host";
    await heartbeatQueueHost();
    expect(await queueHostFresh("db-remote-host")).toBe(true);
    const stats = await queueStats();
    expect(stats.hosts.some((host) => host.host === "db-remote-host")).toBe(true);
    await removeQueueHost();
    expect(await queueHostFresh("db-remote-host")).toBe(false);
  });
});
