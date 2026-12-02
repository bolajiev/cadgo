import { afterEach, describe, expect, it } from "vitest";
import { hashPassword, verifyLoginPassword, verifyPassword } from "../lib/auth/password";

const originalHash = process.env.CADGO_AUTH_PASSWORD_HASH;
const originalPassword = process.env.CADGO_AUTH_PASSWORD;

afterEach(() => {
  if (originalHash === undefined) delete process.env.CADGO_AUTH_PASSWORD_HASH;
  else process.env.CADGO_AUTH_PASSWORD_HASH = originalHash;
  if (originalPassword === undefined) delete process.env.CADGO_AUTH_PASSWORD;
  else process.env.CADGO_AUTH_PASSWORD = originalPassword;
});

describe("password login", () => {
  it("hashes with scrypt and verifies the right password", async () => {
    const stored = await hashPassword("a-long-private-passphrase");
    expect(stored.startsWith("scrypt:")).toBe(true);
    expect(await verifyPassword("a-long-private-passphrase", stored)).toBe(true);
    expect(await verifyPassword("wrong-password", stored)).toBe(false);
  });

  it("still verifies legacy dollar-separated hashes", async () => {
    const stored = (await hashPassword("legacy-password")).replaceAll(":", "$");
    expect(await verifyPassword("legacy-password", stored)).toBe(true);
  });

  it("rejects malformed hashes instead of throwing", async () => {
    expect(await verifyPassword("anything", "plain-text")).toBe(false);
    expect(await verifyPassword("anything", "scrypt$0$0$0$x$y")).toBe(false);
  });

  it("prefers the environment hash over the plaintext fallback", async () => {
    process.env.CADGO_AUTH_PASSWORD_HASH = await hashPassword("hashed-password");
    process.env.CADGO_AUTH_PASSWORD = "plaintext-password";
    expect(await verifyLoginPassword("hashed-password")).toBe(true);
    expect(await verifyLoginPassword("plaintext-password")).toBe(false);
  }, 20_000);

  it("supports a plaintext local fallback", async () => {
    delete process.env.CADGO_AUTH_PASSWORD_HASH;
    process.env.CADGO_AUTH_PASSWORD = "local-password";
    expect(await verifyLoginPassword("local-password")).toBe(true);
    expect(await verifyLoginPassword("other")).toBe(false);
  });
});
