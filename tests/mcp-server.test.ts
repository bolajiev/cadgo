import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createCadgoServer } from "../mcp/server";

let directory: string | null = null;

afterEach(async () => {
  if (directory) {
    await rm(directory, { recursive: true, force: true });
    directory = null;
  }
});

function text(result: unknown): string {
  const content = (result as { content?: { type: string; text?: string }[] }).content ?? [];
  return content.find((item) => item.type === "text")?.text ?? "";
}

const bracket = `// Robot bracket
width = 40; // [20:80]
depth = 30; // [20:60]
height = 18; // [8:40]
wall = 4; // [2:8]
$fn = 32;
module bracket() {
  difference() {
    cube([width, depth, height], center = true);
    cube([width - wall * 2, depth + 2, height - wall], center = true);
  }
}
color([0.6, 0.62, 0.65]) bracket();`;

const link = `// Robot link
length = 70; // [40:140]
width = 18; // [8:40]
thickness = 8; // [3:16]
$fn = 32;
module link() {
  cube([length, width, thickness], center = true);
}
color([0.8, 0.5, 0.2]) link();`;

describe("Cadgo MCP server", () => {
  it("creates a robot project, edits it, exports it and deletes it", async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "cadgo-mcp-"));
    const server = createCadgoServer({ root: directory });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: "cadgo-test", version: "1.0.0" });
    await client.connect(clientTransport);

    try {
      const tools = await client.listTools();
      const names = tools.tools.map((tool) => tool.name);
      expect(names).toContain("create_project");
      expect(names).toContain("add_part");
      expect(names).toContain("add_joint");
      expect(names).toContain("export_scad");

      const created = JSON.parse(
        text(await client.callTool({ name: "create_project", arguments: { name: "MCP arm" } })),
      ) as { projectId: string };
      expect(created.projectId).toMatch(/^doc-/);

      const first = JSON.parse(
        text(
          await client.callTool({
            name: "add_part",
            arguments: { projectId: created.projectId, name: "Bracket", source: bracket },
          }),
        ),
      ) as { definitionId: string; instanceId: string; audit: { ok: boolean } };
      expect(first.audit.ok).toBe(true);

      const second = JSON.parse(
        text(
          await client.callTool({
            name: "add_part",
            arguments: {
              projectId: created.projectId,
              name: "Link",
              source: link,
              position: [0, 0, 20],
            },
          }),
        ),
      ) as { definitionId: string; instanceId: string };

      const driver = JSON.parse(
        text(
          await client.callTool({
            name: "add_driver",
            arguments: {
              projectId: created.projectId,
              name: "elbow",
              value: 0,
              min: -90,
              max: 90,
              step: 1,
              unit: "deg",
            },
          }),
        ),
      ) as { driverId: string };

      const joint = JSON.parse(
        text(
          await client.callTool({
            name: "add_joint",
            arguments: {
              projectId: created.projectId,
              name: "elbow_joint",
              type: "revolute",
              parentInstanceId: first.instanceId,
              childInstanceId: second.instanceId,
              origin: [0, 0, 0],
              axis: [0, 0, 1],
              limits: [-45, 45],
              driverId: driver.driverId,
            },
          }),
        ),
      ) as { jointId: string };
      expect(joint.jointId).toMatch(/^joint-/);

      const summary = JSON.parse(
        text(await client.callTool({ name: "project_summary", arguments: { projectId: created.projectId } })),
      ) as { parts: { id: string }[]; joints: { id: string }[]; drivers: { id: string }[] };
      expect(summary.parts).toHaveLength(2);
      expect(summary.joints).toHaveLength(1);
      expect(summary.drivers).toHaveLength(1);

      const posed = JSON.parse(
        text(
          await client.callTool({
            name: "set_driver",
            arguments: { projectId: created.projectId, name: "elbow", value: 30 },
          }),
        ),
      ) as { driver: string; value: number };
      expect(posed.driver).toBe("elbow");
      expect(posed.value).toBe(30);
      const afterPose = JSON.parse(
        text(await client.callTool({ name: "project_summary", arguments: { projectId: created.projectId } })),
      ) as { drivers: { value: number }[] };
      expect(afterPose.drivers[0].value).toBe(30);

      const changed = JSON.parse(
        text(
          await client.callTool({
            name: "set_part_parameter",
            arguments: { projectId: created.projectId, definitionId: first.definitionId, name: "width", value: 52 },
          }),
        ),
      ) as { audit: { ok: boolean } };
      expect(changed.audit.ok).toBe(true);

      const read = JSON.parse(
        text(await client.callTool({ name: "read_project", arguments: { projectId: created.projectId } })),
      ) as { document: { definitions: { id: string; source: string }[] } };
      expect(read.document.definitions.find((item) => item.id === first.definitionId)?.source).toContain(
        "width = 52",
      );

      const audit = JSON.parse(
        text(
          await client.callTool({
            name: "audit_source",
            arguments: { source: "module bad() { cube([10, 20, 30]); }\nbad();" },
          }),
        ),
      ) as { ok: boolean };
      expect(audit.ok).toBe(false);

      const exported = JSON.parse(
        text(await client.callTool({ name: "export_scad", arguments: { projectId: created.projectId } })),
      ) as { path: string; definitions: number };
      expect(exported.definitions).toBe(2);
      expect((await stat(exported.path)).size).toBeGreaterThan(0);
      expect(await readFile(exported.path)).toBeInstanceOf(Buffer);

      const wrongDelete = await client.callTool({
        name: "delete_project",
        arguments: { projectId: created.projectId, confirmName: "not the name" },
      });
      expect(wrongDelete.isError).toBe(true);

      const deleted = JSON.parse(
        text(
          await client.callTool({
            name: "delete_project",
            arguments: { projectId: created.projectId, confirmName: "MCP arm" },
          }),
        ),
      ) as { removed: boolean };
      expect(deleted.removed).toBe(true);
    } finally {
      await client.close();
      await server.close();
    }
  }, 30_000);
});
