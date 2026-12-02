import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { promisify } from "node:util";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { bodyFromValues, parseMates, type AssemblyBody } from "./mates";
import { readSubassemblies } from "./subassemblies";
import type {
  BrepAssemblyNode,
  BrepBuild,
  BrepCollisionPair,
  BrepCollisionReport,
  BrepCollisionStatus,
  BrepMetrics,
  BrepProject,
} from "./types";

const execFileAsync = promisify(execFile);

export const AGENTCAD_BIN =
  process.env.CADGO_AGENTCAD_BIN?.trim() || "/root/cad/.venv/bin/agentcad";
const BUILD_TIMEOUT_MS = Number(process.env.CADGO_BREP_TIMEOUT_MS ?? 120_000);
const MAX_HISTORY = 10;
const KEEP_VERSIONS = 8;

export class BrepError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = "BrepError";
  }
}

export function brepEnabled(): boolean {
  if (process.env.CADGO_BREP === "off") return false;
  return !process.env.VERCEL;
}

export function brepRoot(): string {
  return path.resolve(
    /* turbopackIgnore: true */ process.env.CADGO_BREP_DIR?.trim() ||
      path.join(process.cwd(), ".data", "brep"),
  );
}

export function isBrepId(id: string): boolean {
  return /^brep-[a-f0-9]{8}$/.test(id);
}

export const DEFAULT_BREP_SOURCE = `# Cadgo B-Rep starter — parametric mounting bracket
# OpenCascade / build123d. All driving dimensions are named parameters.
# [Plate]
width = 60.0  # [30:160]
depth = 40.0  # [20:120]
thickness = 6.0  # [2:20]
corner_radius = 6.0  # [1:15]
# [Mounting]
hole_diameter = 4.5  # [2:10]
hole_inset = 8.0  # [4:20]

plate = Box(width, depth, thickness)
plate = fillet(plate.edges().filter_by(Axis.Z), radius=corner_radius)
for x in (-width / 2 + hole_inset, width / 2 - hole_inset):
    for y in (-depth / 2 + hole_inset, depth / 2 - hole_inset):
        plate = plate - Cylinder(
            radius=hole_diameter / 2,
            height=thickness + 2,
        ).located(Location((x, y, 0)))
show_object(plate)
`;

function atomic(file: string, data: string): Promise<void> {
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
  return writeFile(temporary, data, { encoding: "utf8", mode: 0o600 }).then(() => rename(temporary, file));
}

export async function readProjectFile(file: string): Promise<BrepProject | null> {
  try {
    const parsed = JSON.parse(await readFile(file, "utf8")) as BrepProject;
    if (!parsed || typeof parsed.id !== "string" || !isBrepId(parsed.id)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function writeProjectFile(file: string, project: BrepProject): Promise<void> {
  await atomic(file, JSON.stringify(project, null, 2));
}

function parseJsonLine(stdout: string): Record<string, unknown> {
  const lines = stdout.trim().split(/\r?\n/);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index].trim();
    if (!line.startsWith("{")) continue;
    try {
      return JSON.parse(line) as Record<string, unknown>;
    } catch {
      // Keep looking: agentcad can print progress lines before its JSON report.
    }
  }
  const start = stdout.indexOf("{");
  const end = stdout.lastIndexOf("}");
  if (start >= 0 && end > start) {
    return JSON.parse(stdout.slice(start, end + 1)) as Record<string, unknown>;
  }
  throw new Error("agentcad returned no JSON report.");
}

function metricsFrom(result: Record<string, unknown>): BrepMetrics {
  const metrics = (result.metrics ?? {}) as Record<string, unknown>;
  const dimensions = (metrics.dimensions ?? {}) as Record<string, number>;
  const validation = (result.validation ?? {}) as Record<string, unknown>;
  const mesh = ((validation.layers ?? {}) as Record<string, unknown>)?.mesh_manifold as
    | Record<string, unknown>
    | undefined;
  return {
    dimensions: {
      x: Number(dimensions.x ?? 0),
      y: Number(dimensions.y ?? 0),
      z: Number(dimensions.z ?? 0),
    },
    volume: Number(metrics.volume ?? 0),
    surfaceArea: Number(metrics.surface_area ?? 0),
    faces: Number(metrics.face_count ?? 0),
    edges: Number(metrics.edge_count ?? 0),
    triangles: Number(mesh?.triangle_count ?? 0),
    valid: Boolean(metrics.is_valid ?? validation.is_valid ?? false),
  };
}

function validationFrom(result: Record<string, unknown>) {
  const validation = (result.validation ?? {}) as Record<string, unknown>;
  const layers = (validation.layers ?? {}) as Record<string, Record<string, unknown>>;
  const failures = Object.entries(layers)
    .filter(([, layer]) => layer && layer.status && layer.status !== "pass")
    .map(([name, layer]) => `${name}: ${String(layer.message ?? layer.status)}`);
  return {
    valid: Boolean(validation.is_valid ?? false),
    profile: String(validation.profile ?? "deliverable"),
    message: String(validation.message ?? result.message ?? "B-Rep build completed."),
    failures,
  };
}

const COLLISION_TIMEOUT_MS = 60_000;
const BREP_PYTHON =
  process.env.CADGO_BREP_PYTHON?.trim() || "/root/cad/.venv/bin/python";
const COLLISION_SCRIPT = path.join(process.cwd(), "scripts", "brep_collisions.py");
const NESTED_STEP_SCRIPT = path.join(process.cwd(), "scripts", "brep_nested_step.py");

async function checkBrepCollisions(
  projectDir: string,
  stepRelative: string,
  features: BrepProject["features"],
): Promise<BrepCollisionReport | undefined> {
  if (!features?.length) return undefined;
  const bodyFeatures = features.filter((feature) => feature.kind === "body");
  if (bodyFeatures.length < 2) return undefined;
  const matesFeature = features.find((feature) => feature.kind === "mates");
  if (!matesFeature) return undefined;
  const bodies = bodyFeatures
    .map((feature) => bodyFromValues(String(feature.values.body_id ?? ""), feature.values))
    .filter((body): body is AssemblyBody => Boolean(body));
  if (bodies.length !== bodyFeatures.length) {
    return {
      source: "opencascade",
      checked: false,
      solidCount: 0,
      ignoredPairs: [],
      collisions: 0,
      touching: 0,
      pairs: [],
      error: "An assembly body is invalid, so interference was not checked.",
    };
  }
  const mates = parseMates(matesFeature.values.mates, bodies);
  if (!mates) {
    return {
      source: "opencascade",
      checked: false,
      solidCount: 0,
      ignoredPairs: [],
      collisions: 0,
      touching: 0,
      pairs: [],
      error: "The mates JSON is invalid, so interference was not checked.",
    };
  }
  const stepPath = path.resolve(projectDir, stepRelative);
  if (!existsSync(stepPath) || !existsSync(COLLISION_SCRIPT) || !existsSync(BREP_PYTHON)) {
    return {
      source: "opencascade",
      checked: false,
      solidCount: bodies.length,
      ignoredPairs: [],
      collisions: 0,
      touching: 0,
      pairs: [],
      error: "The OpenCascade interference checker is unavailable.",
    };
  }
  const indices = new Map(bodies.map((body, index) => [body.id, index]));
  const ignoredIndices = new Set<string>();
  const ignoredPairs: [string, string][] = [];
  for (const mate of mates) {
    const a = indices.get(mate.a.body);
    const b = indices.get(mate.b.body);
    if (a === undefined || b === undefined) continue;
    ignoredIndices.add(a < b ? `${a}:${b}` : `${b}:${a}`);
    ignoredPairs.push([mate.a.body, mate.b.body]);
  }
  try {
    const { stdout } = await execFileAsync(
      BREP_PYTHON,
      [
        COLLISION_SCRIPT,
        stepPath,
        "--ignore",
        [...ignoredIndices].join(","),
        "--tolerance",
        "0.01",
        "--volume-tolerance",
        "0.001",
      ],
      { timeout: COLLISION_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 },
    );
    const lines = stdout.trim().split(/\r?\n/);
    const raw = JSON.parse(lines[lines.length - 1]) as {
      ok?: boolean;
      solidCount?: number;
      collisions?: number;
      touching?: number;
      pairs?: Array<{
        a: number;
        b: number;
        distance: number;
        overlap: number;
        status: string;
      }>;
      error?: string;
    };
    if (!raw.ok) {
      return {
        source: "opencascade",
        checked: false,
        solidCount: bodies.length,
        ignoredPairs,
        collisions: 0,
        touching: 0,
        pairs: [],
        error: raw.error ?? "The interference checker failed.",
      };
    }
    const pairs: BrepCollisionPair[] = (raw.pairs ?? []).map((pair) => {
      const status: BrepCollisionStatus =
        pair.status === "collision" || pair.status === "touching" ? pair.status : "clear";
      return {
        a: bodies[pair.a]?.id ?? String(pair.a),
        b: bodies[pair.b]?.id ?? String(pair.b),
        aIndex: pair.a,
        bIndex: pair.b,
        distance: Number(pair.distance ?? 0),
        overlap: Number(pair.overlap ?? 0),
        status,
      };
    });
    return {
      source: "opencascade",
      checked: true,
      solidCount: Number(raw.solidCount ?? bodies.length),
      ignoredPairs,
      collisions: pairs.filter((pair) => pair.status === "collision").length,
      touching: pairs.filter((pair) => pair.status === "touching").length,
      pairs,
    };
  } catch (error) {
    return {
      source: "opencascade",
      checked: false,
      solidCount: bodies.length,
      ignoredPairs,
      collisions: 0,
      touching: 0,
      pairs: [],
      error: error instanceof Error ? error.message : "The interference checker failed.",
    };
  }
}

type NestedStepResult = {
  nestedStep?: string;
  nestedHierarchy?: BrepAssemblyNode[];
  nestedStepError?: string;
};

async function exportNestedAssembly(
  projectDir: string,
  stepRelative: string,
  features: BrepProject["features"],
  name: string,
): Promise<NestedStepResult> {
  if (!features?.length) return {};
  const groups = readSubassemblies(features);
  if (!groups?.length) return {};
  const bodyFeatures = features.filter((feature) => feature.kind === "body");
  if (!bodyFeatures.length) return {};
  if (!existsSync(NESTED_STEP_SCRIPT) || !existsSync(BREP_PYTHON)) {
    return { nestedStepError: "The nested STEP exporter is unavailable." };
  }
  const specPath = path.join(projectDir, "nested-assembly.json");
  const stepPath = path.resolve(projectDir, stepRelative);
  const outputRelative = path.join(path.dirname(stepRelative), "output_assembly.step");
  const outputPath = path.resolve(projectDir, outputRelative);
  const spec = {
    name,
    groups: groups.map((group) => ({ id: group.id, name: group.name, parent: group.parent })),
    bodies: bodyFeatures.map((feature) => ({
      id: String(feature.values.body_id ?? ""),
      name: feature.name,
      group: String(feature.values.group ?? ""),
    })),
  };
  if (!existsSync(stepPath)) {
    return { nestedStepError: "The solved STEP is missing, so the nested assembly was not written." };
  }
  try {
    await writeFile(specPath, JSON.stringify(spec, null, 2), { encoding: "utf8", mode: 0o600 });
    const { stdout } = await execFileAsync(
      BREP_PYTHON,
      [NESTED_STEP_SCRIPT, "--step", stepPath, "--output", outputPath, "--spec", specPath],
      { timeout: COLLISION_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 },
    );
    const lines = stdout.trim().split(/\r?\n/);
    const raw = JSON.parse(lines[lines.length - 1]) as {
      ok?: boolean;
      hierarchy?: Array<{ name?: string; depth?: number }>;
      error?: string;
    };
    if (!raw.ok) {
      return { nestedStepError: raw.error ?? "The nested STEP export failed." };
    }
    return {
      nestedStep: outputRelative,
      nestedHierarchy: (raw.hierarchy ?? []).map((node) => ({
        name: String(node.name ?? ""),
        depth: Number(node.depth ?? 0),
      })),
    };
  } catch (error) {
    return {
      nestedStepError:
        error instanceof Error ? error.message : "The nested STEP export failed.",
    };
  }
}

export type BuildResult =
  | { ok: true; build: BrepBuild; project: BrepProject }
  | { ok: false; error: string; project: BrepProject };

export async function initBrepProject(projectDir: string, id: string): Promise<void> {
  await mkdir(projectDir, { recursive: true, mode: 0o700 });
  try {
    await readFile(path.join(projectDir, "agentcad.json"), "utf8");
    return;
  } catch {
    // Initialize the build123d project once.
  }
  try {
    await execFileAsync(AGENTCAD_BIN, ["init", "--name", id, "--no-agent-setup"], {
      cwd: projectDir,
      timeout: BUILD_TIMEOUT_MS,
      maxBuffer: 2 * 1024 * 1024,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "agentcad init failed";
    throw new BrepError(500, `Could not initialize the B-Rep kernel: ${message}`);
  }
}

export async function runBrepBuild(
  project: BrepProject,
  projectDir: string,
  source: string,
  parameters: Record<string, number>,
  signal?: AbortSignal,
): Promise<BuildResult> {
  await initBrepProject(projectDir, project.id);
  await writeFile(path.join(projectDir, "model.py"), source, { encoding: "utf8", mode: 0o600 });
  const label = `ui-${Date.now().toString(36)}`;
  const args = [
    "run",
    "model.py",
    "--label",
    label,
    "--export",
    "glb,stl",
    "--no-preview",
    "--no-diff",
    "--no-view",
    "--no-daemon",
  ];

  const started = Date.now();
  let stdout = "";
  let stderr = "";
  try {
    const result = await execFileAsync(AGENTCAD_BIN, args, {
      cwd: projectDir,
      timeout: BUILD_TIMEOUT_MS,
      maxBuffer: 8 * 1024 * 1024,
      signal,
    });
    stdout = result.stdout;
    stderr = result.stderr;
  } catch (error) {
    const failure = error as { stdout?: string; stderr?: string; message?: string };
    stdout = failure.stdout ?? "";
    stderr = failure.stderr ?? "";
    let message = failure.message ?? "B-Rep build timed out or failed.";
    if (signal?.aborted) message = "B-Rep build cancelled.";
    try {
      const report = parseJsonLine(stdout);
      if (typeof report.error === "string" && report.error.trim()) message = report.error;
    } catch {
      const tail = stderr.trim().split(/\r?\n/).slice(-6).join("\n");
      if (tail) message = `${message}\n${tail}`;
    }
    project.source = source;
    project.parameters = parameters;
    project.lastError = message;
    project.updatedAt = new Date().toISOString();
    await writeProjectFile(path.join(projectDir, "project.json"), project);
    return { ok: false, error: message, project };
  }

  let result: Record<string, unknown>;
  try {
    result = parseJsonLine(stdout);
  } catch {
    project.source = source;
    project.parameters = parameters;
    project.lastError = "The B-Rep kernel returned no machine-readable result.";
    project.updatedAt = new Date().toISOString();
    await writeProjectFile(path.join(projectDir, "project.json"), project);
    return { ok: false, error: project.lastError, project };
  }

  if (result.status !== "success" || !result.outputs) {
    const message =
      String(
        (result.error as { message?: string } | undefined)?.message ??
          result.message ??
          "The B-Rep build failed.",
      ) || "The B-Rep build failed.";
    project.source = source;
    project.parameters = parameters;
    project.lastError = `${message}${stderr ? `\n${stderr.slice(-1200)}` : ""}`;
    project.updatedAt = new Date().toISOString();
    await writeProjectFile(path.join(projectDir, "project.json"), project);
    return { ok: false, error: project.lastError, project };
  }

  const outputs = result.outputs as Record<string, string>;
  const metrics = metricsFrom(result);
  const validation = validationFrom(result);
  const collisions = await checkBrepCollisions(projectDir, outputs.step, project.features);
  const nested = await exportNestedAssembly(projectDir, outputs.step, project.features, project.name);
  const build: BrepBuild = {
    version: Number(result.version ?? 0),
    label: String(result.label ?? label),
    builtAt: new Date().toISOString(),
    durationMs: Date.now() - started,
    step: outputs.step,
    glb: outputs.glb,
    stl: outputs.stl,
    metrics,
    validation,
    collisions,
    ...nested,
  };
  project.source = source;
  project.parameters = parameters;
  project.latest = build;
  project.history = [build, ...project.history.filter((item) => item.label !== build.label)].slice(0, MAX_HISTORY);
  project.lastError = undefined;
  project.updatedAt = build.builtAt;
  await writeProjectFile(path.join(projectDir, "project.json"), project);
  await pruneVersions(projectDir);
  return { ok: true, build, project };
}

async function pruneVersions(projectDir: string): Promise<void> {
  try {
    const entries = await readdir(projectDir);
    const versions = entries
      .map((entry) => ({ entry, version: Number(/^v(\d+)_/.exec(entry)?.[1] ?? 0) }))
      .filter((item) => item.version > 0)
      .sort((left, right) => right.version - left.version);
    for (const item of versions.slice(KEEP_VERSIONS)) {
      await rm(path.join(projectDir, item.entry), { recursive: true, force: true });
    }
  } catch {
    // Pruning is best-effort; the latest build is already saved.
  }
}

export function assetPath(projectDir: string, project: BrepProject, kind: string): string | null {
  if (!project.latest) return null;
  const relative =
    kind === "step"
      ? project.latest.step
      : kind === "assembly"
        ? project.latest.nestedStep
        : kind === "stl"
          ? project.latest.stl
          : project.latest.glb;
  if (!relative) return null;
  const resolved = path.resolve(projectDir, relative);
  if (!resolved.startsWith(path.resolve(projectDir) + path.sep)) return null;
  return resolved;
}
