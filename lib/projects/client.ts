import type { CadDocument } from "@/lib/studio/document/types";
import type { DocumentStorage } from "@/lib/studio/document/storage";
import type {
  ProjectHistoryEntry,
  ProjectLibrary,
  ProjectMeta,
  ProjectMetaUpdate,
  ProjectSnapshotSummary,
  ProjectSummary,
  ProjectSyncState,
} from "./types";

export function syncLabel(state: ProjectSyncState): string {
  if (state.status === "saving") return "Saving to the VPS…";
  if (state.status === "saved") {
    return `Saved ${new Date(state.at ?? Date.now()).toLocaleTimeString(undefined, {
      hour: "2-digit",
      minute: "2-digit",
    })}`;
  }
  if (state.status === "error") return state.message ?? "VPS save failed; local copy kept.";
  if (state.status === "idle") return "VPS library ready";
  return "Local mode";
}

export class ProjectClientError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = "ProjectClientError";
  }
}

async function jsonRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    cache: "no-store",
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const data = (await response.json().catch(() => ({}))) as { error?: string } & T;
  if (!response.ok) {
    throw new ProjectClientError(response.status, data.error ?? "The VPS project request failed.");
  }
  return data;
}

export async function fetchProjectLibrary(): Promise<ProjectLibrary> {
  const data = await jsonRequest<ProjectLibrary>("/api/projects");
  return {
    enabled: Boolean(data.enabled),
    auth: Boolean(data.auth),
    projects: Array.isArray(data.projects) ? data.projects : [],
  };
}

export async function fetchProject(id: string): Promise<CadDocument> {
  const data = await jsonRequest<{ document: CadDocument }>(`/api/projects/${encodeURIComponent(id)}`);
  return data.document;
}

export async function createProject(name: string): Promise<{ projectId: string; project: ProjectSummary }> {
  return jsonRequest<{ projectId: string; project: ProjectSummary }>("/api/projects", {
    method: "POST",
    body: JSON.stringify({ name }),
  });
}

export async function putProject(document: CadDocument): Promise<ProjectSummary> {
  const data = await jsonRequest<{ summary: ProjectSummary }>(
    `/api/projects/${encodeURIComponent(document.id)}`,
    { method: "PUT", body: JSON.stringify(document) },
  );
  return data.summary;
}

export async function removeProject(id: string): Promise<void> {
  await jsonRequest(`/api/projects/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function fetchProjectMeta(
  id: string,
): Promise<{ meta: ProjectMeta; history: ProjectHistoryEntry[] }> {
  return jsonRequest<{ meta: ProjectMeta; history: ProjectHistoryEntry[] }>(
    `/api/projects/${encodeURIComponent(id)}/meta`,
  );
}

export async function putProjectMeta(id: string, update: ProjectMetaUpdate): Promise<ProjectMeta> {
  const data = await jsonRequest<{ meta: ProjectMeta }>(
    `/api/projects/${encodeURIComponent(id)}/meta`,
    { method: "PUT", body: JSON.stringify(update) },
  );
  return data.meta;
}

export type ProjectForkResponse = {
  projectId: string;
  project: ProjectSummary;
  document: CadDocument;
  copiedChat: number;
  copiedAssets: number;
  copiedHistory: number;
};

export async function forkProject(id: string, name?: string): Promise<ProjectForkResponse> {
  return jsonRequest<ProjectForkResponse>(`/api/projects/${encodeURIComponent(id)}/fork`, {
    method: "POST",
    body: JSON.stringify(name ? { name } : {}),
  });
}

export async function fetchProjectSnapshots(id: string): Promise<ProjectSnapshotSummary[]> {
  const data = await jsonRequest<{ snapshots: ProjectSnapshotSummary[] }>(
    `/api/projects/${encodeURIComponent(id)}/snapshots`,
  );
  return Array.isArray(data.snapshots) ? data.snapshots : [];
}

export type ProjectRestoreResponse = {
  document: CadDocument;
  summary: ProjectSummary;
  restoredFrom: ProjectSnapshotSummary;
  snapshots: ProjectSnapshotSummary[];
};

export async function restoreProjectSnapshot(
  id: string,
  snapshotId: string,
): Promise<ProjectRestoreResponse> {
  return jsonRequest<ProjectRestoreResponse>(
    `/api/projects/${encodeURIComponent(id)}/snapshots/${encodeURIComponent(snapshotId)}/restore`,
    { method: "POST", body: "{}" },
  );
}

export type ProjectStorage = DocumentStorage & {
  setEnabled(enabled: boolean): void;
  isEnabled(): boolean;
};

/**
 * The VPS is authoritative; IndexedDB stays as an offline cache and a
 * migration source for documents created before the server library existed.
 */
export function createProjectStorage(
  local: DocumentStorage,
  options: {
    enabled: boolean;
    onState?: (state: ProjectSyncState) => void;
  },
): ProjectStorage {
  let enabled = options.enabled;
  let chain: Promise<unknown> = Promise.resolve();

  const report = (state: ProjectSyncState) => options.onState?.(state);

  const save: DocumentStorage["save"] = async (id, document) => {
    await local.save(id, document);
    if (!enabled) {
      report({ status: "local" });
      return;
    }
    report({ status: "saving", at: Date.now() });
    const run = chain.then(
      () => putProject(document),
      () => putProject(document),
    );
    chain = run.then(
      () => undefined,
      () => undefined,
    );
    try {
      await run;
      report({ status: "saved", at: Date.now() });
    } catch (error) {
      report({
        status: "error",
        at: Date.now(),
        message: error instanceof Error ? error.message : "VPS save failed.",
      });
    }
  };

  const load: DocumentStorage["load"] = async (id) => {
    if (!enabled) return local.load(id);
    try {
      return await fetchProject(id);
    } catch (error) {
      if (error instanceof ProjectClientError && error.status === 404) {
        // A 404 is authoritative: the project was deleted on the VPS. Return a
        // local cache for offline recovery but never re-save it automatically.
        return local.load(id);
      }
      const cached = await local.load(id);
      if (cached) {
        report({
          status: "error",
          at: Date.now(),
          message: "The VPS is unreachable; opened the local copy.",
        });
      }
      return cached;
    }
  };

  const remove: DocumentStorage["remove"] = async (id) => {
    if (enabled) {
      try {
        await removeProject(id);
      } catch (error) {
        if (!(error instanceof ProjectClientError) || error.status !== 404) throw error;
      }
    }
    await local.remove(id);
  };

  return {
    load,
    save,
    remove,
    setEnabled(value) {
      enabled = value;
    },
    isEnabled() {
      return enabled;
    },
  };
}
