import type { BrepParameter } from "./types";

const BANNED = [
  /\b__[A-Za-z0-9_]*\b/,
  /\bopen\s*\(/,
  /\bexec\s*\(/,
  /\beval\s*\(/,
  /\bcompile\s*\(/,
  /\binput\s*\(/,
  /\bglobals\s*\(/,
  /\blocals\s*\(/,
  /\bsetattr\s*\(/,
  /\bgetattr\s*\(/,
  /\bdelattr\s*\(/,
  /\bsubprocess\b/,
  /\bshutil\b/,
  /\bsocket\b/,
  /\brequests\b/,
  /\burllib\b/,
  /\bpathlib\b/,
  /\bimportlib\b/,
  /\bpickle\b/,
  /\bctypes\b/,
  /\bmultiprocessing\b/,
  /\bos\./,
  /\bsys\./,
];

const ALLOWED_IMPORT =
  /^\s*(?:from\s+(?:build123d|math)\s+import\s+[\w*, .]+|import\s+(?:build123d|math)(?:\s+as\s+\w+)?)\s*$/gm;

export type SourceValidation = {
  ok: boolean;
  error?: string;
};

/** Conservative guard for AI/user-authored build123d scripts. */
export function validateBrepSource(source: string): SourceValidation {
  const trimmed = source.trim();
  if (!trimmed) return { ok: false, error: "The script is empty." };
  if (trimmed.length > 120_000) return { ok: false, error: "The script is too large (120 KB limit)." };
  if (!/show_object\s*\(|show_assembly\s*\(/.test(trimmed)) {
    return { ok: false, error: "The script must call show_object(...) or show_assembly(...)." };
  }
  for (const pattern of BANNED) {
    if (pattern.test(trimmed)) {
      return { ok: false, error: `The script contains a blocked construct: ${pattern.source}` };
    }
  }
  const imports = [...trimmed.matchAll(/^\s*(?:from\s+\S+\s+import|import\s+\S+).*$/gm)].map((match) => match[0]);
  for (const line of imports) {
    if (!ALLOWED_IMPORT.test(line)) {
      return { ok: false, error: `Only build123d and math imports are allowed: ${line.trim()}` };
    }
    ALLOWED_IMPORT.lastIndex = 0;
  }
  return { ok: true };
}

const ASSIGNMENT = /^([A-Za-z_]\w*)\s*=\s*(-?\d+(?:\.\d+)?)\s*(?:#\s*(.*))?$/;

export function parseBrepParameters(source: string): BrepParameter[] {
  const params: BrepParameter[] = [];
  const seen = new Set<string>();
  for (const line of source.split(/\r?\n/)) {
    const match = ASSIGNMENT.exec(line);
    if (!match) continue;
    const name = match[1];
    if (seen.has(name) || name.startsWith("_")) continue;
    const value = Number(match[2]);
    if (!Number.isFinite(value)) continue;
    seen.add(name);
    const comment = match[3] ?? "";
    const range = /\[\s*(-?\d+(?:\.\d+)?)\s*:\s*(-?\d+(?:\.\d+)?)\s*\]/.exec(comment);
    const step = Number.isInteger(value) ? 1 : 0.1;
    params.push({
      name,
      value,
      step,
      ...(range
        ? { min: Number(range[1]), max: Number(range[2]) }
        : { min: value >= 0 ? 0 : value * 2, max: value >= 0 ? value * 2 : 0 }),
    });
  }
  return params;
}

export function parameterRecord(params: BrepParameter[]): Record<string, number> {
  return Object.fromEntries(params.map((param) => [param.name, param.value]));
}

/** Write the current parameter values back into the script's top-level assignments. */
export function applyBrepParameters(source: string, values: Record<string, number>): string {
  let next = source;
  for (const [name, value] of Object.entries(values)) {
    if (!Number.isFinite(value)) continue;
    const pattern = new RegExp(`^(${name}\\s*=\\s*)(-?\\d+(?:\\.\\d+)?)(\\s*(?:#.*)?)$`, "m");
    if (!pattern.test(next)) continue;
    next = next.replace(pattern, `$1${value}$3`);
  }
  return next;
}
