import { spawn } from "node:child_process";
import { chmod, mkdir, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";

const projects = path.resolve(process.env.CADGO_PROJECTS_DIR?.trim() || path.join(process.cwd(), ".data", "projects"));
const brep = path.resolve(process.env.CADGO_BREP_DIR?.trim() || path.join(process.cwd(), ".data", "brep"));
const backups = path.resolve(process.env.CADGO_BACKUP_DIR?.trim() || path.join(process.cwd(), ".data", "backups"));
const keepDays = Math.max(1, Number(process.env.CADGO_BACKUP_DAYS ?? 14) || 14);

function stamp(date = new Date()): string {
  return date.toISOString().replace(/[:.]/g, "-");
}

function run(command: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: "inherit" });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} exited with ${code}`));
    });
  });
}

async function main() {
  await mkdir(projects, { recursive: true, mode: 0o700 });
  await mkdir(brep, { recursive: true, mode: 0o700 });
  await mkdir(backups, { recursive: true, mode: 0o700 });
  const target = path.join(backups, `cadgo-${stamp()}.tar.gz`);
  const sameParent = path.dirname(projects) === path.dirname(brep);
  await run("tar", [
    "-czf",
    target,
    "-C",
    path.dirname(projects),
    path.basename(projects),
    ...(sameParent ? [path.basename(brep)] : []),
  ]);
  await chmod(target, 0o600);

  const cutoff = Date.now() - keepDays * 24 * 60 * 60 * 1000;
  const entries = await readdir(backups).catch(() => [] as string[]);
  for (const entry of entries) {
    if (!/^(?:projects|cadgo)-.*\.tar\.gz$/.test(entry)) continue;
    const file = path.join(backups, entry);
    const info = await stat(file).catch(() => null);
    if (info && info.mtimeMs < cutoff) await rm(file, { force: true });
  }
  console.log(`Backup written: ${target} (projects + B-Rep, kept for ${keepDays} days)`);
}

void main();
