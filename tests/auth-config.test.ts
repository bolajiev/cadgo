import { afterEach, describe, expect, it } from "vitest";
import { authState } from "../lib/auth/config";

const keys = ["CADGO_AUTH", "CADGO_AUTH_SECRET", "CADGO_AUTH_PASSWORD", "CADGO_AUTH_PASSWORD_HASH"] as const;
const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));

afterEach(() => {
  for (const key of keys) {
    const value = saved[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("auth mode", () => {
  it("is off when nothing is configured", () => {
    for (const key of keys) delete process.env[key];
    expect(authState()).toBe("off");
  });

  it("fails closed when forced on without credentials", () => {
    for (const key of keys) delete process.env[key];
    process.env.CADGO_AUTH = "on";
    expect(authState()).toBe("misconfigured");

    process.env.CADGO_AUTH_SECRET = "secret";
    expect(authState()).toBe("misconfigured");

    process.env.CADGO_AUTH_PASSWORD = "password";
    expect(authState()).toBe("on");
  });

  it("can be explicitly disabled", () => {
    process.env.CADGO_AUTH = "off";
    process.env.CADGO_AUTH_SECRET = "secret";
    process.env.CADGO_AUTH_PASSWORD = "password";
    expect(authState()).toBe("off");
  });
});
