// preview-switch middleware (phase 2, dec 13 2026).
//
// function-rendered project: prod mode = pass through, the
// vercel functions render as always. preview mode = detour
// page requests to the ssr router, which fetches the preview
// origin, injects the badge, strips noindex. switch state
// lives in the budget service; this file only asks it the
// mode. fail-open: any error -> prod pass-through.
//
// visitor override: ?env=preview|prod|clear (dev and
// development alias preview, oz dec 13 2026; cookie always
// stores canonical preview), cookie
// casu-env-<slug>, precedence query > cookie > switch
// (same semantics as service/toggle.py resolve_mode).
//
// not in the deploy set yet: shipping this file to prod
// is the phase 3/4 batch decision point (oz yes required).
// journal: canonical index != source index (source ahead,
// lowercase title unshipped), so bundle-prod would smuggle a
// content change into an infra change. middleware instead:
// prod pass-through, preview detours all but /api/search.

const SLUG = "journal";
const MODE_URL =
  "https://api.casuconsulto.click/budget/switch/" + SLUG + "/mode";
const ROUTER = "https://api.casuconsulto.click/ssr/" + SLUG;

export default async function middleware(request) {
  const url = new URL(request.url);
  const rawEnv = url.searchParams.get("env");
  const env = rawEnv === "dev" || rawEnv === "development"
    ? "preview" : rawEnv;
  const cookieName = "casu-env-" + SLUG;
  let mode = null;
  let setCookie = null;

  if (env === "preview" || env === "prod") {
    mode = env;
    setCookie =
      cookieName + "=" + env +
      "; Max-Age=2592000; Path=/; SameSite=Lax";
  } else if (env === "clear") {
    setCookie = cookieName + "=; Max-Age=0; Path=/; SameSite=Lax";
  } else {
    const cookie = (request.headers.get("cookie") || "")
      .split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(cookieName + "="));
    const raw = cookie ? cookie.slice(cookieName.length + 1) : null;
    const value = raw === "dev" || raw === "development"
      ? "preview" : raw;
    if (value === "preview" || value === "prod") mode = value;
  }

  if (!mode) {
    try {
      const resp = await fetch(MODE_URL, { cache: "no-store" });
      if (resp.ok) mode = (await resp.json()).mode;
    } catch (err) {
      mode = null; // fail open to prod
    }
  }

  if (mode !== "preview") {
    if (!setCookie) return; // prod: functions render, untouched
    return new Response(null, {
      headers: { "x-middleware-next": "1", "set-cookie": setCookie },
    });
  }

  const target = ROUTER + url.pathname + url.search;
  const headers = { "x-middleware-rewrite": target };
  if (setCookie) headers["set-cookie"] = setCookie;
  return new Response(null, { headers });
}

export const config = {
  matcher: ["/((?!api/).*)"],
};
