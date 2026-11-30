import { describe, expect, it } from "vitest";
import {
  createSessionPayload,
  readCookie,
  SESSION_COOKIE,
  signSession,
  verifySession,
  type SessionPayload,
} from "../lib/auth/session";

const SECRET = "test-secret-0123456789abcdef";

describe("session token", () => {
  it("signs and verifies an owner session", async () => {
    const token = await signSession(createSessionPayload(30), SECRET);
    const payload = await verifySession(token, SECRET);
    expect(payload?.sub).toBe("owner");
    expect(payload?.exp).toBeGreaterThan(Math.floor(Date.now() / 1000));
  });

  it("rejects a tampered payload or signature", async () => {
    const token = await signSession(createSessionPayload(1), SECRET);
    const [body, signature] = token.split(".");
    const tampered = `${body.slice(0, -2)}xx.${signature}`;
    expect(await verifySession(tampered, SECRET)).toBeNull();
    expect(await verifySession(`${body}.${signature.slice(0, -2)}xx`, SECRET)).toBeNull();
    expect(await verifySession(token, "another-secret")).toBeNull();
  });

  it("rejects expired and malformed tokens", async () => {
    const expired: SessionPayload = {
      sub: "owner",
      iat: Math.floor(Date.now() / 1000) - 100,
      exp: Math.floor(Date.now() / 1000) - 1,
    };
    const token = await signSession(expired, SECRET);
    expect(await verifySession(token, SECRET)).toBeNull();
    expect(await verifySession("", SECRET)).toBeNull();
    expect(await verifySession("not-a-token", SECRET)).toBeNull();
  });

  it("reads the session cookie from a request header", () => {
    const header = `theme=dark; ${SESSION_COOKIE}=abc%2Edef; other=1`;
    expect(readCookie(header, SESSION_COOKIE)).toBe("abc.def");
    expect(readCookie(header, "missing")).toBeNull();
    expect(readCookie(null, SESSION_COOKIE)).toBeNull();
  });
});
