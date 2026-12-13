// IPA Playground UI — static port of the original space's App.tsx.
// Same layout, same phoneme keyboard, same theme. Query engine is
// IpaCore (ipa-core.js) over the bundled lexicon.json.
// Saves live in browser localStorage ('ipa-playground-saves-v1'); nothing
// is sent anywhere.
(function () {
  var LS_KEY = 'ipa-playground-saves-v1';

  // Exact lists from the original App.tsx.
  var VOWELS = ["i", "ɪ", "ɛ", "æ", "ɑ", "ɔ", "ʊ", "u", "ʌ", "ə", "ɝ", "ɚ", "aɪ", "aʊ", "eɪ", "oʊ", "ɔɪ"];
  var CONSONANTS = ["p", "b", "t", "d", "k", "ɡ", "f", "v", "θ", "ð", "s", "z", "ʃ", "ʒ", "tʃ", "dʒ", "h", "m", "n", "ŋ", "l", "ɹ", "w", "j"];
  var VOWEL_SET = {};
  VOWELS.forEach(function (v) { VOWEL_SET[v] = true; });
  var OPERATORS = ["*", "?", "^", "$"];
  var CLASSES = ["{vowel}", "{consonant}", "{voiced}", "{voiceless}"];
  var ALL_TOKENS = VOWELS.concat(CONSONANTS, OPERATORS).sort(function (a, b) { return b.length - a.length; });
  var EXAMPLE_PATTERNS = ["*ɪdʒ$", "^kɑɹ", "{vowel}ŋ$", "^k?t$", "*aɪ$", "ʃ*ʃ$"];
  var KIND_LABEL = { rhyme: "Rhyme", slant: "Slant", assonance: "Assonance" };
  var KIND_RULE = {
    rhyme: "same rime, different onset",
    slant: "same final coda, different stressed vowel",
    assonance: "same stressed vowel, anything else"
  };
  var KINDS = ["rhyme", "slant", "assonance"];

  // Exact port of removeLastToken from App.tsx.
  function removeLastToken(s) {
    var t = s.replace(/\s+$/, "");
    if (!t) return "";
    if (t.charAt(t.length - 1) === "}") {
      var idx = t.lastIndexOf("{");
      if (idx !== -1) return t.slice(0, idx);
    }
    for (var i = 0; i < ALL_TOKENS.length; i++) {
      var tok = ALL_TOKENS[i];
      if (t.slice(t.length - tok.length) === tok) return t.slice(0, t.length - tok.length);
    }
    return t.slice(0, -1);
  }

  var ready = false;
  var mode = 'pattern';
  var pattern = '*ɪdʒ$';
  var submittedPattern = '*ɪdʒ$';
  var patternLimit = 60;   // original App.tsx: 60, "Show more" +100 up to 500
  var relatedLimit = 60;   // same for the related list
  var word = 'cartilage';
  var submittedWord = 'cartilage';
  var kind = null;
  var expanded = null; // word whose pattern row is expanded, or null

  var statsEl = document.getElementById('statsLine');
  var patternInput = document.getElementById('patternInput');
  var wordInput = document.getElementById('wordInput');
  var patternOut = document.getElementById('patternOut');
  var lookupOut = document.getElementById('lookupOut');
  var relatedOut = document.getElementById('relatedOut');
  var kindGrid = document.getElementById('kindGrid');

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // ---- saves (localStorage, same key as the previous static port) ----
  function loadSaves() {
    try { return JSON.parse(localStorage.getItem(LS_KEY) || '[]'); } catch (e) { return []; }
  }
  function storeSaves(list) {
    try { localStorage.setItem(LS_KEY, JSON.stringify(list)); } catch (e) {}
  }
  function saveIdFor(word_, ipa) {
    var list = loadSaves();
    for (var i = 0; i < list.length; i++) {
      if (list[i].word === word_ && list[i].ipa === ipa) return list[i];
    }
    return null;
  }
  function isSaved(word_, ipa) { return !!saveIdFor(word_, ipa); }
  function toggleSave(e) {
    var list = loadSaves();
    var found = -1;
    for (var i = 0; i < list.length; i++) {
      if (list[i].word === e.word && list[i].ipa === e.ipa) { found = i; break; }
    }
    if (found !== -1) list.splice(found, 1);
    else {
      list.unshift({ word: e.word, ipa: e.ipa, phonemeStr: e.phonemeStr, variant: e.variant, savedAt: Date.now() });
      if (list.length > 200) list.length = 200; // original listSaves caps at 200
    }
    storeSaves(list);
    renderSaves();
    renderPatternResults();
    renderLookup();
  }

  // ---- rendering helpers (mirror App.tsx's PhonemeChips / Breakdown) ----
  function phonemeChips(phonemes) {
    return '<span class="chips">' + phonemes.map(function (p) {
      return '<span class="chip ' + (VOWEL_SET[p] ? 'v' : 'c') + '">' + esc(p) + '</span>';
    }).join('') + '</span>';
  }
  function breakdownHtml(entry) {
    var rows = [
      ['rime', entry.rime || '—'],
      ['onset', entry.onset || '—'],
      ['coda', entry.coda || '—'],
      ['nucleus', entry.nucleus || '—'],
      ['syllables', String(entry.syllables)],
      ['stress', entry.stress || '—']
    ];
    return '<div>' + phonemeChips(entry.phonemes || []) +
      '<dl class="breakdown">' + rows.map(function (r) {
        return '<div><dt>' + r[0] + '</dt><dd>' + esc(r[1]) + '</dd></div>';
      }).join('') + '</dl></div>';
  }
  function kindPillsHtml(word_) {
    return '<div class="pills">' + KINDS.map(function (k) {
      return '<button type="button" class="pill" data-kind-pill="' + k + '" data-kind-word="' + esc(word_) + '">' + KIND_LABEL[k] + '</button>';
    }).join('') + '</div>';
  }
  function saveBtnHtml(entry) {
    var saved = isSaved(entry.word, entry.ipa);
    return '<button type="button" class="save-btn' + (saved ? ' saved' : '') + '" data-save-word="' + esc(entry.word) + '" data-save-variant="' + entry.variant + '">' +
      (saved ? '★ Saved' : '☆ Save') + '</button>';
  }

  function resultRowHtml(e, expandable) {
    var isOpen = expandable && expanded === e.word;
    var html = '<li><button type="button" class="row-btn" data-row-word="' + esc(e.word) + '" data-row-variant="' + e.variant + '"' + (expandable ? ' data-expandable="true"' : '') + ' aria-expanded="' + (expandable ? (isOpen ? 'true' : 'false') : 'false') + '">' +
      '<span class="w">' + esc(e.word) + '</span>' +
      (e.variant > 0 ? '<span class="vb">v' + (e.variant + 1) + '</span>' : '') +
      '<span class="ipa">' + esc(e.ipa) + '</span></button>';
    if (isOpen) {
      var vars = IpaCore.lookup(e.word);
      var detail = null;
      for (var i = 0; i < vars.length; i++) { if (vars[i].variant === e.variant) { detail = vars[i]; break; } }
      if (!detail) detail = vars[0];
      html += '<div class="expanded">' +
        (detail ? breakdownHtml(detail) : '<p class="empty">Loading…</p>') +
        '<div class="pills">' + KINDS.map(function (k) {
          return '<button type="button" class="pill" data-kind-pill="' + k + '" data-kind-word="' + esc(e.word) + '">' + KIND_LABEL[k] + '</button>';
        }).join('') + saveBtnHtml(e) + '</div></div>';
    }
    return html + '</li>';
  }

  function bindDynamic(container) {
    container.querySelectorAll('[data-row-word]').forEach(function (el) {
      el.addEventListener('click', function () {
        var w = el.getAttribute('data-row-word');
        if (el.getAttribute('data-expandable') === 'true') {
          expanded = (expanded === w) ? null : w;
          renderPatternResults();
        } else {
          jumpToWord(w, null);
        }
      });
    });
    container.querySelectorAll('[data-kind-pill]').forEach(function (el) {
      el.addEventListener('click', function () {
        jumpToWord(el.getAttribute('data-kind-word'), el.getAttribute('data-kind-pill'));
      });
    });
    container.querySelectorAll('[data-save-word]').forEach(function (el) {
      el.addEventListener('click', function () {
        var vars = IpaCore.lookup(el.getAttribute('data-save-word'));
        var v = null;
        for (var i = 0; i < vars.length; i++) {
          if (vars[i].variant === parseInt(el.getAttribute('data-save-variant'), 10)) { v = vars[i]; break; }
        }
        if (!v) v = vars[0];
        if (v) toggleSave(v);
      });
    });
  }

  // ---- pattern ----
  var lastPatternRes = null;
  function renderPatternResults() {
    if (!lastPatternRes) { patternOut.innerHTML = ''; return; }
    var res = lastPatternRes.res, pat = lastPatternRes.pattern;
    if (!res.total) {
      patternOut.innerHTML = '<p class="empty">Nothing matches that pattern. Loosen it — drop an anchor, swap a phoneme for ? or a class.</p>';
      return;
    }
    var html = '<p class="count-line">' + res.total.toLocaleString() + ' ' + (res.total === 1 ? 'match' : 'matches') +
      (res.total > res.results.length ? '<span class="dim"> · showing ' + res.results.length + '</span>' : '') + '</p>' +
      '<ul class="list">' + res.results.map(function (e) { return resultRowHtml(e, true); }).join('') + '</ul>';
    // Original App.tsx:489-497 — "Show more" adds 100 up to 500.
    if (res.total > res.results.length && patternLimit < 500) {
      html += '<button type="button" class="show-more" data-show-more-pattern aria-label="Show more pattern results">Show more</button>';
    }
    patternOut.innerHTML = html;
    var moreBtn = patternOut.querySelector('[data-show-more-pattern]');
    if (moreBtn) moreBtn.addEventListener('click', function () {
      patternLimit = Math.min(500, patternLimit + 100);
      queryPattern();
    });
    bindDynamic(patternOut);
  }

  function queryPattern() {
    if (!ready) { patternOut.innerHTML = '<p class="empty">lexicon still loading…</p>'; return; }
    var next = patternInput.value.trim();
    if (!next) return;
    submittedPattern = next;
    var res;
    try { res = IpaCore.patternQuery(next, patternLimit); }
    catch (err) {
      patternOut.innerHTML = '<div class="error-box">Bad pattern: ' + esc(err.message) + '</div>';
      lastPatternRes = null;
      return;
    }
    lastPatternRes = { res: res, pattern: next };
    renderPatternResults();
  }

  function doPattern(p) {
    if (!ready) { patternOut.innerHTML = '<p class="empty">lexicon still loading…</p>'; return; }
    if (p !== undefined) { pattern = p; patternInput.value = p; }
    patternLimit = 60; // original runPattern resets the limit on a new query
    expanded = null;
    queryPattern();
  }

  // ---- word lookup + related ----
  function renderLookup() {
    if (!ready) return;
    var vars = IpaCore.lookup(submittedWord);
    if (!vars.length) {
      lookupOut.innerHTML = '<p class="empty">\u201c' + esc(submittedWord) + '\u201d isn\u2019t in the dictionary. CMUdict is American English — try another spelling.</p>';
      kindGrid.hidden = true;
      return;
    }
    lookupOut.innerHTML = vars.map(function (entry) {
      return '<div class="entry-block"><div class="entry-head">' +
        '<span class="w">' + esc(entry.word) + '</span>' +
        (entry.variant > 0 ? '<span class="v">variant ' + (entry.variant + 1) + '</span>' : '') +
        '<span class="ipa">' + esc(entry.ipa) + '</span>' +
        '<span class="spacer"></span>' + saveBtnHtml(entry) +
        '</div>' + breakdownHtml(entry) + '</div>';
    }).join('');
    kindGrid.hidden = false;
    kindGrid.querySelectorAll('.kind-btn').forEach(function (btn) {
      btn.setAttribute('aria-pressed', kind === btn.getAttribute('data-kind') ? 'true' : 'false');
    });
    bindDynamic(lookupOut);
  }

  function renderRelated() {
    if (!ready || kind === null) { relatedOut.innerHTML = ''; return; }
    var res = IpaCore.related(submittedWord, kind, relatedLimit);
    if (!res.found || !res.total) {
      relatedOut.innerHTML = '<p class="empty">No ' + KIND_LABEL[kind].toLowerCase() + ' matches. Some words really are sound-islands — \u201ccauliflower\u201d has no perfect rhymes in the whole dictionary.</p>';
      return;
    }
    var html = '<p class="count-line">' + KIND_LABEL[kind] + ' for \u201c' + esc(submittedWord) + '\u201d' +
      '<span class="dim"> · ' + res.total.toLocaleString() + ' total · ' + res.results.length + ' shown</span></p>' +
      '<ul class="list">' + res.results.map(function (e) { return resultRowHtml(e, false); }).join('') + '</ul>';
    // Original App.tsx:643-651 — "Show more" adds 100 up to 500.
    if (res.results.length >= relatedLimit && relatedLimit < 500) {
      html += '<button type="button" class="show-more" data-show-more-related aria-label="Show more related results">Show more</button>';
    }
    relatedOut.innerHTML = html;
    var moreBtn = relatedOut.querySelector('[data-show-more-related]');
    if (moreBtn) moreBtn.addEventListener('click', function () {
      relatedLimit = Math.min(500, relatedLimit + 100);
      renderRelated();
    });
    bindDynamic(relatedOut);
  }

  function runWord(w) {
    if (!ready) return;
    if (w !== undefined) { word = w; wordInput.value = w; }
    var next = wordInput.value.trim().toLowerCase();
    if (!next) return;
    submittedWord = next;
    kind = null;
    relatedLimit = 60; // original runWord resets the limit on a new lookup
    renderLookup();
    renderRelated();
  }

  function jumpToWord(w, k) {
    word = w;
    wordInput.value = w;
    submittedWord = w;
    kind = k;
    relatedLimit = 60; // original jumpToWord resets the limit
    setMode('word');
    renderLookup();
    renderRelated();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function doRandom() {
    if (!ready) return;
    var e = IpaCore.randomWord();
    jumpToWord(e.word, null);
  }

  // ---- mode tabs ----
  function setMode(m) {
    mode = m;
    document.getElementById('tabPattern').setAttribute('aria-selected', m === 'pattern' ? 'true' : 'false');
    document.getElementById('tabWord').setAttribute('aria-selected', m === 'word' ? 'true' : 'false');
    document.getElementById('patternSec').hidden = m !== 'pattern';
    document.getElementById('wordSec').hidden = m !== 'word';
  }

  // ---- saves shelf ----
  function renderSaves() {
    var list = loadSaves();
    var ul = document.getElementById('savesList');
    document.getElementById('savesEmpty').style.display = list.length ? 'none' : '';
    ul.hidden = !list.length;
    ul.innerHTML = list.map(function (s) {
      return '<li><div class="saved-row">' +
        '<button type="button" class="open" data-open-save="' + esc(s.word) + '">' +
        '<span class="w">' + esc(s.word) + '</span>' +
        '<span class="ipa">' + esc(s.ipa) + '</span></button>' +
        '<button type="button" class="rm" data-remove-save-word="' + esc(s.word) + '" data-remove-save-ipa="' + esc(s.ipa) + '" aria-label="Remove saved word ' + esc(s.word) + '">✕</button>' +
        '</div></li>';
    }).join('');
    ul.querySelectorAll('[data-open-save]').forEach(function (el) {
      el.addEventListener('click', function () { jumpToWord(el.getAttribute('data-open-save'), null); });
    });
    ul.querySelectorAll('[data-remove-save-word]').forEach(function (el) {
      el.addEventListener('click', function () {
        storeSaves(loadSaves().filter(function (s) {
          return !(s.word === el.getAttribute('data-remove-save-word') && s.ipa === el.getAttribute('data-remove-save-ipa'));
        }));
        renderSaves();
        renderPatternResults();
        renderLookup();
      });
    });
  }

  // ---- phoneme keyboard (exact lists + behavior from App.tsx) ----
  function buildKeyboard() {
    var opsRow = document.getElementById('kbOps');
    var opLabels = { '*': 'star, any run of phonemes', '?': 'question mark, exactly one phoneme', '^': 'caret, anchor to word start', '$': 'dollar, anchor to word end' };
    OPERATORS.forEach(function (op) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'op font-ipa';
      b.textContent = op;
      b.setAttribute('aria-label', 'Insert ' + opLabels[op]);
      b.addEventListener('click', function () { patternInput.value = patternInput.value + op; pattern = patternInput.value; });
      opsRow.appendChild(b);
    });
    CLASSES.forEach(function (c) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'cls font-ipa';
      b.textContent = c;
      b.setAttribute('aria-label', 'Insert ' + c);
      b.addEventListener('click', function () { patternInput.value = patternInput.value + c; pattern = patternInput.value; });
      opsRow.appendChild(b);
    });
    var del = document.createElement('button');
    del.type = 'button';
    del.className = 'del';
    del.textContent = '⌫';
    del.setAttribute('aria-label', 'Delete last phoneme');
    del.addEventListener('click', function () { patternInput.value = removeLastToken(patternInput.value); pattern = patternInput.value; });
    opsRow.appendChild(del);
    var clr = document.createElement('button');
    clr.type = 'button';
    clr.className = 'clr';
    clr.textContent = 'clear';
    clr.setAttribute('aria-label', 'Clear pattern');
    clr.addEventListener('click', function () { patternInput.value = ''; pattern = ''; });
    opsRow.appendChild(clr);

    var vowRow = document.getElementById('kbVowels');
    VOWELS.forEach(function (v) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'vow font-ipa';
      b.textContent = v;
      b.setAttribute('aria-label', 'Insert vowel ' + v);
      b.addEventListener('click', function () { patternInput.value = patternInput.value + v; pattern = patternInput.value; });
      vowRow.appendChild(b);
    });
    var conRow = document.getElementById('kbCons');
    CONSONANTS.forEach(function (c) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'con font-ipa';
      b.textContent = c;
      b.setAttribute('aria-label', 'Insert consonant ' + c);
      b.addEventListener('click', function () { patternInput.value = patternInput.value + c; pattern = patternInput.value; });
      conRow.appendChild(b);
    });
  }

  function buildTryPills() {
    var wrap = document.getElementById('tryPills');
    EXAMPLE_PATTERNS.forEach(function (ex) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'font-ipa';
      b.textContent = ex;
      b.setAttribute('aria-label', 'Try pattern ' + ex);
      b.addEventListener('click', function () { doPattern(ex); });
      wrap.appendChild(b);
    });
  }

  function buildKindGrid() {
    KINDS.forEach(function (k) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'kind-btn';
      b.setAttribute('data-kind', k);
      b.setAttribute('aria-pressed', 'false');
      b.setAttribute('aria-label', 'Find ' + KIND_LABEL[k] + ' for ' + submittedWord);
      b.innerHTML = '<span class="k">' + KIND_LABEL[k] + '</span><span class="r">' + KIND_RULE[k] + '</span>';
      b.addEventListener('click', function () {
        kind = (kind === k) ? null : k;
        relatedLimit = 60; // original kind buttons reset the limit
        renderLookup();
        renderRelated();
      });
      kindGrid.appendChild(b);
    });
  }

  // ---- wiring ----
  document.getElementById('tabPattern').addEventListener('click', function () { setMode('pattern'); });
  document.getElementById('tabWord').addEventListener('click', function () { setMode('word'); });
  document.getElementById('patternBtn').addEventListener('click', function () { doPattern(); });
  patternInput.addEventListener('input', function () { pattern = patternInput.value; });
  patternInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') doPattern(); });
  document.getElementById('wordBtn').addEventListener('click', function () { runWord(); });
  wordInput.addEventListener('input', function () { word = wordInput.value; });
  wordInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') runWord(); });
  document.getElementById('randomBtn').addEventListener('click', doRandom);

  buildKeyboard();
  buildTryPills();
  buildKindGrid();
  renderSaves();
  fetch('lexicon.json').then(function (r) { return r.json(); }).then(function (rows) {
    var s = IpaCore.loadData(rows);
    ready = true;
    statsEl.textContent = s.pronunciations.toLocaleString() + ' pronunciations · ' + s.words.toLocaleString() + ' words · CMUdict as IPA';
    doPattern();
    runWord();
  }).catch(function (err) {
    statsEl.textContent = 'lexicon failed to load';
  });
})();

/* theme: the shared selector (assets/shared/js/theme-selector.js,
   wired in index.html) owns #themeToggle now — casu-theme cookie,
   legacy casuconsulto-theme light/dark adopted on mount per
   CONTRACT.md in ozmos343/themes. */

/* measured glitch: one brief effect on one chrome element every ~18-40s.
   Never on body text, never on the element under the cursor or holding focus,
   never while the tab is hidden, fully off under prefers-reduced-motion. */
var reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
if (!reduce) {
  var pool = document.querySelectorAll('h1, h2, .label, .run-btn, .surprise, .kind-btn, #themeToggle');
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
