/* shared/js/theme-selector.js — unified theme selector mount for
   the hub-language properties (dec 13 2026 rollout).
   SINGLE SOURCE OF TRUTH: edit here, run shared/sync-themes.py,
   redeploy adopters. do not edit copies in individual properties.

   what it does:
   - replaces the legacy theme-toggle.js behaviour: the existing
     #themeToggle button (labelled "◐ theme") opens a panel that
     mounts the shared selector component hosted at
     themes.casuconsulto.click (progressive enhancement: endpoint
     down = panel says so, theme still applies, page usable).
   - on load, mounts once into a hidden node so a legacy
     casuconsulto-theme light/dark pick is adopted into the
     casu-theme cookie per CONTRACT.md (light->paper, dark->hub);
     the boot snippet already painted it pre-paint.
   - hub easter egg: with data-gate="pet" the button stays hidden
     until the pet mini-glitch (button.casu-pet, upper left) has
     been poked data-pokes times (default 7). hub default face is
     otherwise unchanged.

   configure on the script tag:
     <script src="/assets/shared/js/theme-selector.js"
             data-host="plates" data-default-theme="hub" defer></script>
   data-host = this property's origin slug (its themes list first;
   for hub-language properties with no origin themes it just names
   the host). data-themes optional subset. requires in <head>:
   boot snippet inline, themes-hub.css after site.css, hosted
   selector.css + selector.js (defer). */
(function () {
  'use strict';
  var script = document.currentScript;
  var cfg = (script && script.dataset) || {};
  /* no hardcoded theme list: the hosted component's catalogue is
     the list (24 since the material batch dec 13 2026,
     origin trackist, grouped by origin there). fonts are ours to
     declare — the slugs this pattern vendors. */
  var FONTS = ['gohu', 'bigblueterm', 'shuretechmono', 'system',
    'proggyclean', '3270', 'lekton', 'daddytimemono', 'hack',
    'fantasquesansm', 'mononoki', 'heavydata', 'departuremono',
    'monoid'];

  function mountOptions() {
    var opts = {
      host: cfg.host || location.hostname.split('.')[0],
      defaultTheme: cfg.defaultTheme || 'hub',
      fonts: FONTS,
      mode: 'both'
    };
    if (cfg.themes) opts.themes = cfg.themes.split(',');
    return opts;
  }

  var panel = null, mountEl = null, mounted = null, adopted = false;

  function ensurePanel() {
    if (panel) return panel;
    panel = document.createElement('section');
    panel.className = 'casu-theme-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'theme selector');
    panel.hidden = true;
    var head = document.createElement('div');
    head.className = 'casu-theme-head';
    var h = document.createElement('h2');
    h.textContent = 'theme · palette · font';
    var close = document.createElement('button');
    close.type = 'button';
    close.textContent = '× close';
    close.addEventListener('click', closePanel);
    head.appendChild(h);
    head.appendChild(close);
    mountEl = document.createElement('div');
    panel.appendChild(head);
    panel.appendChild(mountEl);
    document.body.appendChild(panel);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !panel.hidden) closePanel();
    });
    return panel;
  }

  function openPanel() {
    ensurePanel();
    panel.hidden = false;
    if (!window.CasuThemes) {
      mountEl.innerHTML = '<p class="casu-unavailable">theme ' +
        'selector unavailable right now — your current theme ' +
        'still applies.</p>';
      return;
    }
    if (!mounted) {
      mountEl.innerHTML = '';
      var opts = mountOptions();
      opts.onApply = closePanel; /* single apply closes (dashboard ref) */
      opts.onCancel = closePanel; /* cancel reverts and closes the
                                     panel too (dec 13, 2026) */
      mounted = window.CasuThemes.mount(mountEl, opts);
      adopted = true;
    }
  }

  function closePanel() {
    if (panel) panel.hidden = true;
    /* destroying the mount reverts any unapplied draft preview
       (contract: preview writes nothing, apply persists). */
    if (mounted && mounted.destroy) mounted.destroy();
    mounted = null;
  }

  /* legacy adoption: one hidden mount on load transcribes a
     legacy pick into the cookie (contract's single exception to
     write-only-on-apply). no legacy pick + no cookie = the
     component writes nothing. */
  function adoptLegacy() {
    if (adopted || !window.CasuThemes) return;
    var tmp = document.createElement('div');
    tmp.hidden = true;
    document.body.appendChild(tmp);
    var opts = mountOptions(); opts.mode = 'themes';
    var m = window.CasuThemes.mount(tmp, opts);
    adopted = true;
    if (m && m.destroy) m.destroy();
    tmp.remove();
  }

  function init() {
    var btn = document.getElementById('themeToggle');
    if (btn) {
      btn.textContent = '◐ theme';
      btn.setAttribute('aria-label', 'open the theme selector');
      btn.removeAttribute('aria-pressed');
      btn.addEventListener('click', openPanel);
    }
    if (cfg.gate === 'pet') {
      /* hub easter egg: selector only behind poking the pet
         mini-glitch in the upper left (oz, dec 11 2026). */
      if (btn) btn.hidden = true;
      var pet = document.querySelector('.casu-pet');
      if (!pet) {
        pet = document.createElement('button');
        pet.type = 'button';
        pet.className = 'casu-pet';
        pet.textContent = '◐';
        pet.setAttribute('aria-label', 'pet mini-glitch');
        document.body.appendChild(pet);
      }
      var pokes = 0;
      var need = parseInt(cfg.pokes || '7', 10);
      pet.addEventListener('click', function () {
        pokes += 1;
        pet.textContent = pokes % 2 ? '◑' : '◐';
        if (pokes >= need) {
          if (btn) { btn.hidden = false; btn.focus(); }
          openPanel();
        }
      });
    }
    /* selector.js is deferred like us; if it beat us here adopt
       now, else wait for load. */
    if (window.CasuThemes) adoptLegacy();
    else window.addEventListener('load', adoptLegacy);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
