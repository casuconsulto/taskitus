// Unified Tracker Effect Matrix & Translation Architecture
// Centralizes effect representations across Renoise (XRNS), FastTracker II (XM),
// ProTracker (MOD), Scream Tracker 3 (S3M), and Impulse Tracker (IT).

import { SUBTRACTIVE_SCHEMA } from '../synth.js';
import { flattenChannels, hasExtraColumns, hasGroups }
  from '../tracks.js';

export const FORMAT_LIMITS = {
  xrns: { maxChannels: 512, maxInstruments: 256, maxPatterns: 1000 },
  xm:   { maxChannels: 32,  maxInstruments: 128, maxPatterns: 256 },
  mod:  { maxChannels: 4,   maxInstruments: 31,  maxPatterns: 64, allowedChannelCounts: [4, 6, 8] },
  s3m:  { maxChannels: 32,  maxInstruments: 99,  maxPatterns: 100 },
  it:   { maxChannels: 64,  maxInstruments: 99,  maxPatterns: 200 }
};

// Canonical internal representations:
// Standard 2-character strings (0-9, A-Z)
export const EFFECT_DEFINITIONS = {
  // --- Pitch & Frequency Effects ---
  '00': {
    name: 'Arpeggio',
    category: 'pitch',
    aliases: ['0J', '0'],
    mod: { supported: true, cmd: 0x00 },
    xm:  { supported: true, cmd: 0x00 },
    s3m: { supported: true, cmd: 10, char: 'J' }, // S3M command J = 10
    it:  { supported: true, cmd: 10, char: 'J' },
    xrns: { supported: true, code: '0J' }
  },
  '0J': {
    name: 'Arpeggio',
    category: 'pitch',
    aliases: ['00', '0'],
    mod: { supported: true, cmd: 0x00 },
    xm:  { supported: true, cmd: 0x00 },
    s3m: { supported: true, cmd: 10, char: 'J' },
    it:  { supported: true, cmd: 10, char: 'J' },
    xrns: { supported: true, code: '0J' }
  },
  '01': {
    name: 'Portamento Up',
    category: 'pitch',
    aliases: ['0U', '1'],
    mod: { supported: true, cmd: 0x01 },
    xm:  { supported: true, cmd: 0x01 },
    s3m: { supported: true, cmd: 6, char: 'F' }, // S3M command F = 6
    it:  { supported: true, cmd: 6, char: 'F' },
    xrns: { supported: true, code: '0U' }
  },
  '0U': {
    name: 'Portamento Up',
    category: 'pitch',
    aliases: ['01'],
    mod: { supported: true, cmd: 0x01 },
    xm:  { supported: true, cmd: 0x01 },
    s3m: { supported: true, cmd: 6, char: 'F' },
    it:  { supported: true, cmd: 6, char: 'F' },
    xrns: { supported: true, code: '0U' }
  },
  '02': {
    name: 'Portamento Down',
    category: 'pitch',
    aliases: ['0D', '2'],
    mod: { supported: true, cmd: 0x02 },
    xm:  { supported: true, cmd: 0x02 },
    s3m: { supported: true, cmd: 5, char: 'E' }, // S3M command E = 5
    it:  { supported: true, cmd: 5, char: 'E' },
    xrns: { supported: true, code: '0D' }
  },
  '03': {
    name: 'Tone Portamento',
    category: 'pitch',
    aliases: ['0G', '3'],
    mod: { supported: true, cmd: 0x03 },
    xm:  { supported: true, cmd: 0x03 },
    s3m: { supported: true, cmd: 7, char: 'G' }, // S3M command G = 7
    it:  { supported: true, cmd: 7, char: 'G' },
    xrns: { supported: true, code: '0G' }
  },
  '0G': {
    name: 'Tone Portamento',
    category: 'pitch',
    aliases: ['03'],
    mod: { supported: true, cmd: 0x03 },
    xm:  { supported: true, cmd: 0x03 },
    s3m: { supported: true, cmd: 7, char: 'G' },
    it:  { supported: true, cmd: 7, char: 'G' },
    xrns: { supported: true, code: '0G' }
  },
  '04': {
    name: 'Vibrato',
    category: 'pitch',
    aliases: ['0V', '4'],
    mod: { supported: true, cmd: 0x04 },
    xm:  { supported: true, cmd: 0x04 },
    s3m: { supported: true, cmd: 8, char: 'H' }, // S3M command H = 8
    it:  { supported: true, cmd: 8, char: 'H' },
    xrns: { supported: true, code: '0V' }
  },
  '0V': {
    name: 'Vibrato',
    category: 'pitch',
    aliases: ['04'],
    mod: { supported: true, cmd: 0x04 },
    xm:  { supported: true, cmd: 0x04 },
    s3m: { supported: true, cmd: 8, char: 'H' },
    it:  { supported: true, cmd: 8, char: 'H' },
    xrns: { supported: true, code: '0V' }
  },
  '05': {
    name: 'Tone Porta + Volume Slide',
    category: 'pitch',
    aliases: ['0L', '5'],
    mod: { supported: true, cmd: 0x05 },
    xm:  { supported: true, cmd: 0x05 },
    s3m: { supported: true, cmd: 12, char: 'L' },
    it:  { supported: true, cmd: 12, char: 'L' },
    xrns: { supported: true, code: '0L' }
  },
  '06': {
    name: 'Vibrato + Volume Slide',
    category: 'pitch',
    aliases: ['0K', '6'],
    mod: { supported: true, cmd: 0x06 },
    xm:  { supported: true, cmd: 0x06 },
    s3m: { supported: true, cmd: 11, char: 'K' },
    it:  { supported: true, cmd: 11, char: 'K' },
    xrns: { supported: true, code: '0K' }
  },
  '07': {
    name: 'Tremolo',
    category: 'volume',
    aliases: ['0T', '7'],
    mod: { supported: true, cmd: 0x07 },
    xm:  { supported: true, cmd: 0x07 },
    s3m: { supported: true, cmd: 18, char: 'R' },
    it:  { supported: true, cmd: 18, char: 'R' },
    xrns: { supported: true, code: '0T' }
  },
  '08': {
    name: 'Set Panning',
    category: 'panning',
    aliases: ['0P', '8'],
    mod: { supported: true, cmd: 0x08 },
    xm:  { supported: true, cmd: 0x08 },
    s3m: { supported: true, cmd: 24, char: 'X' },
    it:  { supported: true, cmd: 24, char: 'X' },
    xrns: { supported: true, code: '0P' }
  },
  '0P': {
    name: 'Set Panning',
    category: 'panning',
    aliases: ['08'],
    mod: { supported: true, cmd: 0x08 },
    xm:  { supported: true, cmd: 0x08 },
    s3m: { supported: true, cmd: 24, char: 'X' },
    it:  { supported: true, cmd: 24, char: 'X' },
    xrns: { supported: true, code: '0P' }
  },
  '09': {
    name: 'Sample Offset',
    category: 'sample',
    aliases: ['0S', '9'],
    mod: { supported: true, cmd: 0x09 },
    xm:  { supported: true, cmd: 0x09 },
    s3m: { supported: true, cmd: 15, char: 'O' },
    it:  { supported: true, cmd: 15, char: 'O' },
    xrns: { supported: true, code: '0S' }
  },
  '0S': {
    name: 'Sample Offset',
    category: 'sample',
    aliases: ['09'],
    mod: { supported: true, cmd: 0x09 },
    xm:  { supported: true, cmd: 0x09 },
    s3m: { supported: true, cmd: 15, char: 'O' },
    it:  { supported: true, cmd: 15, char: 'O' },
    xrns: { supported: true, code: '0S' }
  },
  '0A': {
    name: 'Volume Slide',
    category: 'volume',
    aliases: ['A'],
    mod: { supported: true, cmd: 0x0A },
    xm:  { supported: true, cmd: 0x0A },
    s3m: { supported: true, cmd: 4, char: 'D' },
    it:  { supported: true, cmd: 4, char: 'D' },
    xrns: { supported: true, code: '0A' }
  },
  '0B': {
    name: 'Position Jump',
    category: 'sequencing',
    aliases: ['ZB', 'B'],
    mod: { supported: true, cmd: 0x0B },
    xm:  { supported: true, cmd: 0x0B },
    s3m: { supported: true, cmd: 2, char: 'B' },
    it:  { supported: true, cmd: 2, char: 'B' },
    xrns: { supported: true, code: 'ZB' }
  },
  'ZB': {
    name: 'Position Jump',
    category: 'sequencing',
    aliases: ['0B', 'B'],
    mod: { supported: true, cmd: 0x0B },
    xm:  { supported: true, cmd: 0x0B },
    s3m: { supported: true, cmd: 2, char: 'B' },
    it:  { supported: true, cmd: 2, char: 'B' },
    xrns: { supported: true, code: 'ZB' }
  },
  '0C': {
    name: 'Set Channel Volume',
    category: 'volume',
    aliases: ['C'],
    mod: { supported: true, cmd: 0x0C },
    xm:  { supported: true, cmd: 0x0C },
    s3m: { supported: false, reason: 'S3M does not have dedicated channel volume FX column command (uses volume column)' },
    it:  { supported: true, cmd: 13, char: 'M' },
    xrns: { supported: true, code: '0C' }
  },
  '0D': {
    name: 'Pattern Break',
    category: 'sequencing',
    aliases: ['ZD', 'D'],
    mod: { supported: true, cmd: 0x0D },
    xm:  { supported: true, cmd: 0x0D },
    s3m: { supported: true, cmd: 3, char: 'C' },
    it:  { supported: true, cmd: 3, char: 'C' },
    xrns: { supported: true, code: 'ZD' }
  },
  'ZD': {
    name: 'Pattern Break',
    category: 'sequencing',
    aliases: ['0D', 'D'],
    mod: { supported: true, cmd: 0x0D },
    xm:  { supported: true, cmd: 0x0D },
    s3m: { supported: true, cmd: 3, char: 'C' },
    it:  { supported: true, cmd: 3, char: 'C' },
    xrns: { supported: true, code: 'ZD' }
  },
  '0E': {
    name: 'Extended Command',
    category: 'extended',
    aliases: ['E'],
    mod: { supported: true, cmd: 0x0E },
    xm:  { supported: true, cmd: 0x0E },
    s3m: { supported: true, cmd: 19, char: 'S' },
    it:  { supported: true, cmd: 19, char: 'S' },
    xrns: { supported: true, code: '0E' }
  },
  '0F': {
    name: 'Set Speed / BPM',
    category: 'timing',
    aliases: ['F'],
    mod: { supported: true, cmd: 0x0F },
    xm:  { supported: true, cmd: 0x0F },
    s3m: { supported: true, cmd: 1, char: 'A' }, // A for speed, T for tempo
    it:  { supported: true, cmd: 1, char: 'A' },
    xrns: { supported: true, code: '0F' }
  },

  // --- Extended Sub-commands (0Exx in MOD/XM, Sxx in S3M/IT) ---
  'E1': {
    name: 'Fine Portamento Up',
    category: 'pitch',
    aliases: ['0E1'],
    mod: { supported: true, cmd: 0x0E, sub: 0x1 },
    xm:  { supported: true, cmd: 0x0E, sub: 0x1 },
    s3m: { supported: true, cmd: 6, sub: 0xF }, // F Fx
    it:  { supported: true, cmd: 6, sub: 0xF },
    xrns: { supported: true, code: 'E1' }
  },
  'E2': {
    name: 'Fine Portamento Down',
    category: 'pitch',
    aliases: ['0E2'],
    mod: { supported: true, cmd: 0x0E, sub: 0x2 },
    xm:  { supported: true, cmd: 0x0E, sub: 0x2 },
    s3m: { supported: true, cmd: 5, sub: 0xF }, // E Ex
    it:  { supported: true, cmd: 5, sub: 0xF },
    xrns: { supported: true, code: 'E2' }
  },
  'E3': {
    name: 'Glissando Control',
    category: 'pitch',
    aliases: ['0E3'],
    mod: { supported: true, cmd: 0x0E, sub: 0x3 },
    xm:  { supported: true, cmd: 0x0E, sub: 0x3 },
    s3m: { supported: true, cmd: 19, sub: 0x1 },
    it:  { supported: true, cmd: 19, sub: 0x1 },
    xrns: { supported: true, code: 'E3' }
  },
  'E4': {
    name: 'Vibrato Waveform',
    category: 'pitch',
    aliases: ['0E4'],
    mod: { supported: true, cmd: 0x0E, sub: 0x4 },
    xm:  { supported: true, cmd: 0x0E, sub: 0x4 },
    s3m: { supported: true, cmd: 19, sub: 0x3 },
    it:  { supported: true, cmd: 19, sub: 0x3 },
    xrns: { supported: true, code: 'E4' }
  },
  'E5': {
    name: 'Set Finetune',
    category: 'pitch',
    aliases: ['0E5'],
    mod: { supported: true, cmd: 0x0E, sub: 0x5 },
    xm:  { supported: true, cmd: 0x0E, sub: 0x5 },
    s3m: { supported: true, cmd: 19, sub: 0x2 },
    it:  { supported: true, cmd: 19, sub: 0x2 },
    xrns: { supported: true, code: 'E5' }
  },
  'E6': {
    name: 'Pattern Loop',
    category: 'sequencing',
    aliases: ['0E6', 'ZL', 'SB'],
    mod: { supported: true, cmd: 0x0E, sub: 0x6 },
    xm:  { supported: true, cmd: 0x0E, sub: 0x6 },
    s3m: { supported: true, cmd: 19, sub: 0xB, char: 'S' }, // SBx
    it:  { supported: true, cmd: 19, sub: 0xB, char: 'S' },
    xrns: { supported: true, code: 'ZL' }
  },
  'ZL': {
    name: 'Pattern Loop',
    category: 'sequencing',
    aliases: ['E6', '0E6', 'SB'],
    mod: { supported: true, cmd: 0x0E, sub: 0x6 },
    xm:  { supported: true, cmd: 0x0E, sub: 0x6 },
    s3m: { supported: true, cmd: 19, sub: 0xB, char: 'S' },
    it:  { supported: true, cmd: 19, sub: 0xB, char: 'S' },
    xrns: { supported: true, code: 'ZL' }
  },
  'E7': {
    name: 'Tremolo Waveform',
    category: 'volume',
    aliases: ['0E7'],
    mod: { supported: true, cmd: 0x0E, sub: 0x7 },
    xm:  { supported: true, cmd: 0x0E, sub: 0x7 },
    s3m: { supported: true, cmd: 19, sub: 0x4 },
    it:  { supported: true, cmd: 19, sub: 0x4 },
    xrns: { supported: true, code: 'E7' }
  },
  'E8': {
    name: 'Extended Panning',
    category: 'panning',
    aliases: ['0E8'],
    mod: { supported: true, cmd: 0x0E, sub: 0x8 },
    xm:  { supported: true, cmd: 0x0E, sub: 0x8 },
    s3m: { supported: true, cmd: 19, sub: 0x8 },
    it:  { supported: true, cmd: 19, sub: 0x8 },
    xrns: { supported: true, code: 'E8' }
  },
  'E9': {
    name: 'Retrigger Note',
    category: 'sample',
    aliases: ['0E9', '0R'],
    mod: { supported: true, cmd: 0x0E, sub: 0x9 },
    xm:  { supported: true, cmd: 0x0E, sub: 0x9 },
    s3m: { supported: true, cmd: 17, char: 'Q' },
    it:  { supported: true, cmd: 17, char: 'Q' },
    xrns: { supported: true, code: '0R' }
  },
  '0R': {
    name: 'Retrigger Note',
    category: 'sample',
    aliases: ['E9', '0E9'],
    mod: { supported: true, cmd: 0x0E, sub: 0x9 },
    xm:  { supported: true, cmd: 0x0E, sub: 0x9 },
    s3m: { supported: true, cmd: 17, char: 'Q' },
    it:  { supported: true, cmd: 17, char: 'Q' },
    xrns: { supported: true, code: '0R' }
  },
  'EA': {
    name: 'Fine Volume Slide Up',
    category: 'volume',
    aliases: ['0EA'],
    mod: { supported: true, cmd: 0x0E, sub: 0xA },
    xm:  { supported: true, cmd: 0x0E, sub: 0xA },
    s3m: { supported: true, cmd: 4, sub: 0xF }, // D Fx
    it:  { supported: true, cmd: 4, sub: 0xF },
    xrns: { supported: true, code: 'EA' }
  },
  'EB': {
    name: 'Fine Volume Slide Down',
    category: 'volume',
    aliases: ['0EB'],
    mod: { supported: true, cmd: 0x0E, sub: 0xB },
    xm:  { supported: true, cmd: 0x0E, sub: 0xB },
    s3m: { supported: true, cmd: 4, sub: 0xF }, // D xF
    it:  { supported: true, cmd: 4, sub: 0xF },
    xrns: { supported: true, code: 'EB' }
  },
  'EC': {
    name: 'Note Cut',
    category: 'volume',
    aliases: ['0EC', '14', 'SC'],
    mod: { supported: true, cmd: 0x0E, sub: 0xC },
    xm:  { supported: true, cmd: 0x0E, sub: 0xC },
    s3m: { supported: true, cmd: 19, sub: 0xC, char: 'S' },
    it:  { supported: true, cmd: 19, sub: 0xC, char: 'S' },
    xrns: { supported: true, code: '14' }
  },
  '14': {
    name: 'Note Cut',
    category: 'volume',
    aliases: ['EC', '0EC', 'SC'],
    mod: { supported: true, cmd: 0x0E, sub: 0xC },
    xm:  { supported: true, cmd: 0x0E, sub: 0xC },
    s3m: { supported: true, cmd: 19, sub: 0xC, char: 'S' },
    it:  { supported: true, cmd: 19, sub: 0xC, char: 'S' },
    xrns: { supported: true, code: '14' }
  },
  'ED': {
    name: 'Note Delay',
    category: 'timing',
    aliases: ['0ED', 'SD'],
    mod: { supported: true, cmd: 0x0E, sub: 0xD },
    xm:  { supported: true, cmd: 0x0E, sub: 0xD },
    s3m: { supported: true, cmd: 19, sub: 0xD, char: 'S' },
    it:  { supported: true, cmd: 19, sub: 0xD, char: 'S' },
    xrns: { supported: true, code: 'ED' }
  },
  'EE': {
    name: 'Pattern Delay',
    category: 'timing',
    aliases: ['0EE', 'ZE', 'SE'],
    mod: { supported: true, cmd: 0x0E, sub: 0xE },
    xm:  { supported: true, cmd: 0x0E, sub: 0xE },
    s3m: { supported: true, cmd: 19, sub: 0xE, char: 'S' },
    it:  { supported: true, cmd: 19, sub: 0xE, char: 'S' },
    xrns: { supported: true, code: 'ZE' }
  },
  'ZE': {
    name: 'Pattern Delay',
    category: 'timing',
    aliases: ['EE', '0EE', 'SE'],
    mod: { supported: true, cmd: 0x0E, sub: 0xE },
    xm:  { supported: true, cmd: 0x0E, sub: 0xE },
    s3m: { supported: true, cmd: 19, sub: 0xE, char: 'S' },
    it:  { supported: true, cmd: 19, sub: 0xE, char: 'S' },
    xrns: { supported: true, code: 'ZE' }
  },

  // --- FastTracker II (XM) Extended Effects ---
  '10': {
    name: 'Global Volume',
    category: 'volume',
    aliases: ['0G', 'G'],
    mod: { supported: false, reason: 'MOD format does not support Global Volume' },
    xm:  { supported: true, cmd: 0x10 },
    s3m: { supported: true, cmd: 22, char: 'V' },
    it:  { supported: true, cmd: 22, char: 'V' },
    xrns: { supported: true, code: '0G' }
  },
  '11': {
    name: 'Global Volume Slide',
    category: 'volume',
    aliases: ['0H', 'H'],
    mod: { supported: false, reason: 'MOD format does not support Global Volume Slide' },
    xm:  { supported: true, cmd: 0x11 },
    s3m: { supported: true, cmd: 23, char: 'W' },
    it:  { supported: true, cmd: 23, char: 'W' },
    xrns: { supported: true, code: '0H' }
  },
  '14_XM': {
    name: 'Key Off',
    category: 'timing',
    aliases: ['0K', 'K'],
    mod: { supported: false, reason: 'MOD format does not support Key Off effect' },
    xm:  { supported: true, cmd: 0x14 },
    s3m: { supported: false, reason: 'S3M does not support Key Off effect' },
    it:  { supported: true, cmd: 19, sub: 0x0 },
    xrns: { supported: true, code: '0K' }
  },
  '15': {
    name: 'Set Envelope Position',
    category: 'extended',
    aliases: ['L'],
    mod: { supported: false, reason: 'MOD format does not support envelopes' },
    xm:  { supported: true, cmd: 0x15 },
    s3m: { supported: false, reason: 'S3M does not support envelopes' },
    it:  { supported: false, reason: 'IT does not support XM envelope position effect' },
    xrns: { supported: true, code: '15' }
  },
  '19': {
    name: 'Panning Slide',
    category: 'panning',
    aliases: ['P'],
    mod: { supported: false, reason: 'MOD format does not support Panning Slide' },
    xm:  { supported: true, cmd: 0x19 },
    s3m: { supported: false, reason: 'S3M does not support Panning Slide' },
    it:  { supported: true, cmd: 24, char: 'P' },
    xrns: { supported: true, code: '19' }
  },
  '1B': {
    name: 'Multi Retrigger',
    category: 'sample',
    aliases: ['R'],
    mod: { supported: false, reason: 'MOD format does not support XM Multi-Retrigger (use E9)' },
    xm:  { supported: true, cmd: 0x1B },
    s3m: { supported: true, cmd: 17, char: 'Q' },
    it:  { supported: true, cmd: 17, char: 'Q' },
    xrns: { supported: true, code: '1B' }
  },
  '1D': {
    name: 'Tremor',
    category: 'volume',
    aliases: ['T'],
    mod: { supported: false, reason: 'MOD format does not support Tremor' },
    xm:  { supported: true, cmd: 0x1D },
    s3m: { supported: true, cmd: 9, char: 'I' },
    it:  { supported: true, cmd: 9, char: 'I' },
    xrns: { supported: true, code: '1D' }
  },
  '21': {
    name: 'Extra Fine Portamento',
    category: 'pitch',
    aliases: ['X', '0X'],
    mod: { supported: false, reason: 'MOD format does not support Extra Fine Portamento' },
    xm:  { supported: true, cmd: 0x21 },
    s3m: { supported: false, reason: 'S3M does not support Extra Fine Portamento' },
    it:  { supported: false, reason: 'IT does not support Extra Fine Portamento' },
    xrns: { supported: true, code: '21' }
  }
};

// --- Trackist parameter commands (live synth instruments) ---
// P<hex index> set / Q<hex index> slide, value 00-FF normalized
// through the parameter curve. index resolves through the
// instrument's stored paramOrder (stable ids), so names here
// are the default subtractive order. xrns-only: unknown to
// renoise and classic formats (fallback sample plays there).
SUBTRACTIVE_SCHEMA.forEach((def, i) => {
  const idx = i.toString(16).toUpperCase();
  for (const [head, verb] of [['P', 'set'], ['Q', 'slide']]) {
    EFFECT_DEFINITIONS[head + idx] = {
      name: `${def.label} ${verb}`,
      category: 'parameter',
      paramId: def.id,
      slide: head === 'Q',
      aliases: [],
      mod: { supported: false, reason: 'Trackist parameter command, no MOD equivalent' },
      xm:  { supported: false, reason: 'Trackist parameter command, no XM equivalent' },
      s3m: { supported: false, reason: 'Trackist parameter command, no S3M equivalent' },
      it:  { supported: false, reason: 'Trackist parameter command, no IT equivalent' },
      xrns: { supported: true, code: head + idx }
    };
  }
});

// Quick lookup by canonical code or aliases
const EFFECT_MAP = new Map();
for (const [key, def] of Object.entries(EFFECT_DEFINITIONS)) {
  const upper = key.toUpperCase();
  EFFECT_MAP.set(upper, { canonical: upper, ...def });
  if (def.aliases) {
    for (const a of def.aliases) {
      const aUpper = a.toUpperCase();
      if (!EFFECT_MAP.has(aUpper)) {
        EFFECT_MAP.set(aUpper, { canonical: upper, ...def });
      }
    }
  }
}

/**
 * Resolves any effect number string to its canonical effect definition.
 */
export function resolveEffect(effectNumber) {
  if (!effectNumber || effectNumber === '..') return null;
  const upper = effectNumber.trim().toUpperCase();
  return EFFECT_MAP.get(upper) || null;
}

/**
 * Checks if a specific effect is supported by target export format.
 */
export function isEffectSupportedByFormat(format, effectNumber) {
  const fmt = format.toLowerCase();
  if (fmt === 'xrns') return { supported: true };
  if (!effectNumber || effectNumber === '..') return { supported: true };

  const def = resolveEffect(effectNumber);
  if (!def) {
    // Unknown effect code: check if it's within pure hex range for MOD/XM
    if (fmt === 'mod') {
      const isSimpleHex = /^[0-9A-Fa-f]$/.test(effectNumber) || /^[0-9A-Fa-f]{2}$/.test(effectNumber);
      const val = parseInt(effectNumber, 16);
      if (isSimpleHex && !isNaN(val) && val <= 0x0F) {
        return { supported: true };
      }
      return { supported: false, reason: `Effect '${effectNumber}' is not a recognized ProTracker (MOD) command` };
    }
    if (fmt === 'xm') {
      const val = parseInt(effectNumber, 16);
      if (!isNaN(val) && val <= 0x21) {
        return { supported: true };
      }
      return { supported: false, reason: `Effect '${effectNumber}' is not supported in FastTracker II (XM)` };
    }
    return { supported: false, reason: `Effect '${effectNumber}' is not supported in ${fmt.toUpperCase()}` };
  }

  const fmtDef = def[fmt];
  if (!fmtDef || !fmtDef.supported) {
    return {
      supported: false,
      reason: fmtDef?.reason || `Effect ${def.name} (${def.canonical}) is not supported in ${fmt.toUpperCase()} format`
    };
  }

  return { supported: true };
}

/**
 * Translates an imported effect from a raw tracker format into canonical internal representation.
 */
export function translateImportEffect(format, cmd, param) {
  const fmt = format.toLowerCase();
  const valHex = typeof param === 'number' ? param.toString(16).toUpperCase().padStart(2, '0') : (param || '00');

  if (fmt === 'mod' || fmt === 'xm') {
    const cmdNum = typeof cmd === 'number' ? cmd : parseInt(cmd, 16);
    if (isNaN(cmdNum)) return { number: '00', value: '00' };

    // Sub-commands under 0xE
    if (cmdNum === 0x0E) {
      const sub = (typeof param === 'number' ? (param >> 4) : parseInt(valHex[0], 16)) & 0x0F;
      const subKey = `E${sub.toString(16).toUpperCase()}`;
      if (EFFECT_MAP.has(subKey)) {
        return { number: subKey, value: valHex };
      }
      return { number: '0E', value: valHex };
    }

    const fxHex = cmdNum.toString(16).toUpperCase().padStart(2, '0');
    return { number: fxHex, value: valHex };
  }

  if (fmt === 's3m') {
    const cmdNum = typeof cmd === 'number' ? cmd : parseInt(cmd, 10);
    // S3M 1=A, 2=B, 3=C, 4=D, 5=E, 6=F, 7=G, 8=H, 9=I, 10=J, 11=K, 12=L, 15=O, 17=Q, 18=R, 19=S, 20=T, 22=V, 24=X
    if (cmdNum === 10) return { number: '0J', value: valHex }; // Arpeggio
    if (cmdNum === 6)  return { number: '01', value: valHex }; // Porta Up
    if (cmdNum === 5)  return { number: '02', value: valHex }; // Porta Down
    if (cmdNum === 7)  return { number: '03', value: valHex }; // Tone Porta
    if (cmdNum === 8)  return { number: '04', value: valHex }; // Vibrato
    if (cmdNum === 12) return { number: '05', value: valHex }; // Tone Porta + Vol Slide
    if (cmdNum === 11) return { number: '06', value: valHex }; // Vibrato + Vol Slide
    if (cmdNum === 18) return { number: '07', value: valHex }; // Tremolo
    if (cmdNum === 24) return { number: '08', value: valHex }; // Panning
    if (cmdNum === 15) return { number: '09', value: valHex }; // Sample Offset
    if (cmdNum === 4)  return { number: '0A', value: valHex }; // Vol Slide
    if (cmdNum === 2)  return { number: '0B', value: valHex }; // Order Jump
    if (cmdNum === 3)  return { number: '0D', value: valHex }; // Pattern Break
    if (cmdNum === 17) return { number: '0R', value: valHex }; // Retrigger
    if (cmdNum === 1 || cmdNum === 20) return { number: '0F', value: valHex }; // Speed / Tempo
    if (cmdNum === 19) {
      // Sxx commands
      const sub = (typeof param === 'number' ? (param >> 4) : parseInt(valHex[0], 16)) & 0x0F;
      if (sub === 0xB) return { number: 'ZL', value: valHex }; // Pattern loop
      if (sub === 0xE) return { number: 'ZE', value: valHex }; // Pattern delay
      if (sub === 0xC) return { number: '14', value: valHex }; // Note cut
      if (sub === 0xD) return { number: 'ED', value: valHex }; // Note delay
      return { number: '0E', value: valHex };
    }

    const charCode = (cmdNum >= 1 && cmdNum <= 26) ? String.fromCharCode(64 + cmdNum) : cmdNum.toString(16).toUpperCase();
    return { number: charCode.padStart(2, '0'), value: valHex };
  }

  if (fmt === 'it') {
    // IT cmd byte 1=A .. 26=Z, parameter byte is hex as written.
    // returns null for commands with no engine equivalent: the
    // caller drops them. never invent 00 (arpeggio) for an
    // unknown letter — that turned K/M rows into pitch garbage.
    const cmdNum = typeof cmd === 'number' ? cmd : parseInt(cmd, 10);
    const val = typeof param === 'number' ? param : parseInt(valHex, 16);
    const hex = (n) => n.toString(16).toUpperCase().padStart(2, '0');
    switch (cmdNum) {
      case 1:  return { number: '0F', value: valHex }; // A set speed (<32)
      case 2:  return { number: '0B', value: valHex }; // B jump to order
      case 3: { // C pattern break: IT row is hex, engine 0D is BCD
        if (val > 99) return null; // engine BCD row caps at 99
        return { number: '0D', value: String(val).padStart(2, '0') };
      }
      case 4:  return { number: '0A', value: valHex }; // D volume slide
      case 5:  return { number: '02', value: valHex }; // E porta down
      case 6:  return { number: '01', value: valHex }; // F porta up
      case 7:  return { number: '03', value: valHex }; // G tone porta
      case 8:  return { number: '04', value: valHex }; // H vibrato
      case 9:  return { number: '1D', value: valHex }; // I tremor (preserved, engine ignores)
      case 10: return { number: '00', value: valHex }; // J arpeggio (the only 00)
      case 11: return { number: '06', value: valHex }; // K vibrato + vol slide
      case 12: return { number: '05', value: valHex }; // L tone porta + vol slide
      case 13: return { number: '0C', value: valHex }; // M channel volume 00-40
      case 14: return { number: '0A', value: valHex }; // N channel vol slide ~ vol slide
      case 15: return { number: '09', value: valHex }; // O sample offset
      case 16: return { number: '19', value: valHex }; // P panning slide (preserved)
      case 17: return { number: '0R', value: valHex }; // Q retrigger (x vol mod, y interval)
      case 18: return { number: '07', value: valHex }; // R tremolo
      case 19: { // S special
        const sub = (val >> 4) & 0x0F, x = val & 0x0F;
        if (sub === 0x8) return { number: '08', value: hex(x * 17) }; // S8x coarse pan
        if (sub === 0xB) return { number: 'ZL', value: hex(x) }; // SBx pattern loop
        if (sub === 0xC) return { number: '0E', value: valHex }; // SCx note cut
        if (sub === 0xD) return { number: '0E', value: valHex }; // SDx note delay
        if (sub === 0xE) return { number: 'ZE', value: hex(x) }; // SEx pattern delay
        return null; // glissando/finetune/waveform/envelope/midi etc
      }
      case 20: // T tempo: Txx>=20 sets bpm, T0x/T1x are tempo slides
        return val >= 0x20 ? { number: '0F', value: valHex } : null;
      case 21: return { number: '04', value: valHex }; // U fine vibrato ~ vibrato
      case 22: return { number: '10', value: valHex }; // V global volume (preserved)
      case 24: return { number: '08', value: valHex }; // X set panning 00-FF
      default: return null; // W global vol slide (11 collides in engine),
                            // Y panbrello, Z midi macro, cmd > 26
    }
  }

  return {
    number: (typeof cmd === 'string' ? cmd : String(cmd)).toUpperCase().padStart(2, '0'),
    value: valHex
  };
}

/**
 * Translates one IT volume-column byte. 0-64 is volume (scaled
 * to the model hex/128 column), 128-192 is panning, the rest
 * are effect ranges with a 0-9 digit. returns
 * { volume?, panning?, effect? } with hex strings / an effect
 * {number, value}; {} for unused ranges (125-127, 213+).
 * lastVibSpeed is the channel's remembered H/U speed nibble,
 * used by h (vibrato depth) which carries no speed of its own.
 */
export function translateItVolumeColumn(vol, lastVibSpeed = 0) {
  const hex = (n) => n.toString(16).toUpperCase().padStart(2, '0');
  if (vol <= 64) {
    return { volume: hex(Math.round((vol / 64) * 128)) };
  }
  if (vol >= 128 && vol <= 192) {
    return { panning: hex(Math.round(((vol - 128) / 64) * 127)) };
  }
  const ranges = [
    // [lo, hi, make(digit)] — digit 0 recalls memory in IT;
    // engine memory for 0A/03 covers the slide/porta cases.
    [65, 74, (d) => ({ number: 'EA', value: hex(d) })],        // a fine vol up
    [75, 84, (d) => ({ number: 'EB', value: hex(d) })],        // b fine vol down
    [85, 94, (d) => ({ number: '0A', value: hex(d << 4) })],   // c vol slide up
    [95, 104, (d) => ({ number: '0A', value: hex(d) })],       // d vol slide down
    [105, 114, (d) => ({ number: '02', value: hex(d * 4) })],  // e pitch down
    [115, 124, (d) => ({ number: '01', value: hex(d * 4) })],  // f pitch up
    [193, 202, (d) => ({ number: '03',              // g tone porta table
      value: hex([0, 1, 4, 8, 16, 32, 64, 96, 128, 255][d]) })],
    [203, 212, (d) => ({ number: '04',              // h vibrato depth
      value: hex(((lastVibSpeed & 0x0F) << 4) | d) })],
  ];
  for (const [lo, hi, make] of ranges) {
    if (vol >= lo && vol <= hi) return { effect: make(vol - lo) };
  }
  return {};
}

/**
 * Validates a Song against a target export format.
 * Returns: { valid: boolean, reasons: string[], unsupportedEffects: string[] }
 */
export function validateSongForExport(song, format) {
  const fmt = format.toLowerCase();
  const limits = FORMAT_LIMITS[fmt];
  const reasons = [];
  const unsupportedEffects = new Set();

  if (!song) {
    return { valid: false, reasons: ['No song loaded'], unsupportedEffects: [] };
  }

  // 1. Channel count validation. mod/xm/s3m count flattened
  // channels (one per note column, groups dissolved); xrns
  // keeps the native structure.
  const seqTracks = song.sequencerTracks || song.tracks.filter(t => t.type !== 'SequencerMasterTrack' && t.type !== 'Master');
  const numChannels = fmt === 'xrns'
    ? seqTracks.length : flattenChannels(song).length;

  if (limits) {
    if (fmt === 'mod') {
      if (numChannels > 8) {
        reasons.push(`Song flattens to ${numChannels} channels (note columns/groups become channels); ProTracker (MOD) supports a maximum of 8 channels (typically 4).`);
      } else if (limits.allowedChannelCounts && !limits.allowedChannelCounts.includes(numChannels)) {
        // Channels will be padded or clamped, but note it
        if (numChannels > 4 && numChannels < 6) {
          reasons.push(`Song has 5 channels; MOD standard tags support 4, 6, or 8 channels.`);
        } else if (numChannels === 7) {
          reasons.push(`Song has 7 channels; MOD standard tags support 4, 6, or 8 channels.`);
        }
      }
    } else if (fmt !== 'xrns' && numChannels > limits.maxChannels) {
      reasons.push(`Song flattens to ${numChannels} channels (note columns/groups become channels), but ${fmt.toUpperCase()} supports a maximum of ${limits.maxChannels} channels.`);
    }

    // 2. Instrument count validation
    const numInstruments = song.instruments ? song.instruments.length : 0;
    if (numInstruments > limits.maxInstruments) {
      reasons.push(`Song has ${numInstruments} instruments, but ${fmt.toUpperCase()} supports a maximum of ${limits.maxInstruments}.`);
    }

    // 3. Pattern count validation
    const numPatterns = song.patterns ? song.patterns.length : 0;
    if (numPatterns > limits.maxPatterns) {
      reasons.push(`Song has ${numPatterns} patterns, but ${fmt.toUpperCase()} supports a maximum of ${limits.maxPatterns}.`);
    }
  }

  // 4. Pattern Effects validation
  if (song.patterns) {
    for (const pat of song.patterns) {
      if (!pat.tracks) continue;
      for (const track of pat.tracks) {
        if (!track.lines) continue;
        for (const line of Object.values(track.lines)) {
          if (!line || !line.effectColumns) continue;
          for (const ec of line.effectColumns) {
            if (!ec || !ec.number || ec.number === '..' || (ec.number === '00' && (!ec.value || ec.value === '00' || ec.value === '..'))) continue;
            const res = isEffectSupportedByFormat(fmt, ec.number);
            if (!res.supported) {
              const code = ec.number.toUpperCase();
              unsupportedEffects.add(code);
              const reasonMsg = res.reason || `Effect ${code} is not supported in ${fmt.toUpperCase()}`;
              if (!reasons.includes(reasonMsg)) {
                reasons.push(reasonMsg);
              }
            }
          }
        }
      }
    }
  }

  // export losses: semantics that flatten away but do not
  // block the export (meta choke/layer, pool membership).
  const losses = [];
  for (const inst of song.instruments || []) {
    if (inst.kind !== 'meta' || !inst.meta) continue;
    const mapping = inst.meta.mapping || {};
    const rows = mapping.pads || mapping.layers || mapping.zones || [];
    if (rows.some((r) => r.choke)) {
      losses.push(`"${inst.name}": choke groups do not survive ` +
        `${fmt.toUpperCase()} export (pads flatten to samples)`);
    }
    if (mapping.type === 'layer') {
      losses.push(`"${inst.name}": layer stacking flattens to ` +
        `the first sub-instrument in ${fmt.toUpperCase()}`);
    }
    if (fmt !== 'xrns') {
      losses.push(`"${inst.name}": meta kit flattens — pattern ` +
        `notes rewrite to pool sub-instruments in ${fmt.toUpperCase()}`);
    }
  }
  if (fmt !== 'xrns' && hasExtraColumns(song)) {
    losses.push(`note columns flatten to separate channels in ` +
      `${fmt.toUpperCase()} (${numChannels} channels total); ` +
      'column structure does not survive');
  }
  if (fmt !== 'xrns' && hasGroups(song)) {
    losses.push(`track groups dissolve in ${fmt.toUpperCase()}: ` +
      'children become plain channels with group ' +
      'volume/panning/mute folded in');
  }
  const poolCount = (song.instruments || [])
    .filter((i) => i.pool).length;
  if (poolCount) {
    losses.push(`${poolCount} pool sub-instrument(s) export as ` +
      `real instruments (deduplicated) in ${fmt.toUpperCase()}` +
      (fmt === 'xrns' ? '; pool membership rides the extension' : ''));
  }

  return {
    valid: reasons.length === 0,
    reasons,
    losses,
    unsupportedEffects: Array.from(unsupportedEffects)
  };
}

/**
 * Returns a full compatibility matrix of the current song across all supported export formats.
 */
export function getExportCompatibilityMatrix(song) {
  const formats = ['xrns', 'xm', 'mod', 's3m'];
  const matrix = {};
  for (const fmt of formats) {
    matrix[fmt] = validateSongForExport(song, fmt);
  }
  return matrix;
}
