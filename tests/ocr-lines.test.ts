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
