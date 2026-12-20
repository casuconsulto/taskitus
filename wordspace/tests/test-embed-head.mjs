// embed.html (casu embed.rendered_entry) must mirror index.html's
// head metadata exactly; regenerate with build-embed-head.py.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..");
const headTags = (file) => {
  const text = readFileSync(join(dir, file), "utf8");
  const head = text.slice(text.indexOf("<head>"), text.indexOf("</head>"));
  return (head.match(/<title[^>]*>[^<]*<\/title>|<meta\b[^>]*>|<link\b[^>]*>/gi) || [])
    .filter((t) => !/rel="(stylesheet|preload)"/.test(t));
};
const a = headTags("index.html"), b = headTags("embed.html");
if (JSON.stringify(a) !== JSON.stringify(b)) {
  console.error("embed.html drifted from index.html head; run python3 build-embed-head.py");
  console.error("index:", a); console.error("embed:", b);
  process.exit(1);
}
console.log(`embed head in sync (${a.length} tags)`);
