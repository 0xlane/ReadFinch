// Run with node --import tsx scripts/editor-smoke.mjs after npm run build.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { _electron as electron } from "playwright";
import { capturePanel } from "./capture-panel.mjs";
import { defaultConfig } from "../src/shared/config.ts";
import { waitForConfig } from "./wait-for-config.mjs";

const dir = path.resolve(".local/editor-" + Date.now());
await mkdir(dir, { recursive: true });
console.log(dir);
const requests = [],
  models = [],
  errors = [];
let holdNext = false;
let aborted = 0;
const server = createServer(async (req, res) => {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  const { messages, model } = JSON.parse(raw);
  if (messages[0].content.startsWith("Suggest vocabulary notes")) {
    const content = JSON.stringify({
      notes: [{ term: "flower", summary: "花", result: "花朵" }],
    });
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(
      `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\ndata: [DONE]\n\n`,
    );
    return;
  }
  requests.push(messages);
  models.push(model);
  const content = "Reply " + requests.length;
  res.writeHead(200, { "content-type": "text/event-stream" });
  if (holdNext) {
    holdNext = false;
    res.on("close", () => {
      if (!res.writableEnded) aborted++;
    });
    res.write(
      `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`,
    );
    return;
  }
  res.end(
    `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\ndata: [DONE]\n\n`,
  );
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const config = defaultConfig();
config.appearance.language = "zh-CN";
config.selection.automatic = false;
config.defaults.sourceLanguage = "English";
config.defaults.targetLanguage = "简体中文";
if ("secondaryLanguage" in config.defaults)
  config.defaults.secondaryLanguage = "English";
config.cache.enabled = false;
config.noteSuggestion.enabled = false;
for (const key in config.shortcuts) config.shortcuts[key] = "";
for (const action of config.actions) {
  action.shortcut = "";
  action.pinned = false;
}
config.actions.push({
  ...config.actions.find((a) => a.id === "translate"),
  id: "revise",
  name: "修改措辞",
  system: "Revise the wording.",
  prompt: "{{text}}\n{{context}}",
  pinned: true,
});
Object.assign(config.providers[0], {
  model: "editor",
  endpoint: "http://127.0.0.1:" + server.address().port + "/v1",
  requiresKey: false,
});
config.providers.push({
  ...config.providers[0],
  id: "second-editor",
  name: "Second",
  model: "second",
});
await writeFile(path.join(dir, "config.json"), JSON.stringify(config));
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
let app, panel;
try {
  app = await electron.launch({
    args: [".", "--data-dir=" + dir, "--settings"],
    env,
  });
  app.on("window", (page) =>
    page.on("pageerror", (e) => errors.push(e.message)),
  );
  const main = await app.firstWindow();
  await main.locator(".settings-content").waitFor();
  const open = (source, actionId) =>
    main.evaluate((arg) => window.readfinch.call("panelOpen", arg), {
      source,
      actionId,
    });
  await open("empty", "translate");
  panel =
    app.windows().find((w) => w.url().includes("mode=panel")) ??
    (await app.waitForEvent("window", (w) => w.url().includes("mode=panel")));
  panel.setDefaultTimeout(7000);
  const button = (name) => panel.getByRole("button", { name, exact: true });
  const source = panel.getByLabel("原文", { exact: true });
  const context = panel.locator(".source-supplement textarea");
  const reply = async (n, action = "revise") => {
    await panel.getByText("Reply " + n, { exact: true }).waitFor();
    await button("重新生成").waitFor();
    assert.equal(
      await panel.locator(".rf-result .thinking-card").count(),
      1,
      "Only the current run may display thinking",
    );
    assert.equal(requests.length, n);
    assert.equal(
      requests.at(-1)[0].content.includes("Revise the wording."),
      action === "revise",
      "Active command",
    );
  };
  const modifier =
    process.platform === "darwin" ? "Meta+Enter" : "Control+Enter";
  await panel.waitForFunction(() =>
    document.activeElement?.classList.contains("source-editor"),
  );
  async function checkInputLimit(field) {
    const notice = panel.getByText(/部分内容未插入/);
    await field.fill("abcd");
    await field.evaluate((el) => el.setSelectionRange(1, 3));
    await panel.keyboard.insertText("A".repeat(99997) + "🐦 end");
    await notice.waitFor();
    const value = await field.inputValue();
    assert.equal(value.length, 99999);
    assert.ok(value.endsWith("Ad"));
    assert.equal(
      await field.getAttribute("aria-describedby"),
      await notice.getAttribute("id"),
    );
    await field.press("ControlOrMeta+z");
    await notice.waitFor({ state: "hidden" });
    assert.equal(await field.inputValue(), "abcd");
    // Exact fit, accounting for the two characters being replaced.
    await field.evaluate((el) => el.setSelectionRange(1, 3));
    await panel.keyboard.insertText("B".repeat(99996) + "🐦");
    assert.equal((await field.inputValue()).length, 100000);
    assert.equal(await notice.count(), 0);
    await panel.keyboard.insertText("x");
    await notice.waitFor();
    await field.fill("");
    await notice.waitFor({ state: "hidden" });
  }
  await checkInputLimit(source);
  assert.equal(requests.length, 0);
  assert.match(await source.getAttribute("placeholder"), /Enter 翻译/);
  assert.equal(
    await source.getAttribute("aria-keyshortcuts"),
    "Enter " + modifier,
  );
  const originalDraft = Array.from(
    { length: 120 },
    (_, i) => "Original line " + i,
  ).join("\n");
  await source.fill(originalDraft);
  await button("修改措辞").click();
  await reply(1);
  const preview = panel.locator(".rf-source-text");
  await button("展开原文").click();
  const lastLine = await preview.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    return el.scrollTop;
  });
  assert.ok(lastLine > 1000);
  await button("收起原文").click();
  assert.equal(await preview.evaluate((el) => el.scrollTop), 0);
  await button("展开原文").click();
  assert.ok(
    Math.abs((await preview.evaluate((el) => el.scrollTop)) - lastLine) < 1,
  );
  console.log(
    "Collapsed source shows the beginning and expanding resumes reading",
  );
  await button("编辑原文").click();
  await source.fill("");
  assert.match(
    await source.getAttribute("placeholder"),
    /Enter 执行「修改措辞」/,
  );
  assert.match(await source.getAttribute("title"), /修改措辞 · Enter/);
  assert.equal(await context.getAttribute("aria-keyshortcuts"), modifier);
  await source.dispatchEvent("keydown", { key: "Escape", isComposing: true });
  await source.dispatchEvent("keydown", { key: "Escape", keyCode: 229 });
  assert.equal(await source.inputValue(), "");
  await source.press(process.platform === "darwin" ? "Meta+f" : "Control+f");
  await panel.getByLabel("在结果中查找").press("Escape");
  assert.ok(await source.evaluate((el) => el === document.activeElement));
  assert.equal(await source.inputValue(), "");
  await capturePanel(app, panel, path.join(dir, "empty-draft.png"));
  await source.press("Escape");
  await button("编辑原文").waitFor({ timeout: 2000 });
  assert.ok(
    await button("编辑原文").evaluate((el) => el === document.activeElement),
  );
  assert.equal(await preview.textContent(), originalDraft);
  await button("保存到本地笔记库").waitFor();
  await button("编辑原文").dispatchEvent("keydown", {
    key: "Escape",
    repeat: true,
  });
  assert.ok(
    await (await app.browserWindow(panel)).evaluate((win) => win.isVisible()),
  );
  await button("编辑原文").click();
  await source.fill(" ");
  assert.ok(await button("更新结果").isDisabled());
  assert.ok(await button("完成编辑").isDisabled());
  assert.equal(await button("保存到本地笔记库").count(), 0);
  await source.fill("Revised draft");
  await app.evaluate(({ clipboard }) => {
    globalThis.writes = [];
    const write = async (text) => {
      globalThis.writes.push(text);
    };
    clipboard.writeText = write;
    if (clipboard.writeText !== write) throw Error("Cannot isolate clipboard");
  });
  await button("复制原文").click();
  await panel.locator('.rf-source [title="已复制"]').waitFor();
  assert.deepEqual(await app.evaluate(() => globalThis.writes), [
    "Revised draft",
  ]);
  assert.equal(await source.inputValue(), "Revised draft");
  await button("完成编辑").click();
  await panel.getByText("Revised draft", { exact: true }).waitFor();
  await button("编辑原文").click();
  assert.equal(await source.inputValue(), "Revised draft");
  await source.fill("Discard this change");
  await button("取消编辑").click();
  await panel.getByText("Revised draft", { exact: true }).waitFor();
  await button("更新结果").waitFor();
  await button("编辑原文").click();
  assert.equal(await source.inputValue(), "Revised draft");
  assert.equal(requests.length, 1);
  console.log(
    "Escape restores an erased source and Cancel keeps the previous unsubmitted draft",
  );
  console.log(
    "Copy while editing succeeds on the first click and keeps the draft editable",
  );
  await source.press("Enter");
  await reply(2);
  assert.match(requests.at(-1)[1].content, /Revised draft/);
  console.log("Enter after editing repeats the active command");

  await checkInputLimit(context);
  assert.equal(requests.length, 2);
  console.log(
    "Source and context report truncated text without breaking selection replacement or native undo.",
  );
  await context.fill("More formal");
  await context.press("Enter");
  assert.equal(await context.inputValue(), "More formal\n");
  for (const event of [
    { isComposing: true },
    { keyCode: 229 },
    { repeat: true },
  ])
    await context.dispatchEvent("keydown", {
      key: "Enter",
      ctrlKey: true,
      ...event,
    });
  await context.press("Control+Enter");
  await reply(3);
  assert.match(requests.at(-1)[1].content, /More formal/);
  console.log("Context keeps newlines and Ctrl+Enter submits once outside IME");

  await button("保存到本地笔记库").waitFor();
  await context.fill("More casual");
  assert.equal(await button("保存到本地笔记库").count(), 0);
  await button("更新结果").waitFor();
  await capturePanel(app, panel, path.join(dir, "edited-context.png"));
  await context.fill("More formal\n");
  await button("保存到本地笔记库").waitFor();
  assert.equal(await button("更新结果").count(), 0);
  assert.equal(requests.length, 3);
  await context.fill("More casual");
  await button("更新结果").click();
  await reply(4);
  assert.match(requests.at(-1)[1].content, /More casual/);
  await button("保存到本地笔记库").waitFor();
  console.log(
    "Result actions only apply to the source and context used for generation",
  );

  await open("action-test", "revise");
  await panel.waitForFunction(() =>
    document.activeElement?.classList.contains("source-editor"),
  );
  assert.equal(await source.getAttribute("aria-keyshortcuts"), modifier);
  assert.match(
    await source.getAttribute("placeholder"),
    /(?:Ctrl\+Enter|⌘ Enter) 测试「修改措辞」/,
  );
  await source.fill("Test draft");
  await source.press("Enter");
  assert.equal(await source.inputValue(), "Test draft\n");
  await source.press("Meta+Enter");
  await reply(5);
  await open("empty", "translate");
  await source.fill("Translate this");
  await source.press("Control+Enter");
  await reply(6, "translate");
  console.log(
    "Command test focuses the editor and modified Enter targets the intended action",
  );
  await button("展开原文").click();
  const from = panel.getByLabel("源语言", { exact: true });
  const to = panel.getByLabel("目标语言", { exact: true });
  const provider = panel.getByLabel("文字提供商", { exact: true });
  const highlighted = () =>
    panel.evaluate(
      () => document.querySelector("select:open option:focus")?.value,
    );
  await to.press("ArrowDown");
  await panel.keyboard.press("ArrowDown");
  assert.equal(await highlighted(), "English");
  await panel.keyboard.press("Escape");
  assert.equal(await to.inputValue(), "简体中文");
  await to.press("End");
  assert.equal(await highlighted(), "Español");
  await context.focus();
  assert.equal(await panel.locator("select:open").count(), 0);
  assert.ok(await context.evaluate((e) => e === document.activeElement));
  assert.equal(await to.inputValue(), "简体中文");
  await provider.click();
  await panel.keyboard.press("ArrowDown");
  assert.equal(await highlighted(), "second-editor");
  await panel.keyboard.press("Escape");
  assert.equal(await provider.inputValue(), config.providers[0].id);
  await provider.press("s");
  assert.equal(await highlighted(), "second-editor");
  await panel.keyboard.press("Tab");
  assert.equal(await provider.inputValue(), config.providers[0].id);
  await reply(6, "translate");
  await from.press("d");
  assert.equal(await highlighted(), "Deutsch");
  assert.equal(await from.inputValue(), "English");
  await panel.keyboard.press("Enter");
  await reply(7, "translate");
  assert.match(requests.at(-1)[1].content, /Deutsch/);
  assert.equal(models.at(-1), "editor");
  console.log(
    "Browsing languages or providers never sends text until confirmation",
  );
  await context.fill("Unsubmitted instructions");
  await from.selectOption("English");
  await to.selectOption("日本語");
  await provider.press("End");
  await panel.keyboard.press("Enter");
  await waitForConfig(panel, (config) => {
    return (
      config.defaults.sourceLanguage === "English" &&
      config.defaults.targetLanguage === "日本語" &&
      config.actions.find((a) => a.id === "translate").providerId ===
        "second-editor"
    );
  });
  await button("更新结果").waitFor();
  assert.equal(requests.length, 7);
  await button("更新结果").click();
  await reply(8, "translate");
  assert.match(requests.at(-1)[1].content, /Unsubmitted instructions/);
  assert.match(requests.at(-1)[1].content, /English/);
  assert.match(requests.at(-1)[1].content, /日本語/);
  assert.equal(models.at(-1), "second");
  console.log(
    "Clean source-language changes retranslate, but preference changes never submit a draft",
  );
  await main.evaluate(async () => {
    const { config, revision } = await window.readfinch.call("snapshot");
    config.noteSuggestion.enabled = true;
    config.noteSuggestion.actionId = "revise";
    await window.readfinch.call("saveConfig", { config, revision });
  });
  await open("empty", "translate");
  await source.fill("A flower opens.");
  await source.press("Enter");
  await reply(9, "translate");
  const suggestions = panel.getByRole("region", { name: "猜你想存" });
  await suggestions.getByRole("checkbox", { name: "flower" }).waitFor();
  await button("展开原文").click();
  await button("重新生成").click();
  await reply(10, "translate");
  await suggestions.getByRole("checkbox", { name: "flower" }).waitFor();
  assert.equal(await panel.locator(".rf-result").count(), 1);
  assert.equal(await panel.getByText("Reply 9", { exact: true }).count(), 0);
  console.log(
    "A note suggestion cannot leave an old translation or duplicate its controls",
  );
  for (const [index, command] of ["keyboard", "button"].entries()) {
    const previous = requests.length;
    holdNext = true;
    await button("重新生成").click();
    await button("停止").waitFor();
    await panel
      .locator(".rf-translation")
      .filter({ hasText: "Reply " + (previous + 1) })
      .waitFor();
    await context.press("Control+Enter");
    const instruction = "Revised while streaming " + command;
    await context.fill(instruction);
    await context.dispatchEvent("keydown", {
      key: "Enter",
      ctrlKey: true,
      isComposing: true,
    });
    await button("更新结果").waitFor();
    await panel.getByText("更新时会停止当前请求。", { exact: true }).waitFor();
    assert.equal(
      requests.length,
      previous + 1,
      "Do not resubmit unchanged input or an IME composition",
    );
    assert.ok(
      await button("更新结果").isEnabled(),
      "The edited request can replace the active one",
    );
    if (command === "keyboard") await context.press("Control+Enter");
    else await button("更新结果").click();
    await reply(previous + 2, "translate");
    assert.ok(requests.at(-1)[1].content.includes(instruction));
    for (let attempt = 0; attempt < 50 && aborted <= index; attempt++)
      await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(aborted, index + 1);
    assert.equal(await button("更新结果").count(), 0);
  }
  console.log(
    "Explicit context updates replace the active stream once and close its connection",
  );
  const previous = requests.length;
  holdNext = true;
  await button("重新生成").click();
  await panel
    .locator(".rf-translation")
    .filter({ hasText: "Reply " + (previous + 1) })
    .waitFor();
  await button("编辑原文").click();
  const original = await source.inputValue();
  await source.fill("");
  assert.ok(await button("更新结果").isDisabled());
  assert.ok(
    await button("停止").isVisible(),
    "Clearing the draft stopped generation",
  );
  await source.fill(original);
  assert.equal(await button("更新结果").count(), 0);
  await source.press("Control+Enter");
  assert.ok(await button("停止").isVisible());
  assert.equal(aborted, 2);
  await source.fill("A flower blooms.");
  await source.press("Control+Enter");
  await reply(previous + 2, "translate");
  assert.match(requests.at(-1)[1].content, /A flower blooms/);
  for (let attempt = 0; attempt < 50 && aborted < 3; attempt++)
    await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(aborted, 3);
  const flower = suggestions.getByRole("checkbox", { name: "flower" });
  await flower.uncheck();
  await button("编辑原文").click();
  await source.fill("A rose blooms.");
  assert.equal(await flower.count(), 0);
  await source.fill("A flower blooms.");
  await flower.waitFor();
  assert.equal(await flower.isChecked(), false, "Keep the previous choice");
  assert.equal(requests.length, previous + 2);
  console.log(
    "Source edits keep generation and notes available until the revised text is submitted",
  );
  const change = button("切换指令");
  const menu = panel.getByRole("dialog", { name: "切换指令" });
  const title = await panel.locator(".rf-title h2").boundingBox();
  await panel.mouse.click(title.x + 3, title.y + title.height / 2);
  await menu.waitFor();
  const revise = menu.getByRole("button", { name: "修改措辞" });
  assert.ok(await revise.evaluate((el) => el === document.activeElement));
  assert.match(await revise.innerText(), /OpenAI · editor/);
  const columns = await menu
    .locator("strong")
    .evaluateAll((nodes) =>
      nodes.map((node) => node.getBoundingClientRect().left),
    );
  assert.equal(new Set(columns).size, 1, "All command labels should align");
  assert.equal(await menu.getByRole("button", { name: "翻译" }).count(), 0);
  await panel.keyboard.press("End");
  await panel.keyboard.press("ArrowDown");
  assert.ok(await revise.evaluate((el) => el === document.activeElement));
  await capturePanel(app, panel, path.join(dir, "switch-command.png"));
  await change.evaluate(async (trigger) => {
    const dialog = document.querySelector("dialog.command-options");
    dialog.close();
    trigger.click();
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    );
  });
  assert.ok(
    await menu.isVisible(),
    "A delayed close cannot dismiss the reopened menu",
  );
  assert.ok(await revise.evaluate((el) => el === document.activeElement));
  await panel.keyboard.press("Escape");
  await menu.waitFor({ state: "detached" });
  assert.ok(await change.evaluate((el) => el === document.activeElement));
  assert.equal(await flower.isChecked(), false);
  assert.equal(requests.length, previous + 2);
  await panel.keyboard.down("Enter");
  await menu.waitFor();
  await panel.keyboard.down("Enter");
  await panel.keyboard.up("Enter");
  assert.ok(await menu.isVisible(), "A held Enter must not run a new command");
  await panel.keyboard.press("Escape");
  await menu.waitFor({ state: "detached" });
  assert.equal(requests.length, previous + 2);
  await source.fill("  ");
  assert.ok(await change.isDisabled());
  await source.fill("Try another command");
  await context.fill("Keep this context");
  await change.click();
  await revise.press("Enter");
  await reply(previous + 3);
  assert.match(requests.at(-1)[1].content, /Try another command/);
  assert.match(requests.at(-1)[1].content, /Keep this context/);
  assert.equal(models.at(-1), "editor");
  await change.click();
  const translate = menu.getByRole("button", { name: "翻译" });
  assert.match(await translate.innerText(), /Second · second/);
  await translate.click();
  await reply(previous + 4, "translate");
  assert.equal(models.at(-1), "second");
  assert.match(requests.at(-1)[1].content, /Try another command/);
  assert.match(requests.at(-1)[1].content, /Keep this context/);
  console.log(
    "Switching commands uses the current draft and the chosen command's provider. Cancelling keeps the result.",
  );
  holdNext = true;
  await button("重新生成").click();
  await panel
    .locator(".rf-translation")
    .filter({ hasText: "Reply " + (previous + 5) })
    .waitFor();
  await change.click();
  await menu.getByText(/选择后会停止当前请求/).waitFor();
  await panel.mouse.click(8, 8);
  await menu.waitFor({ state: "detached" });
  assert.ok(await button("停止").isVisible());
  const win = await app.browserWindow(panel);
  await win.evaluate((w) => w.setContentSize(320, 238));
  await panel.waitForFunction(() => innerWidth < 325 && innerHeight < 245);
  await change.click();
  await revise.dispatchEvent("keydown", { key: "Escape", isComposing: true });
  await panel.keyboard.press("End");
  const fits = await menu.evaluate((el) => {
    const last = document.activeElement.getBoundingClientRect();
    return (
      el.scrollWidth <= el.clientWidth &&
      el.getBoundingClientRect().bottom <= innerHeight &&
      last.top >= el.getBoundingClientRect().top &&
      last.bottom <= innerHeight
    );
  });
  assert.ok(
    fits,
    "Keyboard navigation scrolls the last command into the short panel",
  );
  await capturePanel(app, panel, path.join(dir, "switch-small.png"));
  assert.equal(aborted, 3);
  assert.equal(requests.length, previous + 5);
  await panel.keyboard.press("Home");
  await panel.keyboard.press("Enter");
  await reply(previous + 6);
  for (let attempt = 0; attempt < 50 && aborted < 4; attempt++)
    await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(aborted, 4);
  console.log(
    "Only choosing a command interrupts the stream, including in a narrow panel",
  );
  await button("保持浮窗").click();
  const setCommand = (state) =>
    main.evaluate(async (state) => {
      const { config, revision } = await window.readfinch.call("snapshot");
      config.noteSuggestion.enabled = false;
      config.noteSuggestion.actionId = "dictionary";
      if (state === "deleted")
        config.actions = config.actions.filter((a) => a.id !== "revise");
      else
        config.actions.find((a) => a.id === "revise").enabled =
          state === "enabled";
      await window.readfinch.call("saveConfig", { config, revision });
    }, state);
  const service = panel.getByLabel("文字提供商", { exact: true });
  const finalReply = panel.getByText("Reply " + (previous + 6), {
    exact: true,
  });
  await setCommand("disabled");
  const inactive = panel.getByText(/此指令已停用或删除/);
  await inactive.waitFor();
  assert.ok(await service.isDisabled());
  assert.ok(await button("重新生成").isDisabled());
  await finalReply.waitFor();
  await button("复制结果").click();
  assert.equal(
    await app.evaluate(() => globalThis.writes.at(-1)),
    "Reply " + (previous + 6),
  );
  await button("编辑原文").click();
  await source.fill("Keep this input");
  await source.press("Control+Enter");
  assert.ok(await button("更新结果").isDisabled());
  await setCommand("enabled");
  await inactive.waitFor({ state: "detached" });
  assert.ok(await button("更新结果").isEnabled());
  await source.press("Escape");
  await setCommand("deleted");
  await inactive.waitFor();
  assert.equal(await button("保存到本地笔记库").count(), 0);
  await finalReply.waitFor();
  assert.equal(requests.length, previous + 6);
  await change.click();
  await translate.click();
  await reply(previous + 7, "translate");
  assert.ok(await service.isEnabled());
  assert.equal(await inactive.count(), 0);
  console.log(
    "Disabled or deleted commands leave pinned results readable and allow switching to a working command",
  );
  await win.evaluate((w) => {
    w.emit("will-resize", {}, w.getBounds());
    w.setContentSize(320, 480);
  });
  if (await button("展开原文").isVisible()) await button("展开原文").click();
  await button("编辑原文").click();
  await source.fill("안녕하세요");
  await from.selectOption("auto");
  const caption = from.locator("button");
  assert.equal(await caption.textContent(), "自动检测");
  await source.press("Enter");
  await reply(previous + 8, "translate");
  assert.equal(await from.inputValue(), "auto");
  const automatic = await caption.textContent();
  assert.match(automatic, /自动检测.*韩语/);
  assert.equal(await from.locator("option:checked").textContent(), automatic);
  await button("编辑原文").click();
  await source.fill("こんにちは");
  assert.equal(await caption.textContent(), "自动检测");
  await source.press("Escape");
  assert.equal(await caption.textContent(), automatic);
  await from.press("d");
  assert.equal(await highlighted(), "Deutsch");
  await panel.keyboard.press("Escape");
  await waitForConfig(
    panel,
    (config) => config.defaults.sourceLanguage === "auto",
  );
  assert.equal(await caption.textContent(), automatic);
  assert.equal(requests.length, previous + 8);
  await from.selectOption("日本語");
  await reply(previous + 9, "translate");
  assert.equal(await caption.textContent(), "日语");
  assert.equal(
    await from.locator('option[value="auto"]').textContent(),
    "自动检测",
  );
  console.log(
    "The auto language label follows only the submitted source and keeps the saved mode.",
  );
  assert.deepEqual(errors, []);
} catch (error) {
  if (panel && !panel.isClosed()) {
    console.error({
      errors,
      requests: requests.length,
      text: await panel.locator("body").innerText(),
    });
    await panel
      .screenshot({ path: path.join(dir, "failure.png"), timeout: 2000 })
      .catch(() => {});
  }
  throw error;
} finally {
  await app?.close();
  server.closeAllConnections();
  server.close();
}
