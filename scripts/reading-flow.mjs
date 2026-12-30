// Exercise real renderer + IPC paths with synthetic selections, a clean profile and a loopback API.
import { _electron as electron } from "playwright";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const dir = path.resolve(".local/reading-flow-" + Date.now());
await mkdir(dir, { recursive: true });
console.log(dir);
const calls = [];
const translations = [];
const errors = [];
const word = "Blossom";
const passage = "Blossom is a sign of spring. A flower opens.";
const dictionary = (term) => ({
  词条: term,
  音标: null,
  词性: "noun",
  释义: "花朵",
  句子: passage,
  句中词形: null,
  句子翻译: null,
  记忆技巧: null,
  难度: "B1",
});
const server = createServer(async (req, res) => {
  if (req.method === "GET") {
    const q = new URL(req.url, "http://localhost").searchParams.get("q");
    translations.push(q);
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify([[["纯翻译结果", q]]]));
    return;
  }
  let raw = "";
  for await (const part of req) raw += part;
  const body = JSON.parse(raw);
  const system = body.messages[0].content;
  const chat = system.startsWith("Answer the reader");
  const suggestion = system.startsWith("Suggest vocabulary notes");
  const question = body.messages.at(-1).content;
  calls.push(body);
  if (chat && Array.isArray(question)) {
    res.writeHead(400).end("Image refused");
    return;
  }
  if (chat && question === "wait for me") {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write('data: {"choices":[{"delta":{"content":"partial answer"}}]}\n\n');
    return;
  }
  const result = chat
    ? "Answer " + question
    : suggestion
      ? JSON.stringify({
          notes: [word, "flower"].map((term) => ({
            term,
            summary: "释义",
            result: dictionary(term),
          })),
        })
      : body.response_format?.json_schema.schema.required.includes("说明")
        ? JSON.stringify({ 说明: "双语" })
        : body.response_format
          ? JSON.stringify(dictionary(word))
          : "花开是春天的信号。";
  res.writeHead(200, { "content-type": "text/event-stream" });
  for (const delta of [
    { reasoning_content: "PRIVATE_THINKING" },
    { content: result },
  ]) {
    res.write("data: " + JSON.stringify({ choices: [{ delta }] }) + "\n\n");
  }
  res.end("data: [DONE]\n\n");
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const env = { ...process.env, READFINCH_TEST_HOOKS: "1" };
delete env.ELECTRON_RUN_AS_NODE;
const api = (page, method, arg) =>
  page.evaluate(({ method, arg }) => window.readfinch.call(method, arg), {
    method,
    arg,
  });
const btn = (page, name) => page.getByRole("button", { name, exact: true });
const chats = () =>
  calls.filter((c) => c.messages[0].content.startsWith("Answer the reader"));
let app, panel, main;
async function run(text, actionId) {
  await app.evaluate((_, text) => {
    globalThis.__readfinchTest.select({
      token: crypto.randomUUID(),
      text,
      app: "Reader",
      x: 400,
      y: 150,
      canReplace: false,
    });
  }, text);
  await api(main, "selectionOpen", { actionId });
  for (let i = 0; i < 100 && !panel; i++) {
    panel = app
      .windows()
      .find((w) => !w.isClosed() && w.url().includes("mode=panel"));
    if (!panel) await main.waitForTimeout(50);
  }
  assert.ok(panel);
  panel.setDefaultTimeout(8000);
  await panel.locator(".rf-source-text").filter({ hasText: text }).waitFor();
  await btn(panel, "追问").waitFor();
}
try {
  app = await electron.launch({
    args: [".", "--data-dir=" + dir, "--settings"],
    env,
  });
  app.on("window", (page) =>
    page.on("pageerror", (e) => errors.push(e.message)),
  );
  main = await app.firstWindow();
  main.setDefaultTimeout(8000);
  const { config, revision } = await api(main, "snapshot");
  config.appearance.language = "zh-CN";
  config.appearance.theme = "light";
  config.noteSuggestion.enabled = true;
  config.defaults.targetLanguage = "简体中文";
  config.defaults.secondaryLanguage = "English";
  config.shortcuts.lastResult = "Control+Alt+Shift+F3";
  const p = config.providers[0];
  Object.assign(p, {
    endpoint: "http://127.0.0.1:" + server.address().port + "/v1",
    name: "阅读模型",
    model: "test-text",
    requiresKey: false,
  });
  config.providers.push({
    ...p,
    id: "photo",
    name: "看图模型",
    model: "test-vision",
    modelKind: "vision",
  });
  config.providers.push({
    ...p,
    id: "machine",
    name: "纯翻译",
    model: "",
    preset: "google-translate",
  });
  config.actions.push({
    ...config.actions.find((a) => a.id === "dictionary"),
    id: "voice-test",
    name: "双语朗读",
    shortcut: "",
    pinned: false,
    outputSchema: [
      {
        id: "summary",
        name: "说明",
        type: "string",
        source: "model",
        description: "",
      },
    ],
    sample: undefined,
    noteTitleField: undefined,
    layout:
      '<button data-speak="First" data-speak-lang="en" data-speak-autoplay>First</button><button data-speak="第二" data-speak-lang="zh-CN" data-speak-autoplay>第二</button>',
  });
  await api(main, "saveConfig", { config, revision });
  const search = main.getByRole("combobox", { name: "搜索设置" });
  await search.waitFor();
  await main.keyboard.press(
    process.platform === "darwin" ? "Meta+k" : "Control+k",
  );
  assert.equal(
    await search.evaluate((e) => document.activeElement === e),
    true,
  );
  await search.fill("shortcuts");
  const options = main.locator(".settings-search-results [role=option]");
  const shortcutCount = await options.count();
  for (const label of [
    "打开上次结果",
    "截图翻译",
    "反向翻译或返回原译文",
    "双语朗读",
  ])
    await options.filter({ hasText: label }).first().waitFor();
  await main.screenshot({ path: path.join(dir, "search.png") });
  await search.press("ArrowDown");
  await search.press("Enter");
  await main.locator("#shortcut-input.setting-found").waitFor();
  assert.equal(
    shortcutCount,
    1 + (await main.locator('[id^="shortcut-"]').count()),
  );
  await search.fill(process.platform === "darwin" ? "⌘S" : "Ctrl+S");
  assert.match(
    await options.first().locator("kbd").innerText(),
    /^(⌘ |Ctrl\+)S$/,
  );
  await search.press("Enter");
  await main.locator("#shortcut-panel-save.setting-found").waitFor();
  await search.fill("proxy");
  await search.press("Enter");
  await main.locator(".provider-proxy.setting-found").waitFor();
  await search.fill("看图模型");
  await search.press("Enter");
  await main
    .locator('.provider-select[aria-current="true"]')
    .filter({ hasText: "看图模型" })
    .waitFor();
  for (const [label, target] of [
    ["界面语言", "#interface-language"],
    ["第二语言", "#secondaryLanguage"],
    ["打开上次结果", "#shortcut-lastResult"],
    ["自动显示划词工具栏", "#toolbar-settings"],
    ["API key", ".provider-key-field"],
    ["请求超时", "#provider-timeout"],
    ["语速", "#tts-rate"],
    ["识别测试", "#ocr-test"],
    ["输出 Schema", ".output-fields"],
    ["字段映射", "#cmd-notes"],
    ["双语朗读", ".command-tabs"],
    ["导入配置", "#import-config"],
    ["搜索笔记", ".notebook-search"],
    ["故障诊断", ".about-diagnostics"],
  ]) {
    await search.fill(label);
    await search.press("Enter");
    await main.locator(target + ".setting-found").waitFor({ timeout: 1800 });
  }
  await search.fill("工具栏位置");
  await search.press("Enter");
  await main.locator("#toolbar-position.setting-found").waitFor();
  for (const position of ["above", "below"]) {
    await main.getByLabel("工具栏位置", { exact: true }).selectOption(position);
    // Await the debounced write to the main process before creating the toolbar.
    let savedPosition;
    for (
      let attempt = 0;
      attempt < 100 && savedPosition !== position;
      attempt++
    ) {
      await main.waitForTimeout(40);
      savedPosition = (await api(main, "snapshot")).config.selection
        .toolbarPosition;
    }
    assert.equal(savedPosition, position);
    const anchor = await app.evaluate(({ screen }) => {
      const area = screen.getPrimaryDisplay().workArea;
      const point = {
        x: area.x + Math.round(area.width / 2),
        y: area.y + Math.round(area.height / 2),
      };
      globalThis.__readfinchTest.pointer(point);
      globalThis.__readfinchTest.select(
        {
          ...point,
          token: crypto.randomUUID(),
          app: "Reader",
          text: "Selected text",
          canReplace: false,
        },
        point,
      );
      return point;
    });
    let frame;
    for (let attempt = 0; attempt < 100; attempt++) {
      frame = await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()
          .find(
            (w) =>
              w.isVisible() && w.webContents.getURL().includes("mode=pill"),
          )
          ?.getBounds(),
      );
      if (
        frame &&
        (position === "above" ? frame.y < anchor.y : frame.y > anchor.y)
      )
        break;
      await main.waitForTimeout(30);
    }
    assert.ok(frame, "Visible selection toolbar");
    const gap =
      position === "above"
        ? anchor.y - frame.y - frame.height
        : frame.y - anchor.y;
    assert.ok(
      Math.abs(gap - 16) <= 3,
      JSON.stringify({ position, anchor, frame, gap }),
    );
    assert.ok(Math.abs(frame.x + frame.width / 2 - anchor.x) <= 3);
  }
  console.log("Settings search and placement passed");
  await run(word, "dictionary");
  assert.equal(chats().length, 0);
  await btn(panel, "保存到本地笔记库").click();
  await btn(panel, "创建并保存").click();
  await btn(panel, "在笔记库中查看").waitFor();
  await run("ＢＬＯＳＳＯＭ", "dictionary");
  await btn(panel, "在笔记库中查看").waitFor();
  assert.equal(await btn(panel, "保存到本地笔记库").count(), 0);
  const list = () =>
    api(main, "notesList", { search: "", notebook: "", offset: 0 });
  assert.equal((await list()).total, 1);
  await btn(panel, "追问").click();
  const box = panel.getByLabel("输入追问", { exact: true });
  await box.fill("拼音");
  await box.dispatchEvent("keydown", {
    key: "Enter",
    isComposing: true,
    bubbles: true,
  });
  assert.equal(await box.inputValue(), "拼音");
  assert.equal(chats().length, 0);
  await box.fill("verb?");
  await box.press("Enter");
  await panel.getByText("Answer verb?", { exact: true }).waitFor();
  assert.equal(chats()[0].response_format, undefined);
  assert.ok(chats()[0].messages[2].content.includes("花朵"));
  await run(passage, "translate");
  assert.equal(await box.isVisible(), false);
  const recommendations = panel.getByRole("region", { name: "猜你想存" });
  await recommendations.getByRole("checkbox", { name: word }).waitFor();
  assert.ok(
    await recommendations.getByRole("checkbox", { name: word }).isDisabled(),
  );
  assert.ok(
    await recommendations.getByRole("checkbox", { name: "flower" }).isChecked(),
  );
  await btn(panel, "追问").click();
  await box.fill("why?");
  await box.press("Shift+Enter");
  assert.equal(await box.inputValue(), "why?\n");
  await box.press("Enter");
  await panel.getByText("Answer why?", { exact: true }).waitFor();
  assert.equal(chats()[1].messages.length, 4);
  await box.fill("again");
  await btn(panel, "发送追问").click();
  await panel.getByText("Answer again", { exact: true }).waitFor();
  const conversation = chats()[2].messages;
  assert.deepEqual(
    conversation.map((m) => m.role),
    ["system", "user", "assistant", "user", "assistant", "user"],
  );
  assert.equal(JSON.parse(conversation[1].content).source, passage);
  assert.equal(conversation[2].content, "花开是春天的信号。");
  assert.equal(conversation[4].content, "Answer why?");
  assert.ok(!JSON.stringify(conversation).includes("PRIVATE_THINKING"));
  await panel.screenshot({ path: path.join(dir, "questions.png") });
  await box.fill("wait for me");
  await box.press("Enter");
  await panel.getByText("partial answer", { exact: true }).waitFor();
  await btn(panel, "停止追问").click();
  await panel.getByText("已停止", { exact: true }).waitFor();
  await panel.getByLabel("追问提供商").selectOption("photo");
  await box.evaluate(async (input) => {
    const canvas = document.createElement("canvas");
    canvas.width = 2100;
    canvas.height = 100;
    const file = new File(
      [await new Promise((resolve) => canvas.toBlob(resolve))],
      "sample.png",
      { type: "image/png" },
    );
    const data = new DataTransfer();
    data.items.add(file);
    input.dispatchEvent(
      new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: data,
      }),
    );
  });
  await btn(panel, "移除图片 1").waitFor();
  const image = panel.locator(".follow-up-images img");
  await image.evaluate((img) => img.decode());
  assert.equal(await image.evaluate((img) => img.naturalWidth), 1568);
  // Exercise the actual attachment decoder and IPC with a synthetic file.
  const filePath = path.join(dir, "sample.webp");
  const dataUrl = await image.evaluate((img) => img.src);
  await writeFile(filePath, Buffer.from(dataUrl.split(",")[1], "base64"));
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [filePath],
    });
  }, filePath);
  await btn(panel, "添加图片").click();
  await btn(panel, "移除图片 2").waitFor();
  async function dropPicture() {
    await box.evaluate(async (input) => {
      const file = new File(
        [
          await new Promise((resolve) =>
            document.createElement("canvas").toBlob(resolve, "image/jpeg"),
          ),
        ],
        "sample.jpg",
        { type: "image/jpeg" },
      );
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(file);
      input.dispatchEvent(
        new DragEvent("drop", {
          bubbles: true,
          cancelable: true,
          dataTransfer,
        }),
      );
    });
  }
  await dropPicture();
  await btn(panel, "移除图片 3").waitFor();
  await dropPicture();
  await panel.getByText("每次最多添加 3 张图片。", { exact: true }).waitFor();
  assert.equal(await image.count(), 3);
  await btn(panel, "移除图片 2").click();
  await btn(panel, "移除图片 2").click();
  assert.equal(await image.count(), 1);
  assert.equal(
    await panel.locator(".follow-up-compose [role=alert]").count(),
    0,
  );
  await box.fill("what is in this?");
  await panel.getByLabel("追问提供商").selectOption(p.id);
  assert.ok(await btn(panel, "发送追问").isDisabled());
  await panel.getByLabel("追问提供商").selectOption("photo");
  await box.press("Enter");
  await btn(panel, "不带图片重试").waitFor();
  assert.equal(chats().at(-1).model, "test-vision");
  assert.ok(
    chats()
      .at(-1)
      .messages.at(-1)
      .content[1].image_url.url.startsWith("data:image/webp;base64,"),
  );
  await btn(panel, "不带图片重试").click();
  await panel.getByText("Answer what is in this?", { exact: true }).waitFor();
  assert.ok(!JSON.stringify(chats().at(-1)).includes("partial answer"));
  assert.ok(!JSON.stringify(chats().at(-1)).includes("image_url"));
  await btn(panel, "清空追问").click();
  await panel.locator(".follow-up-turn").waitFor({ state: "detached" });
  assert.equal(
    await panel.locator(".rf-translation").innerText(),
    "花开是春天的信号。",
  );
  await btn(recommendations, "保存").click();
  await btn(recommendations, "已保存").waitFor();
  assert.equal((await list()).total, 2);
  console.log(
    "Follow-ups, cancellation, image retry, saved lookups and suggestion deduplication passed",
  );
  await btn(panel, "编辑后保存").click();
  const edit = panel.getByRole("dialog", { name: "编辑后保存" });
  await edit.getByLabel("译文").fill("自定义的译文");
  await edit.getByLabel("原文").fill("Edited source");
  await btn(edit, "创建并保存").click();
  await btn(panel, "在笔记库中查看").waitFor();
  assert.equal(
    await panel.locator(".rf-translation").innerText(),
    "花开是春天的信号。",
  );
  const added = (await list()).notes.find((n) => n.source === "Edited source");
  assert.equal(
    (await api(main, "noteGet", { id: added.id })).result,
    "自定义的译文",
  );
  await api(main, "noteDelete", { id: added.id });
  await btn(panel, "编辑后保存").waitFor();
  const blossom = (await list()).notes.find((n) => n.source === word);
  await api(main, "noteDelete", { id: blossom.id });
  await run(word, "dictionary");
  await btn(panel, "编辑后保存").click();
  await edit.getByLabel("释义").press("Escape");
  await edit.waitFor({ state: "detached" });
  assert.ok(await panel.isVisible("body"));
  await btn(panel, "编辑后保存").click();
  await edit.getByLabel("释义").fill("花；开花");
  await panel.screenshot({ path: path.join(dir, "edit.png") });
  await btn(edit, "保存").click();
  await btn(panel, "在笔记库中查看").waitFor();
  const updated = (await list()).notes.find((n) => n.source === word);
  assert.equal(
    JSON.parse((await api(main, "noteGet", { id: updated.id })).result).释义,
    "花；开花",
  );
  console.log(
    "Editing, cancelling, deleting and refreshing saved state passed",
  );
  // Keep the isolated app silent and finish each utterance under test control.
  await panel.evaluate(() => {
    window.__spoken = [];
    window.SpeechSynthesisUtterance = class {
      constructor(text) {
        this.text = text;
      }
    };
    speechSynthesis.getVoices = () =>
      ["en", "zh-CN"].map((lang) => ({
        voiceURI: lang,
        name: lang,
        lang,
        localService: true,
      }));
    speechSynthesis.speak = (u) => {
      window.__spoken.push({ text: u.text, lang: u.lang });
      window.__utterance = u;
    };
    speechSynthesis.cancel = () => {
      window.__utterance = null;
    };
    speechSynthesis.dispatchEvent(new Event("voiceschanged"));
  });
  await panel
    .getByLabel("选择语言朗读", { exact: true })
    .first()
    .selectOption("zh-CN");
  await panel.waitForFunction(() => window.__spoken.length === 1);
  assert.deepEqual(await panel.evaluate(() => window.__spoken[0]), {
    text: word,
    lang: "zh-CN",
  });
  await panel.evaluate(() => window.__utterance.onend());
  await run("Read this", "voice-test");
  await panel.waitForFunction(() => window.__spoken.length === 2);
  await panel.evaluate(() => window.__utterance.onend());
  await panel.waitForFunction(() => window.__spoken.length === 3);
  assert.deepEqual(await panel.evaluate(() => window.__spoken.slice(1)), [
    { text: "First", lang: "en" },
    { text: "第二", lang: "zh-CN" },
  ]);
  await panel.evaluate(() => window.__utterance.onend());
  await run("Read and stop", "voice-test");
  await panel.waitForFunction(() => window.__spoken.length === 4);
  await btn(panel, "First").click();
  await panel.waitForFunction(() => window.__utterance === null);
  await btn(panel, "追问").click();
  await box.fill("explain");
  await box.press("Enter");
  await panel.getByText("Answer explain", { exact: true }).waitFor();
  assert.equal(
    JSON.parse(chats().at(-1).messages[1].content).command,
    "双语朗读",
  );
  assert.equal(await panel.evaluate(() => window.__spoken.length), 4);
  assert.deepEqual((await api(main, "snapshot")).config.tts, config.tts);
  console.log(
    "One-off language, sequential autoplay, manual stop and a custom command passed",
  );
  const callsBeforeRestore = calls.length;
  await api(panel, "window", { command: "dismiss" });
  await app.evaluate(() =>
    globalThis.__readfinchTest.shortcut("lastResult", "settings"),
  );
  const restored = await api(panel, "interactionGet");
  assert.equal(restored.source, "last-result");
  assert.equal(restored.restored.card.action.id, "voice-test");
  await panel
    .getByText("Answer explain", { exact: true })
    .waitFor({ state: "detached" });
  await btn(panel, "First").waitFor();
  await panel.waitForTimeout(200);
  assert.equal(await panel.evaluate(() => window.__spoken.length), 4);
  assert.equal(calls.length, callsBeforeRestore);
  assert.equal(await panel.locator(".follow-up-turn").count(), 0);
  console.log(
    "Reopened the custom result without autoplay, chat history or another model request",
  );
  const pairText = "Compare this text.";
  await run(pairText, "translate");
  await btn(panel, "追问").click();
  await box.fill("original only");
  await box.press("Enter");
  await panel.getByText("Answer original only", { exact: true }).waitFor();
  async function compare(id) {
    await btn(panel, "对比模型").click();
    const dialog = panel.getByRole("dialog", { name: "对比模型" });
    await dialog.getByLabel("对比提供商").selectOption(id);
    const opened = app.waitForEvent("window", { timeout: 8000 });
    await btn(dialog, "并排对比").click();
    const other = await opened;
    other.setDefaultTimeout(8000);
    await btn(other, "追问").waitFor();
    await btn(other, "取消置顶").waitFor();
    await btn(panel, "取消置顶").waitFor();
    assert.equal(await other.getByLabel("文字提供商").inputValue(), id);
    assert.ok(
      await panel
        .getByText("Answer original only", { exact: true })
        .isVisible(),
    );
    assert.equal(await other.locator(".follow-up-turn").count(), 0);
    assert.equal(await other.locator(".rf-source-text").innerText(), pairText);
    const positions = await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .filter(
          (w) => w.isVisible() && w.webContents.getURL().includes("mode=panel"),
        )
        .map((w) => w.getBounds()),
    );
    assert.equal(positions.length, 2);
    const [l, r] = positions.sort((a, b) => a.x - b.x || a.y - b.y);
    assert.ok(l.x + l.width <= r.x || l.y + l.height <= r.y);
    return other;
  }
  const mt = await compare("machine");
  assert.deepEqual(translations, [pairText]);
  assert.equal(await mt.locator(".rf-translation").innerText(), "纯翻译结果");
  await btn(mt, "追问").click();
  assert.equal(await mt.getByLabel("追问提供商").inputValue(), p.id);
  await mt.getByLabel("输入追问").fill("from machine");
  await mt.getByLabel("输入追问").press("Enter");
  await mt.getByText("Answer from machine", { exact: true }).waitFor();
  assert.equal(chats().at(-1).messages[2].content, "纯翻译结果");
  assert.equal(chats().at(-1).messages.length, 4);
  assert.equal(chats().at(-1).model, "test-text");
  await btn(mt, "收起浮窗").click();
  await mt.locator(".follow-up-turn").waitFor({ state: "detached" });
  assert.equal(
    await app.evaluate(
      ({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().filter(
          (w) => w.isVisible() && w.webContents.getURL().includes("mode=panel"),
        ).length,
    ),
    1,
  );
  await btn(panel, "对比模型").click();
  await panel.getByLabel("对比提供商").selectOption("photo");
  await btn(panel, "并排对比").click();
  await mt
    .locator(".rf-translation")
    .filter({ hasText: "花开是春天的信号。" })
    .waitFor();
  await btn(mt, "追问").waitFor();
  assert.equal(await mt.getByLabel("文字提供商").inputValue(), "photo");
  assert.equal(await mt.locator(".follow-up-turn").count(), 0);
  assert.ok(
    calls.some(
      (c) =>
        c.model === "test-vision" &&
        JSON.stringify(c).includes(pairText) &&
        !JSON.stringify(c).includes("original only"),
    ),
  );
  assert.equal(
    (await api(main, "snapshot")).config.actions.find(
      (a) => a.id === "translate",
    ).providerId,
    config.actions.find((a) => a.id === "translate").providerId,
  );
  console.log(
    "Side by side, independent chat, translation-only fallback and unchanged settings passed",
  );
  const chatCount = chats().length;
  await btn(panel, "编辑原文").click();
  await panel.getByLabel("原文", { exact: true }).fill("Different sentence");
  await panel
    .getByText("原文已修改，请重新生成结果。", { exact: true })
    .waitFor();
  assert.equal(await btn(panel, "追问").count(), 0);
  assert.equal(await btn(panel, "保存到本地笔记库").count(), 0);
  assert.equal(await btn(panel, "对比模型").count(), 0);
  assert.equal(await btn(panel, "编辑后保存").count(), 0);
  assert.equal(chats().length, chatCount);
  const current = await api(main, "snapshot");
  current.config.appearance.language = "en";
  current.config.appearance.theme = "dark";
  await api(main, "saveConfig", {
    config: current.config,
    revision: current.revision,
  });
  const englishSearch = main.getByRole("combobox", { name: "Search settings" });
  await englishSearch.fill("工具栏位置");
  await englishSearch.press("Enter");
  await main.locator("#toolbar-position.setting-found").waitFor();
  await btn(mt, "Ask follow-up").click();
  await mt.getByLabel("Follow-up question").fill("Why this wording?");
  await mt.waitForFunction(
    () => document.documentElement.dataset.theme === "dark",
  );
  await mt.screenshot({ path: path.join(dir, "questions-dark.png") });
  assert.equal(
    await mt.evaluate(
      () =>
        document.querySelector(".panel-scroll").scrollWidth <=
        document.querySelector(".panel-scroll").clientWidth + 1,
    ),
    true,
  );
  console.log(
    "Changing source blocks stale actions, IME Enter, English and dark theme passed",
  );
  assert.deepEqual(errors, []);
} catch (error) {
  for (const [name, page] of [
    ["main", main],
    ["panel", panel],
  ])
    if (page && !page.isClosed()) {
      console.error(
        name,
        (await page.locator("body").innerText()).slice(-1000),
      );
      await page
        .screenshot({ path: path.join(dir, name + "-failure.png") })
        .catch(() => {});
    }
  console.error(errors);
  throw error;
} finally {
  await app?.close();
  server.closeAllConnections();
  server.close();
}
