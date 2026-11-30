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
