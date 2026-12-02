import type { BrepAgentBudget } from "./types";

export const DEFAULT_BREP_AGENT_BUDGET: BrepAgentBudget = {
  maxSeconds: 180,
  maxTurns: 12,
  maxCostUsd: 0.25,
};

export function normalizeAgentBudget(input?: Partial<BrepAgentBudget> | null): BrepAgentBudget {
  const read = (value: unknown, fallback: number) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
  };
  return {
    maxSeconds: read(input?.maxSeconds, DEFAULT_BREP_AGENT_BUDGET.maxSeconds),
    maxTurns: Math.floor(read(input?.maxTurns, DEFAULT_BREP_AGENT_BUDGET.maxTurns)),
    maxCostUsd: read(input?.maxCostUsd, DEFAULT_BREP_AGENT_BUDGET.maxCostUsd),
  };
}
