// gbs-fixture.js — synthetic .gbs builder for tests.
// no copyrighted music; tiny sm83 driver, 4 apu voices.

export function buildGbs({ songs = 2, first = 1, tac = 0, tma = 0,
  code, extraPages = 0 }) {
  const header = new Uint8Array(0x70);
  header.set([0x47, 0x42, 0x53, 1, songs, first]);
  const put16 = (o, v) => { header[o] = v & 0xff; header[o + 1] = v >> 8; };
  put16(6, 0x4000); // load
  put16(8, 0x4000); // init
  put16(10, 0x4000 + code.init.length); // play
  put16(12, 0xdfff); // stack
  header[14] = tma; header[15] = tac;
  const putStr = (o, s) => {
    for (let i = 0; i < Math.min(32, s.length); i++) {
      header[o + i] = s.charCodeAt(i);
    }
  };
  putStr(0x10, 'synthetic quest');
  putStr(0x30, 'tacitus');
  putStr(0x50, '2026 synthetic');
  const body = new Uint8Array(code.init.length + code.play.length +
    extraPages * 0x4000);
  body.set(code.init, 0);
  body.set(code.play, code.init.length);
  const out = new Uint8Array(0x70 + body.length);
  out.set(header); out.set(body, 0x70);
  return out;
}

// tiny assembler helpers
const ldA = (n) => [0x3e, n];
const ldhA = (n) => [0xe0, n];
const ret = [0xc9];

export function mainFixture() {
  const init = [];
  const emit = (...bs) => init.push(...bs.flat());
  emit([0xea, 0x00, 0xc0]); // ld (c000),a  ; song index
  emit(ldA(0x80), ldhA(0x26)); // apu on
  emit(ldA(0x77), ldhA(0x24)); // nr50
  emit(ldA(0xff), ldhA(0x25)); // nr51 all both
  // wave ram ramp
  for (let i = 0; i < 16; i++) {
    emit(ldA((i << 4) | (15 - i)), ldhA(0x30 + i));
  }
  // pulse1: duty 50%, vol 12 decay slow, period 0x700 (~440hz)
  emit(ldA(0x00), ldhA(0x10));
  emit(ldA(0x80), ldhA(0x11));
  emit(ldA(0xc3), ldhA(0x12));
  emit(ldA(0x00), ldhA(0x13));
  emit(ldA(0x87), ldhA(0x14));
  // pulse2 period depends on song: read c000, cp 0
  emit([0xfa, 0x00, 0xc0, 0xfe, 0x00]);
  const jrPos = init.length;
  emit([0x28, 0x00]); // jr z,+n patched below
  emit(ldA(0x00), ldhA(0x18)); // song>0 low byte 00
  emit([0x18, 0x04]); // jr +4
  const song0 = init.length;
  emit(ldA(0x83), ldhA(0x18)); // song0 low byte 83
  init[jrPos + 1] = song0 - (jrPos + 2);
  emit(ldA(0x40), ldhA(0x16));
  emit(ldA(0xa2), ldhA(0x17));
  emit(ldA(0x86), ldhA(0x19));
  // wave: on, level 100%, period 0x600
  emit(ldA(0x80), ldhA(0x1a));
  emit(ldA(0x20), ldhA(0x1c));
  emit(ldA(0x00), ldhA(0x1d));
  emit(ldA(0x86), ldhA(0x1e));
  // noise
  emit(ldA(0x84), ldhA(0x21));
  emit(ldA(0x33), ldhA(0x22));
  emit(ldA(0x80), ldhA(0x23));
  // bank switch routine must live in ram: switching bank 1
  // changes the code under pc if it runs from rom bank 1.
  const bankRoutine = [
    0x3e, 0x02, 0xea, 0x00, 0x20, // ld a,2; ld (2000),a
    0xfa, 0x00, 0x40, // ld a,(4000) marker
    0xea, 0x01, 0xc0, // ld (c001),a
    0x3e, 0x01, 0xea, 0x00, 0x20, // restore page 1
    0xc9,
  ];
  bankRoutine.forEach((byte, i) => {
    emit(ldA(byte), [0xea, 0x00 + i, 0xc1]);
  });
  emit([0xcd, 0x00, 0xc1]); // call c100
  emit(ret);
  const play = [
    0xfa, 0x02, 0xc0, // ld a,(c002)
    0x3c, // inc a
    0xea, 0x02, 0xc0, // ld (c002),a
    0xc9,
  ];
  const bytes = buildGbs({
    code: { init: new Uint8Array(init), play: new Uint8Array(play) },
    extraPages: 1,
  });
  // page 2 marker: virtual 0x8000 -> file offset 0x70+0x4000
  bytes[0x70 + 0x4000] = 0x5a;
  return bytes;
}

