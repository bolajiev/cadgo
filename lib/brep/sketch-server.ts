import path from "node:path";
import { configureSketchSolverWasm, readSketchProfile, solveSketchProfile, writeSketchProfile } from "../sketch/profile";
import {
  configureEntitySolverWasm,
  parseEntitySketch,
  solveEntitySketch,
  writeEntitySketch,
} from "../sketch/entities";
import type { BrepFeature } from "./features";

let configured = false;

function configureSolver(): void {
  if (configured) return;
  const wasm = path.join(process.cwd(), "public", "vendor", "planegcs", "planegcs.wasm");
  configureSketchSolverWasm(wasm);
  configureEntitySolverWasm(wasm);
  configured = true;
}

export type SketchSolveResult =
  | { ok: true; features: BrepFeature[] }
  | { ok: false; error: string };

let solveQueue: Promise<unknown> = Promise.resolve();

export async function solveTimelineSketches(features: BrepFeature[]): Promise<SketchSolveResult> {
  const work = solveQueue.then(() => solveTimelineSketchesNow(features));
  solveQueue = work.catch(() => undefined);
  return work;
}

async function solveTimelineSketchesNow(features: BrepFeature[]): Promise<SketchSolveResult> {
  configureSolver();
  const solved: BrepFeature[] = [];
  for (const feature of features) {
    if (feature.kind === "sketch_entities") {
      const sketch = parseEntitySketch(feature.values);
      if (!sketch) return { ok: false, error: `${feature.name}: the line/arc sketch is invalid.` };
      const result = await solveEntitySketch(sketch);
      if (!result.ok) return { ok: false, error: `${feature.name}: ${result.error}` };
      solved.push({
        ...feature,
        values: { ...feature.values, ...writeEntitySketch(result.sketch) },
      });
      continue;
    }
    if (feature.kind !== "constrained_sketch") {
      solved.push(feature);
      continue;
    }
    const profile = readSketchProfile(feature.values);
    if (!profile) return { ok: false, error: `${feature.name}: the sketch points are invalid.` };
    const result = await solveSketchProfile(profile);
    if (!result.ok) return { ok: false, error: `${feature.name}: ${result.error}` };
    solved.push({
      ...feature,
      values: { ...feature.values, ...writeSketchProfile(result.profile) },
    });
  }
  return { ok: true, features: solved };
}
