// Run with node --import tsx scripts/ocr-review-smoke.mjs after npm run build.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { _electron as electron } from "playwright";
import { capturePanel } from "./capture-panel.mjs";
import { defaultConfig } from "../src/shared/config.ts";

const dir = path.resolve(".local/ocr-review-" + Date.now());
await mkdir(dir, { recursive: true });
console.log(dir);
let mode = "stream";
let interrupted = false;
const longReading = "OCR line.\n".repeat(10000) + "🐦 END";
const wrappedReading = "等待\r\n春天。\r\n\r\nSmall things\rmatter.";
const paragraphs = 'Read <b>this</b>\n& "that"\t🐦\n\n'.repeat(3500) + "END";
const requests = [];
const server = createServer(async (req, res) => {
  let body = "";
  for await (const part of req) body += part;
  requests.push(JSON.parse(body).model);
  if (mode === "fail") {
    res.writeHead(400).end("Image rejected");
    return;
  }
  res.writeHead(200, { "content-type": "text/event-stream" });
  const content = {
    large: longReading,
    paragraphs,
    wrapped: wrappedReading,
    stream: "Partial result",
    interrupt: "Partial result",
    success: "New complete text",
  }[mode];
  res.write(
    `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`,
  );
  if (mode === "interrupt") res.on("close", () => (interrupted = true));
  else if (mode !== "stream") res.end("data: [DONE]\n\n");
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const config = defaultConfig();
config.appearance.language = "zh-CN";
config.selection.automatic = false;
config.cache.enabled = true;
for (const key in config.shortcuts) config.shortcuts[key] = "";
for (const action of config.actions) action.shortcut = "";
config.noteSuggestion.enabled = false;
Object.assign(config.providers[0], {
  endpoint: "http://127.0.0.1:" + server.address().port + "/v1",
  modelKind: "vision",
  model: "review",
  requiresKey: false,
});
config.defaults.ocrProfileId = config.providers[0].id;
await writeFile(path.join(dir, "config.json"), JSON.stringify(config));
const env = { ...process.env, READFINCH_TEST_HOOKS: "1" };
delete env.ELECTRON_RUN_AS_NODE;
let app, panel;
try {
  app = await electron.launch({
    args: [".", "--data-dir=" + dir, "--settings"],
    env,
  });
  const errors = [];
  app.on("window", (win) => win.on("pageerror", (e) => errors.push(e.message)));
  const main = await app.firstWindow();
  await main.locator(".settings-content").waitFor();
  const blank = await main.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 320;
    canvas.height = 120;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL();
  });
  const acquire = () =>
    app.evaluate((_, data) => globalThis.__readfinchTest.image(data), blank);
  await acquire();
  panel =
    app.windows().find((w) => w.url().includes("mode=panel")) ??
    (await app.waitForEvent("window", (w) => w.url().includes("mode=panel")));
  panel.setDefaultTimeout(10000);
  const button = (name) => panel.getByRole("button", { name, exact: true });
  const inView = async (name) => {
    const control = button(name);
    await control.waitFor();
    const visible = await control.evaluate((el) => {
      const view = el.closest(".panel-scroll").getBoundingClientRect();
      const rect = el.getBoundingClientRect();
      return rect.top >= view.top && rect.bottom <= view.bottom;
    });
    assert.ok(visible, name + " should be visible without scrolling");
  };
  const source = panel.getByLabel("原文", { exact: true });
  await button("识别文字").waitFor();
  await main.evaluate(async () => {
    const { config, revision } = await window.readfinch.call("snapshot");
    config.providers[0].name = "扫描测试";
    await window.readfinch.call("saveConfig", { config, revision });
  });
  await panel.getByText("点击识别后，将原图发送到「扫描测试」").waitFor();
  const destination = panel.getByLabel("识别方式").locator("button");
  assert.equal(await destination.innerText(), "扫描测试");
  assert.equal(requests.length, 0);
  await panel.evaluate(() => {
    window.partial = 0;
    window.readfinch.on("job", (event) => {
      if (event.text === "Partial result") window.partial++;
    });
  });
  const modifier = process.platform === "darwin" ? "Meta" : "Control";
  const draft = "Manual correction\n保留原有内容 🐦";
  await source.fill(draft);
  await button("识别文字").click();
  await panel.waitForFunction(() => window.partial === 1);
  await inView("取消");
  assert.equal(await source.inputValue(), draft);
  assert.ok(!(await source.isEditable()));
  await button("停止").click();
  await panel.getByText("已保留原文，可继续校对。").waitFor();
  assert.equal(await source.inputValue(), draft);
  assert.ok(await source.isEditable());
  mode = "fail";
  await button("重新识别").click();
  await inView("重试");
  await inView("检查识别设置");
  const retry = await button("重试").boundingBox();
  const settings = await button("检查识别设置").boundingBox();
  assert.ok(
    settings.x - (retry.x + retry.width) >= 10 ||
      settings.y >= retry.y + retry.height,
    "Retry and settings should read as separate actions",
  );
  assert.equal(await source.inputValue(), draft);
  await capturePanel(app, panel, path.join(dir, "review-error.png"));
  mode = "success";
  await button("重试").click();
  await panel.waitForFunction(
    () =>
      document.querySelector(".source-editor")?.value === "New complete text",
  );
  await button("重新识别").waitFor();
  assert.equal(await panel.getByRole("alert").count(), 0);
  assert.equal(await panel.getByText("已保留原文，可继续校对。").count(), 0);
  await source.press(modifier + "+z");
  assert.equal(await source.inputValue(), draft);
  await source.press(modifier + "+Shift+z");
  assert.equal(await source.inputValue(), "New complete text");
  console.log(
    "A reviewed draft survives partial output, stop and error, then updates on success",
  );

  await panel.getByLabel("识别方式").selectOption("ocr-offline");
  await panel
    .getByText("没有识别到新文字，已保留原文。")
    .waitFor({ timeout: 30000 });
  assert.equal(await source.inputValue(), "New complete text");
  assert.ok(await button("翻译").isEnabled());
  mode = "stream";
  await main.evaluate(() => window.readfinch.call("clearCache"));
  await acquire();
  await button("识别文字").waitFor();
  assert.equal(await source.inputValue(), "");
  await button("识别文字").click();
  await panel.waitForFunction(
    () => document.querySelector(".source-editor")?.value === "Partial result",
  );
  await button("停止").click();
  assert.equal(await source.inputValue(), "Partial result");
  assert.equal(await panel.getByText("已保留原文，可继续校对。").count(), 0);
  assert.deepEqual(requests, Array(4).fill("review"));
  for (const plain of [
    "Single line",
    "- one\n- two",
    "一、今天\n二、明天",
    "• tea\n• coffee",
    "a\n\n\nb",
    "const x = 1;\n  return x;",
  ]) {
    await source.fill(plain);
    assert.equal(await button("合并断行").count(), 0);
  }
  const mixed =
    "他停下，\n望着天空。\n\n• 一\n• 二\n\n「今朝は\n晴れ」\n\nA well-\nearned rest.";
  await source.fill(mixed);
  await button("合并断行").click();
  assert.equal(
    await source.inputValue(),
    "他停下，望着天空。\n\n• 一\n• 二\n\n「今朝は晴れ」\n\nA well-earned rest.",
  );
  await button("撤销合并").click();
  assert.equal(await source.inputValue(), mixed);
  const original = "你好\n世界！\n\nSmall steps\nadd up.";
  const joined = "你好世界！\n\nSmall steps add up.";
  await source.fill(original);
  await button("合并断行").click();
  assert.equal(await source.inputValue(), joined);
  await button("撤销合并").waitFor();
  assert.ok(await source.evaluate((el) => document.activeElement === el));
  await source.press(modifier + "+z");
  assert.equal(await source.inputValue(), original);
  await source.press(modifier + "+Shift+z");
  assert.equal(await source.inputValue(), joined);
  await button("撤销合并").click();
  assert.equal(await source.inputValue(), original);
  await button("合并断行").click();
  await source.press("End");
  await source.press("x");
  assert.equal(await button("撤销合并").count(), 0);
  await source.press(modifier + "+z");
  assert.equal(await source.inputValue(), joined);
  await button("撤销合并").waitFor();
  await source.press("End");
  await source.press("x");
  await source.press("Backspace");
  assert.equal(await source.inputValue(), joined);
  assert.equal(
    await button("撤销合并").count(),
    0,
    "Retyping the same text must not undo a different edit",
  );
  await source.fill("New independent correction");
  assert.equal(await button("撤销合并").count(), 0);
  assert.equal(await source.inputValue(), "New independent correction");
  assert.equal(requests.length, 4);
  console.log(
    "Line joining skips lists and code, supports native undo/redo and one-click restore",
  );
  mode = "success";
  await button("重新识别").click();
  await panel.waitForFunction(
    () =>
      document.querySelector(".source-editor")?.value === "New complete text",
  );
  mode = "fail";
  await button("重新识别").click();
  await button("重试").waitFor();
  await source.fill("Manual correction after failure");
  mode = "success";
  await button("重试").click();
  await button("重试").waitFor({ state: "detached" });
  await button("重新识别").waitFor();
  assert.equal(
    requests.length,
    7,
    "Retry must contact the provider even if the old recognition is cached",
  );
  assert.equal(await source.inputValue(), "New complete text");
  await acquire();
  await button("识别文字").click();
  await panel.waitForFunction(
    () =>
      document.querySelector(".source-editor")?.value === "New complete text",
  );
  assert.equal(requests.length, 7, "A new lookup can reuse the refreshed OCR");
  console.log("OCR retry bypasses an earlier cached recognition");
  mode = "wrapped";
  for (const cached of [false, true]) {
    if (cached) await acquire();
    else {
      await source.press("End");
      await source.press("x");
    }
    await button(cached ? "识别文字" : "重新识别").click();
    await button("合并断行").waitFor();
    const normalized = "等待\n春天。\n\nSmall things\nmatter.";
    assert.equal(await source.inputValue(), normalized);
    if (!cached) {
      await source.press(modifier + "+z");
      assert.equal(await source.inputValue(), "New complete textx");
      await source.press(modifier + "+z");
      assert.equal(await source.inputValue(), "New complete text");
      await source.press(modifier + "+Shift+z");
      assert.equal(await source.inputValue(), "New complete textx");
      await source.press(modifier + "+Shift+z");
      assert.equal(await source.inputValue(), normalized);
    }
    await button("合并断行").click();
    assert.equal(
      await source.inputValue(),
      "等待春天。\n\nSmall things matter.",
    );
    if (cached) await source.press(modifier + "+z");
    else await button("撤销合并").click();
    assert.equal(await source.inputValue(), normalized);
  }
  assert.equal(requests.length, 8);
  console.log(
    "Mixed line endings join and undo on refresh and cached recognition.",
  );
  await source.fill("");
  mode = "success";
  await button("重新识别").click();
  await panel.waitForFunction(
    () =>
      document.querySelector(".source-editor")?.value === "New complete text",
  );
  await source.press(modifier + "+z");
  assert.equal(await source.inputValue(), "New complete text");
  console.log(
    "A refresh is one undo step, while a cleared field starts a fresh history.",
  );
  mode = "paragraphs";
  await button("重新识别").click();
  await panel.waitForFunction(() =>
    document.querySelector(".source-editor")?.value.endsWith("END"),
  );
  const joinedParagraphs = paragraphs.replaceAll("\n&", " &");
  await button("合并断行").click();
  assert.ok((await source.inputValue()) === joinedParagraphs);
  await button("撤销合并").click();
  assert.ok((await source.inputValue()) === paragraphs);
  await source.press(modifier + "+Shift+z");
  assert.ok((await source.inputValue()) === joinedParagraphs);
  await source.press(modifier + "+z");
  assert.ok((await source.inputValue()) === paragraphs);
  console.log(
    "Thousands of paragraphs keep literal markup, spacing and undo history.",
  );
  mode = "large";
  await button("重新识别").click();
  await panel.waitForFunction(() =>
    document.querySelector(".source-editor")?.value.endsWith("🐦 END"),
  );
  const longJoined = longReading.replaceAll("\n", " ");
  const checkReading = async (expected) => {
    const value = await source.inputValue();
    assert.equal(value.length, expected.length);
    assert.ok(value === expected);
    assert.equal(await source.evaluate((el) => el.maxLength), 100000);
  };
  await checkReading(longReading);
  await source.press(modifier + "+z");
  await checkReading(paragraphs);
  await source.press(modifier + "+Shift+z");
  await checkReading(longReading);
  const limitNotice = panel
    .getByRole("status")
    .filter({ hasText: "识别内容过长" });
  await limitNotice.waitFor();
  assert.equal(
    await source.getAttribute("aria-describedby"),
    await limitNotice.getAttribute("id"),
  );
  assert.ok(await button("翻译").isDisabled());
  const count = requests.length;
  await source.press(modifier + "+Enter");
  assert.equal(await panel.getByRole("alert").count(), 0);
  assert.equal(requests.length, count);
  await app.evaluate(({ clipboard }) => {
    const write = async (text) => {
      globalThis.ocrCopy = text;
    };
    clipboard.writeText = write;
    if (clipboard.writeText !== write) throw Error("Cannot isolate clipboard");
  });
  await button("复制原文").click();
  await button("已复制").waitFor();
  assert.ok((await app.evaluate(() => globalThis.ocrCopy)) === longReading);
  await button("合并断行").click();
  await checkReading(longJoined);
  await source.press(modifier + "+z");
  await checkReading(longReading);
  await source.press(modifier + "+Shift+z");
  await checkReading(longJoined);
  await button("撤销合并").click();
  await checkReading(longReading);
  await source.press(modifier + "+Shift+z");
  await checkReading(longJoined);
  await button("撤销合并").click();
  await checkReading(longReading);
  console.log(
    "Long recognized passages retain every character through join, undo, redo and restore.",
  );
  await source.fill("A".repeat(100000));
  await limitNotice.waitFor({ state: "hidden" });
  assert.ok(await button("翻译").isEnabled());
  await source.fill("Ready to translate");
  mode = "success";
  await button("翻译").click();
  await button("重新生成").waitFor();
  assert.equal(requests.length, count + 1);
  assert.equal(await panel.getByRole("alert").count(), 0);
  console.log(
    "Long OCR stays copyable and only submits once the passage fits.",
  );
  await button("校对文字").click();
  const seen = await panel.evaluate(() => window.partial);
  mode = "interrupt";
  await button("重新识别").click();
  await panel.waitForFunction((n) => window.partial > n, seen);
  const beforeSwitch = requests.length;
  await main.evaluate(async () => {
    const { config, revision } = await window.readfinch.call("snapshot");
    config.providers[0].name = "已经改名";
    config.providers.push({
      ...config.providers[0],
      id: "alternate-ocr",
      name: "备用识别",
      model: "alternate",
    });
    config.defaults.ocrProfileId = "alternate-ocr";
    await window.readfinch.call("saveConfig", { config, revision });
  });
  await panel.getByText("使用「已经改名」识别原图").waitFor();
  assert.ok(!(await source.isEditable()));
  assert.equal(interrupted, false);
  const dropVision = (id) =>
    main.evaluate(async (id) => {
      const { config, revision } = await window.readfinch.call("snapshot");
      config.providers.find((p) => p.id === id).modelKind = "text";
      if (config.defaults.ocrProfileId === id)
        config.defaults.ocrProfileId = "ocr-offline";
      await window.readfinch.call("saveConfig", { config, revision });
    }, id);
  await dropVision(config.providers[0].id);
  await panel.getByText("点击识别后，将原图发送到「备用识别」").waitFor();
  await button("识别文字").waitFor();
  for (let i = 0; !interrupted && i < 100; i++) await panel.waitForTimeout(25);
  assert.ok(interrupted, "Removing image support must close the old request");
  assert.ok(await source.isEditable());
  assert.equal(await source.inputValue(), "Ready to translate");
  assert.equal(requests.length, beforeSwitch);
  await panel.getByText("原识别方式已不可用，请确认新的识别方式。").waitFor();
  mode = "fail";
  await button("识别文字").click();
  await button("重试").waitFor();
  assert.equal(requests.at(-1), "alternate");
  await dropVision("alternate-ocr");
  await button("识别文字").waitFor();
  assert.equal(await panel.getByRole("alert").count(), 0);
  assert.equal(await button("重试").count(), 0);
  assert.equal(await source.inputValue(), "Ready to translate");
  assert.equal(requests.length, beforeSwitch + 1);
  console.log(
    "Losing an OCR provider stops the old request, preserves edits and awaits confirmation.",
  );
  assert.deepEqual(errors, []);
  console.log(
    "Empty local recognition keeps the prior text. A fresh image streams independently",
  );
} catch (error) {
  if (panel && !panel.isClosed()) {
    console.error(
      await panel
        .locator("body")
        .innerText({ timeout: 2000 })
        .catch(() => "Panel unresponsive"),
      requests,
    );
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
