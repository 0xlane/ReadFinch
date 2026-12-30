// Run with node --import tsx scripts/feature-setup-smoke.mjs after npm run build.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { _electron as electron } from "playwright";
import { defaultConfig, parseConfig } from "../src/shared/config.ts";
import { waitForConfig } from "./wait-for-config.mjs";

const dir = path.resolve(".local/feature-setup-" + Date.now());
await mkdir(dir, { recursive: true });
console.log(dir);
const config = defaultConfig();
config.appearance.language = "zh-CN";
config.selection.automatic = false;
for (const key in config.shortcuts) config.shortcuts[key] = "";
for (const action of config.actions) action.shortcut = "";
const primary = Object.assign(config.providers[0], {
  name: "First",
  endpoint: "http://127.0.0.1:1/v1",
  model: "gpt-4.1-mini",
  customModel: true,
});
config.providers.push(
  { ...primary, id: "second", name: "Second" },
  { ...primary, id: "empty", name: "Empty", model: "", requiresKey: false },
  { ...primary, id: "local", name: "Local", requiresKey: false },
);
config.languageDetection = { mode: "llm", providerId: "second" };
config.actions.find((a) => a.id === "dictionary").providerId = "second";
config.actions.find((a) => a.id === "sentence").providerId = "empty";
config.actions.find((a) => a.id === "translate").providerId = "local";
await writeFile(
  path.join(dir, "config.json"),
  JSON.stringify(parseConfig(config)),
);
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [".", "--data-dir=" + dir, "--settings"],
  env,
});
const main = await app.firstWindow();
main.setDefaultTimeout(6500);
const errors = [];
main.on("pageerror", (e) => errors.push(e.message));
const call = (method, args) =>
  main.evaluate(
    ([method, args]) => window.readfinch.call(method, args),
    [method, args],
  );
const active = main.locator(".provider-form-column");
const features = main.locator("#feature-providers");
const detection = main.locator("#language-detection");
const key = main.locator("#provider-key");
async function checkTarget(id, field) {
  await field.waitFor();
  assert.equal(await active.getAttribute("data-provider-id"), id);
  assert.ok(
    await field.evaluate((el) => {
      const box = el.getBoundingClientRect();
      return (
        el === document.activeElement &&
        box.top >=
          el.closest(".settings-content").getBoundingClientRect().top &&
        box.bottom <= innerHeight
      );
    }),
  );
}
try {
  await main.locator(".settings-content").waitFor();
  await call("settingsOpen", { tab: "text" });
  await features.waitFor();
  const add = (area, name) => area.getByRole("button", { name, exact: true });
  const first = add(features, "填写 API Key · First · 默认提供商");
  const dictionary = add(features, "填写 API Key · Second · 词典");
  const sentence = add(features, "选择模型 · Empty · 长难句分析");
  const detector = add(detection, "填写 API Key · Second · 语言检测");
  await detector.waitFor();
  assert.equal(await features.locator(".feature-setup").count(), 3);
  assert.equal(await detection.getByText("LLM 检测已启用").count(), 0);
  await first.click();
  await checkTarget(primary.id, key);
  await dictionary.press("Enter");
  await checkTarget("second", key);
  const headers = (value) =>
    call("providerHeaders", {
      id: "second",
      endpoint: primary.endpoint,
      value: JSON.stringify(value),
    });
  await headers({ "X-Project": "fixture" });
  await detector.click();
  await checkTarget("second", key);
  await headers({ Authorization: "Bearer fixture" });
  await detection.getByText("LLM 检测已启用").waitFor();
  assert.equal(await detector.count(), 0);
  assert.equal(await dictionary.count(), 0);
  assert.ok(await first.isVisible());
  console.log(
    "Feature and detection prompts focus their own account and recognize saved authentication headers only",
  );
  const basic = detection.getByRole("radio", { name: "基础", exact: true });
  const llm = detection.getByRole("radio", { name: "LLM", exact: true });
  const choice = detection.locator("select");
  await basic.check();
  await waitForConfig(main, (c) => c.languageDetection.mode === "basic");
  assert.equal(await choice.count(), 0);
  assert.match(
    await detection.locator(".detection-hint").innerText(),
    /Second/,
  );
  await llm.check();
  assert.equal(await choice.inputValue(), "second");
  await basic.check();
  await waitForConfig(main, (c) => c.languageDetection.mode === "basic");
  await call("settingsOpen", { tab: "general" });
  await detection.waitFor({ state: "detached" });
  await main.reload();
  await main.locator(".settings-content").waitFor();
  await call("settingsOpen", { tab: "text" });
  await basic.waitFor();
  assert.ok(await basic.isChecked());
  assert.match(
    await detection.locator(".detection-hint").innerText(),
    /Second/,
  );
  await llm.check();
  assert.equal(await choice.inputValue(), "second");
  await waitForConfig(
    main,
    (c) =>
      c.languageDetection.mode === "llm" &&
      c.languageDetection.providerId === "second",
  );
  console.log(
    "Local mode previews the previous detector. Returning to LLM mode restores that account even after Settings reloads",
  );
  await sentence.click();
  const model = active.getByRole("combobox", {
    name: "自定义模型 ID",
    exact: true,
  });
  await checkTarget("empty", model);
  await model.fill("gpt-4.1-mini");
  await sentence.waitFor({ state: "detached" });
  await waitForConfig(
    main,
    (c) => c.providers.find((p) => p.id === "empty").model === "gpt-4.1-mini",
  );
  await first.click();
  await checkTarget(primary.id, key);
  await key.fill("fixture-only");
  await first.waitFor({ state: "detached" });
  await main.locator("#provider-endpoint").fill(primary.endpoint + "/changed");
  await first.waitFor();
  assert.equal(await detector.count(), 0);
  assert.deepEqual(errors, []);
  console.log(
    "Choosing a model or adding a key clears the corresponding prompt. A different endpoint requires setup again",
  );
} finally {
  await app.close();
}
