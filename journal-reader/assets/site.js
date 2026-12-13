/* site.js — journal-reader: theme-selector bridge (see below). The theme
   selector, living-background tiers and glyph field now come from
   /assets/shared/js/*. The ENTRIES data and the per-page app logic
   stay inline (data / differs by slug). */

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
