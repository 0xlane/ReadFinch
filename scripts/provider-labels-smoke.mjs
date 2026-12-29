// Run with node --import tsx scripts/provider-labels-smoke.mjs after npm run build.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { _electron as electron } from "playwright";
import { defaultConfig } from "../src/shared/config.ts";
import { waitForConfig } from "./wait-for-config.mjs";

const dir = path.resolve(".local/provider-labels-" + Date.now());
await mkdir(dir, { recursive: true });
console.log(dir);
const config = defaultConfig();
config.appearance.language = "en";
config.selection.automatic = false;
for (const key in config.shortcuts) config.shortcuts[key] = "";
for (const action of config.actions) action.shortcut = "";
Object.assign(config.providers[0], {
  endpoint: "http://127.0.0.1:1/v1",
});
for (let i = 1; i <= 20; i++)
  config.providers.push({
    ...config.providers[0],
    id: "account-" + i,
    name: "Account " + i,
  });
await writeFile(path.join(dir, "config.json"), JSON.stringify(config));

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
const field = (name) => main.getByRole("textbox", { name, exact: true });
const providers = async () =>
  JSON.parse(await readFile(path.join(dir, "config.json"), "utf8")).providers;
const go = (tab) =>
  main.evaluate((tab) => window.readfinch.call("settingsOpen", { tab }), tab);
async function addGoogle() {
  await button("Add provider").click();
  await main
    .getByRole("dialog")
    .getByRole("button", { name: "Google Translate", exact: true })
    .click();
}
async function language(value) {
  await go("general");
  await main
    .getByRole("combobox", { name: /^(界面语言|Interface language)$/ })
    .selectOption(value);
  await main.locator('html[lang="' + value + '"]').waitFor();
  await go("text");
}
async function visibleAccount(name) {
  await main.waitForFunction((name) => {
    const current = document.querySelector(
      '.provider-select[aria-current="true"]',
    );
    if (current?.ariaLabel !== name) return false;
    const list = current.closest(".provider-list").getBoundingClientRect();
    const row = current.parentElement.getBoundingClientRect();
    return (
      row.top >= Math.max(44, list.top - 1) &&
      row.bottom <= Math.min(innerHeight, list.bottom + 1)
    );
  }, name);
}
async function selectedField(selector) {
  await main.waitForFunction((selector) => {
    const el = document.querySelector(selector);
    if (!el || document.activeElement !== el) return false;
    const { top, bottom } = el.getBoundingClientRect();
    return (
      top >= 44 &&
      bottom <= innerHeight &&
      el.selectionStart === 0 &&
      el.selectionEnd === el.value.length
    );
  }, selector);
}
try {
  await main.locator(".settings-content").waitFor();
  const native = await app.browserWindow(main);
  await native.evaluate((win) => win.setContentSize(760, 560));
  await go("text");
  await main.getByText("1 feature", { exact: true }).waitFor();
  assert.equal(await field("Description").inputValue(), "OpenAI models");
  await main
    .getByRole("switch", { name: "Enable OpenAI", exact: true })
    .click();
  assert.equal(
    await main.locator(".provider-notice").innerText(),
    "Reassign Default provider before disabling OpenAI.",
  );
  await addGoogle();
  assert.equal(await field("Name").inputValue(), "Google Translate");
  await visibleAccount("Google Translate");
  await selectedField("#provider-name");
  assert.equal(
    await field("Description").inputValue(),
    "Text translation service",
  );
  await addGoogle();
  assert.equal(await field("Name").inputValue(), "Google Translate 2");
  await waitForConfig(
    main,
    (c) => c.providers.length === config.providers.length + 2,
  );
  await button("Google Translate").click();
  await button("Copy").click();
  await button("Google Translate Copy").waitFor();
  assert.equal(await field("Name").inputValue(), "Google Translate Copy");
  await visibleAccount("Google Translate Copy");
  await selectedField("#provider-name");
  await go("general");
  await main
    .getByRole("combobox", { name: "Interface language", exact: true })
    .waitFor();
  await go("text");
  await visibleAccount("Google Translate Copy");
  await main.evaluate(() =>
    window.readfinch.call("settingsOpen", {
      tab: "text",
      provider: { id: "account-1", field: "model" },
    }),
  );
  await visibleAccount("Account 1");
  await selectedField(".provider-model-control .model-anchor input");
  console.log(
    "Catalog, account form, duplicate names, assignment count and disable hint use the current language",
  );
  await button("Google Translate 2").click();
  await field("Name").fill("通用");
  await field("Description").fill("OpenAI 模型");
  await waitForConfig(main, (c) =>
    c.providers.some(
      (p) => p.name === "通用" && p.description === "OpenAI 模型",
    ),
  );
  const stored = await providers();
  assert.equal(
    stored.find((p) => p.preset === "google-translate").name,
    "Google 翻译",
  );
  await language("zh-CN");
  await main
    .getByRole("combobox", { name: "默认提供商", exact: true })
    .waitFor();
  await button("Google 翻译").click();
  assert.equal(await field("描述").inputValue(), "专注于文字翻译");
  await button("通用").click();
  assert.equal(await field("描述").inputValue(), "OpenAI 模型");
  await language("en");
  await button("Google Translate").waitFor();
  await button("通用").click();
  assert.equal(await field("Name").inputValue(), "通用");
  assert.equal(await field("Description").inputValue(), "OpenAI 模型");
  assert.deepEqual(await providers(), stored);
  await button("OpenAI").click();
  const assigned = main.getByRole("combobox", {
    name: "Default provider",
    exact: true,
  });
  const caption = assigned.locator("button");
  await field("Name").fill("Reading account");
  assert.equal(
    await caption.innerText(),
    "Reading account · " + config.providers[0].model,
  );
  const model = main.getByRole("combobox", { name: "Model", exact: true });
  await model.fill("gpt-5.4");
  await model.press("Enter");
  await waitForConfig(main, (c) => c.providers[0].model === "gpt-5.4");
  assert.equal(await caption.innerText(), "Reading account · gpt-5.4");
  assert.equal(await assigned.inputValue(), config.providers[0].id);
  console.log(
    "Existing assignments immediately show renamed accounts and changed models",
  );
  const prefix = "A".repeat(63) + "🐦" + "x".repeat(9);
  const longName = prefix + "🧑‍💻!";
  await field("Name").fill(longName);
  await waitForConfig(main, (c) => c.providers[0].name === longName);
  await button("Copy").click();
  await button(prefix + " Copy").waitFor();
  assert.equal(await field("Name").inputValue(), prefix + " Copy");
  const label = main.locator(
    '.provider-select[aria-current="true"] .rail-label',
  );
  for (const [value, side] of [
    [prefix + " Copy", "rtl"],
    ["🧑‍💻".repeat(12) + " · 公司 23", "rtl"],
    ["حساب الترجمة باللغة العربية 21", "ltr"],
  ]) {
    if ((await field("Name").inputValue()) !== value)
      await field("Name").fill(value);
    await main.waitForFunction(
      ([name, side]) => {
        const el = document.querySelector(
          '.provider-select[aria-current="true"] .rail-label',
        );
        return (
          el?.dataset.tail === name &&
          getComputedStyle(el, "::after").direction === side
        );
      },
      [value, side],
    );
    assert.ok(
      await label.evaluate(
        (el) =>
          el.clientHeight <=
          2 * parseFloat(getComputedStyle(el).lineHeight) + 1,
      ),
    );
    assert.equal(await button(value).getAttribute("title"), value);
  }
  await field("Name").fill("Account 21");
  await main.waitForFunction(
    () =>
      !document.querySelector(
        '.provider-select[aria-current="true"] .rail-label[data-tail]',
      ),
  );
  assert.equal(await label.innerText(), "Account 21");
  console.log(
    "Long names keep their distinguishing endings in both writing directions and short names regain the full row.",
  );
  for (const [preset, selector] of [
    ["custom", "#provider-endpoint"],
    ["openai", "#provider-key"],
  ]) {
    await button("Add provider").click();
    await main
      .getByRole("dialog")
      .locator('[data-provider-preset="' + preset + '"]')
      .click();
    await selectedField(selector);
    await visibleAccount(await field("Name").inputValue());
  }
  const height = await main.locator(".settings-content").evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    return window.innerHeight;
  });
  await native.evaluate((win) => win.setContentSize(805, 600));
  await main.waitForFunction((old) => window.innerHeight !== old, height);
  assert.ok(
    await main
      .locator(".settings-content")
      .evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight < 80),
  );
  console.log(
    "New, copied, restored and linked accounts remain visible without pulling readers away from feature assignments.",
  );
  assert.deepEqual(errors, []);
  console.log(
    "Language changes preserve all stored provider fields, including user text that matches unrelated UI labels",
  );
} catch (error) {
  await main.screenshot({ path: path.join(dir, "failure.png") });
  throw error;
} finally {
  await app.close();
}
