#!/usr/bin/env node
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { auditParameterization } from "../lib/scad/audit";
import { parseParameters, setParameterInCode } from "../lib/scad/params";
import { createCommand } from "../lib/studio/document/commands";
import { createEmptyDocument, defaultMaterial, identityTransform, newId } from "../lib/studio/document/defaults";
import { createDocumentStore } from "../lib/studio/document/store";
import { memoryStorage } from "../lib/studio/document/storage";
import type { CadDocument, Vec3 } from "../lib/studio/document/types";
import { buildScadBundle, safeFileName } from "../lib/studio/v2/bundle";
import {
  deleteProject,
  listProjects,
  loadProject,
  ProjectStoreError,
  projectsRoot,
  saveProject,
} from "../lib/projects/storage";

const VERSION = "0.2.0";

type ToolReply = {
  content: { type: "text"; text: string }[];
  isError?: boolean;
};

const vec3 = z.tuple([z.number(), z.number(), z.number()]);
const rotation = z.tuple([z.number(), z.number(), z.number()]);

function json(value: unknown): ToolReply {
  return { content: [{ type: "text", text: JSON.stringify(value, null, 2) }] };
}

function fail(message: string): ToolReply {
  return { content: [{ type: "text", text: message }], isError: true };
}

function clean(value: string, fallback: string): string {
  const trimmed = value.trim();
  return trimmed.length ? trimmed.slice(0, 120) : fallback;
}

function projectError(error: unknown): ToolReply {
  if (error instanceof ProjectStoreError) return fail(error.message);
  if (error instanceof Error) return fail(error.message);
  return fail("The Cadgo project operation failed.");
}

async function projectDocument(projectId: string, root?: string): Promise<CadDocument> {
  const project = await loadProject(projectId, root);
  if (!project) throw new ProjectStoreError(404, `Project ${projectId} was not found.`);
  return project.document;
}

function apply(
  document: CadDocument,
  input: Record<string, unknown>,
): CadDocument {
  const store = createDocumentStore({
    document,
    storage: memoryStorage(),
    autosaveMs: 0,
  });
  const command = createCommand(
    { ...input, actor: "agent" } as never,
    "agent",
  );
  const result = store.dispatch(command);
  if (!result.ok) {
    if (result.conflict) {
      throw new ProjectStoreError(
        409,
        `${result.message} Current revision: ${result.currentRevision}. Re-read the project and retry.`,
      );
    }
    throw new ProjectStoreError(400, result.error);
  }
  return store.getDocument();
}

async function saveAndReply(projectId: string, document: CadDocument, root?: string) {
  const summary = await saveProject(projectId, document, root);
  return json({
    projectId,
    revision: document.revision,
    updatedAt: summary.updatedAt,
    parts: summary.parts,
    instances: summary.instances,
  });
}

function summary(document: CadDocument) {
  return {
    id: document.id,
    name: document.name,
    revision: document.revision,
    updatedAt: document.updatedAt,
    units: document.units,
    groups: document.groups.map((group) => ({ id: group.id, name: group.name, parentId: group.parentId })),
    parts: document.definitions.map((definition) => ({
      id: definition.id,
      name: definition.name,
      revision: definition.revision,
      parameters: definition.params.map((param) => ({
        name: param.name,
        value: param.value,
        min: param.min,
        max: param.max,
      })),
      instances: document.instances
        .filter((instance) => instance.definitionId === definition.id)
        .map((instance) => ({ id: instance.id, name: instance.name, parentId: instance.parentId })),
    })),
    joints: document.joints.map((joint) => ({
      id: joint.id,
      name: joint.name,
      type: joint.type,
      enabled: joint.enabled,
      parentInstanceId: joint.parentInstanceId,
      childInstanceId: "childInstanceId" in joint ? joint.childInstanceId : undefined,
      childGroupId: "childGroupId" in joint ? joint.childGroupId : undefined,
      axis: "axis" in joint ? joint.axis : undefined,
      origin: "origin" in joint ? joint.origin : undefined,
      limits: "limits" in joint ? joint.limits : undefined,
      expression: "expression" in joint ? joint.expression : undefined,
    })),
    drivers: document.drivers.map((driver) => ({
      id: driver.id,
      name: driver.name,
      value: driver.value,
      min: driver.min,
      max: driver.max,
      step: driver.step,
      unit: driver.unit,
    })),
  };
}

function exportDirectory(root?: string): string {
  const configured = process.env.CADGO_EXPORT_DIR?.trim();
  if (configured) return configured;
  const base = root ? path.dirname(root) : path.join(process.cwd(), ".data");
  return path.join(base, "exports");
}

export function createCadgoServer(options: { root?: string } = {}) {
  const root = options.root;
  const server = new McpServer(
    { name: "cadgo", version: VERSION },
    {
      instructions:
        "Cadgo is a parametric CAD/robotics assembly studio on this VPS. Read a project before editing it. " +
        "Every part source must pass auditParameterization: put every driving dimension, clearance, wall, fillet and tolerance in a named top-level parameter. " +
        "Use add_part or set_part_source with a complete OpenSCAD program. The browser compiles geometry; this server edits the document, not the mesh. " +
        "Prefer small, reversible commands and keep the returned project revision for follow-up edits.",
    },
  );

  server.registerTool(
    "list_projects",
    {
      title: "List Cadgo projects",
      description: "List projects in the VPS library, newest first.",
    },
    async () => {
      try {
        const projects = await listProjects(root);
        return json({ storage: "vps", count: projects.length, projects });
      } catch (error) {
        return projectError(error);
      }
    },
  );

  server.registerTool(
    "create_project",
    {
      title: "Create a Cadgo project",
      description: "Create an empty assembly/project in the VPS library.",
      inputSchema: { name: z.string().min(1).max(120) },
    },
    async ({ name }) => {
      try {
        const document = createEmptyDocument(clean(name, "Untitled assembly"));
        const summary = await saveProject(document.id, document, root);
        return json({ projectId: document.id, project: summary });
      } catch (error) {
        return projectError(error);
      }
    },
  );

  server.registerTool(
    "read_project",
    {
      title: "Read a Cadgo project",
      description: "Return the full native Cadgo document, including sources, groups, instances, joints and drivers.",
      inputSchema: { projectId: z.string().min(1) },
    },
    async ({ projectId }) => {
      try {
        const project = await loadProject(projectId, root);
        if (!project) return fail(`Project ${projectId} was not found.`);
        return json({ project: project.summary, document: project.document });
      } catch (error) {
        return projectError(error);
      }
    },
  );

  server.registerTool(
    "project_summary",
    {
      title: "Summarise a Cadgo project",
      description: "Return parts, named parameters, instances, joints and drivers without full source bodies.",
      inputSchema: { projectId: z.string().min(1) },
    },
    async ({ projectId }) => {
      try {
        return json(summary(await projectDocument(projectId, root)));
      } catch (error) {
        return projectError(error);
      }
    },
  );

  server.registerTool(
    "add_part",
    {
      title: "Add a parametric part",
      description:
        "Audit an OpenSCAD program, add it as a definition and place one instance. Every driving dimension must be a named top-level parameter.",
      inputSchema: {
        projectId: z.string().min(1),
        name: z.string().min(1).max(120),
        source: z.string().min(1).max(200_000),
        parentGroupId: z.string().optional(),
        position: vec3.optional(),
        rotation: rotation.optional(),
        scale: vec3.optional(),
      },
    },
    async ({ projectId, name, source, parentGroupId, position, rotation: rot, scale }) => {
      try {
        const audit = auditParameterization(source);
        if (!audit.ok) return fail(audit.message);
        const document = await projectDocument(projectId, root);
        const partName = clean(name, "Part");
        const transform = identityTransform();
        if (position) transform.position = position as Vec3;
        if (rot) transform.rotation = rot as Vec3;
        if (scale) transform.scale = scale as Vec3;

        const definition = {
          id: newId("def"),
          name: partName,
          source,
          params: parseParameters(source),
          material: defaultMaterial(),
          materialMode: "source" as const,
          locked: false,
        };
        const instance = {
          id: newId("inst"),
          definitionId: definition.id,
          name: partName,
          parentId: parentGroupId ?? null,
          transform,
          visible: true,
          locked: false,
          suppressed: false,
        };

        let next = apply(document, {
          kind: "create_definition",
          payload: { definition },
          label: `Add ${partName}`,
        });
        next = apply(next, {
          kind: "create_instance",
          payload: { instance },
          label: `Place ${partName}`,
        });
        const reply = await saveAndReply(projectId, next, root);
        return json({
          ...(JSON.parse(reply.content[0].text) as Record<string, unknown>),
          definitionId: definition.id,
          instanceId: instance.id,
          audit,
        });
      } catch (error) {
        return projectError(error);
      }
    },
  );

  server.registerTool(
    "set_part_source",
    {
      title: "Replace part source",
      description: "Audit and replace one definition's OpenSCAD source. Keeps the definition revision check.",
      inputSchema: {
        projectId: z.string().min(1),
        definitionId: z.string().min(1),
        source: z.string().min(1).max(200_000),
      },
    },
    async ({ projectId, definitionId, source }) => {
      try {
        const audit = auditParameterization(source);
        if (!audit.ok) return fail(audit.message);
        const document = await projectDocument(projectId, root);
        const definition = document.definitions.find((item) => item.id === definitionId);
        if (!definition) return fail(`Part ${definitionId} was not found.`);
        const next = apply(document, {
          kind: "update_definition",
          payload: { definitionId, patch: { source } },
          targetRevision: definition.revision,
          label: `Update ${definition.name}`,
        });
        const reply = await saveAndReply(projectId, next, root);
        return json({
          ...(JSON.parse(reply.content[0].text) as Record<string, unknown>),
          definitionId,
          revision: next.definitions.find((item) => item.id === definitionId)?.revision,
          audit,
        });
      } catch (error) {
        return projectError(error);
      }
    },
  );

  server.registerTool(
    "set_part_parameter",
    {
      title: "Set a part parameter",
      description: "Change one named top-level OpenSCAD parameter, re-audit the source, then save the definition.",
      inputSchema: {
        projectId: z.string().min(1),
        definitionId: z.string().min(1),
        name: z.string().min(1).max(80),
        value: z.union([z.number(), z.boolean()]),
      },
    },
    async ({ projectId, definitionId, name, value }) => {
      try {
        const document = await projectDocument(projectId, root);
        const definition = document.definitions.find((item) => item.id === definitionId);
        if (!definition) return fail(`Part ${definitionId} was not found.`);
        const source = setParameterInCode(definition.source, name, value);
        if (source === definition.source) return fail(`Parameter ${name} was not found or already has that value.`);
        const audit = auditParameterization(source);
        if (!audit.ok) return fail(audit.message);
        const next = apply(document, {
          kind: "update_definition",
          payload: { definitionId, patch: { source } },
          targetRevision: definition.revision,
          label: `Set ${definition.name}.${name}`,
        });
        const reply = await saveAndReply(projectId, next, root);
        return json({
          ...(JSON.parse(reply.content[0].text) as Record<string, unknown>),
          definitionId,
          parameter: { name, value },
          audit,
        });
      } catch (error) {
        return projectError(error);
      }
    },
  );

  server.registerTool(
    "move_instance",
    {
      title: "Move an instance",
      description: "Set the position, rotation or scale of one placed part.",
      inputSchema: {
        projectId: z.string().min(1),
        instanceId: z.string().min(1),
        position: vec3.optional(),
        rotation: rotation.optional(),
        scale: vec3.optional(),
      },
    },
    async ({ projectId, instanceId, position, rotation: rot, scale }) => {
      try {
        const document = await projectDocument(projectId, root);
        const instance = document.instances.find((item) => item.id === instanceId);
        if (!instance) return fail(`Instance ${instanceId} was not found.`);
        const transform = {
          position: (position ?? instance.transform.position) as Vec3,
          rotation: (rot ?? instance.transform.rotation) as Vec3,
          scale: (scale ?? instance.transform.scale) as Vec3,
        };
        const next = apply(document, {
          kind: "update_instance",
          payload: { instanceId, patch: { transform } },
          targetRevision: instance.revision,
          label: `Move ${instance.name}`,
        });
        return saveAndReply(projectId, next, root);
      } catch (error) {
        return projectError(error);
      }
    },
  );

  server.registerTool(
    "add_driver",
    {
      title: "Add a driver",
      description: "Add a named motion value that joints can use in their expressions.",
      inputSchema: {
        projectId: z.string().min(1),
        name: z.string().min(1).max(80),
        value: z.number(),
        min: z.number(),
        max: z.number(),
        step: z.number().positive(),
        unit: z.string().max(20).default("deg"),
      },
    },
    async ({ projectId, name, value, min, max, step, unit }) => {
      try {
        if (min > max) return fail("Driver min must be less than or equal to max.");
        if (value < min || value > max) return fail("Driver value must be within min and max.");
        const document = await projectDocument(projectId, root);
        if (document.drivers.some((driver) => driver.name === name)) {
          return fail(`A driver named ${name} already exists.`);
        }
        const driver = { id: newId("drv"), name: clean(name, "driver"), value, min, max, step, unit };
        const next = apply(document, {
          kind: "create_driver",
          payload: { driver },
          label: `Add driver ${name}`,
        });
        const reply = await saveAndReply(projectId, next, root);
        return json({
          ...(JSON.parse(reply.content[0].text) as Record<string, unknown>),
          driverId: driver.id,
        });
      } catch (error) {
        return projectError(error);
      }
    },
  );

  server.registerTool(
    "set_driver",
    {
      title: "Set a driver value",
      description: "Pose a mechanism by setting a driver (for example shoulder_angle or elbow_angle) to a value in its range.",
      inputSchema: {
        projectId: z.string().min(1),
        driverId: z.string().min(1).optional(),
        name: z.string().min(1).max(80).optional(),
        value: z.number(),
      },
    },
    async ({ projectId, driverId, name, value }) => {
      try {
        if (!driverId && !name) return fail("Provide a driverId or a driver name.");
        const document = await projectDocument(projectId, root);
        const driver = driverId
          ? document.drivers.find((item) => item.id === driverId)
          : document.drivers.find((item) => item.name === name);
        if (!driver) return fail(`Driver ${driverId ?? name} was not found.`);
        if (value < driver.min || value > driver.max) {
          return fail(`Driver ${driver.name} must be between ${driver.min} and ${driver.max}.`);
        }
        const next = apply(document, {
          kind: "update_driver",
          payload: { driverId: driver.id, patch: { value } },
          targetRevision: driver.revision,
          label: `Set ${driver.name}`,
        });
        const reply = await saveAndReply(projectId, next, root);
        return json({
          ...(JSON.parse(reply.content[0].text) as Record<string, unknown>),
          driverId: driver.id,
          driver: driver.name,
          value,
        });
      } catch (error) {
        return projectError(error);
      }
    },
  );

  server.registerTool(
    "add_joint",
    {
      title: "Add a revolute or prismatic joint",
      description:
        "Add a robot joint between two instances, or from an instance to a group. Origin and axis are in document millimetres.",
      inputSchema: {
        projectId: z.string().min(1),
        name: z.string().min(1).max(80),
        type: z.enum(["revolute", "prismatic"]),
        parentInstanceId: z.string().min(1),
        childInstanceId: z.string().optional(),
        childGroupId: z.string().optional(),
        origin: vec3,
        axis: vec3,
        limits: z.tuple([z.number(), z.number()]).optional(),
        driverId: z.string().optional(),
        expression: z.string().max(200).optional(),
      },
    },
    async ({
      projectId,
      name,
      type,
      parentInstanceId,
      childInstanceId,
      childGroupId,
      origin,
      axis,
      limits,
      driverId,
      expression,
    }) => {
      try {
        const children = (childInstanceId ? 1 : 0) + (childGroupId ? 1 : 0);
        if (children !== 1) {
          return fail("Provide exactly one of childInstanceId or childGroupId.");
        }
        if (childInstanceId && childInstanceId === parentInstanceId) {
          return fail("A joint cannot connect an instance to itself.");
        }
        if (!axis.some((value) => Math.abs(value) > 0.0001)) return fail("Joint axis must be non-zero.");
        const document = await projectDocument(projectId, root);
        if (!document.instances.some((item) => item.id === parentInstanceId)) {
          return fail(`Parent instance ${parentInstanceId} was not found.`);
        }
        if (childInstanceId && !document.instances.some((item) => item.id === childInstanceId)) {
          return fail(`Child instance ${childInstanceId} was not found.`);
        }
        if (childGroupId && !document.groups.some((item) => item.id === childGroupId)) {
          return fail(`Child group ${childGroupId} was not found.`);
        }
        if (driverId && !document.drivers.some((item) => item.id === driverId)) {
          return fail(`Driver ${driverId} was not found.`);
        }
        const joint = {
          id: newId("joint"),
          name: clean(name, "joint"),
          type,
          enabled: true,
          parentInstanceId,
          childInstanceId,
          childGroupId,
          origin: origin as Vec3,
          axis: axis as Vec3,
          limits,
          driverId,
          expression: expression ?? (type === "revolute" ? "angle" : "0"),
        };
        const next = apply(document, {
          kind: "create_joint",
          payload: { joint },
          label: `Add joint ${name}`,
        });
        const reply = await saveAndReply(projectId, next, root);
        return json({
          ...(JSON.parse(reply.content[0].text) as Record<string, unknown>),
          jointId: joint.id,
        });
      } catch (error) {
        return projectError(error);
      }
    },
  );

  server.registerTool(
    "delete_instance",
    {
      title: "Delete a placed part",
      description: "Delete one instance. The shared definition remains and can be placed again.",
      inputSchema: { projectId: z.string().min(1), instanceId: z.string().min(1) },
    },
    async ({ projectId, instanceId }) => {
      try {
        const document = await projectDocument(projectId, root);
        const instance = document.instances.find((item) => item.id === instanceId);
        if (!instance) return fail(`Instance ${instanceId} was not found.`);
        const next = apply(document, {
          kind: "delete_instance",
          payload: { instanceId },
          targetRevision: instance.revision,
          label: `Delete ${instance.name}`,
        });
        return saveAndReply(projectId, next, root);
      } catch (error) {
        return projectError(error);
      }
    },
  );

  server.registerTool(
    "audit_source",
    {
      title: "Audit OpenSCAD parameterization",
      description: "Check a source for hidden dimensions, external includes and missing top-level parameters.",
      inputSchema: { source: z.string().min(1).max(200_000) },
    },
    async ({ source }) => json(auditParameterization(source)),
  );

  server.registerTool(
    "export_scad",
    {
      title: "Export the SCAD bundle",
      description: "Write one editable SCAD file per definition plus the assembly manifest to .data/exports.",
      inputSchema: { projectId: z.string().min(1) },
    },
    async ({ projectId }) => {
      try {
        const document = await projectDocument(projectId, root);
        const bundle = buildScadBundle(document);
        const directory = exportDirectory(root);
        await mkdir(directory, { recursive: true, mode: 0o700 });
        const file = path.join(directory, `${safeFileName(document.name)}-scad.zip`);
        await writeFile(file, bundle, { mode: 0o600 });
        return json({ path: file, bytes: bundle.byteLength, definitions: document.definitions.length });
      } catch (error) {
        return projectError(error);
      }
    },
  );

  server.registerTool(
    "export_json",
    {
      title: "Export the Cadgo document",
      description: "Write the native .cadgo.json document to .data/exports.",
      inputSchema: { projectId: z.string().min(1) },
    },
    async ({ projectId }) => {
      try {
        const document = await projectDocument(projectId, root);
        const directory = exportDirectory(root);
        await mkdir(directory, { recursive: true, mode: 0o700 });
        const file = path.join(directory, `${safeFileName(document.name)}.cadgo.json`);
        await writeFile(file, JSON.stringify(document, null, 2), { mode: 0o600 });
        return json({ path: file, bytes: Buffer.byteLength(JSON.stringify(document)) });
      } catch (error) {
        return projectError(error);
      }
    },
  );

  server.registerTool(
    "delete_project",
    {
      title: "Delete a Cadgo project",
      description: "Permanently delete a project from the VPS library. The confirmName must match the project name.",
      inputSchema: {
        projectId: z.string().min(1),
        confirmName: z.string().min(1),
      },
    },
    async ({ projectId, confirmName }) => {
      try {
        const project = await loadProject(projectId, root);
        if (!project) return fail(`Project ${projectId} was not found.`);
        if (project.document.name !== confirmName) {
          return fail(`Confirmation does not match "${project.document.name}".`);
        }
        const removed = await deleteProject(projectId, root);
        return json({ projectId, removed });
      } catch (error) {
        return projectError(error);
      }
    },
  );

  return server;
}

async function main() {
  const server = createCadgoServer();
  await server.connect(new StdioServerTransport());
}

const isMain =
  typeof process.argv[1] === "string" &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  void main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
