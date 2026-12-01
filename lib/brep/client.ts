import type { BrepChatMessage, BrepProject, BrepSummary } from "./types";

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

export async function compileBrepProject(
  id: string,
  input: { source?: string; parameters?: Record<string, number> },
): Promise<BrepProject> {
  const data = await request<{ project: BrepProject }>(`/api/brep/${encodeURIComponent(id)}/compile`, {
    method: "POST",
    body: JSON.stringify(input),
  });
  return data.project;
}

export async function generateBrepSource(
  id: string,
  message: string,
): Promise<{ source: string; summary: string; chat: BrepChatMessage[] }> {
  return request<{ source: string; summary: string; chat: BrepChatMessage[] }>(
    `/api/brep/${encodeURIComponent(id)}/agent`,
    { method: "POST", body: JSON.stringify({ message }) },
  );
}
