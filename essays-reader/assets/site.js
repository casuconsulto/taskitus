/* site.js — essays-reader: scripts repeated byte-identically on every
   page of this property (ground toggle + measured-glitch ticker),
   extracted from the previously inline script. The theme selector,
   living-background tiers and glyph field now come from
   /assets/shared/js/*. The ESSAYS corpus and the per-page app logic
   stay inline (data / differs by slug). */
(function(){
  var btn = document.getElementById("groundToggle");
  if (!btn) return;
  function sync(){
    var grey = document.documentElement.getAttribute("data-ground") === "grey";
    btn.setAttribute("aria-pressed", grey ? "true" : "false");
    btn.textContent = grey ? "\u25d0 cream" : "\u25d0 pale grey";
    btn.setAttribute("aria-label", grey ? "Ground: pale grey; switch to cream" : "Ground: cream; switch to pale grey");
  }
  btn.addEventListener("click", function(){
    var next = document.documentElement.getAttribute("data-ground") === "grey" ? "cream" : "grey";
    document.documentElement.setAttribute("data-ground", next);
    try { window.localStorage.setItem("essays-ground", next); } catch(e){}
    sync();
  });
  sync();
})();
var reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
/* measured glitch: one brief effect on one chrome element every ~18-40s.
   Never on body text, never on the element under the cursor or holding focus,
   never while the tab is hidden, fully off under prefers-reduced-motion. */
if (!reduce) {
  var pool = document.querySelectorAll("h1, h2, .essay-title, .reader-pos, .masthead .stats");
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

/* theme-selector bridge (dec 13 2026 rollout): redraw the glyph
   field when the applied theme changes, so glyph colours follow.
   the selector itself is shared/js/theme-selector.js. */
(function(){
  var mo = new MutationObserver(function(muts){
    for (var i = 0; i < muts.length; i++) {
      if (muts[i].attributeName === "data-theme") {
        if (window.__glyph && window.__glyph.redraw) window.__glyph.redraw();
        break;
      }
    }
  });
  mo.observe(document.documentElement, { attributes:true, attributeFilter:["data-theme"] });
})();
