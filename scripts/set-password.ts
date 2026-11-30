import { randomBytes } from "node:crypto";
import { chmod, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { hashPassword } from "../lib/auth/password";

const root = process.cwd();
const envPath = path.join(root, ".env.local");
const credentialsPath = path.join(root, ".cadgo-credentials");

function upsert(text: string, key: string, value: string): string {
  const lines = text.length ? text.replace(/\n+$/, "").split("\n") : [];
  const index = lines.findIndex((line) => line.startsWith(`${key}=`));
  const next = `${key}=${value}`;
  if (index >= 0) lines[index] = next;
  else lines.push(next);
  return `${lines.join("\n")}\n`;
}

async function main() {
  const args = process.argv.slice(2);
  const allowShort = args.includes("--allow-short");
  const provided = args.filter((value) => value !== "--allow-short").join(" ").trim();
  const password = provided || randomBytes(18).toString("base64url");
  if (!allowShort && password.length < 12) {
    console.error("Use a password of at least 12 characters, or pass --allow-short for an explicit weak-password override.");
    process.exitCode = 1;
    return;
  }
  if (password.length < 12) {
    console.warn(`WARNING: "${password}" is shorter than 12 characters and is easy to guess. Rotate it when possible.`);
  }

  let env = "";
  try {
    env = await readFile(envPath, "utf8");
  } catch {
    env = "";
  }
  // A password rotation also rotates the session secret, so old cookies stop working.
  const secret = randomBytes(32).toString("hex");

  env = upsert(env, "CADGO_AUTH_SECRET", secret);
  env = upsert(env, "CADGO_AUTH_PASSWORD_HASH", await hashPassword(password));
  env = upsert(env, "CADGO_AUTH", "on");
  await writeFile(envPath, env, { encoding: "utf8", mode: 0o600 });
  await chmod(envPath, 0o600);

  const credentials = [
    "Cadgo private studio",
    "",
    `Password: ${password}`,
    ...(password.length < 12
      ? ["", "WARNING: this password is shorter than 12 characters. Rotate it when possible."]
      : []),
    "",
    "Change it with:",
    '  npm run auth:password -- "a new long password"',
    "",
    "Then restart Cadgo. This file is gitignored; do not copy it into the repository.",
    "",
  ].join("\n");
  await writeFile(credentialsPath, credentials, { encoding: "utf8", mode: 0o600 });
  await chmod(credentialsPath, 0o600);

  console.log(`Login enabled. Password written to ${credentialsPath} (mode 600).`);
  console.log("Restart the server for the new environment to load.");
}

void main();
