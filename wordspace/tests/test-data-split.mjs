// data-split guard (dec 31, 2026, profiling item 3): the graph data
// ships as a content-hashed json asset, not a base64 data uri inside
// index.html (that was 4.4mb of the 4.75mb document). the hash in the
// filename is what earns the router's immutable cache tier, so the
// name must match the bytes; sw.js must precache it for offline.
// run: node tests/test-data-split.mjs
import { readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(join(root, "index.html"), "utf8");
const sw = readFileSync(join(root, "sw.js"), "utf8");
let pass = 0, fail = 0;
function check(name, ok) {
  if (ok) { pass++; } else { fail++; console.log("FAIL:", name); }
}

check("no base64 data uri in document",
  !html.includes("data:application/json;base64"));
check("document under 500kb", Buffer.byteLength(html) < 500_000);

const m = html.match(/fetch\("\/(data-([a-z0-9]{12})\.json)"\)/);
check("index fetches hashed data asset", !!m);
if (m) {
  const [, file, hash] = m;
  check("data file exists", existsSync(join(root, file)));
  if (existsSync(join(root, file))) {
    const raw = readFileSync(join(root, file));
    check("filename hash matches content sha256 prefix",
      createHash("sha256").update(raw).digest("hex").startsWith(hash));
    const data = JSON.parse(raw.toString("utf8"));
    check("data has nodes+edges",
      data.nodes.length > 0 && data.edges.length > 0);
    console.log(`data: ${file} ${raw.length} bytes, ` +
      `${data.nodes.length} nodes, ${data.edges.length} edges`);
  }
  check("sw precaches data asset", sw.includes(`"/${file}"`));
}
console.log(`data-split: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
