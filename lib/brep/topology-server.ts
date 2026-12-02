import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { AGENTCAD_BIN, BrepError } from "./engine";
import { bodyFromValues, type AssemblyBody, type Vec3 } from "./mates";
import { projectDirectory } from "./storage";
import {
  bodyLocalTopology,
  type BodyTopology,
  type TopologyEdge,
  type TopologyFace,
  type TopologyResponse,
} from "./topology";
import type { BrepProject } from "./types";

const execFileAsync = promisify(execFile);
const MAX_MARKERS = 600;
const CACHE_MAX = 16;
const cache = new Map<string, BodyTopology>();

type PointRecord = { x: number; y: number; z: number };
type BboxRecord = { x: [number, number]; y: [number, number]; z: [number, number] };
type MeasureFace = {
  id: number | string;
  area?: number;
  centroid?: PointRecord;
  normal?: PointRecord;
  bbox?: BboxRecord;
};
type MeasureEdge = {
  id: number | string;
  length?: number;
  endpoints?: PointRecord[];
};
type FaceCluster = {
  kind?: string;
  axis?: string;
  radius?: number;
  ids?: Array<number | string>;
};
type EdgeCluster = {
  kind?: string;
  axis?: string;
  radius?: number;
  ids?: Array<number | string>;
};
type MeasureReport = {
  status?: string;
  features?: {
    solids?: Array<{ bbox?: BboxRecord }>;
    faces?: MeasureFace[];
    edges?: MeasureEdge[];
  };
  feature_summary?: {
    face_clusters?: FaceCluster[];
    edge_clusters?: EdgeCluster[];
  };
};

function axisVector(label: unknown): Vec3 | null {
  switch (String(label)) {
    case "+x":
      return [1, 0, 0];
    case "-x":
      return [-1, 0, 0];
    case "+y":
      return [0, 1, 0];
    case "-y":
      return [0, -1, 0];
    case "+z":
      return [0, 0, 1];
    case "-z":
      return [0, 0, -1];
    default:
      return null;
  }
}

function vector(value: PointRecord | undefined): Vec3 | null {
  if (!value) return null;
  const parsed: Vec3 = [Number(value.x), Number(value.y), Number(value.z)];
  return parsed.every((entry) => Number.isFinite(entry)) ? parsed : null;
}

function normalize(value: Vec3): Vec3 {
  const length = Math.hypot(value[0], value[1], value[2]);
  if (length < 1e-9) return [0, 0, 1];
  return [value[0] / length, value[1] / length, value[2] / length];
}

function subtract(value: Vec3, center: Vec3): Vec3 {
  return [value[0] - center[0], value[1] - center[1], value[2] - center[2]];
}

function secondaryFor(normal: Vec3, bbox: BboxRecord | undefined): Vec3 | undefined {
  if (!bbox) return undefined;
  const candidates: Array<{ axis: Vec3; extent: number }> = [
    { axis: [1, 0, 0] as Vec3, extent: Math.abs(bbox.x[1] - bbox.x[0]) },
    { axis: [0, 1, 0] as Vec3, extent: Math.abs(bbox.y[1] - bbox.y[0]) },
    { axis: [0, 0, 1] as Vec3, extent: Math.abs(bbox.z[1] - bbox.z[0]) },
  ]
    .filter((entry) => Math.abs(entry.axis[0] * normal[0] + entry.axis[1] * normal[1] + entry.axis[2] * normal[2]) < 0.9)
    .sort((left, right) => right.extent - left.extent);
  if (candidates.length) return candidates[0].axis;
  const helper: Vec3 = Math.abs(normal[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  return normalize([
    normal[1] * helper[2] - normal[2] * helper[1],
    normal[2] * helper[0] - normal[0] * helper[2],
    normal[0] * helper[1] - normal[1] * helper[0],
  ]);
}

function reportCenter(report: MeasureReport): Vec3 {
  const boxes = (report.features?.solids ?? [])
    .map((solid) => solid.bbox)
    .filter((bbox): bbox is BboxRecord => Boolean(bbox));
  if (!boxes.length) return [0, 0, 0];
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const bbox of boxes) {
    const axes: Array<[keyof BboxRecord, 0 | 1 | 2]> = [
      ["x", 0],
      ["y", 1],
      ["z", 2],
    ];
    for (const [key, index] of axes) {
      min[index] = Math.min(min[index], bbox[key][0]);
      max[index] = Math.max(max[index], bbox[key][1]);
    }
  }
  return [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
}

function parseReport(stdout: string): MeasureReport {
  const start = stdout.indexOf("{");
  const end = stdout.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("agentcad measure returned no topology JSON.");
  return JSON.parse(stdout.slice(start, end + 1)) as MeasureReport;
}

function measureToTopology(report: MeasureReport, bodyId: string): BodyTopology {
  const center = reportCenter(report);
  const facesById = new Map<number, FaceCluster>();
  for (const cluster of report.feature_summary?.face_clusters ?? []) {
    if (cluster.kind !== "cylindrical") continue;
    for (const id of cluster.ids ?? []) facesById.set(Number(id), cluster);
  }
  const lineEdges = new Set<number>();
  for (const cluster of report.feature_summary?.edge_clusters ?? []) {
    if (cluster.kind !== "line") continue;
    for (const id of cluster.ids ?? []) lineEdges.add(Number(id));
  }

  const faces: TopologyFace[] = [];
  for (const raw of report.features?.faces ?? []) {
    const id = Number(raw.id);
    if (!Number.isFinite(id)) continue;
    const point = vector(raw.centroid);
    if (!point) continue;
    const local = subtract(point, center);
    const cluster = facesById.get(id);
    if (cluster) {
      const axis = axisVector(cluster.axis);
      const radius = Number(cluster.radius);
      if (!axis || !(radius > 0)) continue;
      faces.push({
        id: `face-${id}`,
        kind: "cylinder",
        area: Number(raw.area ?? 0),
        point: local,
        axis,
        radius,
      });
    } else {
      const normal = vector(raw.normal);
      if (!normal) continue;
      faces.push({
        id: `face-${id}`,
        kind: "plane",
        area: Number(raw.area ?? 0),
        point: local,
        normal: normalize(normal),
        secondary: secondaryFor(normal, raw.bbox),
      });
    }
  }

  const edges: TopologyEdge[] = [];
  for (const raw of report.features?.edges ?? []) {
    const id = Number(raw.id);
    if (!Number.isFinite(id) || !lineEdges.has(id)) continue;
    const endpoints = raw.endpoints ?? [];
    if (endpoints.length < 2) continue;
    const start = vector(endpoints[0]);
    const end = vector(endpoints[1]);
    if (!start || !end) continue;
    const direction = normalize(subtract(end, start));
    if (Math.hypot(end[0] - start[0], end[1] - start[1], end[2] - start[2]) < 1e-9) continue;
    edges.push({
      id: `edge-${id}`,
      kind: "line",
      length: Number(raw.length ?? 0),
      point: subtract(
        [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2, (start[2] + end[2]) / 2],
        center,
      ),
      direction,
    });
  }

  return {
    bodyId,
    shape: "step",
    faces: faces.slice(0, MAX_MARKERS),
    edges: edges.slice(0, MAX_MARKERS),
    truncated: faces.length > MAX_MARKERS || edges.length > MAX_MARKERS,
  };
}

function cacheSet(key: string, topology: BodyTopology) {
  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  cache.set(key, topology);
}

function safeAssetPath(directory: string, file: string): string {
  if (!/^[A-Za-z0-9._-]+\.(?:step|stp|brep)$/i.test(file)) {
    throw new BrepError(400, "The imported CAD file name is not safe.");
  }
  const root = path.resolve(directory);
  const resolved = path.resolve(root, file);
  if (!resolved.startsWith(root + path.sep)) throw new BrepError(400, "The imported CAD file is outside the project.");
  return resolved;
}

async function stepTopology(directory: string, body: AssemblyBody, signal?: AbortSignal): Promise<BodyTopology> {
  if (!body.file) throw new BrepError(400, `Body ${body.id} has no STEP file.`);
  const file = safeAssetPath(directory, body.file);
  const info = await stat(file).catch(() => null);
  if (!info) throw new BrepError(404, `The STEP file for body ${body.id} was not found.`);
  const key = `${file}|${info.mtimeMs}|${info.size}|${body.id}`;
  const cached = cache.get(key);
  if (cached) return cached;
  try {
    const { stdout } = await execFileAsync(
      AGENTCAD_BIN,
      ["measure", file, "--features", "--no-limit", "--no-daemon"],
      { timeout: 60_000, maxBuffer: 32 * 1024 * 1024, signal },
    );
    const report = parseReport(stdout);
    if (report.status && report.status !== "success") {
      throw new Error(`agentcad measure returned ${report.status}.`);
    }
    const topology = measureToTopology(report, body.id);
    cacheSet(key, topology);
    return topology;
  } catch (error) {
    if (error instanceof BrepError) throw error;
    throw new BrepError(
      422,
      `Could not read topology for ${body.file}: ${error instanceof Error ? error.message : "unknown error"}`,
    );
  }
}

export async function projectTopologies(project: BrepProject, signal?: AbortSignal): Promise<TopologyResponse> {
  const warnings: string[] = [];
  const topologies: BodyTopology[] = [];
  const bodyFeatures = (project.features ?? []).filter((feature) => feature.kind === "body");
  for (const feature of bodyFeatures) {
    const body = bodyFromValues(String(feature.values.body_id ?? ""), feature.values);
    if (!body) {
      warnings.push(`${feature.name} has invalid body values.`);
      continue;
    }
    if (body.shape !== "step") {
      topologies.push(bodyLocalTopology(body));
      continue;
    }
    try {
      const topology = await stepTopology(projectDirectory(project.id), body);
      topologies.push(topology);
      if (topology.truncated) warnings.push(`${body.id} has more than ${MAX_MARKERS} faces or edges; the picker is truncated.`);
    } catch (error) {
      warnings.push(error instanceof Error ? error.message : `Could not read ${body.id}.`);
    }
  }
  return { topologies, warnings };
}

export type StepInspection = {
  status: string;
  is_valid: boolean;
  solid_count: number;
  shell_count: number;
  face_count: number;
  edge_count: number;
  free_edge_count: number;
  validation: unknown;
  summary: unknown;
  solids: unknown[];
  faces: unknown[];
  edges: unknown[];
  returnedFaces: number;
  returnedEdges: number;
  truncated: boolean;
};

export async function inspectStepFile(file: string, limit = 200, signal?: AbortSignal): Promise<StepInspection> {
  const capped = Math.max(1, Math.min(2000, Math.floor(limit)));
  const { stdout } = await execFileAsync(
    AGENTCAD_BIN,
    ["inspect", file, "--ids", "--summary", "--no-limit", "--no-daemon"],
    { timeout: 90_000, maxBuffer: 32 * 1024 * 1024, signal },
  );
  const report = parseReport(stdout) as MeasureReport & {
    face_count?: number;
    edge_count?: number;
    solid_count?: number;
    shell_count?: number;
    free_edge_count?: number;
    is_valid?: boolean;
    validation?: unknown;
    solids?: unknown[];
    faces?: unknown[];
    edges?: unknown[];
    summary?: unknown;
  };
  const faces = report.faces ?? [];
  const edges = report.edges ?? [];
  return {
    status: report.status ?? "success",
    is_valid: Boolean(report.is_valid),
    solid_count: Number(report.solid_count ?? 0),
    shell_count: Number(report.shell_count ?? 0),
    face_count: Number(report.face_count ?? faces.length),
    edge_count: Number(report.edge_count ?? edges.length),
    free_edge_count: Number(report.free_edge_count ?? 0),
    validation: report.validation ?? null,
    summary: report.summary ?? null,
    solids: report.solids ?? [],
    faces: faces.slice(0, capped),
    edges: edges.slice(0, capped),
    returnedFaces: Math.min(faces.length, capped),
    returnedEdges: Math.min(edges.length, capped),
    truncated: faces.length > capped || edges.length > capped,
  };
}
