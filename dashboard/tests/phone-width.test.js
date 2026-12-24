// oz dec 18 2026: only kanban strip may scroll horizontally.
const test=require('node:test'),assert=require('node:assert'),fs=require('node:fs');
for(const f of ['index.html','view.html','build-shell.py']){
  test(f+' phone-width rules',()=>{
    const s=fs.readFileSync(f,'utf8');
    assert.match(s,/phone width \(oz, dec 18/);
    assert.match(s,/html,body\{overflow-x:hidden;overflow-x:clip/); // hidden fallback + clip (ios lock, dec 18 16:03)
    assert.match(s,/\.topbar\{flex-wrap:wrap\}/);
    assert.match(s,/\.topbar \.btn\{flex:1 1 0/);
    assert.match(s,/\.pills,\.week-strip\{flex-wrap:wrap;overflow-x:visible\}/);
  });
}
test('no page-level horizontal scrollers besides sheet',()=>{
  const s=fs.readFileSync('index.html','utf8');
  const phone=s.slice(s.indexOf('phone width (oz, dec 18'));
  assert.ok(!/overflow-x:auto/.test(phone));
});
