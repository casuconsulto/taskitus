// catalogue.mjs — build the selector catalogue from theme definitions.
//
// the catalogue is the selector component's view of the theme set:
// identity, origin, preferred font, palettes, and a few swatch
// colors per theme. it is generated from themes/<id>.json, never
// hand-maintained — the endpoint builds it at request time, the
// vendored build bakes it in, tests pin its shape. one builder,
// three consumers, no drift between them.
//
// order matters: the selector groups by origin, host first, other
// origins in catalogue first-appearance order. ORDER below is the
// canonical set order (dashboard 13 in their settled order, then
// playa, then the ten trackist extractions — lsdj/nanoloop in the
// dec 13 material pilot, the remaining eight in the dec 13 batch,
// in trackist's own theme order; one shared definition each,
// trackist's 34-palette library stays local); themes not listed
// append alphabetically so a new definition slots in
// deterministically instead of depending on filesystem order.

export const CONTRACT_VERSION = 1;

export const ORDER = [
  'hub', 'phosphor', 'terminal', 'bbs', 'classic', 'gameboy', 'c64',
  'vhs', 'paper', 'midnight', 'synthwave', 'studio', 'helm', 'playa',
  'lsdj', 'nanoloop', 'renoise', 'fasttracker2', 'impulse',
  'protracker', 'milky', 'famitracker', 'deflemask', 'sunvox',
];

// swatch tokens shown on theme cards: ground, panel, ink, and the
// three accents that carry a theme's identity at thumbnail size.
const SWATCH_TOKENS = [
  'background', 'surface', 'text', 'positive', 'highlight', 'info',
];

// theme-enter timing for the trigger contract (CONTRACT.md
// "animation slots"): whoever applies a theme needs duration +
// delay to arm the class-removal timeout. null = stillness, no
// class, no event. definitions are validated upstream, so the
// time strings are well-formed css times.
function enterTiming(theme) {
  const slot = theme.animation && theme.animation['theme-enter'];
  if (!slot) return null;
  const ms = (v) => {
    if (v == null) return 0;
    const n = parseFloat(v);
    return String(v).trim().endsWith('ms') ? n : n * 1000;
  };
  return { durationMs: ms(slot.duration), delayMs: ms(slot.delay) };
}

function catalogueTheme(theme) {
  const palettes = (theme.palettes || []).map((p) => ({
    id: p.id,
    name: p.name,
    scheme: p.scheme || theme.scheme || 'dark',
  }));
  const swatches = {};
  for (const token of SWATCH_TOKENS) {
    swatches[token] = theme.colors[token];
  }
  return {
    id: theme.id,
    name: theme.name,
    description: theme.description || '',
    origin: theme.origin,
    scheme: theme.scheme || 'dark',
    font: theme.font.preferred,
    defaultPalette: theme.defaultPalette ||
      (palettes.length ? palettes[0].id : null),
    palettes,
    swatches,
    enter: enterTiming(theme),
  };
}

/**
 * build the catalogue object from parsed theme definitions.
 * definitions are assumed already validated (generate.py is the
 * validator; the endpoint only ever serves what passed the gate).
 */
export function buildCatalogue(definitions) {
  const byId = new Map(definitions.map((t) => [t.id, t]));
  const ordered = [];
  for (const id of ORDER) {
    if (byId.has(id)) {
      ordered.push(byId.get(id));
      byId.delete(id);
    }
  }
  for (const id of [...byId.keys()].sort()) {
    ordered.push(byId.get(id));
  }
  const themes = ordered.map(catalogueTheme);
  const fonts = [...new Set(themes.map((t) => t.font))].sort();
  return {
    version: CONTRACT_VERSION,
    generatedFrom: 'ozmos343/themes',
    themes,
    fonts,
  };
}

/**
 * the compact per-theme map the boot snippet needs to resolve state
 * pre-paint without the full catalogue: preferred font, palette
 * ids, default palette, theme-enter timing (null = stillness).
 * baked into the snippet at generation time.
 */
export function bootMap(catalogue) {
  const map = {};
  for (const t of catalogue.themes) {
    map[t.id] = {
      font: t.font,
      palettes: t.palettes.map((p) => p.id),
      defaultPalette: t.defaultPalette,
      enter: t.enter,
    };
  }
  return map;
}
