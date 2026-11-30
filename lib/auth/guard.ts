import { authState, sessionSecret } from "./config";
import { readCookie, SESSION_COOKIE, verifySession } from "./session";

/**
 * Defence in depth for sensitive route handlers. The proxy already blocks
 * unauthenticated requests; routes re-check so a proxy bypass cannot read or
 * mutate private documents.
 */
export async function requireSession(request: Request): Promise<Response | null> {
  const state = authState();
  if (state === "off") return null;
  if (state === "misconfigured") {
    return Response.json(
      { error: "Login is misconfigured on this server. Set CADGO_AUTH_SECRET and a password." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
  const token = readCookie(request.headers.get("cookie"), SESSION_COOKIE);
  const session = token ? await verifySession(token, sessionSecret()) : null;
  if (session) return null;
  return Response.json(
    { error: "Unauthorized." },
    { status: 401, headers: { "Cache-Control": "no-store" } },
  );
}

/** Reject cross-site browser writes when an Origin header is present. */
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  const host = request.headers.get("host");
  if (!host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
