import { tightBody } from "../build/tighten-lyrics.mjs";

let failures = 0;
function eq(name, got, want) {
  if (got !== want) {
    failures++;
    console.error("FAIL " + name + "\n got:  " + JSON.stringify(got) + "\n want: " + JSON.stringify(want));
  } else console.log("ok " + name);
}

// markdown-paragraph body: blank after every line collapses tight,
// single blank kept before [section] / heading markers
eq("blank-every-line",
  tightBody("# Title\n\n[Verse]\n\nline one\n\nline two \n\n[Hook]\n\nhook line\n"),
  "# Title\n\n[Verse]\nline one\nline two\n\n[Hook]\nhook line");

// real stanza breaks preserved
eq("stanzas-preserved",
  tightBody("line one\nline two\n\nline three\nline four\n"),
  "line one\nline two\n\nline three\nline four\n");

// runaway blank runs collapse to one blank
eq("blank-runs", tightBody("a\n\n\n\n\nb"), "a\n\nb");

// short bodies untouched
eq("short", tightBody("one\n\ntwo"), "one\n\ntwo");

// idempotent
const once = tightBody("[Verse]\n\na\n\nb\n\nc\n\nd\n\ne\n");
eq("idempotent", tightBody(once), once);

if (failures) process.exit(1);
console.log("all tighten-lyrics tests pass");
