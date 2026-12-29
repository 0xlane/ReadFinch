// Run with node --import tsx scripts/provider-delete-smoke.mjs after npm run build.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { _electron as electron } from "playwright";
import { defaultConfig, OFFLINE_OCR_ID } from "../src/shared/config.ts";
import { waitForConfig } from "./wait-for-config.mjs";

const dir = path.resolve(".local/provider-deletion-" + Date.now());
await mkdir(dir, { recursive: true });
console.log(dir);
const config = defaultConfig();
config.appearance.language = "zh-CN";
config.selection.automatic = false;
for (const key in config.shortcuts) config.shortcuts[key] = "";
for (const action of config.actions) action.shortcut = "";
const primary = config.providers[0];
Object.assign(primary, {
  name: "Reader",
  model: "reader-text",
  endpoint: "http://127.0.0.1:1/v1",
  requiresKey: false,
});
const vision = {
  ...primary,
  id: "study",
  name: "Study",
  model: "study-vision",
  modelKind: "vision",
};
const speech = {
  ...primary,
  id: "audio",
  name: "Narration",
  model: "tts-fixture",
  modelKind: "speech",
};
const backup = {
  ...primary,
  id: "backup",
  name: "Backup",
  model: "backup-text",
};
config.providers.push(vision, speech, backup);
config.actions.find((a) => a.id === "translate").providerId = vision.id;
config.defaults.ocrProfileId = vision.id;
config.languageDetection = { mode: "llm", providerId: vision.id };
config.noteSuggestion.providerId = vision.id;
config.tts.onlineProviderId = speech.id;
await writeFile(path.join(dir, "config.json"), JSON.stringify(config));
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [".", "--data-dir=" + dir, "--settings"],
  env,
});
const main = await app.firstWindow();
main.setDefaultTimeout(6000);
const errors = [];
main.on("pageerror", (error) => errors.push(error.message));
const button = (name) => main.getByRole("button", { name, exact: true });
const del = main.locator(".provider-editor .provider-delete");
const dialog = main.getByRole("dialog", { name: "删除此提供商？" });
const confirm = dialog.getByRole("button", { name: "确认删除" });
const snapshot = () =>
  main.evaluate(async () => (await window.readfinch.call("snapshot")).config);
const checkRow = async (name, target) => {
  const row = dialog
    .locator("dl > div")
    .filter({ has: main.locator("dt", { hasText: name }) });
  assert.equal(await row.locator("dd").innerText(), target);
};
const cancel = async () => {
  await main.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  assert.ok(await del.evaluate((el) => el === document.activeElement));
};
try {
  await main.locator(".settings-content").waitFor();
  await main.evaluate(() =>
    window.readfinch.call("settingsOpen", { tab: "text" }),
  );
  await button(vision.name).click();
  const before = await snapshot();
  await del.dblclick();
  if (await dialog.isVisible()) await cancel();
  await del.focus();
  await main.keyboard.down("Enter");
  await dialog.waitFor();
  await main.keyboard.down("Enter");
  await main.keyboard.up("Enter");
  assert.ok(await dialog.isVisible());
  assert.ok(await confirm.evaluate((el) => el !== document.activeElement));
  assert.match(await dialog.innerText(), /Study/);
  assert.match(await dialog.innerText(), /翻译、猜你想存/);
  await checkRow("翻译", "Reader · reader-text");
  await checkRow("猜你想存", "Reader · reader-text");
  await checkRow("截图识别", "内置离线 OCR");
  await checkRow("语言检测", "基础检测 · 本机运行");
  await main.screenshot({ path: path.join(dir, "deletion.png") });
  await cancel();
  await del.click();
  await dialog.getByRole("button", { name: "取消" }).click();
  assert.deepEqual(await snapshot(), before);
  console.log(
    "Double click, held Enter, Escape and Cancel leave the provider and its assignments untouched",
  );

  await del.click();
  await confirm.press("Enter");
  await waitForConfig(
    main,
    (cfg) => !cfg.providers.some((p) => p.id === vision.id),
  );
  const after = await snapshot();
  assert.equal(
    after.actions.find((a) => a.id === "translate").providerId,
    null,
  );
  assert.equal(after.noteSuggestion.providerId, null);
  assert.equal(after.defaults.ocrProfileId, OFFLINE_OCR_ID);
  assert.equal(after.languageDetection.mode, "basic");
  assert.equal(after.defaults.textProfileId, primary.id);
  assert.ok(
    await button(primary.name).evaluate((el) => el === document.activeElement),
  );
  console.log(
    "The preview names the correct replacement for commands, suggestions, OCR and detection",
  );

  await button(speech.name).click();
  await del.click();
  await checkRow("在线朗读", "不使用在线服务");
  await confirm.click();
  await waitForConfig(main, (cfg) => cfg.tts.onlineProviderId === null);
  await button(primary.name).click();
  await del.click();
  for (const name of ["默认提供商", "翻译", "词典", "猜你想存"])
    await checkRow(name, "Backup · backup-text");
  await confirm.click();
  await waitForConfig(main, (cfg) => cfg.defaults.textProfileId === backup.id);
  assert.ok(await del.isDisabled());
  console.log(
    "Online speech and inherited commands update as previewed. The final text provider is protected",
  );

  await main.evaluate(
    async ({ primary, speech }) => {
      const { config, revision } = await window.readfinch.call("snapshot");
      config.providers.push(
        { ...primary, id: "blank", name: "Empty", model: "" },
        { ...primary, id: "locked", name: "Locked", requiresKey: true },
        speech,
        { ...primary, id: "disabled", name: "Disabled", enabled: false },
        primary,
        { ...primary, id: "other", name: "Other", model: "other-text" },
      );
      await window.readfinch.call("saveConfig", { config, revision });
    },
    { primary, speech },
  );
  await button(backup.name).click();
  await del.click();
  const next = dialog.getByRole("combobox", { name: "新的默认提供商" });
  assert.equal(await next.inputValue(), primary.id);
  assert.deepEqual(
    await next
      .locator("option")
      .evaluateAll((nodes) => nodes.map((n) => n.value)),
    [primary.id, "other", "locked"],
  );
  await next.selectOption("locked");
  await dialog.getByText("请为「Locked」填写 API Key。").waitFor();
  await cancel();
  assert.equal((await snapshot()).defaults.textProfileId, backup.id);
  await del.click();
  await next.selectOption("other");
  await checkRow("翻译", "Other · other-text");
  assert.equal(await dialog.locator('[role="status"]').count(), 0);
  await main.screenshot({ path: path.join(dir, "replacement.png") });
  await confirm.click();
  await waitForConfig(main, (cfg) => cfg.defaults.textProfileId === "other");
  assert.equal(await button("Other").getAttribute("aria-current"), "true");
  await button(primary.name).click();
  await del.click();
  assert.equal(await next.count(), 0);
  await confirm.click();
  await waitForConfig(
    main,
    (cfg) => !cfg.providers.some((p) => p.id === primary.id),
  );
  assert.equal((await snapshot()).defaults.textProfileId, "other");
  assert.equal(await button("Other").getAttribute("aria-current"), "true");
  console.log(
    "Choose a new default before removal. Prefer usable accounts, warn about missing keys and keep unrelated defaults",
  );
  assert.deepEqual(errors, []);
} catch (error) {
  await main.screenshot({ path: path.join(dir, "failure.png") });
  throw error;
} finally {
  await app.close();
}
