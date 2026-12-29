import assert from "node:assert/strict";
import test from "node:test";
import { cleanupLines } from "../src/shared/ocr-lines";

test("joining prose keeps the original blank lines and paragraph indentation", () => {
  const original =
    "Spring\narrives.\n \n\n\n夏天\n到了。\n\t\n  A block\n  of code.\n\n\n";
  assert.equal(
    cleanupLines(original),
    "Spring arrives.\n \n\n\n夏天到了。\n\t\n  A block\n  of code.\n\n\n",
  );
  assert.equal(cleanupLines("a\n\n\nb"), "a\n\n\nb");
  assert.equal(
    cleanupLines("Hello\r\nworld\r\n\r\n你好\r\n世界"),
    "Hello world\r\n\r\n你好世界",
  );
});

test("list markers keep their entire block separate from other items", () => {
  for (const block of [
    "• Open the book\n• Start reading",
    "  • 长条目\n换行\n  • 下一条",
    "▪ Reading\n▪ Writing",
    "◦ Apple\n◦ Pear",
    "1、苹果\n2、梨",
    "一、今天\n二、明天",
    "（一）起点\n（二）终点",
    "（1）第一项\n（2）第二项",
    "(a) first\n(b) second",
    "1) One\n2) Two",
    "①开始\n②结束",
    "- list\n  continued\n- item",
  ]) {
    assert.equal(cleanupLines(block), block);
    assert.equal(
      cleanupLines("第一\n段落\n\n" + block + "\n\nFinal\nwords"),
      "第一段落\n\n" + block + "\n\nFinal words",
    );
  }
});

test("links, quoted passages, indented code and time-stamped lines stay intact", () => {
  for (const block of [
    "https://example.org\nhttps://another.example",
    "See below\nwww.example.org",
    "> Hello\n> Good morning",
    "def hello():\n\tprint('Hi')",
    "[11:29:01] Loaded\n[11:29:08] Ready",
    "00:13 Introduction\n01:02 Conclusion",
  ])
    assert.equal(cleanupLines(block), block);
});

test("joining Chinese and Japanese prose does not insert word spaces", () => {
  for (const original of [
    "他停了下来，\n看着窗外。\n“下雨了！”\n她说。",
    "「今朝は\n早く起きた」\nと言った。",
    "電子ブッ\nクリー\nダー",
    "这个字\n𠀀是汉字\n。",
    "红\n黄\n蓝",
    "明天\n（周六）\n见。",
  ])
    assert.equal(cleanupLines(original), original.replaceAll("\n", ""));
});

test("line joins retain word boundaries, punctuation and existing spaces", () => {
  for (const [original, expected] of [
    ["A well-\nearned rest", "A well-earned rest"],
    ["A non‑\nbreaking hyphen", "A non‑breaking hyphen"],
    ["They work -\neven now", "They work - even now"],
    [
      "Words that wrap \nonto another line.",
      "Words that wrap onto another line.",
    ],
    ["An (\nunusual\n) day\n.", "An (unusual) day."],
    ["There\nwas a\nfinch.", "There was a finch."],
    ["Hello\n世界\nand everyone", "Hello 世界 and everyone"],
    ["그는\n새를 봤다.", "그는 새를 봤다."],
  ])
    assert.equal(cleanupLines(original), expected);
});
