#!/usr/bin/env python3
"""trackist dev preview server (oz, Dec 11 2026).

stdlib-only shim for the cloudzy preview environment: serves
the staged dist/ static files under /<project>/ on
preview.casuconsulto.click (legacy /preview/<project>/ on
cloud.casuconsulto.click also served) and ports api/song.js
per-song og injection exactly (same song-data.json, same
lowercase title/description, og:url always canonical
production). the box has python3 and no node.

per-project preview vhosts (<project>.preview.casuconsulto.click,
wildcard dns, oz dec 11 2026) are root-shaped: --host-prefix
maps a hostname to its prefix, empty prefix = serve at root,
same url shape as production. prefixed paths on a root host
redirect to the root form.

usage: preview-server.py --root dist --port 8010 \
         --prefix /trackist --prefix /preview/trackist \
         --host-prefix trackist.preview.casuconsulto.click=

project api (oz ruling dec 23 2026): projects are part of
trackist, not their own subdomain. /api/projects/* (plus
/api/session and /login, which the proposals ui needs
same-origin; /api/templates and /api/assets/* for template
list + baked-sample decode, phase 1c/1d) proxy to the
trackist-projects backend service
on the same box (--projects-upstream, default 127.0.0.1:8141;
trackist-projects.dev stays the dev backend host). canonical
trackist host gets the same routing via the registry caddy
snippet (flipped dec 23 2026).
"""
import argparse, html, http.client, json, mimetypes, os, re, sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlparse

ORIGIN = 'https://trackist.casuconsulto.click'
ROOT_ID = re.compile(r'^/([0-9A-Za-z]{8}|[a-z0-9]+(?:-[a-z0-9]+)+)/?$')

def lower(s): return str(s or '').strip().lower()

def song_title(song, mode):
    name = lower(song.get('title')) or 'untitled'
    artist = lower(song.get('artist'))
    where = 'trackist player' if mode == 'player' else 'trackist editor'
    return f'{name} — {artist} · {where}' if artist else f'{name} · {where}'

def song_description(song, mode):
    bits = []
    if song.get('format'): bits.append(f"{lower(song['format'])} module")
    if song.get('channels'): bits.append(f"{song['channels']} channels")
    if song.get('patterns'): bits.append(f"{song['patterns']} patterns")
    if song.get('instruments'): bits.append(f"{song['instruments']} instruments")
    if song.get('size'): bits.append(f"{max(1, round(song['size']/1024))} kb")
    if song.get('game'): bits.append(f"from {lower(song['game'])}")
    verb = ('listen in trackist player, multitrack exposed'
            if mode == 'player' else 'open in the trackist editor')
    desc = ' · '.join(bits)
    desc = f'{desc} — {verb}.' if desc else f'{verb}.'
    if song.get('message'): desc += f" “{lower(song['message'])}”"
    return desc[:297].rstrip() + '…' if len(desc) > 300 else desc

def inject_meta(page, data, song, semantic_id, mode):
    short = data['shortById'][semantic_id]
    title, desc = song_title(song, mode), song_description(song, mode)
    url = f'{ORIGIN}/player/{short}' if mode == 'player' else f'{ORIGIN}/{short}'
    image = (f'{ORIGIN}/assets/og-image-player.png' if mode == 'player'
             else f'{ORIGIN}/assets/og-image.png')
    esc = lambda s: html.escape(str(s), quote=True)
    subs = [
        (r'<title>[^<]*</title>', f'<title>{esc(title)}</title>'),
        (r'(<meta name="description" content=")[^"]*(")', rf'\g<1>{esc(desc)}\g<2>'),
        (r'(<meta property="og:url" content=")[^"]*(")', rf'\g<1>{esc(url)}\g<2>'),
        (r'(<meta property="og:title" content=")[^"]*(")', rf'\g<1>{esc(title)}\g<2>'),
        (r'(<meta property="og:description" content=")[^"]*(")', rf'\g<1>{esc(desc)}\g<2>'),
        (r'(<meta property="og:image" content=")[^"]*(")', rf'\g<1>{esc(image)}\g<2>'),
        (r'(<meta name="twitter:title" content=")[^"]*(")', rf'\g<1>{esc(title)}\g<2>'),
        (r'(<meta name="twitter:description" content=")[^"]*(")', rf'\g<1>{esc(desc)}\g<2>'),
        (r'(<meta name="twitter:image" content=")[^"]*(")', rf'\g<1>{esc(image)}\g<2>'),
    ]
    for pat, rep in subs:
        page = re.sub(pat, rep.replace('\\', '\\\\') if False else rep, page, count=1)
    return page

def is_projects_path(rel):
    return (rel == '/api/projects'
            or rel.startswith('/api/projects/')
            or rel == '/api/templates'
            or rel.startswith('/api/assets/')
            or rel in ('/api/session', '/login'))

class Preview(BaseHTTPRequestHandler):
    root = '.'; prefixes = ['/trackist']; host_prefixes = {}; data = {}
    projects_upstream = '127.0.0.1:8141'
    protocol_version = 'HTTP/1.1'
    def log_message(self, *a): pass
    def send_bytes(self, code, body, ctype, cache='no-cache, must-revalidate'):
        self.send_response(code)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', cache)
        self.send_header('X-Robots-Tag', 'noindex, nofollow')
        self.end_headers()
        if self.command != 'HEAD': self.wfile.write(body)
    def page(self, mode, raw_id=None, prefix=None):
        name = 'player.html' if mode == 'player' else 'index.html'
        with open(os.path.join(self.root, name), encoding='utf-8') as f:
            page = f.read()
        # assets/fetches resolve under the preview prefix
        # (empty prefix = root vhost, base stays /)
        if prefix is None: prefix = self.prefixes[0]
        page = page.replace('<base href="/">', f'<base href="{prefix}/">')
        if raw_id:
            semantic = self.data.get('aliases', {}).get(raw_id)
            song = self.data.get('songs', {}).get(semantic) if semantic else None
            if song: page = inject_meta(page, self.data, song, semantic, mode)
        self.send_bytes(200, page.encode(), 'text/html; charset=utf-8')
    def proxy_projects(self, rel):
        length = int(self.headers.get('Content-Length') or 0)
        if length > 2 * 1024 * 1024:
            return self.send_bytes(413, b'{"ok": false, "error": "body too large"}',
                                   'application/json')
        body = self.rfile.read(length) if length else None
        host, _, port = self.projects_upstream.partition(':')
        query = urlparse(self.path).query
        target = rel + (('?' + query) if query else '')
        headers = {}
        for name in ('Content-Type', 'Cookie', 'Authorization',
                     'Accept', 'Origin'):
            if self.headers.get(name):
                headers[name] = self.headers[name]
        headers['X-Forwarded-For'] = self.client_address[0]
        headers['X-Forwarded-Host'] = self.headers.get('Host', '')
        headers['X-Forwarded-Proto'] = 'https'
        try:
            conn = http.client.HTTPConnection(
                host, int(port or 80), timeout=15)
            conn.request(self.command, target, body=body,
                         headers=headers)
            resp = conn.getresponse()
            data = resp.read()
            resp_headers = resp.getheaders()
            conn.close()
        except OSError as e:
            return self.send_bytes(
                502, json.dumps({'ok': False, 'error':
                    f'projects backend unreachable: {e}'}).encode(),
                'application/json')
        self.send_response(resp.status)
        for name, value in resp_headers:
            if name.lower() in ('content-type', 'set-cookie',
                                'location', 'cache-control'):
                self.send_header(name, value)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('X-Robots-Tag', 'noindex, nofollow')
        self.end_headers()
        if self.command != 'HEAD': self.wfile.write(data)
    def do_HEAD(self): self.do_GET()
    def do_POST(self): self.do_GET()
    def redirect(self, location):
        self.send_response(302)
        self.send_header('Location', location)
        self.send_header('Content-Length', '0')
        self.send_header('X-Robots-Tag', 'noindex, nofollow')
        self.end_headers()
    def do_GET(self):
        path = unquote(urlparse(self.path).path)
        host = (self.headers.get('Host') or '').split(':')[0].lower()
        if host in self.host_prefixes:
            prefix = self.host_prefixes[host]
            # prefixed path on a root vhost: canonicalize to root
            if not prefix:
                for p in self.prefixes:
                    if path == p or path.startswith(p + '/'):
                        return self.redirect(path[len(p):] or '/')
        else:
            prefix = next((p for p in self.prefixes
                           if path == p or path.startswith(p + '/')), None)
            if path == '/' or (prefix and path == prefix):
                return self.redirect((prefix or self.prefixes[0]) + '/')
            if not prefix:
                return self.send_bytes(404, b'not found', 'text/plain')
        if prefix and path == prefix:
            return self.redirect(prefix + '/')
        rel = path[len(prefix):] or '/'
        if is_projects_path(rel):
            return self.proxy_projects(rel)
        if self.command == 'POST':
            return self.send_bytes(405, b'method not allowed',
                                   'text/plain')
        m = re.match(r'^/(player|tracker)/([^/]+)/?$', rel)
        if m:
            return self.page('player' if m.group(1) == 'player' else 'editor', m.group(2), prefix)
        if rel in ('/', '/index.html'): return self.page('editor', prefix=prefix)
        if rel in ('/player', '/player.html'): return self.page('player', prefix=prefix)
        m = ROOT_ID.match(rel)
        if m and '.' not in rel:
            return self.page('editor', m.group(1), prefix)
        # static file, traversal-safe
        full = os.path.normpath(os.path.join(self.root, rel.lstrip('/')))
        if not full.startswith(os.path.abspath(self.root)) or not os.path.isfile(full):
            return self.send_bytes(404, b'not found', 'text/plain')
        ctype = mimetypes.guess_type(full)[0] or 'application/octet-stream'
        if full.endswith('.js'): ctype = 'text/javascript'
        if full.endswith('.webmanifest'): ctype = 'application/manifest+json'
        with open(full, 'rb') as f: body = f.read()
        cache = 'public, max-age=3600' if '?v=' in self.path else 'no-cache, must-revalidate'
        self.send_bytes(200, body, ctype, cache)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--root', required=True)
    ap.add_argument('--port', type=int, default=8010)
    ap.add_argument('--prefix', action='append', default=None,
                    help='repeatable; first is canonical')
    ap.add_argument('--projects-upstream',
                    default=os.environ.get(
                        'TRACKIST_PROJECTS_UPSTREAM',
                        '127.0.0.1:8141'),
                    help='trackist-projects backend host:port '
                         'for /api/projects/* proxy')
    ap.add_argument('--host-prefix', action='append', default=None,
                    metavar='HOST=PREFIX',
                    help='repeatable; per-host prefix, empty = root')
    a = ap.parse_args()
    Preview.root = os.path.abspath(a.root)
    Preview.projects_upstream = a.projects_upstream
    Preview.prefixes = [p.rstrip('/') for p in (a.prefix or ['/trackist'])]
    Preview.host_prefixes = {}
    for item in a.host_prefix or []:
        host, sep, prefix = item.partition('=')
        if not sep or not host:
            ap.error(f'--host-prefix wants HOST=PREFIX, got {item!r}')
        Preview.host_prefixes[host.lower()] = prefix.rstrip('/')
    with open(os.path.join(Preview.root, 'api', 'song-data.json'), encoding='utf-8') as f:
        Preview.data = json.load(f)
    print(f'preview {Preview.prefixes} hosts={Preview.host_prefixes} '
          f'root={Preview.root} port={a.port}', flush=True)
    ThreadingHTTPServer(('127.0.0.1', a.port), Preview).serve_forever()

if __name__ == '__main__':
    main()
