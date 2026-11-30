import { afterEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "../proxy";
import { createSessionPayload, signSession } from "../lib/auth/session";

const env = { ...process.env };
const SECRET = "proxy-test-secret";

function restore(key: keyof NodeJS.ProcessEnv) {
  const value = env[key];
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

afterEach(() => {
  restore("CADGO_AUTH");
  restore("CADGO_AUTH_SECRET");
  restore("CADGO_AUTH_PASSWORD_HASH");
  restore("CADGO_AUTH_PASSWORD");
  restore("CADGO_STORE");
});

function enable() {
  process.env.CADGO_AUTH = "on";
  process.env.CADGO_AUTH_SECRET = SECRET;
  process.env.CADGO_AUTH_PASSWORD_HASH = "scrypt$1$1$1$c2FsdA$aGFzaA";
}

describe("private studio proxy", () => {
  it("lets requests through when login is off", async () => {
    process.env.CADGO_AUTH = "off";
    const response = await proxy(new NextRequest("http://localhost/studio"));
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
  });

  it("redirects a page request to the login screen", async () => {
    enable();
    const response = await proxy(new NextRequest("http://localhost/studio"));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("http://localhost/login?next=%2Fstudio");
    expect(response.headers.get("x-frame-options")).toBe("DENY");

    const deep = await proxy(new NextRequest("http://localhost/studio?tab=agent"));
    expect(deep.headers.get("location")).toContain("next=%2Fstudio%3Ftab%3Dagent");
  });

  it("returns 401 for API requests without a session", async () => {
    enable();
    const response = await proxy(new NextRequest("http://localhost/api/projects"));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Unauthorized." });
  });

  it("accepts a valid session and sends the root to the project library", async () => {
    enable();
    const token = await signSession(createSessionPayload(1), SECRET);
    const request = new NextRequest("http://localhost/", {
      headers: { cookie: `cadgo_session=${encodeURIComponent(token)}` },
    });
    const response = await proxy(request);
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("http://localhost/projects");
  });

  it("fails closed when login is half-configured", async () => {
    process.env.CADGO_AUTH = "on";
    process.env.CADGO_AUTH_SECRET = SECRET;
    delete process.env.CADGO_AUTH_PASSWORD_HASH;
    delete process.env.CADGO_AUTH_PASSWORD;
    const response = await proxy(new NextRequest("http://localhost/api/projects"));
    expect(response.status).toBe(503);
  });
});
