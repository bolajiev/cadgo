import { afterEach, describe, expect, it } from "vitest";
import { projectsEnabled } from "../lib/projects/storage";

const keys = [
  "CADGO_AUTH",
  "CADGO_AUTH_SECRET",
  "CADGO_AUTH_PASSWORD",
  "CADGO_AUTH_PASSWORD_HASH",
  "CADGO_STORE",
  "VERCEL",
] as const;
const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));

function clear() {
  for (const key of keys) delete process.env[key];
}

afterEach(() => {
  for (const key of keys) {
    const value = saved[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("VPS library gate", () => {
  it("follows the login gate instead of exposing projects by default", () => {
    clear();
    expect(projectsEnabled()).toBe(false);

    process.env.CADGO_AUTH = "on";
    process.env.CADGO_AUTH_SECRET = "secret";
    process.env.CADGO_AUTH_PASSWORD = "password";
    expect(projectsEnabled()).toBe(true);

    process.env.CADGO_AUTH = "off";
    expect(projectsEnabled()).toBe(false);

    process.env.CADGO_STORE = "local";
    expect(projectsEnabled()).toBe(true);

    process.env.CADGO_STORE = "off";
    expect(projectsEnabled()).toBe(false);
  });

  it("is disabled on Vercel and when login is half-configured", () => {
    clear();
    process.env.VERCEL = "1";
    process.env.CADGO_STORE = "local";
    expect(projectsEnabled()).toBe(false);

    delete process.env.VERCEL;
    process.env.CADGO_AUTH = "on";
    process.env.CADGO_AUTH_SECRET = "secret";
    delete process.env.CADGO_AUTH_PASSWORD_HASH;
    delete process.env.CADGO_AUTH_PASSWORD;
    delete process.env.CADGO_STORE;
    expect(projectsEnabled()).toBe(false);
  });
});
