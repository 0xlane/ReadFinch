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
