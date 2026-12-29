import test from "node:test";
import assert from "node:assert/strict";
import { notebaseLabels, normalizeColumn } from "../src/shared/notebases";

test("disambiguation respects names already in use and never renames a book", () => {
  const books = [
    "练习册",
    "练习册",
    "练习册（1）",
    "全部笔记本",
    "未连接",
    "取消",
  ].map((name, i) => ({ id: String(i), name }));
  const labels = notebaseLabels(books, [], "zh-CN");
  assert.deepEqual(
    [...labels.values()],
    [
      "练习册（2）",
      "练习册（3）",
      "练习册（1）",
      "全部笔记本（1）",
      "未连接（1）",
      "取消",
    ],
  );
  assert.equal(books[0].name, "练习册");
});

test("adding saved destinations does not renumber active books or translate user labels", () => {
  const books = [
    { id: "a", name: "Study" },
    { id: "b", name: "ＳＴＵＤＹ" },
    { id: "c", name: "Past notes · Study" },
    { id: "d", name: "取消" },
  ];
  const saved = [
    { id: "a", name: "Obsolete name" },
    { id: "e", name: "Study" },
    { id: "f", name: "study" },
    { id: "g", name: "取消" },
  ];
  const active = notebaseLabels(books, [], "en");
  const labels = notebaseLabels(books, saved, "en");
  for (const [id, name] of active) assert.equal(labels.get(id), name);
  assert.equal(labels.get("a"), "Study (1)");
  assert.equal(labels.get("b"), "ＳＴＵＤＹ (2)");
  assert.equal(labels.get("c"), "Past notes · Study");
  assert.equal(labels.get("d"), "取消");
  assert.equal(labels.get("g"), "Past notes · 取消");
  assert.equal(new Set([...labels.values()].map(normalizeColumn)).size, 7);
});
