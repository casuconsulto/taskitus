#!/usr/bin/env python3
"""tests for tools/preview-server.js (port of the python test; same cases) (oz, dec 11 2026).

covers the three url shapes the shim serves: root-shaped
per-project vhost (<project>.preview.casuconsulto.click),
canonical prefix (preview.casuconsulto.click/<project>/),
legacy prefix (cloud.casuconsulto.click/preview/<project>/).

run: python3 tools/test-preview-server-js.py  (spawns bun, node fallback)
"""
import http.client, json, os, socket, subprocess, sys, tempfile, threading, time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT_HOST = 'trackist.preview.casuconsulto.click'
PREFIX_HOST = 'preview.casuconsulto.click'
LEGACY_HOST = 'cloud.casuconsulto.click'

def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0))
    port = s.getsockname()[1]; s.close(); return port

class PreviewServerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        root = cls.tmp.name
        os.makedirs(os.path.join(root, 'api'))
        page = ('<html><head><base href="/"><title>trackist</title>'
                '<meta property="og:url" content="https://x/">'
                '</head><body>ok</body></html>')
        for name in ('index.html', 'player.html'):
            with open(os.path.join(root, name), 'w') as f: f.write(page)
        with open(os.path.join(root, 'style.css'), 'w') as f:
            f.write('body{}')
        data = {
            'aliases': {'carter-dead-feelings': 'dead-feelings'},
            'songs': {'dead-feelings':
                      {'title': 'dead feelings', 'artist': 'carter'}},
            'shortById': {'dead-feelings': 'AbCd1234'},
        }
        with open(os.path.join(root, 'api', 'song-data.json'), 'w') as f:
            json.dump(data, f)
        class Upstream(BaseHTTPRequestHandler):
            def log_message(self, *a): pass
            def _reply(self):
                n = int(self.headers.get('Content-Length') or 0)
                body = self.rfile.read(n) if n else b''
                data = json.dumps({
                    'method': self.command, 'path': self.path,
                    'cookie': self.headers.get('Cookie'),
                    'body': body.decode('utf-8', 'replace'),
                }).encode()
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.send_header('Set-Cookie', 'sess=abc; Path=/')
                self.send_header('Content-Length', str(len(data)))
                self.end_headers(); self.wfile.write(data)
            do_GET = _reply
            do_POST = _reply
        cls.upstream = ThreadingHTTPServer(('127.0.0.1', 0), Upstream)
        threading.Thread(target=cls.upstream.serve_forever,
                         daemon=True).start()
        cls.port = free_port()
        runtime = 'bun' if subprocess.run(['which','bun'],capture_output=True).returncode==0 else 'node'
        cls.proc = subprocess.Popen(
            [runtime, os.path.join(HERE, 'preview-server.js'),
             '--root', root, '--port', str(cls.port),
             '--prefix', '/trackist', '--prefix', '/preview/trackist',
             '--host-prefix', ROOT_HOST + '=',
             '--projects-upstream',
             '127.0.0.1:%d' % cls.upstream.server_address[1]],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(50):
            try:
                socket.create_connection(('127.0.0.1', cls.port), 0.2).close()
                break
            except OSError:
                time.sleep(0.1)
        else:
            raise RuntimeError('preview server did not start')

    @classmethod
    def tearDownClass(cls):
        cls.proc.terminate(); cls.proc.wait(timeout=5)
        cls.upstream.shutdown()
        cls.tmp.cleanup()

    def get(self, host, path):
        conn = http.client.HTTPConnection('127.0.0.1', self.port, timeout=5)
        conn.request('GET', path, headers={'Host': host})
        resp = conn.getresponse()
        body = resp.read().decode('utf-8', 'replace')
        headers = {k.lower(): v for k, v in resp.getheaders()}
        conn.close()
        return resp.status, headers, body

    def test_root_vhost_serves_at_root(self):
        status, headers, body = self.get(ROOT_HOST, '/')
        self.assertEqual(status, 200)
        self.assertIn('<base href="/">', body)
        self.assertEqual(headers['x-robots-tag'], 'noindex, nofollow')

    def test_root_vhost_song_page_og(self):
        status, _, body = self.get(
            ROOT_HOST, '/player/carter-dead-feelings')
        self.assertEqual(status, 200)
        self.assertIn('<base href="/">', body)
        self.assertIn('dead feelings — carter · trackist player', body)
        self.assertIn('https://trackist.casuconsulto.click/player/AbCd1234',
                      body)

    def test_root_vhost_canonicalizes_prefixed_path(self):
        status, headers, _ = self.get(
            ROOT_HOST, '/trackist/player/carter-dead-feelings')
        self.assertEqual(status, 302)
        self.assertEqual(headers['location'],
                         '/player/carter-dead-feelings')

    def test_root_vhost_static_and_404(self):
        status, _, body = self.get(ROOT_HOST, '/style.css')
        self.assertEqual((status, body), (200, 'body{}'))
        status, _, _ = self.get(ROOT_HOST, '/nope.txt')
        self.assertEqual(status, 404)

    def test_prefix_host_unchanged(self):
        status, _, body = self.get(
            PREFIX_HOST, '/trackist/player/carter-dead-feelings')
        self.assertEqual(status, 200)
        self.assertIn('<base href="/trackist/">', body)
        status, headers, _ = self.get(PREFIX_HOST, '/')
        self.assertEqual(status, 302)
        self.assertEqual(headers['location'], '/trackist/')
        status, _, _ = self.get(PREFIX_HOST, '/other/')
        self.assertEqual(status, 404)

    def request(self, host, method, path, body=None, headers=None):
        conn = http.client.HTTPConnection('127.0.0.1', self.port,
                                          timeout=5)
        conn.request(method, path, body=body,
                     headers={'Host': host, **(headers or {})})
        resp = conn.getresponse()
        data = resp.read().decode('utf-8', 'replace')
        hdrs = {k.lower(): v for k, v in resp.getheaders()}
        conn.close()
        return resp.status, hdrs, data

    def test_projects_api_proxies_on_root_vhost(self):
        status, headers, body = self.request(
            ROOT_HOST, 'GET', '/api/projects/p-abc123')
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body)['path'],
                         '/api/projects/p-abc123')
        self.assertEqual(headers['set-cookie'], 'sess=abc; Path=/')

    def test_projects_api_proxies_post_with_cookie(self):
        status, _, body = self.request(
            ROOT_HOST, 'POST',
            '/api/projects/p-abc123/proposals/1/accept',
            body='{}', headers={'Cookie': 'sess=xyz',
                                'Content-Type': 'application/json'})
        out = json.loads(body)
        self.assertEqual(status, 200)
        self.assertEqual((out['method'], out['cookie'], out['body']),
                         ('POST', 'sess=xyz', '{}'))

    def test_templates_and_assets_proxy(self):
        # phase 1c/1d: template list + baked-sample assets are
        # same-origin backend routes, like /api/projects/*
        for path in ('/api/templates',
                     '/api/assets/' + 'a' * 64):
            status, _, body = self.request(ROOT_HOST, 'GET', path)
            self.assertEqual(status, 200, path)
            self.assertEqual(json.loads(body)['path'], path)

    def test_session_and_login_proxy_prefixed_shape(self):
        for path in ('/trackist/api/session', '/trackist/login'):
            status, _, body = self.request(PREFIX_HOST, 'GET', path)
            self.assertEqual(status, 200, path)
            self.assertEqual(json.loads(body)['path'],
                             path[len('/trackist'):])

    def test_post_elsewhere_405(self):
        status, _, _ = self.request(ROOT_HOST, 'POST', '/style.css')
        self.assertEqual(status, 405)

    def test_legacy_host_unchanged(self):
        status, _, body = self.get(LEGACY_HOST, '/preview/trackist/')
        self.assertEqual(status, 200)
        self.assertIn('<base href="/preview/trackist/">', body)

if __name__ == '__main__':
    unittest.main(verbosity=2)
