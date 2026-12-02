import type { BrepFeature } from "./features";
import type { BrepDrawing } from "./drawing";

export type BrepParameter = {
  name: string;
  value: number;
  min?: number;
  max?: number;
  step: number;
};

export type BrepMetrics = {
  dimensions: { x: number; y: number; z: number };
  volume: number;
  surfaceArea: number;
  faces: number;
  edges: number;
  triangles: number;
  valid: boolean;
};

export type BrepValidation = {
  valid: boolean;
  profile: string;
  message: string;
  failures: string[];
};

export type BrepBuild = {
  version: number;
  label: string;
  builtAt: string;
  durationMs: number;
  step: string;
  glb: string;
  stl?: string;
  metrics: BrepMetrics;
  validation: BrepValidation;
};

export type BrepAsset = {
  name: string;
  size: number;
  updatedAt: string;
};

export type BrepAgentBudget = {
  maxSeconds: number;
  maxTurns: number;
  maxCostUsd: number;
};

export type BrepAgentStatus =
  | "done"
  | "cancelled"
  | "time_budget"
  | "cost_budget"
  | "turn_budget"
  | "error";

export type BrepAgentTraceEvent = {
  at: string;
  type: "model" | "tool" | "note";
  tool?: string;
  summary: string;
  detail?: string;
  ok?: boolean;
  durationMs?: number;
};

export type BrepAgentUsage = {
  elapsedMs: number;
  turns: number;
  toolCalls: number;
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
  budget: BrepAgentBudget;
  status: BrepAgentStatus;
};

export type BrepChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  at: string;
  source?: string;
  trace?: BrepAgentTraceEvent[];
  usage?: BrepAgentUsage;
  status?: BrepAgentStatus;
};

export type BrepAgentRun = {
  project: BrepProject;
  summary: string;
  trace: BrepAgentTraceEvent[];
  usage: BrepAgentUsage;
  status: BrepAgentStatus;
};

export type BrepProject = {
  id: string;
  name: string;
  source: string;
  parameters: Record<string, number>;
  features?: BrepFeature[];
  mode?: "features" | "script" | "imported";
  createdAt: string;
  updatedAt: string;
  latest?: BrepBuild;
  history: BrepBuild[];
  chat: BrepChatMessage[];
  drawing?: BrepDrawing;
  lastError?: string;
};

export type BrepSummary = {
  id: string;
  name: string;
  updatedAt: string;
  createdAt: string;
  valid: boolean;
  dimensions?: { x: number; y: number; z: number };
  volume?: number;
  faces?: number;
  version?: number;
  lastError?: string;
  mode?: "features" | "script" | "imported";
};
