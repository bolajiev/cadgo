import {
  DEFAULT_SKETCH_PROFILE,
  polygonIsSimple,
  profileBounds,
  readSketchProfile,
  validateSketchArcsAndHoles,
  writeSketchProfile,
} from "../sketch/profile";
import {
  DEFAULT_ENTITY_SKETCH,
  entitySketchBounds,
  entitySketchSummary,
  parseEntitySketch,
  validateEntitySketch,
  writeEntitySketch,
} from "../sketch/entities";
import { bodyFromValues, parseMates, solveMates, type AssemblyBody, type AssemblyPlacement } from "./mates";
import { readSubassemblies, subassemblyDescendants, subassemblyPathLabel } from "./subassemblies";
import { IDENTITY_QUAT, quatToEulerXYZ } from "./transform";

export type BrepFeatureKind =
  | "sketch"
  | "constrained_sketch"
  | "sketch_entities"
  | "box"
  | "shell"
  | "revolve"
  | "pattern"
  | "feature_pattern"
  | "assembly"
  | "subassembly"
  | "body"
  | "mates"
  | "cylinder"
  | "hole_pattern"
  | "fillet"
  | "chamfer"
  | "import_base";

export type BrepFeature = {
  id: string;
  kind: BrepFeatureKind;
  name: string;
  values: Record<string, string | number>;
};

export type FeatureField = {
  key: string;
  label: string;
  type: "number" | "select" | "text" | "textarea";
  min?: number;
  max?: number;
  step?: number;
  options?: { value: string; label: string }[];
  readOnly?: boolean;
};

export const FEATURE_LABELS: Record<BrepFeatureKind, string> = {
  sketch: "Sketch & extrude",
  constrained_sketch: "Constrained sketch",
  sketch_entities: "Line / arc / spline sketch",
  box: "Box",
  shell: "Shell",
  revolve: "Revolve",
  pattern: "Pattern",
  feature_pattern: "Feature pattern",
  assembly: "Two-body assembly",
  subassembly: "Subassembly",
  body: "Assembly body",
  mates: "Assembly mates",
  cylinder: "Cylinder",
  hole_pattern: "Hole pattern",
  fillet: "Fillet",
  chamfer: "Chamfer",
  import_base: "Imported STEP base",
};

export const FEATURE_ICONS: Record<BrepFeatureKind, string> = {
  sketch: "plate",
  constrained_sketch: "cursor",
  sketch_entities: "grid",
  box: "cube",
  shell: "layers",
  revolve: "orbit",
  pattern: "grid",
  feature_pattern: "grid",
  assembly: "joint",
  subassembly: "layers",
  body: "cube",
  mates: "joint",
  cylinder: "orbit",
  hole_pattern: "grid",
  fillet: "orbit",
  chamfer: "joint",
  import_base: "download",
};

export function createFeature(kind: BrepFeatureKind, name?: string): BrepFeature {
  const id = `feat-${Math.random().toString(36).slice(2, 9)}`;
  const base = { id, kind, name: name ?? FEATURE_LABELS[kind] };
  switch (kind) {
    case "sketch":
      return {
        ...base,
        values: {
          mode: "rectangle",
          width: 60,
          depth: 40,
          height: 6,
          corner_radius: 6,
          diameter: 24,
          x: 0,
          y: 0,
          z: 0,
          operation: "add",
        },
      };
    case "constrained_sketch":
      return {
        ...base,
        values: {
          ...writeSketchProfile(DEFAULT_SKETCH_PROFILE),
          height: 6,
          operation: "add",
        },
      };
    case "sketch_entities":
      return {
        ...base,
        values: { ...writeEntitySketch(DEFAULT_ENTITY_SKETCH), height: 6, operation: "add" },
      };
    case "box":
      return { ...base, values: { width: 24, depth: 24, height: 12, x: 0, y: 0, z: 0, operation: "add" } };
    case "shell":
      return { ...base, values: { thickness: 2, open_face: "top" } };
    case "revolve":
      return {
        ...base,
        values: { profile_width: 8, profile_height: 20, offset: 30, angle: 360, operation: "add" },
      };
    case "pattern":
      return { ...base, values: { mode: "linear", count: 3, spacing_x: 30, spacing_y: 0, angle: 90 } };
    case "feature_pattern":
      return {
        ...base,
        values: { target: "", mode: "linear", count: 3, spacing_x: 30, spacing_y: 0, angle: 90 },
      };
    case "assembly":
      return {
        ...base,
        values: {
          base_width: 60,
          base_depth: 40,
          base_height: 10,
          bore_diameter: 12,
          pin_diameter: 10,
          pin_height: 40,
          mate_type: "concentric",
          mate_offset: 0,
        },
      };
    case "subassembly":
      return {
        ...base,
        values: { group_id: "assembly-1", parent_id: "" },
      };
    case "body":
      return {
        ...base,
        values: {
          body_id: "part-1",
          shape: "box",
          width: 40,
          depth: 30,
          height: 10,
          bore: 0,
          file: "",
          x: 0,
          y: 0,
          z: 0,
          group: "",
        },
      };
    case "mates":
      return { ...base, values: { mates: "[]" } };
    case "cylinder":
      return { ...base, values: { diameter: 16, height: 20, x: 0, y: 0, z: 0, operation: "add" } };
    case "hole_pattern":
      return {
        ...base,
        values: { diameter: 4.5, inset_x: 8, inset_y: 8, count_x: 2, count_y: 2, overshoot: 1 },
      };
    case "fillet":
      return { ...base, values: { radius: 2, selector: "vertical" } };
    case "chamfer":
      return { ...base, values: { size: 1, selector: "outer" } };
    case "import_base":
      return { ...base, values: { file: "baseline.step" } };
  }
}

export function defaultFeatures(): BrepFeature[] {
  const base = createFeature("constrained_sketch", "Base sketch");
  const chamfer = createFeature("chamfer", "Outer edge chamfer");
  chamfer.values = { ...chamfer.values, size: 2, selector: "outer" };
  const holes = createFeature("hole_pattern", "Corner holes");
  holes.values = { ...holes.values, diameter: 4.5, inset_x: 8, inset_y: 8, count_x: 2, count_y: 2 };
  return [base, chamfer, holes];
}

export function fieldsFor(feature: BrepFeature): FeatureField[] {
  const numeric = (
    key: string,
    label: string,
    min = 0,
    max = 500,
    step = 0.1,
  ): FeatureField => ({ key, label, type: "number", min, max, step });
  switch (feature.kind) {
    case "sketch": {
      const mode = String(feature.values.mode ?? "rectangle");
      const geometry: FeatureField[] =
        mode === "circle"
          ? [numeric("diameter", "Diameter", 1, 500)]
          : [
              numeric("width", "Width", 1, 500),
              numeric("depth", "Depth", 1, 500),
              numeric("corner_radius", "Corner radius", 0, 100),
            ];
      return [
        {
          key: "mode",
          label: "Profile",
          type: "select",
          options: [
            { value: "rectangle", label: "Rectangle" },
            { value: "circle", label: "Circle" },
          ],
        },
        ...geometry,
        numeric("height", "Extrude", 0.5, 500),
        numeric("x", "X", -500, 500),
        numeric("y", "Y", -500, 500),
        numeric("z", "Z", -500, 500),
        {
          key: "operation",
          label: "Operation",
          type: "select",
          options: [
            { value: "add", label: "Add material" },
            { value: "cut", label: "Cut material" },
          ],
        },
      ];
    }
    case "constrained_sketch":
      return [
        numeric("height", "Extrude", 0.5, 500),
        {
          key: "operation",
          label: "Operation",
          type: "select",
          options: [
            { value: "add", label: "Add material" },
            { value: "cut", label: "Cut material" },
          ],
        },
      ];
    case "sketch_entities":
      return [
        numeric("height", "Extrude", 0.5, 500),
        {
          key: "operation",
          label: "Operation",
          type: "select",
          options: [
            { value: "add", label: "Add material" },
            { value: "cut", label: "Cut material" },
          ],
        },
      ];
    case "box":
      return [
        numeric("width", "Width", 0.5, 500),
        numeric("depth", "Depth", 0.5, 500),
        numeric("height", "Height", 0.5, 500),
        numeric("x", "X", -500, 500),
        numeric("y", "Y", -500, 500),
        numeric("z", "Z", -500, 500),
        {
          key: "operation",
          label: "Operation",
          type: "select",
          options: [
            { value: "add", label: "Add material" },
            { value: "cut", label: "Cut material" },
          ],
        },
      ];
    case "shell":
      return [
        numeric("thickness", "Wall thickness", 0.1, 100),
        {
          key: "open_face",
          label: "Opening",
          type: "select",
          options: [
            { value: "top", label: "Open top" },
            { value: "bottom", label: "Open bottom" },
            { value: "both", label: "Open top and bottom" },
            { value: "none", label: "Closed cavity" },
          ],
        },
      ];
    case "revolve":
      return [
        numeric("profile_width", "Profile width", 0.5, 500),
        numeric("profile_height", "Profile height", 0.5, 500),
        numeric("offset", "Axis offset", 0, 500),
        numeric("angle", "Angle", 1, 360, 1),
        {
          key: "operation",
          label: "Operation",
          type: "select",
          options: [
            { value: "add", label: "Add material" },
            { value: "cut", label: "Cut material" },
          ],
        },
      ];
    case "pattern":
      return [
        {
          key: "mode",
          label: "Pattern",
          type: "select",
          options: [
            { value: "linear", label: "Linear" },
            { value: "circular", label: "Circular" },
          ],
        },
        { ...numeric("count", "Count", 1, 24, 1), step: 1 },
        numeric("spacing_x", "X spacing", -500, 500),
        numeric("spacing_y", "Y spacing", -500, 500),
        numeric("angle", "Angle step", 1, 360, 1),
      ];
    case "feature_pattern":
      return [
        {
          key: "mode",
          label: "Pattern",
          type: "select",
          options: [
            { value: "linear", label: "Linear" },
            { value: "circular", label: "Circular" },
          ],
        },
        { ...numeric("count", "Total count", 2, 64, 1), step: 1 },
        numeric("spacing_x", "X spacing", -500, 500),
        numeric("spacing_y", "Y spacing", -500, 500),
        numeric("angle", "Angle step", 1, 360, 1),
      ];
    case "subassembly":
      return [
        { key: "group_id", label: "Group id", type: "text" },
        { key: "parent_id", label: "Parent group (blank = root)", type: "text" },
      ];
    case "body":
      return [
        { key: "body_id", label: "Body id", type: "text" },
        {
          key: "shape",
          label: "Shape",
          type: "select",
          options: [
            { value: "box", label: "Box" },
            { value: "cylinder", label: "Cylinder" },
            { value: "step", label: "Imported STEP" },
          ],
        },
        numeric("width", "Width / diameter", 0.1, 500),
        numeric("depth", "Depth", 0.1, 500),
        numeric("height", "Height", 0.1, 500),
        numeric("bore", "Bore diameter", 0, 200),
        { key: "file", label: "STEP file", type: "text" },
        numeric("x", "Initial X", -500, 500),
        numeric("y", "Initial Y", -500, 500),
        numeric("z", "Initial Z", -500, 500),
        { key: "group", label: "Subassembly", type: "text" },
      ];
    case "mates":
      return [{ key: "mates", label: "Mates JSON", type: "textarea" }];
    case "cylinder":
      return [
        numeric("diameter", "Diameter", 0.5, 500),
        numeric("height", "Height", 0.5, 500),
        numeric("x", "X", -500, 500),
        numeric("y", "Y", -500, 500),
        numeric("z", "Z", -500, 500),
        {
          key: "operation",
          label: "Operation",
          type: "select",
          options: [
            { value: "add", label: "Add material" },
            { value: "cut", label: "Cut material" },
          ],
        },
      ];
    case "assembly":
      return [
        numeric("base_width", "Base width", 1, 500),
        numeric("base_depth", "Base depth", 1, 500),
        numeric("base_height", "Base height", 0.5, 200),
        numeric("bore_diameter", "Bore diameter", 0.5, 200),
        numeric("pin_diameter", "Pin diameter", 0.1, 200),
        numeric("pin_height", "Pin height", 0.5, 500),
        {
          key: "mate_type",
          label: "Mate",
          type: "select",
          options: [
            { value: "concentric", label: "Concentric" },
            { value: "coincident", label: "Coincident faces" },
            { value: "distance", label: "Face distance" },
          ],
        },
        numeric("mate_offset", "Mate offset", 0, 500),
      ];
    case "hole_pattern":
      return [
        numeric("diameter", "Hole diameter", 0.5, 100),
        numeric("inset_x", "X inset", 0, 200),
        numeric("inset_y", "Y inset", 0, 200),
        { ...numeric("count_x", "X count", 1, 20, 1), step: 1 },
        { ...numeric("count_y", "Y count", 1, 20, 1), step: 1 },
        numeric("overshoot", "Through overshoot", 0.1, 20),
      ];
    case "fillet":
      return [
        numeric("radius", "Radius", 0.1, 100),
        {
          key: "selector",
          label: "Edges",
          type: "select",
          options: [
            { value: "vertical", label: "Vertical edges" },
            { value: "top", label: "Top face edges" },
            { value: "all", label: "All edges" },
          ],
        },
      ];
    case "chamfer":
      return [
        numeric("size", "Chamfer size", 0.1, 100),
        {
          key: "selector",
          label: "Edges",
          type: "select",
          options: [
            { value: "outer", label: "Outer perimeter" },
            { value: "top", label: "Top face edges" },
          ],
        },
      ];
    case "import_base":
      return [{ key: "file", label: "STEP file", type: "text", readOnly: true }];
  }
}

export function featureSummary(feature: BrepFeature, allFeatures?: BrepFeature[]): string {
  const v = feature.values;
  switch (feature.kind) {
    case "sketch":
      return String(v.mode ?? "rectangle") === "circle"
        ? `⌀${v.diameter} × ${v.height} mm`
        : `${v.width} × ${v.depth} × ${v.height} mm`;
    case "constrained_sketch": {
      const profile = readSketchProfile(feature.values);
      if (!profile) return "Invalid sketch profile";
      const bounds = profileBounds(profile);
      const arcs = profile.cornerRadius > 0 ? ` · R${profile.cornerRadius} corners` : "";
      const holes = profile.holes.length ? ` · ${profile.holes.length} holes` : "";
      return `${profile.points.length} vertices · ${bounds.width} × ${bounds.depth} × ${v.height} mm${arcs}${holes} · ${v.operation}`;
    }
    case "sketch_entities": {
      const sketch = parseEntitySketch(feature.values);
      if (!sketch) return "Invalid line/arc sketch";
      return `${entitySketchSummary(sketch)} · ${v.height} mm · ${v.operation}`;
    }
    case "box":
      return `${v.width} × ${v.depth} × ${v.height} mm · ${v.operation}`;
    case "shell":
      return `${v.thickness} mm wall · ${v.open_face} opening`;
    case "revolve":
      return `⌀${(Number(v.offset) + Number(v.profile_width) / 2) * 2} × ${v.profile_height} mm · ${v.angle}° · ${v.operation}`;
    case "pattern":
      return `${v.mode} × ${v.count}${v.mode === "linear" ? ` · ${v.spacing_x}, ${v.spacing_y} mm` : ` · ${v.angle}°`}`;
    case "feature_pattern": {
      const target = allFeatures?.find((entry) => entry.id === String(v.target ?? ""));
      return `${v.mode} × ${v.count} · ${target?.name ?? "choose target"}${v.mode === "linear" ? ` · ${v.spacing_x}, ${v.spacing_y} mm` : ` · ${v.angle}°`}`;
    }
    case "cylinder":
      return `⌀${v.diameter} × ${v.height} mm · ${v.operation}`;
    case "assembly":
      return `2 bodies · ${v.mate_type} · ⌀${v.pin_diameter} pin in ⌀${v.bore_diameter} bore · ${v.base_width} × ${v.base_depth} × ${v.base_height} mm`;
    case "subassembly":
      return `${v.group_id}${v.parent_id ? ` · inside ${v.parent_id}` : " · root group"}`;
    case "body": {
      const bore = Number(v.bore) > 0 ? ` · ⌀${v.bore} bore` : "";
      const group = v.group ? ` · group ${v.group}` : "";
      if (v.shape === "cylinder") return `${v.body_id} · ⌀${v.width} × ${v.height} mm${bore}${group}`;
      if (v.shape === "step") return `${v.body_id} · STEP · declared ${v.width} × ${v.depth} × ${v.height} mm${bore}${group}`;
      return `${v.body_id} · box · ${v.width} × ${v.depth} × ${v.height} mm${bore}${group}`;
    }
    case "mates":
      try {
        const mates = JSON.parse(String(v.mates ?? "[]")) as unknown[];
        return `${Array.isArray(mates) ? mates.length : 0} simultaneous mate${mates.length === 1 ? "" : "s"}`;
      } catch {
        return "Invalid mates JSON";
      }
    case "hole_pattern":
      return `${v.count_x} × ${v.count_y} · ⌀${v.diameter} mm`;
    case "fillet":
      return `R${v.radius} · ${v.selector}`;
    case "chamfer":
      return `${v.size} mm · ${v.selector}`;
    case "import_base":
      return String(v.file);
  }
}

const PATTERNABLE_KINDS = new Set<BrepFeatureKind>([
  "sketch",
  "constrained_sketch",
  "sketch_entities",
  "box",
  "cylinder",
  "revolve",
  "hole_pattern",
]);

export function isPatternableFeature(feature: BrepFeature): boolean {
  if (!PATTERNABLE_KINDS.has(feature.kind)) return false;
  if (feature.kind === "hole_pattern") return true;
  return String(feature.values.operation ?? "add") === "add" || String(feature.values.operation ?? "add") === "cut";
}

function num(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function format(value: number): string {
  return String(value);
}

function placementSource(variable: string, placement: AssemblyPlacement): string {
  const [rx, ry, rz] = quatToEulerXYZ(placement.rotation);
  const rotated =
    Math.abs(rx) + Math.abs(ry) + Math.abs(rz) < 1e-9
      ? variable
      : `${variable}.rotate(Axis.X, ${format(rx)}).rotate(Axis.Y, ${format(ry)}).rotate(Axis.Z, ${format(rz)})`;
  return `${rotated}.translate((${format(placement.x)}, ${format(placement.y)}, ${format(placement.z)}))`;
}

function variable(prefix: string, key: string): string {
  return `${prefix}_${key.replace(/[^a-zA-Z0-9_]/g, "_")}`;
}

function numericValues(feature: BrepFeature): [string, number][] {
  return Object.entries(feature.values)
    .filter(([, value]) => typeof value === "number" && Number.isFinite(value))
    .map(([key, value]) => [key, value as number]);
}

/**
 * Turn the feature timeline into a complete, parameterised build123d script.
 * Every numeric field becomes a top-level variable; no driving dimension is
 * hidden inside the generated calls.
 */
export function featuresToSource(features: BrepFeature[]): string {
  if (!features.length) throw new Error("Add at least one feature.");
  const lines: string[] = [
    "# Cadgo feature timeline — generated build123d",
    "# Edit the timeline, not this script. Every numeric field is a top-level parameter.",
    "",
  ];
  const hasHoles = features.some((feature) => feature.kind === "hole_pattern");
  let part: string | null = null;
  let gridHelper = false;
  let matesPlaced = false;
  const shapeFeatures = new Map<string, { variable: string; operation: "add" | "cut"; name: string }>();
  const bodies = new Map<string, { variable: string; body: AssemblyBody }>();
  const bodyVariables = new Set<string>();
  const subassemblies = readSubassemblies(features);
  if (!subassemblies) {
    throw new Error("Subassembly ids must be unique, start with a letter and use only letters, digits, _ or -.");
  }
  const namedAssembly =
    features.some((feature) => feature.kind === "mates") &&
    features.every(
      (feature) =>
        feature.kind === "body" || feature.kind === "mates" || feature.kind === "subassembly",
    );
  const namedBodies: Array<{ id: string; variable: string }> = [];

  for (let index = 0; index < features.length; index++) {
    const feature = features[index];
    const p = `f${index + 1}`;
    if (feature.kind !== "subassembly") {
      lines.push(`# ${FEATURE_LABELS[feature.kind]} — ${feature.name}`);
    }
    for (const [key, value] of numericValues(feature)) {
      lines.push(`${variable(p, key)} = ${format(value)}`);
    }
    lines.push("");

    if (feature.kind === "subassembly") {
      const groupId = String(feature.values.group_id ?? "").trim();
      lines.push(
        `# Subassembly ${subassemblyPathLabel(groupId, subassemblies)} — ${feature.name}`,
      );
      lines.push("");
      continue;
    }

    if (feature.kind === "body") {
      if (matesPlaced) throw new Error("Add every assembly body before the mates feature.");
      const body = bodyFromValues(String(feature.values.body_id ?? ""), feature.values);
      if (!body) throw new Error("An assembly body needs a unique id, positive dimensions, a bore smaller than its body and a STEP file for imported bodies.");
      if (body.group && !subassemblies.some((group) => group.id === body.group)) {
        throw new Error(`Body ${body.id} references unknown subassembly ${body.group}.`);
      }
      if (bodies.has(body.id)) throw new Error(`Duplicate assembly body id: ${body.id}`);
      const bodyVariable = `${p}_body_${body.id.replace(/[^A-Za-z0-9_]/g, "_")}`;
      if (bodyVariables.has(bodyVariable)) throw new Error("Two assembly body ids produce the same generated variable name.");
      bodyVariables.add(bodyVariable);
      if (body.shape === "box") {
        lines.push(`${bodyVariable} = Box(${variable(p, "width")}, ${variable(p, "depth")}, ${variable(p, "height")})`);
        if (body.bore > 0) {
          lines.push(
            `${bodyVariable} = ${bodyVariable} - Cylinder(radius=${variable(p, "bore")} / 2, height=${variable(p, "height")} + 2)`,
          );
        }
      } else if (body.shape === "cylinder") {
        lines.push(`${bodyVariable} = Cylinder(radius=${variable(p, "width")} / 2, height=${variable(p, "height")})`);
        if (body.bore > 0) {
          lines.push(
            `${bodyVariable} = ${bodyVariable} - Cylinder(radius=${variable(p, "bore")} / 2, height=${variable(p, "height")} + 2)`,
          );
        }
      } else {
        const file = pathSafe(String(body.file ?? "baseline.step"));
        const importer = /\.brep$/i.test(file) ? "import_brep" : "import_step";
        lines.push(`${bodyVariable} = ${importer}(${JSON.stringify(file)})`);
        lines.push(`${bodyVariable}_bb = ${bodyVariable}.bounding_box()`);
        lines.push(
          `${bodyVariable} = ${bodyVariable}.translate((-( ${bodyVariable}_bb.min.X + ${bodyVariable}_bb.max.X) / 2, -( ${bodyVariable}_bb.min.Y + ${bodyVariable}_bb.max.Y) / 2, -( ${bodyVariable}_bb.min.Z + ${bodyVariable}_bb.max.Z) / 2))`,
        );
      }
      bodies.set(body.id, { variable: bodyVariable, body });
      lines.push("");
      continue;
    }

    if (feature.kind === "mates") {
      if (matesPlaced) throw new Error("A timeline can contain only one mates feature.");
      matesPlaced = true;
      const bodyList = [...bodies.values()];
      if (!bodyList.length) throw new Error("Add at least one assembly body before mates.");
      const mates = parseMates(feature.values.mates, bodyList.map((entry) => entry.body));
      if (!mates) throw new Error("The assembly mates JSON is invalid.");
      for (const mate of mates) {
        if (!mate.group) continue;
        if (!subassemblies.some((group) => group.id === mate.group)) {
          throw new Error(`A mate references unknown subassembly ${mate.group}.`);
        }
        const members = subassemblyDescendants(mate.group, subassemblies);
        const groupA = bodies.get(mate.a.body)?.body.group ?? "";
        const groupB = bodies.get(mate.b.body)?.body.group ?? "";
        if (!members.has(groupA) && !members.has(groupB)) {
          throw new Error(
            `Mate between ${mate.a.body} and ${mate.b.body} is scoped to ${mate.group}, but neither body belongs to that subassembly.`,
          );
        }
      }
      const solved = solveMates(bodyList.map((entry) => entry.body), mates);
      if (!solved.ok) throw new Error(solved.error);
      lines.push(
        `# Assembly solve: ${solved.solver.mode} mode · ${solved.solver.iterations} iteration(s) · max residual ${format(solved.solver.maxResidual)} mm`,
      );
      const placed: string[] = [];
      for (const entry of bodyList) {
        const placement = solved.placements.get(entry.body.id)!;
        const placedVariable = `${entry.variable}_placed`;
        lines.push(`${placedVariable} = ${placementSource(entry.variable, placement)}`);
        placed.push(placedVariable);
        if (namedAssembly) namedBodies.push({ id: entry.body.id, variable: placedVariable });
      }
      lines.push(`${p}_assembly = Compound([${placed.join(", ")}])`);
      if (part) {
        lines.push(`part = part + ${p}_assembly`);
      } else {
        lines.push(`part = ${p}_assembly`);
        part = "part";
      }
      lines.push("");
      continue;
    }

    if (feature.kind === "import_base") {
      if (part) throw new Error("An imported STEP base must be the first feature.");
      const file = pathSafe(String(feature.values.file ?? "baseline.step"));
      const importer = /\.brep$/i.test(file) ? "import_brep" : "import_step";
      lines.push(`part = ${importer}(${JSON.stringify(file)})`);
      part = "part";
      lines.push("");
      continue;
    }

    if (feature.kind === "constrained_sketch") {
      const profile = readSketchProfile(feature.values);
      if (!profile) throw new Error("The constrained sketch profile is invalid.");
      if (!polygonIsSimple(profile.points)) throw new Error("The constrained sketch crosses itself.");
      for (const constraint of profile.constraints) {
        const a = profile.points[constraint.edge];
        const b = profile.points[(constraint.edge + 1) % profile.points.length];
        if (constraint.type === "horizontal" && Math.abs(a[1] - b[1]) > 0.05) {
          throw new Error("The constrained sketch is not solved. Open the profile editor and apply it.");
        }
        if (constraint.type === "vertical" && Math.abs(a[0] - b[0]) > 0.05) {
          throw new Error("The constrained sketch is not solved. Open the profile editor and apply it.");
        }
      }
      for (let edge = 0; edge < profile.lengths.length; edge += 1) {
        const dimension = profile.lengths[edge];
        if (dimension === null) continue;
        const a = profile.points[edge];
        const b = profile.points[(edge + 1) % profile.points.length];
        if (Math.abs(Math.hypot(b[0] - a[0], b[1] - a[1]) - dimension) > 0.05) {
          throw new Error("A sketch dimension does not match the profile. Open the editor and apply the solved profile.");
        }
      }
      const boundaryError = validateSketchArcsAndHoles(profile);
      if (boundaryError) throw new Error(boundaryError);
      profile.points.forEach(([x, y], pointIndex) => {
        lines.push(`${p}_p${pointIndex}_x = ${format(x)}`);
        lines.push(`${p}_p${pointIndex}_y = ${format(y)}`);
      });
      lines.push(
        `${p}_points = [${profile.points
          .map((_, pointIndex) => `(${p}_p${pointIndex}_x, ${p}_p${pointIndex}_y)`)
          .join(", ")}]`,
      );
      lines.push(`${p}_profile = Polyline(*${p}_points, close=True)`);
      lines.push(`${p}_face = make_face(${p}_profile)`);
      if (profile.cornerRadius > 0) {
        lines.push(`${p}_face = fillet(${p}_face.vertices(), radius=${variable(p, "corner_radius")})`);
      }
      profile.holes.forEach((hole, holeIndex) => {
        lines.push(`${p}_hole${holeIndex}_x = ${format(hole.x)}`);
        lines.push(`${p}_hole${holeIndex}_y = ${format(hole.y)}`);
        lines.push(`${p}_hole${holeIndex}_r = ${format(hole.radius)}`);
        lines.push(
          `${p}_face = ${p}_face - Circle(${p}_hole${holeIndex}_r).located(Location((${p}_hole${holeIndex}_x, ${p}_hole${holeIndex}_y)))`,
        );
      });
      lines.push(`${p}_shape = extrude(${p}_face, amount=${variable(p, "height")})`);
      if (part) {
        const operation = String(feature.values.operation ?? "add");
        lines.push(`${operation === "cut" ? `part = part - ${p}_shape` : `part = part + ${p}_shape`}`);
      } else {
        if (String(feature.values.operation ?? "add") === "cut") {
          throw new Error("The first feature must add material or import a STEP base.");
        }
        lines.push(`part = ${p}_shape`);
        part = "part";
      }
      shapeFeatures.set(feature.id, {
        variable: `${p}_shape`,
        operation: String(feature.values.operation ?? "add") === "cut" ? "cut" : "add",
        name: feature.name,
      });
      lines.push("");
      continue;
    }

    if (feature.kind === "sketch") {
      const mode = String(feature.values.mode ?? "rectangle");
      if (mode === "circle") {
        lines.push(`${p}_profile = Circle(${variable(p, "diameter")} / 2)`);
      } else {
        lines.push(`${p}_profile = Rectangle(${variable(p, "width")}, ${variable(p, "depth")})`);
        lines.push(`if ${variable(p, "corner_radius")} > 0:`);
        lines.push(`    ${p}_profile = fillet(${p}_profile.vertices(), radius=${variable(p, "corner_radius")})`);
      }
      lines.push(`${p}_shape = extrude(${p}_profile, amount=${variable(p, "height")})`);
      lines.push(
        `${p}_shape = ${p}_shape.translate((${variable(p, "x")}, ${variable(p, "y")}, ${variable(p, "z")}))`,
      );
      if (part) {
        const operation = String(feature.values.operation ?? "add");
        lines.push(`${operation === "cut" ? `part = part - ${p}_shape` : `part = part + ${p}_shape`}`);
      } else {
        if (String(feature.values.operation ?? "add") === "cut") {
          throw new Error("The first feature must add material or import a STEP base.");
        }
        lines.push(`part = ${p}_shape`);
        part = "part";
      }
      shapeFeatures.set(feature.id, {
        variable: `${p}_shape`,
        operation: String(feature.values.operation ?? "add") === "cut" ? "cut" : "add",
        name: feature.name,
      });
      lines.push("");
      continue;
    }

    if (feature.kind === "sketch_entities") {
      const sketch = parseEntitySketch(feature.values);
      if (!sketch) throw new Error("The line/arc sketch is invalid.");
      const validation = validateEntitySketch(sketch);
      if (validation) throw new Error(validation);
      const outerLoops = sketch.loops.filter((loop) => loop.role === "outer");
      const holeLoops = sketch.loops.filter((loop) => loop.role === "hole");
      const loopFaces: Array<{ name: string; role: "outer" | "hole" }> = [];
      sketch.loops.forEach((loop, loopIndex) => {
        if (loop.role === "construction") return;
        const loopName = `${p}_l${loopIndex}`;
        if (loop.segments.length === 1 && loop.segments[0].type === "circle") {
          const circle = loop.segments[0];
          lines.push(`${loopName}_cx = ${format(circle.center[0])}`);
          lines.push(`${loopName}_cy = ${format(circle.center[1])}`);
          lines.push(`${loopName}_r = ${format(circle.radius)}`);
          lines.push(
            `${loopName}_face = Circle(${loopName}_r).located(Location((${loopName}_cx, ${loopName}_cy)))`,
          );
        } else {
          const edges: string[] = [];
          loop.segments.forEach((segment, segmentIndex) => {
            const segmentName = `${loopName}_s${segmentIndex}`;
            if (segment.type === "line") {
              lines.push(`${segmentName}_x1 = ${format(segment.start[0])}`);
              lines.push(`${segmentName}_y1 = ${format(segment.start[1])}`);
              lines.push(`${segmentName}_x2 = ${format(segment.end[0])}`);
              lines.push(`${segmentName}_y2 = ${format(segment.end[1])}`);
              edges.push(`Line((${segmentName}_x1, ${segmentName}_y1), (${segmentName}_x2, ${segmentName}_y2))`);
            } else if (segment.type === "arc") {
              lines.push(`${segmentName}_x1 = ${format(segment.start[0])}`);
              lines.push(`${segmentName}_y1 = ${format(segment.start[1])}`);
              lines.push(`${segmentName}_xm = ${format(segment.mid[0])}`);
              lines.push(`${segmentName}_ym = ${format(segment.mid[1])}`);
              lines.push(`${segmentName}_x2 = ${format(segment.end[0])}`);
              lines.push(`${segmentName}_y2 = ${format(segment.end[1])}`);
              edges.push(
                `ThreePointArc((${segmentName}_x1, ${segmentName}_y1), (${segmentName}_xm, ${segmentName}_ym), (${segmentName}_x2, ${segmentName}_y2))`,
              );
            } else if (segment.type === "spline") {
              const splinePoints = segment.points.map((point, pointIndex) => {
                lines.push(`${segmentName}_p${pointIndex}_x = ${format(point[0])}`);
                lines.push(`${segmentName}_p${pointIndex}_y = ${format(point[1])}`);
                return `(${segmentName}_p${pointIndex}_x, ${segmentName}_p${pointIndex}_y)`;
              });
              edges.push(`Spline(${splinePoints.join(", ")})`);
            }
          });
          lines.push(`${loopName}_edges = [${edges.join(", ")}]`);
          lines.push(`${loopName}_face = make_face(${loopName}_edges)`);
        }
        loop.cornerRadii.forEach((radius, cornerIndex) => {
          if (radius <= 0.01) return;
          const segment = loop.segments[cornerIndex];
          const corner =
            segment.type === "spline"
              ? segment.points[0]
              : segment.type === "circle"
                ? null
                : segment.start;
          if (!corner) return;
          const cornerName = `${loopName}_corner${cornerIndex}`;
          lines.push(`${cornerName}_x = ${format(corner[0])}`);
          lines.push(`${cornerName}_y = ${format(corner[1])}`);
          lines.push(`${cornerName}_r = ${format(radius)}`);
          lines.push(
            `${loopName}_face = fillet([min(${loopName}_face.vertices(), key=lambda v: (v.center().X - ${cornerName}_x) ** 2 + (v.center().Y - ${cornerName}_y) ** 2)], radius=${cornerName}_r)`,
          );
        });
        lines.push(`${loopName}_shape = extrude(${loopName}_face, amount=${variable(p, "height")})`);
        loopFaces.push({ name: `${loopName}_shape`, role: loop.role });
      });
      const outerFaces = loopFaces.filter((face) => face.role === "outer").map((face) => face.name);
      if (!outerFaces.length) throw new Error("The line/arc sketch has no outer loop.");
      lines.push(`${p}_shape = ${outerFaces[0]}`);
      for (let index = 1; index < outerFaces.length; index += 1) {
        lines.push(`${p}_shape = ${p}_shape + ${outerFaces[index]}`);
      }
      let holeIndex = 0;
      sketch.loops.forEach((loop, loopIndex) => {
        if (loop.role !== "hole") return;
        if (loop.segments.length === 1 && loop.segments[0].type === "circle") {
          const circle = loop.segments[0];
          lines.push(`${p}_hole${holeIndex}_x = ${format(circle.center[0])}`);
          lines.push(`${p}_hole${holeIndex}_y = ${format(circle.center[1])}`);
          lines.push(`${p}_hole${holeIndex}_r = ${format(circle.radius)}`);
          lines.push(
            `${p}_hole${holeIndex} = Cylinder(${p}_hole${holeIndex}_r, ${variable(p, "height")} + 2).located(Location((${p}_hole${holeIndex}_x, ${p}_hole${holeIndex}_y, -1)))`,
          );
        } else {
          lines.push(
            `${p}_hole${holeIndex} = extrude(${p}_l${loopIndex}_face, amount=${variable(p, "height")} + 2).translate((0, 0, -1))`,
          );
        }
        lines.push(`${p}_shape = ${p}_shape - ${p}_hole${holeIndex}`);
        holeIndex += 1;
      });
      if (part) {
        const operation = String(feature.values.operation ?? "add");
        lines.push(`${operation === "cut" ? `part = part - ${p}_shape` : `part = part + ${p}_shape`}`);
      } else {
        if (String(feature.values.operation ?? "add") === "cut") {
          throw new Error("The first feature must add material or import a STEP base.");
        }
        lines.push(`part = ${p}_shape`);
        part = "part";
      }
      shapeFeatures.set(feature.id, {
        variable: `${p}_shape`,
        operation: String(feature.values.operation ?? "add") === "cut" ? "cut" : "add",
        name: feature.name,
      });
      lines.push("");
      continue;
    }

    if (feature.kind === "shell") {
      if (!part) throw new Error("Add a base feature before a shell.");
      const openFace = String(feature.values.open_face ?? "top");
      if (openFace === "top") {
        lines.push(`${p}_openings = [part.faces().sort_by(Axis.Z)[-1]]`);
        lines.push(`part = offset(part, amount=-${variable(p, "thickness")}, openings=${p}_openings)`);
      } else if (openFace === "bottom") {
        lines.push(`${p}_openings = [part.faces().sort_by(Axis.Z)[0]]`);
        lines.push(`part = offset(part, amount=-${variable(p, "thickness")}, openings=${p}_openings)`);
      } else if (openFace === "both") {
        lines.push(`${p}_openings = [part.faces().sort_by(Axis.Z)[0], part.faces().sort_by(Axis.Z)[-1]]`);
        lines.push(`part = offset(part, amount=-${variable(p, "thickness")}, openings=${p}_openings)`);
      } else {
        lines.push(`part = offset(part, amount=-${variable(p, "thickness")})`);
      }
      lines.push("");
      continue;
    }

    if (feature.kind === "revolve") {
      lines.push(
        `${p}_profile = (Plane.XZ * Rectangle(${variable(p, "profile_width")}, ${variable(p, "profile_height")})).translate((${variable(p, "offset")}, 0, 0))`,
      );
      lines.push(`${p}_shape = revolve(${p}_profile, Axis.Z, ${variable(p, "angle")})`);
      if (part) {
        const operation = String(feature.values.operation ?? "add");
        lines.push(`${operation === "cut" ? `part = part - ${p}_shape` : `part = part + ${p}_shape`}`);
      } else {
        if (String(feature.values.operation ?? "add") === "cut") {
          throw new Error("The first feature must add material or import a STEP base.");
        }
        lines.push(`part = ${p}_shape`);
        part = "part";
      }
      shapeFeatures.set(feature.id, {
        variable: `${p}_shape`,
        operation: String(feature.values.operation ?? "add") === "cut" ? "cut" : "add",
        name: feature.name,
      });
      lines.push("");
      continue;
    }

    if (feature.kind === "feature_pattern") {
      if (!part) throw new Error("Add a base feature before a feature pattern.");
      const targetId = String(feature.values.target ?? "");
      const target = shapeFeatures.get(targetId);
      if (!target) {
        throw new Error("Choose an earlier box, cylinder, sketch, revolve or hole pattern as the feature pattern target.");
      }
      const mode = String(feature.values.mode ?? "linear");
      const count = Math.floor(Number(feature.values.count));
      if (!(count >= 2)) throw new Error("A feature pattern needs a total count of at least 2.");
      lines.push(`${p}_seed = ${target.variable}`);
      lines.push(`for ${p}_index in range(1, int(${variable(p, "count")})):`);
      if (mode === "circular") {
        lines.push(`    ${p}_copy = ${p}_seed.rotate(Axis.Z, ${variable(p, "angle")} * ${p}_index)`);
      } else {
        lines.push(
          `    ${p}_copy = ${p}_seed.translate((${variable(p, "spacing_x")} * ${p}_index, ${variable(p, "spacing_y")} * ${p}_index, 0))`,
        );
      }
      lines.push(`    part = part ${target.operation === "cut" ? "-" : "+"} ${p}_copy`);
      lines.push("");
      continue;
    }

    if (feature.kind === "pattern") {
      if (!part) throw new Error("Add a base feature before a pattern.");
      const mode = String(feature.values.mode ?? "linear");
      lines.push(`${p}_seed = part`);
      if (mode === "circular") {
        lines.push(`for ${p}_index in range(1, int(${variable(p, "count")})):`);
        lines.push(
          `    part = part + ${p}_seed.rotate(Axis.Z, ${variable(p, "angle")} * ${p}_index)`,
        );
      } else {
        lines.push(`for ${p}_index in range(1, int(${variable(p, "count")})):`);
        lines.push(
          `    part = part + ${p}_seed.translate((${variable(p, "spacing_x")} * ${p}_index, ${variable(p, "spacing_y")} * ${p}_index, 0))`,
        );
      }
      lines.push("");
      continue;
    }

    if (feature.kind === "assembly") {
      const pinDiameter = Number(feature.values.pin_diameter);
      const boreDiameter = Number(feature.values.bore_diameter);
      const mateType = String(feature.values.mate_type ?? "concentric");
      if (!["concentric", "coincident", "distance"].includes(mateType)) {
        throw new Error("The assembly mate must be concentric, coincident or distance.");
      }
      if (!(pinDiameter > 0) || !(boreDiameter > pinDiameter)) {
        throw new Error("The assembly pin must be smaller than the bore.");
      }
      const baseHeight = variable(p, "base_height");
      const pinHeight = variable(p, "pin_height");
      lines.push(`${p}_base = Box(${variable(p, "base_width")}, ${variable(p, "base_depth")}, ${baseHeight}).translate((0, 0, ${baseHeight} / 2))`);
      lines.push(
        `${p}_base = ${p}_base - Cylinder(radius=${variable(p, "bore_diameter")} / 2, height=${baseHeight} + 2).translate((0, 0, ${baseHeight} / 2))`,
      );
      if (mateType === "concentric") {
        lines.push(`${p}_pin_bottom = (${baseHeight} - ${pinHeight}) / 2`);
      } else if (mateType === "coincident") {
        lines.push(`${p}_pin_bottom = ${baseHeight}`);
      } else {
        lines.push(`${p}_pin_bottom = ${baseHeight} + ${variable(p, "mate_offset")}`);
      }
      lines.push(
        `${p}_pin = Cylinder(radius=${variable(p, "pin_diameter")} / 2, height=${pinHeight}).translate((0, 0, ${p}_pin_bottom + ${pinHeight} / 2))`,
      );
      lines.push(`${p}_assembly = Compound([${p}_base, ${p}_pin])`);
      if (part) {
        lines.push(`part = part + ${p}_assembly`);
      } else {
        lines.push(`part = ${p}_assembly`);
        part = "part";
      }
      lines.push("");
      continue;
    }

    if (feature.kind === "box" || feature.kind === "cylinder") {
      if (feature.kind === "box") {
        lines.push(
          `${p}_shape = Box(${variable(p, "width")}, ${variable(p, "depth")}, ${variable(p, "height")})`,
        );
      } else {
        lines.push(
          `${p}_shape = Cylinder(radius=${variable(p, "diameter")} / 2, height=${variable(p, "height")})`,
        );
      }
      lines.push(
        `${p}_shape = ${p}_shape.translate((${variable(p, "x")}, ${variable(p, "y")}, ${variable(p, "z")}))`,
      );
      if (part) {
        const operation = String(feature.values.operation ?? "add");
        lines.push(`${operation === "cut" ? `part = part - ${p}_shape` : `part = part + ${p}_shape`}`);
      } else {
        if (String(feature.values.operation ?? "add") === "cut") {
          throw new Error("The first feature must add material or import a STEP base.");
        }
        lines.push(`part = ${p}_shape`);
        part = "part";
      }
      shapeFeatures.set(feature.id, {
        variable: `${p}_shape`,
        operation: String(feature.values.operation ?? "add") === "cut" ? "cut" : "add",
        name: feature.name,
      });
      lines.push("");
      continue;
    }

    if (feature.kind === "hole_pattern") {
      if (!part) throw new Error("Add a base feature before holes.");
      if (!gridHelper) {
        lines.push("def f_grid(lo, hi, count, inset):");
        lines.push("    if count <= 1:");
        lines.push("        return [(lo + hi) / 2]");
        lines.push("    return [lo + inset + i * ((hi - lo - 2 * inset) / (count - 1)) for i in range(count)]");
        lines.push("");
        gridHelper = true;
      }
      lines.push(`${p}_bb = part.bounding_box()`);
      lines.push(
        `${p}_height = (${p}_bb.max.Z - ${p}_bb.min.Z) + ${variable(p, "overshoot")}`,
      );
      lines.push(`${p}_z = (${p}_bb.min.Z + ${p}_bb.max.Z) / 2`);
      lines.push(`${p}_holes = []`);
      lines.push(
        `for ${p}_x in f_grid(${p}_bb.min.X, ${p}_bb.max.X, ${variable(p, "count_x")}, ${variable(p, "inset_x")}):`,
      );
      lines.push(
        `    for ${p}_y in f_grid(${p}_bb.min.Y, ${p}_bb.max.Y, ${variable(p, "count_y")}, ${variable(p, "inset_y")}):`,
      );
      lines.push(
        `        ${p}_holes.append(Cylinder(radius=${variable(p, "diameter")} / 2, height=${p}_height).located(Location((${p}_x, ${p}_y, ${p}_z))))`,
      );
      lines.push(`${p}_holes = Compound(${p}_holes)`);
      lines.push(`part = part - ${p}_holes`);
      lines.push("");
      shapeFeatures.set(feature.id, { variable: `${p}_holes`, operation: "cut", name: feature.name });
      continue;
    }

    if (feature.kind === "fillet") {
      if (!part) throw new Error("Add a base feature before a fillet.");
      const selector = String(feature.values.selector ?? "vertical");
      lines.push(
        selector === "top"
          ? `${p}_edges = [edge for face in part.faces().sort_by(Axis.Z)[-1:] for edge in face.outer_wire().edges()]`
          : selector === "all"
            ? `${p}_edges = part.edges()`
            : `${p}_edges = [edge for edge in part.edges().filter_by(Axis.Z) if all(face.geom_type == GeomType.PLANE for face in edge.faces())]`,
      );
      lines.push(`part = fillet(${p}_edges, radius=${variable(p, "radius")})`);
      lines.push("");
      continue;
    }

    if (feature.kind === "chamfer") {
      if (!part) throw new Error("Add a base feature before a chamfer.");
      const selector = String(feature.values.selector ?? "outer");
      lines.push(
        selector === "top"
          ? `${p}_edges = [edge for face in part.faces().sort_by(Axis.Z)[-1:] for edge in face.outer_wire().edges()]`
          : `${p}_edges = [edge for face in part.faces().filter_by(Axis.Z) for edge in face.outer_wire().edges()]`,
      );
      lines.push(`part = chamfer(${p}_edges, length=${variable(p, "size")})`);
      lines.push("");
      continue;
    }
  }

  if (!matesPlaced && bodies.size) {
    const placed = [...bodies.values()].map((entry) => {
      const placement: AssemblyPlacement = {
        x: entry.body.x,
        y: entry.body.y,
        z: entry.body.z,
        rotation: [...IDENTITY_QUAT] as [number, number, number, number],
      };
      const placedVariable = `${entry.variable}_placed`;
      lines.push(`${placedVariable} = ${placementSource(entry.variable, placement)}`);
      return placedVariable;
    });
    lines.push(`part_assembly = Compound([${placed.join(", ")}])`);
    lines.push(part ? `part = part + part_assembly` : `part = part_assembly`);
    part = "part";
  }
  if (!part) throw new Error("The timeline has no base feature.");
  if (namedAssembly && namedBodies.length) {
    for (const body of namedBodies) {
      lines.push(`show_object(${body.variable}, name=${JSON.stringify(body.id)})`);
    }
  } else {
    lines.push("show_object(part)");
  }
  return lines.join("\n");
}

function pathSafe(value: string): string {
  if (!/^[A-Za-z0-9._-]+\.(?:step|stp|brep)$/i.test(value)) {
    throw new Error("The imported CAD file name is not safe.");
  }
  return value;
}

export function cloneFeatures(features: BrepFeature[]): BrepFeature[] {
  return features.map((feature) => ({ ...feature, values: { ...feature.values } }));
}

const KINDS = new Set<BrepFeatureKind>(Object.keys(FEATURE_LABELS) as BrepFeatureKind[]);

export function validateFeatureTimeline(features: unknown): { ok: true; features: BrepFeature[] } | { ok: false; error: string } {
  if (!Array.isArray(features) || !features.length) return { ok: false, error: "Add at least one feature." };
  if (features.length > 60) return { ok: false, error: "Too many features (60 maximum)." };
  const parsed: BrepFeature[] = [];
  for (const entry of features) {
    if (!entry || typeof entry !== "object") return { ok: false, error: "A feature is malformed." };
    const record = entry as Partial<BrepFeature>;
    if (typeof record.id !== "string" || !record.id) return { ok: false, error: "A feature has no id." };
    if (typeof record.name !== "string" || !record.name) return { ok: false, error: "A feature has no name." };
    if (!record.kind || !KINDS.has(record.kind)) return { ok: false, error: "A feature has an unknown kind." };
    if (!record.values || typeof record.values !== "object") return { ok: false, error: "A feature has no values." };
    const values: Record<string, string | number> = {};
    for (const [key, value] of Object.entries(record.values)) {
      if (typeof value === "number") {
        if (!Number.isFinite(value)) return { ok: false, error: `${record.name}.${key} is not finite.` };
        values[key] = value;
      } else if (typeof value === "string") {
        values[key] = value.slice(0, 30_000);
      } else {
        return { ok: false, error: `${record.name}.${key} is not a number or text.` };
      }
    }
    parsed.push({ id: record.id, name: record.name.slice(0, 120), kind: record.kind, values });
  }
  if (parsed[0].kind !== "import_base" && parsed[0].kind === "hole_pattern") {
    return { ok: false, error: "The first feature cannot be a hole pattern." };
  }
  try {
    featuresToSource(parsed);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "The feature timeline is invalid." };
  }
  return { ok: true, features: parsed };
}
