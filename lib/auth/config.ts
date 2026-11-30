export type AuthState = "on" | "off" | "misconfigured";

/**
 * Login is opt-in so the public hackathon deployment keeps working.
 * Set CADGO_AUTH_SECRET plus either CADGO_AUTH_PASSWORD_HASH or
 * CADGO_AUTH_PASSWORD to turn the private VPS mode on.
 */
export function authState(): AuthState {
  const mode = process.env.CADGO_AUTH?.trim().toLowerCase();
  if (mode === "off") return "off";
  const secret = process.env.CADGO_AUTH_SECRET?.trim();
  const password =
    process.env.CADGO_AUTH_PASSWORD_HASH?.trim() || process.env.CADGO_AUTH_PASSWORD?.trim();
  if (mode === "on") return secret && password ? "on" : "misconfigured";
  if (!secret && !password) return "off";
  if (secret && password) return "on";
  return "misconfigured";
}

export function sessionSecret(): string {
  return process.env.CADGO_AUTH_SECRET?.trim() ?? "";
}

export function sessionDays(): number {
  const days = Number(process.env.CADGO_AUTH_SESSION_DAYS ?? 30);
  return Number.isFinite(days) && days > 0 ? Math.min(days, 365) : 30;
}
