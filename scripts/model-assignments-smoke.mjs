// Run with node --import tsx scripts/model-assignments-smoke.mjs after npm run build.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { _electron as electron } from "playwright";
import { defaultConfig } from "../src/shared/config.ts";
import { waitForConfig } from "./wait-for-config.mjs";

const dir = path.resolve(".local/model-assignments-" + Date.now());
await mkdir(dir, { recursive: true });
console.log(dir);
const config = defaultConfig();
config.appearance.language = "zh-CN";
config.selection.automatic = false;
for (const key in config.shortcuts) config.shortcuts[key] = "";
for (const action of config.actions) action.shortcut = "";
Object.assign(config.providers[0], {
  endpoint: "http://127.0.0.1:1/v1",
});
const primary = config.providers[0];
primary.model = "gpt-4.1-mini";
primary.name = "Primary";
primary.customModel = true;
primary.builtinModel = "gpt-4.1-mini";
config.providers.push(
  { ...primary, model: "", id: "empty", name: "Empty" },
  { ...primary, id: "missing-key", name: "Archive" },
  { ...primary, id: "alternative", name: "Backup", requiresKey: false },
  {
    ...primary,
    id: "voice",
    name: "Narrator",
    model: "tts-1-hd",
    builtinModel: "tts-1-hd",
  },
);
config.tts.onlineProviderId = "voice";
config.defaults.ocrProfileId = primary.id;
config.languageDetection = { mode: "llm", providerId: primary.id };
config.actions.find((a) => a.id === "dictionary").providerId = primary.id;
config.noteSuggestion.providerId = primary.id;
await writeFile(path.join(dir, "config.json"), JSON.stringify(config));

// Simulate a new public directory misclassifying the assigned speech model.
const cache = path.join(dir, "model-directory");
await mkdir(cache, { recursive: true });
for (const source of ["modelsDev", "openRouter"]) {
  await writeFile(
    path.join(cache, source + ".json"),
    JSON.stringify({
      updated: Date.now(),
      entries: [
        { id: "openai/tts-1-hd", name: "Catalog fixture", kind: "text" },
      ],
    }),
  );
}

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [".", "--data-dir=" + dir, "--settings"],
  env,
});
const main = await app.firstWindow();

main.setDefaultTimeout(6500);
const errors = [];
main.on("pageerror", (error) => errors.push(error.message));
const button = (name) =>
  main.locator("#provider-config").getByRole("button", { name, exact: true });

const model = main.getByRole("combobox", {
  name: "自定义模型 ID",
  exact: true,
});
const review = button("查看更改");
const dialog = main.getByRole("dialog", { name: "更改模型用途？" });
const snapshot = () =>
  main.evaluate(async () => (await window.readfinch.call("snapshot")).config);
const pause = () => new Promise((resolve) => setTimeout(resolve, 750));
async function unchanged() {
  const state = await snapshot();
  assert.equal(state.providers[0].model, primary.model);
  assert.equal(state.defaults.textProfileId, primary.id);
  assert.equal(state.defaults.ocrProfileId, primary.id);
  assert.equal(state.languageDetection.mode, "llm");
  assert.equal(
    state.actions.find((a) => a.id === "dictionary").providerId,
    primary.id,
  );
  assert.equal(state.noteSuggestion.providerId, primary.id);
}
try {
  await main.locator(".settings-content").waitFor();
  await main.evaluate(() =>
    window.readfinch.call("settingsOpen", { tab: "text" }),
  );
  await model.waitFor();
  await unchanged();
  await model.fill("tts-1");
  await review.waitFor();
  await model.fill(primary.model);
  await model.blur();
  await pause();
  await unchanged();
  assert.equal(await review.count(), 0);
  await model.fill("");
  await model.pressSequentially("tts-1", { delay: 35 });
  await review.waitFor();
  assert.equal(await dialog.count(), 0);
  assert.ok(await button("测试连接").isDisabled());
  await model.press("Tab");
  await pause();
  await unchanged();
  assert.equal(
    await main.locator(".autosave-state").innerText(),
    "提供商草稿未保存",
  );
  assert.ok(
    await review.evaluate(
      (el) => el.getBoundingClientRect().bottom <= innerHeight,
    ),
  );
  await main.screenshot({ path: path.join(dir, "draft.png") });
  await button("Backup").click();
  await review.waitFor({ state: "detached" });
  assert.equal(await model.inputValue(), primary.model);
  assert.ok(await button("测试连接").isEnabled());
  await button("Primary").click();
  await review.waitFor();
  assert.equal(await model.inputValue(), "tts-1");
  await main.evaluate(() =>
    window.readfinch.call("settingsOpen", { tab: "general" }),
  );
  await model.waitFor({ state: "detached" });
  await main.evaluate(() =>
    window.readfinch.call("settingsOpen", { tab: "text" }),
  );
  await review.waitFor();
  assert.equal(await model.inputValue(), "tts-1");
  assert.ok(await button("测试连接").isDisabled());
  await unchanged();
  console.log(
    "Switching providers and tabs restores the proposed ID without applying it or moving any feature",
  );
  await model.press("Escape");
  await review.waitFor({ state: "detached" });
  assert.equal(await model.inputValue(), primary.model);
  assert.ok(await button("测试连接").isEnabled());
  console.log(
    "Transient IDs, blur and Escape leave the default, OCR, detection, command and suggestion assignments intact",
  );

  await model.fill("private");
  await model.press("Enter");
  await dialog.waitFor();
  assert.equal(await dialog.locator("dl div").count(), 1);
  assert.match(await dialog.innerText(), /内置离线 OCR/);
  await main.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  assert.equal(await model.inputValue(), primary.model);
  await unchanged();
  await main.locator(".provider-advanced summary").click();
  const capability = main.getByRole("combobox", {
    name: "模型能力",
    exact: true,
  });
  await capability.selectOption("speech");
  await dialog.waitFor();
  await dialog.getByRole("button", { name: "取消" }).click();
  assert.equal(await capability.inputValue(), "auto");
  await unchanged();
  await main.locator(".provider-advanced summary").click();
  console.log(
    "Manual capability changes show the affected features and can be canceled",
  );

  await model.fill("tts-1");
  await review.click();
  await dialog.waitFor();
  const fallback = dialog.getByRole("combobox", { name: "新的默认提供商" });
  assert.equal(await fallback.inputValue(), "alternative");
  assert.equal(await fallback.locator("option").count(), 2);
  const summary = await dialog.locator("dl").innerText();
  for (const item of [
    "默认提供商",
    "词典",
    "翻译",
    "猜你想存",
    "Backup",
    "内置离线 OCR",
    "基础检测",
  ])
    assert.ok(summary.includes(item), item);
  await fallback.selectOption("missing-key");
  await dialog
    .getByRole("status")
    .filter({ hasText: /Archive.*API Key/ })
    .waitFor();
  await main.screenshot({ path: path.join(dir, "review.png") });
  await dialog.getByRole("button", { name: "确认更改" }).click();
  await waitForConfig(main, (c) => c.defaults.textProfileId === "missing-key");
  const after = await snapshot();
  assert.equal(after.providers[0].model, "tts-1");
  assert.equal(after.defaults.ocrProfileId, "ocr-offline");
  assert.equal(after.languageDetection.mode, "basic");
  assert.equal(
    after.actions.find((a) => a.id === "dictionary").providerId,
    null,
  );
  assert.equal(after.noteSuggestion.providerId, null);
  assert.equal(after.tts.onlineProviderId, "voice");
  assert.equal(after.providers[1].model, "");
  console.log(
    "Confirmed model changes match the preview. Blank models are skipped, usable accounts rank first, and missing keys are identified",
  );
  await button("Narrator").click();
  await review.waitFor();
  const info = main.locator(".model-capability-line");
  assert.match(await info.innerText(), /语音合成/);
  assert.match(await info.innerText(), /Catalog fixture/);
  await main.getByRole("combobox", { name: "语音接口" }).waitFor();
  await main.getByRole("checkbox", { name: "输入自定义模型 ID" }).uncheck();
  await waitForConfig(
    main,
    (c) => !c.providers.find((p) => p.id === "voice").customModel,
  );
  assert.equal((await snapshot()).tts.onlineProviderId, "voice");
  assert.equal(await dialog.count(), 0);
  await button("展开模型列表").click();
  const selected = main.locator(
    '.model-dropdown [role="option"][aria-selected="true"]',
  );
  assert.match(await selected.innerText(), /语音合成/);
  await main.keyboard.press("Escape");
  await review.click();
  await dialog.waitFor();
  assert.match(await dialog.innerText(), /不使用在线服务/);
  await main.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  assert.equal((await snapshot()).tts.onlineProviderId, "voice");
  await review.click();
  await dialog.getByRole("button", { name: "确认更改" }).click();
  await waitForConfig(main, (c) => c.tts.onlineProviderId === null);
  assert.match(await info.innerText(), /文本/);
  assert.equal(await review.count(), 0);
  assert.equal((await snapshot()).defaults.textProfileId, "missing-key");
  console.log(
    "A directory refresh keeps the assigned voice usable until the user explicitly accepts the change",
  );
  assert.deepEqual(errors, []);
} catch (error) {
  await main.screenshot({ path: path.join(dir, "failure.png") });
  throw error;
} finally {
  await app.close();
}
