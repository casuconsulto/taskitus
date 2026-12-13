/* markus-mirror assets/site.js — per-property JS shared by all six pages.
   The measured-glitch loop (verbatim from the old inline scripts) plus the
   theme-redraw hook: the old inline theme toggle redrew the glyph field
   after flipping data-theme so its pale glyphs re-tint for paper. The
   the shared theme-selector.js (dec 13 2026) opens the selector panel
   from the same button and does not redraw, so this listener — attached
   after the selector helper's, since site.js loads last — preserves it. */
/* measured glitch: one brief effect on one chrome element every ~18-40s.
   Never on body text, never on the element under the cursor or holding focus,
   never while the tab is hidden, fully off under prefers-reduced-motion. */
(function(){
  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!reduce) {
    var pool = document.querySelectorAll("h1, h2, h3, .chips button, #send");
    var fx = ["fx-rgb", "fx-jitter", "fx-band"];
    var tick = function(){
      if (pool.length) {
        var el = pool[Math.floor(Math.random() * pool.length)];
        if (el && !document.hidden && !el.contains(document.activeElement) && !(el.matches && el.matches(":hover"))) {
          var c = fx[Math.floor(Math.random() * fx.length)];
          el.classList.add("glitching", c);
          setTimeout(function(){ el.classList.remove("glitching", c); }, 480);
        }
      }
      setTimeout(tick, 18000 + Math.random() * 22000);
    };
    setTimeout(tick, 12000 + Math.random() * 8000);
  }
})();

/* theme redraw (see header): runs when the selector button is clicked,
   so window.__glyph.redraw() reads the current theme. */
(function(){
  var btn = document.getElementById("themeToggle");
  if(!btn) return;
  btn.addEventListener("click", function(){ if(window.__glyph) window.__glyph.redraw(); });
})();
