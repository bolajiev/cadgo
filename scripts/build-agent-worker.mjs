import { build } from "esbuild";
import { mkdir } from "node:fs/promises";

await mkdir(".worker", { recursive: true });
await build({
  entryPoints: ["scripts/brep-agent-worker.ts"],
  outfile: ".worker/brep-agent-worker.mjs",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  sourcemap: false,
  logLevel: "warning",
});
