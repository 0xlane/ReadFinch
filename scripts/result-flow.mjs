// Real Electron panels and registered shortcut callbacks; synthetic selections
// and a loopback API only. Disable response caching so replays are observable.
import { _electron as electron } from "playwright";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";

const dir = path.resolve(".local/result-flow-" + Date.now());
await mkdir(dir, { recursive: true });
console.log(dir);
const requests = [],
  errors = [];
const slow = Promise.withResolvers();
const server = createServer(async (req, res) => {
  if (req.method === "GET") {
    const params = Object.fromEntries(
      new URL(req.url, "http://localhost").searchParams,
    );
    requests.push(params);
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify([[["MT-" + params.tl, params.q]]]));
    return;
  }
  let raw = "";
  for await (const part of req) raw += part;
  const { messages } = JSON.parse(raw);
  requests.push(messages);
  const content = messages[1].content;
  if (content.includes("FAIL_CASE")) {
    res.writeHead(400).end("Rejected");
    return;
  }
  const reply = messages[0].content.startsWith("Suggest vocabulary notes")
    ? JSON.stringify({ notes: [] })
    : messages[0].content.startsWith("Answer the reader")
      ? "Follow-up response"
      : "Answer-" +
        content.match(/(?:目标语言：|Target language: )([^\n]+)/)?.[1];
  res.writeHead(200, { "content-type": "text/event-stream" });
  const token = (value) =>
    res.write(
      "data: " +
        JSON.stringify({ choices: [{ delta: { content: value } }] }) +
        "\n\n",
    );
  if (content.includes("HOLD_CASE")) {
    token("partial only");
    return;
  }
  if (content.includes("DELAY_CASE")) {
    token("queued");
    await slow.promise;
  }
  token(reply);
  res.end("data: [DONE]\n\n");
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const env = { ...process.env, READFINCH_TEST_HOOKS: "1" };
delete env.ELECTRON_RUN_AS_NODE;
let app, main, panel;
const api = (page, method, arg) =>
  page.evaluate(({ method, arg }) => window.readfinch.call(method, arg), {
    method,
    arg,
  });
const button = (p, name) => p.getByRole("button", { name, exact: true });
const field = (p, name) => p.getByLabel(name, { exact: true });
const panels = () =>
  app.windows().filter((w) => !w.isClosed() && w.url().includes("mode=panel"));
async function until(predicate, message) {
  for (let i = 0; i < 140; i++) {
    if (await predicate()) return;
    await main.waitForTimeout(55);
  }
  throw Error(message);
}
async function change(mutator) {
  const { config, revision } = await api(main, "snapshot");
  mutator(config);
  return api(main, "saveConfig", { config, revision });
}
async function select(text, actionId = "translate", otherPanel) {
  await app.evaluate(
    (_, text) =>
      globalThis.__readfinchTest.select({
        token: "sensitive-token",
        text,
        app: "Reader",
        x: 440,
        y: 230,
        canReplace: true,
      }),
    text,
  );
  await api(main, "selectionOpen", { actionId });
  if (otherPanel) {
    await until(
      () => panels().some((p) => p !== otherPanel),
      "Second result panel",
    );
    panel = panels().find((p) => p !== otherPanel);
  }
  await panel.locator(".rf-source-text").filter({ hasText: text }).waitFor();
}
const done = async (p, text) => {
  await p.getByText(text, { exact: true }).first().waitFor();
  await button(p, "追问").waitFor();
};
const dismiss = (p) => api(p, "window", { command: "dismiss" });
let lastKey = 0;
async function recall() {
  // Respect the global shortcut repeat guard between independent presses.
  const delay = lastKey + 950 - Date.now();
  if (delay > 0) await main.waitForTimeout(delay);
  await app.evaluate(() =>
    globalThis.__readfinchTest.shortcut("lastResult", "settings"),
  );
  lastKey = Date.now();
}
try {
  app = await electron.launch({
    args: [".", "--data-dir=" + dir, "--settings"],
    env,
  });
  app.on("window", (page) => {
    page.setDefaultTimeout(8000);
    page.on("pageerror", (e) => errors.push(e.message));
  });
  main = await app.firstWindow();
  main.setDefaultTimeout(8000);
  const initial = await api(main, "snapshot");
  assert.equal(initial.config.shortcuts.lastResult, "Alt+Shift+A");
  console.log(
    "Default shortcuts available on this host:",
    await app.evaluate(({ globalShortcut }) => ({
      input: globalShortcut.isRegistered("Alt+A"),
      lastResult: globalShortcut.isRegistered("Alt+Shift+A"),
    })),
  );
  await change((c) => {
    c.appearance.language = "zh-CN";
    c.appearance.theme = "light";
    c.noteSuggestion.enabled = false;
    c.cache.enabled = false;
    Object.assign(c.defaults, {
      sourceLanguage: "auto",
      targetLanguage: "简体中文",
      secondaryLanguage: "English",
    });
    c.shortcuts.input = "Control+Alt+Shift+F4";
    c.shortcuts.lastResult = "Control+Alt+Shift+F3";
    const provider = c.providers[0];
    Object.assign(provider, {
      endpoint: "http://127.0.0.1:" + server.address().port + "/v1",
      model: "test-model",
      name: "阅读模型",
      requiresKey: false,
    });
    c.providers.push({
      ...provider,
      preset: "google-translate",
      name: "纯翻译",
      id: "mt",
      model: "",
    });
    c.actions.push({
      ...c.actions[0],
      id: "test-explain",
      name: "辅助解释",
      shortcut: "",
      pinned: false,
    });
  });
  assert.equal(
    await app.evaluate(
      ({ globalShortcut }) =>
        globalShortcut.isRegistered("Control+Alt+Shift+F3") &&
        globalShortcut.isRegistered("Control+Alt+Shift+F4"),
    ),
    true,
  );
  const primary = field(main, "目标语言"),
    secondary = field(main, "第二语言");
  await main
    .locator(".translation-languages")
    .screenshot({ path: path.join(dir, "languages.png") });
  assert.equal(await secondary.inputValue(), "English");
  await main
    .locator("#secondaryLanguage small")
    .filter({ hasText: "简体中文 → 英语" })
    .waitFor();
  assert.equal(await secondary.locator('option[value="简体中文"]').count(), 0);
  await primary.selectOption("English");
  assert.equal(await secondary.inputValue(), "简体中文");
  await primary.selectOption("简体中文");
  assert.equal(await secondary.inputValue(), "English");
  await recall();
  await until(() => panels().length === 1, "Missing panel for empty history");
  panel = panels()[0];
  await panel.getByText("本次启动后还没有可恢复的结果。").waitFor();
  assert.equal(requests.length, 0);
  await field(panel, "原文").fill("First draft");
  await recall();
  assert.equal(await field(panel, "原文").inputValue(), "First draft");
  await dismiss(panel);
  const original = "请检查一下 PDF 里的 API Key。";
  await select(original);
  await done(panel, "Answer-English");
  assert.equal(await field(panel, "目标语言").inputValue(), "English");
  await panel.getByText("自动切换", { exact: true }).waitFor();
  assert.match(
    await panel.locator(".auto-language").getAttribute("title"),
    /译为英语/,
  );
  assert.match(requests[0][1].content, /源语言：zh\n目标语言：English/);
  assert.equal(
    (await api(main, "snapshot")).config.defaults.targetLanguage,
    "简体中文",
  );
  await panel.screenshot({ path: path.join(dir, "switched.png") });
  const nativePanel = await app.browserWindow(panel);
  const size = await nativePanel.evaluate((win) => win.getContentSize());
  await nativePanel.evaluate((win) => {
    // Simulate a user resize, otherwise the next content measurement refits it.
    win.emit("will-resize", {}, win.getBounds());
    win.setContentSize(320, win.getContentSize()[1]);
  });
  // Windows rounds the two window edges independently at fractional scaling.
  await panel.waitForFunction(() => Math.abs(innerWidth - 320) <= 2);
  await panel
    .locator(".rf-header")
    .screenshot({ path: path.join(dir, "narrow-header.png") });
  assert.ok(
    await panel
      .locator(".rf-header")
      .evaluate((header) => header.scrollWidth <= header.clientWidth + 1),
  );
  await nativePanel.evaluate(
    (win, [width, height]) => win.setContentSize(width, height),
    size,
  );
  await button(panel, "追问").click();
  const question = field(panel, "输入追问");
  await question.fill("Is it formal?");
  await question.press("Enter");
  await panel.getByText("Follow-up response", { exact: true }).waitFor();
  assert.equal(JSON.parse(requests[1][1].content).targetLanguage, "English");
  await dismiss(panel);
  // Overwrite the hidden window, then restore without reading the next selection.
  await api(main, "panelOpen", { source: "empty" });
  await field(panel, "原文").waitFor();
  const calls = requests.length;
  await recall();
  await done(panel, "Answer-English");
  const restored = await api(panel, "interactionGet");
  assert.equal(restored.source, "last-result");
  assert.equal(restored.text, original);
  assert.equal(restored.restored.sourceApp, "Reader");
  assert.doesNotMatch(
    JSON.stringify(restored),
    /sensitive-token|Is it formal|Follow-up response|data:image/,
  );
  assert.equal(await panel.locator(".follow-up-turn").count(), 0);
  assert.equal(await field(panel, "目标语言").inputValue(), "English");
  assert.equal(requests.length, calls);
  await button(panel, "保存到本地笔记库").click();
  await button(panel, "创建并保存").click();
  await button(panel, "在笔记库中查看").waitFor();
  const saved = await api(main, "notesList", {
    search: "",
    notebook: "",
    offset: 0,
  });
  const note = await api(main, "noteGet", { id: saved.notes[0].id });
  assert.equal(note.targetLanguage, "English");
  assert.equal(note.sourceApp, "Reader");
  assert.equal(note.result, "Answer-English");
  await button(panel, "追问").click();
  await question.fill("Explain the wording");
  await question.press("Enter");
  await panel.getByText("Follow-up response", { exact: true }).waitFor();
  assert.equal(requests.length, calls + 1);
  const resumed = requests.at(-1);
  assert.equal(JSON.parse(resumed[1].content).source, original);
  assert.equal(JSON.parse(resumed[1].content).targetLanguage, "English");
  assert.equal(resumed[2].content, note.result);
  assert.equal(resumed.at(-1).content, "Explain the wording");
  assert.doesNotMatch(JSON.stringify(resumed), /Is it formal/);
  console.log(
    "Restored the actual translation and note metadata with caching off and no additional request",
  );

  // A manual target wins on this text. A fresh selection recomputes direction.
  await field(panel, "目标语言").selectOption("简体中文");
  await done(panel, "Answer-简体中文");
  assert.equal(await panel.locator(".auto-language").count(), 0);
  const manual = requests.length;
  await dismiss(panel);
  await recall();
  assert.equal(
    (await api(panel, "interactionGet")).restored.card.fixedTarget,
    true,
  );
  await done(panel, "Answer-简体中文");
  assert.equal(requests.length, manual);
  await button(panel, "重新生成").click();
  await until(
    () => requests.length > manual,
    "Manual target was not regenerated",
  );
  await done(panel, "Answer-简体中文");
  assert.match(requests.at(-1)[1].content, /源语言：zh\n目标语言：简体中文/);
  await select("你好，今天是 12 月 20 日。");
  await done(panel, "Answer-English");
  await select("This is an English sentence.");
  await done(panel, "Answer-简体中文");
  await select("今日は晴れです。");
  await done(panel, "Answer-简体中文");
  await select("请再解释一下。", "test-explain");
  await done(panel, "Answer-简体中文");
  assert.equal(await field(panel, "目标语言").count(), 0);
  await select("HOLD_CASE");
  await panel.getByText("partial only", { exact: false }).first().waitFor();
  await button(panel, "停止").click();
  await panel.getByText(/已停止/).waitFor();
  await select("FAIL_CASE");
  await button(panel, "重试").waitFor();
  await dismiss(panel);
  const afterError = requests.length;
  await recall();
  await done(panel, "Answer-简体中文");
  assert.equal((await api(panel, "interactionGet")).text, "请再解释一下。");
  assert.equal(
    (await api(panel, "interactionGet")).restored.card.action.id,
    "test-explain",
  );
  assert.equal(requests.length, afterError);
  console.log(
    "Manual choice wins, new selections switch direction, and third languages and custom commands keep the primary target",
  );
  console.log(
    "Cancelled and failed requests preserve the last completed action",
  );

  await select("DELAY_CASE");
  await panel
    .locator(".rf-translation")
    .filter({ hasText: "queued" })
    .waitFor();
  await button(panel, "保持浮窗").click();
  const older = panel;
  const newer = "稍后发起的翻译。";
  await select(newer, "translate", older);
  await done(panel, "Answer-English");
  await button(panel, "保持浮窗").click();
  slow.resolve();
  await button(older, "追问").waitFor();
  const afterSlow = requests.length;
  await dismiss(panel);
  await recall();
  await until(
    async () => (await api(panel, "interactionGet"))?.source === "last-result",
    "Reopened newer card",
  );
  assert.equal((await api(panel, "interactionGet")).text, newer);
  await done(panel, "Answer-English");
  assert.equal(requests.length, afterSlow);
  await button(older, "收起浮窗").click();
  await until(() => panels().length === 1, "Previous pinned panel closed");
  console.log(
    "A delayed result in a different pinned window cannot replace a more recent successful action",
  );

  // Manually typed text has no selection token. Both the result and the
  // optional vocabulary request should use the effective language.
  await change((c) => {
    c.noteSuggestion.enabled = true;
  });
  await app.evaluate(() =>
    globalThis.__readfinchTest.shortcut("input", "settings"),
  );
  const passage = "下午三点开会，请记得带上电脑。";
  const start = requests.length;
  await field(panel, "原文").fill(passage);
  await field(panel, "原文").press("Enter");
  await done(panel, "Answer-English");
  await until(() => requests.length >= start + 2, "Missing vocabulary request");
  const recommendation = requests
    .slice(start)
    .find((messages) =>
      messages[0].content.startsWith("Suggest vocabulary notes"),
    );
  assert.ok(recommendation);
  const recommendationBody = JSON.parse(recommendation[1].content);
  assert.equal(recommendationBody.targetLanguage, "English");
  assert.equal(recommendationBody.passage, passage);
  await dismiss(panel);
  await recall();
  await done(panel, "Answer-English");
  assert.equal((await api(panel, "interactionGet")).text, passage);
  assert.equal(requests.length, start + 2);
  console.log(
    "Typed translation and suggestions share the switched target, and neither is repeated on reopen",
  );

  await change((c) => {
    c.noteSuggestion.enabled = false;
    c.actions.find((a) => a.id === "translate").providerId = "mt";
    c.defaults.secondaryLanguage = "日本語";
  });
  await select("这段使用纯翻译服务。");
  await done(panel, "MT-ja");
  assert.equal(requests.at(-1).tl, "ja");
  assert.equal(requests.at(-1).sl, "zh");
  assert.equal(await field(panel, "目标语言").inputValue(), "日本語");
  await change((c) => {
    c.defaults.secondaryLanguage = "zh-TW";
  });
  await until(
    async () => (await secondary.inputValue()) === "",
    "Equivalent languages should disable switching",
  );
  assert.equal(
    (await api(main, "snapshot")).config.defaults.secondaryLanguage,
    "zh-TW",
  );
  await select("同一语言的不同区域。");
  await done(panel, "MT-zh-CN");
  await change((c) => {
    c.defaults.secondaryLanguage = null;
  });
  await select("不自动切换。");
  await done(panel, "MT-zh-CN");
  assert.equal(await panel.locator(".auto-language").count(), 0);
  await change((c) => {
    c.defaults.sourceLanguage = "English";
    c.defaults.targetLanguage = "English";
    c.defaults.secondaryLanguage = "简体中文";
  });
  await select("manual source");
  await done(panel, "MT-zh-CN");
  assert.equal(requests.at(-1).sl, "en");
  await panel.getByText("自动切换", { exact: true }).waitFor();
  await change((c) => {
    c.defaults.sourceLanguage = "auto";
  });
  await select("How are you?");
  await done(panel, "MT-zh-CN");
  assert.equal(requests.at(-1).sl, "en");
  await button(panel, "保持浮窗").click();
  const pinnedId = (await api(panel, "interactionGet")).id;
  const afterPin = requests.length;
  await recall();
  assert.equal((await api(panel, "interactionGet")).id, pinnedId);
  assert.equal(panels().length, 1);
  assert.equal(requests.length, afterPin);
  await button(panel, "取消置顶").click();
  await dismiss(panel);
  console.log(
    "Custom secondary, disabled switching, fixed source, translation-only service, and visible pinned result passed",
  );

  const png = await readFile("tests/fixtures/bilingual-light.png");
  await app.evaluate(
    (_, dataUrl) => globalThis.__readfinchTest.image(dataUrl, "image"),
    "data:image/png;base64," + png.toString("base64"),
  );
  await panel.waitForFunction(() =>
    document.querySelector(".source-editor")?.value.includes("Small steps"),
  );
  await button(panel, "重新识别").waitFor();
  const recognized = await field(panel, "原文").inputValue();
  await dismiss(panel);
  await recall();
  await panel.getByRole("heading", { name: "上次识别结果" }).waitFor();
  const ocr = await api(panel, "interactionGet");
  assert.equal(ocr.text, recognized);
  assert.equal(ocr.capture, undefined);
  assert.doesNotMatch(JSON.stringify(ocr), /data:image|sensitive-token/);
  assert.equal(requests.length, afterPin);
  await dismiss(panel);
  // Recall is a lookup, not a submission or a decision to discard a draft.
  const input = () =>
    app.evaluate(() =>
      globalThis.__readfinchTest.shortcut("input", "settings"),
    );
  await input();
  const draft = field(panel, "原文");
  await draft.fill("unsubmitted text");
  await draft.evaluate((el) => el.setSelectionRange(2, 7));
  await recall();
  await until(() => panels().length === 2, "Recall must keep the input window");
  const recalled = panels().find((p) => p !== panel);
  await recalled.getByRole("heading", { name: "上次识别结果" }).waitFor();
  assert.equal(
    await recalled.locator(".rf-source-text").textContent(),
    recognized,
  );
  assert.ok(!(await api(recalled, "interactionGet")).capture);
  await dismiss(recalled);
  await main.waitForTimeout(950);
  await input();
  await until(() => panels().length === 1, "Temporary result window released");
  assert.equal(await draft.inputValue(), "unsubmitted text");
  assert.deepEqual(
    await draft.evaluate((el) => [el.selectionStart, el.selectionEnd]),
    [2, 7],
  );
  assert.equal(requests.length, afterPin);
  await dismiss(panel);
  console.log("Recall leaves an unsubmitted draft and its selection intact");
  await api(main, "clearCache");
  await recall();
  await panel.getByText("本次启动后还没有可恢复的结果。").waitFor();
  assert.equal(requests.length, afterPin);
  assert.equal(
    (await api(main, "notesList", { search: "", notebook: "", offset: 0 }))
      .total,
    1,
  );
  assert.doesNotMatch(
    await readFile(path.join(dir, "config.json"), "utf8"),
    /请检查一下 PDF|Answer-English|sensitive-token/,
  );
  assert.deepEqual(errors, []);
  console.log(
    "Real local OCR restores text only. Clearing the cache forgets the result and preserves saved notes",
  );
} catch (e) {
  console.error({ errors, count: requests.length });
  if (panel && !panel.isClosed()) {
    console.error((await panel.locator("body").innerText()).slice(-700));
    await panel
      .screenshot({ path: path.join(dir, "failure.png") })
      .catch(() => {});
  }
  throw e;
} finally {
  slow.resolve();
  await app?.close();
  server.closeAllConnections();
  server.close();
}
