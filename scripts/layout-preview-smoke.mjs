// Run with node --import tsx scripts/layout-preview-smoke.mjs after npm run build.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { _electron as electron } from "playwright";
import { defaultConfig } from "../src/shared/config.ts";
import { MAX_LAYOUT_LENGTH } from "../src/shared/action-output.ts";
import { waitForConfig } from "./wait-for-config.mjs";

const dir = path.resolve(".local/preview-" + Date.now());
await mkdir(dir, { recursive: true });
console.log(dir);
const config = defaultConfig();
config.appearance.language = "zh-CN";
config.selection.automatic = false;
for (const key in config.shortcuts) config.shortcuts[key] = "";
for (const action of config.actions) action.shortcut = "";
config.actions.push({
  ...config.actions.find((a) => a.id === "dictionary"),
  id: "preview-test",
  name: "预览测试",
  format: "markdown",
  pinned: false,
  noteLabels: { score: "熟悉度" },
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
  sample: {
    selection: "An evening",
    targetLanguage: "简体中文",
    values: { body: "Short sample text. ".repeat(6), score: 2 },
  },
  layout:
    '<article><h2>{{ ["原文"] }}</h2><p>{{ ["释义"] }}</p><b>Score · {{ ["分数"] }}</b></article>',
});
config.actions.push({
  ...structuredClone(config.actions.find((a) => a.id === "dictionary")),
  id: "short-dictionary",
  name: "精简词典",
  pinned: false,
  layout: '<b>{{ ["词条"] }}</b>',
});
const compact = config.actions.at(-1);
compact.outputSchema.push({
  id: "user-score",
  name: "熟悉分数",
  type: "number",
  source: "model",
  description: "Score",
});
compact.sample.values["user-score"] = 0;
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
const btn = (page, name) => page.getByRole("button", { name, exact: true });
const dialog = (name) => main.getByRole("dialog", { name, exact: true });
const preview = main.locator(".layout-field > .layout-preview");
const studio = dialog("编辑版式");
const inStudio = studio.locator(".layout-preview");
const sample = dialog("示例数据");
const edit = async () => {
  await btn(main, "编辑版式").click();
  await inStudio.locator(".action-card").waitFor();
};
async function checkView(scope, width, theme) {
  assert.equal(
    await btn(scope, width + " px").getAttribute("aria-pressed"),
    "true",
  );
  assert.equal(
    await btn(scope, theme === "dark" ? "深色预览" : "浅色预览").getAttribute(
      "aria-pressed",
    ),
    "true",
  );
  const card = scope.locator(".preview-card");
  const dimensions = await card.evaluate((el) => {
    const stage = el.parentElement.getBoundingClientRect();
    const rect = el.getBoundingClientRect();
    return {
      layoutWidth: el.offsetWidth,
      fits: rect.left >= stage.left && rect.right <= stage.right,
    };
  });
  assert.equal(dimensions.layoutWidth, width);
  assert.ok(dimensions.fits, "both edges of the preview must remain visible");
  assert.equal(await card.getAttribute("data-theme"), theme);
  assert.equal(await main.locator("html").getAttribute("data-theme"), "light");
}
async function checkLayoutLimit() {
  const code = studio.getByRole("textbox", {
    name: "HTML + Liquid",
    exact: true,
  });
  const layout = '<b>{{ ["释义"] }}</b>'.padStart(MAX_LAYOUT_LENGTH - 1, " ");
  const stored = (value) =>
    waitForConfig(
      main,
      (c) => c.actions.find((a) => a.id === "preview-test")?.layout === value,
    );
  await edit();
  await code.press("ControlOrMeta+a");
  await main.keyboard.insertText(layout);
  await stored(layout);
  await studio
    .getByLabel("插入字段", { exact: true })
    .selectOption({ label: "分数" });
  const warning = studio.getByRole("alert");
  await warning.waitFor();
  assert.match(await warning.innerText(), /32768/);
  await code.press("Space");
  await warning.waitFor({ state: "detached" });
  await stored(layout + " ");
  await btn(studio, "关闭").click();
  await btn(main, "编辑字段「释义」").click();
  const form = dialog("编辑输出字段");
  const name = form.getByLabel("字段名", { exact: true });
  await name.fill("更长的字段名");
  assert.ok(await btn(form, "保存").isDisabled());
  assert.match(await form.getByRole("alert").innerText(), /32768/);
  await name.fill("词义");
  await btn(form, "保存").click();
  await stored(layout.replace("释义", "词义") + " ");
  console.log(
    "Oversized snippets and field renames leave the last valid layout editable.",
  );
}
async function checkScopedRename() {
  const loop = "{% for 词义 in ctx.fields %}<i>{{ 词义.name }}</i>{% endfor %}";
  const lookup = "{% assign item = 1 %}<p>{{ 缺省 | default: 词义 }}</p>";
  await edit();
  const code = studio.getByRole("textbox", {
    name: "HTML + Liquid",
    exact: true,
  });
  await code.press("ControlOrMeta+a");
  await main.keyboard.insertText(loop + lookup);
  await inStudio
    .locator(".action-card p")
    .filter({ hasText: "New sample" })
    .waitFor();
  await btn(studio, "关闭").click();
  await btn(main, "编辑字段「词义」").click();
  const editor = dialog("编辑输出字段");
  const name = editor.getByLabel("字段名", { exact: true });
  await name.fill("熟悉度");
  await name.press("Enter");
  assert.ok(await btn(editor, "保存").isDisabled());
  assert.equal(await name.getAttribute("aria-invalid"), "true");
  assert.match(await editor.getByRole("alert").innerText(), /熟悉度.*分数/);
  await name.fill("item");
  assert.ok(await btn(editor, "保存").isDisabled());
  assert.match(await editor.getByRole("alert").innerText(), /item.*局部变量/);
  await name.press("Enter");
  assert.ok(await editor.isVisible());
  await name.fill("说明");
  assert.equal(await name.getAttribute("aria-invalid"), null);
  await btn(editor, "保存").click();
  await waitForConfig(
    main,
    (c) =>
      c.actions.find((a) => a.id === "preview-test")?.layout ===
      loop + '{% assign item = 1 %}<p>{{ 缺省 | default: ["说明"] }}</p>',
  );
  assert.equal(await preview.locator(".layout-warning").count(), 0);
  assert.deepEqual(await preview.locator(".action-card i").allTextContents(), [
    "原文",
    "说明",
    "分数",
  ]);
  assert.match(
    await preview.locator(".action-card p").innerText(),
    /New sample/,
  );
  console.log(
    "Renaming a field preserves a same-named loop variable and updates fallback values.",
  );
}
async function checkRemovedField() {
  await edit();
  const code = studio.getByRole("textbox", {
    name: "HTML + Liquid",
    exact: true,
  });
  const conditional =
    '{% assign 分数 = 1 %}{% if 分数 %}<p>{{ ["说明"] }}</p>{% endif %}';
  await code.press("ControlOrMeta+a");
  await main.keyboard.insertText(conditional);
  await inStudio
    .locator(".action-card p")
    .filter({ hasText: "New sample" })
    .waitFor();
  await btn(inStudio, "示例数据").click();
  await sample.getByLabel("分数", { exact: true }).fill("0");
  await btn(sample, "应用").click();
  await btn(studio, "关闭").click();
  const remove = dialog("删除输出字段？");
  const notice = remove.getByText(/当前版式使用了此字段/);
  await btn(main, "删除字段「分数」").click();
  await remove.waitFor();
  assert.equal(
    await notice.count(),
    0,
    "A local variable is not an output field reference",
  );
  await btn(remove, "取消").click();
  await btn(main, "删除字段「说明」").click();
  await notice.waitFor();
  await btn(remove, "取消").click();
  assert.match(
    await preview.locator(".action-card p").innerText(),
    /New sample/,
  );
  await btn(main, "删除字段「说明」").click();
  await btn(remove, "删除").click();
  await waitForConfig(main, (c) => {
    const command = c.actions.find((a) => a.id === "preview-test");
    return command.layout === conditional && command.outputSchema.length === 2;
  });
  const fields = preview.locator(".layout-fields");
  await fields.locator("summary").click();
  assert.equal(await fields.locator("p").innerText(), "0");
  console.log(
    "Field removal warns about direct references and keeps the original layout editable.",
  );
}
async function checkCompactDictionary() {
  await main.evaluate(() =>
    window.readfinch.call("settingsOpen", {
      tab: "actions",
      actionId: "short-dictionary",
    }),
  );
  await preview.locator("b").filter({ hasText: "blossom" }).waitFor();
  for (const name of ["音标", "记忆技巧"]) {
    await btn(main, "删除字段「" + name + "」").click();
    await btn(dialog("删除输出字段？"), "删除").click();
  }
  await edit();
  const menu = studio.getByRole("combobox", { name: "恢复默认版式" });
  const confirm = dialog("替换当前版式？");
  await menu.selectOption("dictionary");
  await btn(confirm, "取消").click();
  assert.equal(await inStudio.locator("b").innerText(), "blossom");
  const code = studio.getByRole("textbox", { name: "HTML + Liquid" });
  const undo = () => main.keyboard.press("ControlOrMeta+z");
  const redo = () =>
    main.keyboard.press(
      process.platform === "darwin" ? "Meta+Shift+z" : "Control+y",
    );
  await code.press("ControlOrMeta+a");
  await main.keyboard.insertText("Keep ");
  await studio
    .getByRole("combobox", { name: "插入字段" })
    .selectOption({ label: "词条" });
  await main.keyboard.insertText("!");
  const inserted = 'Keep {{ ["词条"] }}';
  assert.equal(await code.innerText(), inserted + "!");
  await undo();
  assert.equal(await code.innerText(), inserted);
  await undo();
  assert.equal(await code.innerText(), "Keep ");
  await redo();
  assert.equal(await code.innerText(), inserted);
  await main.keyboard.insertText("?");
  await menu.focus();
  await menu.selectOption("dictionary");
  await btn(confirm, "替换").click();
  assert.ok(await code.evaluate((el) => document.activeElement === el));
  await undo();
  assert.equal(await code.innerText(), inserted + "?");
  await redo();
  const card = inStudio.locator(".dictionary-v2");
  assert.equal(await card.locator("blockquote mark").innerText(), "blossoms");
  assert.equal(await card.locator(".memory-tips").count(), 0);
  assert.equal(await card.locator("button[data-speak]").count(), 2);
  const extras = inStudio.locator(".preset-extras");
  assert.deepEqual(await extras.locator("small").allTextContents(), [
    "熟悉分数",
  ]);
  assert.equal(await extras.locator("p").innerText(), "0");
  await waitForConfig(main, (c) => {
    const restored = c.actions.find((a) => a.id === "short-dictionary");
    return (
      restored.layout.includes("dictionary-v2") &&
      !/音标|记忆技巧/.test(restored.layout)
    );
  });
  await btn(studio, "关闭").click();
  console.log(
    "Optional dictionary fields can be removed before restoring the card.",
  );
}
try {
  await main.locator(".settings-content").waitFor();
  await main.evaluate(() =>
    window.readfinch.call("settingsOpen", {
      tab: "actions",
      actionId: "preview-test",
    }),
  );
  await preview.locator("h2").filter({ hasText: "An evening" }).waitFor();
  await checkView(preview, 500, "light");
  await btn(preview, "320 px").click();
  await btn(preview, "深色预览").click();
  await edit();
  await checkView(inStudio, 320, "dark");
  await btn(inStudio, "500 px").click();
  await btn(inStudio, "浅色预览").click();
  await btn(studio, "关闭").click();
  await checkView(preview, 500, "light");
  const native = await app.browserWindow(main);
  await native.evaluate((win) => win.setSize(760, 620));
  await main.waitForFunction(() => window.innerWidth < 780);
  await checkView(preview, 500, "light");
  await edit();
  await checkView(inStudio, 500, "light");
  await btn(inStudio, "320 px").click();
  await checkView(inStudio, 320, "light");
  await btn(inStudio, "500 px").click();
  await checkView(inStudio, 500, "light");
  const replay = btn(inStudio, "重放");
  const streaming = inStudio.locator('.action-card[data-status="streaming"]');
  const done = inStudio.locator('.action-card[data-status="done"]');
  await replay.click();
  await streaming.waitFor();
  await done.waitFor();
  const body = "New sample 🐦. ".repeat(16).trim();
  await btn(inStudio, "示例数据").click();
  await sample.getByLabel("释义", { exact: true }).fill(body);
  await btn(sample, "应用").click();
  await sample.waitFor({ state: "detached" });
  assert.equal(await streaming.count(), 0, "editing must not restart replay");
  assert.equal(await done.locator("p").innerText(), body);
  await replay.click();
  await streaming.waitFor();
  await btn(inStudio, "示例数据").click();
  await btn(sample, "取消").click();
  assert.equal(await streaming.count(), 0, "opening the sample stops replay");
  assert.equal(await done.locator("p").innerText(), body);
  const score = sample.getByLabel("分数", { exact: true });
  await btn(inStudio, "示例数据").click();
  assert.equal(await score.inputValue(), "2");
  await score.pressSequentially("e");
  assert.ok(await score.evaluate((el) => el.validity.badInput));
  await btn(sample, "应用").click();
  assert.ok(
    await sample.isVisible(),
    "incomplete numbers must not erase the score",
  );
  assert.ok(await score.evaluate((el) => el === document.activeElement));
  assert.equal(await done.locator("b").innerText(), "Score · 2");
  await score.fill("-0.25");
  await score.press("Enter");
  await sample.waitFor({ state: "detached" });
  assert.equal(await done.locator("b").innerText(), "Score · -0.25");
  for (const value of ["0", ""]) {
    await btn(inStudio, "示例数据").click();
    await score.fill(value);
    await btn(sample, "应用").click();
    await sample.waitFor({ state: "detached" });
    assert.equal(
      await done.locator("b").innerText(),
      ("Score · " + value).trim(),
    );
  }
  await btn(inStudio, "320 px").click();
  await btn(inStudio, "深色预览").click();
  await main.keyboard.press("Escape");
  await studio.waitFor({ state: "detached" });
  await checkView(preview, 320, "dark");
  await checkLayoutLimit();
  await checkScopedRename();
  await checkRemovedField();
  await checkCompactDictionary();
  await main.evaluate(() =>
    window.readfinch.call("settingsOpen", {
      tab: "actions",
      actionId: "dictionary",
    }),
  );
  await main.locator(".layout-built-in-hint").waitFor();
  await checkView(preview, 500, "light");
  console.log("Layout views stay in sync and samples only replay on request.");
  assert.deepEqual(errors, []);
} catch (error) {
  await main
    .screenshot({ path: path.join(dir, "failure.png") })
    .catch(() => {});
  throw error;
} finally {
  await app.close();
}
