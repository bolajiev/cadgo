import { NextResponse, type NextRequest } from "next/server";
import { authState, sessionSecret } from "@/lib/auth/config";
import { SESSION_COOKIE, verifySession } from "@/lib/auth/session";

const PUBLIC_PATHS = new Set(["/login", "/api/auth/login"]);

function unauthorised(request: NextRequest, pathname: string) {
  if (pathname.startsWith("/api/")) {
    return NextResponse.json(
      { error: "Unauthorized." },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }
  const url = request.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  const next = pathname === "/" ? "/projects" : `${pathname}${request.nextUrl.search}`;
  if (next && next !== "/projects") url.searchParams.set("next", next);
  return NextResponse.redirect(url);
}

function harden(response: NextResponse) {
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

export async function proxy(request: NextRequest) {
  const state = authState();
  const pathname = request.nextUrl.pathname;

  if (state === "off") return NextResponse.next();

  const token = request.cookies.get(SESSION_COOKIE)?.value;
  const session = token ? await verifySession(token, sessionSecret()) : null;

  if (state === "misconfigured") {
    if (pathname === "/login") return NextResponse.next();
    if (pathname.startsWith("/api/")) {
      return harden(
        NextResponse.json(
          { error: "Login is misconfigured on this server." },
          { status: 503, headers: { "Cache-Control": "no-store" } },
        ),
      );
    }
    return harden(unauthorised(request, pathname));
  }

  if (pathname === "/login") {
    if (session) {
      const url = request.nextUrl.clone();
      url.pathname = "/projects";
      url.search = "";
      return NextResponse.redirect(url);
    }
    return NextResponse.next();
  }

  if (PUBLIC_PATHS.has(pathname)) return NextResponse.next();

  if (!session) return harden(unauthorised(request, pathname));

  if (pathname === "/") {
    const url = request.nextUrl.clone();
    url.pathname = "/projects";
    url.search = "";
    return NextResponse.redirect(url);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|openscad/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|wasm|map|txt|woff2?)$).*)",
  ],
};
