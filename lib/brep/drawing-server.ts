import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { BrepError } from "./engine";
import { standardProjectionSpecs, type DrawingProjectionSpec, type DrawingProjections } from "./drawing";

const execFileAsync = promisify(execFile);
const PYTHON = process.env.CADGO_BREP_PYTHON?.trim() || "/root/cad/.venv/bin/python";
const SCRIPT = path.join(process.cwd(), "scripts", "brep_hlr.py");
const CACHE_MAX = 8;
const cache = new Map<string, DrawingProjections>();

function validate(raw: unknown, specs: DrawingProjectionSpec[]): DrawingProjections {
  if (!raw || typeof raw !== "object") throw new Error("The drawing projection returned no JSON.");
  const record = raw as Record<string, unknown>;
  if (
    (record.format !== "cadgo-hlr-v1" && record.format !== "cadgo-hlr-v2") ||
    !record.views ||
    typeof record.views !== "object"
  ) {
    throw new Error("The drawing projection returned an unknown format.");
  }
  const source = record.views as Record<string, unknown>;
  const views: DrawingProjections["views"] = {};
  for (const spec of specs) {
    const name = spec.key;
    const view = source[name];
    if (!view || typeof view !== "object") throw new Error(`The drawing projection is missing the ${name} view.`);
    const entry = view as Record<string, unknown>;
    if (!Array.isArray(entry.visible) || !Array.isArray(entry.hidden) || !entry.bounds || typeof entry.bounds !== "object") {
      throw new Error(`The ${name} projection is malformed.`);
    }
    if (entry.hatch !== undefined && !Array.isArray(entry.hatch)) {
      throw new Error(`The ${name} section hatch is malformed.`);
    }
    const bounds = entry.bounds as Record<string, unknown>;
    const read = (key: string) => Number(bounds[key]);
    const minX = read("minX");
    const maxX = read("maxX");
    const minY = read("minY");
    const maxY = read("maxY");
    const width = read("width");
    const height = read("height");
    if (![minX, maxX, minY, maxY, width, height].every(Number.isFinite)) {
      throw new Error(`The ${name} bounds are malformed.`);
    }
    views[name] = {
      visible: entry.visible as DrawingProjections["views"][string]["visible"],
      hidden: entry.hidden as DrawingProjections["views"][string]["hidden"],
      hatch: (entry.hatch ?? []) as DrawingProjections["views"][string]["hatch"],
      section: Boolean(spec.section),
      bounds: { minX, maxX, minY, maxY, width, height },
    };
  }
  return { format: "cadgo-hlr-v2", views };
}

export async function projectStepDrawing(
  stepPath: string,
  specs: DrawingProjectionSpec[] = standardProjectionSpecs(),
  signal?: AbortSignal,
): Promise<DrawingProjections> {
  const file = path.resolve(stepPath);
  const info = await stat(file).catch(() => null);
  if (!info) throw new BrepError(404, "The latest STEP file was not found.");
  const specJson = JSON.stringify(specs);
  const key = `${file}|${info.mtimeMs}|${info.size}|${specJson}`;
  const cached = cache.get(key);
  if (cached) return cached;
  try {
    const { stdout } = await execFileAsync(PYTHON, [SCRIPT, file, specJson], {
      cwd: process.cwd(),
      timeout: 120_000,
      maxBuffer: 32 * 1024 * 1024,
      signal,
    });
    const parsed = JSON.parse(stdout) as unknown;
    const projections = validate(parsed, specs);
    if (cache.size >= CACHE_MAX) {
      const oldest = cache.keys().next().value;
      if (oldest) cache.delete(oldest);
    }
    cache.set(key, projections);
    return projections;
  } catch (error) {
    if (error instanceof BrepError) throw error;
    throw new BrepError(
      422,
      `Could not project the STEP drawing: ${error instanceof Error ? error.message : "unknown error"}`,
    );
  }
}
