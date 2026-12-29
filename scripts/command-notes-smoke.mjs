// Run with node --import tsx scripts/command-notes-smoke.mjs after npm run build.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { _electron as electron } from "playwright";
import { defaultConfig } from "../src/shared/config.ts";
import { waitForConfig } from "./wait-for-config.mjs";

const dir = path.resolve(".local/notemap-" + Date.now());
await mkdir(dir, { recursive: true });
console.log(dir);
const config = defaultConfig();
config.appearance.language = "zh-CN";
config.selection.automatic = false;
for (const key in config.shortcuts) config.shortcuts[key] = "";
for (const action of config.actions) action.shortcut = "";
config.actions.push({
  ...config.actions.find((a) => a.id === "dictionary"),
  id: "notes-test",
  name: "映射测试",
  format: "markdown",
  pinned: false,
  outputSchema: [
    {
      id: "selected",
      name: "原文",
      type: "string",
      source: "selection",
      description: "",
    },
    {
      id: "body",
      name: "释义",
      type: "string",
      source: "model",
      description: "Meaning",
    },
    {
      id: "score",
      name: "分数",
      type: "number",
      source: "model",
      description: "Score",
    },
  ],
  sample: undefined,
  layout: undefined,
});
const initial = config.actions.at(-1);

initial.noteConnection = {
  providerId: "local",
  notebaseId: "test",
  mappings: { selected: "original", body: "meaning", score: "rating" },
};
config.actions.push({
  ...initial,
  id: "old-mapping",
  name: "旧映射",
  noteConnection: { ...initial.noteConnection, mappings: { score: "comment" } },
});
config.localNotebases.push({
  id: "test",
  name: "练习册",
  columns: [
    { id: "original", name: "原文", type: "string" },
    { id: "meaning", name: "解释", type: "string" },
    { id: "rating", name: "评分", type: "number" },
    { id: "comment", name: "评语", type: "string" },
  ],
});
// Merging catalogs can introduce a second book of the same name.
config.localNotebases.unshift({
  ...config.localNotebases.at(-1),
  id: "earlier",
});
config.noteSuggestion.enabled = false;
const server = createServer(async (req, res) => {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  const schema = JSON.parse(raw).response_format.json_schema.schema;
  const values = Object.fromEntries(
    schema.required.map((key) => [
      key,
      key === "分数"
        ? schema.properties[key].type.includes("number")
          ? 0
          : "不错"
        : "新的含义",
    ]),
  );
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  res.end(
    "data: " +
      JSON.stringify({
        choices: [{ delta: { content: JSON.stringify(values) } }],
      }) +
      "\n\ndata: [DONE]\n\n",
  );
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
server.unref();
Object.assign(config.providers[0], {
  model: "notes-fixture",
  endpoint: "http://127.0.0.1:" + server.address().port + "/v1",
  requiresKey: false,
});

config.appearance.theme = "light";
await writeFile(path.join(dir, "config.json"), JSON.stringify(config));
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [".", "--settings", "--data-dir=" + dir],
  env,
});
const main = await app.firstWindow();
main.setDefaultTimeout(5000);
const errors = [];
main.on("pageerror", (error) => errors.push(error.message));
app.on("window", (page) => page.on("pageerror", (e) => errors.push(e.message)));
const btn = (page, name) => page.getByRole("button", { name, exact: true });
const dialog = (name) => main.getByRole("dialog", { name, exact: true });
const call = (method, arg) =>
  main.evaluate(({ method, arg }) => window.readfinch.call(method, arg), {
    method,
    arg,
  });
const current = (c) => c.actions.find((a) => a.id === initial.id);
const tab = (name) => main.getByRole("tab", { name, exact: true });
const testSave = async (text) => {
  await call("panelOpen", { source: "action-test", actionId: initial.id });
  const isPanel = (w) => w.url().includes("mode=panel");
  const panel =
    app.windows().find(isPanel) ?? (await app.waitForEvent("window", isPanel));
  panel.setDefaultTimeout(5000);
  await panel.getByLabel("原文", { exact: true }).fill(text);
  await btn(panel, "测试「映射测试」").click();
  const bookmark = btn(panel, "保存到本地笔记库");
  assert.equal(await bookmark.getAttribute("title"), "保存到「练习册（2）」");
  await bookmark.click();
  const view = btn(panel, "在笔记库中查看");

  await view.click();
  await main.locator(".note-detail").waitFor();
  assert.equal(
    await main.locator(".note-row[aria-expanded=true] small").innerText(),
    "练习册（2） · 映射测试",
  );
  const list = await call("notesList", {
    search: text,
    notebook: "练习册",
    offset: 0,
  });
  assert.equal(list.total, 1);
  const note = await call("noteGet", { id: list.notes[0].id });
  assert.equal(note.notebaseId, "test");
  assert.equal(note.notebook, "练习册");

  await call("settingsOpen", { tab: "actions", actionId: initial.id });
  await main.locator(".output-fields").waitFor();
  return note;
};
try {
  await main.locator(".settings-content").waitFor();
  await call("settingsOpen", { tab: "actions", actionId: "old-mapping" });
  const notesTab = tab("笔记库");
  assert.match(
    await notesTab.getAttribute("aria-description"),
    /字段映射已失效/,
  );
  await notesTab.click();
  const picker = main.getByLabel("选择笔记库", { exact: true });
  assert.deepEqual(await picker.locator("optgroup option").allTextContents(), [
    "练习册（1）",
    "练习册（2）",
  ]);
  assert.equal(await picker.inputValue(), "test");
  assert.equal(await picker.getAttribute("title"), "练习册（2）");
  const invalid = main.getByLabel("映射字段「分数」", { exact: true });
  assert.equal(await invalid.getAttribute("aria-invalid"), "true");
  const warning = main.locator(".notebook-mapping").getByRole("alert");
  assert.match(await warning.innerText(), /字段映射已失效/);
  await invalid.selectOption("!skip");
  assert.equal(await invalid.getAttribute("aria-invalid"), null);
  assert.match(await warning.innerText(), /至少映射一个/);
  await invalid.selectOption("rating");
  assert.equal(await warning.count(), 0);
  assert.equal(
    await notesTab.getAttribute("aria-description"),
    "保存到「练习册（2）」",
  );
  assert.equal(await notesTab.locator(".book-connected").count(), 1);
  console.log(
    "The Notebook tab flags incompatible or empty mappings and updates as soon as they are fixed.",
  );
  await call("settingsOpen", { tab: "actions", actionId: initial.id });
  await main.locator(".output-fields").waitFor();
  const first = await testSave("First sentence");
  const edit = btn(main, "编辑字段「分数」");
  const editor = dialog("编辑输出字段");
  const type = editor.getByLabel("字段类型", { exact: true });
  const column = editor.getByLabel("映射字段「分数」", { exact: true });
  const save = btn(editor, "保存");
  await edit.click();
  await type.selectOption("string");
  assert.ok(await save.isDisabled());
  assert.deepEqual(await column.locator("option").allTextContents(), [
    "选择字段",
    "不保存此字段",
    "评语",
  ]);
  await column.selectOption("comment");
  await type.selectOption("number");
  assert.equal(await column.count(), 0);
  assert.ok(await save.isEnabled());
  await type.selectOption("string");
  assert.ok(await save.isDisabled());
  await column.selectOption("!skip");
  assert.ok(await save.isEnabled());
  await btn(editor, "取消").click();
  await edit.click();
  assert.equal(await type.inputValue(), "number");
  await type.selectOption("string");
  assert.ok(await save.isDisabled());
  await column.selectOption("comment");
  await save.click();
  await waitForConfig(
    main,
    (c) => current(c)?.noteConnection.mappings.score === "comment",
  );
  const changed = await testSave("Text instead of a number");
  assert.deepEqual(changed.cells, {
    original: "Text instead of a number",
    meaning: "新的含义",
    comment: "不错",
  });
  console.log(
    "Changing a mapped type offers compatible unused columns and writes to the chosen one.",
  );
  const del = btn(main, "删除字段「分数」");
  await del.click();
  const confirm = dialog("删除输出字段？");
  assert.match(await confirm.innerText(), /笔记库映射/);
  await btn(confirm, "取消").click();
  assert.equal(await main.locator(".schema-row").count(), 3);
  await del.click();
  await btn(confirm, "删除").click();
  await waitForConfig(main, (c) => current(c)?.outputSchema.length === 2);
  const updated = (await call("snapshot")).config;
  assert.deepEqual(current(updated).noteConnection.mappings, {
    selected: "original",
    body: "meaning",
  });
  assert.deepEqual(updated.localNotebases, config.localNotebases);
  await tab("笔记库").click();
  assert.equal(
    await main.getByText("指令字段已删除", { exact: true }).count(),
    0,
  );
  await tab("配置").click();
  const next = await testSave("Second sentence");
  assert.deepEqual(next.cells, {
    original: "Second sentence",
    meaning: "新的含义",
  });
  assert.deepEqual(first.cells, {
    ...next.cells,
    original: "First sentence",
    rating: 0,
  });
  assert.deepEqual(
    (await call("noteGet", { id: first.id })).cells,
    first.cells,
  );
  console.log(
    "Removing a mapped field keeps older notes intact and newer results save without repairs.",
  );
  await tab("笔记库").click();
  await main
    .getByLabel("映射字段「释义」", { exact: true })
    .selectOption("!skip");
  await tab("配置").click();
  await btn(main, "删除字段「原文」").click();
  assert.match(await confirm.innerText(), /重新映射字段/);
  await btn(confirm, "取消").click();
  await waitForConfig(
    main,
    (c) => current(c)?.noteConnection?.mappings.body === null,
  );
  const afterCancel = current((await call("snapshot")).config);
  assert.equal(afterCancel.noteConnection.mappings.selected, "original");
  assert.equal(afterCancel.outputSchema.length, 2);
  await tab("笔记库").click();
  const newBook = btn(main, "新建笔记库");
  await newBook.press("Enter");
  const form = dialog("新建笔记库");
  const bookName = form.getByLabel("笔记库名称", { exact: true });
  const title = form.getByRole("combobox", { name: "笔记标题", exact: true });
  const rename = form.getByLabel("新建列「释义」", { exact: true });
  const disclosure = form.locator("summary");
  const error = form.getByRole("alert");
  await bookName.fill(" 练习册 ");
  await bookName.press("Enter");
  assert.match(await error.innerText(), /已有同名笔记库/);
  assert.ok(await bookName.evaluate((el) => el === document.activeElement));
  await main.keyboard.insertText("新练习册");
  assert.equal(await error.count(), 0);
  await disclosure.click();
  await rename.fill("原文");
  await disclosure.click();
  await btn(form, "创建并连接").click();
  assert.equal(await rename.getAttribute("aria-invalid"), "true");
  assert.ok(
    await rename.evaluate(
      (el) => el.closest("details").open && el === document.activeElement,
    ),
  );
  assert.match(await error.innerText(), /已有同名字段/);
  await main.keyboard.insertText("ctx");
  await rename.press("Enter");
  assert.match(await error.innerText(), /保留/);
  await main.keyboard.insertText("释义记录");
  assert.equal(await error.count(), 0);
  await title.selectOption("body");
  await rename.press("Enter");
  await form.waitFor({ state: "detached" });
  assert.ok(await newBook.evaluate((el) => el === document.activeElement));
  await waitForConfig(main, (c) =>
    c.localNotebases.some((b) => b.name === "新练习册"),
  );
  const created = (await call("snapshot")).config;
  const activeBook = created.localNotebases.find(
    (b) => b.id === current(created).noteConnection.notebaseId,
  );
  assert.equal(activeBook.name, "新练习册");
  assert.equal(activeBook.columns[0].name, "释义记录");
  assert.equal(
    current(created).noteConnection.mappings.body,
    activeBook.columns[0].id,
  );
  console.log(
    "Enter creates a notebook after inline name errors reveal and focus the affected column.",
  );
  assert.deepEqual(errors, []);
} catch (error) {
  await main
    .screenshot({ path: path.join(dir, "failure.png") })
    .catch(() => {});
  throw error;
} finally {
  await app.close();
  server.closeAllConnections();
  server.close();
}
