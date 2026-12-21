/* casu embed gate regression (dec 21 2026): shell sync dropped the
   embed identity block. generator renders casu.json identity into
   both shells; shells carry it; no data:, favicon. */
const fs=require('fs'),path=require('path'),assert=require('assert');
const ROOT=path.join(__dirname,'..');
const gen=fs.readFileSync(path.join(ROOT,'build-shell.py'),'utf8');
assert(gen.includes('EMBED_HEAD')&&gen.includes('casu.json'),'build-shell renders embed identity from casu.json');
assert.strictEqual((gen.match(/EMBED_HEAD \+ """/g)||[]).length,2,'both shells get EMBED_HEAD');
for(const f of ['index.html','view.html']){
  const s=fs.readFileSync(path.join(ROOT,f),'utf8');
  for(const needle of ['rel="canonical"','og:title','og:image:width','twitter:card','theme-color','rel="manifest"'])
    assert(s.includes(needle),f+' missing '+needle);
  assert(!s.includes('href="data:,"'),f+' data:, favicon is back');
}
console.log('embed-shell ok');
