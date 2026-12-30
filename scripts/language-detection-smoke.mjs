// Run with node --import tsx scripts/language-detection-smoke.mjs after npm run build.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { _electron as electron } from "playwright";
import { defaultConfig } from "../src/shared/config.ts";

const dir = path.resolve(".local/detection-" + Date.now());
await mkdir(dir, { recursive: true });
console.log(dir);

const detections = [],
  translations = [],
  errors = [];
const server = createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  const { messages, stream } = JSON.parse(body);
  const sample = messages.at(-1).content;
  if (messages[0].content.startsWith("Identify the language")) {
    const request = {
      sample,
      stream,
      cancelled: false,
      reply(content, status = 200) {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify({ choices: [{ message: { content } }] }));
      },
    };
    res.on("close", () => {
      request.cancelled = !res.writableEnded;
    });
    detections.push(request);
    return;
  }
  translations.push(sample);
  res.writeHead(200, { "content-type": "text/event-stream" });
  const content = "Answer " + translations.length;
  res.end(
    "data: " +
      JSON.stringify({ choices: [{ delta: { content } }] }) +
      "\n\ndata: [DONE]\n\n",
  );
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const config = defaultConfig();
config.appearance.language = "zh-CN";
config.selection.automatic = false;
config.noteSuggestion.enabled = false;
config.defaults.sourceLanguage = "auto";
config.cache.enabled = true;
config.defaults.targetLanguage = "简体中文";
config.languageDetection = {
  mode: "llm",
  providerId: config.defaults.textProfileId,
};
for (const key in config.shortcuts) config.shortcuts[key] = "";
for (const a of config.actions) a.shortcut = "";
config.actions.find((a) => a.id === "translate").prompt =
  "{{sourceLanguage}}|{{text}}";
Object.assign(config.providers[0], {
  model: "detection-fixture",
  requiresKey: false,
  endpoint: "http://127.0.0.1:" + server.address().port + "/v1",
});
await writeFile(path.join(dir, "config.json"), JSON.stringify(config));
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const until = async (condition, what) => {
  for (let i = 0; i < 160; i++) {
    if (condition()) return;
    await delay(30);
  }
  assert.fail(what);
};
let app;
try {
  app = await electron.launch({
    args: [".", "--settings", "--data-dir=" + dir],
    env,
  });
  app.on("window", (page) =>
    page.on("pageerror", (err) => errors.push(err.message)),
  );
  const main = await app.firstWindow();
  await main.locator(".settings-content").waitFor();
  await main.evaluate(() =>
    window.readfinch.call("panelOpen", {
      source: "empty",
      actionId: "translate",
    }),
  );
  const isPanel = (page) => page.url().includes("mode=panel");
  const panel =
    app.windows().find(isPanel) ?? (await app.waitForEvent("window", isPanel));
  panel.setDefaultTimeout(5000);
  const editor = panel.getByLabel("原文", { exact: true });
  const button = (name) => panel.getByRole("button", { name, exact: true });
  const current = panel.locator(".source-language select");
  const pending = panel.getByText("正在检测源语言", { exact: true });
  const fallback = panel.getByText(/已改用本地检测/);
  const answer = async (n) => {
    await panel.getByText("Answer " + n, { exact: true }).waitFor();
    await button("重新生成").waitFor();
    assert.equal(translations.length, n);
    assert.equal(await pending.count(), 0);
  };
  const original = "早上天气不错，我们出去走走。";
  await editor.fill(original);
  await editor.press("Enter");
  await pending.waitFor();
  await until(() => detections.length === 1, "initial detection");
  assert.equal(detections[0].sample, original);
  assert.equal(detections[0].stream, false);
  assert.equal(translations.length, 0);
  await button("停止").click();
  await until(() => detections[0].cancelled, "cancel detection");
  await pending.waitFor({ state: "detached" });
  assert.equal(await fallback.count(), 0);
  assert.equal(translations.length, 0);
  console.log(
    "Stopping during detection closes its connection before translation begins.",
  );

  await button("重新生成").click();
  await pending.waitFor();
  await until(() => detections.length === 2, "unavailable detector");
  detections[1].reply("", 503);
  await answer(1);
  assert.equal(translations[0], "zh|" + original);
  await fallback.waitFor();
  await button("展开原文").click();
  assert.match(await current.getAttribute("title"), /中文/);
  await button("编辑原文").click();
  await editor.fill("こんにちは");
  await fallback.waitFor({ state: "detached" });
  await editor.press("Escape");
  await fallback.waitFor();
  assert.equal(detections.length, 2);
  console.log(
    "A failed detector falls back locally and the notice follows its original text.",
  );

  await button("重新生成").click();
  await pending.waitFor();
  assert.equal(await fallback.count(), 0);
  await until(() => detections.length === 3, "retry");
  detections[2].reply("zh_TW");
  await answer(2);
  assert.equal(translations[1], "zh-TW|" + original);
  assert.match(await current.getAttribute("title"), /繁体/);
  assert.equal(await fallback.count(), 0);
  assert.equal(await current.inputValue(), "auto");
  console.log(
    "Retry uses the returned language, clears the fallback notice and preserves automatic mode.",
  );
  const edited = "这句话需要重新检查一下语言。";
  await button("编辑原文").click();
  await editor.fill(edited);
  await editor.press("Enter");
  for (const [i, invalid] of ["en or zh", "und", '{"code":true}'].entries()) {
    await until(() => detections.length === i + 4, "retry invalid detection");
    detections[i + 3].reply(invalid);
    await answer(i + 3);
    await fallback.waitFor();
    assert.equal(translations[i + 2], "zh|" + edited);
    await button("重新生成").click();
  }
  await until(() => detections.length === 7, "fresh detection");
  detections[6].reply("`en-GB`");
  await answer(6);
  assert.equal(translations[5], "en-GB|" + edited);
  assert.equal(await fallback.count(), 0);
  await button("重新生成").click();
  await answer(7);
  assert.equal(translations[6], translations[5]);
  assert.equal(detections.length, 7);
  console.log(
    "Inconclusive replies never enter the detection cache. A valid tag is reused.",
  );
  const submit = async (text) => {
    await button("编辑原文").click();
    await editor.fill(text);
    await editor.press("Enter");
  };
  const link = "https://example.org/readme?word=こんにちは";
  await submit(link);
  await answer(8);
  assert.equal(detections.length, 7);
  assert.equal(translations[7], "auto|" + link);
  assert.equal(await fallback.count(), 0);
  const linked = link + "。请帮忙检查这句话的语法和用词。";
  await submit(linked);
  await until(() => detections.length === 8, "linked sentence");
  assert.equal(detections[7].sample, "请帮忙检查这句话的语法和用词。");
  detections[7].reply("zh");
  await answer(9);
  assert.equal(translations[8], "zh|" + linked);
  console.log(
    "A bare URL skips model detection. A linked sentence keeps the address for translation only.",
  );
  assert.deepEqual(errors, []);
} finally {
  await app?.close();
  server.closeAllConnections();
  server.close();
}
