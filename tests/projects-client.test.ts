import { afterEach, describe, expect, it, vi } from "vitest";
import { createProjectStorage } from "../lib/projects/client";
import { memoryStorage } from "../lib/studio/document/storage";
import { createEmptyDocument } from "../lib/studio/document/defaults";
import type { ProjectSyncState } from "../lib/projects/types";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("VPS project sync", () => {
  it("saves to the VPS and keeps a local copy", async () => {
    const states: ProjectSyncState[] = [];
    const fetchMock = vi.fn(async () =>
      json({ ok: true, summary: { id: "doc-1", name: "Sync", parts: 0, instances: 0, bytes: 10, createdAt: "", updatedAt: "" } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const local = memoryStorage();
    const storage = createProjectStorage(local, {
      enabled: true,
      onState: (state) => states.push(state),
    });
    const document = createEmptyDocument("Sync");

    await storage.save(document.id, document);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`/api/projects/${document.id}`);
    expect(init.method).toBe("PUT");
    expect(await local.load(document.id)).not.toBeNull();
    expect(states.map((state) => state.status)).toEqual(["saving", "saved"]);
  });

  it("reports an error but still writes the local copy when the VPS fails", async () => {
    const states: ProjectSyncState[] = [];
    vi.stubGlobal("fetch", vi.fn(async () => json({ error: "VPS down" }, 500)));
    const local = memoryStorage();
    const storage = createProjectStorage(local, {
      enabled: true,
      onState: (state) => states.push(state),
    });
    const document = createEmptyDocument("Offline");

    await storage.save(document.id, document);

    expect(await local.load(document.id)).not.toBeNull();
    expect(states.at(-1)?.status).toBe("error");
    expect(states.at(-1)?.message).toContain("VPS down");
  });

  it("loads from the VPS first and falls back to the local cache on 404", async () => {
    const document = createEmptyDocument("Cached");
    const local = memoryStorage({ [document.id]: document });
    const calls: string[] = [];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if ((init?.method ?? "GET") === "PUT") return json({ ok: true, summary: {} });
      return json({ error: "not found" }, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    const storage = createProjectStorage(local, { enabled: true });

    const loaded = await storage.load(document.id);

    expect(loaded?.name).toBe("Cached");
    expect(calls).toEqual([
      `GET /api/projects/${document.id}`,
      `PUT /api/projects/${document.id}`,
    ]);
  });

  it("stays local-only when the library is disabled", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const local = memoryStorage();
    const storage = createProjectStorage(local, {
      enabled: false,
      onState: (state) => {
        if (state.status !== "local") throw new Error("unexpected remote state");
      },
    });
    const document = createEmptyDocument("Local only");
    await storage.save(document.id, document);
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await storage.load(document.id))?.name).toBe("Local only");
  });
});
