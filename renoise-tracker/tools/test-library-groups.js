// test-library-groups.js — grouping/search model for the library
// browser (oz dec 21: spc list should be container -> tracks).
// current reality: each .spc is one track, 258 tracks / 257 games,
// so spc groups by game/set. future multi-subsong files group by
// container file -> subsong track rows. queue identity stays tracks.
// usage: node tools/test-library-groups.js
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra === undefined ? '' : extra); }
}

async function main() {
  const mod = await import(pathToFileURL(path.resolve(__dirname, '../js/library-groups.js')).href);
  const { groupLibraryTracks, buildLibrarySearchIndex, searchLibraryIndex, libraryGroupKeyForItem } = mod;

  const manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../chiptunes.json'), 'utf8'));
  const items = (Array.isArray(manifest) ? manifest : manifest.items)
    .map((f) => ({ ...f, source: 'library', path: '/chiptunes/' + (f.subpath || f.name) }));
  const spc = items.filter((i) => (i.format || '').toUpperCase() === 'SPC');
  const groups = groupLibraryTracks(spc);
  check('spc: 258 tracks group into 257 game/set groups', spc.length === 258 && groups.length === 257,
    `${spc.length}/${groups.length}`);
  const dkc2 = groups.find((g) => g.label === 'Donkey Kong Country 2');
  check('spc: only multi-track game has 2 tracks', dkc2 && dkc2.tracks.length === 2 &&
    groups.filter((g) => g.tracks.length > 1).length === 1);
  check('spc: groups sorted by game label', groups.every((g, i) => i === 0 ||
    groups[i - 1].label.localeCompare(g.label, undefined, { sensitivity: 'base' }) <= 0));
  check('spc: group key stable + format-scoped', libraryGroupKeyForItem(spc[0]).startsWith('spc:game:'));

  // future file -> subsongs: container identity wins over game.
  const nsf = [
    { id: 'nsf-1-2', format: 'nsf', title: 'Boss', artist: 'A', game: 'Game', containerId: 'nsf-1', containerTitle: 'Game.nsf', subsongIndex: 1, name: 'game.nsf' },
    { id: 'nsf-1-1', format: 'nsf', title: 'Title', artist: 'A', game: 'Game', containerId: 'nsf-1', containerTitle: 'Game.nsf', subsongIndex: 0, name: 'game.nsf' },
    { id: 'nsf-2-1', format: 'nsf', title: 'Title', artist: 'B', game: 'Other', containerId: 'nsf-2', containerTitle: 'Other.nsf', subsongIndex: 0, name: 'other.nsf' },
  ];
  const nsfGroups = groupLibraryTracks(nsf);
  check('multi-subsong: file container groups subsong rows in index order',
    nsfGroups.length === 2 && nsfGroups[0].label === 'Game.nsf' &&
    nsfGroups[0].tracks.map((t) => t.id).join(',') === 'nsf-1-1,nsf-1-2',
    JSON.stringify(nsfGroups.map((g) => [g.label, g.tracks.map((t) => t.id)])));

  const index = buildLibrarySearchIndex(items);
  const byGame = searchLibraryIndex(index, 'donkey kong country 2');
  check('search: game query finds both spc tracks', byGame.length === 2 &&
    byGame.every((i) => i.game === 'Donkey Kong Country 2'), byGame.map((i) => i.id).join(','));
  const byArtist = searchLibraryIndex(index, 'tsukasa masuko');
  check('search: artist query finds spc-590', byArtist.some((i) => i.id === 'spc-590'));
  const byTitle = searchLibraryIndex(index, 'at the movement');
  check('search: title query finds spc-590', byTitle.some((i) => i.id === 'spc-590'));
  const substring = searchLibraryIndex(index, 'onkey');
  check('search: substring (trigram) still matches', substring.length >= 2);
  const short = searchLibraryIndex(index, 'dk');
  check('search: short query does not explode / returns array', Array.isArray(short));
  check('search: empty query returns all', searchLibraryIndex(index, '').length === items.length);
  check('search: no match returns empty', searchLibraryIndex(index, 'zzzz-not-a-song').length === 0);

  console.log(`\n${pass} pass, ${fail} fail`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
