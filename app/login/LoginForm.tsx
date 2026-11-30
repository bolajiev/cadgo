"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function LoginForm({ next }: { next: string }) {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? "Could not sign in.");
        setBusy(false);
        return;
      }
      const destination = next.startsWith("/") && !next.startsWith("//") ? next : "/projects";
      router.replace(destination);
      router.refresh();
    } catch {
      setError("Could not reach the VPS. Check the connection and try again.");
      setBusy(false);
    }
  }

  return (
    <form className="login-form" onSubmit={submit}>
      <label className="login-field">
        <span className="eyebrow">Password</span>
        <input
          className="login-input"
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete="current-password"
          autoFocus
          required
          aria-label="Password"
        />
      </label>
      {error ? <p className="login-error">{error}</p> : null}
      <button className="btn btn-primary login-submit" type="submit" disabled={busy || !password}>
        {busy ? "Unlocking…" : "Unlock studio"}
      </button>
    </form>
  );
}
