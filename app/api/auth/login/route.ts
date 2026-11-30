import { z } from "zod";
import { authState, sessionDays, sessionSecret } from "@/lib/auth/config";
import { sameOrigin } from "@/lib/auth/guard";
import { verifyLoginPassword } from "@/lib/auth/password";
import { createSessionPayload, signSession, SESSION_COOKIE } from "@/lib/auth/session";

export const runtime = "nodejs";

const attempts = new Map<string, { count: number; resetAt: number }>();
const MAX_ATTEMPTS = 8;
const WINDOW_MS = 10 * 60 * 1000;

function clientIp(request: Request): string {
  const cloudflare = request.headers.get("cf-connecting-ip");
  if (cloudflare) return cloudflare;
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]?.trim() || "unknown";
  return request.headers.get("x-real-ip") ?? "unknown";
}

function limited(ip: string): number | null {
  const now = Date.now();
  const entry = attempts.get(ip);
  if (!entry) return null;
  if (entry.resetAt <= now) {
    attempts.delete(ip);
    return null;
  }
  return entry.count >= MAX_ATTEMPTS ? entry.resetAt : null;
}

function noteFailure(ip: string) {
  const now = Date.now();
  const entry = attempts.get(ip);
  if (!entry || entry.resetAt <= now) {
    attempts.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    return;
  }
  entry.count += 1;
}

const schema = z.object({ password: z.string().min(1).max(512) });

export async function POST(request: Request) {
  if (!sameOrigin(request)) {
    return Response.json({ error: "Cross-origin login rejected." }, { status: 403 });
  }
  const state = authState();
  if (state === "off") {
    return Response.json(
      { error: "Login is not enabled on this deployment." },
      { status: 404, headers: { "Cache-Control": "no-store" } },
    );
  }
  if (state === "misconfigured") {
    return Response.json(
      {
        error:
          "Login is misconfigured. Set CADGO_AUTH_SECRET and CADGO_AUTH_PASSWORD_HASH (or CADGO_AUTH_PASSWORD).",
      },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  const ip = clientIp(request);
  const resetAt = limited(ip);
  if (resetAt) {
    return Response.json(
      { error: "Too many attempts. Try again later." },
      {
        status: 429,
        headers: {
          "Cache-Control": "no-store",
          "Retry-After": String(Math.max(1, Math.ceil((resetAt - Date.now()) / 1000))),
        },
      },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Enter your password." }, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "Enter your password." }, { status: 400 });
  }

  if (!(await verifyLoginPassword(parsed.data.password))) {
    noteFailure(ip);
    return Response.json({ error: "That password is not correct." }, { status: 401 });
  }

  attempts.delete(ip);
  const token = await signSession(createSessionPayload(sessionDays()), sessionSecret());
  const secure =
    request.headers.get("x-forwarded-proto") === "https" ||
    new URL(request.url).protocol === "https:";
  const cookie = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${Math.round(sessionDays() * 24 * 60 * 60)}`,
  ];
  if (secure) cookie.push("Secure");
  return Response.json(
    { ok: true },
    {
      headers: {
        "Set-Cookie": cookie.join("; "),
        "Cache-Control": "no-store",
      },
    },
  );
}
