import assert from "node:assert/strict";
import test from "node:test";
import { searchIcons } from "../src/renderer/icon-search";
import { featuredIcons } from "../src/shared/icons";

const all = (query: string) => searchIcons(query, "featured");
test("icon search keeps the curated opening order and puts exact names first", () => {
  assert.deepEqual(
    all("  "),
    featuredIcons.map(({ id }) => id),
  );
  assert.equal(all("book")[0], "tabler:book");
  assert.equal(all("word")[0], "tabler:file-word");
  assert.equal(all("heart")[0], "tabler:heart");
  assert.equal(all("箭头 right")[0], "tabler:arrow-right");
  assert.equal(all("arrow right")[0], "tabler:arrow-right");
  assert.ok(all("right arrow").includes("tabler:arrow-big-right"));
  assert.ok(!all("color").includes("streamline-color:bookmark"));
});
test("icon search understands local names, family names and full-width IDs", () => {
  assert.deepEqual(all("ＴＡＢＬＥＲ：ＢＯＯＫ－２"), ["tabler:book-2"]);
  assert.equal(all("书签")[0], "tabler:bookmark");
  assert.equal(all("显微镜")[0], "tabler:microscope");
  assert.deepEqual(all("Remix 翻译"), all("ri:translate"));
  assert.equal(all("  remIX  translate ")[0], "ri:translate");
  assert.deepEqual(searchIcons("ri:translate", "tabler"), []);
  assert.deepEqual(searchIcons("显微镜", "ri"), [
    "ri:microscope-fill",
    "ri:microscope-line",
  ]);
  const scoped = all("Streamline dictionary");
  assert.ok(scoped.includes("streamline-color:dictionary-language-book-flat"));
  assert.ok(scoped.every((id) => id.startsWith("streamline-color:")));
});
