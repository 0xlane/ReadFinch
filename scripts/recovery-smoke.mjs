// Run with node --import tsx scripts/recovery-smoke.mjs after npm run build.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { _electron as electron } from "playwright";
import { capturePanel } from "./capture-panel.mjs";
import { defaultConfig } from "../src/shared/config.ts";

const dir = path.resolve(".local/recovery-" + Date.now());
await mkdir(dir, { recursive: true });
console.log(dir);
const longAnswer = "一行未完成的长译文。\n".repeat(140);
const requests = [],
  errors = [];
let next = "interrupt";
let legacyReply;
let append;
let hints = 0;
const server = createServer(async (req, res) => {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  const body = JSON.parse(raw);
  res.writeHead(200, { "content-type": "text/event-stream" });
  if (body.messages[0].content.startsWith("Suggest vocabulary notes")) {
    const content = JSON.stringify({
      notes: [{ term: "flower", summary: "花", result: "Meaning " + ++hints }],
    });
    res.end(
      `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\ndata: [DONE]\n\n`,
    );
    return;
  }
  requests.push(body);
  const content =
    legacyReply ??
    (next === "success" ? "Complete " + requests.length : longAnswer);
  append = (part) =>
    res.write(
      `data: ${JSON.stringify({ choices: [{ delta: { content: part } }] })}\n\n`,
    );
  append(content);
  if (next !== "hold") res.end(next === "interrupt" ? "" : "data: [DONE]\n\n");
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const config = defaultConfig();
config.appearance.language = "zh-CN";
config.selection.automatic = false;
config.defaults.sourceLanguage = "English";
config.defaults.targetLanguage = "简体中文";
if ("secondaryLanguage" in config.defaults)
  config.defaults.secondaryLanguage = "English";
config.cache.enabled = true;
config.noteSuggestion.enabled = false;
for (const key in config.shortcuts) config.shortcuts[key] = "";
for (const action of config.actions) {
  action.shortcut = "";
  action.pinned = false;
}
Object.assign(config.providers[0], {
  model: "recovery",
  endpoint: "http://127.0.0.1:" + server.address().port + "/v1",
  requiresKey: false,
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
  await app.evaluate(({ clipboard }) => {
    globalThis.copies = [];
    const write = async (value) => {
      globalThis.copies.push(value);
    };
    clipboard.writeText = write;
    if (clipboard.writeText !== write) throw Error("Cannot isolate clipboard");
  });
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
  const result = panel.locator(".rf-translation");
  const mac = process.platform === "darwin";
  // Synthetic key events verify native copying is left alone without touching
  // the system clipboard when a text selection or editor owns the shortcut.
  const nativeCopy = (options = {}) =>
    panel.evaluate(
      ({ mac, options }) =>
        document.activeElement.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "c",
            ctrlKey: !mac,
            metaKey: mac,
            cancelable: true,
            bubbles: true,
            ...options,
          }),
        ),
      { mac, options },
    );
  const assertInView = async (locator) => {
    await locator.waitFor();
    await panel.waitForFunction(() => innerHeight > 360);
    const bounds = await locator.evaluate((el) => {
      const { top, bottom } = el.getBoundingClientRect();
      return {
        top,
        bottom,
        footer: document.querySelector(".rf-footer").getBoundingClientRect()
          .top,
      };
    });
    // Adjacent edges can differ by a fraction of a pixel at 125% display scale.
    assert.ok(
      bounds.top >= 0 && bounds.bottom <= bounds.footer + 0.01,
      JSON.stringify(bounds),
    );
  };
  await source.fill("Long article");
  await source.press("Enter");
  const failure = panel.locator(".panel-error");
  const restore = button("恢复上次结果");
  await failure.filter({ hasText: "连接中断" }).waitFor();
  assert.ok(await nativeCopy());
  assert.equal(await restore.count(), 0);
  assert.equal((await result.textContent()).trim(), longAnswer.trim());
  assert.equal(await button("保存到本地笔记库").count(), 0);
  await assertInView(failure);
  await assertInView(button("重试"));
  assert.equal(
    await panel.locator(".panel-scroll").evaluate((el) => el.scrollTop),
    0,
  );
  await capturePanel(app, panel, path.join(dir, "interrupted.png"));
  await button("展开原文").click();
  await context.fill("Draft");
  await button("更新结果").waitFor();
  assert.equal(await button("重试").count(), 0);
  await context.fill("");
  next = "hold";
  await button("重试").click();
  await result.filter({ hasText: "一行未完成" }).waitFor();
  assert.ok(await nativeCopy());
  await button("停止").click();
  const stopped = panel.locator(".panel-note").filter({ hasText: "已停止" });
  await assertInView(stopped);
  assert.ok(await nativeCopy());
  assert.equal(await button("保存到本地笔记库").count(), 0);
  await context.fill("Edit after stopping");
  await button("更新结果").waitFor();
  assert.equal(await panel.getByText(/已生成的内容仍可复制/).count(), 0);
  await context.fill("");
  await stopped.waitFor();
  next = "success";
  await button("重新生成").click();
  await panel.getByText("Complete 3", { exact: true }).waitFor();
  assert.equal(await stopped.count(), 0);
  assert.equal(await failure.count(), 0);
  assert.equal(requests.length, 3);
  console.log(
    "Interrupted or stopped output stays visibly marked and only unchanged input offers a retry",
  );
  next = "interrupt";
  await button("重新生成").click();
  await failure.waitFor();
  next = "success";
  await button("重试").click();
  await failure.waitFor({ state: "hidden" });
  await button("重新生成").waitFor();
  assert.equal(
    requests.length,
    5,
    "Retry must reach the service even with a cached answer",
  );
  assert.equal(await result.textContent(), "Complete 5");
  await open("empty", "translate");
  await source.fill("Long article");
  await source.press("Enter");
  await panel.getByText("Complete 5", { exact: true }).waitFor();
  assert.equal(requests.length, 5, "New lookups may reuse the latest success");
  console.log(
    "Retrying a failed regeneration bypasses the last cached translation",
  );
  await main.evaluate(async () => {
    const { config, revision } = await window.readfinch.call("snapshot");
    config.cache.enabled = false;
    await window.readfinch.call("saveConfig", { config, revision });
  });
  next = "interrupt";
  await button("重新生成").click();
  await failure.waitFor();
  await assertInView(restore);
  await button("重试").click();
  await failure.waitFor();
  await restore.click();
  await panel.getByText("Complete 5", { exact: true }).waitFor();
  assert.equal(
    requests.length,
    7,
    "Restoring the result must not contact the provider",
  );
  assert.equal(await failure.count(), 0);
  await button("保存到本地笔记库").waitFor();
  next = "hold";
  await button("重新生成").click();
  await result.filter({ hasText: "一行未完成" }).waitFor();
  await button("停止").click();
  await assertInView(restore);
  await capturePanel(app, panel, path.join(dir, "restore.png"));
  await button("展开原文").click();
  await context.fill("Different instructions");
  await button("更新结果").waitFor();
  assert.equal(await restore.count(), 0);
  await context.fill("");
  await restore.click();
  await panel.getByText("Complete 5", { exact: true }).waitFor();
  assert.equal(requests.length, 8);
  next = "success";
  await button("重新生成").click();
  await panel.getByText("Complete 9", { exact: true }).waitFor();
  next = "interrupt";
  await button("重新生成").click();
  await failure.waitFor();
  await restore.click();
  await panel.getByText("Complete 9", { exact: true }).waitFor();
  assert.equal(requests.length, 10);
  await button("保存到本地笔记库").click();
  await button("创建并保存").click();
  await button("在笔记库中查看").waitFor();
  const saved = await main.evaluate(async () => {
    const list = await window.readfinch.call("notesList", {
      search: "",
      notebook: "",
      offset: 0,
    });
    return window.readfinch.call("noteGet", { id: list.notes[0].id });
  });
  assert.equal(saved.source, "Long article");
  assert.equal(saved.result, "Complete 9");
  assert.equal(saved.model, "recovery");
  assert.equal(saved.targetLanguage, "简体中文");
  await context.fill("New request");
  await button("更新结果").click();
  await failure.waitFor();
  assert.equal(await restore.count(), 0);
  await open("empty", "translate");
  await source.fill("Long article");
  await source.press("Enter");
  await failure.waitFor();
  assert.equal(await restore.count(), 0);
  console.log(
    "A failed or stopped refresh can restore the latest complete result only for the same request and panel",
  );
  next = "long";
  await button("重试").click();
  await button("保存到本地笔记库").waitFor();
  assert.equal(
    await button("复制结果").getAttribute("aria-keyshortcuts"),
    mac ? "Meta+C" : "Control+C",
  );
  await panel.keyboard.press(mac ? "Meta+c" : "Control+c");
  const copied = panel
    .locator(".rf-header")
    .getByText("已复制", { exact: true });
  await assertInView(copied);
  assert.deepEqual(await app.evaluate(() => globalThis.copies), [longAnswer]);
  assert.equal(
    await panel.locator(".panel-scroll").evaluate((el) => el.scrollTop),
    0,
  );
  await capturePanel(app, panel, path.join(dir, "copied.png"));
  for (const option of [
    { isComposing: true },
    { shiftKey: true },
    { altKey: true },
    { repeat: true },
  ])
    assert.ok(await nativeCopy(option));
  for (const options of [
    { isComposing: true },
    { shiftKey: true },
    { altKey: true },
  ])
    assert.ok(await nativeCopy({ key: "a", ...options }));
  await panel.keyboard.press(mac ? "Meta+a" : "Control+a");
  // Selection.toString() drops a terminal newline in a rendered paragraph.
  // Inspect the selected DOM range to include that last character.
  assert.equal(
    await panel.evaluate(() => getSelection().getRangeAt(0).toString()),
    longAnswer,
  );
  assert.ok(await nativeCopy());
  await panel.evaluate(() => getSelection().removeAllRanges());
  await button("展开原文").click();
  await context.focus();
  assert.ok(await nativeCopy());
  await context.fill("Change before copying");
  await context.blur();
  assert.ok(await nativeCopy());
  await copied.waitFor({ state: "hidden", timeout: 3000 });
  assert.equal(await app.evaluate(() => globalThis.copies.length), 1);
  console.log(
    "Keyboard copy works from the top of a long result and respects selections, drafts, partial answers and IME",
  );
  await main.evaluate(async () => {
    const { config, revision } = await window.readfinch.call("snapshot");
    config.actions.push({
      ...config.actions.find((a) => a.id === "translate"),
      id: "word",
      name: "单词记录",
      noteConnection: undefined,
      shortcut: "",
    });
    config.noteSuggestion.enabled = true;
    config.noteSuggestion.actionId = "word";
    await window.readfinch.call("saveConfig", { config, revision });
  });
  next = "success";
  await open("empty", "translate");
  await source.fill("This flower is red.");
  await source.press("Enter");
  const card = panel.getByRole("region", { name: "猜你想存" });
  const flower = card.getByRole("checkbox", { name: "flower" });
  await flower.waitFor();
  assert.equal(hints, 1);
  next = "interrupt";
  await button("重新生成").click();
  await failure.waitFor();
  const count = requests.length;
  const hintCount = hints;
  await restore.click();
  await flower.waitFor();
  await card.getByRole("button", { name: "保存", exact: true }).click();
  await button("创建并保存").click();
  const success = card.getByRole("button", { name: "已保存", exact: true });
  await success.or(panel.getByRole("alert")).first().waitFor();
  assert.ok(
    await success.isVisible(),
    "The restored suggestion must still save",
  );
  const restoredNote = await main.evaluate(async () => {
    const list = await window.readfinch.call("notesList", {
      search: "flower",
      notebook: "",
      offset: 0,
    });
    return window.readfinch.call("noteGet", { id: list.notes[0].id });
  });
  assert.equal(restoredNote.source, "flower");
  assert.equal(restoredNote.result, "Meaning 1");
  assert.equal(requests.length, count);
  assert.equal(hints, hintCount);
  console.log(
    "Recovered suggestions save the original note without rerunning the translation",
  );
  next = "hold";
  await button("重新生成").click();
  await result.filter({ hasText: "一行未完成" }).waitFor();
  await button("停止").click();
  await restore.click();
  await flower.waitFor();
  next = "interrupt";
  await button("重新生成").click();
  await failure.waitFor();
  await main.evaluate(async () => {
    const { config, revision } = await window.readfinch.call("snapshot");
    config.noteSuggestion.actionId = "dictionary";
    await window.readfinch.call("saveConfig", { config, revision });
  });
  await restore.click();
  await panel.getByText("Complete " + (count - 1), { exact: true }).waitFor();
  await panel.evaluate(() => window.readfinch.call("interactionGet"));
  assert.equal(
    await card.count(),
    0,
    "A different note command invalidates old recommendations",
  );
  console.log(
    "Stopped retries recover suggestions only while the original command is still assigned",
  );
  await main.evaluate(async () => {
    const { config, revision } = await window.readfinch.call("snapshot");
    config.noteSuggestion.enabled = false;
    const provider = config.providers[0];
    config.providers.push(
      {
        ...provider,
        id: "alternate",
        name: "Alternate",
        model: "switch-model",
      },
      { ...provider, id: "empty-model", name: "Unconfigured", model: "" },
    );
    const word = config.actions.find((a) => a.id === "word");
    word.providerId = "alternate";
    config.actions.push({
      ...word,
      id: "missing",
      name: "待配置的指令",
      providerId: "empty-model",
      noteConnection: undefined,
    });
    await window.readfinch.call("saveConfig", { config, revision });
  });
  const switchTo = async (name) => {
    await button("切换指令").click();
    await panel
      .getByRole("dialog", { name: "切换指令" })
      .getByRole("button", { name, exact: true })
      .click();
  };
  const original = (await result.textContent()).trim();
  const provider = panel.getByLabel("文字提供商", { exact: true });
  const originalProvider = await provider.inputValue();
  const beforeSwitch = requests.length;
  await switchTo("单词记录");
  await failure.waitFor();
  assert.equal(requests.at(-1).model, "switch-model");
  assert.equal(await provider.inputValue(), "alternate");
  await restore.click();
  assert.equal((await result.textContent()).trim(), original);
  assert.equal(await provider.inputValue(), originalProvider);
  await button("保存到本地笔记库").waitFor();
  await switchTo("待配置的指令");
  await button("配置文字模型").waitFor();
  await restore.click();
  assert.equal((await result.textContent()).trim(), original);
  assert.equal(await provider.inputValue(), originalProvider);
  assert.equal(
    requests.length,
    beforeSwitch + 1,
    "No additional generation to restore",
  );
  next = "hold";
  await switchTo("单词记录");
  await panel.locator(".rf-result").filter({ hasText: "一行未完成" }).waitFor();
  await button("停止").click();
  await restore.click();
  assert.equal((await result.textContent()).trim(), original);
  assert.equal(await provider.inputValue(), originalProvider);
  assert.equal(requests.length, beforeSwitch + 2);
  next = "success";
  await button("重新生成").click();
  await panel
    .getByText("Complete " + (beforeSwitch + 3), { exact: true })
    .waitFor();
  assert.equal(requests.at(-1).model, "recovery");
  await button("展开原文").click();
  await button("编辑原文").click();
  await source.fill("Unsubmitted revision");
  next = "interrupt";
  await switchTo("单词记录");
  await failure.waitFor();
  assert.equal(
    await restore.count(),
    0,
    "Never pair an old translation with a revised input",
  );
  console.log(
    "An unavailable or failed command switch can restore the original card and provider for unchanged input",
  );
  await main.evaluate(async () => {
    const { config, revision } = await window.readfinch.call("snapshot");
    const dictionary = config.actions.find((a) => a.id === "dictionary");
    dictionary.legacyEditable = true;
    dictionary.system = "Dictionary";
    dictionary.prompt = "{{selection}}";
    delete dictionary.outputSchema;
    delete dictionary.layout;
    delete dictionary.sample;
    await window.readfinch.call("saveConfig", { config, revision });
  });
  const lookup = async (text) => {
    await open("action-test", "dictionary");
    await source.fill(text);
    await button("测试「词典」").click();
  };
  const entry = panel.locator(".definition").filter({ hasText: "a fruit" });
  const copyEntry = async (example = "Fresh") => {
    await entry.waitFor();
    await button("复制结果").click();
    await panel.locator('.rf-inline-tools [title="已复制"]').waitFor();
    assert.equal(
      await app.evaluate(() => globalThis.copies.at(-1)),
      "orange\n\na fruit\n\n" + example,
    );
  };
  legacyReply = '{"term":"orange","definition":"a fruit","example":"Fresh';
  next = "hold";
  await lookup("orange");
  await copyEntry();
  append(" oranges");
  await panel
    .locator(".example")
    .filter({ hasText: "Fresh oranges" })
    .waitFor();
  assert.notEqual(await button("复制结果").getAttribute("title"), "已复制");
  assert.equal(
    await app.evaluate(() => globalThis.copies.at(-1)),
    "orange\n\na fruit\n\nFresh",
  );
  await button("停止").click();
  await stopped.waitFor();
  await copyEntry("Fresh oranges");
  assert.equal(await button("保存到本地笔记库").count(), 0);
  next = "interrupt";
  await button("重新生成").click();
  await failure.waitFor();
  await copyEntry();
  next = "hold";
  legacyReply = '{"definition":';
  await lookup("empty");
  await panel.locator(".stream-caret").first().waitFor();
  await button("停止").click();
  await stopped.waitFor();
  assert.doesNotMatch(await stopped.innerText(), /仍可复制/);
  assert.equal(await panel.locator(".rf-result .markdown").count(), 0);
  assert.ok(await button("复制结果").isDisabled());
  console.log(
    "Stopping and network failures keep readable legacy entries without exposing partial JSON.",
  );
  assert.deepEqual(errors, []);
} catch (error) {
  if (panel && !panel.isClosed()) {
    console.error({
      errors,
      requests: requests.length,
      text: (await panel.locator("body").innerText()).slice(-320),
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
