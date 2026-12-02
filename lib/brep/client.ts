import type { BrepFeature } from "./features";
import type {
  BrepAgentBudget,
  BrepAgentRun,
  BrepAgentRunRecord,
  BrepAsset,
  BrepChatMessage,
  BrepProject,
  BrepSummary,
} from "./types";
import type { TopologyResponse } from "./topology";
import type { BrepDrawing, DrawingProjections } from "./drawing";

export class BrepClientError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = "BrepClientError";
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    cache: "no-store",
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const data = (await response.json().catch(() => ({}))) as { error?: string } & T;
  if (!response.ok) throw new BrepClientError(response.status, data.error ?? "B-Rep request failed.");
  return data;
}

export async function fetchBrepLibrary(): Promise<{ enabled: boolean; projects: BrepSummary[] }> {
  return request<{ enabled: boolean; projects: BrepSummary[] }>("/api/brep");
}

export async function fetchBrepProject(id: string): Promise<BrepProject> {
  const data = await request<{ project: BrepProject }>(`/api/brep/${encodeURIComponent(id)}`);
  return data.project;
}

export async function createBrepProject(name: string): Promise<BrepProject> {
  const data = await request<{ project: BrepProject }>("/api/brep", {
    method: "POST",
    body: JSON.stringify({ name }),
  });
  return data.project;
}

export async function deleteBrepProject(id: string): Promise<void> {
  await request(`/api/brep/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function renameBrepProject(id: string, name: string): Promise<BrepProject> {
  const data = await request<{ project: BrepProject }>(`/api/brep/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify({ name }),
  });
  return data.project;
}

export type BrepForkResponse = {
  project: BrepProject;
  copiedRuns: number;
  skippedRunningRuns: number;
};

export async function forkBrepProject(id: string, name?: string): Promise<BrepForkResponse> {
  return request<BrepForkResponse>(`/api/brep/${encodeURIComponent(id)}/fork`, {
    method: "POST",
    body: JSON.stringify(name ? { name } : {}),
  });
}

export async function compileBrepProject(
  id: string,
  input: { source?: string; parameters?: Record<string, number>; features?: unknown[] },
): Promise<BrepProject> {
  const data = await request<{ project: BrepProject }>(`/api/brep/${encodeURIComponent(id)}/compile`, {
    method: "POST",
    body: JSON.stringify(input),
  });
  return data.project;
}

export async function fetchBrepAssets(id: string): Promise<BrepAsset[]> {
  const data = await request<{ assets: BrepAsset[] }>(`/api/brep/${encodeURIComponent(id)}/assets`);
  return data.assets;
}

export async function fetchBrepTopologies(id: string): Promise<TopologyResponse> {
  return request<TopologyResponse>(`/api/brep/${encodeURIComponent(id)}/topology`);
}

export type BrepDrawingResponse = {
  project: BrepProject;
  drawing: BrepDrawing;
  projections: DrawingProjections;
  version: number;
};

export async function fetchBrepDrawing(id: string): Promise<BrepDrawingResponse> {
  return request<BrepDrawingResponse>(`/api/brep/${encodeURIComponent(id)}/drawing`);
}

export async function saveBrepDrawing(id: string, drawing: BrepDrawing): Promise<BrepDrawing> {
  const data = await request<{ drawing: BrepDrawing }>(`/api/brep/${encodeURIComponent(id)}/drawing`, {
    method: "PUT",
    body: JSON.stringify({ drawing }),
  });
  return data.drawing;
}

export function brepDrawingExportUrl(
  id: string,
  format: "svg" | "pdf",
  sheetId?: string,
): string {
  const params = new URLSearchParams({ format });
  if (sheetId) params.set("sheet", sheetId);
  return `/api/brep/${encodeURIComponent(id)}/drawing/export?${params.toString()}`;
}

export async function runBrepAgent(
  id: string,
  message: string,
  budget: BrepAgentBudget,
  signal?: AbortSignal,
): Promise<BrepAgentRun> {
  return request<BrepAgentRun>(`/api/brep/${encodeURIComponent(id)}/agent`, {
    method: "POST",
    body: JSON.stringify({ message, budget }),
    signal,
  });
}

export async function startBrepAgentRun(
  id: string,
  message: string,
  budget: BrepAgentBudget,
): Promise<BrepAgentRunRecord> {
  const data = await request<{ run: BrepAgentRunRecord }>(
    `/api/brep/${encodeURIComponent(id)}/agent/runs`,
    { method: "POST", body: JSON.stringify({ message, budget }) },
  );
  return data.run;
}

export async function fetchBrepAgentRuns(id: string): Promise<BrepAgentRunRecord[]> {
  const data = await request<{ runs: BrepAgentRunRecord[] }>(
    `/api/brep/${encodeURIComponent(id)}/agent/runs`,
  );
  return data.runs;
}

export async function fetchBrepAgentRun(id: string, runId: string): Promise<BrepAgentRunRecord> {
  const data = await request<{ run: BrepAgentRunRecord }>(
    `/api/brep/${encodeURIComponent(id)}/agent/runs/${encodeURIComponent(runId)}`,
  );
  return data.run;
}

export async function cancelBrepAgentRun(id: string, runId: string): Promise<BrepAgentRunRecord> {
  const data = await request<{ run: BrepAgentRunRecord }>(
    `/api/brep/${encodeURIComponent(id)}/agent/runs/${encodeURIComponent(runId)}/cancel`,
    { method: "POST", body: JSON.stringify({}) },
  );
  return data.run;
}

export function brepAgentRunEventsUrl(id: string, runId: string, cursor = 0): string {
  return `/api/brep/${encodeURIComponent(id)}/agent/runs/${encodeURIComponent(runId)}/events?cursor=${Math.max(0, Math.floor(cursor))}`;
}

export async function uploadBrepAsset(id: string, file: File): Promise<BrepAsset> {
  const form = new FormData();
  form.append("file", file);
  const response = await fetch(`/api/brep/${encodeURIComponent(id)}/assets`, {
    method: "POST",
    body: form,
    cache: "no-store",
  });
  const data = (await response.json().catch(() => ({}))) as { asset?: BrepAsset; error?: string };
  if (!response.ok || !data.asset) {
    throw new BrepClientError(response.status, data.error ?? "Could not upload the STEP file.");
  }
  return data.asset;
}

export async function importBrepFile(file: File, name?: string): Promise<BrepProject> {
  const form = new FormData();
  form.append("file", file);
  if (name) form.append("name", name);
  const response = await fetch("/api/brep/import", {
    method: "POST",
    body: form,
    cache: "no-store",
  });
  const data = (await response.json().catch(() => ({}))) as { project?: BrepProject; error?: string };
  if (!response.ok || !data.project) {
    throw new BrepClientError(response.status, data.error ?? "Could not import the STEP file.");
  }
  return data.project;
}

export async function generateBrepSource(
  id: string,
  message: string,
): Promise<{
  source: string;
  features?: BrepFeature[];
  summary: string;
  chat: BrepChatMessage[];
}> {
  return request<{
    source: string;
    features?: BrepFeature[];
    summary: string;
    chat: BrepChatMessage[];
  }>(`/api/brep/${encodeURIComponent(id)}/agent`, { method: "POST", body: JSON.stringify({ message }) });
}
