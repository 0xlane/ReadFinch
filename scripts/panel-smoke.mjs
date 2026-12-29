import { _electron as electron } from "playwright";
import { capturePanel } from "./capture-panel.mjs";
import { createServer } from "node:http";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";

const dir = path.resolve(".local/panel-smoke-" + Date.now());
await mkdir(dir, { recursive: true });
const checks = [],
  errors = [],
  models = [],
  requests = [];
const firstReply = Promise.withResolvers();
const server = createServer(async (req, res) => {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  const body = JSON.parse(raw);
  const text = body.messages.at(-1).content;
  requests.push(text);
  models.push(body.model);
  if (text.includes("First pinned")) await firstReply.promise;
  const answer = text.includes("First pinned")
    ? "第一个窗口独立完成"
    : "第二个窗口独立完成";
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  res.end(
    `data: ${JSON.stringify({ choices: [{ delta: { content: answer } }] })}\n\ndata: [DONE]\n\n`,
  );
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const env = { ...process.env, READFINCH_TEST_HOOKS: "1" };
delete env.ELECTRON_RUN_AS_NODE;
let app;
const call = (page, method, arg) =>
  page.evaluate(({ method, arg }) => window.readfinch.call(method, arg), {
    method,
    arg,
  });
async function until(check, label) {
  for (let n = 0; n < 150; n++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw Error("Timed out: " + label);
}
async function pageFor(mode, except) {
  let page;
  await until(async () => {
    page = app
      .windows()
      .find(
        (p) =>
          !p.isClosed() && p !== except && p.url().includes("mode=" + mode),
      );
    return page && (await page.locator("#root > *").count());
  }, mode);
  page.setDefaultTimeout(12000);
  return page;
}
const info = (page) =>
  page.evaluate(() => window.readfinch.call("interactionGet"));
const visiblePanels = () =>
  app.evaluate(
    ({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().filter(
        (w) => w.isVisible() && w.webContents.getURL().includes("mode=panel"),
      ).length,
  );
async function checkLauncherKeyboard(main, page) {
  const { config, revision } = await call(main, "snapshot");
  const sample = config.actions.find((a) => a.id === "translate");
  const longName =
    "英文论文与技术文档精读助手（保留原文格式、公式和代码） · 梳理结构";
  const academic = {
    ...config.providers[0],
    id: "academic",
    name: "ReadFinch 学术阅读服务 · 华东区域 · 账号一",
    model: "academic-long-context-v4-preview-latest-2026-pro",
  };
  config.providers.push(academic);
  for (let i = 0; i < 13; i++) {
    config.actions.push({
      ...sample,
      id: "reading-" + i,
      name: i === 0 ? longName : "练习 " + i,
      providerId: i === 0 ? academic.id : sample.providerId,
      shortcut: "",
      pinned: false,
      system: "Practice " + i,
      prompt: "{{text}}",
    });
  }
  await call(main, "saveConfig", { config, revision });
  const before = requests.length;
  await app.evaluate(() => {
    const test = globalThis.__readfinchTest;
    test.nextSelection({
      token: "launcher",
      text: "Text from a reader",
      app: "reader",
      x: 110,
      y: 150,
      canReplace: false,
    });
    test.shortcut("selection", "external");
  });
  const focus = async (key, expected) => {
    if (key) await page.keyboard.press(key);
    await page.waitForFunction((id) => {
      const button = document.activeElement;
      if ((button.dataset.command ?? button.getAttribute("aria-label")) !== id)
        return false;
      const viewport = button.closest(".panel-scroll").getBoundingClientRect();
      const rect = button.getBoundingClientRect();
      return rect.top >= viewport.top + 2 && rect.bottom <= viewport.bottom - 2;
    }, expected);
  };
  await focus(null, "translate");
  await focus("ArrowRight", "dictionary");
  await focus("ArrowDown", "polish");
  await focus("ArrowLeft", "sentence");
  await focus("ArrowDown", "更多指令");
  await page.keyboard.down("Enter");
  const more = page.locator(".launcher-command-more");
  await page.locator("#additional-commands").waitFor();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  assert.equal(await more.getAttribute("aria-expanded"), "true");
  await focus("ArrowDown", "reading-0");
  const card = page.locator('[data-command="reading-0"]');
  await card.locator('.rail-label[data-tail$="梳理结构"]').waitFor();
  await card.locator('.toolbar-label[data-tail$="账号一"]').waitFor();
  await card.locator('.toolbar-label[data-tail$="-pro"]').waitFor();
  assert.equal(await card.getAttribute("aria-label"), longName);
  const assignment = academic.name + " · " + academic.model;
  assert.ok((await card.getAttribute("aria-description")).endsWith(assignment));
  await capturePanel(app, page, path.join(dir, "long-commands.png"));
  await focus("ArrowUp", "更多指令");
  await focus("End", "reading-12");
  await focus("Home", "translate");
  const win = await app.browserWindow(page);
  await win.evaluate((w) => {
    w.emit("will-resize");
    w.setSize(322, 330);
  });
  await page.waitForFunction(() => innerWidth < 390);
  await focus("ArrowDown", "dictionary");
  await focus("End", "reading-12");
  await focus("ArrowUp", "reading-11");
  assert.equal(requests.length, before);
  await capturePanel(app, page, path.join(dir, "narrow-commands.png"));
  await page.keyboard.press("Enter");
  await page.getByText("第二个窗口独立完成", { exact: true }).waitFor();
  assert.equal(requests.length, before + 1);
  assert.match(requests.at(-1), /Text from a reader/);
  await page.getByRole("button", { name: "切换指令" }).click();
  const choice = page
    .locator(".command-options")
    .getByRole("button", { name: longName });
  await choice.locator('.toolbar-label[data-tail$="-pro"]').waitFor();
  assert.equal(await choice.getAttribute("aria-description"), assignment);
  await page.keyboard.press("Escape");
  assert.equal(requests.length, before + 1);
  checks.push(
    "Long command, provider and model names retain their identifying endings in both choosers",
  );
  checks.push(
    "Selection commands follow the visible grid, including More and a narrow window, without sending until Enter",
  );
}
try {
  app = await electron.launch({
    args: [".", `--data-dir=${dir}`, "--settings"],
    env,
  });
  app.on("window", (p) => p.on("pageerror", (e) => errors.push(e.message)));
  const main = await pageFor("main");
  const state = await call(main, "snapshot");
  state.config.appearance.language = "zh-CN";
  state.config.defaults.sourceLanguage = "English";
  state.config.defaults.targetLanguage = "简体中文";
  if ("secondaryLanguage" in state.config.defaults)
    state.config.defaults.secondaryLanguage = "English";
  state.config.noteSuggestion.enabled = false;
  state.config.selection.automatic = false;
  state.config.selection.excludedApps = ["ignored-fixture"];
  state.config.shortcuts = {
    input: "Control+Alt+Shift+F4",
    selection: "Control+Alt+Shift+F8",
    capture: "",
    clipboard: "",
  };
  state.config.actions.forEach((a) => {
    a.shortcut = a.id === "translate" ? "Control+Alt+Shift+F7" : "";
  });
  Object.assign(state.config.providers[0], {
    model: "fixture",
    requiresKey: false,
    endpoint: `http://127.0.0.1:${server.address().port}/v1`,
  });
  state.config.providers.push({
    ...state.config.providers[0],
    id: "second-provider",
    name: "Second provider",
    model: "alternate",
  });
  await call(main, "saveConfig", {
    config: state.config,
    revision: state.revision,
  });
  await app.evaluate(() => globalThis.__readfinchTest.shortcut("input"));
  const first = await pageFor("panel");
  await first.waitForFunction(
    () => document.activeElement?.getAttribute("aria-label") === "原文",
  );
  assert.equal((await info(first)).source, "empty");
  const editor = first.getByLabel("原文", { exact: true });
  const initialInput = (await info(first)).id;
  for (const composing of [false, true]) {
    await first.evaluate(() => {
      window.inputReading = false;
      const off = window.readfinch.on("inputReadStarted", () => {
        off();
        window.inputReading = true;
      });
    });
    await app.evaluate(() => {
      const test = globalThis.__readfinchTest;
      test.nextSelection(
        {
          token: "slow",
          text: "Late selection",
          app: "delayed-fixture",
          x: 150,
          y: 200,
          canReplace: false,
        },
        650,
      );
      test.shortcut("selection", "external");
    });
    await first.waitForFunction(() => window.inputReading);
    if (composing) await editor.dispatchEvent("compositionstart");
    else await editor.fill("Newer draft");
    // Wait past both the fixture read and shortcut repeat guard.
    await new Promise((r) => setTimeout(r, 950));
    assert.equal((await info(first)).id, initialInput);
    assert.equal(await editor.inputValue(), "Newer draft");
    if (composing) await editor.dispatchEvent("compositionend");
  }
  assert.equal(requests.length, 0);
  checks.push(
    "Typing or starting IME composition supersedes slow selection lookups",
  );
  await editor.fill("First pinned");
  const firstDraft = await info(first);
  await editor.evaluate((el) => el.setSelectionRange(3, 9));
  await first.getByRole("button", { name: "保持浮窗", exact: true }).focus();
  // A second intentional invocation, outside the key-repeat guard.
  await new Promise((r) => setTimeout(r, 950));
  await app.evaluate(() =>
    globalThis.__readfinchTest.shortcut("input", "panel"),
  );
  await first.waitForFunction(
    () => document.activeElement?.getAttribute("aria-label") === "原文",
  );
  assert.equal((await info(first)).id, firstDraft.id);
  assert.equal(await editor.inputValue(), "First pinned");
  assert.deepEqual(
    await editor.evaluate((el) => [el.selectionStart, el.selectionEnd]),
    [3, 9],
  );
  assert.equal(requests.length, 0);
  checks.push(
    "Repeating Input refocuses a draft and keeps the caret selection without translating",
  );
  if (process.platform !== "darwin") {
    // macOS also consults the native key-window state on blur.
    const inputWindow = await app.browserWindow(first);
    const reopen = async () => {
      await until(async () => (await visiblePanels()) === 0, "input hidden");
      await new Promise((r) => setTimeout(r, 950));
      await app.evaluate(() => globalThis.__readfinchTest.shortcut("input"));
      await until(async () => (await visiblePanels()) === 1, "input visible");
    };
    await inputWindow.evaluate((win) => win.emit("blur"));
    await reopen();
    assert.equal((await info(first)).id, firstDraft.id);
    assert.equal(await editor.inputValue(), "First pinned");
    await inputWindow.evaluate((win) => win.emit("blur"));
    await until(async () => (await visiblePanels()) === 0, "draft hidden");
    await app.evaluate(() => {
      const test = globalThis.__readfinchTest;
      test.nextSelection(undefined);
      test.shortcut("selection", "external");
    });
    const notice = first.locator(".reading-notice");
    await notice.getByRole("button", { name: "框选文字" }).waitFor();
    assert.match(await notice.innerText(), /未读到选中文字/);
    assert.equal((await info(first)).id, firstDraft.id);
    assert.equal(await editor.inputValue(), "First pinned");
    assert.equal(await visiblePanels(), 1);
    await notice.getByRole("button", { name: "关闭通知" }).click();
    assert.deepEqual(
      await editor.evaluate((el) => [el.selectionStart, el.selectionEnd]),
      [3, 9],
    );
    checks.push(
      "An empty selection brings the hidden draft back with its caret and capture option",
    );
    await editor.press("Escape");
    await reopen();
    assert.notEqual((await info(first)).id, firstDraft.id);
    await until(async () => (await editor.inputValue()) === "", "new input");
    assert.equal(requests.length, 0);
    await editor.fill("First pinned");
    checks.push(
      "Auto-hidden input resumes after switching windows, while Escape starts fresh",
    );
  }
  await editor.evaluate((el) =>
    el.setSelectionRange(el.value.length, el.value.length),
  );
  await editor.press("Shift+Enter");
  assert.equal(await editor.inputValue(), "First pinned\n");
  assert.equal(requests.length, 0);
  await editor.evaluate((el) =>
    el.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        isComposing: true,
      }),
    ),
  );
  assert.equal(requests.length, 0);
  const submission = (await info(first)).id;
  await app.evaluate(({ clipboard }) => {
    const read = async () => {
      globalThis.heldRead = Promise.withResolvers();
      return globalThis.heldRead.promise;
    };
    clipboard.readText = read;
    if (clipboard.readText !== read) throw Error("Cannot isolate clipboard");
  });
  await main.evaluate(() => {
    window.pending = window.readfinch.call("panelOpen", {
      source: "clipboard",
    });
  });
  await until(() => app.evaluate(() => !!globalThis.heldRead), "pending read");
  await editor.press("Enter");
  await until(() => requests.length === 1, "first request");
  await app.evaluate(() => globalThis.heldRead.resolve("Old clipboard text"));
  await main.evaluate(() => window.pending);
  const translating = await info(first);
  assert.equal(translating.id, submission);
  checks.push(
    "Enter submits the existing draft even while a clipboard read is pending",
  );
  await app.evaluate(({ clipboard }) => {
    const busy = async () => {
      throw Error("fixture clipboard busy");
    };
    clipboard.readText = busy;
    if (clipboard.readText !== busy) throw Error("Cannot isolate clipboard");
  });
  await call(main, "panelOpen", { source: "clipboard" });
  await first.getByText(/无法读取剪贴板/).waitFor();
  assert.equal((await info(first)).id, translating.id);
  await first.getByRole("button", { name: "关闭通知" }).click();
  checks.push(
    "A busy clipboard leaves the pending translation in its original window",
  );
  await app.evaluate(() => {
    const test = globalThis.__readfinchTest;
    test.nextSelection({
      app: "ignored-fixture",
      token: "ignored",
      text: "Must never reach the panel",
      x: 100,
      y: 120,
      canReplace: false,
    });
    test.shortcut("selection", "external");
  });
  const excluded = first.locator(".reading-notice");
  await excluded.getByRole("button", { name: "查看排除名单" }).waitFor();
  assert.match(await excluded.innerText(), /已在「ignored-fixture」停用划词/);
  assert.equal((await info(first)).id, translating.id);
  assert.equal(await first.getByText(/Must never reach the panel/).count(), 0);
  assert.equal(requests.length, 1);
  await excluded.getByRole("button", { name: "关闭通知" }).click();
  checks.push(
    "Excluded selections show the exclusion settings without interrupting translation",
  );
  await first.getByRole("button", { name: "保持浮窗", exact: true }).click();
  const firstSession = await info(first);
  assert.equal(firstSession.pinned, true);
  checks.push(
    "Input shortcut focuses editor; Enter translates; Shift+Enter and IME composition do not submit",
  );
  await new Promise((r) => setTimeout(r, 950));
  await app.evaluate(() => globalThis.__readfinchTest.shortcut("input"));
  const second = await pageFor("panel", first);
  await second.waitForFunction(
    () => document.activeElement?.getAttribute("aria-label") === "原文",
  );
  assert.notEqual((await info(second)).id, firstSession.id);
  assert.equal(await visiblePanels(), 2);
  assert.equal((await info(first)).id, firstSession.id);
  const secondEditor = second.getByLabel("原文", { exact: true });
  const ime = await second.context().newCDPSession(second);
  const triggerTranslationShortcut = () =>
    app.evaluate(() => {
      const test = globalThis.__readfinchTest;
      test.nextSelection(undefined);
      test.shortcut("action:translate", "panel");
    });
  await secondEditor.fill("Second ");
  await ime.send("Input.imeSetComposition", {
    text: "unfinished",
    selectionStart: 10,
    selectionEnd: 10,
  });
  assert.equal(await secondEditor.inputValue(), "Second unfinished");
  await triggerTranslationShortcut();
  // Allow the system shortcut repeat guard to release before pressing again.
  await new Promise((r) => setTimeout(r, 950));
  assert.equal(requests.length, 1);
  assert.equal(await secondEditor.inputValue(), "Second unfinished");
  await ime.send("Input.insertText", { text: "independent" });
  await ime.detach();
  assert.equal(await secondEditor.inputValue(), "Second independent");
  await triggerTranslationShortcut();
  await second.getByText("第二个窗口独立完成", { exact: true }).waitFor();
  assert.equal(requests.length, 2);
  assert.ok(requests[1].includes("Second independent"));
  assert.ok(requests.every((s) => !s.includes("unfinished")));
  checks.push(
    "Global action shortcuts ignore IME previews and translate only committed text",
  );
  firstReply.resolve();
  await first.getByText("第一个窗口独立完成", { exact: true }).waitFor();
  assert.equal(
    await second.getByText("第一个窗口独立完成", { exact: true }).count(),
    0,
  );
  checks.push(
    "A new shortcut opens a second window without cancelling or replacing the pinned window's running request",
  );
  // Exercise the IPC path without changing the desktop clipboard.
  await app.evaluate(({ clipboard }) => {
    globalThis.copies = [];
    const write = async (text) => {
      if (globalThis.failCopy) throw Error("clipboard busy");
      globalThis.copies.push(text);
    };
    clipboard.writeText = write;
    if (clipboard.writeText !== write) throw Error("Cannot isolate clipboard");
  });
  await second.getByRole("button", { name: "展开原文", exact: true }).click();
  const original = second.getByRole("button", {
    name: "复制原文",
    exact: true,
  });
  const result = second.getByRole("button", { name: "复制结果", exact: true });
  const copied = async (button) =>
    (await button.getAttribute("title")) === "已复制";
  await original.click();
  await capturePanel(app, second, path.join(dir, "copy-original.png"));
  assert.equal(
    await copied(result),
    false,
    "Source copy must not mark the translation as copied",
  );
  await until(() => copied(original), "confirmation on source only");
  await result.click();
  await until(() => copied(result), "confirmation on translation");
  assert.equal(await copied(original), false);
  assert.deepEqual(await app.evaluate(() => globalThis.copies), [
    "Second independent",
    "第二个窗口独立完成",
  ]);
  await second
    .locator('[title="已复制"]')
    .waitFor({ state: "hidden", timeout: 3000 });
  await app.evaluate(() => {
    globalThis.failCopy = true;
  });
  await result.click();
  await second.getByText("复制失败，请重试").waitFor();
  assert.equal(await copied(result), false);
  await app.evaluate(() => {
    globalThis.failCopy = false;
  });
  await original.click();
  await until(() => copied(original), "retry succeeds");
  assert.equal(await second.getByText("复制失败，请重试").count(), 0);
  checks.push(
    "Copy only confirms the requested text, expires and recovers from a busy clipboard",
  );
  const limit = 1_000_000;
  // Zod counts Unicode code points, including this supplementary character.
  const longText = "译".repeat(limit - 1) + "🐦";
  await call(second, "clipboardWrite", { text: longText });
  assert.ok(
    await app.evaluate(
      (_, text) => globalThis.copies.at(-1) === text,
      longText,
    ),
  );
  await assert.rejects(
    call(second, "clipboardWrite", { text: longText + "!" }),
  );
  assert.equal(await app.evaluate(() => globalThis.copies.length), 4);
  checks.push(
    "Full-length results copy intact and oversized writes are refused",
  );
  const field = (page, name) => page.getByLabel(name, { exact: true });
  await field(second, "源语言").selectOption("Deutsch");
  await field(second, "目标语言").selectOption("日本語");
  await until(
    () =>
      requests.at(-1).includes("日本語") && requests.at(-1).includes("Deutsch"),
    "second window uses the new languages",
  );
  await field(second, "文字提供商").selectOption("second-provider");
  await until(() => models.at(-1) === "alternate", "new provider");
  await second.getByText("第二个窗口独立完成", { exact: true }).waitFor();
  await call(main, "settingsOpen", { tab: "general" });
  assert.equal(await visiblePanels(), 1);
  assert.equal((await info(first)).id, firstSession.id);
  const font = (page, selector) =>
    page.locator(selector).evaluate((el) => getComputedStyle(el).fontSize);
  const slider = main.getByRole("slider", { name: /阅读字号/ });
  const sample = main.locator(".reading-size-sample");
  const sliderWidth = (await slider.boundingBox()).width;
  const titleSize = await font(first, ".rf-header h2");
  const beforeResize = requests.length;
  for (const [key, size] of [
    ["Home", "12px"],
    ["End", "22px"],
  ]) {
    await slider.press(key);
    assert.equal(await font(main, ".reading-size-sample"), size);
    assert.equal((await slider.boundingBox()).width, sliderWidth);
    assert.ok(
      await sample.evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth &&
          el.scrollHeight <= el.clientHeight,
      ),
    );
    await first.waitForFunction(
      (size) =>
        getComputedStyle(document.documentElement).getPropertyValue(
          "--reading-size",
        ) === size,
      size,
    );
    assert.equal(await font(first, ".rf-source-text"), size);
    assert.equal(await font(first, ".rf-translation"), size);
    assert.equal(await font(first, ".rf-header h2"), titleSize);
  }
  await capturePanel(app, first, path.join(dir, "large-text.png"));
  assert.equal(requests.length, beforeResize);
  checks.push(
    "Changing reading size updates pinned text without resizing controls or sending requests",
  );
  await first.getByRole("button", { name: "展开原文", exact: true }).click();
  assert.equal(await font(first, ".source-supplement textarea"), "22px");
  assert.equal(await field(first, "源语言").inputValue(), "English");
  assert.equal(await field(first, "目标语言").inputValue(), "简体中文");
  assert.equal(
    await field(first, "文字提供商").inputValue(),
    state.config.providers[0].id,
  );
  const beforeRetry = requests.length;
  await first.getByRole("button", { name: "重新生成", exact: true }).click();
  await until(() => requests.length > beforeRetry, "regenerate pinned result");
  assert.equal(requests.at(-1), requests[0]);
  assert.equal(models.at(-1), models[0]);
  await first.getByText("第一个窗口独立完成", { exact: true }).waitFor();
  checks.push(
    "Pinned translations keep their own languages and provider when another panel changes defaults",
  );
  if (process.platform === "darwin") {
    await until(
      () => app.evaluate(({ app }) => app.dock.isVisible()),
      "Dock shown with settings",
    );
    await call(main, "window", { command: "close" });
    assert.equal(await app.evaluate(({ app }) => app.dock.isVisible()), true);
    assert.equal(await visiblePanels(), 1);
    await call(main, "settingsOpen", { tab: "general" });
    await until(
      () => app.evaluate(({ app }) => app.dock.isVisible()),
      "Dock restored",
    );
    checks.push(
      "Dock remains available and pinned results survive closing/reopening settings",
    );
  }
  await call(main, "panelOpen", { source: "empty" });
  assert.equal((await info(first)).id, firstSession.id);
  assert.equal(
    await second.getByLabel("原文", { exact: true }).inputValue(),
    "",
  );
  checks.push(
    "Unpinned window is reused; settings do not dismiss pinned windows",
  );
  const secondWindow = await app.browserWindow(second);
  assert.equal(await font(second, ".source-editor"), "22px");
  await until(
    async () =>
      (await secondWindow.evaluate((win) => win.getBounds())).height > 300,
    "input content fits after reopening",
  );
  const secondId = await secondWindow.evaluate((win) => win.id);
  const placement = await app.evaluate(
    ({ BrowserWindow, screen }, id) => ({
      bounds: BrowserWindow.fromId(id).getBounds(),
      cursor: screen.getCursorScreenPoint(),
      area: screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
        .workArea,
    }),
    secondId,
  );
  const { bounds: b, cursor: c, area: a } = placement;
  assert.ok(
    b.x >= a.x &&
      b.y >= a.y &&
      b.x + b.width <= a.x + a.width + 1 &&
      b.y + b.height <= a.y + a.height + 1,
  );
  assert.ok(
    Math.min(Math.abs(b.y - c.y), Math.abs(b.y + b.height - c.y)) <= 24,
    JSON.stringify(placement),
  );
  await capturePanel(app, second, path.join(dir, "input-window.png"));
  checks.push(
    "Short input window stays on the cursor's display with its nearest edge within 24 DIP",
  );
  const chooserProvider = field(second, "文字提供商");
  const translate = second.getByRole("button", { name: "翻译", exact: true });
  const dictionary = second.getByRole("button", { name: "词典", exact: true });
  assert.equal(await chooserProvider.inputValue(), "");
  assert.equal(
    await chooserProvider.locator("option:checked").innerText(),
    "按指令设置",
  );
  assert.match(await translate.innerText(), /Second provider · alternate/);
  assert.match(await dictionary.innerText(), /OpenAI · fixture/);
  assert.match(await translate.getAttribute("title"), /Second provider/);
  const beforeChoice = requests.length;
  await chooserProvider.selectOption(state.config.providers[0].id);
  assert.match(await translate.innerText(), /OpenAI · fixture/);
  await chooserProvider.selectOption("");
  assert.match(await translate.innerText(), /Second provider · alternate/);
  assert.equal(requests.length, beforeChoice);
  await capturePanel(app, second, path.join(dir, "assigned-services.png"));
  await field(second, "原文").fill("Another input");
  await field(second, "原文").press("Enter");
  await second.getByText("第二个窗口独立完成", { exact: true }).waitFor();
  assert.match(requests.at(-1), /Deutsch/);
  assert.match(requests.at(-1), /日本語/);
  assert.equal(models.at(-1), "alternate");
  checks.push(
    "New input uses the latest saved language and provider preferences",
  );
  await call(main, "panelOpen", { source: "empty" });
  await field(second, "原文").fill("Override just this draft");
  await chooserProvider.selectOption(state.config.providers[0].id);
  await translate.click();
  await second.getByText("第二个窗口独立完成", { exact: true }).waitFor();
  assert.equal(models.at(-1), "fixture");
  assert.equal(
    (await call(main, "snapshot")).config.actions.find(
      (a) => a.id === "translate",
    ).providerId,
    "second-provider",
  );
  checks.push(
    "Command cards identify their providers before sending. A manual override applies only to this input",
  );
  await first
    .getByRole("button", { name: "收起浮窗", exact: true })
    .click()
    .catch((error) => {
      if (!first.isClosed()) throw error;
    });
  await until(
    () => first.isClosed(),
    "detached pinned window closes independently",
  );
  assert.equal(await visiblePanels(), 1);
  const temporary = {
    ...state.config.providers[0],
    id: "temporary",
    name: "Temporary",
    model: "temp",
  };
  async function setTemporary(status) {
    const current = await call(main, "snapshot");
    current.config.providers = current.config.providers.filter(
      (p) => p.id !== temporary.id,
    );
    if (status !== "removed")
      current.config.providers.push({
        ...temporary,
        enabled: status === "enabled",
      });
    await call(main, "saveConfig", {
      config: current.config,
      revision: current.revision,
    });
  }
  await setTemporary("enabled");
  await call(main, "panelOpen", { source: "empty" });
  const draft = field(second, "原文");
  await draft.fill("Do not silently change my service");
  await chooserProvider.selectOption(temporary.id);
  const beforeRemoval = requests.length;
  await setTemporary("disabled");
  const unavailable = second.getByText(/所选提供商已不可用/);
  await unavailable.waitFor();
  await draft.press("Control+Enter");
  assert.ok(await translate.isDisabled());
  assert.equal(await draft.inputValue(), "Do not silently change my service");
  assert.equal(requests.length, beforeRemoval);
  await second.getByRole("button", { name: "按指令设置", exact: true }).click();
  assert.match(await translate.innerText(), /Second provider · alternate/);
  assert.ok(await translate.isEnabled());
  await setTemporary("enabled");
  await chooserProvider.selectOption(temporary.id);
  await setTemporary("disabled");
  await unavailable.waitFor();
  await setTemporary("enabled");
  await unavailable.waitFor({ state: "detached" });
  assert.equal(await chooserProvider.inputValue(), temporary.id);
  await draft.press("Enter");
  const reply = second.getByText("第二个窗口独立完成", { exact: true });
  await reply.waitFor();
  assert.equal(models.at(-1), temporary.model);
  await setTemporary("removed");
  await unavailable.waitFor();
  await reply.waitFor();
  assert.ok(
    await second
      .getByRole("button", { name: "重新生成", exact: true })
      .isDisabled(),
  );
  await second.waitForFunction(() => {
    const rect = document
      .querySelector(".rf-footer select")
      .getBoundingClientRect();
    return rect.top >= 0 && rect.bottom <= innerHeight;
  });
  await capturePanel(app, second, path.join(dir, "unavailable-provider.png"));
  const nativeHeight = await secondWindow.evaluate(
    (win) => win.getContentSize()[1],
  );
  const visibleHeight = await second.evaluate(() => innerHeight);
  assert.ok(
    Math.abs(nativeHeight - visibleHeight) <= 2,
    `Panel height after showing the notice: native ${nativeHeight}, page ${visibleHeight}`,
  );
  assert.equal(requests.length, beforeRemoval + 1);
  await chooserProvider.selectOption("second-provider");
  await until(
    () => requests.length === beforeRemoval + 2,
    "explicit change of provider",
  );
  await reply.waitFor();
  assert.equal(models.at(-1), "alternate");
  assert.equal(await unavailable.count(), 0);
  checks.push(
    "Losing a temporary provider keeps drafts and results intact until the reader chooses a replacement",
  );
  // Importing an image from a pinned window must not refocus it and dismiss the new one.
  await call(main, "panelOpen", { source: "empty" });
  const importImage = second.getByRole("button", {
    name: "导入图片",
    exact: true,
  });
  await importImage.waitFor();
  assert.equal(await chooserProvider.inputValue(), "");
  assert.match(await translate.innerText(), /Second provider · alternate/);
  await second.getByRole("button", { name: "保持浮窗", exact: true }).click();
  const savedSecond = await info(second);
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [file],
    });
  }, path.resolve("tests/fixtures/bilingual-light.png"));
  await importImage.click();
  const third = await pageFor("panel", second);
  await third.locator(".capture-source img").waitFor();
  assert.match(
    await third.getByRole("button", { name: "翻译", exact: true }).innerText(),
    /Second provider · alternate/,
  );
  assert.equal((await info(second)).id, savedSecond.id);
  assert.equal(await visiblePanels(), 2);
  checks.push(
    "Image import from a pinned result opens another window and preserves the original session",
  );
  await checkLauncherKeyboard(main, third);
  assert.deepEqual(errors, []);
  await writeFile(
    path.join(dir, "report.json"),
    JSON.stringify({ checks, placement, errors }, null, 2),
  );
  console.log(checks.join("\n"));
  console.log("Report: " + dir);
} catch (error) {
  console.error(
    await app?.evaluate(({ app, BrowserWindow }) => ({
      dock: app.dock?.isVisible(),
      windows: BrowserWindow.getAllWindows().map((w) => ({
        mode: new URL(w.webContents.getURL()).searchParams.get("mode"),
        visible: w.isVisible(),
      })),
    })),
  );
  throw error;
} finally {
  firstReply.resolve();
  await app?.close();
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
}
