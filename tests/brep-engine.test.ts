import { execFile } from "node:child_process";
import { PDFDocument } from "pdf-lib";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import {
  createBrepProject,
  importBrepProject,
  listBrepAssets,
  loadBrepProject,
  projectDirectory,
  runBrepBuild,
  saveBrepAsset,
} from "../lib/brep/storage";
import { AGENTCAD_BIN } from "../lib/brep/engine";
import { createFeature, featuresToSource, validateFeatureTimeline } from "../lib/brep/features";
import { topologyAnchorForFace } from "../lib/brep/topology";
import { projectTopologies } from "../lib/brep/topology-server";
import { projectStepDrawing } from "../lib/brep/drawing-server";
import {
  defaultAuxiliaryView,
  defaultDrawing,
  defaultGdtAnnotation,
  defaultSectionView,
  drawingProjectionSpecs,
  drawingSvg,
  layoutDrawing,
} from "../lib/brep/drawing";
import { drawingPdf } from "../lib/brep/drawing-pdf";
import { parameterRecord, parseBrepParameters } from "../lib/brep/validate";
import { readSketchProfile, writeSketchProfile } from "../lib/sketch/profile";

const available = existsSync(AGENTCAD_BIN);
const execFileAsync = promisify(execFile);
let directory: string | null = null;
const original = process.env.CADGO_BREP_DIR;

afterEach(async () => {
  if (directory) await rm(directory, { recursive: true, force: true });
  directory = null;
  if (original === undefined) delete process.env.CADGO_BREP_DIR;
  else process.env.CADGO_BREP_DIR = original;
});

describe.skipIf(!available)("OpenCascade B-Rep build", () => {
  it("creates a valid STEP part and rebuilds an edited feature timeline", async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "cadgo-brep-"));
    process.env.CADGO_BREP_DIR = directory;
    const project = await createBrepProject("Kernel test");
    expect(project.mode).toBe("features");
    expect(project.features?.length).toBeGreaterThan(0);
    expect(project.latest?.validation.valid).toBe(true);
    expect(project.latest?.step.endsWith(".step")).toBe(true);
    const step = await readFile(path.join(projectDirectory(project.id), project.latest!.step), "utf8");
    expect(step.startsWith("ISO-10303-21;")).toBe(true);
    expect(await stat(path.join(projectDirectory(project.id), project.latest!.glb))).toBeTruthy();

    const loaded = await loadBrepProject(project.id);
    const first = loaded!.features![0];
    const profile = readSketchProfile(first.values);
    expect(profile).not.toBeNull();
    if (!profile) return;
    profile.points = profile.points.map(([x, y]) => [x < 0 ? -45 : 45, y]);
    profile.lengths = [90, 50, null, null];
    const timeline = validateFeatureTimeline(
      loaded!.features!.map((feature, index) =>
        index === 0 ? { ...feature, values: { ...feature.values, ...writeSketchProfile(profile) } } : feature,
      ),
    );
    expect(timeline.ok).toBe(true);
    if (!timeline.ok) return;
    const source = featuresToSource(timeline.features);
    const defaults = parameterRecord(parseBrepParameters(source));
    expect(defaults.f1_p0_x).toBe(-45);
    const result = await runBrepBuild(
      loaded!,
      projectDirectory(project.id),
      source,
      defaults,
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.build.metrics.dimensions.x).toBe(90);
      expect(result.build.validation.valid).toBe(true);
      expect(result.project.history.length).toBeGreaterThan(1);
    }
  }, 180_000);

  it("builds a line/arc entity sketch with two outer loops and a hole", async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "cadgo-brep-entities-"));
    process.env.CADGO_BREP_DIR = directory;
    const feature = createFeature("sketch_entities", "Dog-bone");
    feature.values = {
      ...feature.values,
      loops: JSON.stringify([
        {
          role: "outer",
          segments: [
            { type: "line", start: [-50, -20], end: [50, -20] },
            { type: "arc", start: [50, -20], mid: [70, 0], end: [50, 20] },
            { type: "line", start: [50, 20], end: [-50, 20] },
            { type: "arc", start: [-50, 20], mid: [-70, 0], end: [-50, -20] },
          ],
        },
        { role: "outer", segments: [{ type: "circle", center: [0, 30], radius: 15 }] },
        { role: "hole", segments: [{ type: "circle", center: [-50, 0], radius: 5 }] },
      ]),
      constraints: JSON.stringify([
        { type: "horizontal", loop: 0, segment: 0 },
        { type: "horizontal", loop: 0, segment: 2 },
        { type: "tangent", a: { loop: 0, segment: 0 }, b: { loop: 0, segment: 1 } },
        { type: "tangent", a: { loop: 0, segment: 1 }, b: { loop: 0, segment: 2 } },
        { type: "tangent", a: { loop: 0, segment: 2 }, b: { loop: 0, segment: 3 } },
        { type: "tangent", a: { loop: 0, segment: 3 }, b: { loop: 0, segment: 0 } },
        { type: "equal", a: { loop: 0, segment: 1 }, b: { loop: 0, segment: 3 } },
      ]),
      height: 6,
    };
    const project = await createBrepProject("Entity kernel test", [feature]);
    expect(project.latest?.validation.valid).toBe(true);
    expect(project.latest?.metrics.dimensions).toEqual({ x: 140, y: 65, z: 6 });
    expect(project.latest?.metrics.faces).toBeGreaterThanOrEqual(10);
    const step = await readFile(path.join(projectDirectory(project.id), project.latest!.step), "utf8");
    expect(step.startsWith("ISO-10303-21;")).toBe(true);
  }, 180_000);

  it("builds feature-patterned holes with construction reference geometry", async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "cadgo-brep-feature-pattern-"));
    process.env.CADGO_BREP_DIR = directory;
    const base = createFeature("sketch_entities", "Plate with construction circle");
    base.values = {
      ...base.values,
      loops: JSON.stringify([
        {
          role: "outer",
          segments: [
            { type: "line", start: [-40, -20], end: [40, -20] },
            { type: "line", start: [40, -20], end: [40, 20] },
            { type: "line", start: [40, 20], end: [-40, 20] },
            { type: "line", start: [-40, 20], end: [-40, -20] },
          ],
          corner_radii: [0, 0, 0, 0],
        },
        {
          role: "construction",
          segments: [{ type: "circle", center: [0, 0], radius: 15 }],
          corner_radii: [0],
        },
      ]),
      constraints: "[]",
      height: 6,
      operation: "add",
    };
    const cut = createFeature("cylinder", "Seed hole");
    cut.values = { ...cut.values, diameter: 6, height: 20, x: -20, y: 0, z: 0, operation: "cut" };
    const pattern = createFeature("feature_pattern", "Three-hole row");
    pattern.values = {
      ...pattern.values,
      target: cut.id,
      mode: "linear",
      count: 3,
      spacing_x: 20,
      spacing_y: 0,
    };
    const project = await createBrepProject("Feature pattern kernel test", [base, cut, pattern]);
    expect(project.latest?.validation.valid).toBe(true);
    expect(project.latest?.metrics.dimensions).toEqual({ x: 80, y: 40, z: 6 });
    expect(project.latest?.metrics.faces).toBeGreaterThanOrEqual(9);
    expect(project.latest?.metrics.volume).toBeCloseTo(19200 - 3 * Math.PI * 3 * 3 * 6, 0);
    const step = await readFile(path.join(projectDirectory(project.id), project.latest!.step), "utf8");
    expect(step.startsWith("ISO-10303-21;")).toBe(true);
  }, 180_000);

  it("builds a curved spline lever with per-corner radii", async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "cadgo-brep-spline-"));
    process.env.CADGO_BREP_DIR = directory;
    const feature = createFeature("sketch_entities", "Curved lever");
    feature.values = {
      ...feature.values,
      loops: JSON.stringify([
        {
          role: "outer",
          segments: [
            { type: "line", start: [-50, -20], end: [50, -20] },
            { type: "line", start: [50, -20], end: [50, 20] },
            { type: "spline", points: [[50, 20], [20, 35], [-20, 35], [-50, 20]] },
            { type: "line", start: [-50, 20], end: [-50, -20] },
          ],
          cornerRadii: [8, 8, 0, 0],
        },
      ]),
      constraints: JSON.stringify([
        { type: "horizontal", loop: 0, segment: 0 },
        { type: "vertical", loop: 0, segment: 1 },
        { type: "vertical", loop: 0, segment: 3 },
      ]),
      height: 6,
    };
    const project = await createBrepProject("Spline kernel test", [feature]);
    expect(project.latest?.validation.valid).toBe(true);
    expect(project.latest?.metrics.dimensions.x).toBeCloseTo(100, 0);
    expect(project.latest?.metrics.dimensions.y).toBeGreaterThan(50);
    expect(project.latest?.metrics.faces).toBeGreaterThanOrEqual(8);
    const step = await readFile(path.join(projectDirectory(project.id), project.latest!.step), "utf8");
    expect(step.startsWith("ISO-10303-21;")).toBe(true);
  }, 180_000);

  it("builds shell, revolve and pattern features", async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "cadgo-brep-features-"));
    process.env.CADGO_BREP_DIR = directory;

    const box = createFeature("box", "Enclosure");
    box.values = { ...box.values, width: 100, depth: 60, height: 30, x: 0, y: 0, z: 0, operation: "add" };
    const shell = createFeature("shell", "Open-top shell");
    shell.values = { thickness: 3, open_face: "top" };
    const shellProject = await createBrepProject("Shell kernel test", [box, shell]);
    expect(shellProject.latest?.validation.valid).toBe(true);
    expect(shellProject.latest?.metrics.volume).toBeCloseTo(42948, 0);
    expect(shellProject.latest?.metrics.faces).toBeGreaterThan(6);

    const revolve = createFeature("revolve", "Flange");
    revolve.values = { profile_width: 10, profile_height: 20, offset: 30, angle: 360, operation: "add" };
    const revolveProject = await createBrepProject("Revolve kernel test", [revolve]);
    expect(revolveProject.latest?.validation.valid).toBe(true);
    expect(revolveProject.latest?.metrics.dimensions).toEqual({ x: 70, y: 70, z: 20 });

    const seed = createFeature("box", "Seed");
    const pattern = createFeature("pattern", "Linear pattern");
    pattern.values = { mode: "linear", count: 3, spacing_x: 30, spacing_y: 0, angle: 90 };
    const patternProject = await createBrepProject("Pattern kernel test", [seed, pattern]);
    expect(patternProject.latest?.validation.valid).toBe(true);
    expect(patternProject.latest?.metrics.dimensions.x).toBe(84);
    expect(patternProject.latest?.metrics.faces).toBeGreaterThan(12);
  }, 240_000);

  it("builds a two-body assembly with a concentric mate", async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "cadgo-brep-assembly-"));
    process.env.CADGO_BREP_DIR = directory;
    const assembly = createFeature("assembly", "Pin in base");
    assembly.values = {
      ...assembly.values,
      base_width: 60,
      base_depth: 40,
      base_height: 10,
      bore_diameter: 12,
      pin_diameter: 10,
      pin_height: 40,
      mate_type: "concentric",
      mate_offset: 0,
    };
    const project = await createBrepProject("Assembly kernel test", [assembly]);
    expect(project.latest?.validation.valid).toBe(true);
    expect(project.latest?.metrics.dimensions).toEqual({ x: 60, y: 40, z: 40 });
    expect(project.latest?.metrics.faces).toBeGreaterThanOrEqual(10);
    const step = await readFile(path.join(projectDirectory(project.id), project.latest!.step), "utf8");
    expect(step.startsWith("ISO-10303-21;")).toBe(true);
  }, 180_000);

  it("builds a three-body body/mates assembly", async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "cadgo-brep-three-body-"));
    process.env.CADGO_BREP_DIR = directory;
    const base = createFeature("body", "Base");
    base.values = { ...base.values, body_id: "base", shape: "box", width: 60, depth: 40, height: 10, bore: 12 };
    const pin = createFeature("body", "Pin");
    pin.values = { ...pin.values, body_id: "pin", shape: "cylinder", width: 10, depth: 10, height: 40, bore: 0 };
    const cap = createFeature("body", "Cap");
    cap.values = { ...cap.values, body_id: "cap", shape: "box", width: 30, depth: 20, height: 6, bore: 0 };
    const mates = createFeature("mates", "Assembly mates");
    mates.values = {
      mates: JSON.stringify([
        { type: "concentric", a: { body: "pin", anchor: "axis" }, b: { body: "base", anchor: "axis" } },
        { type: "coincident", a: { body: "pin", anchor: "bottom" }, b: { body: "base", anchor: "top" }, offset: 0 },
        { type: "concentric", a: { body: "pin", anchor: "axis" }, b: { body: "cap", anchor: "axis" } },
        { type: "distance", a: { body: "pin", anchor: "top" }, b: { body: "cap", anchor: "bottom" }, offset: 5 },
      ]),
    };
    const project = await createBrepProject("Three-body kernel test", [base, pin, cap, mates]);
    expect(project.latest?.validation.valid).toBe(true);
    expect(project.latest?.metrics.dimensions).toEqual({ x: 60, y: 40, z: 61 });
    expect(project.latest?.metrics.faces).toBeGreaterThanOrEqual(16);
    const step = await readFile(path.join(projectDirectory(project.id), project.latest!.step), "utf8");
    expect(step.startsWith("ISO-10303-21;")).toBe(true);
  }, 180_000);

  it("places an imported STEP body in a three-body assembly", async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "cadgo-brep-step-body-"));
    process.env.CADGO_BREP_DIR = directory;
    const capSource = createFeature("box", "Cap source");
    capSource.values = { ...capSource.values, width: 30, depth: 20, height: 6, x: 0, y: 0, z: 0 };
    const sourceProject = await createBrepProject("STEP body source", [capSource]);
    const data = new Uint8Array(await readFile(path.join(projectDirectory(sourceProject.id), sourceProject.latest!.step)));
    const imported = await importBrepProject("STEP body target", data, "step");

    const base = createFeature("body", "Base");
    base.values = { ...base.values, body_id: "base", shape: "box", width: 60, depth: 40, height: 10, bore: 12 };
    const pin = createFeature("body", "Pin");
    pin.values = { ...pin.values, body_id: "pin", shape: "cylinder", width: 10, depth: 10, height: 40, bore: 0 };
    const cap = createFeature("body", "Imported cap");
    cap.values = { ...cap.values, body_id: "cap", shape: "step", width: 30, depth: 20, height: 6, bore: 0, file: "baseline.step" };
    const mates = createFeature("mates", "Assembly mates");
    mates.values = {
      mates: JSON.stringify([
        { type: "concentric", a: { body: "pin", anchor: "axis" }, b: { body: "base", anchor: "axis" } },
        { type: "coincident", a: { body: "pin", anchor: "bottom" }, b: { body: "base", anchor: "top" }, offset: 0 },
        { type: "concentric", a: { body: "pin", anchor: "axis" }, b: { body: "cap", anchor: "axis" } },
        { type: "distance", a: { body: "pin", anchor: "top" }, b: { body: "cap", anchor: "bottom" }, offset: 5 },
      ]),
    };
    const timeline = validateFeatureTimeline([base, pin, cap, mates]);
    expect(timeline.ok).toBe(true);
    if (!timeline.ok) return;
    const built = await runBrepBuild(
      imported,
      projectDirectory(imported.id),
      featuresToSource(timeline.features),
      {},
    );
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.build.validation.valid).toBe(true);
    expect(built.build.metrics.dimensions).toEqual({ x: 60, y: 40, z: 61 });
    expect(built.build.metrics.faces).toBeGreaterThanOrEqual(16);
    const step = await readFile(path.join(projectDirectory(imported.id), built.build.step), "utf8");
    expect(step.startsWith("ISO-10303-21;")).toBe(true);
  }, 180_000);

  it("rotates two uploaded STEP bodies from picked frames", async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "cadgo-brep-uploaded-bodies-"));
    process.env.CADGO_BREP_DIR = directory;

    const blockSource = createFeature("box", "Uploaded block source");
    blockSource.values = { ...blockSource.values, width: 30, depth: 20, height: 6, x: 0, y: 0, z: 0 };
    const blockProject = await createBrepProject("Uploaded block source", [blockSource]);
    const blockData = new Uint8Array(
      await readFile(path.join(projectDirectory(blockProject.id), blockProject.latest!.step)),
    );

    const bossSource = createFeature("cylinder", "Uploaded boss source");
    bossSource.values = { ...bossSource.values, diameter: 16, height: 24, x: 0, y: 0, z: 0 };
    const bossProject = await createBrepProject("Uploaded boss source", [bossSource]);
    const bossData = new Uint8Array(
      await readFile(path.join(projectDirectory(bossProject.id), bossProject.latest!.step)),
    );

    const base = createFeature("body", "Base");
    base.values = { ...base.values, body_id: "base", shape: "box", width: 60, depth: 40, height: 10, bore: 12 };
    const target = await createBrepProject("Two uploaded STEP bodies", [base]);
    const blockAsset = await saveBrepAsset(target.id, "Uploaded block.step", blockData);
    const bossAsset = await saveBrepAsset(target.id, "Uploaded boss.step", bossData);
    expect((await listBrepAssets(target.id)).map((asset) => asset.name)).toEqual([
      "Uploaded-block.step",
      "Uploaded-boss.step",
    ]);

    const block = createFeature("body", "Uploaded block");
    block.values = {
      ...block.values,
      body_id: "block",
      shape: "step",
      width: 30,
      depth: 20,
      height: 6,
      bore: 0,
      file: blockAsset.name,
    };
    const boss = createFeature("body", "Uploaded boss");
    boss.values = {
      ...boss.values,
      body_id: "boss",
      shape: "step",
      width: 16,
      depth: 16,
      height: 24,
      bore: 0,
      file: bossAsset.name,
    };

    const topology = await projectTopologies({ ...target, features: [base, block, boss] });
    expect(topology.warnings).toEqual([]);
    const baseTopology = topology.topologies.find((entry) => entry.bodyId === "base")!;
    const blockTopology = topology.topologies.find((entry) => entry.bodyId === "block")!;
    const bossTopology = topology.topologies.find((entry) => entry.bodyId === "boss")!;
    expect(blockTopology.faces.length).toBe(6);
    expect(blockTopology.edges.length).toBe(12);
    expect(bossTopology.faces.some((face) => face.kind === "cylinder")).toBe(true);

    const baseTop = baseTopology.faces.find((face) => face.id === "top")!;
    const baseRight = baseTopology.faces.find((face) => face.id === "right")!;
    const blockRight = blockTopology.faces.find(
      (face) => face.kind === "plane" && (face.normal?.[0] ?? 0) > 0.99,
    )!;
    const bossTop = bossTopology.faces.find(
      (face) => face.kind === "plane" && (face.normal?.[2] ?? 0) > 0.99,
    )!;
    expect(blockRight.secondary).toBeDefined();
    expect(bossTop.secondary).toBeDefined();

    const mates = createFeature("mates", "Picked frame mates");
    mates.values = {
      mates: JSON.stringify([
        {
          type: "frame",
          a: topologyAnchorForFace("base", baseTop),
          b: topologyAnchorForFace("block", blockRight),
          offset: 0,
        },
        {
          type: "frame",
          a: topologyAnchorForFace("base", baseRight),
          b: topologyAnchorForFace("boss", bossTop),
          offset: 0,
        },
      ]),
    };
    const timeline = validateFeatureTimeline([base, block, boss, mates]);
    expect(timeline.ok).toBe(true);
    if (!timeline.ok) return;
    const source = featuresToSource(timeline.features);
    expect(source).toContain(JSON.stringify(blockAsset.name));
    expect(source).toContain(JSON.stringify(bossAsset.name));
    expect(source).toContain(".rotate(Axis.X,");
    expect(mates.values.mates).toContain('"frame"');
    expect(mates.values.mates).toContain('"secondary"');
    const built = await runBrepBuild(target, projectDirectory(target.id), source, {});
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.build.validation.valid).toBe(true);
    expect(built.build.metrics.dimensions).toEqual({ x: 84, y: 40, z: 43 });
    expect(built.build.metrics.volume).toBeCloseTo(31294.513, 2);
    expect(built.build.metrics.faces).toBeGreaterThanOrEqual(16);
    const stepPath = path.join(projectDirectory(target.id), built.build.step);
    const step = await readFile(stepPath, "utf8");
    expect(step.startsWith("ISO-10303-21;")).toBe(true);
    const measured = JSON.parse(
      (await execFileAsync(AGENTCAD_BIN, ["measure", stepPath, "--features", "--no-limit", "--no-daemon"], {
        timeout: 60_000,
        maxBuffer: 4 * 1024 * 1024,
      })).stdout,
    ) as {
      features: {
        solids: Array<{
          volume: number;
          bbox: { x: [number, number]; y: [number, number]; z: [number, number] };
        }>;
      };
      validation: { layers: { structure: { solid_count: number } }; is_valid: boolean };
    };
    expect(measured.validation.layers.structure.solid_count).toBe(3);
    expect(measured.validation.is_valid).toBe(true);
    expect(measured.features.solids[0].volume).toBeCloseTo(22869.0266, 3);
    expect(measured.features.solids[1].volume).toBeCloseTo(3600, 3);
    expect(measured.features.solids[2].volume).toBeCloseTo(4825.4863, 3);
    expect(measured.features.solids[1].bbox).toEqual({
      x: [-10, 10],
      y: [-3, 3],
      z: [5, 35],
    });
    expect(measured.features.solids[2].bbox).toEqual({
      x: [30, 54],
      y: [-8, 8],
      z: [-8, 8],
    });
  }, 300_000);

  it("projects a B-Rep into drawing views and exports SVG/PDF", async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "cadgo-brep-drawing-"));
    process.env.CADGO_BREP_DIR = directory;
    const box = createFeature("box", "Drawing plate");
    box.values = { ...box.values, width: 60, depth: 40, height: 10, x: 0, y: 0, z: 0 };
    const project = await createBrepProject("Drawing projection test", [box]);
    expect(project.latest?.validation.valid).toBe(true);
    const step = path.join(projectDirectory(project.id), project.latest!.step);
    const projections = await projectStepDrawing(step);
    expect(projections.views.front.bounds.width).toBeCloseTo(60, 1);
    expect(projections.views.front.bounds.height).toBeCloseTo(10, 1);
    expect(projections.views.top.bounds.width).toBeCloseTo(60, 1);
    expect(projections.views.top.bounds.height).toBeCloseTo(40, 1);
    expect(projections.views.right.bounds.width).toBeCloseTo(40, 1);
    expect(projections.views.front.visible.length).toBeGreaterThanOrEqual(4);
    expect(projections.views.top.visible.length).toBeGreaterThanOrEqual(4);
    expect(projections.views.right.visible.length).toBeGreaterThanOrEqual(4);

    const drawing = defaultDrawing("Drawing projection test");
    const layout = layoutDrawing(drawing, projections);
    expect(layout.views).toHaveLength(3);
    const svg = drawingSvg(layout);
    expect(svg).toContain("<polyline");
    expect(svg).toContain("FRONT");
    expect(svg).toContain("TOP");
    expect(svg).toContain("RIGHT");
    const pdf = await drawingPdf(layout);
    expect(Buffer.from(pdf.slice(0, 5)).toString("latin1")).toBe("%PDF-");
    const pdfDocument = await PDFDocument.load(pdf);
    expect(pdfDocument.getPageCount()).toBe(1);

    const section = defaultSectionView(0);
    section.projection = "section-1";
    section.label = "SECTION A-A";
    section.sectionAxis = "x";
    section.sectionOffset = 0;
    section.sectionSide = "positive";
    section.widthValue = 99.9;
    const auxiliary = defaultAuxiliaryView(0);
    auxiliary.projection = "aux-1";
    auxiliary.auxNormal = [1, 1, 0];
    auxiliary.auxX = [1, -1, 0];
    drawing.sheets[0].views.push(section, auxiliary);
    drawing.sheets[0].annotations = [
      { ...defaultGdtAnnotation(0), x: 18, y: 18, symbol: "position", tolerance: 0.2, diameter: true, datums: "A B C" },
      { id: "datum-A", kind: "datum", x: 18, y: 32, label: "A" },
      { id: "note-1", kind: "note", x: 18, y: 46, text: "REMOVE ALL BURRS" },
    ];
    const extendedProjections = await projectStepDrawing(step, drawingProjectionSpecs(drawing));
    expect(extendedProjections.views["section-1"].section).toBe(true);
    expect(extendedProjections.views["section-1"].hatch?.length).toBeGreaterThan(0);
    expect(extendedProjections.views["aux-1"].visible.length).toBeGreaterThan(0);
    const extendedLayout = layoutDrawing(drawing, extendedProjections);
    expect(extendedLayout.views).toHaveLength(5);
    expect(extendedLayout.views.find((view) => view.projection === "section-1")?.hatch.length).toBeGreaterThan(0);
    expect(extendedLayout.annotationLines.length).toBeGreaterThan(10);
    const extendedSvg = drawingSvg(extendedLayout);
    expect(extendedSvg).toContain("SECTION A-A");
    expect(extendedSvg).toContain("Ø0.2");
    expect(extendedSvg).toContain(">A</text>");
    expect(extendedSvg).toContain(">B</text>");
    expect(extendedSvg).toContain(">C</text>");
    expect(extendedSvg).toContain("REMOVE ALL BURRS");
    expect(extendedSvg).toContain("99.9");
    const extendedPdf = await drawingPdf(extendedLayout);
    expect(Buffer.from(extendedPdf.slice(0, 5)).toString("latin1")).toBe("%PDF-");
    expect((await PDFDocument.load(extendedPdf)).getPageCount()).toBe(1);
  }, 240_000);

  it("builds a kinematic slider with named GLB parts and a valid STEP", async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "cadgo-brep-kinematic-"));
    process.env.CADGO_BREP_DIR = directory;
    const base = createFeature("body", "Base");
    base.values = { ...base.values, body_id: "base", shape: "box", width: 60, depth: 40, height: 10, bore: 12 };
    const pin = createFeature("body", "Pin");
    pin.values = { ...pin.values, body_id: "pin", shape: "cylinder", width: 10, depth: 10, height: 40, bore: 0 };
    const mates = createFeature("mates", "Slider");
    mates.values = {
      mates: JSON.stringify([
        {
          type: "slider",
          a: {
            body: "base",
            face: { id: "bore", kind: "cylinder", point: [0, 0, 0], axis: [0, 0, 1], radius: 6 },
          },
          b: {
            body: "pin",
            face: { id: "side", kind: "cylinder", point: [0, 0, 0], axis: [0, 0, 1], radius: 5 },
          },
          offset: 5,
          min: -5,
          max: 25,
        },
      ]),
      motion: JSON.stringify({ mateIndex: 0, from: -5, to: 25, period: 4, playing: true }),
    };
    const project = await createBrepProject("Kinematic slider kernel test", [base, pin, mates]);
    expect(project.latest?.validation.valid).toBe(true);
    expect(project.latest?.metrics.dimensions).toEqual({ x: 60, y: 40, z: 40 });
    expect(project.latest?.metrics.faces).toBeGreaterThanOrEqual(10);
    expect(project.latest?.metrics.volume).toBeCloseTo(22869.0266 + Math.PI * 25 * 40, 0);
    const step = await readFile(path.join(projectDirectory(project.id), project.latest!.step), "utf8");
    expect(step.startsWith("ISO-10303-21;")).toBe(true);
    const glb = await readFile(path.join(projectDirectory(project.id), project.latest!.glb), "latin1");
    expect(glb).toContain('"name":"base"');
    expect(glb).toContain('"name":"pin"');
  }, 180_000);

  it("builds a two-joint revolute chain with named GLB parts and a valid STEP", async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "cadgo-brep-revolute-"));
    process.env.CADGO_BREP_DIR = directory;
    const base = createFeature("body", "Base");
    base.values = { ...base.values, body_id: "base", shape: "box", width: 80, depth: 50, height: 8, bore: 0 };
    const link = createFeature("body", "Link");
    link.values = { ...link.values, body_id: "link", shape: "box", width: 40, depth: 10, height: 6, bore: 0 };
    const lever = createFeature("body", "Lever");
    lever.values = { ...lever.values, body_id: "lever", shape: "box", width: 24, depth: 8, height: 6, bore: 0 };
    const mates = createFeature("mates", "Revolute chain");
    mates.values = {
      mates: JSON.stringify([
        {
          type: "revolute",
          a: { body: "base", edge: { id: "base-hinge", kind: "line", point: [40, 25, 4], direction: [0, 0, 1] } },
          b: { body: "link", edge: { id: "link-root", kind: "line", point: [-20, -5, -3], direction: [0, 0, 1] } },
          offset: 30,
          min: -90,
          max: 90,
        },
        {
          type: "revolute",
          a: { body: "link", edge: { id: "link-tip", kind: "line", point: [20, 5, 3], direction: [0, 0, 1] } },
          b: { body: "lever", edge: { id: "lever-root", kind: "line", point: [-12, -4, -3], direction: [0, 0, 1] } },
          offset: -45,
          min: -120,
          max: 120,
        },
      ]),
      motion: JSON.stringify({
        drivers: [
          { mateIndex: 0, from: -60, to: 60, period: 6 },
          { mateIndex: 1, from: -90, to: 30, period: 4 },
        ],
        playing: true,
      }),
    };
    const project = await createBrepProject("Revolute chain kernel test", [base, link, lever, mates]);
    expect(project.latest?.validation.valid).toBe(true);
    expect(project.latest?.metrics.faces).toBe(18);
    expect(project.latest?.metrics.volume).toBeCloseTo(35552, 0);
    expect(project.source).toContain('show_object(f1_body_base_placed, name="base")');
    expect(project.source).toContain('show_object(f2_body_link_placed, name="link")');
    expect(project.source).toContain('show_object(f3_body_lever_placed, name="lever")');
    const step = await readFile(path.join(projectDirectory(project.id), project.latest!.step), "utf8");
    expect(step.startsWith("ISO-10303-21;")).toBe(true);
    const glb = await readFile(path.join(projectDirectory(project.id), project.latest!.glb), "latin1");
    expect(glb).toContain('"name":"base"');
    expect(glb).toContain('"name":"link"');
    expect(glb).toContain('"name":"lever"');
  }, 180_000);

  it("closes a four-bar loop globally and reports no exact B-Rep interference", async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "cadgo-brep-fourbar-"));
    process.env.CADGO_BREP_DIR = directory;
    const base = createFeature("body", "Base");
    base.values = { ...base.values, body_id: "base", shape: "box", width: 100, depth: 4, height: 6, bore: 0 };
    const crank = createFeature("body", "Crank");
    crank.values = { ...crank.values, body_id: "crank", shape: "box", width: 30, depth: 8, height: 6, bore: 0 };
    const coupler = createFeature("body", "Coupler");
    coupler.values = { ...coupler.values, body_id: "coupler", shape: "box", width: 80, depth: 8, height: 6, bore: 0 };
    const rocker = createFeature("body", "Rocker");
    rocker.values = { ...rocker.values, body_id: "rocker", shape: "box", width: 30, depth: 8, height: 6, bore: 0 };
    const role = (body: string, id: string, point: number[]) => ({
      body,
      edge: { id, kind: "line" as const, point, direction: [0, 0, 1] as [number, number, number] },
    });
    const mates = createFeature("mates", "Four-bar loop");
    mates.values = {
      mates: JSON.stringify([
        { type: "revolute", a: role("base", "A", [-50, 0, 0]), b: role("crank", "root", [-15, 0, 0]), offset: 60, min: -180, max: 180 },
        { type: "revolute", a: role("crank", "tip", [15, 0, 0]), b: role("coupler", "root", [-40, 0, 0]), offset: -57.431, min: -180, max: 180 },
        { type: "revolute", a: role("coupler", "tip", [40, 0, 0]), b: role("rocker", "root", [-15, 0, 0]), offset: -82.819, min: -180, max: 180 },
        { type: "revolute", a: role("base", "D", [50, 0, 0]), b: role("rocker", "tip", [15, 0, 0]), offset: -80.25, min: -180, max: 180 },
      ]),
      motion: JSON.stringify({
        drivers: [{ mateIndex: 0, from: 20, to: 100, period: 8 }],
        playing: true,
      }),
    };
    const project = await createBrepProject("Four-bar loop kernel test", [base, crank, coupler, rocker, mates]);
    expect(project.latest?.validation.valid).toBe(true);
    expect(project.latest?.metrics.faces).toBe(24);
    expect(project.latest?.metrics.volume).toBeCloseTo(9120, 0);
    expect(project.source).toContain("# Assembly solve: global mode");
    expect(project.source).toContain('show_object(f1_body_base_placed, name="base")');
    expect(project.latest?.collisions?.checked).toBe(true);
    expect(project.latest?.collisions?.solidCount).toBe(4);
    expect(project.latest?.collisions?.collisions).toBe(0);
    expect(project.latest?.collisions?.pairs.map((pair) => `${pair.a}:${pair.b}`)).toEqual([
      "base:coupler",
      "crank:rocker",
    ]);
    const step = await readFile(path.join(projectDirectory(project.id), project.latest!.step), "utf8");
    expect(step.startsWith("ISO-10303-21;")).toBe(true);
    const glb = await readFile(path.join(projectDirectory(project.id), project.latest!.glb), "latin1");
    expect(glb).toContain('"name":"rocker"');
  }, 240_000);

  it("writes a two-level nested STEP and preserves its assembly hierarchy", async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "cadgo-brep-nested-"));
    process.env.CADGO_BREP_DIR = directory;
    const arm = createFeature("subassembly", "Arm");
    arm.values = { group_id: "arm", parent_id: "" };
    const hand = createFeature("subassembly", "Hand");
    hand.values = { group_id: "hand", parent_id: "arm" };
    const base = createFeature("body", "Base");
    base.values = { ...base.values, body_id: "base", shape: "box", width: 40, depth: 40, height: 8, bore: 0, group: "" };
    const upper = createFeature("body", "Upper arm");
    upper.values = { ...upper.values, body_id: "upper_arm", shape: "box", width: 60, depth: 10, height: 6, bore: 0, group: "arm" };
    const palm = createFeature("body", "Palm");
    palm.values = { ...palm.values, body_id: "palm", shape: "box", width: 20, depth: 20, height: 8, bore: 0, group: "hand" };
    const finger = createFeature("body", "Finger");
    finger.values = { ...finger.values, body_id: "finger", shape: "box", width: 30, depth: 6, height: 6, bore: 0, group: "hand" };
    const role = (body: string, id: string, point: number[]) => ({
      body,
      edge: { id, kind: "line" as const, point, direction: [0, 0, 1] as [number, number, number] },
    });
    const mates = createFeature("mates", "Nested joints");
    mates.values = {
      mates: JSON.stringify([
        { type: "revolute", group: "arm", a: role("base", "mount", [20, 0, 0]), b: role("upper_arm", "root", [-30, 0, 0]), offset: 30, min: -120, max: 120 },
        { type: "revolute", group: "hand", a: role("upper_arm", "tip", [30, 0, 0]), b: role("palm", "root", [-10, 0, 0]), offset: -40, min: -120, max: 120 },
        { type: "revolute", group: "hand", a: role("palm", "tip", [10, 0, 0]), b: role("finger", "root", [-15, 0, 0]), offset: 20, min: -120, max: 120 },
      ]),
      motion: JSON.stringify({
        drivers: [
          { mateIndex: 0, from: 0, to: 60, period: 6 },
          { mateIndex: 1, from: -80, to: 0, period: 6 },
          { mateIndex: 2, from: 0, to: 40, period: 6 },
        ],
        playing: true,
      }),
    };
    const project = await createBrepProject("Nested robot arm kernel test", [
      arm,
      hand,
      base,
      upper,
      palm,
      finger,
      mates,
    ]);
    expect(project.latest?.validation.valid).toBe(true);
    expect(project.latest?.metrics.faces).toBe(24);
    expect(project.latest?.metrics.volume).toBeCloseTo(20680, 0);
    expect(project.latest?.nestedStep).toBeTruthy();
    expect(project.latest?.nestedHierarchy).toEqual([
      { name: "Nested robot arm kernel test", depth: 0 },
      { name: "Arm", depth: 1 },
      { name: "Hand", depth: 2 },
      { name: "Palm", depth: 3 },
      { name: "Finger", depth: 3 },
      { name: "Upper arm", depth: 2 },
      { name: "Base", depth: 1 },
    ]);
    const nested = await readFile(
      path.join(projectDirectory(project.id), project.latest!.nestedStep!),
      "utf8",
    );
    expect(nested.startsWith("ISO-10303-21;")).toBe(true);
    expect(nested.match(/NEXT_ASSEMBLY_USAGE_OCCURRENCE/g)?.length).toBe(6);
    expect(nested).toContain("PRODUCT('Arm'");
    expect(nested).toContain("PRODUCT('Hand'");
    expect(nested).toContain("PRODUCT('Upper arm'");
    expect(project.latest?.collisions?.checked).toBe(true);
    expect(project.latest?.collisions?.collisions).toBe(0);
  }, 240_000);

  it("reports exact B-Rep interference for a non-mated overlapping body", async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "cadgo-brep-collision-"));
    process.env.CADGO_BREP_DIR = directory;
    const base = createFeature("body", "Base");
    base.values = { ...base.values, body_id: "base", shape: "box", width: 40, depth: 40, height: 10, bore: 0 };
    const block = createFeature("body", "Block");
    block.values = { ...block.values, body_id: "block", shape: "box", width: 20, depth: 20, height: 10, bore: 0 };
    const collider = createFeature("body", "Collider");
    collider.values = { ...collider.values, body_id: "collider", shape: "box", width: 20, depth: 20, height: 10, bore: 0 };
    const mates = createFeature("mates", "Stack");
    mates.values = {
      mates: JSON.stringify([
        { type: "coincident", a: { body: "base", anchor: "top" }, b: { body: "block", anchor: "bottom" }, offset: 0 },
      ]),
    };
    const project = await createBrepProject("Interference kernel test", [base, block, collider, mates]);
    expect(project.latest?.validation.valid).toBe(true);
    expect(project.latest?.collisions?.checked).toBe(true);
    expect(project.latest?.collisions?.collisions).toBeGreaterThanOrEqual(1);
    expect(
      project.latest?.collisions?.pairs.some(
        (pair) => pair.status === "collision" && [pair.a, pair.b].includes("collider"),
      ),
    ).toBe(true);
  }, 240_000);

  it("imports a STEP as a base feature and cuts new holes into it", async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "cadgo-brep-import-"));
    process.env.CADGO_BREP_DIR = directory;
    const sourceProject = await createBrepProject("Import source");
    const stepPath = path.join(projectDirectory(sourceProject.id), sourceProject.latest!.step);
    const data = new Uint8Array(await readFile(stepPath));
    const imported = await importBrepProject("Imported base", data, "step");
    expect(imported.mode).toBe("imported");
    expect(imported.features?.[0].kind).toBe("import_base");
    expect(imported.latest?.validation.valid).toBe(true);
    const baseVolume = imported.latest!.metrics.volume;
    const baseFaces = imported.latest!.metrics.faces;

    const holes = createFeature("hole_pattern", "New 8 mm holes");
    holes.values = { diameter: 8, inset_x: 20, inset_y: 20, count_x: 2, count_y: 1, overshoot: 1 };
    const timeline = validateFeatureTimeline([...imported.features!, holes]);
    expect(timeline.ok).toBe(true);
    if (!timeline.ok) return;
    const built = await runBrepBuild(
      imported,
      projectDirectory(imported.id),
      featuresToSource(timeline.features),
      {},
    );
    expect(built.ok).toBe(true);
    if (built.ok) {
      expect(built.build.validation.valid).toBe(true);
      expect(built.build.metrics.volume).toBeLessThan(baseVolume - 500);
      expect(built.build.metrics.faces).toBeGreaterThan(baseFaces);
      expect(built.project.mode).toBe("imported");
    }
  }, 180_000);
});
