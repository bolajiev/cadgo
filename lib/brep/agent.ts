import { jsonrepair } from "jsonrepair";
import { z } from "zod";
import { BrepError } from "./engine";
import { validateBrepSource } from "./validate";
import type { BrepProject } from "./types";

const BASE_URL = process.env.OPENCODE_GO_BASE_URL ?? "https://opencode.ai/zen/go/v1";
const MODEL = process.env.OPENCODE_GO_DESIGN_MODEL ?? "deepseek-v4.1-flash";
const API_KEY = process.env.OPENCODE_GO_API_KEY ?? "";

const sourceSchema = z.object({
  source: z.string().min(20).max(120_000),
  summary: z.string().min(1).max(2000).default("Updated the B-Rep script."),
});

const SYSTEM = `You are Cadgo's real CAD engineer. You write and edit build123d 0.10 Python scripts that run on OpenCascade and produce STEP and GLB files.

Return exactly one JSON object:
{
  "source": "complete build123d Python script",
  "summary": "one to three sentences for the user"
}

RULES
- CURRENT PARAMETERS are authoritative. The current script may still contain older literal defaults. If the user says "20 mm wider", apply that to the CURRENT parameter value, write the new value into the script, and state the old/new values in the summary.
- The script must be complete and runnable with build123d star-imported by the runner.
- Define every driving dimension as a numeric top-level parameter. Add a comment range like # [20:120] when useful. Derive intermediate values from those parameters.
- Use millimetres. Z is up.
- Finish with exactly one show_object(part) or show_assembly(parts).
- Use robust build123d primitives and operations: Box, Cylinder, extrude, fillet, chamfer, holes, booleans.
- Fillet only selected edges with a radius that is safe for the current dimensions; never fillet every edge blindly.
- No imports except build123d and math. No os, sys, subprocess, open, eval, exec, network, files, or external assets.
- Do not use a placeholder box if the request describes a real part. Build the actual geometric intent.
- If the current script already works, preserve its valid structure and make the smallest correct change.
- If the request is ambiguous about a dimension, choose a sensible engineering default and mention it in the summary. Do not invent a standard or certification.
- Do not claim manufacturing, tolerance or physics validation. The B-Rep kernel will validate the solid.
- The script is executed on a private VPS. It must be deterministic and finish quickly.

EXAMPLE
source:
width = 60.0  # [30:160]
depth = 40.0
thickness = 6.0
corner_radius = 6.0
hole_diameter = 4.5
hole_inset = 8.0
plate = Box(width, depth, thickness)
plate = fillet(plate.edges().filter_by(Axis.Z), radius=corner_radius)
for x in (-width / 2 + hole_inset, width / 2 - hole_inset):
    for y in (-depth / 2 + hole_inset, depth / 2 - hole_inset):
        plate = plate - Cylinder(radius=hole_diameter / 2, height=thickness + 2).located(Location((x, y, 0)))
show_object(plate)`;

function parseJson(text: string) {
  const clean = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
  const start = clean.indexOf("{");
  const end = clean.lastIndexOf("}");
  if (start < 0 || end <= start) throw new BrepError(502, "The CAD model returned no JSON.");
  const raw = clean.slice(start, end + 1);
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return JSON.parse(jsonrepair(raw)) as unknown;
  }
}

function historyText(project: BrepProject): string {
  return project.chat
    .slice(-10)
    .map((message) => `${message.role === "user" ? "USER" : "CADGO"}: ${message.text}`)
    .join("\n");
}

export async function generateBrepSource(
  project: BrepProject,
  message: string,
  signal?: AbortSignal,
): Promise<{ source: string; summary: string }> {
  if (!API_KEY) throw new BrepError(503, "OPENCODE_GO_API_KEY is not set on the server.");
  const context = [
    `PROJECT: ${project.name}`,
    `CURRENT PARAMETERS: ${JSON.stringify(project.parameters)}`,
    project.lastError ? `LAST BUILD ERROR:\n${project.lastError}` : "",
    `CURRENT SCRIPT:\n${project.source}`,
    historyText(project) ? `RECENT CONVERSATION:\n${historyText(project)}` : "",
    `USER REQUEST:\n${message}`,
    "Return the complete revised script as JSON now.",
  ]
    .filter(Boolean)
    .join("\n\n");
  let response: Response;
  try {
    response = await fetch(`${BASE_URL}/chat/completions`, {
      method: "POST",
      signal,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${API_KEY}`,
        "x-opencode-session": "cadgo-brep-agent",
        "x-opencode-client": "cadgo-brep",
        "User-Agent": "cadgo-brep/0.1",
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          { role: "system", content: SYSTEM },
          { role: "user", content: context },
        ],
        thinking: { type: "enabled" },
        temperature: 0.2,
        max_tokens: 16_000,
      }),
    });
  } catch (error) {
    throw new BrepError(
      502,
      `The CAD model could not be reached: ${error instanceof Error ? error.message : "network error"}`,
    );
  }
  const text = await response.text();
  let payload: {
    choices?: { finish_reason?: string; message?: { content?: string } }[];
    error?: { message?: string };
  };
  try {
    payload = JSON.parse(text) as typeof payload;
  } catch {
    throw new BrepError(502, `The CAD model returned an unreadable response (${response.status}).`);
  }
  if (!response.ok) {
    throw new BrepError(response.status === 401 ? 503 : 502, payload.error?.message ?? "The CAD model failed.");
  }
  const choice = payload.choices?.[0];
  if (!choice) throw new BrepError(502, "The CAD model returned no result.");
  if (choice.finish_reason === "length") {
    throw new BrepError(422, "The generated script ran out of room. Ask for a smaller change.");
  }
  const parsedRaw = parseJson(choice.message?.content ?? "");
  let parsed: { source: string; summary: string };
  try {
    parsed = sourceSchema.parse(parsedRaw);
  } catch {
    throw new BrepError(422, "The CAD model returned an invalid script envelope. Ask for a smaller change.");
  }
  const validation = validateBrepSource(parsed.source);
  if (!validation.ok) {
    throw new BrepError(422, `The AI returned a script that failed safety validation: ${validation.error}`);
  }
  return { source: parsed.source, summary: parsed.summary };
}
