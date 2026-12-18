// preview-switch middleware (prepared dec 13 2026, daily
// onboarding prep — see deploy-budget
// docs/preview-switch-daily-wiki-343-prep-2026-12-13.md).
//
// function-rendered project: prod mode = pass through,
// api/router.js renders / and /cad-pems as always. preview
// mode = detour those page requests to the ssr router, which
// fetches the preview origin, injects the badge, strips
// noindex. switch state lives in the budget service; this
// file only asks it the mode. fail-open: any error -> prod
// pass-through.
//
// visitor override: ?env=preview|prod|clear (dev and
// development alias preview, oz dec 13 2026; cookie always
// stores canonical preview), cookie casu-env-daily,
// precedence query > cookie > switch (same semantics as
// service/toggle.py resolve_mode).
//
// NOT in the deploy set and NOT shipped: daily has no real
// preview origin yet (daily.preview is the placeholder), so
// shipping this now would detour ?env=preview to a
// placeholder. ship only after a real preview surface exists
// and the ssr-projects daily entry is live. matcher covers
// only the rendered page routes; assets/toys/lifelog.json
// (labeled fallback)/index-static.html stay prod static in both
// modes (rng api-route pattern).

const SLUG = "daily";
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
  matcher: ["/", "/cad-pems", "/cad-pems/"],
};
