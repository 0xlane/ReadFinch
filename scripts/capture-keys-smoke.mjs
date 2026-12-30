// node --import tsx scripts/capture-keys-smoke.mjs (after npm run build)
// Exercise registered callbacks and the real overlay against synthetic pixels.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { _electron as electron } from "playwright";
import { defaultConfig } from "../src/shared/config.ts";

if (process.platform !== "win32") {
  console.log("This overlay fixture uses the Windows capture path.");
  process.exit(0);
}
const dir = path.resolve(".local/capture-keys-" + Date.now());
await mkdir(dir, { recursive: true });
const config = defaultConfig(["zh-CN"]);
config.appearance.language = "zh-CN";
config.selection.automatic = false;
config.noteSuggestion.enabled = config.cache.enabled = false;
for (const id of Object.keys(config.shortcuts)) config.shortcuts[id] = "";
for (const action of config.actions) action.shortcut = "";
config.shortcuts.capture = "Control+Alt+Shift+F11";
config.shortcuts.captureTranslate = "Control+Alt+Shift+F9";
config.shortcuts.captureCopy = "Control+Alt+Shift+F10";
config.shortcuts.clipboard = "Control+Alt+Shift+F12";
config.shortcuts.clipboardTranslate = "Control+Alt+Shift+F2";
const image = (await readFile("tests/fixtures/bilingual-light.png")).toString(
  "base64",
);
const requests = [];
let response = "Text in the sample.";
const server = createServer(async (req, res) => {
  let body = "";
  for await (const part of req) body += part;
  const input = JSON.parse(body);
  requests.push(input);
  const text = input.model === "vision-test" ? response : "测试译文";
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  for (const content of [text.slice(0, 2), text.slice(2)]) {
    res.write(
      "data: " + JSON.stringify({ choices: [{ delta: { content } }] }) + "\n\n",
    );
  }
  res.end("data: [DONE]\n\n");
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
server.unref();
Object.assign(config.providers[0], {
  model: "text-test",
  requiresKey: false,
  endpoint: "http://127.0.0.1:" + server.address().port + "/v1",
});
config.providers.push({
  ...config.providers[0],
  id: "vision-fixture",
  model: "vision-test",
  name: "Online fixture",
  modelKind: "vision",
});
await writeFile(path.join(dir, "config.json"), JSON.stringify(config));
const env = { ...process.env, READFINCH_TEST_HOOKS: "1" };
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [".", "--settings", "--data-dir=" + dir],
  env,
});
const errors = [];
app.on("window", (page) => page.on("pageerror", (e) => errors.push(e.message)));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function pageFor(mode) {
  for (let i = 0; i < 100; i++) {
    const page = app
      .windows()
      .find((p) => !p.isClosed() && p.url().includes("mode=" + mode));
    if (page) {
      page.setDefaultTimeout(12000);
      return page;
    }
    await sleep(80);
  }
  throw Error("Missing window: " + mode + " " + errors.join(","));
}
let lastTime = 0;
async function capture(mode, hint, cancel = false) {
  await sleep(Math.max(0, 950 - (Date.now() - lastTime)));
  await app.evaluate((_, id) => globalThis.__readfinchTest.shortcut(id), mode);
  lastTime = Date.now();
  const overlay = await pageFor("capture");
  await overlay.locator(".capture-hint").filter({ hasText: hint }).waitFor();
  await overlay.waitForFunction(
    () => document.querySelector(".capture-overlay img")?.naturalWidth > 0,
  );
  const win = await app.browserWindow(overlay);
  for (let i = 0; i < 80 && !(await win.evaluate((w) => w.isVisible())); i++)
    await sleep(40);
  assert.ok(await win.evaluate((w) => w.isVisible()));
  const closing = (error) => {
    if (!overlay.isClosed()) throw error;
  };
  const closed = overlay.waitForEvent("close");
  if (cancel) await overlay.keyboard.press("Escape").catch(closing);
  else
    await overlay
      .evaluate(() =>
        window.readfinch.call("crop", {
          x: 0,
          y: 0,
          width: innerWidth,
          height: innerHeight,
          viewportWidth: innerWidth,
          viewportHeight: innerHeight,
        }),
      )
      .catch(closing);
  await closed;
  // Destruction of the renderer can precede the native window's closed event.
  for (let i = 0; i < 100 && !(await win.evaluate((w) => w.isDestroyed())); i++)
    await sleep(20);
  assert.ok(await win.evaluate((w) => w.isDestroyed()));
}
try {
  const main = await app.firstWindow();
  await main.locator("#root > *").first().waitFor();
  const state = await main.evaluate(() => window.readfinch.call("snapshot"));
  assert.deepEqual(state.shortcutErrors, []);
  await app.evaluate(({ desktopCapturer, nativeImage }, base64) => {
    const frame = nativeImage.createFromBuffer(Buffer.from(base64, "base64"));
    if (frame.isEmpty()) throw Error("Missing capture fixture");
    const getSources = async () => [
      { display_id: "fixture", thumbnail: frame },
    ];
    desktopCapturer.getSources = getSources;
    if (desktopCapturer.getSources !== getSources) throw Error("Missing mock");
  }, image);
  await capture("captureTranslate", "自动识别并翻译", true);
  assert.equal(requests.length, 0);
  await capture("capture", "松开后自动识别");
  const panel = await pageFor("panel");
  await panel.locator("[data-panel-command=retry]").waitFor();
  assert.match(await panel.locator(".source-editor").inputValue(), /你好/);
  assert.equal(requests.length, 0);
  await capture("captureTranslate", "自动识别并翻译");
  await panel
    .locator(".rf-translation")
    .filter({ hasText: "测试译文" })
    .waitFor();
  assert.equal(requests.length, 1);
  assert.match(JSON.stringify(requests[0].messages), /你好/);
  assert.doesNotMatch(JSON.stringify(requests[0].messages), /data:image/);
  await panel.getByText("校对文字", { exact: true }).click();
  await panel.locator(".source-editor").fill("Edited OCR text");
  await panel.getByRole("button", { name: "重新识别", exact: true }).click();
  await panel.waitForFunction(() =>
    document.querySelector(".source-editor")?.value.includes("你好"),
  );
  assert.equal(requests.length, 1);
  await main.evaluate(async () => {
    const { config, revision } = await window.readfinch.call("snapshot");
    config.defaults.ocrProfileId = "vision-fixture";
    await window.readfinch.call("saveConfig", { config, revision });
  });
  await capture("captureTranslate", "确认在线识别并翻译");
  const start = panel.getByRole("button", { name: "识别并翻译", exact: true });
  await start.waitFor();
  await panel.keyboard.press("Control+r");
  await sleep(150);
  assert.equal(requests.length, 1);
  await start.click();
  await panel
    .locator(".rf-translation")
    .filter({ hasText: "测试译文" })
    .waitFor();
  assert.deepEqual(
    requests.map((r) => r.model),
    ["text-test", "vision-test", "text-test"],
  );
  assert.match(
    JSON.stringify(requests.at(-1).messages),
    /Text in the sample\./,
  );
  response = " ";
  await capture("captureTranslate", "确认在线识别并翻译");
  await start.click();
  await panel.locator("[data-panel-command=retry]").waitFor();
  assert.equal(requests.length, 4);
  assert.equal(requests.at(-1).model, "vision-test");
  await app.evaluate(({ clipboard }) => {
    globalThis.fixtureCopies = [];
    const write = async (value) => {
      globalThis.fixtureCopies.push(value);
    };
    const read = async () => "existing text";
    clipboard.writeText = write;
    clipboard.readText = read;
    if (clipboard.writeText !== write || clipboard.readText !== read)
      throw Error("Missing mock clipboard");
  });
  const copies = () => app.evaluate(() => globalThis.fixtureCopies);
  const before = await panel.evaluate(
    async () => (await window.readfinch.call("interactionGet")).id,
  );
  await capture("captureCopy", "在本机识别并复制文字", true);
  assert.deepEqual(await copies(), []);
  await capture("captureCopy", "在本机识别并复制文字");
  for (let n = 0; n < 120 && !(await copies()).length; n++) await sleep(100);
  const copied = await copies();
  assert.equal(copied.length, 1);
  assert.match(copied[0], /你好/);
  assert.equal(
    requests.length,
    4,
    "Silent OCR must stay offline with a remote provider selected",
  );
  assert.equal(
    await panel.evaluate(
      async () => (await window.readfinch.call("interactionGet")).id,
    ),
    before,
  );
  const readClipboard = (id) =>
    app.evaluate((_, key) => globalThis.__readfinchTest.shortcut(key), id);
  await readClipboard("clipboard");
  await panel.getByText("existing text", { exact: true }).waitFor();
  assert.equal(requests.length, 4);
  await readClipboard("clipboardTranslate");
  await panel
    .locator(".rf-translation")
    .filter({ hasText: "测试译文" })
    .waitFor();
  assert.equal(requests.length, 5);
  assert.match(JSON.stringify(requests.at(-1).messages), /existing text/);
  await app.evaluate(({ clipboard }, base64) => {
    const readImage = async () => [
      {
        types: ["image/png"],
        getType: async () =>
          new Blob([Buffer.from(base64, "base64")], { type: "image/png" }),
      },
    ];
    clipboard.readText = async () => "";
    clipboard.read = readImage;
    if (clipboard.read !== readImage)
      throw Error("Missing mock clipboard image");
  }, image);
  await sleep(950);
  await readClipboard("clipboardTranslate");
  await start.waitFor();
  assert.equal(requests.length, 5);
  response = "Clipboard image.";
  await start.click();
  await panel
    .locator(".rf-translation")
    .filter({ hasText: "测试译文" })
    .waitFor();
  assert.deepEqual(
    requests.slice(5).map((item) => item.model),
    ["vision-test", "text-test"],
  );
  await app.evaluate(({ clipboard }) => {
    clipboard.readText = async () => "T".repeat(100001);
  });
  await sleep(950);
  await readClipboard("clipboardTranslate");
  await panel.waitForFunction(
    () => {
      const notice = document.querySelector(".rf-source > [role=status]");
      return (
        notice?.checkVisibility() &&
        notice.textContent.includes("剪贴板内容过长") &&
        document.querySelector(".rf-source-text")?.textContent.length === 100000
      );
    },
    undefined,
    { polling: 100 },
  );
  assert.equal(requests.length, 7);
  console.log(
    "Clipboard review, direct translation, online OCR confirmation and truncation passed.",
  );
  assert.deepEqual(errors, []);
  console.log(
    "Capture keys passed. Cancel, review, offline OCR, translation, retry, online confirmation, empty response and silent local copy.",
  );
} finally {
  await app.close();
  server.close();
}
