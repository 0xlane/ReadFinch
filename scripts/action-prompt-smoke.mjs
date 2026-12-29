// Run with node --import tsx scripts/action-prompt-smoke.mjs after npm run build.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { _electron as electron } from "playwright";
import { defaultConfig } from "../src/shared/config.ts";
import { waitForConfig } from "./wait-for-config.mjs";

const dir = path.resolve(".local/prompt-" + Date.now());
await mkdir(dir, { recursive: true });
console.log(dir);
const config = defaultConfig();
config.appearance.language = "zh-CN";
config.selection.automatic = false;
for (const key in config.shortcuts) config.shortcuts[key] = "";
for (const action of config.actions) action.shortcut = "";
const id = "test-prompt";
config.actions.push({
  ...config.actions.find((a) => a.id === "dictionary"),
  id,
  name: "提示词测试",
  pinned: false,
  prompt: "Explain word in context",
  system: "Keep it short.",
  outputSchema: [
    {
      id: "body",
      name: "释义",
      type: "string",
      source: "model",
      description: "Use context",
    },
    {
      id: "usage",
      name: "用法",
      type: "string",
      source: "model",
      description: "Usage",
    },
  ],
});
const originalAction = config.actions.at(-1);
for (let i = 1; i <= 24; i++)
  config.actions.push({
    ...originalAction,
    id: "entry-" + i,
    name: "指令 " + i,
  });
originalAction.outputSchema = [
  ...originalAction.outputSchema,
  ...Array.from({ length: 16 }, (_, i) => ({
    ...originalAction.outputSchema[0],
    id: "field-" + i,
    name: "字段 " + i,
  })),
];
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
const mod = process.platform === "darwin" ? "Meta" : "Control";
const redo = process.platform === "darwin" ? "Meta+Shift+z" : "Control+y";
const area = main.getByLabel("提示词", { exact: true });
function token(field, key) {
  return btn(
    main.locator(".action-prompt").filter({ has: field }),
    "{{" + key + "}}",
  );
}
async function checkInsertion(field, key, start, end, keyboard = false) {
  const initial = await field.inputValue(),
    text = "{{" + key + "}}";
  const updated = initial.slice(0, start) + text + initial.slice(end);
  await field.focus();
  await field.evaluate(
    (el, range) => el.setSelectionRange(...range),
    [start, end],
  );
  const insert = token(field, key);
  if (keyboard) await insert.press("Enter");
  else await insert.click();
  assert.equal(await field.inputValue(), updated);
  assert.ok(await field.evaluate((el) => document.activeElement === el));
  assert.equal(
    await field.evaluate((el) => el.selectionStart),
    start + text.length,
  );
  await main.keyboard.press(mod + "+z");
  assert.equal(await field.inputValue(), initial);
  assert.deepEqual(
    await field.evaluate((el) => [el.selectionStart, el.selectionEnd]),
    [start, end],
  );
  await main.keyboard.press(redo);
  assert.equal(await field.inputValue(), updated);
  return updated;
}
async function checkDialogFocus(trigger, title, target) {
  const opener = btn(main, trigger);
  await opener.press("Enter");
  const modal = dialog(title);
  await modal.waitFor();
  assert.ok(
    await target(modal).evaluate((el) => document.activeElement === el),
    title,
  );
  await main.keyboard.press("Escape");
  await modal.waitFor({ state: "detached" });
  assert.ok(
    await opener.evaluate((el) => document.activeElement === el),
    trigger,
  );
}
async function checkHelperNavigation(name) {
  // Delay a synthetic write across a close and reopen. Never use the system clipboard.
  await app.evaluate(({ clipboard }) => {
    globalThis.guideWrites = [];
    const write = (text) =>
      new Promise((resolve, reject) => {
        globalThis.guideWrites.push({
          text,
          finish: (ok) => (ok ? resolve() : reject(Error("Clipboard busy"))),
        });
      });
    clipboard.writeText = write;
    if (clipboard.writeText !== write) throw Error("Cannot isolate clipboard");
  });
  const opener = btn(main, "让 AI 帮我配置");
  const helper = dialog("让 AI 帮我配置");
  const focused = (locator) =>
    locator.evaluate((el) => el === document.activeElement);
  const opened = async () => {
    await helper.waitFor();
    await main.waitForFunction(() =>
      document.activeElement?.matches(".command-ai-popover > button"),
    );
    assert.ok(
      await opener.evaluate((el) => {
        const button = el.getBoundingClientRect();
        const panel = el.popoverTargetElement.getBoundingClientRect();
        const gap = Math.min(
          Math.abs(panel.top - button.bottom),
          Math.abs(button.top - panel.bottom),
        );
        return (
          gap <= 9 &&
          Math.abs(button.right - panel.right) < 1 &&
          panel.top >= 0 &&
          panel.bottom <= innerHeight
        );
      }),
    );
  };
  await opener.click();
  await opened();
  await opener.click();
  await helper.waitFor({ state: "hidden" });
  for (const key of ["Escape", "Shift+Tab", "Tab"]) {
    await opener.press("Enter");
    await opened();
    await main.keyboard.press(key);
    await helper.waitFor({ state: "hidden" });
    assert.ok(await focused(key === "Tab" ? name : opener), key);
  }
  await opener.click();
  await opened();
  const view = main.locator(".settings-content");
  await view.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await helper.waitFor({ state: "hidden" });
  assert.ok(
    await opener.evaluate((el) => el.getBoundingClientRect().bottom < 0),
  );
  await view.evaluate((el) => (el.scrollTop = 0));
  console.log(
    "The AI helper stays beside its trigger, closes on a second click and lets Tab reach the command name.",
  );
}
async function checkHelperCopy() {
  const opener = btn(main, "让 AI 帮我配置");
  const helper = dialog("让 AI 帮我配置");
  const copy = btn(helper, "复制提示词");
  const finish = async (ok) => {
    await app.evaluate((_, ok) => globalThis.guideWrites.at(-1).finish(ok), ok);
  };
  await opener.click();
  await copy.waitFor();
  await copy.focus();
  await main.keyboard.down("Enter");
  await main.keyboard.down("Enter");
  await main.keyboard.up("Enter");
  await main.keyboard.press("Escape");
  await helper.waitFor({ state: "hidden" });
  await opener.click();
  await copy.waitFor();
  const writes = await app.evaluate(() =>
    globalThis.guideWrites.map((job) => job.text),
  );
  assert.equal(writes.length, 1);
  assert.match(writes[0], /提示词测试/);
  assert.match(writes[0], /指令 24/);
  await finish(true);
  await main.waitForTimeout(140);
  assert.ok(
    await copy.isVisible(),
    "Closing the helper discards a pending confirmation",
  );
  await copy.click();
  await finish(false);
  await helper.getByRole("alert").waitFor();
  await copy.click();
  await finish(true);
  await btn(helper, "已复制").waitFor();
  assert.equal(await helper.getByRole("alert").count(), 0);
  await main.keyboard.press("Escape");
  await helper.waitFor({ state: "hidden" });
  console.log(
    "The copied guide keeps the current command, retries failures and scopes feedback to the open helper.",
  );
}
async function visibleChoice(name) {
  await main.waitForFunction((name) => {
    const rail = document.querySelector(".command-rail");
    const row = rail?.querySelector('[data-selected="true"]');
    if (row?.querySelector("button")?.ariaLabel !== name) return false;
    const bounds = rail.getBoundingClientRect();
    const item = row.getBoundingClientRect();
    return (
      item.top >= bounds.top - 1 &&
      item.bottom <= Math.min(bounds.bottom, innerHeight) + 1
    );
  }, name);
}
try {
  await main.locator(".settings-content").waitFor();
  await main.evaluate(
    (actionId) =>
      window.readfinch.call("settingsOpen", { tab: "actions", actionId }),
    id,
  );
  await area.waitFor();
  const name = main.getByLabel("指令名称", { exact: true });
  const first = btn(main, "移动指令「指令 1」");
  await first.dragTo(name);
  assert.equal(await name.inputValue(), "提示词测试");
  await first.dragTo(btn(main, "指令 2"));
  await waitForConfig(
    main,
    (c) =>
      c.actions.some(
        (a, i) => a.id === "entry-2" && c.actions[i + 1]?.id === "entry-1",
      ) && c.actions.find((a) => a.id === id)?.name === "提示词测试",
  );
  const grip = btn(main, "移动指令「提示词测试」");
  await grip.focus();
  await grip.dispatchEvent("keydown", { key: "ArrowDown", isComposing: true });
  await grip.dispatchEvent("keydown", { key: "ArrowDown", keyCode: 229 });
  await grip.dispatchEvent("keydown", { key: "ArrowDown", shiftKey: true });
  for (let i = 0; i < 16; i++) await main.keyboard.press("ArrowDown");
  await waitForConfig(
    main,
    (c) =>
      c.actions.filter((a) => a.id === id || a.id.startsWith("entry-"))[16]
        ?.id === id,
  );
  await visibleChoice("提示词测试");
  assert.ok(await grip.evaluate((el) => el === document.activeElement));
  assert.equal(
    await main.locator(".settings-content").evaluate((el) => el.scrollTop),
    0,
  );
  await main.evaluate(() =>
    window.readfinch.call("settingsOpen", {
      tab: "actions",
      actionId: "entry-1",
    }),
  );
  await visibleChoice("指令 1");
  assert.ok(
    await btn(main, "指令 1").evaluate((el) => el === document.activeElement),
  );
  await main.evaluate(
    (actionId) =>
      window.readfinch.call("settingsOpen", { tab: "actions", actionId }),
    id,
  );
  await visibleChoice("提示词测试");
  console.log(
    "Reordering and navigating reveal the entire command without scrolling the editor.",
  );
  await checkHelperNavigation(name);
  await checkHelperCopy();
  await checkDialogFocus("添加 AI 指令", "添加指令", (d) => btn(d, "词典"));
  await checkDialogFocus("添加字段", "添加输出字段", (d) =>
    d.getByLabel("字段名", { exact: true }),
  );
  await checkDialogFocus("示例数据", "示例数据", (d) =>
    d.getByLabel("选中的文字", { exact: true }),
  );
  await main.getByRole("tab", { name: "笔记库", exact: true }).click();
  await checkDialogFocus("新建笔记库", "新建笔记库", (d) =>
    d.getByLabel("笔记库名称", { exact: true }),
  );
  await main.getByRole("tab", { name: "配置", exact: true }).click();
  console.log(
    "Keyboard-opened dialogs focus the first task and Escape restores the trigger.",
  );
  const max = await area.evaluate((el) => el.maxLength);
  const full = "x".repeat(max - 6);
  await area.fill(full);
  await area.press(mod + "+End");
  await token(area, "selection").click();
  const alert = main.locator(".action-prompt").getByRole("alert");
  assert.ok((await alert.innerText()).includes(String(max)));
  assert.equal(await area.inputValue(), full);
  await checkInsertion(area, "selection", 0, 7);
  assert.equal((await area.inputValue()).length, max);
  assert.equal(await alert.count(), 0);
  await area.fill("Explain word in my context");
  await checkInsertion(area, "selection", 8, 12);
  await area.press("End");
  await area.pressSequentially(" using ");
  const end = (await area.inputValue()).length;
  const prompt = await checkInsertion(area, "paragraphs", end, end);
  const system = await checkInsertion(
    main.getByLabel("系统提示词", { exact: true }),
    "targetLanguage",
    0,
    0,
    true,
  );
  await btn(main, "编辑字段「释义」").click();
  const editor = dialog("编辑输出字段");
  assert.deepEqual(
    await editor
      .getByLabel("字段名", { exact: true })
      .evaluate((el) => [
        document.activeElement === el,
        el.selectionStart,
        el.selectionEnd,
      ]),
    [true, 0, 2],
  );
  const description = await checkInsertion(
    main.getByLabel("描述", { exact: true }),
    "sourceLanguage",
    4,
    11,
    true,
  );
  await btn(editor, "保存").click();
  await waitForConfig(main, (c) => {
    const a = c.actions.find((a) => a.id === id);
    return (
      a?.prompt === prompt &&
      a.system === system &&
      a.outputSchema[0].description === description
    );
  });
  console.log(
    "Prompt variables replace selections and survive undo, redo and save.",
  );
  const body = btn(main, "移动字段「释义」");
  await area.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await body.dragTo(area);
  assert.equal(await area.inputValue(), prompt);
  await body.dragTo(btn(main, "移动字段「用法」"));
  await waitForConfig(main, (c) => {
    const action = c.actions.find((a) => a.id === id);
    return action?.prompt === prompt && action.outputSchema[1].id === "body";
  });
  console.log(
    "Dragging a command or field over editor text never inserts internal IDs, and dropping on a row still reorders it.",
  );
  await body.focus();
  for (const flags of [
    { isComposing: true },
    { keyCode: 229 },
    { ctrlKey: true },
  ])
    await body.dispatchEvent("keydown", { key: "ArrowDown", ...flags });
  for (const [key, steps, index] of [
    ["ArrowDown", 14, 15],
    ["ArrowUp", 15, 0],
  ]) {
    for (let i = 0; i < steps; i++) await main.keyboard.press(key);
    await waitForConfig(
      main,
      (c) =>
        c.actions.find((a) => a.id === id)?.outputSchema[index]?.id === "body",
    );
    assert.ok(
      await body.evaluate((el) => {
        const row = el.closest(".schema-row").getBoundingClientRect();
        const view = el.closest(".settings-content").getBoundingClientRect();
        return (
          document.activeElement === el &&
          row.top >= view.top &&
          row.bottom <= view.bottom
        );
      }),
    );
  }
  console.log(
    "Only unmodified arrows move fields and each moved row stays fully visible.",
  );
  const add = btn(main, "添加字段");
  const remove = dialog("删除输出字段？");
  const checkRow = async (field) => {
    const edit = btn(main, "编辑字段「" + field + "」");
    assert.ok(
      await edit.evaluate((el) => {
        const rect = el.closest(".schema-row").getBoundingClientRect();
        const header = el
          .closest(".output-fields")
          .querySelector(".section-line");
        return (
          document.activeElement === el &&
          rect.top >= header.getBoundingClientRect().bottom &&
          rect.bottom <=
            el.closest(".settings-content").getBoundingClientRect().bottom
        );
      }),
      "Reveal the row and focus its edit button: " + field,
    );
    assert.ok(
      await add.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        return el.contains(
          document.elementFromPoint(rect.left + 10, rect.top + 10),
        );
      }),
    );
  };
  await add.click();
  const extra = dialog("添加输出字段").getByLabel("字段名", { exact: true });
  await extra.fill("补充说明");
  await extra.press("Enter");
  await checkRow("补充说明");
  await add.click();
  await extra.waitFor();
  await main.keyboard.press("Escape");
  assert.ok(await add.evaluate((el) => document.activeElement === el));
  for (const [field, next] of [
    ["补充说明", "字段 15"],
    ["字段 5", "字段 6"],
  ]) {
    await btn(main, "删除字段「" + field + "」").click();
    await btn(remove, "删除").press("Enter");
    await remove.waitFor({ state: "detached" });
    await checkRow(next);
  }
  console.log(
    "New fields, adjacent edit buttons and the add control stay within reach in a long list.",
  );
  const original = "A".repeat(74) + "🐦雀名测试";
  await name.fill(original);
  const copy = btn(main.locator(".command-footer"), "复制");
  for (const expected of [
    "A".repeat(74) + " · 副本",
    "A".repeat(73) + " · 副本 2",
  ]) {
    await btn(main.locator(".command-rail"), original).click();
    await copy.click();
    assert.equal(await name.inputValue(), expected);
    await waitForConfig(main, (c) =>
      c.actions.some((a) => a.name === expected && a.prompt === prompt),
    );
    await visibleChoice(expected);
    await main.waitForFunction(
      (name) =>
        document.querySelector(
          '.command-choice[data-selected="true"] .rail-label',
        )?.dataset.tail === name,
      expected,
    );
    assert.equal(
      await btn(main.locator(".command-rail"), expected).getAttribute("title"),
      expected,
    );
    assert.ok(await name.evaluate((el) => el === document.activeElement));
    await main
      .locator(".settings-content")
      .evaluate((page) => page.scrollTo({ top: 0 }));
    await visibleChoice(expected);
  }
  console.log(
    "Numbered copies of a full-length command retain their suffix and save.",
  );
  await btn(main.locator(".command-rail"), "写作改进").click();
  await copy.click();
  const writingName = await name.inputValue();
  const instructions = main.getByLabel("系统提示词", { exact: true });
  const rename = async (from, to) => {
    await btn(main, "编辑字段「" + from + "」").click();
    await editor.getByLabel("字段名", { exact: true }).fill(to);
    await btn(editor, "保存").click();
    await editor.waitFor({ state: "detached" });
    const visible = await instructions.inputValue();
    await waitForConfig(main, (config) =>
      config.actions.some(
        (action) =>
          action.name === writingName &&
          action.system === visible &&
          action.outputSchema.some((field) => field.name === to),
      ),
    );
    return visible;
  };
  const named = await rename("改后", "修订正文");
  assert.match(named, /In "修订正文",/);
  assert.doesNotMatch(named, /In "改后",/);
  const quoted = '总评 "一句话"';
  const twice = await rename("总评", quoted);
  assert.ok(twice.includes("In " + JSON.stringify(quoted) + ","));
  assert.match(twice, /In "修订正文",/);
  const manual = twice + "\nKeep my custom examples.";
  await instructions.fill(manual);
  assert.equal(await rename("标注", "编辑意见"), manual);
  console.log(
    "A copied writing prompt follows field renames until the user edits its instructions.",
  );
  assert.deepEqual(errors, []);
} catch (error) {
  await main
    .screenshot({ path: path.join(dir, "failure.png") })
    .catch(() => {});
  throw error;
} finally {
  await app.close();
}
