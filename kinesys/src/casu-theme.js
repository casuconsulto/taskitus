/* casu-theme.js — kinesys theme selector mount (dec 13 2026,
   rollout batch c2). the shared component is hosted at
   themes.casuconsulto.click; contract is CONTRACT.md in
   ozmos343/themes. progressive enhancement: if the endpoint is
   down, CasuThemes never defines itself, the panel says so, and
   the theme from the boot snippet + vendored css still applies.
   the root page and the playground share this file (served from
   /src/casu-theme.js, since src is in the deploy set and a root
   assets/ is not). the playground's react chrome carries the
   button once rebuilt; until then a floating button stands in,
   because the built bundle is stale against src and adoption
   does not smuggle a rebuild. */
(function () {
  'use strict';
  var FONTS = ['gohu', 'bigblueterm', 'shuretechmono', 'system',
    'proggyclean', '3270', 'lekton', 'daddytimemono', 'hack',
    'fantasquesansm', 'mononoki', 'heavydata',
    'departuremono', 'monoid'];
  var HOST = 'kinesys';
  var CREATE_FLOATING = true;

  function mountOptions() {
    return { host: HOST, defaultTheme: 'hub',
              fonts: FONTS.slice(), mode: 'both' };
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
    h.textContent = 'theme \u00b7 palette \u00b7 font';
    var close = document.createElement('button');
    close.type = 'button';
    close.textContent = '\u00d7 close';
    close.addEventListener('click', closePanel);
    head.appendChild(h);
    head.appendChild(close);
    var note = document.createElement('p');
    note.className = 'casu-theme-note';
    note.textContent = 'a theme is a reskin, a palette is a color ' +
      'scheme inside it, and the font follows the theme unless ' +
      'you lock it. your pick is remembered across ' +
      'casuconsulto.click.';
    mountEl = document.createElement('div');
    panel.appendChild(head);
    panel.appendChild(note);
    panel.appendChild(mountEl);
    document.body.appendChild(panel);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !panel.hidden) closePanel();
    });
    return panel;
  }

  function syncButtons(open) {
    document.querySelectorAll('[data-casu-theme-button]')
      .forEach(function (b) {
        b.setAttribute('aria-expanded', String(open));
      });
  }

  function openPanel() {
    ensurePanel();
    panel.hidden = false;
    syncButtons(true);
    if (!window.CasuThemes) {
      mountEl.innerHTML = '<p class="casu-unavailable">theme ' +
        'selector unavailable right now \u2014 your current theme ' +
        'still applies.</p>';
      return;
    }
    if (!mounted) {
      mountEl.innerHTML = '';
      var opts = mountOptions();
      /* picks persist immediately (oz dec 18 2026): no apply
         button, selecting must not close; x/escape closes. */
      mounted = window.CasuThemes.mount(mountEl, opts);
      adopted = true;
    }
  }

  function closePanel() {
    if (panel) panel.hidden = true;
    syncButtons(false);
    /* destroying the mount reverts any unapplied draft preview
       (contract: preview writes nothing, apply persists). */
    if (mounted && mounted.destroy) mounted.destroy();
    mounted = null;
  }

  /* adopt a legacy casuconsulto-theme pick into the casu-theme
     cookie on load (the contract's one non-apply write), via a
     throwaway mount, so migration does not wait for the panel.
     no legacy pick + no cookie = the component writes nothing.
     kinesys never had the legacy toggle; the mount is a no-op
     unless a pick exists, and keeps the contract pattern. */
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
    document.addEventListener('click', function (e) {
      var btn = e.target.closest &&
        e.target.closest('[data-casu-theme-button]');
      if (!btn) return;
      if (panel && !panel.hidden) closePanel(); else openPanel();
    });
    if (CREATE_FLOATING &&
        !document.querySelector('[data-casu-theme-button]')) {
      /* no chrome button in the dom (yet): float one, and retire
         it if a real chrome button shows up later. */
      var fb = document.createElement('button');
      fb.type = 'button';
      fb.className = 'casu-theme-btn casu-theme-btn--floating';
      fb.setAttribute('data-casu-theme-button', '');
      fb.setAttribute('data-casu-theme-floating', '');
      fb.setAttribute('aria-haspopup', 'true');
      fb.setAttribute('aria-expanded', 'false');
      fb.textContent = '\u25d0 theme';
      document.body.appendChild(fb);
      if (window.MutationObserver) {
        var obs = new MutationObserver(function () {
          var real = document.querySelector(
            '[data-casu-theme-button]:not([data-casu-theme-floating])');
          if (real) { fb.remove(); obs.disconnect(); }
        });
        obs.observe(document.body, { childList: true, subtree: true });
      }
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
