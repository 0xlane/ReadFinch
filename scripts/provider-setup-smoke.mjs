// Run with node --import tsx scripts/provider-setup-smoke.mjs after npm run build.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { _electron as electron } from "playwright";
import { capturePanel } from "./capture-panel.mjs";
import { defaultConfig, OFFLINE_OCR_ID } from "../src/shared/config.ts";

const dir = path.resolve(".local/provider-setup-" + Date.now());
await mkdir(dir, { recursive: true });
console.log(dir);
const requests = [];
let usedCustomAuth = false;
let usedEditedKey = false;
const server = createServer(async (req, res) => {
  if (req.method === "GET") {
    res
      .writeHead(200, { "content-type": "application/json" })
      .end('{"data":[]}');
    return;
  }
  let raw = "";
  for await (const chunk of req) raw += chunk;
  requests.push(JSON.parse(raw));
  usedEditedKey = req.headers.authorization === "Bearer local-test-updated";
  usedCustomAuth = req.headers.authorization === "Bearer local-header-fixture";
  res.writeHead(200, { "content-type": "text/event-stream" });
  res.end(
    'data: {"choices":[{"delta":{"content":"Fixture translation"}}]}\n\ndata: [DONE]\n\n',
  );
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const config = defaultConfig();
config.appearance.language = "zh-CN";
config.selection.automatic = false;
config.cache.enabled = false;
config.noteSuggestion.enabled = false;
for (const name in config.shortcuts) config.shortcuts[name] = "";
for (const action of config.actions) action.shortcut = "";
const first = config.providers[0];
Object.assign(first, {
  name: "First account",
  endpoint: "http://127.0.0.1:" + server.address().port + "/v1",
  model: "",
  requiresKey: false,
});
const second = {
  ...first,
  id: "second",
  name: "Second account",
  requiresKey: true,
  modelKind: "vision",
  model: "fixture-vision",
};
config.providers.push(second);
config.defaults.ocrProfileId = second.id;
config.actions.find((a) => a.id === "translate").providerId = second.id;
await writeFile(path.join(dir, "config.json"), JSON.stringify(config));
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
let app, main, panel;
try {
  app = await electron.launch({
    args: [".", "--data-dir=" + dir, "--settings"],
    env,
  });
  const errors = [];
  app.on("window", (page) =>
    page.on("pageerror", (e) => errors.push(e.message)),
  );
  main = await app.firstWindow();
  main.setDefaultTimeout(7000);
  await main.locator(".settings-content").waitFor();
  const button = (page, name) =>
    page.getByRole("button", { name, exact: true });
  const input = () =>
    main.evaluate(() =>
      window.readfinch.call("panelOpen", {
        source: "empty",
        actionId: "translate",
      }),
    );
  const selected = async (id) => {
    await main.waitForFunction(
      (expected) =>
        document.querySelector(".provider-form-column")?.dataset.providerId ===
        expected,
      id,
    );
    const active = main.locator('.provider-select[aria-current="true"]');
    assert.equal(
      await active.getAttribute("aria-label"),
      id === first.id ? first.name : second.name,
    );
  };
  const focused = (selector) =>
    main.waitForFunction((selector) => {
      const el = document.activeElement;
      if (!el?.matches(selector)) return false;
      const bounds = el.getBoundingClientRect();
      const content = document
        .querySelector(".settings-content")
        .getBoundingClientRect();
      return bounds.top >= content.top && bounds.bottom <= content.bottom;
    }, selector);
  await input();
  panel =
    app.windows().find((w) => w.url().includes("mode=panel")) ??
    (await app.waitForEvent("window", (w) => w.url().includes("mode=panel")));
  panel.setDefaultTimeout(7000);
  const source = panel.getByLabel("原文", { exact: true });
  const configure = button(panel, "配置文字模型");
  const draft = "Please keep this first translation draft.";
  await source.fill(draft);
  await source.press("Enter");
  await panel.getByText("请为「Second account」填写 API Key。").waitFor();
  await button(panel, "展开原文").click();
  const context = panel.locator(".source-supplement textarea");
  await context.fill("This is a test for a first-time reader.");
  await configure.click();
  await selected(second.id);
  await focused("#provider-key");
  assert.equal(
    await main.locator("#provider-key").getAttribute("type"),
    "password",
  );
  await main.screenshot({ path: path.join(dir, "key.png") });
  assert.equal(requests.length, 0);
  console.log(
    "Setup opens the assigned account and focuses its missing API key",
  );

  const nativePanel = await app.browserWindow(panel);
  const visible = () => nativePanel.evaluate((win) => win.isVisible());
  const closeSettings = () =>
    main.evaluate(() => window.readfinch.call("window", { command: "close" }));
  const back = button(main, "返回浮窗");
  await back.waitFor();
  assert.equal(await visible(), false);
  await closeSettings();
  assert.equal(await visible(), true);
  await configure.click();
  await back.waitFor();
  await focused("#provider-key");
  const endpoint = main.getByLabel("API 基础地址", { exact: true });
  await endpoint.fill("invalid");
  assert.equal(await endpoint.inputValue(), "invalid");
  assert.equal(await main.locator("#provider-key").inputValue(), "");
  await back.click();
  await main.locator(".alert.error").filter({ hasText: "HTTP(S)" }).waitFor();
  assert.equal(await visible(), false);
  await endpoint.fill(second.endpoint);
  await main.locator("#provider-key").fill("local-test-fixture");
  await back.click();
  // A background-unthrottled Electron page may report visible while hidden.
  // Wait until the main process has actually ended this setup session.
  await back.waitFor({ state: "detached" });
  assert.equal(await visible(), true);
  const state = await main.evaluate(() => window.readfinch.call("snapshot"));
  assert.ok(state.credentialIds.includes("text:second"));
  const run = button(panel, "运行「翻译」");
  await run.waitFor();
  assert.equal(await panel.locator(".rf-source-text").innerText(), draft);
  assert.equal(
    await context.inputValue(),
    "This is a test for a first-time reader.",
  );
  assert.equal(await panel.locator(".panel-error").count(), 0);
  assert.equal(requests.length, 0);
  await capturePanel(app, panel, path.join(dir, "resume.png"));
  const setKey = (value) =>
    main.evaluate(
      (value) =>
        window.readfinch.call("saveCredential", { id: "text:second", value }),
      value,
    );
  await button(panel, "保持浮窗").click();
  await setKey("");
  await configure.click();
  await focused("#provider-key");
  assert.equal(await visible(), true);
  assert.equal(await back.count(), 0);
  await setKey("local-test-fixture");
  await run.waitFor();
  // Only leaving settings can flush this edit. A pinned panel can send the
  // next request before the usual 650 ms debounce has elapsed.
  const start = Date.now();
  await main.clock.install({ time: start });
  await main.clock.pauseAt(start + 5000);
  try {
    await main.locator("#provider-key").fill("local-test-updated");
    await closeSettings();
    assert.equal(await visible(), true);
    await button(panel, "取消置顶").click();
    assert.equal(requests.length, 0);
    await run.click();
    await panel.getByText("Fixture translation").waitFor();
    assert.ok(usedEditedKey, "The first request must use the edited API key");
  } finally {
    await main.clock.resume();
  }
  console.log(
    "Pinned panels stay open and immediately use the updated credential",
  );
  assert.equal(requests.length, 1);
  assert.equal(requests[0].model, second.model);
  assert.ok(JSON.stringify(requests[0].messages).includes(draft));
  assert.ok(JSON.stringify(requests[0].messages).includes("first-time reader"));
  console.log(
    "Closing setup restores the original text and context and waits for an explicit request",
  );

  const setHeaders = (value) =>
    main.evaluate((args) => window.readfinch.call("providerHeaders", args), {
      id: second.id,
      endpoint: second.endpoint,
      value: JSON.stringify(value),
    });
  await setKey("");
  await setHeaders({ "X-Project": "readfinch" });
  await button(panel, "重新生成").click();
  await configure.waitFor();
  await setHeaders({ aUtHoRiZaTiOn: "Bearer local-header-fixture" });
  await run.waitFor();
  const publicState = await panel.evaluate(() =>
    window.readfinch.call("snapshot"),
  );
  assert.ok(!JSON.stringify(publicState).includes("local-header-fixture"));
  assert.equal(requests.length, 1);
  await run.click();
  await panel.getByText("Fixture translation").waitFor();
  assert.equal(requests.length, 2);
  assert.equal(usedCustomAuth, true);
  await setHeaders({});
  await button(panel, "重新生成").click();
  await configure.waitFor();
  console.log(
    "Only auth headers satisfy setup and their values stay out of panel snapshots",
  );

  await main.evaluate(() =>
    window.readfinch.call("settingsOpen", { tab: "text" }),
  );
  await button(main, first.name).click();
  await selected(first.id);
  await button(main, "截图识别").click();
  await button(main, "管理 API 提供商").click();
  await selected(second.id);
  await main.evaluate(async (id) => {
    const { config, revision } = await window.readfinch.call("snapshot");
    config.actions.find((a) => a.id === "translate").providerId = id;
    await window.readfinch.call("saveConfig", { config, revision });
  }, first.id);
  await input();
  await source.fill("Which provider will handle this?");
  await source.press("Enter");
  await panel.getByText("请为「First account」选择文字模型。").waitFor();
  await configure.click();
  await selected(first.id);
  await focused('.provider-model-control [role="combobox"]');
  await main.screenshot({ path: path.join(dir, "model.png") });
  await back.waitFor();
  await button(main, "截图识别").click();
  await back.waitFor();
  const nativeMain = await app.browserWindow(main);
  await nativeMain.evaluate((win) => win.setSize(760, 610));
  await main.waitForFunction(() => innerWidth < 800);
  const setLanguage = (language) =>
    main.evaluate(async (language) => {
      const { config, revision } = await window.readfinch.call("snapshot");
      config.appearance.language = language;
      await window.readfinch.call("saveConfig", { config, revision });
    }, language);
  for (const language of ["en", "zh-CN"]) {
    await setLanguage(language);
    const control = button(
      main,
      language === "en" ? "Back to panel" : "返回浮窗",
    );
    await control.waitFor();
    await main.screenshot({
      path: path.join(dir, "return-narrow-" + language + ".png"),
    });
    assert.ok(
      await control.evaluate((b) => {
        const rect = b.getBoundingClientRect();
        const search = document.querySelector(".settings-search");
        return (
          rect.right <= innerWidth &&
          (!search || search.getBoundingClientRect().right <= rect.left)
        );
      }),
    );
  }
  const { setupSessionId } = await main.evaluate(() =>
    window.readfinch.call("settingsLocation"),
  );
  assert.ok(setupSessionId);
  await input();
  await source.fill("A different draft");
  await back.waitFor({ state: "detached" });
  await main.evaluate(
    (sessionId) =>
      window.readfinch.call("window", { command: "returnToPanel", sessionId }),
    setupSessionId,
  );
  assert.equal(await nativeMain.evaluate((win) => win.isVisible()), true);
  await button(panel, "收起浮窗").click();
  await closeSettings();
  assert.equal(await visible(), false);
  assert.equal(await source.inputValue(), "A different draft");
  assert.equal(requests.length, 2);
  assert.deepEqual(errors, []);
  console.log(
    "OCR management and a missing model both open the intended provider without sending text",
  );

  // A speech-only account can be the only provider on a fresh installation.
  await main.evaluate(
    async ({ id, offline }) => {
      const { config, revision } = await window.readfinch.call("snapshot");
      config.providers = config.providers.filter((p) => p.id === id);
      Object.assign(config.providers[0], {
        model: "tts-fixture",
        modelKind: "speech",
      });
      config.defaults.ocrProfileId = offline;
      config.tts.onlineProviderId = id;
      await window.readfinch.call("saveConfig", { config, revision });
    },
    { id: first.id, offline: OFFLINE_OCR_ID },
  );
  await input();
  await source.fill("Recover from voice only");
  await configure.waitFor();
  assert.equal(
    await panel.getByLabel("文字提供商", { exact: true }).count(),
    0,
  );
  await source.press("Enter");
  await panel.getByText("先配置此指令使用的文字模型，即可开始处理。").waitFor();
  assert.equal(
    await panel.getByLabel("文字提供商", { exact: true }).count(),
    0,
  );
  assert.equal(await panel.locator(".panel-error").count(), 0);
  await button(panel, "展开原文").click();
  await context.fill("Keep the context too");
  await configure.click();
  await selected(first.id);
  await focused('.provider-model-control [role="combobox"]');
  const field = main.locator('.provider-model-control [role="combobox"]');
  await field.fill("gpt-4.1-mini");
  await field.press("Enter");
  const change = main.getByRole("dialog", { name: "更改模型用途？" });
  await change.waitFor();
  assert.match(await change.innerText(), /在线朗读/);
  assert.match(await change.innerText(), /不使用在线服务/);
  await change.getByRole("button", { name: "确认更改" }).click();
  await back.click();
  // The saved model can enable Run in a still-hidden panel before the
  // return command finishes. Wait for the setup session to end first.
  await back.waitFor({ state: "detached" });
  await run.waitFor();
  assert.equal(await visible(), true);
  assert.equal(await context.inputValue(), "Keep the context too");
  assert.equal(requests.length, 2);
  await run.click();
  await panel.getByText("Fixture translation").waitFor();
  assert.equal(requests.length, 3);
  assert.equal(requests.at(-1).model, "gpt-4.1-mini");
  assert.match(
    JSON.stringify(requests.at(-1).messages),
    /Recover from voice only/,
  );
  assert.match(
    JSON.stringify(requests.at(-1).messages),
    /Keep the context too/,
  );
  assert.deepEqual(errors, []);
  console.log(
    "A speech-only setup offers the model editor instead of an empty provider menu and keeps the draft",
  );
} catch (error) {
  if (main && !main.isClosed() && (await main.evaluate(() => !document.hidden)))
    await main
      .screenshot({ path: path.join(dir, "failure.png"), timeout: 1500 })
      .catch(() => {});
  if (panel && !panel.isClosed())
    console.error(await panel.locator("body").innerText());
  throw error;
} finally {
  await app?.close();
  server.closeAllConnections();
  server.close();
}
