// Barback UI: pieces in localStorage, contenteditable editor with inline
// rhyme highlighting (a word lights up only once another word in the
// piece shares its rhyme FAMILY — see rhyme.js familyKey — click to
// inspect), per-line syllable counts in the gutter, word inspector with
// lookup + rhyme suggestions. Slant rule:
// same stressed nucleus, rime = target rime with exactly one extra
// consonant inserted (see rhyme.js).
// The inspector follows the word at the caret; a manual lookup overrides
// it until "follow text" is tapped; clicking a suggestion inserts it at
// the caret (replacing the word there, or after a space when between
// words) — the original's workflow (Suggestions.tsx, App.tsx).
(function () {
  var LS_KEY = 'rhymecrafter-pieces-v1';
  var LS_CURRENT = 'rhymecrafter-current-id-v1';
  var SEED = [{
    id: 1, language: 'en', title: '',
    body: "from the cradle to the grave\ni got the aid'll hit the wave\nshittin on what's displayed\ni'm here lost in the weight",
    createdAt: '2026-11-20T17:41:41.317Z', updatedAt: '2026-11-21T00:09:21.055Z'
  }];
  var COLORS = ['#41ff70', '#ff2e88', '#29e6ff', '#ffb000', '#c792ea', '#ff9e9e', '#7ef0d4', '#d4f07e'];
  // The original's tokenizer: accented Latin, contractions stay one word.
  var WORD_RE = /[A-Za-zÀ-ÖØ-öø-ÿĀ-ſ]+(?:['’\-][A-Za-zÀ-ÖØ-öø-ÿĀ-ſ]+)*/g;
  var WORD_SPLIT_RE = /([A-Za-zÀ-ÖØ-öø-ÿĀ-ſ]+(?:['’\-][A-Za-zÀ-ÖØ-öø-ÿĀ-ſ]+)*)/g;
  var WORD_TEST_RE = /^[A-Za-zÀ-ÖØ-öø-ÿĀ-ſ]+(?:['’\-][A-Za-zÀ-ÖØ-öø-ÿĀ-ſ]+)*$/;
  var pieces = [];
  var currentId = null;
  var lexLoaded = false;
  var deLoaded = false;
  var deLoading = false;
  var dePending = [];
  var rendering = false;
  var manualWord = null;   // manual lookup overrides caret-following
  var activeWord = null;   // word at the caret
  var lastCaretWord = null;
  var lastCaret = null;    // last known caret offset (selection is lost when focus leaves the pad)

  var $ = function (id) { return document.getElementById(id); };
  function loadPieces() {
    try {
      var raw = localStorage.getItem(LS_KEY);
      if (raw) { pieces = JSON.parse(raw); if (pieces.length) return; }
    } catch (e) {}
    pieces = SEED.slice();
    savePieces();
  }
  function savePieces() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(pieces)); } catch (e) {}
  }
  function current() { return pieces.find(function (p) { return p.id === currentId; }) || null; }
  function lang() { var p = current(); return p ? (p.language || 'en') : 'en'; }
  function lexLoadedFor(l) { return l === 'de' ? deLoaded : lexLoaded; }
  function esc(s) { return (s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

  // --- editor text <-> DOM ---
  function getBodyText() {
    // Serialize the DOM explicitly, never via the rendered-text
    // property: that reads an empty line's placeholder <br> as an
    // extra newline, so every render/save round-trip inflated blank
    // lines (the Nov 25 trailing-blank-line bug). EditorText keeps
    // the invariant serialize(render(text)) === text — editor-text.js.
    return EditorText.serialize($('body'));
  }
  function renderEditor(text) {
    var el = $('body');
    // Model text, unstripped: a trailing newline means the piece ends
    // on an empty line (e.g. just pressed Enter), and that line must
    // survive the re-render or Enter appears to do nothing. Callers
    // with the text in hand pass it; otherwise serialize the pad.
    if (text === undefined) text = getBodyText();
    var l = lang();
    if (text === '') {
      // Leave the pad truly empty so the CSS :empty placeholder renders.
      el.innerHTML = '';
      $('gutter').textContent = '1  ';
      return;
    }
    var lines = text.split('\n');
    // occurrences for the family pass (stopwords + rhyming atoms live
    // in Rhyme.computeFamilies, a port of Editor.tsx's familyOf /
    // atomStartOf over the kept class-based family keys).
    var occs = [];
    lines.forEach(function (line, li) {
      for (var m of line.matchAll(WORD_RE)) {
        occs.push({ line: li, start: m.index, text: m[0], key: m[0].toLowerCase() });
      }
    });
    var fams = lexLoadedFor(l)
      ? Rhyme.computeFamilies(occs, l)
      : { familyOf: new Map(), familyKeyOf: new Map(), atomStartOf: new Map() };
    var famColor = {};
    var nextColor = 0;
    occs.forEach(function (o) {
      var fam = fams.familyOf.get(o.line + ':' + o.start);
      if (fam !== undefined && !(fam in famColor)) famColor[fam] = COLORS[nextColor++ % COLORS.length];
    });
    // second pass: build highlighted HTML, one div per line
    var html = '';
    lines.forEach(function (line, li) {
      var parts = line.split(WORD_SPLIT_RE);
      var pos = 0;
      html += '<div class="eline">';
      parts.forEach(function (part) {
        if (!part) return;
        if (WORD_TEST_RE.test(part)) {
          var id = li + ':' + pos;
          var fam = fams.familyOf.get(id);
          if (fam !== undefined) {
            var color = famColor[fam];
            var atom = fams.atomStartOf.get(id) || 0;
            var label = Rhyme.familyLabel(fams.familyKeyOf.get(id) || '');
            var title = 'rhyme family /' + label + '/';
            if (atom > 0) {
              // Bright atom, faint wash on the rest of the word.
              html += '<span class="rhyme-word" data-word="' + esc(part) + '" style="background:transparent;border:1px solid ' + color + '" title="' + esc(title) + '">'
                + '<span style="background:' + color + '1a;border-radius:3px 0 0 3px;padding:0 1px;margin:0 -1px">' + esc(part.slice(0, atom)) + '</span>'
                + '<mark style="background:' + color + '66;box-shadow:inset 0 -2px 0 ' + color + ';border-radius:0 3px 3px 0">' + esc(part.slice(atom)) + '</mark>'
                + '</span>';
            } else {
              html += '<mark class="rhyme-word" data-word="' + esc(part) + '" style="background:' + color + '59;border:1px solid ' + color + ';box-shadow:inset 0 -2px 0 ' + color + '" title="' + esc(title) + '">' + esc(part) + '</mark>';
            }
          } else {
            html += '<span class="plain-word" data-word="' + esc(part) + '">' + esc(part) + '</span>';
          }
        } else {
          html += esc(part);
        }
        pos += part.length;
      });
      if (line === '') html += '<br>';
      html += '</div>';
    });
    el.innerHTML = html;
    // gutter: line number + syllable count per line
    var g = lines.map(function (line, i) {
      var syl = lexLoadedFor(l) ? lineSyllables(line, l) : { total: 0, unknown: 0 };
      return (i + 1) + '  ' + (lexLoadedFor(l) ? syl.total + 'σ' + (syl.unknown ? '?' : '') : '');
    }).join('\n');
    $('gutter').textContent = g;
  }
  function setBodyText(text) {
    renderEditor(text || '');
  }
  // length of a subtree in the caret model: text chars, plus one per
  // .eline boundary (the newline between lines in the text model).
  function textLength(n) {
    if (n.nodeType === 3) return n.nodeValue.length;
    var len = 0;
    for (var i = 0; i < n.childNodes.length; i++) len += textLength(n.childNodes[i]);
    if (n.className === 'eline') len += 1;
    return len;
  }
  // caret offset in the same model setCaret walks: Range.toString() does
  // NOT count line boundaries, so it undercounted by one per line crossed
  // — after Enter the caret was restored to the start of the new line
  // and every typed word came out reversed.
  function caretOffset() {
    var sel = window.getSelection();
    if (!sel.rangeCount) return null;
    var range = sel.getRangeAt(0);
    var el = $('body');
    if (!el.contains(range.startContainer)) return null;
    var node = range.startContainer, off = range.startOffset;
    var pos = 0, found = false;
    function walk(n) {
      if (found) return;
      if (n === node) {
        if (n.nodeType === 3) pos += off;
        else {
          for (var i = 0; i < off && i < n.childNodes.length; i++) pos += textLength(n.childNodes[i]);
        }
        found = true;
        return;
      }
      if (n.nodeType === 3) pos += n.nodeValue.length;
      else {
        for (var i = 0; i < n.childNodes.length; i++) { walk(n.childNodes[i]); if (found) return; }
        if (n.className === 'eline') pos += 1;
      }
    }
    walk(el);
    return found ? pos : null;
  }
  // Place the caret by line/column in the rendered .eline divs —
  // the same model serialize() reads back. The previous offset
  // walker counted one newline per div but searched text nodes for
  // the offset, so an offset landing on a blank line fell through
  // to the next line's first text node with a negative index.
  function setCaret(offset) {
    var el = $('body');
    var text = getBodyText();
    var lc = EditorText.offsetToLineCol(text, offset);
    var divs = el.querySelectorAll('.eline');
    var range = document.createRange();
    if (!divs.length) {
      range.selectNodeContents(el);
      range.collapse(false);
    } else {
      var div = divs[Math.min(lc.line, divs.length - 1)];
      var col = lc.col, placed = false;
      (function walk(n) {
        if (placed) return;
        if (n.nodeType === 3) {
          if (col <= n.nodeValue.length) { range.setStart(n, col); placed = true; }
          else col -= n.nodeValue.length;
          return;
        }
        for (var i = 0; i < n.childNodes.length && !placed; i++) walk(n.childNodes[i]);
      })(div);
      // Empty line (placeholder <br> only) or column past the end:
      // caret goes in the div itself.
      if (!placed) range.setStart(div, 0);
      range.collapse(true);
    }
    var sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }
  function rerenderPreservingCaret() {
    var off = caretOffset();
    rendering = true;
    renderEditor();
    rendering = false;
    if (off !== null) setCaret(off);
  }

  // Word the caret sits in or directly after (Editor.tsx wordAtCaret).
  function wordAtCaret(text, caret) {
    var m;
    WORD_RE.lastIndex = 0;
    while ((m = WORD_RE.exec(text)) !== null) {
      var start = m.index, end = start + m[0].length;
      if (caret >= start && caret <= end) return { word: m[0], start: start, end: end };
      if (start > caret) break;
    }
    var lineStart = text.lastIndexOf('\n', Math.max(0, caret - 1)) + 1;
    var before = text.slice(lineStart, caret);
    var last = null;
    WORD_RE.lastIndex = 0;
    while ((m = WORD_RE.exec(before)) !== null) {
      last = { word: m[0], start: lineStart + m.index, end: lineStart + m.index + m[0].length };
    }
    return last;
  }

  function reportCaret() {
    var off = caretOffset();
    if (off === null) return; // selection outside the pad: keep last state
    lastCaret = off;
    var text = getBodyText();
    var found = wordAtCaret(text, off);
    var word = found ? found.word : null;
    if (word !== lastCaretWord) {
      lastCaretWord = word;
      activeWord = word;
      if (manualWord === null) renderInspectorFor(word);
    }
  }

  // Insert a suggestion at the caret (Editor.tsx insertWord): replace
  // the word at the caret, or insert after a space when between words.
  // Clicking a chip moves focus out of the pad, so the live selection
  // is gone by click time — fall back to the last known caret offset.
  function insertWord(word) {
    var el = $('body');
    var text = getBodyText();
    var off = caretOffset();
    if (off === null) off = lastCaret;
    if (off === null) { el.focus(); off = text.length; }
    off = Math.max(0, Math.min(off, text.length));
    var current = wordAtCaret(text, off);
    var next, nextCaret;
    if (current && off >= current.start && off <= current.end) {
      next = text.slice(0, current.start) + word + text.slice(current.end);
      nextCaret = current.start + word.length;
    } else {
      var needsSpace = off > 0 && !/\s/.test(text[off - 1] || '') ? ' ' : '';
      var insert = needsSpace + word;
      next = text.slice(0, off) + insert + text.slice(off);
      nextCaret = off + insert.length;
    }
    renderEditor(next);
    el.focus();
    setCaret(nextCaret);
    lastCaret = nextCaret;
    debouncedSave();
    reportCaret();
  }

  function renderPieces() {
    var ul = $('pieces');
    ul.innerHTML = '';
    pieces.slice().sort(function (a, b) { return (b.updatedAt || '') < (a.updatedAt || '') ? -1 : 1; }).forEach(function (p) {
      var li = document.createElement('li');
      if (p.id === currentId) li.className = 'active';
      var first = (p.body || '').split('\n')[0] || '';
      li.innerHTML = '<div class="t">' + esc(p.title || '(untitled)') + '</div><div class="d">' + esc(first.slice(0, 60)) + '</div>';
      li.onclick = function () { selectPiece(p.id); };
      ul.appendChild(li);
    });
  }
  function selectPiece(id) {
    currentId = id;
    // Persist the active piece: reload used to reopen pieces[0]
    // (the oldest) instead of the piece being worked on.
    try { localStorage.setItem(LS_CURRENT, String(id)); } catch (e) {}
    var p = current();
    manualWord = null; activeWord = null; lastCaretWord = null; lastCaret = null;
    $('lookup').value = '';
    $('followText').style.display = 'none';
    $('title').value = p.title || '';
    setLangUI();
    setBodyText(p.body || '');
    renderPieces();
    renderInspectorFor(null);
    $('saveState').textContent = '';
    if (p.language === 'de' && !deLoaded) loadGerman(function () { renderEditor(); });
  }
  function touchSave() {
    var p = current();
    if (!p) return;
    p.title = $('title').value;
    p.body = getBodyText();
    p.updatedAt = new Date().toISOString();
    savePieces();
    renderPieces();
    $('saveState').textContent = 'saved ' + new Date().toLocaleTimeString();
  }

  function lineSyllables(line, l) {
    var words = line.match(WORD_RE) || [];
    var total = 0, unknown = 0;
    words.forEach(function (w) {
      var v = Rhyme.lookup(w, l);
      if (v.length) total += v[0].syllables; else unknown++;
    });
    return { total: total, unknown: unknown };
  }

  // --- inspector: caret-following, manual override, insert-on-pick ---
  function renderInspectorFor(word) {
    inspect(word, 'caret');
  }
  function inspect(word, source) {
    var l = lang();
    var box = $('inspector');
    if (!word) {
      box.innerHTML = '<p class="empty">tap a word in your piece and its rhymes land here — or look any word up above.</p>';
      return;
    }
    if (!lexLoadedFor(l)) { box.innerHTML = '<p class="empty">lexicon still loading…</p>'; return; }
    var vars = Rhyme.lookup(word, l);
    if (!vars.length) {
      box.innerHTML = '<p><b>' + esc(word) + '</b> — not in the ' + (l === 'de' ? 'german' : 'english') + ' lexicon.</p>';
      return;
    }
    var s = Rhyme.suggest(word, l);
    var html = '<p><b>' + esc(s.word) + '</b> ' + vars.map(function (v) {
      return '<br><span style="color:var(--muted)">/' + esc(v.ipa.slice(1, -1)) + '/</span> · ' + v.syllables + ' syllable' + (v.syllables === 1 ? '' : 's') + ' · stress ' + esc(v.stress) + ' · rhyme key <b>/' + esc(v.rime) + '/</b>' + (v.keys[0] && v.keys[0].multi ? ' · multi' : '')
        + (v.guessed ? ' · <span title="not in the lexicon — pronunciation guessed by the g2p model (' + esc(v.mechanism || 'graphone') + ')">guessed' + (v.confidence !== null ? ' ' + Math.round(v.confidence * 100) + '%' : '') + '</span>' : '');
    }).join('') + ' <span style="color:var(--muted);font-size:11px;float:right">' + (s.guessed ? 'guessed pronunciation' : source === 'manual' ? 'dictionary lookup' : 'from your text') + '</span></p>';
    [['multi', 'multi-syllable', 'onset + rime locked'], ['perfect', 'perfect', 'same stressed rime'], ['slant', 'slant', 'same vowel, same landing'], ['assonance', 'assonance', 'same stressed vowel']].forEach(function (triple) {
      var key = triple[0], label = triple[1], hint = triple[2];
      var g = s.groups[key];
      var total = s.counts[key];
      html += '<div class="group"><h3>' + label + ' <span class="hint">' + hint + '</span> <span class="count">' + (total > g.length ? g.length + ' of ' + total : total) + '</span></h3>';
      if (!g.length) { html += '<p class="empty">none</p>'; }
      else {
        html += '<div class="words">' + g.map(function (e) {
          return '<span data-word="' + esc(e.word) + '" title="insert at caret">' + esc(e.word) + ' <span class="ipa">/' + esc(e.ipa) + '/</span></span>';
        }).join('') + '</div>';
      }
      html += '</div>';
    });
    box.innerHTML = html;
    box.querySelectorAll('.words span').forEach(function (sp) {
      sp.onclick = function () { insertWord(sp.getAttribute('data-word')); };
    });
  }

  // --- language: per-piece en/de toggle, german lazy-loaded ---
  function setLangUI() {
    var l = lang();
    $('langEn').setAttribute('aria-pressed', l === 'en' ? 'true' : 'false');
    $('langDe').setAttribute('aria-pressed', l === 'de' ? 'true' : 'false');
    $('langEn').classList.toggle('on', l === 'en');
    $('langDe').classList.toggle('on', l === 'de');
  }
  function setLanguage(l) {
    var p = current();
    if (!p || p.language === l) return;
    if (l === 'de' && !deLoaded) {
      loadGerman(function (ok) {
        if (!ok) { setLangUI(); return; }
        p.language = 'de';
        afterLangChange();
      });
      return;
    }
    p.language = l;
    afterLangChange();
  }
  function afterLangChange() {
    manualWord = null; activeWord = null; lastCaretWord = null;
    $('lookup').value = '';
    $('followText').style.display = 'none';
    setLangUI();
    renderEditor();
    renderInspectorFor(null);
    touchSave();
  }
  function loadGerman(cb) {
    if (deLoaded) { cb(true); return; }
    dePending.push(cb);
    if (deLoading) return;
    deLoading = true;
    $('langDe').disabled = true;
    $('status').textContent = 'loading german lexicon…';
    fetch('lexicon-de.json').then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (data) {
      Rhyme.loadDataAsync(data, 'de', function (done, total) {
        $('status').textContent = 'loading german lexicon… ' + Math.round(done / total * 100) + '%';
      }, function () {
        deLoaded = true; deLoading = false;
        $('langDe').disabled = false;
        updateLexStatus();
        renderEditor();
        var cbs = dePending; dePending = [];
        cbs.forEach(function (f) { f(true); });
      });
    }).catch(function (e) {
      deLoading = false;
      $('langDe').disabled = false;
      $('status').textContent = 'german lexicon failed to load: ' + e;
      var cbs = dePending; dePending = [];
      cbs.forEach(function (f) { f(false); });
    });
  }
  function updateLexStatus() {
    var st = Rhyme.stats();
    var en = st.byLang.en, de = st.byLang.de;
    var totalE = 0, totalW = 0;
    if (en) { totalE += en.entries; totalW += en.words; }
    if (de) { totalE += de.entries; totalW += de.words; }
    $('status').textContent = 'lexicon ready: ' + totalE.toLocaleString() + ' entries · ' + totalW.toLocaleString() + ' words · ' + st.languages.join(' + ');
    var lex = '';
    if (en) lex += en.entries.toLocaleString() + ' entries (' + en.words.toLocaleString() + ' words, english)';
    if (de) lex += (lex ? ' · ' : '') + de.entries.toLocaleString() + ' entries (' + de.words.toLocaleString() + ' words, german)';
    $('lexStats').textContent = lex;
  }

  // wire up
  $('newPiece').onclick = function () {
    var id = Date.now();
    pieces.push({ id: id, language: lang(), title: '', body: '', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    savePieces();
    selectPiece(id);
    $('title').focus();
  };
  $('deletePiece').onclick = function () {
    var p = current();
    if (!p) return;
    if (!confirm('delete this piece?')) return;
    pieces = pieces.filter(function (x) { return x.id !== p.id; });
    savePieces();
    if (!pieces.length) { pieces = [{ id: Date.now(), language: p.language || 'en', title: '', body: '', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }]; savePieces(); }
    selectPiece(mostRecent().id);
  };
  $('langEn').onclick = function () { setLanguage('en'); };
  $('langDe').onclick = function () { setLanguage('de'); };
  $('followText').onclick = function () {
    manualWord = null;
    $('lookup').value = '';
    $('followText').style.display = 'none';
    renderInspectorFor(activeWord);
  };
  var saveTimer = null;
  function debouncedSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(touchSave, 600);
  }
  $('title').addEventListener('input', debouncedSave);
  $('body').addEventListener('input', function () {
    if (rendering) return;
    rerenderPreservingCaret();
    reportCaret();
    debouncedSave();
  });
  $('body').addEventListener('click', reportCaret);
  // contenteditable fires no 'select' event; selectionchange on the
  // document is the equivalent of the original textarea's onSelect.
  document.addEventListener('selectionchange', reportCaret);
  $('body').addEventListener('keyup', reportCaret);
  // paste through the text model too: the browser's insertText used to
  // swallow newlines out of pasted multi-line text.
  $('body').addEventListener('paste', function (ev) {
    ev.preventDefault();
    var text = (ev.clipboardData || window.clipboardData).getData('text/plain');
    var off = caretOffset();
    // A paste with no caret in the pad used to be silently dropped;
    // fall back to the last known caret, else the end of the piece.
    if (off === null) off = lastCaret !== null ? lastCaret : getBodyText().length;
    var cur = getBodyText();
    var next = cur.slice(0, off) + text + cur.slice(off);
    renderEditor(next);
    setCaret(off + text.length);
    lastCaret = off + text.length;
    reportCaret();
    debouncedSave();
  });
  // Enter inserts a newline through the text model, not the browser's
  // block split: on mobile the browser's break plus the re-render on
  // input used to swallow it (the trailing empty line got stripped).
  $('body').addEventListener('keydown', function (ev) {
    if (ev.key !== 'Enter') return;
    ev.preventDefault();
    var off = caretOffset();
    if (off === null) return;
    var text = getBodyText();
    var next = text.slice(0, off) + '\n' + text.slice(off);
    renderEditor(next);
    setCaret(off + 1);
    lastCaret = off + 1;
    reportCaret();
    debouncedSave();
  });
  $('lookup').addEventListener('input', function () {
    var w = $('lookup').value.trim();
    if (!w) {
      manualWord = null;
      $('followText').style.display = 'none';
      renderInspectorFor(activeWord);
      return;
    }
    manualWord = w;
    $('followText').style.display = '';
    inspect(w, 'manual');
  });

  function mostRecent() {
    return pieces.slice().sort(function (a, b) {
      return (b.updatedAt || '') < (a.updatedAt || '') ? -1 : 1;
    })[0] || null;
  }

  loadPieces();
  if (pieces.length) {
    // Restore the piece that was open, not pieces[0]; fall back to
    // the most recently edited piece for stores saved before the
    // active id was persisted.
    var savedId = null;
    try { savedId = Number(localStorage.getItem(LS_CURRENT)); } catch (e) {}
    var restored = pieces.find(function (p) { return p.id === savedId; });
    currentId = (restored || mostRecent()).id;
  }
  renderPieces();
  selectPiece(currentId);

  fetch('lexicon.json').then(function (r) { return r.json(); }).then(function (data) {
    Rhyme.loadData(data);
    lexLoaded = true;
    updateLexStatus();
    renderEditor();
  }).catch(function (e) {
    $('status').textContent = 'lexicon failed to load: ' + e;
  });

  // G2P guesser (g2p.js): unknown English words get a guessed
  // pronunciation so invented spellings rhyme. Model + analogy
  // index (~7.8MB gzipped) lazy-load on the first unknown word;
  // dictionary-only sessions never pay for them.
  var g2pLoading = false;
  Rhyme.setOnUnknownWord(function () {
    if (g2pLoading || typeof G2p === 'undefined') return;
    g2pLoading = true;
    Promise.all([
      fetch('g2p-model.json').then(function (r) { return r.json(); }),
      fetch('analogy-index.json').then(function (r) { return r.json(); })
    ]).then(function (parts) {
      G2p.loadModel(parts[0]);
      G2p.loadAnalogy(parts[1]);
      Rhyme.setGuesser(function (w) { return G2p.predict(w); });
      renderEditor();
      if (manualWord) inspect(manualWord, 'manual');
    }).catch(function () {
      // Guesser is an enhancement; lexicon behavior stands alone.
      g2pLoading = false;
    });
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
  var pool = document.querySelectorAll('h1, h2, #status, #themeToggle, button');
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
