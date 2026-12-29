// Lyrics Database: browse/search oz's own fragments. Never writes lyrics.
// Static port of the full-stack original (server actions + app.db). Where the
// original needs a server, this port uses localStorage equivalents — see the
// LOCAL EQUIVALENT notes. Nothing here is sent anywhere.
var DUMP_KEY = 'lyrics-database-dumps-v1';
var MASH_KEY = 'lyrics-database-mashups-v1';
var OVERRIDE_KEY = 'lyrics-database-overrides-v1';
var REVIEW_KEY = 'lyrics-database-review-v1';
var SONG_KEY = 'lyrics-database-songs-v1';
var REC_KEY = 'lyrics-database-recordings-v1';
var data = null, dumps = [], mashups = [], overrides = {}, reviews = [], songs = [], recordings = [];
var checked = {}; // item keys selected for one combined prompt
var promptOpenKey = null; // item key whose per-card prompt form is open

function loadJSON(k, d) { try { var v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } }
function saveJSON(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function $(id) { return document.getElementById(id); }
function excerpt(body, lines) { return String(body || '').split('\n').slice(0, lines).join('\n'); }
// Markdown-paragraph bodies (blank line after every lyric line) render as
// huge gaps in <pre>; collapse those tight, keep one blank before
// headings/[sections]. Real stanza breaks preserved. Mirrors
// build/tighten-lyrics.mjs for the static pages.
function tightBody(body) {
  var text = String(body || ''), lines = text.split('\n');
  var nonBlank = lines.filter(function (l) { return l.trim(); }).length;
  if (nonBlank > 3 && (lines.length - nonBlank) >= nonBlank * 0.6) {
    var out = [];
    lines.forEach(function (raw) {
      var line = raw.replace(/\s+$/, '');
      if (!line.trim()) return;
      if (out.length && (/^#{1,6}\s/.test(line) || /^\[.*\]\s*$/.test(line.trim()))) out.push('');
      out.push(line);
    });
    return out.join('\n');
  }
  return text.replace(/\n{3,}/g, '\n\n');
}
function formatDate(iso) { try { return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(iso)); } catch (e) { return iso; } }
function formatClock(totalSeconds) { var m = Math.floor(totalSeconds / 60), s = totalSeconds % 60; return m + ':' + (s < 10 ? '0' : '') + s; }
function uid(p) { return p + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
function parseTagsInput(raw) { return String(raw || '').split(',').map(function (t) { return t.trim().replace(/^#/, ''); }).filter(function (t) { return t.length > 0; }).slice(0, 20); }

var KIND_LABEL = { lyric: 'LYRIC', vibe: 'VIBE', audio: 'AUDIO SEED' };
function kindLabel(k) { return KIND_LABEL[k] || String(k || '').toUpperCase(); }

function getOverride(key) { return overrides[key] || {}; }
function setOverride(key, patch) {
  var o = getOverride(key);
  Object.keys(patch).forEach(function (k) { o[k] = patch[k]; });
  overrides[key] = o; saveJSON(OVERRIDE_KEY, overrides);
}
function findItem(key) {
  var items = allItems();
  for (var i = 0; i < items.length; i++) if (items[i].key === key) return items[i];
  return null;
}
function resolveTitle(key) { var it = findItem(key); return it ? it.title : null; }

// ---- unified item list (base data + localStorage overrides + local items) ----
function allItems() {
  var items = [];
  data.lyrics.forEach(function (l) {
    var o = getOverride('lyric:' + l.id);
    if (o.deleted) return;
    items.push({
      key: 'lyric:' + l.id, id: l.id, kind: 'lyric', title: o.title !== undefined ? o.title : l.title,
      collection: l.collection, track: l.track, sourceFile: l.sourceFile, body: o.body !== undefined ? o.body : l.body,
      synopsis: o.synopsis !== undefined ? o.synopsis : l.synopsis, tags: o.tags !== undefined ? o.tags : (l.tags || []),
      status: o.status || l.status || 'fragment', desc: null, source: 'drive', at: null
    });
  });
  data.seeds.forEach(function (s) {
    var o = getOverride('seed:' + s.title);
    if (o.deleted) return;
    items.push({
      key: 'seed:' + s.title, kind: 'audio', title: o.title !== undefined ? o.title : s.title,
      collection: null, file: s.file, body: o.body !== undefined ? o.body : s.body,
      synopsis: null, tags: o.tags !== undefined ? o.tags : (s.tags || []),
      status: o.status || 'fragment', desc: o.desc !== undefined ? o.desc : null, source: 'drive', at: null
    });
  });
  dumps.forEach(function (d) {
    items.push({
      key: d.id, kind: d.kind || 'lyric', title: d.title || '(untitled idea)', collection: null,
      body: d.body, synopsis: null, tags: d.tags || [], status: d.status || 'fragment',
      desc: d.desc || null, source: 'dump', at: d.at, dumped: true,
      audioDataUrl: d.audioDataUrl || null, audioName: d.audioName || null, hasAudio: !!d.audioDataUrl
    });
  });
  recordings.forEach(function (r) {
    items.push({
      key: r.id, kind: 'audio', title: r.title, collection: 'space-recordings',
      body: r.note || '', synopsis: null, tags: [], status: 'fragment',
      desc: r.desc || null, source: 'recording', at: r.at, recorded: true,
      recordingStatus: r.status || 'pending', audioDataUrl: r.audioDataUrl || null,
      mimeType: r.mimeType || null, hasAudio: !!r.audioDataUrl
    });
  });
  return items;
}
function counts() {
  var items = allItems(), c = { total: items.length, lyrics: 0, vibes: 0, audioSeeds: 0, finished: 0 };
  items.forEach(function (it) {
    if (it.kind === 'lyric') c.lyrics++;
    if (it.kind === 'vibe') c.vibes++;
    if (it.kind === 'audio') c.audioSeeds++;
    if (it.status === 'finished') c.finished++;
  });
  return c;
}
function refreshStats() {
  var c = counts();
  var parts = [c.total + ' in the archive'];
  if (c.lyrics) parts.push(c.lyrics + ' lyrics');
  if (c.vibes) parts.push(c.vibes + ' vibes');
  if (c.audioSeeds) parts.push(c.audioSeeds + ' audio seeds');
  if (c.finished) parts.push(c.finished + ' finished');
  if (mashups.length) parts.push(mashups.length + ' pairing' + (mashups.length === 1 ? '' : 's') + ' kept');
  $('stats').textContent = parts.join(' · ');
}
function provenance(it) {
  if (it.source === 'drive' && it.collection) {
    var parts = [it.collection === 'cito-nihil-old' ? 'cito nihil · old' : it.collection];
    if (it.track != null) parts.push('track ' + it.track);
    parts.push('from your Drive lyrics');
    return parts.join(' · ');
  }
  if (it.collection === 'space-recordings') return 'recorded ' + (it.at ? formatDate(it.at) : '');
  if (it.dumped) return 'dumped ' + (it.at ? formatDate(it.at) : '') + ' — in this browser only';
  return '';
}

// ---- browse list ----
function descHaystack(it) {
  if (!it.desc) return '';
  return ['tempo', 'key', 'instruments', 'mood', 'energy', 'fit'].map(function (f) { return it.desc[f] || ''; }).join(' ');
}
function filtered() {
  var q = $('q').value.trim().toLowerCase();
  var col = $('collection').value, kind = $('kind').value, st = $('statusFilter').value;
  return allItems().filter(function (it) {
    if (col && it.collection !== col) return false;
    if (kind === 'lyric' && it.kind !== 'lyric') return false;
    if (kind === 'vibe' && it.kind !== 'vibe') return false;
    if (kind === 'audio' && it.kind !== 'audio') return false;
    if (kind === 'dump' && !it.dumped) return false;
    if (st && it.status !== st) return false;
    if (q) {
      var hay = (it.title + ' ' + it.body + ' ' + (it.synopsis || '') + ' ' + it.tags.join(' ') + ' ' + descHaystack(it)).toLowerCase();
      if (hay.indexOf(q) < 0) return false;
    }
    return true;
  });
}
function renderList() {
  var items = filtered();
  $('count').textContent = 'showing ' + items.length + ' of ' + allItems().length;
  var ul = $('list'); ul.innerHTML = '';
  items.slice(0, 200).forEach(function (it) {
    var li = document.createElement('li');
    var badges = '';
    if (it.status === 'finished') badges += ' <span class="tag">FINISHED</span>';
    if (it.recorded) badges += ' <span class="tag">PIPELINE · ' + (it.recordingStatus || 'pending').toUpperCase() + '</span>';
    li.innerHTML = '<div style="display:flex;gap:6px;align-items:flex-start">'
      + '<input type="checkbox" data-key="' + esc(it.key) + '"' + (checked[it.key] ? ' checked' : '') + ' aria-label="Select ' + esc(it.title) + ' for a combined prompt" style="margin-top:3px">'
      + '<span style="min-width:0;flex:1"><span class="t">' + esc(it.title) + '</span> <span class="m">' + esc(kindLabel(it.kind)) + (it.collection ? ' · ' + esc(it.collection) : '') + (it.track ? ' · #' + it.track : '') + '</span>' + badges
      + '<span class="x">' + esc(excerpt(it.kind === 'audio' && it.desc && it.desc.mood ? (it.desc.mood + (it.desc.tempo ? ' · ' + it.desc.tempo : '') + (it.desc.instruments ? ' · ' + it.desc.instruments : '')) : it.body, 3).slice(0, 90).replace(/\n/g, ' ')) + '…</span></span></div>'
      + '<span class="row" style="margin:4px 0 0"><button type="button" data-prompt-key="' + esc(it.key) + '">submit prompt</button></span>';
    li.onclick = function (e) {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'BUTTON')) return;
      showDetail(it);
    };
    ul.appendChild(li);
  });
  if (items.length > 200) { var n = document.createElement('li'); n.textContent = '…and ' + (items.length - 200) + ' more — narrow the search.'; n.style.cursor = 'default'; ul.appendChild(n); }
  Array.prototype.forEach.call(ul.querySelectorAll('input[type=checkbox]'), function (cb) {
    cb.addEventListener('change', function () {
      if (cb.checked) checked[cb.getAttribute('data-key')] = true; else delete checked[cb.getAttribute('data-key')];
      renderMultiPrompt();
    });
  });
  Array.prototype.forEach.call(ul.querySelectorAll('[data-prompt-key]'), function (btn) {
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      var it = findItem(btn.getAttribute('data-prompt-key'));
      if (it) { promptOpenKey = it.key; showDetail(it); }
    });
  });
  renderMultiPrompt();
}
function checkedItems() {
  return Object.keys(checked).map(findItem).filter(function (x) { return !!x; });
}
function renderMultiPrompt() {
  var box = $('multiPrompt'); if (!box) return;
  var sel = checkedItems();
  if (!sel.length) { box.innerHTML = ''; box.style.display = 'none'; return; }
  var keepText = ''; var keepMsg = '';
  var oldTa = $('multiPromptText'); if (oldTa) keepText = oldTa.value;
  var oldMsg = $('multiMsg'); if (oldMsg) keepMsg = oldMsg.textContent;
  box.style.display = 'block';
  box.innerHTML = '<div class="box"><h3>one prompt for ' + sel.length + ' piece' + (sel.length === 1 ? '' : 's') + '</h3>'
    + '<div>' + sel.map(function (it) { return '<span class="tag">' + esc(it.title) + ' <button type="button" data-uncheck="' + esc(it.key) + '" aria-label="Remove ' + esc(it.title) + ' from the selection">×</button></span>'; }).join('') + '</div>'
    + '<textarea id="multiPromptText" rows="3" placeholder="consider these together — what\'s the thread running through them…">' + esc(keepText) + '</textarea>'
    + '<div class="row"><button type="button" id="submitMulti">submit prompt for ' + sel.length + '</button><button type="button" id="clearMulti">clear selection</button></div>'
    + '<p class="empty" id="multiMsg">' + esc(keepMsg) + '</p></div>';
  Array.prototype.forEach.call(box.querySelectorAll('[data-uncheck]'), function (b) {
    b.onclick = function () { delete checked[b.getAttribute('data-uncheck')]; renderList(); };
  });
  $('clearMulti').onclick = function () { checked = {}; renderList(); };
  $('submitMulti').onclick = function () {
    var text = $('multiPromptText').value.trim();
    if (!text) { $('multiMsg').textContent = 'write the prompt first.'; return; }
    submitReviewPrompt(text, sel.map(function (it) { return it.key; }));
    checked = {}; renderList();
    $('multiMsg').textContent = 'submitted — it\'s in the review queue, and the answer will land under Results.';
  };
}

// ---- review queue (LOCAL EQUIVALENT: original submitReviewPrompt writes to
// the server review_queue table; here items live in localStorage only, and
// answers never arrive from an agent — see Results) ----
function submitReviewPrompt(prompt, fragmentKeys) {
  var now = new Date().toISOString();
  reviews.unshift({ id: uid('rev:'), prompt: prompt, fragmentKeys: fragmentKeys.slice(), status: 'submitted', responseShort: null, responseFull: null, stallReason: null, createdAt: now, updatedAt: now });
  saveJSON(REVIEW_KEY, reviews);
}
function refChipsHTML(keys) {
  if (!keys || !keys.length) return '';
  return '<div>' + keys.map(function (k) {
    var t = resolveTitle(k);
    if (t == null) return '<span class="tag">deleted lyric</span>';
    return '<button type="button" class="tag" data-open-key="' + esc(k) + '">' + esc(t) + '</button>';
  }).join('') + '</div>';
}
function bindOpenKeys(root) {
  Array.prototype.forEach.call(root.querySelectorAll('[data-open-key]'), function (b) {
    b.onclick = function () { var it = findItem(b.getAttribute('data-open-key')); if (it) showDetail(it); };
  });
}

// ---- detail view: edit / delete / mark finished / audio description ----
var descEditing = false;
var descFields = { tempo: '', key: '', instruments: '', mood: '', energy: '', fit: '' };
var detailEditing = false;

function showDetail(it, opts) {
  opts = opts || {};
  descEditing = false; detailEditing = false;
  var h = '<h2>' + esc(it.title) + '</h2>'
    + '<div class="meta">' + esc(kindLabel(it.kind)) + (it.collection ? ' · collection: ' + esc(it.collection) : '') + (it.track ? ' · track #' + it.track : '') + (it.sourceFile ? ' · ' + esc(it.sourceFile) : '') + (it.dumped ? ' · dumped here, in this browser only' : '') + ' · ' + (it.status === 'finished' ? 'FINISHED' : 'FRAGMENT') + '</div>';
  if (it.recorded) h += '<p><span class="tag">PIPELINE · ' + (it.recordingStatus || 'pending').toUpperCase() + '</span> <span class="empty">' + (it.recordingStatus === 'imported' ? 'in the ideas library' : 'waiting for the seed pipeline to pick it up') + '</span></p>';
  if (it.tags && it.tags.length) h += '<div>' + it.tags.map(function (t) { return '<span class="tag" data-tag="' + esc(t) + '">#' + esc(t) + '</span>'; }).join('') + '</div>';
  if (it.kind === 'audio' && it.file) h += '<audio controls preload="none" src="audio/' + esc(it.file) + '"></audio>';
  if (it.kind === 'audio' && it.audioDataUrl) h += '<audio controls preload="none" src="' + esc(it.audioDataUrl) + '"></audio>';
  if (it.audioName) h += '<div class="empty">' + esc(it.audioName) + '</div>';
  if (it.synopsis) h += '<div class="syn">' + esc(it.synopsis) + '</div>';
  h += '<pre>' + esc(tightBody(it.body)) + '</pre>';
  if (it.kind === 'lyric') h += '<div class="row"><button type="button" id="pairWith">stick this with another</button></div>';

  // sound description (audio seeds only) — original describeAudioSeed +
  // updateAudioDescription; LOCAL EQUIVALENT: no model call in a static port,
  // so "describe from my notes" opens the manual editor instead (see below).
  if (it.kind === 'audio') {
    h += '<div class="box"><h3>sound description</h3><div id="descBox"></div></div>';
  }
  h += '<div id="promptBox"></div>';
  h += '<div id="editBox"></div>';
  h += '<div class="row"><button type="button" id="toggleFinished">' + (it.status === 'finished' ? 'reopen as fragment' : 'mark finished') + '</button>'
    + '<button type="button" id="editBtn">edit</button>'
    + '<button type="button" id="deleteBtn" class="danger">delete</button>'
    + '<button type="button" id="submitPromptBtn">submit prompt</button></div>';
  if (it.recorded && it.recordingStatus !== 'imported') h += '<p class="empty">in the original the pipeline bridge marks a recording imported once it lands in the ideas library. here there is no pipeline — <button type="button" id="markImported">mark imported</button> does it by hand.</p>';
  if (it.dumped || it.recorded || it.source === 'drive') h += '<p class="empty">' + (it.source === 'drive' ? 'edits, finished state, and descriptions for drive lyrics live in this browser only (localStorage) — the bundled data is untouched.' : 'this item lives in this browser only (localStorage).') + '</p>';
  $('detail').innerHTML = h;

  Array.prototype.forEach.call(document.querySelectorAll('#detail .tag[data-tag]'), function (el) {
    el.onclick = function () { $('q').value = el.getAttribute('data-tag'); $('kind').value = ''; renderList(); };
  });
  var pw = $('pairWith');
  if (pw) pw.onclick = function () { showPair(it); };
  $('toggleFinished').onclick = function () { toggleFinished(it); };
  $('editBtn').onclick = function () { renderEditForm(it); };
  $('deleteBtn').onclick = function () { renderDeleteConfirm(it); };
  $('submitPromptBtn').onclick = function () { promptOpenKey = it.key; renderPromptForm(it); };
  var mi = $('markImported');
  if (mi) mi.onclick = function () {
    var r = recordings.filter(function (x) { return x.id === it.key; })[0];
    if (r) { r.status = 'imported'; saveJSON(REC_KEY, recordings); renderList(); showDetail(findItem(it.key)); }
  };
  if (it.kind === 'audio') renderDescBox(it);
  if (promptOpenKey === it.key || opts.openPrompt) renderPromptForm(it);
  if (opts.editing) renderEditForm(it);
}

function renderDescBox(it) {
  var box = $('descBox'); if (!box) return;
  var d = it.desc;
  if (descEditing) {
    var fields = [['tempo', 'Tempo'], ['key', 'Key'], ['instruments', 'Instruments'], ['mood', 'Mood'], ['energy', 'Energy'], ['fit', 'Could fit']];
    box.innerHTML = fields.map(function (f) {
      return '<label style="display:block;font-size:11px;color:var(--muted)">' + f[1] + '<input type="text" id="desc-' + f[0] + '" value="' + esc(descFields[f[0]] || '') + '"></label>';
    }).join('')
      + '<div class="row"><button type="button" id="saveDesc">save description</button><button type="button" id="cancelDesc">cancel</button></div>';
    $('saveDesc').onclick = function () {
      var next = { source: 'manual' };
      fields.forEach(function (f) { next[f[0]] = $('desc-' + f[0]).value.trim() || null; });
      saveDesc(it, next);
    };
    $('cancelDesc').onclick = function () { descEditing = false; renderDescBox(it); };
    return;
  }
  var h = '';
  if (d) {
    var rows = [['Tempo', d.tempo], ['Key', d.key], ['Instruments', d.instruments], ['Mood', d.mood], ['Energy', d.energy], ['Could fit', d.fit]].filter(function (r) { return r[1]; });
    if (rows.length) h += '<dl>' + rows.map(function (r) { return '<div><dt style="font-size:11px;color:var(--muted)">' + r[0] + '</dt><dd style="margin:0 0 6px">' + esc(r[1]) + '</dd></div>'; }).join('') + '</dl>';
    h += '<p class="empty">' + (d.source === 'model-from-notes' ? 'described by a model from your notes — every word of it stays editable.' : 'your own description.') + '</p>';
  } else {
    h += '<p class="empty">' + (it.recorded ? 'not described yet — this one was recorded here, so its description comes from the seed pipeline\'s analysis of the actual audio once it\'s imported, not from notes.' : 'not described yet. a description makes this seed searchable by tempo, mood, and instruments.') + '</p>';
  }
  h += '<div class="row">';
  if (!it.recorded) h += '<button type="button" id="describeBtn">' + (d ? 're-describe from my notes' : 'describe it from my notes') + '</button>';
  h += '<button type="button" id="editDescBtn">' + (d ? 'edit description' : 'write it myself') + '</button></div>';
  h += '<p class="empty" id="descNote"></p>';
  box.innerHTML = h;
  var db = $('describeBtn');
  if (db) db.onclick = function () {
    // LOCAL EQUIVALENT: the original calls a model on the server. this static
    // port has no model call, so it opens the manual editor instead of
    // inventing a description. the original also requires >=10 chars of notes.
    if ((it.body || '').trim().length < 10) { $('descNote').textContent = 'add a few notes about this seed first — what you played, the gear, the feel — and the description will be built from them.'; return; }
    $('descNote').textContent = 'in the original a model drafts this from your notes; this static port has no model call, so write the draft yourself — every field stays editable.';
    openDescEditor(it);
  };
  $('editDescBtn').onclick = function () { openDescEditor(it); };
}
function openDescEditor(it) {
  descFields = { tempo: (it.desc && it.desc.tempo) || '', key: (it.desc && it.desc.key) || '', instruments: (it.desc && it.desc.instruments) || '', mood: (it.desc && it.desc.mood) || '', energy: (it.desc && it.desc.energy) || '', fit: (it.desc && it.desc.fit) || '' };
  descEditing = true; renderDescBox(it);
}
function saveDesc(it, desc) {
  if (it.source === 'drive' && it.kind === 'audio') { setOverride(it.key, { desc: desc }); }
  else if (it.dumped) { var d = dumps.filter(function (x) { return x.id === it.key; })[0]; if (d) { d.desc = desc; saveJSON(DUMP_KEY, dumps); } }
  else if (it.recorded) { var r = recordings.filter(function (x) { return x.id === it.key; })[0]; if (r) { r.desc = desc; saveJSON(REC_KEY, recordings); } }
  descEditing = false; renderList(); showDetail(findItem(it.key));
}

function renderPromptForm(it) {
  var box = $('promptBox'); if (!box) return;
  box.innerHTML = '<div class="box"><h3>submit prompt — ' + esc(it.title) + '</h3>'
    + '<p class="empty">your prompt about this one — what should be looked at, compared, pulled apart…</p>'
    + '<textarea id="cardPromptText" rows="3" placeholder="what should be looked at, compared, pulled apart…"></textarea>'
    + '<div class="row"><button type="button" id="sendCardPrompt">submit to review queue</button><button type="button" id="closeCardPrompt">close</button></div>'
    + '<p class="empty" id="cardPromptMsg"></p></div>';
  $('sendCardPrompt').onclick = function () {
    var text = $('cardPromptText').value.trim();
    if (!text) { $('cardPromptMsg').textContent = 'write the prompt first.'; return; }
    submitReviewPrompt(text, [it.key]);
    $('cardPromptMsg').textContent = 'submitted — it\'s in the review queue, and the answer will land under Results.';
    $('cardPromptText').value = '';
    var b = document.createElement('button'); b.type = 'button'; b.textContent = 'view results';
    b.onclick = function () { showResults(); };
    $('cardPromptMsg').appendChild(document.createTextNode(' ')); $('cardPromptMsg').appendChild(b);
  };
  $('closeCardPrompt').onclick = function () { promptOpenKey = null; box.innerHTML = ''; };
}

function renderEditForm(it) {
  var box = $('editBox'); if (!box) return;
  detailEditing = true;
  box.innerHTML = '<div class="box"><h3>edit</h3>'
    + '<label style="display:block;font-size:11px;color:var(--muted)">title<input type="text" id="editTitle" value="' + esc(it.title) + '"></label>'
    + '<label style="display:block;font-size:11px;color:var(--muted)">' + (it.kind === 'audio' ? 'notes' : 'text') + '<textarea id="editBody" rows="10">' + esc(it.body) + '</textarea></label>'
    + '<label style="display:block;font-size:11px;color:var(--muted)">tags (comma-separated)<input type="text" id="editTags" value="' + esc((it.tags || []).join(', ')) + '"></label>'
    + '<p class="empty" id="editErr"></p>'
    + '<div class="row"><button type="button" id="saveEdit">save changes</button><button type="button" id="cancelEdit">cancel</button></div></div>';
  $('saveEdit').onclick = function () {
    var title = $('editTitle').value.trim(), body = $('editBody').value, tags = parseTagsInput($('editTags').value);
    if (!title) { $('editErr').textContent = 'it needs a title.'; return; }
    applyItemEdit(it, { title: title, body: body, tags: tags });
  };
  $('cancelEdit').onclick = function () { box.innerHTML = ''; detailEditing = false; };
}
function applyItemEdit(it, patch) {
  if (it.source === 'drive') setOverride(it.key, patch);
  else if (it.dumped) { var d = dumps.filter(function (x) { return x.id === it.key; })[0]; if (d) { Object.keys(patch).forEach(function (k) { d[k] = patch[k]; }); saveJSON(DUMP_KEY, dumps); } }
  else if (it.recorded) { var r = recordings.filter(function (x) { return x.id === it.key; })[0]; if (r) { if (patch.title !== undefined) r.title = patch.title; if (patch.body !== undefined) r.note = patch.body; saveJSON(REC_KEY, recordings); } }
  renderList(); refreshStats(); showDetail(findItem(it.key));
}
function toggleFinished(it) {
  var next = it.status === 'finished' ? 'fragment' : 'finished';
  if (it.source === 'drive') setOverride(it.key, { status: next });
  else if (it.dumped) { var d = dumps.filter(function (x) { return x.id === it.key; })[0]; if (d) { d.status = next; saveJSON(DUMP_KEY, dumps); } }
  renderList(); refreshStats(); showDetail(findItem(it.key));
}
function renderDeleteConfirm(it) {
  var box = $('editBox'); if (!box) return;
  box.innerHTML = '<div class="box"><h3>delete this ' + esc(kindLabel(it.kind).toLowerCase()) + '?</h3>'
    + '<p class="empty">the fragment goes; pairings and review prompts that named it keep a “deleted lyric” marker instead.</p>'
    + '<div class="row"><button type="button" id="reallyDelete" class="danger">really delete</button><button type="button" id="keepIt">keep it</button></div></div>';
  $('reallyDelete').onclick = function () { deleteItem(it); };
  $('keepIt').onclick = function () { box.innerHTML = ''; };
}
function deleteItem(it) {
  if (it.source === 'drive') setOverride(it.key, { deleted: true });
  else if (it.dumped) { dumps = dumps.filter(function (x) { return x.id !== it.key; }); saveJSON(DUMP_KEY, dumps); }
  else if (it.recorded) { recordings = recordings.filter(function (x) { return x.id !== it.key; }); saveJSON(REC_KEY, recordings); }
  delete checked[it.key];
  renderList(); refreshStats(); showPrompt(false);
}

// ---- prompt of the day + random pair + kept pairings ----
function seeded(str) { var h = 0; for (var i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0; return function () { h = (h * 1664525 + 1013904223) >>> 0; return h / 4294967296; }; }
function pick(rnd, arr) { return arr[Math.floor(rnd() * arr.length)]; }
function lyricItems() { return allItems().filter(function (it) { return it.kind === 'lyric'; }); }

function showPrompt(fresh) {
  promptOpenKey = null;
  var today = new Date().toISOString().slice(0, 10);
  var rnd = fresh ? Math.random : seeded('prompt-' + today);
  var lyrics = lyricItems();
  var mode = Math.floor(rnd() * 2) === 0 ? 'finish' : 'stick';
  var h = '<div class="box"><h3>prompt of the day — ' + (fresh ? 'fresh draw' : today) + '</h3>';
  if (mode === 'finish') {
    var one = pick(rnd, lyrics);
    h += '<p>finish this one — it\'s yours, unfinished:</p><p><b>' + esc(one.title) + '</b></p><pre>' + esc(one.body.slice(0, 600)) + (one.body.length > 600 ? '…' : '') + '</pre>';
    h += '<div class="row"><button type="button" id="openOne">open it</button><button type="button" id="newPrompt">draw another</button></div>';
    $('detail').innerHTML = h;
    $('openOne').onclick = function () { var it = findItem(one.key); if (it) showDetail(it); };
  } else {
    var a = pick(rnd, lyrics), b = pick(rnd, lyrics);
    h += '<p>stick these two together and see what comes of it — both yours:</p><div class="pair"><div class="one"><div class="t">' + esc(a.title) + '</div><pre>' + esc(excerpt(a.body, 5)) + '…</pre></div><div class="one"><div class="t">' + esc(b.title) + '</div><pre>' + esc(excerpt(b.body, 5)) + '…</pre></div></div>';
    h += '<input type="text" id="mashNote" placeholder="a note on the pairing (optional)"><div class="row"><button type="button" id="saveMash">keep this pairing</button><button type="button" id="newPrompt">draw another</button></div><p class="empty" id="mashMsg"></p>';
    $('detail').innerHTML = h;
    $('saveMash').onclick = function () { saveMashup(a, b, $('mashNote').value.trim()); $('mashMsg').textContent = 'pairing kept — it\'s down in your mashups.'; addViewPairingsBtn($('mashMsg')); };
  }
  $('newPrompt').onclick = function () { showPrompt(true); };
}
function addViewPairingsBtn(el) {
  var b = document.createElement('button'); b.type = 'button'; b.textContent = 'view kept pairings';
  b.onclick = function () { showMashups(); };
  el.appendChild(document.createTextNode(' ')); el.appendChild(b);
}
function showPair(first) {
  promptOpenKey = null;
  var lyrics = lyricItems();
  var a = first || pick(Math.random, lyrics);
  var b = pick(Math.random, lyrics);
  var h = '<div class="box"><h3>random pair</h3><div class="pair"><div class="one"><div class="t">' + esc(a.title) + '</div><pre>' + esc(excerpt(a.body, 5)) + '…</pre></div><div class="one"><div class="t">' + esc(b.title) + '</div><pre>' + esc(excerpt(b.body, 5)) + '…</pre></div></div>';
  h += '<input type="text" id="pairNote" placeholder="a note on this pairing (optional)"><div class="row"><button type="button" id="saveMash2">keep this pairing</button><button type="button" id="againPair">another pair</button><button type="button" id="viewKept">kept pairings</button></div><p class="empty" id="pairMsg"></p></div>';
  $('detail').innerHTML = h;
  $('againPair').onclick = function () { showPair(); };
  $('viewKept').onclick = function () { showMashups(); };
  $('saveMash2').onclick = function () { saveMashup(a, b, $('pairNote').value.trim()); $('pairMsg').textContent = 'pairing kept — it\'s down in your mashups.'; addViewPairingsBtn($('pairMsg')); };
}
function saveMashup(a, b, note) {
  mashups.unshift({ id: uid('mash:'), aKey: a.key, bKey: b.key, aTitle: a.title, bTitle: b.title, note: note || '', at: new Date().toISOString() });
  saveJSON(MASH_KEY, mashups); refreshStats();
}
function showMashups() {
  promptOpenKey = null;
  var h = '<div class="box"><h3>kept pairings</h3>';
  if (!mashups.length) {
    h += '<p class="empty">no saved pairings yet — keep one from the prompt of the day or a random pair.</p></div>';
    $('detail').innerHTML = h; return;
  }
  h += '<p class="empty">pairs of your fragments you chose to stick together. saved pairings live in this browser only.</p></div>';
  h += '<div>' + mashups.map(function (m) {
    var ai = findItem(m.aKey), bi = findItem(m.bKey);
    var aEx = ai ? excerpt(ai.body, 3) : '', bEx = bi ? excerpt(bi.body, 3) : '';
    var aT = ai ? ai.title : (m.aTitle || 'deleted lyric'), bT = bi ? bi.title : (m.bTitle || 'deleted lyric');
    return '<div class="box"><div class="pair"><div class="one"><div class="t">' + esc(aT) + '</div><pre>' + esc(aEx) + '</pre></div><div class="one"><div class="t">' + esc(bT) + '</div><pre>' + esc(bEx) + '</pre></div></div>'
      + (m.note ? '<p><i>“' + esc(m.note) + '”</i></p>' : '')
      + '<div class="row"><span class="empty">kept ' + formatDate(m.at) + '</span><button type="button" data-remove-mash="' + esc(m.id) + '">remove pairing</button></div></div>';
  }).join('') + '</div>';
  $('detail').innerHTML = h;
  Array.prototype.forEach.call(document.querySelectorAll('[data-remove-mash]'), function (btn) {
    btn.onclick = function () { mashups = mashups.filter(function (m) { return m.id !== btn.getAttribute('data-remove-mash'); }); saveJSON(MASH_KEY, mashups); refreshStats(); showMashups(); };
  });
}

// ---- dump box (L-8: audio attach; L-9: kind preserved, incl. vibe) ----
var dumpKind = 'lyric';
var dumpFile = null;
function showDump() {
  promptOpenKey = null;
  var h = '<div class="box"><h3>dump an idea</h3><p class="empty">write it exactly as it occurs to you. it is stored as written — no AI text is ever added, and nothing here writes lyrics.</p>'
    + '<div class="row" role="group" aria-label="Kind of idea">'
    + '<button type="button" data-dumpkind="lyric"' + (dumpKind === 'lyric' ? ' class="active"' : '') + '>lyric fragment</button>'
    + '<button type="button" data-dumpkind="vibe"' + (dumpKind === 'vibe' ? ' class="active"' : '') + '>style / vibe note</button>'
    + '<button type="button" data-dumpkind="audio"' + (dumpKind === 'audio' ? ' class="active"' : '') + '>audio seed</button></div>'
    + '<input type="text" id="dumpTitle" placeholder="title (optional)">'
    + '<div style="height:8px"></div><textarea id="dumpBody" placeholder="the fragment, line, or vibe note…"></textarea>'
    + '<div id="dumpAudioWrap"></div>'
    + '<input type="text" id="dumpTags" placeholder="tags, comma-separated (optional)">'
    + '<div class="row"><button type="button" id="saveDump">save it</button></div>'
    + '<p class="empty" id="dumpMsg">saved dumps live in this browser only (localStorage). the original space kept them in its own database.</p></div>';
  $('detail').innerHTML = h;
  Array.prototype.forEach.call(document.querySelectorAll('[data-dumpkind]'), function (btn) {
    btn.onclick = function () { dumpKind = btn.getAttribute('data-dumpkind'); dumpFile = null; showDump(); var t = $('dumpTitle'); if (t) t.focus(); };
  });
  renderDumpAudioWrap();
  $('saveDump').onclick = saveDump;
}
function renderDumpAudioWrap() {
  var w = $('dumpAudioWrap'); if (!w) return;
  if (dumpKind !== 'audio') { w.innerHTML = ''; return; }
  w.innerHTML = '<label style="display:block;font-size:11px;color:var(--muted)">audio file (optional)<input type="file" id="dumpFile" accept="audio/*"></label><p class="empty" id="dumpFileInfo"></p>';
  $('dumpFile').addEventListener('change', function (e) {
    dumpFile = e.target.files ? e.target.files[0] : null;
    if (dumpFile) $('dumpFileInfo').textContent = dumpFile.name + ' — ' + (dumpFile.size / 1024 / 1024).toFixed(2) + ' MB';
  });
}
function readFileDataURL(file) {
  return new Promise(function (resolve, reject) {
    var r = new FileReader();
    r.onload = function () { resolve(String(r.result)); };
    r.onerror = function () { reject(r.error || new Error('read failed')); };
    r.readAsDataURL(file);
  });
}
function saveDump() {
  var body = $('dumpBody').value.trim();
  var title = $('dumpTitle').value.trim();
  var tags = parseTagsInput($('dumpTags').value);
  var msg = $('dumpMsg');
  if (dumpKind === 'audio') {
    if (!title) { msg.textContent = 'give the seed a title first.'; return; }
    if (!body && !dumpFile) { msg.textContent = 'add the audio file, or a few notes about the seed — or both.'; return; }
  } else if (!body) { msg.textContent = dumpKind === 'lyric' ? 'write the fragment first — even one line counts.' : 'describe the vibe first.'; return; }
  var done = function (audioDataUrl) {
    var item = {
      id: uid('dump:'), kind: dumpKind, title: title || (body.split('\n').filter(function (l) { return l.trim(); })[0] || 'untitled').trim().slice(0, 80),
      body: body, tags: tags, status: 'fragment', at: new Date().toISOString(),
      audioDataUrl: audioDataUrl || null, audioName: dumpFile ? dumpFile.name : null
    };
    dumps.unshift(item); saveJSON(DUMP_KEY, dumps); dumpFile = null;
    refreshStats(); renderList();
    var it = findItem(item.id);
    if (it) showDetail(it);
  };
  if (dumpKind === 'audio' && dumpFile) {
    if (!dumpFile.type.startsWith('audio/')) { msg.textContent = 'that file doesn\'t look like audio.'; return; }
    if (dumpFile.size > 10 * 1024 * 1024) { msg.textContent = 'that file is over the 10 MB the space can take in one go.'; return; }
    readFileDataURL(dumpFile).then(function (url) { done(url); }).catch(function () { msg.textContent = 'could not read that file.'; });
  } else done(null);
}

// ---- record a seed (L-3) ----
// LOCAL EQUIVALENT: original recordAudioSeed stores the blob server-side,
// writes the file to ~/workspace/user/files/space-recordings/ for the
// local → suno → gemini pipeline, and marks the seed pending. Here the take
// is stored as a data URL in localStorage (space-recordings collection,
// pending badge); there is no drop folder and no pipeline to pick it up.
var recState = { phase: 'idle' }; // idle | recording | review
var recElapsed = 0, recTimer = null, recStream = null, recRecorder = null, recChunks = [];
var recMicBlocked = false;
function showRecord() {
  promptOpenKey = null;
  var inFrame = window.self !== window.top;
  var supported = !!(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function' && typeof MediaRecorder !== 'undefined');
  var h = '<div class="box"><h3>record a seed</h3>'
    + '<p class="empty">the take becomes an audio seed alongside the others, and its sound description comes later from the seed pipeline, which listens to the actual audio. this page sits inside the app\'s frame, and the frame can keep the browser from ever reaching the microphone — so the reliable way in is your device\'s own recorder: it opens outside the frame and hands the finished take back here.</p>'
    + '<div id="recBody"></div><p class="empty" id="recErr"></p><p class="empty" id="recNotice"></p></div>';
  $('detail').innerHTML = h;
  renderRecBody(inFrame, supported);
}
function renderRecBody(inFrame, supported) {
  var box = $('recBody'); if (!box) return;
  if (recState.phase === 'idle') {
    box.innerHTML = '<input type="file" id="recFileInput" accept="audio/*" capture style="display:none">'
      + '<button type="button" id="recDeviceBtn" style="width:100%">● record with the device recorder</button>'
      + '<p class="empty">on a phone this opens the voice recorder; on a computer it lets you pick a recording file. either way you review the take here before saving it.</p>'
      + ((!recMicBlocked) ? '<button type="button" id="recPageBtn" style="width:100%">or try recording right on this page</button>' : '<p class="empty">in-page recording is off — the microphone was blocked (see below).</p>');
    $('recDeviceBtn').onclick = function () { $('recFileInput').click(); };
    $('recFileInput').addEventListener('change', function (e) { pickRecFile(e.target.files ? e.target.files[0] : null); });
    var pb = $('recPageBtn');
    if (pb) pb.onclick = function () { startRecording(inFrame, supported); };
  } else if (recState.phase === 'recording') {
    box.innerHTML = '<div class="row" style="align-items:center"><span aria-hidden="true" style="display:inline-block;width:12px;height:12px;border-radius:50%;background:var(--pink)"></span><b id="recClock">' + formatClock(recElapsed) + '</b><span class="empty">recording…</span><button type="button" id="recStop">stop</button></div>';
    $('recStop').onclick = stopRecording;
  } else if (recState.phase === 'review') {
    box.innerHTML = '<audio controls src="' + esc(recState.url) + '" style="width:100%"></audio>'
      + (recState.sourceName ? '<p class="empty">from the device recorder · ' + esc(recState.sourceName) + '</p>' : '')
      + '<label style="display:block;font-size:11px;color:var(--muted)">title (optional — a timestamp stands in until the real slug is decided)<input type="text" id="recTitle" placeholder="name the take, if it\'s already got one"></label>'
      + '<label style="display:block;font-size:11px;color:var(--muted)">note (optional)<textarea id="recNote" rows="3" placeholder="what you played, the gear, where your head was…"></textarea></label>'
      + '<div class="row"><button type="button" id="recSave">save the seed</button><button type="button" id="recDiscard">discard</button></div>';
    $('recSave').onclick = saveRecording;
    $('recDiscard').onclick = function () { discardRecording(); showRecord(); };
  }
}
function stopRecTimer() { if (recTimer != null) { clearInterval(recTimer); recTimer = null; } }
function stopRecStream() { if (recStream) { recStream.getTracks().forEach(function (t) { t.stop(); }); recStream = null; } }
function startRecording(inFrame, supported) {
  var err = $('recErr'); if (err) err.textContent = '';
  if (!supported) {
    recMicBlocked = true;
    if (err) err.textContent = 'this browser can\'t record on the page itself — use “record with the device recorder” above instead.';
    renderRecBody(inFrame, supported); return;
  }
  navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
    recStream = stream; recChunks = [];
    var candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/mpeg'];
    var mimeType = null;
    for (var i = 0; i < candidates.length; i++) { try { if (MediaRecorder.isTypeSupported(candidates[i])) { mimeType = candidates[i]; break; } } catch (e) {} }
    var recorder;
    try { recorder = mimeType ? new MediaRecorder(stream, { mimeType: mimeType }) : new MediaRecorder(stream); }
    catch (e) {
      stopRecStream(); recMicBlocked = true;
      if (err) err.textContent = 'recording isn\'t supported in this browser — use “record with the device recorder” above instead.';
      renderRecBody(inFrame, supported); return;
    }
    recRecorder = recorder;
    recorder.ondataavailable = function (e) { if (e.data && e.data.size > 0) recChunks.push(e.data); };
    recorder.onstop = function () {
      stopRecTimer(); stopRecStream();
      var type = recorder.mimeType || mimeType || 'audio/webm';
      var blob = new Blob(recChunks, { type: type }); recChunks = [];
      recState = { phase: 'review', blob: blob, url: URL.createObjectURL(blob), mimeType: type };
      renderRecBody(inFrame, supported);
    };
    recorder.start(1000);
    recElapsed = 0; recState = { phase: 'recording' };
    recTimer = setInterval(function () { recElapsed++; var c = $('recClock'); if (c) c.textContent = formatClock(recElapsed); }, 1000);
    renderRecBody(inFrame, supported);
  }).catch(function (e) {
    recMicBlocked = true;
    if (err) {
      if (e && e.name === 'NotAllowedError') {
        err.textContent = inFrame
          ? 'the browser blocked the microphone before it could even ask — this page runs inside the app\'s frame, and the frame doesn\'t pass microphone access through. use “record with the device recorder” above instead: it records outside the frame and hands the take back here.'
          : 'microphone permission was denied. you can allow it in the browser\'s site settings, or use “record with the device recorder” above instead.';
      } else if (e && (e.name === 'NotFoundError' || e.name === 'OverconstrainedError')) {
        err.textContent = 'there\'s no microphone this browser can reach. use “record with the device recorder” above, or attach an audio file in the dump box.';
      } else {
        err.textContent = 'the microphone wasn\'t available. use “record with the device recorder” above, or attach an audio file in the dump box.';
      }
    }
    renderRecBody(inFrame, supported);
  });
}
function stopRecording() {
  if (recRecorder && recRecorder.state !== 'inactive') recRecorder.stop();
  else { stopRecTimer(); stopRecStream(); recState = { phase: 'idle' }; showRecord(); }
}
function pickRecFile(file) {
  var err = $('recErr'); if (err) err.textContent = '';
  if (!file) return;
  if (!file.type.startsWith('audio/')) { if (err) err.textContent = 'that file doesn\'t look like audio — pick a recording instead.'; return; }
  // recordAudioSeed caps the payload at 14,000,000 base64 chars (~10 MB).
  if (file.size > 10 * 1024 * 1024) { if (err) err.textContent = 'that take is over the 10 MB the space can take in one go — trim it, or split it into shorter takes.'; return; }
  recState = { phase: 'review', blob: file, url: URL.createObjectURL(file), mimeType: file.type || 'audio/mpeg', sourceName: file.name };
  renderRecBody(window.self !== window.top, true);
}
function discardRecording() {
  if (recState.phase === 'review' && recState.url) URL.revokeObjectURL(recState.url);
  recState = { phase: 'idle' };
}
function saveRecording() {
  if (recState.phase !== 'review') return;
  var title = $('recTitle').value.trim(), note = $('recNote').value.trim();
  var blob = recState.blob, mimeType = recState.mimeType;
  readFileDataURL(blob).then(function (dataUrl) {
    var stamp = new Date().toISOString().slice(0, 19).replace('T', ' ');
    var item = {
      id: uid('rec:'), title: title || ('space-recordings / ' + stamp), note: note,
      mimeType: mimeType, audioDataUrl: dataUrl, status: 'pending', at: new Date().toISOString(), desc: null
    };
    var test = recordings.concat([item]);
    if (!saveJSON(REC_KEY, test)) {
      var err = $('recErr');
      if (err) err.textContent = 'that take is too big for this browser\'s storage — try a shorter take.';
      return;
    }
    recordings = test;
    if (recState.url) URL.revokeObjectURL(recState.url);
    recState = { phase: 'idle' };
    refreshStats(); renderList();
    showRecord();
    var n = $('recNotice');
    if (n) n.textContent = 'saved — it\'s with the other audio seeds, marked pending. in the original the pipeline picks it up from the drop folder; here it stays in this browser, so no pipeline can reach it.';
    var it = findItem(item.id);
    if (it) { /* leave the notice visible on the record panel; the seed is in the list */ }
  }).catch(function () {
    var err = $('recErr'); if (err) err.textContent = 'could not read that recording.';
  });
}

// ---- results tab (L-4) ----
// LOCAL EQUIVALENT: the original merges server review_queue rows (with agent
// answers) + song_results rows. Here the merge is the same shape, but the
// review list only ever holds prompts submitted in this browser (status
// submitted, no answers — nothing works the queue in a static port) and the
// song list has no local producer at all, so it stays empty.
var REVIEW_STATUSES = ['submitted', 'acknowledged', 'working', 'answered', 'stalled'];
var resProcess = 'all', resStatus = 'all', resLyricKey = null, resExpanded = {};
function showResults() {
  promptOpenKey = null;
  var h = '<div class="box"><h3>results</h3>'
    + '<div class="row" role="group" aria-label="Filter by process">'
    + [['all', 'All'], ['songs', 'Songs'], ['reviews', 'Reviews']].map(function (p) {
      return '<button type="button" data-resproc="' + p[0] + '"' + (resProcess === p[0] ? ' class="active"' : '') + '>' + p[1] + '</button>';
    }).join('') + '</div>'
    + '<div class="row"><label style="font-size:11px;color:var(--muted)">status <select id="resStatus"><option value="all">any status</option>'
    + REVIEW_STATUSES.map(function (s) { return '<option value="' + s + '"' + (resStatus === s ? ' selected' : '') + '>' + s + '</option>'; }).join('') + '</select></label>'
    + '<label style="font-size:11px;color:var(--muted)">lyric <select id="resLyric"><option value="all">all lyrics</option>'
    + lyricItems().map(function (it) { return '<option value="' + esc(it.key) + '"' + (resLyricKey === it.key ? ' selected' : '') + '>' + esc(it.title) + '</option>'; }).join('') + '</select></label></div>'
    + '<div id="resList"></div></div>';
  $('detail').innerHTML = h;
  Array.prototype.forEach.call(document.querySelectorAll('[data-resproc]'), function (b) {
    b.onclick = function () { resProcess = b.getAttribute('data-resproc'); showResults(); };
  });
  $('resStatus').addEventListener('change', function (e) { resStatus = e.target.value; showResults(); });
  $('resLyric').addEventListener('change', function (e) { resLyricKey = e.target.value === 'all' ? null : e.target.value; showResults(); });
  renderResultsList();
}
function renderResultsList() {
  var el = $('resList'); if (!el) return;
  var merged = [];
  if (resProcess !== 'songs') {
    reviews.forEach(function (item) {
      if (resStatus !== 'all' && item.status !== resStatus) return;
      if (resLyricKey && item.fragmentKeys.indexOf(resLyricKey) < 0) return;
      merged.push({ key: 'review-' + item.id, at: item.createdAt, kind: 'review', item: item });
    });
  }
  if (resProcess !== 'reviews') {
    songs.forEach(function (r) {
      if (resStatus !== 'all' && r.status !== resStatus) return;
      if (resLyricKey && (r.lyricKeys || []).indexOf(resLyricKey) < 0) return;
      merged.push({ key: 'song-' + r.id, at: r.createdAt, kind: 'song', item: r });
    });
  }
  merged.sort(function (a, b) { return a.at < b.at ? 1 : a.at > b.at ? -1 : 0; });
  if (!merged.length) {
    el.innerHTML = '<p class="empty">' + ((resLyricKey || resStatus !== 'all' || resProcess !== 'all')
      ? 'nothing matches those filters yet.'
      : 'nothing here yet. submit a prompt from any lyric card and it lands in the review queue; when it\'s answered — and when songs come back — they show up here.') + '</p>'
      + (resProcess !== 'reviews' && !songs.length ? '<p class="empty">song results are filed by the agent in the original space; this static port has no way to file one, so the songs side stays empty.</p>' : '');
    return;
  }
  el.innerHTML = merged.map(function (m) {
    if (m.kind === 'review') {
      var item = m.item;
      var h = '<div class="box"><div class="row" style="justify-content:space-between"><span style="color:var(--pink);font-size:11px">REVIEW</span><span class="tag">' + esc(item.status.toUpperCase()) + '</span></div>'
        + '<p>' + esc(item.prompt) + '</p>' + refChipsHTML(item.fragmentKeys);
      if (item.status === 'stalled' && item.stallReason) h += '<p style="color:var(--pink)">stalled: ' + esc(item.stallReason) + '</p>';
      if (item.responseShort) {
        h += '<div class="box"><p>' + esc(item.responseShort) + '</p>';
        if (item.responseFull) {
          if (resExpanded[item.id]) h += '<p>' + esc(item.responseFull) + '</p>';
          h += '<button type="button" data-expand="' + esc(item.id) + '">' + (resExpanded[item.id] ? 'hide the full response' : 'read the full response') + '</button>';
        }
        h += '</div>';
      } else if (item.status !== 'stalled') {
        h += '<p class="empty">' + (item.status === 'submitted' ? 'waiting in the queue — nothing happens until you say “look at the queue.”' : 'picked up — the response lands here when it\'s done.') + '</p>';
      }
      h += '<p class="empty">submitted ' + formatDate(item.createdAt) + (item.updatedAt !== item.createdAt ? ' · updated ' + formatDate(item.updatedAt) : '') + '</p></div>';
      return h;
    }
    var r = m.item;
    var h2 = '<div class="box"><div class="row" style="justify-content:space-between"><span style="color:var(--green);font-size:11px">SONG</span><span class="tag">' + esc(String(r.status).toUpperCase()) + '</span></div>'
      + '<p><b>' + esc(r.title) + '</b></p>' + (r.concept ? '<p>' + esc(r.concept) + '</p>' : '') + refChipsHTML(r.lyricKeys || []);
    if (r.seeds && r.seeds.length) h2 += '<p class="empty">seeds used</p><div>' + r.seeds.map(function (s) { return '<span class="tag">' + esc(typeof s === 'string' ? s : (s && s.title) || JSON.stringify(s)) + '</span>'; }).join('') + '</div>';
    if (r.resultClipIds && r.resultClipIds.length) h2 += '<p class="empty">result clips</p><ul>' + r.resultClipIds.map(function (clip) {
      var href = String(clip).indexOf('http') === 0 ? clip : 'https://suno.com/song/' + clip;
      return '<li><a href="' + esc(href) + '" target="_blank" rel="noreferrer">' + esc(String(clip).indexOf('http') === 0 ? clip : 'suno.com/song/' + clip) + '</a></li>';
    }).join('') + '</ul>';
    h2 += '<p class="empty">' + formatDate(r.createdAt) + (r.updatedAt !== r.createdAt ? ' · updated ' + formatDate(r.updatedAt) : '') + '</p></div>';
    return h2;
  }).join('');
  Array.prototype.forEach.call(el.querySelectorAll('[data-expand]'), function (b) {
    b.onclick = function () { var id = b.getAttribute('data-expand'); resExpanded[id] = !resExpanded[id]; renderResultsList(); };
  });
  bindOpenKeys(el);
}

// ---- boot ----
fetch('data.json').then(function (r) { return r.json(); }).then(function (d) {
  data = d;
  dumps = loadJSON(DUMP_KEY, []).map(function (x, i) {
    if (!x.id) x.id = uid('dump:');
    if (x.kind === 'dump' || !x.kind) x.kind = 'lyric'; // pre-fix dumps stored kind:'dump'
    if (!x.status) x.status = 'fragment';
    return x;
  });
  mashups = loadJSON(MASH_KEY, []).map(function (m) {
    if (m.aKey) return m;
    return { id: m.id || uid('mash:'), aKey: null, bKey: null, aTitle: m.a || '', bTitle: m.b || '', note: m.note || '', at: m.at || new Date().toISOString() };
  });
  // resolve legacy title-only mashups to keys where the lyric still exists
  mashups.forEach(function (m) {
    if (!m.aKey && m.aTitle) { var a = data.lyrics.filter(function (l) { return l.title === m.aTitle; })[0]; if (a) m.aKey = 'lyric:' + a.id; }
    if (!m.bKey && m.bTitle) { var b = data.lyrics.filter(function (l) { return l.title === m.bTitle; })[0]; if (b) m.bKey = 'lyric:' + b.id; }
  });
  saveJSON(MASH_KEY, mashups); saveJSON(DUMP_KEY, dumps);
  overrides = loadJSON(OVERRIDE_KEY, {});
  reviews = loadJSON(REVIEW_KEY, []);
  songs = loadJSON(SONG_KEY, []);
  recordings = loadJSON(REC_KEY, []);
  refreshStats();
  $('q').addEventListener('input', renderList);
  $('collection').addEventListener('change', renderList);
  $('kind').addEventListener('change', renderList);
  $('statusFilter').addEventListener('change', renderList);
  $('showPrompt').onclick = function () { showPrompt(false); };
  $('showPair').onclick = function () { showPair(); };
  $('showDumpBtn').onclick = function () { showDump(); };
  $('showRecordBtn').onclick = function () { showRecord(); };
  $('showMashupsBtn').onclick = function () { showMashups(); };
  $('showResultsBtn').onclick = function () { showResults(); };
  renderList();
  // default view: prompt of the day
  showPrompt(false);
}).catch(function (e) { $('detail').innerHTML = '<p>could not load data.json: ' + esc(e.message) + '</p>'; });
