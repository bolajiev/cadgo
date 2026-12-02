import type { ChatEntry } from "../studio/v2/agent-types";
import type { PrintProfile, StudioImage } from "../studio/profile";

export type ProjectSummary = {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  parts: number;
  instances: number;
  bytes: number;
};

export type ProjectLibrary = {
  enabled: boolean;
  auth: boolean;
  projects: ProjectSummary[];
};

export type ProjectSyncStatus = "local" | "idle" | "saving" | "saved" | "error";

export type ProjectSyncState = {
  status: ProjectSyncStatus;
  at?: number;
  message?: string;
};

export type ProjectAssets = {
  referenceImages: StudioImage[];
  printProfile: PrintProfile | null;
};

export type ProjectHistoryEntry = {
  at: string;
  revision: number;
  name: string;
  parts: number;
  instances: number;
};

export type ProjectMeta = {
  version: 1;
  chat: ChatEntry[];
  assets: ProjectAssets;
};

export type ProjectHistory = {
  version: 1;
  entries: ProjectHistoryEntry[];
};

export type ProjectMetaUpdate = {
  chat?: ChatEntry[];
  assets?: ProjectAssets;
};
