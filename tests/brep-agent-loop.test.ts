import { describe, expect, it } from "vitest";
import { runAgentLoop, type ChatMessage, type ModelReply } from "../lib/brep/agent-loop";
import type { BrepToolResult } from "../lib/brep/agent-tools";

const toolReply = (name: string, id = "call-1"): ModelReply => ({
  content: null,
  toolCalls: [{ id, type: "function", function: { name, arguments: "{}" } }],
  promptTokens: 10,
  completionTokens: 5,
  costUsd: 0.001,
});

const finalReply = (content: string): ModelReply => ({
  content,
  toolCalls: [],
  promptTokens: 8,
  completionTokens: 4,
  costUsd: 0.001,
});

const baseMessages: ChatMessage[] = [
  { role: "system", content: "test" },
  { role: "user", content: "make a part" },
];

const budget = { maxSeconds: 0, maxTurns: 0, maxCostUsd: 0 };

describe("model-driven B-Rep agent loop", () => {
  it("executes model-chosen tools and stops on a final answer", async () => {
    let turn = 0;
    const tools: string[] = [];
    const result = await runAgentLoop({
      messages: baseMessages,
      budget,
      signal: new AbortController().signal,
      callModel: async () => {
        turn += 1;
        return turn === 1 ? toolReply("inspect_assembly") : finalReply("Inspected and answered.");
      },
      executeTool: async (name): Promise<BrepToolResult> => {
        tools.push(name);
        return { ok: true, summary: "Inspected assembly.", result: { ok: true, solids: 3 } };
      },
    });
    expect(result.status).toBe("done");
    expect(result.summary).toBe("Inspected and answered.");
    expect(result.usage.turns).toBe(2);
    expect(result.usage.toolCalls).toBe(1);
    expect(tools).toEqual(["inspect_assembly"]);
    expect(result.trace.some((event) => event.type === "tool" && event.tool === "inspect_assembly")).toBe(true);
  });

  it("stops at the visible turn budget", async () => {
    let tools = 0;
    const result = await runAgentLoop({
      messages: baseMessages,
      budget: { ...budget, maxTurns: 1 },
      signal: new AbortController().signal,
      callModel: async () => toolReply("read_state"),
      executeTool: async (): Promise<BrepToolResult> => {
        tools += 1;
        return { ok: true, summary: "Read state.", result: { ok: true } };
      },
    });
    expect(result.status).toBe("turn_budget");
    expect(result.usage.turns).toBe(1);
    expect(tools).toBe(1);
    expect(result.summary).toContain("1-turn budget");
  });

  it("stops before executing tools when the cost budget is exceeded", async () => {
    let tools = 0;
    const result = await runAgentLoop({
      messages: baseMessages,
      budget: { ...budget, maxCostUsd: 0.01 },
      signal: new AbortController().signal,
      callModel: async () => ({ ...toolReply("rebuild"), costUsd: 0.02 }),
      executeTool: async (): Promise<BrepToolResult> => {
        tools += 1;
        return { ok: true, summary: "Rebuilt.", result: { ok: true } };
      },
    });
    expect(result.status).toBe("cost_budget");
    expect(result.usage.costUsd).toBeCloseTo(0.02);
    expect(tools).toBe(0);
  });

  it("stops at the time budget", async () => {
    let clock = 0;
    const result = await runAgentLoop({
      messages: baseMessages,
      budget: { ...budget, maxSeconds: 1 },
      signal: new AbortController().signal,
      now: () => clock,
      callModel: async () => {
        clock += 1500;
        return toolReply("rebuild");
      },
      executeTool: async (): Promise<BrepToolResult> => ({ ok: true, summary: "Rebuilt.", result: { ok: true } }),
    });
    expect(result.status).toBe("time_budget");
    expect(result.usage.toolCalls).toBe(0);
  });

  it("honours user cancellation before the first model call", async () => {
    const controller = new AbortController();
    controller.abort();
    let called = 0;
    const result = await runAgentLoop({
      messages: baseMessages,
      budget,
      signal: controller.signal,
      callModel: async () => {
        called += 1;
        return finalReply("should not run");
      },
      executeTool: async (): Promise<BrepToolResult> => ({ ok: true, summary: "noop", result: {} }),
    });
    expect(result.status).toBe("cancelled");
    expect(called).toBe(0);
    expect(result.summary).toContain("Stopped by user");
  });

  it("emits live model, tool-start, tool-result and usage events", async () => {
    let turn = 0;
    const events: string[] = [];
    const result = await runAgentLoop({
      messages: baseMessages,
      budget,
      signal: new AbortController().signal,
      callModel: async () => {
        turn += 1;
        return turn === 1 ? toolReply("read_state") : finalReply("Done.");
      },
      executeTool: async (): Promise<BrepToolResult> => ({
        ok: true,
        summary: "Read state.",
        result: { ok: true },
      }),
      onEvent: async (event) => {
        events.push(event.type);
      },
    });
    expect(result.status).toBe("done");
    expect(events).toContain("model");
    expect(events).toContain("tool_start");
    expect(events).toContain("tool_result");
    expect(events).toContain("usage");
    expect(events.indexOf("tool_start")).toBeLessThan(events.indexOf("tool_result"));
  });

  it("feeds tool errors back to the model instead of stopping", async () => {
    let turn = 0;
    const result = await runAgentLoop({
      messages: baseMessages,
      budget,
      signal: new AbortController().signal,
      callModel: async () => {
        turn += 1;
        return turn === 1 ? toolReply("edit_features") : finalReply("Fixed the timeline.");
      },
      executeTool: async (): Promise<BrepToolResult> => ({
        ok: false,
        summary: "Feature timeline is invalid.",
        result: { ok: false, error: "Feature timeline is invalid." },
      }),
    });
    expect(result.status).toBe("done");
    expect(result.summary).toBe("Fixed the timeline.");
    expect(result.trace.some((event) => event.type === "tool" && event.ok === false)).toBe(true);
  });
});
