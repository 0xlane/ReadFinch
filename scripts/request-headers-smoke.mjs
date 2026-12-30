// Run with node --import tsx scripts/request-headers-smoke.mjs after npm run build.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { _electron as electron } from "playwright";
import { defaultConfig } from "../src/shared/config.ts";

const dir = path.resolve(".local/headers-" + Date.now());
await mkdir(dir, { recursive: true });
console.log(dir);
const config = defaultConfig();
config.appearance.language = "zh-CN";
config.selection.automatic = false;
for (const key in config.shortcuts) config.shortcuts[key] = "";
for (const action of config.actions) action.shortcut = "";
const { id, endpoint } = Object.assign(config.providers[0], {
  name: "First",
  endpoint: "http://127.0.0.1:1/v1",
});
config.providers.push({ ...config.providers[0], id: "second", name: "Second" });
await writeFile(path.join(dir, "config.json"), JSON.stringify(config));

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [".", "--data-dir=" + dir, "--settings"],
  env,
});
const main = await app.firstWindow();
const native = await app.browserWindow(main);
const errors = [];
main.on("pageerror", (error) => errors.push(error.message));
main.setDefaultTimeout(6000);
const call = (method, arg) =>
  main.evaluate(
    ([method, arg]) => window.readfinch.call(method, arg),
    [method, arg],
  );
const open = () => call("settingsOpen", { tab: "text" });
const saved = () => call("providerHeaders", { id, endpoint });
const button = (name) => main.getByRole("button", { name, exact: true });
const show = button("显示请求头");
const hide = button("隐藏请求头");
const field = main.getByRole("textbox", { name: "自定义请求头", exact: true });
const advanced = main.locator(".provider-advanced");
const marker = "header-fixture";
const text = JSON.stringify({
  Authorization: "Bearer " + marker,
  "X-Project": "reader",
});
async function masked() {
  await show.waitFor();
  assert.equal(await field.count(), 0);
  assert.ok(
    !(await main.evaluate(
      (marker) => document.body.textContent.includes(marker),
      marker,
    )),
  );
}
const blur = () => main.evaluate(() => window.dispatchEvent(new Event("blur")));
try {
  await main.locator(".settings-content").waitFor();
  await open();
  await advanced.locator("summary").click();
  await field.fill(text);
  await hide.waitFor();
  await blur();
  await masked();
  assert.deepEqual(JSON.parse(await saved()), JSON.parse(text));
  console.log(
    "An empty header field is ready for editing. Window blur saves and conceals a valid draft",
  );
  await show.scrollIntoViewIfNeeded();
  await main.screenshot({ path: path.join(dir, "headers-hidden.png") });
  await show.click();
  await field.waitFor();
  assert.match(await field.innerText(), /header-fixture/);
  await field.fill('{"X-Project":"header-fixture-incomplete"');
  const error = main
    .getByRole("alert")
    .filter({ hasText: "请求头须为有效的 JSON 对象" });
  await error.waitFor();
  await blur();
  await masked();
  await show.press("Enter");
  await field.waitFor();
  assert.ok(await field.evaluate((node) => node === document.activeElement));
  assert.match(await field.innerText(), /header-fixture-incomplete/);
  assert.deepEqual(JSON.parse(await saved()), JSON.parse(text));
  await field.fill(text);
  await error.waitFor({ state: "detached" });
  await field.press("Shift+Tab");
  assert.ok(await hide.evaluate((node) => node === document.activeElement));
  await main.keyboard.press("Enter");
  await masked();
  assert.ok(await show.evaluate((node) => node === document.activeElement));
  console.log(
    "Invalid edits survive concealment without overwriting the saved headers",
  );

  const options = main.getByRole("textbox", {
    name: "提供商选项",
    exact: true,
  });
  const summary = advanced.locator("summary");
  const unsaved = summary.getByText("草稿未保存");
  const testHint = main.getByText("测试将沿用上次有效值");
  const optionsDraft = '{"seed":';
  await options.fill('{"seed":42}');
  await options.fill(optionsDraft);
  await show.click();
  await field.fill('{"X-Project":"header-fixture-incomplete"');
  await error.waitFor();
  await unsaved.waitFor();
  await summary.click();
  await advanced
    .locator(".provider-advanced-fields")
    .waitFor({ state: "hidden" });
  assert.ok(await unsaved.isVisible());
  assert.ok(await testHint.isVisible());
  await summary.click();
  await masked();
  assert.equal(await options.innerText(), optionsDraft);
  await show.click();
  assert.match(await field.innerText(), /header-fixture-incomplete/);
  await button("Second").click();
  await summary.click();
  await field.waitFor();
  assert.equal(await show.count(), 0);
  assert.equal(await unsaved.count(), 0);
  assert.notEqual(await options.innerText(), optionsDraft);
  await options.fill('{"frequency":');
  await unsaved.waitFor();
  await button("First").click();
  await unsaved.waitFor();
  await summary.click();
  await masked();
  assert.equal(await options.innerText(), optionsDraft);
  await call("settingsOpen", { tab: "general" });
  await advanced.waitFor({ state: "detached" });
  await open();
  await unsaved.waitFor();
  await summary.click();
  await masked();
  assert.equal(await options.innerText(), optionsDraft);
  await show.click();
  assert.match(await field.innerText(), /header-fixture-incomplete/);
  assert.deepEqual(JSON.parse(await saved()), JSON.parse(text));
  console.log(
    "Switching providers or tabs retains separate drafts. Headers stay hidden and saved values stay intact",
  );
  await button("恢复上次有效值 · 自定义请求头").click();
  await masked();
  assert.equal(await options.innerText(), optionsDraft);
  assert.ok(await unsaved.isVisible());
  await button("恢复上次有效值 · 提供商选项").click();
  await unsaved.waitFor({ state: "detached" });
  assert.equal(await testHint.count(), 0);
  assert.deepEqual(JSON.parse(await options.innerText()), { seed: 42 });
  assert.deepEqual(JSON.parse(await saved()), JSON.parse(text));
  console.log(
    "Both drafts survive collapsing advanced settings. Restoring each field leaves the other intact",
  );

  for (const command of ["close", "minimize"]) {
    await show.click();
    await field.waitFor();
    await call("window", { command });
    for (
      let i = 0;
      i < 50 &&
      !(await native.evaluate((w) => w.isMinimized() || !w.isVisible()));
      i++
    )
      await new Promise((resolve) => setTimeout(resolve, 40));
    assert.ok(await native.evaluate((w) => w.isMinimized() || !w.isVisible()));
    await open();
    await masked();
    await show.scrollIntoViewIfNeeded();
  }
  await advanced.locator("summary").click();
  await advanced.locator("summary").click();
  await masked();
  await show.click();
  assert.match(await field.innerText(), /header-fixture/);
  await field.fill("");
  await field.blur();
  assert.equal(await saved(), "");
  assert.equal(await hide.count(), 0);
  await button("Second").click();
  await unsaved.waitFor();
  await summary.click();
  assert.equal(await options.innerText(), '{"frequency":');
  await field.fill('{"X-Project":"unfinished"');
  await error.waitFor();
  await main.locator("#provider-endpoint").fill(endpoint + "/other");
  await unsaved.waitFor({ state: "detached" });
  await field.waitFor();
  assert.equal(await show.count(), 0);
  assert.equal(await error.count(), 0);
  assert.notEqual(await options.innerText(), '{"frequency":');
  assert.deepEqual(errors, []);
  console.log(
    "Tray close, minimize and reopening advanced settings hide saved values. Explicit clearing still works",
  );
} finally {
  await app.close();
}
