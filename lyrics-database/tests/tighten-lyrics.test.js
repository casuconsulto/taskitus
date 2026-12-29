import { test, expect } from "bun:test";
import { tightBody } from "../build/tighten-lyrics.mjs";

test("blank-every-line collapses tight, blank before sections", () => {
  expect(tightBody("# Title\n\n[Verse]\n\nline one\n\nline two \n\n[Hook]\n\nhook line\n"))
    .toBe("# Title\n\n[Verse]\nline one\nline two\n\n[Hook]\nhook line");
});

test("real stanza breaks preserved", () => {
  expect(tightBody("line one\nline two\n\nline three\nline four\n"))
    .toBe("line one\nline two\n\nline three\nline four\n");
});

test("blank runs collapse to one blank", () => {
  expect(tightBody("a\n\n\n\n\nb")).toBe("a\n\nb");
});

test("short bodies untouched", () => {
  expect(tightBody("one\n\ntwo")).toBe("one\n\ntwo");
});

test("idempotent", () => {
  const once = tightBody("[Verse]\n\na\n\nb\n\nc\n\nd\n\ne\n");
  expect(tightBody(once)).toBe(once);
});
