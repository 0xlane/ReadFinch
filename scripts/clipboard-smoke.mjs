// Run with node --import tsx scripts/clipboard-smoke.mjs after npm run build.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { _electron as electron } from "playwright";
import { defaultConfig } from "../src/shared/config.ts";

const dir = path.resolve(".local/clipboard-" + Date.now());
await mkdir(dir, { recursive: true });
console.log(dir);
const png = (await readFile("tests/fixtures/bilingual-light.png")).toString(
  "base64",
);
const requests = [];
const server = createServer(async (req, res) => {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  requests.push(JSON.parse(raw));
  res.writeHead(200, { "content-type": "text/event-stream" });
  res.end(
    'data: {"choices":[{"delta":{"content":"OCR test result"}}]}\n\ndata: [DONE]\n\n',
  );
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const config = defaultConfig();
config.appearance.language = "zh-CN";
config.selection.automatic = false;
for (const key in config.shortcuts) config.shortcuts[key] = "";
for (const action of config.actions) action.shortcut = "";
config.noteSuggestion.enabled = false;
config.providers.push({
  ...config.providers[0],
  id: "ocr-fixture",
  name: "OCR fixture",
  model: "ocr-fixture",
  modelKind: "vision",
  endpoint: "http://127.0.0.1:" + server.address().port + "/v1",
  requiresKey: false,
});
config.defaults.ocrProfileId = "ocr-fixture";
await writeFile(path.join(dir, "config.json"), JSON.stringify(config));
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
let app, panel;
try {
  app = await electron.launch({
    args: [".", "--data-dir=" + dir, "--settings"],
    env,
  });
  const main = await app.firstWindow();
  const errors = [];
  main.on("pageerror", (e) => errors.push(e.message));
  await main.locator(".settings-content").waitFor();
  // Only the test process sees these items. Never touch the host clipboard.
  await app.evaluate(({ clipboard, ClipboardItem }, base64) => {
    const image = new Blob([Buffer.from(base64, "base64")], {
      type: "image/png",
    });
    const item = new ClipboardItem({ "image/png": image });
    globalThis.sample = {};
    globalThis.imageReads = 0;
    const text = async () => {
      if (globalThis.sample.delayed) {
        globalThis.pendingRead = Promise.withResolvers();
        return globalThis.pendingRead.promise;
      }
      if (globalThis.sample.busy) throw Error("clipboard busy");
      return globalThis.sample.text ?? "";
    };
    const read = async () => {
      globalThis.imageReads++;
      if (globalThis.sample.invalid)
        return [
          new ClipboardItem({
            "image/png": new Blob(["bad"], { type: "image/png" }),
          }),
        ];
      return globalThis.sample.image ? [item] : [];
    };
    clipboard.readText = text;
    clipboard.read = read;
    if (clipboard.readText !== text || clipboard.read !== read)
      throw Error("Cannot isolate clipboard");
  }, png);
  const sample = (value) =>
    app.evaluate((_, v) => {
      globalThis.sample = v;
    }, value);
  const read = () =>
    main.evaluate(() =>
      window.readfinch.call("panelOpen", { source: "clipboard" }),
    );
  const info = () =>
    panel.evaluate(() => window.readfinch.call("interactionGet"));
  await sample({ text: "Keep this text.", image: true });
  await read();
  panel =
    app.windows().find((w) => w.url().includes("mode=panel")) ??
    (await app.waitForEvent("window", (w) => w.url().includes("mode=panel")));
  panel.on("pageerror", (e) => errors.push(e.message));
  panel.setDefaultTimeout(8000);
  const source = panel.getByLabel("原文", { exact: true });
  await panel.getByText("Keep this text.", { exact: true }).waitFor();
  assert.equal((await info()).source, "clipboard");
  assert.equal(await app.evaluate(() => globalThis.imageReads), 0);
  await sample({ text: "a".repeat(99999) + "🐦padding" });
  await read();
  await panel.getByText(/剪贴板内容过长/).waitFor();
  const truncated = await info();
  assert.equal(truncated.text.length, 99999);
  assert.ok(truncated.text.isWellFormed());
  await sample({ text: " \r\n " });
  await read();
  await panel.getByText(/剪贴板中没有文字或图片/).waitFor();
  await panel.waitForFunction(() =>
    document.activeElement?.classList.contains("source-editor"),
  );
  await panel.screenshot({ path: path.join(dir, "empty.png") });
  await panel.keyboard.insertText("Manual text");
  assert.equal(await source.inputValue(), "Manual text");
  assert.equal(await panel.getByText(/剪贴板中没有文字或图片/).count(), 0);
  await sample({ busy: true });
  await read();
  await panel.getByText(/无法读取剪贴板/).waitFor();
  console.log(
    "Clipboard prefers text, reports truncation, recovers from empty and busy states",
  );

  await sample({ delayed: true });
  await main.evaluate(() => {
    window.pending = window.readfinch.call("panelOpen", {
      source: "clipboard",
    });
  });
  await main.evaluate(() =>
    window.readfinch.call("panelOpen", { source: "empty" }),
  );
  await source.fill("New draft");
  await app.evaluate(() => globalThis.pendingRead.resolve("Late clipboard"));
  await main.evaluate(() => window.pending);
  assert.equal(await source.inputValue(), "New draft");
  assert.equal((await info()).source, "empty");
  console.log("A delayed clipboard read cannot overwrite another draft");

  await sample({ invalid: true });
  await read();
  await panel.getByText("图片格式或大小无效").waitFor();
  assert.equal((await info()).source, "empty");
  assert.equal(requests.length, 0);
  await sample({ image: true });
  await read();
  await panel.getByText("剪贴板图片", { exact: true }).waitFor();
  await panel.getByAltText("文字来源原图").waitFor();
  const recognize = panel.getByRole("button", {
    name: "识别文字",
    exact: true,
  });
  await recognize.waitFor();
  assert.equal(requests.length, 0);
  await panel.screenshot({ path: path.join(dir, "preview.png") });
  await recognize.click();
  await panel.waitForFunction(
    () => document.querySelector(".source-editor")?.value === "OCR test result",
  );
  assert.equal(requests.length, 1);
  assert.match(JSON.stringify(requests[0]), /data:image\/png;base64,/);
  await main.evaluate(async () => {
    const { config, revision } = await window.readfinch.call("snapshot");
    config.defaults.ocrProfileId = "ocr-offline";
    await window.readfinch.call("saveConfig", { config, revision });
  });
  await read();
  await panel.waitForFunction(
    () =>
      document.querySelector(".source-editor")?.value.includes("Small steps"),
    null,
    { timeout: 30000 },
  );
  assert.equal(requests.length, 1);
  assert.deepEqual(errors, []);
  console.log(
    "Clipboard image uses local OCR automatically and remote OCR only after confirmation",
  );
} catch (e) {
  if (panel && !panel.isClosed())
    await panel.screenshot({ path: path.join(dir, "failure.png") });
  throw e;
} finally {
  await app?.close();
  server.closeAllConnections();
  server.close();
}
