// Run with node --import tsx scripts/provider-setup-smoke.mjs after npm run build.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { _electron as electron } from "playwright";
import { defaultConfig } from "../src/shared/config.ts";

const dir = path.resolve(".local/provider-setup-" + Date.now());
await mkdir(dir, { recursive: true });
console.log(dir);
const requests = [];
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
  assert.equal(requests.length, 0);
  assert.deepEqual(errors, []);
  console.log(
    "OCR management and a missing model both open the intended provider without sending text",
  );
} catch (error) {
  if (main && !main.isClosed())
    await main.screenshot({ path: path.join(dir, "failure.png") });
  if (panel && !panel.isClosed())
    console.error(await panel.locator("body").innerText());
  throw error;
} finally {
  await app?.close();
  server.closeAllConnections();
  server.close();
}
