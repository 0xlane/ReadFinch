// Run with node --import tsx scripts/ocr-settings-smoke.mjs after npm run build.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { _electron as electron } from "playwright";
import { defaultConfig } from "../src/shared/config.ts";

const dir = path.resolve(".local/ocr-settings-" + Date.now());
await mkdir(dir, { recursive: true });
console.log(dir);
let mode = "delayed";
const requests = [];
const errors = [];
const server = createServer(async (req, res) => {
  let body = "";
  for await (const part of req) body += part;
  const { model, messages } = JSON.parse(body);
  const entry = {
    model,
    image: messages[0].content.some((part) => part.type === "image_url"),
    closed: false,
  };
  res.on("close", () => (entry.closed = true));
  requests.push(entry);
  if (mode === "fail") {
    res.writeHead(400).end("Image rejected");
    return;
  }
  res.writeHead(200, { "content-type": "text/event-stream" });
  if (mode === "delayed") {
    res.flushHeaders();
    return;
  }
  const content =
    mode === "partial" ? "Incomplete" : "ReadFinch OCR 123\n你好，世界！";
  res.write(
    "data: " + JSON.stringify({ choices: [{ delta: { content } }] }) + "\n\n",
  );
  if (mode !== "partial") res.end("data: [DONE]\n\n");
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const config = defaultConfig();
config.appearance.language = "zh-CN";
config.selection.automatic = false;
for (const key in config.shortcuts) config.shortcuts[key] = "";
for (const action of config.actions) action.shortcut = "";
config.noteSuggestion.enabled = false;
Object.assign(config.providers[0], {
  name: "Image A",
  endpoint: "http://127.0.0.1:" + server.address().port + "/v1",
  modelKind: "vision",
  model: "review-a",
  requiresKey: false,
});
config.providers.push({
  ...config.providers[0],
  name: "Image B",
  model: "review-b",
  id: "image-b",
});
config.defaults.ocrProfileId = config.providers[0].id;
await writeFile(path.join(dir, "config.json"), JSON.stringify(config));
const env = { ...process.env, READFINCH_TEST_HOOKS: "1" };
delete env.ELECTRON_RUN_AS_NODE;
let app, main;
try {
  app = await electron.launch({
    args: [".", "--data-dir=" + dir, "--settings"],
    env,
  });
  app.on("window", (win) => win.on("pageerror", (e) => errors.push(e.message)));
  main = await app.firstWindow();
  main.setDefaultTimeout(10000);
  await main.locator(".settings-content").waitFor();
  const button = (name) => main.getByRole("button", { name, exact: true });
  const nav = (name) =>
    main
      .getByRole("navigation", { name: "设置分类" })
      .getByRole("button", { name, exact: true })
      .click();
  const until = async (check) => {
    for (let i = 0; i < 160; i++) {
      if (check()) return;
      await main.waitForTimeout(25);
    }
    assert.fail("The expected test request did not start or finish");
  };
  await nav("截图识别");
  const start = button("用样例图片测试");
  const method = main.getByLabel("OCR 提供商", { exact: true });
  const section = main
    .locator(".settings-card")
    .filter({ hasText: "识别测试" });
  await start.waitFor();
  mode = "success";
  const events = await main.evaluate(async (profileId) => {
    const id = crypto.randomUUID();
    const events = [];
    const off = window.readfinch.on("job", (event) => {
      if (event.id === id) events.push([event.kind, event.status]);
    });
    const test = window.readfinch.call("testVision", { id, profileId });
    await window.readfinch.call("cancel", { id });
    await test;
    await new Promise((resolve) => setTimeout(resolve, 500));
    off();
    return events;
  }, "image-b");
  assert.deepEqual(events, [["ocr", "cancelled"]]);
  assert.equal(requests.length, 0);
  await start.click();
  await section.getByText("中英文均已识别").waitFor();
  assert.deepEqual(
    requests.map(({ model, image }) => [model, image]),
    [["review-a", true]],
  );
  console.log(
    "Cancelling while the sample is rendering prevents the upload and allows a fresh test.",
  );
  const stop = button("停止测试");
  const status = section.getByRole("status");
  mode = "delayed";
  await start.press("Enter");
  await stop.waitFor();
  await until(() => requests.length === 2);
  assert.match(await status.innerText(), /正在识别文字/);
  assert.equal(await section.locator(".ocr-test-result").count(), 0);
  await nav("配置管理");
  assert.ok(await button("导出 JSON").isEnabled());
  await nav("截图识别");
  await stop.press("Enter");
  await until(() => requests[1].closed);
  await start.waitFor();
  assert.equal(await status.innerText(), "已停止");
  assert.ok(await start.evaluate((el) => document.activeElement === el));
  console.log("A slow test stays stoppable and does not block other settings.");

  mode = "partial";
  await start.click();
  await section.getByText("Incomplete").waitFor();
  await stop.click();
  await until(() => requests[2].closed);
  assert.equal(await status.innerText(), "已停止");
  assert.equal(await section.locator("pre").innerText(), "Incomplete");
  assert.equal(await section.locator(".badge").count(), 0);

  mode = "fail";
  await start.click();
  await section.getByRole("alert").waitFor();
  assert.match(await section.getByRole("alert").innerText(), /400/);
  assert.equal(await section.locator("pre").count(), 0);
  await method.selectOption("image-b");
  await section.getByRole("alert").waitFor({ state: "hidden" });
  assert.equal(await main.getByText(/HTTP 400/).count(), 0);

  mode = "delayed";
  await start.click();
  await until(() => requests.length === 5);
  assert.equal(requests[4].model, "review-b");
  await method.selectOption(config.providers[0].id);
  await until(() => requests[4].closed);
  await start.waitFor();
  assert.equal(await status.innerText(), "");
  mode = "success";
  await start.click();
  await status.getByText("中英文均已识别").waitFor();
  assert.equal(requests.length, 6);
  assert.equal(requests[5].model, "review-a");
  console.log(
    "Partial output, errors and progress belong to the tested provider.",
  );
  await main.locator(".ocr-providers summary").press("Enter");
  const instruction = main.locator(".ocr-providers textarea");
  const original = await instruction.inputValue();
  const undo = process.platform === "darwin" ? "Meta+z" : "Control+z";
  const corrected = "Read the first column only.";
  await instruction.fill(corrected);
  await method.selectOption("image-b");
  await instruction.press(undo);
  assert.equal(await instruction.inputValue(), original);
  await instruction.press("End");
  await instruction.press("x");
  await instruction.press(undo);
  assert.equal(await instruction.inputValue(), original);
  await instruction.fill("Second column.");
  await method.selectOption(config.providers[0].id);
  await instruction.press(undo);
  assert.equal(await instruction.inputValue(), corrected);
  await main.waitForFunction(async (expected) => {
    const { config } = await window.readfinch.call("snapshot");
    return (
      config.providers[0].instruction === expected &&
      config.providers.find((item) => item.id === "image-b").instruction ===
        "Second column."
    );
  }, corrected);
  console.log(
    "Undo never mixes instructions or autosaves edits across OCR providers.",
  );
  const restore = button("恢复默认");
  const custom = "Keep <tags> and whitespace.\n只提取原文。";
  await instruction.fill(custom);
  await restore.press("Enter");
  assert.ok(await restore.isDisabled());
  assert.equal(await instruction.inputValue(), original);
  assert.ok(await instruction.evaluate((el) => document.activeElement === el));
  await main.keyboard.press(undo);
  assert.equal(await instruction.inputValue(), custom);
  await main.keyboard.press(
    process.platform === "darwin" ? "Meta+Shift+z" : "Control+Shift+z",
  );
  assert.equal(await instruction.inputValue(), original);
  await instruction.fill("");
  await main.getByText("指令为空，模型可能只返回图片描述。").waitFor();
  await restore.click();
  assert.equal(await instruction.inputValue(), original);
  await method.selectOption("image-b");
  assert.equal(await instruction.inputValue(), "Second column.");
  assert.equal(requests.length, 6);
  console.log(
    "Restoring the built-in instruction is scoped, undoable and local.",
  );
  const tooLong = main.getByText(/此处最多可输入/);
  const paste = (value) =>
    instruction.evaluate((el, value) => {
      const data = new DataTransfer();
      data.setData("text/plain", value);
      const event = new ClipboardEvent("paste", {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      });
      el.dispatchEvent(event);
      return event.defaultPrevented;
    }, value);
  await instruction.evaluate((el) => {
    el.focus();
    el.setSelectionRange(1, 5);
  });
  assert.ok(await paste("x".repeat(12000)));
  await tooLong.waitFor();
  assert.equal(
    await instruction.getAttribute("aria-describedby"),
    await tooLong.getAttribute("id"),
  );
  assert.deepEqual(
    await instruction.evaluate((el) => [
      el.value,
      el.selectionStart,
      el.selectionEnd,
    ]),
    ["Second column.", 1, 5],
  );
  assert.equal(await paste("x".repeat(11989) + "\r\n"), false);
  await tooLong.waitFor({ state: "hidden" });
  const boundary = "x".repeat(11998) + "🐦";
  await instruction.fill(boundary);
  assert.equal((await instruction.inputValue()).length, 12000);
  await instruction.press("End");
  await instruction.press("x");
  await tooLong.waitFor();
  assert.ok((await instruction.inputValue()) === boundary);
  await restore.click();
  await tooLong.waitFor({ state: "hidden" });
  await main.waitForFunction(async (expected) => {
    const { config } = await window.readfinch.call("snapshot");
    return (
      config.providers.find((item) => item.id === "image-b").instruction ===
      expected
    );
  }, original);
  console.log(
    "Overflow preserves the prompt, selection and autosave. A full size paste fits after CRLF normalization.",
  );
  assert.deepEqual(errors, []);
} catch (error) {
  console.error(requests, errors);
  if (main && !main.isClosed())
    await main
      .screenshot({ path: path.join(dir, "failure.png") })
      .catch(() => {});
  throw error;
} finally {
  await app?.close();
  server.closeAllConnections();
  server.close();
}
