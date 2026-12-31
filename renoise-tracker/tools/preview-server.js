#!/usr/bin/env bun
// trackist preview environment server — javascript port of
// tools/preview-server.py (oz call 2026-12-31 python -> js; python
// kept beside as rollback). preview is an environment of trackist,
// not a separate project. serves staged dist/ under /trackist on
// preview.casuconsulto.click (legacy /preview/trackist on
// cloud.casuconsulto.click), root-shaped on
// trackist.preview.casuconsulto.click (--host-prefix HOST=), per-song
// og injection from api/song-data.json, /api/projects/* + session/
// login/templates/assets proxy to trackist-projects backend.
// runs under bun (ec2) and node (cloudzy).
'use strict';
const fs = require('fs');
const http = require('http');
const path = require('path');

const ORIGIN = 'https://trackist.casuconsulto.click';
const ROOT_ID = /^\/([0-9A-Za-z]{8}|[a-z0-9]+(?:-[a-z0-9]+)+)\/?$/;

function lower(s) { return String(s || '').trim().toLowerCase(); }
// python round(): ties to even.
function pyRound(x) {
  const f = Math.floor(x);
  if (x - f > 0.5) return f + 1;
  if (x - f < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}
function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
}

function songTitle(song, mode) {
  const name = lower(song.title) || 'untitled';
  const artist = lower(song.artist);
  const where = mode === 'player' ? 'trackist player' : 'trackist editor';
  return artist ? `${name} — ${artist} · ${where}` : `${name} · ${where}`;
}

function songDescription(song, mode) {
  const bits = [];
  if (song.format) bits.push(`${lower(song.format)} module`);
  if (song.channels) bits.push(`${song.channels} channels`);
  if (song.patterns) bits.push(`${song.patterns} patterns`);
  if (song.instruments) bits.push(`${song.instruments} instruments`);
  if (song.size) bits.push(`${Math.max(1, pyRound(song.size / 1024))} kb`);
  if (song.game) bits.push(`from ${lower(song.game)}`);
  const verb = mode === 'player'
    ? 'listen in trackist player, multitrack exposed'
    : 'open in the trackist editor';
  let desc = bits.join(' · ');
  desc = desc ? `${desc} — ${verb}.` : `${verb}.`;
  if (song.message) desc += ` “${lower(song.message)}”`;
  return desc.length > 300 ? desc.slice(0, 297).replace(/\s+$/, '') + '…' : desc;
}

function injectMeta(page, data, song, semanticId, mode) {
  const short = data.shortById[semanticId];
  const title = songTitle(song, mode);
  const desc = songDescription(song, mode);
  const url = mode === 'player' ? `${ORIGIN}/player/${short}` : `${ORIGIN}/${short}`;
  const image = mode === 'player'
    ? `${ORIGIN}/assets/og-image-player.png` : `${ORIGIN}/assets/og-image.png`;
  const subs = [
    [/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`],
    [/(<meta name="description" content=")[^"]*(")/, `$1${esc(desc)}$2`],
    [/(<meta property="og:url" content=")[^"]*(")/, `$1${esc(url)}$2`],
    [/(<meta property="og:title" content=")[^"]*(")/, `$1${esc(title)}$2`],
    [/(<meta property="og:description" content=")[^"]*(")/, `$1${esc(desc)}$2`],
    [/(<meta property="og:image" content=")[^"]*(")/, `$1${esc(image)}$2`],
    [/(<meta name="twitter:title" content=")[^"]*(")/, `$1${esc(title)}$2`],
    [/(<meta name="twitter:description" content=")[^"]*(")/, `$1${esc(desc)}$2`],
    [/(<meta name="twitter:image" content=")[^"]*(")/, `$1${esc(image)}$2`],
  ];
  for (const [pat, rep] of subs) {
    // function replacement: esc() output may contain $ sequences
    page = page.replace(pat, () => rep.replace(/\$([12])/g, (m, n) => {
      const groups = page.match(pat);
      return groups ? (groups[Number(n)] || '') : m;
    }));
  }
  return page;
}

function isProjectsPath(rel) {
  return rel === '/api/projects' || rel.startsWith('/api/projects/')
    || rel === '/api/templates' || rel.startsWith('/api/assets/')
    || rel === '/api/session' || rel === '/login';
}

const MIME_TYPES = {
  '.html': 'text/html', '.htm': 'text/html', '.css': 'text/css',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.svg': 'image/svg+xml', '.webp': 'image/webp',
  '.ico': 'image/vnd.microsoft.icon', '.json': 'application/json',
  '.txt': 'text/plain', '.md': 'text/markdown', '.xml': 'text/xml',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.otf': 'font/otf', '.mp3': 'audio/mpeg', '.wav': 'audio/x-wav',
  '.ogg': 'audio/ogg', '.mp4': 'video/mp4', '.webm': 'video/webm',
  '.pdf': 'application/pdf', '.zip': 'application/zip',
  '.wasm': 'application/wasm', '.map': 'application/json',
};

function parseArgs(argv) {
  const opts = { root: null, port: 8010, prefixes: [], hostPrefixes: {},
    projectsUpstream: process.env.TRACKIST_PROJECTS_UPSTREAM || '127.0.0.1:8141' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--root') opts.root = argv[++i];
    else if (a === '--port') opts.port = parseInt(argv[++i], 10);
    else if (a === '--prefix') opts.prefixes.push(argv[++i].replace(/\/$/, ''));
    else if (a === '--projects-upstream') opts.projectsUpstream = argv[++i];
    else if (a === '--host-prefix') {
      const item = argv[++i];
      const eq = item.indexOf('=');
      if (eq <= 0) { console.error(`--host-prefix wants HOST=PREFIX, got ${item}`); process.exit(2); }
      opts.hostPrefixes[item.slice(0, eq).toLowerCase()] = item.slice(eq + 1).replace(/\/$/, '');
    } else { console.error(`unknown arg ${a}`); process.exit(2); }
  }
  if (!opts.root) { console.error('--root required'); process.exit(2); }
  if (!opts.prefixes.length) opts.prefixes = ['/trackist'];
  opts.root = path.resolve(opts.root);
  return opts;
}

function makeServer(opts) {
  const data = JSON.parse(fs.readFileSync(path.join(opts.root, 'api', 'song-data.json'), 'utf-8'));
  const server = http.createServer((req, res) => {
    const sendBytes = (code, body, ctype, cache) => {
      if (!Buffer.isBuffer(body)) body = Buffer.from(body);
      res.writeHead(code, {
        'Content-Type': ctype,
        'Content-Length': String(body.length),
        'Cache-Control': cache || 'no-cache, must-revalidate',
        'X-Robots-Tag': 'noindex, nofollow',
      });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    const redirect = (location) => {
      res.writeHead(302, {
        Location: location, 'Content-Length': '0',
        'X-Robots-Tag': 'noindex, nofollow',
      });
      res.end();
    };
    const page = (mode, rawId, prefix) => {
      const name = mode === 'player' ? 'player.html' : 'index.html';
      let htmlPage = fs.readFileSync(path.join(opts.root, name), 'utf-8');
      if (prefix === undefined || prefix === null) prefix = opts.prefixes[0];
      htmlPage = htmlPage.split('<base href="/">').join(`<base href="${prefix}/">`);
      if (rawId) {
        const semantic = (data.aliases || {})[rawId];
        const song = semantic ? (data.songs || {})[semantic] : null;
        if (song) htmlPage = injectMeta(htmlPage, data, song, semantic, mode);
      }
      sendBytes(200, htmlPage, 'text/html; charset=utf-8');
    };
    const proxyProjects = (rel, query) => {
      const chunks = [];
      let length = 0;
      req.on('data', (c) => { chunks.push(c); length += c.length; });
      req.on('end', () => {
        if (length > 2 * 1024 * 1024) {
          return sendBytes(413, '{"ok": false, "error": "body too large"}', 'application/json');
        }
        const body = length ? Buffer.concat(chunks) : null;
        const [host, portStr] = opts.projectsUpstream.split(':');
        const target = rel + (query ? '?' + query : '');
        const headers = {};
        for (const name of ['content-type', 'cookie', 'authorization', 'accept', 'origin']) {
          if (req.headers[name]) headers[name] = req.headers[name];
        }
        headers['x-forwarded-for'] = req.socket.remoteAddress || '';
        headers['x-forwarded-host'] = req.headers.host || '';
        headers['x-forwarded-proto'] = 'https';
        if (body) headers['content-length'] = String(body.length);
        const upstream = http.request({
          host, port: parseInt(portStr || '80', 10), path: target,
          method: req.method, headers, timeout: 15000,
        }, (resp) => {
          const parts = [];
          resp.on('data', (c) => parts.push(c));
          resp.on('end', () => {
            const payload = Buffer.concat(parts);
            const out = {};
            for (const name of ['content-type', 'set-cookie', 'location', 'cache-control']) {
              if (resp.headers[name] !== undefined) out[name] = resp.headers[name];
            }
            out['content-length'] = String(payload.length);
            out['x-robots-tag'] = 'noindex, nofollow';
            res.writeHead(resp.statusCode, out);
            res.end(req.method === 'HEAD' ? undefined : payload);
          });
        });
        upstream.on('timeout', () => upstream.destroy(new Error('timed out')));
        upstream.on('error', (e) => {
          sendBytes(502, JSON.stringify({ ok: false, error: `projects backend unreachable: ${e.message}` }), 'application/json');
        });
        if (body) upstream.write(body);
        upstream.end();
      });
    };

    const qIdx = req.url.indexOf('?');
    const rawPath = qIdx >= 0 ? req.url.slice(0, qIdx) : req.url;
    let urlPath;
    try { urlPath = decodeURIComponent(rawPath); }
    catch (e) { urlPath = rawPath; }
    const query = qIdx >= 0 ? req.url.slice(qIdx + 1) : '';
    const host = (req.headers.host || '').split(':')[0].toLowerCase();
    let prefix;
    if (Object.prototype.hasOwnProperty.call(opts.hostPrefixes, host)) {
      prefix = opts.hostPrefixes[host];
      if (!prefix) {
        for (const p of opts.prefixes) {
          if (urlPath === p || urlPath.startsWith(p + '/')) {
            return redirect(urlPath.slice(p.length) || '/');
          }
        }
      }
    } else {
      prefix = opts.prefixes.find((p) => urlPath === p || urlPath.startsWith(p + '/')) || null;
      if (urlPath === '/' || (prefix && urlPath === prefix)) {
        return redirect((prefix || opts.prefixes[0]) + '/');
      }
      if (!prefix) return sendBytes(404, 'not found', 'text/plain');
    }
    if (prefix && urlPath === prefix) return redirect(prefix + '/');
    const rel = urlPath.slice(prefix.length) || '/';
    if (isProjectsPath(rel)) return proxyProjects(rel, query);
    if (req.method === 'POST') return sendBytes(405, 'method not allowed', 'text/plain');
    let m = rel.match(/^\/(player|tracker)\/([^/]+)\/?$/);
    if (m) return page(m[1] === 'player' ? 'player' : 'editor', m[2], prefix);
    if (rel === '/' || rel === '/index.html') return page('editor', null, prefix);
    if (rel === '/player' || rel === '/player.html') return page('player', null, prefix);
    m = rel.match(ROOT_ID);
    if (m && !rel.includes('.')) return page('editor', m[1], prefix);
    const full = path.normalize(path.join(opts.root, rel.replace(/^\//, '')));
    if (!full.startsWith(path.resolve(opts.root))
        || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
      return sendBytes(404, 'not found', 'text/plain');
    }
    let ctype = MIME_TYPES[path.extname(full).toLowerCase()] || 'application/octet-stream';
    if (full.endsWith('.js')) ctype = 'text/javascript';
    if (full.endsWith('.webmanifest')) ctype = 'application/manifest+json';
    const cache = req.url.includes('?v=') ? 'public, max-age=3600' : 'no-cache, must-revalidate';
    sendBytes(200, fs.readFileSync(full), ctype, cache);
  });
  return server;
}


// on-demand tenancy (oz 2026-12-31): preview/dev instances are
// socket-activated tenants of shared services, idle-evicted; prod
// stays resident. LISTEN_FDS -> inherit fd 3; IDLE_EXIT_SECONDS>0
// -> exit after that long with no request in flight.
function listenOnDemand(server, port, label, onIdleExit) {
  let lastActivity = Date.now();
  let active = 0;
  server.on('request', (req, res) => {
    active += 1;
    lastActivity = Date.now();
    res.on('finish', () => { active -= 1; lastActivity = Date.now(); });
  });
  const idleSeconds = parseInt(process.env.IDLE_EXIT_SECONDS || '0', 10);
  if (idleSeconds > 0) {
    const timer = setInterval(() => {
      if (active === 0 && Date.now() - lastActivity >= idleSeconds * 1000) {
        if (onIdleExit) onIdleExit();
        process.exit(0);
      }
    }, Math.min(5000, idleSeconds * 1000));
    timer.unref();
  }
  if (parseInt(process.env.LISTEN_FDS || '0', 10) >= 1) {
    server.listen({ fd: 3 }, () => console.log(label + ' socket-activated'));
  } else {
    server.listen(port, '127.0.0.1', () => console.log(label + ' on 127.0.0.1:' + port));
  }
}

if (require.main === module) {
  const opts = parseArgs(process.argv.slice(2));
  const server = makeServer(opts);
  listenOnDemand(server, opts.port,
    `preview ${JSON.stringify(opts.prefixes)} hosts=${JSON.stringify(opts.hostPrefixes)} root=${opts.root}`);
}

module.exports = { makeServer, parseArgs, songTitle, songDescription, injectMeta, isProjectsPath };
