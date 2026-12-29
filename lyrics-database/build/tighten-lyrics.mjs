// Tighten lyric line spacing in the static lyrics/ pages.
//
// Some source bodies are markdown-paragraph style: a blank line after
// every lyric line. Rendered in <pre> that doubles the height and reads
// as huge gaps (oz, 2026-12-29). Those bodies get collapsed to tight
// lines with a single blank before headings / [section] markers.
// Bodies with real stanza breaks are left alone except 3+ consecutive
// newlines collapse to one blank line. Idempotent.
//
// Usage: bun build/tighten-lyrics.mjs [--check]
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export function tightBody(body) {
  const text = String(body ?? "");
  const lines = text.split("\n");
  const nonBlank = lines.filter((l) => l.trim()).length;
  const blanks = lines.length - nonBlank;
  if (nonBlank > 3 && blanks >= nonBlank * 0.6) {
    const out = [];
    for (const raw of lines) {
      const line = raw.replace(/\s+$/, "");
      if (!line.trim()) continue;
      if (out.length && (/^#{1,6}\s/.test(line) || /^\[.*\]\s*$/.test(line.trim()))) {
        out.push("");
      }
      out.push(line);
    }
    return out.join("\n");
  }
  return text.replace(/\n{3,}/g, "\n\n");
}

if (import.meta.main) {
  const check = process.argv.includes("--check");
  const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "lyrics");
  let changed = 0;
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".html") || name === "index.html") continue;
    const path = join(dir, name);
    const html = readFileSync(path, "utf8");
    const next = html.replace(/<pre>([\s\S]*?)<\/pre>/, (_, inner) => {
      // inner is HTML-escaped; blank-line structure is unaffected by escaping
      return "<pre>" + tightBody(inner) + "</pre>";
    });
    if (next !== html) {
      changed++;
      if (!check) writeFileSync(path, next);
      console.log((check ? "would tighten " : "tightened ") + name);
    }
  }
  console.log(changed + " page(s) " + (check ? "need tightening" : "tightened"));
  if (check && changed) process.exit(1);
}
