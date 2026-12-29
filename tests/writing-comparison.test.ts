import assert from "node:assert/strict";
import test from "node:test";
import { writingComparison } from "../src/shared/writing-comparison";

test("writing highlights stay outside joined emoji, flags and combining sequences", () => {
  for (const [before, after] of [
    ["🏃‍♀️", "🏃‍♂️"],
    ["🇨🇦", "🇨🇳"],
    ["👍🏽", "👍🏻"],
    ["a\u0301", "a\u0300"],
    ["☃️", "☃"],
    ["👩‍👩‍👧‍👦", "👩‍👩‍👧"],
  ]) {
    const source = "Before " + before + " and after.";
    const revision = "Before " + after + " and after.";
    const comparison = writingComparison(source, revision);
    assert.ok(comparison);
    assert.equal(comparison.byLine, false);
    const deleted = comparison.parts.filter((p) => p.removed);
    const inserted = comparison.parts.filter((p) => p.added);
    assert.deepEqual(
      deleted.map((p) => p.value),
      [before],
    );
    assert.deepEqual(
      inserted.map((p) => p.value),
      [after],
    );
  }
});

test("a change requiring new segmentation preserves spacing and both complete versions", () => {
  const source = "  She\twrote 👩‍💻.\r\n\r\n  一行文字。\n";
  const revision = "  They wrote 👨‍💻.\r\n\r\n  两行文字。\n";
  const comparison = writingComparison(source, revision);
  assert.ok(comparison);
  for (const [skip, expected] of [
    ["added", source],
    ["removed", revision],
  ] as const) {
    assert.equal(
      comparison.parts
        .filter((part) => !part[skip])
        .map((part) => part.value)
        .join(""),
      expected,
    );
  }
});

test("typographic equivalents stay distinct from punctuation, spaces and spelling edits", () => {
  for (const [original, revision] of [
    ["cafe\u0301", "café"],
    ["co\u00adpy", "copy"],
    ["one\u00a0two", "one two"],
    ["one\r\ntwo", "one\ntwo"],
  ]) {
    const result = writingComparison(original, revision);
    assert.equal(result?.onlyFormatting, true);
    assert.equal(
      result.parts
        .filter((p) => !p.removed)
        .map((p) => p.value)
        .join(""),
      revision,
    );
    assert.equal(
      result.parts
        .filter((p) => !p.added)
        .map((p) => p.value)
        .join(""),
      original,
    );
  }
  for (const [original, revision] of [
    ["café", "cafe"],
    ["one  two", "one two"],
    ["one two", "one\ntwo"],
    ["It's", "It’s"],
    ["3–5", "3–6"],
    ["👨‍👩", "👨👩"],
  ])
    assert.equal(writingComparison(original, revision)?.onlyFormatting, false);
  const mixed = writingComparison(
    "The co\u00adpy reads well.",
    "The copy reads better.",
  );
  assert.ok(mixed);
  assert.equal(mixed.onlyFormatting, false);
  assert.deepEqual(
    mixed.parts.filter((p) => p.added && !p.formatting).map((p) => p.value),
    ["better"],
  );
});
