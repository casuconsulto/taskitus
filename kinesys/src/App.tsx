import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim } from "./safe-area";
import {
  Code,
  FlaskConical,
  ListMusic,
  Maximize,
  Menu,
  Minimize,
  Monitor,
  Smartphone,
  X,
} from "lucide-react";
import { api, type ApiResponse } from "./api";
import {
  EASINGS,
  GRANULARITIES,
  PRIMS,
  PRIM_BY_ID,
  PRESETS,
  ease,
  emptySpec,
  fmtNumValue,
  lerp,
  lerpColor,
  makeRational,
  newDirective,
  newGroup,
  newLink,
  newMove,
  normalizeSpec,
  numParam,
  numVal,
  resolveStarts,
  strParam,
  strategyToCss,
  unitText,
  type Granularity,
  type LinkCondition,
  type Move,
  type ParamValue,
  type Preset,
  type PrimId,
  type PrimLink,
  type SpawnDirective,
  type StrategySpec,
  type Target,
  type TextGroup,
} from "./prims";
import { SONGS, type Song, type SongLine } from "./songs";
import {
  DslError,
  dslPopupAt,
  dslRegisteredNames,
  highlightDsl,
  numberSpanAt,
  parseDslWorkspace,
  playbookToDsl,
  strategyToDsl,
  type DslCompletionItem,
  type DslNameEnv,
  type DslPopup,
  type ParsedDsl,
} from "./dsl";

import { FIELDS } from "./fields";

type SavedStrategy =
  ApiResponse<typeof api, "listStrategies">["strategies"][number];
type SavedPlaybook =
  ApiResponse<typeof api, "listPlaybooks">["playbooks"][number];

const DEFAULT_TEXT =
  "honing the signal and refining the noise\namplifying both, a leverage for a voice";

const EMPTY_SPEC: StrategySpec = emptySpec();

// ---------------------------------------------------------------------------
// Playbook model: an ordered list of sections over one song's timeline.
// Each section assigns one strategy spec to a line range of the song.
// ---------------------------------------------------------------------------

// How a section's lines sit on stage. "line" is the playground's
// ordinary rendering (each line its own row); "center-stack" centers
// the section's lines as a tight centered stack. Absent on an entry =
// inherit (the ordinary "line" rendering).
type SectionLayout = "line" | "center-stack";

interface PlaybookEntry {
  id: string;
  strategyName: string;
  startLine: number;
  endLine: number;
  // Char offsets into the first/last line's text when the section was
  // drag-selected mid-line; absent = the lines are covered in full.
  startChar?: number;
  endChar?: number;
  start: number; // seconds into the song
  end: number;
  spec: StrategySpec;
  // Per-section scene settings (the section row's expanded panel).
  // Every field is optional: an unset value inherits — max lines from
  // the global default lines-per-scene, the duration mode from each
  // move's own mode in the section's strategy, the layout from the
  // ordinary rendering, and the word budget from "no cap".
  maxLinesPerScene?: number;
  wordBudget?: number;
  durationModeOverride?: "stretch" | "fixed";
  layout?: SectionLayout;
}

// One message in the builder chat (POST /builder/chat on the
// service). The client keeps the history; the endpoint stays
// stateless, so the full history goes out on every turn.
interface BuilderChatMsg {
  role: "user" | "assistant";
  content: string;
}

// The latest draft the builder returned: the DSL text, its
// validation verdict, how it applies (the model's own replace-vs-
// merge decision, carried in the response), and whether it has
// been applied to the playbook yet.
interface BuilderDraft {
  dsl: string;
  valid: boolean;
  errors: string[];
  warnings: string[];
  model: string;
  attempts: number;
  applyMode: "replace" | "merge" | "ask";
  applied: boolean;
}

// One strategy file open in the DSL studio beside the main file. The
// main file itself isn't an IdeFile: it stays bound to whatever is
// loaded on the stage (its text is the dslDraft / currentDsl pair).
// `baseText` is the text the file was opened (or last compiled) with —
// a file whose text differs from it has unsaved changes, and closing
// its tab asks first.
interface IdeFile {
  id: string;
  text: string;
  baseText: string;
}

// One strategy open in the visual editor, mirroring the IDE's files:
// the visual editor has a tab per strategy just like the DSL studio
// does. The live builder state (spec / strategyName / loadedId) is the
// active tab's working copy — switching tabs stashes it into the
// outgoing tab's record and loads the incoming one, so nothing is lost
// by switching. `baseJson` is the spec the tab was opened (or last
// saved) with; a tab whose working spec differs has unsaved changes,
// and closing it asks first, exactly like an IDE file.
interface VisTab {
  id: string;
  name: string;
  spec: StrategySpec;
  loadedId: number | null;
  baseJson: string;
}

// The parse check for one editor file: the file's own main block plus
// the strategy blocks the rest of the workspace contributes. `skipped`
// names open files that didn't parse and so contributed nothing.
type DslCheck =
  | {
      ok: true;
      parsed: ParsedDsl;
      workspace: { name: string; spec: StrategySpec }[];
      skipped: string[];
    }
  | { ok: false; error: string };

// A drag-selection over the song's timed text: caret positions (line
// index + char offset into that line's text) at both ends, normalized so
// start ≤ end. `free` marks an Alt-drag (no boundary snapping).
interface TextSelection {
  startLine: number;
  startChar: number;
  endLine: number;
  endChar: number;
  free: boolean;
}

// How much text the stage shows at once in playbook mode. The default
// is a scene: a fixed run of N consecutive lines shown together (the
// owner sets N — lines per scene). A whole phrase block only appears
// when the user asks for it.
type DisplayAmount = "scene" | "line" | "phrase" | "section";

interface PlaybookSpec {
  version: 1;
  entries: PlaybookEntry[];
}

let entryCounter = 0;
function newEntry(
  strategyName: string,
  spec: StrategySpec,
  song: Song,
  startLine: number,
  endLine: number,
  range?: { startChar: number; endChar: number },
): PlaybookEntry {
  entryCounter += 1;
  const first = song.lines[startLine];
  const last = song.lines[endLine];
  const partial =
    range &&
    (range.startChar > 0 ||
      (last ? range.endChar < last.text.length : false));
  return {
    id: `e${Date.now().toString(36)}-${entryCounter}`,
    strategyName,
    startLine,
    endLine,
    ...(partial
      ? { startChar: range.startChar, endChar: range.endChar }
      : {}),
    start: first
      ? range
        ? timeAtChar(first, range.startChar, "start")
        : first.start
      : 0,
    end: last
      ? range
        ? timeAtChar(last, range.endChar, "end")
        : last.end
      : 0,
    spec: structuredClone(spec),
  };
}

// ---------------------------------------------------------------------------
// Word boundaries over a song line. The catalog carries each line's words
// with their real start/end times; pairing them with the word char spans
// of the line's text (in order) gives true snap targets. When the timed
// word count doesn't line up with the text's word count, times fall back
// to a proportional split of the line's own real start/end window.
// ---------------------------------------------------------------------------

interface WordSpan {
  start: number; // char offset into the line text
  end: number;
  t0: number; // seconds
  t1: number;
}

function wordSpans(line: SongLine): WordSpan[] {
  const spans: { start: number; end: number }[] = [];
  const re = /\S+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line.text)) !== null) {
    spans.push({ start: m.index, end: m.index + m[0].length });
  }
  const timed = line.words ?? [];
  const len = Math.max(1, line.text.length);
  return spans.map((sp, i) => {
    const tw = timed.length === spans.length ? timed[i] : undefined;
    if (tw) return { ...sp, t0: tw.s, t1: tw.e };
    return {
      ...sp,
      t0: line.start + (sp.start / len) * (line.end - line.start),
      t1: line.start + (sp.end / len) * (line.end - line.start),
    };
  });
}

// The song time at a caret position inside a line: inside a word it
// interpolates across that word's real timing; in a gap it resolves to
// the neighboring word boundary the edge faces.
function timeAtChar(line: SongLine, pos: number, edge: "start" | "end"): number {
  const spans = wordSpans(line);
  if (spans.length === 0) return edge === "start" ? line.start : line.end;
  const p = Math.min(Math.max(0, pos), line.text.length);
  if (p <= 0) return line.start;
  if (p >= line.text.length) return line.end;
  let prev: WordSpan | undefined;
  for (const sp of spans) {
    if (p >= sp.start && p <= sp.end) {
      const f = (p - sp.start) / Math.max(1, sp.end - sp.start);
      return sp.t0 + f * (sp.t1 - sp.t0);
    }
    if (p < sp.start) return edge === "start" ? sp.t0 : (prev ? prev.t1 : line.start);
    prev = sp;
  }
  return line.end;
}

// The sung window of one displayed line: its own start/end plus every
// displayed word's start/end, in absolute song seconds, derived from
// the line's real word timings. A line shown sliced (a section or a
// selection that starts/ends mid-line) maps its words through their
// char positions, so a partial first/last word gets its sung slice of
// the source word's window. Word order matches buildModel's word order
// for the same text (whitespace-separated tokens), so the engine can
// pair model words with these windows by index.
interface LineWindow {
  start: number;
  end: number;
  words: { s: number; e: number }[];
}

function lineWindow(line: SongLine, startChar = 0, endChar?: number): LineWindow {
  const ec = endChar ?? line.text.length;
  const slice = line.text.slice(startChar, ec);
  const words: { s: number; e: number }[] = [];
  const re = /\S+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(slice)) !== null) {
    const a = startChar + m.index;
    const b = a + m[0].length;
    words.push({ s: timeAtChar(line, a, "start"), e: timeAtChar(line, b, "end") });
  }
  return {
    start: timeAtChar(line, startChar, "start"),
    end: timeAtChar(line, ec, "end"),
    words,
  };
}

// Snap a caret position to the word boundary it belongs to: a start edge
// goes to the start of the word it sits in (or the next word's start in a
// gap); an end edge to the end of its word (or the previous word's end).
function snapCaret(line: SongLine, pos: number, edge: "start" | "end"): number {
  const spans = wordSpans(line);
  if (spans.length === 0) return pos;
  const p = Math.min(Math.max(0, pos), line.text.length);
  if (p <= 0) return 0;
  if (p >= line.text.length) return line.text.length;
  let prev: WordSpan | undefined;
  for (const sp of spans) {
    if (p >= sp.start && p <= sp.end)
      return edge === "start" ? sp.start : sp.end;
    if (p < sp.start)
      return edge === "start" ? sp.start : prev ? prev.end : 0;
    prev = sp;
  }
  return line.text.length;
}

// The exact text a line/char range covers — what the stage shows for a
// section or a selection preview, sliced mid-line when the range is.
function rangeText(
  song: Song,
  startLine: number,
  endLine: number,
  startChar = 0,
  endChar?: number,
): string {
  const out: string[] = [];
  for (let i = startLine; i <= endLine && i < song.lines.length; i++) {
    const line = song.lines[i];
    if (!line) continue;
    let t = line.text;
    if (i === endLine && endChar !== undefined) t = t.slice(0, endChar);
    if (i === startLine) t = t.slice(startChar);
    out.push(t);
  }
  return out.join("\n");
}

function entryRangeText(song: Song, e: PlaybookEntry): string {
  return rangeText(song, e.startLine, e.endLine, e.startChar ?? 0, e.endChar);
}

function entryAt(entries: PlaybookEntry[], t: number): PlaybookEntry | null {
  let best: PlaybookEntry | null = null;
  for (const e of entries) {
    if (e.start <= t && t < e.end && (!best || e.start > best.start)) best = e;
  }
  return best;
}

// The section whose line range covers a line index, if any.
function entryCoveringLine(
  entries: PlaybookEntry[],
  lineIdx: number,
): PlaybookEntry | null {
  return (
    entries.find((e) => e.startLine <= lineIdx && lineIdx <= e.endLine) ??
    null
  );
}

/** Words in one song line's text (whitespace-separated tokens). */
function lineWordCount(text: string): number {
  const m = text.match(/\S+/g);
  return m ? m.length : 0;
}

/**
 * Chunk one section's lines into scenes under that section's own caps:
 * at most `maxLines` lines per scene and, when a word budget is set,
 * at most `wordBudget` words per scene. A single line that alone
 * exceeds the budget still forms its own scene (a line is never
 * split). Returns the scenes as arrays of song line indices.
 */
function sectionScenes(
  song: Song,
  entry: PlaybookEntry,
  maxLines: number,
  wordBudget: number | undefined,
): number[][] {
  const cap = Math.max(1, maxLines);
  const scenes: number[][] = [];
  let cur: number[] = [];
  let words = 0;
  for (let li = entry.startLine; li <= entry.endLine; li++) {
    const line = song.lines[li];
    if (!line) continue;
    const wc = lineWordCount(line.text);
    if (
      cur.length > 0 &&
      (cur.length >= cap ||
        (wordBudget !== undefined && words + wc > wordBudget))
    ) {
      scenes.push(cur);
      cur = [];
      words = 0;
    }
    cur.push(li);
    words += wc;
  }
  if (cur.length > 0) scenes.push(cur);
  return scenes;
}

/** The scene (a run of song line indices) of a section that contains
 *  `lineIdx`, under the section's own caps. */
function sectionSceneFor(
  song: Song,
  entry: PlaybookEntry,
  lineIdx: number,
  maxLines: number,
  wordBudget: number | undefined,
): number[] {
  const scenes = sectionScenes(song, entry, maxLines, wordBudget);
  return (
    scenes.find((s) => s.includes(lineIdx)) ??
    scenes[0] ?? [lineIdx]
  );
}

// Sections partition the song's lines: a line can belong to at most one
// section. Two sections overlap when their line ranges share any line
// (char offsets don't split ownership — the partition is per line).
function lineRangesOverlap(
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number,
): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

function findLineOverlap(
  entries: PlaybookEntry[],
  startLine: number,
  endLine: number,
): { entry: PlaybookEntry; index: number } | null {
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]!;
    if (lineRangesOverlap(startLine, endLine, e.startLine, e.endLine))
      return { entry: e, index: i };
  }
  return null;
}

// Human label for a section as the UI numbers it: section 2 (“Name”, lines 1–2).
function describeEntry(entries: PlaybookEntry[], entry: PlaybookEntry): string {
  const idx = entries.findIndex((e) => e.id === entry.id);
  const num = idx >= 0 ? idx + 1 : 0;
  return `section ${num} (“${entry.strategyName}”, lines ${entry.startLine + 1}–${entry.endLine + 1})`;
}

// Every overlapping pair among the current sections, with the first line
// they share — used to flag pre-existing overlaps without touching them.
function overlappingPairs(
  entries: PlaybookEntry[],
): { a: PlaybookEntry; aIdx: number; b: PlaybookEntry; bIdx: number; line: number }[] {
  const out: {
    a: PlaybookEntry;
    aIdx: number;
    b: PlaybookEntry;
    bIdx: number;
    line: number;
  }[] = [];
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      const a = entries[i]!;
      const b = entries[j]!;
      if (lineRangesOverlap(a.startLine, a.endLine, b.startLine, b.endLine)) {
        out.push({
          a,
          aIdx: i,
          b,
          bIdx: j,
          line: Math.max(a.startLine, b.startLine),
        });
      }
    }
  }
  return out;
}

function fmtClock(t: number): string {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, "0")}`;
}

// ---------------------------------------------------------------------------
// Stage text model: block > line > word > char, with global indices used for
// stagger, addressing, and kerning scope resolution.
// ---------------------------------------------------------------------------

interface StageChar {
  key: string;
  orig: string;
  gIndex: number;
}
interface StageWord {
  key: string;
  gIndex: number;
  chars: StageChar[];
}
interface StageLine {
  key: string;
  words: StageWord[];
}

function buildModel(text: string): StageLine[] {
  let charCount = 0;
  let wordCount = 0;
  return text.split("\n").map((line, li) => ({
    key: `l${li}`,
    words: line
      .split(" ")
      .filter((w) => w.length > 0)
      .map((w) => {
        const word: StageWord = {
          key: `l${li}w${wordCount}`,
          gIndex: wordCount,
          chars: [...w].map((ch) => ({
            key: `l${li}w${wordCount}c${charCount}`,
            orig: ch,
            gIndex: charCount++,
          })),
        };
        wordCount += 1;
        return word;
      }),
  }));
}

interface Acc {
  tx: number;
  ty: number;
  sx: number;
  sy: number;
  rot: number;
  origin: string | null;
  skewX: number;
  skewY: number;
  opacity: number;
  color: string | null;
  blur: number;
  spacing: number; // tracking + kerning, px of letter-spacing
}

function freshAcc(): Acc {
  return {
    tx: 0,
    ty: 0,
    sx: 1,
    sy: 1,
    rot: 0,
    origin: null,
    skewX: 0,
    skewY: 0,
    opacity: 1,
    color: null,
    blur: 0,
    spacing: 0,
  };
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

// A stepped decimal keeps the written precision and style: 0.35
// steps to 0.36 at the same two places, and .5 steps to .6 — no
// leading zero appears that wasn't written.
function decimalText(next: number, decimals: number, written: string): string {
  let t = decimals > 0 ? next.toFixed(decimals) : String(next);
  if (/^-?\./.test(written)) {
    if (t.startsWith("0.")) t = t.slice(1);
    else if (t.startsWith("-0.")) t = `-${t.slice(2)}`;
  }
  return t;
}

// Stagger is a fraction of the move's window: element i of n starts at
// effStart + stagger × duration × i/(n−1) and animates to the window's
// end, so the whole sequence always fits inside the window and stays in
// sync with the lyric timing.
function moveProgress(
  move: Move,
  index: number,
  count: number,
  t: number,
  effStart: number,
): number {
  const duration = numVal(move.duration);
  const spread = numVal(move.stagger) * duration;
  const off = count > 1 ? (spread * index) / (count - 1) : 0;
  const dur = Math.max(0.01, duration - off);
  return clamp01((t - effStart - off) / dur);
}

function strategyDuration(spec: StrategySpec): number {
  const starts = resolveStarts(spec);
  let end = 0;
  for (const move of spec.moves) {
    if (!move.enabled) continue;
    // stagger no longer extends a move: it spreads starts inside the window
    end = Math.max(end, (starts.get(move.id) ?? numVal(move.start)) + numVal(move.duration));
  }
  for (const d of spec.directives) {
    end = Math.max(end, numVal(d.start) + numVal(d.lifetime));
  }
  return Math.max(1, end + 0.4);
}

// Shape units are generated from a formula: a regular polygon or star
// from a side/point count, drawn with currentColor so the color prim
// works on graphics exactly as it works on words.
function shapePoints(sides: number, star: boolean): string {
  const pts: string[] = [];
  const n = star ? sides * 2 : sides;
  for (let i = 0; i < n; i++) {
    const r = star ? (i % 2 === 0 ? 46 : 20) : 46;
    const a = ((Math.PI * 2) / n) * i - Math.PI / 2;
    pts.push(`${(50 + r * Math.cos(a)).toFixed(1)},${(50 + r * Math.sin(a)).toFixed(1)}`);
  }
  return pts.join(" ");
}

function ShapeGraphic({ directive }: { directive: SpawnDirective }) {
  const common = {
    viewBox: "0 0 100 100",
    style: { width: "1em", height: "1em", display: "block" } as CSSProperties,
    "aria-hidden": true,
  };
  switch (directive.shape) {
    case "circle":
      return (
        <svg {...common}>
          <circle cx="50" cy="50" r="46" fill="currentColor" />
        </svg>
      );
    case "rect":
      return (
        <svg {...common}>
          <rect x="6" y="6" width="88" height="88" fill="currentColor" />
        </svg>
      );
    case "ring":
      return (
        <svg {...common}>
          <circle
            cx="50"
            cy="50"
            r="41"
            fill="none"
            stroke="currentColor"
            strokeWidth="10"
          />
        </svg>
      );
    case "polygon":
      return (
        <svg {...common}>
          <polygon points={shapePoints(directive.sides, false)} fill="currentColor" />
        </svg>
      );
    case "star":
      return (
        <svg {...common}>
          <polygon points={shapePoints(directive.sides, true)} fill="currentColor" />
        </svg>
      );
  }
}

// A spawned unit's SVG is author-supplied markup (typed in the
// directive editor, or carried in a saved strategy) rendered on the
// stage. Sanitize it before it reaches innerHTML: drop script-capable
// elements (script, foreignObject, animation elements that can carry
// handlers), every on* event attribute, non-fragment hrefs, and
// style attributes that reach for external resources.
function sanitizeSvg(svg: string): string {
  try {
    const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
    const root = doc.documentElement;
    if (!root || root.tagName.toLowerCase() !== "svg") return "";
    const banned = new Set([
      "script",
      "foreignobject",
      "iframe",
      "object",
      "embed",
      "link",
      "meta",
      "style",
      "animate",
      "animatetransform",
      "animatemotion",
      "set",
    ]);
    const walk = (el: Element) => {
      for (const child of Array.from(el.children)) {
        if (banned.has(child.tagName.toLowerCase())) {
          child.remove();
          continue;
        }
        walk(child);
      }
      for (let i = el.attributes.length - 1; i >= 0; i--) {
        const attr = el.attributes[i];
        if (!attr) continue;
        const name = attr.name.toLowerCase();
        const value = attr.value.trim().toLowerCase();
        if (name.startsWith("on")) el.removeAttribute(attr.name);
        else if (
          (name === "href" || name === "xlink:href") &&
          !value.startsWith("#")
        )
          el.removeAttribute(attr.name);
        else if (
          name === "style" &&
          (value.includes("url(") ||
            value.includes("expression") ||
            value.includes("javascript:"))
        )
          el.removeAttribute(attr.name);
      }
    };
    walk(root);
    return new XMLSerializer().serializeToString(root);
  } catch {
    return "";
  }
}

function directiveLabel(d: SpawnDirective): string {
  if (d.unit === "text") return d.text || "(empty text)";
  if (d.unit === "svg") return "SVG graphic";
  return `${d.shape} shape`;
}

// ---------------------------------------------------------------------------
// YouTube IFrame API — the playbook's song audio. The player is hidden
// (a 1px, fully transparent mount); the playground's transport drives
// it (play / pause / seek / rate) and, while it plays, its current
// time is the playhead's clock, so the stage and the song share one
// timeline. Songs without a YouTube video — and any API failure —
// fall back to the playground's own silent clock.
// ---------------------------------------------------------------------------

interface YtPlayer {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  getCurrentTime: () => number;
  setPlaybackRate: (rate: number) => void;
  loadVideoById: (videoId: string) => void;
  cueVideoById: (videoId: string) => void;
  destroy: () => void;
}

declare global {
  interface Window {
    YT?: {
      Player: new (
        el: HTMLElement,
        opts: Record<string, unknown>,
      ) => YtPlayer;
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}

const YT_ENDED = 0;
const YT_PLAYING = 1;
const YT_BUFFERING = 3;

let ytApiPromise: Promise<boolean> | null = null;
function loadYouTubeApi(): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  if (window.YT?.Player) return Promise.resolve(true);
  if (ytApiPromise) return ytApiPromise;
  ytApiPromise = new Promise<boolean>((resolve) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve(true);
    };
    const tag = document.createElement("script");
    tag.src = "https://www.youtube.com/iframe_api";
    tag.onerror = () => resolve(false);
    document.head.appendChild(tag);
    window.setTimeout(() => resolve(!!window.YT?.Player), 10000);
  });
  return ytApiPromise;
}

// ---------------------------------------------------------------------------
// The kinesys service: where ?job= songs come from
// ---------------------------------------------------------------------------
// A fresh upload opens straight into the playbook composer: the upload
// page links here with ?job=<id> once the timings are ready, and the
// song — audio + timings + alignment from that job — loads from the
// service, not the build-time catalog. The base is overridable
// (?service=) for local testing; the default is the live box.
const SERVICE_BASE_DEFAULT = "https://api.casuconsulto.click:8001";
function serviceBase(): string {
  if (typeof window === "undefined") return SERVICE_BASE_DEFAULT;
  const q = new URLSearchParams(window.location.search);
  return q.get("service") || SERVICE_BASE_DEFAULT;
}
async function fetchServiceSong(jobId: string): Promise<Song> {
  const res = await fetch(
    `${serviceBase()}/jobs/${encodeURIComponent(jobId)}/song`,
  );
  if (res.status === 409) {
    // Timings or alignment not ready yet: the caller polls.
    const err = new Error("not ready yet") as Error & { status?: number };
    err.status = 409;
    throw err;
  }
  if (!res.ok)
    throw new Error(`service returned ${res.status} for job ${jobId}`);
  return (await res.json()) as Song;
}

// ---------------------------------------------------------------------------
// Layout variant
// ---------------------------------------------------------------------------

type LayoutKind = "mobile" | "desktop";
type ViewId = "strategy" | "playbook" | "dsl";

// The layout a fresh session starts in: the mobile layout on a
// phone-sized screen, the desktop layout otherwise. The user's own
// toggle choice overrides this for the rest of the session — a
// desktop request on a phone is honored, never forced back to mobile.
function initialLayout(): LayoutKind {
  if (typeof window === "undefined") return "desktop";
  return window.innerWidth <= 820 ? "mobile" : "desktop";
}

const VIEW_ICONS = {
  strategy: FlaskConical,
  playbook: ListMusic,
  dsl: Code,
} as const;

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------

export function App() {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<"strategy" | "playbook">("strategy");
  // The workspace tab: the strategy lab and the song playbook drive the
  // stage `mode`; the DSL studio is an editor over whichever is loaded.
  const [tab, setTab] = useState<"strategy" | "playbook" | "dsl">("strategy");
  const [text, setText] = useState(DEFAULT_TEXT);
  const [spec, setSpec] = useState<StrategySpec>(() =>
    structuredClone(PRESETS[0]!.spec),
  );
  const [strategyName, setStrategyName] = useState(PRESETS[0]!.name);
  const [loadedId, setLoadedId] = useState<number | null>(null);
  // Simple / advanced UI mode. One model, two views of the controls:
  // advanced shows everything (the IDE, exports, links, directives,
  // addressing, groups); simple shows the graphical controls with the
  // settings an end user is most likely to change — and can still
  // create strategies. Switching modes only hides or shows controls:
  // the tabs, the strategies, and the playbook are the same either way
  // and nothing is lost or converted.
  const [uiMode, setUiMode] = useState<"simple" | "advanced">("advanced");
  // Layout variant: "mobile" is a phone-first interface (the stage
  // always on top, one view at a time behind the hamburger drawer —
  // the same switcher on every platform); "desktop" is the full
  // interface. Defaults from the device; the toggle honors the
  // user's choice for the session.
  const [layout, setLayout] = useState<LayoutKind>(initialLayout);
  const [stageOnly, setStageOnly] = useState(false);
  // The view that was active when stage-only was entered. Exiting
  // stage-only restores exactly this view — entering from the
  // playbook or the DSL studio and tapping "Show all" returns there,
  // never to a default view. It is a snapshot taken at entry: nothing
  // that happens while stage-only is on can change where exit lands.
  const [stageOnlyReturn, setStageOnlyReturn] = useState<{
    tab: ViewId;
    mode: "strategy" | "playbook";
  } | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const mobile = layout === "mobile";
  // Visual-editor tabs: one per open strategy, mirroring the IDE tabs.
  // The first tab is the strategy editor the builder has always been;
  // more open from presets / saved strategies or "+ New strategy".
  const [visTabs, setVisTabs] = useState<VisTab[]>(() => [
    {
      id: "vis-main",
      name: PRESETS[0]!.name,
      spec: structuredClone(PRESETS[0]!.spec),
      loadedId: null,
      baseJson: JSON.stringify(PRESETS[0]!.spec),
    },
  ]);
  const [activeVisTab, setActiveVisTab] = useState("vis-main");
  const [pendingCloseVisTab, setPendingCloseVisTab] = useState<{
    id: string;
    label: string;
  } | null>(null);
  const visTabSeqRef = useRef(1);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState<"json" | "css" | "dsl" | null>(null);
  const [playing, setPlaying] = useState(() => {
    if (typeof window === "undefined") return false;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
      return false;
    // On a phone the hidden YouTube player may only start from a real
    // user gesture — iOS refuses programmatic starts — so the mobile
    // layout never auto-starts playback: the first tap on Play is the
    // gesture that starts the audio, and the clock follows it.
    return initialLayout() !== "mobile";
  });
  const [loop, setLoop] = useState(true);
  const [speed, setSpeed] = useState(1);

  // -- playbook state --------------------------------------------------------
  const [songId, setSongId] = useState<string>(SONGS[0]!.id);
  // My songs (the build-time catalog) are hidden by default: the
  // playground is public, and the catalog is oz's own songs. One
  // reveal control shows them; the choice persists in localStorage so
  // it only needs one tap. ?job= uploads are never hidden — they arrive
  // by direct link and sit ahead of the catalog either way.
  const [mySongsRevealed, setMySongsRevealed] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    try {
      return window.localStorage.getItem("kinesys:show-my-songs") === "1";
    } catch {
      return false;
    }
  });
  const toggleMySongs = (next: boolean) => {
    setMySongsRevealed(next);
    try {
      window.localStorage.setItem(
        "kinesys:show-my-songs",
        next ? "1" : "0",
      );
    } catch {
      // Private mode and the like: the reveal just doesn't persist.
    }
  };
  // Songs loaded at runtime from the kinesys service (?job=<id>): a
  // fresh upload's timings, not part of the build-time catalog. They
  // sit ahead of the catalog in lookup and in the picker.
  const [extraSongs, setExtraSongs] = useState<Song[]>([]);
  const [entries, setEntries] = useState<PlaybookEntry[]>([]);
  const [playbookName, setPlaybookName] = useState("Untitled playbook");
  const [loadedPlaybookId, setLoadedPlaybookId] = useState<number | null>(null);
  // -- builder chat ----------------------------------------------------------
  // The conversational builder (POST /builder/chat on the service):
  // the user describes a vibe, the service drafts a full playbook
  // for the song on stage, and Apply loads it onto the stage. The
  // client keeps the history; the endpoint stays stateless.
  //
  // Apply mode (0.8.6): the model decides replace vs merge itself,
  // from the conversation, via the set_apply_mode tool, and the
  // response carries apply_mode; the draft card says which it is
  // before the user applies. Merge means the draft's sections
  // replace the sections they overlap and the rest of the playbook
  // stays untouched; replace means the draft is the whole playbook.
  //
  // Builder session + playbook lock (0.8.6): a session starts on the
  // first send and ends when the user applies the draft, discards it,
  // ends the session, switches to another tab, or loads a different
  // song. While a session runs, the playbook is NOT editable by the
  // user — the section controls below are disabled and say so —
  // because the builder is drafting against the playbook as it
  // stands. The lock covers user edits only: the builder's own draft
  // application is what ends the session, not something the lock
  // blocks. Ending the session lifts the lock; the chat history and
  // any unapplied draft stay on screen, and a new send starts a
  // fresh session.
  const [builderMsgs, setBuilderMsgs] = useState<BuilderChatMsg[]>([]);
  const [builderInput, setBuilderInput] = useState("");
  const [builderBusy, setBuilderBusy] = useState(false);
  const [builderError, setBuilderError] = useState<string | null>(null);
  const [builderDraft, setBuilderDraft] = useState<BuilderDraft | null>(null);
  const [builderDraftOpen, setBuilderDraftOpen] = useState(false);
  const [builderSessionActive, setBuilderSessionActive] = useState(false);
  const playbookLocked = builderSessionActive;

  // Leaving the Song playbook tab ends the builder session (the
  // lock lifts; the chat history and any unapplied draft stay on
  // screen). Every tab switch goes through `tab`, so one effect
  // covers every path — the pills, the drawer, and the direct
  // setTab calls elsewhere.
  const prevBuilderTabRef = useRef(tab);
  useEffect(() => {
    if (prevBuilderTabRef.current === "playbook" && tab !== "playbook") {
      setBuilderSessionActive(false);
    }
    prevBuilderTabRef.current = tab;
  }, [tab]);

  // Ends a builder session: lifts the playbook lock. The history
  // and any unapplied draft stay — a new send starts a fresh
  // session, and Apply ends the session itself.
  const endBuilderSession = () => setBuilderSessionActive(false);

  // Discards the draft and ends the session (the history stays, so
  // the user can still see what was asked and answer a clarifying
  // question with a new send).
  const discardBuilderDraft = () => {
    setBuilderDraft(null);
    setBuilderDraftOpen(false);
    setBuilderSessionActive(false);
  };

  // Ends the session outright: clears the chat and the draft and
  // lifts the lock.
  const endBuilderSessionAndClear = () => {
    setBuilderMsgs([]);
    setBuilderDraft(null);
    setBuilderDraftOpen(false);
    setBuilderError(null);
    setBuilderSessionActive(false);
  };
  const [pbError, setPbError] = useState<string | null>(null);
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [phraseIdx, setPhraseIdx] = useState(-1);
  const [curLine, setCurLine] = useState(-1);
  const [activeEntryId, setActiveEntryId] = useState<string | null>(null);
  // The section the user has picked in the playbook — by playing from
  // it, looping it, or opening it for editing. This is shared-model
  // selection, not view-local state: the strategy builder builds
  // against the picked section (banner, exact text, no text box), and
  // the pick survives switching between the playbook and the strategy
  // builder, exactly like the loop range below does.
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
  // Which section rows are expanded (their per-section settings panel
  // open). Shared-model UI state like the selection and the loop
  // range: it lives at the App level, so expanding a section and
  // switching to the strategy builder and back keeps it expanded,
  // with its settings intact.
  const [expandedEntryIds, setExpandedEntryIds] = useState<string[]>([]);
  const [fromLine, setFromLine] = useState(0);
  const [toLine, setToLine] = useState(0);
  const [sourceKey, setSourceKey] = useState<string>(
    `preset:${PRESETS[0]!.name}`,
  );
  // Display amount: how much of the song is on stage at once. Default
  // is a scene of `displayLines` lines (lines per scene) — whole phrase
  // blocks are opt-in.
  const [displayAmount, setDisplayAmount] = useState<DisplayAmount>("scene");
  const [displayLines, setDisplayLines] = useState(3);
  // Drag-selection over the song's timed text (FL-Studio style): snaps to
  // word boundaries while `snapOn` holds and Alt isn't held.
  const [selection, setSelection] = useState<TextSelection | null>(null);
  const [snapOn, setSnapOn] = useState(true);
  const [previewSel, setPreviewSel] = useState(false);
  // Section loop: while on, the song playhead is constrained to the
  // looped range — the previewed selection, or a section pinned from the
  // sections list — and wraps back to its start when it reaches its end,
  // so the clock, the stage, and the animation loop together on just
  // that section. Off, the playhead advances through the whole song
  // again (the stage preview still loops its own range locally).
  const [sectionLoop, setSectionLoop] = useState(true);
  // The loop target over saved sections is a contiguous range of the
  // sections list, stored as its two endpoint entry ids (a === b loops a
  // single section). Non-contiguous loops aren't offered: the range is
  // always the slice of sections between the endpoints, in order. The
  // range is per-section state in the shared model: it persists across
  // switching between the playbook and the strategy builder (the loop
  // only constrains the playhead while the playbook is on stage), and
  // clears only on song change, playbook load, or removal of an
  // endpoint section.
  const [loopRange, setLoopRange] = useState<{ a: string; b: string } | null>(
    null,
  );
  const [loopFromSel, setLoopFromSel] = useState(0);
  const [loopToSel, setLoopToSel] = useState(0);
  const [dragRange, setDragRange] = useState<TextSelection | null>(null);
  const dragRef = useRef<{
    line: number;
    char: number;
    moved: boolean;
  } | null>(null);

  // Saved strategies feed the playbook's strategy-source picker; the query
  // and the source resolver live up here because the selection preview
  // (below) resolves its strategy through them.
  const saved = useQuery({
    queryKey: ["strategies"],
    queryFn: () => api.listStrategies({ limit: 100 }),
  });

  const resolveSource = (key: string): { name: string; spec: StrategySpec } | null => {
    if (key === "builder") return { name: strategyName || "builder strategy", spec };
    if (key.startsWith("preset:")) {
      const p = PRESETS.find((pr) => pr.name === key.slice(7));
      return p ? { name: p.name, spec: p.spec } : null;
    }
    if (key.startsWith("saved:")) {
      const row = saved.data?.strategies.find((r) => r.id === Number(key.slice(6)));
      if (!row) return null;
      try {
        return { name: row.name, spec: normalizeSpec(JSON.parse(row.spec)) };
      } catch {
        return null;
      }
    }
    return null;
  };

  const allSongs = useMemo<Song[]>(
    () => [...extraSongs, ...SONGS],
    [extraSongs],
  );

  const song = useMemo<Song>(
    () => allSongs.find((s) => s.id === songId) ?? allSongs[0]!,
    [songId, allSongs],
  );

  // What the song picker lists: ?job= uploads always, plus the catalog
  // only once my songs are revealed. The song on stage is always listed
  // too, so hiding the catalog mid-compose never strands it with no
  // matching picker option.
  const pickerSongs = useMemo<Song[]>(() => {
    const list = [...extraSongs];
    if (mySongsRevealed) {
      list.push(...SONGS);
    } else if (
      song &&
      !extraSongs.some((s) => s.id === song.id)
    ) {
      list.push(song);
    }
    return list;
  }, [extraSongs, mySongsRevealed, song]);

  // A window of the current phrase (up to 6 lines around the sung line),
  // used only when the display amount is set to "phrase" — a whole verse
  // phrase can run 30 lines, which no stage could hold at display size.
  const phraseLines = useMemo(() => {
    const effPhrase =
      phraseIdx >= 0 ? phraseIdx : (song.lines[0]?.phrase ?? 0);
    const all = song.lines.filter((l) => l.phrase === effPhrase);
    if (all.length <= 6) return all;
    const cur = song.lines[curLine];
    const pos = cur && cur.phrase === effPhrase ? all.indexOf(cur) : 0;
    const start = Math.min(Math.max(0, pos - 1), all.length - 6);
    return all.slice(start, start + 6);
  }, [song, phraseIdx, curLine]);

  const activeEntry = useMemo(
    () => entries.find((e) => e.id === activeEntryId) ?? null,
    [entries, activeEntryId],
  );

  const selectedEntry = useMemo(
    () => entries.find((e) => e.id === selectedEntryId) ?? null,
    [entries, selectedEntryId],
  );

  // The selection being previewed becomes a throwaway section: the stage
  // shows exactly its text and loops the chosen source strategy over it.
  const previewEntry = useMemo<PlaybookEntry | null>(() => {
    if (!previewSel || !selection) return null;
    const src = resolveSource(sourceKey);
    if (!src) return null;
    return newEntry(src.name, src.spec, song, selection.startLine, selection.endLine, {
      startChar: selection.startChar,
      endChar: selection.endChar,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewSel, selection, sourceKey, song, spec, strategyName]);

  const stageEntry = previewEntry ?? activeEntry;

  // The saved sections the loop range covers: the contiguous slice of
  // the sections list between the two endpoint ids, in list order.
  const loopSlice = useMemo<{
    fromIdx: number;
    toIdx: number;
    list: PlaybookEntry[];
  } | null>(() => {
    if (!loopRange) return null;
    const ia = entries.findIndex((e) => e.id === loopRange.a);
    const ib = entries.findIndex((e) => e.id === loopRange.b);
    if (ia < 0 || ib < 0) return null;
    const lo = Math.min(ia, ib);
    const hi = Math.max(ia, ib);
    return { fromIdx: lo, toIdx: hi, list: entries.slice(lo, hi + 1) };
  }, [loopRange, entries]);

  // Pre-existing overlapping sections (possible in playbooks saved
  // before the partition rule): flagged in the UI, never auto-fixed.
  const overlapPairs = useMemo(() => overlappingPairs(entries), [entries]);
  const overlapById = useMemo(() => {
    const map = new Map<string, number[]>();
    for (const p of overlapPairs) {
      const aList = map.get(p.a.id) ?? [];
      aList.push(p.bIdx + 1);
      map.set(p.a.id, aList);
      const bList = map.get(p.b.id) ?? [];
      bList.push(p.aIdx + 1);
      map.set(p.b.id, bList);
    }
    return map;
  }, [overlapPairs]);

  // Live overlap checks for the two section-creation paths: the
  // line-range form and the drag selection. A conflict blocks the add
  // and names the section that already owns those lines.
  const formConflict = useMemo(
    () =>
      findLineOverlap(
        entries,
        Math.min(fromLine, toLine),
        Math.max(fromLine, toLine),
      ),
    [entries, fromLine, toLine],
  );
  const selectionConflict = useMemo(
    () =>
      selection
        ? findLineOverlap(entries, selection.startLine, selection.endLine)
        : null,
    [entries, selection],
  );

  // The section form's from/to pickers offer only lines no section
  // covers yet — the same partition rule as the drag selection. When
  // the current from/to values land on a covered line (a section was
  // just added over them, or a playbook was loaded), each snaps to the
  // nearest free line so the pickers always hold an addable line. A
  // range whose endpoints are free can still span a covered line in
  // the middle; formConflict above refuses that, naming the section.
  const coveredLineSet = useMemo(() => {
    const s = new Set<number>();
    for (const e of entries)
      for (let i = e.startLine; i <= e.endLine; i++) s.add(i);
    return s;
  }, [entries]);
  const freeLineCount = song.lines.length - coveredLineSet.size;
  useEffect(() => {
    if (freeLineCount === 0) return;
    const nearestFree = (v: number): number => {
      if (!coveredLineSet.has(v)) return v;
      for (let d = 1; d < song.lines.length; d++) {
        if (v + d < song.lines.length && !coveredLineSet.has(v + d))
          return v + d;
        if (v - d >= 0 && !coveredLineSet.has(v - d)) return v - d;
      }
      return v;
    };
    const nf = nearestFree(fromLine);
    if (nf !== fromLine) setFromLine(nf);
    const nt = nearestFree(toLine);
    if (nt !== toLine) setToLine(nt);
  }, [coveredLineSet, freeLineCount, song, fromLine, toLine]);

  // The range the playhead loops inside while section loop is on: the
  // previewed selection wins; otherwise the looped section range. The
  // range plays from the first section's start through the last
  // section's end and wraps back to the first section's start. The
  // start/end seconds are the entries' own, which were derived from
  // their lyric ranges (char offsets included) through the word timings.
  const loopTarget = useMemo<{
    start: number;
    end: number;
    label: string;
  } | null>(() => {
    if (mode !== "playbook" || !sectionLoop) return null;
    if (previewEntry)
      return {
        start: previewEntry.start,
        end: previewEntry.end,
        label: "the drag selection",
      };
    if (loopSlice && loopSlice.list.length > 0) {
      const first = loopSlice.list[0]!;
      const last = loopSlice.list[loopSlice.list.length - 1]!;
      return {
        start: first.start,
        end: last.end,
        label:
          loopSlice.list.length === 1
            ? `section “${first.strategyName}”`
            : `sections ${loopSlice.fromIdx + 1}–${loopSlice.toIdx + 1} (“${first.strategyName}” → “${last.strategyName}”)`,
      };
    }
    return null;
  }, [mode, sectionLoop, previewEntry, loopSlice]);

  // The strategy editor is informed by the playbook: while a text
  // selection (or a section opened for editing, which editEntry
  // surfaces as a selection) exists, the strategy tab builds against
  // exactly that text — the stage shows it and the free-text box steps
  // aside. A section picked in the playbook (played from, looped, or
  // edited) is the context too, whenever no drag selection is live:
  // arriving in the builder from the playbook with a section picked
  // builds against that section, not just via "Edit strategy". With
  // nothing selected, the strategy tab builds against whatever
  // arbitrary text is in its text box, as before.
  const selectionContext = useMemo(() => {
    if (selection) {
      const ctxText = rangeText(
        song,
        selection.startLine,
        selection.endLine,
        selection.startChar,
        selection.endChar,
      );
      if (!ctxText.trim()) return null;
      return {
        text: ctxText,
        label: editingEntryId
          ? `the playbook section “${strategyName}”`
          : `your selection in “${song.title}”`,
        linesLabel: `lines ${selection.startLine + 1}–${selection.endLine + 1}`,
      };
    }
    if (selectedEntry) {
      const ctxText = entryRangeText(song, selectedEntry);
      if (!ctxText.trim()) return null;
      return {
        text: ctxText,
        label: `the playbook section “${selectedEntry.strategyName}”`,
        linesLabel: `lines ${selectedEntry.startLine + 1}–${selectedEntry.endLine + 1}`,
      };
    }
    return null;
  }, [selection, selectedEntry, song, editingEntryId, strategyName]);

  // What the stage displays, per the display-amount setting, plus the
  // song start time of every displayed line — the word timings are the
  // stage's clock: each line's animation runs from its own start. A
  // selection preview wins over everything: exactly the selected
  // range, nothing of the surrounding block.
  const stageInfo = useMemo<{
    text: string;
    starts: number[] | null;
    windows: LineWindow[] | null;
  }>(() => {
    if (mode !== "playbook")
      return { text: selectionContext?.text ?? text, starts: null, windows: null };
    // An entry's displayed lines with their sung windows; the first
    // and last lines may be sliced mid-line by the entry's char
    // offsets, and their windows slice with them.
    const entryInfo = (entry: PlaybookEntry) => {
      const lines = song.lines.slice(entry.startLine, entry.endLine + 1);
      return {
        text: entryRangeText(song, entry),
        starts: lines.map((l, i) => (i === 0 ? entry.start : l.start)),
        windows: lines.map((l, i) =>
          lineWindow(
            l,
            i === 0 ? (entry.startChar ?? 0) : 0,
            i === lines.length - 1 ? entry.endChar : undefined,
          ),
        ),
      };
    };
    if (previewEntry) return entryInfo(previewEntry);
    // Blank slate: before the song's first line begins (playhead at 0
    // after a restart, or scrubbed into the intro) the stage is empty —
    // no line is shown early and no previous frame lingers. The first
    // line appears only when its own start time arrives.
    if (curLine < 0) return { text: "", starts: [], windows: [] };
    if (displayAmount === "section") {
      if (activeEntry) return entryInfo(activeEntry);
      const cur = song.lines[curLine];
      return cur
        ? { text: cur.text, starts: [cur.start], windows: [lineWindow(cur)] }
        : { text: "", starts: [], windows: [] };
    }
    if (displayAmount === "phrase")
      return {
        text: phraseLines.map((l) => l.text).join("\n"),
        starts: phraseLines.map((l) => l.start),
        windows: phraseLines.map((l) => lineWindow(l)),
      };
    if (displayAmount === "scene") {
      // A scene is a run of consecutive lines shown together. Inside
      // a section, scenes are chunked within that section's own line
      // range under that section's own caps — its max lines per scene
      // (inheriting the global default when unset) and its word
      // budget (no cap when unset) — so one section's settings never
      // change another section's scenes. Outside any section, scenes
      // are the global fixed runs of N lines: scene 1 is lines
      // 1..N, scene 2 is N+1..2N, and the stage shows the scene
      // containing the sung line, all its lines together, auto-fit.
      const covering = entryCoveringLine(entries, curLine);
      if (covering) {
        const idxs = sectionSceneFor(
          song,
          covering,
          curLine,
          covering.maxLinesPerScene ?? displayLines,
          covering.wordBudget,
        );
        const slice = idxs
          .map((li) => song.lines[li])
          .filter((l): l is SongLine => !!l);
        return {
          text: slice.map((l) => l.text).join("\n"),
          starts: slice.map((l) => l.start),
          windows: slice.map((l) => lineWindow(l)),
        };
      }
      const n = Math.max(1, displayLines);
      const from = Math.floor(curLine / n) * n;
      const slice = song.lines.slice(from, from + n);
      return {
        text: slice.map((l) => l.text).join("\n"),
        starts: slice.map((l) => l.start),
        windows: slice.map((l) => lineWindow(l)),
      };
    }
    const cur = song.lines[curLine];
    return cur
      ? { text: cur.text, starts: [cur.start], windows: [lineWindow(cur)] }
      : { text: "", starts: [], windows: [] };
  }, [
    mode,
    text,
    selectionContext,
    previewEntry,
    displayAmount,
    displayLines,
    activeEntry,
    entries,
    phraseLines,
    song,
    curLine,
  ]);
  const stageText = stageInfo.text;
  const model = useMemo(() => buildModel(stageText), [stageText]);
  const stageSpec = mode === "playbook" ? (stageEntry?.spec ?? EMPTY_SPEC) : spec;
  // The on-stage section's own presentation settings: its layout
  // (inheriting the ordinary "line" rendering when unset) and its
  // duration-mode override (inheriting each move's own mode when
  // unset). Other sections' settings never reach the stage.
  const stageLayout: SectionLayout =
    mode === "playbook" ? (stageEntry?.layout ?? "line") : "line";
  const stageDurationOverride =
    mode === "playbook" ? stageEntry?.durationModeOverride : undefined;

  const counts = useMemo<Record<Granularity, number>>(() => {
    let chars = 0;
    let words = 0;
    for (const line of model) {
      words += line.words.length;
      for (const w of line.words) chars += w.chars.length;
    }
    return { char: Math.max(1, chars), word: Math.max(1, words), line: Math.max(1, model.length), block: 1 };
  }, [model]);
  const stratDuration = useMemo(() => strategyDuration(spec), [spec]);
  const duration = mode === "playbook" ? song.duration : stratDuration;

  // -- fixed stage height ----------------------------------------------------
  // Precalculated from the content (line count × font size × line height
  // + padding) so the stage never grows or shifts the page while a
  // cascade plays. In playbook mode it is sized for the song's tallest
  // phrase, so it stays fixed for the whole song.
  const stageBoxRef = useRef<HTMLDivElement | null>(null);
  const [stageFontPx, setStageFontPx] = useState(40);
  const [stageWidth, setStageWidth] = useState(0);
  useEffect(() => {
    const el = stageBoxRef.current;
    if (!el) return;
    const update = () => {
      setStageFontPx(Math.min(56, Math.max(30, el.clientWidth * 0.072)));
      setStageWidth(el.clientWidth);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const maxPhraseLines = useMemo(() => {
    const byPhrase = new Map<number, number>();
    for (const l of song.lines)
      byPhrase.set(l.phrase, (byPhrase.get(l.phrase) ?? 0) + 1);
    return Math.max(1, ...byPhrase.values());
  }, [song]);
  const maxEntryLines = useMemo(
    () =>
      Math.max(1, ...entries.map((e) => e.endLine - e.startLine + 1)),
    [entries],
  );
  // The tallest scene any section can put on stage under its own
  // max-lines cap (or the global default where a section inherits).
  const maxSceneLines = useMemo(
    () =>
      Math.max(
        1,
        displayLines,
        ...entries.map((e) =>
          Math.min(
            e.maxLinesPerScene ?? displayLines,
            e.endLine - e.startLine + 1,
          ),
        ),
      ),
    [entries, displayLines],
  );
  // The fixed height follows the display-amount setting: sized for the
  // most lines that setting can put on stage, so it never shifts the
  // page while a song plays.
  const stageLineCount =
    mode !== "playbook"
      ? Math.max(1, model.length)
      : previewEntry
        ? previewEntry.endLine - previewEntry.startLine + 1
        : displayAmount === "phrase"
          ? Math.min(6, maxPhraseLines)
          : displayAmount === "section"
            ? maxEntryLines
            : displayAmount === "scene"
              ? maxSceneLines
              : 1;
  const stageHeight = Math.round(stageLineCount * stageFontPx * 1.25 + 96);

  // -- fit-to-stage font size ------------------------------------------------
  // The base size above is only a ceiling: a long line at 56px runs far
  // past the stage and wraps/clips. Like the Python renderer's auto-fit,
  // measure the displayed lines (canvas, same weight/family as the
  // stage) and scale the font down so the longest line fits the stage
  // width on one line. The stage height stays sized from the base size,
  // so the box never changes size as lines come and go.
  const fitFontPx = useMemo(() => {
    if (!stageWidth) return stageFontPx;
    const padX = stageWidth >= 640 ? 64 : 32; // stage px-4 / sm:px-8
    const avail = Math.max(80, stageWidth - padX - 8);
    const BASE = 100;
    let maxW = 0;
    try {
      const ctx = document.createElement("canvas").getContext("2d");
      if (ctx) {
        ctx.font = `800 ${BASE}px system-ui, -apple-system, "Segoe UI", sans-serif`;
        try {
          // tracking-tight on the stage text: -0.025em
          (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing =
            `${-0.025 * BASE}px`;
        } catch {
          // older canvas: the safety margin below covers it
        }
        for (const line of stageText.split("\n")) {
          const w = ctx.measureText(line).width;
          if (w > maxW) maxW = w;
        }
      }
    } catch {
      // measurement unavailable: fall back to the base size
    }
    if (maxW <= 0) return stageFontPx;
    const fit = (BASE * avail) / maxW;
    return Math.max(10, Math.min(stageFontPx, fit));
  }, [stageText, stageWidth, stageFontPx]);

  const elRefs = useRef(new Map<string, HTMLElement>());
  const lastText = useRef(new Map<string, string>());
  // Condition-link runtime state: per link, whether the condition was
  // true on the previous frame and the master time it last fired.
  // Cleared whenever the stage resets (restart, loop wrap, load) and
  // whenever the spec's link set changes (fingerprint below).
  const condStateRef = useRef(
    new Map<string, { wasTrue: boolean; firedAt: number | null; lastT: number }>(),
  );
  const condFingerprintRef = useRef("");
  const timeRef = useRef(0);
  const scrubRef = useRef<HTMLInputElement | null>(null);
  const clockRef = useRef<HTMLSpanElement | null>(null);
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const loopRef = useRef(loop);
  loopRef.current = loop;
  const loopRangeRef = useRef<{ start: number; end: number } | null>(null);
  loopRangeRef.current = loopTarget
    ? { start: loopTarget.start, end: loopTarget.end }
    : null;
  const durationRef = useRef(duration);
  durationRef.current = duration;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const songRef = useRef(song);
  songRef.current = song;
  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const phraseRef = useRef(-1);
  const curLineRef = useRef(-1);
  const activeEntryRef = useRef<string | null>(null);
  const playingRef = useRef(playing);
  playingRef.current = playing;

  // -- YouTube song audio ----------------------------------------------------
  // The hidden player's lifecycle: created lazily the first time a
  // playbook song with a video is shown, then re-cued per song. While
  // it reports PLAYING/BUFFERING, the playback tick reads its current
  // time as the playhead; otherwise the playground's own clock runs
  // (autoplay blocks, songs without a video, API failures).
  const ytMountRef = useRef<HTMLDivElement | null>(null);
  const ytPlayerRef = useRef<YtPlayer | null>(null);
  const ytReadyRef = useRef(false);
  const ytStateRef = useRef(-1);
  const ytVideoRef = useRef<string | null>(null);
  const ytSeekGuardRef = useRef<{ t: number; at: number }>({ t: -1, at: 0 });
  const [audioStatus, setAudioStatus] = useState<
    "off" | "loading" | "ready" | "error"
  >("off");

  const ytSeek = useCallback((t: number) => {
    if (!ytReadyRef.current || modeRef.current !== "playbook") return;
    if (ytVideoRef.current !== (songRef.current.youtubeId ?? null)) return;
    // A loop wrap can ask for the same seek several frames in a row
    // while the player catches up; one is enough.
    const now = performance.now();
    const g = ytSeekGuardRef.current;
    if (Math.abs(g.t - t) < 0.01 && now - g.at < 700) return;
    ytSeekGuardRef.current = { t, at: now };
    try {
      ytPlayerRef.current?.seekTo(Math.max(0, t), true);
    } catch {
      // player torn down mid-call: the silent clock carries on
    }
  }, []);

  const ytDriveClock = useCallback(
    () =>
      ytReadyRef.current &&
      ytVideoRef.current !== null &&
      ytVideoRef.current === (songRef.current.youtubeId ?? null) &&
      (ytStateRef.current === YT_PLAYING || ytStateRef.current === YT_BUFFERING),
    [],
  );

  // -- uploaded-audio clock (service songs) ----------------------------------
  // A service song has no YouTube video: its audio plays from a hidden
  // <audio> element pointed at the service, and — like the YouTube
  // player — while it plays, its current time IS the playhead, so the
  // stage and the song can't drift apart. Otherwise the silent clock
  // runs, exactly as for catalog songs without a video.
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const audioSrcRef = useRef<string | null>(null);
  const audioDriveClock = useCallback(
    () =>
      audioSrcRef.current !== null &&
      audioSrcRef.current === (songRef.current.audioUrl ?? null) &&
      !!audioElRef.current &&
      !audioElRef.current.paused &&
      audioElRef.current.readyState >= 2,
    [],
  );
  const audioSeek = useCallback((t: number) => {
    const el = audioElRef.current;
    if (
      !el ||
      audioSrcRef.current !== (songRef.current.audioUrl ?? null)
    )
      return;
    try {
      el.currentTime = Math.max(0, t);
    } catch {
      // element not ready: the silent clock carries on
    }
  }, []);

  // Create the player once; re-cue it when the song changes.
  useEffect(() => {
    const vid = song.youtubeId;
    if (ytPlayerRef.current) {
      if (!vid) {
        // This song has no video: make sure a previous song's audio
        // can never sound under it.
        try {
          ytPlayerRef.current.pauseVideo();
        } catch {
          // dead player: nothing to silence
        }
        setAudioStatus("off");
        return;
      }
      if (ytVideoRef.current !== vid) {
        ytVideoRef.current = vid;
        try {
          if (playingRef.current && modeRef.current === "playbook")
            ytPlayerRef.current.loadVideoById(vid);
          else ytPlayerRef.current.cueVideoById(vid);
        } catch {
          // dead player: fall through and let the status read silent
        }
      }
      return;
    }
    if (mode !== "playbook") return;
    if (!vid) {
      setAudioStatus("off");
      return;
    }
    let cancelled = false;
    setAudioStatus("loading");
    void loadYouTubeApi().then((ok) => {
      if (cancelled) return;
      const mount = ytMountRef.current;
      if (!ok || !mount || !window.YT?.Player) {
        setAudioStatus("error");
        return;
      }
      ytVideoRef.current = vid;
      try {
        ytPlayerRef.current = new window.YT.Player(mount, {
          width: "2",
          height: "2",
          videoId: vid,
          playerVars: {
            autoplay: 0,
            controls: 0,
            disablekb: 1,
            fs: 0,
            modestbranding: 1,
            playsinline: 1,
            rel: 0,
            iv_load_policy: 3,
          },
          events: {
            onReady: () => {
              ytReadyRef.current = true;
              setAudioStatus("ready");
              const p = ytPlayerRef.current;
              if (p && playingRef.current && modeRef.current === "playbook") {
                try {
                  p.setPlaybackRate(speedRef.current);
                  p.seekTo(Math.max(0, timeRef.current), true);
                  p.playVideo();
                } catch {
                  // blocked autoplay: the silent clock runs until the
                  // user presses play, which calls playVideo directly
                }
              }
            },
            onStateChange: (e: { data: number }) => {
              ytStateRef.current = e.data;
              if (e.data === YT_ENDED && modeRef.current === "playbook") {
                const lr = loopRangeRef.current;
                if (lr || loopRef.current) {
                  const t0 = lr ? lr.start : 0;
                  timeRef.current = t0;
                  try {
                    ytPlayerRef.current?.seekTo(t0, true);
                    ytPlayerRef.current?.playVideo();
                  } catch {
                    // silent clock carries the loop instead
                  }
                } else {
                  setPlaying(false);
                }
              }
            },
            onError: () => setAudioStatus("error"),
          },
        });
      } catch {
        setAudioStatus("error");
      }
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, songId]);

  // Point the hidden audio element at the current song's upload, or
  // silence it when the song has no upload audio. The YouTube effect
  // above owns audioStatus for video songs; this one only touches the
  // status for upload-audio songs, so the two never clobber each other.
  useEffect(() => {
    const el = audioElRef.current;
    if (!el) return;
    const url = song.audioUrl ?? null;
    if (url && audioSrcRef.current !== url) {
      audioSrcRef.current = url;
      setAudioStatus("loading");
      el.src = url;
      el.load();
      try {
        el.playbackRate = speedRef.current;
      } catch {
        // not ready yet: the rate applies on play
      }
    } else if (!url && audioSrcRef.current !== null) {
      audioSrcRef.current = null;
      try {
        el.pause();
      } catch {
        // already gone
      }
      el.removeAttribute("src");
      el.load();
      if (!song.youtubeId) setAudioStatus("off");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [song.audioUrl]);

  // Upload-audio status from the element itself: loading while the
  // upload streams in, ready when it can play, error when it can't.
  useEffect(() => {
    const el = audioElRef.current;
    if (!el) return;
    const onCanPlay = () => {
      if (audioSrcRef.current) setAudioStatus("ready");
    };
    const onError = () => {
      if (audioSrcRef.current) setAudioStatus("error");
    };
    const onLoadStart = () => {
      if (audioSrcRef.current) setAudioStatus("loading");
    };
    el.addEventListener("canplay", onCanPlay);
    el.addEventListener("error", onError);
    el.addEventListener("loadstart", onLoadStart);
    return () => {
      el.removeEventListener("canplay", onCanPlay);
      el.removeEventListener("error", onError);
      el.removeEventListener("loadstart", onLoadStart);
    };
  }, []);

  // Transport intent drives the players: play/pause follow the
  // playground's state, and leaving playbook mode silences them.
  useEffect(() => {
    const p = ytPlayerRef.current;
    if (p && ytReadyRef.current) {
      try {
        if (
          mode !== "playbook" ||
          ytVideoRef.current !== (songRef.current.youtubeId ?? null)
        )
          p.pauseVideo();
        else if (playing) {
          p.setPlaybackRate(speedRef.current);
          p.playVideo();
        } else p.pauseVideo();
      } catch {
        // player not actually ready: ignore, state stays consistent
      }
    }
    // Uploaded audio follows the same transport intent. A rejected
    // play() is an autoplay block — the silent clock runs until the
    // user presses play, same as the YouTube path.
    const el = audioElRef.current;
    if (
      el &&
      audioSrcRef.current !== null &&
      audioSrcRef.current === (songRef.current.audioUrl ?? null)
    ) {
      try {
        if (mode !== "playbook") el.pause();
        else if (playing) {
          el.playbackRate = speedRef.current;
          void el.play().catch(() => undefined);
        } else el.pause();
      } catch {
        // element gone: ignore
      }
    }
  }, [playing, mode]);

  useEffect(() => {
    if (ytReadyRef.current) {
      try {
        ytPlayerRef.current?.setPlaybackRate(speed);
      } catch {
        // no player: the rate applies when it is created
      }
    }
    const el = audioElRef.current;
    if (el) {
      try {
        el.playbackRate = speed;
      } catch {
        // element gone: ignore
      }
    }
  }, [speed]);

  const registerRef = (key: string) => (el: HTMLElement | null) => {
    if (el) elRefs.current.set(key, el);
    else elRefs.current.delete(key);
  };

  // A loop wrap starts from a clean, visible slate: clear every inline
  // style the engine wrote during the pass that just finished (an
  // end-state transform or opacity left on a span React reuses for the
  // next line) and forget content swaps, so the new pass's first frame
  // is evaluated from the elements' natural state — the text is never
  // stranded off-frame or at zero opacity after a wrap.
  const resetStageStyles = useCallback(() => {
    for (const el of elRefs.current.values()) {
      el.style.transform = "";
      el.style.opacity = "";
      el.style.color = "";
      el.style.filter = "";
      el.style.letterSpacing = "";
      el.style.visibility = "";
    }
    lastText.current.clear();
    // A reset starts a new scope: condition links re-arm, so a
    // condition that's already true at the scope's start fires again
    // immediately, once.
    condStateRef.current.clear();
  }, []);

  // Blank slate, applied synchronously: every rendered element is
  // hidden and every prim state the engine wrote is reset, so the
  // viewport is empty from the moment this runs — not from whenever
  // the next line's time arrives. The engine's next evaluate paints
  // fresh content (its write path clears the visibility flag); while
  // the playhead sits before the first line, evaluate keeps the stage
  // blank instead of repainting.
  const clearStageViewport = useCallback(() => {
    resetStageStyles();
    for (const [key, el] of elRefs.current) {
      el.style.opacity = "0";
      el.style.visibility = "hidden";
      if (key.startsWith("spawn-")) el.style.display = "none";
    }
    lastText.current.clear();
  }, [resetStageStyles]);

  // -- the engine ------------------------------------------------------------
  // Evaluates one strategy spec against one stage model at master
  // time t. In playbook mode the master clock is the song's word
  // timings: opts.lineStarts gives each model line's sung start, and
  // every element animates on its own line's clock (the section's
  // strategy re-triggers per line). opts.lineWindows gives each
  // displayed line's and word's sung window: an element with a window
  // animates from its own sung start — stretch moves run across the
  // window, fixed moves run their authored seconds from its start —
  // instead of a uniform stagger spread. opts.baseStart is the
  // section clock spawn directives run on; opts.focus is the model
  // line the block-level clock follows. Without opts (strategy mode)
  // there is one clock, starting at 0.
  const evaluateStage = (
    specArg: StrategySpec,
    modelArg: StageLine[],
    t: number,
    opts?: {
      lineStarts?: number[] | null;
      lineWindows?: LineWindow[] | null;
      baseStart?: number;
      focus?: number;
      // The on-stage section's duration-mode override: when set,
      // every move in the section reads its duration this way;
      // when unset, each move keeps its own mode.
      durationModeOverride?: "stretch" | "fixed";
    },
  ) => {
    const refs = elRefs.current;
    const starts = resolveStarts(specArg);
    const lineStarts = opts?.lineStarts ?? null;
    const lineWindows = opts?.lineWindows ?? null;
    const baseStart = opts?.baseStart ?? 0;
    const focusLine = opts?.focus ?? 0;
    const durationModeOverride = opts?.durationModeOverride;
    const acc = new Map<string, Acc>();
    const get = (key: string): Acc => {
      let a = acc.get(key);
      if (!a) {
        a = freshAcc();
        acc.set(key, a);
      }
      return a;
    };

    const lineKeys = modelArg.map((l) => l.key);
    const wordKeys: string[] = [];
    const charKeys: string[] = [];
    for (const line of modelArg)
      for (const w of line.words) {
        wordKeys.push(w.key);
        for (const c of w.chars) charKeys.push(c.key);
      }

    const keysFor = (move: Move): string[] => {
      const target = move.target;
      if (target && target.kind !== "all") {
        switch (target.kind) {
          case "word":
            return wordKeys[target.index] ? [wordKeys[target.index]!] : [];
          case "line":
            return lineKeys[target.index] ? [lineKeys[target.index]!] : [];
          case "lineWord": {
            const w = modelArg[target.line]?.words[target.word];
            return w ? [w.key] : [];
          }
          case "char": {
            for (const line of modelArg)
              for (const w of line.words)
                if (w.gIndex === target.word) {
                  const c = w.chars[target.char];
                  return c ? [c.key] : [];
                }
            return [];
          }
          case "spawn":
            return [`spawn-${target.directive}`];
          case "group": {
            const g = specArg.groups.find((gr) => gr.id === target.group);
            if (!g) return [];
            const lineSet = new Set(g.lines);
            if (move.granularity === "block") return ["block"];
            if (move.granularity === "line")
              return lineKeys.filter((_, li) => lineSet.has(li));
            const out: string[] = [];
            modelArg.forEach((line, li) => {
              if (!lineSet.has(li)) return;
              for (const w of line.words) {
                if (move.granularity === "word") out.push(w.key);
                else for (const c of w.chars) out.push(c.key);
              }
            });
            return out;
          }
        }
      }
      return move.granularity === "block"
        ? ["block"]
        : move.granularity === "line"
          ? lineKeys
          : move.granularity === "word"
            ? wordKeys
            : charKeys;
    };

    // Content scopes: resolve an element key to the chars it covers and
    // the text they spell (words joined with spaces, so find/replace and
    // regex see natural text).
    const scopeFor = (key: string): { chars: StageChar[]; text: string } => {
      const wordsText = (words: StageWord[]) =>
        words.map((w) => w.chars.map((c) => c.orig).join("")).join(" ");
      if (key === "block") {
        const words = modelArg.flatMap((l) => l.words);
        return { chars: words.flatMap((w) => w.chars), text: wordsText(words) };
      }
      for (const line of modelArg) {
        if (line.key === key)
          return { chars: line.words.flatMap((w) => w.chars), text: wordsText(line.words) };
        for (const w of line.words) {
          if (w.key === key) return { chars: w.chars, text: wordsText([w]) };
          for (const c of w.chars)
            if (c.key === key) return { chars: [c], text: c.orig };
        }
      }
      return { chars: [], text: "" };
    };

    const transformText = (src: string, move: Move): string => {
      const mode = strParam(move, "mode", "upper");
      switch (mode) {
        case "upper":
          return src.toUpperCase();
        case "lower":
          return src.toLowerCase();
        case "swap":
          return strParam(move, "swapText", "");
        case "replace": {
          const find = strParam(move, "find", "");
          if (!find) return src;
          return src.split(find).join(strParam(move, "swapText", ""));
        }
        case "regex": {
          try {
            const re = new RegExp(
              strParam(move, "pattern", ""),
              strParam(move, "flags", "g") || "g",
            );
            return src.replace(re, strParam(move, "swapText", ""));
          } catch {
            return src;
          }
        }
        default:
          return src;
      }
    };

    // The transformed text mapped back onto a scope's chars: spaces in
    // the result are word boundaries, not chars, so they are skipped and
    // the remaining letters land positionally on the scope's chars.
    const newCharsFor = (key: string, move: Move): string[] =>
      [...transformText(scopeFor(key).text, move)].filter((ch) => ch !== " ");

    // content swaps are resolved after the main pass, per scope
    const contentState = new Map<string, { move: Move; e: number }>();

    // Each element animates on its own line's clock: its local time
    // is the master time minus its line's sung start (lineStarts), so
    // a section's strategy re-triggers for every line as that line's
    // time arrives. Spawn-addressed elements run on the section clock
    // (baseStart); the block follows the focus line's clock. A move's
    // start is expressed per line frame through startFor.
    const lineOfKey = new Map<string, number>();
    modelArg.forEach((line, li) => {
      lineOfKey.set(line.key, li);
      for (const w of line.words) {
        lineOfKey.set(w.key, li);
        for (const c of w.chars) lineOfKey.set(c.key, li);
      }
    });
    const clockFor = (lineIdx: number): number => {
      if (lineIdx === -2) return baseStart;
      if (lineIdx < 0) return clockFor(focusLine);
      return lineStarts ? (lineStarts[lineIdx] ?? baseStart) : baseStart;
    };
    // Sung windows per element key (absolute master time). A word's
    // window is its real sung start/end; a char's window is its
    // proportional slice of its word's window; a line's window is the
    // line's; the block follows the focus line's. Spawned units have
    // no sung window — they run on the section clock as before.
    const wordWin = new Map<string, { s: number; e: number }>();
    const charWin = new Map<string, { s: number; e: number }>();
    const lineWin = new Map<string, { s: number; e: number }>();
    if (lineWindows) {
      modelArg.forEach((line, li) => {
        const lw = lineWindows[li];
        if (!lw) return;
        lineWin.set(line.key, { s: lw.start, e: lw.end });
        line.words.forEach((w, wi) => {
          const ww = lw.words[wi];
          if (!ww) return;
          wordWin.set(w.key, ww);
          const n = Math.max(1, w.chars.length);
          w.chars.forEach((c, ci) => {
            charWin.set(c.key, {
              s: ww.s + ((ww.e - ww.s) * ci) / n,
              e: ww.s + ((ww.e - ww.s) * (ci + 1)) / n,
            });
          });
        });
      });
    }
    const winFor = (key: string): { s: number; e: number } | null => {
      if (!lineWindows) return null;
      if (key === "block") {
        const f = lineWindows[focusLine] ?? lineWindows[0];
        return f ? { s: f.start, e: f.end } : null;
      }
      return wordWin.get(key) ?? charWin.get(key) ?? lineWin.get(key) ?? null;
    };
    // Condition-linked moves are held out of the first pass: their
    // start is the moment their condition fires, decided from the
    // values the first pass produced (see the condition pass below).
    const condLinks = specArg.links.filter((l) => l.condition);
    const condMoveIds = new Set(condLinks.map((l) => l.to));

    const applyMove = (
      move: Move,
      startFor: (lineIdx: number) => number,
      anchored = false,
    ) => {
      if (!move.enabled) return;
      const prog = (idx: number, count: number, key: string): number => {
        const li = key.startsWith("spawn-")
          ? -2
          : (lineOfKey.get(key) ?? -1);
        const frame = clockFor(li);
        const base = startFor(li);
        const win = winFor(key);
        if (win) {
          // The unit has a real sung timing: it animates from its own
          // sung start, not on a uniform stagger metronome. Stretch
          // runs the move across the unit's sung duration; fixed runs
          // the authored seconds from the sung start and then holds
          // (the hold runs to the unit's sung end and beyond, while
          // the unit is on stage). A condition-fired action is
          // anchored to its firing time instead of the sung start.
          const dur =
            (durationModeOverride ?? move.durationMode ?? "stretch") ===
            "stretch"
              ? Math.max(0.01, win.e - win.s)
              : Math.max(0.01, numVal(move.duration));
          const startAt = anchored ? base : base + (win.s - frame);
          return clamp01((t - frame - startAt) / dur);
        }
        return moveProgress(move, idx, count, t - frame, base);
      };
      if (move.prim === "kerning") {
        const pair = strParam(move, "pair", "av").slice(0, 2);
        if (pair.length < 2) return;
        const [first, second] = [pair[0]!, pair[1]!];
        const target = move.target;
        if (target?.kind === "spawn") return;
        const scopeLines =
          target?.kind === "line"
            ? new Set([target.index])
            : target?.kind === "group"
              ? new Set(
                  specArg.groups.find((g) => g.id === target.group)?.lines ?? [],
                )
              : null;
        const scopeWord =
          target?.kind === "word"
            ? target.index
            : target?.kind === "char"
              ? target.word
              : null;
        modelArg.forEach((line, li) => {
          if (scopeLines && !scopeLines.has(li)) return;
          for (const word of line.words) {
            if (scopeWord !== null && word.gIndex !== scopeWord) continue;
            word.chars.forEach((c, ci) => {
              const next = word.chars[ci + 1];
              if (c.orig !== first || !next || next.orig !== second) return;
              const idx =
                move.granularity === "char"
                  ? c.gIndex
                  : move.granularity === "word"
                    ? word.gIndex
                    : move.granularity === "line"
                      ? li
                      : 0;
              const count =
                move.granularity === "char"
                  ? charKeys.length
                  : move.granularity === "word"
                    ? wordKeys.length
                    : move.granularity === "line"
                      ? lineKeys.length
                      : 1;
              const e = ease(move.easing, prog(idx, count, c.key));
              get(c.key).spacing += lerp(
                numParam(move, "k0", 0),
                numParam(move, "k1", 0),
                e,
              );
            });
          }
        });
        return;
      }
      if (move.prim === "content") {
        const keys = keysFor(move);
        keys.forEach((key, i) => {
          const e = ease(move.easing, prog(i, keys.length, key));
          contentState.set(key, { move, e });
          // Diff morph: diff the scope's old text against the new and
          // animate only the chars that changed — a pop centered on the
          // swap point. Unchanged chars never move.
          if (strParam(move, "diff", "off") === "on" && !key.startsWith("spawn-")) {
            const { chars } = scopeFor(key);
            const newChars = newCharsFor(key, move);
            const swapAt = numParam(move, "swapAt", 0.5);
            const phase = clamp01((e - (swapAt - 0.18)) / 0.36);
            if (phase > 0 && phase < 1) {
              const bump = Math.sin(Math.PI * phase);
              chars.forEach((c, ci) => {
                if ((newChars[ci] ?? "") === c.orig) return;
                const a = get(c.key);
                a.sx *= 1 + 0.3 * bump;
                a.sy *= 1 + 0.3 * bump;
                a.opacity *= 1 - 0.5 * bump;
                a.ty += -6 * bump;
              });
            }
          }
        });
        return;
      }
      const targetKeys = keysFor(move);
      targetKeys.forEach((key, i) => {
        const e = ease(move.easing, prog(i, targetKeys.length, key));
        const a = get(key);
        switch (move.prim) {
          case "position":
            a.tx += lerp(numParam(move, "x0", 0), numParam(move, "x1", 0), e);
            a.ty += lerp(numParam(move, "y0", 0), numParam(move, "y1", 0), e);
            break;
          case "scale":
            a.sx *= lerp(numParam(move, "sx0", 1), numParam(move, "sx1", 1), e);
            a.sy *= lerp(numParam(move, "sy0", 1), numParam(move, "sy1", 1), e);
            break;
          case "rotation":
            a.rot += lerp(numParam(move, "a0", 0), numParam(move, "a1", 0), e);
            a.origin = `${numParam(move, "pivotX", 50)}% ${numParam(move, "pivotY", 50)}%`;
            break;
          case "opacity":
            a.opacity *= lerp(numParam(move, "o0", 1), numParam(move, "o1", 1), e);
            break;
          case "color":
            a.color = lerpColor(
              strParam(move, "c0", "#22d3ee"),
              strParam(move, "c1", "#e8e9ea"),
              e,
            );
            break;
          case "blur":
            a.blur += lerp(numParam(move, "b0", 0), numParam(move, "b1", 0), e);
            break;
          case "tracking":
            a.spacing += lerp(numParam(move, "t0", 0), numParam(move, "t1", 0), e);
            break;
          case "skew":
            a.skewX += lerp(numParam(move, "kx0", 0), numParam(move, "kx1", 0), e);
            a.skewY += lerp(numParam(move, "ky0", 0), numParam(move, "ky1", 0), e);
            break;
          default:
            break;
        }
      });
    };

    // First pass: every move that isn't condition-linked, on its
    // authored (chain-link-resolved) start, in each element's own
    // line clock.
    for (const move of specArg.moves) {
      if (condMoveIds.has(move.id)) continue;
      const s0 = starts.get(move.id) ?? numVal(move.start);
      applyMove(move, () => s0);
    }

    // -- condition links ------------------------------------------------
    // Read the first pass's composed values for each link's unit,
    // fire the link on the transition to true (once per crossing —
    // never again while it stays true; a condition already true when
    // the scope begins fires on the first frame), then apply the
    // fired actions with their start at the firing time. Conditions
    // read first-pass values only, so a link's own action never
    // feeds its own trigger.
    const condDirStarts = new Map<string, number>();
    if (condLinks.length > 0) {
      const fp = JSON.stringify(specArg.links);
      if (condFingerprintRef.current !== fp) {
        condFingerprintRef.current = fp;
        condStateRef.current.clear();
      }
      const composeChain = (chain: Acc[]): Acc => {
        const out = freshAcc();
        for (const a of chain) {
          out.tx += a.tx;
          out.ty += a.ty;
          out.sx *= a.sx;
          out.sy *= a.sy;
          out.rot += a.rot;
          out.opacity *= a.opacity;
          out.blur += a.blur;
          out.spacing += a.spacing;
          if (a.origin) out.origin = a.origin;
          if (a.color) out.color = a.color;
        }
        return out;
      };
      // The ancestor chain (block → line → word → char) whose composed
      // values are what a unit actually renders with.
      const chainFor = (key: string): Acc[] => {
        const blockAcc = acc.get("block") ?? freshAcc();
        for (const line of modelArg) {
          const la = acc.get(line.key) ?? freshAcc();
          if (line.key === key) return [blockAcc, la];
          for (const w of line.words) {
            const wa = acc.get(w.key) ?? freshAcc();
            if (w.key === key) return [blockAcc, la, wa];
            for (const c of w.chars)
              if (c.key === key)
                return [blockAcc, la, wa, acc.get(c.key) ?? freshAcc()];
          }
        }
        return [acc.get(key) ?? freshAcc()];
      };
      // Sample at char level where the unit has chars: a word's
      // rendered state is its chars composed through the chain.
      const sampleKeys = (target: Target): string[] => {
        const charsOf = (words: StageWord[]): string[] =>
          words.flatMap((w) => w.chars.map((c) => c.key));
        switch (target.kind) {
          case "all":
            return charKeys.length > 0 ? charKeys : wordKeys;
          case "word": {
            for (const line of modelArg)
              for (const w of line.words)
                if (w.gIndex === target.index)
                  return w.chars.length > 0 ? charsOf([w]) : [w.key];
            return [];
          }
          case "line": {
            const line = modelArg[target.index];
            if (!line) return [];
            const cs = charsOf(line.words);
            return cs.length > 0 ? cs : [line.key];
          }
          case "lineWord": {
            const w = modelArg[target.line]?.words[target.word];
            if (!w) return [];
            return w.chars.length > 0 ? charsOf([w]) : [w.key];
          }
          case "char": {
            for (const line of modelArg)
              for (const w of line.words)
                if (w.gIndex === target.word) {
                  const c = w.chars[target.char];
                  return c ? [c.key] : [];
                }
            return [];
          }
          case "group": {
            const g = specArg.groups.find((gr) => gr.id === target.group);
            if (!g) return [];
            const lineSet = new Set(g.lines);
            const out: string[] = [];
            modelArg.forEach((line, li) => {
              if (lineSet.has(li)) out.push(...charsOf(line.words));
            });
            return out;
          }
          case "spawn":
            return [];
        }
      };
      const readAttr = (cond: LinkCondition): number | boolean => {
        if (cond.unit.kind === "spawn") {
          const d = specArg.directives.find(
            (x) => x.id === (cond.unit as { directive: string }).directive,
          );
          if (!d) return cond.attr === "visible" ? false : 0;
          const linkTo = condLinks.find((l) => l.to === d.id);
          const st = linkTo ? condStateRef.current.get(linkTo.id) : undefined;
          const dStart = linkTo
            ? st?.firedAt != null
              ? st.firedAt - baseStart + numVal(linkTo.offset)
              : Number.POSITIVE_INFINITY
            : numVal(d.start);
          const lt = t - baseStart - dStart;
          if (lt < 0 || lt >= numVal(d.lifetime))
            return cond.attr === "visible" ? false : 0;
          const a = acc.get(`spawn-${d.id}`) ?? freshAcc();
          const emitE = ease(d.easing, clamp01(lt / numVal(d.duration)));
          switch (cond.attr) {
            case "opacity":
              return a.opacity * emitE;
            case "visible":
              return a.opacity * emitE > 0.02;
            case "scale":
              return ((a.sx + a.sy) / 2) * (0.7 + 0.3 * emitE);
            case "rotation":
              return a.rot;
            case "x":
              return a.tx;
            case "y":
              return a.ty;
          }
        }
        const keys = sampleKeys(cond.unit);
        if (keys.length === 0)
          return cond.attr === "visible" ? false : cond.attr === "scale" ? 1 : 0;
        const vals = keys.map((k) => composeChain(chainFor(k)));
        const mean = (f: (a: Acc) => number) =>
          vals.reduce((sum, a) => sum + f(a), 0) / vals.length;
        switch (cond.attr) {
          case "opacity":
            return mean((a) => a.opacity);
          case "visible":
            return mean((a) => a.opacity) > 0.02;
          case "scale":
            return mean((a) => (a.sx + a.sy) / 2);
          case "rotation":
            return mean((a) => a.rot);
          case "x":
            return mean((a) => a.tx);
          case "y":
            return mean((a) => a.ty);
        }
      };
      const compareNum = (v: number, op: string, value: number): boolean => {
        switch (op) {
          case "==":
            return Math.abs(v - value) < 1e-9;
          case "!=":
            return Math.abs(v - value) >= 1e-9;
          case "<":
            return v < value;
          case "<=":
            return v <= value;
          case ">":
            return v > value;
          case ">=":
            return v >= value;
          default:
            return false;
        }
      };
      for (const link of condLinks) {
        const cond = link.condition!;
        let st = condStateRef.current.get(link.id);
        if (!st) {
          st = { wasTrue: false, firedAt: null, lastT: t };
          condStateRef.current.set(link.id, st);
        }
        // Time jumped backwards without a reset (a scrub): re-arm.
        if (t < st.lastT - 0.001) {
          st.wasTrue = false;
          st.firedAt = null;
        }
        st.lastT = t;
        const v = readAttr(cond);
        const truth =
          cond.attr === "visible"
            ? (v as boolean)
            : compareNum(v as number, cond.op, numVal(cond.value));
        if (truth && !st.wasTrue) st.firedAt = t;
        st.wasTrue = truth;
      }
      // Second pass: fired actions run from their firing time.
      const movesById = new Map(specArg.moves.map((m) => [m.id, m]));
      for (const link of condLinks) {
        const st = condStateRef.current.get(link.id);
        if (!st || st.firedAt === null) continue;
        const firedAt = st.firedAt;
        const move = movesById.get(link.to);
        if (move) {
          applyMove(
            move,
            (li) => firedAt - clockFor(li) + numVal(link.offset),
            true,
          );
        } else if (specArg.directives.some((d) => d.id === link.to)) {
          condDirStarts.set(link.to, firedAt - baseStart + numVal(link.offset));
        }
      }
    }

    // write styles for every structural element (acc value or defaults)
    const writeEl = (key: string) => {
      const el = refs.get(key);
      if (!el) return;
      const a = acc.get(key) ?? freshAcc();
      el.style.transform = `translate(${a.tx.toFixed(2)}px, ${a.ty.toFixed(2)}px) rotate(${a.rot.toFixed(2)}deg) scale(${a.sx.toFixed(3)}, ${a.sy.toFixed(3)}) skew(${a.skewX.toFixed(2)}deg, ${a.skewY.toFixed(2)}deg)`;
      el.style.transformOrigin = a.origin ?? "50% 50%";
      el.style.opacity = String(clamp01(a.opacity));
      el.style.visibility = "";
      el.style.color = a.color ?? "";
      el.style.filter = a.blur > 0.02 ? `blur(${a.blur.toFixed(2)}px)` : "";
      el.style.letterSpacing = a.spacing !== 0 ? `${a.spacing.toFixed(2)}px` : "";
    };
    writeEl("block");
    for (const k of lineKeys) writeEl(k);
    for (const k of wordKeys) writeEl(k);
    for (const k of charKeys) writeEl(k);

    // content swaps on stage text
    const desired = new Map<string, string>();
    for (const [key, { move, e }] of contentState) {
      if (key.startsWith("spawn-")) continue;
      const { chars } = scopeFor(key);
      const swapped = e >= numParam(move, "swapAt", 0.5);
      if (!swapped) {
        for (const c of chars) desired.set(c.key, c.orig);
        continue;
      }
      const newChars = newCharsFor(key, move);
      chars.forEach((c, ci) => desired.set(c.key, newChars[ci] ?? ""));
    }
    for (const line of modelArg)
      for (const word of line.words)
        for (const c of word.chars) {
          const want = desired.get(c.key) ?? c.orig;
          if (lastText.current.get(c.key) !== want) {
            const el = refs.get(c.key);
            if (el) el.textContent = want;
            lastText.current.set(c.key, want);
          }
        }

    // spawn directives: units added to the scene. A unit exists only
    // inside [start, start + lifetime); outside that window it is
    // removed from the stage (display: none). Inside, the emission
    // window ramps it in and any prims addressed to it apply on top.
    for (const d of specArg.directives) {
      const key = `spawn-${d.id}`;
      const el = refs.get(key);
      if (!el) continue;
      // Directives run on the section clock (baseStart). A
      // condition-linked directive exists only once its link has
      // fired; its start is the firing time in that frame.
      const condStart = condDirStarts.get(d.id);
      if (condStart === undefined && condLinks.some((l) => l.to === d.id)) {
        el.style.display = "none";
        continue;
      }
      const lt = t - baseStart - (condStart ?? numVal(d.start));
      if (lt < 0 || lt >= numVal(d.lifetime)) {
        el.style.display = "none";
        continue;
      }
      el.style.display = "";
      if (d.anchorWord !== undefined && stageBoxRef.current) {
        const anchorKey = wordKeys[d.anchorWord];
        const wEl = anchorKey ? refs.get(anchorKey) : undefined;
        if (wEl) {
          const box = stageBoxRef.current.getBoundingClientRect();
          const r = wEl.getBoundingClientRect();
          el.style.left = `${(r.left - box.left + r.width / 2 + numVal(d.anchorDx)).toFixed(1)}px`;
          el.style.top = `${(r.top - box.top + r.height / 2 + numVal(d.anchorDy)).toFixed(1)}px`;
        } else {
          el.style.left = `${numVal(d.x)}%`;
          el.style.top = `${numVal(d.y)}%`;
        }
      } else {
        el.style.left = `${numVal(d.x)}%`;
        el.style.top = `${numVal(d.y)}%`;
      }
      const emitE = ease(d.easing, clamp01(lt / numVal(d.duration)));
      const a = acc.get(key) ?? freshAcc();
      const ramp = 0.7 + 0.3 * emitE;
      el.style.transform = `translate(-50%, -50%) translate(${a.tx.toFixed(2)}px, ${a.ty.toFixed(2)}px) rotate(${a.rot.toFixed(2)}deg) scale(${(a.sx * ramp).toFixed(3)}, ${(a.sy * ramp).toFixed(3)}) skew(${a.skewX.toFixed(2)}deg, ${a.skewY.toFixed(2)}deg)`;
      el.style.transformOrigin = a.origin ?? "50% 50%";
      el.style.opacity = String(clamp01(a.opacity * emitE));
      el.style.visibility = "";
      el.style.color = a.color ?? d.color;
      el.style.filter = a.blur > 0.02 ? `blur(${a.blur.toFixed(2)}px)` : "";
      el.style.letterSpacing = a.spacing !== 0 ? `${a.spacing.toFixed(2)}px` : "";
      // content prim addressed to a text unit transforms its text
      const cs = contentState.get(key);
      if (cs && d.unit === "text") {
        const swapped = cs.e >= numParam(cs.move, "swapAt", 0.5);
        const want = swapped ? transformText(d.text, cs.move) : d.text;
        if (lastText.current.get(key) !== want) {
          el.textContent = want;
          lastText.current.set(key, want);
        }
      }
    }
  };

  const stageSpecRef = useRef(stageSpec);
  stageSpecRef.current = stageSpec;
  const stageDurationOverrideRef = useRef(stageDurationOverride);
  stageDurationOverrideRef.current = stageDurationOverride;
  const modelRef = useRef(model);
  modelRef.current = model;
  const activeEntryStartRef = useRef(0);
  activeEntryStartRef.current = stageEntry?.start ?? 0;
  const previewRef = useRef<{ start: number; end: number } | null>(null);
  previewRef.current = previewEntry
    ? { start: previewEntry.start, end: previewEntry.end }
    : null;

  const previewLocalRef = useRef(0);
  const stageBlankRef = useRef(false);
  const stageStartsRef = useRef<number[] | null>(null);
  stageStartsRef.current = stageInfo.starts;
  const stageWindowsRef = useRef<LineWindow[] | null>(null);
  stageWindowsRef.current = stageInfo.windows;
  // The model line the block clock follows at master time tt: the
  // last displayed line whose sung start has arrived.
  const focusFor = (tt: number, starts: number[] | null): number => {
    if (!starts || starts.length === 0) return 0;
    let f = 0;
    starts.forEach((s, i) => {
      if (s <= tt) f = i;
    });
    return f;
  };
  const evaluate = (t: number) => {
    if (modeRef.current === "playbook") {
      const pv = previewRef.current;
      if (pv) {
        stageBlankRef.current = false;
        // Selection preview: loop the strategy inside the selection's
        // own window, whatever the song playhead is doing. Each line
        // of the selection still animates from its own sung start
        // within the window.
        const win = Math.max(0.05, pv.end - pv.start);
        const local = (((t - pv.start) % win) + win) % win;
        // The preview's own loop wrapped: reset to the visible start
        // state before evaluating the new pass.
        if (local < previewLocalRef.current - 0.001) resetStageStyles();
        previewLocalRef.current = local;
        const master = pv.start + local;
        evaluateStage(stageSpecRef.current, modelRef.current, master, {
          lineStarts: stageStartsRef.current,
          lineWindows: stageWindowsRef.current,
          baseStart: pv.start,
          focus: focusFor(master, stageStartsRef.current),
          durationModeOverride: stageDurationOverrideRef.current,
        });
      } else if (curLineRef.current < 0) {
        // Before the first line's start time the stage stays blank:
        // clear it once and paint nothing until a line's time comes.
        if (!stageBlankRef.current) {
          stageBlankRef.current = true;
          clearStageViewport();
        }
      } else {
        stageBlankRef.current = false;
        // The word timings are the clock: the master time is the
        // song playhead, each displayed line's strategy clock starts
        // at that line's sung start, and directives run on the
        // section's clock. Clock and stage share the one timeline.
        evaluateStage(stageSpecRef.current, modelRef.current, t, {
          lineStarts: stageStartsRef.current,
          lineWindows: stageWindowsRef.current,
          baseStart: activeEntryStartRef.current,
          focus: focusFor(t, stageStartsRef.current),
          durationModeOverride: stageDurationOverrideRef.current,
        });
      }
    } else {
      evaluateStage(stageSpecRef.current, modelRef.current, t);
    }
  };
  const evaluateRef = useRef(evaluate);
  evaluateRef.current = evaluate;

  const syncTransport = () => {
    if (scrubRef.current) scrubRef.current.value = String(timeRef.current);
    if (clockRef.current) {
      clockRef.current.textContent =
        modeRef.current === "playbook"
          ? `${fmtClock(timeRef.current)} / ${fmtClock(durationRef.current)}`
          : `${timeRef.current.toFixed(2)}s / ${durationRef.current.toFixed(2)}s`;
    }
  };

  // In playbook mode, keep the displayed phrase and the active section in
  // sync with the playhead.
  const syncPlaybookAt = (t: number) => {
    const s = songRef.current;
    let li = -1;
    for (let i = 0; i < s.lines.length; i++) {
      if (s.lines[i]!.start <= t) li = i;
      else break;
    }
    const ph = li >= 0 ? s.lines[li]!.phrase : -1;
    if (ph !== phraseRef.current) {
      phraseRef.current = ph;
      setPhraseIdx(ph);
    }
    if (li !== curLineRef.current) {
      curLineRef.current = li;
      setCurLine(li);
    }
    const entry = entryAt(entriesRef.current, t);
    const eid = entry?.id ?? null;
    if (eid !== activeEntryRef.current) {
      activeEntryRef.current = eid;
      setActiveEntryId(eid);
    }
  };

  // playback loop
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      // Frame deltas are never negative on a monotonic clock; floor
      // at 0 so a clock-origin mismatch (rAF timestamp vs
      // performance.now in some embedded webviews) can't run the
      // playhead backwards.
      const dt = Math.max(0, (now - last) / 1000);
      last = now;
      // While the hidden YouTube player is actually playing, its
      // current time IS the playhead — the audio clock drives, so
      // stage and song can't drift apart. Otherwise (autoplay block,
      // no video for the song, API failure) the playground's own
      // clock integrates as before.
      let t = timeRef.current + dt * speedRef.current;
      if (modeRef.current === "playbook" && ytDriveClock()) {
        try {
          const pt = ytPlayerRef.current?.getCurrentTime();
          if (typeof pt === "number" && Number.isFinite(pt) && pt >= 0) t = pt;
        } catch {
          // player hiccup: keep the integrated clock this frame
        }
      } else if (modeRef.current === "playbook" && audioDriveClock()) {
        // Same deal for an upload's audio: while the <audio> element
        // plays, its current time IS the playhead.
        try {
          const at = audioElRef.current?.currentTime;
          if (typeof at === "number" && Number.isFinite(at) && at >= 0) t = at;
        } catch {
          // element hiccup: keep the integrated clock this frame
        }
      }
      let wrapped = false;
      // Section loop first: wrap the playhead back to the range's
      // start when it reaches the range's end, so the clock stays
      // inside the sections the stage is looping (and a range ending
      // at the song's end loops instead of stopping playback).
      const lr = loopRangeRef.current;
      if (lr && modeRef.current === "playbook" && t >= lr.end) {
        const win = Math.max(0.05, lr.end - lr.start);
        t = lr.start + ((t - lr.start) % win);
        wrapped = true;
      }
      if (t >= durationRef.current) {
        if (loopRef.current) {
          t = durationRef.current > 0 ? t % durationRef.current : 0;
          wrapped = true;
        } else {
          t = durationRef.current;
          setPlaying(false);
        }
      }
      // A wrap moves the audio with the playhead.
      if (wrapped) {
        ytSeek(t);
        audioSeek(t);
      }
      const prevLine = curLineRef.current;
      const prevEntry = activeEntryRef.current;
      timeRef.current = t;
      if (modeRef.current === "playbook") syncPlaybookAt(t);
      if (wrapped) {
        // A wrap lands on a start point: clear the stage to a blank
        // slate immediately. If the jump changed which line/section
        // is on stage, the React model is still the old one this
        // frame — don't repaint it; the re-render effect and the
        // next tick paint the fresh content, and the stage stays
        // blank until the content at the start time begins.
        clearStageViewport();
        const stale =
          modeRef.current === "playbook" &&
          !previewRef.current &&
          (curLineRef.current !== prevLine ||
            activeEntryRef.current !== prevEntry);
        if (!stale) evaluateRef.current(t);
      } else {
        evaluateRef.current(t);
      }
      syncTransport();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);

  // re-evaluate on any spec/text/song change (covers the paused state)
  useEffect(() => {
    if (mode === "playbook") syncPlaybookAt(timeRef.current);
    evaluateRef.current(timeRef.current);
    syncTransport();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spec, model, mode, entries, stageSpec]);

  const restart = () => {
    // With a section loop active, "restart" means the range's start.
    const lr = mode === "playbook" ? loopRangeRef.current : null;
    const t0 = lr ? lr.start : 0;
    const prevLine = curLineRef.current;
    const prevEntry = activeEntryRef.current;
    timeRef.current = t0;
    // Blank slate first: the viewport empties the moment Restart is
    // pressed. If the restart changes which line/section is on stage,
    // the React model is stale this frame — skip the repaint and let
    // the re-render paint the fresh content; before the first line's
    // start time, evaluate keeps the stage blank.
    clearStageViewport();
    if (mode === "playbook") syncPlaybookAt(t0);
    const stale =
      mode === "playbook" &&
      !previewEntry &&
      (curLineRef.current !== prevLine || activeEntryRef.current !== prevEntry);
    if (!stale) evaluateRef.current(t0);
    syncTransport();
    ytSeek(t0);
    setPlaying(true);
  };

  const scrub = (v: number) => {
    const prevLine = curLineRef.current;
    const prevEntry = activeEntryRef.current;
    timeRef.current = v;
    ytSeek(v);
    audioSeek(v);
    if (mode === "playbook") syncPlaybookAt(v);
    const stale =
      mode === "playbook" &&
      !previewEntry &&
      (curLineRef.current !== prevLine || activeEntryRef.current !== prevEntry);
    if (stale) clearStageViewport();
    else evaluateRef.current(v);
    syncTransport();
  };

  const seekTo = (t: number) => {
    scrub(Math.min(Math.max(0, t), durationRef.current));
  };

  const switchMode = (next: "strategy" | "playbook") => {
    setMode(next);
    setPreviewSel(false);
    // The loop range and the picked section are shared-model state,
    // not view state: both survive the switch, so a section marked
    // Looping in the playbook is still Looping when you come back,
    // and the strategy builder opens against the picked section.
    clearStageViewport();
    timeRef.current = 0;
    phraseRef.current = -1;
    setPhraseIdx(-1);
    activeEntryRef.current = null;
    setActiveEntryId(null);
  };

  // One view switch behind every switcher — the desktop pills and
  // the mobile hamburger drawer both call this, so the presentations
  // share one view state and cannot drift.
  const goToView = (v: ViewId) => {
    setDrawerOpen(false);
    if (v === "dsl") {
      setTab("dsl");
      return;
    }
    setTab(v);
    switchMode(v);
  };

  // Stage-only entry/exit. Entry snapshots the current view; exit
  // restores that snapshot directly (not via goToView/switchMode, so
  // leaving stage-only never resets the playhead or the stage — it
  // just brings back the view the user came from). Every entry and
  // exit path goes through these two, so the remembered view is
  // always the one from the moment stage-only was entered.
  const enterStageOnly = () => {
    setStageOnlyReturn({ tab, mode });
    setStageOnly(true);
    setDrawerOpen(false);
  };

  const exitStageOnly = () => {
    if (stageOnlyReturn) {
      setTab(stageOnlyReturn.tab);
      setMode(stageOnlyReturn.mode);
    }
    setStageOnly(false);
  };

  // Escape closes the drawer.
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen]);

  // -- drag-select over the song's timed text --------------------------------
  // Caret positions are (line index, char offset into that line's text).
  // A drag normalizes anchor/current into a range; snapping (on by
  // default) pulls both ends to word boundaries from the real word
  // timings, and holding Alt while dragging turns snapping off for a
  // free, character-level selection — FL Studio's snap toggle, per-drag.
  const normalizeRange = (
    a: { line: number; char: number },
    b: { line: number; char: number },
    free: boolean,
  ): TextSelection => {
    let [s, e] = [a, b];
    if (b.line < a.line || (b.line === a.line && b.char < a.char)) [s, e] = [b, a];
    let startChar = s.char;
    let endChar = e.char;
    if (!free) {
      const sl = songRef.current.lines[s.line];
      const el = songRef.current.lines[e.line];
      if (sl) startChar = snapCaret(sl, startChar, "start");
      if (el) endChar = snapCaret(el, endChar, "end");
    }
    return {
      startLine: s.line,
      startChar,
      endLine: e.line,
      endChar,
      free,
    };
  };

  const caretFromPoint = (
    clientX: number,
    clientY: number,
  ): { line: number; char: number } | null => {
    const el = document
      .elementFromPoint(clientX, clientY)
      ?.closest?.("[data-sel-line]") as HTMLElement | null;
    if (!el || el.dataset.selLine === undefined || el.dataset.selChar === undefined)
      return null;
    const line = Number(el.dataset.selLine);
    const charIdx = Number(el.dataset.selChar);
    const rect = el.getBoundingClientRect();
    const after = clientX > rect.left + rect.width / 2;
    return { line, char: charIdx + (after ? 1 : 0) };
  };

  const onLinesPointerDown = (e: ReactPointerEvent) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    const pos = caretFromPoint(e.clientX, e.clientY);
    if (!pos) return;
    e.preventDefault();
    dragRef.current = { line: pos.line, char: pos.char, moved: false };
    const free = e.altKey || !snapOn;
    setDragRange(normalizeRange(pos, pos, free));

    const onMove = (ev: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const cur = caretFromPoint(ev.clientX, ev.clientY);
      if (!cur) return;
      if (cur.line !== drag.line || cur.char !== drag.char) drag.moved = true;
      setDragRange(
        normalizeRange(drag, cur, ev.altKey || !snapOn),
      );
    };
    const onUp = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      const drag = dragRef.current;
      dragRef.current = null;
      setDragRange(null);
      if (!drag) return;
      if (!drag.moved) {
        // a plain click keeps the old behavior: play from that line
        const line = songRef.current.lines[drag.line];
        if (line) seekTo(line.start);
        return;
      }
      const cur = caretFromPoint(ev.clientX, ev.clientY) ?? {
        line: drag.line,
        char: drag.char,
      };
      const sel = normalizeRange(drag, cur, ev.altKey || !snapOn);
      if (
        sel.startLine === sel.endLine &&
        sel.endChar - sel.startChar < 1
      ) {
        const line = songRef.current.lines[sel.startLine];
        if (line) seekTo(line.start);
        return;
      }
      setSelection(sel);
      setFromLine(sel.startLine);
      setToLine(sel.endLine);
      setPreviewSel(true);
      setPbError(null);
      // The previewed selection becomes the loop target: move the
      // playhead to its start so the clock loops inside it too.
      setLoopRange(null);
      const firstLine = songRef.current.lines[sel.startLine];
      if (firstLine) seekTo(timeAtChar(firstLine, sel.startChar, "start"));
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  // Is a char inside the live drag range or the committed selection?
  const charSelected = (line: number, charIdx: number): boolean => {
    const r = dragRange ?? selection;
    if (!r) return false;
    if (line < r.startLine || line > r.endLine) return false;
    if (line === r.startLine && charIdx < r.startChar) return false;
    if (line === r.endLine && charIdx >= r.endChar) return false;
    return true;
  };

  // -- strategy editing ------------------------------------------------------
  const touch = () => setLoadedId(null);

  const updateMove = (id: string, patch: Partial<Move>) => {
    setSpec((s) => ({
      ...s,
      moves: s.moves.map((m) => (m.id === id ? { ...m, ...patch } : m)),
    }));
    touch();
  };

  const updateParam = (id: string, key: string, value: ParamValue) => {
    setSpec((s) => ({
      ...s,
      moves: s.moves.map((m) =>
        m.id === id ? { ...m, params: { ...m.params, [key]: value } } : m,
      ),
    }));
    touch();
  };

  const addMove = (prim: PrimId) => {
    const starts = resolveStarts(spec);
    const end = spec.moves.reduce(
      (accEnd, m) =>
        Math.max(accEnd, (starts.get(m.id) ?? numVal(m.start)) + numVal(m.duration)),
      0,
    );
    setSpec((s) => ({ ...s, moves: [...s.moves, newMove(prim, Math.round(end * 10) / 10)] }));
    touch();
  };

  const removeMove = (id: string) => {
    setSpec((s) => ({
      ...s,
      moves: s.moves.filter((m) => m.id !== id),
      links: s.links.filter((l) => l.from !== id && l.to !== id),
    }));
    touch();
  };

  const duplicateMove = (id: string) => {
    setSpec((s) => {
      const idx = s.moves.findIndex((m) => m.id === id);
      const src = s.moves[idx];
      if (!src) return s;
      const copy: Move = {
        ...src,
        id: `${src.id}-copy-${Date.now().toString(36)}`,
        params: { ...src.params },
        start: Math.round((numVal(src.start) + 0.3) * 100) / 100,
      };
      const moves = [...s.moves];
      moves.splice(idx + 1, 0, copy);
      return { ...s, moves };
    });
    touch();
  };

  const shiftMove = (id: string, dir: -1 | 1) => {
    setSpec((s) => {
      const idx = s.moves.findIndex((m) => m.id === id);
      const target = idx + dir;
      if (idx < 0 || target < 0 || target >= s.moves.length) return s;
      const moves = [...s.moves];
      const [m] = moves.splice(idx, 1);
      if (m) moves.splice(target, 0, m);
      return { ...s, moves };
    });
  };

  const setMoveLink = (moveId: string, fromId: string | null, offset: number) => {
    setSpec((s) => {
      const links = s.links.filter((l) => l.to !== moveId);
      if (fromId) links.push({ ...newLink(fromId, moveId), offset });
      return { ...s, links };
    });
    touch();
  };

  const removeConditionLink = (id: string) => {
    setSpec((s) => ({ ...s, links: s.links.filter((l) => l.id !== id) }));
    touch();
  };

  // The readable label of a condition link: `word[1].opacity >= 0.1`,
  // with group/spawn ids resolved to the names the DSL would use.
  const condLabel = (link: PrimLink): string => {
    const c: LinkCondition = link.condition!;
    let unit: string;
    if (c.unit.kind === "group") {
      const g = spec.groups.find((gr) => gr.id === (c.unit as { group: string }).group);
      unit = `group[${g ? g.name : (c.unit as { group: string }).group}]`;
    } else if (c.unit.kind === "spawn") {
      unit = `spawned[${(c.unit as { directive: string }).directive}]`;
    } else {
      unit = unitText(c.unit);
    }
    if (c.attr === "visible")
      return `${unit} is ${c.op === "is-not" ? "not " : ""}visible`;
    const attr =
      c.attr === "x" ? "position.x" : c.attr === "y" ? "position.y" : c.attr;
    return `${unit}.${attr} ${c.op} ${fmtNumValue(c.value)}`;
  };

  // -- directive editing -----------------------------------------------------
  const addDirective = () => {
    const end = spec.moves.reduce(
      (accEnd, m) => Math.max(accEnd, numVal(m.start) + numVal(m.duration)),
      0,
    );
    setSpec((s) => ({
      ...s,
      directives: [...s.directives, newDirective(Math.round(end * 10) / 10)],
    }));
    touch();
  };

  const updateDirective = (id: string, patch: Partial<SpawnDirective>) => {
    setSpec((s) => ({
      ...s,
      directives: s.directives.map((d) => (d.id === id ? { ...d, ...patch } : d)),
    }));
    touch();
  };

  const removeDirective = (id: string) => {
    setSpec((s) => ({
      ...s,
      directives: s.directives.filter((d) => d.id !== id),
      // Condition links that fired this directive, or read a property
      // of it, go with it.
      links: s.links.filter(
        (l) =>
          l.to !== id &&
          !(
            l.condition?.unit.kind === "spawn" &&
            l.condition.unit.directive === id
          ),
      ),
      moves: s.moves.map((m) =>
        m.target?.kind === "spawn" && m.target.directive === id
          ? { ...m, target: { kind: "all" } as Target }
          : m,
      ),
    }));
    touch();
  };

  // -- group editing ---------------------------------------------------------
  const addGroup = () => {
    setSpec((s) => ({ ...s, groups: [...s.groups, newGroup([0])] }));
    touch();
  };

  const updateGroup = (id: string, patch: Partial<TextGroup>) => {
    setSpec((s) => ({
      ...s,
      groups: s.groups.map((g) => (g.id === id ? { ...g, ...patch } : g)),
    }));
    touch();
  };

  const removeGroup = (id: string) => {
    setSpec((s) => ({
      ...s,
      groups: s.groups.filter((g) => g.id !== id),
      moves: s.moves.map((m) =>
        m.target?.kind === "group" && m.target.group === id
          ? { ...m, target: { kind: "all" } as Target }
          : m,
      ),
    }));
    touch();
  };

  const loadSpec = (next: StrategySpec, name: string, id: number | null) => {
    setSpec(structuredClone(next));
    setStrategyName(name);
    setLoadedId(id);
    setNotice(null);
    // The active visual tab now holds exactly this strategy: its
    // saved-state baseline moves with the load, so the tab reads
    // clean until the user edits from here.
    setVisTabs((ts) =>
      ts.map((t) =>
        t.id === activeVisTab
          ? {
              ...t,
              name,
              spec: structuredClone(next),
              loadedId: id,
              baseJson: JSON.stringify(next),
            }
          : t,
      ),
    );
    if (mode === "strategy") {
      timeRef.current = 0;
      setPlaying(true);
    }
  };

  // -- visual-editor tabs ----------------------------------------------------
  // Mirrors the IDE's tab model: each tab holds one strategy; the live
  // builder state is the active tab's working copy. Switching stashes
  // the live state into the outgoing tab and loads the incoming tab's
  // record — the same strategy, name, and saved-copy link throughout.
  const visTabDirty = (t: VisTab): boolean =>
    t.id === activeVisTab
      ? JSON.stringify(spec) !== t.baseJson
      : JSON.stringify(t.spec) !== t.baseJson;

  const switchVisTab = (id: string) => {
    if (id === activeVisTab) return;
    const target = visTabs.find((t) => t.id === id);
    if (!target) return;
    // Leaving a tab ends any playbook-section edit in flight: the
    // section keeps the spec as it stands (the write-back effect has
    // kept it current), and the incoming tab must not write into it.
    setEditingEntryId(null);
    setVisTabs((ts) =>
      ts.map((t) =>
        t.id === activeVisTab
          ? { ...t, name: strategyName, spec, loadedId }
          : t,
      ),
    );
    setActiveVisTab(id);
    setSpec(structuredClone(target.spec));
    setStrategyName(target.name);
    setLoadedId(target.loadedId);
    setNotice(null);
    setSaveError(null);
    if (mode === "strategy") {
      timeRef.current = 0;
      setPlaying(true);
    }
  };

  const openVisTab = (name: string, tabSpec: StrategySpec, id: number | null) => {
    // A strategy already open in a tab just gets focused — no
    // duplicate tabs for the same strategy, like the IDE workspace.
    const existing = visTabs.find(
      (t) =>
        (id !== null && t.loadedId === id) ||
        (id === null &&
          t.name === name &&
          JSON.stringify(t.spec) === JSON.stringify(tabSpec)),
    );
    if (existing) {
      switchVisTab(existing.id);
      return;
    }
    visTabSeqRef.current += 1;
    const newId = `vis-${visTabSeqRef.current}`;
    // Stash the live state into the outgoing tab before switching.
    setVisTabs((ts) => [
      ...ts.map((t) =>
        t.id === activeVisTab
          ? { ...t, name: strategyName, spec, loadedId }
          : t,
      ),
      {
        id: newId,
        name,
        spec: structuredClone(tabSpec),
        loadedId: id,
        baseJson: JSON.stringify(tabSpec),
      },
    ]);
    setEditingEntryId(null);
    setActiveVisTab(newId);
    setSpec(structuredClone(tabSpec));
    setStrategyName(name);
    setLoadedId(id);
    setNotice(null);
    setSaveError(null);
    if (mode === "strategy") {
      timeRef.current = 0;
      setPlaying(true);
    }
  };

  const newVisStrategyTab = () => {
    const names = new Set(visTabs.map((t) => t.name.trim().toLowerCase()));
    let name = "Untitled strategy";
    let n = 2;
    while (names.has(name.toLowerCase())) {
      name = `Untitled strategy ${n}`;
      n += 1;
    }
    openVisTab(name, emptySpec(), null);
  };

  const openPresetInVisTab = (preset: Preset) =>
    openVisTab(preset.name, preset.spec, null);

  const openSavedInVisTab = (row: SavedStrategy) => {
    try {
      openVisTab(row.name, normalizeSpec(JSON.parse(row.spec)), row.id);
    } catch {
      setNotice("That saved strategy's spec couldn't be read.");
    }
  };

  // Closing a visual tab: a tab with unsaved changes asks first (the
  // IDE rule); a clean tab just closes. The last tab never closes —
  // the strategy editor always has one strategy open.
  const closeVisTab = (id: string) => {
    setPendingCloseVisTab((p) => (p?.id === id ? null : p));
    if (visTabs.length <= 1) return;
    const idx = visTabs.findIndex((t) => t.id === id);
    const rest = visTabs.filter((t) => t.id !== id);
    setVisTabs(rest);
    if (activeVisTab === id) {
      const next = rest[Math.min(idx, rest.length - 1)] ?? rest[0]!;
      setActiveVisTab(next.id);
      setSpec(structuredClone(next.spec));
      setStrategyName(next.name);
      setLoadedId(next.loadedId);
      setEditingEntryId(null);
    }
  };

  const requestCloseVisTab = (id: string) => {
    const t = visTabs.find((x) => x.id === id);
    if (!t || visTabs.length <= 1) return;
    if (visTabDirty(t)) {
      setPendingCloseVisTab({
        id,
        label: id === activeVisTab ? strategyName || t.name : t.name,
      });
      return;
    }
    closeVisTab(id);
  };

  // While a playbook section is being edited, builder changes write back
  // into that section.
  useEffect(() => {
    if (!editingEntryId) return;
    setEntries((es) =>
      es.map((e) => (e.id === editingEntryId ? { ...e, spec } : e)),
    );
  }, [spec, editingEntryId]);

  // -- saved strategies ------------------------------------------------------
  const createMutation = useMutation({
    mutationFn: async () => await api.createStrategy({ name: strategyName, spec }),
    onSuccess: (res) => {
      setLoadedId(res.id);
      setSaveError(null);
      setVisTabs((ts) =>
        ts.map((t) =>
          t.id === activeVisTab
            ? {
                ...t,
                name: strategyName,
                spec,
                loadedId: res.id,
                baseJson: JSON.stringify(spec),
              }
            : t,
        ),
      );
      void queryClient.invalidateQueries({ queryKey: ["strategies"] });
    },
    onError: (err) => setSaveError(err.message),
  });

  const updateMutation = useMutation({
    mutationFn: async () =>
      await api.updateStrategy({ id: loadedId!, name: strategyName, spec }),
    onSuccess: () => {
      setSaveError(null);
      setVisTabs((ts) =>
        ts.map((t) =>
          t.id === activeVisTab
            ? { ...t, name: strategyName, spec, baseJson: JSON.stringify(spec) }
            : t,
        ),
      );
      void queryClient.invalidateQueries({ queryKey: ["strategies"] });
    },
    onError: (err) => setSaveError(err.message),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => await api.deleteStrategy({ id }),
    onSuccess: (_res, id) => {
      if (loadedId === id) setLoadedId(null);
      void queryClient.invalidateQueries({ queryKey: ["strategies"] });
    },
    onError: (err) => setNotice(err.message),
  });

  const saveNew = () => {
    if (!strategyName.trim()) {
      setSaveError("Give the strategy a name first.");
      return;
    }
    createMutation.mutate();
  };

  const loadSaved = (row: SavedStrategy) => {
    try {
      const parsed = normalizeSpec(JSON.parse(row.spec));
      loadSpec(parsed, row.name, row.id);
    } catch {
      setNotice("That saved strategy's spec couldn't be read.");
    }
  };

  // -- playbook editing ------------------------------------------------------
  const addEntry = () => {
    // Locked while a builder session runs: the builder is drafting
    // against the playbook as it stands.
    if (playbookLocked) return;
    const src = resolveSource(sourceKey);
    if (!src) {
      setPbError("That strategy source couldn't be loaded.");
      return;
    }
    const lo = Math.min(fromLine, toLine);
    const hi = Math.max(fromLine, toLine);
    // Sections partition the lines: refuse a range that reuses a line
    // already in a section, naming the conflicting section.
    const conflict = findLineOverlap(entries, lo, hi);
    if (conflict) {
      setPbError(
        `Lines ${lo + 1}–${hi + 1} overlap ${describeEntry(entries, conflict.entry)} — a line can only belong to one section. Pick lines that aren't in a section yet, or remove that section first.`,
      );
      return;
    }
    const entry = newEntry(src.name, src.spec, song, lo, hi);
    setEntries((es) => [...es, entry].sort((a, b) => a.start - b.start));
    setLoadedPlaybookId(null);
    setPbError(null);
  };

  const addEntryFromSelection = () => {
    if (playbookLocked) return;
    if (!selection) return;
    const src = resolveSource(sourceKey);
    if (!src) {
      setPbError("That strategy source couldn't be loaded.");
      return;
    }
    const conflict = findLineOverlap(
      entries,
      selection.startLine,
      selection.endLine,
    );
    if (conflict) {
      setPbError(
        `That selection overlaps ${describeEntry(entries, conflict.entry)} — a line can only belong to one section. Select lines that aren't in a section yet, or remove that section first.`,
      );
      return;
    }
    const entry = newEntry(
      src.name,
      src.spec,
      song,
      selection.startLine,
      selection.endLine,
      { startChar: selection.startChar, endChar: selection.endChar },
    );
    setEntries((es) => [...es, entry].sort((a, b) => a.start - b.start));
    setLoadedPlaybookId(null);
    setPbError(null);
    setPreviewSel(false);
  };

  const clearSelection = () => {
    setSelection(null);
    setSelectedEntryId(null);
    setDragRange(null);
    setPreviewSel(false);
  };

  // Starting a selection preview makes the selection the loop target
  // and moves the playhead to its start, so clock and stage loop
  // together from the first frame.
  const togglePreview = () => {
    if (previewSel) {
      setPreviewSel(false);
      return;
    }
    if (!selection) return;
    setPreviewSel(true);
    setLoopRange(null);
    const firstLine = song.lines[selection.startLine];
    if (firstLine) seekTo(timeAtChar(firstLine, selection.startChar, "start"));
  };

  // Loop a saved section — or a contiguous range of sections. First
  // click loops just that section; clicking another section's Loop
  // extends the loop to the whole contiguous range between them (in
  // list order — non-contiguous loops aren't offered). Clicking an
  // endpoint of a multi-section range shrinks it from that end;
  // clicking an interior section loops just it; clicking the sole
  // looped section stops the loop. The playhead jumps to the range's
  // start and loops inside it until the range is cleared or the
  // section-loop toggle is turned off.
  const startLoopRange = (a: string, b: string, seekEntry: PlaybookEntry) => {
    setLoopRange({ a, b });
    setSectionLoop(true);
    setPreviewSel(false);
    seekTo(seekEntry.start);
    setPlaying(true);
  };

  const toggleLoopEntry = (entry: PlaybookEntry) => {
    const idx = entries.findIndex((e) => e.id === entry.id);
    if (idx < 0) return;
    setSelectedEntryId(entry.id);
    if (!loopSlice) {
      startLoopRange(entry.id, entry.id, entry);
      return;
    }
    const { fromIdx, toIdx } = loopSlice;
    if (fromIdx === toIdx && idx === fromIdx) {
      setLoopRange(null);
      return;
    }
    if (idx >= fromIdx && idx <= toIdx) {
      if (idx === fromIdx && toIdx > fromIdx) {
        setLoopRange({
          a: entries[fromIdx + 1]!.id,
          b: entries[toIdx]!.id,
        });
      } else if (idx === toIdx && toIdx > fromIdx) {
        setLoopRange({
          a: entries[fromIdx]!.id,
          b: entries[toIdx - 1]!.id,
        });
      } else {
        startLoopRange(entry.id, entry.id, entry);
      }
      return;
    }
    const nlo = Math.min(fromIdx, idx);
    const nhi = Math.max(toIdx, idx);
    startLoopRange(entries[nlo]!.id, entries[nhi]!.id, entries[nlo]!);
  };

  // Apply the loop-range picker: loop from the picked section through
  // the picked section (order normalized — the range is the contiguous
  // slice between them either way).
  const applyLoopRangePicker = () => {
    if (entries.length === 0) return;
    const lo = Math.min(
      Math.max(0, Math.min(loopFromSel, entries.length - 1)),
      Math.max(0, Math.min(loopToSel, entries.length - 1)),
    );
    const hi = Math.max(
      Math.max(0, Math.min(loopFromSel, entries.length - 1)),
      Math.max(0, Math.min(loopToSel, entries.length - 1)),
    );
    setSelectedEntryId(entries[lo]!.id);
    startLoopRange(entries[lo]!.id, entries[hi]!.id, entries[lo]!);
  };

  const fillUnassignedPhrases = () => {
    if (playbookLocked) return;
    const src = resolveSource(sourceKey);
    if (!src) {
      setPbError("That strategy source couldn't be loaded.");
      return;
    }
    const phrases = new Map<number, { lo: number; hi: number }>();
    song.lines.forEach((l, i) => {
      const cur = phrases.get(l.phrase);
      if (!cur) phrases.set(l.phrase, { lo: i, hi: i });
      else cur.hi = i;
    });
    const additions: PlaybookEntry[] = [];
    for (const { lo, hi } of phrases.values()) {
      // A phrase is fillable only if none of its lines is already in a
      // section (sections partition the lines).
      const covered =
        findLineOverlap(entries, lo, hi) !== null ||
        findLineOverlap(additions, lo, hi) !== null;
      if (!covered) additions.push(newEntry(src.name, src.spec, song, lo, hi));
    }
    if (additions.length === 0) {
      setPbError("Every phrase already has a section.");
      return;
    }
    setEntries((es) => [...es, ...additions].sort((a, b) => a.start - b.start));
    setLoadedPlaybookId(null);
    setPbError(null);
  };

  // Per-section settings: patch one section's own settings in place.
  // The settings live on the entry itself, so they save with the
  // playbook, and changing one section never touches another.
  const updateEntrySettings = (
    id: string,
    patch: Partial<
      Pick<
        PlaybookEntry,
        "maxLinesPerScene" | "wordBudget" | "durationModeOverride" | "layout"
      >
    >,
  ) => {
    if (playbookLocked) return;
    setEntries((es) => es.map((e) => (e.id === id ? { ...e, ...patch } : e)));
    setLoadedPlaybookId(null);
  };

  // Reassign one section's strategy from its expanded settings: the
  // same sources the add-section form offers (builder / preset /
  // saved). If the section is open in the strategy builder, the
  // builder follows, so its write-back can't resurrect the old spec.
  const changeEntryStrategy = (entry: PlaybookEntry, key: string) => {
    if (playbookLocked) return;
    if (key === "__current__") return;
    const src = resolveSource(key);
    if (!src) {
      setPbError("That strategy source couldn't be loaded.");
      return;
    }
    setEntries((es) =>
      es.map((e) =>
        e.id === entry.id
          ? { ...e, strategyName: src.name, spec: structuredClone(src.spec) }
          : e,
      ),
    );
    if (editingEntryId === entry.id) {
      setSpec(structuredClone(src.spec));
      setStrategyName(src.name);
      setLoadedId(null);
    }
    setLoadedPlaybookId(null);
    setPbError(null);
  };

  const toggleExpandEntry = (id: string) => {
    setExpandedEntryIds((ids) =>
      ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id],
    );
  };

  const removeEntry = (id: string) => {
    if (playbookLocked) return;
    setEntries((es) => es.filter((e) => e.id !== id));
    setExpandedEntryIds((ids) => ids.filter((x) => x !== id));
    if (editingEntryId === id) setEditingEntryId(null);
    if (selectedEntryId === id) setSelectedEntryId(null);
    // Removing a range endpoint clears the loop; removing an interior
    // section just shrinks the slice between the surviving endpoints.
    if (loopRange && (loopRange.a === id || loopRange.b === id))
      setLoopRange(null);
    setLoadedPlaybookId(null);
  };

  const editEntry = (entry: PlaybookEntry) => {
    if (playbookLocked) return;
    setSpec(structuredClone(entry.spec));
    setStrategyName(entry.strategyName);
    setLoadedId(null);
    setEditingEntryId(entry.id);
    setSelectedEntryId(entry.id);
    // Surface the section's exact range as the selection so the lines
    // list shows what it covers, char offsets included.
    const last = song.lines[entry.endLine];
    setSelection({
      startLine: entry.startLine,
      startChar: entry.startChar ?? 0,
      endLine: entry.endLine,
      endChar: entry.endChar ?? (last ? last.text.length : 0),
      free: entry.startChar !== undefined || entry.endChar !== undefined,
    });
    setPreviewSel(false);
    seekTo(entry.start);
  };

  const changeSong = (id: string) => {
    setSongId(id);
    setEntries([]);
    setExpandedEntryIds([]);
    setLoadedPlaybookId(null);
    setEditingEntryId(null);
    setSelectedEntryId(null);
    setLoopRange(null);
    setSelection(null);
    setDragRange(null);
    setPreviewSel(false);
    setFromLine(0);
    setToLine(0);
    // A different song ends any builder session outright — the chat
    // was about the old song, and its draft doesn't apply here.
    endBuilderSessionAndClear();
    clearStageViewport();
    timeRef.current = 0;
    phraseRef.current = -1;
    setPhraseIdx(-1);
    curLineRef.current = -1;
    setCurLine(-1);
    activeEntryRef.current = null;
    setActiveEntryId(null);
  };

  // -- service job (?job=<id>) -------------------------------------------------
  // A fresh upload opens straight into the playbook composer: the
  // upload page links here with ?job=<id> once the timings are ready
  // (timeline stage 3), and by stage 5 you're already in here working.
  // The song loads from the service, not the build-time catalog. While
  // the alignment is still landing (409) this polls until the song is
  // ready; the composer shows what it's waiting on.
  const [jobSongState, setJobSongState] = useState<
    "idle" | "loading" | "ready" | "error"
  >("idle");
  const [jobSongError, setJobSongError] = useState<string | null>(null);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const q = new URLSearchParams(window.location.search);
    const jobId = q.get("job");
    if (!jobId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    setJobSongState("loading");
    const attempt = async (): Promise<boolean> => {
      try {
        const s = await fetchServiceSong(jobId);
        if (cancelled) return true;
        setExtraSongs((prev) => [
          s,
          ...prev.filter((x) => x.id !== s.id),
        ]);
        changeSong(s.id);
        setMode("playbook");
        setTab("playbook");
        setJobSongState("ready");
        setJobSongError(null);
        return true;
      } catch (err) {
        if (cancelled) return true;
        const status = (err as Error & { status?: number }).status;
        if (status === 409) return false; // not ready yet: keep polling
        setJobSongState("error");
        setJobSongError(
          `couldn't load that upload: ${(err as Error).message}`,
        );
        return true;
      }
    };
    void attempt().then((done) => {
      if (cancelled || done) return;
      timer = setInterval(() => {
        void attempt().then((ok) => {
          if (ok && timer) {
            clearInterval(timer);
            timer = null;
          }
        });
      }, 5000);
    });
    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // -- refined timings (timeline stage 6) --------------------------------------
  // While a service song with original timings is loaded, the refined
  // (WhisperX) timings land in the background — the composer polls the
  // service and, when they arrive, offers the swap. Entries are
  // line-indexed, so they survive: only their stored start/end seconds
  // move with the refined line times.
  const [refinedSong, setRefinedSong] = useState<Song | null>(null);
  useEffect(() => {
    if (!song.serviceJobId || song.timingsKind !== "original") return;
    const jobId = song.serviceJobId;
    let cancelled = false;
    const check = async () => {
      try {
        const s = await fetchServiceSong(jobId);
        if (cancelled) return;
        if (s.timingsKind === "aligned") setRefinedSong(s);
      } catch {
        // 409 or a blip: try again next round, never surface
      }
    };
    const timer = setInterval(() => {
      void check();
    }, 15000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [song.serviceJobId, song.timingsKind]);
  const useRefinedTimings = () => {
    if (!refinedSong) return;
    const fresh = refinedSong;
    setExtraSongs((prev) =>
      prev.map((s) => (s.id === fresh.id ? fresh : s)),
    );
    setEntries((prev) =>
      prev.map((e) => {
        const first = fresh.lines[e.startLine];
        const last = fresh.lines[e.endLine];
        return first && last
          ? { ...e, start: first.start, end: last.end }
          : e;
      }),
    );
    setRefinedSong(null);
  };

  // -- manual render (Dec 8, 2026) ------------------------------------------
  // Nothing renders automatically anymore: the job prepares
  // (transcribe -> align -> stage) and rests in ready_to_render,
  // and this button is what renders it. The request carries the
  // playbook as DSL plus each section strategy serialised with
  // its full spec — the service compiles them and they win over
  // the system library at render time, even when they share a
  // system strategy's name. No sections means the staged default
  // plan renders (fly-in/scale). The video appears here when the
  // job reaches done.
  const [jobStatus, setJobStatus] = useState<{
    status: string;
    stage: string;
    error?: string;
  } | null>(null);
  const [renderBusy, setRenderBusy] = useState(false);
  const [renderRequested, setRenderRequested] = useState(false);
  const [renderError, setRenderError] = useState<string | null>(null);
  useEffect(() => {
    if (!song.serviceJobId) return;
    const jobId = song.serviceJobId;
    let cancelled = false;
    const check = async () => {
      try {
        const res = await fetch(
          `${serviceBase()}/jobs/${encodeURIComponent(jobId)}`,
        );
        if (!res.ok || cancelled) return;
        const j = (await res.json()) as {
          status: string;
          stage: string;
          error?: string;
        };
        setJobStatus({ status: j.status, stage: j.stage, error: j.error });
      } catch {
        // A blip: try again next round, never surface it.
      }
    };
    void check();
    const timer = setInterval(() => {
      void check();
    }, 5000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [song.serviceJobId]);
  const requestRender = async () => {
    const jobId = song.serviceJobId;
    if (!jobId || renderBusy) return;
    setRenderBusy(true);
    setRenderError(null);
    setRenderRequested(true);
    try {
      const byName = new Map<string, (typeof entries)[number]>();
      for (const e of entries)
        if (!byName.has(e.strategyName)) byName.set(e.strategyName, e);
      const strategies = Array.from(byName).map(([name, e]) => ({
        name,
        dsl: strategyToDsl(e.spec, name),
      }));
      const res = await fetch(
        `${serviceBase()}/jobs/${encodeURIComponent(jobId)}/render`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            playbook_dsl:
              entries.length > 0
                ? playbookToDsl(
                    entries,
                    playbookName || "untitled playbook",
                    song.id,
                  )
                : null,
            strategies,
          }),
        },
      );
      if (!res.ok) {
        let detail = `render request failed: ${res.status}`;
        try {
          const j = (await res.json()) as {
            detail?: string | { errors?: string[] };
          };
          if (j?.detail)
            detail =
              typeof j.detail === "string"
                ? j.detail
                : j.detail.errors?.join("\n") || detail;
        } catch {
          // Non-JSON error body: keep the status line.
        }
        throw new Error(detail);
      }
      setJobStatus((prev) =>
        prev
          ? { ...prev, status: "rendering", stage: "rendering" }
          : { status: "rendering", stage: "rendering" },
      );
    } catch (err) {
      setRenderError((err as Error).message);
      setRenderRequested(false);
    } finally {
      setRenderBusy(false);
    }
  };

  // -- saved playbooks -------------------------------------------------------
  const savedPlaybooks = useQuery({
    queryKey: ["playbooks"],
    queryFn: () => api.listPlaybooks({ limit: 100 }),
  });

  const playbookSpec = useMemo<PlaybookSpec>(
    () => ({ version: 1, entries }),
    [entries],
  );

  const createPlaybookMutation = useMutation({
    mutationFn: async () =>
      await api.createPlaybook({ name: playbookName, songId, spec: playbookSpec }),
    onSuccess: (res) => {
      setLoadedPlaybookId(res.id);
      setPbError(null);
      void queryClient.invalidateQueries({ queryKey: ["playbooks"] });
    },
    onError: (err) => setPbError(err.message),
  });

  const updatePlaybookMutation = useMutation({
    mutationFn: async () =>
      await api.updatePlaybook({
        id: loadedPlaybookId!,
        name: playbookName,
        songId,
        spec: playbookSpec,
      }),
    onSuccess: () => {
      setPbError(null);
      void queryClient.invalidateQueries({ queryKey: ["playbooks"] });
    },
    onError: (err) => setPbError(err.message),
  });

  const deletePlaybookMutation = useMutation({
    mutationFn: async (id: number) => await api.deletePlaybook({ id }),
    onSuccess: (_res, id) => {
      if (loadedPlaybookId === id) setLoadedPlaybookId(null);
      void queryClient.invalidateQueries({ queryKey: ["playbooks"] });
    },
    onError: (err) => setPbError(err.message),
  });

  const savePlaybookNew = () => {
    if (!playbookName.trim()) {
      setPbError("Give the playbook a name first.");
      return;
    }
    if (entries.length === 0) {
      setPbError("Add at least one section before saving.");
      return;
    }
    createPlaybookMutation.mutate();
  };

  const loadPlaybook = (row: SavedPlaybook) => {
    try {
      const parsed = JSON.parse(row.spec) as PlaybookSpec;
      if (!parsed || !Array.isArray(parsed.entries)) throw new Error("bad spec");
      const apply = () => {
        setSongId(row.song_id);
        setEntries(
          parsed.entries.map((e) => ({ ...e, spec: normalizeSpec(e.spec) })),
        );
        setPlaybookName(row.name);
        setLoadedPlaybookId(row.id);
        setEditingEntryId(null);
        setSelectedEntryId(null);
        setExpandedEntryIds([]);
        setLoopRange(null);
        setPbError(null);
        clearStageViewport();
        timeRef.current = 0;
        phraseRef.current = -1;
        setPhraseIdx(-1);
        curLineRef.current = -1;
        setCurLine(-1);
        activeEntryRef.current = null;
        setActiveEntryId(null);
        setPlaying(true);
      };
      const target = allSongs.find((s) => s.id === row.song_id);
      if (!target) {
        if (row.song_id.startsWith("job:")) {
          // A playbook saved for a service upload: its song isn't in
          // the catalog — fetch it from the service, then load.
          const jobId = row.song_id.slice(4);
          void fetchServiceSong(jobId).then(
            (s) => {
              setExtraSongs((prev) => [
                s,
                ...prev.filter((x) => x.id !== s.id),
              ]);
              apply();
            },
            () =>
              setPbError(
                "That playbook's song is an upload the service can't load right now.",
              ),
          );
          return;
        }
        setPbError("That playbook's song has no timings in the catalog yet.");
        return;
      }
      apply();
    } catch {
      setPbError("That saved playbook couldn't be read.");
    }
  };

  // -- export ----------------------------------------------------------------
  const specJson = useMemo(() => JSON.stringify(spec, null, 2), [spec]);
  const specCss = useMemo(
    () => strategyToCss(spec, strategyName || "strategy"),
    [spec, strategyName],
  );
  const playbookJson = useMemo(
    () =>
      JSON.stringify(
        {
          version: 1,
          kind: "playbook",
          name: playbookName,
          song: { id: song.id, title: song.title, duration: song.duration },
          entries: entries.map((e) => ({
            strategy: e.strategyName,
            startLine: e.startLine,
            endLine: e.endLine,
            ...(e.startChar !== undefined ? { startChar: e.startChar } : {}),
            ...(e.endChar !== undefined ? { endChar: e.endChar } : {}),
            ...(e.maxLinesPerScene !== undefined
              ? { maxLinesPerScene: e.maxLinesPerScene }
              : {}),
            ...(e.wordBudget !== undefined
              ? { wordBudget: e.wordBudget }
              : {}),
            ...(e.durationModeOverride !== undefined
              ? { durationModeOverride: e.durationModeOverride }
              : {}),
            ...(e.layout !== undefined ? { layout: e.layout } : {}),
            start: e.start,
            end: e.end,
            text: entryRangeText(song, e),
            lines: song.lines
              .slice(e.startLine, e.endLine + 1)
              .map((l, li) => {
                let t = l.text;
                if (e.startLine + li === e.endLine && e.endChar !== undefined)
                  t = t.slice(0, e.endChar);
                if (li === 0 && e.startChar !== undefined)
                  t = t.slice(e.startChar);
                return { start: l.start, end: l.end, text: t };
              }),
            spec: e.spec,
          })),
        },
        null,
        2,
      ),
    [entries, playbookName, song],
  );

  // -- DSL -------------------------------------------------------------------
  // One source of truth for the DSL views: while the user hasn't edited
  // the text, it is the serialization of whatever is loaded (strategy or
  // playbook, per mode). Editing (in the studio tab or the export
  // block) makes it a draft; compiling loads it back onto the stage and
  // the draft clears, so the views show the canonical serialization
  // again.
  const [dslDraft, setDslDraft] = useState<string | null>(null);
  const [dslNotice, setDslNotice] = useState<string | null>(null);
  const [dslWarnings, setDslWarnings] = useState<string[]>([]);
  // IDE tabs: the studio is a workspace — the main file above (bound
  // to the stage) plus strategy files open in their own tabs. A
  // workspace holds one playbook; the extra files are strategies.
  // Every open file's strategies join the workspace namespace, so a
  // `use` in one tab resolves a strategy defined in another tab.
  const [ideFiles, setIdeFiles] = useState<IdeFile[]>([]);
  const [activeIdeTab, setActiveIdeTab] = useState<string>("main");
  const [pendingCloseTab, setPendingCloseTab] = useState<{
    id: string;
    label: string;
  } | null>(null);
  const ideTabSeqRef = useRef(0);
  const currentDsl = useMemo(
    () =>
      mode === "playbook"
        ? playbookToDsl(entries, playbookName || "untitled playbook", song.id)
        : strategyToDsl(spec, strategyName || "untitled"),
    [mode, entries, playbookName, song, spec, strategyName],
  );
  const dslSource = dslDraft ?? currentDsl;

  // The header a DSL file declares for itself (`strategy "x" {` /
  // `playbook "x" …`), read tolerantly so a tab keeps its label
  // mid-edit, while the text doesn't parse yet.
  function ideHeaderOf(
    text: string,
  ): { kind: "strategy" | "playbook"; name: string } | null {
    const m = /^\s*(strategy|playbook)\s+"([^"]*)"/m.exec(text);
    if (!m) return null;
    return {
      kind: m[1]!.toLowerCase() as "strategy" | "playbook",
      name: m[2]!,
    };
  }

  function fileLabel(text: string, fallback: string): string {
    return ideHeaderOf(text)?.name ?? fallback;
  }

  // Parses one editor file as a workspace: the file itself strictly
  // (its parse error is the one its tab shows), the other open files
  // leniently — a strategy file contributes its strategy, any file
  // contributes strategy blocks defined inside it, and a file that
  // doesn't parse is skipped (its own tab shows its error).
  function checkTabText(
    text: string,
    others: { label: string; text: string }[],
  ): DslCheck {
    let own: ReturnType<typeof parseDslWorkspace>;
    try {
      own = parseDslWorkspace(text);
    } catch (e) {
      return {
        ok: false,
        error:
          e instanceof DslError
            ? e.format()
            : "that DSL couldn't be parsed — check the syntax against the cheat sheet.",
      };
    }
    const workspace = [...own.strategies];
    const skipped: string[] = [];
    for (const other of others) {
      try {
        const ws = parseDslWorkspace(other.text);
        if (ws.main.kind === "strategy") {
          workspace.push({ name: ws.main.name, spec: ws.main.spec });
        }
        workspace.push(...ws.strategies);
      } catch {
        skipped.push(other.label);
      }
    }
    return { ok: true, parsed: own.main, workspace, skipped };
  }

  // The check for the main file: its own text, with every open
  // strategy file in its workspace.
  const dslCheck = useMemo<DslCheck>(
    () =>
      checkTabText(
        dslSource,
        ideFiles.map((f) => ({
          label: fileLabel(f.text, "a strategy file"),
          text: f.text,
        })),
      ),
    [dslSource, ideFiles],
  );

  const activeFile = ideFiles.find((f) => f.id === activeIdeTab) ?? null;
  const ideSource = activeFile ? activeFile.text : dslSource;
  const ideDirty = activeFile
    ? activeFile.text !== activeFile.baseText
    : dslDraft !== null;
  // The check for the file in the active tab: the main file's check
  // when the main tab is active; otherwise that file parsed with the
  // main file and the other tabs in its workspace.
  const activeCheck = useMemo<DslCheck>(() => {
    if (!activeFile) return dslCheck;
    return checkTabText(activeFile.text, [
      { label: fileLabel(dslSource, "the main file"), text: dslSource },
      ...ideFiles
        .filter((f) => f.id !== activeFile.id)
        .map((f) => ({
          label: fileLabel(f.text, "a strategy file"),
          text: f.text,
        })),
    ]);
  }, [activeFile, dslCheck, dslSource, ideFiles]);

  // Strategy lookup by namespace (spec, strategy lookup): an
  // unqualified `use "name"` resolves workspace first — strategies
  // defined in the IDE text, then saved strategies, then the
  // strategy in the builder — and a workspace strategy shadows a
  // system one of the same name. The system namespace (the built-in
  // presets) is auto-imported, so an unshadowed unqualified name
  // still finds it; the system copy is always reachable explicitly
  // as `@system/name`. Other handles (`@handle/name`) address other
  // people's namespaces, which the playground isn't connected to —
  // those uses are skipped with a warning at load time.
  const resolveSourceByName = (
    name: string,
    workspace: { name: string; spec: StrategySpec }[] = [],
  ): { name: string; spec: StrategySpec } | null => {
    const raw = name.trim();
    if (raw.startsWith("@")) {
      const slash = raw.indexOf("/");
      if (slash > 1) {
        const ns = raw.slice(1, slash).toLowerCase();
        const bare = raw.slice(slash + 1).trim().toLowerCase();
        if (ns === "system") {
          const preset = PRESETS.find((p) => p.name.toLowerCase() === bare);
          return preset ? { name: preset.name, spec: preset.spec } : null;
        }
        return null;
      }
    }
    const wanted = raw.toLowerCase();
    const wsHit = workspace.find((w) => w.name.trim().toLowerCase() === wanted);
    if (wsHit) return { name: wsHit.name, spec: wsHit.spec };
    const row = saved.data?.strategies.find(
      (r) => r.name.trim().toLowerCase() === wanted,
    );
    if (row) {
      try {
        return { name: row.name, spec: normalizeSpec(JSON.parse(row.spec)) };
      } catch {
        return null;
      }
    }
    if ((strategyName || "").trim().toLowerCase() === wanted) {
      return { name: strategyName || name, spec };
    }
    const preset = PRESETS.find((p) => p.name.toLowerCase() === wanted);
    if (preset) return { name: preset.name, spec: preset.spec };
    return null;
  };

  /** Why a `use` name didn't resolve, in namespace terms. */
  const unresolvedUseNote = (name: string): string => {
    const raw = name.trim();
    if (raw.startsWith("@")) {
      const slash = raw.indexOf("/");
      if (slash > 1) {
        const ns = raw.slice(1, slash);
        if (ns.toLowerCase() === "system") {
          return `“${raw}” isn't one of the system strategies — that use was skipped.`;
        }
        return `“${raw}” lives in the @${ns} namespace — other people's namespaces aren't connected to the playground yet, so that use was skipped.`;
      }
    }
    return `strategy “${name}” isn't defined in the workspace, a saved strategy, the strategy in the builder, or the system library — that use was skipped.`;
  };

  // Names the completion engine can offer in a `use`: system =
  // presets, workspace = saved strategies + the builder's strategy +
  // the strategies defined in the open files. (The engine scans the
  // active file's own source itself; the scan here covers the main
  // file's extra blocks and the files sitting in the other tabs.)
  const dslEnv = useMemo<DslNameEnv>(() => {
    const strategies: { name: string; origin: "system" | "workspace" }[] =
      [];
    const seen = new Set<string>();
    const add = (name: string, origin: "system" | "workspace") => {
      const key = name.trim().toLowerCase();
      if (!key || seen.has(key)) return;
      seen.add(key);
      strategies.push({ name, origin });
    };
    for (const p of PRESETS) add(p.name, "system");
    for (const r of saved.data?.strategies ?? []) add(r.name, "workspace");
    if (strategyName.trim()) add(strategyName.trim(), "workspace");
    for (const src of [dslSource, ...ideFiles.map((f) => f.text)]) {
      for (const m of src.matchAll(/\bstrategy\s+"([^"]+)"/gi)) {
        add(m[1]!, "workspace");
      }
    }
    return { strategies, songs: SONGS.map((s) => s.id) };
  }, [saved.data, strategyName, dslSource, ideFiles]);

  const findSongForDsl = (name: string): Song | null => {
    const norm = (s: string) =>
      s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    return (
      SONGS.find((s) => s.id === name) ??
      SONGS.find((s) => norm(s.title) === norm(name)) ??
      SONGS.find((s) => norm(s.title).startsWith(`${norm(name)}_`)) ??
      null
    );
  };

  // The song a playbook draft in the IDE names, resolved tolerantly
  // (header scan, so the lyrics stay put while the draft is mid-edit).
  // The file in the active tab is scanned first — that's the one
  // being written — then the main file.
  const dslLyricsSong = useMemo<Song | null>(() => {
    for (const src of [ideSource, dslSource]) {
      const m =
        /playbook\s+"[^"]*"\s+for\s+song\s+(?:"([^"]+)"|([A-Za-z0-9_-]+))/.exec(
          src,
        );
      const named = m?.[1] ?? m?.[2];
      if (named) return findSongForDsl(named);
    }
    return null;
  }, [ideSource, dslSource]);

  // Turns a parsed playbook's sections into stage entries: each
  // section's `use`s resolve against the workspace (then the saved
  // store, then the system library) and its inline prims layer on
  // top. A section that reuses a line an earlier section in the
  // same file already claimed is skipped with a warning, not
  // stacked. Shared by Load (replace) and by the builder's merge
  // apply, which then drops the current entries the draft overlaps.
  const entriesFromParsedSections = (
    parsed: Extract<ParsedDsl, { kind: "playbook" }>,
    target: Song,
    workspaceSpecs: { name: string; spec: StrategySpec }[],
    warnings: string[],
  ): PlaybookEntry[] => {
    const newEntries: PlaybookEntry[] = [];
    for (const sec of parsed.sections) {
      let baseSpec: StrategySpec | null = null;
      let baseName = sec.name;
      for (const u of sec.uses) {
        const resolved = resolveSourceByName(u.name, workspaceSpecs);
        if (!resolved) {
          warnings.push(
            `section ${sec.name}: ${unresolvedUseNote(u.name)}`,
          );
          continue;
        }
        if (u.version !== null) {
          warnings.push(
            `section ${sec.name}: “${u.name}” is pinned @ v${u.version} — the playground keeps one version of each strategy, so the current one was used.`,
          );
        }
        const cloned = structuredClone(resolved.spec);
        if (!baseSpec) {
          baseSpec = cloned;
          baseName = resolved.name;
        } else {
          baseSpec.moves.push(...cloned.moves);
          baseSpec.directives.push(...cloned.directives);
          baseSpec.links.push(...cloned.links);
          baseSpec.groups.push(...cloned.groups);
        }
      }
      const hasInline =
        sec.spec.moves.length > 0 || sec.spec.directives.length > 0;
      if (!baseSpec && !hasInline) continue;
      const finalSpec = baseSpec ?? emptySpec();
      if (hasInline) {
        finalSpec.moves.push(...sec.spec.moves);
        finalSpec.directives.push(...sec.spec.directives);
        finalSpec.groups.push(...sec.spec.groups);
      }
      const secStart = Math.min(sec.startLine, target.lines.length - 1);
      const secEnd = Math.min(sec.endLine, target.lines.length - 1);
      // Sections partition the lines: a DSL section that reuses a
      // line an earlier section in the same file already claimed is
      // skipped with a warning, not stacked on top of it.
      const dslConflict = findLineOverlap(newEntries, secStart, secEnd);
      if (dslConflict) {
        warnings.push(
          `section ${sec.name}: lines ${secStart + 1}–${secEnd + 1} overlap ${describeEntry(newEntries, dslConflict.entry)} — a line can only belong to one section, so this section was skipped.`,
        );
        continue;
      }
      newEntries.push(
        newEntry(
          baseSpec ? baseName : sec.name,
          finalSpec,
          target,
          secStart,
          secEnd,
        ),
      );
    }
    return newEntries;
  };

  // Compiles one open file onto the stage: the main file, or the
  // strategy file in a tab. `use`s resolve against the whole
  // workspace — the file's own blocks plus every other open file —
  // before the saved store and the system library.
  const loadDslFrom = (
    tabId: string,
    textOverride?: string,
    songOverride?: Song | null,
  ) => {
    let check: DslCheck;
    if (tabId === "main") {
      // A builder draft (or any explicit text) compiles from the
      // given text instead of the editor's draft — same check, same
      // load, so a draft goes through the exact path pressing Load
      // would take.
      check =
        textOverride !== undefined
          ? checkTabText(
              textOverride,
              ideFiles.map((f) => ({
                label: fileLabel(f.text, "a strategy file"),
                text: f.text,
              })),
            )
          : dslCheck;
    } else {
      const file = ideFiles.find((f) => f.id === tabId);
      if (!file) return;
      check = checkTabText(file.text, [
        { label: fileLabel(dslSource, "the main file"), text: dslSource },
        ...ideFiles
          .filter((f) => f.id !== tabId)
          .map((f) => ({
            label: fileLabel(f.text, "a strategy file"),
            text: f.text,
          })),
      ]);
    }
    if (!check.ok) return;
    const parsed = check.parsed;
    const workspaceSpecs = check.workspace;
    const warnings = [...parsed.warnings];
    for (const label of check.skipped) {
      warnings.push(
        `“${label}” has a syntax error and wasn't part of this compile — its tab shows the error.`,
      );
    }
    if (parsed.kind === "strategy") {
      setSpec(parsed.spec);
      setStrategyName(parsed.name);
      setLoadedId(null);
      setSaveError(null);
      setMode("strategy");
      setDslNotice(
        `Loaded strategy “${parsed.name}” onto the stage — ${parsed.spec.moves.length} moves, ${parsed.spec.directives.length} directives, ${parsed.spec.groups.length} groups.`,
      );
    } else {
      // A builder draft applies to the song it was written for, which
      // may be a ?job= upload the catalog lookup can't see — the
      // caller passes it in, and the lookup is the fallback.
      const target = songOverride ?? findSongForDsl(parsed.songName);
      if (!target) {
        setDslNotice(null);
        setDslWarnings([
          `No song in the catalog matches “${parsed.songName}” — the playbook wasn't loaded. The catalog only holds songs with timings.`,
        ]);
        return;
      }
      const newEntries = entriesFromParsedSections(
        parsed,
        target,
        workspaceSpecs,
        warnings,
      );
      if (newEntries.length === 0) {
        setDslNotice(null);
        setDslWarnings(
          warnings.length > 0
            ? warnings
            : ["No sections could be loaded from that playbook."],
        );
        return;
      }
      setSongId(target.id);
      setEntries(newEntries);
      setExpandedEntryIds([]);
      setPlaybookName(parsed.name);
      setLoadedPlaybookId(null);
      setEditingEntryId(null);
      setLoopRange(null);
      setPreviewSel(false);
      setPbError(null);
      setMode("playbook");
      phraseRef.current = -1;
      setPhraseIdx(-1);
      activeEntryRef.current = null;
      setActiveEntryId(null);
      setDslNotice(
        `Loaded playbook “${parsed.name}” for ${target.title} — ${newEntries.length} sections.`,
      );
    }
    setDslWarnings(warnings);
    if (tabId === "main") {
      setDslDraft(null);
    } else {
      // The compiled file's text is now its tab's saved state, so
      // the tab is no longer dirty.
      setIdeFiles((files) =>
        files.map((f) => (f.id === tabId ? { ...f, baseText: f.text } : f)),
      );
    }
    timeRef.current = 0;
    clearStageViewport();
    setPlaying(true);
  };

  /** Compiles the file in the active IDE tab. */
  const loadDsl = () => loadDslFrom(activeIdeTab);

  // -- builder chat: send + apply ------------------------------------------
  // Sends the message plus the song context to POST /builder/chat.
  // A ?job= upload goes by job id (the service looks the lyrics and
  // pace up from its own job data); a catalog song goes inline
  // (lyrics + per-line pace, computed here from the timed lines —
  // never raw word timestamps). The history rides along every time;
  // the endpoint stays stateless. The user's current playbook rides
  // along too — 1-based line ranges plus the strategy per section —
  // as initial context, so the model drafts against what's already
  // there instead of blindly overwriting it. Sending starts a
  // builder session, which locks the playbook until it ends.
  const sendBuilderMessage = async () => {
    const text = builderInput.trim();
    if (!text || builderBusy) return;
    const nextMsgs: BuilderChatMsg[] = [
      ...builderMsgs,
      { role: "user", content: text },
    ];
    setBuilderMsgs(nextMsgs);
    setBuilderInput("");
    setBuilderBusy(true);
    setBuilderError(null);
    setBuilderSessionActive(true);
    try {
      const body: Record<string, unknown> = {
        messages: nextMsgs.slice(-20),
        playbook: entries.map((e) => ({
          strategy: e.strategyName,
          start_line: e.startLine + 1,
          end_line: e.endLine + 1,
        })),
      };
      if (song.serviceJobId) {
        body.job_id = song.serviceJobId;
      } else {
        body.song = {
          id: song.id,
          title: song.title,
          lines: song.lines.map((l, i) => {
            const duration = Math.max(l.end - l.start, 0.05);
            const words =
              l.words?.length ??
              l.text.split(/\s+/).filter(Boolean).length;
            return {
              n: i + 1,
              text: l.text,
              start: l.start,
              end: l.end,
              duration_s: Math.round(duration * 100) / 100,
              words,
              wps: Math.round((words / duration) * 100) / 100,
            };
          }),
        };
      }
      const res = await fetch(`${serviceBase()}/builder/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      let data: {
        reply?: string;
        draft_dsl?: string;
        valid?: boolean;
        errors?: string[];
        warnings?: string[];
        model?: string;
        attempts?: number;
        apply_mode?: string;
        detail?: string;
      };
      try {
        data = (await res.json()) as typeof data;
      } catch {
        throw new Error(`builder error: ${res.status} ${res.statusText}`);
      }
      if (!res.ok) {
        throw new Error(
          typeof data.detail === "string"
            ? data.detail
            : `builder error: ${res.status}`,
        );
      }
      setBuilderMsgs([
        ...nextMsgs,
        { role: "assistant", content: data.reply ?? "here's a draft." },
      ]);
      if (data.draft_dsl) {
        const mode =
          data.apply_mode === "merge" || data.apply_mode === "ask"
            ? data.apply_mode
            : "replace";
        setBuilderDraft({
          dsl: data.draft_dsl,
          valid: !!data.valid,
          errors: data.errors ?? [],
          warnings: data.warnings ?? [],
          model: data.model ?? "",
          attempts: data.attempts ?? 0,
          applyMode: mode,
          applied: false,
        });
        setBuilderDraftOpen(false);
      } else {
        setBuilderDraft(null);
      }
    } catch (e) {
      setBuilderError(
        e instanceof Error
          ? e.message
          : "the builder couldn't be reached — try again in a bit.",
      );
    } finally {
      setBuilderBusy(false);
    }
  };

  // Applies the latest builder draft onto the stage. Replace loads
  // it through the exact path pressing Load would take — same parse,
  // same use resolution, same section conflicts — and replaces the
  // current sections. Merge (0.8.6) builds the draft's sections the
  // same way, then keeps every current section the draft doesn't
  // overlap and swaps in the draft's sections for the ranges it
  // does overlap: a draft that adds to what's there without
  // destroying unrelated sections. Either way the draft application
  // ends the builder session — the lock exists to keep the user from
  // editing under the builder, not to block the builder's own apply.
  const applyBuilderDraft = () => {
    if (!builderDraft || !builderDraft.valid) return;
    if (builderDraft.applyMode === "merge") {
      applyBuilderDraftMerge();
      return;
    }
    loadDslFrom("main", builderDraft.dsl, song);
    setBuilderDraft({ ...builderDraft, applied: true });
    endBuilderSession();
  };

  const applyBuilderDraftMerge = () => {
    if (!builderDraft) return;
    const warnings: string[] = [];
    const check = checkTabText(
      builderDraft.dsl,
      ideFiles.map((f) => ({
        label: fileLabel(f.text, "a strategy file"),
        text: f.text,
      })),
    );
    if (!check.ok || check.parsed.kind !== "playbook") {
      setDslNotice(null);
      setDslWarnings([
        check.ok
          ? "That draft isn't a playbook, so it couldn't be merged."
          : check.error,
      ]);
      return;
    }
    const draftEntries = entriesFromParsedSections(
      check.parsed,
      song,
      check.workspace,
      warnings,
    );
    if (draftEntries.length === 0) {
      setDslNotice(null);
      setDslWarnings(
        warnings.length > 0
          ? warnings
          : ["No sections could be merged from that draft."],
      );
      return;
    }
    // Keep the current sections the draft doesn't touch; a draft
    // section replaces every current section it overlaps.
    const kept = entries.filter(
      (e) =>
        !draftEntries.some(
          (d) => d.startLine <= e.endLine && e.startLine <= d.endLine,
        ),
    );
    const replaced = entries.length - kept.length;
    const merged = [...kept, ...draftEntries].sort(
      (a, b) => a.start - b.start,
    );
    setEntries(merged);
    setExpandedEntryIds([]);
    setLoadedPlaybookId(null);
    setEditingEntryId(null);
    setLoopRange(null);
    setPreviewSel(false);
    setPbError(null);
    setMode("playbook");
    phraseRef.current = -1;
    setPhraseIdx(-1);
    activeEntryRef.current = null;
    setActiveEntryId(null);
    setDslNotice(
      `Merged draft “${check.parsed.name}” into the playbook — ${draftEntries.length} section${draftEntries.length === 1 ? "" : "s"} in, ${replaced} replaced, ${kept.length} untouched.`,
    );
    setDslWarnings(warnings);
    setBuilderDraft({ ...builderDraft, applied: true });
    endBuilderSession();
    timeRef.current = 0;
    clearStageViewport();
    setPlaying(true);
  };

  // Every strategy name the workspace already registers: strategy
  // blocks defined in any open file plus every name a `use`
  // references (the registry the IDE keeps over its files). Opening a
  // file whose name is already registered silently does nothing —
  // the item is already in the workspace, no duplicate, no message.
  const workspaceRegisteredNames = (): Set<string> => {
    const out = new Set<string>();
    for (const src of [dslSource, ...ideFiles.map((f) => f.text)]) {
      for (const n of dslRegisteredNames(src)) out.add(n);
    }
    return out;
  };

  const openIdeFile = (text: string) => {
    ideTabSeqRef.current += 1;
    const id = `file-${ideTabSeqRef.current}`;
    setIdeFiles((files) => [...files, { id, text, baseText: text }]);
    setActiveIdeTab(id);
  };

  // In the DSL studio, clicking a preset opens it as a strategy file
  // in its own tab instead of loading it onto the stage (unless it's
  // already registered in the workspace — then the click does
  // nothing, per the registry rule above).
  const openPresetInTab = (preset: Preset) => {
    if (workspaceRegisteredNames().has(preset.name.trim().toLowerCase())) {
      return;
    }
    openIdeFile(strategyToDsl(preset.spec, preset.name));
  };

  // Same for a saved strategy: open its DSL as a file in a tab.
  const openSavedInTab = (row: SavedStrategy) => {
    if (workspaceRegisteredNames().has(row.name.trim().toLowerCase())) {
      return;
    }
    try {
      openIdeFile(
        strategyToDsl(normalizeSpec(JSON.parse(row.spec)), row.name),
      );
    } catch {
      // A saved spec that doesn't parse can't be opened as DSL.
    }
  };

  const newIdeStrategyFile = () => {
    const registered = workspaceRegisteredNames();
    let name = "untitled strategy";
    let n = 2;
    while (registered.has(name)) {
      name = `untitled strategy ${n}`;
      n += 1;
    }
    openIdeFile(`strategy "${name}" {\n  opacity word, 0 -> 1, 0.5s fixed\n}\n`);
  };

  // Closing a tab: a file with unsaved changes asks first; a clean
  // file just closes. The main file is bound to the stage and has no
  // close button.
  const closeIdeFile = (id: string) => {
    setIdeFiles((files) => files.filter((f) => f.id !== id));
    if (activeIdeTab === id) setActiveIdeTab("main");
    setPendingCloseTab((p) => (p?.id === id ? null : p));
  };

  const requestCloseIdeFile = (id: string) => {
    const file = ideFiles.find((f) => f.id === id);
    if (!file) return;
    if (file.text !== file.baseText) {
      setPendingCloseTab({
        id,
        label: fileLabel(file.text, "this strategy file"),
      });
      return;
    }
    closeIdeFile(id);
  };

  // The studio editor's change / reset, routed to whichever file is
  // in the active tab: the main file keeps its draft semantics (an
  // edit is a draft over the live serialization; a reset drops it),
  // a strategy file edits and reverts its own text.
  const handleIdeChange = (value: string) => {
    if (activeFile) {
      const id = activeFile.id;
      setIdeFiles((files) =>
        files.map((f) => (f.id === id ? { ...f, text: value } : f)),
      );
    } else {
      setDslDraft(value);
    }
  };

  const handleIdeReset = () => {
    if (activeFile) {
      const id = activeFile.id;
      setIdeFiles((files) =>
        files.map((f) => (f.id === id ? { ...f, text: f.baseText } : f)),
      );
    } else {
      setDslDraft(null);
    }
    setDslWarnings([]);
    setDslNotice(null);
  };

  const copyText = async (kind: "json" | "css" | "dsl", value: string) => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = value;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    setCopied(kind);
    window.setTimeout(() => setCopied(null), 1600);
  };

  const download = (kind: "json" | "css" | "dsl", value: string, base: string) => {
    const slug =
      base
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "export";
    const blob = new Blob([value], {
      type: kind === "json" ? "application/json" : kind === "css" ? "text/css" : "text/plain",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${slug}.${kind}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const dateFmt = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
    hourCycle: "h23",
  });

  const stageStyle = {
    fontSize: `${fitFontPx}px`,
    height: `${stageHeight}px`,
    backgroundImage:
      "repeating-linear-gradient(0deg, rgba(255,255,255,0.025) 0 1px, transparent 1px 3px)",
  } as CSSProperties;

  const effStarts = useMemo(() => resolveStarts(spec), [spec]);
  const stageLabel =
    mode === "playbook"
      ? previewEntry
        ? `${song.title} — previewing selection · ${previewEntry.strategyName}`
        : `${song.title} — ${activeEntry ? activeEntry.strategyName : "no strategy on this section"}`
      : strategyName || "untitled";

  // The IDE tab strip: the main file first (bound to the stage,
  // never closable), then each open strategy file.
  const ideTabsView = [
    {
      id: "main",
      label: fileLabel(
        dslSource,
        mode === "playbook"
          ? playbookName || "playbook"
          : strategyName || "strategy",
      ),
      kind: (ideHeaderOf(dslSource)?.kind ??
        (mode === "playbook" ? "playbook" : "strategy")) as
        | "strategy"
        | "playbook",
      dirty: dslDraft !== null,
      closable: false,
      main: true,
      active: activeIdeTab === "main",
    },
    ...ideFiles.map((f) => ({
      id: f.id,
      label: fileLabel(f.text, "strategy file"),
      kind: (ideHeaderOf(f.text)?.kind ?? "strategy") as
        | "strategy"
        | "playbook",
      dirty: f.text !== f.baseText,
      closable: true,
      main: false,
      active: activeIdeTab === f.id,
    })),
  ];

  // The views every switcher offers — desktop pills and the mobile
  // hamburger drawer. The IDE exists only in advanced mode, exactly
  // as in the desktop pills.
  const viewOptions: { id: ViewId; label: string }[] = [
    { id: "strategy", label: "Strategy lab" },
    { id: "playbook", label: "Song playbook" },
    ...(uiMode === "advanced"
      ? [{ id: "dsl" as const, label: "DSL studio" }]
      : []),
  ];
  const currentViewLabel =
    viewOptions.find((v) => v.id === tab)?.label ?? "Strategy lab";
  // An unnarrowed copy for the layout toggle buttons inside the
  // mobile/desktop branches (TS narrows `layout` itself there).
  const layoutKind: LayoutKind = layout;

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      {/* The song's audio: a hidden YouTube embed (1px, transparent,
          non-interactive). It lives at the root so the player survives
          tab and mode switches; the transport drives it. */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed right-0 bottom-0 z-0 h-[2px] w-[2px] overflow-hidden opacity-0"
      >
        <div ref={ytMountRef} />
        {/* A service upload's audio: hidden, like the YouTube embed.
            The transport drives it and, while it plays, its current
            time is the playhead's clock. */}
        <audio ref={audioElRef} preload="auto" />
      </div>
      <main
        className={
          mobile
            ? "mx-auto w-full px-3 pb-6"
            : "mx-auto max-w-6xl px-4 pb-12"
        }
      >
        {/* ---------------------------------------------------------- modes */}
        {mobile && !stageOnly ? (
          /* Mobile top bar: the hamburger, the current view's name,
             the stage-only toggle, and the layout toggle. The
             hamburger opens the view drawer on every platform — it
             is the only view switcher in the mobile layout, so it
             takes no permanent screen space. Nothing here wraps — it
             is one row sized for a phone. */
          <div className="sticky top-0 z-40 -mx-3 flex items-center gap-1 border-b border-[var(--border)] bg-[var(--bg)] px-3 pt-3 pb-2">
            <button
              type="button"
              aria-label="Open navigation menu"
              aria-expanded={drawerOpen}
              onClick={() => setDrawerOpen(true)}
              className="rounded-[var(--radius)] border border-[var(--border)] px-3 py-2"
            >
              <Menu size={20} aria-hidden="true" />
            </button>
            <span className="min-w-0 flex-1 truncate font-mono text-sm font-bold">
              {currentViewLabel}
            </span>
            <button
              type="button"
              aria-pressed={stageOnly}
              aria-label="Show only the stage"
              onClick={enterStageOnly}
              className="rounded-[var(--radius)] border border-[var(--border)] px-3 py-2 text-[var(--dim)]"
            >
              <Maximize size={18} aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="Use the desktop layout"
              onClick={() => setLayout("desktop")}
              className="flex items-center gap-1.5 rounded-[var(--radius)] border border-[var(--border)] px-3 py-2 font-mono text-sm text-[var(--dim)]"
            >
              <Monitor size={16} aria-hidden="true" />
              Desktop
            </button>
            {/* casu themes (dec 13 2026): opens the shared selector
                panel mounted by src/casu-theme.js. */}
            <button
              type="button"
              data-casu-theme-button="true"
              aria-haspopup="true"
              aria-label="open the theme selector"
              title="theme, palette and font — remembered across casuconsulto.click"
              className="rounded-[var(--radius)] border border-[var(--border)] px-3 py-2 font-mono text-sm text-[var(--dim)]"
            >
              ◐
            </button>
          </div>
        ) : null}
        {!mobile ? (
          <>
        <div className="flex flex-wrap items-center gap-2 pt-4">
          <div
            className="flex flex-wrap gap-2"
            role="tablist"
            aria-label="Playground mode"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === "strategy"}
              onClick={() => goToView("strategy")}
              className={`rounded-[var(--radius)] px-4 py-2 font-mono text-sm font-bold ${
                tab === "strategy"
                  ? "bg-[var(--accent)] text-black"
                  : "border border-[var(--border)] text-[var(--dim)]"
              }`}
            >
              Strategy lab
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "playbook"}
              onClick={() => goToView("playbook")}
              className={`rounded-[var(--radius)] px-4 py-2 font-mono text-sm font-bold ${
                tab === "playbook"
                  ? "bg-[var(--accent)] text-black"
                  : "border border-[var(--border)] text-[var(--dim)]"
              }`}
            >
              Song playbook
            </button>
            {uiMode === "advanced" ? (
              <button
                type="button"
                role="tab"
                aria-selected={tab === "dsl"}
                onClick={() => goToView("dsl")}
                className={`rounded-[var(--radius)] px-4 py-2 font-mono text-sm font-bold ${
                  tab === "dsl"
                    ? "bg-[var(--accent)] text-black"
                    : "border border-[var(--border)] text-[var(--dim)]"
                }`}
              >
                DSL studio
              </button>
            ) : null}
          </div>
          {/* Simple / advanced: the same tabs, strategies, and playbook
              either way — the toggle only shows or hides controls. */}
          <div
            className="ml-auto flex items-center gap-1"
            role="group"
            aria-label="Interface mode"
          >
            <span className="mr-1 font-mono text-xs text-[var(--dim)]">
              mode
            </span>
            <button
              type="button"
              aria-pressed={uiMode === "simple"}
              onClick={() => {
                setUiMode("simple");
                if (tab === "dsl") setTab(mode);
              }}
              className={`rounded-[var(--radius)] px-3 py-2 font-mono text-sm ${
                uiMode === "simple"
                  ? "bg-[var(--accent)] font-bold text-black"
                  : "border border-[var(--border)] text-[var(--dim)]"
              }`}
            >
              Simple
            </button>
            <button
              type="button"
              aria-pressed={uiMode === "advanced"}
              onClick={() => setUiMode("advanced")}
              className={`rounded-[var(--radius)] px-3 py-2 font-mono text-sm ${
                uiMode === "advanced"
                  ? "bg-[var(--accent)] font-bold text-black"
                  : "border border-[var(--border)] text-[var(--dim)]"
              }`}
            >
              Advanced
            </button>
          </div>
          {/* Layout variant: the phone-first mobile layout or this
              desktop interface. The choice sticks for the session —
              a desktop request on a phone is honored, never forced
              back to mobile. */}
          <div
            className="flex items-center gap-1"
            role="group"
            aria-label="Layout"
          >
            <span className="mr-1 font-mono text-xs text-[var(--dim)]">
              layout
            </span>
            <button
              type="button"
              aria-pressed={layoutKind === "mobile"}
              aria-label="Use the mobile layout"
              onClick={() => setLayout("mobile")}
              className={`flex items-center gap-1.5 rounded-[var(--radius)] px-3 py-2 font-mono text-sm ${
                layoutKind === "mobile"
                  ? "bg-[var(--accent)] font-bold text-black"
                  : "border border-[var(--border)] text-[var(--dim)]"
              }`}
            >
              <Smartphone size={16} aria-hidden="true" />
              Mobile
            </button>
            <button
              type="button"
              aria-pressed={layoutKind === "desktop"}
              aria-label="Use the desktop layout"
              onClick={() => setLayout("desktop")}
              className={`flex items-center gap-1.5 rounded-[var(--radius)] px-3 py-2 font-mono text-sm ${
                layoutKind === "desktop"
                  ? "bg-[var(--accent)] font-bold text-black"
                  : "border border-[var(--border)] text-[var(--dim)]"
              }`}
            >
              <Monitor size={16} aria-hidden="true" />
              Desktop
            </button>
          </div>
          {/* casu themes (dec 13 2026): opens the shared selector
              panel mounted by src/casu-theme.js. */}
          <button
            type="button"
            data-casu-theme-button="true"
            aria-haspopup="true"
            title="theme, palette and font — remembered across casuconsulto.click"
            className="rounded-[var(--radius)] border border-[var(--border)] px-3 py-2 font-mono text-sm text-[var(--dim)]"
          >
            ◐ theme
          </button>
        </div>
        <p className="mt-1.5 font-mono text-xs text-[var(--dim)]">
          {uiMode === "simple"
            ? "Simple mode: graphical controls and the settings most people change. Strategies you build here are the same strategies — switch to Advanced any time; nothing is lost or converted."
            : "Advanced mode: every control — the IDE, exports, links, spawn directives, addressing, and groups."}
        </p>
          </>
        ) : null}

        {/* ---------------------------------------------------------- stage */}
        <section aria-label="Stage" className="pt-3">
          <div
            ref={stageBoxRef}
            className="relative overflow-hidden rounded-[var(--radius)] border border-[#23262d] bg-[#08090b] px-4 sm:px-8"
            style={stageStyle}
          >
            <div className="flex h-full flex-col justify-center py-10">
              <div
                ref={registerRef("block")}
                data-layout={stageLayout}
                data-duration-mode={stageDurationOverride ?? "inherit"}
                className={`relative z-[1] font-extrabold tracking-tight text-[#e8e9ea] ${
                  stageLayout === "center-stack"
                    ? "flex flex-col items-center justify-center text-center leading-[1.15]"
                    : "text-center leading-[1.25]"
                }`}
                style={{ fontFamily: "system-ui, -apple-system, sans-serif" }}
              >
                {model.map((line) => (
                  <div
                    key={line.key}
                    ref={registerRef(line.key)}
                    className={
                      stageLayout === "center-stack"
                        ? "mx-auto w-fit whitespace-nowrap"
                        : "whitespace-nowrap"
                    }
                  >
                    {line.words.length === 0 ? (
                      " "
                    ) : (
                      line.words.map((word, wi) => (
                        <Fragment key={word.key}>
                          <span
                            ref={registerRef(word.key)}
                            className="inline-block will-change-transform"
                          >
                            {word.chars.map((c) => (
                              <span
                                key={c.key}
                                ref={registerRef(c.key)}
                                className="inline-block will-change-transform"
                              >
                                {c.orig}
                              </span>
                            ))}
                          </span>
                          {wi < line.words.length - 1 ? " " : null}
                        </Fragment>
                      ))
                    )}
                  </div>
                ))}
              </div>
            </div>
            {stageSpec.directives.map((d) => (
              <div
                key={d.id}
                ref={registerRef(`spawn-${d.id}`)}
                className="pointer-events-none absolute z-[2] font-extrabold whitespace-nowrap"
                style={{
                  left: `${numVal(d.x)}%`,
                  top: `${numVal(d.y)}%`,
                  color: d.color,
                  fontSize: `${numVal(d.size)}em`,
                  fontFamily: "system-ui, -apple-system, sans-serif",
                  display: "none",
                }}
              >
                {d.unit === "text" ? (
                  d.text
                ) : d.unit === "svg" ? (
                  <span
                    className="block h-[1em] w-[1em] [&>svg]:h-full [&>svg]:w-full"
                    dangerouslySetInnerHTML={{ __html: sanitizeSvg(d.svg) }}
                  />
                ) : (
                  <ShapeGraphic directive={d} />
                )}
              </div>
            ))}
            <p className="absolute top-2 left-3 z-[3] max-w-[90%] truncate font-mono text-[11px] tracking-widest text-[#22d3ee] uppercase">
              {stageLabel}
            </p>
          </div>

          {/* transport */}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const next = !playing;
                setPlaying(next);
                // Drive the hidden player from the click itself as
                // well as from the state effect: a playVideo() inside
                // the user gesture is what lets the audio start.
                const p = ytPlayerRef.current;
                if (
                  p &&
                  ytReadyRef.current &&
                  mode === "playbook" &&
                  ytVideoRef.current === (song.youtubeId ?? null)
                ) {
                  try {
                    if (next) {
                      p.setPlaybackRate(speedRef.current);
                      p.playVideo();
                    } else p.pauseVideo();
                  } catch {
                    // not ready: the state effect retries on ready
                  }
                }
              }}
              aria-label={playing ? "Pause" : "Play"}
              className="min-w-20 rounded-[var(--radius)] bg-[var(--accent)] px-4 py-2 font-mono text-sm font-bold text-black"
            >
              {playing ? "Pause" : "Play"}
            </button>
            <button
              type="button"
              onClick={restart}
              className="rounded-[var(--radius)] border border-[var(--border)] px-4 py-2 font-mono text-sm"
            >
              Restart
            </button>
            <button
              type="button"
              onClick={() => setLoop((l) => !l)}
              aria-pressed={loop}
              className={`rounded-[var(--radius)] border px-4 py-2 font-mono text-sm ${
                loop
                  ? "border-[var(--accent)] text-[var(--accent)]"
                  : "border-[var(--border)] text-[var(--dim)]"
              }`}
            >
              Loop {loop ? "on" : "off"}
            </button>
            {mode === "playbook" && (previewEntry || loopRange) ? (
              <button
                type="button"
                onClick={() => setSectionLoop((v) => !v)}
                aria-pressed={sectionLoop}
                className={`rounded-[var(--radius)] border px-4 py-2 font-mono text-sm ${
                  sectionLoop
                    ? "border-[var(--accent)] text-[var(--accent)]"
                    : "border-[var(--border)] text-[var(--dim)]"
                }`}
              >
                Section loop {sectionLoop ? "on" : "off"}
              </button>
            ) : null}
            <label className="flex items-center gap-2 font-mono text-sm text-[var(--dim)]">
              speed
              <select
                aria-label="Playback speed"
                value={speed}
                onChange={(e) => setSpeed(Number(e.target.value))}
                className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-2 py-2 text-[var(--text)]"
              >
                {[0.25, 0.5, 1, 1.5, 2].map((v) => (
                  <option key={v} value={v}>
                    {v}×
                  </option>
                ))}
              </select>
            </label>
            {mode === "playbook" ? (
              <span className="flex items-center gap-2">
                <label className="flex items-center gap-2 font-mono text-sm text-[var(--dim)]">
                  stage shows
                  <select
                    aria-label="Stage display amount"
                    value={displayAmount}
                    onChange={(e) => {
                      setDisplayAmount(e.target.value as DisplayAmount);
                      setPreviewSel(false);
                    }}
                    className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-2 py-2 text-[var(--text)]"
                  >
                    <option value="scene">scene</option>
                    <option value="line">current line</option>
                    <option value="phrase">whole phrase</option>
                    <option value="section">active section</option>
                  </select>
                </label>
                {displayAmount === "scene" ? (
                  <label className="flex items-center gap-1 font-mono text-sm text-[var(--dim)]">
                    <input
                      type="number"
                      aria-label="Default lines per scene"
                      min={1}
                      max={12}
                      value={displayLines}
                      onChange={(e) =>
                        setDisplayLines(
                          Math.min(12, Math.max(1, Number(e.target.value) || 1)),
                        )
                      }
                      className="w-14 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-2 py-2 text-[var(--text)]"
                    />
                    {mobile
                      ? "lines / scene"
                      : "default lines per scene — each section can set its own in its expanded settings"}
                  </label>
                ) : null}
              </span>
            ) : null}
            <span
              ref={clockRef}
              className="ml-auto font-mono text-sm text-[var(--dim)] tabular-nums"
            >
              {mode === "playbook"
                ? `${fmtClock(0)} / ${fmtClock(duration)}`
                : `0.00s / ${duration.toFixed(2)}s`}
            </span>
          </div>
          {mode === "playbook" && previewEntry ? (
            <p className="mt-2 flex flex-wrap items-center gap-2 font-mono text-xs text-[var(--accent)]">
              Previewing the drag selection — lines{" "}
              {previewEntry.startLine + 1}–{previewEntry.endLine + 1} ·{" "}
              {fmtClock(previewEntry.start)}–{fmtClock(previewEntry.end)} ·
              the stage shows exactly this range, looping
              {sectionLoop
                ? " — and the playhead loops inside this range with it."
                : " — the playhead keeps moving through the song (section loop is off)."}
              <button
                type="button"
                onClick={() => setPreviewSel(false)}
                className="rounded-[var(--radius)] border border-[var(--accent)] px-2 py-1"
              >
                Stop preview
              </button>
            </p>
          ) : null}
          {mode === "playbook" && !previewEntry && loopTarget ? (
            <p className="mt-2 flex flex-wrap items-center gap-2 font-mono text-xs text-[var(--accent)]">
              Looping {loopTarget.label} — {fmtClock(loopTarget.start)}–
              {fmtClock(loopTarget.end)} · the playhead plays from the
              first section's start through the last section's end and
              wraps back to the start.
              <button
                type="button"
                onClick={() => setLoopRange(null)}
                className="rounded-[var(--radius)] border border-[var(--accent)] px-2 py-1"
              >
                Stop section loop
              </button>
            </p>
          ) : null}
          <input
            ref={scrubRef}
            type="range"
            aria-label="Scrub timeline"
            min={0}
            max={duration}
            step={0.01}
            defaultValue={0}
            onChange={(e) => scrub(e.target.valueAsNumber)}
            className="mt-2 w-full accent-[var(--accent)]"
          />
          {mode === "playbook" ? (
            <p className="mt-1.5 font-mono text-xs text-[var(--dim)]">
              {song.audioUrl
                ? audioStatus === "ready"
                  ? "♪ song audio: your upload — play / pause / seek drive the audio and the stage clock follows it"
                  : audioStatus === "loading"
                    ? "♪ song audio: loading your upload…"
                    : audioStatus === "error"
                      ? "♪ song audio: your upload couldn't load — the preview runs on a silent clock"
                      : "♪ song audio: your upload"
                : !song.youtubeId
                  ? "♪ no YouTube video for this song — the preview runs on a silent clock"
                  : audioStatus === "ready"
                    ? "♪ song audio: YouTube, hidden embed — play / pause / seek drive the video and the stage clock follows the audio"
                    : audioStatus === "loading"
                      ? "♪ song audio: loading the hidden YouTube embed…"
                      : audioStatus === "error"
                        ? "♪ song audio: the YouTube embed couldn't load — the preview runs on a silent clock"
                        : "♪ song audio: YouTube, hidden embed"}
            </p>
          ) : null}
        </section>

        {stageOnly ? null : tab === "dsl" ? (
          /* ---------------------------------------------------- DSL studio */
          <DslStudioPanel
            key={activeIdeTab}
            source={ideSource}
            dirty={ideDirty}
            check={activeCheck}
            notice={dslNotice}
            warnings={dslWarnings}
            env={dslEnv}
            tabs={ideTabsView}
            pendingClose={pendingCloseTab}
            onSelectTab={setActiveIdeTab}
            onCloseTab={requestCloseIdeFile}
            onNewTab={newIdeStrategyFile}
            onConfirmClose={() => {
              if (pendingCloseTab) closeIdeFile(pendingCloseTab.id);
            }}
            onCancelClose={() => setPendingCloseTab(null)}
            resetLabel={activeFile ? "Revert file" : "Reset to current"}
            lyrics={
              dslLyricsSong
                ? { title: dslLyricsSong.title, lines: dslLyricsSong.lines }
                : null
            }
            onChange={handleIdeChange}
            onLoad={loadDsl}
            onReset={handleIdeReset}
          />
        ) : mode === "strategy" ? (
          <>
            {/* ------------------------------------ visual strategy tabs */}
            <section aria-label="Strategies open in the visual editor" className="mt-6">
              <div
                role="tablist"
                aria-label="Strategies open in the visual editor"
                className="flex flex-wrap items-stretch gap-1"
              >
                {visTabs.map((t) => {
                  const active = t.id === activeVisTab;
                  const label = active ? strategyName || t.name : t.name;
                  const dirty = visTabDirty(t);
                  return (
                    <div
                      key={t.id}
                      className={`flex items-center overflow-hidden rounded-t-md border font-mono text-xs ${
                        active
                          ? "border-[#155e75] bg-[#12151a] text-white"
                          : "border-[var(--border)] bg-[var(--surface)] text-[var(--dim)]"
                      }`}
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={active}
                        aria-label={`Open strategy ${label}`}
                        onClick={() => switchVisTab(t.id)}
                        className="px-3 py-2"
                      >
                        {label}
                        <span className="ml-2 text-[10px] tracking-wide uppercase opacity-70">
                          strategy
                        </span>
                        {dirty ? (
                          <>
                            <span aria-hidden className="ml-2 text-amber-400">
                              ●
                            </span>
                            <span className="sr-only">(unsaved changes)</span>
                          </>
                        ) : null}
                      </button>
                      {visTabs.length > 1 ? (
                        <button
                          type="button"
                          aria-label={`Close strategy ${label}`}
                          onClick={() => requestCloseVisTab(t.id)}
                          className="px-2 py-2 hover:text-red-400"
                        >
                          ✕
                        </button>
                      ) : null}
                    </div>
                  );
                })}
                <button
                  type="button"
                  onClick={newVisStrategyTab}
                  aria-label="New strategy tab"
                  className="rounded-t-md border border-dashed border-[var(--border)] px-3 py-2 font-mono text-xs text-[var(--dim)]"
                >
                  + New strategy
                </button>
              </div>
              {pendingCloseVisTab ? (
                <div
                  role="alertdialog"
                  aria-label="Close strategy with unsaved changes"
                  className="mt-3 flex flex-wrap items-center gap-2 rounded-[var(--radius)] border border-amber-600 bg-[#12151a] px-3 py-2"
                >
                  <p className="font-mono text-xs text-amber-200">
                    “{pendingCloseVisTab.label}” has unsaved changes — close
                    it anyway?
                  </p>
                  <button
                    type="button"
                    onClick={() => closeVisTab(pendingCloseVisTab.id)}
                    className="ml-auto rounded-[var(--radius)] border border-amber-600 px-3 py-1.5 font-mono text-xs text-amber-200"
                  >
                    Close anyway
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingCloseVisTab(null)}
                    className="rounded-[var(--radius)] border border-[var(--border)] px-3 py-1.5 font-mono text-xs"
                  >
                    Keep editing
                  </button>
                </div>
              ) : null}
              <p className="mt-2 text-xs text-[var(--dim)]">
                One tab per strategy, mirroring the IDE's files — the
                visual editor and the text view are the same strategies,
                so a tab here is that strategy in the{" "}
                {uiMode === "advanced" ? "DSL studio" : "Advanced view"}.
                Switching tabs keeps each strategy exactly as you left it;
                closing a tab with unsaved changes asks first.
              </p>
            </section>

            {/* --------------------------- what the strategy builds against */}
            {selectionContext ? (
              <section aria-label="Strategy context" className="mt-4">
                <div className="rounded-[var(--radius)] border border-[var(--accent)] bg-[var(--surface)] px-3 py-3">
                  <p className="font-mono text-sm">
                    Building against {selectionContext.label} —{" "}
                    {selectionContext.linesLabel} of “{song.title}”. The
                    stage shows exactly this text, and the strategy below
                    is being built for it — no text box needed.
                  </p>
                  <p className="mt-1 truncate text-sm text-[var(--dim)]">
                    “{selectionContext.text.replace(/\n/g, " / ")}”
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setTab("playbook");
                        switchMode("playbook");
                      }}
                      className="rounded-[var(--radius)] border border-[var(--border)] px-3 py-1.5 font-mono text-sm"
                    >
                      View in playbook
                    </button>
                    <button
                      type="button"
                      onClick={clearSelection}
                      className="rounded-[var(--radius)] border border-[var(--border)] px-3 py-1.5 font-mono text-sm"
                    >
                      Use my own text instead
                    </button>
                  </div>
                </div>
              </section>
            ) : (
              /* ------------------------------------------------ stage text */
              <section aria-label="Stage text" className="mt-4">
                <label
                  htmlFor="stage-text"
                  className="font-mono text-xs tracking-widest text-[var(--dim)] uppercase"
                >
                  Stage text — one line per row, complex arrangements welcome
                </label>
                <textarea
                  id="stage-text"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  rows={3}
                  spellCheck={false}
                  className="mt-2 w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-mono text-sm"
                />
                <p className="mt-1 text-xs text-[var(--dim)]">
                  Nothing is selected in the playbook, so the strategy
                  builds against this text. Select lines in the Song
                  playbook — or pick one of its sections (play from it,
                  loop it, or open it for editing) — and the strategy
                  builds against that instead.
                </p>
              </section>
            )}
          </>
        ) : (
          /* ------------------------------------------------- playbook builder */
          <>
            <section aria-label="Song and sections" className="mt-6">
              <h2 className="font-mono text-xs tracking-widest text-[var(--dim)] uppercase">
                Song — pick one with timings, assign a strategy to each section
              </h2>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <select
                  aria-label="Song with timings"
                  value={songId}
                  onChange={(e) => changeSong(e.target.value)}
                  className="min-w-0 flex-1 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-mono text-sm"
                >
                  {pickerSongs.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title} — {fmtClock(s.duration)} · {s.lines.length} lines
                      {s.serviceJobId ? " · upload" : ""}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => toggleMySongs(!mySongsRevealed)}
                  aria-pressed={mySongsRevealed}
                  className="rounded-[var(--radius)] border border-[var(--border)] px-3 py-2 font-mono text-sm"
                >
                  {mySongsRevealed ? "hide my songs" : "show my songs"}
                </button>
                {song.youtubeId ? (
                  <a
                    href={`https://www.youtube.com/watch?v=${song.youtubeId}`}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-[var(--radius)] border border-[var(--border)] px-3 py-2 font-mono text-sm"
                  >
                    Watch on YouTube
                  </a>
                ) : null}
              </div>
              {!mySongsRevealed ? (
                <p className="mt-1 text-xs text-[var(--dim)]">
                  my songs are hidden from the default view — reveal them
                  to pick one of oz&apos;s songs to compose for.
                </p>
              ) : null}
              {jobSongState === "loading" ? (
                <p className="mt-2 font-mono text-xs text-[var(--accent)]">
                  loading your upload — lining up the lyrics…
                </p>
              ) : null}
              {jobSongState === "error" && jobSongError ? (
                <p role="alert" className="mt-2 font-mono text-xs text-red-500">
                  {jobSongError}
                </p>
              ) : null}
              {refinedSong && refinedSong.id === song.id ? (
                <div className="mt-2 flex flex-wrap items-center gap-2 rounded-[var(--radius)] border border-[var(--accent)] px-3 py-2">
                  <p className="flex-1 font-mono text-xs">
                    refined timings are available — whisperx re-timed the
                    words more precisely while you were working. your
                    sections stay where they are; only the word times move.
                  </p>
                  <button
                    type="button"
                    onClick={useRefinedTimings}
                    className="rounded-[var(--radius)] bg-[var(--accent)] px-3 py-1.5 font-mono text-xs font-bold text-black"
                  >
                    use refined timings
                  </button>
                </div>
              ) : null}
              <p className="mt-1 text-xs text-[var(--dim)]">
                Timings come from the lyric-video pipeline (word-level whisper
                timings). Lines are grouped into phrases by the 1.5s gap rule
                {song.id === "23333fa3-9da4-46fd-9cf7-4a239abc7ff2"
                  ? "; demo_song's lines are its hand-checked alignment"
                  : ""}
                {song.serviceJobId
                  ? song.timingsKind === "aligned"
                    ? "; this upload's timings are the refined ones (whisperx)"
                    : "; this upload's timings are the originals — the refined ones arrive in the background"
                  : ""}
                . The stage shows only as much text as the “stage shows”
                control asks for — a scene of a few lines by default, not
                whole blocks. The word timings are the clock: each line
                appears at its sung time, and its section's strategy
                re-triggers per line, running from that line's start.
              </p>

              {/* render video — manual, only for service uploads */}
              {song.serviceJobId ? (
                <div className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-3">
                  <p className="font-mono text-sm font-bold">
                    render video
                  </p>
                  {song.autoTranscribed ? (
                    <p className="mt-1 text-xs text-amber-500">
                      these lyrics are whisper&apos;s auto-transcription
                      — it probably won&apos;t be right. upload with a
                      lyric sheet for the real words.
                    </p>
                  ) : null}
                  {jobStatus === null ||
                  (jobStatus.status !== "ready_to_render" &&
                    jobStatus.status !== "done" &&
                    jobStatus.status !== "rendering" &&
                    jobStatus.status !== "failed") ? (
                    <p className="mt-1 font-mono text-xs text-[var(--dim)]">
                      preparing your upload
                      {jobStatus?.stage ? ` — ${jobStatus.stage}` : "…"}.
                      render unlocks when the timings are ready.
                    </p>
                  ) : jobStatus.status === "rendering" ? (
                    <p className="mt-1 font-mono text-xs text-[var(--accent)]">
                      rendering… a full song takes a few minutes on the
                      box. the video appears here when it&apos;s done.
                    </p>
                  ) : (
                    <>
                      <p className="mt-1 text-xs text-[var(--dim)]">
                        {jobStatus.status === "done"
                          ? "video ready — or render again with the playbook as it stands now."
                          : entries.length > 0
                            ? "timings are ready. renders your playbook as it stands now."
                            : "timings are ready. no sections yet, so this renders the default fly-in/scale video — add sections first to stage your own moves."}
                      </p>
                      <button
                        type="button"
                        onClick={() => void requestRender()}
                        disabled={renderBusy}
                        className="mt-2 rounded-[var(--radius)] bg-[var(--accent)] px-4 py-2 font-mono text-sm font-bold text-black disabled:opacity-50"
                      >
                        {renderBusy
                          ? "sending…"
                          : jobStatus.status === "done"
                            ? "render again"
                            : "render video"}
                      </button>
                    </>
                  )}
                  {renderError ? (
                    <p role="alert" className="mt-2 font-mono text-xs text-red-500">
                      {renderError}
                    </p>
                  ) : null}
                  {jobStatus?.status === "failed" && jobStatus.error ? (
                    <p role="alert" className="mt-2 font-mono text-xs text-red-500">
                      render failed: {jobStatus.error}
                    </p>
                  ) : null}
                  {renderRequested && jobStatus?.status === "done" ? (
                    <div className="mt-3">
                      <video
                        controls
                        preload="metadata"
                        src={`${serviceBase()}/jobs/${song.serviceJobId}/video`}
                        className="w-full rounded-[var(--radius)]"
                      />
                      <a
                        href={`${serviceBase()}/jobs/${song.serviceJobId}/video`}
                        download
                        className="mt-2 inline-block font-mono text-xs text-[var(--accent)] underline"
                      >
                        download video (mp4)
                      </a>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* pre-existing overlaps: flagged, never auto-fixed */}
              {overlapPairs.length > 0 ? (
                <div
                  role="alert"
                  className="mt-4 rounded-[var(--radius)] border border-red-500 bg-[var(--surface)] px-3 py-2 text-sm text-red-500"
                >
                  <p className="font-mono font-bold">
                    Overlapping sections — a line can only belong to one
                    section:
                  </p>
                  <ul className="mt-1 list-disc pl-5">
                    {overlapPairs.map((p) => (
                      <li key={`${p.a.id}-${p.b.id}`}>
                        {describeEntry(entries, p.a)} and{" "}
                        {describeEntry(entries, p.b)} both cover line{" "}
                        {p.line + 1}.
                      </li>
                    ))}
                  </ul>
                  <p className="mt-1">
                    Nothing was changed — remove or shrink one of each pair
                    to fix it. New overlapping sections can't be added.
                  </p>
                </div>
              ) : null}

              {/* loop range picker: contiguous sections only */}
              {entries.length >= 2 && uiMode === "advanced" ? (
                <div className="mt-4 flex flex-wrap items-end gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-3">
                  <div>
                    <label
                      className="block font-mono text-[11px] text-[var(--dim)]"
                      htmlFor="loop-from"
                    >
                      loop from section
                    </label>
                    <select
                      id="loop-from"
                      aria-label="Loop range starts at section"
                      value={Math.min(loopFromSel, entries.length - 1)}
                      onChange={(e) => setLoopFromSel(Number(e.target.value))}
                      className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5 font-mono text-sm"
                    >
                      {entries.map((e, i) => (
                        <option key={e.id} value={i}>
                          {i + 1} · {e.strategyName} · lines{" "}
                          {e.startLine + 1}–{e.endLine + 1}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label
                      className="block font-mono text-[11px] text-[var(--dim)]"
                      htmlFor="loop-to"
                    >
                      through section
                    </label>
                    <select
                      id="loop-to"
                      aria-label="Loop range ends at section"
                      value={Math.min(loopToSel, entries.length - 1)}
                      onChange={(e) => setLoopToSel(Number(e.target.value))}
                      className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5 font-mono text-sm"
                    >
                      {entries.map((e, i) => (
                        <option key={e.id} value={i}>
                          {i + 1} · {e.strategyName} · lines{" "}
                          {e.startLine + 1}–{e.endLine + 1}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    onClick={applyLoopRangePicker}
                    className="rounded-[var(--radius)] bg-[var(--accent)] px-4 py-2 font-mono text-sm font-bold text-black"
                  >
                    Loop section range
                  </button>
                  <span className="self-center text-xs text-[var(--dim)]">
                    loops play a contiguous run of sections, first through
                    last — or use a section's Loop button, then another
                    section's, to stretch the loop between them.
                  </span>
                </div>
              ) : null}

              {/* sections list */}
              {playbookLocked ? (
                <p className="rounded-[var(--radius)] border border-[var(--accent)] px-3 py-2 font-mono text-xs text-[var(--accent)]">
                  Builder session running — the playbook is locked while
                  the builder works, so its draft stays true to what you
                  have. Apply or discard the draft, or end the session,
                  to edit the sections again.
                </p>
              ) : null}
              <div className="mt-4 flex flex-col gap-2">
                {entries.length === 0 ? (
                  <p className="rounded-[var(--radius)] border border-dashed border-[var(--border)] px-4 py-6 text-sm text-[var(--dim)]">
                    No sections yet. Drag across the song's lines below to
                    select a stretch of text and assign a strategy to it, pick
                    a line range in the form, or fill every phrase at once —
                    the song plays strategy after strategy, switching at
                    section boundaries.
                  </p>
                ) : (
                  entries.map((entry, i) => {
                    const expanded = expandedEntryIds.includes(entry.id);
                    const inLoop =
                      loopSlice !== null &&
                      i >= loopSlice.fromIdx &&
                      i <= loopSlice.toIdx;
                    const soleLoop =
                      loopSlice !== null &&
                      loopSlice.fromIdx === i &&
                      loopSlice.toIdx === i;
                    // What the duration-mode override inherits when
                    // unset: the distinct modes of the section's own
                    // moves, in the strategy's own terms.
                    const inheritedModes = [
                      ...new Set(
                        entry.spec.moves
                          .filter((m) => m.enabled)
                          .map((m) => m.durationMode ?? "stretch"),
                      ),
                    ];
                    const hasCustomSettings =
                      entry.maxLinesPerScene !== undefined ||
                      entry.wordBudget !== undefined ||
                      entry.durationModeOverride !== undefined ||
                      entry.layout !== undefined;
                    return (
                    <div
                      key={entry.id}
                      className={`rounded-[var(--radius)] border ${
                        overlapById.has(entry.id)
                          ? "border-red-500"
                          : activeEntryId === entry.id
                            ? "border-[var(--accent)]"
                            : editingEntryId === entry.id
                              ? "border-[var(--accent)] border-dashed"
                              : selectedEntryId === entry.id
                                ? "border-[var(--accent)]"
                                : "border-[var(--border)]"
                      } bg-[var(--surface)]`}
                    >
                    <div className="flex flex-wrap items-center gap-2 px-3 py-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedEntryId(entry.id);
                          seekTo(entry.start);
                        }}
                        aria-label={`Play from section ${i + 1}`}
                        className="rounded-[var(--radius)] border border-[var(--border)] px-2.5 py-1.5 font-mono text-sm"
                      >
                        ▶
                      </button>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-mono text-sm font-bold">
                          {i + 1}. {entry.strategyName}
                        </p>
                        <p className="truncate text-xs text-[var(--dim)]">
                          {fmtClock(entry.start)}–{fmtClock(entry.end)} · lines{" "}
                          {entry.startLine + 1}–{entry.endLine + 1}
                          {entry.startChar !== undefined ||
                          entry.endChar !== undefined
                            ? " · partial lines"
                            : ""}{" "}
                          · {entryRangeText(song, entry).replace(/\n/g, " / ").slice(0, 60)}
                        </p>
                        {hasCustomSettings ? (
                          <p className="truncate text-xs text-[var(--accent)]">
                            {entry.maxLinesPerScene !== undefined
                              ? `max ${entry.maxLinesPerScene} lines/scene · `
                              : ""}
                            {entry.wordBudget !== undefined
                              ? `≤${entry.wordBudget} words/scene · `
                              : ""}
                            {entry.durationModeOverride !== undefined
                              ? `duration ${entry.durationModeOverride} · `
                              : ""}
                            {entry.layout !== undefined
                              ? `layout ${entry.layout}`
                              : ""}
                          </p>
                        ) : null}
                        {overlapById.has(entry.id) ? (
                          <p className="text-xs font-bold text-red-500">
                            ⚠ overlaps section{" "}
                            {(overlapById.get(entry.id) ?? []).join(", ")} —
                            line shared with another section
                          </p>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        onClick={() => toggleLoopEntry(entry)}
                        aria-pressed={
                          loopSlice !== null &&
                          i >= loopSlice.fromIdx &&
                          i <= loopSlice.toIdx
                        }
                        aria-label={
                          loopSlice !== null &&
                          loopSlice.fromIdx === i &&
                          loopSlice.toIdx === i
                            ? `Stop looping section ${i + 1}`
                            : loopSlice !== null &&
                                i >= loopSlice.fromIdx &&
                                i <= loopSlice.toIdx
                              ? `Adjust loop range at section ${i + 1}`
                              : loopSlice !== null
                                ? `Extend loop range through section ${i + 1}`
                                : `Loop section ${i + 1}`
                        }
                        className={`rounded-[var(--radius)] border px-3 py-1.5 font-mono text-sm ${
                          loopSlice !== null &&
                          i >= loopSlice.fromIdx &&
                          i <= loopSlice.toIdx
                            ? "border-[var(--accent)] text-[var(--accent)]"
                            : "border-[var(--border)]"
                        }`}
                      >
                        {loopSlice !== null &&
                        loopSlice.fromIdx === i &&
                        loopSlice.toIdx === i
                          ? "Looping"
                          : loopSlice !== null &&
                              i >= loopSlice.fromIdx &&
                              i <= loopSlice.toIdx
                            ? "In loop"
                            : loopSlice !== null
                              ? "Loop thru"
                              : "Loop"}
                      </button>
                      <button
                        type="button"
                        onClick={() => editEntry(entry)}
                        disabled={playbookLocked}
                        aria-label={`Edit strategy of section ${i + 1}`}
                        className="rounded-[var(--radius)] border border-[var(--border)] px-3 py-1.5 font-mono text-sm disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        Edit strategy
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleExpandEntry(entry.id)}
                        aria-expanded={expanded}
                        aria-label={`${expanded ? "Collapse" : "Expand"} settings for section ${i + 1}`}
                        className={`rounded-[var(--radius)] border px-3 py-1.5 font-mono text-sm ${
                          expanded
                            ? "border-[var(--accent)] text-[var(--accent)]"
                            : "border-[var(--border)]"
                        }`}
                      >
                        {expanded ? "▾ Settings" : "▸ Settings"}
                      </button>
                      <button
                        type="button"
                        onClick={() => removeEntry(entry.id)}
                        disabled={playbookLocked}
                        aria-label={`Remove section ${i + 1}`}
                        className="rounded-[var(--radius)] border border-[var(--border)] px-3 py-1.5 font-mono text-sm text-red-500 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        ✕
                      </button>
                    </div>
                    {expanded ? (
                      <div
                        aria-label={`Settings for section ${i + 1}`}
                        className="grid gap-3 border-t border-[var(--border)] px-3 py-3 sm:grid-cols-2"
                      >
                        <div>
                          <label
                            className="block font-mono text-[11px] text-[var(--dim)]"
                            htmlFor={`entry-strategy-${i}`}
                          >
                            strategy
                          </label>
                          <select
                            id={`entry-strategy-${i}`}
                            aria-label={`Strategy for section ${i + 1}`}
                            value="__current__"
                            disabled={playbookLocked}
                            onChange={(e) =>
                              changeEntryStrategy(entry, e.target.value)
                            }
                            className="w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5 font-mono text-sm disabled:opacity-40"
                          >
                            <option value="__current__">
                              {entry.strategyName} (current)
                            </option>
                            <option value="builder">
                              current builder strategy
                            </option>
                            <optgroup label="Starter presets">
                              {PRESETS.map((p) => (
                                <option key={p.name} value={`preset:${p.name}`}>
                                  {p.name}
                                </option>
                              ))}
                            </optgroup>
                            {saved.data &&
                            saved.data.strategies.length > 0 ? (
                              <optgroup label="Saved strategies">
                                {saved.data.strategies.map((r) => (
                                  <option key={r.id} value={`saved:${r.id}`}>
                                    {r.name}
                                  </option>
                                ))}
                              </optgroup>
                            ) : null}
                          </select>
                          <p className="mt-1 text-xs text-[var(--dim)]">
                            the strategy this section plays; “Edit strategy”
                            opens it in the builder.
                          </p>
                        </div>
                        <div>
                          <span className="block font-mono text-[11px] text-[var(--dim)]">
                            loop
                          </span>
                          <button
                            type="button"
                            onClick={() => toggleLoopEntry(entry)}
                            aria-pressed={inLoop}
                            aria-label={`Loop section ${i + 1} from its settings`}
                            className={`rounded-[var(--radius)] border px-3 py-1.5 font-mono text-sm ${
                              inLoop
                                ? "border-[var(--accent)] text-[var(--accent)]"
                                : "border-[var(--border)]"
                            }`}
                          >
                            {soleLoop
                              ? "Looping — stop"
                              : inLoop
                                ? "In loop range"
                                : "Loop this section"}
                          </button>
                          <p className="mt-1 text-xs text-[var(--dim)]">
                            {inLoop
                              ? "this section is part of the loop range the playhead repeats."
                              : "repeat this section (or a contiguous range) from the playhead."}
                          </p>
                        </div>
                        <div>
                          <label
                            className="block font-mono text-[11px] text-[var(--dim)]"
                            htmlFor={`entry-maxlines-${i}`}
                          >
                            max lines per scene
                          </label>
                          <div className="flex items-center gap-2">
                            <input
                              id={`entry-maxlines-${i}`}
                              type="number"
                              aria-label={`Max lines per scene for section ${i + 1}`}
                              min={1}
                              max={12}
                              disabled={playbookLocked}
                              value={entry.maxLinesPerScene ?? ""}
                              placeholder={String(displayLines)}
                              onChange={(e) => {
                                const raw = e.target.value;
                                updateEntrySettings(entry.id, {
                                  maxLinesPerScene:
                                    raw === ""
                                      ? undefined
                                      : Math.min(
                                          12,
                                          Math.max(1, Number(raw) || 1),
                                        ),
                                });
                              }}
                              className="w-20 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5 font-mono text-sm disabled:opacity-40"
                            />
                            {entry.maxLinesPerScene !== undefined ? (
                              <button
                                type="button"
                                disabled={playbookLocked}
                                onClick={() =>
                                  updateEntrySettings(entry.id, {
                                    maxLinesPerScene: undefined,
                                  })
                                }
                                aria-label={`Reset max lines per scene for section ${i + 1} to the default`}
                                className="rounded-[var(--radius)] border border-[var(--border)] px-2 py-1.5 font-mono text-xs disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                use default
                              </button>
                            ) : null}
                          </div>
                          <p className="mt-1 text-xs text-[var(--dim)]">
                            {entry.maxLinesPerScene === undefined
                              ? `inheriting the default (${displayLines}) — scenes in this section chunk at that many lines.`
                              : "this section's own cap — only its scenes chunk at this many lines."}
                          </p>
                        </div>
                        <div>
                          <label
                            className="block font-mono text-[11px] text-[var(--dim)]"
                            htmlFor={`entry-wordbudget-${i}`}
                          >
                            word budget (max words per scene)
                          </label>
                          <div className="flex items-center gap-2">
                            <input
                              id={`entry-wordbudget-${i}`}
                              type="number"
                              aria-label={`Word budget for section ${i + 1}`}
                              min={1}
                              max={999}
                              disabled={playbookLocked}
                              value={entry.wordBudget ?? ""}
                              placeholder="no cap"
                              onChange={(e) => {
                                const raw = e.target.value;
                                updateEntrySettings(entry.id, {
                                  wordBudget:
                                    raw === ""
                                      ? undefined
                                      : Math.min(
                                          999,
                                          Math.max(1, Number(raw) || 1),
                                        ),
                                });
                              }}
                              className="w-20 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5 font-mono text-sm disabled:opacity-40"
                            />
                            {entry.wordBudget !== undefined ? (
                              <button
                                type="button"
                                disabled={playbookLocked}
                                onClick={() =>
                                  updateEntrySettings(entry.id, {
                                    wordBudget: undefined,
                                  })
                                }
                                aria-label={`Clear the word budget for section ${i + 1}`}
                                className="rounded-[var(--radius)] border border-[var(--border)] px-2 py-1.5 font-mono text-xs disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                no cap
                              </button>
                            ) : null}
                          </div>
                          <p className="mt-1 text-xs text-[var(--dim)]">
                            {entry.wordBudget === undefined
                              ? "no word cap — scenes in this section fill up to the line cap."
                              : "a scene in this section ends before it would pass this many words (a single longer line still gets its own scene)."}
                          </p>
                        </div>
                        <div>
                          <label
                            className="block font-mono text-[11px] text-[var(--dim)]"
                            htmlFor={`entry-duration-${i}`}
                          >
                            duration mode override
                          </label>
                          <select
                            id={`entry-duration-${i}`}
                            aria-label={`Duration mode override for section ${i + 1}`}
                            value={entry.durationModeOverride ?? ""}
                            disabled={playbookLocked}
                            onChange={(e) =>
                              updateEntrySettings(entry.id, {
                                durationModeOverride:
                                  e.target.value === ""
                                    ? undefined
                                    : (e.target.value as "stretch" | "fixed"),
                              })
                            }
                            className="w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5 font-mono text-sm disabled:opacity-40"
                          >
                            <option value="">inherit from strategy</option>
                            <option value="stretch">
                              stretch — across each unit's sung duration
                            </option>
                            <option value="fixed">
                              fixed — authored seconds from the sung start
                            </option>
                          </select>
                          <p className="mt-1 text-xs text-[var(--dim)]">
                            {entry.durationModeOverride === undefined
                              ? `inheriting — this strategy's moves run ${inheritedModes.length > 0 ? inheritedModes.join(" / ") : "stretch"}.`
                              : "every move in this section runs this way, whatever the strategy says."}
                          </p>
                        </div>
                        <div>
                          <label
                            className="block font-mono text-[11px] text-[var(--dim)]"
                            htmlFor={`entry-layout-${i}`}
                          >
                            layout
                          </label>
                          <select
                            id={`entry-layout-${i}`}
                            aria-label={`Layout for section ${i + 1}`}
                            value={entry.layout ?? ""}
                            disabled={playbookLocked}
                            onChange={(e) =>
                              updateEntrySettings(entry.id, {
                                layout:
                                  e.target.value === ""
                                    ? undefined
                                    : (e.target.value as SectionLayout),
                              })
                            }
                            className="w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5 font-mono text-sm disabled:opacity-40"
                          >
                            <option value="">inherit (line)</option>
                            <option value="line">
                              line — each line its own row
                            </option>
                            <option value="center-stack">
                              center-stack — lines centered as a stack
                            </option>
                          </select>
                          <p className="mt-1 text-xs text-[var(--dim)]">
                            {entry.layout === undefined
                              ? "inheriting the ordinary line layout."
                              : "this section's lines sit this way on stage; other sections keep theirs."}
                          </p>
                        </div>
                      </div>
                    ) : null}
                    </div>
                    );
                  })
                )}
              </div>

              {/* add section */}
              <div className="mt-4 grid gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-3 sm:grid-cols-[1fr_1fr_1fr_auto]">
                <div>
                  <label className="block font-mono text-[11px] text-[var(--dim)]" htmlFor="pb-from">
                    from line
                  </label>
                  <select
                    id="pb-from"
                    value={fromLine}
                    disabled={freeLineCount === 0 || playbookLocked}
                    onChange={(e) => setFromLine(Number(e.target.value))}
                    className="w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5 font-mono text-sm disabled:opacity-40"
                  >
                    {song.lines.map((l, i) =>
                      coveredLineSet.has(i) ? null : (
                        <option key={i} value={i}>
                          {i + 1} · {fmtClock(l.start)} · {l.text.slice(0, 34)}
                        </option>
                      ),
                    )}
                  </select>
                </div>
                <div>
                  <label className="block font-mono text-[11px] text-[var(--dim)]" htmlFor="pb-to">
                    to line
                  </label>
                  <select
                    id="pb-to"
                    value={toLine}
                    disabled={freeLineCount === 0 || playbookLocked}
                    onChange={(e) => setToLine(Number(e.target.value))}
                    className="w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5 font-mono text-sm disabled:opacity-40"
                  >
                    {song.lines.map((l, i) =>
                      coveredLineSet.has(i) ? null : (
                        <option key={i} value={i}>
                          {i + 1} · {fmtClock(l.end)} · {l.text.slice(0, 34)}
                        </option>
                      ),
                    )}
                  </select>
                </div>
                <div>
                  <label className="block font-mono text-[11px] text-[var(--dim)]" htmlFor="pb-source">
                    strategy
                  </label>
                  <select
                    id="pb-source"
                    value={sourceKey}
                    disabled={playbookLocked}
                    onChange={(e) => setSourceKey(e.target.value)}
                    className="w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5 font-mono text-sm disabled:opacity-40"
                  >
                    <option value="builder">current builder strategy</option>
                    <optgroup label="Starter presets">
                      {PRESETS.map((p) => (
                        <option key={p.name} value={`preset:${p.name}`}>
                          {p.name}
                        </option>
                      ))}
                    </optgroup>
                    {saved.data && saved.data.strategies.length > 0 ? (
                      <optgroup label="Saved strategies">
                        {saved.data.strategies.map((r) => (
                          <option key={r.id} value={`saved:${r.id}`}>
                            {r.name}
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                  </select>
                </div>
                <div className="flex items-end gap-2">
                  <button
                    type="button"
                    onClick={addEntry}
                    disabled={
                      formConflict !== null ||
                      freeLineCount === 0 ||
                      playbookLocked
                    }
                    className="rounded-[var(--radius)] bg-[var(--accent)] px-4 py-2 font-mono text-sm font-bold text-black disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Add section
                  </button>
                  <button
                    type="button"
                    onClick={fillUnassignedPhrases}
                    disabled={playbookLocked}
                    className="rounded-[var(--radius)] border border-[var(--border)] px-3 py-2 font-mono text-sm disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Fill unassigned phrases
                  </button>
                </div>
              </div>
              {formConflict ? (
                <p role="alert" className="mt-2 text-sm text-red-500">
                  Lines {Math.min(fromLine, toLine) + 1}–
                  {Math.max(fromLine, toLine) + 1} overlap{" "}
                  {describeEntry(entries, formConflict.entry)} — a line can
                  only belong to one section, so this range can't be added.
                </p>
              ) : freeLineCount === 0 ? (
                <p className="mt-2 text-sm text-[var(--dim)]">
                  Every line is already in a section — remove a section to
                  free its lines up.
                </p>
              ) : null}
              {pbError ? (
                <p role="alert" className="mt-2 text-sm text-red-500">
                  {pbError}
                </p>
              ) : null}
            </section>

            <section aria-label="Builder chat" className="mt-6">
              <h2 className="font-mono text-xs tracking-widest text-[var(--dim)] uppercase">
                Builder — describe the vibe, get a playbook
              </h2>
              <p className="mt-1 text-sm text-[var(--dim)]">
                Talk through the playbook for {song.title} — the builder
                drafts it, you apply it. The builder decides whether a
                draft replaces the whole playbook or merges into it, and
                says which before you apply. While a session is running
                the playbook above is locked — apply or discard the
                draft, or end the session, to edit it again.
              </p>
              {builderSessionActive ? (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <p className="font-mono text-xs text-[var(--accent)]">
                    builder session running — playbook locked
                  </p>
                  <button
                    type="button"
                    onClick={endBuilderSessionAndClear}
                    className="rounded-[var(--radius)] border border-[var(--border)] px-3 py-1.5 font-mono text-xs"
                  >
                    End session
                  </button>
                </div>
              ) : null}
              {builderMsgs.length > 0 ? (
                <div className="mt-2 max-h-64 space-y-2 overflow-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2">
                  {builderMsgs.map((m, i) => (
                    <div key={i} className="font-mono text-sm">
                      <span className="text-[var(--dim)]">
                        {m.role === "user" ? "you" : "builder"}:{" "}
                      </span>
                      <span className="whitespace-pre-wrap break-words">
                        {m.content}
                      </span>
                    </div>
                  ))}
                  {builderBusy ? (
                    <div className="font-mono text-sm text-[var(--dim)]">
                      builder: thinking…
                    </div>
                  ) : null}
                </div>
              ) : null}
              <div className="mt-2 flex gap-2">
                <input
                  type="text"
                  value={builderInput}
                  onChange={(e) => setBuilderInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") sendBuilderMessage();
                  }}
                  placeholder="e.g. slow fade for the opening, slam the last line"
                  aria-label="Message the builder"
                  disabled={builderBusy}
                  className="min-w-0 flex-1 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] px-3 py-2 font-mono text-sm disabled:opacity-40"
                />
                <button
                  type="button"
                  onClick={sendBuilderMessage}
                  disabled={builderBusy || builderInput.trim() === ""}
                  className="rounded-[var(--radius)] bg-[var(--accent)] px-4 py-2 font-mono text-sm font-bold text-black disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {builderBusy ? "Thinking…" : "Send"}
                </button>
              </div>
              {builderError ? (
                <p role="alert" className="mt-2 text-sm text-red-500">
                  {builderError}
                </p>
              ) : null}
              {builderDraft ? (
                <div className="mt-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2">
                  <p className="font-mono text-sm">
                    {builderDraft.valid
                      ? `Draft ready — valid, from ${builderDraft.model}, ${builderDraft.attempts} attempt${builderDraft.attempts === 1 ? "" : "s"}.`
                      : `Draft not valid: ${builderDraft.errors.join("; ")}`}
                  </p>
                  {builderDraft.valid ? (
                    <p className="mt-1 font-mono text-xs text-[var(--dim)]">
                      {builderDraft.applyMode === "merge"
                        ? "Applying merges: the draft's sections replace the sections they overlap, and the rest of your playbook stays."
                        : "Applying replaces all current sections."}
                    </p>
                  ) : null}
                  {builderDraft.warnings.length > 0 ? (
                    <p className="mt-1 font-mono text-xs text-[var(--dim)]">
                      warnings: {builderDraft.warnings.join("; ")}
                    </p>
                  ) : null}
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={applyBuilderDraft}
                      disabled={!builderDraft.valid || builderDraft.applied}
                      className="rounded-[var(--radius)] bg-[var(--accent)] px-4 py-2 font-mono text-sm font-bold text-black disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {builderDraft.applied ? "Applied" : "Apply to playbook"}
                    </button>
                    <button
                      type="button"
                      onClick={discardBuilderDraft}
                      disabled={builderDraft.applied}
                      className="rounded-[var(--radius)] border border-[var(--border)] px-3 py-2 font-mono text-sm disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Discard draft
                    </button>
                    <button
                      type="button"
                      onClick={() => setBuilderDraftOpen((o) => !o)}
                      className="rounded-[var(--radius)] border border-[var(--border)] px-3 py-2 font-mono text-sm"
                    >
                      {builderDraftOpen ? "Hide the DSL" : "Show the DSL"}
                    </button>
                  </div>
                  {builderDraftOpen ? (
                    <pre className="mt-2 max-h-64 overflow-auto rounded-[var(--radius)] bg-[var(--bg)] px-3 py-2 font-mono text-xs whitespace-pre-wrap break-words">
                      {builderDraft.dsl}
                    </pre>
                  ) : null}
                </div>
              ) : null}
            </section>

            <section aria-label="Song lines" className="mt-6">
              <h2 className="font-mono text-xs tracking-widest text-[var(--dim)] uppercase">
                {song.title} — {song.lines.length} lines · drag across the text
                to select a section · click a line to play from it
              </h2>
              <div className="mt-2 flex flex-wrap items-center gap-2 font-mono text-xs text-[var(--dim)]">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={snapOn}
                    onChange={(e) => setSnapOn(e.target.checked)}
                    className="h-4 w-4 accent-[var(--accent)]"
                  />
                  Snap to word boundaries
                </label>
                <span>
                  snapping uses the real word timings; hold Alt while dragging
                  to select freely, down to the character.
                </span>
              </div>
              <div
                className="mt-2 max-h-72 overflow-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] select-none"
                onPointerDown={onLinesPointerDown}
              >
                {song.lines.map((l, i) => {
                  const coveringIdx = entries.findIndex(
                    (e) => e.startLine <= i && i <= e.endLine,
                  );
                  const covering =
                    coveringIdx >= 0 ? entries[coveringIdx] : undefined;
                  const isCurrent =
                    phraseIdx === l.phrase &&
                    activeEntryId === (covering?.id ?? null);
                  return (
                    <div
                      key={i}
                      className={`flex w-full flex-wrap items-baseline gap-2 px-3 py-1.5 font-mono text-sm ${
                        isCurrent ? "bg-[var(--bg)] text-[var(--accent)]" : ""
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => seekTo(l.start)}
                        aria-label={`Play from line ${i + 1}`}
                        className="shrink-0 rounded border border-[var(--border)] px-1.5 py-0.5 text-xs"
                      >
                        ▶
                      </button>
                      <span className="w-11 shrink-0 text-xs text-[var(--dim)] tabular-nums">
                        {fmtClock(l.start)}
                      </span>
                      <span className="w-6 shrink-0 text-xs text-[var(--dim)]">
                        L{i + 1}
                      </span>
                      <span
                        className="order-last w-full min-w-0 cursor-text whitespace-pre-wrap break-words sm:order-none sm:w-auto sm:flex-1"
                        style={{ touchAction: "none" }}
                      >
                        {[...l.text].map((ch, ci) => (
                          <span
                            key={ci}
                            data-sel-line={i}
                            data-sel-char={ci}
                            className={
                              charSelected(i, ci)
                                ? covering
                                  ? "bg-red-500 text-white"
                                  : "bg-[var(--accent)] text-black"
                                : covering
                                  ? "opacity-50"
                                  : undefined
                            }
                          >
                            {ch}
                          </span>
                        ))}
                      </span>
                      {l.voice ? (
                        <span className="shrink-0 text-xs text-[var(--dim)]">
                          {l.voice}
                        </span>
                      ) : null}
                      {covering ? (
                        <span className="shrink-0 text-xs text-[var(--accent)]">
                          in section {coveringIdx + 1} · {covering.strategyName}{" "}
                          — unavailable
                        </span>
                      ) : null}
                    </div>
                  );
                })}
              </div>
              {(dragRange ?? selection) ? (
                <div className="mt-2 rounded-[var(--radius)] border border-[var(--accent)] bg-[var(--surface)] px-3 py-2">
                  {(() => {
                    const r = (dragRange ?? selection)!;
                    const first = song.lines[r.startLine];
                    const last = song.lines[r.endLine];
                    const t0 = first ? timeAtChar(first, r.startChar, "start") : 0;
                    const t1 = last ? timeAtChar(last, r.endChar, "end") : 0;
                    return (
                      <>
                        <p className="font-mono text-sm">
                          Selection: lines {r.startLine + 1}–{r.endLine + 1} ·{" "}
                          {fmtClock(t0)}–{fmtClock(t1)} ·{" "}
                          {r.free
                            ? "free selection (no snapping)"
                            : "snapped to word boundaries"}
                        </p>
                        <p className="mt-0.5 truncate text-xs text-[var(--dim)]">
                          “{rangeText(song, r.startLine, r.endLine, r.startChar, r.endChar).replace(/\n/g, " / ")}”
                        </p>
                        {(() => {
                          const conflict = findLineOverlap(
                            entries,
                            r.startLine,
                            r.endLine,
                          );
                          return conflict ? (
                            <p
                              role="alert"
                              className="mt-1 text-sm text-red-500"
                            >
                              ⚠ This selection overlaps{" "}
                              {describeEntry(entries, conflict.entry)} —
                              those lines already belong to a section and
                              can't be added to another. Blocked lines are
                              highlighted red in the list above.
                            </p>
                          ) : null;
                        })()}
                        {dragRange ? null : (
                          <div className="mt-2 flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={addEntryFromSelection}
                              disabled={
                                selectionConflict !== null || playbookLocked
                              }
                              className="rounded-[var(--radius)] bg-[var(--accent)] px-3 py-1.5 font-mono text-sm font-bold text-black disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              Add section from selection
                            </button>
                            <button
                              type="button"
                              onClick={togglePreview}
                              aria-pressed={previewSel}
                              className="rounded-[var(--radius)] border border-[var(--border)] px-3 py-1.5 font-mono text-sm"
                            >
                              {previewSel ? "Stop preview" : "Preview on stage"}
                            </button>
                            <button
                              type="button"
                              onClick={clearSelection}
                              className="rounded-[var(--radius)] border border-[var(--border)] px-3 py-1.5 font-mono text-sm"
                            >
                              Clear selection
                            </button>
                            <span className="self-center text-xs text-[var(--dim)]">
                              the strategy assigned is the one picked in the
                              “strategy” dropdown above
                            </span>
                          </div>
                        )}
                      </>
                    );
                  })()}
                </div>
              ) : null}
            </section>
          </>
        )}

        {!stageOnly && editingEntryId ? (
          <p className="mt-6 rounded-[var(--radius)] border border-dashed border-[var(--accent)] px-3 py-2 text-sm">
            Editing the strategy for playbook section{" "}
            <strong>{strategyName}</strong> — every change below writes back
            into that section.{" "}
            <button
              type="button"
              onClick={() => setEditingEntryId(null)}
              className="font-mono text-sm text-[var(--accent)] underline"
            >
              Done editing
            </button>
          </p>
        ) : null}

        {/* --------------------------------------------------------- palette */}
        {/* The builder block is part of the views, so stage-only hides
            it too — stage-only means the stage and transport alone,
            from every view. (It used to leak through here, which is
            why stage-only always showed the strategy builder.) */}
        {!stageOnly && tab !== "dsl" ? (
        <section aria-label="Prim palette" className="mt-6">
          <h2 className="font-mono text-xs tracking-widest text-[var(--dim)] uppercase">
            Add a prim — it strings onto the end of the timeline
          </h2>
          <div className="mt-2 flex flex-wrap gap-2">
            {PRIMS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => addMove(p.id)}
                aria-label={`Add ${p.name} move`}
                className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-mono text-sm hover:border-[var(--accent)]"
              >
                + {p.name}
              </button>
            ))}
            {uiMode === "advanced" ? (
              <button
                type="button"
                onClick={addDirective}
                aria-label="Add spawn directive"
                className="rounded-[var(--radius)] border border-dashed border-[var(--accent)] bg-[var(--surface)] px-3 py-2 font-mono text-sm text-[var(--accent)]"
              >
                + spawn unit (directive)
              </button>
            ) : null}
          </div>
        </section>
        ) : null}

        {/* The builder grid (groups, moves, right rail) is view
            content too: stage-only hides it with the rest, leaving
            the stage and transport alone. `hidden` rather than
            unmounting, so card state survives the round trip. */}
        <div
          className={
            stageOnly
              ? "hidden"
              : "mt-8 grid gap-8 lg:grid-cols-[1fr_360px]"
          }
        >
          {/* ---------------------------------------------------- builder */}
          <div className="flex flex-col gap-8">
            {uiMode === "advanced" && spec.directives.length > 0 ? (
              <section aria-label="Spawn directives">
                <h2 className="font-mono text-xs tracking-widest text-[var(--dim)] uppercase">
                  Directives — units added to the scene
                </h2>
                <div className="mt-3 flex flex-col gap-3">
                  {spec.directives.map((d, i) => (
                    <DirectiveCard
                      key={d.id}
                      directive={d}
                      index={i}
                      wordCount={counts.word}
                      onPatch={(patch) => updateDirective(d.id, patch)}
                      onRemove={() => removeDirective(d.id)}
                    />
                  ))}
                </div>
              </section>
            ) : null}

            {uiMode === "advanced" ? (
            <section aria-label="Groups">
                <div className="flex items-center gap-2">
                  <h2 className="font-mono text-xs tracking-widest text-[var(--dim)] uppercase">
                    Groups — named line sets prims can target
                  </h2>
                  <button
                    type="button"
                    onClick={addGroup}
                    aria-label="Add group"
                    className="ml-auto rounded-[var(--radius)] border border-[var(--border)] px-3 py-1.5 font-mono text-sm"
                  >
                    + group
                  </button>
                </div>
                {spec.groups.length > 0 ? (
                  <div className="mt-3 flex flex-col gap-3">
                    {spec.groups.map((g) => (
                      <GroupCard
                        key={g.id}
                        group={g}
                        lineCount={model.length}
                        lineLabels={model.map(
                          (l) =>
                            l.words.map((w) => w.chars.map((c) => c.orig).join("")).join(" ") ||
                            "(empty line)",
                        )}
                        onPatch={(patch) => updateGroup(g.id, patch)}
                        onRemove={() => removeGroup(g.id)}
                      />
                    ))}
                  </div>
                ) : null}
            </section>
            ) : null}

            {uiMode === "advanced" && spec.links.some((l) => l.condition) ? (
              <section aria-label="Condition links">
                <h2 className="font-mono text-xs tracking-widest text-[var(--dim)] uppercase">
                  Condition links — fire when a unit's property crosses
                </h2>
                <div className="mt-3 flex flex-col gap-2">
                  {spec.links
                    .filter((l) => l.condition)
                    .map((l) => {
                      const actionMove = spec.moves.find((m) => m.id === l.to);
                      const actionDir = spec.directives.find((d) => d.id === l.to);
                      return (
                        <div
                          key={l.id}
                          className="flex flex-wrap items-center gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2"
                        >
                          <p className="min-w-0 flex-1 font-mono text-sm">
                            when {condLabel(l)} then{" "}
                            {actionMove
                              ? `${actionMove.prim} (move ${spec.moves.indexOf(actionMove) + 1})`
                              : actionDir
                                ? `create ${directiveLabel(actionDir)}`
                                : "—"}
                          </p>
                          <button
                            type="button"
                            onClick={() => removeConditionLink(l.id)}
                            aria-label={`Remove condition link when ${condLabel(l)}`}
                            className="rounded-[var(--radius)] border border-[var(--border)] px-3 py-1.5 font-mono text-sm text-red-500"
                          >
                            ✕
                          </button>
                        </div>
                      );
                    })}
                </div>
                <p className="mt-2 text-xs text-[var(--dim)]">
                  A condition link fires its move the moment the condition
                  becomes true — once per crossing, not on every frame.
                  Author them in the DSL studio (they round-trip through
                  the DSL export), e.g.{" "}
                  <span className="font-mono">
                    when word[1].opacity &gt;= 0.1 then rotation …
                  </span>
                </p>
              </section>
            ) : null}

            <section aria-label="Strategy moves">
              <h2 className="font-mono text-xs tracking-widest text-[var(--dim)] uppercase">
                Strategy — {spec.moves.length} move{spec.moves.length === 1 ? "" : "s"} ·{" "}
                {stratDuration.toFixed(2)}s
              </h2>
              {notice ? (
                <p role="alert" className="mt-2 text-sm text-red-500">
                  {notice}
                </p>
              ) : null}
              <div className="mt-3 flex flex-col gap-3">
                {spec.moves.length === 0 ? (
                  <p className="rounded-[var(--radius)] border border-dashed border-[var(--border)] px-4 py-6 text-sm text-[var(--dim)]">
                    No moves yet. Add a prim above, or load a starter preset —
                    the stage text just sits there until a prim moves it.
                  </p>
                ) : (
                  spec.moves.map((move, i) => (
                    <MoveCard
                      key={move.id}
                      move={move}
                      index={i}
                      simple={uiMode === "simple"}
                      total={spec.moves.length}
                      moves={spec.moves}
                      effStart={effStarts.get(move.id) ?? numVal(move.start)}
                      link={spec.links.find(
                        (l) => l.to === move.id && !l.condition,
                      )}
                      directives={spec.directives}
                      groups={spec.groups}
                      onPatch={(patch) => updateMove(move.id, patch)}
                      onParam={(key, value) => updateParam(move.id, key, value)}
                      onShift={(dir) => shiftMove(move.id, dir)}
                      onDuplicate={() => duplicateMove(move.id)}
                      onRemove={() => removeMove(move.id)}
                      onLink={(fromId, offset) => setMoveLink(move.id, fromId, offset)}
                    />
                  ))
                )}
              </div>
            </section>
          </div>

          {/* ------------------------------------------------------ right rail */}
          <div className="flex flex-col gap-8">
            <section aria-label="Starter presets">
              <h2 className="font-mono text-xs tracking-widest text-[var(--dim)] uppercase">
                Starter presets
              </h2>
              {tab === "dsl" ? (
                <p className="mt-2 text-xs text-[var(--dim)]">
                  In the DSL studio, clicking a preset opens it as a
                  strategy file in its own editor tab. A preset that's
                  already registered in the workspace — clicking it
                  again does nothing.
                </p>
              ) : null}
              <div className="mt-3 flex flex-col gap-2">
                {PRESETS.map((preset) => (
                  <div key={preset.name} className="flex items-stretch gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        tab === "dsl"
                          ? openPresetInTab(preset)
                          : loadSpec(preset.spec, preset.name, null)
                      }
                      className="min-w-0 flex-1 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-left hover:border-[var(--accent)]"
                    >
                      <span className="font-mono text-sm font-bold">{preset.name}</span>
                      <span className="mt-0.5 block text-xs text-[var(--dim)]">
                        {preset.note}
                      </span>
                    </button>
                    {tab !== "dsl" ? (
                      <button
                        type="button"
                        onClick={() => openPresetInVisTab(preset)}
                        aria-label={`Open ${preset.name} in a visual editor tab`}
                        className="shrink-0 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-mono text-sm"
                      >
                        Open in tab
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>
            </section>

            <section aria-label="Saved strategies">
              <h2 className="font-mono text-xs tracking-widest text-[var(--dim)] uppercase">
                Saved strategies
              </h2>
              <label
                htmlFor="strategy-name"
                className="mt-3 block text-sm text-[var(--dim)]"
              >
                Strategy name
              </label>
              <input
                id="strategy-name"
                {...FIELDS.createStrategy.name}
                value={strategyName}
                onChange={(e) => setStrategyName(e.target.value)}
                className="mt-1 w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-mono text-sm"
              />
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={saveNew}
                  disabled={createMutation.isPending}
                  className="rounded-[var(--radius)] bg-[var(--accent)] px-4 py-2 font-mono text-sm font-bold text-black disabled:opacity-50"
                >
                  Save as new
                </button>
                {loadedId !== null ? (
                  <button
                    type="button"
                    onClick={() => updateMutation.mutate()}
                    disabled={updateMutation.isPending}
                    className="rounded-[var(--radius)] border border-[var(--accent)] px-4 py-2 font-mono text-sm text-[var(--accent)] disabled:opacity-50"
                  >
                    Update saved copy
                  </button>
                ) : null}
              </div>
              {saveError ? (
                <p role="alert" className="mt-2 text-sm text-red-500">
                  {saveError}
                </p>
              ) : null}
              <div className="mt-4 flex flex-col gap-2">
                {saved.isPending ? (
                  <p className="text-sm text-[var(--dim)]">Loading saved strategies…</p>
                ) : saved.error ? (
                  <p className="text-sm text-red-500">
                    Couldn't load saved strategies.{" "}
                    <button
                      type="button"
                      className="underline"
                      onClick={() => void saved.refetch()}
                    >
                      Retry
                    </button>
                  </p>
                ) : saved.data.strategies.length === 0 ? (
                  <p className="text-sm text-[var(--dim)]">
                    Nothing saved yet — build a strategy and save it, and it'll
                    be here next time you open the playground.
                  </p>
                ) : (
                  saved.data.strategies.map((row) => (
                    <div
                      key={row.id}
                      className={`flex items-center gap-2 rounded-[var(--radius)] border px-3 py-2 ${
                        loadedId === row.id
                          ? "border-[var(--accent)]"
                          : "border-[var(--border)]"
                      } bg-[var(--surface)]`}
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-mono text-sm font-bold">{row.name}</p>
                        <p className="text-xs text-[var(--dim)]">
                          {dateFmt.format(new Date(row.updated_at))}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => loadSaved(row)}
                        aria-label={`Load ${row.name}`}
                        className="rounded-[var(--radius)] border border-[var(--border)] px-3 py-1.5 font-mono text-sm"
                      >
                        Load
                      </button>
                      {tab === "dsl" ? (
                        <button
                          type="button"
                          onClick={() => openSavedInTab(row)}
                          aria-label={`Open ${row.name} in a DSL editor tab`}
                          className="rounded-[var(--radius)] border border-[var(--border)] px-3 py-1.5 font-mono text-sm"
                        >
                          Open in tab
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => openSavedInVisTab(row)}
                          aria-label={`Open ${row.name} in a visual editor tab`}
                          className="rounded-[var(--radius)] border border-[var(--border)] px-3 py-1.5 font-mono text-sm"
                        >
                          Open in tab
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => deleteMutation.mutate(row.id)}
                        aria-label={`Delete ${row.name}`}
                        className="rounded-[var(--radius)] border border-[var(--border)] px-3 py-1.5 font-mono text-sm text-red-500"
                      >
                        ✕
                      </button>
                    </div>
                  ))
                )}
              </div>
            </section>

            {mode === "playbook" ? (
              <section aria-label="Saved playbooks">
                <h2 className="font-mono text-xs tracking-widest text-[var(--dim)] uppercase">
                  Saved playbooks
                </h2>
                <label
                  htmlFor="playbook-name"
                  className="mt-3 block text-sm text-[var(--dim)]"
                >
                  Playbook name
                </label>
                <input
                  id="playbook-name"
                  {...FIELDS.createPlaybook.name}
                  value={playbookName}
                  onChange={(e) => setPlaybookName(e.target.value)}
                  className="mt-1 w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-mono text-sm"
                />
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={savePlaybookNew}
                    disabled={createPlaybookMutation.isPending}
                    className="rounded-[var(--radius)] bg-[var(--accent)] px-4 py-2 font-mono text-sm font-bold text-black disabled:opacity-50"
                  >
                    Save as new
                  </button>
                  {loadedPlaybookId !== null ? (
                    <button
                      type="button"
                      onClick={() => updatePlaybookMutation.mutate()}
                      disabled={updatePlaybookMutation.isPending}
                      className="rounded-[var(--radius)] border border-[var(--accent)] px-4 py-2 font-mono text-sm text-[var(--accent)] disabled:opacity-50"
                    >
                      Update saved copy
                    </button>
                  ) : null}
                </div>
                <div className="mt-4 flex flex-col gap-2">
                  {savedPlaybooks.isPending ? (
                    <p className="text-sm text-[var(--dim)]">Loading saved playbooks…</p>
                  ) : savedPlaybooks.error ? (
                    <p className="text-sm text-red-500">
                      Couldn't load saved playbooks.{" "}
                      <button
                        type="button"
                        className="underline"
                        onClick={() => void savedPlaybooks.refetch()}
                      >
                        Retry
                      </button>
                    </p>
                  ) : savedPlaybooks.data.playbooks.length === 0 ? (
                    <p className="text-sm text-[var(--dim)]">
                      No playbooks saved yet — assign strategies to a song's
                      sections and save the playbook here.
                    </p>
                  ) : (
                    savedPlaybooks.data.playbooks.map((row) => (
                      <div
                        key={row.id}
                        className={`flex items-center gap-2 rounded-[var(--radius)] border px-3 py-2 ${
                          loadedPlaybookId === row.id
                            ? "border-[var(--accent)]"
                            : "border-[var(--border)]"
                        } bg-[var(--surface)]`}
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-mono text-sm font-bold">{row.name}</p>
                          <p className="truncate text-xs text-[var(--dim)]">
                            {SONGS.find((s) => s.id === row.song_id)?.title ?? row.song_id} ·{" "}
                            {dateFmt.format(new Date(row.updated_at))}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => loadPlaybook(row)}
                          aria-label={`Load playbook ${row.name}`}
                          className="rounded-[var(--radius)] border border-[var(--border)] px-3 py-1.5 font-mono text-sm"
                        >
                          Load
                        </button>
                        <button
                          type="button"
                          onClick={() => deletePlaybookMutation.mutate(row.id)}
                          aria-label={`Delete playbook ${row.name}`}
                          className="rounded-[var(--radius)] border border-[var(--border)] px-3 py-1.5 font-mono text-sm text-red-500"
                        >
                          ✕
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </section>
            ) : null}

            {uiMode === "advanced" ? (
            <section aria-label="Export">
              <h2 className="font-mono text-xs tracking-widest text-[var(--dim)] uppercase">
                Export — the spec is the artifact input
              </h2>
              {mode === "playbook" ? (
                <>
                  <p className="mt-2 text-sm text-[var(--dim)]">
                    The playbook JSON is the staging plan a renderer consumes:
                    the song, and for each section the strategy spec, its line
                    range, and the section's timed lines.
                  </p>
                  <ExportBlock
                    title="Playbook JSON"
                    value={playbookJson}
                    copied={copied === "json"}
                    onCopy={() => void copyText("json", playbookJson)}
                    onDownload={() => download("json", playbookJson, playbookName || "playbook")}
                  />
                  <DslExportBlock
                    title="Playbook DSL"
                    value={dslSource}
                    copied={copied === "dsl"}
                    dirty={dslDraft !== null}
                    canLoad={dslCheck.ok}
                    studioOpen={tab === "dsl"}
                    onCopy={() => void copyText("dsl", dslSource)}
                    onDownload={() => download("dsl", dslSource, playbookName || "playbook")}
                    onChange={(v) => setDslDraft(v)}
                    onLoad={() => loadDslFrom("main")}
                  />
                </>
              ) : (
                <>
                  <p className="mt-2 text-sm text-[var(--dim)]">
                    The JSON spec is the portable form of a strategy — moves,
                    spawn directives, links, addresses, and groups. The DSL
                    is the same strategy in the wordy, readable language —
                    edit it here or in the DSL studio tab and load it back
                    onto the stage. The CSS is a standalone approximation
                    for web use; what CSS can't express is noted in
                    comments.
                  </p>
                  <ExportBlock
                    title="Strategy JSON"
                    value={specJson}
                    copied={copied === "json"}
                    onCopy={() => void copyText("json", specJson)}
                    onDownload={() => download("json", specJson, strategyName || "strategy")}
                  />
                  <DslExportBlock
                    title="Strategy DSL"
                    value={dslSource}
                    copied={copied === "dsl"}
                    dirty={dslDraft !== null}
                    canLoad={dslCheck.ok}
                    studioOpen={tab === "dsl"}
                    onCopy={() => void copyText("dsl", dslSource)}
                    onDownload={() => download("dsl", dslSource, strategyName || "strategy")}
                    onChange={(v) => setDslDraft(v)}
                    onLoad={() => loadDslFrom("main")}
                  />
                  <ExportBlock
                    title="CSS"
                    value={specCss}
                    copied={copied === "css"}
                    onCopy={() => void copyText("css", specCss)}
                    onDownload={() => download("css", specCss, strategyName || "strategy")}
                  />
                </>
              )}
            </section>
            ) : null}
          </div>
        </div>
      </main>
      {/* Mobile switcher: a slide-in drawer from the hamburger,
          on every platform. It lists the three views plus the
          stage-only option and the layout toggle. Picking a view
          switches and closes it. */}
      {mobile && drawerOpen ? (
        <div className="fixed inset-0 z-50">
          <button
            type="button"
            aria-label="Close navigation menu"
            onClick={() => setDrawerOpen(false)}
            className="absolute inset-0 h-full w-full cursor-default bg-black/60"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Navigation"
            className="drawer-in absolute top-0 bottom-0 left-0 flex w-72 max-w-[85vw] flex-col gap-1 overflow-y-auto border-r border-[var(--border)] bg-[var(--surface)] p-4"
          >
            <div className="mb-2 flex items-center justify-between">
              <span className="font-mono text-xs tracking-widest text-[var(--dim)] uppercase">
                Views
              </span>
              <button
                type="button"
                aria-label="Close navigation menu"
                onClick={() => setDrawerOpen(false)}
                className="rounded-[var(--radius)] border border-[var(--border)] px-3 py-2"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            {viewOptions.map((v) => {
              const Icon = VIEW_ICONS[v.id];
              const active = tab === v.id;
              return (
                <button
                  key={v.id}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  onClick={() => goToView(v.id)}
                  className={`flex items-center gap-3 rounded-[var(--radius)] px-3 py-3 text-left font-mono text-base ${
                    active
                      ? "bg-[var(--accent)] font-bold text-black"
                      : "border border-[var(--border)]"
                  }`}
                >
                  <Icon size={20} aria-hidden="true" />
                  {v.label}
                </button>
              );
            })}
            <div className="my-3 border-t border-[var(--border)]" />
            <button
              type="button"
              aria-pressed={stageOnly}
              onClick={() => {
                if (stageOnly) exitStageOnly();
                else enterStageOnly();
                setDrawerOpen(false);
              }}
              className="flex items-center gap-3 rounded-[var(--radius)] border border-[var(--border)] px-3 py-3 text-left font-mono text-base"
            >
              <Maximize size={20} aria-hidden="true" />
              Stage only {stageOnly ? "on" : "off"}
            </button>
            <p className="mt-4 mb-1 font-mono text-xs text-[var(--dim)]">
              layout
            </p>
            <div className="flex gap-1" role="group" aria-label="Layout">
              <button
                type="button"
                aria-pressed={layoutKind === "mobile"}
                aria-label="Use the mobile layout"
                onClick={() => setLayout("mobile")}
                className={`flex items-center gap-1.5 rounded-[var(--radius)] px-3 py-2 font-mono text-sm ${
                  layoutKind === "mobile"
                    ? "bg-[var(--accent)] font-bold text-black"
                    : "border border-[var(--border)] text-[var(--dim)]"
                }`}
              >
                <Smartphone size={16} aria-hidden="true" />
                Mobile
              </button>
              <button
                type="button"
                aria-pressed={layoutKind === "desktop"}
                aria-label="Use the desktop layout"
                onClick={() => {
                  setLayout("desktop");
                  setDrawerOpen(false);
                }}
                className={`flex items-center gap-1.5 rounded-[var(--radius)] px-3 py-2 font-mono text-sm ${
                  layoutKind === "desktop"
                    ? "bg-[var(--accent)] font-bold text-black"
                    : "border border-[var(--border)] text-[var(--dim)]"
                }`}
              >
                <Monitor size={16} aria-hidden="true" />
                Desktop
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {/* Stage-only: everything but the stage is hidden; this is the
          way back. */}
      {mobile && stageOnly ? (
        <button
          type="button"
          onClick={exitStageOnly}
          aria-label="Exit stage only — show all controls"
          className="fixed right-3 z-40 flex items-center gap-2 rounded-full border border-[var(--accent)] bg-[var(--surface)] px-4 py-3 font-mono text-sm font-bold text-[var(--accent)] shadow-lg"
          style={{
            position: "fixed",
            right: 12,
            bottom: "calc(env(safe-area-inset-bottom, 0px) + 12px)",
          }}
        >
          <Minimize size={18} aria-hidden="true" />
          Show all
        </button>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Export block
// ---------------------------------------------------------------------------

function ExportBlock({
  title,
  value,
  copied,
  onCopy,
  onDownload,
}: {
  title: string;
  value: string;
  copied: boolean;
  onCopy: () => void;
  onDownload: () => void;
}) {
  return (
    <div className="mt-4">
      <div className="flex items-center gap-2">
        <h3 className="font-mono text-sm font-bold">{title}</h3>
        <button
          type="button"
          onClick={onCopy}
          aria-label={`Copy ${title}`}
          className="ml-auto rounded-[var(--radius)] border border-[var(--border)] px-3 py-1.5 font-mono text-sm"
        >
          {copied ? "Copied" : "Copy"}
        </button>
        <button
          type="button"
          onClick={onDownload}
          aria-label={`Download ${title}`}
          className="rounded-[var(--radius)] border border-[var(--border)] px-3 py-1.5 font-mono text-sm"
        >
          Download
        </button>
      </div>
      <pre className="mt-2 max-h-56 overflow-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all">
        {value}
      </pre>
    </div>
  );
}

// The DSL export block: same shape as the JSON/CSS blocks, but the text
// is editable — edit and load it back onto the stage, here or in the
// DSL studio tab (both edit the same draft).
function DslExportBlock({
  title,
  value,
  copied,
  dirty,
  canLoad,
  studioOpen,
  onCopy,
  onDownload,
  onChange,
  onLoad,
}: {
  title: string;
  value: string;
  copied: boolean;
  dirty: boolean;
  canLoad: boolean;
  /** While the DSL studio tab is active the IDE is the DSL editor —
   *  the export textbox is redundant and hides. */
  studioOpen?: boolean;
  onCopy: () => void;
  onDownload: () => void;
  onChange: (value: string) => void;
  onLoad: () => void;
}) {
  return (
    <div className="mt-4">
      <div className="flex items-center gap-2">
        <h3 className="font-mono text-sm font-bold">{title}</h3>
        <button
          type="button"
          onClick={onCopy}
          aria-label={`Copy ${title}`}
          className="ml-auto rounded-[var(--radius)] border border-[var(--border)] px-3 py-1.5 font-mono text-sm"
        >
          {copied ? "Copied" : "Copy"}
        </button>
        <button
          type="button"
          onClick={onDownload}
          aria-label={`Download ${title}`}
          className="rounded-[var(--radius)] border border-[var(--border)] px-3 py-1.5 font-mono text-sm"
        >
          Download
        </button>
        <button
          type="button"
          onClick={onLoad}
          disabled={!canLoad}
          aria-label={`Load ${title} onto the stage`}
          className="rounded-[var(--radius)] border border-[var(--accent)] px-3 py-1.5 font-mono text-sm text-[var(--accent)] disabled:opacity-40"
        >
          Load
        </button>
      </div>
      {studioOpen ? (
        <p className="mt-2 rounded-[var(--radius)] border border-dashed border-[var(--border)] px-3 py-4 text-xs text-[var(--dim)]">
          The DSL studio tab is open — the IDE is the editor for this
          DSL right now, so the textbox hides while it's active. Copy
          and Download still work from here.
        </p>
      ) : (
        <textarea
          value={value}
          onChange={(e) => onChange(e.target.value)}
          rows={10}
          spellCheck={false}
          aria-label={`${title} — editable`}
          className="mt-2 w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap"
        />
      )}
      {dirty && !studioOpen ? (
        <p className="mt-1 text-xs text-[var(--dim)]">
          Edited — press Load to put this DSL on the stage.
        </p>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// DSL studio — a miniature editor for the DSL: syntax highlighting, live
// parse errors in file:line:col form, and a compile & preview action
// that loads the text as the current strategy or playbook.
// ---------------------------------------------------------------------------

// Shared canvas for measuring editor text at the editor's font, so
// popups and the stepping spinner can sit at the caret.
let sharedMeasureCtx: CanvasRenderingContext2D | null | undefined;
function dslMeasureCtx(): CanvasRenderingContext2D | null {
  if (sharedMeasureCtx === undefined) {
    sharedMeasureCtx =
      typeof document !== "undefined"
        ? document.createElement("canvas").getContext("2d")
        : null;
    if (sharedMeasureCtx) {
      sharedMeasureCtx.font =
        "13px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
    }
  }
  return sharedMeasureCtx;
}

function DslStudioPanel({
  source,
  dirty,
  check,
  notice,
  warnings,
  env,
  lyrics,
  tabs,
  pendingClose,
  onSelectTab,
  onCloseTab,
  onNewTab,
  onConfirmClose,
  onCancelClose,
  resetLabel,
  onChange,
  onLoad,
  onReset,
}: {
  source: string;
  dirty: boolean;
  check:
    | {
        ok: true;
        parsed: ParsedDsl;
        workspace: { name: string; spec: StrategySpec }[];
      }
    | { ok: false; error: string };
  notice: string | null;
  warnings: string[];
  env: DslNameEnv;
  /** The lyrics of the song the playbook in the editor names —
   *  shown in a collapsed reference section. */
  lyrics: { title: string; lines: SongLine[] } | null;
  /** The workspace's open files: the main file first, then the
   *  strategy files, each with its own tab. */
  tabs: {
    id: string;
    label: string;
    kind: "strategy" | "playbook";
    dirty: boolean;
    closable: boolean;
    main: boolean;
    active: boolean;
  }[];
  /** A close was requested for a tab with unsaved changes — the ask
   *  is showing until the user answers it. */
  pendingClose: { id: string; label: string } | null;
  onSelectTab: (id: string) => void;
  onCloseTab: (id: string) => void;
  onNewTab: () => void;
  onConfirmClose: () => void;
  onCancelClose: () => void;
  /** The reset button's label: "Reset to current" for the main file
   *  (it follows the stage), "Revert file" for a strategy tab. */
  resetLabel: string;
  onChange: (value: string) => void;
  onLoad: () => void;
  onReset: () => void;
}) {
  const preRef = useRef<HTMLPreElement | null>(null);
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const html = useMemo(() => highlightDsl(source), [source]);
  const syncScroll = () => {
    if (preRef.current && taRef.current) {
      preRef.current.scrollTop = taRef.current.scrollTop;
      preRef.current.scrollLeft = taRef.current.scrollLeft;
      setScrollPos({
        top: taRef.current.scrollTop,
        left: taRef.current.scrollLeft,
      });
    }
  };

  // -- editor smarts: grammar-driven autocomplete, glue insertion
  // with placeholders, "did you mean" corrections, number stepping --
  //
  // The popup is *armed*, never ambient: it shows only while the
  // user is mid-edit on a token (an edit just happened) or after
  // they press Tab to ask for it. Moving the caret — arrowing
  // through a word, clicking — never opens it, and the analyzer
  // only ever offers tokens that are syntactically valid at the
  // caret, so a complete token or a complete line offers nothing.
  const [caret, setCaret] = useState(0);
  const caretRef = useRef(0);
  const [focused, setFocused] = useState(false);
  const [selIdx, setSelIdx] = useState(0);
  const [armed, setArmed] = useState(false);
  const [scrollPos, setScrollPos] = useState({ top: 0, left: 0 });
  const lastStepRef = useRef(0);
  // Set when a selection change comes from our own edit, so the
  // select handler doesn't mistake it for the user moving the caret.
  const navGuardRef = useRef(false);
  // Placeholder walk after a glue insertion: the ranges still to
  // fill, and which one is current.
  const phRef = useRef<{
    list: { start: number; end: number }[];
    idx: number;
  } | null>(null);

  const trackCaret = (el: HTMLTextAreaElement | null) => {
    const p = el?.selectionStart ?? 0;
    caretRef.current = p;
    setCaret(p);
  };

  const popup = useMemo<DslPopup | null>(
    () => (focused ? dslPopupAt(source, caret, env) : null),
    [source, caret, focused, env],
  );
  const popupVisible = armed && popup !== null;
  const popupKey =
    popup?.kind === "complete"
      ? `c:${popup.from}:${popup.items.map((i) => i.label).join("|")}`
      : popup?.kind === "correction"
        ? `x:${popup.from}:${popup.suggestion}`
        : "";
  useEffect(() => {
    setSelIdx(0);
  }, [popupKey]);

  const numSpan = useMemo(
    () => (focused ? numberSpanAt(source, caret) : null),
    [source, caret, focused],
  );

  // Pixel position of a source offset inside the editor (13px mono,
  // line-height 1.55, 12px padding), for the completion popup and the
  // number-stepping spinner.
  const xyFor = (offset: number): { x: number; y: number } => {
    const upto = source.slice(0, offset);
    const lines = upto.split("\n");
    const lineIdx = lines.length - 1;
    const lineText = lines[lineIdx]!;
    const ctx = dslMeasureCtx();
    const w = ctx ? ctx.measureText(lineText).width : lineText.length * 7.8;
    return {
      x: 12 + w - scrollPos.left,
      y: 12 + lineIdx * (13 * 1.55) - scrollPos.top,
    };
  };

  const applyEdit = (next: string, selStart: number, selEnd?: number) => {
    navGuardRef.current = true;
    onChange(next);
    caretRef.current = selStart;
    setCaret(selStart);
    requestAnimationFrame(() => {
      const ta = taRef.current;
      if (ta) {
        ta.focus();
        ta.setSelectionRange(selStart, selEnd ?? selStart);
      }
    });
  };

  /** Selects placeholder `idx` of the active walk, or ends the walk
   *  when it runs out — editing is normal again from there. */
  const selectPlaceholder = (idx: number) => {
    const ph = phRef.current;
    if (!ph || idx >= ph.list.length) {
      phRef.current = null;
      return;
    }
    ph.idx = idx;
    const target = ph.list[idx]!;
    navGuardRef.current = true;
    caretRef.current = target.start;
    setCaret(target.start);
    requestAnimationFrame(() => {
      const ta = taRef.current;
      if (ta) {
        ta.focus();
        ta.setSelectionRange(target.start, target.end);
      }
    });
  };

  const acceptCompletion = (item: DslCompletionItem) => {
    if (!popup || popup.kind !== "complete") return;
    const { from, to } = popup;
    let insert = item.insert;
    if (!item.placeholders && insert === item.label) {
      // A plain keyword: follow it with a space unless one (or a
      // punctuation mark) is already there.
      const after = source.slice(to, to + 1);
      if (!item.label.endsWith("[") && !/[\s,)}\].]/.test(after)) {
        insert = `${insert} `;
      }
    }
    const next = source.slice(0, from) + insert + source.slice(to);
    const delta = insert.length - (to - from);
    if (item.placeholders && item.placeholders.length > 0) {
      // Glue insertion: the composite lands with its holes as
      // placeholders; the caret goes on the first one, selected.
      const list = item.placeholders.map((p) => ({
        start: from + p.start,
        end: from + p.end,
      }));
      phRef.current = { list, idx: 0 };
      applyEdit(next, list[0]!.start, list[0]!.end);
      setArmed(true);
      return;
    }
    if (phRef.current) {
      // This accept fills the current placeholder: shift the
      // remaining ones past the edit and walk to the next.
      const ph = phRef.current;
      const rest = ph.list
        .slice(ph.idx + 1)
        .map((p) => ({
          start: p.start >= to ? p.start + delta : p.start,
          end: p.end >= to ? p.end + delta : p.end,
        }));
      phRef.current = rest.length > 0 ? { list: rest, idx: 0 } : null;
      if (rest.length > 0) {
        applyEdit(next, rest[0]!.start, rest[0]!.end);
      } else {
        applyEdit(next, from + insert.length);
      }
      setArmed(true);
      return;
    }
    phRef.current = null;
    applyEdit(next, from + insert.length);
    // Chain into the next slot (after `ease`, the easings; after a
    // prim, its targets): the analyzer returns nothing where no
    // slot is open, so this never pops up uninvited.
    setArmed(true);
  };

  const acceptCorrection = () => {
    if (!popup || popup.kind !== "correction") return;
    const next =
      source.slice(0, popup.from) + popup.suggestion + source.slice(popup.to);
    phRef.current = null;
    applyEdit(next, popup.from + popup.suggestion.length);
    setArmed(false);
  };

  /**
   * Keeps the placeholder ranges honest across a user edit: an edit
   * inside the current placeholder resizes it (and typing a single
   * character over a single-character placeholder — a `1` in a
   * range — walks straight to the next one); an edit before them
   * shifts them; an edit anywhere else ends the walk.
   */
  const adjustPlaceholders = (oldSrc: string, newSrc: string) => {
    const ph = phRef.current;
    if (!ph) return;
    let d0 = 0;
    const minLen = Math.min(oldSrc.length, newSrc.length);
    while (d0 < minLen && oldSrc[d0] === newSrc[d0]) d0 += 1;
    let dOld = oldSrc.length;
    let dNew = newSrc.length;
    while (dOld > d0 && dNew > d0 && oldSrc[dOld - 1] === newSrc[dNew - 1]) {
      dOld -= 1;
      dNew -= 1;
    }
    const delta = newSrc.length - oldSrc.length;
    const cur = ph.list[ph.idx];
    if (!cur) {
      phRef.current = null;
      return;
    }
    if (dOld <= cur.start) {
      ph.list = ph.list.map((p) => ({
        start: p.start + delta,
        end: p.end + delta,
      }));
      return;
    }
    if (d0 >= cur.start && dOld <= cur.end) {
      const wasSingle = cur.end - cur.start === 1;
      const replacement = newSrc.slice(d0, dNew);
      const rest = ph.list
        .slice(ph.idx + 1)
        .map((p) => ({ start: p.start + delta, end: p.end + delta }));
      if (wasSingle && replacement.length === 1 && d0 === cur.start && dOld === cur.end) {
        // Filled in one keystroke: walk on.
        phRef.current = rest.length > 0 ? { list: rest, idx: 0 } : null;
        if (rest.length > 0) {
          const target = rest[0]!;
          requestAnimationFrame(() => {
            navGuardRef.current = true;
            const ta = taRef.current;
            if (ta) ta.setSelectionRange(target.start, target.end);
            caretRef.current = target.start;
            setCaret(target.start);
          });
        }
        return;
      }
      ph.list = [
        ...ph.list.slice(0, ph.idx),
        { start: cur.start, end: cur.end + delta },
        ...rest,
      ];
      return;
    }
    phRef.current = null;
  };

  // Number stepping. Numbers are rational and keep the form they
  // were written in; the step unit is the unit of the literal as
  // written, and for a fraction that unit is REMEMBERED per number:
  // 1/8 steps in eighths while the display reduces at each stop
  // (1/8 -> 1/4 -> 3/8 -> 1/2 -> 5/8), never re-basing to the
  // reduced display. The memory holds while the number's text is
  // exactly what stepping produced — retyping the value (or any
  // other edit to it) re-bases the unit to the new literal.
  // Percentages step in points: nudge 1, leap (Ctrl) 5, Ctrl+Shift
  // 25; wipe (Shift) is the rapid 1-point retrigger from the key
  // handler's debounce. Decimals step by their written precision
  // (0.35 by 0.01, 2.4s by 0.1). The ladder itself — the mult
  // argument and the debounce — is unchanged.
  const stepMemRef = useRef<{
    start: number;
    text: string;
    unitNum: number;
    unitDen: number;
  } | null>(null);

  const stepNumber = (dir: 1 | -1, mult: number) => {
    const span = numberSpanAt(source, caretRef.current);
    if (!span) return;
    const spanText = source.slice(span.start, span.end);
    const numText = span.unit
      ? spanText.slice(0, spanText.length - span.unit.length)
      : spanText;
    if (span.form === "fraction") {
      const mem = stepMemRef.current;
      const remembered =
        mem !== null && mem.start === span.start && mem.text === spanText;
      const unitNum = remembered ? mem.unitNum : span.unitNum;
      const unitDen = remembered ? mem.unitDen : span.unitDen;
      if (unitDen === 0) return;
      // value ± dir × mult × unit, in exact rational arithmetic;
      // the display reduces, the unit doesn't.
      const r = makeRational(
        span.rnum * unitDen + dir * mult * unitNum * span.rden,
        span.rden * unitDen,
      );
      const body = r.den === 1 ? String(r.num) : `${r.num}/${r.den}`;
      const text = body + (span.unit ?? "");
      stepMemRef.current = { start: span.start, text, unitNum, unitDen };
      applyEdit(
        source.slice(0, span.start) + text + source.slice(span.end),
        span.start + text.length,
      );
      return;
    }
    if (span.form === "percent") {
      const points = mult === 1 ? 1 : mult === 10 ? 5 : 25;
      const next = Math.round((span.value + dir * points) * 1e10) / 1e10;
      const text = `${decimalText(next, span.decimals, numText)}%`;
      applyEdit(
        source.slice(0, span.start) + text + source.slice(span.end),
        span.start + text.length,
      );
      return;
    }
    const unit = span.decimals > 0 ? Math.pow(10, -span.decimals) : 1;
    const next = Math.round((span.value + dir * unit * mult) * 1e10) / 1e10;
    const text = decimalText(next, span.decimals, numText) + (span.unit ?? "");
    applyEdit(
      source.slice(0, span.start) + text + source.slice(span.end),
      span.start + text.length,
    );
  };

  const onEditorKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    // With the completion popup open, the arrows choose and Tab
    // accepts — they don't step numbers or move the caret.
    if (popupVisible && popup) {
      if (popup.kind === "complete") {
        if (e.key === "Tab") {
          e.preventDefault();
          acceptCompletion(popup.items[selIdx] ?? popup.items[0]!);
          return;
        }
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setSelIdx((i) => Math.min(popup.items.length - 1, i + 1));
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          setSelIdx((i) => Math.max(0, i - 1));
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          setArmed(false);
          return;
        }
      } else {
        // A "did you mean" correction: Tab or Enter takes it.
        if (e.key === "Tab" || e.key === "Enter") {
          e.preventDefault();
          acceptCorrection();
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          setArmed(false);
          return;
        }
      }
    }
    if (e.key === "Tab") {
      e.preventDefault();
      // Walking a glue insertion's placeholders comes next; after
      // that, Tab is the explicit "give me completions here" —
      // where nothing is valid (a complete token, a complete line)
      // it does nothing at all.
      if (phRef.current) {
        selectPlaceholder(phRef.current.idx + 1);
        return;
      }
      if (popup) setArmed(true);
      return;
    }
    if (e.key === "Escape") {
      phRef.current = null;
      return;
    }
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      if (numberSpanAt(source, caretRef.current)) {
        e.preventDefault();
        const dir = e.key === "ArrowUp" ? 1 : -1;
        // Nudge: one unit, debounced so holding the key doesn't run
        // away. Wipe (Shift): one unit, rapid retrigger. Leap
        // (Ctrl): ×10. Ctrl+Shift: ×25.
        const mult = e.ctrlKey && e.shiftKey ? 25 : e.ctrlKey ? 10 : 1;
        const debounce =
          e.ctrlKey && e.shiftKey ? 60 : e.shiftKey ? 30 : 120;
        const now = performance.now();
        if (now - lastStepRef.current < debounce) return;
        lastStepRef.current = now;
        stepNumber(dir as 1 | -1, mult);
      }
    }
  };
  const summary = check.ok
    ? (check.parsed.kind === "strategy"
        ? `strategy “${check.parsed.name}” — ${check.parsed.spec.moves.length} moves, ${check.parsed.spec.directives.length} directives, ${check.parsed.spec.groups.length} groups`
        : `playbook “${check.parsed.name}” — ${check.parsed.sections.length} sections`) +
      (check.workspace.length > 0
        ? ` · +${check.workspace.length} workspace ${check.workspace.length === 1 ? "strategy" : "strategies"} defined alongside`
        : "")
    : null;
  return (
    <section aria-label="DSL studio" className="mt-6">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-mono text-xs tracking-widest text-[var(--dim)] uppercase">
          DSL studio — write a strategy or a playbook
        </h2>
        <button
          type="button"
          onClick={onLoad}
          disabled={!check.ok}
          className="ml-auto rounded-[var(--radius)] bg-[var(--accent)] px-4 py-2 font-mono text-sm font-bold text-black disabled:opacity-40"
        >
          Compile &amp; preview
        </button>
        <button
          type="button"
          onClick={onReset}
          disabled={!dirty}
          className="rounded-[var(--radius)] border border-[var(--border)] px-4 py-2 font-mono text-sm disabled:opacity-40"
        >
          {resetLabel}
        </button>
      </div>
      <div
        role="tablist"
        aria-label="Open files in the workspace"
        className="mt-3 flex flex-wrap items-stretch gap-1"
      >
        {tabs.map((t) => (
          <div
            key={t.id}
            className={`flex items-center overflow-hidden rounded-t-md border font-mono text-xs ${
              t.active
                ? "border-[#155e75] bg-[#12151a] text-white"
                : "border-[var(--border)] bg-[var(--surface)] text-[var(--dim)]"
            }`}
          >
            <button
              type="button"
              role="tab"
              aria-selected={t.active}
              aria-label={`Open file ${t.label}`}
              onClick={() => onSelectTab(t.id)}
              className="px-3 py-2"
            >
              {t.label}
              <span className="ml-2 text-[10px] tracking-wide uppercase opacity-70">
                {t.main ? `${t.kind} · stage` : t.kind}
              </span>
              {t.dirty ? (
                <>
                  <span aria-hidden className="ml-2 text-amber-400">
                    ●
                  </span>
                  <span className="sr-only">(unsaved changes)</span>
                </>
              ) : null}
            </button>
            {t.closable ? (
              <button
                type="button"
                aria-label={`Close file ${t.label}`}
                onClick={() => onCloseTab(t.id)}
                className="px-2 py-2 hover:text-red-400"
              >
                ✕
              </button>
            ) : null}
          </div>
        ))}
        <button
          type="button"
          onClick={onNewTab}
          aria-label="New strategy file"
          className="rounded-t-md border border-dashed border-[var(--border)] px-3 py-2 font-mono text-xs text-[var(--dim)]"
        >
          + New strategy
        </button>
      </div>
      <p className="mt-2 text-xs text-[var(--dim)]">
        The workspace is the main file — the playbook or strategy on
        the stage — plus the strategy files open beside it. A{" "}
        <span className="font-mono">use</span> in any file resolves
        strategies defined in the other open files first: that's the
        workspace namespace. Each tab keeps its own text, so switching
        loses nothing; closing a tab with unsaved changes asks first.
      </p>
      {pendingClose ? (
        <div
          role="alertdialog"
          aria-label="Close file with unsaved changes"
          className="mt-3 flex flex-wrap items-center gap-2 rounded-[var(--radius)] border border-amber-600 bg-[#12151a] px-3 py-2"
        >
          <p className="font-mono text-xs text-amber-200">
            “{pendingClose.label}” has unsaved changes — close it
            anyway?
          </p>
          <button
            type="button"
            onClick={onConfirmClose}
            className="ml-auto rounded-[var(--radius)] border border-amber-600 px-3 py-1.5 font-mono text-xs text-amber-200"
          >
            Close anyway
          </button>
          <button
            type="button"
            onClick={onCancelClose}
            className="rounded-[var(--radius)] border border-[var(--border)] px-3 py-1.5 font-mono text-xs"
          >
            Keep editing
          </button>
        </div>
      ) : null}
      <div className="relative mt-3 overflow-hidden rounded-[var(--radius)] border border-[#23262d] bg-[#0b0d10]">
        <pre
          ref={preRef}
          aria-hidden
          className="pointer-events-none absolute inset-0 overflow-hidden p-3 font-mono text-[13px] leading-[1.55] whitespace-pre text-[#e8e9ea]"
          dangerouslySetInnerHTML={{ __html: `${html}\n` }}
        />
        <textarea
          ref={taRef}
          value={source}
          onChange={(e) => {
            // An edit arms the popup: the user is mid-edit on a
            // token, which is the only ambient trigger it has.
            adjustPlaceholders(source, e.target.value);
            navGuardRef.current = true;
            onChange(e.target.value);
            trackCaret(e.target);
            setArmed(true);
          }}
          onScroll={syncScroll}
          onKeyDown={onEditorKeyDown}
          onKeyUp={(e) => trackCaret(e.currentTarget)}
          onClick={(e) => trackCaret(e.currentTarget)}
          onSelect={(e) => {
            trackCaret(e.currentTarget);
            if (navGuardRef.current) {
              navGuardRef.current = false;
              return;
            }
            // The user moved the caret themselves (arrows, click):
            // no popup follows the caret around, and any placeholder
            // walk is over.
            setArmed(false);
            phRef.current = null;
          }}
          onFocus={(e) => {
            setFocused(true);
            trackCaret(e.currentTarget);
          }}
          onBlur={() => {
            window.setTimeout(() => {
              setFocused(false);
              setArmed(false);
              phRef.current = null;
            }, 150);
          }}
          spellCheck={false}
          aria-label="DSL source editor"
          className="relative block h-[340px] w-full resize-y overflow-auto bg-transparent p-3 font-mono text-[13px] leading-[1.55] whitespace-pre text-transparent caret-[#22d3ee]"
        />
        {popupVisible && popup?.kind === "complete" ? (
          <div
            role="listbox"
            aria-label="DSL completions"
            className="absolute z-20 min-w-36 overflow-hidden rounded-md border border-[#155e75] bg-[#12151a] shadow-lg"
            style={{
              left: Math.max(
                4,
                Math.min(
                  xyFor(popup.from).x,
                  (taRef.current?.clientWidth ?? 320) - 160,
                ),
              ),
              top: xyFor(popup.from).y + 24,
            }}
          >
            {popup.items.map((item, i) => (
              <button
                key={item.label}
                type="button"
                role="option"
                aria-selected={i === selIdx}
                onMouseDown={(e) => {
                  e.preventDefault();
                  acceptCompletion(item);
                }}
                className={`block w-full px-3 py-1.5 text-left font-mono text-[13px] ${
                  i === selIdx
                    ? "bg-[#164e63] text-white"
                    : "text-[#c9d1d9]"
                }`}
              >
                {item.label}
                {item.detail ? (
                  <span className="ml-2 text-[11px] text-[#7dd3fc]">
                    {item.detail}
                  </span>
                ) : null}
              </button>
            ))}
          </div>
        ) : null}
        {popupVisible && popup?.kind === "correction" ? (
          <div
            className="absolute z-20 overflow-hidden rounded-md border border-amber-600 bg-[#12151a] shadow-lg"
            style={{
              left: Math.max(
                4,
                Math.min(
                  xyFor(popup.from).x,
                  (taRef.current?.clientWidth ?? 320) - 220,
                ),
              ),
              top: xyFor(popup.from).y + 24,
            }}
          >
            <button
              type="button"
              aria-label={`Did you mean ${popup.suggestion}?`}
              onMouseDown={(e) => {
                e.preventDefault();
                acceptCorrection();
              }}
              className="block w-full px-3 py-1.5 text-left font-mono text-[13px] text-amber-300"
            >
              did you mean:{" "}
              <span className="font-bold text-amber-100">
                {popup.suggestion}
              </span>
              ?
            </button>
          </div>
        ) : null}
        {numSpan && !popupVisible ? (
          <div
            className="absolute z-20 flex flex-col overflow-hidden rounded border border-[#155e75] bg-[#12151a]"
            style={{
              left: Math.min(
                xyFor(numSpan.end).x + 3,
                (taRef.current?.clientWidth ?? 320) - 18,
              ),
              // Centered on the number's glyph: each arrow is about
              // half the 13px character height, so the stacked pair
              // occupies the same vertical space as the character.
              top: Math.max(2, xyFor(numSpan.start).y + 2),
            }}
          >
            <button
              type="button"
              tabIndex={-1}
              aria-label="Step number up — or use the arrow keys while the caret is in a number"
              onMouseDown={(e) => {
                e.preventDefault();
                stepNumber(1, 1);
              }}
              className="min-h-0 px-0.5 font-mono text-[7px] leading-none text-[#7dd3fc]"
            >
              ▲
            </button>
            <button
              type="button"
              tabIndex={-1}
              aria-label="Step number down — or use the arrow keys while the caret is in a number"
              onMouseDown={(e) => {
                e.preventDefault();
                stepNumber(-1, 1);
              }}
              className="min-h-0 px-0.5 font-mono text-[7px] leading-none text-[#7dd3fc]"
            >
              ▼
            </button>
          </div>
        ) : null}
      </div>
      {check.ok ? (
        <p className="mt-2 font-mono text-xs text-emerald-500">
          parses clean — {summary}
          {dirty ? " · edited, not loaded yet" : ""}
        </p>
      ) : (
        <p role="alert" className="mt-2 font-mono text-xs text-red-500">
          {check.error}
        </p>
      )}
      {notice ? (
        <p className="mt-1 font-mono text-xs text-[var(--accent)]">{notice}</p>
      ) : null}
      {warnings.length > 0 ? (
        <ul className="mt-1 flex flex-col gap-1">
          {warnings.map((w, i) => (
            <li key={i} className="font-mono text-xs text-amber-500">
              {w}
            </li>
          ))}
        </ul>
      ) : null}
      {lyrics ? (
        <details className="mt-3">
          <summary className="cursor-pointer font-mono text-xs text-[var(--dim)]">
            Lyrics — {lyrics.title} · {lyrics.lines.length} lines
          </summary>
          <ol className="mt-2 max-h-64 overflow-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3 font-mono text-[11px] leading-relaxed">
            {lyrics.lines.map((l, i) => (
              <li key={i} className="flex gap-2">
                <span className="w-7 shrink-0 text-right text-[var(--dim)]">
                  {i + 1}
                </span>
                <span className="w-24 shrink-0 text-[var(--dim)]">
                  {fmtClock(l.start)}–{fmtClock(l.end)}
                </span>
                <span className="min-w-0">{l.text}</span>
              </li>
            ))}
          </ol>
          <p className="mt-1 text-xs text-[var(--dim)]">
            Reference only — the line numbers are the ones sections
            count (`lines 23..30` is lines 23 through 30 here). Collapsed
            by default so it stays out of the way until you need it.
          </p>
        </details>
      ) : null}
      <details className="mt-3">
        <summary className="cursor-pointer font-mono text-xs text-[var(--dim)]">
          Grammar cheat sheet
        </summary>
        <pre className="mt-2 overflow-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3 font-mono text-[11px] leading-relaxed whitespace-pre">{`strategy "the slam" {
  rotation word, pivot (50%, -120%), -38deg -> 0deg, 0.35s fixed, ease ease-out-back
  position word, y 180px -> 0px, 0.35s fixed
  skew chars of word[2], -12deg -> 0deg, 0.3s fixed, stagger 0.35
  content line, replace "signal" with "SIGNAL" morph chars, 0.5s fixed
  create dust as text "dust", at word[1], duration 0.3s, lifetime 0.6s {
    opacity word, 0.9 -> 0, 0.6s fixed
  }
}

playbook "demo_song" for song demo_song {
  group hook = lines 23..30
  section verse-1, lines 5..22 {
    use "tracking bloom" @ v2
    use "the slam" on word[3] of line 9
  }
}

namespaces: use "name" resolves workspace first — a strategy defined
  in this same text, then your saved strategies, then the builder —
  and a workspace strategy shadows a system one of the same name.
  the system library (the starter presets) is auto-imported, and its
  copy is always reachable as use "@system/name". other people's
  strategies are addressed by handle, use "@handle/name" — those
  namespaces aren't connected to the playground yet
targets: word[3], word[3] of line 9, line[9], chars of word[2],
  chars 1..4 of word[2], words of line[3], group[hook], spawned[dust],
  word / line / chars of block for a whole scope
clauses: 0.35s fixed · stagger 0.35 (a fraction) · ease ease-out-cubic ·
  start 0.9s · on <target> · hold 0.2s
condition links: when <unit>.<attr> <cmp> <value> then <prim | create> —
  fires once, the moment the condition becomes true. attrs: opacity,
  position.x, position.y, scale, rotation · cmps: == != < <= > >= ·
  or: when word[3] is visible then … / is not visible
  e.g. when word[1].opacity >= 0.1 then rotation word[1], -32deg -> 0deg,
    1.6s fixed — the rotation starts while the word is still faint,
    so the fade and the turn read as one coupled motion
numbers: rational, not floats — 1/2, .5, 0.5 and 50% are the same
  value wherever a fraction fits (stagger, opacity, swap-at,
  condition thresholds), and the form you write is the form that
  stays: exports write fractions and percents back as written, and
  the compiled JSON carries the exact rational { num, den }`}</pre>
      </details>
      <details className="mt-3">
        <summary className="cursor-pointer font-mono text-xs text-[var(--dim)]">
          Editor reference — completion &amp; number stepping
        </summary>
        <div className="mt-2 flex flex-col gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3 text-xs leading-relaxed">
          <p>
            <strong>Tabs &amp; the workspace.</strong> The studio holds
            several files at once: the main file — the playbook or
            strategy loaded on the stage — and any strategy files you
            open beside it: a preset or a saved strategy from the
            right rail, or <span className="font-mono">+ New
            strategy</span>. Each tab keeps its own text, so switching
            between files loses nothing. Together the open files are
            the workspace: a{" "}
            <span className="font-mono">use "name"</span> in the
            playbook resolves a strategy defined in another open tab
            before the saved store and the system library, and an
            unqualified name always prefers the workspace copy (the
            system copy stays reachable as{" "}
            <span className="font-mono">@system/name</span>). Opening a
            preset or saved strategy that's already registered in the
            workspace does nothing — it's already here. A tab marked
            ● has unsaved changes; closing it asks first. Compile &amp;
            preview compiles the file in the active tab: a strategy
            tab loads that strategy onto the stage, and the playbook
            tab loads the playbook with the whole workspace behind it.
          </p>
          <p>
            <strong>Autocomplete.</strong> The editor knows the grammar
            position at the caret and only ever offers tokens that are
            syntactically valid there: easings after{" "}
            <span className="font-mono">ease</span>,{" "}
            <span className="font-mono">fixed</span> /{" "}
            <span className="font-mono">stretch</span> after a duration,
            prim names at the start of a statement, targets after a
            prim, attributes after{" "}
            <span className="font-mono">when word[3].</span> — and after{" "}
            <span className="font-mono">opacity chars of</span> it
            offers units, never a prim name, because a prim name isn't
            valid there. Where nothing is valid, no popup appears at
            all. The popup opens only while you're editing a token —
            typing a character that starts one, or deleting a character
            so a token goes partial — or when you press{" "}
            <span className="font-mono">Tab</span> to ask for it. Just
            moving the caret (arrowing through a word, clicking) never
            opens it, and a token that's already complete, or a line
            that's already complete and valid, offers nothing —{" "}
            <span className="font-mono">Tab</span> there does nothing.
            Click a suggestion or press{" "}
            <span className="font-mono">Tab</span> to accept it;{" "}
            <span className="font-mono">↑</span>/
            <span className="font-mono">↓</span> choose,{" "}
            <span className="font-mono">Esc</span> dismisses. A token
            that's invalid but close to a valid one —{" "}
            <span className="font-mono">opacityx</span> — gets a
            different popup instead: “did you mean: opacity?”, and{" "}
            <span className="font-mono">Tab</span> or{" "}
            <span className="font-mono">Enter</span> takes the
            correction.
          </p>
          <p>
            <strong>Glue insertion &amp; placeholders.</strong> Some
            tokens can't stand alone — they require the rest of a
            composite after them — so accepting one inserts the whole
            composite: <span className="font-mono">chars</span> inserts{" "}
            <span className="font-mono">chars of word</span>,{" "}
            <span className="font-mono">use</span> inserts{" "}
            <span className="font-mono">use "name"</span>, a{" "}
            <span className="font-mono">section</span> inserts its
            header and braces. The parts still to fill in are
            placeholders: the caret lands on the first one, selected,
            so the next thing you type replaces it, and{" "}
            <span className="font-mono">Tab</span> walks to the next
            one. When the last placeholder is filled, editing is
            normal again. Clicking a starter preset while this tab is
            open appends its DSL to the editor as a workspace strategy
            block — unless it's already registered here, in which case
            the click does nothing.
          </p>
          <p>
            <strong>Namespaces.</strong> In a{" "}
            <span className="font-mono">use</span>, an unqualified name
            resolves workspace-first — a strategy defined in this same
            text, then your saved strategies, then the builder — and
            shadows a system strategy of the same name. The system
            library (the starter presets) is auto-imported and always
            reachable explicitly as{" "}
            <span className="font-mono">@system/name</span>; other
            people's namespaces are addressed{" "}
            <span className="font-mono">@handle/name</span>, npm-style,
            and aren't connected to the playground yet. The completion
            popup tags each offered name with its namespace.
          </p>
          <p>
            <strong>Number stepping.</strong> Put the caret inside a
            number and a small ▲▼ spinner appears next to it — that
            spinner is the signal that the arrow keys now step the
            number instead of moving the caret.{" "}
            <span className="font-mono">↑</span>/
            <span className="font-mono">↓</span> nudge one unit at a
            time, debounced, so holding the key doesn't run away.{" "}
            <span className="font-mono">Shift+↑/↓</span> wipes: the same
            one-unit step, but retriggering rapidly.{" "}
            <span className="font-mono">Ctrl+↑/↓</span> leaps ×10;{" "}
            <span className="font-mono">Ctrl+Shift+↑/↓</span> leaps ×25.
            The unit follows the literal as written — a decimal steps
            by its own precision (
            <span className="font-mono">0.35</span> by 0.01,{" "}
            <span className="font-mono">2.4s</span> by 0.1), a fraction
            steps by its denominator (
            <span className="font-mono">1/8</span> by 1/8), and a
            percentage steps in points (nudge 1, leap 5) — and the
            spinner arrows themselves step one unit per click.
          </p>
          <p>
            <strong>Rational numbers.</strong> Numbers are rational,
            not floats, and the editor keeps the form you wrote:{" "}
            <span className="font-mono">1/2</span>,{" "}
            <span className="font-mono">.5</span>,{" "}
            <span className="font-mono">0.5</span> and{" "}
            <span className="font-mono">50%</span> are the same value,
            and each stays written that way — in the editor, in the
            DSL export, everywhere. The compiled JSON carries the
            exact rational ({"{ num, den }"}) for the renderer to
            convert, so <span className="font-mono">1/3</span> is
            exact, not 0.333… Stepping a fraction steps by the unit
            of the literal as written, and that unit is remembered:
            <span className="font-mono"> 1/8</span> steps in eighths
            while the display reduces at each stop —{" "}
            <span className="font-mono">1/8 → 1/4 → 3/8 → 1/2</span> —
            never changing the unit. Retyping the value re-bases the
            unit to the new literal.
          </p>
        </div>
      </details>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Shared field styling
// ---------------------------------------------------------------------------

const inputCls =
  "w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5 font-mono text-sm";
const labelCls = "block font-mono text-[11px] text-[var(--dim)]";

function NumField({
  id,
  label,
  value,
  min,
  max,
  step,
  onChange,
  hint,
}: {
  id: string;
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange: (v: number) => void;
  hint?: string;
}) {
  return (
    <div>
      <label className={labelCls} htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        type="number"
        min={min}
        max={max}
        step={step ?? 1}
        value={value}
        onChange={(e) => onChange(e.target.valueAsNumber || 0)}
        className={inputCls}
      />
      {hint ? <p className="mt-0.5 text-[11px] text-[var(--dim)]">{hint}</p> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Move card
// ---------------------------------------------------------------------------

function MoveCard({
  move,
  index,
  simple = false,
  total,
  moves,
  effStart,
  link,
  directives,
  groups,
  onPatch,
  onParam,
  onShift,
  onDuplicate,
  onRemove,
  onLink,
}: {
  move: Move;
  index: number;
  /** Simple mode: only the settings an end user is most likely to
   * change — which prim, how strong, how long (duration + mode), and
   * easing. Addressing, start, stagger, links, and advanced params
   * hide; their values are untouched. */
  simple?: boolean;
  total: number;
  moves: Move[];
  effStart: number;
  link?: PrimLink;
  directives: SpawnDirective[];
  groups: TextGroup[];
  onPatch: (patch: Partial<Move>) => void;
  onParam: (key: string, value: ParamValue) => void;
  onShift: (dir: -1 | 1) => void;
  onDuplicate: () => void;
  onRemove: () => void;
  onLink: (fromId: string | null, offset: number) => void;
}) {
  const def = PRIM_BY_ID[move.prim];
  const target: Target = move.target ?? { kind: "all" };
  const targetSelectValue =
    target.kind === "spawn"
      ? `spawn:${target.directive}`
      : target.kind === "group"
        ? `group:${target.group}`
        : target.kind;

  const setTarget = (value: string) => {
    if (value === "all") onPatch({ target: { kind: "all" } });
    else if (value === "word")
      onPatch({ target: { kind: "word", index: target.kind === "word" ? target.index : 0 } });
    else if (value === "line")
      onPatch({ target: { kind: "line", index: target.kind === "line" ? target.index : 0 } });
    else if (value === "char")
      onPatch({
        target: {
          kind: "char",
          word: target.kind === "char" ? target.word : 0,
          char: target.kind === "char" ? target.char : 0,
        },
      });
    else if (value.startsWith("spawn:"))
      onPatch({ target: { kind: "spawn", directive: value.slice(6) } });
    else if (value.startsWith("group:"))
      onPatch({ target: { kind: "group", group: value.slice(6) } });
  };

  return (
    <article
      className={`rounded-[var(--radius)] border bg-[var(--surface)] px-3 py-3 ${
        move.enabled ? "border-[var(--border)]" : "border-[var(--border)] opacity-60"
      }`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex min-h-9 items-center gap-2 font-mono text-sm">
          <input
            type="checkbox"
            checked={move.enabled}
            onChange={(e) => onPatch({ enabled: e.target.checked })}
            aria-label={`Enable ${def.name} move ${index + 1}`}
            className="h-5 w-5 accent-[var(--accent)]"
          />
          <span className="font-bold">
            {index + 1}. {def.name}
          </span>
        </label>
        <label className="ml-auto flex items-center gap-2 font-mono text-xs text-[var(--dim)]">
          at
          <select
            aria-label={`Granularity for ${def.name} move ${index + 1}`}
            value={move.granularity}
            onChange={(e) => onPatch({ granularity: e.target.value as Granularity })}
            className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5 text-sm text-[var(--text)]"
          >
            {GRANULARITIES.map((g) => (
              <option key={g.id} value={g.id}>
                {g.label}
              </option>
            ))}
          </select>
        </label>
        <div className="flex gap-1">
          {!simple ? (
            <>
              <button
                type="button"
                onClick={() => onShift(-1)}
                disabled={index === 0}
                aria-label={`Move ${def.name} move ${index + 1} earlier`}
                className="rounded-[var(--radius)] border border-[var(--border)] px-2.5 py-1.5 font-mono text-sm disabled:opacity-40"
              >
                ↑
              </button>
              <button
                type="button"
                onClick={() => onShift(1)}
                disabled={index === total - 1}
                aria-label={`Move ${def.name} move ${index + 1} later`}
                className="rounded-[var(--radius)] border border-[var(--border)] px-2.5 py-1.5 font-mono text-sm disabled:opacity-40"
              >
                ↓
              </button>
              <button
                type="button"
                onClick={onDuplicate}
                aria-label={`Duplicate ${def.name} move ${index + 1}`}
                className="rounded-[var(--radius)] border border-[var(--border)] px-2.5 py-1.5 font-mono text-sm"
              >
                ⧉
              </button>
            </>
          ) : null}
          <button
            type="button"
            onClick={onRemove}
            aria-label={`Remove ${def.name} move ${index + 1}`}
            className="rounded-[var(--radius)] border border-[var(--border)] px-2.5 py-1.5 font-mono text-sm text-red-500"
          >
            ✕
          </button>
        </div>
      </div>

      {!simple ? (
        <>
          <p className="mt-1.5 text-xs text-[var(--dim)]">{def.blurb}</p>
          <p className="text-xs text-[var(--accent)]">strong suit: {def.strongSuit}</p>
        </>
      ) : null}

      {/* addressing */}
      {!simple ? (
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <div className="min-w-44 flex-1">
          <label className={labelCls} htmlFor={`${move.id}-target`}>
            target — whole scope, or one addressed unit
          </label>
          <select
            id={`${move.id}-target`}
            value={targetSelectValue}
            onChange={(e) => setTarget(e.target.value)}
            className={inputCls}
          >
            <option value="all">whole scope (granularity)</option>
            <option value="word">one word…</option>
            <option value="line">one line…</option>
            <option value="char">one char in one word…</option>
            {directives.map((d) => (
              <option key={d.id} value={`spawn:${d.id}`}>
                spawned unit: {directiveLabel(d)}
              </option>
            ))}
            {groups.map((g) => (
              <option key={g.id} value={`group:${g.id}`}>
                group: {g.name}
              </option>
            ))}
          </select>
        </div>
        {target.kind === "word" ? (
          <div className="w-28">
            <NumField
              id={`${move.id}-target-word`}
              label="word # (1-based)"
              value={target.index + 1}
              min={1}
              onChange={(v) =>
                onPatch({ target: { kind: "word", index: Math.max(0, v - 1) } })
              }
            />
          </div>
        ) : null}
        {target.kind === "line" ? (
          <div className="w-28">
            <NumField
              id={`${move.id}-target-line`}
              label="line # (1-based)"
              value={target.index + 1}
              min={1}
              onChange={(v) =>
                onPatch({ target: { kind: "line", index: Math.max(0, v - 1) } })
              }
            />
          </div>
        ) : null}
        {target.kind === "char" ? (
          <>
            <div className="w-28">
              <NumField
                id={`${move.id}-target-cword`}
                label="in word # (1-based)"
                value={target.word + 1}
                min={1}
                onChange={(v) =>
                  onPatch({
                    target: { kind: "char", word: Math.max(0, v - 1), char: target.char },
                  })
                }
              />
            </div>
            <div className="w-28">
              <NumField
                id={`${move.id}-target-char`}
                label="char # (1-based)"
                value={target.char + 1}
                min={1}
                onChange={(v) =>
                  onPatch({
                    target: { kind: "char", word: target.word, char: Math.max(0, v - 1) },
                  })
                }
              />
            </div>
          </>
        ) : null}
      </div>
      ) : null}

      {/* timing + link */}
      <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {!simple ? (
          <div>
            <label className={labelCls} htmlFor={`${move.id}-start`}>
              {link ? `start (s) — linked: ${effStart.toFixed(2)}` : "start (s)"}
            </label>
            <input
              id={`${move.id}-start`}
              type="number"
              min={0}
              max={7200}
              step={0.05}
              value={numVal(move.start)}
              disabled={!!link}
              onChange={(e) => onPatch({ start: e.target.valueAsNumber || 0 })}
              className={`${inputCls} disabled:opacity-50`}
            />
          </div>
        ) : null}
        <NumField
          id={`${move.id}-duration`}
          label="duration (s) — fixed mode"
          value={numVal(move.duration)}
          min={0.05}
          max={600}
          step={0.05}
          onChange={(v) => onPatch({ duration: Math.max(0.05, v) })}
        />
        <div>
          <label className={labelCls} htmlFor={`${move.id}-durmode`}>
            duration mode
          </label>
          <select
            id={`${move.id}-durmode`}
            value={move.durationMode ?? "stretch"}
            onChange={(e) =>
              onPatch({ durationMode: e.target.value as Move["durationMode"] })
            }
            className={inputCls}
          >
            <option value="stretch">stretch — sung duration</option>
            <option value="fixed">fixed — seconds</option>
          </select>
          {!simple ? (
            <p className="mt-0.5 font-mono text-[11px] text-[var(--dim)]">
              stretch: in a playbook each unit animates across its own sung
              length, starting when it is sung. fixed: the seconds at left,
              from the unit's sung start, then it holds.
            </p>
          ) : null}
        </div>
        {!simple ? (
          <NumField
            id={`${move.id}-stagger`}
            label="stagger (fraction of window)"
            value={numVal(move.stagger)}
            min={0}
            max={1}
            step={0.01}
            hint="starts spread across this fraction; every element lands by the window's end"
            onChange={(v) => onPatch({ stagger: v })}
          />
        ) : null}
        <div>
          <label className={labelCls} htmlFor={`${move.id}-easing`}>
            easing
          </label>
          <select
            id={`${move.id}-easing`}
            value={move.easing}
            onChange={(e) => onPatch({ easing: e.target.value as Move["easing"] })}
            className={inputCls}
          >
            {EASINGS.map((ez) => (
              <option key={ez.id} value={ez.id}>
                {ez.label}
              </option>
            ))}
          </select>
        </div>
      </div>
      {!simple ? (
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <div className="min-w-52 flex-1">
          <label className={labelCls} htmlFor={`${move.id}-link`}>
            link — start this move when another lands
          </label>
          <select
            id={`${move.id}-link`}
            value={link?.from ?? ""}
            onChange={(e) =>
              onLink(e.target.value || null, link ? numVal(link.offset) : 0)
            }
            className={inputCls}
          >
            <option value="">no link (fixed start)</option>
            {moves
              .filter((m) => m.id !== move.id)
              .map((m) => (
                <option key={m.id} value={m.id}>
                  when {PRIM_BY_ID[m.prim].name} (move {moves.indexOf(m) + 1}) ends
                </option>
              ))}
          </select>
        </div>
        {link ? (
          <div className="w-32">
            <NumField
              id={`${move.id}-link-offset`}
              label="offset (s)"
              value={numVal(link.offset)}
              step={0.05}
              onChange={(v) => onLink(link.from, v)}
              hint="negative = overlap"
            />
          </div>
        ) : null}
      </div>
      ) : null}

      {/* prim params */}
      <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {def.fields
          .filter((field) => !simple || !field.advanced)
          .map((field) => {
          const value = move.params[field.key];
          const id = `${move.id}-${field.key}`;
          if (field.kind === "number") {
            return (
              <NumField
                key={field.key}
                id={id}
                label={field.label}
                value={numVal(value, 0)}
                min={field.min}
                max={field.max}
                step={field.step ?? 1}
                hint={field.hint}
                onChange={(v) => onParam(field.key, v)}
              />
            );
          }
          if (field.kind === "color") {
            return (
              <div key={field.key}>
                <label className={labelCls} htmlFor={id}>
                  {field.label}
                </label>
                <input
                  id={id}
                  type="color"
                  value={typeof value === "string" ? value : "#ffffff"}
                  onChange={(e) => onParam(field.key, e.target.value)}
                  className="h-9 w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] px-1 py-0.5"
                />
              </div>
            );
          }
          if (field.kind === "select") {
            return (
              <div key={field.key}>
                <label className={labelCls} htmlFor={id}>
                  {field.label}
                </label>
                <select
                  id={id}
                  value={typeof value === "string" ? value : ""}
                  onChange={(e) => onParam(field.key, e.target.value)}
                  className={inputCls}
                >
                  {field.options?.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
            );
          }
          return (
            <div key={field.key} className="col-span-2">
              <label className={labelCls} htmlFor={id}>
                {field.label}
              </label>
              <input
                id={id}
                type="text"
                value={typeof value === "string" ? value : ""}
                onChange={(e) => onParam(field.key, e.target.value)}
                className={inputCls}
              />
              {field.hint ? (
                <p className="mt-0.5 text-[11px] text-[var(--dim)]">{field.hint}</p>
              ) : null}
            </div>
          );
        })}
      </div>
    </article>
  );
}

// ---------------------------------------------------------------------------
// Directive card
// ---------------------------------------------------------------------------

function DirectiveCard({
  directive,
  index,
  wordCount,
  onPatch,
  onRemove,
}: {
  directive: SpawnDirective;
  index: number;
  wordCount: number;
  onPatch: (patch: Partial<SpawnDirective>) => void;
  onRemove: () => void;
}) {
  const d = directive;
  return (
    <article className="rounded-[var(--radius)] border border-dashed border-[var(--accent)] bg-[var(--surface)] px-3 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-sm font-bold">
          spawn {index + 1} — {directiveLabel(d)}
        </span>
        <span className="font-mono text-xs text-[var(--dim)]">id: {d.id}</span>
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove spawn directive ${index + 1}`}
          className="ml-auto rounded-[var(--radius)] border border-[var(--border)] px-2.5 py-1.5 font-mono text-sm text-red-500"
        >
          ✕
        </button>
      </div>
      <p className="mt-1.5 text-xs text-[var(--dim)]">
        A directive, not a prim: it adds a unit to the scene — text, an SVG,
        or a formula shape. Prims apply to it by address (target: spawned
        unit), the same as any lyric word. Duration is the emission window;
        when the lifetime expires the unit is removed.
      </p>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div>
          <label className={labelCls} htmlFor={`${d.id}-unit`}>
            unit kind
          </label>
          <select
            id={`${d.id}-unit`}
            value={d.unit}
            onChange={(e) => onPatch({ unit: e.target.value as SpawnDirective["unit"] })}
            className={inputCls}
          >
            <option value="text">text</option>
            <option value="svg">SVG graphic</option>
            <option value="shape">formula shape</option>
          </select>
        </div>
        <div>
          <label className={labelCls} htmlFor={`${d.id}-color`}>
            color
          </label>
          <input
            id={`${d.id}-color`}
            type="color"
            value={d.color}
            onChange={(e) => onPatch({ color: e.target.value })}
            className="h-9 w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] px-1 py-0.5"
          />
        </div>
        <NumField
          id={`${d.id}-size`}
          label="size (× stage type)"
          value={numVal(d.size)}
          min={0.1}
          max={4}
          step={0.05}
          onChange={(v) => onPatch({ size: v })}
        />
        <NumField
          id={`${d.id}-start`}
          label="start (s)"
          value={numVal(d.start)}
          min={0}
          max={7200}
          step={0.05}
          onChange={(v) => onPatch({ start: v })}
        />
        <NumField
          id={`${d.id}-duration`}
          label="emission window (s)"
          value={numVal(d.duration)}
          min={0.05}
          max={600}
          step={0.05}
          onChange={(v) => onPatch({ duration: Math.max(0.05, v) })}
        />
        <NumField
          id={`${d.id}-lifetime`}
          label="lifetime (s)"
          value={numVal(d.lifetime)}
          min={0.1}
          max={7200}
          step={0.1}
          onChange={(v) => onPatch({ lifetime: Math.max(0.1, v) })}
        />
        <div>
          <label className={labelCls} htmlFor={`${d.id}-easing`}>
            spawn easing
          </label>
          <select
            id={`${d.id}-easing`}
            value={d.easing}
            onChange={(e) => onPatch({ easing: e.target.value as SpawnDirective["easing"] })}
            className={inputCls}
          >
            {EASINGS.map((ez) => (
              <option key={ez.id} value={ez.id}>
                {ez.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {d.unit === "text" ? (
        <div className="mt-2">
          <label className={labelCls} htmlFor={`${d.id}-text`}>
            unit text
          </label>
          <input
            id={`${d.id}-text`}
            type="text"
            {...FIELDS.createStrategy.spec.directives.text}
            value={d.text}
            onChange={(e) => onPatch({ text: e.target.value })}
            className={inputCls}
          />
        </div>
      ) : null}
      {d.unit === "svg" ? (
        <div className="mt-2">
          <label className={labelCls} htmlFor={`${d.id}-svg`}>
            SVG markup
          </label>
          <textarea
            id={`${d.id}-svg`}
            {...FIELDS.createStrategy.spec.directives.svg}
            value={d.svg}
            rows={3}
            spellCheck={false}
            onChange={(e) => onPatch({ svg: e.target.value })}
            className={inputCls}
          />
          <p className="mt-0.5 text-[11px] text-[var(--dim)]">
            Use fill="currentColor" in the markup and the color prim (and the
            color above) will drive it, like a word.
          </p>
        </div>
      ) : null}
      {d.unit === "shape" ? (
        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div>
            <label className={labelCls} htmlFor={`${d.id}-shape`}>
              shape
            </label>
            <select
              id={`${d.id}-shape`}
              value={d.shape}
              onChange={(e) => onPatch({ shape: e.target.value as SpawnDirective["shape"] })}
              className={inputCls}
            >
              <option value="circle">circle</option>
              <option value="rect">rect</option>
              <option value="ring">ring</option>
              <option value="polygon">polygon (by sides)</option>
              <option value="star">star (by points)</option>
            </select>
          </div>
          {d.shape === "polygon" || d.shape === "star" ? (
            <NumField
              id={`${d.id}-sides`}
              label={d.shape === "star" ? "points" : "sides"}
              value={d.sides}
              min={3}
              max={24}
              onChange={(v) => onPatch({ sides: Math.min(24, Math.max(3, Math.round(v))) })}
            />
          ) : null}
        </div>
      ) : null}

      <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <NumField
          id={`${d.id}-anchor`}
          label="anchor to word # (blank = free)"
          value={d.anchorWord === undefined ? -1 : d.anchorWord + 1}
          min={-1}
          max={wordCount}
          onChange={(v) =>
            onPatch({ anchorWord: v <= 0 ? undefined : Math.round(v) - 1 })
          }
          hint="0/blank = position by x/y %"
        />
        <NumField
          id={`${d.id}-x`}
          label="x position (% of stage)"
          value={numVal(d.x)}
          min={-100}
          max={200}
          onChange={(v) => onPatch({ x: v })}
        />
        <NumField
          id={`${d.id}-y`}
          label="y position (% of stage)"
          value={numVal(d.y)}
          min={-100}
          max={200}
          onChange={(v) => onPatch({ y: v })}
        />
        <NumField
          id={`${d.id}-dx`}
          label="anchor offset x (px)"
          value={numVal(d.anchorDx)}
          min={-2000}
          max={2000}
          onChange={(v) => onPatch({ anchorDx: v })}
        />
        <NumField
          id={`${d.id}-dy`}
          label="anchor offset y (px)"
          value={numVal(d.anchorDy)}
          min={-2000}
          max={2000}
          onChange={(v) => onPatch({ anchorDy: v })}
        />
      </div>
    </article>
  );
}

// ---------------------------------------------------------------------------
// Group card
// ---------------------------------------------------------------------------

function GroupCard({
  group,
  lineCount,
  lineLabels,
  onPatch,
  onRemove,
}: {
  group: TextGroup;
  lineCount: number;
  lineLabels: string[];
  onPatch: (patch: Partial<TextGroup>) => void;
  onRemove: () => void;
}) {
  const toggleLine = (li: number) => {
    const has = group.lines.includes(li);
    onPatch({
      lines: has
        ? group.lines.filter((l) => l !== li)
        : [...group.lines, li].sort((a, b) => a - b),
    });
  };
  return (
    <article className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="text"
          {...FIELDS.createStrategy.spec.groups.name}
          value={group.name}
          aria-label="Group name"
          onChange={(e) => onPatch({ name: e.target.value })}
          className="min-w-32 flex-1 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5 font-mono text-sm font-bold"
        />
        <select
          aria-label="Group kind"
          value={group.kind}
          onChange={(e) => onPatch({ kind: e.target.value as TextGroup["kind"] })}
          className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5 font-mono text-sm"
        >
          <option value="phrase">phrase</option>
          <option value="hook">hook</option>
          <option value="call-response">call-and-response</option>
          <option value="custom">custom</option>
        </select>
        <span className="font-mono text-xs text-[var(--dim)]">id: {group.id}</span>
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove group ${group.name}`}
          className="rounded-[var(--radius)] border border-[var(--border)] px-2.5 py-1.5 font-mono text-sm text-red-500"
        >
          ✕
        </button>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {Array.from({ length: lineCount }, (_, li) => (
          <button
            key={li}
            type="button"
            onClick={() => toggleLine(li)}
            aria-pressed={group.lines.includes(li)}
            aria-label={`Toggle line ${li + 1} in group ${group.name}`}
            title={lineLabels[li] ?? ""}
            className={`rounded-[var(--radius)] border px-2.5 py-1.5 font-mono text-xs ${
              group.lines.includes(li)
                ? "border-[var(--accent)] text-[var(--accent)]"
                : "border-[var(--border)] text-[var(--dim)]"
            }`}
          >
            L{li + 1}
          </button>
        ))}
      </div>
    </article>
  );
}
