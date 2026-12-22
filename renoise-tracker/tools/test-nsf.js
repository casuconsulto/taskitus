// test-nsf.js — synthetic fixtures only, no copyrighted music.
import { NsfEngine, parseNsfHeader, isNsfBytes } from '../js/engines/nsf-core.js';
let pass=0,fail=0;
const check=(n,c,x='')=>{c?(pass++,console.log('PASS',n)):(fail++,console.log('FAIL',n,x));};

function makeNsf({chips=0,songs=2}={}) {
  const h=new Uint8Array(128);
  h.set([0x4e,0x45,0x53,0x4d,0x1a,1,songs,1]);
  const w=(o,v)=>{h[o]=v&255;h[o+1]=v>>8;};
  w(8,0x8000);w(10,0x8000);w(12,0x8030);w(110,16666);w(120,20000);
  h[123]=chips;
  const put=(o,s)=>{for(let i=0;i<s.length;i++)h[o+i]=s.charCodeAt(i);};
  put(14,'synthetic tune');put(46,'tacitus');put(78,'test');
  const prog=new Uint8Array(0x40);
  // init $8000: A=song; store $10; pulse1 duty/vol, sweep off,
  // period lo depends on song, length; $4015 enable; rts
  prog.set([
    0x85,0x10,             // sta $10
    0xa9,0xbf,0x8d,0x00,0x40, // lda #$bf sta $4000
    0xa9,0x00,0x8d,0x01,0x40, // sweep off
    0xa5,0x10,0x0a,0x0a,0x0a,0x0a,0x18,0x69,0x40, // period lo
    0x8d,0x02,0x40,
    0xa9,0x01,0x8d,0x15,0x40, // enable pulse1 first
    0xa9,0xf8,0x8d,0x03,0x40, // length + period hi 0
    0x60],0);
  // play $8030: inc $11; triangle on alternating; rts
  prog.set([0xe6,0x11,0x60],0x30);
  const out=new Uint8Array(128+prog.length);
  out.set(h);out.set(prog,128);return out;
}

const bytes=makeNsf();
check('magic',isNsfBytes(bytes));
const hdr=parseNsfHeader(bytes);
check('header',hdr.songs===2&&hdr.load===0x8000&&hdr.title==='synthetic tune');
const e=new NsfEngine();const meta=e.load(bytes,0);
check('metadata',meta.artist==='tacitus'&&meta.subsongs.length===2);
const pcm=e.render(44100);
let peak=0;for(const v of pcm)peak=Math.max(peak,Math.abs(v));
check('nonzero render',peak>0.01,'peak '+peak);
const e2=new NsfEngine();e2.load(bytes,0);
const pcm2=e2.render(44100);
check('deterministic',pcm.every((v,i)=>v===pcm2[i]));
const e3=new NsfEngine();e3.load(bytes,1);e3.render(4410);
check('subsong period differs',e3.pulse[0].period!==e.pulse[0].period,
  `${e3.pulse[0].period} vs ${e.pulse[0].period}`);
e.setVoiceMuted(0,true);
const muted=e.render(4410);
check('mute silence',muted.every(v=>Math.abs(v)<1e-6));
check('snapshot voices',e.snapshot().length===5&&
  e.snapshot()[0].history.min.length===256);
// banked: banks nonzero, program in bank 0 padding 0
const banked=makeNsf();banked[112]=0;banked[113]=0;banked[114]=1;
const eb=new NsfEngine();eb.load(banked,0);
check('banked load renders',eb.render(4410).some(v=>v!==0));
// expansion flags widen voice count, vrc7 named silent
const ex=new NsfEngine();ex.load(makeNsf({chips:1|2|4|8|16|32}),0);
check('expansion voices',ex.voiceCount()===5+3+6+1+2+8+3,
  String(ex.voiceCount()));
check('vrc7 gap named',ex.snapshot().some(v=>/vrc7 fm \(gap\)/.test(v.name)));
// nsfe container
function chunk(id,data){const o=new Uint8Array(8+data.length);
  o[0]=data.length;o[1]=data.length>>8;
  for(let i=0;i<4;i++)o[4+i]=id.charCodeAt(i);o.set(data,8);return o;}
const info=new Uint8Array(10);
info[0]=0;info[1]=0x80;info[2]=0;info[3]=0x80;info[4]=0x30;info[5]=0x80;
info[6]=2;info[7]=0;
const prog=bytes.slice(128);
const time=new Uint8Array(8);time[0]=0x40;time[1]=0x1f; // 8000ms
const nsfe=new Uint8Array([0x4e,0x53,0x46,0x45,
  ...chunk('INFO',info),...chunk('DATA',prog),
  ...chunk('tlbl',new TextEncoder().encode('first\0second\0')),
  ...chunk('time',time),...chunk('NEND',new Uint8Array(0))]);
const en=new NsfEngine();const mn=en.load(nsfe,0);
check('nsfe metadata',mn.subsongs[0].title==='first'&&
  mn.subsongs[0].durationMs===8000,JSON.stringify(mn.subsongs));
check('nsfe renders',en.render(4410).some(v=>v!==0));
// corrupt
let code='';try{new NsfEngine().load(new Uint8Array([1,2,3]));}
catch(err){code=err.code;}
check('corrupt named error',code==='bad-magic',code);
console.log(`\n${pass}/${pass+fail} pass`);
process.exit(fail?1:0);
