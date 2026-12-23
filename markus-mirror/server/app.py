#!/usr/bin/env python3
"""markus mirror service: static page + /api/respond on one port.

the canonical page bundle is served by the ssr router; this service owns
the api (canonical caddy handle /api/respond -> here) and, on dev/preview
hosts, the whole surface so the chat works same-origin there too.
stdlib only. env: HARNESS_TOKEN, GEMINI_API_KEY (see api/respond.py).
"""
import argparse
import importlib.util
import mimetypes
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

ROOT = Path(".")
RESPOND = None


def _load_respond(root):
    for candidate in (root / "api" / "respond.py",
                      Path(__file__).parent.parent / "api" / "respond.py",
                      Path(__file__).parent / "api" / "respond.py"):
        if candidate.exists():
            spec = importlib.util.spec_from_file_location("respond", candidate)
            mod = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(mod)
            return mod
    raise SystemExit("api/respond.py not found under root")


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def _delegate(self):
        # run respond.py's handler logic against this connection
        h = object.__new__(RESPOND.handler)
        h.__dict__.update(self.__dict__)
        return h

    def do_GET(self):
        path = unquote(urlparse(self.path).path)
        if path in ("/healthz", "/api/healthz", "/api/respond"):
            return self._delegate().do_GET()
        if path in ("/.deploy-token", "/api/.deploy-token"):
            for candidate in (ROOT / ".deploy-token",
                              ROOT.parent / ".deploy-token"):
                if candidate.exists():
                    body = candidate.read_bytes()
                    self.send_response(200)
                    self.send_header("Content-Type", "text/plain")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                    return
            self.send_error(404)
            return
        rel = "index.html" if path == "/" else path.lstrip("/")
        target = (ROOT / rel).resolve()
        if not str(target).startswith(str(ROOT.resolve())) or not target.is_file():
            if "." not in Path(rel).name:  # spa-ish fallback
                target = ROOT / "index.html"
            if not target.is_file():
                self.send_error(404)
                return
        body = target.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type",
                         mimetypes.guess_type(str(target))[0] or "text/html")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        if unquote(urlparse(self.path).path) == "/api/respond":
            return self._delegate().do_POST()
        self.send_error(404)


def main():
    global ROOT, RESPOND
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", default=".")
    ap.add_argument("--port", type=int, default=int(os.environ.get("PORT", "8130")))
    ap.add_argument("--env", default=None, help="env file to load (KEY=VALUE)")
    args = ap.parse_args()
    if args.env and Path(args.env).exists():
        for line in Path(args.env).read_text().splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))
    ROOT = Path(args.root)
    RESPOND = _load_respond(ROOT)
    ThreadingHTTPServer(("127.0.0.1", args.port), Handler).serve_forever()


if __name__ == "__main__":
    main()
