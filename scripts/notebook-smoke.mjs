// Run with node --import tsx scripts/notebook-smoke.mjs after npm run build.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { _electron as electron } from "playwright";
import { LocalNotes } from "../src/core/local-notes.ts";
import { defaultConfig } from "../src/shared/config.ts";
import { noteFields } from "../src/shared/notebases.ts";
import { NOTE_PAGE_SIZE } from "../src/shared/notes.ts";

const dir = path.resolve(".local/notebook-" + Date.now());
await mkdir(dir, { recursive: true });
console.log(dir);
const config = defaultConfig();
config.appearance.language = "zh-CN";
config.selection.automatic = false;
config.localNotebases = [
  {
    id: "reading-a",
    name: "取消",
    columns: [{ id: "source", name: "原文", type: "string" }],
  },
];
for (const key in config.shortcuts) config.shortcuts[key] = "";
for (const action of config.actions) action.shortcut = "";
await writeFile(path.join(dir, "config.json"), JSON.stringify(config));
const notes = new LocalNotes(path.join(dir, "local-notes.sqlite"));
const count = NOTE_PAGE_SIZE * 2 + 1;
const excerpt = "Original paragraph from the reader.\nA phrase in context.";
const literal =
  "长按 # 键\n第二行有 <path> 和 **星号**。\n\n<div>保留示例</div>\n最后一行";
const translatedField = noteFields(
  config.actions.find((action) => action.id === "translate"),
).find((field) => field.id === "result");
const examples = {
  1: { result: "Long note\n\n".repeat(80) },
  4: { result: literal, notebook: "Old name", notebaseId: "reading-a" },
  5: {
    actionId: "custom",
    actionName: "Markdown",
    result: "**Custom emphasis**",
  },
  6: {
    outputView: { outputSchema: [translatedField] },
    result: JSON.stringify({ [translatedField.name]: "Mapped translation" }),
  },
  7: { excerpt },
  8: { notebook: "取消", notebaseId: "previous-reading" },
  9: {
    title: "X".repeat(235) + " Draft B",
    notebook: "A".repeat(80),
    actionName: "Z".repeat(100),
  },
  10: {
    format: "dictionary",
    actionId: "dictionary",
    actionName: "词典",
    result: JSON.stringify(
      {
        term: "Keep",
        definition: "**标记** <example>文字</example>",
        extra: "附加字段",
      },
      null,
      2,
    ),
  },
};
const ids = notes.saveMany(
  Array.from({ length: count }, (_, i) => ({
    notebook: "Reading",
    actionId: "translate",
    actionName: "翻译",
    source: "Passage " + i,
    title: i === 12 ? "Été à Paris" : undefined,
    result: "Translation " + i,
    format: "markdown",
    model: "Fixture",
    sourceApp: "Reader",
    targetLanguage: "English",
    ...examples[i],
  })),
);
notes.close();
const db = new DatabaseSync(path.join(dir, "local-notes.sqlite"));
db.prepare("UPDATE notes SET outputView=? WHERE id=?").run(
  '{"outputSchema":[null]}',
  ids[10],
);
db.prepare("UPDATE notes SET cells=? WHERE id=?").run("{", ids[6]);
db.close();

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [".", "--data-dir=" + dir, "--settings"],
  env,
});
const main = await app.firstWindow();
main.setDefaultTimeout(5000);
const errors = [];
main.on("pageerror", (error) => errors.push(error.message));
const rows = main.locator(".note-row");
const open = (noteId) =>
  main.evaluate(
    (noteId) => window.readfinch.call("settingsOpen", { tab: "notes", noteId }),
    noteId,
  );
async function assertInView(locator) {
  const bounds = await locator.evaluate((element) => {
    const { top, bottom } = element.getBoundingClientRect();
    const view = element.closest(".settings-content").getBoundingClientRect();
    return { top, bottom, min: view.top, max: view.bottom };
  });
  assert.ok(
    bounds.top >= bounds.min && bounds.bottom <= bounds.max,
    "Expected visible content: " + JSON.stringify(bounds),
  );
}
try {
  // Keep the desktop clipboard untouched, including the intentional failures.
  await app.evaluate(({ clipboard }) => {
    globalThis.notebookCopies = [];
    const write = async (text) => {
      if (globalThis.failNoteCopy) throw Error("busy");
      globalThis.notebookCopies.push(text);
    };
    clipboard.writeText = write;
    if (clipboard.writeText !== write) throw Error("Cannot isolate clipboard");
  });
  await main.locator(".settings-content").waitFor();
  await open(ids[4]);
  await main
    .locator(".note-detail")
    .getByText("Passage 4", { exact: true })
    .waitFor();
  await main.getByText("2 / 3", { exact: true }).waitFor();
  await assertInView(main.locator(".note-row[aria-expanded=true]"));
  await assertInView(main.locator(".note-detail"));
  assert.equal(
    await main.locator(".note-row[aria-expanded=true] small").innerText(),
    "取消 · 翻译",
  );
  const detail = main.locator(".note-detail");
  const readingSize = config.appearance.fontSize + "px";
  for (const selector of [".note-source", ".rf-translation"])
    assert.equal(
      await detail
        .locator(selector)
        .evaluate((el) => getComputedStyle(el).fontSize),
      readingSize,
    );
  assert.ok(
    (await detail.innerText()).includes(literal),
    "A saved translation must retain literal markup, blank lines and text after tags",
  );
  await main.screenshot({ path: path.join(dir, "linked.png") });
  async function whileLocked(check) {
    const locked = new DatabaseSync(path.join(dir, "local-notes.sqlite"));
    try {
      locked.exec("BEGIN EXCLUSIVE");
      await check();
    } finally {
      locked.close();
    }
  }
  const readError = rows.last().locator("..").getByRole("alert");
  const retry = readError.getByRole("button", { name: "重试" });
  await whileLocked(async () => {
    await rows.last().click();
    await retry.waitFor();
    await assertInView(readError);
    assert.match(await readError.innerText(), /暂时无法读取这条笔记/);
    await main.screenshot({ path: path.join(dir, "retry-note.png") });
  });
  await retry.press("Enter");
  await detail.getByText("Passage 1", { exact: true }).waitFor();
  assert.ok(await rows.last().evaluate((el) => el === document.activeElement));
  assert.equal(await main.getByRole("alert").count(), 0);
  await assertInView(rows.last());
  await assertInView(detail.locator("h3").first());
  // Dispatch guarded cases as synthetic events so the OS clipboard never
  // receives selected or editable text.
  const mac = process.platform === "darwin";
  const nativeCopy = (extra = {}) =>
    main.evaluate(
      ({ mac, extra }) =>
        document.activeElement.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "c",
            metaKey: mac,
            ctrlKey: !mac,
            bubbles: true,
            cancelable: true,
            ...extra,
          }),
        ),
      { mac, extra },
    );
  const contents = main.locator(".settings-content");
  const top = await contents.evaluate((el) => el.scrollTop);
  assert.equal(
    await detail.locator(".note-copy-result").getAttribute("aria-keyshortcuts"),
    mac ? "Meta+C" : "Control+C",
  );
  for (const options of [
    { repeat: true },
    { isComposing: true },
    { shiftKey: true },
    { altKey: true },
  ])
    assert.ok(await nativeCopy(options));
  await app.evaluate(() => {
    globalThis.failNoteCopy = true;
  });
  assert.equal(await nativeCopy(), false);
  const copyFailure = main.locator(
    ".settings-shell > .reading-notice[role=alert]",
  );
  await copyFailure.waitFor();
  assert.match(await copyFailure.innerText(), /复制失败/);
  await app.evaluate(() => {
    globalThis.failNoteCopy = false;
  });
  assert.equal(await nativeCopy(), false);
  await main.getByText("已复制结果", { exact: true }).waitFor();
  assert.equal(await contents.evaluate((el) => el.scrollTop), top);
  assert.equal(await copyFailure.count(), 0);
  assert.deepEqual(
    await app.evaluate(() => globalThis.notebookCopies.splice(0)),
    [examples[1].result],
  );
  await main.screenshot({ path: path.join(dir, "keyboard-copy.png") });
  await contents.evaluate((el) => {
    el.scrollTop = 0;
  });
  assert.ok(await nativeCopy());
  await main.getByLabel("搜索笔记", { exact: true }).focus();
  assert.ok(await nativeCopy());
  console.log(
    "Shortcut copy confirms a long saved result without scrolling or copying from an inactive page",
  );
  await open(ids[4]);
  await detail.getByText("Passage 4", { exact: true }).waitFor();
  console.log(
    "A temporarily locked note can be retried from its row without losing the page",
  );
  const selectAll = async () => {
    await main.keyboard.press(
      process.platform === "darwin" ? "Meta+a" : "Control+a",
    );
    return main.evaluate(() => getSelection().toString());
  };
  assert.equal(await selectAll(), literal);
  await detail.locator(".note-source").click();
  assert.equal(await selectAll(), "Passage 4");
  await detail.locator(".rf-translation").click();
  assert.equal(await selectAll(), literal);
  assert.ok(await nativeCopy());
  const originalCopy = detail.getByRole("button", {
    name: "复制原文",
    exact: true,
  });
  const resultCopy = detail.getByRole("button", {
    name: "复制结果",
    exact: true,
  });
  await app.evaluate(() => {
    globalThis.failNoteCopy = true;
  });
  await originalCopy.click();
  await detail.locator(".note-source-heading").getByRole("alert").waitFor();
  assert.equal(await detail.getByRole("alert").count(), 1);
  await app.evaluate(() => {
    globalThis.failNoteCopy = false;
  });
  await originalCopy.press("Enter");
  await detail.getByTitle("已复制", { exact: true }).waitFor();
  assert.ok(await resultCopy.isVisible());
  assert.equal(await detail.getByRole("alert").count(), 0);
  await resultCopy.click();
  await detail.getByRole("button", { name: "已复制", exact: true }).waitFor();
  assert.equal(await originalCopy.getAttribute("title"), "复制原文");
  await rows.filter({ hasText: "Passage 7" }).click();
  await detail.locator(".note-source").filter({ hasText: excerpt }).waitFor();
  await originalCopy.click();
  await detail.getByTitle("已复制", { exact: true }).waitFor();
  assert.deepEqual(await app.evaluate(() => globalThis.notebookCopies), [
    "Passage 4",
    literal,
    excerpt,
  ]);
  console.log(
    "Source copy uses the displayed excerpt, keeps result feedback separate and recovers from a busy clipboard",
  );
  await rows.filter({ hasText: "Passage 10" }).click();
  await detail
    .getByRole("status")
    .filter({ hasText: "无法还原这条笔记的版式" })
    .waitFor();
  assert.equal(
    await detail.locator(".rf-translation").innerText(),
    examples[10].result,
  );
  await resultCopy.click();
  await detail.getByRole("button", { name: "已复制", exact: true }).waitFor();
  assert.equal(
    await app.evaluate(() => globalThis.notebookCopies.at(-1)),
    examples[10].result,
  );
  await main.screenshot({ path: path.join(dir, "raw-note.png") });
  console.log(
    "A broken layout shows and copies all saved fields as literal text",
  );
  await rows.filter({ hasText: "Passage 5" }).click();
  await detail
    .locator(".markdown strong")
    .filter({ hasText: "Custom emphasis" })
    .waitFor();
  assert.equal(await selectAll(), "Custom emphasis");
  await rows.filter({ hasText: "Passage 6" }).click();
  await detail
    .locator(".schema-result")
    .getByText("Mapped translation")
    .waitFor();
  const mapped = await selectAll();
  assert.ok(await nativeCopy());
  assert.equal(
    await detail
      .locator(".action-card")
      .evaluate((el) => getComputedStyle(el).fontSize),
    readingSize,
  );
  assert.match(mapped, /Mapped translation/);
  assert.doesNotMatch(mapped, /Passage|Fixture|偏好设置|笔记库/);
  // Opening another note can detach a selected shadow tree before Chromium
  // moves the selection. The first shortcut must target the new note.
  await open(ids[4]);
  await detail.locator(".rf-translation").waitFor();
  assert.equal(await selectAll(), literal);
  await main.evaluate(() => getSelection().removeAllRanges());
  await main.keyboard.press("ArrowDown");
  await main.locator('.note-row[aria-expanded="false"]:focus').waitFor();
  assert.ok(await nativeCopy());
  assert.equal(await selectAll(), "");
  console.log("Select all stays inside the active note and skips closed rows");
  console.log(
    "Translation notes keep literal text. Custom Markdown and mapped fields retain their layouts",
  );

  await main.getByLabel("上一页").click();
  await rows
    .first()
    .getByText("Passage " + (count - 1), { exact: true })
    .waitFor();
  await assertInView(rows.first());
  assert.ok(
    await rows.first().evaluate((row) => row === document.activeElement),
  );
  await main.getByLabel("下一页").click();
  await rows
    .first()
    .getByText("Passage " + (count - 1 - NOTE_PAGE_SIZE), { exact: true })
    .waitFor();
  await assertInView(rows.first());
  await rows.last().click();
  await main
    .locator(".note-detail")
    .getByText("Passage 1", { exact: true })
    .waitFor();
  await assertInView(rows.last());
  await assertInView(main.locator(".note-detail h3").first());
  console.log("Note links and pagination bring the requested notes into view");

  const listError = main.locator(".notebook-page > [role=alert]");
  const retryPage = listError.getByRole("button", { name: "重试" });
  await whileLocked(async () => {
    await open(ids[4]);
    await retryPage.waitFor();
    assert.equal(await rows.count(), 0);
    assert.ok(await retryPage.evaluate((el) => el === document.activeElement));
  });
  await main.keyboard.press("Enter");
  await detail.getByText("Passage 4", { exact: true }).waitFor();
  await main.getByText("2 / 3", { exact: true }).waitFor();
  assert.equal(await main.getByRole("alert").count(), 0);
  console.log("One retry restores both the notebook list and the linked note");
  await whileLocked(async () => {
    await main.getByLabel("下一页").click();
    await retryPage.waitFor();
    await assertInView(listError);
    assert.match(await listError.innerText(), /第 3 页/);
    assert.ok(
      await retryPage.evaluate((button) => button === document.activeElement),
    );
    assert.equal(
      await main.locator(".note-list").getAttribute("aria-busy"),
      "false",
    );
    await main.getByText("2 / 3", { exact: true }).waitFor();
  });
  await rows.last().click();
  await detail.getByText("Passage 1", { exact: true }).waitFor();
  await retryPage.press("Enter");
  await main.getByText("3 / 3", { exact: true }).waitFor();
  await rows.first().getByText("Passage 0", { exact: true }).waitFor();
  assert.equal(await listError.count(), 0);
  await whileLocked(async () => {
    await rows.first().press("ArrowUp");
    await retryPage.waitFor();
    await assertInView(listError);
    assert.match(await listError.innerText(), /第 2 页/);
  });
  await retryPage.press("Enter");
  await main.getByText("2 / 3", { exact: true }).waitFor();
  assert.ok(await rows.last().evaluate((el) => el === document.activeElement));
  await assertInView(rows.last());
  console.log(
    "A failed page turn leaves the current page readable and retries the intended page",
  );

  const search = main.getByLabel("搜索笔记", { exact: true });
  const find = process.platform === "darwin" ? "Meta+f" : "Control+f";
  await main.keyboard.press(find);
  assert.ok(await search.evaluate((input) => input === document.activeElement));
  await assertInView(search);
  await whileLocked(async () => {
    await search.fill("Translation 47");
    await search.press("Enter");
    await retryPage.waitFor();
    assert.equal(await rows.count(), 0);
    assert.equal(await main.locator(".notes-count").count(), 0);
    assert.equal(await search.inputValue(), "Translation 47");
    assert.ok(await search.evaluate((el) => el === document.activeElement));
    await assertInView(listError);
  });
  await search.press("Enter");
  await detail.getByText("Passage 47", { exact: true }).waitFor();
  assert.equal(await listError.count(), 0);
  console.log(
    "A failed search hides stale rows and can be retried directly with Enter",
  );
  await main.keyboard.press(find);
  await search.fill("");
  await main.getByText("共 " + count + " 条笔记", { exact: true }).waitFor();
  // Enter must wait for this query, even before the search debounce elapses.
  await search.fill("Translation 47");
  await main.keyboard.press("Enter");
  await main.locator(".note-detail").getByText("Passage 47").waitFor();
  await main.keyboard.press(find);
  assert.ok(
    await search.evaluate(
      (input) =>
        input.selectionStart === 0 && input.selectionEnd === input.value.length,
    ),
  );
  await search.press("End");
  await selectAll();
  assert.deepEqual(
    await search.evaluate((el) => [el.selectionStart, el.selectionEnd]),
    [0, "Translation 47".length],
  );
  await main.keyboard.insertText("missing");
  await main.keyboard.press("Enter");
  await main.getByRole("heading", { name: "没有匹配的笔记" }).waitFor();
  assert.ok(await search.evaluate((input) => input === document.activeElement));
  await main.keyboard.press("Escape");
  assert.equal(await search.inputValue(), "");
  await main.getByText("共 " + count + " 条笔记", { exact: true }).waitFor();
  await search.fill("Translation 3");
  await search.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await main.getByText("共 11 条笔记", { exact: true }).waitFor();
  assert.equal(await main.locator(".note-row[aria-expanded=true]").count(), 0);
  const focusedRow = main.locator(".note-row:focus");
  async function moveTo(key, index) {
    await main.keyboard.press(key);
    await focusedRow.getByText("Passage " + index, { exact: true }).waitFor();
    await assertInView(focusedRow);
  }
  await search.dispatchEvent("keydown", { key: "ArrowDown", keyCode: 229 });
  assert.ok(await search.evaluate((el) => el === document.activeElement));
  await moveTo("ArrowDown", 39);
  await focusedRow.dispatchEvent("keydown", {
    key: "ArrowDown",
    isComposing: true,
  });
  assert.equal(await focusedRow.locator("strong").innerText(), "Passage 39");
  await moveTo("ArrowDown", 38);
  assert.equal(await main.locator(".note-detail").count(), 0);
  await main.keyboard.down("Enter");
  await main.locator(".note-detail").getByText("Passage 38").waitFor();
  await main.keyboard.down("Enter");
  await main.keyboard.up("Enter");
  assert.equal(await focusedRow.getAttribute("aria-expanded"), "true");
  await moveTo("End", 3);
  await moveTo("Home", 39);
  await main.keyboard.press("ArrowUp");
  assert.ok(await search.evaluate((el) => el === document.activeElement));
  assert.equal(await search.inputValue(), "Translation 3");
  await search.fill("Passage");
  await moveTo("ArrowDown", count - 1);
  await moveTo("End", NOTE_PAGE_SIZE + 1);
  await moveTo("ArrowDown", NOTE_PAGE_SIZE);
  await moveTo("ArrowUp", NOTE_PAGE_SIZE + 1);
  for (const [key, index] of [
    ["ArrowDown", NOTE_PAGE_SIZE],
    ["ArrowUp", NOTE_PAGE_SIZE + 1],
  ]) {
    await main.keyboard.press(key);
    await main.keyboard.press("Enter");
    await main
      .locator(".note-detail")
      .getByText("Passage " + index, { exact: true })
      .waitFor();
    await assertInView(focusedRow);
  }
  console.log(
    "Arrow navigation waits for search, crosses pages and opens only the requested note",
  );
  const remove = main.getByRole("button", { name: "删除笔记", exact: true });
  const dialog = main.getByRole("dialog", { name: "删除笔记？" });
  const confirm = dialog.getByRole("button", { name: "确认删除" });
  const removeAndCheckFocus = async (index, neighbor) => {
    await open(ids[index]);
    await main
      .locator(".note-detail")
      .getByText("Passage " + index, { exact: true })
      .waitFor();
    await remove.click();
    await confirm.press("Enter");
    const focused = main.locator(".note-row:focus");
    await focused.getByText("Passage " + neighbor, { exact: true }).waitFor();
    await assertInView(focused);
    assert.equal(await focused.getAttribute("aria-expanded"), "false");
    assert.ok(await focused.evaluate((el) => el.matches(":focus-visible")));
  };
  await removeAndCheckFocus(0, 1);
  await main.getByText("2 / 2", { exact: true }).waitFor();
  await removeAndCheckFocus(35, 34);
  console.log(
    "Deleting a note focuses its neighbor even when the last page disappears",
  );
  await main.keyboard.press(find);
  await search.fill("été");
  await main.keyboard.press("Enter");
  await main.locator(".note-detail").getByText("Passage 12").waitFor();
  assert.equal(await rows.count(), 1);
  console.log("Find, replace query, clear and IME-safe Enter passed");

  const getNote = (id) =>
    main.evaluate((id) => window.readfinch.call("noteGet", { id }), id);
  await remove.dblclick();
  assert.ok(await getNote(ids[12]), "A double click must not delete a note");
  if (await dialog.isVisible()) await main.keyboard.press("Escape");
  await remove.focus();
  await main.keyboard.down("Enter");
  await dialog.waitFor();
  await main.keyboard.down("Enter");
  await main.keyboard.up("Enter");
  assert.ok(await getNote(ids[12]), "Holding Enter must not confirm deletion");
  assert.ok(await dialog.isVisible());
  assert.match(await dialog.innerText(), /Été à Paris/);
  assert.match(await dialog.innerText(), /Reading/);
  assert.ok(await nativeCopy());
  assert.ok(await confirm.evaluate((el) => el !== document.activeElement));
  await main.keyboard.press(find);
  assert.ok(await dialog.evaluate((el) => el.contains(document.activeElement)));
  await main.screenshot({ path: path.join(dir, "delete-note.png") });
  await main.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  assert.ok(await remove.evaluate((el) => el === document.activeElement));
  await remove.click();
  await dialog.getByRole("button", { name: "取消" }).click();
  assert.ok(await getNote(ids[12]));
  assert.equal(await search.inputValue(), "été");
  await remove.click();
  await confirm.click();
  await main.getByRole("heading", { name: "没有匹配的笔记" }).waitFor();
  assert.equal(await getNote(ids[12]), null);
  assert.ok(await getNote(ids[11]));
  assert.ok(await search.evaluate((input) => input === document.activeElement));
  assert.equal(await search.inputValue(), "été");
  console.log("Only an explicit confirmation deletes the named note");

  await open(ids[12]);
  const missing = main.getByText("找不到这条笔记，可能已被删除。");
  await missing.waitFor();
  await rows.first().waitFor();
  await assertInView(missing);
  assert.equal(await main.locator(".note-row[aria-expanded=true]").count(), 0);
  assert.ok(await search.evaluate((el) => el === document.activeElement));
  await main.keyboard.insertText("Passage 11");
  await main.keyboard.press("Enter");
  await detail.getByText("Passage 11", { exact: true }).waitFor();
  assert.equal(await missing.count(), 0);
  console.log(
    "A deleted bookmark explains what happened and leaves search ready",
  );

  await open(ids[1]);
  const selectedSource = main.locator(".note-detail .note-source");
  await selectedSource.filter({ hasText: /^Passage 1$/ }).waitFor();
  await selectedSource.evaluate((el) => getSelection().selectAllChildren(el));
  await main.evaluate(
    (id) => window.readfinch.call("noteDelete", { id }),
    ids[2],
  );
  await main
    .getByText("共 " + (count - 4) + " 条笔记", { exact: true })
    .waitFor();
  assert.equal(
    await main.evaluate(() => getSelection().toString()),
    "Passage 1",
  );
  console.log("An unrelated notebook update keeps the reader’s selected text");

  // Removing a newer entry moves the first row of page 2 to the end of
  // page 1. The reader should still be looking at the same expanded note.
  await rows.first().click();
  const reading = await rows.first().locator("strong").innerText();
  await main
    .locator(".note-detail")
    .getByText(reading, { exact: true })
    .waitFor();
  await selectedSource.evaluate((el) => getSelection().selectAllChildren(el));
  await main.evaluate(
    (id) => window.readfinch.call("noteDelete", { id }),
    ids.at(-1),
  );
  await main
    .getByText("共 " + (count - 5) + " 条笔记", { exact: true })
    .waitFor();
  await main.getByText("1 / 2", { exact: true }).waitFor();
  assert.equal(await rows.last().getAttribute("aria-expanded"), "true");
  assert.equal(await main.evaluate(() => getSelection().toString()), reading);
  await assertInView(selectedSource);
  console.log("Reading follows an open note when it moves between pages");

  await main.evaluate(async () => {
    const { config, revision } = await window.readfinch.call("snapshot");
    config.appearance.language = "en";
    await window.readfinch.call("saveConfig", { config, revision });
  });
  await open(ids[4]);
  const filter = main.getByRole("combobox", { name: "Filter by notebook" });
  await filter.waitFor();
  assert.ok(
    (await filter.locator("option").allTextContents()).includes("取消"),
  );
  await main
    .locator(".note-detail")
    .getByText("Passage 4", { exact: true })
    .waitFor();
  const identity = main.locator(".note-row[aria-expanded=true] small");
  assert.equal(await identity.innerText(), "取消 · 翻译");
  await main.getByRole("button", { name: "Delete note", exact: true }).click();
  assert.match(
    await main.locator(".note-delete-warning").innerText(),
    /“取消”/,
  );
  await main.keyboard.press("Escape");
  assert.equal((await getNote(ids[4])).notebook, "Old name");
  await filter.selectOption("previous-reading");
  await main
    .locator(".note-row strong")
    .filter({ hasText: /^Passage 8$/ })
    .waitFor();
  await main.waitForFunction(
    () => document.querySelectorAll(".note-row").length === 1,
  );
  assert.equal(await filter.getAttribute("title"), "Past notes · 取消");
  assert.equal(
    await rows.locator("small").innerText(),
    "Past notes · 取消 · 翻译",
  );
  await rows.click();
  await main.getByRole("button", { name: "Delete note", exact: true }).click();
  assert.match(
    await main.locator(".note-delete-warning").innerText(),
    /“Past notes · 取消”/,
  );
  await main.keyboard.press("Escape");
  console.log(
    "Notebook names stay literal in filters, rows and delete dialogs across locales",
  );
  await open(ids[12]);
  const gone = main.getByText(
    "This note couldn’t be found. It may have been deleted.",
  );
  await gone.waitFor();
  await main.getByRole("button", { name: "Dismiss notification" }).click();
  assert.equal(await gone.count(), 0);
  assert.ok(
    await main
      .getByLabel("Search notes", { exact: true })
      .evaluate((el) => el === document.activeElement),
  );
  await open(ids[9]);
  await detail.getByText("Passage 9", { exact: true }).waitFor();
  const longRow = main.locator(".note-row[aria-expanded=true]");
  for (const width of [760, 940]) {
    await app.evaluate(
      ({ BrowserWindow }, width) =>
        BrowserWindow.getAllWindows()
          .find((w) => w.webContents.getURL().includes("mode=main"))
          .setContentSize(width, 650),
      width,
    );
    await main.waitForFunction(
      (width) => Math.abs(innerWidth - width) <= 3,
      width,
    );
    await longRow.evaluate((el) => el.scrollIntoView({ block: "center" }));
    const bounded = await longRow.evaluate((row) => {
      const label = row.querySelector(".note-identity");
      const date = row.querySelector("time").getBoundingClientRect();
      return (
        label.scrollWidth <= label.clientWidth + 1 &&
        [...label.children].every(
          (el) => el.getBoundingClientRect().right < date.left,
        ) &&
        label.querySelector("small").scrollWidth <= label.clientWidth + 1
      );
    });
    assert.ok(
      bounded,
      "Long names and titles must stay clear of the date and arrow",
    );
    await main.screenshot({ path: path.join(dir, "long-" + width + ".png") });
    await detail
      .getByRole("button", { name: "Delete note", exact: true })
      .click();
    const preview = main.locator(".note-delete-preview");
    assert.equal(await preview.locator("div").innerText(), examples[9].title);
    assert.equal(
      await preview.locator("small span").innerText(),
      examples[9].actionName,
    );
    assert.ok(await preview.locator("time").innerText());
    assert.ok(
      await main
        .getByRole("dialog")
        .evaluate(
          (el) =>
            el.scrollHeight <= el.clientHeight + 1 &&
            el.scrollWidth <= el.clientWidth + 1,
        ),
    );
    await main.keyboard.press("Escape");
  }
  console.log(
    "Unbroken notebook and command names stay readable beside the date at both window widths",
  );
  assert.deepEqual(errors, []);
} catch (error) {
  await main.screenshot({ path: path.join(dir, "failure.png") });
  throw error;
} finally {
  await app.close();
}
