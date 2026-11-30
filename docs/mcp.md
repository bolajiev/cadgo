# Cadgo MCP server

Cadgo exposes its VPS project library to OpenCode (or any MCP client) over the Model Context Protocol. The server edits the same validated document graph as the studio: named parameters, instances, drivers, joints, revisions and the parameterization audit. It does **not** compile geometry; OpenSCAD still runs in the browser.

## Register with OpenCode

The local server is registered in `~/.config/opencode/opencode.jsonc` under `mcp.servers`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "cadgo": {
        "type": "local",
        "command": [
          "/root/.nvm/versions/node/v24.21.0/bin/node",
          "/root/cadgo/node_modules/tsx/dist/cli.mjs",
          "/root/cadgo/mcp/server.ts"
        ],
        "environment": {
          "CADGO_PROJECTS_DIR": "/root/cadgo/.data/projects"
        }
      }
    }
  }
}
```

The CLI writes the same entry:

```sh
opencode mcp add cadgo --global \
  --env CADGO_PROJECTS_DIR=/root/cadgo/.data/projects \
  -- /root/.nvm/versions/node/v24.21.0/bin/node \
     /root/cadgo/node_modules/tsx/dist/cli.mjs \
     /root/cadgo/mcp/server.ts
opencode mcp list
```

The expected status is `✓ cadgo connected`. Config changes apply without restarting OpenCode. Ask the agent to "list Cadgo projects" and it can call the `cadgo_*` tools. `protocol: "legacy"` can be added to the server object if a future OpenCode version probes a newer MCP revision instead of falling back.

## Tools

| Tool | Purpose |
|---|---|
| `cadgo_list_projects` | List the VPS library, newest first |
| `cadgo_create_project` | Create an empty assembly |
| `cadgo_read_project` | Return the native document, sources included |
| `cadgo_project_summary` | Parts, named parameters, instances, joints, drivers |
| `cadgo_add_part` | Audit an OpenSCAD program, create a definition, place one instance |
| `cadgo_set_part_source` | Replace one part source after the audit |
| `cadgo_set_part_parameter` | Change a named top-level parameter |
| `cadgo_move_instance` | Set position, rotation or scale |
| `cadgo_add_driver` | Add a named motion value |
| `cadgo_set_driver` | Pose a mechanism by setting a driver within its range |
| `cadgo_add_joint` | Add a revolute or prismatic joint with origin, axis and limits |
| `cadgo_delete_instance` | Delete one placement, keeping the definition |
| `cadgo_audit_source` | Run the parameterization audit on any source |
| `cadgo_export_scad` | Write the editable SCAD bundle to `.data/exports` |
| `cadgo_export_json` | Write the native `.cadgo.json` to `.data/exports` |
| `cadgo_delete_project` | Delete a project after matching its name |

Every write carries the current revision. A stale revision returns a conflict with the current revision, so the agent can re-read and retry instead of overwriting the user's edit. Every part source is rejected if the audit finds a hidden dimension or an external include.

## Example prompt

> Use Cadgo MCP. List projects, open the newest one, add a NEMA 17 mount from an audited OpenSCAD source, place it at the base, add a shoulder driver and a revolute joint, set the shoulder to 30 degrees, then export the SCAD bundle.

The browser won't animate until you open or reload the project in the studio; MCP changes are persisted immediately to `.data/projects`.

## Security

This is a local stdio server. It has the same filesystem access as the user running OpenCode (root on this VPS), so do not expose the command to untrusted clients. It reads and writes only the configured project directory and `.data/exports`. The web login does not protect the MCP process; filesystem access does.

## Sources

- Model Context Protocol specification: <https://modelcontextprotocol.io>
- OpenCode MCP configuration: <https://opencode.ai/docs/mcp-servers>
- MCP TypeScript SDK: <https://github.com/modelcontextprotocol/typescript-sdk>

## Test

```sh
cd /root/cadgo
npx vitest run tests/mcp-server.test.ts
```

The test uses the MCP SDK's in-memory transport to create a project, add two audited parts, add a driver and joint, change a parameter, export SCAD, and delete the project.
