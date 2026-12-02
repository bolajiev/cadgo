import type { ChatEntry } from "../studio/v2/agent-types";
import type { PrintProfile, StudioImage } from "../studio/profile";
import type { CadDocument } from "../studio/document/types";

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

export type ProjectSnapshotSummary = ProjectHistoryEntry & {
  id: string;
  bytes: number;
};

export type ProjectSnapshot = ProjectSnapshotSummary & {
  document: CadDocument;
};

export type ProjectHistory = {
  version: 1;
  entries: ProjectHistoryEntry[];
  snapshots: ProjectSnapshot[];
};

export type ProjectMetaUpdate = {
  chat?: ChatEntry[];
  assets?: ProjectAssets;
};
