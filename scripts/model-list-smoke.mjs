// Run with node --import tsx scripts/model-list-smoke.mjs after npm run build.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { _electron as electron } from "playwright";
import { defaultConfig } from "../src/shared/config.ts";

const dir = path.resolve(".local/model-list-" + Date.now());
await mkdir(dir, { recursive: true });
console.log(dir);
let response;
const server = createServer((req, res) => {
  if (req.url !== "/v1/models" || !response) return res.writeHead(404).end();
  response.resolve(res);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const config = defaultConfig();
config.appearance.language = "zh-CN";
config.selection.automatic = false;
for (const key in config.shortcuts) config.shortcuts[key] = "";
for (const action of config.actions) action.shortcut = "";
const selected = "demo/mid";
Object.assign(config.providers[0], {
  model: selected,
  endpoint: "http://127.0.0.1:" + server.address().port + "/v1",
  requiresKey: false,
});
await writeFile(path.join(dir, "config.json"), JSON.stringify(config));
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const errors = [];
let app, main;
try {
  app = await electron.launch({
    args: [".", "--data-dir=" + dir, "--settings"],
    env,
  });
  main = await app.firstWindow();
  main.on("pageerror", (e) => errors.push(e.message));
  main.setDefaultTimeout(7000);
  const button = (name) => main.getByRole("button", { name, exact: true });
  await button("API 提供商").click();
  const model = main.getByRole("combobox", { name: "模型", exact: true });
  const url = main.getByLabel("API 基础地址", { exact: true });
  const refresh = button("获取模型列表");
  const current = main.locator(
    ".model-dropdown [data-active=true] > span:first-child",
  );
  const options = ["demo/alpha", selected, "demo/omega"];
  async function load(during, models = options, status = 200) {
    response = Promise.withResolvers();
    const timer = setTimeout(
      () => response?.reject(Error("Model request did not reach the fixture")),
      8000,
    );
    let res;
    try {
      await refresh.click();
      res = await response.promise;
    } finally {
      clearTimeout(timer);
      response = null;
    }
    await during();
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ data: models.map((id) => ({ id })) }));
    await refresh.waitFor();
  }
  const focused = (field) =>
    field.evaluate((el) => el === document.activeElement);
  await load(() => url.focus());
  assert.ok(
    await focused(url),
    "Refreshing models stole focus from the API address",
  );
  assert.equal(await model.getAttribute("aria-expanded"), "false");
  await model.click();
  await main.getByText("demo/alpha", { exact: true }).waitFor();
  assert.equal(await current.innerText(), selected);
  console.log(
    "A completed request updates the list in the background after focus moves away",
  );
  await load(async () => {
    await model.press("ArrowDown");
    assert.equal(await current.innerText(), "demo/omega");
  }, [...options, "demo/beta"]);
  assert.equal(await current.innerText(), "demo/omega");
  console.log("Keyboard highlight follows the model ID across inserted rows");

  await load(async () => {
    await model.fill("ome");
  });
  assert.equal(await model.inputValue(), "ome");
  assert.equal(await current.innerText(), "demo/omega");
  await load(() => model.press("Escape"));
  assert.equal(await model.getAttribute("aria-expanded"), "false");
  assert.equal(await model.inputValue(), selected);
  console.log("Search text and dismissal survive late responses");

  await load(async () => {});
  assert.ok(await focused(model));
  assert.equal(await current.innerText(), selected);
  await model.press("Enter");
  assert.equal(await model.inputValue(), selected);
  console.log("An uninterrupted refresh opens on the configured model");
  await load(() => url.focus(), [], 503);
  await main.getByRole("alert", { name: "获取模型列表失败" }).waitFor();
  assert.ok(await focused(url));
  await load(async () => {}, []);
  await main
    .getByText("接口未返回模型，可直接输入自定义 ID。", { exact: true })
    .waitFor();
  assert.equal(await main.locator(".model-dropdown [role=status]").count(), 1);
  assert.equal(await main.locator(".model-fetch-note").count(), 0);
  assert.equal(await model.inputValue(), selected);
  await main
    .locator(".model-input-field")
    .screenshot({ path: path.join(dir, "empty.png") });
  await model.press("Escape");
  await main.locator(".model-fetch-note").waitFor();
  await load(async () => {});
  assert.equal(await current.innerText(), selected);
  const state = await main.evaluate(() => window.readfinch.call("snapshot"));
  assert.equal(state.config.providers[0].model, selected);
  console.log("Empty and failed refreshes keep the model and allow retry");
  assert.deepEqual(errors, []);
} catch (error) {
  if (main && !main.isClosed())
    await main
      .screenshot({ path: path.join(dir, "failure.png"), timeout: 2500 })
      .catch(() => {});
  throw error;
} finally {
  await app?.close();
  server.closeAllConnections();
  server.close();
}
