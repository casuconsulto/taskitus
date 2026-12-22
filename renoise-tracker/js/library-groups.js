// library-groups.js — container -> track grouping + indexed search
// for the library browser (oz, dec 21 2026).
//
// oz's hierarchy: game set (.rsn) -> individual .spc tracks.
// current library reality: each .spc is one track and the 258 spc
// tracks span 257 distinct games, so spc groups by game/set label
// until real .rsn sets are ingested. future multi-subsong files
// (nsf/gbs/sid/...) carry containerId/containerTitle + subsongIndex
// per track row and group file -> subsongs through the same model.
// queue/shuffle/repeat/urls always operate on track rows, never
// on group headers (docs/player-engines.md, library-expansion.md).

export function normalizeLibraryText(value) {
  return String(value == null ? '' : value)
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/\s+/g, ' ').trim();
}

function formatOf(item) {
  return String((item && item.format) || '').toUpperCase();
}

// container identity wins: an .rsn set or a multi-subsong file is
// the container; its tracks/subsongs are rows underneath. without
// a container, game/set label groups (spc today); without either,
// the track is its own singleton group keyed by id/path/name.
export function libraryGroupKeyForItem(item) {
  const fmt = formatOf(item).toLowerCase() || 'bin';
  if (item && (item.containerId || item.setId)) {
    return `${fmt}:container:${item.containerId || item.setId}`;
  }
  const game = normalizeLibraryText(item && (item.game || item.set || item.release));
  if (game) return `${fmt}:game:${game}`;
  return `${fmt}:track:${(item && (item.id || item.path || item.name)) || 'unknown'}`;
}

export function libraryGroupLabelForItem(item) {
  if (item && (item.containerTitle || item.setTitle)) {
    return item.containerTitle || item.setTitle;
  }
  if (item && (item.game || item.set || item.release)) {
    return item.game || item.set || item.release;
  }
  return (item && (item.title || item.name)) || 'unknown';
}

function trackSort(a, b) {
  const ai = a && a.subsongIndex, bi = b && b.subsongIndex;
  if (typeof ai === 'number' && typeof bi === 'number' && ai !== bi) return ai - bi;
  const at = normalizeLibraryText(a && (a.title || a.name));
  const bt = normalizeLibraryText(b && (b.title || b.name));
  return at.localeCompare(bt) ||
    normalizeLibraryText(a && a.name).localeCompare(normalizeLibraryText(b && b.name));
}

export function groupLibraryTracks(items) {
  const byKey = new Map();
  for (const item of items || []) {
    const key = libraryGroupKeyForItem(item);
    let group = byKey.get(key);
    if (!group) {
      group = {
        key,
        label: libraryGroupLabelForItem(item),
        format: formatOf(item),
        containerId: (item && (item.containerId || item.setId)) || null,
        tracks: [],
      };
      byKey.set(key, group);
    }
    group.tracks.push(item);
  }
  const groups = [...byKey.values()];
  for (const group of groups) {
    group.tracks.sort(trackSort);
    const artists = [...new Set(group.tracks.map((t) => t.artist)
      .filter((a) => a && !['Unknown', 'SNES'].includes(a)))];
    group.sublabel = artists.length === 1 ? artists[0]
      : artists.length > 1 ? `${artists.length} artists` : '';
    group.searchText = normalizeLibraryText([
      group.label, group.sublabel, group.format,
      ...group.tracks.map((t) => librarySearchTextForItem(t)),
    ].join(' '));
  }
  groups.sort((a, b) => normalizeLibraryText(a.label)
    .localeCompare(normalizeLibraryText(b.label)) ||
    a.key.localeCompare(b.key));
  return groups;
}

export function librarySearchTextForItem(item) {
  if (!item) return '';
  return normalizeLibraryText([
    item.title, item.name, item.artist, item.game, item.set,
    item.release, item.containerTitle, item.setTitle, item.path,
    item.format, item.id,
  ].filter(Boolean).join(' '));
}

// trigram inverted index over normalized search text: substring
// queries >= 3 chars intersect posting lists instead of scanning
// every row per keystroke; shorter queries scan cached strings
// only (no dom). index is built once per library load and reused.
export function buildLibrarySearchIndex(items) {
  const rows = (items || []).map((item) => ({
    item, text: librarySearchTextForItem(item),
  }));
  const trigrams = new Map();
  rows.forEach((row, idx) => {
    const seen = new Set();
    for (let i = 0; i + 3 <= row.text.length; i++) {
      const tri = row.text.slice(i, i + 3);
      if (seen.has(tri)) continue;
      seen.add(tri);
      let list = trigrams.get(tri);
      if (!list) { list = []; trigrams.set(tri, list); }
      list.push(idx);
    }
  });
  return { rows, trigrams, size: rows.length };
}

export function searchLibraryIndex(index, query) {
  const q = normalizeLibraryText(query);
  if (!index) return [];
  if (!q) return index.rows.map((r) => r.item);
  let candidates = null;
  if (q.length >= 3) {
    for (let i = 0; i + 3 <= q.length; i++) {
      const list = index.trigrams.get(q.slice(i, i + 3));
      if (!list) return [];
      if (!candidates || list.length < candidates.length) candidates = list;
    }
  }
  const pool = candidates
    ? candidates.map((idx) => index.rows[idx])
    : index.rows;
  return pool.filter((row) => row.text.includes(q)).map((row) => row.item);
}
