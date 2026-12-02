import { randomUUID } from "node:crypto";
import { jsonrepair } from "jsonrepair";
import { BREP_AGENT_TOOLS, executeBrepTool, type BrepToolResult } from "./agent-tools";
import { listBrepAssets, saveBrepProject } from "./storage";
import type {
  BrepAgentBudget,
  BrepAgentLiveUsage,
  BrepAgentRun,
  BrepAgentStatus,
  BrepAgentStreamEvent,
  BrepAgentTraceEvent,
  BrepAgentUsage,
  BrepChatMessage,
  BrepProject,
} from "./types";

const BASE_URL = process.env.OPENCODE_GO_BASE_URL ?? "https://opencode.ai/zen/go/v1";
const MODEL = process.env.OPENCODE_GO_DESIGN_MODEL ?? "deepseek-v4.1-flash";
const API_KEY = process.env.OPENCODE_GO_API_KEY ?? "";

export type ChatToolCall = {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
};

export type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ChatToolCall[] }
  | { role: "tool"; content: string; tool_call_id: string; name?: string };

export type ModelReply = {
  content: string | null;
  toolCalls: ChatToolCall[];
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
  finishReason?: string;
};

export type AgentLoopResult = {
  messages: ChatMessage[];
  summary: string;
  trace: BrepAgentTraceEvent[];
  usage: BrepAgentUsage;
  status: BrepAgentStatus;
};

export type BrepAgentCheckpoint = {
  messages: ChatMessage[];
  turns: number;
  toolCalls: number;
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
  trace: BrepAgentTraceEvent[];
  startedAt: number;
};

export type BrepAgentRunOptions = {
  resume?: BrepAgentCheckpoint;
  onCheckpoint?: (checkpoint: BrepAgentCheckpoint) => void | Promise<void>;
};

type LoopOptions = {
  messages: ChatMessage[];
  budget: BrepAgentBudget;
  signal: AbortSignal;
  callModel: (
    messages: ChatMessage[],
    signal: AbortSignal,
    remainingMs: number | null,
    onToken?: (text: string) => void | Promise<void>,
  ) => Promise<ModelReply>;
  executeTool: (name: string, args: unknown, signal: AbortSignal) => Promise<BrepToolResult>;
  now?: () => number;
  onEvent?: (event: BrepAgentStreamEvent) => void | Promise<void>;
  onToken?: (text: string) => void | Promise<void>;
  onCheckpoint?: (checkpoint: BrepAgentCheckpoint) => void | Promise<void>;
  initial?: BrepAgentCheckpoint;
};

function traceEvent(
  type: BrepAgentTraceEvent["type"],
  summary: string,
  extra: Partial<BrepAgentTraceEvent> = {},
): BrepAgentTraceEvent {
  return { at: new Date().toISOString(), type, summary, ...extra };
}

function parseToolArguments(raw: string): unknown {
  const text = raw.trim();
  if (!text) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    try {
      return JSON.parse(jsonrepair(text)) as unknown;
    } catch {
      throw new Error("Tool arguments are not valid JSON.");
    }
  }
}

function statusMessage(status: Exclude<BrepAgentStatus, "done">, usage: BrepAgentUsage): string {
  switch (status) {
    case "cancelled":
      return `Stopped by user after ${usage.turns} model turn${usage.turns === 1 ? "" : "s"} and ${usage.toolCalls} tool call${usage.toolCalls === 1 ? "" : "s"}.`;
    case "time_budget":
      return `Stopped at the ${usage.budget.maxSeconds}s time budget after ${usage.turns} model turn${usage.turns === 1 ? "" : "s"} and ${usage.toolCalls} tool call${usage.toolCalls === 1 ? "" : "s"}.`;
    case "cost_budget":
      return `Stopped at the $${usage.budget.maxCostUsd.toFixed(2)} cost budget (${usage.costUsd.toFixed(4)} used).`;
    case "turn_budget":
      return `Stopped at the ${usage.budget.maxTurns}-turn budget.`;
    case "error":
      return "The agent stopped after an error.";
  }
}

/**
 * Model-driven tool loop. The model chooses which tools to call and when to
 * finish; this function only enforces the visible time/turn/cost budget and
 * user cancellation. It never imposes a fixed inspect/build sequence.
 */
export async function runAgentLoop(options: LoopOptions): Promise<AgentLoopResult> {
  const now = options.now ?? (() => Date.now());
  const started = options.initial?.startedAt ?? now();
  let turns = options.initial?.turns ?? 0;
  let toolCalls = options.initial?.toolCalls ?? 0;
  let promptTokens = options.initial?.promptTokens ?? 0;
  let completionTokens = options.initial?.completionTokens ?? 0;
  let costUsd = options.initial?.costUsd ?? 0;
  let status: BrepAgentStatus = "done";
  let summary = "";
  const trace: BrepAgentTraceEvent[] = [...(options.initial?.trace ?? [])];
  const messages = [...(options.initial?.messages ?? options.messages)];

  const emit = async (event: BrepAgentStreamEvent) => {
    await options.onEvent?.(event);
  };

  const checkpoint = async () => {
    await options.onCheckpoint?.({
      messages: [...messages],
      turns,
      toolCalls,
      promptTokens,
      completionTokens,
      costUsd,
      trace: [...trace],
      startedAt: started,
    });
  };

  const liveUsage = (): BrepAgentLiveUsage => ({
    elapsedMs: Math.max(0, now() - started),
    turns,
    toolCalls,
    promptTokens,
    completionTokens,
    costUsd,
    budget: options.budget,
  });

  const usage = (next: BrepAgentStatus): BrepAgentUsage => ({
    elapsedMs: Math.max(0, now() - started),
    turns,
    toolCalls,
    promptTokens,
    completionTokens,
    costUsd,
    budget: options.budget,
    status: next,
  });

  const resourceBlock = (elapsed: number): Exclude<BrepAgentStatus, "done"> | null => {
    if (options.signal.aborted) return "cancelled";
    if (options.budget.maxSeconds > 0 && elapsed >= options.budget.maxSeconds * 1000) return "time_budget";
    if (options.budget.maxCostUsd > 0 && costUsd >= options.budget.maxCostUsd) return "cost_budget";
    return null;
  };

  const budgetReason = (elapsed: number): Exclude<BrepAgentStatus, "done"> | null => {
    const resource = resourceBlock(elapsed);
    if (resource) return resource;
    if (options.budget.maxTurns > 0 && turns >= options.budget.maxTurns) return "turn_budget";
    return null;
  };

  while (true) {
    const elapsed = now() - started;
    const blocked = budgetReason(elapsed);
    if (blocked) {
      status = blocked;
      trace.push(traceEvent("note", statusMessage(blocked, usage(blocked))));
      summary = statusMessage(blocked, usage(blocked));
      break;
    }

    const remainingMs =
      options.budget.maxSeconds > 0
        ? Math.max(1, options.budget.maxSeconds * 1000 - elapsed)
        : null;
    let reply: ModelReply;
    try {
      reply = await options.callModel(
        messages,
        options.signal,
        remainingMs,
        (text) => emit({ type: "token", text, turn: turns + 1 }),
      );
    } catch (error) {
      const after = now() - started;
      if (options.signal.aborted) {
        status = "cancelled";
      } else if (options.budget.maxSeconds > 0 && after >= options.budget.maxSeconds * 1000) {
        status = "time_budget";
      } else {
        status = "error";
      }
      summary =
        status === "error"
          ? `The CAD model failed: ${error instanceof Error ? error.message : "unknown error"}`
          : statusMessage(status, usage(status));
      trace.push(traceEvent("note", summary, { ok: false }));
      break;
    }

    turns += 1;
    promptTokens += reply.promptTokens;
    completionTokens += reply.completionTokens;
    costUsd += reply.costUsd;
    messages.push({
      role: "assistant",
      content: reply.content,
      tool_calls: reply.toolCalls.length ? reply.toolCalls : undefined,
    });

    const toolNames = reply.toolCalls.map((call) => call.function.name);
    trace.push(
      traceEvent(
        "model",
        toolNames.length
          ? `Model turn ${turns}: ${toolNames.join(", ")}`
          : `Model turn ${turns}: final answer`,
      ),
    );
    await emit({ type: "model", turn: turns, tools: toolNames });
    await emit({ type: "usage", usage: liveUsage() });
    await checkpoint();

    if (!reply.toolCalls.length) {
      summary = reply.content?.trim() || "The agent finished without a final message.";
      status = "done";
      break;
    }

    if (options.budget.maxCostUsd > 0 && costUsd >= options.budget.maxCostUsd) {
      status = "cost_budget";
      summary = statusMessage(status, usage(status));
      trace.push(traceEvent("note", summary));
      break;
    }
    if (options.budget.maxSeconds > 0 && now() - started >= options.budget.maxSeconds * 1000) {
      status = "time_budget";
      summary = statusMessage(status, usage(status));
      trace.push(traceEvent("note", summary));
      break;
    }
    if (options.signal.aborted) {
      status = "cancelled";
      summary = statusMessage(status, usage(status));
      trace.push(traceEvent("note", summary));
      break;
    }

    for (const call of reply.toolCalls) {
      if (options.signal.aborted) {
        status = "cancelled";
        break;
      }
      const toolBlock = resourceBlock(now() - started);
      if (toolBlock) {
        status = toolBlock;
        break;
      }
      const toolStarted = now();
      const toolRemaining =
        options.budget.maxSeconds > 0
          ? Math.max(1, options.budget.maxSeconds * 1000 - (now() - started))
          : null;
      const toolSignal =
        toolRemaining !== null
          ? AbortSignal.any([options.signal, AbortSignal.timeout(toolRemaining)])
          : options.signal;
      let result: BrepToolResult;
      await emit({
        type: "tool_start",
        tool: call.function.name,
        callId: call.id,
        args: call.function.arguments.slice(0, 2000),
      });
      try {
        const args = parseToolArguments(call.function.arguments);
        result = await options.executeTool(call.function.name, args, toolSignal);
      } catch (error) {
        result = {
          ok: false,
          summary: error instanceof Error ? error.message : "The tool failed.",
          result: { ok: false, error: error instanceof Error ? error.message : "The tool failed." },
        };
      }
      toolCalls += 1;
      trace.push(
        traceEvent("tool", result.summary, {
          tool: call.function.name,
          ok: result.ok,
          durationMs: Math.max(0, now() - toolStarted),
          detail: call.function.arguments.slice(0, 800),
        }),
      );
      messages.push({
        role: "tool",
        tool_call_id: call.id,
        name: call.function.name,
        content: JSON.stringify(result.result),
      });
      await emit({
        type: "tool_result",
        tool: call.function.name,
        ok: result.ok,
        summary: result.summary,
        durationMs: Math.max(0, now() - toolStarted),
      });
      await emit({ type: "usage", usage: liveUsage() });
      await checkpoint();
      if (options.signal.aborted) {
        status = "cancelled";
        break;
      }
    }

    if (status !== "done") {
      summary = statusMessage(status, usage(status));
      trace.push(traceEvent("note", summary));
      break;
    }
  }

  if (status !== "done") {
    await emit({ type: "note", summary: summary || statusMessage(status, usage(status)) });
  }
  const finalUsage = usage(status);
  await checkpoint();
  return {
    messages,
    summary: summary || "The agent finished.",
    trace,
    usage: finalUsage,
    status,
  };
}

const TOOL_SYSTEM = `You are Cadgo's real CAD engineer with live B-Rep tools. You decide whether to inspect, measure, edit, rebuild, ask the user or finish. Do not follow a fixed tool sequence.

RULES
- All dimensions are millimetres. Z is up. The first assembly body is fixed.
- Use read_state when you need the current timeline, source, latest build or assets.
- Use inspect_assembly to measure the latest built STEP. Never claim a model is valid without a rebuild result that says valid=true.
- Use inspect_body_topology for real face/edge IDs, body-local points, normals, axes and secondary frame directions. This is required for picked face/edge/frame mates.
- Use edit_features with the COMPLETE timeline. Use edit_mates with the COMPLETE mates array. Use edit_script only when the feature timeline cannot express the change.
- Edits do not build. Call rebuild after an edit, then inspect if measurements matter. Use tool errors to revise your own attempt.
- Preserve unrelated features, feature ids and picked anchors. If a body's shape, dimensions or file changes, picked anchors on that body are stale; re-pick them or ask.
- Do not delete user work or claim manufacturing/tolerance certification.
- If the request is ambiguous or blocked by a missing decision, ask one specific question and finish without guessing.
- Stay inside the visible budget in the user message.
- Final answer: concise prose describing what changed, what was measured, what is still unresolved. Do not return a JSON envelope.

FEATURE REFERENCE
- sketch: mode rectangle|circle, width, depth, height, corner_radius, diameter, x, y, z, operation add|cut.
- constrained_sketch: points JSON, constraints JSON, lengths JSON, corner_radius, holes JSON, height, operation.
- sketch_entities: loops JSON, constraints JSON, height, operation. Loop role can be outer, hole or construction; construction loops are solved but excluded from the solid and may be open reference lines or closed reference loops.
- box: width, depth, height, x, y, z, operation.
- cylinder: diameter, height, x, y, z, operation.
- shell: thickness, open_face top|bottom|both|none.
- revolve: profile_width, profile_height, offset, angle, operation.
- pattern: mode linear|circular, count, spacing_x, spacing_y, angle.
- feature_pattern: target (earlier feature id), mode linear|circular, count (total including seed), spacing_x, spacing_y, angle. Repeats only that operation, not the current whole part.
- subassembly: group_id, parent_id. Nested assembly group; blank parent_id is a root group.
- body: body_id, shape box|cylinder|step, width, depth, height, bore, file, x, y, z, group. group optionally assigns the body to a subassembly.
- mates: mates JSON string. Named anchor {"body":"id","anchor":"axis|top|bottom|left|right|front|back"}; picked planar face {"body":"id","face":{"id":"face-2","kind":"plane","point":[x,y,z],"normal":[x,y,z],"secondary":[x,y,z]}}; picked cylindrical face uses axis+radius; picked edge uses point+direction. Frame mates align origin+normal+secondary and solve all six degrees of freedom. Slider mates lock two axes and set a limited axial offset; revolute mates lock two axes and set a limited angle in degrees; distance/slider/revolute mates accept optional min/max. A mate may also have an optional group string scoping it to a subassembly; at least one endpoint must be in that group subtree. The mates feature may have a motion JSON string {"drivers":[{"mateIndex":0,"from":-60,"to":60,"period":6}],"playing":true}; the legacy single-driver shape is accepted. Preserve picked anchors exactly.
- assembly: two-body preset. hole_pattern, fillet, chamfer, import_base remain supported.
- If you add a feature, use the same values shape as the current timeline. The server validates every edit.

BUDGET
- The user message states maxSeconds, maxTurns and maxCostUsd. Work efficiently, but the model decides when to inspect, build, revise or stop.`;

function historyText(project: BrepProject): string {
  return project.chat
    .slice(-10)
    .map((message) => `${message.role === "user" ? "USER" : "CADGO"}: ${message.text}`)
    .join("\n");
}

function contextFor(project: BrepProject, message: string, budget: BrepAgentBudget, assets: string[]): string {
  return [
    `PROJECT: ${project.name}`,
    `MODE: ${project.features?.length ? "editable feature timeline" : "build123d script"}`,
    `BUDGET: ${budget.maxSeconds === 0 ? "unlimited" : `${budget.maxSeconds}s`} time · ${budget.maxTurns === 0 ? "unlimited" : `${budget.maxTurns} model turns`} · ${budget.maxCostUsd === 0 ? "unlimited" : `$${budget.maxCostUsd.toFixed(2)}`} cost`,
    `ASSETS: ${assets.length ? assets.join(", ") : "none"}`,
    project.features?.length ? `CURRENT FEATURE TIMELINE:\n${JSON.stringify(project.features, null, 2)}` : "",
    `CURRENT PARAMETERS: ${JSON.stringify(project.parameters)}`,
    project.latest
      ? `LATEST BUILD: v${project.latest.version} · ${project.latest.metrics.dimensions.x} × ${project.latest.metrics.dimensions.y} × ${project.latest.metrics.dimensions.z} mm · ${project.latest.metrics.faces} faces · valid=${project.latest.validation.valid}`
      : "LATEST BUILD: none",
    project.lastError ? `LAST BUILD ERROR:\n${project.lastError}` : "",
    project.features?.length ? "" : `CURRENT SCRIPT:\n${project.source}`,
    historyText(project) ? `RECENT CONVERSATION:\n${historyText(project)}` : "",
    `USER REQUEST:\n${message}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

type ModelUsage = {
  prompt_tokens?: number;
  completion_tokens?: number;
  cost?: number;
  opencode?: { list_cost?: number };
};

type ModelStreamPayload = {
  choices?: Array<{
    finish_reason?: string;
    delta?: {
      content?: string | null;
      tool_calls?: Array<{
        index?: number;
        id?: string;
        function?: { name?: string; arguments?: string };
      }>;
    };
    message?: {
      content?: string | null;
      tool_calls?: ChatToolCall[];
    };
  }>;
  usage?: ModelUsage;
  error?: { message?: string };
};

function modelReply(payload: ModelStreamPayload): ModelReply {
  const choice = payload.choices?.[0];
  if (!choice?.message) throw new Error("The CAD model returned no message.");
  const toolCalls = choice.message.tool_calls ?? [];
  if (choice.finish_reason === "length" && !toolCalls.length) {
    throw new Error("The model ran out of output room before finishing.");
  }
  return {
    content: choice.message.content ?? null,
    toolCalls,
    promptTokens: Number(payload.usage?.prompt_tokens ?? 0),
    completionTokens: Number(payload.usage?.completion_tokens ?? 0),
    costUsd: Number(payload.usage?.opencode?.list_cost ?? payload.usage?.cost ?? 0),
    finishReason: choice.finish_reason,
  };
}

async function callModel(
  messages: ChatMessage[],
  signal: AbortSignal,
  remainingMs: number | null,
  onToken?: (text: string) => void | Promise<void>,
): Promise<ModelReply> {
  if (!API_KEY) throw new Error("OPENCODE_GO_API_KEY is not set on the server.");
  const timeout =
    remainingMs !== null && remainingMs > 0
      ? AbortSignal.timeout(Math.max(1, Math.floor(remainingMs)))
      : null;
  const effectiveSignal = timeout ? AbortSignal.any([signal, timeout]) : signal;
  const response = await fetch(`${BASE_URL}/chat/completions`, {
    method: "POST",
    signal: effectiveSignal,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${API_KEY}`,
      "x-opencode-session": "cadgo-brep-tool-loop",
      "x-opencode-client": "cadgo-brep",
      "User-Agent": "cadgo-brep/0.1",
    },
    body: JSON.stringify({
      model: MODEL,
      messages,
      tools: BREP_AGENT_TOOLS,
      tool_choice: "auto",
      thinking: { type: "enabled" },
      temperature: 0.2,
      max_tokens: 16_000,
      stream: true,
      stream_options: { include_usage: true },
    }),
  });
  if (!response.ok) {
    const text = await response.text();
    let message = `The CAD model failed (${response.status}).`;
    try {
      const payload = JSON.parse(text) as ModelStreamPayload;
      if (payload.error?.message) message = payload.error.message;
    } catch {
      // Keep the status message.
    }
    throw new Error(message);
  }
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("text/event-stream") || !response.body) {
    const payload = JSON.parse(await response.text()) as ModelStreamPayload;
    return modelReply(payload);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let content = "";
  let finishReason: string | undefined;
  let usage: ModelUsage | undefined;
  const toolCalls = new Map<number, { id: string; name: string; arguments: string }>();

  const consume = async (payload: ModelStreamPayload) => {
    if (payload.error?.message) throw new Error(payload.error.message);
    if (payload.usage) usage = payload.usage;
    const choice = payload.choices?.[0];
    if (!choice) return;
    if (choice.finish_reason) finishReason = choice.finish_reason;
    const delta = choice.delta;
    if (delta?.content) {
      content += delta.content;
      await onToken?.(delta.content);
    }
    for (const [fallbackIndex, call] of (delta?.tool_calls ?? []).entries()) {
      const index = Number.isInteger(call.index) ? call.index! : fallbackIndex;
      const entry = toolCalls.get(index) ?? { id: "", name: "", arguments: "" };
      if (call.id) entry.id = call.id;
      if (call.function?.name) entry.name += call.function.name;
      if (call.function?.arguments) entry.arguments += call.function.arguments;
      toolCalls.set(index, entry);
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (value) buffer += decoder.decode(value, { stream: true });
    let newline = buffer.indexOf("\n");
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line.startsWith("data:")) {
        const data = line.slice(5).trim();
        if (data === "[DONE]") {
          newline = -1;
          buffer = "";
          break;
        }
        if (data) {
          let payload: ModelStreamPayload;
          try {
            payload = JSON.parse(data) as ModelStreamPayload;
          } catch {
            throw new Error("The CAD model stream returned malformed JSON.");
          }
          await consume(payload);
        }
      }
      newline = buffer.indexOf("\n");
    }
    if (done) break;
  }

  const calls = [...toolCalls.entries()]
    .sort((left, right) => left[0] - right[0])
    .map(([index, entry], position) => ({
      id: entry.id || `call-${index}-${position}`,
      type: "function" as const,
      function: { name: entry.name, arguments: entry.arguments },
    }));
  if (finishReason === "length" && !calls.length) {
    throw new Error("The model ran out of output room before finishing.");
  }
  if (!content && !calls.length) {
    throw new Error("The CAD model stream ended without content or tool calls.");
  }
  return {
    content: content || null,
    toolCalls: calls,
    promptTokens: Number(usage?.prompt_tokens ?? 0),
    completionTokens: Number(usage?.completion_tokens ?? 0),
    costUsd: Number(usage?.opencode?.list_cost ?? usage?.cost ?? 0),
    finishReason,
  };
}

export async function runBrepAgent(
  project: BrepProject,
  message: string,
  budget: BrepAgentBudget,
  signal: AbortSignal,
  onEvent?: (event: BrepAgentStreamEvent) => void | Promise<void>,
  options: BrepAgentRunOptions = {},
): Promise<BrepAgentRun> {
  const assets = (await listBrepAssets(project.id).catch(() => [])).map((asset) => asset.name);
  const messages: ChatMessage[] = options.resume?.messages.length
    ? options.resume.messages
    : [
        { role: "system", content: TOOL_SYSTEM },
        { role: "user", content: contextFor(project, message, budget, assets) },
      ];
  const result = await runAgentLoop({
    messages,
    budget,
    signal,
    callModel,
    executeTool: (name, args, toolSignal) => executeBrepTool(name, args, project, toolSignal),
    now: () => Date.now(),
    onEvent,
    onCheckpoint: options.onCheckpoint,
    initial: options.resume,
  });
  const assistant: BrepChatMessage = {
    id: randomUUID(),
    role: "assistant",
    text: result.summary,
    at: new Date().toISOString(),
    trace: result.trace,
    usage: result.usage,
    status: result.status,
  };
  project.chat = [...project.chat, assistant].slice(-40);
  project.updatedAt = new Date().toISOString();
  await saveBrepProject(project);
  return {
    project,
    summary: result.summary,
    trace: result.trace,
    usage: result.usage,
    status: result.status,
  };
}
