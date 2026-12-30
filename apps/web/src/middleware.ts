import { NextRequest, NextResponse } from "next/server";
import {
  classifyBot,
  classifyByHeaders,
  isMaliciousPath,
} from "@/lib/analytics/bots";
import { trackRobot } from "@/lib/analytics/track";
import { getClientIp } from "@/lib/trusted-ip";
import {
  sharedAccess,
  sharedAccessStore,
  SHARED_SESSION_COOKIE,
} from "@/lib/sidedoor/access/service";
import { DeviceService, isAccessError } from "thesidedoor-core/access";
import { accessHandler } from "@/lib/sidedoor/access/access";

const isSelfHosted = process.env.SELF_HOSTED === "true";
const sharedDevices = new DeviceService({
  access: sharedAccess,
  scopesFor: () => ["api"],
  tokenPrefix: "ff_",
});
const GATE_EXEMPT_EXACT = new Set([
  "/api/health",
  "/api/version",
  "/api/cron/scrape",
  // These exact endpoints require dedicated device scopes inside the handler.
  "/api/mcp",
  "/api/agent/flights",
  "/api/agent/approval",
  "/llms.txt",
  "/api/community/register",
  "/api/community/ingest",
  "/api/auth/login",
  "/api/auth/logout",
  "/sw.js",
  "/manifest.json",
  "/robots.txt",
  "/og-hero.png",
  "/og-hero.svg",
  "/apple-icon.png",
]);
function isGateExempt(pathname: string): boolean {
  return (
    pathname === "/access" ||
    pathname.startsWith("/access/") ||
    pathname.startsWith("/api/access/") ||
    GATE_EXEMPT_EXACT.has(pathname) ||
    pathname.startsWith("/icon-")
  );
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (
    pathname.startsWith("/api/") &&
    !["GET", "HEAD", "OPTIONS"].includes(request.method)
  ) {
    const origin = request.headers.get("origin");
    const forwardedProtocol =
      process.env.TRUSTED_FORWARDED_FOR !== "false"
        ? request.headers.get("x-forwarded-proto")
        : null;
    const protocol =
      forwardedProtocol === "https" || forwardedProtocol === "http"
        ? `${forwardedProtocol}:`
        : request.nextUrl.protocol;
    const expectedOrigin = `${protocol}//${request.headers.get("host") ?? request.nextUrl.host}`;
    const crossSite = request.headers.get("sec-fetch-site") === "cross-site";
    let rejected = crossSite;
    if (!crossSite && origin !== null && origin !== expectedOrigin) {
      // A proxy may rewrite Host. Only the shared configured-origin policy can admit it.
      const headers = new Headers(request.headers);
      headers.set('content-type', 'application/json');
      headers.delete('content-length');
      try {
        const check = await (await accessHandler())(new Request(request.url, {
          method: 'POST', headers, body: '{}', signal: request.signal,
        }), 'check-origin');
        rejected = !check.ok;
      } catch {
        return NextResponse.json({ ok: false, error: 'Access configuration is unavailable' }, { status: 503 });
      }
    }
    if (rejected)
      return NextResponse.json(
        { ok: false, error: pathname.startsWith('/api/access/') ? 'origin_not_allowed' : "Cross-origin changes are not allowed" },
        { status: 403 },
      );
  }

  if (pathname.endsWith(".php") || isMaliciousPath(pathname))
    return new NextResponse(null, {
      status: 404,
      headers: { "X-Robots-Tag": "noindex" },
    });

  if (!isGateExempt(pathname)) {
    try {
      const policy = await sharedAccessStore.admissionPolicy();
      const { hasOwner } = policy;
      const token = request.cookies.get(SHARED_SESSION_COOKIE)?.value;
      let auth: ReturnType<typeof sharedAccess.sessionFromState> | null = null;
      if (token) {
        try {
          auth = await sharedAccess.authenticate(token);
        } catch (error) {
          if (!isAccessError(error) || error.code !== "unauthorized")
            throw error;
        }
      }
      const bearer = request.headers.get("authorization");
      let device = false;
      if (bearer?.startsWith("Bearer ")) {
        try {
          await sharedDevices.authenticate(bearer.slice("Bearer ".length), [
            "api",
          ]);
          device = true;
        } catch (error) {
          if (
            !isAccessError(error) ||
            !["unauthorized", "forbidden"].includes(error.code)
          )
            throw error;
        }
      }
      const ownerRoute =
        pathname.startsWith("/admin") ||
        pathname.startsWith("/api/admin/") ||
        pathname === "/setup" ||
        pathname === "/api/setup" ||
        (pathname.startsWith("/api/setup/") &&
          pathname !== "/api/setup/status");
      let ownerAccess = false;
      if (ownerRoute && auth && token) {
        try {
          await sharedAccess.authenticate(token, true);
          ownerAccess = true;
        } catch (error) {
          if (!isAccessError(error) || error.code !== "forbidden") throw error;
        }
      }
      if (ownerRoute && !ownerAccess) {
        if (pathname.startsWith("/api/"))
          return NextResponse.json(
            { ok: false, error: auth ? "Forbidden" : "Unauthorized" },
            { status: auth ? 403 : 401 },
          );
        const destination = new URL("/access", request.url);
        destination.searchParams.set("next", pathname + request.nextUrl.search);
        if (!hasOwner && !isSelfHosted) destination.searchParams.set("mode", "claim");
        return NextResponse.redirect(destination);
      }
      const privateInstance =
        policy.passwordRequired ||
        policy.mode === "individual" ||
        isSelfHosted;
      if (privateInstance && !auth && !device) {
        if (pathname.startsWith("/api/"))
          return NextResponse.json(
            { ok: false, error: "Locked" },
            { status: 401 },
          );
        const destination = new URL("/access", request.url);
        destination.searchParams.set("next", pathname + request.nextUrl.search);
        destination.searchParams.set(
          "mode",
          isSelfHosted ? "household" : hasOwner
            ? policy.mode === "household"
              ? "household"
              : "login"
            : "claim",
        );
        return NextResponse.redirect(destination);
      }
      if (auth && !["GET", "HEAD", "OPTIONS"].includes(request.method)) {
        const headers = new Headers(request.headers);
        headers.set("content-type", "application/json");
        headers.delete("content-length");
        const check = await (
          await accessHandler()
        )(
          new Request(request.url, {
            method: "POST",
            headers,
            body: "{}",
            signal: request.signal,
          }),
          ownerRoute ? "authorize-owner" : "authorize-session",
        );
        if (!check.ok)
          return new NextResponse(await check.text(), {
            status: check.status,
            headers: check.headers,
          });
      }
    } catch {
      return NextResponse.json(
        { ok: false, error: "Access state is unavailable" },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      );
    }
  }

  // --- Analytics (flight-finder.org only) ---
  // Browsers report the pages they show (ClientBeacon). Requests say nothing about
  // people, because Next.js loads linked pages ahead. They only tell about robots.
  const userAgent = request.headers.get("user-agent") || "";
  if (
    !isSelfHosted &&
    !pathname.startsWith("/admin") &&
    !pathname.startsWith("/api/") &&
    userAgent
  ) {
    const botScore = classifyBot(userAgent).isBot
      ? 3
      : classifyByHeaders(request.headers);
    if (botScore >= 2)
      trackRobot(
        {
          path: pathname,
          ip: getClientIp(request),
          userAgent,
          host: request.headers.get("host") ?? request.nextUrl.host,
          referrer: request.headers.get("referer") ?? undefined,
        },
        botScore,
      );
  }

  return NextResponse.next();
}

export const config = {
  runtime: "nodejs",
  matcher: ["/((?!_next/static|_next/image|favicon\\.ico|icon\\.svg).*)"],
};
