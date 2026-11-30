import { redirect } from "next/navigation";
import { authState } from "@/lib/auth/config";
import { LoginForm } from "./LoginForm";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Sign in — Cadgo",
  robots: { index: false, follow: false },
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const state = authState();
  if (state === "off") redirect("/studio");
  const params = await searchParams;
  const next = params.next && params.next.startsWith("/") && !params.next.startsWith("//")
    ? params.next
    : "/projects";

  if (state === "misconfigured") {
    return (
      <main className="login-shell">
        <section className="login-card">
          <div className="login-brand">
            cad<span>go</span>
          </div>
          <p className="eyebrow">Private VPS studio</p>
          <h1 className="login-title">Login needs one more step</h1>
          <p className="login-copy">
            The server has a partial login configuration. Set <code>CADGO_AUTH_SECRET</code> and
            either <code>CADGO_AUTH_PASSWORD_HASH</code> or <code>CADGO_AUTH_PASSWORD</code> in
            <code> .env.local</code>, then restart Cadgo.
          </p>
        </section>
      </main>
    );
  }

  return (
    <main className="login-shell">
      <section className="login-card">
        <div className="login-brand">
          cad<span>go</span>
        </div>
        <p className="eyebrow">Private VPS studio</p>
        <h1 className="login-title">Your shop, from anywhere</h1>
        <p className="login-copy">
          One user, one password. Projects are stored on this VPS, not in a third-party account.
        </p>
        <LoginForm next={next} />
        <p className="login-note mono">VPS DATABASE · LOCAL OPENSCAD · PRIVATE</p>
      </section>
    </main>
  );
}
