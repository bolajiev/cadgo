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

export type BrepCollisionStatus = "clear" | "touching" | "collision";

export type BrepCollisionPair = {
  a: string;
  b: string;
  aIndex: number;
  bIndex: number;
  distance: number;
  overlap: number;
  status: BrepCollisionStatus;
};

export type BrepCollisionReport = {
  source: "opencascade";
  checked: boolean;
  solidCount: number;
  ignoredPairs: [string, string][];
  collisions: number;
  touching: number;
  pairs: BrepCollisionPair[];
  error?: string;
};

export type BrepAssemblyNode = {
  name: string;
  depth: number;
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
  collisions?: BrepCollisionReport;
  nestedStep?: string;
  nestedHierarchy?: BrepAssemblyNode[];
  nestedStepError?: string;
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

export type BrepAgentRunStatus = "running" | BrepAgentStatus;

export type BrepAgentLiveUsage = {
  elapsedMs: number;
  turns: number;
  toolCalls: number;
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
  budget: BrepAgentBudget;
};

export type BrepAgentStreamEvent =
  | { type: "run_started"; message: string; budget: BrepAgentBudget }
  | { type: "token"; text: string; turn?: number }
  | { type: "model"; turn: number; tools: string[] }
  | { type: "tool_start"; tool: string; callId: string; args: string }
  | { type: "tool_result"; tool: string; ok: boolean; summary: string; durationMs: number }
  | { type: "usage"; usage: BrepAgentLiveUsage }
  | { type: "note"; summary: string }
  | { type: "run_finished"; status: BrepAgentStatus; summary: string; usage: BrepAgentUsage };

export type BrepAgentRunEvent = BrepAgentStreamEvent & { seq: number; at: string };

export type BrepAgentRunWorker = {
  pid: number;
  host?: string;
  workerId: string;
  startedAt: string;
  heartbeatAt: string;
  attempt: number;
};

export type BrepAgentRunRecord = {
  id: string;
  projectId: string;
  status: BrepAgentRunStatus;
  message: string;
  budget: BrepAgentBudget;
  createdAt: string;
  updatedAt: string;
  finishedAt?: string;
  summary?: string;
  error?: string;
  usage?: BrepAgentUsage;
  trace?: BrepAgentTraceEvent[];
  eventCount: number;
  attempt?: number;
  worker?: BrepAgentRunWorker;
};

export type BrepAgentRunList = {
  runs: BrepAgentRunRecord[];
};
