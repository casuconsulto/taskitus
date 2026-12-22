// nsf-core.js — clean-room NSF/NSFe player engine core.
// implemented from public documentation only: nesdev wiki NSF,
// NSFe, CPU, APU, VRC6, MMC5, FDS, Namco 163, Sunsoft 5B pages
// (https://wiki.nesdev.org/). no emulator source/tables copied;
// libgme (lgpl) not used. deterministic, dom-free, worklet-ready.
export const NSF_SAMPLE_RATE = 44100;
const CPU_NTSC = 1789773, CPU_PAL = 1662607;
const LENGTH_TABLE = [10,254,20,2,40,4,80,6,160,8,60,10,14,12,26,14,
  12,16,24,18,48,20,96,22,192,24,72,26,16,28,32,30];
const NOISE_PERIODS = [4,8,16,32,64,96,128,160,202,254,380,508,762,1016,2034,4068];
const DMC_RATES = [428,380,340,320,286,254,226,214,190,160,142,128,106,84,72,54];
const DUTY = [[0,1,0,0,0,0,0,0],[0,1,1,0,0,0,0,0],
  [0,1,1,1,1,0,0,0],[1,0,0,1,1,1,1,1]];
const TRI = [15,14,13,12,11,10,9,8,7,6,5,4,3,2,1,0,0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15];

export function isNsfBytes(b) {
  return b && b.length >= 5 &&
    ((b[0]===0x4e&&b[1]===0x45&&b[2]===0x53&&b[3]===0x4d&&b[4]===0x1a) ||
     (b[0]===0x4e&&b[1]===0x53&&b[2]===0x46&&b[3]===0x45));
}
const str = (b,o,n)=>{let s='';for(let i=0;i<n&&b[o+i];i++)s+=String.fromCharCode(b[o+i]);return s.trim();};
const u16=(b,o)=>b[o]|(b[o+1]<<8);

export function parseNsfHeader(bytes) {
  if (!isNsfBytes(bytes)) throw Object.assign(new Error('not an nsf/nsfe file'),{code:'bad-magic'});
  if (bytes[3]===0x45) return parseNsfe(bytes).header; // 'NSFE'
  if (bytes.length < 128) throw Object.assign(new Error('truncated nsf header'),{code:'truncated'});
  const h = {
    version: bytes[5], songs: bytes[6]||1, firstSong: Math.max(0,(bytes[7]||1)-1),
    load: u16(bytes,8), init: u16(bytes,10), play: u16(bytes,12),
    title: str(bytes,14,32), artist: str(bytes,46,32), copyright: str(bytes,78,32),
    ntscRateUs: u16(bytes,110), banks: [...bytes.slice(112,120)],
    palRateUs: u16(bytes,120), region: bytes[122], chips: bytes[123],
    dataLength: bytes[125]|(bytes[126]<<8)|(bytes[127]<<16),
  };
  h.banked = h.banks.some(v=>v!==0);
  h.pal = h.region===1;
  h.playRateUs = (h.pal?h.palRateUs:h.ntscRateUs) || (h.pal?20000:16666);
  h.chipNames = ['vrc6','vrc7','fds','mmc5','n163','5b']
    .filter((_,i)=>h.chips&(1<<i));
  h.subsongs=Array.from({length:h.songs},(_,i)=>({index:i,title:'',durationMs:0,fadeMs:0}));
  return h;
}

// NSFe container: 'NSFE' + chunks (u32le size, 4cc). INFO holds
// load/init/play/region/chips; DATA program; BANK init banks;
// tlbl track labels; time durations ms; fade; auth; plst playlist.
export function parseNsfe(bytes) {
  let o=4; const chunks={};
  while (o+8<=bytes.length) {
    const size=bytes[o]|(bytes[o+1]<<8)|(bytes[o+2]<<16)|(bytes[o+3]<<24);
    const id=str(bytes,o+4,4); if(size<0||o+8+size>bytes.length) break;
    (chunks[id]=chunks[id]||[]).push(bytes.slice(o+8,o+8+size));
    o+=8+size; if(id==='NEND')break;
  }
  const info=chunks.INFO?.[0];
  if(!info||info.length<8) throw Object.assign(new Error('nsfe missing INFO'),{code:'truncated'});
  const h={version:2,songs:info[6]||1,firstSong:info[7]||0,
    load:u16(info,0),init:u16(info,2),play:u16(info,4),
    title:'',artist:'',copyright:'',ntscRateUs:16666,palRateUs:20000,
    banks:chunks.BANK?[...chunks.BANK[0].slice(0,8)]:new Array(8).fill(0),
    region:info[8]||0,chips:info[9]||0,dataLength:0,nsfe:true};
  while(h.banks.length<8)h.banks.push(0);
  h.banked=h.banks.some(v=>v!==0); h.pal=h.region===1;
  h.playRateUs=h.pal?20000:16666;
  h.chipNames=['vrc6','vrc7','fds','mmc5','n163','5b'].filter((_,i)=>h.chips&(1<<i));
  const auth=chunks.auth?.[0];
  if(auth){const p=new TextDecoder().decode(auth).split('\0');
    h.title=p[0]||'';h.artist=p[1]||'';h.copyright=p[2]||'';}
  const labels=chunks.tlbl?.[0]
    ? new TextDecoder().decode(chunks.tlbl[0]).split('\0') : [];
  const times=chunks.time?.[0], fades=chunks.fade?.[0];
  const rd32=(b,i)=>b&&i*4+4<=b.length?
    (b[i*4]|(b[i*4+1]<<8)|(b[i*4+2]<<16)|(b[i*4+3]<<24))>>>0:0;
  h.subsongs=Array.from({length:h.songs},(_,i)=>({
    index:i,title:labels[i]||'',durationMs:rd32(times,i),
    fadeMs:rd32(fades,i)}));
  return {header:h,data:chunks.DATA?.[0]||new Uint8Array(0),chunks};
}

class Pulse {
  constructor(ch){this.ch=ch;this.reset();}
  reset(){Object.assign(this,{duty:0,halt:0,constVol:0,vol:0,envStart:0,
    envDivider:0,envDecay:0,sweepEn:0,sweepPeriod:0,sweepNeg:0,sweepShift:0,
    sweepReload:0,sweepDivider:0,timer:0,period:0,phase:0,length:0,enabled:0});}
  write(r,v){
    if(r===0){this.duty=v>>6;this.halt=(v>>5)&1;this.constVol=(v>>4)&1;this.vol=v&15;}
    else if(r===1){this.sweepEn=(v>>7)&1;this.sweepPeriod=(v>>4)&7;
      this.sweepNeg=(v>>3)&1;this.sweepShift=v&7;this.sweepReload=1;}
    else if(r===2)this.period=(this.period&0x700)|v;
    else{this.period=(this.period&0xff)|((v&7)<<8);
      if(this.enabled)this.length=LENGTH_TABLE[v>>3];
      this.phase=0;this.envStart=1;}
  }
  clockEnv(){if(this.envStart){this.envStart=0;this.envDecay=15;
      this.envDivider=this.vol;}
    else if(this.envDivider===0){this.envDivider=this.vol;
      if(this.envDecay)this.envDecay--;else if(this.halt)this.envDecay=15;}
    else this.envDivider--;}
  clockLength(){if(!this.halt&&this.length)this.length--;}
  target(){const d=this.period>>this.sweepShift;
    return this.sweepNeg?this.period-d-(this.ch===0?1:0):this.period+d;}
  clockSweep(){if(this.sweepDivider===0&&this.sweepEn&&this.sweepShift&&
      this.period>=8&&this.target()<=0x7ff)this.period=this.target();
    if(this.sweepDivider===0||this.sweepReload){
      this.sweepDivider=this.sweepPeriod;this.sweepReload=0;}
    else this.sweepDivider--;}
  tick(){if(this.timer===0){this.timer=this.period;
      this.phase=(this.phase+1)&7;}else this.timer--;}
  out(){if(!this.length||this.period<8||this.target()>0x7ff)return 0;
    return DUTY[this.duty][this.phase]?(this.constVol?this.vol:this.envDecay):0;}
}

export class NsfEngine {
  constructor(){this.sampleRate=NSF_SAMPLE_RATE;this.muted=new Set();
    this.solo=new Set();this.history=[];}
  load(bytes,songIndex=null){
    this.bytes=bytes;
    if(bytes[3]===0x45){const p=parseNsfe(bytes);this.header=p.header;
      this.data=p.data;}
    else{this.header=parseNsfHeader(bytes);
      const len=this.header.dataLength||bytes.length-128;
      this.data=bytes.slice(128,128+len);
      // NSF2 appended NSFe chunks after program data
      if(this.header.dataLength&&128+len<bytes.length){
        try{const tail=bytes.slice(128+len);
          const fake=new Uint8Array(4+tail.length);
          fake.set([0x4e,0x53,0x46,0x45]);fake.set(tail,4);
          const p=parseNsfe(fake);
          if(p.header.subsongs)this.header.subsongs=p.header.subsongs;
        }catch(e){/* metadata optional */}}}
    const h=this.header;
    if(!h.subsongs)h.subsongs=Array.from({length:h.songs},
      (_,i)=>({index:i,title:'',durationMs:0,fadeMs:0}));
    this.metadata={title:h.title,artist:h.artist,copyright:h.copyright,
      songs:h.songs,firstSong:h.firstSong,subsongs:h.subsongs,
      chips:h.chipNames,region:h.pal?'pal':'ntsc'};
    this.selectSong(songIndex??h.firstSong);
    return this.metadata;
  }
  selectSong(i){
    const h=this.header;
    this.songIndex=Math.max(0,Math.min(h.songs-1,i|0));
    this.ram=new Uint8Array(0x8000); // 2k ram + 6000-7fff
    this.banks=[...h.banks];
    this.resetApu(); this.resetExp();
    // cpu state; init called with A=song, X=pal?1:0, return sentinel
    this.a=this.songIndex;this.x=h.pal?1:0;this.y=0;
    this.sp=0xfd;this.p=0x24;this.pc=h.init;
    this.push16(0x4fff); // rts -> $5000 sentinel
    this.runCpu(2000000,true);
    this.playTimer=0;this.frameTimer=0;this.frameStep=0;
    this.sampleClock=0;this.position=0;this.ended=false;
    this.history=Array.from({length:this.voiceCount()},
      ()=>({min:new Float32Array(256),max:new Float32Array(256),head:0}));
    this.histAcc=null;
  }
  voiceCount(){let n=5;const c=this.header.chips;
    if(c&1)n+=3; if(c&2)n+=6; if(c&4)n+=1; if(c&8)n+=2;
    if(c&16)n+=8; if(c&32)n+=3; return n;}
  resetApu(){
    this.pulse=[new Pulse(0),new Pulse(1)];
    this.tri={control:0,reloadVal:0,reload:0,linear:0,length:0,
      period:0,timer:0,phase:0,enabled:0};
    this.noise={halt:0,constVol:0,vol:0,envStart:0,envDivider:0,
      envDecay:0,mode:0,periodIdx:0,timer:0,shift:1,length:0,enabled:0};
    this.dmc={irq:0,loop:0,rateIdx:0,level:0,addr:0xc000,len:0,
      curAddr:0,bytesLeft:0,shift:0,bits:0,timer:0,enabled:0,silence:1};
    this.frameMode=0;this.frameIrqInhibit=0;
  }
  resetExp(){
    this.vrc6=[{vol:0,duty:0,period:0,timer:0,phase:0,en:0},
      {vol:0,duty:0,period:0,timer:0,phase:0,en:0},
      {acc:0,rate:0,period:0,timer:0,en:0}];
    this.mmc5=[new Pulse(0),new Pulse(1)];
    this.fds={wave:new Uint8Array(64),vol:0,gain:0,period:0,timer:0,
      phase:0,en:0,writeEn:0,masterVol:0};
    this.n163={ram:new Uint8Array(128),addr:0,channels:1,
      ch:Array.from({length:8},()=>({freq:0,phase:0,len:0,addr:0,vol:0}))};
    this.s5b={reg:0,tone:[0,0,0],vol:[0,0,0],en:0,phase:[0,0,0],timer:[0,0,0]};
  }
  // ---- memory ----
  read(addr){
    addr&=0xffff;
    if(addr<0x2000)return this.ram[addr&0x7ff];
    if(addr===0x4015)return this.apuStatus();
    if(addr>=0x4040&&addr<0x4080&&(this.header.chips&4))
      return this.fds.wave[addr-0x4040];
    if(addr===0x4800&&(this.header.chips&16))
      return this.n163.ram[this.n163.addr&0x7f];
    if(addr>=0x6000&&addr<0x8000)return this.ram[0x2000+(addr-0x6000)];
    if(addr>=0x8000){
      if(this.header.banked){
        const bank=this.banks[(addr-0x8000)>>12];
        const off=bank*0x1000+(addr&0xfff)-(this.header.load&0xfff);
        return off>=0&&off<this.data.length?this.data[off]:0;
      }
      const off=addr-this.header.load;
      return off>=0&&off<this.data.length?this.data[off]:0;
    }
    return 0;
  }
  write(addr,v){
    addr&=0xffff;v&=0xff;const c=this.header.chips;
    if(addr<0x2000){this.ram[addr&0x7ff]=v;return;}
    if(addr>=0x6000&&addr<0x8000){this.ram[0x2000+(addr-0x6000)]=v;return;}
    if(addr>=0x5ff8&&addr<=0x5fff){this.banks[addr-0x5ff8]=v;return;}
    if(addr>=0x4000&&addr<=0x4017){this.apuWrite(addr,v);return;}
    if((c&1)&&addr>=0x9000&&addr<0xc000){this.vrc6Write(addr,v);return;}
    if((c&8)&&addr>=0x5000&&addr<=0x5015){this.mmc5Write(addr,v);return;}
    if((c&4)&&addr>=0x4040&&addr<=0x4092){this.fdsWrite(addr,v);return;}
    if((c&16)&&(addr===0x4800||addr===0xf800)){
      if(addr===0xf800)this.n163.addr=v;
      else{this.n163.ram[this.n163.addr&0x7f]=v;
        if(this.n163.addr&0x80)this.n163.addr=
          0x80|((this.n163.addr+1)&0x7f);}
      return;}
    if((c&32)&&(addr===0xc000||addr===0xe000)){
      if(addr===0xc000)this.s5b.reg=v&15;else this.s5bWrite(v);return;}
    // vrc7 ($9010/$9030) named gap: fm not implemented
  }
  apuStatus(){let s=0;
    if(this.pulse[0].length)s|=1;if(this.pulse[1].length)s|=2;
    if(this.tri.length)s|=4;if(this.noise.length)s|=8;
    if(this.dmc.bytesLeft)s|=16;return s;}
  apuWrite(addr,v){
    const p=this.pulse;
    if(addr<0x4008)p[(addr-0x4000)>>2].write(addr&3,v);
    else if(addr===0x4008){this.tri.control=v>>7;this.tri.reloadVal=v&0x7f;}
    else if(addr===0x400a)this.tri.period=(this.tri.period&0x700)|v;
    else if(addr===0x400b){this.tri.period=(this.tri.period&0xff)|((v&7)<<8);
      if(this.tri.enabled)this.tri.length=LENGTH_TABLE[v>>3];
      this.tri.reload=1;}
    else if(addr===0x400c){const n=this.noise;n.halt=(v>>5)&1;
      n.constVol=(v>>4)&1;n.vol=v&15;}
    else if(addr===0x400e){this.noise.mode=v>>7;this.noise.periodIdx=v&15;}
    else if(addr===0x400f){if(this.noise.enabled)
      this.noise.length=LENGTH_TABLE[v>>3];this.noise.envStart=1;}
    else if(addr===0x4010){const d=this.dmc;d.irq=v>>7;d.loop=(v>>6)&1;
      d.rateIdx=v&15;}
    else if(addr===0x4011)this.dmc.level=v&0x7f;
    else if(addr===0x4012)this.dmc.addr=0xc000+(v<<6);
    else if(addr===0x4013)this.dmc.len=(v<<4)+1;
    else if(addr===0x4015){
      p[0].enabled=v&1;p[1].enabled=(v>>1)&1;
      this.tri.enabled=(v>>2)&1;this.noise.enabled=(v>>3)&1;
      this.dmc.enabled=(v>>4)&1;
      if(!p[0].enabled)p[0].length=0;if(!p[1].enabled)p[1].length=0;
      if(!this.tri.enabled)this.tri.length=0;
      if(!this.noise.enabled)this.noise.length=0;
      if(this.dmc.enabled&&!this.dmc.bytesLeft)this.dmcRestart();
      if(!this.dmc.enabled)this.dmc.bytesLeft=0;
    }
    else if(addr===0x4017){this.frameMode=v>>7;
      this.frameIrqInhibit=(v>>6)&1;this.frameTimer=0;this.frameStep=0;
      if(this.frameMode){this.clockQuarter();this.clockHalf();}}
  }
  dmcRestart(){const d=this.dmc;d.curAddr=d.addr;d.bytesLeft=d.len;}
  vrc6Write(addr,v){const ch=(addr>>12)-9;const o=this.vrc6[ch];
    if(!o)return;const r=addr&3;
    if(ch<2){if(r===0){o.duty=(v>>4)&7;o.vol=v&15;o.mode=v>>7;}
      else if(r===1)o.period=(o.period&0xf00)|v;
      else if(r===2){o.period=(o.period&0xff)|((v&15)<<8);o.en=(v>>7)&1;}}
    else{if(r===0)o.rate=v&0x3f;
      else if(r===1)o.period=(o.period&0xf00)|v;
      else if(r===2){o.period=(o.period&0xff)|((v&15)<<8);o.en=(v>>7)&1;}}}
  mmc5Write(addr,v){
    if(addr<0x5008)this.mmc5[(addr-0x5000)>>2].write(addr&3,v);
    else if(addr===0x5015){this.mmc5[0].enabled=v&1;
      this.mmc5[1].enabled=(v>>1)&1;
      if(!this.mmc5[0].enabled)this.mmc5[0].length=0;
      if(!this.mmc5[1].enabled)this.mmc5[1].length=0;}}
  fdsWrite(addr,v){const f=this.fds;
    if(addr<0x4080){if(f.writeEn)f.wave[addr-0x4040]=v&0x3f;return;}
    if(addr===0x4080){f.vol=v&0x3f;f.gain=v;}
    else if(addr===0x4082)f.period=(f.period&0xf00)|v;
    else if(addr===0x4083){f.period=(f.period&0xff)|((v&15)<<8);
      f.en=!(v&0x80);}
    else if(addr===0x4089){f.writeEn=(v>>7)&1;f.masterVol=v&3;}}
  s5bWrite(v){const s=this.s5b,r=s.reg;
    if(r<6){const ch=r>>1;
      s.tone[ch]=r&1?(s.tone[ch]&0xff)|((v&15)<<8):(s.tone[ch]&0xf00)|v;}
    else if(r===7)s.en=v;
    else if(r>=8&&r<11)s.vol[r-8]=v&15;}
  // ---- apu clocking ----
  clockQuarter(){this.pulse.forEach(p=>p.clockEnv());
    const n=this.noise;
    if(n.envStart){n.envStart=0;n.envDecay=15;n.envDivider=n.vol;}
    else if(n.envDivider===0){n.envDivider=n.vol;
      if(n.envDecay)n.envDecay--;else if(n.halt)n.envDecay=15;}
    else n.envDivider--;
    const t=this.tri;
    if(t.reload)t.linear=t.reloadVal;
    else if(t.linear)t.linear--;
    if(!t.control)t.reload=0;}
  clockHalf(){this.pulse.forEach(p=>{p.clockLength();p.clockSweep();});
    if(!this.noise.halt&&this.noise.length)this.noise.length--;
    if(!this.tri.control&&this.tri.length)this.tri.length--;}
  apuTick(){ // one cpu cycle; pulse/noise/dmc every other, tri every
    this.apuCycle=(this.apuCycle||0)+1;
    const t=this.tri;
    if(t.timer===0){t.timer=t.period;
      if(t.length&&t.linear)t.phase=(t.phase+1)&31;}
    else t.timer--;
    if(this.apuCycle&1)return;
    this.pulse.forEach(p=>p.tick());
    const n=this.noise;
    if(n.timer===0){n.timer=NOISE_PERIODS[n.periodIdx];
      const tap=n.mode?6:1;
      const fb=(n.shift&1)^((n.shift>>tap)&1);
      n.shift=(n.shift>>1)|(fb<<14);}
    else n.timer--;
    this.dmcTick(); this.expTick();
    // frame counter ~240hz steps
    this.frameTimer++;
    const stepCycles=this.header.pal?8313:7457;
    if(this.frameTimer>=stepCycles){this.frameTimer=0;
      const s=this.frameStep;
      if(this.frameMode){if(s!==4){this.clockQuarter();
        if(s===1||s===3)this.clockHalf();}
        this.frameStep=(s+1)%5;}
      else{this.clockQuarter();if(s===1||s===3)this.clockHalf();
        this.frameStep=(s+1)%4;}}
  }
  dmcTick(){const d=this.dmc;
    if(d.timer>0){d.timer--;return;}
    d.timer=DMC_RATES[d.rateIdx];
    if(!d.silence){d.level+= (d.shift&1)?2:-2;
      d.level=Math.max(0,Math.min(127,d.level));}
    d.shift>>=1;d.bits--;
    if(d.bits<=0){d.bits=8;
      if(d.bytesLeft>0){d.shift=this.read(d.curAddr);
        d.curAddr=d.curAddr===0xffff?0x8000:d.curAddr+1;
        d.bytesLeft--;d.silence=0;
        if(!d.bytesLeft&&d.loop)this.dmcRestart();}
      else d.silence=1;}}
  expTick(){const c=this.header.chips;
    if(c&1)for(let i=0;i<2;i++){const o=this.vrc6[i];
      if(o.timer===0){o.timer=o.period;o.phase=(o.phase+1)&15;}
      else o.timer--;}
    if(c&1){const o=this.vrc6[2];
      if(o.timer===0){o.timer=o.period;
        if(o.en)o.acc=Math.min(31,o.acc+o.rate);}else o.timer--;
      if(!o.en)o.acc=0;}
    if(c&8)this.mmc5.forEach(p=>p.tick());
    if(c&4){const f=this.fds;
      if(f.timer===0){f.timer=f.period;
        if(f.en)f.phase=(f.phase+1)&63;}else f.timer--;}
    if(c&32)for(let i=0;i<3;i++){const s=this.s5b;
      if(s.timer[i]===0){s.timer[i]=s.tone[i];s.phase[i]^=1;}
      else s.timer[i]--;}}
  voiceOut(i){
    const c=this.header.chips;let idx=i;
    if(idx<2)return this.pulse[idx].out()/15;
    if(idx===2)return this.tri.length&&this.tri.linear?
      TRI[this.tri.phase]/15:0;
    if(idx===3){const n=this.noise;
      return n.length&&!(n.shift&1)?
        (n.constVol?n.vol:n.envDecay)/15:0;}
    if(idx===4)return this.dmc.level/127;
    idx-=5;
    if(c&1){if(idx<2){const o=this.vrc6[idx];
        return o.en&&(o.mode||o.phase<=o.duty)?o.vol/15:0;}
      if(idx===2)return this.vrc6[2].acc/31;idx-=3;}
    if(c&2){if(idx<6)return 0;idx-=6;} // vrc7 gap, silent named
    if(c&4){if(idx===0){const f=this.fds;
        return f.en?f.wave[f.phase]/63*Math.min(1,(f.vol&0x3f)/32):0;}
      idx-=1;}
    if(c&8){if(idx<2)return this.mmc5[idx].out()/15;idx-=2;}
    if(c&16){if(idx<8){const ch=this.n163.ch[idx];
        return ch.vol?((this.n163.ram[(ch.addr+(ch.phase>>16))&0x7f]>>4)/15)*(ch.vol/15):0;}
      idx-=8;}
    if(c&32){if(idx<3){const s=this.s5b;
        return !(s.en>>idx&1)&&s.phase[idx]?s.vol[idx]/15:0;}}
    return 0;
  }
  mix(){
    let sum=0;const n=this.voiceCount();
    for(let i=0;i<n;i++){
      if(this.muted.has(i))continue;
      if(this.solo.size&&!this.solo.has(i))continue;
      sum+=this.voiceOut(i);}
    return Math.max(-1,Math.min(1,sum*0.22));
  }
  render(frames){
    const out=new Float32Array(frames*2);
    const cpuHz=this.header.pal?CPU_PAL:CPU_NTSC;
    const cyclesPerSample=cpuHz/this.sampleRate;
    const playEvery=this.header.playRateUs/1e6*cpuHz;
    for(let i=0;i<frames;i++){
      let cycles=cyclesPerSample;
      while(cycles>0){const step=Math.min(cycles,64);
        for(let k=0;k<step;k++)this.apuTick();
        cycles-=step;}
      this.playTimer+=cyclesPerSample;
      if(this.playTimer>=playEvery){this.playTimer-=playEvery;
        this.callPlay();}
      const v=this.mix();
      out[i*2]=v;out[i*2+1]=v;
      this.pushHistory();
      this.position+=1/this.sampleRate;
    }
    return out;
  }
  pushHistory(){
    const n=this.voiceCount();
    if(!this.histAcc)this.histAcc=Array.from({length:n},
      ()=>({min:1e9,max:-1e9,count:0}));
    const bucket=Math.round(this.sampleRate/2000);
    for(let i=0;i<n;i++){const v=this.voiceOut(i),a=this.histAcc[i];
      if(v<a.min)a.min=v;if(v>a.max)a.max=v;a.count++;
      if(a.count>=bucket){const h=this.history[i];
        h.min[h.head]=a.min===1e9?0:a.min;
        h.max[h.head]=a.max===-1e9?0:a.max;
        h.head=(h.head+1)&255;a.min=1e9;a.max=-1e9;a.count=0;}}
  }
  callPlay(){
    this.a=0;this.x=this.header.pal?1:0;this.sp=0xfd;this.p=0x24;
    this.pc=this.header.play;this.push16(0x4fff);
    this.runCpu(500000,true);
  }
  snapshot(){
    const names=['pulse 1','pulse 2','triangle','noise','dmc'];
    const c=this.header.chips;
    if(c&1)names.push('vrc6 pulse 1','vrc6 pulse 2','vrc6 saw');
    if(c&2)names.push(...Array(6).fill('vrc7 fm (gap)'));
    if(c&4)names.push('fds wave');
    if(c&8)names.push('mmc5 pulse 1','mmc5 pulse 2');
    if(c&16)for(let i=0;i<8;i++)names.push('n163 '+(i+1));
    if(c&32)names.push('5b square 1','5b square 2','5b square 3');
    return names.map((name,i)=>({name,level:this.voiceOut(i),
      muted:this.muted.has(i),solo:this.solo.has(i),
      history:this.history[i]}));
  }
  setVoiceMuted(v,gated){ if(gated)this.muted.add(v); else this.muted.delete(v); }
  voiceSnapshot(){ return this.snapshot(); }
  get voices(){ return this.snapshot().map(v=>({meter:v.level})); }
  // ---- 6502 cpu (official opcodes, no decimal arithmetic) ----
  push(v){this.write(0x100+this.sp,v);this.sp=(this.sp-1)&0xff;}
  pull(){this.sp=(this.sp+1)&0xff;return this.read(0x100+this.sp);}
  push16(v){this.push(v>>8);this.push(v&0xff);}
  pull16(){const lo=this.pull();return lo|(this.pull()<<8);}
  setZN(v){this.p=(this.p&~0x82)|(v===0?2:0)|(v&0x80);}
  runCpu(budget,stopAtSentinel=false){
    let used=0;
    while(used<budget){
      if(stopAtSentinel&&this.pc===0x5000)return used;
      used+=this.step();
    }
    throw Object.assign(new Error('nsf cpu budget exceeded (driver never returns)'),
      {code:'cpu-budget'});
  }
  step(){
    const op=this.read(this.pc);this.pc=(this.pc+1)&0xffff;
    const imm=()=>{const v=this.read(this.pc);this.pc=(this.pc+1)&0xffff;return v;};
    const addr={
      zp:()=>imm(),zpx:()=>(imm()+this.x)&0xff,zpy:()=>(imm()+this.y)&0xff,
      abs:()=>{const a=imm()|(imm()<<8);return a;},
      abx:()=>{const a=imm()|(imm()<<8);return (a+this.x)&0xffff;},
      aby:()=>{const a=imm()|(imm()<<8);return (a+this.y)&0xffff;},
      izx:()=>{const z=(imm()+this.x)&0xff;
        return this.read(z)|(this.read((z+1)&0xff)<<8);},
      izy:()=>{const z=imm();
        return ((this.read(z)|(this.read((z+1)&0xff)<<8))+this.y)&0xffff;},
    };
    const MODES={0:'izx',1:'zp',2:'imm',3:'abs',4:'izy',5:'zpx',6:'aby',7:'abx'};
    const load=(reg,v)=>{this[reg]=v;this.setZN(v);};
    const cmp=(reg,v)=>{const r=(this[reg]-v)&0xff;
      this.p=(this.p&~1)|(this[reg]>=v?1:0);this.setZN(r);};
    const adc=(v)=>{const c=this.p&1;const s=this.a+v+c;
      this.p=(this.p&~0x41)|(((this.a^s)&(v^s)&0x80)?0x40:0)|(s>255?1:0);
      this.a=s&0xff;this.setZN(this.a);};
    // group 1: cc=01 alu
    if((op&3)===1&&op!==0x89){
      const mode=MODES[(op>>2)&7];
      const a1=mode==='imm'?null:addr[mode]();
      const v=mode==='imm'?imm():this.read(a1);
      switch(op>>5){
        case 0:this.a|=v;this.setZN(this.a);break;
        case 1:this.a&=v;this.setZN(this.a);break;
        case 2:this.a^=v;this.setZN(this.a);break;
        case 3:adc(v);break;
        case 4:if(a1!==null)this.write(a1,this.a);break;
        case 5:load('a',v);break;
        case 6:cmp('a',v);break;
        case 7:adc(v^0xff);break;
      }
      return 4;
    }
    // group 2: cc=10 shifts/loads
    if((op&3)===2){
      const kind=op>>5,mode=(op>>2)&7;
      if(kind===4){ // stx
        const a=mode===1?addr.zp():mode===5?addr.zpy():addr.abs();
        this.write(a,this.x);return 4;}
      if(kind===5){ // ldx
        const v=mode===0?imm():this.read(
          mode===1?addr.zp():mode===5?addr.zpy():mode===3?addr.abs():addr.aby());
        load('x',v);return 4;}
      if(kind===6){ // dec
        const a=mode===1?addr.zp():mode===5?addr.zpx():mode===3?addr.abs():addr.abx();
        const v=(this.read(a)-1)&0xff;this.write(a,v);this.setZN(v);return 6;}
      if(kind===7){ // inc
        const a=mode===1?addr.zp():mode===5?addr.zpx():mode===3?addr.abs():addr.abx();
        const v=(this.read(a)+1)&0xff;this.write(a,v);this.setZN(v);return 6;}
      // asl/rol/lsr/ror
      let a=null,v;
      if(mode===2)v=this.a;
      else{a=mode===1?addr.zp():mode===5?addr.zpx():mode===3?addr.abs():addr.abx();
        v=this.read(a);}
      const c=this.p&1;let r;
      if(kind===0){this.p=(this.p&~1)|((v>>7)&1);r=(v<<1)&0xff;}
      else if(kind===1){const nc=(v>>7)&1;r=((v<<1)|c)&0xff;
        this.p=(this.p&~1)|nc;}
      else if(kind===2){this.p=(this.p&~1)|(v&1);r=v>>1;}
      else{const nc=v&1;r=(v>>1)|(c<<7);this.p=(this.p&~1)|nc;}
      this.setZN(r);
      if(a===null)this.a=r;else this.write(a,r);
      return 5;
    }
    // group 3: cc=00 (single-byte ops fall through below)
    if((op&3)===0&&![0x00,0x08,0x18,0x28,0x38,0x40,0x48,0x58,0x60,0x68,0x78,0x88,0x8a,0x98,0x9a,0xa8,0xaa,0xb8,0xba,0xc8,0xca,0xd8,0xe8,0xea,0xf8].includes(op)){
      const kind=op>>5,mode=(op>>2)&7;
      if(op===0x20){const a=addr.abs();this.push16((this.pc-1)&0xffff);
        this.pc=a;return 6;}
      if(op===0x4c){this.pc=addr.abs();return 3;}
      if(op===0x6c){const a=addr.abs();
        this.pc=this.read(a)|(this.read((a&0xff00)|((a+1)&0xff))<<8);
        return 5;}
      if(kind===1){ // bit
        const v=this.read(mode===1?addr.zp():addr.abs());
        this.p=(this.p&~0xc2)|((this.a&v)===0?2:0)|(v&0xc0);return 4;}
      if(kind===4){ // sty
        const a=mode===1?addr.zp():mode===5?addr.zpx():addr.abs();
        this.write(a,this.y);return 4;}
      if(kind===5){ // ldy
        const v=mode===0?imm():this.read(
          mode===1?addr.zp():mode===5?addr.zpx():mode===3?addr.abs():addr.abx());
        load('y',v);return 4;}
      if(kind===6)cmp('y',mode===0?imm():this.read(mode===1?addr.zp():addr.abs()));
      else if(kind===7)cmp('x',mode===0?imm():this.read(mode===1?addr.zp():addr.abs()));
      else if(kind===0&&mode===0){/* nop */}
      return 4;
    }
    // branches + single byte
    if((op&0x1f)===0x10){
      const off=imm();const cond=[0x80,0x40,1,2][op>>6];
      const want=(op>>5)&1;
      if(((this.p&cond)?1:0)===want)
        this.pc=(this.pc+(off<128?off:off-256))&0xffff;
      return 3;
    }
    switch(op){
      case 0x00:this.pc=0x5000;return 7; // brk: treat as return (nsf forbids)
      case 0x08:this.push(this.p|0x30);return 3;
      case 0x18:this.p&=~1;return 2;
      case 0x28:this.p=(this.pull()&~0x10)|0x20;return 4;
      case 0x38:this.p|=1;return 2;
      case 0x40:this.p=(this.pull()&~0x10)|0x20;this.pc=this.pull16();return 6;
      case 0x48:this.push(this.a);return 3;
      case 0x58:this.p&=~4;return 2;
      case 0x60:this.pc=(this.pull16()+1)&0xffff;return 6;
      case 0x68:this.a=this.pull();this.setZN(this.a);return 4;
      case 0x78:this.p|=4;return 2;
      case 0x88:this.y=(this.y-1)&0xff;this.setZN(this.y);return 2;
      case 0x8a:this.a=this.x;this.setZN(this.a);return 2;
      case 0x98:this.a=this.y;this.setZN(this.a);return 2;
      case 0x9a:this.sp=this.x;return 2;
      case 0xa8:this.y=this.a;this.setZN(this.y);return 2;
      case 0xaa:this.x=this.a;this.setZN(this.x);return 2;
      case 0xb8:this.p&=~0x40;return 2;
      case 0xba:this.x=this.sp;this.setZN(this.x);return 2;
      case 0xc8:this.y=(this.y+1)&0xff;this.setZN(this.y);return 2;
      case 0xca:this.x=(this.x-1)&0xff;this.setZN(this.x);return 2;
      case 0xd8:this.p&=~8;return 2;
      case 0xe8:this.x=(this.x+1)&0xff;this.setZN(this.x);return 2;
      case 0xea:return 2;
      case 0xf8:this.p|=8;return 2;
      default:return 2; // unofficial: nop-ish, named gap
    }
  }
}
