#!/usr/bin/env bun
// markus mirror service: static page + /api/respond on one port.
// javascript/bun port of server/app.py (oz 2026-12-31 python->js port),
// behavior parity: same routes, status codes, env file semantics.
// canonical page bundle is served by the ssr router; this service owns
// the api (canonical caddy handle /api/respond -> here) and, on
// dev/preview environments, the whole surface same-origin.
// env: HARNESS_TOKEN, GEMINI_API_KEY (see api/respond.js).
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const args = { root: ".", port: parseInt(process.env.PORT || "8130", 10), env: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--root") args.root = argv[++i];
    else if (argv[i] === "--port") args.port = parseInt(argv[++i], 10);
    else if (argv[i] === "--env") args.env = argv[++i];
  }
  return args;
}

function loadEnvFile(path) {
  if (!path || !existsSync(path)) return;
  for (const line of readFileSync(path, "utf-8").split("\n")) {
    if (!line.includes("=") || line.trimStart().startsWith("#")) continue;
    const eq = line.indexOf("=");
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
    if (!(key in process.env)) process.env[key] = value;
  }
}

async function loadRespond(root) {
  for (const candidate of [
    join(root, "api", "respond.js"),
    join(dirname(HERE), "api", "respond.js"),
    join(HERE, "api", "respond.js"),
  ]) {
    if (existsSync(candidate)) return import(pathToFileURL(resolve(candidate)).href);
  }
  console.error("api/respond.js not found under root");
  process.exit(1);
}

const MIME = {
  ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript",
  ".css": "text/css", ".json": "application/json", ".md": "text/markdown",
  ".txt": "text/plain", ".png": "image/png", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".gif": "image/gif", ".svg": "image/svg+xml",
  ".ico": "image/vnd.microsoft.icon", ".webp": "image/webp",
  ".webmanifest": "application/manifest+json", ".xml": "application/xml",
  ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf",
  ".mp3": "audio/mpeg", ".mp4": "video/mp4", ".pdf": "application/pdf",
};

// python BaseHTTPRequestHandler.send_error body shape
function errorResponse(code, message, explanation) {
  return new Response(
    "<!DOCTYPE HTML>\n<html lang=\"en\">\n    <head>\n"
    + "        <meta charset=\"utf-8\">\n"
    + "        <title>Error response</title>\n    </head>\n    <body>\n"
    + "        <h1>Error response</h1>\n"
    + `        <p>Error code: ${code}</p>\n`
    + `        <p>Message: ${message}.</p>\n`
    + `        <p>Error code explanation: ${code} - ${explanation}.</p>\n`
    + "    </body>\n</html>\n",
    { status: code, headers: { "Content-Type": "text/html;charset=utf-8" } });
}
const notFound = () => errorResponse(404, "Not Found", "Nothing matches the given URI");

function isFile(path) {
  try { return statSync(path).isFile(); } catch { return false; }
}

export async function createHandler(root) {
  const respond = await loadRespond(root);
  const rootAbs = resolve(root);
  return async function handler(req) {
    const rawPath = req.url.replace(/^https?:\/\/[^/]+/, "").split("?")[0];
    let path;
    try { path = decodeURIComponent(rawPath); } catch { path = rawPath; }
    if (req.method === "GET") {
      if (["/healthz", "/api/healthz", "/api/respond"].includes(path)) {
        return respond.handleApi(req);
      }
      if (path === "/.deploy-token" || path === "/api/.deploy-token") {
        for (const candidate of [join(rootAbs, ".deploy-token"),
                                 join(dirname(rootAbs), ".deploy-token")]) {
          if (isFile(candidate)) {
            return new Response(readFileSync(candidate), {
              status: 200, headers: { "Content-Type": "text/plain" },
            });
          }
        }
        return notFound();
      }
      const rel = path === "/" ? "index.html" : path.replace(/^\//, "");
      let target = resolve(join(rootAbs, rel));
      if (!(target === rootAbs || target.startsWith(rootAbs + sep)) || !isFile(target)) {
        if (!basename(rel).includes(".")) target = join(rootAbs, "index.html");
        if (!isFile(target)) return notFound();
      }
      const ext = target.slice(target.lastIndexOf(".")).toLowerCase();
      return new Response(readFileSync(target), {
        status: 200,
        headers: {
          "Content-Type": MIME[ext] || "text/html",
          "Cache-Control": "no-cache",
        },
      });
    }
    if (req.method === "POST") {
      if (path === "/api/respond") return respond.handleApi(req);
      return notFound();
    }
    return errorResponse(501, `Unsupported method ('${req.method}')`,
      "Server does not support this operation");
  };
}

// socket-activated mode (preview/dev environments are on-demand tenants,
// oz 2026-12-31: spun up on request, idle-evicted, not resident; prod
// stays loaded): systemd passes the listen socket as fd 3 and this
// process idle-exits after MARKUS_IDLE_EXIT_SECONDS (default 600) with
// no active request. bun.serve cannot take an fd, so adapt the fetch
// handler onto node:http, which can.
async function serveSocketActivated(handler) {
  const { createServer } = await import("node:http");
  const idleSeconds = parseInt(process.env.MARKUS_IDLE_EXIT_SECONDS || "600", 10);
  let active = 0;
  let lastActivity = Date.now();
  const timer = setInterval(() => {
    if (active === 0 && Date.now() - lastActivity > idleSeconds * 1000) {
      process.exit(0);
    }
  }, 5000);
  timer.unref?.();
  const server = createServer(async (req, res) => {
    active++;
    lastActivity = Date.now();
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks);
      const request = new Request(`http://127.0.0.1${req.url}`, {
        method: req.method,
        headers: req.headers,
        body: ["GET", "HEAD"].includes(req.method) || body.length === 0
          ? undefined : body,
      });
      const response = await handler(request);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      if (response.body) {
        for await (const chunk of response.body) res.write(chunk);
      }
      res.end();
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    } finally {
      active--;
      lastActivity = Date.now();
    }
  });
  server.listen({ fd: 3 });
}

if (import.meta.main) {
  const args = parseArgs(process.argv.slice(2));
  loadEnvFile(args.env);
  const handler = await createHandler(args.root);
  if (parseInt(process.env.LISTEN_FDS || "0", 10) >= 1) {
    await serveSocketActivated(handler);
  } else {
    Bun.serve({ hostname: "127.0.0.1", port: args.port, fetch: handler });
  }
}
