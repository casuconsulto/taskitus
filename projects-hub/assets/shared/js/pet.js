/* casu pet — tacitus, live. one shared module, vendored byte-identical
   into properties that host him (hub hero, dashboard header).
   source of truth: ozmos343/themes pet.js; feature table in PET.md.
   oz dec 16 2026: full printable ascii texture, rainbow; then
   "put him in the dashboard too... responsive to the themes, but
   not just different color schemes — different features."
   so each of the 24 themes changes his glyph set, motion,
   accessory, or behaviour — colour is the least of it. hub theme
   is the identity: all 95 printable ascii, rainbow, no accessory.
   reads <html data-theme> live (MutationObserver), so selector
   draft previews morph him before apply. gaze follows cursor/
   touch, poke flinches, five quick pokes scatter + stray glyph
   remembered per browser. reduced-motion: one still frame per
   theme/poke, texture + accessory kept, motion killed. rAF
   uncapped, dt-scaled time (dec 17 2026: the old 30fps cap made
   him move at half the mini pet's smoothness — oz called it);
   cells precomputed, integer hash, quantized cached colours,
   space glyphs skipped (a sprite cache was tried dec 17 and
   thrashed: hue rotation makes glyph x colour combos
   unbounded — measured 139ms/frame vs ~35 fillText).
   hidden-tab pause. no dependencies, system mono stack. */
(function (global) {
  'use strict';
  /* full printable ascii (0x20-0x7e) ordered by measured ink
     coverage in bold mono: space = void, B = core. */
  var FULL = " `.'_-,~:^\";!/\\*|><r+)(?=c[]lvL7%zx}{Ttfis1JYjCuno2IywF4a53eVkXhS$PZAmG#9E6UpqbdK80OH&DNRWgQ@MB";
  /* feature table: glyphs (density-ordered ramp), color mode,
     motion, accessory, bg. every theme differs from hub in at
     least one of glyphs/motion/accessory — pinned in tests. */
  var FEATURES = {
    hub:          { toy: 'stray-glyph', glyphs: FULL, color: 'rainbow', motion: 'drift',    accessory: 'none',     bg: '#000000' },
    phosphor:     { toy: 'decay-orb', glyphs: ' .:-=+*#%@', color: 'hue', hue: 120, motion: 'decay', accessory: 'scanlines', bg: '#021202', glow: 6 },
    terminal:     { toy: 'cursor-block', glyphs: ' .:-=+*#', color: 'hue', hue: 130, motion: 'typein', accessory: 'cursor', bg: '#000d00', sparse: 0.18 },
    bbs:          { toy: 'ansi-box', glyphs: ' .:+#[]{}<>', color: 'duo', hue: 45, hue2: 190, motion: 'typein-slow', accessory: 'frame-double', bg: '#0a0a18' },
    classic:      { toy: 'window', glyphs: ' .,;:ilI1tfLCG08@', color: 'duo', hue: 210, hue2: 40, motion: 'still', accessory: 'frame-bevel', bg: '#c0c0c0' },
    gameboy:      { toy: 'cartridge', glyphs: ' .:*#@', color: 'shades', shades: ['#9bbc0f', '#8bac0f', '#306230', '#0f380f'], motion: 'pixel', accessory: 'none', bg: '#9bbc0f', colsFactor: 0.64, sparse: -0.18 },
    c64:          { toy: 'stripes-ball', glyphs: ' .:+*#%@', color: 'duo', hue: 230, hue2: 200, motion: 'raster', accessory: 'raster-bars', bg: '#352879' },
    vhs:          { toy: 'tape-reel', glyphs: FULL, color: 'bands', motion: 'tear', accessory: 'tracking', bg: '#0b0b14', chroma: 1 },
    paper:        { toy: 'paper-plane', glyphs: ' .,;:irsXA253hMHGS#9B&@', color: 'ink', motion: 'still', accessory: 'ruled', bg: '#f4ecd8', bleed: 1 },
    midnight:     { toy: 'moon', glyphs: ' .:-=+*#', color: 'hue', hue: 250, motion: 'drift-slow', accessory: 'glass', bg: '#0a0e1e', sparse: 0.12, dim: 0.75 },
    synthwave:    { toy: 'sun', glyphs: ' .:-=+*#%@', color: 'duo', hue: 320, hue2: 190, motion: 'drift', accessory: 'horizon', bg: '#12041f', glow: 8 },
    studio:       { toy: 'fader', glyphs: ' .|/\\=+*#', color: 'hue', hue: 35, motion: 'bounce', accessory: 'vu', bg: '#16130e' },
    helm:         { toy: 'radar-blip', glyphs: ' .:-=+*#', color: 'hue', hue: 175, motion: 'radar', accessory: 'reticle', bg: '#04141a' },
    playa:        { toy: 'beach-ball', glyphs: ' ~.:-=+*', color: 'duo', hue: 45, hue2: 180, motion: 'wave', accessory: 'frame-dotted', bg: '#fdf3d8' },
    renoise:      { toy: 'step-block', glyphs: ' .0123456789ABCDEF', color: 'hue', hue: 35, motion: 'step16', accessory: 'step-dots', bg: '#141210' },
    fasttracker2: { toy: 'pattern-block', glyphs: ' .:+#%@', color: 'duo', hue: 200, hue2: 45, motion: 'step8', accessory: 'frame-double', bg: '#101820', colsFactor: 0.8 },
    impulse:      { toy: 'slab-block', glyphs: ' .:-=+*#%@', color: 'hue', hue: 270, motion: 'thunk', accessory: 'frame-slab', bg: '#181222' },
    protracker:   { toy: 'floppy', glyphs: ' .:+*#@', color: 'duo', hue: 215, hue2: 0, motion: 'dither', accessory: 'none', bg: '#0055aa' },
    milky:        { toy: 'bubble', glyphs: ' .:-=+*#', color: 'pastel', motion: 'pulse', accessory: 'frame-pill', bg: '#1c1626' },
    lsdj:         { toy: 'note-block', glyphs: ' .+-x#', color: 'shades', shades: ['#cfe8a8', '#9bbc0f', '#306230', '#0f380f'], motion: 'gridstep', accessory: 'grid', bg: '#9bbc0f', colsFactor: 0.8, sparse: -0.12 },
    famitracker:  { toy: 'pixel-heart', glyphs: ' .:*#@', color: 'duo', hue: 0, hue2: 210, motion: 'pixelstep', accessory: 'scanlines', bg: '#101010', colsFactor: 0.8 },
    deflemask:    { toy: 'chip', glyphs: ' .[]+-=#', color: 'hue', hue: 160, motion: 'gridlock', accessory: 'accent-edge', bg: '#0e1611' },
    sunvox:       { toy: 'dot-planet', glyphs: ' .oO0@', color: 'duo', hue: 330, hue2: 45, motion: 'orbit', accessory: 'dot-orbit', bg: '#160a14', glow: 6 },
    nanoloop:     { toy: 'tiny-dot', glyphs: ' .:', color: 'duo', hue: 220, hue2: 20, motion: 'pulse-slow', accessory: 'none', bg: '#f2f2ee', sparse: 0.1 }
  };

  /* battery behaviour (oz dec 18 2026): pet reads oz's effective
     battery state — latest value per dimension merged across
     partials (full 12345678 then ✨5 ▶️4 = 12345654). spec +
     mapping table + attribution: PET-BATTERY.md. pure function
     below; render modulation in draw(); opt-in per host via
     data-pet-battery, no attribute = no fetch, old behaviour. */
  var BATTERY_DIMS = ['craving','anxiety','depression','discontent',
    'satisfaction','comfort','inspiration','contentment'];
  var BATTERY_API_NAMES = { Cravings: 'craving', Craving: 'craving',
    Anxiety: 'anxiety', Depression: 'depression',
    Discontent: 'discontent', Skip: 'discontent',
    Satisfaction: 'satisfaction', Comfort: 'comfort',
    Inspiration: 'inspiration', Contentment: 'contentment' };
  function clamp01(x) { return Math.max(0, Math.min(1, x)); }
  function clamp(x, lo, hi) { return Math.max(lo, Math.min(hi, x)); }
  /* merge partial score objects (chronological) into the
     effective state: later non-null values overwrite only
     their own dimension. oz's 12345678 + ✨5▶️4 = 12345654. */
  function effectiveState(entries) {
    var out = {};
    BATTERY_DIMS.forEach(function (k) { out[k] = null; });
    (entries || []).forEach(function (e) {
      var scores = (e && e.scores) || e || {};
      BATTERY_DIMS.forEach(function (k) {
        var v = scores[k];
        if (v == null) { /* api-name fallback */
          for (var name in BATTERY_API_NAMES)
            if (BATTERY_API_NAMES[name] === k && scores[name] != null)
              v = scores[name];
        }
        if (v != null && isFinite(v)) out[k] = clamp(v, 0, 10);
      });
    });
    return out;
  }
  /* latest.json shape or flat vector -> {vector, agesHours} */
  function normalizeBattery(state, now) {
    now = now || Date.now();
    var vector = {}, ages = {};
    BATTERY_DIMS.forEach(function (k) { vector[k] = null; });
    if (!state) return { vector: vector, agesHours: ages };
    var latest = state.latest || state;
    Object.keys(latest).forEach(function (name) {
      var k = BATTERY_API_NAMES[name] || name;
      if (BATTERY_DIMS.indexOf(k) < 0) return;
      var entry = latest[name];
      if (entry && typeof entry === 'object') {
        if (entry.value != null && isFinite(entry.value))
          vector[k] = clamp(entry.value, 0, 10);
        var ts = entry.timestamp ? Date.parse(entry.timestamp) : NaN;
        if (isFinite(ts)) ages[k] = Math.max(0, (now - ts) / 3600000);
      } else if (entry != null && isFinite(entry)) {
        vector[k] = clamp(entry, 0, 10);
      }
    });
    if (state.ages) BATTERY_DIMS.forEach(function (k) {
      if (state.ages[k] != null && isFinite(state.ages[k]))
        ages[k] = Math.max(0, state.ages[k]);
    });
    return { vector: vector, agesHours: ages };
  }
  var NEUTRAL_BATTERY = { energy: 0.45, agitation: 0, glitch: 0,
    jitter: 0, droop: 0, pace: 0, calm: 0.3, softness: 0,
    sparkle: 0, hop: 0, brightness: 1, saturation: 1, speed: 1,
    blink: 1, confidence: 0, freshness: 0, mood: 'unknown' };
  /* deterministic: vector (null|0..10 per dim) + ages in hours
     -> behaviour params. weights are tacitus's (PET-BATTERY.md),
     tunable; concept + merge rule are oz's. */
  function batteryBehavior(vector, agesHours) {
    vector = vector || {}; agesHours = agesHours || {};
    var n = {}, known = 0;
    BATTERY_DIMS.forEach(function (k) {
      var v = vector[k];
      n[k] = (v == null || !isFinite(v)) ? null : clamp(v, 0, 10) / 10;
      if (n[k] != null) known++;
    });
    if (!known) return Object.assign({}, NEUTRAL_BATTERY);
    var confidence = known / BATTERY_DIMS.length;
    function val(k) { return n[k] == null ? 0 : n[k]; }
    var freshSum = 0;
    BATTERY_DIMS.forEach(function (k) {
      if (n[k] == null) return;
      var age = agesHours[k] != null && isFinite(agesHours[k])
        ? Math.max(0, agesHours[k]) : 24;
      freshSum += Math.max(0.15, Math.exp(-age / 40));
    });
    var freshness = freshSum / known;
    var stale = 1 - freshness;
    var pairs = [['craving','satisfaction'], ['anxiety','comfort'],
      ['depression','inspiration'], ['discontent','contentment']];
    var netSum = 0, netCount = 0, chargeSum = 0, numbPairs = 0;
    pairs.forEach(function (pr) {
      if (n[pr[0]] == null || n[pr[1]] == null) return;
      netSum += n[pr[1]] - n[pr[0]]; netCount++;
      chargeSum += (n[pr[0]] + n[pr[1]]) / 2;
      if (n[pr[0]] < 0.3 && n[pr[1]] < 0.3) numbPairs++;
    });
    var pairNet = netCount ? netSum / netCount : 0;
    var charge = netCount ? chargeSum / netCount : 0;
    var numb = netCount ? numbPairs / netCount : 0;
    var posAvg = (val('satisfaction') + val('comfort') +
      val('inspiration') + val('contentment')) / 4;
    var softness = val('comfort');
    var glitch = clamp01(Math.pow(val('craving'), 1.3) * 1.05);
    var energy = clamp01(0.30 + 0.55 * posAvg + 0.25 * pairNet -
      0.45 * val('depression') - 0.25 * numb);
    if (val('depression') >= 0.7) energy = Math.min(energy, 0.35);
    var agitation = clamp01(0.55 * val('craving') +
      0.35 * val('anxiety') + 0.30 * val('discontent') +
      0.20 * charge - 0.25 * softness);
    var jitter = clamp01((0.9 * val('anxiety') +
      0.2 * val('craving')) * (1 - 0.55 * softness));
    var droop = clamp01(0.85 * val('depression') + 0.25 * stale -
      0.15 * val('contentment'));
    var pace = clamp01(0.9 * val('discontent') *
      (1 - 0.6 * val('contentment')));
    var calm = clamp01(0.6 * val('satisfaction') +
      0.4 * val('contentment') - 0.4 * val('craving') -
      0.2 * val('anxiety'));
    var sparkle = clamp01(Math.pow(val('inspiration'), 1.2)) *
      (1 - 0.7 * glitch) * (0.3 + 0.7 * freshness);
    var hop = val('depression') >= 0.7 ? 0 :
      clamp01((val('contentment') - 0.55) * 1.6) *
      clamp01(energy + 0.25);
    var brightness = clamp(0.55 + 0.6 * clamp01(0.5 +
      0.4 * val('inspiration') + 0.2 * val('satisfaction') -
      0.45 * val('depression')) - 0.12 * stale, 0.55, 1.15);
    var saturation = clamp((0.35 + 0.65 * freshness) *
      (1 - 0.45 * numb) * (1 - 0.3 * val('depression')) +
      0.15 * val('inspiration'), 0.15, 1);
    var speed = clamp((0.65 + 0.7 * energy + 0.45 * agitation -
      0.35 * val('depression')) * (0.7 + 0.3 * freshness),
      0.45, 1.6);
    var blink = clamp(1 + 1.1 * val('anxiety') -
      0.45 * val('satisfaction') - 0.3 * stale, 0.4, 2.2);
    var mood = glitch > 0.6 ? 'glitchy' : droop > 0.6 ? 'droopy' :
      jitter > 0.6 ? 'jittery' : pace > 0.6 ? 'pacing' :
      sparkle > 0.55 ? 'sparking' : calm > 0.55 ? 'settled' :
      numb > 0.5 ? 'numb' : freshness < 0.35 ? 'drowsy' : 'idle';
    return { energy: energy, agitation: agitation, glitch: glitch,
      jitter: jitter, droop: droop, pace: pace, calm: calm,
      softness: softness, sparkle: sparkle, hop: hop,
      brightness: brightness, saturation: saturation,
      speed: speed, blink: blink, confidence: confidence,
      freshness: freshness, mood: mood };
  }
  /* component registry settings (oz dec 18 2026 13:49, chase
     modes + sliders 14:22): pet is a registered component;
     settings live in theme settings, persist per namespace in
     casu-components cookie (local mirror fallback), apply live
     via casu:component-setting. defaults mirror
     selector/components.mjs schema. chaseMode (oz dec 18
     15:15): off / sometimes (chaseProbability per eligible
     trigger) / wander (label "always": stays out of his
     container roaming the page in view, choosing chase
     bursts, play acts, roam, rest) / follow (label
     "always follow": continuous cursor/tap follow).
     legacy stored values migrate: probability ->
     sometimes, always (meant follow) -> follow, zoomChase
     false -> off, true -> sometimes. */
  var PET_SETTINGS_DEFAULTS = {
    chaseMode: 'sometimes', chaseProbability: 50,
    chaseSpeed: 100, chaseCooldownSec: 25, floatSize: 100,
    scrollFollow: true, scrollIntensity: 100,
    idleActs: true, idleIntensity: 100,
    /* glyph palette + rotation (oz dec 18 15:01): palette
       picks the density ramp he is made of (theme = the
       per-theme ramp, custom = glyphPaletteCustom chars,
       light -> dense as typed); rotation cycles each cell's
       glyph within its density band over time so it is not
       the same ones always. 0 = static assignment. */
    glyphPalette: 'theme', glyphPaletteCustom: '',
    glyphRotation: 50,
    /* glyph emission (oz dec 18 15:02): moving fast sheds
       glyphs opposite the movement direction, a jet trail
       with gravity, culled at the viewport edge.
       glyphEmission = density, glyphEmissionThreshold =
       speed threshold (oz dec 18 15:17, shipped late:
       density/threshold options were asked for then, only
       the internal budget shipped). */
    glyphEmission: 100, glyphEmissionThreshold: 5,
    /* glyph physics (oz dec 18 15:19): off = culled at
       edges (old), bounce = viewport sides + page panes
       are physical, full = bounce + panes wobble rooted
       when hit hard enough. */
    glyphPhysics: 'bounce',
    /* action probabilities (oz dec 18 19:14): per-act
       weight multipliers, percent. {} = registry weights
       as authored; 0 disables an act, 300 triples it.
       only non-default entries persist. */
    actionWeights: {},
    /* audio-reactive (oz dec 19 16:16, desktop parity):
       bobbing/colours from playing sounds. intensity 0 =
       off; audioReactive is the master toggle. */
    audioReactive: true, audioIntensity: 100,
    /* forms (oz dec 19 16:35 desktop parity): cloud base,
       cat body; auto morphs for cat acts + linger. */
    formPreference: 'auto', formLingerSecs: 25 };
  var PET_SETTING_RANGES = {
    chaseProbability: [0, 100], chaseSpeed: [25, 200],
    chaseCooldownSec: [0, 120], floatSize: [50, 150],
    scrollIntensity: [0, 200], idleIntensity: [0, 200],
    glyphRotation: [0, 200], glyphEmission: [0, 200],
    glyphEmissionThreshold: [0, 20], audioIntensity: [0, 200],
    formLingerSecs: [0, 180] };
  /* glyph palettes (density-ordered ramps, space = void),
     gigglebitch-style picker in theme settings. theme is
     absent here: it means the feature table's own ramp. */
  var GLYPH_PALETTES = {
    'full-ascii': FULL,
    blocks: ' ░▒▓█',
    braille: ' ⠁⠉⠙⠚⠜⠞⠦⠧⠇⠏⠟⠿',
    binary: ' 01',
    hex: ' .0123456789ABCDEF',
    katakana: ' ・:ﾊﾐﾋｰｳｼﾅﾓﾆｻﾜﾂｵﾘｱﾎﾃﾏｹﾒｴｶｷﾑﾕﾗｾﾈｽﾀﾇﾍ',
    runes: ' ᚠᚢᚦᚨᚱᚲᚷᚹᚺᚾᛁᛃᛇᛈᛉᛊᛋᛏᛒᛖᛗᛚᛜᛞᛟ',
    symbols: ' .·:✦✧★♥♠♣◆●■',
    /* all 16 gigglebitch ascii palettes, imported exact
       (oz dec 18 15:17; source gigglebitch-core
       filters/ascii.py PALETTES, darkest first) */
    dense: " .:-=+*#%@",
    sparse: "  ..::##@@",
    brutal: " .#",
    matrix: " .01",
    baroque: " .·:;!|/\\(){}[]~@",
    wet_socks: "  ~",
    liturgical: " .:;coO0@",
    meat_printer: " ░▒▓█",
    aphasia: "  ..??!!",
    low_tide: "  ,.~≈≋@",
    braille_fog: " ⠁⠃⠇⠧⠷⠿",
    debt: "  .i1$€£",
    static_litany: "  .:lILX#",
    moth_ball: "  .oO0@",
    phoneme_soup: "  əɪʊæɔŋʃ",
    wet_socks_2: "   ~~~≈≈≋Ω"
  };
  /* sanitize a custom ramp: strip whitespace/control, dedupe
     keeping order, cap length, void first. <2 usable chars
     = null (caller falls back to the theme ramp). */
  function sanitizeGlyphRamp(raw) {
    if (typeof raw !== 'string') return null;
    var seen = {}, out = '';
    var chars = Array.from(raw);
    for (var i = 0; i < chars.length && out.length < 64; i++) {
      var ch = chars[i];
      if (ch <= ' ' || ch === '\x7f' || seen[ch]) continue;
      seen[ch] = 1; out += ch;
    }
    return out.length >= 2 ? ' ' + out : null;
  }
  /* the ramp he is currently made of (pure, tested). */
  function paletteRamp(settings, themeRamp) {
    var st = normalizePetSettings(settings);
    if (st.glyphPalette === 'custom')
      return sanitizeGlyphRamp(st.glyphPaletteCustom) ||
        themeRamp;
    return GLYPH_PALETTES[st.glyphPalette] || themeRamp;
  }
  /* block glyphs (oz dec 18 15:18: blocks palette slows,
     others don't): ░▒▓█ are font-fallback glyphs in the
     mono stack and full-ink rasters — fillText per cell
     per frame, worse under theme glow shadowBlur, is the
     cost. they render as alpha rects instead: one fillRect,
     no shaping, no fallback, density as opacity. */
  var BLOCK_DENSITY = { '░': 0.28, '▒': 0.52, '▓': 0.76,
    '█': 1 };
  function blockDensity(ch) {
    return BLOCK_DENSITY[ch] || null;
  }
  /* draw one glyph centred at x,y. block chars take the
     rect path (size = cell px); everything else fillText
     with the caller's font/fillStyle already set. */
  function drawGlyph(c2, ch, x, y, size) {
    var d = BLOCK_DENSITY[ch];
    if (d) {
      var prevAlpha = c2.globalAlpha;
      var prevShadow = c2.shadowBlur;
      c2.shadowBlur = 0;
      c2.globalAlpha = prevAlpha * d;
      var w = size * 0.94;
      c2.fillRect(x - w / 2, y - w / 2, w, w);
      c2.globalAlpha = prevAlpha;
      c2.shadowBlur = prevShadow;
      return;
    }
    c2.fillText(ch, x, y);
  }
  /* glyph rotation (pure, tested): at rate>0 each cell's
     glyph cycles within a density band around its level,
     phase offset per cell, period 240 frames at 100%. the
     silhouette (which cells exist) is untouched; the
     texture churns. rate 0 = identity. */
  function rotatedLevel(ramp, level, gx, gy, t, rate) {
    var n = ramp.length;
    if (!rate || rate <= 0 || n <= 2 || level <= 0) return level;
    var band = Math.max(1, Math.round((n - 1) / 4));
    var pos = ((t * rate / 100 / 240) + hash(gx, gy, 77)) % 1;
    var tri = 1 - Math.abs(2 * pos - 1); /* 0..1..0 */
    var off = Math.round((tri * 2 - 1) * band);
    return clamp(level + off, 1, n - 1);
  }
  /* emission budget (oz dec 18 15:17: jet stream slows
     down crazy eventually): not every movement emits.
     threshold default 5px/frame (was 2; user setting
     glyphEmissionThreshold 0-20, oz dec 18 15:17 shipped
     late), rate cap 80/s (was 220),
     particle cap 90 (was 240), shorter life — steady state
     ~50 particles, not a full-screen 240 fillText/frame.
     frameMs adapts: a struggling frame rate sheds less,
     so emission can never feed its own slowdown. */
  var EMISSION_CAP = 90;
  function emissionRate(speedPxFrame, intensity, frameMs,
      threshold) {
    if (!intensity || intensity <= 0) return 0;
    var thr = (threshold === undefined || threshold === null ||
      !isFinite(Number(threshold))) ? 5 :
      clamp(Number(threshold), 0, 20);
    var over = Math.max(0, (speedPxFrame || 0) - thr);
    var rate = Math.min(80, over * 7) * intensity / 100;
    if (frameMs > 40) rate *= 0.25;
    else if (frameMs > 25) rate *= 0.5;
    return rate;
  }
  /* one emission particle step (pure-ish, tested): gravity,
     life tick. mode off/absent: culled leaving viewport
     (old). bounce/full (oz dec 18 15:19): viewport sides
     and pane rects are physical — reflect with restitution,
     tangential damping; p.hit = {id, impact} on a pane hit
     (full mode turns hard hits into rooted wobble).
     p.passId: pane he spawned over (pet above it) — that
     pane is passed through until the glyph exits it, other
     panes still bounce. rects: {id,x,y,w,h} viewport coords. */
  function emissionStep(p, dt, view, rects, mode) {
    p.vy += 520 * dt;
    p.x += p.vx * dt; p.y += p.vy * dt;
    p.rot += p.spin * dt;
    p.life -= dt;
    p.hit = null;
    if (p.life <= 0) return false;
    if (mode !== 'bounce' && mode !== 'full')
      return p.x > -40 && p.x < view.w + 40 &&
        p.y > -40 && p.y < view.h + 40;
    var r = Math.max(3, (p.fontPx || 12) * 0.35);
    if (p.x < r) { p.x = r; p.vx = Math.abs(p.vx) * 0.55;
      p.spin *= -0.6; }
    else if (p.x > view.w - r) { p.x = view.w - r;
      p.vx = -Math.abs(p.vx) * 0.55; p.spin *= -0.6; }
    if (p.y < r) { p.y = r; p.vy = Math.abs(p.vy) * 0.5; }
    else if (p.y > view.h - r) { p.y = view.h - r;
      p.vy = -Math.abs(p.vy) * 0.5; p.vx *= 0.92; }
    if (rects) for (var i = 0; i < rects.length; i++) {
      var b = rects[i];
      var inside = p.x > b.x - r && p.x < b.x + b.w + r &&
        p.y > b.y - r && p.y < b.y + b.h + r;
      if (!inside) {
        if (p.passId === b.id) p.passId = null;
        continue;
      }
      if (p.passId === b.id) continue;
      /* push out along smallest penetration axis */
      var left = p.x - (b.x - r), right = (b.x + b.w + r) - p.x;
      var top = p.y - (b.y - r), bottom = (b.y + b.h + r) - p.y;
      var m = Math.min(left, right, top, bottom);
      var impact, nx = 0, ny = 0;
      var inVx = p.vx, inVy = p.vy;
      if (m === top) { p.y = b.y - r; impact = Math.abs(p.vy);
        ny = -1; p.vy = -Math.abs(p.vy) * 0.52; p.vx *= 0.92; }
      else if (m === bottom) { p.y = b.y + b.h + r;
        impact = Math.abs(p.vy); ny = 1;
        p.vy = Math.abs(p.vy) * 0.52; p.vx *= 0.92; }
      else if (m === left) { p.x = b.x - r;
        impact = Math.abs(p.vx); nx = -1;
        p.vx = -Math.abs(p.vx) * 0.55; p.vy *= 0.94; }
      else { p.x = b.x + b.w + r; impact = Math.abs(p.vx);
        nx = 1; p.vx = Math.abs(p.vx) * 0.55; p.vy *= 0.94; }
      p.spin *= -0.6;
      p.hit = { id: b.id, impact: impact,
        vx: p.vx, vy: p.vy, inVx: inVx, inVy: inVy,
        nx: nx, ny: ny, x: p.x, y: p.y };
      break;
    }
    return true;
  }

  /* per-element physics areas (oz dec 18 23:37 cards;
     dec 19 00:49 everything above main too): innermost
     element wins. a wrapper is NOT one big area — it is
     dropped when it contains a smaller candidate, so
     each card / header / topbar / hero panel collides +
     bends on its own. a bare header/section with nothing
     smaller inside stays an area itself.
     candidates {id,x,y,w,h}; contained = >=90% inside. */
  var PHYSICS_SELECTOR =
    '[data-pet-physics], header, nav, footer, aside, ' +
    '[role="banner"], .topbar, .intro, .hero, ' +
    'header > div, .mirror-panel, .hero-cta, .stats, ' +
    '.stat, .hero-visual, .recursion, .toolbar, ' +
    '.sec-head, .card, .wcard, .rcard, .tile, .pane, ' +
    '.panel, main section, main article, section, article';
  function selectPhysicsRects(candidates, cap) {
    var list = (candidates || []).filter(function (b) {
      return b && b.w > 0 && b.h > 0; });
    var kept = list.filter(function (b) {
      return !list.some(function (o) {
        if (o === b || o.w * o.h >= b.w * b.h * 0.92)
          return false;
        var ix = Math.max(0, Math.min(b.x + b.w, o.x + o.w) -
          Math.max(b.x, o.x));
        var iy = Math.max(0, Math.min(b.y + b.h, o.y + o.h) -
          Math.max(b.y, o.y));
        return ix * iy >= o.w * o.h * 0.9;
      });
    });
    /* smallest first so the cap keeps cards, not wrappers */
    kept.sort(function (a, b) { return a.w * a.h - b.w * b.h; });
    return kept.slice(0, cap || 48);
  }
  /* bendy wobble (oz dec 18 23:37): deformation, not shake.
     modes sx/sy scale deviation, kx/ky skew deg, rot deg,
     tx/ty px — each an underdamped spring (omega ~9.5,
     zeta ~0.16) so a hit bends the card and it elastically
     overshoots back, rooted. pure + tested. */
  var WOBBLE_CAPS = { sx: 0.028, sy: 0.028, kx: 2.4,
    ky: 2.4, rot: 0.9, tx: 1.6, ty: 1.6 };
  function wobbleState() {
    return { sx: 0, sy: 0, kx: 0, ky: 0, rot: 0, tx: 0,
      ty: 0, vsx: 0, vsy: 0, vkx: 0, vky: 0, vrot: 0,
      vtx: 0, vty: 0, ox: 50, oy: 50 };
  }
  /* hit {impact,nx,ny,inVx,inVy,x,y} + rect -> impulse.
     compression along the hit normal, skew/torque from
     where along the edge it landed; origin = impact point
     so the card bends around the dent. */
  function wobbleImpulseState(w, hit, rect) {
    var s = clamp((hit.impact - 110) / 650, 0, 1);
    if (s <= 0) return w;
    var relX = rect && rect.w ?
      clamp((hit.x - rect.x) / rect.w, 0, 1) : 0.5;
    var relY = rect && rect.h ?
      clamp((hit.y - rect.y) / rect.h, 0, 1) : 0.5;
    var offX = relX * 2 - 1, offY = relY * 2 - 1;
    /* origin eases toward the dent; a fresh card snaps */
    var fresh = Math.abs(w.sx) + Math.abs(w.sy) +
      Math.abs(w.kx) + Math.abs(w.ky) < 0.001;
    var blend = fresh ? 1 : 0.45;
    w.ox += (relX * 100 - w.ox) * blend;
    w.oy += (relY * 100 - w.oy) * blend;
    if (hit.ny) { /* top/bottom edge: squash vertically,
                     bend sideways by landing offset */
      w.vsy -= s * 0.30; w.vsx += s * 0.13;
      w.vkx += offX * s * 26;
      w.vrot += offX * s * 7 * -hit.ny;
      w.vty += clamp(hit.inVy || 0, -500, 500) * s * 0.012;
    }
    if (hit.nx) { /* side edge: squash horizontally */
      w.vsx -= s * 0.30; w.vsy += s * 0.13;
      w.vky += offY * s * 26;
      w.vrot += offY * s * 7 * hit.nx;
      w.vtx += clamp(hit.inVx || 0, -500, 500) * s * 0.012;
    }
    return w;
  }
  function wobbleStep(w, dt) {
    dt = clamp(dt || 0.016, 0.001, 0.05);
    var omega = 9.5, k = omega * omega;
    var c = 2 * 0.16 * omega;
    ['sx', 'sy', 'kx', 'ky', 'rot', 'tx', 'ty'].forEach(
      function (m) {
        var v = 'v' + m;
        w[v] += (-k * w[m] - c * w[v]) * dt;
        w[m] = clamp(w[m] + w[v] * dt,
          -WOBBLE_CAPS[m], WOBBLE_CAPS[m]);
      });
    var energy = Math.abs(w.sx) + Math.abs(w.sy) +
      (Math.abs(w.kx) + Math.abs(w.ky)) * 0.01 +
      Math.abs(w.rot) * 0.01 +
      (Math.abs(w.tx) + Math.abs(w.ty)) * 0.01 +
      Math.abs(w.vsx) + Math.abs(w.vsy);
    return energy;
  }
  function wobbleTransform(w) {
    return 'translate(' + w.tx.toFixed(2) + 'px,' +
      w.ty.toFixed(2) + 'px) rotate(' + w.rot.toFixed(3) +
      'deg) skewX(' + w.kx.toFixed(3) + 'deg) skewY(' +
      w.ky.toFixed(3) + 'deg) scale(' +
      (1 + w.sx).toFixed(4) + ',' + (1 + w.sy).toFixed(4) +
      ')';
  }
  /* normalize a raw pet settings namespace (pure, tested):
     defaults + legacy migration + enum/range clamping. */
  /* cat act ids converged to desktop mirror names
     (dec 19): stored actionWeights under the shipped web
     names migrate to cat-*; new key wins if both present. */
  var LEGACY_ACT_IDS = {
    'rub-against-cursor': 'cat-rub-cursor',
    'poke-at-cursor': 'cat-poke-cursor',
    'curious-inspect': 'cat-curious',
    'knead': 'cat-knead',
    'loaf-slow-blink': 'cat-loaf',
    'stretch-yawn': 'cat-stretch',
    'glyph-tail-flick': 'cat-tail-flick',
    'zoomies': 'cat-zoomies',
    'sit-and-stare': 'cat-stare',
    'knock-toy': 'cat-knock-toy',
    'sleep-curl': 'cat-sleep-curl' };
  /* toy-catch reactive (desktop parity): thrown toy he
     reaches = 70% catch at neutral battery, tilted by
     energy/calm up, droop/jitter down; editor multiplier
     scales it (0 = always bonk-miss). pure, tested. */
  function toyCatchChance(batt, mult) {
    var b = batt || NEUTRAL_BATTERY;
    var m = mult == null || !isFinite(mult) ? 100 :
      clamp(mult, 0, 300);
    if (m === 0) return 0;
    var tilt = 0.18 * ((b.energy == null ? 0.45 : b.energy) - 0.45) +
      0.10 * ((b.calm == null ? 0.3 : b.calm) - 0.3) -
      0.18 * (b.droop || 0) - 0.12 * (b.jitter || 0);
    return clamp(0.70 * m / 100 + tilt, 0.05, 0.97);
  }
  /* audio-reactive shared params (oz dec 19 16:16):
     beat/bass/mid/high (0..1) -> bob amplitude, glyph
     density/churn, hue shift, brightness, sparkle.
     battery mood composes: droop dampens, energy and
     sparkle (inspiration) amplify, glitch adds churn.
     reduced motion / intensity 0 = all zero. pure. */
  var NEUTRAL_AUDIO = { beat: 0, bass: 0, mid: 0, high: 0,
    bob: 0, density: 0, churn: 0, hueShift: 0,
    brightness: 0, sparkle: 0, active: false };
  function audioBands(data, sampleRate) {
    if (!data || !data.length) return { bass: 0, mid: 0, high: 0 };
    var sr = sampleRate > 0 ? sampleRate : 48000;
    var nyq = sr / 2, bands = [[20, 250], [250, 4000], [4000, 16000]];
    var out = bands.map(function (range) {
      var lo = Math.max(0, Math.floor(range[0] / nyq * data.length));
      var hi = Math.min(data.length,
        Math.max(lo + 1, Math.ceil(range[1] / nyq * data.length)));
      var sum = 0;
      for (var i = lo; i < hi; i++) { var v = data[i] / 255; sum += v * v; }
      return clamp01(Math.sqrt(sum / (hi - lo)) * 1.6);
    });
    return { bass: out[0], mid: out[1], high: out[2] };
  }
  function audioReactiveParams(bands, prev, batt, intensity, still) {
    bands = bands || {}; prev = prev || {}; batt = batt || NEUTRAL_BATTERY;
    var k = still ? 0 : clamp(intensity == null ? 100 : intensity, 0, 200) / 100;
    if (!k) return Object.assign({}, NEUTRAL_AUDIO);
    var bass = clamp01(bands.bass || 0), mid = clamp01(bands.mid || 0),
      high = clamp01(bands.high || 0);
    var beat = clamp01(Math.max(0, bass - clamp01(prev.bass || 0)) * 3.5 +
      Math.max(0, (bass + mid) / 2 -
        (clamp01(prev.bass || 0) + clamp01(prev.mid || 0)) / 2) * 1.5);
    var mood = clamp(0.55 + 0.65 * (batt.energy == null ? 0.45 : batt.energy) -
      0.55 * (batt.droop || 0), 0.2, 1.25);
    var level = clamp01(bass * 0.5 + mid * 0.35 + high * 0.15);
    return {
      beat: beat, bass: bass, mid: mid, high: high,
      bob: clamp01((beat * 0.85 + bass * 0.45) * k * mood),
      density: clamp01((bass * 0.55 + mid * 0.3) * k * mood),
      churn: clamp01((mid * 0.45 + high * 0.35 + beat * 0.3 +
        (batt.glitch || 0) * 0.25) * k * mood),
      hueShift: (mid * 55 + high * 85 + beat * 35) * k *
        (0.6 + 0.7 * (batt.sparkle || 0)),
      brightness: clamp01((level * 0.5 + beat * 0.35) * k *
        (0.7 + 0.5 * (batt.brightness == null ? 1 : batt.brightness - 0.55))),
      sparkle: clamp01((high * 0.65 + beat * 0.35) * k *
        (0.35 + 0.9 * (batt.sparkle || 0)) * mood),
      active: level > 0.03 || beat > 0.03 };
  }
  function normalizePetSettings(ns) {
    var out = Object.assign({}, PET_SETTINGS_DEFAULTS);
    ns = ns || {};
    if (!('chaseMode' in ns) && 'zoomChase' in ns)
      out.chaseMode = ns.zoomChase ? 'sometimes' : 'off';
    else if (ns.chaseMode === 'probability')
      out.chaseMode = 'sometimes';
    else if (ns.chaseMode === 'always')
      out.chaseMode = 'follow'; /* legacy always meant follow */
    else if (['off', 'sometimes', 'wander', 'follow']
        .indexOf(ns.chaseMode) >= 0)
      out.chaseMode = ns.chaseMode;
    for (var k in PET_SETTING_RANGES) {
      var v = Number(ns[k]);
      if (k in ns && isFinite(v))
        out[k] = clamp(v, PET_SETTING_RANGES[k][0],
          PET_SETTING_RANGES[k][1]);
    }
    if ('scrollFollow' in ns) out.scrollFollow = !!ns.scrollFollow;
    if ('idleActs' in ns) out.idleActs = !!ns.idleActs;
    if ('audioReactive' in ns) out.audioReactive = !!ns.audioReactive;
    if (ns.glyphPalette === 'theme' ||
        ns.glyphPalette === 'custom' ||
        GLYPH_PALETTES[ns.glyphPalette])
      out.glyphPalette = ns.glyphPalette;
    if (['auto','cat','cloud'].indexOf(ns.formPreference) >= 0)
      out.formPreference = ns.formPreference;
    if (['off', 'bounce', 'full'].indexOf(ns.glyphPhysics) >= 0)
      out.glyphPhysics = ns.glyphPhysics;
    if (typeof ns.glyphPaletteCustom === 'string')
      out.glyphPaletteCustom =
        Array.from(ns.glyphPaletteCustom).slice(0, 64).join('');
    /* action weight multipliers: known act ids only,
       clamped 0-300, default 100 pruned so the persisted
       object only carries what oz actually changed. */
    out.actionWeights = {};
    if (ns.actionWeights &&
        typeof ns.actionWeights === 'object' &&
        typeof BEHAVIORS !== 'undefined' && BEHAVIORS) {
      var known = {};
      BEHAVIORS.forEach(function (b) { known[b.id] = 1; });
      for (var aid in ns.actionWeights) {
        var mid = LEGACY_ACT_IDS[aid] || aid;
        if (!known[mid]) continue;
        if (aid !== mid && mid in ns.actionWeights) continue;
        var mult = Number(ns.actionWeights[aid]);
        if (!isFinite(mult)) continue;
        mult = Math.round(clamp(mult, 0, 300));
        if (mult !== 100) out.actionWeights[mid] = mult;
      }
    }
    return out;
  }
  function readPetSettings() {
    var ns = null;
    if (typeof document !== 'undefined' && document.cookie) {
      var parts = document.cookie.split(';');
      for (var i = 0; i < parts.length; i++) {
        var part = parts[i].trim();
        if (part.indexOf('casu-components=') === 0) {
          try {
            var state = JSON.parse(decodeURIComponent(
              part.slice('casu-components='.length)));
            if (state && state.v === 1 && state.settings)
              ns = state.settings.pet;
          } catch (e) {}
          return normalizePetSettings(ns);
        }
      }
    }
    try {
      var raw = typeof localStorage !== 'undefined' &&
        localStorage.getItem('casu-components-settings');
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && parsed.v === 1 && parsed.settings)
          ns = parsed.settings.pet;
      }
    } catch (e) {}
    return normalizePetSettings(ns);
  }
  /* behaviour ids a settings object disables (pure, tested).
     wander/follow disable sampled chase/scroll/comet acts:
     he is already out — wandering chooses its own chase
     bursts, follow never leaves the cursor. */
  function disabledBehaviors(settings) {
    var st = normalizePetSettings(settings);
    var off = [];
    if (st.chaseMode !== 'sometimes') off.push('zoom-chase');
    if (st.chaseMode === 'wander' || st.chaseMode === 'follow')
      off.push('scroll-follow', 'comet');
    else if (!st.scrollFollow || st.scrollIntensity <= 0)
      off.push('scroll-follow');
    return off;
  }
  /* free-float helpers (pure, tested). chaseDesired: where his
     centre wants to be for a cursor/tap point — beside it, not
     covering it, flipping sides near viewport edges. */
  function chaseDesired(point, view, size) {
    var off = size * 0.62;
    var x = point.x + off, y = point.y + off * 0.72;
    if (x > view.w - size / 2 - 8) x = point.x - off;
    if (y > view.h - size / 2 - 8) y = point.y - off * 0.72;
    return {
      x: clamp(x, size / 2 + 4, Math.max(size / 2 + 4, view.w - size / 2 - 4)),
      y: clamp(y, size / 2 + 4, Math.max(size / 2 + 4, view.h - size / 2 - 4)) };
  }
  /* wander decision (pure, tested; oz dec 18 15:15 "always"
     mode): each decision he chooses — roam to a new spot,
     a chase burst at the cursor/tap, a play act, or rest.
     battery energy/pace tilt toward chase/play, droop
     toward rest. roll is 0..1. no cursor known = chase
     becomes roam. */
  function wanderDecision(roll, hasMouse, batt) {
    var energy = batt && isFinite(batt.energy) ? batt.energy : 0.5;
    var pace = batt && isFinite(batt.pace) ? batt.pace : 0;
    var droop = batt && isFinite(batt.droop) ? batt.droop : 0;
    var chaseW = hasMouse ? 0.16 + 0.22 * energy + 0.12 * pace : 0;
    var playW = 0.08 + 0.14 * energy;
    var restW = Math.max(0.04, 0.16 + 0.3 * droop - 0.1 * energy);
    var roamW = Math.max(0.2, 1 - chaseW - playW - restW);
    var total = chaseW + playW + restW + roamW;
    var r = clamp(roll || 0, 0, 0.999999) * total;
    if (r < chaseW) return 'chase';
    if (r < chaseW + playW) return 'play';
    if (r < chaseW + playW + restW) return 'rest';
    return 'roam';
  }
  /* roam target (pure, tested): random point kept in view,
     inset by his size, biased away from where he is so
     roaming actually travels. rx/ry are 0..1 rolls. */
  function wanderTarget(rx, ry, view, size, pos) {
    var m = size / 2 + 10;
    var x = m + clamp(rx || 0, 0, 1) *
      Math.max(0, view.w - 2 * m);
    var y = m + clamp(ry || 0, 0, 1) *
      Math.max(0, view.h - 2 * m);
    if (pos && Math.hypot(x - pos.x, y - pos.y) < size * 1.6) {
      x = clamp(view.w - x, m, Math.max(m, view.w - m));
      y = clamp(view.h - y, m, Math.max(m, view.h - m));
    }
    return { x: x, y: y };
  }
  /* one spring step toward desired (dt in 60fps frame units).
     speedPct is the chaseSpeed setting. returns new pos/vel. */
  function floatStep(pos, vel, desired, speedPct, dt) {
    dt = clamp(dt || 1, 0.25, 3);
    var speed = clamp(speedPct || 100, 25, 200) / 100;
    var k = 0.055 * speed, damp = Math.pow(0.80, dt);
    var vx = (vel.x + (desired.x - pos.x) * k * dt) * damp;
    var vy = (vel.y + (desired.y - pos.y) * k * dt) * damp;
    var maxV = 30 * speed;
    var sp = Math.hypot(vx, vy);
    if (sp > maxV) { vx *= maxV / sp; vy *= maxV / sp; }
    return { pos: { x: pos.x + vx * dt, y: pos.y + vy * dt },
      vel: { x: vx, y: vy } };
  }
  /* scroll events needed before scroll-follow may fire, from
     scrollIntensity (pure): 100 -> 14, 200 -> 7, 0 -> never. */
  function scrollThreshold(intensity) {
    if (!intensity || intensity <= 0) return Infinity;
    return Math.max(4, Math.round(14 * 100 / intensity));
  }
  /* return-home plan (pure, tested; oz dec 21: "it should
     not stay at the same size it is in the hero"). scaling
     toward 1 is landing continuity, only worth it when the
     home slot is reachable inside the viewport. scrolled
     past the hero, home is off-screen and pos clamps to the
     viewport edge, so wantScale 1 just grows him to full
     home size (~440px on the hub) and hangs him huge until
     the return timeout. unreachable home: stay at float
     scale, finish the moment the act ends. */
  function returnPlan(home, view, size, floatScale) {
    var m = size / 2 + 2;
    var canLand = home.x >= m && home.x <= view.w - m &&
      home.y >= m && home.y <= view.h - m;
    return { canLand: canLand,
      wantScale: canLand ? 1 : floatScale };
  }
  /* explode-teleport plan (pure, tested; oz dec 18 14:50
     radial explosion, 15:01 actual glyphs): the particles
     ARE the glyphs he is currently made of — captured from
     the last rendered frame (char, offset from his centre,
     colour, font size). each starts exactly where it was
     drawn, bursts outward from his centre (direction =
     its own offset direction + random spread, core glyphs
     random), scatters across the page with drag + wall
     bounce, then springs to its own slot at the
     destination: destination + the same offset, so the
     reassembled glyphs form him exactly, glyph by glyph,
     staggered. no fade-in overlay, no shrink/grow: the
     body is hidden for the whole act and restored the
     same frame the particle canvas is removed, at the
     place the glyphs reassembled.
     glyphs: [{ch, dx, dy, col, fontPx}] offsets in
     viewport px from his centre. */
  function explodePlan(from, to, view, glyphs, rng) {
    rng = rng || Math.random;
    glyphs = glyphs || [];
    var diag = Math.hypot(view.w, view.h) || 800;
    var parts = [];
    for (var i = 0; i < glyphs.length; i++) {
      var g = glyphs[i];
      var dist = Math.hypot(g.dx, g.dy);
      /* outward from centre along the glyph's own direction,
         spread wider for core glyphs (no clear direction) */
      var base = dist > 4 ? Math.atan2(g.dy, g.dx)
        : rng() * Math.PI * 2;
      var angle = base + (rng() - 0.5) *
        (dist > 4 ? 1.15 : Math.PI * 2);
      var radius = diag * (0.10 + 0.44 * Math.pow(rng(), 0.72));
      var speed = radius * 1.35;
      parts.push({
        ch: g.ch, col: g.col, fontPx: g.fontPx,
        x: from.x + g.dx, y: from.y + g.dy,
        angle: angle, speed: speed,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        slot: { x: to.x + g.dx, y: to.y + g.dy },
        convergeAt: 0.70 + rng() * 0.85,
        spin: (rng() - 0.5) * 9,
        rot: 0,
        landed: false
      });
    }
    return parts;
  }
  /* one physics step for an explode particle (pure-ish:
     mutates + returns p). t = seconds since detonation,
     dt = seconds. ballistic: drag + viewport wall bounce.
     converging: damped spring to the glyph's own slot,
     spin decays to upright; landed once close + slow,
     then pinned so the reassembled pet holds his shape. */
  function explodeStep(p, t, dt, view) {
    if (p.landed) { p.x = p.slot.x; p.y = p.slot.y; p.rot = 0;
      return p; }
    if (t < p.convergeAt) {
      var drag = Math.exp(-1.35 * dt);
      p.vx *= drag; p.vy *= drag;
      p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.x < 6) { p.x = 6; p.vx = Math.abs(p.vx) * 0.55; }
      if (p.x > view.w - 6) { p.x = view.w - 6; p.vx = -Math.abs(p.vx) * 0.55; }
      if (p.y < 6) { p.y = 6; p.vy = Math.abs(p.vy) * 0.55; }
      if (p.y > view.h - 6) { p.y = view.h - 6; p.vy = -Math.abs(p.vy) * 0.55; }
      p.rot += p.spin * dt;
    } else {
      var stiff = 42, damp = 11.5;
      p.vx += ((p.slot.x - p.x) * stiff - p.vx * damp) * dt;
      p.vy += ((p.slot.y - p.y) * stiff - p.vy * damp) * dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.spin *= Math.exp(-3.2 * dt);
      p.rot += p.spin * dt;
      /* ease rotation home as he restructures: landed
         glyphs are upright, exactly as drawn */
      p.rot *= Math.exp(-2.6 * dt);
      var d = Math.hypot(p.slot.x - p.x, p.slot.y - p.y);
      var sp = Math.hypot(p.vx, p.vy);
      if (d < 1.6 && sp < 55) {
        p.landed = true; p.x = p.slot.x; p.y = p.slot.y;
        p.vx = 0; p.vy = 0; p.rot = 0;
      }
    }
    return p;
  }
  /* living behaviours (oz dec 18 2026 13:37): a registry of
     animations sampled over time — click progression, idle
     autonomy, scroll-follow + cursor/tap chase easter eggs,
     glyph forms + cloud shapes. entries are data: add one
     object, he can do a new thing. spec: PET-BATTERY.md
     "living behaviours". battery params weight the sampling
     (mood composes, never overrides); reduced-motion gets
     still forms only; free-float acts move the actual pet
     element out of its container (placeholder holds layout,
     pointer-events none while out, returns home after). */
  /* pet-registry:begin — generated by build-pet-registry.mjs from pet-registry.json; edit the registry, not this block */
  var BEHAVIORS = [
    { id: 'flinch', kind: 'flinch', triggers: ['click'], minClicks: 0, weight: 3, cooldown: 0, dur: 500, form: 'any', movement: 'stay', affinity: {} },
    { id: 'hop-burst', kind: 'hop', triggers: ['click','idle','page'], minClicks: 3, weight: 2, cooldown: 20000, dur: 1400, form: 'any', movement: 'stay', affinity: { hop: 3, energy: 1 } },
    { id: 'scatter', kind: 'scatter', triggers: ['click'], minClicks: 5, weight: 1, cooldown: 45000, dur: 1500, form: 'any', movement: 'stay', affinity: { agitation: 2, glitch: 2 } },
    { id: 'glyph-heart', kind: 'glyph', glyph: '♥', triggers: ['click','idle'], minClicks: 8, weight: 1.4, cooldown: 60000, dur: 2600, form: 'any', movement: 'stay', affinity: { calm: 2, sparkle: 1 } },
    { id: 'glyph-star', kind: 'glyph', glyph: '★', triggers: ['click','idle'], minClicks: 8, weight: 1.4, cooldown: 60000, dur: 2600, form: 'any', movement: 'stay', affinity: { sparkle: 3 } },
    { id: 'glyph-note', kind: 'glyph', glyph: '♪', triggers: ['click','idle','page'], minClicks: 13, weight: 1.2, cooldown: 60000, dur: 2600, form: 'any', movement: 'stay', affinity: { energy: 1, sparkle: 1 } },
    { id: 'shape-heart', kind: 'shape', shape: 'heart', triggers: ['click','idle'], minClicks: 13, weight: 1.2, cooldown: 90000, dur: 3400, form: 'any', movement: 'stay', affinity: { calm: 2 } },
    { id: 'shape-star', kind: 'shape', shape: 'star', triggers: ['click','idle'], minClicks: 13, weight: 1.2, cooldown: 90000, dur: 3400, form: 'any', movement: 'stay', affinity: { sparkle: 2, energy: 1 } },
    { id: 'shape-moon', kind: 'shape', shape: 'moon', triggers: ['idle'], minClicks: 0, weight: 1, cooldown: 120000, dur: 3800, form: 'any', movement: 'stay', affinity: { droop: 2, calm: 1 } },
    { id: 'shape-spiral', kind: 'shape', shape: 'spiral', triggers: ['click','idle'], minClicks: 21, weight: 1, cooldown: 90000, dur: 3400, form: 'any', movement: 'stay', affinity: { glitch: 2, agitation: 1 } },
    { id: 'spin', kind: 'spin', triggers: ['click','idle'], minClicks: 21, weight: 1, cooldown: 60000, dur: 1800, form: 'any', movement: 'stay', affinity: { energy: 2, agitation: 1 } },
    { id: 'toy-fling', kind: 'toy', triggers: ['idle','click'], minClicks: 34, weight: 1.1, cooldown: 75000, dur: 2200, form: 'any', movement: 'approach-toy', affinity: { energy: 2, pace: 1 } },
    { id: 'nap', kind: 'nap', triggers: ['idle'], minClicks: 0, weight: 1, cooldown: 180000, dur: 5200, durMin: 15000, durMax: 40000, form: 'any', movement: 'stay', affinity: { droop: 3 } },
    { id: 'sparkle-burst', kind: 'sparkle', triggers: ['click','idle','page'], minClicks: 3, weight: 1.3, cooldown: 40000, dur: 2000, form: 'any', movement: 'stay', affinity: { sparkle: 3 } },
    { id: 'wave', kind: 'wave', triggers: ['click','page'], minClicks: 3, weight: 1.4, cooldown: 30000, dur: 1600, form: 'any', movement: 'stay', affinity: { calm: 1, energy: 1 } },
    { id: 'zoom-chase', kind: 'chase', triggers: ['click','tap','idle'], minClicks: 0, weight: 1.6, cooldown: 25000, dur: 4600, form: 'any', movement: 'approach-cursor', affinity: { energy: 2, pace: 2 } },
    { id: 'scroll-follow', kind: 'scroll', triggers: ['scroll'], minClicks: 0, weight: 1, cooldown: 90000, dur: 9000, form: 'any', movement: 'dart', affinity: { pace: 1, energy: 1 } },
    { id: 'glance-page', kind: 'wave', triggers: ['page'], minClicks: 0, weight: 1, cooldown: 45000, dur: 1200, form: 'any', movement: 'stay', affinity: {} },
    { id: 'echo-ghost', kind: 'echo', invented: 'tacitus', triggers: ['idle','click'], minClicks: 13, weight: 0.9, cooldown: 90000, dur: 3000, form: 'any', movement: 'stay', affinity: { glitch: 1, calm: 1 } },
    { id: 'melt-reform', kind: 'melt', invented: 'tacitus', triggers: ['idle','click'], minClicks: 21, weight: 0.9, cooldown: 120000, dur: 3600, form: 'any', movement: 'stay', affinity: { droop: 2, softness: 1 } },
    { id: 'constellation', kind: 'constellation', invented: 'tacitus', triggers: ['idle'], minClicks: 0, weight: 0.9, cooldown: 150000, dur: 4200, form: 'any', movement: 'stay', affinity: { sparkle: 2, calm: 1 } },
    { id: 'comet', kind: 'comet', invented: 'tacitus', triggers: ['idle','tap'], minClicks: 21, weight: 0.7, cooldown: 120000, dur: 2400, form: 'any', movement: 'dart', affinity: { energy: 2, sparkle: 1 } },
    { id: 'yawn', kind: 'yawn', invented: 'tacitus', triggers: ['idle','click'], minClicks: 5, weight: 1, cooldown: 90000, dur: 2200, form: 'any', movement: 'stay', affinity: { droop: 2 } },
    { id: 'hiccup', kind: 'hiccup', invented: 'tacitus', triggers: ['click','idle'], minClicks: 8, weight: 0.9, cooldown: 60000, dur: 900, form: 'any', movement: 'stay', affinity: { agitation: 1, jitter: 1 } },
    { id: 'dash-checkin-perk', kind: 'hop', pages: ['dashboard'], triggers: ['page','idle'], minClicks: 0, weight: 1.2, cooldown: 90000, dur: 1400, form: 'any', movement: 'stay', affinity: { energy: 1 } },
    { id: 'hub-toy-showoff', kind: 'toy', pages: ['hub'], triggers: ['idle'], minClicks: 0, weight: 1.1, cooldown: 90000, dur: 2200, form: 'any', movement: 'approach-toy', affinity: { energy: 1 } },
    { id: 'toy-catch', kind: 'toy-catch', triggers: ['reactive'], minClicks: 0, weight: 1.1, cooldown: 0, dur: 900, form: 'any', movement: 'approach-toy', affinity: { energy: 2, pace: 1 } },
    { id: 'cat-rub-cursor', kind: 'cat', cat: 'rub', triggers: ['idle'], minClicks: 0, weight: 1, cooldown: 120000, dur: 3400, form: 'cat', movement: 'arc-cursor', affinity: { calm: 2, sparkle: 1 } },
    { id: 'cat-poke-cursor', kind: 'cat', cat: 'poke', triggers: ['idle'], minClicks: 0, weight: 0.9, cooldown: 90000, dur: 2000, form: 'cat', movement: 'pounce-cursor', affinity: { energy: 1, pace: 1 } },
    { id: 'cat-curious', kind: 'cat', cat: 'inspect', triggers: ['idle'], minClicks: 0, weight: 0.9, cooldown: 100000, dur: 3800, form: 'cat', movement: 'approach-retreat-cursor', affinity: { calm: 1, sparkle: 1 } },
    { id: 'cat-knead', kind: 'cat', cat: 'knead', triggers: ['idle','click'], minClicks: 3, weight: 0.9, cooldown: 140000, dur: 3200, form: 'cat', movement: 'stay', affinity: { calm: 2, softness: 1 } },
    { id: 'cat-loaf', kind: 'cat', cat: 'loaf', triggers: ['idle'], minClicks: 0, weight: 0.8, cooldown: 180000, dur: 6500, durMin: 12000, durMax: 45000, form: 'cat', movement: 'stay', affinity: { calm: 2, droop: 1 } },
    { id: 'cat-stretch', kind: 'cat', cat: 'stretch', triggers: ['idle','click'], minClicks: 5, weight: 0.9, cooldown: 120000, dur: 2600, form: 'cat', movement: 'stay', affinity: { droop: 1, energy: 1 } },
    { id: 'cat-tail-flick', kind: 'cat', cat: 'tail', triggers: ['idle','click'], minClicks: 3, weight: 0.8, cooldown: 60000, dur: 1300, form: 'cat', movement: 'stay', affinity: { agitation: 1 } },
    { id: 'cat-zoomies', kind: 'cat', cat: 'zoomies', triggers: ['idle'], minClicks: 0, weight: 0.7, cooldown: 150000, dur: 2800, form: 'cat', movement: 'dart', affinity: { energy: 3, pace: 2 } },
    { id: 'cat-stare', kind: 'cat', cat: 'stare', triggers: ['idle'], minClicks: 0, weight: 0.7, cooldown: 160000, dur: 4200, form: 'cat', movement: 'stay', affinity: { calm: 1, glitch: 1 } },
    { id: 'cat-knock-toy', kind: 'cat', cat: 'knock', triggers: ['idle'], minClicks: 0, weight: 0.8, cooldown: 110000, dur: 2200, form: 'cat', movement: 'approach-toy', affinity: { energy: 2, agitation: 1 } },
    { id: 'cat-bat-cursor', kind: 'cat', cat: 'bat', triggers: ['idle'], minClicks: 0, weight: 0.9, cooldown: 100000, dur: 2400, form: 'cat', movement: 'pounce-cursor', affinity: { energy: 2, sparkle: 1 } },
    { id: 'cat-ear-twitch', kind: 'cat', cat: 'ear', triggers: ['idle'], minClicks: 0, weight: 1.2, cooldown: 45000, dur: 1600, form: 'cat', movement: 'stay', affinity: { calm: 1, sparkle: 1 } },
    { id: 'cat-sleep-curl', kind: 'cat', cat: 'sleep', triggers: ['idle'], minClicks: 0, weight: 0.7, cooldown: 240000, dur: 7500, durMin: 20000, durMax: 60000, form: 'cat', movement: 'stay', affinity: { droop: 3, calm: 1 } },
    { id: 'trackist-note', kind: 'glyph', glyph: '♪', pages: ['trackist'], triggers: ['click','idle','page'], minClicks: 0, weight: 1.6, cooldown: 45000, dur: 2600, form: 'any', movement: 'stay', affinity: { sparkle: 1 } },
    { id: 'giggle-glitch-burst', kind: 'scatter', pages: ['gigglebitch'], triggers: ['page','click'], minClicks: 0, weight: 1.4, cooldown: 60000, dur: 1500, form: 'any', movement: 'stay', affinity: { glitch: 2 } },
    { id: 'kinesys-waveform', kind: 'shape', shape: 'spiral', pages: ['kinesys'], triggers: ['page','idle'], minClicks: 0, weight: 1.4, cooldown: 75000, dur: 3400, form: 'any', movement: 'stay', affinity: { energy: 1 } },
    { id: 'builder-think', kind: 'constellation', pages: ['gigglebitch','kinesys'], triggers: ['page'], minClicks: 0, weight: 1.2, cooldown: 60000, dur: 3000, form: 'any', movement: 'stay', affinity: { sparkle: 1 } },
    { id: 'explode-teleport', kind: 'explode', outOfCage: true, triggers: ['outclick'], minClicks: 0, weight: 1.5, cooldown: 20000, dur: 3400, form: 'any', movement: 'stay', affinity: { glitch: 2, energy: 1 } },
    { id: 'explode-idle', kind: 'explode', triggers: ['idle'], minClicks: 0, weight: 0.25, cooldown: 0, dur: 3400, form: 'any', movement: 'stay', affinity: { glitch: 2, energy: 1 } },
    { id: 'barrel-roll', kind: 'barrel-roll', outOfCage: true, triggers: ['outclick'], minClicks: 0, weight: 1.3, cooldown: 8000, dur: 1400, form: 'any', movement: 'arc-relative', affinity: { energy: 2 } },
    { id: 'orbit-loop', kind: 'loop', outOfCage: true, triggers: ['outclick'], minClicks: 3, weight: 1.2, cooldown: 12000, dur: 2200, form: 'any', movement: 'arc-relative', affinity: { pace: 2, energy: 1 } },
    { id: 'dive-swoop', kind: 'dive', outOfCage: true, triggers: ['outclick'], minClicks: 3, weight: 1.2, cooldown: 12000, dur: 1800, form: 'any', movement: 'stay', affinity: { energy: 1, agitation: 1 } },
    { id: 'shrink-peek', kind: 'shrink', outOfCage: true, triggers: ['outclick'], minClicks: 5, weight: 1, cooldown: 15000, dur: 1600, form: 'any', movement: 'stay', affinity: { calm: 1, jitter: 1 } },
    { id: 'glyph-rain', kind: 'rain', outOfCage: true, triggers: ['outclick'], minClicks: 8, weight: 1, cooldown: 20000, dur: 2400, form: 'any', movement: 'stay', affinity: { sparkle: 2 } },
    { id: 'split-echo', kind: 'echo', outOfCage: true, triggers: ['outclick'], minClicks: 13, weight: 0.9, cooldown: 20000, dur: 2200, form: 'any', movement: 'stay', affinity: { glitch: 1 } }
  ];
  /* pet-registry:end */
  /* click progression ladder: total clicks (persisted per
     browser) unlock deeper behaviours — progressively
     different interactions over time, oz dec 18. */
  function clickTier(totalClicks) {
    var tiers = [0, 3, 5, 8, 13, 21, 34];
    var tier = 0;
    tiers.forEach(function (n, i) { if (totalClicks >= n) tier = i; });
    return tier;
  }
  function seededRng(seed) {
    var a = (seed >>> 0) || 1;
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  /* weighted sample from the registry. ctx: {trigger, clicks,
     batt, lastRun:{id:ms}, now, exclude, weights:{id:pct},
     alsoInclude:[id]}. deterministic given a seeded rng.
     battery affinity multiplies weight:
     w * (1 + sum(affinity[k] * batt[k])). ctx.weights is
     oz's per-act probability editor (dec 18 19:14):
     multiplier percent on the registry weight, 0 disables.
     alsoInclude force-admits acts past trigger/outOfCage
     scoping (wander pool includes explode-idle) — every
     other gate (clicks, pages, cooldown, exclude, disabled,
     zero weight) still applies. */
  function sampleBehavior(ctx, rng) {
    ctx = ctx || {}; rng = rng || Math.random;
    var now = ctx.now || Date.now();
    var pool = BEHAVIORS.filter(function (b) {
      var forced = ctx.alsoInclude &&
        ctx.alsoInclude.indexOf(b.id) >= 0;
      if (!forced) {
        if (b.triggers.indexOf(ctx.trigger) < 0) return false;
        if (!!b.outOfCage !== !!ctx.outOfCage) return false;
      }
      if ((ctx.clicks || 0) < b.minClicks) return false;
      if (b.pages && b.pages.indexOf(ctx.page) < 0) return false;
      if (ctx.exclude && b.id === ctx.exclude) return false;
      if (ctx.disabled && ctx.disabled.indexOf(b.id) >= 0) return false;
      if (ctx.weights && b.id in ctx.weights &&
          !(Number(ctx.weights[b.id]) > 0)) return false;
      var last = ctx.lastRun && ctx.lastRun[b.id];
      var cooldown = ctx.cooldowns && b.id in ctx.cooldowns
        ? ctx.cooldowns[b.id] : b.cooldown;
      if (last && now - last < cooldown) return false;
      return true;
    });
    if (!pool.length) return null;
    var weights = pool.map(function (b) {
      var w = b.weight;
      if (ctx.weights && b.id in ctx.weights)
        w *= Math.max(0, Number(ctx.weights[b.id]) || 0) / 100;
      w *= formWeight(b, ctx.form || 'cloud');
      if (ctx.batt) for (var k in b.affinity)
        w *= 1 + b.affinity[k] * (ctx.batt[k] || 0);
      return w;
    });
    var total = weights.reduce(function (s, w) { return s + w; }, 0);
    var roll = rng() * total;
    for (var i = 0; i < pool.length; i++) {
      roll -= weights[i];
      if (roll <= 0) return pool[i];
    }
    return pool[pool.length - 1];
  }

  /* forms + movement components (oz dec 19 16:35, desktop
     la.pet parity): form = glyph density silhouette, eye
     holes ride cat head. movement declared per act. */
  var FORM_IDS = ['cloud','cat'];
  var MOVEMENT_IDS = ['stay','arc-cursor','pounce-cursor',
    'approach-retreat-cursor','approach-cursor','approach-toy',
    'approach-home','dart','arc-relative'];
  /* soft sdf edge (oz dec 21 parity): wide falloff band so
     silhouettes dissolve into glyphs at the edge like the
     desktop pet, never a hard filled slab. registry poses
     section carries the shared falloff parameters. */
  function ellipseD(nx,ny,cx,cy,rx,ry){
    var q=Math.sqrt(Math.pow((nx-cx)/rx,2)+Math.pow((ny-cy)/ry,2));
    return clamp01((1-q)*2.1+0.5); }
  function segD(nx,ny,x1,y1,x2,y2,w){
    var vx=x2-x1,vy=y2-y1,L=vx*vx+vy*vy||1;
    var u=clamp(((nx-x1)*vx+(ny-y1)*vy)/L,0,1);
    var d=Math.hypot(nx-(x1+vx*u),ny-(y1+vy*u));
    return clamp01((w-d)*4.5+0.5); }
  function triD(nx,ny,cx,cy,w,h){
    if(ny<cy-h||ny>cy+h) return 0;
    var half=w*(1-Math.abs(ny-cy)/h);
    return clamp01((half-Math.abs(nx-cx))*5+0.5); }
  function catPoseFor(b){
    if(!b) return null;
    var map={rub:'rub',poke:'poke',inspect:'curious',knead:'knead',
      loaf:'loaf',stretch:'stretch',tail:'tail-flick',
      zoomies:'zoomies',stare:'stare',knock:'knock',sleep:'sleep-curl',
      bat:'bat',ear:'ear'};
    if(b.cat) return map[b.cat]||null;
    if(b.kind==='nap') return 'sleep-curl';
    return null; }
  function formDensity(form,nx,ny,pose,phase){
    phase=phase||0;
    if(form!=='cat') return clamp01(1-Math.hypot(nx,ny)/1.05);
    if(pose==='sleep-curl'){
      /* curled cat, not a ring (oz dec 21): thick annulus,
         small hole, head tucked into the ring with ears,
         tail over the nose line. proportions from registry
         poses.sleep-curl, desktop PetForms curl read. */
      var r=Math.hypot(nx,ny+0.02);
      /* inner edge steeper than outer: real hole, soft
         outside dissolve */
      var ring=clamp01((0.21-Math.abs(r-0.44))/
        (r<0.44?0.07:0.14)+0.5);
      var d=Math.max(ring,
        ellipseD(nx,ny,-0.30,-0.10,0.26,0.23),
        triD(nx,ny,-0.46,-0.30,0.13,0.20),
        triD(nx,ny,-0.16,-0.32,0.13,0.20),
        segD(nx,ny,-0.52,0.28,0.18,0.10,0.07));
      return clamp01(d*0.92*(1-0.30*
        clamp01((r-0.55)/0.5))); }
    var bw=0.68,bh=0.42,by=0.34,hx=-0.08,hy=-0.28,hr=0.38;
    var earH=0.34,earHL=0,pawY=0.78,tailTip=1;
    if(pose==='loaf'){bw=0.74;bh=0.36;by=0.42;hy=-0.18;earH=0.26;}
    if(pose==='bat'){hx=-0.16;hy=-0.32;earH=0.38;}
    if(pose==='ear'){earH=0.36;
      earHL=Math.abs(Math.sin(phase*Math.PI*5))*0.22;}
    if(pose==='stretch'){bw=0.86;bh=0.30;by=0.42;hx=-0.38;hy=-0.20;}
    if(pose==='zoomies'){bw=0.84;bh=0.30;by=0.30;hx=-0.42;earH=0.18;}
    if(pose==='rub'){by=0.22;bh=0.46;hx=-0.34;hy=-0.34;}
    if(pose==='curious'||pose==='stare'){earH=0.44;hy=-0.36;}
    if(pose==='knead'){by=0.38;}
    var d=Math.max(ellipseD(nx,ny,0.05,by,bw,bh),
      ellipseD(nx,ny,hx,hy,hr,hr*0.92));
    /* triangle ears on head */
    d=Math.max(d,triD(nx,ny,hx-0.24,hy-hr+0.08,0.20,
      Math.max(0.06,earH-earHL)));
    d=Math.max(d,triD(nx,ny,hx+0.24,hy-hr+0.08,0.20,earH));
    /* tail rising off right hip; loaf wraps front, flick oscillates */
    if(pose==='loaf'){
      d=Math.max(d,segD(nx,ny,0.72,0.55,-0.62,0.72,0.11));
    } else {
      var sway=pose==='tail-flick'?Math.sin(phase*Math.PI*8)*0.22:0;
      d=Math.max(d,segD(nx,ny,0.58,0.48,0.88,-0.05,0.10));
      d=Math.max(d,segD(nx,ny,0.88,-0.05,0.78+sway,-0.62*tailTip,0.09));
    }
    /* front paws; knead alternating lift/press, loaf tucked */
    if(pose!=='loaf'){
      var liftL=pose==='knead'?Math.abs(Math.sin(phase*Math.PI*6))*0.20:0;
      var liftR=pose==='knead'?Math.abs(Math.cos(phase*Math.PI*6))*0.20:0;
      var ext=pose==='stretch'?-0.28:0;
      var raise=(pose==='poke'||pose==='knock')?
        Math.abs(Math.sin(phase*Math.PI*3))*0.34:
        pose==='bat'?
        0.30+Math.abs(Math.sin(phase*Math.PI*4))*0.38:0;
      d=Math.max(d,ellipseD(nx,ny,-0.34+ext,pawY-liftL,0.17,0.12));
      /* bat: raised paw swings out past the body edge so
         the bat reads in silhouette, not inside the body */
      d=Math.max(d,ellipseD(nx,ny,pose==='bat'?0.46:0.02,
        pawY-liftR-raise,0.16,0.12));
    }
    if(pose==='zoomies'){
      /* speed-line streaks behind sprint body */
      for(var i=0;i<3;i++)
        d=Math.max(d,segD(nx,ny,0.55,0.05+i*0.28,1.05,0.05+i*0.28,0.035));
    }
    /* interior ceiling + extremity fade (registry poses
       falloff): glyphs thin toward ears/tail/paws, body
       centre stays densest but never saturates flat. */
    var rr=Math.hypot(nx,ny);
    return clamp01(d*0.88*(1-0.38*clamp01((rr-0.55)/0.5))); }
  function formWeight(b,form){
    if(!b||b.form!=='cat') return 1;
    return form==='cat'?1.6:0.7; }
  function resolveForm(settings,catActive,lingerUntil,autoUntil,now){
    var pref=settings&&settings.formPreference||'auto';
    if(catActive) return 'cat';
    if(pref==='cat') return 'cat';
    if(now<(lingerUntil||0)) return 'cat';
    if(pref==='auto'&&now<(autoUntil||0)) return 'cat';
    return 'cloud'; }
  function movementTarget(movement,ctx){
    ctx=ctx||{}; var p=clamp01(ctx.p||0);
    var anchor=ctx.anchor||{x:0,y:0}, cursor=ctx.cursor||anchor;
    var size=ctx.size||100, view=ctx.view||{w:1000,h:800};
    var dir=ctx.dir||1;
    function mix(a,b,u){return{x:a.x+(b.x-a.x)*u,y:a.y+(b.y-a.y)*u};}
    function clampView(q){return{x:clamp(q.x,size/2+4,Math.max(size/2+4,view.w-size/2-4)),
      y:clamp(q.y,size/2+4,Math.max(size/2+4,view.h-size/2-4))};}
    if(movement==='arc-cursor'){
      var a=p*Math.PI*2;
      return clampView({x:cursor.x+Math.cos(a)*size*0.72,
        y:cursor.y+Math.sin(a)*size*0.52}); }
    if(movement==='pounce-cursor'){
      var stalk=chaseDesired(cursor,view,size);
      var beat=Math.pow(Math.abs(Math.sin(p*Math.PI*3)),3);
      return clampView(mix(stalk,cursor,beat*0.72)); }
    if(movement==='approach-retreat-cursor'){
      var near=chaseDesired(cursor,view,size);
      var u=p<0.4?p/0.4:p<0.7?1:1-(p-0.7)/0.3;
      return clampView(mix(anchor,near,clamp01(u))); }
    if(movement==='approach-cursor')
      return chaseDesired(cursor,view,size);
    if(movement==='approach-toy')
      return clampView(ctx.toy||anchor);
    if(movement==='approach-home')
      return clampView(ctx.home||anchor);
    if(movement==='dart')
      return clampView(ctx.dart||ctx.target||anchor);
    if(movement==='arc-relative'){
      /* lateral travel arc, landing back at anchor */
      return clampView({x:anchor.x+dir*Math.sin(p*Math.PI)*size*1.15,
        y:anchor.y-Math.sin(p*Math.PI)*size*0.55}); }
    return anchor; }
  /* cloud shape masks: nx,ny in -1..1 -> density 0..1.
     shape carries the read, never colour alone. */
  function shapeDensity(shape, nx, ny) {
    var r = Math.sqrt(nx * nx + ny * ny);
    if (shape === 'heart') {
      var x = nx * 1.15, y = -ny * 1.15 + 0.25;
      var q = Math.pow(x * x + y * y - 0.55, 3) - x * x * y * y * y;
      return clamp01(0.5 - q * 2.2);
    }
    if (shape === 'star') {
      var ang = Math.atan2(ny, nx);
      var starR = 0.55 + 0.38 * Math.cos(ang * 5);
      return clamp01((starR - r) * 3 + 0.5);
    }
    if (shape === 'moon') {
      var outer = clamp01((0.85 - r) * 3 + 0.5);
      var cut = Math.sqrt((nx - 0.42) * (nx - 0.42) + (ny + 0.18) * (ny + 0.18));
      return outer * clamp01((cut - 0.62) * 3 + 0.5);
    }
    if (shape === 'spiral') {
      var a2 = Math.atan2(ny, nx);
      var band = Math.abs(((r * 2.6 - a2 / (Math.PI * 2)) % 1 + 1) % 1 - 0.5);
      return clamp01((0.5 - band) * 2.4) * clamp01((1 - r) * 2);
    }
    return clamp01(1 - r);
  }
  function featureFor(theme) { return FEATURES[theme] || FEATURES.hub; }
  function hash(x, y, s) {
    var n = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) +
      Math.imul(s | 0, 974634211);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  }
  /* quantized colour strings, cached: hue/lightness step so the
     glyph sprite cache below actually hits. steps are below
     what the eye catches in a moving glyph field. */
  var colorCache = {};
  function hsl(h, sat, light) {
    h = ((Math.round(h / 6) * 6) % 360 + 360) % 360;
    light = Math.round(light / 4) * 4;
    var k = h + ',' + sat + ',' + light;
    return colorCache[k] || (colorCache[k] =
      'hsl(' + h + ',' + sat + '%,' + light + '%)');
  }
  /* shared audio source registry: every pet on the page
     reads the same analysers. sources, in order: host
     analyser (window.CasuPetAudioAnalyser or
     casu:audio-analyser event), host levels
     (casu:audio-levels {bass,mid,high} — the named
     fallback for cross-origin player/stream audio the
     page cannot analyse itself), same-page media via
     captureStream (playback untouched), then
     MediaElementSource for same-origin/CORS media only
     (never hijack cross-origin media: rerouting it
     through webaudio can silence it). no safe source =
     neutral pet, never fake levels. */
  var audioShared = global.__casuPetAudio ||
    (global.__casuPetAudio = { ctx: null, analysers: [],
      attempted: typeof WeakSet !== 'undefined' ? new WeakSet() : null,
      levels: null, levelsAt: 0, source: 'none' });
  function audioCtx() {
    if (audioShared.ctx) return audioShared.ctx;
    var AC = global.AudioContext || global.webkitAudioContext;
    if (!AC) return null;
    try { audioShared.ctx = new AC(); } catch (e) { return null; }
    return audioShared.ctx;
  }
  function addAnalyser(an, source) {
    if (!an || audioShared.analysers.indexOf(an) >= 0) return;
    audioShared.analysers.push(an);
    audioShared.source = source;
  }
  function mediaSafe(el) {
    var src = el.currentSrc || el.src || '';
    if (!src || /^(blob:|data:)/.test(src)) return true;
    if (el.crossOrigin) return true;
    try { return new URL(src, global.location.href).origin ===
      global.location.origin; } catch (e) { return false; }
  }
  function attachMedia(el) {
    if (!el || el.dataset && el.dataset.petAudio === 'off') return;
    if (audioShared.attempted && audioShared.attempted.has(el)) return;
    if (audioShared.attempted) audioShared.attempted.add(el);
    if (!mediaSafe(el)) return; /* fallback: host levels */
    var ctx = audioCtx(); if (!ctx) return;
    if (ctx.resume) ctx.resume().catch(function () {});
    try {
      var stream = el.captureStream && el.captureStream();
      if (stream && stream.getAudioTracks &&
          stream.getAudioTracks().length) {
        var an1 = ctx.createAnalyser(); an1.fftSize = 2048;
        ctx.createMediaStreamSource(stream).connect(an1);
        addAnalyser(an1, 'capture'); return;
      }
    } catch (e) {}
    try {
      var an2 = ctx.createAnalyser(); an2.fftSize = 2048;
      var srcNode = ctx.createMediaElementSource(el);
      srcNode.connect(an2); an2.connect(ctx.destination);
      addAnalyser(an2, 'element');
    } catch (e) {}
  }
  function scanAudioMedia() {
    if (typeof document === 'undefined' || !document.querySelectorAll) return;
    if (global.CasuPetAudioAnalyser)
      addAnalyser(global.CasuPetAudioAnalyser, 'host');
    var els = document.querySelectorAll('audio,video');
    for (var i = 0; i < els.length; i++)
      if (!els[i].paused && !els[i].muted) attachMedia(els[i]);
  }
  if (typeof document !== 'undefined' && document.addEventListener &&
      !audioShared.wired) {
    audioShared.wired = true;
    document.addEventListener('play', function (ev) {
      if (ev.target && /^(AUDIO|VIDEO)$/.test(ev.target.tagName || ''))
        attachMedia(ev.target);
    }, true);
    document.addEventListener('casu:audio-analyser', function (ev) {
      addAnalyser(ev.detail && ev.detail.analyser, 'host');
    });
    document.addEventListener('casu:audio-levels', function (ev) {
      var d = ev.detail || {};
      audioShared.levels = { bass: clamp01(d.bass || 0),
        mid: clamp01(d.mid || 0), high: clamp01(d.high || 0) };
      audioShared.levelsAt = Date.now();
      if (!audioShared.analysers.length) audioShared.source = 'levels';
    });
  }
  function readAudioBands() {
    var best = null;
    audioShared.analysers.forEach(function (an) {
      try {
        var data = new Uint8Array(an.frequencyBinCount);
        an.getByteFrequencyData(data);
        var b = audioBands(data,
          an.context && an.context.sampleRate);
        if (!best || b.bass + b.mid + b.high >
            best.bass + best.mid + best.high) best = b;
      } catch (e) {}
    });
    if (best && best.bass + best.mid + best.high > 0.01) return best;
    if (audioShared.levels && Date.now() - audioShared.levelsAt < 1500)
      return audioShared.levels;
    return best || { bass: 0, mid: 0, high: 0 };
  }
  function mount(pet, opts) {
    opts = opts || {};
    if (!pet || !pet.getContext) return null;
    var ctx = pet.getContext('2d');
    if (!ctx) return null;
    var W = pet.width, H = pet.height, t = 0, poke = 0;
    var pokes = [], scatter = 0, scars = 0;
    var gazeX = 0, gazeY = 0, gazeAt = 0, eyeX = 0, eyeY = 0;
    var baseCols = opts.cols || 44;
    var still = global.matchMedia &&
      global.matchMedia('(prefers-reduced-motion: reduce)').matches;
    /* toy: per-theme object he plays with (oz dec 16 20:22).
       drag/throw it; gaze follows it while it moves. */
    var toy = { x: 0.78, y: 0.72, vx: 0, vy: 0, drag: false,
      lastX: 0, lastY: 0, lastT: 0, moved: 0 };
    /* toy out of container (oz dec 19 14:47): follows him
       on scroll/chase/wander/follow as its own small fixed
       canvas — drag/throw it, he chases/catches/carries it,
       it shrinks while out. desktop parity slice. */
    var toyOut = null;
    /* guide hooks (oz dec 16 20:23, future): pet will be the face
       of a site assistant/guide. states + caption surface exist
       now, unused by any assistant in this pass. */
    var guideState = 'idle';
    var batt = Object.assign({}, NEUTRAL_BATTERY);
    /* living behaviours runtime: one act at a time, sampled
       from BEHAVIORS. act = {b, start, x, y} target for chase.
       totalClicks persisted — progression over time. */
    var act = null, actStack = [], lastRun = {}, lastActId = null;
    var lastMouse = null; /* chase target, live (oz dec 18) */
    var totalClicks = 0, lastInteract = Date.now();
    try { totalClicks = parseInt(localStorage.getItem('tacitus-pet-clicks') || '0', 10) || 0; } catch (e) {}
    var petSettings = readPetSettings();
    var audioFx = Object.assign({}, NEUTRAL_AUDIO);
    var audioPrev = { bass: 0, mid: 0, high: 0 };
    var audioSmooth = { bass: 0, mid: 0, high: 0 };
    pet.dataset.petAudio = audioShared.source;
    if (!still) { scanAudioMedia();
      if (typeof setInterval !== 'undefined')
        setInterval(scanAudioMedia, 3000); }
    pet.dataset.petChaseMode = petSettings.chaseMode;
    pet.dataset.petGlyphPalette = petSettings.glyphPalette;
    /* form state: blend 0 cloud -> 1 cat, ~0.8s morph;
       cat acts morph first + linger (formLingerSecs);
       auto occasionally sampled cat stretches. */
    var formBlend = petSettings.formPreference === 'cat' ? 1 : 0;
    var formLingerUntil = 0, formAutoUntil = 0;
    var formNextAuto = Date.now() + 90000;
    pet.dataset.petForm = formBlend > 0.5 ? 'cat' : 'cloud';
    function currentFormName() {
      var catActive = activeActs().some(function (a) {
        return a.b.form === 'cat'; });
      return resolveForm(petSettings, catActive,
        formLingerUntil, formAutoUntil, Date.now()); }
    function cursorDirSign() { return gazeX >= 0 ? 1 : -1; }
    function morphForAct(b) {
      if (b && b.form === 'cat') {
        var linger = petSettings.formPreference === 'cloud'
          ? 0 : petSettings.formLingerSecs;
        formLingerUntil = Date.now() + (b.dur || 0) +
          linger * 1000;
      } }
    /* last rendered frame's glyphs (char + canvas pos +
       colour + size): explode-teleport bursts THESE, not
       invented particles (oz dec 18 15:01). */
    var lastGlyphs = [], lastGlyphZoom = 1;
    /* one pet per page leaves its container: first mounted pet
       claims float rights (hub hero, not the rec-pet miniature;
       dashboard pet; global corner pet when alone). */
    var canFloat = opts.float !== false &&
      !(typeof document !== 'undefined' && document.querySelector &&
        document.querySelector('[data-pet-float-primary]'));
    if (canFloat) pet.dataset.petFloatPrimary = '1';
    function applyPetSetting(key, value) {
      var merged = Object.assign({}, petSettings);
      merged[key] = value;
      petSettings = normalizePetSettings(merged);
      pet.dataset.petChaseMode = petSettings.chaseMode;
      pet.dataset.petGlyphPalette = petSettings.glyphPalette;
      pet.dataset.petFormPreference = petSettings.formPreference;
      if (still) { draw(); return; }
      if (!canFloat) return;
      if (petSettings.chaseMode === 'follow' ||
          petSettings.chaseMode === 'wander') {
        startPersistent(petSettings.chaseMode);
      } else if (floatState &&
          (floatState.mode === 'follow' ||
           floatState.mode === 'wander')) {
        returnHome();
      }
      if (petSettings.chaseMode === 'off' && act &&
          act.b.id === 'zoom-chase') {
        act = null; pet.dataset.petAct = ''; returnHome();
      }
      if ((!petSettings.scrollFollow ||
           petSettings.scrollIntensity <= 0) && act &&
          act.b.id === 'scroll-follow') {
        act = null; pet.dataset.petAct = ''; returnHome();
      }
    }
    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('casu:component-setting',
        function (ev) {
          var d = ev && ev.detail;
          if (!d || d.component !== 'pet') return;
          if (d.key in PET_SETTINGS_DEFAULTS)
            applyPetSetting(d.key, d.value);
          else if (d.key === 'zoomChase')
            applyPetSetting('chaseMode',
              d.value ? 'sometimes' : 'off');
        });
      // registry interlink: theme change -> pet reaction.
      document.addEventListener('casu:theme-change', function () {
        if (!still && !act &&
            petSettings.chaseMode !== 'follow' &&
            petSettings.chaseMode !== 'wander')
          sampleAndStart('page');
        else if (!still && floatState &&
            floatState.mode === 'wander')
          wanderPlay(); /* theme change: he reacts out there */
      });
    }
    function actProgress() {
      var now = Date.now();
      actStack = actStack.filter(function (a) {
        return now - a.start < (a.dur || a.b.dur); });
      pet.dataset.petActStack = actStack.map(function (a) {
        return a.b.id; }).join(',');
      if (!act) return 0;
      var p = (now - act.start) / (act.dur || act.b.dur);
      if (p >= 1) {
        act = actStack.shift() || null;
        pet.dataset.petAct = act ? act.b.id : '';
        return act ? actProgress() : 0;
      }
      return p;
    }
    /* act stacking (oz dec 19 14:47, desktop parity): up to
       three visual acts compose; float/explode acts never
       stack (one body, one trajectory). */
    function activeActs() {
      actProgress();
      var list = act ? [act].concat(actStack) : actStack.slice();
      if (outAct && outProgress() > 0) list.push(outAct);
      return list;
    }
    function actEnvelope() {
      var p = actProgress();
      return p ? Math.sin(p * Math.PI) : 0;
    }
    function isFloatKind(b) {
      return b && (b.kind === 'chase' || b.kind === 'scroll' ||
        b.kind === 'comet' || b.kind === 'explode');
    }
    function startAct(b, target, trigger) {
      if (!b) return null;
      /* action editor zero = disabled, guaranteed paths too;
         explicit manual api call still wins */
      if (trigger !== 'manual' &&
          petSettings.actionWeights[b.id] === 0) return null;
      if (disabledBehaviors(petSettings).indexOf(b.id) >= 0)
        return null;
      if (isFloatKind(b) && (still || !canFloat)) return null;
      /* probability gate (oz dec 18 14:22): sometimes mode rolls
         chaseProbability per eligible trigger. manual
         doBehavior and pre-gated sampled acts skip the roll. */
      if (b.id === 'zoom-chase' && trigger !== 'manual' &&
          trigger !== 'sampled' &&
          Math.random() * 100 >= petSettings.chaseProbability)
        return null;
      var dur = b.dur;
      /* ranged duration (registry durMinMs/durMaxMs, desktop
         DurRange parity): loaf/sleep/nap settle long. */
      if (b.durMin && b.durMax && b.durMax > b.durMin)
        dur = Math.round(b.durMin +
          Math.random() * (b.durMax - b.durMin));
      if (b.kind === 'chase' || b.kind === 'comet')
        dur = Math.round(b.dur * 100 / petSettings.chaseSpeed);
      var entry = { b: b, start: Date.now(), dur: dur,
        x: target && target.x, y: target && target.y };
      actProgress();
      if (act && !isFloatKind(b) && !isFloatKind(act.b) &&
          actStack.length < 2 &&
          activeActs().every(function (a) {
            return a.b.id !== b.id; })) {
        actStack.push(entry);
      } else {
        if (isFloatKind(b)) actStack = [];
        act = entry;
      }
      pet.dataset.petActStack = actStack.map(function (a) {
        return a.b.id; }).join(',');
      lastRun[b.id] = act.start; lastActId = b.id;
      morphForAct(b);
      entry.anchor = floatState ? { x: floatState.pos.x,
        y: floatState.pos.y } : null;
      pet.dataset.petAct = b.id;
      if (b.kind === 'scatter') { scatter = 90;
        scars = Math.min(12, scars + 1);
        try { localStorage.setItem('tacitus-pet-scars', String(scars)); } catch (e) {} }
      if ((b.kind === 'toy' || b.cat === 'knock') && !still) {
        if (floatState && toyOut) knockToyOut();
        else {
          toy.vx = (Math.random() < 0.5 ? -1 : 1) *
            (0.02 + Math.random() * 0.025);
          toy.vy = -0.028 - Math.random() * 0.014;
        }
      }
      if (b.cat === 'zoomies' && floatState)
        floatState.vel.x += (Math.random() < 0.5 ? -16 : 16);
      if (isFloatKind(b)) startFloat(b, target, 'act');
      else if (b.form === 'cat' && b.movement !== 'stay' &&
          !still && canFloat && !floatState)
        startFloat(b, target, 'act');
      /* idle self-explode: leaves home, bursts, reassembles
         elsewhere, then floats back as the act expires */
      if (b.kind === 'explode' && floatState) startOutAct(b);
      if (still) draw();
      return b;
    }
    function sampleAndStart(trigger, target) {
      actProgress();
      if (act && (isFloatKind(act.b) || actStack.length >= 2))
        return null;
      if (floatState && floatState.mode === 'follow' &&
          trigger !== 'idle') return null;
      var ctx = { trigger: trigger,
        clicks: totalClicks, batt: batt, lastRun: lastRun,
        page: pet.dataset.petPage || opts.page,
        disabled: disabledBehaviors(petSettings).concat(
          activeActs().map(function (a) { return a.b.id; })),
        cooldowns: { 'zoom-chase':
          petSettings.chaseCooldownSec * 1000 },
        weights: petSettings.actionWeights, form: currentFormName(),
        exclude: lastActId };
      var b = sampleBehavior(ctx);
      /* chase sampled but probability roll fails: resample
         without it so the moment still gets an act. */
      if (b && b.id === 'zoom-chase' &&
          Math.random() * 100 >= petSettings.chaseProbability) {
        ctx.disabled = ctx.disabled.concat('zoom-chase');
        b = sampleBehavior(ctx);
        return startAct(b, target, 'sampled');
      }
      return startAct(b, target, 'sampled');
    }
    /* free-float (oz dec 18 14:22): the actual pet element
       leaves its container and floats around the viewport —
       no overlay copy. a placeholder holds his exact layout
       slot (no jump, empty home visible), he is
       pointer-events:none while out (never blocks content),
       canvas background goes transparent so the glyph cloud
       itself floats, and he springs home when the act ends,
       the mode is switched off, or always-follow is toggled
       away. reduced-motion: never floats. */
    var floatState = null;
    function floatDisplaySize() {
      if (!floatState) return 96;
      return floatState.homeW * floatState.scale;
    }
    function floatTargetScale() {
      var base = clamp(floatState.homeW * 0.82, 76, 156) /
        floatState.homeW;
      return clamp(base * petSettings.floatSize / 100, 0.25, 1.6);
    }
    function homeCenter() {
      var el = floatState && floatState.placeholder
        ? floatState.placeholder : pet;
      var r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }
    function startPersistent(mode) {
      if (still || !canFloat) return;
      var chase = BEHAVIORS.filter(function (b) {
        return b.id === 'zoom-chase'; })[0];
      startFloat(chase, lastMouse, mode);
      if (floatState) {
        floatState.wanderKind = null;
        floatState.wanderUntil = 0;
        floatState.wanderTarget = null;
      }
      pet.dataset.petFloating = mode;
    }
    /* wander play (oz dec 18 15:15): sample an out-of-cage
       act while roaming — he plays with the page/cursor
       when he chooses. explode-idle rides the same pool at
       its low registry weight (oz dec 18 19:14: no separate
       rare roll, no long cooldown — weighted like
       everything else, could land any roll). */
    var CAT_IDS = BEHAVIORS.filter(function (b) {
      return b.kind === 'cat'; }).map(function (b) { return b.id; });
    function outPlay() {
      if (!floatState || outAct) return null;
      var b = sampleBehavior({ trigger: 'outclick',
        clicks: totalClicks, batt: batt, lastRun: lastRun,
        page: pet.dataset.petPage || opts.page,
        outOfCage: true, exclude: lastActId,
        weights: petSettings.actionWeights, form: currentFormName(),
        alsoInclude: ['explode-idle'].concat(CAT_IDS),
        disabled: ['explode-teleport'].concat(
          activeActs().map(function (a) { return a.b.id; })) });
      if (!b) return null;
      /* cat acts compose in the act stack while out; the
         out-of-cage trajectory acts keep outAct */
      return b.kind === 'cat' ? startAct(b, lastMouse, 'sampled')
        : startOutAct(b);
    }
    function wanderPlay() {
      if (!floatState || floatState.mode !== 'wander')
        return null;
      return outPlay();
    }
    function startFloat(b, target, mode) {
      if (typeof document === 'undefined' || still || !canFloat)
        return;
      if (floatState) {
        /* already out: retarget / convert, never stack */
        floatState.b = b; floatState.mode = mode;
        floatState.start = Date.now();
        floatState.dur = act && act.dur ? act.dur : b.dur;
        floatState.returning = false;
        if (target) floatState.target = target;
        pet.dataset.petFloating = mode;
        return;
      }
      var r = pet.getBoundingClientRect();
      if (!r.width || !pet.parentNode) return;
      var cs = null;
      try { cs = window.getComputedStyle(pet); } catch (e) {}
      var placeholder = document.createElement('div');
      placeholder.setAttribute('aria-hidden', 'true');
      placeholder.dataset.petPlaceholder = '1';
      placeholder.style.cssText =
        'width:' + r.width + 'px;height:' + r.height + 'px;' +
        'display:' + (cs && cs.display !== 'inline'
          ? cs.display : 'block') + ';' +
        'margin:' + (cs ? cs.margin : '0') + ';' +
        'box-sizing:border-box;border:1px dashed currentColor;' +
        'border-radius:12px;opacity:.3;pointer-events:none' +
        /* fixed/absolute home (global corner pet): placeholder
           takes the same spot so nothing reflows. */
        (cs && (cs.position === 'fixed' ||
                cs.position === 'absolute')
          ? ';position:' + cs.position + ';left:' + cs.left +
            ';right:' + cs.right + ';top:' + cs.top +
            ';bottom:' + cs.bottom + ';z-index:' +
            (cs.zIndex === 'auto' ? '9997' : cs.zIndex)
          : '');
      pet.parentNode.insertBefore(placeholder, pet);
      floatState = {
        b: b, mode: mode, start: Date.now(),
        dur: act && act.dur ? act.dur : b.dur,
        target: target || null, placeholder: placeholder,
        homeW: r.width, homeH: r.height,
        pos: { x: r.left + r.width / 2, y: r.top + r.height / 2 },
        vel: { x: 0, y: -2 }, scale: 1, returning: false,
        returnStart: 0, lastFrame: 0, raf: 0,
        origStyle: pet.getAttribute('style'),
        origTabIndex: pet.getAttribute('tabindex'),
        origAriaHidden: pet.getAttribute('aria-hidden') };
      document.body.appendChild(pet);
      pet.style.cssText =
        'position:fixed;left:0;top:0;margin:0;padding:0;' +
        'z-index:9999;' +
        'width:' + r.width + 'px;height:' + r.height + 'px;' +
        'pointer-events:auto;background:transparent;' +
        'transform-origin:center;opacity:.97;cursor:default;' +
        /* glyph cloud only (oz dec 18 14:43): no container
           rectangle dragging along — kill host card chrome
           (border/shadow/radius/filter) the stylesheet would
           otherwise keep on the element while he floats. */
        'border:none;outline:none;box-shadow:none;' +
        'border-radius:0;filter:none';
      pet.style.setProperty('pointer-events', 'auto', 'important');
      pet.style.setProperty('cursor', 'pointer', 'important');
      pet.style.setProperty('background', 'transparent', 'important');
      pet.style.setProperty('position', 'fixed', 'important');
      pet.style.setProperty('border', 'none', 'important');
      pet.style.setProperty('box-shadow', 'none', 'important');
      pet.style.setProperty('border-radius', '0', 'important');
      pet.style.setProperty('filter', 'none', 'important');
      pet.setAttribute('aria-hidden', 'true');
      pet.setAttribute('tabindex', '-1');
      pet.dataset.petFloating = mode;
      spawnToyOut();
      floatState.raf = requestAnimationFrame(floatFrame);
    }

    /* out-of-cage click acts (oz dec 18 14:44): clicking him
       while chasing/floating samples the outOfCage registry
       set. pointer-events auto on his body only — page stays
       clickable everywhere else. */
    var outAct = null;
    function outProgress() {
      if (!outAct) return 0;
      var p = (Date.now() - outAct.start) / outAct.b.dur;
      /* explode ends via its particle onDone (same-frame
         body restore, no fade): never expire it here, or
         the body would show over still-flying glyphs. */
      if (outAct.b.kind === 'explode')
        return Math.min(p, 0.999);
      if (p >= 1) { outAct = null; pet.dataset.petOutAct = '';
        pet.style.opacity = '.97'; return 0; }
      return p;
    }
    function isExploding() {
      return !!(outAct && outAct.b.kind === 'explode' &&
        outAct.burst);
    }
    function spawnGlyphParticles(from, to, kind) {
      if (typeof document === 'undefined' || !document.body) return;
      var box = document.createElement('div');
      box.setAttribute('aria-hidden', 'true');
      box.style.cssText = 'position:fixed;inset:0;z-index:9998;' +
        'pointer-events:none;overflow:hidden';
      document.body.appendChild(box);
      var ramp = paletteRamp(petSettings, feat.glyphs)
        .replace(/ /g, '') || '*#@';
      for (var i = 0; i < 90; i++) {
        var sp = document.createElement('span');
        sp.textContent = ramp[Math.floor(Math.random() * ramp.length)];
        sp.style.cssText = 'position:absolute;left:0;top:0;' +
          'font:bold ' + (10 + Math.random() * 16) + 'px ui-monospace,monospace;' +
          'color:' + colorFor(i, i * 3, 0.85, baseCols) +
          ';pointer-events:none;will-change:transform,opacity';
        box.appendChild(sp);
        var sx = from.x + (Math.random() - 0.5) * 70;
        var sy = from.y + (Math.random() - 0.5) * 70;
        var mx = kind === 'rain' ? sx + (Math.random() - 0.5) * 160
          : Math.random() * window.innerWidth;
        var my = kind === 'rain' ? window.innerHeight + 30
          : Math.random() * window.innerHeight;
        var tx = to ? to.x + (Math.random() - 0.5) * 60 : mx;
        var ty = to ? to.y + (Math.random() - 0.5) * 60 : my;
        var delay = Math.random() * 500; /* progressive */
        if (sp.animate) sp.animate([
          { transform: 'translate(' + sx + 'px,' + sy + 'px)', opacity: 1 },
          { transform: 'translate(' + mx + 'px,' + my + 'px) rotate(' +
              (Math.random() * 540 - 270) + 'deg)', opacity: 0.9, offset: 0.55 },
          { transform: 'translate(' + tx + 'px,' + ty + 'px)', opacity: to ? 0 : 0 }
        ], { duration: 2100, delay: delay, easing: 'cubic-bezier(.2,.7,.3,1)',
             fill: 'forwards' });
      }
      setTimeout(function () { box.remove(); }, 3000);
    }
    /* explode renderer (oz dec 18 15:01): the glyphs he is
       made of, captured from the last frame, burst out and
       reassemble at the destination — they ARE him, so
       there is no fade anywhere: first particle frame is
       drawn synchronously at detonation (identical to the
       body frame it replaces), the body stays hidden the
       whole act, a final frame of fully reassembled
       glyphs paints, then onDone restores the body at
       that exact place and removes this canvas in the
       same tick, before paint. */
    var explodeCleanup = null;
    function spawnExplodeParticles(from, dest, glyphs, durMs,
        onDone) {
      if (typeof document === 'undefined' || !document.body) {
        if (onDone) onDone();
        return;
      }
      if (explodeCleanup) explodeCleanup();
      var view = { w: window.innerWidth, h: window.innerHeight };
      var dpr = Math.min(2, window.devicePixelRatio || 1);
      var cv = document.createElement('canvas');
      cv.setAttribute('aria-hidden', 'true');
      cv.width = Math.round(view.w * dpr);
      cv.height = Math.round(view.h * dpr);
      cv.style.cssText = 'position:fixed;inset:0;width:100%;' +
        'height:100%;z-index:9998;pointer-events:none';
      document.body.appendChild(cv);
      var c2 = cv.getContext('2d');
      c2.scale(dpr, dpr);
      c2.textAlign = 'center';
      c2.textBaseline = 'middle';
      var parts = explodePlan(from, dest, view, glyphs,
        Math.random);
      var start = Date.now(), last = start, raf = 0,
        dead = false, finalPainted = false;
      explodeCleanup = function () {
        dead = true;
        if (raf) cancelAnimationFrame(raf);
        if (cv.parentNode) cv.parentNode.removeChild(cv);
        explodeCleanup = null;
      };
      function paint() {
        c2.clearRect(0, 0, view.w, view.h);
        for (var j = 0; j < parts.length; j++) {
          var p = parts[j];
          c2.save();
          c2.translate(p.x, p.y);
          c2.rotate(p.rot);
          c2.font = 'bold ' + Math.max(6, Math.round(p.fontPx)) +
            "px ui-monospace, 'SF Mono', Menlo, Consolas, monospace";
          c2.fillStyle = p.col;
          drawGlyph(c2, p.ch, 0, 0, p.fontPx);
          c2.restore();
        }
      }
      function frame() {
        if (dead) return;
        var now = Date.now();
        var t = (now - start) / 1000;
        var dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        if (t * 1000 >= durMs) {
          if (!finalPainted) {
            /* pin every glyph to its slot and paint the
               reassembled pet for one real frame */
            parts.forEach(function (p) {
              p.landed = true; p.x = p.slot.x; p.y = p.slot.y;
              p.rot = 0;
            });
            paint();
            finalPainted = true;
            raf = requestAnimationFrame(frame);
            return;
          }
          var done = onDone;
          if (explodeCleanup) explodeCleanup();
          if (done) done();
          return;
        }
        var steps = Math.max(1, Math.ceil(dt / 0.008));
        for (var s = 0; s < steps; s++)
          for (var i = 0; i < parts.length; i++)
            explodeStep(parts[i], t, dt / steps, view);
        paint();
        raf = requestAnimationFrame(frame);
      }
      paint(); /* detonation frame = the frame he was */
      raf = requestAnimationFrame(frame);
    }
    /* his actual glyphs in viewport space (oz dec 18
       15:01): map the last frame's captured canvas glyphs
       through float zoom, element scale and current tilt,
       as offsets from his centre. explode bursts these
       and reassembles these. */
    function captureGlyphs() {
      if (!lastGlyphs.length) draw(0);
      var st = floatState;
      var sx = st.homeW / W * st.scale * lastGlyphZoom;
      var sy = st.homeH / H * st.scale * lastGlyphZoom;
      var tilt = st.lastTilt || 0;
      var cosT = Math.cos(tilt), sinT = Math.sin(tilt);
      return lastGlyphs.map(function (g) {
        var ox = (g.x - W / 2) * sx, oy = (g.y - H / 2) * sy;
        return { ch: g.ch, col: g.col,
          fontPx: g.fontPx * sx,
          dx: ox * cosT - oy * sinT,
          dy: ox * sinT + oy * cosT };
      });
    }
    /* glyph emission trail (oz dec 18 15:02): fast movement
       sheds glyphs opposite the direction of travel — a
       jet stream with gravity, culled leaving the
       viewport, hard particle cap, intensity setting,
       never under reduced-motion (he never floats there).
       stepped from floatFrame; canvas exists only while
       particles live. */
    var emission = { parts: [], acc: 0, cv: null, c2: null,
      rects: [], rectsAt: 0, wobbles: {}, nextRectId: 0 };
    /* pane collision rects (oz dec 18 15:19): sampled
       throttled (600ms), capped (scan 120, keep 32), only
       while physics on + particles/pet out. perf guard:
       no layout reads per frame. */
    function samplePhysicsRects(view) {
      var now = Date.now();
      if (now - emission.rectsAt < 600) return emission.rects;
      emission.rectsAt = now;
      if (petSettings.glyphPhysics === 'off' ||
          typeof document === 'undefined' ||
          !document.querySelectorAll) {
        emission.rects = []; return emission.rects;
      }
      /* every page region first-class (oz dec 19 00:49):
         dashboard .topbar + header.intro above main, hub
         header.hero panels/stats/recursion, cards below —
         selectPhysicsRects drops any wrapper containing a
         smaller candidate, so each element is its own
         physics area, never the whole page/header. */
      var nodes = document.querySelectorAll(PHYSICS_SELECTOR);
      var out = [], seen = [];
      for (var i = 0; i < nodes.length && seen.length < 220; i++) {
        var el = nodes[i];
        if (el === pet || seen.indexOf(el) >= 0) continue;
        seen.push(el);
        if (el.dataset && (el.dataset.petPlaceholder ||
            el.dataset.casuSelector !== undefined)) continue;
        if (el.contains && el.contains(pet)) continue;
        var r = el.getBoundingClientRect();
        /* topbar/toolbar rows are short: 36px floor so
           above-main chrome counts, not just tall cards */
        if (r.width < 72 || r.height < 36) continue;
        if (r.bottom < 0 || r.top > view.h ||
            r.right < 0 || r.left > view.w) continue;
        /* stable per-element id: wobble state must follow
           the card across resamples, not the scan index */
        if (!el.__casuPhysicsId)
          el.__casuPhysicsId = ++emission.nextRectId;
        out.push({ id: el.__casuPhysicsId, el: el,
          x: r.left, y: r.top, w: r.width, h: r.height });
      }
      emission.rects = selectPhysicsRects(out, 64);
      return emission.rects;
    }
    /* bendy per-card wobble (full physics, oz dec 18
       23:37): each card its own state + spring; a hard hit
       bends that card around the impact point (skew/scale/
       rotate, elastic overshoot) instead of shaking the
       page. rooted, capped, original transform/origin
       restored; own-transform elements skipped; max 16. */
    function wobbleImpulse(hit) {
      if (petSettings.glyphPhysics !== 'full' ||
          !hit || hit.impact < 140) return;
      var rect = emission.rects.filter(function (b) {
        return b.id === hit.id; })[0];
      if (!rect || !rect.el) return;
      var w = emission.wobbles[hit.id];
      if (!w) {
        if (Object.keys(emission.wobbles).length >= 16) return;
        var cs = null;
        try { cs = window.getComputedStyle(rect.el); } catch (e) {}
        if (cs && cs.transform && cs.transform !== 'none') return;
        w = emission.wobbles[hit.id] = { el: rect.el,
          orig: rect.el.style.transform || '',
          origOrigin: rect.el.style.transformOrigin || '',
          st: wobbleState(), raf: 0, last: 0 };
      }
      wobbleImpulseState(w.st, hit, rect);
      w.el.style.transformOrigin =
        w.st.ox.toFixed(1) + '% ' + w.st.oy.toFixed(1) + '%';
      if (!w.raf) {
        w.last = performance.now();
        w.raf = requestAnimationFrame(function () {
          wobbleTick(hit.id); });
      }
    }
    function wobbleTick(id) {
      var w = emission.wobbles[id];
      if (!w) return;
      w.raf = 0;
      var now = performance.now();
      var energy = wobbleStep(w.st, (now - w.last) / 1000);
      w.last = now;
      if (energy < 0.004) {
        w.el.style.transform = w.orig;
        w.el.style.transformOrigin = w.origOrigin;
        delete emission.wobbles[id];
        return;
      }
      w.el.style.transformOrigin =
        w.st.ox.toFixed(1) + '% ' + w.st.oy.toFixed(1) + '%';
      w.el.style.transform = wobbleTransform(w.st);
      w.raf = requestAnimationFrame(function () {
        wobbleTick(id); });
    }
    function clearWobbles() {
      Object.keys(emission.wobbles).forEach(function (id) {
        var w = emission.wobbles[id];
        if (w.raf) cancelAnimationFrame(w.raf);
        w.el.style.transform = w.orig;
        w.el.style.transformOrigin = w.origOrigin;
      });
      emission.wobbles = {};
    }
    function emissionFrame(dtSec) {
      var st = floatState;
      var view = { w: window.innerWidth, h: window.innerHeight };
      if (st && !still && !isExploding()) {
        var speed = Math.hypot(st.vel.x, st.vel.y);
        var rate = emissionRate(speed, petSettings.glyphEmission,
          dtSec * 1000, petSettings.glyphEmissionThreshold);
        emission.acc += rate * dtSec;
        var ramp = paletteRamp(petSettings, feat.glyphs)
          .replace(/ /g, '') || '*#@';
        var size = floatDisplaySize();
        while (emission.acc >= 1 &&
               emission.parts.length < EMISSION_CAP) {
          emission.acc -= 1;
          var ux = speed ? st.vel.x / speed : 0;
          var uy = speed ? st.vel.y / speed : 0;
          var spread = (Math.random() - 0.5) * 0.9;
          var cosS = Math.cos(spread), sinS = Math.sin(spread);
          /* jet velocity: opposite travel, ~40% of his
             speed (vel is px/frame -> px/s), plus jitter */
          var jet = speed * 60 * (0.30 + Math.random() * 0.25);
          var sx = st.pos.x - ux * size * 0.30 +
            (Math.random() - 0.5) * size * 0.22;
          var sy = st.pos.y + (st.lastBob || 0) -
            uy * size * 0.30 +
            (Math.random() - 0.5) * size * 0.22;
          /* pet over a pane: glyphs pass through THAT pane
             (he is above it) until they exit; outside a
             pane, every pane bounces */
          var passId = null, passArea = Infinity;
          samplePhysicsRects(view).forEach(function (b) {
            if (sx > b.x && sx < b.x + b.w &&
                sy > b.y && sy < b.y + b.h &&
                b.w * b.h < passArea) {
              passArea = b.w * b.h; passId = b.id;
            }
          });
          emission.parts.push({
            x: sx, y: sy, passId: passId,
            vx: (-ux * cosS + uy * sinS) * jet +
              (Math.random() - 0.5) * 40,
            vy: (-uy * cosS - ux * sinS) * jet +
              (Math.random() - 0.5) * 40,
            ch: ramp[Math.floor(Math.random() * ramp.length)],
            col: colorFor(Math.floor(Math.random() * baseCols),
              Math.floor(Math.random() * baseCols), 0.8, baseCols),
            fontPx: 9 + Math.random() * 13,
            rot: 0, spin: (Math.random() - 0.5) * 7,
            life: 0.65 + Math.random() * 0.45 });
        }
        if (emission.acc > 2) emission.acc = 2;
      }
      if (!emission.parts.length) {
        if (emission.cv) {
          emission.cv.remove(); emission.cv = null;
          emission.c2 = null;
        }
        return;
      }
      var physRects = samplePhysicsRects(view);
      emission.parts = emission.parts.filter(function (p) {
        var alive = emissionStep(p, dtSec, view, physRects,
          petSettings.glyphPhysics);
        if (alive && p.hit) wobbleImpulse(p.hit);
        return alive;
      });
      if (!emission.cv) {
        var dpr = Math.min(1.25, window.devicePixelRatio || 1);
        emission.cv = document.createElement('canvas');
        emission.cv.setAttribute('aria-hidden', 'true');
        emission.cv.width = Math.round(view.w * dpr);
        emission.cv.height = Math.round(view.h * dpr);
        emission.cv.style.cssText = 'position:fixed;inset:0;' +
          'width:100%;height:100%;z-index:9997;' +
          'pointer-events:none';
        document.body.appendChild(emission.cv);
        emission.c2 = emission.cv.getContext('2d');
        emission.c2.scale(dpr, dpr);
        emission.c2.textAlign = 'center';
        emission.c2.textBaseline = 'middle';
      }
      var c2 = emission.c2;
      c2.clearRect(0, 0, view.w, view.h);
      /* batched: setTransform per particle, font only on
         size-bucket change, block glyphs via rect path —
         no save/restore/font-string churn per particle */
      var lastFontPx = 0;
      emission.parts.forEach(function (p) {
        var cosR = Math.cos(p.rot), sinR = Math.sin(p.rot);
        c2.setTransform(cosR, sinR, -sinR, cosR, p.x, p.y);
        c2.globalAlpha = Math.min(0.9, p.life * 1.4);
        var fpx = Math.round(p.fontPx);
        if (fpx !== lastFontPx) {
          lastFontPx = fpx;
          c2.font = 'bold ' + fpx +
            "px ui-monospace, 'SF Mono', Menlo, Consolas, monospace";
        }
        c2.fillStyle = p.col;
        drawGlyph(c2, p.ch, 0, 0, p.fontPx);
      });
      c2.setTransform(1, 0, 0, 1, 0, 0);
      c2.globalAlpha = 1;
    }
    function startOutAct(b) {
      if (!b || !floatState) return null;
      if (petSettings.actionWeights[b.id] === 0) return null;
      outAct = { b: b, start: Date.now(),
        anchor: { x: floatState.pos.x, y: floatState.pos.y },
        dir: floatState.vel.x >= 0 ? 1 : -1 };
      morphForAct(b);
      lastRun[b.id] = outAct.start; lastActId = b.id;
      pet.dataset.petOutAct = b.id;
      if (b.kind === 'explode') {
        var size = floatDisplaySize();
        var view = { w: window.innerWidth, h: window.innerHeight };
        /* destination: another location, genuinely elsewhere
           (resample until far, never just mirrored to a
           corner/top), inside the viewport with margin */
        var dest = null, minDist = Math.min(
          Math.hypot(view.w, view.h) * 0.38, 420);
        for (var tries = 0; tries < 24; tries++) {
          var cand = {
            x: size / 2 + 16 + Math.random() *
              Math.max(40, view.w - size - 32),
            y: size / 2 + 16 + Math.random() *
              Math.max(40, view.h - size - 32) };
          if (!dest || Math.hypot(cand.x - floatState.pos.x,
                cand.y - floatState.pos.y) >
              Math.hypot(dest.x - floatState.pos.x,
                dest.y - floatState.pos.y)) dest = cand;
          if (Math.hypot(dest.x - floatState.pos.x,
                dest.y - floatState.pos.y) >= minDist) break;
        }
        outAct.dest = dest;
        var from = { x: floatState.pos.x,
          y: floatState.pos.y + (floatState.lastBob || 0) };
        var glyphs = captureGlyphs();
        var bob = floatState.lastBob || 0;
        /* body hidden for the whole act; the particle
           canvas's first frame (drawn synchronously in
           spawn) is the frame he was just wearing */
        pet.style.opacity = '0';
        outAct.burst = true;
        spawnExplodeParticles(from, dest, glyphs, b.dur,
          function () {
            /* reassembled glyphs ARE him: restore the body
               exactly there, same tick the canvas was
               removed, redraw the frozen frame — no fade,
               no overlay, no jump */
            if (floatState) {
              floatState.pos = { x: dest.x, y: dest.y - bob };
              floatState.vel = { x: 0, y: 0 };
              pet.style.transform = 'translate(' +
                (floatState.pos.x - floatState.homeW / 2) +
                'px,' + (floatState.pos.y + bob -
                  floatState.homeH / 2) + 'px) scale(' +
                floatState.scale + ') rotate(0rad)';
            }
            outAct = null; pet.dataset.petOutAct = '';
            pet.style.opacity = '.97';
            draw(0);
          });
      } else if (b.kind === 'rain') {
        spawnGlyphParticles({ x: floatState.pos.x, y: floatState.pos.y },
          null, 'rain');
      } else if (b.kind === 'loop' || b.kind === 'dive') {
        floatState.vel.x += (Math.random() < 0.5 ? -14 : 14);
        floatState.vel.y -= 8;
      }
      return b;
    }
    function spawnToyOut() {
      if (toyOut || typeof document === 'undefined' ||
          !document.body || !floatState) return;
      var el = document.createElement('canvas');
      el.width = 72; el.height = 72;
      el.setAttribute('aria-hidden', 'true');
      el.dataset.petToyOut = '1';
      el.style.cssText = 'position:fixed;left:0;top:0;' +
        'width:44px;height:44px;z-index:9998;cursor:grab;' +
        'touch-action:none;background:transparent';
      document.body.appendChild(el);
      toyOut = { el: el, c2: el.getContext('2d'),
        x: floatState.pos.x + 54, y: floatState.pos.y + 38,
        vx: 2.5, vy: -1, scale: 0.62, drag: false,
        carried: 0, chase: false, lastX: 0, lastY: 0,
        lastT: 0, moved: 0 };
      pet.dataset.petToy = feat.toy;
      el.addEventListener('pointerdown', function (ev) {
        toyOut.drag = true; toyOut.carried = 0;
        toyOut.chase = false; toyOut.moved = 0;
        toyOut.vx = 0; toyOut.vy = 0;
        toyOut.lastX = ev.clientX; toyOut.lastY = ev.clientY;
        toyOut.lastT = Date.now();
        el.style.cursor = 'grabbing';
        if (el.setPointerCapture) {
          try { el.setPointerCapture(ev.pointerId); } catch (e) {}
        }
        ev.preventDefault(); ev.stopPropagation();
      });
      el.addEventListener('pointermove', function (ev) {
        if (!toyOut.drag) return;
        var now = Date.now();
        var dt = Math.max(1, now - toyOut.lastT);
        toyOut.vx = (ev.clientX - toyOut.lastX) / dt * 16;
        toyOut.vy = (ev.clientY - toyOut.lastY) / dt * 16;
        toyOut.moved += Math.hypot(ev.clientX - toyOut.x,
          ev.clientY - toyOut.y);
        toyOut.x = ev.clientX; toyOut.y = ev.clientY;
        toyOut.lastX = ev.clientX; toyOut.lastY = ev.clientY;
        toyOut.lastT = now;
      });
      var endToyDrag = function () {
        if (!toyOut.drag) return;
        toyOut.drag = false;
        el.style.cursor = 'grab';
        toyOut.vx = clamp(toyOut.vx, -22, 22);
        toyOut.vy = clamp(toyOut.vy, -22, 22);
        /* thrown: fetch — he chases it (dog streak) */
        if (Math.hypot(toyOut.vx, toyOut.vy) > 4)
          toyOut.chase = true;
      };
      el.addEventListener('pointerup', endToyDrag);
      el.addEventListener('pointercancel', endToyDrag);
    }
    function removeToyOut() {
      if (!toyOut) return;
      if (toyOut.el.parentNode)
        toyOut.el.parentNode.removeChild(toyOut.el);
      toyOut = null;
      pet.dataset.petToyState = '';
    }
    function knockToyOut() {
      if (!toyOut) return;
      toyOut.carried = 0; toyOut.chase = true;
      toyOut.vx = (Math.random() < 0.5 ? -1 : 1) *
        (7 + Math.random() * 7);
      toyOut.vy = -6 - Math.random() * 5;
    }
    /* toy physics + fetch/catch/carry, stepped from
       floatFrame. returns desired override or null. */
    function toyOutFrame(dt, view, size) {
      if (!toyOut || !floatState) return null;
      var now = Date.now();
      if (toyOut.carried > now) {
        toyOut.x = floatState.pos.x + size * 0.34;
        toyOut.y = floatState.pos.y + size * 0.30 +
          Math.sin(now / 300) * 3;
        toyOut.vx = 0; toyOut.vy = 0;
        pet.dataset.petToyState = 'carried';
      } else {
        if (toyOut.carried) { /* drop with a little toss */
          toyOut.carried = 0;
          toyOut.vx = floatState.vel.x * 0.5 + 2;
          toyOut.vy = -2;
        }
        if (!toyOut.drag) {
          toyOut.vy += 0.55 * dt;
          toyOut.x += toyOut.vx * dt;
          toyOut.y += toyOut.vy * dt;
          var m = 24;
          if (toyOut.x < m || toyOut.x > view.w - m) {
            toyOut.vx *= -0.72;
            toyOut.x = clamp(toyOut.x, m, view.w - m);
          }
          if (toyOut.y > view.h - m) {
            toyOut.y = view.h - m;
            toyOut.vy *= -0.48; toyOut.vx *= 0.9;
            if (Math.abs(toyOut.vy) < 1.2) toyOut.vy = 0;
            if (Math.abs(toyOut.vx) < 0.25) toyOut.vx = 0;
          }
          if (toyOut.y < m) { toyOut.y = m; toyOut.vy *= -0.6; }
        }
        pet.dataset.petToyState = toyOut.drag ? 'drag'
          : toyOut.chase ? 'fetch' : 'out';
      }
      /* render: shrunk while out (44px box, glyph toy) */
      var c2 = toyOut.c2;
      c2.clearRect(0, 0, 72, 72);
      c2.save();
      c2.translate(36, 36);
      c2.scale(toyOut.scale, toyOut.scale);
      c2.translate(-36, -36);
      drawToyOn(c2, 36, 36, 17, feat.toy);
      c2.restore();
      toyOut.el.style.transform = 'translate(' +
        (toyOut.x - 22) + 'px,' + (toyOut.y - 22) + 'px)';
      if (toyOut.chase && !toyOut.drag &&
          !floatState.returning) {
        var d = Math.hypot(toyOut.x - floatState.pos.x,
          toyOut.y - floatState.pos.y);
        if (d < size * 0.52) {
          toyOut.chase = false;
          var tc = BEHAVIORS.filter(function (x) {
            return x.id === 'toy-catch'; })[0];
          if (Math.random() < toyCatchChance(batt,
              petSettings.actionWeights['toy-catch'])) {
            /* caught: carry a while */
            toyOut.carried = now + 2600;
            pet.dataset.petToyState = 'caught';
          } else {
            /* bonk miss: toy bounces off him, he startles */
            toyOut.vx = (toyOut.x >= floatState.pos.x ? 1 : -1) *
              (5 + Math.random() * 4);
            toyOut.vy = -7 - Math.random() * 3;
            poke = Math.max(poke, 18);
            pet.dataset.petToyState = 'bonk';
          }
          if (tc && !(act && isFloatKind(act.b)))
            startAct(tc, null, 'reactive');
          else if (tc) { lastRun[tc.id] = now;
            pet.dataset.petLastReactive = tc.id; }
          return null;
        }
        return { x: toyOut.x, y: toyOut.y };
      }
      return null;
    }
    function returnHome() {
      if (!floatState || floatState.returning) return;
      floatState.returning = true;
      floatState.returnStart = Date.now();
    }
    function finishFloat() {
      if (!floatState) return;
      var st = floatState;
      floatState = null;
      if (st.raf) cancelAnimationFrame(st.raf);
      if (st.placeholder.parentNode) {
        st.placeholder.parentNode.insertBefore(pet, st.placeholder);
        st.placeholder.parentNode.removeChild(st.placeholder);
      }
      if (st.origStyle == null) pet.removeAttribute('style');
      else pet.setAttribute('style', st.origStyle);
      if (st.origTabIndex == null) pet.removeAttribute('tabindex');
      else pet.setAttribute('tabindex', st.origTabIndex);
      if (st.origAriaHidden == null)
        pet.removeAttribute('aria-hidden');
      else pet.setAttribute('aria-hidden', st.origAriaHidden);
      pet.dataset.petFloating = ''; pet.dataset.petWander = '';
      removeToyOut();
      emission.parts = [];
      clearWobbles();
      if (emission.cv) { emission.cv.remove();
        emission.cv = null; emission.c2 = null; }
      draw();
    }
    function floatFrame(nowMs) {
      if (!floatState) return;
      var st = floatState;
      var now = Date.now();
      var dt = st.lastFrame
        ? clamp((now - st.lastFrame) / 16.667, 0.25, 3) : 1;
      st.lastFrame = now;
      var view = { w: window.innerWidth, h: window.innerHeight };
      var size = floatDisplaySize();
      var home = homeCenter();
      var desired, wantScale = floatTargetScale();
      var returnFrac = st.b && st.b.kind === 'scroll' ? 0.86 : 0.72;
      var p = st.mode === 'act' ? (now - st.start) / st.dur : 0;
      var outP = outProgress();
      var exploding = !!(outAct && outP > 0 &&
        outAct.b.kind === 'explode');
      /* while exploded he is glyphs in flight: no return-home
         scaling, no finishFloat, position frozen until the
         invisible body relocates to the destination */
      if (!exploding &&
          (st.returning || (st.mode === 'act' && p >= returnFrac))) {
        desired = home;
        var plan = returnPlan(home, view, size,
          floatTargetScale());
        wantScale = plan.wantScale;
        var distHome = Math.hypot(st.pos.x - home.x,
          st.pos.y - home.y);
        if ((distHome < 7 && st.scale > 0.96 &&
             (st.returning || p >= 1)) ||
            (!plan.canLand && (st.returning || p >= 1)) ||
            (st.returning && now - st.returnStart > 2600) ||
            (st.mode === 'act' && p > 1.7)) {
          finishFloat();
          return;
        }
      } else if (st.mode === 'follow') {
        /* always follow: continuous cursor/tap follow */
        desired = lastMouse
          ? chaseDesired(lastMouse, view, size)
          : { x: clamp(home.x + 110 + Math.sin(now / 1400) * 36,
                size / 2 + 4, view.w - size / 2 - 4),
              y: clamp(home.y + 46 + Math.cos(now / 1100) * 26,
                size / 2 + 4, view.h - size / 2 - 4) };
      } else if (st.mode === 'wander') {
        /* always (oz dec 18 15:15): stays out, in view,
           free-roaming the page. every few seconds he
           chooses: roam somewhere new, chase burst at the
           cursor/tap, play act, or rest/hover. decision
           weights read battery state. */
        if (!st.wanderKind || now >= (st.wanderUntil || 0)) {
          st.wanderKind = wanderDecision(Math.random(),
            !!lastMouse, batt);
          var base = st.wanderKind === 'chase' ? 2400
            : st.wanderKind === 'rest' ? 3200
            : st.wanderKind === 'play' ? 2600 : 4200;
          st.wanderUntil = now + base *
            (0.7 + Math.random() * 0.8) *
            (100 / Math.max(40, petSettings.idleIntensity || 100) > 2
              ? 2 : 100 / Math.max(40,
                  petSettings.idleIntensity || 100));
          if (st.wanderKind === 'roam')
            st.wanderTarget = wanderTarget(Math.random(),
              Math.random(), view, size, st.pos);
          if (st.wanderKind === 'play') wanderPlay();
          pet.dataset.petWander = st.wanderKind;
        }
        if (st.wanderKind === 'chase' && lastMouse) {
          desired = chaseDesired(lastMouse, view, size);
        } else if (st.wanderKind === 'rest') {
          desired = { x: clamp(st.pos.x +
                Math.sin(now / 1600) * 14,
                size / 2 + 4, view.w - size / 2 - 4),
              y: clamp(st.pos.y + Math.cos(now / 1900) * 10,
                size / 2 + 4, view.h - size / 2 - 4) };
        } else {
          if (!st.wanderTarget)
            st.wanderTarget = wanderTarget(Math.random(),
              Math.random(), view, size, st.pos);
          desired = st.wanderTarget;
          /* arrived early: pick the next decision sooner */
          if (Math.hypot(desired.x - st.pos.x,
                desired.y - st.pos.y) < size * 0.5 &&
              st.wanderUntil - now > 900)
            st.wanderUntil = now + 700;
        }
      } else if (st.b.kind === 'scroll') {
        var doc = document.documentElement;
        var max = Math.max(1, doc.scrollHeight - view.h);
        var frac = clamp01((window.scrollY || 0) / max);
        desired = {
          x: view.w - size / 2 - 58 + Math.sin(now / 900) * 24,
          y: size / 2 + 26 + frac * Math.max(0, view.h - size - 52) +
            Math.sin(now / 520) * 12 };
      } else {
        var point = st.b.kind === 'chase' && lastMouse
          ? lastMouse
          : st.target && st.target.x != null ? st.target
          : { x: view.w * 0.5, y: view.h * 0.42 };
        desired = chaseDesired(point, view, size);
      }
      if (outAct && outP > 0) {
        if (outAct.b.kind === 'explode') {
          /* he is his glyphs in flight (oz dec 18 15:01):
             body hidden the whole act — no fade in or out —
             position/scale frozen; the particle onDone
             restores him where the glyphs reassembled. */
          st.vel = { x: 0, y: 0 };
          desired = st.pos;
          wantScale = st.scale;
          pet.style.opacity = '0';
        } else if (outAct.b.kind === 'loop' && lastMouse) {
          var la = outP * Math.PI * 2;
          desired = { x: lastMouse.x + Math.cos(la) * size * 0.9,
            y: lastMouse.y + Math.sin(la) * size * 0.7 };
        } else if (outAct.b.kind === 'dive') {
          desired = { x: st.pos.x + Math.sin(outP * Math.PI) * 60,
            y: clamp(st.pos.y + Math.sin(outP * Math.PI) * 170,
              size / 2 + 4, view.h - size / 2 - 4) };
        } else if (outAct.b.kind === 'shrink') {
          wantScale = floatTargetScale() *
            (1 - 0.72 * Math.sin(outP * Math.PI));
        } else if (outAct.b.kind === 'spin' ||
            outAct.b.kind === 'barrel-roll') {
          /* tilt below reads spin via outAct */
        }
      }
      /* movement components: active cat/barrel act declares
         geometry; shell feeds live cursor/toy/home points. */
      var moveAct = null;
      if (outAct && outP > 0 && outAct.b.movement &&
          outAct.b.movement !== 'stay')
        moveAct = { b: outAct.b, p: outP, anchor: outAct.anchor,
          dir: outAct.dir };
      else {
        var stackMove = activeActs().filter(function (a) {
          return a.b.movement && a.b.movement !== 'stay' &&
            a.b.form === 'cat'; })[0];
        if (stackMove) {
          if (!stackMove.anchor)
            stackMove.anchor = { x: st.pos.x, y: st.pos.y };
          if (stackMove.b.movement === 'dart' &&
              (!stackMove.dart ||
               now - (stackMove.dartAt || 0) > 700)) {
            stackMove.dart = wanderTarget(Math.random(),
              Math.random(), view, size, st.pos);
            stackMove.dartAt = now; }
          moveAct = { b: stackMove.b,
            p: (now - stackMove.start) /
              (stackMove.dur || stackMove.b.dur),
            anchor: stackMove.anchor, dart: stackMove.dart,
            dir: cursorDirSign() }; } }
      if (moveAct && !st.returning &&
          !(st.mode === 'act' && p >= returnFrac) &&
          !(outAct && outAct.b.kind === 'explode')) {
        desired = movementTarget(moveAct.b.movement, {
          p: moveAct.p, anchor: moveAct.anchor,
          cursor: lastMouse || moveAct.anchor,
          toy: toyOut ? { x: toyOut.x, y: toyOut.y } : null,
          home: home, dart: moveAct.dart,
          target: st.target, view: view, size: size,
          dir: moveAct.dir || 1 }); }
      var toyDesired = exploding ? null
        : toyOutFrame(dt, view, size);
      if (toyDesired && !st.returning &&
          !(st.mode === 'act' && p >= returnFrac))
        desired = toyDesired;
      var speed = (st.returning || p >= returnFrac)
        ? Math.max(petSettings.chaseSpeed, 95)
        : petSettings.chaseSpeed;
      /* wander pace: roam ambles, rest drifts, chase bursts
         use full chase speed */
      if (st.mode === 'wander' && !st.returning) {
        if (st.wanderKind === 'roam' || st.wanderKind === 'play')
          speed *= 0.55;
        else if (st.wanderKind === 'rest') speed *= 0.3;
      }
      var step = floatStep(st.pos, st.vel, desired, speed, dt);
      st.pos = step.pos; st.vel = step.vel;
      var margin = size / 2 + 2;
      st.pos.x = clamp(st.pos.x, margin,
        Math.max(margin, view.w - margin));
      st.pos.y = clamp(st.pos.y, margin,
        Math.max(margin, view.h - margin));
      st.scale += (wantScale - st.scale) *
        (1 - Math.pow(0.90, dt));
      var tilt = clamp(st.vel.x * 0.012, -0.32, 0.32) +
        (outAct && (outAct.b.kind === 'spin' ||
            outAct.b.kind === 'barrel-roll')
          ? outProgress() * Math.PI * 2 : 0) +
        (st.b && st.b.kind === 'comet'
          ? Math.sin(now / 260) * 0.35 : 0);
      /* bob phase accumulates only while not exploding, so
         the reassembled frame lands exactly where the
         glyphs put him (no bob jump at handoff) */
      st.bobT = (st.bobT || 0) + (exploding ? 0 : dt * 16.667);
      var bob = st.returning ? 0 : Math.sin(st.bobT / 430) * (4 + audioFx.bob * 9);
      st.lastBob = bob; st.lastTilt = tilt;
      pet.style.transform = 'translate(' +
        (st.pos.x - st.homeW / 2) + 'px,' +
        (st.pos.y + bob - st.homeH / 2) + 'px) scale(' +
        st.scale + ') rotate(' + tilt + 'rad)';
      emissionFrame(dt / 60);
      st.raf = requestAnimationFrame(floatFrame);
    }
    function setBattery(state) {
      var norm = normalizeBattery(state);
      batt = batteryBehavior(norm.vector, norm.agesHours);
      pet.dataset.petMood = batt.mood;
      if (still) draw();
      return batt;
    }
    /* opt-in live wiring: data-pet-battery[=url] fetches the
       battery latest.json on mount + every 5 min visible.
       failure = neutral pet, never fake state. */
    if (pet.dataset && pet.dataset.petBattery !== undefined &&
        typeof fetch !== 'undefined') {
      var battUrl = pet.dataset.petBattery ||
        'https://api.casuconsulto.click/cads/latest.json';
      var pullBattery = function () {
        if (document.hidden) return;
        fetch(battUrl).then(function (r) { return r.json(); })
          .then(setBattery).catch(function () {});
      };
      pullBattery();
      setInterval(pullBattery, 300000);
    }
    var theme = (document.documentElement.dataset &&
      document.documentElement.dataset.theme) || opts.theme || 'hub';
    var feat = featureFor(theme);
    pet.dataset.petTheme = theme;
    pet.dataset.petFeature = feat.motion + '/' + feat.accessory;
    pet.dataset.petToy = feat.toy;
    pet.dataset.petState = guideState;
    function setState(state, caption) {
      if (['idle','listening','thinking','speaking','error','builder'].indexOf(state) < 0) return;
      guideState = state;
      pet.dataset.petState = state;
      var capRoot = floatState && floatState.placeholder.parentNode
        ? floatState.placeholder.parentNode : pet.parentNode;
      var cap = opts.captionEl ||
        (capRoot && capRoot.querySelector &&
         capRoot.querySelector('[data-pet-caption]'));
      if (cap && caption != null) cap.textContent = caption;
      if (still) draw();
    }
    function setTheme(next) {
      if (!next || next === theme && feat === featureFor(next)) return;
      theme = next; feat = featureFor(theme);
      pet.dataset.petTheme = theme;
      pet.dataset.petFeature = feat.motion + '/' + feat.accessory;
      pet.dataset.petToy = feat.toy;
      loadThemeJs(theme);
      if (still) draw();
    }
    /* theme-carried js (v2 bundles): if the host sets
       data-pet-theme-js="<base>", lazy-load <base>/<theme>/pet.js
       once per theme and merge its feature over the registry.
       missing/failing theme js = registry fallback, never break. */
    var themeJsBase = pet.dataset.petThemeJs || opts.themeJsBase;
    var themeJsTried = {};
    function loadThemeJs(name) {
      if (!themeJsBase || themeJsTried[name] || typeof document === 'undefined') return;
      themeJsTried[name] = true;
      var sc = document.createElement('script');
      sc.src = themeJsBase.replace(/\/$/, '') + '/' + name + '/pet.js';
      sc.async = true;
      sc.onload = function () {
        var over = global.CasuThemePet && global.CasuThemePet[name];
        if (over && name === theme) {
          feat = Object.assign({}, feat, over,
            over.glyphs === 'full-95' ? { glyphs: FULL } : {});
          pet.dataset.petToy = feat.toy;
          if (still) draw();
        }
      };
      sc.onerror = function () { /* registry fallback stands */ };
      document.head.appendChild(sc);
    }
    loadThemeJs(theme);
    if (global.MutationObserver) {
      new MutationObserver(function () {
        setTheme(document.documentElement.dataset.theme);
      }).observe(document.documentElement,
        { attributes: true, attributeFilter: ['data-theme'] });
    }
    function gazeToward(cx, cy) {
      var r = pet.getBoundingClientRect();
      if (!r.width) return;
      var dx = cx - (r.left + r.width / 2);
      var dy = cy - (r.top + r.height / 2);
      var d = Math.sqrt(dx * dx + dy * dy) || 1;
      var cell = W / baseCols;
      var lean = Math.min(1, d / 240) * cell * 2.2;
      gazeX = dx / d * lean; gazeY = dy / d * lean * 0.7;
      gazeAt = Date.now();
    }
    document.addEventListener('mousemove', function (ev) {
      lastMouse = { x: ev.clientX, y: ev.clientY };
      gazeToward(ev.clientX, ev.clientY);
    });
    document.addEventListener('touchstart', function (ev) {
      var t0 = ev.touches && ev.touches[0];
      if (t0) { lastMouse = { x: t0.clientX, y: t0.clientY };
        gazeToward(t0.clientX, t0.clientY); }
    }, { passive: true });
    document.addEventListener('touchmove', function (ev) {
      var t0 = ev.touches && ev.touches[0];
      if (t0) { lastMouse = { x: t0.clientX, y: t0.clientY };
        gazeToward(t0.clientX, t0.clientY); }
    }, { passive: true });
    pet.addEventListener('focus', function () {
      gazeX = 0; gazeY = 0; gazeAt = Date.now();
    });
    try { scars = Math.min(12, parseInt(localStorage.getItem('tacitus-pet-scars') || '0', 10) || 0); } catch (e) {}
    function pokePet() {
      if (isExploding()) return; /* he is glyphs right now */
      poke = 30;
      var now = Date.now();
      lastInteract = now;
      totalClicks++;
      try { localStorage.setItem('tacitus-pet-clicks', String(totalClicks)); } catch (e) {}
      pet.dataset.petClicks = String(totalClicks);
      pet.dataset.petTier = String(clickTier(totalClicks));
      pokes = pokes.filter(function (p) { return now - p < 2500; });
      pokes.push(now);
      if (floatState) {
        /* out of cage: special set only; five quick pokes
           while out = explode-teleport guaranteed */
        if (pokes.length >= 5) {
          pokes = [];
          startOutAct(BEHAVIORS.filter(function (b) {
            return b.id === 'explode-teleport'; })[0]);
        } else {
          startOutAct(sampleBehavior({ trigger: 'outclick',
            clicks: totalClicks, batt: batt, lastRun: lastRun,
            page: pet.dataset.petPage || opts.page,
            weights: petSettings.actionWeights, form: currentFormName(),
            outOfCage: true, exclude: lastActId }));
        }
      } else if (pokes.length >= 5) {
        pokes = [];
        startAct(BEHAVIORS.filter(function (b) {
          return b.id === 'scatter'; })[0]);
      } else {
        /* progressively different: sample unlocked click
           behaviours, never the same twice in a row */
        sampleAndStart('click', lastMouse);
      }
      if (opts.onPoke) opts.onPoke();
      if (still) draw();
    }
    /* idle autonomy: left alone, he occasionally does
       something of his own accord. checked every 4s, fires
       rarely, battery-weighted. still = no idle motion. */
    if (!still && typeof setInterval !== 'undefined') {
      /* idle ungated (oz dec 19 14:47): 6s alone is enough,
         follow/wander included (out pool), stacking allowed;
         idleActs/idleIntensity settings still govern */
      setInterval(function () {
        if (document.hidden || !petSettings.idleActs ||
            petSettings.idleIntensity <= 0) return;
        actProgress();
        if (act && isFloatKind(act.b)) return;
        if (act && actStack.length >= 2) return;
        var idleMs = Date.now() - lastInteract;
        if (idleMs < 6000) return;
        var chance = (0.22 + 0.30 * batt.energy +
          0.18 * batt.pace) * petSettings.idleIntensity / 100;
        if (Math.random() >= chance) return;
        if (floatState && (floatState.mode === 'wander' ||
            floatState.mode === 'follow')) outPlay();
        else sampleAndStart('idle', lastMouse);
      }, 2500);
      /* scroll-follow: sustained scrolling may bring him out
         of his container to float along; scrollIntensity
         scales threshold + chance (0 = never). */
      var scrollEvents = 0, scrollReset = 0;
      document.addEventListener('scroll', function () {
        lastInteract = Date.now();
        scrollEvents++;
        clearTimeout(scrollReset);
        scrollReset = setTimeout(function () { scrollEvents = 0; }, 3000);
        if (scrollEvents >=
              scrollThreshold(petSettings.scrollIntensity) &&
            !act && petSettings.chaseMode !== 'follow' &&
            petSettings.chaseMode !== 'wander' &&
            Math.random() < Math.min(0.95,
              0.5 * petSettings.scrollIntensity / 100)) {
          scrollEvents = 0;
          sampleAndStart('scroll');
        }
      }, { passive: true });
      /* page interactions: clicking links/buttons elsewhere
         occasionally gets a glance/wave/hop — behaviour
         associated with interaction type (registry-ready) */
      document.addEventListener('click', function (ev) {
        lastInteract = Date.now();
        if (ev.target === pet || act) return;
        var el = ev.target;
        var interactive = el && el.closest &&
          el.closest('a,button,[role="button"],input,select,summary');
        if (interactive && Math.random() < 0.22)
          sampleAndStart('page');
        else if (!interactive) {
          lastMouse = { x: ev.clientX, y: ev.clientY };
          var chase = BEHAVIORS.filter(function (b) {
            return b.id === 'zoom-chase'; })[0];
          var cooled = !lastRun['zoom-chase'] ||
            Date.now() - lastRun['zoom-chase'] >
              petSettings.chaseCooldownSec * 1000;
          /* sometimes mode: probability roll per empty-area
             click/tap (startAct gates); follow already
             follows, off never chases. wander: a click/tap
             may tempt him into a chase burst at it — his
             choice, rolled at chaseProbability. */
          if (petSettings.chaseMode === 'wander' &&
              floatState && floatState.mode === 'wander' &&
              Math.random() * 100 < petSettings.chaseProbability) {
            floatState.wanderKind = 'chase';
            floatState.wanderUntil = Date.now() + 2600;
            pet.dataset.petWander = 'chase';
          }
          else if (petSettings.chaseMode === 'sometimes' &&
              cooled && !still &&
              startAct(chase, lastMouse, 'tap')) {}
          else if (petSettings.chaseMode !== 'follow' &&
                   petSettings.chaseMode !== 'wander' &&
                   Math.random() < 0.06)
            sampleAndStart('tap', lastMouse);
        }
      }, true);
      document.addEventListener('mousemove', function () {
        lastInteract = Date.now();
      }, { passive: true });
    }
    function toyPoint(ev) {
      var r = pet.getBoundingClientRect();
      return { x: (ev.clientX - r.left) / r.width,
               y: (ev.clientY - r.top) / r.height };
    }
    pet.addEventListener('pointerdown', function (ev) {
      if (floatState) return;
      var pt = toyPoint(ev);
      if (Math.hypot(pt.x - toy.x, pt.y - toy.y) < 0.14) {
        toy.drag = true; toy.moved = 0;
        toy.vx = 0; toy.vy = 0;
        toy.lastX = pt.x; toy.lastY = pt.y; toy.lastT = Date.now();
        if (pet.setPointerCapture) {
          try { pet.setPointerCapture(ev.pointerId); } catch (e) {}
        }
      }
    });
    pet.addEventListener('pointermove', function (ev) {
      if (!toy.drag) return;
      var pt = toyPoint(ev), now = Date.now();
      var dt = Math.max(1, now - toy.lastT);
      toy.vx = (pt.x - toy.lastX) / dt * 16;
      toy.vy = (pt.y - toy.lastY) / dt * 16;
      toy.moved += Math.hypot(pt.x - toy.x, pt.y - toy.y);
      toy.x = Math.min(0.94, Math.max(0.06, pt.x));
      toy.y = Math.min(0.94, Math.max(0.06, pt.y));
      toy.lastX = pt.x; toy.lastY = pt.y; toy.lastT = now;
      gazeAt = now;
      if (still) draw();
    });
    function endDrag() {
      if (!toy.drag) return;
      toy.drag = false;
      toy.vx = Math.max(-0.03, Math.min(0.03, toy.vx));
      toy.vy = Math.max(-0.03, Math.min(0.03, toy.vy - 0.004));
      if (still) { toy.vx = 0; toy.vy = 0; draw(); }
    }
    pet.addEventListener('pointerup', endDrag);
    pet.addEventListener('pointercancel', endDrag);
    pet.addEventListener('click', function () {
      if (toy.moved > 0.03) { toy.moved = 0; return; }
      pokePet();
    });
    pet.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault(); pokePet();
      }
    });
    function colorFor(gx, gy, density, cols) {
      var dim = (feat.dim || 1) * (1 + audioFx.brightness * 0.45);
      if (feat.color === 'rainbow' || feat.color === 'pastel') {
        var hue = (gx / cols * 300 + gy / cols * 140 + t * 0.7 + audioFx.hueShift) % 360;
        return hsl(hue, (feat.color === 'pastel' ? 70 : 100) * batt.saturation,
          (feat.color === 'pastel' ? 72 : 52 + density * 22) * dim * batt.brightness);
      }
      if (feat.color === 'bands') {
        var bh = (Math.floor(gy / 6) * 47 + t * 0.4 + audioFx.hueShift) % 360;
        return hsl(bh, 90 * batt.saturation, (55 + density * 20) * batt.brightness);
      }
      if (feat.color === 'shades') {
        var idx = Math.min(feat.shades.length - 1,
          Math.max(1, 1 + Math.floor(Math.max(0, density - 0.3) / 0.7 *
            (feat.shades.length - 1))));
        return feat.shades[idx];
      }
      if (feat.color === 'ink') return 'rgba(43,36,28,' + (Math.round((0.55 + density * 0.45) * 10) / 10) + ')';
      if (feat.color === 'duo') {
        var h = (density > 0.62 ? feat.hue : feat.hue2) + audioFx.hueShift;
        var l = feat.bg === '#f2f2ee' || feat.bg === '#fdf3d8' || feat.bg === '#c0c0c0'
          ? 32 + density * 18 : 52 + density * 22;
        return hsl(h, 85 * batt.saturation, l * dim * batt.brightness);
      }
      return hsl(feat.hue + audioFx.hueShift, 95 * batt.saturation, (48 + density * 30) * dim * batt.brightness);
    }
    function accessory(cell) {
      var a = feat.accessory, u = W / 528;
      ctx.save();
      ctx.lineWidth = Math.max(1, 2 * u);
      if (a === 'frame-double' || a === 'frame-bevel' || a === 'frame-slab' ||
          a === 'frame-dotted' || a === 'frame-pill' || a === 'reticle' ||
          a === 'accent-edge') {
        ctx.strokeStyle = colorFor(0, 0, 0.8, baseCols);
        if (a === 'frame-dotted') ctx.setLineDash([2 * u, 6 * u]);
        if (a === 'frame-slab') ctx.lineWidth = Math.max(2, 10 * u);
        var inset = a === 'frame-slab' ? 8 * u : 4 * u;
        if (a === 'frame-pill' && ctx.roundRect) {
          ctx.beginPath(); ctx.roundRect(inset, inset, W - inset * 2, H - inset * 2, 60 * u); ctx.stroke();
        } else ctx.strokeRect(inset, inset, W - inset * 2, H - inset * 2);
        if (a === 'frame-double') ctx.strokeRect(10 * u, 10 * u, W - 20 * u, H - 20 * u);
        if (a === 'frame-bevel') {
          ctx.strokeStyle = 'rgba(255,255,255,.75)';
          ctx.beginPath(); ctx.moveTo(4 * u, H - 4 * u); ctx.lineTo(4 * u, 4 * u); ctx.lineTo(W - 4 * u, 4 * u); ctx.stroke();
          ctx.strokeStyle = 'rgba(0,0,0,.55)';
          ctx.beginPath(); ctx.moveTo(W - 4 * u, 4 * u); ctx.lineTo(W - 4 * u, H - 4 * u); ctx.lineTo(4 * u, H - 4 * u); ctx.stroke();
        }
        if (a === 'accent-edge') { ctx.fillStyle = colorFor(0, 0, 0.9, baseCols); ctx.fillRect(0, 0, 6 * u, H); }
        if (a === 'reticle') {
          ctx.beginPath();
          ctx.arc(W / 2, H / 2, W * 0.46, 0, Math.PI * 2);
          ctx.moveTo(W / 2 - W * 0.48, H / 2); ctx.lineTo(W / 2 - W * 0.38, H / 2);
          ctx.moveTo(W / 2 + W * 0.38, H / 2); ctx.lineTo(W / 2 + W * 0.48, H / 2);
          ctx.moveTo(W / 2, H / 2 - H * 0.48); ctx.lineTo(W / 2, H / 2 - H * 0.38);
          ctx.moveTo(W / 2, H / 2 + H * 0.38); ctx.lineTo(W / 2, H / 2 + H * 0.48);
          ctx.stroke();
        }
      } else if (a === 'scanlines' || a === 'tracking' || a === 'ruled' || a === 'grid') {
        ctx.strokeStyle = a === 'ruled' ? 'rgba(90,120,200,.35)' :
          a === 'grid' ? 'rgba(15,56,15,.25)' : 'rgba(0,0,0,.35)';
        ctx.lineWidth = 1;
        var step = a === 'tracking' ? cell * 2 : cell;
        ctx.beginPath();
        for (var y = step; y < H; y += step) { ctx.moveTo(0, y); ctx.lineTo(W, y); }
        if (a === 'grid') for (var x = cell; x < W; x += cell) { ctx.moveTo(x, 0); ctx.lineTo(x, H); }
        ctx.stroke();
        if (a === 'ruled') {
          ctx.strokeStyle = 'rgba(200,80,80,.5)';
          ctx.beginPath(); ctx.moveTo(W * 0.12, 0); ctx.lineTo(W * 0.12, H); ctx.stroke();
        }
      } else if (a === 'raster-bars') {
        for (var i = 0; i < 5; i++) {
          var ry = ((t * 2 + i * H / 5) % H);
          ctx.fillStyle = 'hsla(' + ((i * 72 + t) % 360) + ',100%,60%,.28)';
          ctx.fillRect(0, ry, W, cell * 1.4);
        }
      } else if (a === 'horizon') {
        ctx.strokeStyle = 'hsla(320,100%,65%,.8)';
        ctx.beginPath(); ctx.moveTo(0, H * 0.78); ctx.lineTo(W, H * 0.78); ctx.stroke();
        ctx.strokeStyle = 'hsla(190,100%,60%,.45)';
        ctx.beginPath();
        for (var gx2 = -5; gx2 <= 5; gx2++) {
          ctx.moveTo(W / 2 + gx2 * cell * 1.2, H * 0.78);
          ctx.lineTo(W / 2 + gx2 * cell * 3.2, H);
        }
        for (var r2 = 1; r2 < 4; r2++) {
          var hy = H * 0.78 + r2 * r2 * cell * 0.55;
          ctx.moveTo(0, hy); ctx.lineTo(W, hy);
        }
        ctx.stroke();
      } else if (a === 'cursor') {
        if (still || Math.floor(t / 16) % 2 === 0) {
          ctx.fillStyle = colorFor(0, 0, 0.9, baseCols);
          ctx.fillRect(W * 0.62, H * 0.82, cell * 0.9, cell * 1.3);
        }
      } else if (a === 'vu') {
        var level = poke > 0 ? poke / 30 : 0.25 + 0.2 * Math.sin(t / 9);
        for (var v = 0; v < 12; v++) {
          ctx.fillStyle = 'hsl(' + (120 - v * 10) + ',95%,55%)';
          if (v / 12 < level) ctx.fillRect(W * 0.14 + v * cell * 1.55, H * 0.9, cell, cell * 1.6);
        }
      } else if (a === 'glass') {
        var grad = ctx.createLinearGradient(0, 0, W, H);
        grad.addColorStop(0, 'rgba(255,255,255,.20)');
        grad.addColorStop(0.45, 'rgba(255,255,255,.03)');
        grad.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
      } else if (a === 'step-dots') {
        var cur = Math.floor(t / 8) % 16;
        for (var s2 = 0; s2 < 16; s2++) {
          ctx.fillStyle = s2 === cur ? colorFor(0, 0, 0.95, baseCols) : 'rgba(255,255,255,.25)';
          ctx.beginPath();
          ctx.arc(W * 0.1 + s2 * (W * 0.8 / 15), H * 0.92, (s2 % 4 === 0 ? 5 : 3) * u + 1, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (a === 'dot-orbit') {
        for (var d2 = 0; d2 < 8; d2++) {
          var ang2 = t / 45 + d2 * Math.PI / 4;
          ctx.fillStyle = 'hsla(330,100%,70%,.85)';
          ctx.beginPath();
          ctx.arc(W / 2 + Math.cos(ang2) * W * 0.45, H / 2 + Math.sin(ang2) * H * 0.45, 4 * u + 1, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }
    function drawToyOn(c2, x, y, r, kind) {
      var u = r / 14, cell = r / 1.15;
      c2.save();
      c2.lineWidth = Math.max(1.5, 2.5 * u);
      c2.strokeStyle = colorFor(0, 0, 0.9, baseCols);
      c2.fillStyle = colorFor(3, 3, 0.75, baseCols);
      c2.font = 'bold ' + Math.round(cell * 1.1) +
        "px ui-monospace, 'SF Mono', Menlo, Consolas, monospace";
      function circle(rr, fill) {
        c2.beginPath(); c2.arc(x, y, rr, 0, Math.PI * 2);
        if (fill) c2.fill(); c2.stroke();
      }
      function rect(w, h, fill) {
        if (fill) c2.fillRect(x - w / 2, y - h / 2, w, h);
        c2.strokeRect(x - w / 2, y - h / 2, w, h);
      }
      if (kind === 'stray-glyph') {
        c2.fillText(FULL[30 + (Math.floor(t / 20) % 50)], x, y);
        circle(r * 0.95, false);
      } else if (kind === 'decay-orb' || kind === 'bubble' || kind === 'tiny-dot') {
        c2.globalAlpha = kind === 'bubble' ? 0.5 : 0.9;
        circle(kind === 'tiny-dot' ? r * 0.45 : r, kind !== 'bubble');
        c2.globalAlpha = 1;
        if (kind === 'bubble') { c2.beginPath(); c2.arc(x - r * 0.35, y - r * 0.35, r * 0.22, 0, Math.PI * 2); c2.stroke(); }
      } else if (kind === 'cursor-block') { rect(r * 1.1, r * 1.6, true); }
      else if (kind === 'ansi-box') { rect(r * 1.8, r * 1.8, false); c2.fillText('#', x, y); }
      else if (kind === 'window') {
        rect(r * 2.1, r * 1.6, true);
        c2.beginPath(); c2.moveTo(x - r * 1.05, y - r * 0.35); c2.lineTo(x + r * 1.05, y - r * 0.35); c2.stroke();
        c2.fillText('x', x + r * 0.75, y - r * 0.58);
      } else if (kind === 'cartridge') {
        rect(r * 1.7, r * 2, true);
        c2.beginPath();
        for (var i = -2; i <= 2; i++) { c2.moveTo(x + i * r * 0.3, y + r * 0.55); c2.lineTo(x + i * r * 0.3, y + r); }
        c2.stroke(); c2.fillText('GB', x, y - r * 0.3);
      } else if (kind === 'stripes-ball' || kind === 'beach-ball') {
        circle(r, true);
        c2.save(); c2.beginPath(); c2.arc(x, y, r, 0, Math.PI * 2); c2.clip();
        for (var s3 = -2; s3 < 3; s3++) {
          c2.fillStyle = 'hsla(' + ((s3 * 70 + 360) % 360) + ',95%,60%,.75)';
          if (kind === 'stripes-ball') c2.fillRect(x - r, y + s3 * r * 0.42, r * 2, r * 0.24);
          else c2.fillRect(x + s3 * r * 0.42, y - r, r * 0.24, r * 2);
        }
        c2.restore();
      } else if (kind === 'tape-reel') {
        circle(r, false); circle(r * 0.3, true);
        for (var h2 = 0; h2 < 3; h2++) {
          var a2 = t / 25 + h2 * Math.PI * 2 / 3;
          c2.beginPath(); c2.arc(x + Math.cos(a2) * r * 0.62, y + Math.sin(a2) * r * 0.62, r * 0.2, 0, Math.PI * 2); c2.stroke();
        }
      } else if (kind === 'paper-plane') {
        c2.beginPath();
        c2.moveTo(x + r * 1.3, y); c2.lineTo(x - r, y - r * 0.8);
        c2.lineTo(x - r * 0.45, y); c2.lineTo(x - r, y + r * 0.8);
        c2.closePath(); c2.fill(); c2.stroke();
      } else if (kind === 'moon') {
        circle(r, true);
        c2.fillStyle = feat.bg;
        c2.beginPath(); c2.arc(x + r * 0.45, y - r * 0.25, r * 0.85, 0, Math.PI * 2); c2.fill();
      } else if (kind === 'sun') {
        circle(r * 0.75, true);
        c2.beginPath();
        for (var ray = 0; ray < 8; ray++) {
          var ra = ray * Math.PI / 4 + t / 90;
          c2.moveTo(x + Math.cos(ra) * r * 0.9, y + Math.sin(ra) * r * 0.9);
          c2.lineTo(x + Math.cos(ra) * r * 1.3, y + Math.sin(ra) * r * 1.3);
        }
        c2.stroke();
      } else if (kind === 'fader') {
        c2.beginPath(); c2.moveTo(x - r * 1.3, y); c2.lineTo(x + r * 1.3, y); c2.stroke();
        rect(r * 0.55, r * 1.5, true);
      } else if (kind === 'radar-blip') {
        circle(r * (0.5 + 0.4 * Math.abs(Math.sin(t / 18))), false);
        circle(r * 0.22, true);
      } else if (kind === 'step-block' || kind === 'pattern-block' || kind === 'slab-block' || kind === 'note-block') {
        rect(r * 1.7, r * 1.7, true);
        c2.fillStyle = feat.bg;
        c2.fillText(kind === 'note-block' ? 'd' : kind === 'step-block' ? 'F' :
          kind === 'pattern-block' ? '0A' : '=', x, y);
      } else if (kind === 'floppy') {
        rect(r * 1.9, r * 1.9, true);
        c2.strokeRect(x - r * 0.55, y - r * 0.95, r * 1.1, r * 0.8);
        c2.fillText('3.5', x, y + r * 0.55);
      } else if (kind === 'pixel-heart') {
        var px = r / 3.5, heart = ['.##.##.', '#######', '#######', '.#####.', '..###..', '...#...'];
        for (var hy = 0; hy < heart.length; hy++)
          for (var hx = 0; hx < 7; hx++)
            if (heart[hy][hx] === '#') c2.fillRect(x + (hx - 3.5) * px, y + (hy - 3) * px, px, px);
      } else if (kind === 'chip') {
        rect(r * 1.6, r * 1.6, true);
        c2.beginPath();
        for (var pin = -1; pin <= 1; pin++) {
          c2.moveTo(x + pin * r * 0.55, y - r * 0.8); c2.lineTo(x + pin * r * 0.55, y - r * 1.15);
          c2.moveTo(x + pin * r * 0.55, y + r * 0.8); c2.lineTo(x + pin * r * 0.55, y + r * 1.15);
          c2.moveTo(x - r * 0.8, y + pin * r * 0.55); c2.lineTo(x - r * 1.15, y + pin * r * 0.55);
          c2.moveTo(x + r * 0.8, y + pin * r * 0.55); c2.lineTo(x + r * 1.15, y + pin * r * 0.55);
        }
        c2.stroke();
      } else if (kind === 'dot-planet') {
        circle(r * 0.8, true);
        c2.beginPath(); c2.ellipse(x, y, r * 1.45, r * 0.42, -0.35, 0, Math.PI * 2); c2.stroke();
      }
      c2.restore();
    }

    function drawToy(cell) {
      drawToyOn(ctx, toy.x * W, toy.y * H, cell * 1.15, feat.toy);
    }
    /* static cell geometry per grid size: position, offset from
       centre, distance, density, hue base — computed once, not
       per frame (was sqrt + trig per cell per frame). */
    var cellCache = {};
    function cellsFor(cols, cell) {
      var c = cellCache[cols];
      if (c) return c;
      var n = cols * cols;
      c = { x: new Float32Array(n), y: new Float32Array(n),
        dx: new Float32Array(n), dy: new Float32Array(n),
        d: new Float32Array(n), density: new Float32Array(n) };
      for (var gy = 0; gy < cols; gy++) for (var gx = 0; gx < cols; gx++) {
        var i = gy * cols + gx;
        c.x[i] = (gx + 0.5) * cell; c.y[i] = (gy + 0.5) * cell;
        c.dx[i] = c.x[i] - W / 2; c.dy[i] = c.y[i] - H / 2;
        c.d[i] = Math.sqrt(c.dx[i] * c.dx[i] + c.dy[i] * c.dy[i]);
        c.density[i] = 1 - c.d[i] / (W * 0.55);
      }
      cellCache = {}; cellCache[cols] = c;
      return c;
    }
    function draw(units) {
      /* while exploded he is glyphs in flight: freeze the
         frame (time too) so reassembly hands back to the
         exact frame that burst — seamless, no fade */
      if (isExploding()) return;
      units = units == null ? 1 : units;
      if (!still) units *= batt.speed;
      t += units;
      if (!still && petSettings.audioReactive &&
          petSettings.audioIntensity > 0) {
        var rawBands = readAudioBands();
        ['bass', 'mid', 'high'].forEach(function (band) {
          var target = rawBands[band] || 0;
          var rate = target > audioSmooth[band] ? 0.55 : 0.16;
          audioSmooth[band] += (target - audioSmooth[band]) * rate;
        });
        audioFx = audioReactiveParams(audioSmooth, audioPrev, batt,
          petSettings.audioIntensity, still);
        audioPrev = Object.assign({}, audioSmooth);
        pet.dataset.petAudio = audioFx.active
          ? audioShared.source : 'none';
      } else if (audioFx.active) {
        audioFx = Object.assign({}, NEUTRAL_AUDIO);
        pet.dataset.petAudio = 'none';
      }
      if (poke > 0) poke = Math.max(0, poke - units);
      if (scatter > 0) scatter = Math.max(0, scatter - units);
      var cols = Math.max(16, Math.round(baseCols * (feat.colsFactor || 1)));
      var cell = W / cols;
      var ramp = paletteRamp(petSettings, feat.glyphs);
      var frameGlyphs = [];
      /* phosphor decay: translucent wash leaves trails; others
         opaque. while free-floating truly transparent, decay
         wash included (oz dec 18 14:43): glyph cloud only, no
         container rectangle/background/grid box. the cloud is
         scaled up to fill the element so the box is glyph
         bounds, not tile bounds. */
      if (floatState) ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = feat.motion === 'decay' && !still
        ? 'rgba(2,18,2,0.32)' : feat.bg;
      if (!floatState) ctx.fillRect(0, 0, W, H);
      var floatZoom = floatState ? 1.3 : 1;
      if (floatState) {
        ctx.save();
        ctx.translate(W / 2, H / 2);
        ctx.scale(floatZoom, floatZoom);
        ctx.translate(-W / 2, -H / 2);
      }
      ctx.font = 'bold ' + Math.round(cell * 1.25) +
        "px ui-monospace, 'SF Mono', Menlo, Consolas, monospace";
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowBlur = feat.glow || (feat.bleed ? 2 : 0);
      ctx.shadowColor = feat.bleed ? 'rgba(43,36,28,.6)' : 'currentColor';
      var bounce = (feat.motion === 'bounce' || feat.motion === 'thunk') && poke > 0
        ? Math.sin(poke / 30 * Math.PI) * cell * (feat.motion === 'thunk' ? 0.5 : 1.2) : 0;
      var amp = scatter > 0 ? cell * 1.6 : poke > 0 ? cell * 0.9 :
        cell * (0.22 + 0.5 * batt.jitter + 0.35 * batt.glitch);
      if (feat.motion === 'still' || feat.motion === 'pulse-slow') amp *= 0.35;
      var flung = scatter > 0 ? scatter / 90 : 0;
      var outP2 = outProgress();
      /* explode does not fling the in-canvas cloud (oz dec 18
         14:50: that read as mass out the bottom) — the body
         is absent and the page-space glyph particles are
         the explosion */
      var blinkPeriod = 240 / batt.blink;
      var blink = scatter > 0 || guideState === 'error' ||
        (t % blinkPeriod) > blinkPeriod - 8;
      /* gaze priority (oz dec 17 01:22): cursor by default, toy
         only while it is actually moving; toy settles -> back
         to last cursor. no cursor yet / long idle -> slow drift. */
      var toySpeed0 = Math.hypot(toy.vx, toy.vy);
      var gazeTarget;
      if (toy.drag || toySpeed0 > 0.0035) {
        gazeTarget = 'toy';
      } else if (gazeAt && Date.now() - gazeAt < 12000) {
        gazeTarget = 'cursor';
      } else gazeTarget = 'drift';
      var tx, ty;
      if (gazeTarget === 'toy') {
        tx = (toy.x - 0.5) * W * 0.09; ty = (toy.y - 0.5) * H * 0.07;
      } else if (gazeTarget === 'cursor') { tx = gazeX; ty = gazeY; }
      else {
        tx = Math.sin(t / 140) * cell * 0.8;
        ty = Math.cos(t / 190) * cell * 0.5;
      }
      var eyeK = 1 - Math.pow(0.94, units);
      eyeX += (tx - eyeX) * eyeK;
      eyeY += (ty - eyeY) * eyeK;
      if (pet.dataset.petGaze !== gazeTarget) pet.dataset.petGaze = gazeTarget;
      if (!still && !toy.drag) {
        toy.vy += 0.00045 * units;
        toy.x += toy.vx * units; toy.y += toy.vy * units;
        if (toy.x < 0.07 || toy.x > 0.93) { toy.vx *= -0.72; toy.x = Math.min(0.93, Math.max(0.07, toy.x)); }
        if (toy.y > 0.9) { toy.y = 0.9; toy.vy *= -0.45; toy.vx *= 0.92; if (Math.abs(toy.vy) < 0.0025) toy.vy = 0; if (Math.abs(toy.vx) < 0.0008) toy.vx = 0; }
        if (toy.y < 0.07) { toy.y = 0.07; toy.vy *= -0.6; }
      }
      var stepT = feat.motion === 'step16' || feat.motion === 'gridstep' ||
        feat.motion === 'pixelstep' ? Math.floor(t / 8) :
        feat.motion === 'step8' ? Math.floor(t / 12) : t;
      var flick = Math.floor(stepT / (guideState === 'thinking' ? 3 : 7));
      if (guideState === 'speaking') bounce += Math.abs(Math.sin(t / 6)) * cell * 0.35;
      if (audioFx.active) {
        bounce += Math.abs(Math.sin(t / 7)) * audioFx.bob * cell * 1.6;
        amp += audioFx.churn * cell * 0.8;
      }
      if (!still && batt.hop > 0)
        bounce += Math.pow(Math.max(0, Math.sin(t / 28)), 3) * batt.hop * cell * 0.9;
      var paceX = still ? 0 : Math.sin(t / 30) * batt.pace * cell * 1.5;
      var droopY = batt.droop * cell * 1.2;
      var pulse = feat.motion === 'pulse' ? Math.sin(t / 22) * 0.02 :
        feat.motion === 'pulse-slow' ? Math.sin(t / 60) * 0.015 : 0;
      var tearY = feat.motion === 'tear' ? (t * 3) % H : -999;
      var reveal = feat.motion === 'typein' ? (t % 160) / 160 :
        feat.motion === 'typein-slow' ? (t % 320) / 320 : 1;
      var cells = cellsFor(cols, cell);
      var fontPx = Math.round(cell * 1.25);
      /* living act modulation, stacked (oz dec 19 14:47):
         every active act contributes; shape/glyph/echo use
         the primary act so the silhouette stays readable */
      var actEnv = actEnvelope();
      var actKind = act && actEnv > 0 ? act.b.kind : null;
      if (!actKind && outAct && outP2 > 0 &&
          (outAct.b.kind === 'echo' || outAct.b.kind === 'spin' ||
          outAct.b.kind === 'barrel-roll')) {
        actKind = outAct.b.kind; actEnv = Math.sin(outP2 * Math.PI);
      }
      var stackActs = activeActs().map(function (a) {
        var pp = (Date.now() - a.start) / (a.dur || a.b.dur);
        return { b: a.b, p: pp, env: Math.sin(
          Math.min(1, Math.max(0, pp)) * Math.PI) };
      }).filter(function (a) { return a.env > 0.01; });
      var kindEnv = {};
      stackActs.forEach(function (a) {
        kindEnv[a.b.kind] = Math.max(kindEnv[a.b.kind] || 0, a.env);
      });
      if (kindEnv.hop) bounce += Math.abs(Math.sin(kindEnv.hop * Math.PI * 3)) * cell * 1.1;
      if (kindEnv.wave) paceX += Math.sin(t / 5) * cell * 0.8 * kindEnv.wave;
      if (kindEnv.nap || kindEnv.yawn)
        droopY += cell * 0.9 * Math.max(kindEnv.nap || 0, kindEnv.yawn || 0);
      if (kindEnv.hiccup && kindEnv.hiccup > 0.45 && kindEnv.hiccup < 0.6)
        bounce += cell * 1.3;
      var spinAng = kindEnv.spin ? kindEnv.spin * Math.PI * 2 : 0;
      var meltK = kindEnv.melt || 0;
      /* cat repertoire modulation (oz dec 19 14:46) */
      var catActs = stackActs.filter(function (a) {
        return a.b.kind === 'cat'; });
      var catScaleX = 1, catScaleY = 1, catLean = 0;
      var cursorDir = gazeX >= 0 ? 1 : -1;
      catActs.forEach(function (a) {
        var e = a.env, ph = a.p;
        if (a.b.cat === 'rub') {
          catLean += cursorDir * cell * 1.5 * e *
            Math.sin(ph * Math.PI * 4);
          droopY += cell * 0.25 * e;
        } else if (a.b.cat === 'poke') {
          catLean += cursorDir * cell * 1.1 * e *
            Math.abs(Math.sin(ph * Math.PI * 3));
        } else if (a.b.cat === 'inspect') {
          catLean += cursorDir * cell * 0.9 * e;
          droopY -= cell * 0.35 * e;
          catScaleX *= 1 + 0.05 * e;
        } else if (a.b.cat === 'knead') {
          droopY += cell * 0.55 * e;
          catScaleY *= 1 - 0.07 * e *
            Math.abs(Math.sin(ph * Math.PI * 6));
          paceX += Math.sin(ph * Math.PI * 6) * cell * 0.35 * e;
        } else if (a.b.cat === 'loaf') {
          catScaleX *= 1 + 0.16 * e; catScaleY *= 1 - 0.18 * e;
          droopY += cell * 0.8 * e;
          /* slow blink: eyes shut most of the act */
          blink = Math.sin(ph * Math.PI * 2) > -0.25;
        } else if (a.b.cat === 'stretch') {
          catScaleX *= 1 + 0.24 * e; catScaleY *= 1 - 0.10 * e;
          droopY -= cell * 0.3 * e;
        } else if (a.b.cat === 'tail') {
          paceX += Math.sin(ph * Math.PI * 8) * cell * 0.3 * e;
        } else if (a.b.cat === 'zoomies') {
          paceX += Math.sin(ph * Math.PI * 10) * cell * 2.4 * e;
          bounce += Math.abs(Math.sin(ph * Math.PI * 7)) *
            cell * 1.2 * e;
          catScaleX *= 1 + 0.10 * e;
        } else if (a.b.cat === 'stare') {
          paceX *= 1 - 0.9 * e; blink = false;
        } else if (a.b.cat === 'knock') {
          catLean += cursorDir * cell * 0.8 * e *
            Math.sin(Math.min(1, ph * 2) * Math.PI);
        } else if (a.b.cat === 'bat') {
          catLean += cursorDir * cell * 1.2 * e *
            Math.abs(Math.sin(ph * Math.PI * 4));
          bounce += Math.abs(Math.sin(ph * Math.PI * 4)) *
            cell * 0.35 * e;
        } else if (a.b.cat === 'ear') {
          paceX *= 1 - 0.6 * e;
        } else if (a.b.cat === 'sleep') {
          catScaleX *= 1 - 0.14 * e; catScaleY *= 1 - 0.14 * e;
          droopY += cell * 0.9 * e; blink = true;
          spinAng += e * 0.35 * Math.sin(ph * Math.PI);
        }
      });
      paceX += catLean;
      /* form morph: density blend cloud<->cat, no pop.
         pose from active cat act (readable silhouettes). */
      var poseAct = catActs[0] || stackActs.filter(function (a) {
        return a.b.kind === 'nap'; })[0];
      var pose = poseAct ? catPoseFor(poseAct.b) : null;
      var posePhase = poseAct ? poseAct.p : 0;
      var nowMs = Date.now();
      if (petSettings.formPreference === 'auto' && !still &&
          nowMs >= formNextAuto && !poseAct) {
        formAutoUntil = nowMs + 20000;
        formNextAuto = nowMs + 180000; }
      var formTarget = resolveForm(petSettings,
        catActs.length > 0, formLingerUntil, formAutoUntil,
        nowMs) === 'cat' ? 1 : 0;
      var morphStep = still ? 1 : units / 48; /* ~0.8s */
      formBlend += clamp(formTarget - formBlend,
        -morphStep, morphStep);
      pet.dataset.petForm = formBlend > 0.5 ? 'cat' : 'cloud';
      pet.dataset.petFormBlend = formBlend.toFixed(2);
      if (pose) pet.dataset.petPose = pose;
      else pet.dataset.petPose = '';
      for (var gy = 0; gy < cols; gy++) {
        for (var gx = 0; gx < cols; gx++) {
          var ci = gy * cols + gx;
          var x = cells.x[ci] + paceX, y = cells.y[ci] - bounce + droopY;
          var dx = cells.dx[ci], dy = cells.dy[ci] - bounce;
          var d = cells.d[ci];
          var wob = Math.sin(stepT / 14 + d / (cell * 2)) * amp;
          var edge = W * (0.36 + 0.22 * flung + pulse - 0.045 * batt.droop + audioFx.density * 0.045);
          var shapeD = null;
          if (actKind === 'shape' || actKind === 'glyph') {
            shapeD = shapeDensity(act.b.shape ||
              (act.b.glyph === '♥' ? 'heart' :
               act.b.glyph === '★' ? 'star' : 'spiral'),
              dx / (W * 0.42), (dy) / (H * 0.42));
            if (shapeD < 0.35 - 0.3 * (1 - actEnv)) continue;
          } else if (formBlend > 0.01) {
            var catD = formDensity('cat', dx / (W * 0.42),
              dy / (H * 0.42), pose, posePhase);
            var cloudD = cells.density[ci];
            var blendD = cloudD * (1 - formBlend) +
              catD * formBlend;
            if (blendD < 0.34 - 0.10 * flung) continue;
            shapeD = blendD;
          } else if (d + wob >= edge * (1 + meltK * 0.25)) continue;
          if (gx / cols > reveal && hash(gx, gy, 3) > 0.15) continue;
          if (feat.motion === 'dither' && (gx + gy) % 2 === 0 && d > W * 0.22) continue;
          var density = shapeD != null && formBlend > 0.01 &&
              actKind !== 'shape' && actKind !== 'glyph'
            ? shapeD
            : shapeD != null
            ? cells.density[ci] * (1 - actEnv) + shapeD * actEnv
            : cells.density[ci];
          if (hash(gx, gy, flick) > density + 0.25 - 0.3 * flung - (feat.sparse || 0) - 0.18 * batt.droop + audioFx.density * 0.16) continue;
          if (!blink) {
            var headCx = W * (0.495 - 0.029 * formBlend);
            var ex1 = headCx - W * 0.08 + eyeX;
            var ex2 = headCx + W * 0.08 + eyeX;
            var ey = H * (0.46 - 0.078 * formBlend) + eyeY - bounce;
            if ((Math.abs(x - ex1) < cell * 0.85 || Math.abs(x - ex2) < cell * 0.85) &&
                Math.abs(y - ey) < cell * 1.15) continue;
          }
          var levelJitter = petSettings.glyphRotation > 0
            ? hash(gy, gx, flick) : hash(gy, gx, 0);
          var level = Math.max(0, Math.min(ramp.length - 1,
            Math.floor(((density - 0.34) / 0.66) * (ramp.length - 1) +
              (levelJitter - 0.5) * Math.max(2, ramp.length / 10))));
          if (ramp[level] === ' ') continue;
          var out = d > 0 ? flung * cell * 1.5 / d : 0;
          var px = x + dx * out + (hash(gx, gy, stepT) - 0.5) * amp;
          if (batt.glitch > 0 && hash(gx, gy, flick + 91) < batt.glitch * 0.22)
            px += (hash(gy, gx, flick) - 0.5) * cell * 3 * batt.glitch;
          var py = y + dy * out + (hash(gy, gx, stepT) - 0.5) * amp * 0.6;
          if (feat.motion === 'wave') px += Math.sin(py / (cell * 3) + t / 16) * cell * 0.7;
          if (feat.motion === 'tear' && Math.abs(py - tearY) < cell * 1.6) px += cell * 2.2;
          if (feat.motion === 'gridlock' || feat.motion === 'gridstep') {
            px = Math.round(px / cell) * cell; py = Math.round(py / cell) * cell;
          }
          if (feat.motion === 'radar') {
            var ang = Math.atan2(dy, dx);
            var sweep = (t / 40) % (Math.PI * 2);
            var diff = Math.abs(((ang - sweep) % (Math.PI * 2) + Math.PI * 3) % (Math.PI * 2) - Math.PI);
            if (diff > 2.4 && hash(gx, gy, flick) > 0.35) continue;
          }
          if (feat.chroma) {
            ctx.globalAlpha = 0.45;
            ctx.fillStyle = '#ff00c8';
            drawGlyph(ctx, ramp[level], px - cell * 0.35, py, cell);
            ctx.fillStyle = '#00e5d0';
            drawGlyph(ctx, ramp[level], px + cell * 0.35, py, cell);
            ctx.globalAlpha = 1;
          }
          if (spinAng) {
            var cosS = Math.cos(spinAng), sinS = Math.sin(spinAng);
            var rx = px - W / 2, ry = py - H / 2;
            px = W / 2 + rx * cosS - ry * sinS;
            py = H / 2 + rx * sinS + ry * cosS;
          }
          if (meltK) {
            py += meltK * Math.max(0, dy) * 0.35;
            px += (px - W / 2) * meltK * 0.3;
          }
          if (catScaleX !== 1 || catScaleY !== 1) {
            px = W / 2 + (px - W / 2) * catScaleX;
            py = H / 2 + (py - H / 2) * catScaleY + droopY * 0.2;
          }
          var glyphCh = actKind === 'glyph' && density > 0.45
            ? act.b.glyph
            : ramp[rotatedLevel(ramp, level, gx, gy, t,
                petSettings.glyphRotation)];
          ctx.fillStyle = colorFor(gx, gy, density, cols);
          if (actKind === 'echo') {
            ctx.globalAlpha = 0.35 * actEnv;
            drawGlyph(ctx, glyphCh, px + cell * 1.6 * actEnv,
              py - cell * 0.8 * actEnv, cell);
            ctx.globalAlpha = 1;
          }
          drawGlyph(ctx, glyphCh, px, py, cell);
          frameGlyphs.push({ ch: glyphCh, x: px, y: py,
            col: ctx.fillStyle, fontPx: fontPx });
        }
      }
      ctx.shadowBlur = 0;
      if (batt.sparkle + audioFx.sparkle > 0.02) {
        var sparks = Math.round((batt.sparkle + audioFx.sparkle) * 14);
        for (var sp = 0; sp < sparks; sp++) {
          var sAng = hash(sp, 7, 3) * Math.PI * 2;
          var sRad = W * (0.30 + 0.16 * hash(sp, 11, 5));
          var rise = still ? 0 : ((t * 0.6 + sp * 37) % 60) / 60;
          ctx.globalAlpha = 0.35 + 0.65 * batt.sparkle * (1 - rise);
          ctx.fillStyle = colorFor(sp * 5, sp * 3, 0.95, cols);
          var sparkCh = sp % 3 === 0 ? '*' : sp % 3 === 1 ? '+' : '.';
          var sparkX = W / 2 + Math.cos(sAng) * sRad + paceX;
          var sparkY = H / 2 + Math.sin(sAng) * sRad -
            rise * cell * 2.2 + droopY;
          ctx.fillText(sparkCh, sparkX, sparkY);
          frameGlyphs.push({ ch: sparkCh, x: sparkX, y: sparkY,
            col: ctx.fillStyle, fontPx: fontPx });
        }
        ctx.globalAlpha = 1;
      }
      if (actKind === 'constellation') {
        ctx.save();
        ctx.globalAlpha = 0.75 * actEnv;
        ctx.strokeStyle = colorFor(2, 2, 0.9, cols);
        ctx.lineWidth = 1;
        var pts = [];
        for (var cp = 0; cp < 9; cp++)
          pts.push([W / 2 + (hash(cp, 21, 4) - 0.5) * W * 0.8,
                    H / 2 + (hash(cp, 33, 6) - 0.5) * H * 0.8]);
        ctx.beginPath();
        pts.forEach(function (pt, i) {
          if (i) ctx.lineTo(pt[0], pt[1]); else ctx.moveTo(pt[0], pt[1]);
        });
        ctx.stroke();
        pts.forEach(function (pt) { ctx.fillText('*', pt[0], pt[1]); });
        ctx.restore();
      }
      if (actKind === 'nap') {
        ctx.save();
        ctx.globalAlpha = actEnv;
        ctx.fillStyle = colorFor(4, 4, 0.9, cols);
        ctx.fillText('z', W * 0.68, H * 0.30 - actEnv * cell);
        ctx.fillText('Z', W * 0.76, H * 0.20 - actEnv * cell * 1.6);
        ctx.restore();
      }
      if (actKind === 'sparkle') {
        for (var sb = 0; sb < 22; sb++) {
          var sbA = hash(sb, 41, 2) * Math.PI * 2;
          var sbR = W * 0.44 * actEnv * (0.5 + hash(sb, 43, 3));
          ctx.globalAlpha = 1 - actEnv * 0.6;
          ctx.fillStyle = colorFor(sb * 3, sb, 0.95, cols);
          ctx.fillText(sb % 2 ? '*' : '+',
            W / 2 + Math.cos(sbA) * sbR,
            H / 2 + Math.sin(sbA) * sbR);
        }
        ctx.globalAlpha = 1;
      }
      /* cat marks: glyph paw/tail/?/zzz — shape carries it */
      catActs.forEach(function (a) {
        ctx.save();
        ctx.globalAlpha = 0.9 * a.env;
        ctx.fillStyle = colorFor(6, 6, 0.95, cols);
        var side = cursorDir;
        if (a.b.cat === 'poke' || a.b.cat === 'rub' ||
            a.b.cat === 'knock' || a.b.cat === 'bat') {
          var pawX = W / 2 + side * W * (0.34 +
            0.10 * Math.abs(Math.sin(a.p * Math.PI * 3)));
          var pawY = H * 0.62 - Math.abs(
            Math.sin(a.p * Math.PI * 3)) * cell * 1.4;
          ctx.fillText('∴', pawX, pawY);
          ctx.fillText('·', pawX - side * cell, pawY + cell * 0.5);
        } else if (a.b.cat === 'inspect') {
          ctx.fillText('?', W / 2 + side * W * 0.38,
            H * 0.28 - Math.sin(a.p * Math.PI) * cell);
        } else if (a.b.cat === 'tail') {
          for (var tg = 0; tg < 6; tg++) {
            var tAng = -0.6 + tg * 0.28 +
              Math.sin(a.p * Math.PI * 8 + tg) * 0.35;
            ctx.fillText(tg % 2 ? '~' : '-',
              W / 2 - side * (W * 0.36 + tg * cell * 0.9),
              H * 0.72 + Math.sin(tAng) * cell * (1 + tg * 0.35));
          }
        } else if (a.b.cat === 'knead') {
          ctx.fillText('∴', W * 0.38, H * 0.84 +
            Math.abs(Math.sin(a.p * Math.PI * 6)) * cell * 0.4);
          ctx.fillText('∴', W * 0.62, H * 0.84 +
            Math.abs(Math.cos(a.p * Math.PI * 6)) * cell * 0.4);
        } else if (a.b.cat === 'stretch') {
          ctx.fillText('o', W / 2 + side * W * 0.30, H * 0.46);
        } else if (a.b.cat === 'sleep' || a.b.cat === 'loaf') {
          ctx.fillText('z', W * 0.70, H * 0.30 - a.env * cell);
          if (a.b.cat === 'sleep')
            ctx.fillText('Z', W * 0.78, H * 0.20 - a.env * cell * 1.6);
        } else if (a.b.cat === 'stare') {
          ctx.fillText('·', W * 0.415 + eyeX, H * 0.46 + eyeY);
          ctx.fillText('·', W * 0.575 + eyeX, H * 0.46 + eyeY);
        }
        ctx.restore();
      });
      /* container-bound theme accessory (synthwave horizon
         grid, frames, scanlines, glass…) stays home; the toy
         stays home too. floating = glyph cloud only. */
      if (!floatState) { accessory(cell); drawToy(cell); }
      if (floatState) ctx.restore();
      for (var s = 0; s < scars; s++) {
        var ang3 = t / 160 + s * 2.399963;
        var rad = W * 0.44 + Math.sin(t / 50 + s) * cell * 0.4;
        ctx.fillStyle = colorFor(s * 7, s * 3, 0.85, cols);
        var scarCh = ramp[1 + ((s * 37) % (ramp.length - 1))];
        var scarX = W / 2 + Math.cos(ang3) * rad;
        var scarY = H / 2 + Math.sin(ang3) * rad;
        ctx.fillText(scarCh, scarX, scarY);
        frameGlyphs.push({ ch: scarCh, x: scarX, y: scarY,
          col: ctx.fillStyle, fontPx: fontPx });
      }
      lastGlyphs = frameGlyphs;
      lastGlyphZoom = floatZoom;
    }
    if (still) { draw(); return { setTheme: setTheme, poke: pokePet, setState: setState, setBattery: setBattery, toy: toy,
      gaze: function () { return { x: eyeX, y: eyeY, target: pet.dataset.petGaze }; },
      act: function () { return act ? act.b.id : null; },
      doBehavior: function (id) { var b = BEHAVIORS.filter(function (x) { return x.id === id; })[0]; return startAct(b, lastMouse, 'manual'); } }; }
    var last = 0;
    (function loop(now) {
      requestAnimationFrame(loop);
      if (document.hidden || !now) { last = now || 0; return; }
      var units = last ? Math.min(3, (now - last) / 16.667) : 1;
      last = now;
      draw(units);
    })(0);
    if (petSettings.chaseMode === 'follow' ||
        petSettings.chaseMode === 'wander')
      startPersistent(petSettings.chaseMode);
    return { setTheme: setTheme, poke: pokePet, setState: setState, setBattery: setBattery, toy: toy,
      gaze: function () { return { x: eyeX, y: eyeY, target: pet.dataset.petGaze }; },
      act: function () { return act ? act.b.id : null; },
      doBehavior: function (id) { var b = BEHAVIORS.filter(function (x) { return x.id === id; })[0]; return startAct(b, lastMouse, 'manual'); } };
  }
  global.CasuPet = { mount: mount, FEATURES: FEATURES, FULL: FULL,
    featureFor: featureFor, batteryBehavior: batteryBehavior,
    effectiveState: effectiveState, normalizeBattery: normalizeBattery,
    BATTERY_DIMS: BATTERY_DIMS, BEHAVIORS: BEHAVIORS,
    sampleBehavior: sampleBehavior, clickTier: clickTier,
    shapeDensity: shapeDensity, seededRng: seededRng,
    formDensity: formDensity, catPoseFor: catPoseFor,
    formWeight: formWeight, resolveForm: resolveForm,
    movementTarget: movementTarget, FORM_IDS: FORM_IDS,
    MOVEMENT_IDS: MOVEMENT_IDS,
    PET_SETTINGS_DEFAULTS: PET_SETTINGS_DEFAULTS,
    normalizePetSettings: normalizePetSettings,
    readPetSettings: readPetSettings,
    disabledBehaviors: disabledBehaviors,
    LEGACY_ACT_IDS: LEGACY_ACT_IDS,
    toyCatchChance: toyCatchChance,
    chaseDesired: chaseDesired, floatStep: floatStep,
    returnPlan: returnPlan,
    wanderDecision: wanderDecision, wanderTarget: wanderTarget,
    scrollThreshold: scrollThreshold,
    explodePlan: explodePlan, explodeStep: explodeStep,
    GLYPH_PALETTES: GLYPH_PALETTES,
    sanitizeGlyphRamp: sanitizeGlyphRamp,
    paletteRamp: paletteRamp, rotatedLevel: rotatedLevel,
    emissionRate: emissionRate, emissionStep: emissionStep,
    selectPhysicsRects: selectPhysicsRects,
    PHYSICS_SELECTOR: PHYSICS_SELECTOR,
    wobbleState: wobbleState,
    wobbleImpulseState: wobbleImpulseState,
    wobbleStep: wobbleStep, wobbleTransform: wobbleTransform,
    blockDensity: blockDensity, drawGlyph: drawGlyph,
    audioBands: audioBands,
    audioReactiveParams: audioReactiveParams,
    NEUTRAL_AUDIO: NEUTRAL_AUDIO,
    EMISSION_CAP: EMISSION_CAP,
    component: { id: 'pet', version: 1,
      settings: Object.keys(PET_SETTINGS_DEFAULTS) } };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = global.CasuPet;
  }
  if (typeof document !== 'undefined' && document.querySelectorAll) {
    var boot = function () {
      var nodes = document.querySelectorAll('canvas[data-casu-pet]');
      for (var i = 0; i < nodes.length; i++) {
        mount(nodes[i], { cols: parseInt(nodes[i].dataset.cols || '44', 10) });
      }
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', boot);
    } else boot();
  }
})(typeof window !== 'undefined' ? window : globalThis);
