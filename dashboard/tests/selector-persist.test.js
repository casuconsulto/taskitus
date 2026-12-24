// oz dec 18 2026: theme picks persist immediately, no apply/save
// button, x just closes. selecting must not close the sheet.
const test=require('node:test'),assert=require('node:assert'),fs=require('node:fs');
for(const f of ['index.html','view.html']){
  test(f+' selector does not close on pick',()=>{
    const s=fs.readFileSync(f,'utf8');
    assert.match(s,/onApply: null/); // export carries persist-on-select natively now
    assert.ok(!/onApply: mode==='both'/.test(s),
      'onApply must not close the sheet on select');
  });
}
test('build-shell.py carries the persist-on-select rewrite',()=>{
  const s=fs.readFileSync('build-shell.py','utf8');
  assert.match(s,/selector persist-on-select rewrite missing/);
  assert.match(s,/onApply: null/);
});
