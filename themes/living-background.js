/* living-background.js — the living background engine
   (dec 13 2026, oz: the hub's primary identity is the living
   background; halftone is its resting texture. both directions:
   the hub theme brings it wherever picked, the hub site keeps it
   under every theme retuned.)

   one parameterized implementation, vendored per project like
   material.css. contract: CONTRACT.md, "the living background".
   parameters derive from the picked theme's computed --theme-*
   vars (texture kind/intensity, living params, colors, motion);
   no per-theme hand table. modes:
     data-mode="theme"  active only while a living theme is
                        picked (lazy-load via the inline loader)
     data-mode="site"   always active, retuned per theme (hub)
   surface config: data-quiet-sel, data-mute-prob, data-mute-alpha,
   data-off="freeze|hide", data-storage-key, data-toggle-sel.
   reduced motion always wins; hidden tab pauses; pointer
   listeners passive; layers pointer-events:none. */
(function () {
  'use strict';
  var script = document.currentScript;
  var cfg = (script && script.dataset) || {};
  var MODE = cfg.mode === 'site' ? 'site' : 'theme';
  var OFF = cfg.off === 'freeze' ? 'freeze' : 'hide';
  var QUIET_SEL = cfg.quietSel || '.card, .panel, .pane, .sheet, main';
  var MUTE_PROB = parseFloat(cfg.muteProb || '0.22');
  var MUTE_ALPHA = parseFloat(cfg.muteAlpha || '0.30');
  var STORAGE_KEY = cfg.storageKey || 'living-bg';
  var TOGGLE_SEL = cfg.toggleSel || '#bgToggle';
  var reduced = window.matchMedia(
    '(prefers-reduced-motion: reduce)').matches;

  var GLYPHS = ['Æ', '&', '{', '}', '?', '0', '1', 'Ø', 'ß', '£'];
  var LIGHT = ['·', ':', '·', '1', '|', '/', ':', '·'];
  var MID = ['0', '1', '?', '{', '}', '-', '+', '=', 'i', 'l', '0', '1'];
  var DENSE = ['#', '%', 'Æ', '&', 'Ø', 'ß', '£', '@', '0', 'X', 'M', '&'];
  var MATRIX_GLYPHS = ['0', '1', 'Æ', 'Ø', 'ß', '{', '}', '?', '&', '£', 'X', '#'];

  function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
  function rand(min, max) { return min + Math.random() * (max - min); }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function hash(x, y, s) {
    var n = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453;
    return n - Math.floor(n);
  }
  function pickFrom(arr, h) {
    return arr[Math.floor(h * arr.length) % arr.length];
  }

  /* ---- layers: reuse the surface's, create what's missing ---- */
  function ensure(tag, id, cls) {
    var el = id ? document.getElementById(id)
      : document.querySelector('.' + cls);
    if (!el) {
      el = document.createElement(tag);
      if (id) el.id = id;
      if (cls) el.className = cls;
      el.setAttribute('aria-hidden', 'true');
      document.body.insertBefore(el, document.body.firstChild);
    }
    return el;
  }
  var canvas = ensure('canvas', 'glyphField', null);
  var pulseEl = ensure('div', null, 'pulse');
  var matrixEl = ensure('div', 'matrixLayer', null);
  var pocketsEl = ensure('div', 'pockets', null);
  var sweepEl = ensure('div', 'scanSweep', null);
  var staticCv = ensure('canvas', 'vhsStatic', null);
  var edgeEl = ensure('div', null, 'edge-noise');
  var trackingEl = ensure('div', null, 'tracking');
  var scanlinesEl = ensure('div', null, 'scanlines');
  var fxEl = ensure('div', 'fx', null);
  var ctx = canvas.getContext && canvas.getContext('2d');
  if (!ctx) return;

  /* ---- theme derivation ---------------------------------------
     glyph color from text, accents positive/highlight/info,
     density + effect emphasis from texture kind/intensity and
     motion. living themes state their params in the definition;
     site-mode retune for static themes derives here. */
  function cssVar(cs, names, fallback) {
    for (var i = 0; i < names.length; i++) {
      var v = cs.getPropertyValue(names[i]).trim();
      if (v) return v;
    }
    return fallback;
  }
  function toRgb(color, fallback) {
    var m = /^#([0-9a-f]{3,8})$/i.exec(color || '');
    if (m) {
      var h = m[1];
      if (h.length === 3 || h.length === 4) {
        h = h.split('').map(function (c) { return c + c; }).join('');
      }
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16),
              parseInt(h.slice(4, 6), 16)];
    }
    m = /rgba?\(([^)]*)\)/.exec(color || '');
    if (m) {
      var p = m[1].split(/[,\s/]+/).filter(Boolean).map(parseFloat);
      if (p.length >= 3) return p.slice(0, 3);
    }
    return fallback;
  }
  var RETUNE = {
    /* kind -> [density base, effects, emphasis] */
    living:   [null, null, 1],
    halftone: [0.16, 'pockets ripples matrix scan vhs', 0.8],
    tracking: [0.15, 'pockets ripples scan vhs', 1.6],
    scanlines:[0.13, 'pockets ripples matrix scan', 1.3],
    grid:     [0.18, 'pockets ripples matrix', 1.2],
    ruled:    [0.07, 'pockets ripples', 0.6],
    paper:    [0.08, 'pockets ripples', 0.6],
    none:     [0.10, 'pockets ripples matrix', 0.7]
  };
  var params = null;
  function derive() {
    var cs = getComputedStyle(document.documentElement);
    var kind = cssVar(cs, ['--theme-texture-kind'], 'none');
    var intensity = parseFloat(
      cssVar(cs, ['--theme-texture-intensity'], '0.2')) || 0;
    var motion = cssVar(cs, ['--theme-motion-kind'], 'none');
    /* animation slots (dec 13 2026): pilot themes retired the
       motion token into animation.ambient; read its name too so
       hub-site weather keeps its emphasis under them. */
    var ambient = cssVar(cs, ['--theme-anim-ambient-name'],
                         'none');
    var row = RETUNE[kind] || RETUNE.none;
    var density, effects, emphasis = row[2];
    if (kind === 'living') {
      density = parseFloat(
        cssVar(cs, ['--theme-living-density'], '0.16')) || 0.16;
      effects = cssVar(cs, ['--theme-living-effects'],
        'pockets ripples matrix scan vhs');
    } else {
      density = clamp(row[0] + (intensity - 0.2) * 0.12, 0.05, 0.24);
      effects = row[1];
    }
    if (motion === 'tracking-drift' || ambient === 'tracking-roll'
        || ambient === 'grid-scroll') emphasis *= 1.3;
    if (motion === 'flicker' || ambient === 'flicker') {
      emphasis *= 1.15;
    }
    if (window.innerWidth < 560) density *= 0.8; /* phone budget */
    var glyph = toRgb(cssVar(cs,
      ['--theme-living-glyph', '--theme-text', '--ink'], '#eceade'),
      [233, 231, 218]);
    var accents = [
      toRgb(cssVar(cs, ['--theme-positive', '--green'], '#00ff66'),
        [0, 255, 102]),
      toRgb(cssVar(cs, ['--theme-highlight', '--magenta', '--pink'],
        '#ff00c8'), [255, 0, 200]),
      toRgb(cssVar(cs, ['--theme-info', '--cyan'], '#00e5d0'),
        [0, 229, 208])
    ];
    var bg = toRgb(cssVar(cs, ['--theme-background', '--bg'], '#050505'),
      [5, 5, 5]);
    var light = (bg[0] * 0.299 + bg[1] * 0.587 + bg[2] * 0.114) > 140;
    return {
      theme: document.documentElement.dataset.theme || null,
      kind: kind, density: density, effects: effects.split(/\s+/),
      emphasis: emphasis, glyph: glyph, accents: accents,
      light: light
    };
  }
  function has(effect) {
    return params && params.effects.indexOf(effect) >= 0;
  }

  /* ---- state --------------------------------------------------- */
  var stored = null;
  try { stored = window.localStorage.getItem(STORAGE_KEY); } catch (e) {}
  /* reduced motion stills the field, it does not switch it off:
     enabled is the user's toggle only; running() gates motion. */
  var enabled = stored !== 'off';
  var active = false;
  var timers = [];
  function later(fn, ms) {
    var t = setTimeout(fn, ms);
    timers.push(t);
    return t;
  }
  function clearTimers() {
    timers.forEach(clearTimeout);
    timers = [];
  }
  function running() {
    return active && enabled && !reduced && !document.hidden &&
      !document.body.classList.contains('bg-off');
  }

  /* ---- glyph field --------------------------------------------- */
  var cells = [], cellW = 11, cellH = 15, quietRects = [];
  function computeQuiet() {
    quietRects = [];
    var els;
    try { els = document.querySelectorAll(QUIET_SEL); }
    catch (e) { els = []; }
    var pad = 12, H = window.innerHeight;
    for (var i = 0; i < els.length; i++) {
      var r = els[i].getBoundingClientRect();
      if (r.width < 4 || r.height < 4) continue;
      if (r.bottom < -60 || r.top > H + 60) continue;
      quietRects.push({ x0: r.left - pad, y0: r.top - pad,
                        x1: r.right + pad, y1: r.bottom + pad });
    }
  }
  function isQuiet(cx, cy) {
    for (var i = 0; i < quietRects.length; i++) {
      var q = quietRects[i];
      if (cx >= q.x0 && cx <= q.x1 && cy >= q.y0 && cy <= q.y1) {
        return true;
      }
    }
    return false;
  }
  function styleFor(cell) {
    var a = cell.baseAlpha * (cell.muted ? MUTE_ALPHA : 1) *
      (params.light ? 0.8 : 1);
    return 'rgba(' + cell.rgb.join(',') + ',' + a.toFixed(2) + ')';
  }
  function draw() {
    if (!params) return;
    var W = window.innerWidth, H = window.innerHeight;
    if (!W || !H) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    /* cap cell count for phone/large-display budget */
    cellW = 11; cellH = 15;
    while ((W / cellW) * (H / cellH) > 9000) { cellW += 2; cellH += 3; }
    var cols = Math.ceil(W / cellW), rows = Math.ceil(H / cellH);
    var fillBase = 0.07 + (params.density / 0.4) * 0.60;
    cells = [];
    ctx.font = '10px ui-monospace, monospace';
    ctx.textBaseline = 'top';
    computeQuiet();
    for (var gy = 0; gy < rows; gy++) {
      for (var gx = 0; gx < cols; gx++) {
        var dx = Math.min(gx, cols - 1 - gx) / cols;
        var dy = Math.min(gy, rows - 1 - gy) / rows;
        var edge = 1 - Math.min(1, Math.min(dx, dy) / 0.16);
        var top = 1 - Math.min(1, gy / (rows * 0.35));
        var prob = fillBase * (0.48 + 0.85 * edge + 0.28 * top);
        var lum = 0.30 * hash(gx, gy, 2) + 0.38 * edge +
          0.18 * top + 0.14 * hash(gx, gy, 3);
        var band = lum < 0.34 ? LIGHT : lum < 0.62 ? MID : DENSE;
        var glyph = pickFrom(band, hash(gx, gy, 4));
        var rgb = hash(gx, gy, 5) < 0.16
          ? pickFrom(params.accents, hash(gx, gy, 6)) : params.glyph;
        var muted = isQuiet(gx * cellW + cellW / 2,
                            gy * cellH + cellH / 2);
        var cell = {
          gx: gx, gy: gy, glyph: glyph, band: band, rgb: rgb,
          baseAlpha: 0.18 + 0.40 * lum, baseProb: prob,
          muted: muted, prob: prob * (muted ? MUTE_PROB : 1),
          style: '', visible: false
        };
        cell.style = styleFor(cell);
        cell.visible = hash(gx, gy, 1) <= cell.prob;
        cells.push(cell);
        if (cell.visible) {
          ctx.fillStyle = cell.style;
          ctx.fillText(glyph, gx * cellW, gy * cellH);
        }
      }
    }
  }
  function paintCell(cell) {
    ctx.font = '10px ui-monospace, monospace';
    ctx.textBaseline = 'top';
    ctx.clearRect(cell.gx * cellW, cell.gy * cellH, cellW, cellH);
    if (cell.visible) {
      ctx.fillStyle = cell.style;
      ctx.fillText(cell.glyph, cell.gx * cellW, cell.gy * cellH);
    }
  }
  function twinkle() {
    if (!running() || !cells.length) return;
    var n = 26 + Math.floor(Math.random() * 22);
    for (var i = 0; i < n; i++) {
      var cell = cells[Math.floor(Math.random() * cells.length)];
      var r = Math.random();
      if (cell.visible) {
        if (r < 0.42) cell.visible = false;
        else if (r < 0.88) {
          var g = pickFrom(cell.band, Math.random());
          if (g === cell.glyph) continue;
          cell.glyph = g;
        } else continue;
      } else {
        if (r > 0.45 || Math.random() > cell.prob) continue;
        cell.visible = true;
        cell.glyph = pickFrom(cell.band, Math.random());
      }
      paintCell(cell);
    }
  }
  setInterval(twinkle, 140);
  var scrollTick = false;
  window.addEventListener('scroll', function () {
    if (scrollTick || !active) return;
    scrollTick = true;
    requestAnimationFrame(function () {
      scrollTick = false;
      if (!cells.length) return;
      computeQuiet();
      for (var i = 0; i < cells.length; i++) {
        var cell = cells[i];
        var m = isQuiet(cell.gx * cellW + cellW / 2,
                        cell.gy * cellH + cellH / 2);
        if (m !== cell.muted) {
          cell.muted = m;
          cell.prob = cell.baseProb * (m ? MUTE_PROB : 1);
          cell.style = styleFor(cell);
          paintCell(cell);
        }
      }
    });
  }, { passive: true });
  var resizeTimer = null;
  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () { if (active) draw(); }, 160);
  });

  /* ---- weather tiers ------------------------------------------- */
  function accentCss() {
    var a = pick(params.accents);
    return 'rgb(' + a.join(',') + ')';
  }
  function spawnPocket(x, y) {
    if (!running() || !has('pockets')) return;
    if (pocketsEl.childElementCount >= 3) return;
    var el = document.createElement('div');
    var col = accentCss();
    var kind = Math.floor(Math.random() * 4);
    el.className = 'pocket';
    el.style.setProperty('--pk', col);
    if (kind === 0) {
      el.className += ' pk-glyphs';
      el.style.color = col;
      var s = '', n = 3 + Math.floor(Math.random() * 4);
      for (var i = 0; i < n; i++) s += pick(GLYPHS) + ' ';
      el.textContent = s;
    } else if (kind === 1) {
      el.className += ' pk-streaks';
      el.style.width = Math.round(rand(80, 190)) + 'px';
    } else if (kind === 2) {
      el.className += ' pk-block';
    } else {
      el.className += ' pk-glyphblock';
      el.textContent = '01 Æ &\n{?} 0 Ø\n1 ß £ {';
    }
    var W = window.innerWidth, H = window.innerHeight;
    if (x == null) {
      if (Math.random() < 0.55) {
        if (Math.random() < 0.5) {
          x = Math.random() < 0.5 ? rand(4, W * 0.10) : rand(W * 0.86, W - 70);
          y = rand(4, H - 30);
        } else {
          y = Math.random() < 0.5 ? rand(4, H * 0.10) : rand(H * 0.88, H - 30);
          x = rand(4, W - 70);
        }
      } else { x = rand(4, W - 70); y = rand(4, H - 30); }
    }
    el.style.left = Math.max(0, Math.min(x, W - 60)) + 'px';
    el.style.top = Math.max(0, Math.min(y, H - 24)) + 'px';
    var dur = Math.round(rand(450, 1200));
    el.style.animationDuration = dur + 'ms';
    pocketsEl.appendChild(el);
    setTimeout(function () { el.remove(); }, dur + 80);
  }
  function paneAt(x, y) {
    var el = document.elementFromPoint
      ? document.elementFromPoint(x, y) : null;
    while (el && el !== document.body &&
           el !== document.documentElement) {
      var bg = '';
      try { bg = getComputedStyle(el).backgroundColor || ''; }
      catch (e) {}
      var alpha = 0;
      if (bg.indexOf('rgba') === 0) {
        var m = bg.match(/rgba\([^,]+,[^,]+,[^,]+,\s*([0-9.]+)\)/);
        alpha = m ? parseFloat(m[1]) : 0;
      } else if (bg.indexOf('rgb(') === 0) alpha = 1;
      if (alpha > 0) {
        var rect = el.getBoundingClientRect();
        return { pane: el, rx: x - rect.left, ry: y - rect.top };
      }
      el = el.parentElement;
    }
    return null;
  }
  function holdPane(pane) {
    if (!pane._lbCtx) {
      pane._lbCtx = { position: pane.style.position,
                      isolation: pane.style.isolation };
      try {
        if (getComputedStyle(pane).position === 'static') {
          pane.style.position = 'relative';
        }
      } catch (e) {}
      pane.style.isolation = 'isolate';
    }
  }
  function releasePane(pane) {
    if (!pane._lbCtx) return;
    if (pane.querySelectorAll('.fx-in-pane').length > 0) return;
    pane.style.position = pane._lbCtx.position;
    pane.style.isolation = pane._lbCtx.isolation;
    delete pane._lbCtx;
  }
  function ripple(x, y) {
    if (!running() || !has('ripples')) return;
    var target = paneAt(x, y);
    var r = document.createElement('div');
    r.style.setProperty('--pk', accentCss());
    r.style.color = accentCss();
    r.textContent = pick(GLYPHS);
    if (target) {
      var live = target.pane.querySelectorAll('.fx-in-pane');
      if (live.length > 6) live[0].remove();
      r.className = 'ripple fx-in-pane';
      r.style.left = target.rx + 'px';
      r.style.top = target.ry + 'px';
      holdPane(target.pane);
      target.pane.appendChild(r);
      setTimeout(function () {
        r.remove(); releasePane(target.pane);
      }, 1560);
    } else {
      if (fxEl.childElementCount > 6) fxEl.removeChild(fxEl.firstChild);
      r.className = 'ripple';
      r.style.left = x + 'px';
      r.style.top = y + 'px';
      fxEl.appendChild(r);
      setTimeout(function () { r.remove(); }, 860);
    }
  }
  function tear(x, y) {
    if (!running() || !has('ripples')) return;
    var target = paneAt(x, y);
    var t = document.createElement('div');
    t.style.setProperty('--pk', accentCss());
    if (target) {
      var live = target.pane.querySelectorAll('.fx-in-pane');
      if (live.length > 6) live[0].remove();
      t.className = 'tear fx-in-pane';
      t.style.left = target.rx + 'px';
      t.style.top = (target.ry - 5) + 'px';
      holdPane(target.pane);
      target.pane.appendChild(t);
      setTimeout(function () {
        t.remove(); releasePane(target.pane);
      }, 960);
    } else {
      if (fxEl.childElementCount > 6) fxEl.removeChild(fxEl.firstChild);
      t.className = 'tear';
      t.style.left = x + 'px';
      t.style.top = (y - 5) + 'px';
      fxEl.appendChild(t);
      setTimeout(function () { t.remove(); }, 440);
    }
  }
  var lastMove = 0;
  window.addEventListener('pointermove', function (e) {
    var now = Date.now();
    if (now - lastMove < 850) return;
    lastMove = now;
    if (Math.random() < 0.45) ripple(e.clientX, e.clientY);
    if (Math.random() < 0.28) {
      spawnPocket(e.clientX + rand(-36, 36),
                  e.clientY + rand(-28, 28));
    }
  }, { passive: true });
  window.addEventListener('pointerdown', function (e) {
    ripple(e.clientX, e.clientY);
    tear(e.clientX, e.clientY);
  }, { passive: true });

  function spawnMatrixColumn() {
    if (!running() || !has('matrix')) return;
    if (matrixEl.childElementCount > 0) return;
    var col = document.createElement('div');
    col.className = 'matrix-col';
    col.style.color = accentCss();
    var len = 13 + Math.floor(Math.random() * 9);
    for (var i = 0; i < len; i++) {
      var sp = document.createElement('span');
      var t = len === 1 ? 1 : i / (len - 1);
      sp.style.opacity = (0.14 + 0.86 * t * t).toFixed(2);
      if (i === len - 1) sp.style.fontWeight = '600';
      sp.textContent = pick(MATRIX_GLYPHS);
      col.appendChild(sp);
    }
    col.style.left = Math.round(
      rand(6, Math.max(7, window.innerWidth - 30))) + 'px';
    var dur = Math.round(rand(6500, 9500));
    col.style.animationDuration = dur + 'ms';
    matrixEl.appendChild(col);
    var swaps = setInterval(function () {
      if (!col.parentNode) { clearInterval(swaps); return; }
      var spans = col.children;
      if (spans.length) {
        spans[Math.floor(Math.random() * spans.length)]
          .textContent = pick(MATRIX_GLYPHS);
      }
    }, 240);
    setTimeout(function () {
      clearInterval(swaps); col.remove();
    }, dur + 120);
  }
  var sweepAnim = null;
  function runScanSweep() {
    if (!running() || !has('scan') || !sweepEl.animate) return;
    if (sweepAnim) sweepAnim.cancel();
    sweepAnim = sweepEl.animate([
      { transform: 'translateY(-12vh)', opacity: 0 },
      { transform: 'translateY(6vh)', opacity: .85, offset: .12 },
      { transform: 'translateY(96vh)', opacity: .85, offset: .88 },
      { transform: 'translateY(112vh)', opacity: 0 }
    ], { duration: 4200, easing: 'linear', fill: 'both' });
    sweepAnim.onfinish = function () {
      sweepAnim = null;
      sweepEl.style.opacity = '0';
    };
  }
  function drawStatic() {
    if (!staticCv.getContext) return;
    var W = window.innerWidth, H = window.innerHeight;
    if (!W || !H) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    staticCv.width = Math.round(W * dpr);
    staticCv.height = Math.round(H * dpr);
    var c = staticCv.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, W, H);
    var shades = ['255,255,255', '0,0,0',
      params.glyph.join(','),
      params.accents[0].join(','), params.accents[1].join(','),
      params.accents[2].join(',')];
    for (var i = 0; i < 850; i++) {
      c.fillStyle = 'rgba(' + pick(shades) + ',' +
        rand(0.08, 0.5).toFixed(2) + ')';
      c.fillRect(rand(0, W), rand(0, H), rand(1, 26), rand(1, 3));
    }
    for (var j = 0; j < 5; j++) {
      c.fillStyle = 'rgba(255,255,255,' + rand(0.05, 0.16).toFixed(2) + ')';
      c.fillRect(0, rand(0, H), W, rand(2, 14));
    }
  }
  function triggerVhsFlash() {
    if (!running() || !has('vhs')) return;
    drawStatic();
    staticCv.style.opacity = '.20';
    document.body.classList.remove('vhs-flash');
    void document.body.offsetWidth;
    document.body.classList.add('vhs-flash');
    var f2 = setTimeout(drawStatic, 110);
    var f3 = setTimeout(drawStatic, 220);
    setTimeout(function () {
      clearTimeout(f2); clearTimeout(f3);
      document.body.classList.remove('vhs-flash');
      staticCv.style.opacity = '0';
    }, 360);
  }

  function scheduleAll() {
    clearTimers();
    if (!active || !enabled || reduced) return;
    var e = params.emphasis;
    (function pockets() {
      later(function () {
        spawnPocket();
        if (Math.random() < 0.25) {
          setTimeout(spawnPocket, 260);
        }
        pockets();
      }, rand(2400, 6600) / e);
    })();
    if (has('matrix')) {
      (function matrix() {
        later(function () { spawnMatrixColumn(); matrix(); },
          rand(9000, 20000) / e);
      })();
    }
    if (has('scan')) {
      (function scan() {
        later(function () { runScanSweep(); scan(); },
          rand(7000, 14000) / e);
      })();
    }
    if (has('vhs')) {
      (function vhs() {
        later(function () { triggerVhsFlash(); vhs(); },
          rand(55000, 105000) / e);
      })();
    }
  }

  /* ---- apply / toggle ------------------------------------------ */
  var toggle = document.querySelector(TOGGLE_SEL);
  function apply() {
    params = derive();
    active = MODE === 'site' || params.kind === 'living';
    var root = document.documentElement;
    document.body.classList.toggle('lb-inactive', !active);
    document.body.classList.toggle('lb-hide', OFF === 'hide');
    document.body.classList.toggle('bg-off', !enabled);
    /* living-on stands the material texture layer down
       (material.css: html.living-on body::before) so the living
       resting texture never double-paints the glyph field. only
       living-kind themes have that resting texture: in site mode
       active is true under every theme, and gating on active
       alone also killed non-living themes' texture + ambient
       animation (oz dec 15 2026: synthwave grid-scroll still on
       hub home, moving everywhere the engine is theme-mode).
       non-living themes keep their animated texture under the
       retuned field. */
    root.classList.toggle('living-on',
      active && enabled && params.kind === 'living');
    root.dataset.livingEffects = active
      ? params.effects.join(' ') : 'none';
    root.style.setProperty('--lb-acc',
      'rgb(' + params.accents[0].join(',') + ')');
    root.style.setProperty('--lb-acc2',
      'rgb(' + params.accents[1].join(',') + ')');
    root.style.setProperty('--lb-acc3',
      'rgb(' + params.accents[2].join(',') + ')');
    root.style.setProperty('--lb-track-duration',
      Math.round(29 / params.emphasis) + 's');
    trackingEl.style.display = has('vhs') ? '' : 'none';
    scanlinesEl.style.display =
      (has('scan') || has('vhs')) ? '' : 'none';
    if (toggle) {
      toggle.setAttribute('aria-pressed', enabled ? 'true' : 'false');
      toggle.textContent = enabled
        ? 'living background · on' : 'living background · off';
      toggle.style.display = active ? '' : 'none';
    }
    if (!enabled) {
      pocketsEl.innerHTML = '';
      fxEl.innerHTML = '';
      matrixEl.innerHTML = '';
      document.body.classList.remove('vhs-flash');
      staticCv.style.opacity = '0';
      if (sweepAnim) { sweepAnim.cancel(); sweepAnim = null; }
      sweepEl.style.opacity = '0';
    }
    if (active) draw();
    scheduleAll();
  }
  if (toggle) {
    toggle.addEventListener('click', function () {
      enabled = !enabled;
      try {
        window.localStorage.setItem(STORAGE_KEY,
          enabled ? 'on' : 'off');
      } catch (e) {}
      apply();
      if (enabled) later(spawnPocket, 300);
    });
  }
  new MutationObserver(function () { apply(); }).observe(
    document.documentElement,
    { attributes: true, attributeFilter: ['data-theme', 'data-palette'] });
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && active) scheduleAll();
  });

  window.CasuLiving = {
    state: function () {
      return {
        mode: MODE, active: active, enabled: enabled,
        off: OFF, reduced: reduced,
        theme: params ? params.theme : null,
        kind: params ? params.kind : null,
        density: params ? params.density : null,
        glyphColor: params ? 'rgb(' + params.glyph.join(',') + ')' : null,
        effects: params ? params.effects.slice() : [],
        emphasis: params ? params.emphasis : null
      };
    },
    refresh: apply
  };
  window.__glyph = { redraw: draw };

  apply();
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(function () { if (active) draw(); });
  }
  if (active && enabled && !reduced) later(spawnPocket, 1200);
})();
