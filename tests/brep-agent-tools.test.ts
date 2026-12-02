import { mkdtemp, mkdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { executeBrepTool } from "../lib/brep/agent-tools";
import { createFeature, featuresToSource } from "../lib/brep/features";
import { loadBrepProject, saveBrepProject } from "../lib/brep/storage";
import type { BrepProject } from "../lib/brep/types";

let directory: string | null = null;
const original = process.env.CADGO_BREP_DIR;
const projectId = "brep-bbbbbbbb";

afterEach(async () => {
  if (directory) await rm(directory, { recursive: true, force: true });
  directory = null;
  if (original === undefined) delete process.env.CADGO_BREP_DIR;
  else process.env.CADGO_BREP_DIR = original;
});

async function projectWithBodies(): Promise<BrepProject> {
  directory = await mkdtemp(path.join(os.tmpdir(), "cadgo-agent-tools-"));
  process.env.CADGO_BREP_DIR = directory;
  await mkdir(path.join(directory, projectId), { recursive: true });
  const base = createFeature("body", "Base");
  base.values = { ...base.values, body_id: "base", shape: "box", width: 20, depth: 20, height: 20 };
  const block = createFeature("body", "Block");
  block.values = { ...block.values, body_id: "block", shape: "box", width: 10, depth: 10, height: 10 };
  const mates = createFeature("mates", "Mates");
  mates.values = {
    mates: JSON.stringify([
      {
        type: "coincident",
        a: { body: "block", anchor: "bottom" },
        b: { body: "base", anchor: "top" },
        offset: 0,
      },
    ]),
  };
  const features = [base, block, mates];
  const source = featuresToSource(features);
  const now = new Date().toISOString();
  const project: BrepProject = {
    id: projectId,
    name: "Agent tool fixture",
    source,
    parameters: {},
    features,
    mode: "features",
    createdAt: now,
    updatedAt: now,
    history: [],
    chat: [],
  };
  await saveBrepProject(project);
  return project;
}

describe("B-Rep agent tools", () => {
  it("reads state and analytic body topology", async () => {
    const project = await projectWithBodies();
    const signal = new AbortController().signal;
    const state = await executeBrepTool("read_state", {}, project, signal);
    expect(state.ok).toBe(true);
    const topology = await executeBrepTool("inspect_body_topology", {}, project, signal);
    expect(topology.ok).toBe(true);
    const result = topology.result as { bodies: Array<{ bodyId: string; faces: unknown[] }> };
    expect(result.bodies.map((body) => body.bodyId)).toEqual(["base", "block"]);
    expect(result.bodies[0].faces.length).toBe(6);
  });

  it("edits mates without rebuilding", async () => {
    const project = await projectWithBodies();
    const signal = new AbortController().signal;
    const mates = [
      {
        type: "distance",
        a: { body: "block", anchor: "bottom" },
        b: { body: "base", anchor: "top" },
        offset: 3,
      },
    ];
    const result = await executeBrepTool("edit_mates", { mates }, project, signal);
    expect(result.ok).toBe(true);
    const loaded = await loadBrepProject(projectId);
    const feature = loaded?.features?.find((entry) => entry.kind === "mates");
    expect(feature?.values.mates).toBe(JSON.stringify(mates));
    expect(loaded?.latest).toBeUndefined();
  });

  it("edits a feature timeline with validation and no implicit build", async () => {
    const project = await projectWithBodies();
    const box = createFeature("box", "New box");
    box.values = { ...box.values, width: 30, depth: 20, height: 10 };
    const result = await executeBrepTool("edit_features", { features: [box] }, project, new AbortController().signal);
    expect(result.ok).toBe(true);
    const loaded = await loadBrepProject(projectId);
    expect(loaded?.features?.map((feature) => feature.kind)).toEqual(["box"]);
    expect(loaded?.latest).toBeUndefined();
    const state = await executeBrepTool("read_state", {}, project, new AbortController().signal);
    expect(state.ok).toBe(true);
  });

  it("returns an error for inspection before a build", async () => {
    const project = await projectWithBodies();
    const result = await executeBrepTool("inspect_assembly", {}, project, new AbortController().signal);
    expect(result.ok).toBe(false);
    expect(result.summary).toContain("rebuild");
  });
});
