import test from "node:test";
import assert from "node:assert/strict";
import { trimText, findHint, HINT_RULES } from "../extensions/dsh-presets.ts";

test("trimText keeps short text untouched", () => {
  assert.equal(trimText("hello", 8192, 4096, 1024), "hello");
});

test("trimText keeps head and tail around an omission marker", () => {
  const s = "A".repeat(5000) + "B".repeat(5000);
  const out = trimText(s, 8192, 4096, 1024);
  assert.ok(out.length < s.length);
  assert.ok(out.startsWith("A".repeat(4096)));
  assert.ok(out.endsWith("B".repeat(1024)));
  assert.match(out, /trimmed \d+ chars/);
});

test("findHint: OOM fork failure", () => {
  const h = findHint("bash: fork: retry: Resource temporarily unavailable", "bash", true);
  assert.ok(h && h.includes("hint:oom"));
});

test("findHint: command not found", () => {
  const h = findHint("/bin/sh: foo: command not found", "bash", true);
  assert.ok(h && h.includes("hint:not-found"));
});

test("findHint: edit miss", () => {
  const h = findHint("oldText not found in file", "edit", true);
  assert.ok(h && h.includes("hint:edit-miss"));
});

test("findHint: no hint on clean success", () => {
  assert.equal(findHint("all good", "bash", false), null);
});

test("HINT_RULES all have id/re/hint", () => {
  for (const r of HINT_RULES) {
    assert.ok(r.id && r.re instanceof RegExp && r.hint);
  }
});
