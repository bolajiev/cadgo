import { build } from "esbuild";
import { mkdir } from "node:fs/promises";

await mkdir(".worker", { recursive: true });
await build({
  entryPoints: {
    "brep-agent-worker": "scripts/brep-agent-worker.ts",
    "brep-agent-queue-worker": "scripts/brep-agent-queue-worker.ts",
  },
  outdir: ".worker",
  outExtension: { ".js": ".mjs" },
  bundle: true,
  external: ["pg"],
  platform: "node",
  format: "esm",
  target: "node24",
  sourcemap: false,
  logLevel: "warning",
});
