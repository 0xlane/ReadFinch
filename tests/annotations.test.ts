import test from "node:test";
import assert from "node:assert/strict";
import {
  locateAnnotations,
  locateHead,
  writingLabel,
  annotationSegments,
} from "../src/shared/annotations";
import { getLocale, setLocale } from "../src/shared/i18n";
import { sentenceRoleCode } from "../src/shared/sentence-labels";

test("grammar markings use stable role codes for current and legacy labels", () => {
  for (const [type, label] of [
    ["subject", "主语"],
    ["predicate", "谓语"],
    ["object", "宾语从句"],
    ["complement", "补语"],
    ["attributive", "定语从句"],
    ["adverbial", "状语"],
    ["appositive", "同位语"],
    ["connector", "连接词"],
  ]) {
    assert.equal(sentenceRoleCode({ type }), type);
    assert.equal(sentenceRoleCode({ role: label }), type);
  }
  assert.equal(sentenceRoleCode({ role: "A custom description" }), undefined);
});

test("writing hints and analysis share localized types without replacing specific tags", () => {
  const previous = getLocale();
  try {
    setLocale("zh-CN");
    for (const type of [
      "word choice",
      "word-choice",
      "wordChoice",
      "word_choice",
    ]) {
      const [item] = locateAnnotations("word", [{ text: "word", type }]);
      assert.equal(writingLabel(item), "用词");
      assert.equal(item.tier, "error");
    }
    const [custom] = locateAnnotations("word", [
      { text: "word", type: "grammar", tier: "awkward", tag: "主谓一致" },
    ]);
    assert.equal(writingLabel(custom), "主谓一致");
    assert.equal(custom.tier, "awkward");
    assert.equal(writingLabel({ text: "x", type: "Clarity" }), "清晰");
    assert.equal(
      writingLabel({ text: "x", type: "custom term" }),
      "custom term",
    );
    setLocale("en");
    for (const type of ["grammar", "语法", "语法错误"])
      assert.equal(writingLabel({ text: "x", type }), "Grammar");
    assert.equal(
      writingLabel({ text: "x", type: "word choice" }),
      "Word choice",
    );
    assert.equal(writingLabel({ text: "x", type: "good" }), "Strength");
    assert.equal(writingLabel({ text: "x", type: "unnatural" }), "Unidiomatic");
    assert.equal(writingLabel(custom), "主谓一致");
  } finally {
    setLocale(previous);
  }
});

test("nested, out-of-order and repeated literal annotations remain individually reachable", () => {
  const source = "They know that they know better.";
  const ranges = locateAnnotations(source, [
    { text: "know better", role: "predicate" },
    { text: source, role: "main clause" },
    { text: "know", role: "first" },
    { text: "know", role: "second" },
    { text: "know better", role: "complement" },
    { text: "invented span" },
    { text: "", note: 42 },
  ]);
  assert.deepEqual(
    ranges.map((r) => r.start),
    [20, 0, 5, 20, 20],
  );
  const segments = annotationSegments(source, ranges);
  assert.equal(segments.map((p) => p.text).join(""), source);
  assert.equal(segments.find((p) => p.start === 20)?.index, 3);
  assert.equal(segments.find((p) => p.start === 0)?.index, 1);
  assert.deepEqual(locateAnnotations(source, "invalid"), []);
});

test("pronouns and numbered repeats skip occurrences inside other words", () => {
  const source = "The editor said he knew he could help.";
  const repeated = locateAnnotations(source, [
    { text: "The editor" },
    { text: "he" },
    { text: "he" },
    { text: "he", occurrence: 2 },
    { text: "he", occurrence: 3 },
    { text: "he" },
  ]);
  assert.deepEqual(
    repeated.map((mark) => mark.start),
    [0, 16, 24, 24, 16],
  );
  assert.equal(annotationSegments(source, repeated)[0].text, "The editor");
  const [verb] = locateAnnotations("He knows I know.", [{ text: "know" }]);
  assert.equal(verb.start, 11);
  const [contracted] = locateAnnotations("The day he’ll come.", [
    { text: "he" },
  ]);
  assert.equal(contracted.start, 8);
  const [word] = locateAnnotations("déjà là, à côté", [{ text: "à" }]);
  assert.equal(word.start, 9);
});

test("annotations can still target parts of words and scripts without spaces", () => {
  const [suffix] = locateAnnotations("He walkes.", [{ text: "es", fix: "s" }]);
  assert.deepEqual([suffix.start, suffix.end, suffix.replacement], [7, 9, "s"]);
  const [han] = locateAnnotations("🐦读书时看书，书。", [
    { text: "书", occurrence: 2 },
  ]);
  assert.equal(han.start, 6);
  const [kana] = locateAnnotations("あなたとわたし、た。", [{ text: "た" }]);
  assert.equal(kana.start, 2);
  const [phrase] = locateAnnotations("They said he’d go, then he’d go.", [
    { text: "he’d go" },
  ]);
  assert.equal(phrase.start, 10);
});

test("typeset quotes match without substituting model text into the original", () => {
  const source =
    "The editor’s notes on the cafe\u0301\u00a0menu didn’t\nmatch the co\u00adpy.";
  const ranges = locateAnnotations(source, [
    { text: "The editor's notes" },
    { text: "on the café menu", head: "editor's notes" },
    { text: "didn't match", fix: "do not match" },
    { text: "the copy" },
  ]);
  assert.deepEqual(
    ranges.map((r) => r.text),
    [
      "The editor’s notes",
      "on the cafe\u0301\u00a0menu",
      "didn’t\nmatch",
      "the co\u00adpy",
    ],
  );
  for (const r of ranges) assert.equal(source.slice(r.start, r.end), r.text);
  assert.equal(ranges[2].replacement, "do not match");
  assert.deepEqual(locateHead(source, ranges[1]), { start: 4, end: 18 });
  assert.equal(
    annotationSegments(source, ranges)
      .map((part) => part.text)
      .join(""),
    source,
  );
});

test("quote offsets and occurrence numbers survive folded typography and invisible breaks", () => {
  const source = '🐦  \u200b“I’m  ready”\u200b —\r\n\t"I\'m ready" and co‑op.';
  const ranges = locateAnnotations(source, [
    { text: '"I\'m ready"' },
    { text: "“I’m ready”", occurrence: 2 },
    { text: "I'm ready", occurrence: 2 },
    { text: "co-op" },
    { text: "\u00ad\u200b" },
    { text: "I am ready" },
  ]);
  assert.deepEqual(
    ranges.map((r) => r.text),
    ["“I’m  ready”", '"I\'m ready"', "I'm ready", "co‑op"],
  );
  for (const r of ranges) assert.equal(source.slice(r.start, r.end), r.text);
  const adjacent = locateAnnotations("“a”\u200b“b”", [
    { text: '"a"' },
    { text: '"b"' },
  ]);
  assert.deepEqual(
    adjacent.map(({ start, end }) => [start, end]),
    [
      [0, 3],
      [4, 7],
    ],
  );
  assert.deepEqual(locateAnnotations("👨‍👩", [{ text: "👨👩" }]), []);
});

test("a linked phrase uses the original coordinates after repeated line breaks", () => {
  const prefix = "birds\r\n".repeat(2000);
  const source = prefix + "blue\r\nbirds\u200b that fly";
  const [modifier] = locateAnnotations(source, [
    { text: "that fly", head: "blue birds" },
  ]);
  assert.deepEqual(locateHead(source, modifier), {
    start: prefix.length,
    end: prefix.length + 11,
  });
  const [numbered] = locateAnnotations(source, [
    { text: "birds", occurrence: 2000 },
  ]);
  assert.equal(numbered.start, prefix.length - 7);
  assert.equal(numbered.text, "birds");
});

test("a modifier points to the nearest complete word or phrase outside its own span", () => {
  function linked(source: string, text: string, head: string) {
    const [mark] = locateAnnotations(source, [{ text, head }]);
    return locateHead(source, mark);
  }
  assert.deepEqual(
    linked("The birds saw birds that birds like.", "that birds like", "birds"),
    { start: 14, end: 19 },
  );
  assert.deepEqual(linked("birds and small birds", "small", " birds "), {
    start: 16,
    end: 21,
  });
  assert.deepEqual(linked("早到的男孩在读书", "早到的", "男孩"), {
    start: 3,
    end: 5,
  });
  assert.deepEqual(
    linked("The blue birds in the tree", "in the tree", "blue birds"),
    { start: 4, end: 14 },
  );
  assert.deepEqual(linked("art in art", "in", "art"), { start: 0, end: 3 });
  assert.equal(linked("They start here", "here", "art"), undefined);
  assert.equal(linked("birds that fly", "that fly", "bird"), undefined);
  assert.equal(linked("birds that fly", "that fly", "fly"), undefined);
  assert.equal(linked("birds that fly", "that fly", "  "), undefined);
});

test("a completed annotation remains visible while a later JSON string is still streaming", () => {
  const first = { text: 'go "now"', note: 'read } before { and \\"' };
  const valid = JSON.stringify([first, { text: "later", extra: { x: true } }]);
  const source = 'go "now" or later';
  const partial = valid.slice(0, valid.indexOf("later") + 2);
  assert.deepEqual(locateAnnotations(source, partial), [
    { ...first, start: 0, end: 8 },
  ]);
  assert.equal(locateAnnotations(source, valid).length, 2);
  assert.deepEqual(locateAnnotations(source, "[{} broken"), []);
});
test("Read Frog fix, tag and 1-based occurrence target the intended repeated phrase", () => {
  const spans = locateAnnotations("do, do, do", [
    { text: "do", occurrence: 2, fix: "does", type: "grammar", tag: "单复数" },
    { text: "do", occurrence: 4, type: "good" },
  ]);
  assert.equal(spans.length, 1);
  assert.equal(spans[0].start, 4);
  assert.equal(spans[0].replacement, "does");
  assert.equal(spans[0].tier, "error");
  assert.equal(spans[0].tag, "单复数");
});
