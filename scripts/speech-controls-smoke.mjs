// Run with node --import tsx scripts/speech-controls-smoke.mjs after npm run build.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { _electron as electron } from "playwright";
import { capturePanel } from "./capture-panel.mjs";
import { waitForConfig } from "./wait-for-config.mjs";
import { defaultConfig } from "../src/shared/config.ts";
import { LocalNotes } from "../src/core/local-notes.ts";

const dir = path.resolve(".local/speech-controls-" + Date.now());
await mkdir(dir, { recursive: true });
console.log(dir);
const phrase = "ReadFinch";
let translation = phrase;
const speech = [];
const errors = [];
let translations = 0;
let detections = 0;
let rejectSpeech = false;
const server = createServer(async (req, res) => {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  if (req.url === "/v1/audio/speech") {
    if (rejectSpeech) {
      res.writeHead(400).end();
      return;
    }
    // Keep each request pending until the reader cancels it. No sound is played.
    const { input, voice } = JSON.parse(raw);
    const entry = { input, voice, cancelled: false };
    speech.push(entry);
    res.on("close", () => {
      entry.cancelled = !res.writableEnded;
    });
    return;
  }
  const { messages } = JSON.parse(raw);
  if (messages[0].content.startsWith("Identify the language")) {
    detections++;
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content: "zh-TW" } }] }));
    return;
  }
  translations++;
  res.writeHead(200, { "content-type": "text/event-stream" });
  res.end(
    `data: ${JSON.stringify({ choices: [{ delta: { content: translation } }] })}\n\ndata: [DONE]\n\n`,
  );
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const config = defaultConfig();
config.appearance.language = "zh-CN";
config.selection.automatic = false;
config.defaults.sourceLanguage = "English";
config.defaults.targetLanguage = "简体中文";
config.noteSuggestion.enabled = false;
for (const key in config.shortcuts) config.shortcuts[key] = "";
for (const action of config.actions) action.shortcut = "";
config.actions.push({
  ...config.actions.find((a) => a.id === "dictionary"),
  id: "bilingual",
  name: "双语",
  pinned: false,
  layout:
    '<button data-speak="ReadFinch" data-speak-lang="en" title="Listen in English">English</button>' +
    '<button data-speak="ReadFinch" data-speak-lang="zh-CN">中文</button>' +
    '<button data-speak="">♪</button>' +
    "<p><button data-speak>Pronounce supercalifragilisticexpialidocious in British English</button></p>" +
    `<p><span data-speak data-marks='[{"text":"bloom"}]'>Flowers bloom in spring.</span></p>` +
    '<span data-speak data-marks="[]" data-original="First blossom"></span>',
});
Object.assign(config.providers[0], {
  model: "test-translate",
  endpoint: "http://127.0.0.1:" + server.address().port + "/v1",
  requiresKey: false,
});
config.providers.push({
  ...config.providers[0],
  id: "speech-fixture",
  model: "tts-fixture",
  modelKind: "speech",
  name: "Reading fixture",
});
config.tts.onlineProviderId = "speech-fixture";
config.tts.defaultVoice = "api:alloy";
config.tts.languageVoices = {
  en: "api:alloy",
  zh: "api:nova",
  "zh-TW": "api:onyx",
};
config.tts.volume = -100;
await writeFile(path.join(dir, "config.json"), JSON.stringify(config));
const notes = new LocalNotes(path.join(dir, "local-notes.sqlite"));
const [noteId] = notes.saveMany([
  {
    notebook: "Reading",
    actionId: "dictionary",
    actionName: "词典",
    source: phrase,
    format: "dictionary",
    result: JSON.stringify({
      term: phrase,
      definition: "a bird at dawn ".repeat(1000),
    }),
    sourceApp: "Reader",
    model: "Fixture",
    targetLanguage: "English",
  },
]);
notes.close();
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
let app, panel;
const until = async (condition, message) => {
  for (let i = 0; i < 150; i++) {
    if (condition()) return;
    await delay(30);
  }
  assert.fail(message);
};
try {
  app = await electron.launch({
    args: [".", "--settings", "--data-dir=" + dir],
    env,
  });
  app.on("window", (page) =>
    page.on("pageerror", (error) => errors.push(error.message)),
  );
  const main = await app.firstWindow();
  await main.locator(".settings-content").waitFor();
  await main.evaluate(() =>
    window.readfinch.call("panelOpen", {
      source: "empty",
      actionId: "translate",
    }),
  );
  panel =
    app.windows().find((win) => win.url().includes("mode=panel")) ??
    (await app.waitForEvent("window", (win) =>
      win.url().includes("mode=panel"),
    ));
  panel.setDefaultTimeout(5000);
  const button = (area, name) =>
    area.getByRole("button", { name, exact: true });
  const source = panel.locator(".rf-source");
  const result = panel.locator(".rf-result");
  const editor = panel.getByLabel("原文", { exact: true });
  await editor.fill(phrase);
  await editor.press("Enter");
  await button(panel, "重新生成").waitFor();
  await button(panel, "展开原文").click();
  await button(source, "朗读").click();
  await until(() => speech.length === 1, "source speech request");
  assert.equal(speech[0].voice, "alloy");
  assert.equal(speech[0].input, phrase);
  assert.equal(
    await button(source, "停止朗读").getAttribute("aria-busy"),
    "true",
  );
  await capturePanel(app, panel, path.join(dir, "loading.png"));
  assert.equal(
    await button(panel, "停止朗读").count(),
    1,
    "Only the selected control should be active for identical text",
  );
  await button(result, "朗读").click();
  await until(
    () => speech.length === 2 && speech[0].cancelled,
    "switch to the target voice",
  );
  assert.equal(speech[1].voice, "nova");
  assert.equal(speech[1].input, phrase);
  await button(result, "停止朗读").click();
  await until(() => speech[1].cancelled, "stop target speech");
  console.log(
    "Identical source and result keep independent controls and language-specific voices",
  );
  await button(source, "朗读").click();
  await until(() => speech.length === 3, "reading before editing");
  await button(source, "编辑原文").click();
  await editor.fill("");
  await button(source, "停止朗读").click();
  await until(
    () => speech[2].cancelled,
    "stop reading after clearing the source",
  );
  assert.ok(await button(source, "朗读").isDisabled());
  console.log(
    "An empty draft still lets the reader stop the previous narration",
  );
  await editor.fill(phrase);
  await button(result, "朗读").click();
  await until(() => speech.length === 4, "reading before result becomes stale");
  await editor.fill("A different phrase");
  await until(
    () => speech[3].cancelled,
    "hidden controls cannot orphan a pending request",
  );
  console.log("Hiding a stale result cancels its unfinished speech request");

  rejectSpeech = true;
  const failure = panel.getByText(/语音服务不支持当前请求/);
  await editor.fill(phrase);
  await button(source, "朗读").click();
  await failure.waitFor();
  await editor.fill("Edited after speech failed");
  await failure.waitFor({ state: "detached" });
  await editor.fill(phrase);
  await button(result, "朗读").click();
  await failure.waitFor();
  await button(panel, "重新生成").click();
  await button(result, "朗读").waitFor();
  await failure.waitFor({ state: "detached" });
  await button(result, "朗读").click();
  await failure.waitFor();
  await panel.evaluate(() =>
    window.readfinch.call("window", { command: "dismiss" }),
  );
  await main.evaluate(() =>
    window.readfinch.call("panelOpen", {
      source: "empty",
      actionId: "translate",
    }),
  );
  await editor.fill("An unrelated request");
  await editor.press("Enter");
  await button(result, "朗读").waitFor();
  assert.equal(await failure.count(), 0);
  console.log(
    "A speech error belongs only to its original text, result and session",
  );
  const win = await app.browserWindow(panel);
  const back = button(main, "返回浮窗");
  const count = translations;
  const session = () =>
    panel.evaluate(
      async () => (await window.readfinch.call("interactionGet")).id,
    );
  const original = await session();
  await button(result, "朗读").click();
  await button(panel, "文本转语音").click();
  await back.waitFor();
  assert.equal(await win.evaluate((w) => w.isVisible()), false);
  const language = main.getByRole("combobox", {
    name: "朗读语言",
    exact: true,
  });
  const voice = main.getByRole("combobox", { name: "语言音色", exact: true });
  assert.equal(await language.inputValue(), "zh");
  assert.equal(await voice.inputValue(), "nova");
  await voice.click();
  await voice.fill("echo");
  await main.getByRole("option").filter({ hasText: "echo" }).first().click();
  const speed = main.getByRole("spinbutton", { name: "语速数值" });
  await speed.fill("15");
  await speed.press("Enter");
  await back.click();
  await back.waitFor({ state: "detached" });
  assert.equal(await win.evaluate((w) => w.isVisible()), true);
  assert.equal(await session(), original);
  assert.equal(
    await source.locator(".rf-source-text").innerText(),
    "An unrelated request",
  );
  assert.equal(
    (await main.evaluate(() => window.readfinch.call("snapshot"))).config.tts
      .rate,
    15,
  );
  await result.getByText(phrase, { exact: true }).waitFor();
  assert.equal(translations, count);
  await failure.waitFor({ state: "detached" });
  rejectSpeech = false;
  await button(result, "朗读").click();
  await until(() => speech.length === 5, "retry reading the same result");
  assert.equal(speech[4].voice, "echo");
  const saved = await main.evaluate(() => window.readfinch.call("snapshot"));
  assert.equal(saved.config.tts.languageVoices.en, "api:alloy");
  assert.equal(saved.config.tts.languageVoices.zh, "api:echo");
  await button(result, "停止朗读").click();
  await until(() => speech[4].cancelled, "stop the retry");
  console.log(
    "Speech settings save and return to the original panel without retranslating or replaying",
  );
  translation = "这是一份很长的译文。".repeat(400);
  rejectSpeech = true;
  await button(panel, "重新生成").click();
  await result.getByText(translation.slice(0, 30)).waitFor();
  await button(panel, "重新生成").waitFor();
  await button(source, "展开原文").click();
  await button(source, "朗读").click();
  await failure.waitFor();
  const visibleNotice = () =>
    panel.waitForFunction(() => {
      const notice = document
        .querySelector(".rf-notices .alert")
        ?.getBoundingClientRect();
      const footer = document
        .querySelector(".rf-footer")
        .getBoundingClientRect();
      const scroll = document
        .querySelector(".panel-scroll")
        .getBoundingClientRect();
      const reader = document
        .querySelector(".rf-source .rf-inline-tools")
        .getBoundingClientRect();
      return (
        notice &&
        reader.top > 0 &&
        notice.bottom <= footer.top &&
        notice.top >= scroll.bottom &&
        notice.top > reader.bottom
      );
    });
  await visibleNotice();
  await capturePanel(app, panel, path.join(dir, "long-error.png"));
  await button(panel, "关闭通知").click();
  await failure.waitFor({ state: "detached" });
  await app.evaluate(({ clipboard }) => {
    const busy = async () => {
      throw Error("Synthetic busy clipboard");
    };
    clipboard.writeText = busy;
    if (clipboard.writeText !== busy) throw Error("Cannot isolate clipboard");
  });
  await button(source, "复制原文").click();
  const copyFailure = panel.getByText("复制失败，请重试");
  await copyFailure.waitFor();
  await visibleNotice();
  await button(panel, "关闭通知").click();
  await copyFailure.waitFor({ state: "detached" });
  assert.equal(
    await result.locator(".rf-translation").innerText(),
    translation,
  );
  await panel.evaluate(() =>
    window.readfinch.call("window", { command: "dismiss" }),
  );
  rejectSpeech = false;
  const preview = (actionId) =>
    main.evaluate(
      (actionId) =>
        window.readfinch.call("settingsOpen", { tab: "actions", actionId }),
      actionId,
    );
  await preview("sentence");
  const card = main.locator(".layout-preview");
  const sentence = button(card, "朗读原句");
  const stop = button(card, "停止朗读");
  await sentence.click();
  await until(() => speech.length === 6, "sentence request");
  assert.equal(await stop.getAttribute("aria-busy"), "true");
  assert.equal(await stop.getAttribute("aria-pressed"), "true");
  await stop.press("Space");
  await until(() => speech[5].cancelled, "stop while preparing sentence");
  await sentence.focus();
  await main.keyboard.down("Enter");
  await until(() => speech.length === 7, "second sentence request");
  await main.keyboard.down("Enter");
  await main.keyboard.up("Enter");
  assert.equal(await stop.getAttribute("aria-busy"), "true");
  assert.equal(speech[6].cancelled, false);
  await preview("dictionary");
  await until(() => speech[6].cancelled, "leaving the sentence stops reading");
  console.log(
    "Sentence narration can be stopped while loading and ends on card change",
  );
  const word = button(card, "朗读");
  const example = button(card, "朗读例句");
  await word.focus();
  await main.keyboard.down("Enter");
  await until(() => speech.length === 8, "dictionary term request");
  await main.keyboard.down("Enter");
  await main.keyboard.up("Enter");
  assert.equal(await stop.getAttribute("data-speak-state"), "loading");
  assert.equal(await example.getAttribute("aria-pressed"), "false");
  await example.press("Enter");
  await until(
    () => speech.length === 9 && speech[7].cancelled,
    "switch to reading the example",
  );
  assert.equal(await word.getAttribute("aria-busy"), "false");
  assert.equal(await stop.evaluate((el) => el.matches(":focus")), true);
  await stop.press("Space");
  await until(() => speech[8].cancelled, "stop the example");
  await preview("bilingual");
  const english = button(card, "English");
  const chinese = button(card, "中文");
  await english.waitFor();
  await button(card, "320 px").click();
  for (const control of [english, chinese, card.getByText(/^Pronounce /)]) {
    assert.ok(
      await control.evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth &&
          el.scrollHeight <= el.clientHeight,
      ),
      "custom reading labels should fit even in a narrow card",
    );
  }
  await english.click();
  await until(() => speech.length === 10, "first language");
  await chinese.click();
  await until(
    () => speech.length === 11 && speech[9].cancelled,
    "switch the voice for identical words",
  );
  assert.deepEqual(
    speech.slice(9).map(({ input, voice }) => [input, voice]),
    [
      [phrase, "alloy"],
      [phrase, "echo"],
    ],
  );
  assert.equal(await english.getAttribute("title"), "Listen in English");
  assert.equal(await chinese.getAttribute("aria-pressed"), "true");
  assert.equal(await button(card, "朗读").isDisabled(), true);
  const highlight = card.getByText("bloom", { exact: true });
  await highlight.scrollIntoViewIfNeeded();
  const box = await highlight.boundingBox();
  const y = box.y + box.height / 2;
  await main.mouse.move(box.x + 1, y);
  await main.mouse.down();
  await main.mouse.move(box.x + box.width - 1, y, { steps: 8 });
  await main.mouse.up();
  const selection = () =>
    main.evaluate(() => document.getSelection()?.toString().trim());
  assert.match(await selection(), /loo/);
  await delay(420);
  assert.equal(speech.length, 11, "dragging text must not start reading");
  await highlight.dblclick();
  assert.equal(await selection(), "bloom");
  await delay(420);
  assert.equal(speech.length, 11, "selecting a word must not start reading");
  assert.equal(await chinese.getAttribute("aria-pressed"), "true");
  await main.evaluate(() => document.getSelection()?.removeAllRanges());
  await highlight.click();
  await until(
    () => speech.length === 12 && speech[10].cancelled,
    "read a marked phrase from its highlight",
  );
  assert.equal(speech[11].input, "Flowers bloom in spring.");
  const blossom = button(card, "First blossom");
  await main.keyboard.press("Tab");
  assert.ok(await blossom.evaluate((el) => el.matches(":focus")));
  await main.keyboard.down("Space");
  assert.equal(await blossom.getAttribute("aria-pressed"), "false");
  await main.keyboard.up("Space");
  await until(
    () => speech.length === 13 && speech[11].cancelled,
    "read a passage supplied as an annotation attribute",
  );
  assert.equal(speech[12].input, "First blossom");
  await blossom.press("Enter");
  await until(() => speech[12].cancelled, "stop reading with Enter");
  await main.keyboard.down("Space");
  await main.keyboard.press("Shift+Tab");
  await main.keyboard.up("Space");
  const spring = button(card, "Flowers bloom in spring.");
  assert.ok(await spring.evaluate((el) => el.matches(":focus")));
  await spring.press("Enter");
  await until(() => speech.length === 14, "start marked text with Enter");
  assert.equal(speech[13].input, "Flowers bloom in spring.");
  await preview("sentence");
  await until(() => speech[13].cancelled, "stop the custom card");
  console.log(
    "Dictionary controls and bilingual readings switch independently",
  );
  rejectSpeech = true;
  const issue = main
    .getByRole("alert")
    .filter({ hasText: "语音服务不支持当前请求" });
  const visibleFooter = async () => {
    await issue.waitFor();
    assert.ok(
      await issue.evaluate((el) => {
        const { top, bottom } = el.getBoundingClientRect();
        return (
          top >=
            document.querySelector(".settings-content").getBoundingClientRect()
              .bottom && bottom <= innerHeight + 1
        );
      }),
      "the speech error should fit below the scroll area",
    );
  };
  await sentence.click();
  await visibleFooter();
  await button(issue, "关闭通知").click();
  await issue.waitFor({ state: "detached" });
  await preview("bilingual");
  await button(main, "编辑版式").click();
  const dialog = main.getByRole("dialog", { name: "编辑版式" });
  await button(dialog, "中文").click();
  await dialog.getByRole("alert").waitFor();
  assert.equal(await main.locator(".reading-notice").count(), 1);
  await button(issue, "文本转语音").click();
  await language.waitFor();
  assert.equal(await language.inputValue(), "zh");
  await issue.waitFor({ state: "detached" });
  rejectSpeech = false;
  const listen = button(main, "试听语言语音");
  await listen.focus();
  await main.keyboard.down("Enter");
  await until(() => speech.length === 15, "preview the active voice");
  await main.keyboard.down("Enter");
  await main.keyboard.up("Enter");
  const stopPreview = button(main, "停止朗读");
  await stopPreview.waitFor();
  assert.equal(await stopPreview.getAttribute("aria-busy"), "true");
  assert.equal(await stopPreview.getAttribute("aria-pressed"), "true");
  assert.equal(speech[14].cancelled, false);
  await stopPreview.press("Enter");
  await until(() => speech[14].cancelled, "stop preview with a new press");
  assert.equal(speech.length, 15);
  console.log("Holding Enter starts only one narration or voice preview");
  const sample = async (expected) => {
    const before = speech.length;
    await listen.click();
    await until(() => speech.length === before + 1, "listen to " + expected);
    assert.equal(speech[before].voice, expected);
    return speech[before];
  };
  const oldVoice = await sample("echo");
  await voice.click();
  await voice.fill("nova");
  await voice.press("Enter");
  await until(() => oldVoice.cancelled, "stop when choosing another voice");
  const chineseVoice = await sample("nova");
  await language.selectOption("zh-Hant");
  await until(() => chineseVoice.cancelled, "stop when switching languages");
  assert.equal(await voice.inputValue(), "沿用中文音色 · nova");
  const inherited = await sample("nova");
  assert.match(inherited.input, /歡迎使用伴讀雀/);
  await language.selectOption("zh-TW");
  await until(() => inherited.cancelled, "stop the inherited sample");
  const regional = await sample("onyx");
  assert.equal(regional.input, inherited.input);
  await button(main.locator(".tts-voice-line"), "重置").click();
  await until(() => regional.cancelled, "reset the regional assignment");
  assert.equal(await voice.inputValue(), "沿用中文音色 · nova");
  await waitForConfig(
    main,
    (config) =>
      !config.tts.languageVoices["zh-TW"] &&
      !config.tts.languageVoices["zh-Hant"] &&
      config.tts.languageVoices.zh === "api:nova",
  );
  console.log(
    "Regional previews match the script and name the voice inherited after reset",
  );
  await language.selectOption("en");
  const englishVoice = await sample("alloy");
  const fallback = main.getByRole("combobox", { name: "兜底音色" });
  await fallback.click();
  await fallback.fill("echo");
  await fallback.press("Enter");
  await waitForConfig(main, (config) => config.tts.defaultVoice === "api:echo");
  assert.equal(englishVoice.cancelled, false);
  await speed.fill("19");
  await speed.press("Enter");
  await until(() => englishVoice.cancelled, "stop the old rate");
  console.log(
    "A changed voice, language or speed stops only the affected preview",
  );
  const beforeLeaving = speech.length;
  // Leave before the save IPC can return. The edit should still be saved,
  // but must not start a new online reading on an unrelated settings page.
  await listen.evaluate((el) => {
    el.click();
    document.querySelector(".settings-sidebar nav button").click();
  });
  await main.locator(".tts-settings").waitFor({ state: "detached" });
  await waitForConfig(main, (config) => config.tts.rate === 19);
  await delay(200);
  assert.equal(speech.length, beforeLeaving);
  console.log(
    "Leaving during a save cancels the pending voice preview without losing the edit",
  );
  rejectSpeech = true;
  await main.evaluate(
    (noteId) => window.readfinch.call("settingsOpen", { tab: "notes", noteId }),
    noteId,
  );
  await button(main.locator(".note-detail"), "朗读").click();
  await visibleFooter();
  await preview("dictionary");
  await word.waitFor();
  await issue.waitFor({ state: "detached" });
  console.log(
    "A single speech error stays visible in previews, the editor and saved notes",
  );
  console.log(
    "Speech and copy errors stay visible without covering a long translation or moving away from the source",
  );
  rejectSpeech = false;
  await main.evaluate(async () => {
    const { config, revision } = await window.readfinch.call("snapshot");
    config.defaults.sourceLanguage = "auto";
    config.languageDetection = {
      mode: "llm",
      providerId: config.defaults.textProfileId,
    };
    config.tts.languageVoices["zh-TW"] = "api:onyx";
    await window.readfinch.call("saveConfig", { config, revision });
    await window.readfinch.call("panelOpen", {
      source: "empty",
      actionId: "translate",
    });
  });
  await editor.fill("這段原文使用臺灣的繁體中文。");
  await editor.press("Enter");
  await button(panel, "重新生成").waitFor();
  await button(panel, "展开原文").click();
  const readSource = async (expected) => {
    const index = speech.length;
    await button(source, "朗读").click();
    await until(() => speech.length === index + 1, "source voice");
    assert.equal(speech[index].voice, expected);
    await button(source, "停止朗读").click();
    await until(() => speech[index].cancelled, "stop original");
  };
  await readSource("onyx");
  await button(source, "编辑原文").click();
  await editor.fill("我正在编辑简体中文草稿。");
  await readSource("nova");
  await editor.press("Escape");
  await readSource("onyx");
  assert.equal(detections, 1);
  console.log(
    "The detected voice follows the submitted source without sending edits to the model.",
  );
  assert.deepEqual(errors, []);
} catch (error) {
  await panel
    ?.screenshot({ path: path.join(dir, "failure.png") })
    .catch(() => {});
  throw error;
} finally {
  await app?.close();
  server.closeAllConnections();
  server.close();
}
