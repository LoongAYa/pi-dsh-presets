import test from "node:test";
import assert from "node:assert/strict";
import { clip, anchorText, noticeText, looksLikeQuestion, CONTRACT } from "../extensions/task-anchor.ts";

test("clip trims and adds ellipsis", () => {
  const s = "a".repeat(500);
  const c = clip(s, 240);
  assert.equal(c.length, 240);
  assert.ok(c.endsWith("…"));
});

test("anchorText includes the interjection and progress", () => {
  const t = anchorText("also handle the empty case", "I was editing foo.ts");
  assert.match(t, /Interjection during this turn/);
  assert.match(t, /also handle the empty case/);
  assert.match(t, /You were doing: I was editing foo\.ts/);
  assert.match(t, /Classify it/);
});

test("anchorText omits progress when empty", () => {
  const t = anchorText("quick question", "");
  assert.ok(!t.includes("You were doing:"));
});

test("noticeText lists interjections", () => {
  const n = noticeText(["fix it", "and add tests"]);
  assert.match(n, /\[task-anchor\]/);
  assert.match(n, /fix it/);
  assert.match(n, /and add tests/);
});

test("looksLikeQuestion detects trailing ? and ？", () => {
  assert.equal(looksLikeQuestion("What should I do next?"), true);
  assert.equal(looksLikeQuestion("要不要继续？"), true);
  assert.equal(looksLikeQuestion("Done. The file is written."), false);
  assert.equal(looksLikeQuestion(""), false);
});

test("CONTRACT states the classification rule", () => {
  assert.match(CONTRACT, /NEW INPUT/);
  assert.match(CONTRACT, /added constraint/);
  assert.match(CONTRACT, /Never silently abandon/);
});
