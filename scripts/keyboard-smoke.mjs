// Run with node --import tsx scripts/keyboard-smoke.mjs after npm run build.
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { waitForConfig } from "./wait-for-config.mjs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { _electron as electron } from "playwright";
import { defaultConfig } from "../src/shared/config.ts";

const dir = path.resolve(".local/keyboard-" + Date.now());
await mkdir(dir, { recursive: true });
console.log(dir);
const config = defaultConfig(["zh-CN"]);
config.appearance.language = "zh-CN";
config.selection.automatic = false;
for (const key in config.shortcuts) config.shortcuts[key] = "";
for (const action of config.actions) action.shortcut = "";
config.providers.push({
  ...config.providers[0],
  id: "voice-fixture",
  model: "tts-fixture",
  modelKind: "speech",
  name: "语音测试服务",
});
config.tts.onlineProviderId = "voice-fixture";
config.tts.customVoices = ["茉莉", "春风", "long-name-" + "x".repeat(120)];
config.tts.defaultVoice = "api:茉莉";
await writeFile(path.join(dir, "config.json"), JSON.stringify(config));

const env = { ...process.env, READFINCH_TEST_HOOKS: "1" };
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [".", "--data-dir=" + dir, "--settings"],
  env,
});
const main = await app.firstWindow();
main.setDefaultTimeout(5000);
const errors = [];
main.on("pageerror", (error) => errors.push(error.message));
const button = (name) => main.getByRole("button", { name, exact: true });
const combo = (name) => main.getByRole("combobox", { name, exact: true });
const ime = (field, key, legacy = false) =>
  field.dispatchEvent("keydown", {
    key,
    isComposing: !legacy,
    keyCode: legacy ? 229 : 0,
  });
async function checkPicker(field, query) {
  await field.click();
  await field.fill(query);
  await main.locator("[role=option][data-active=true]").first().waitFor();
  const before = await field.getAttribute("aria-activedescendant");
  for (const key of ["ArrowDown", "Enter", "Escape"]) {
    await ime(field, key, key === "Enter");
    assert.equal(await field.getAttribute("aria-expanded"), "true", key);
    assert.equal(
      await field.getAttribute("aria-activedescendant"),
      before,
      key,
    );
    assert.equal(await field.inputValue(), query);
  }
  await field.press("Escape");
  assert.equal(await field.getAttribute("aria-expanded"), "false");
}

try {
  const excluded = main.getByRole("textbox", { name: /不启用划词的应用/ });
  const persisted = (expected) =>
    waitForConfig(main, (config) =>
      isDeepStrictEqual(config.selection.excludedApps, expected),
    );
  await excluded.fill("editor.exe");
  await excluded.press("End");
  await excluded.press("Enter");
  await persisted(["editor.exe"]);
  assert.equal(await excluded.inputValue(), "editor.exe\n");
  await excluded.pressSequentially("mail.exe");
  await excluded.press("Enter");
  await excluded.press("Enter");
  await excluded.pressSequentially("  Writing App  ");
  await persisted(["editor.exe", "mail.exe", "Writing App"]);
  assert.equal(
    await excluded.inputValue(),
    "editor.exe\nmail.exe\n\n  Writing App  ",
  );
  await excluded.press("Tab");
  assert.equal(
    await excluded.inputValue(),
    "editor.exe\nmail.exe\nWriting App",
  );
  await excluded.fill("   \n\n");
  await persisted([]);
  await excluded.press("Tab");
  assert.equal(await excluded.inputValue(), "");
  console.log(
    "Application exclusions keep newlines while typing and save only trimmed, nonempty names",
  );
  const valid = Array.from({ length: 100 }, (_, i) => "editor-" + i);
  await excluded.fill(valid.join("\n"));
  await persisted(valid);
  const tooMany = [...valid, "one more app"].join("\n");
  await excluded.fill(tooMany);
  const problem = main.locator("#excluded-apps-error");
  await problem.waitFor();
  assert.match(await problem.innerText(), /100.*101/);
  assert.equal(await excluded.getAttribute("aria-invalid"), "true");
  const cache = main.getByRole("switch", { name: "启用结果缓存" });
  await cache.click();
  await waitForConfig(
    main,
    (next) => next.cache.enabled !== config.cache.enabled,
  );
  await persisted(valid);
  await button("快捷键").click();
  await button("通用").click();
  assert.equal(await excluded.inputValue(), tooMany);
  await excluded.focus();
  await ime(excluded, "Escape");
  assert.equal(await excluded.inputValue(), tooMany);
  await excluded.press("Escape");
  assert.equal(await excluded.inputValue(), valid.join("\n"));
  await problem.waitFor({ state: "detached" });
  await excluded.fill("editor\n\n" + "x".repeat(201));
  assert.match(await problem.innerText(), /第 3 行.*200/);
  await excluded.press("Backspace");
  await persisted(["editor", "x".repeat(200)]);
  await problem.waitFor({ state: "detached" });
  assert.equal(await excluded.getAttribute("aria-invalid"), "false");
  console.log(
    "Invalid lists remain editable without blocking other changes. Escape reverts and valid corrections save.",
  );
  const selectMail = () =>
    app.evaluate(() =>
      globalThis.__readfinchTest.select({
        app: "Mail",
        token: "mail-fixture",
        text: "Synthetic mail selection",
        x: 320,
        y: 180,
        canReplace: false,
      }),
    );
  const hasSelection = (page) =>
    page.evaluate(
      async () => (await window.readfinch.call("selectionGet")) !== null,
    );
  await selectMail();
  assert.ok(
    await main.evaluate(
      async () =>
        (await window.readfinch.call("selectionGet"))?.token === "mail-fixture",
    ),
    "manual selection still works with automatic selection paused",
  );
  await excluded.fill("Mail");
  await persisted(["Mail"]);
  assert.equal(await hasSelection(main), false);
  await selectMail();
  assert.equal(await hasSelection(main), false);
  console.log(
    "Application exclusions also block selection reads from settings",
  );
  if (process.platform === "win32") {
    const names = [
      ...Array.from({ length: 12 }, (_, i) => "sample-" + i),
      "Mail.EXE",
    ];
    await excluded.fill(names.join("\n"));
    await persisted(names);
    await button("快捷键").click();
    await selectMail();
    await main.evaluate(() =>
      window.readfinch.call("selectionOpen", { token: "mail-fixture" }),
    );
    const fallback =
      app.windows().find((w) => w.url().includes("mode=panel")) ??
      (await app.waitForEvent("window", (w) => w.url().includes("mode=panel")));
    fallback.setDefaultTimeout(5000);
    await fallback.getByText("已在「Mail」停用划词").waitFor();
    const session = await fallback.evaluate(() =>
      window.readfinch.call("interactionGet"),
    );
    assert.equal(session.text, "");
    assert.equal(session.selection, undefined);
    assert.equal(await hasSelection(fallback), false);
    await fallback.screenshot({ path: path.join(dir, "excluded.png") });
    await fallback.getByRole("button", { name: "查看排除名单" }).click();
    await excluded.waitFor();
    await main.waitForFunction(() => {
      const input = document.activeElement;
      if (!(input instanceof HTMLTextAreaElement)) return false;
      const box = input.getBoundingClientRect();
      return (
        box.top >= 44 &&
        box.bottom <= innerHeight &&
        input.value.slice(input.selectionStart, input.selectionEnd) ===
          "Mail.EXE" &&
        input.scrollTop + input.clientHeight >= input.scrollHeight - 4
      );
    });
    await main.screenshot({ path: path.join(dir, "exclusions.png") });
    await persisted(names);
    console.log(
      "Excluded selections keep the text out of the panel and link to the matched rule",
    );
  }
  const target = combo("目标语言");
  const focusedOption = (value) =>
    main.waitForFunction(
      (value) =>
        document.activeElement instanceof HTMLOptionElement &&
        document.activeElement.value === value,
      value,
    );
  const cancelChoice = async (field, key) => {
    const original = await field.inputValue();
    await field.click();
    await main.keyboard.press(key);
    assert.equal(await main.locator("select:open").count(), 1);
    assert.equal(await field.inputValue(), original);
    await main.keyboard.press("Escape");
    assert.equal(await main.locator("select:open").count(), 0);
    assert.equal(await field.inputValue(), original);
  };
  await cancelChoice(target, "ArrowDown");
  await target.press("d");
  await focusedOption("Deutsch");
  const sourceLanguage = combo("源语言");
  await sourceLanguage.focus();
  assert.equal(await main.locator("select:open").count(), 0);
  assert.equal(
    await sourceLanguage.evaluate((s) => s === document.activeElement),
    true,
  );
  assert.equal(await target.inputValue(), config.defaults.targetLanguage);
  if (await combo("缓存时长").isDisabled()) await cache.click();
  await cancelChoice(combo("缓存时长"), "End");
  await target.press("d");
  await focusedOption("Deutsch");
  assert.equal(await target.inputValue(), config.defaults.targetLanguage);
  await main.keyboard.press("Tab");
  assert.equal(await target.inputValue(), config.defaults.targetLanguage);
  await target.press("End");
  await focusedOption("Español");
  const native = await app.browserWindow(main);
  await native.evaluate((w) => w.hide());
  await main.locator("select:open").waitFor({ state: "detached" });
  await native.evaluate((w) => w.show());
  await main.waitForFunction(() => document.hasFocus());
  const saved = await main.evaluate(() => window.readfinch.call("snapshot"));
  assert.deepEqual(saved.config.defaults, config.defaults);
  assert.equal(saved.config.cache.minutes, config.cache.minutes);
  assert.equal(
    await target.locator('option[value="Deutsch"]').getAttribute("aria-label"),
    "德语 (Deutsch)",
  );
  await combo("界面语言").selectOption("en");
  const englishTarget = combo("Target language");
  await englishTarget.waitFor();
  assert.equal(
    await englishTarget.locator("button").innerText(),
    "Simplified Chinese",
  );
  for (const [keys, value] of [
    ["g", "Deutsch"],
    ["d", "Deutsch"],
    ["ko", "한국어"],
    ["es", "Español"],
    ["zh-TW", "繁體中文"],
  ]) {
    await englishTarget.click();
    for (const key of keys) await main.keyboard.press(key);
    await focusedOption(value);
    await main.keyboard.press("Escape");
    assert.equal(
      await englishTarget.inputValue(),
      config.defaults.targetLanguage,
    );
  }
  await combo("Interface language").selectOption("zh-CN");
  await target.waitFor();
  assert.equal(await target.locator("button").innerText(), "简体中文");
  console.log(
    "Language names, native spellings and codes match after a live locale switch",
  );
  await target.press("Home");
  await main.keyboard.press("ArrowDown");
  await focusedOption("English");
  await main.keyboard.press("Enter");
  await waitForConfig(main, (c) => c.defaults.targetLanguage === "English");
  await button("快捷键").click();
  await button("通用").click();
  assert.equal(await target.inputValue(), "English");
  console.log(
    "Browsing settings, Escape, Tab and window hide keep defaults until a choice is confirmed",
  );

  await button("API 提供商").click();
  const model = combo("模型");
  await checkPicker(model, "gpt");
  assert.equal(await model.inputValue(), config.providers[0].model);
  await model.fill("gpt-5.4");
  await model.press("Enter");
  assert.equal(
    await model.inputValue(),
    "gpt-5.4",
    "Exact model ID wins over a longer prefix match",
  );
  await model.fill("gpt-5.4");
  await model.press("ArrowDown");
  const chosen = await main
    .locator(".model-dropdown [data-active=true] span")
    .first()
    .innerText();
  await model.press("Enter");
  assert.equal(
    await model.inputValue(),
    chosen,
    "An explicit keyboard choice wins",
  );
  console.log(
    "Exact model ID and explicit keyboard choice both win over prefix matches",
  );
  await button("文本转语音").click();
  await cancelChoice(combo("在线朗读提供商"), "Home");
  const voice = combo("兜底音色");
  await checkPicker(voice, "春");
  assert.equal(await voice.inputValue(), "茉莉");
  await voice.click();
  const voices = main.locator(".tts-options");
  const activeVoice = voices.locator('[data-active="true"]');
  await main.screenshot({ path: path.join(dir, "voices.png") });
  assert.equal(await activeVoice.getAttribute("aria-selected"), "true");
  assert.ok(
    await activeVoice.evaluate((item) => {
      const box = item.parentElement.getBoundingClientRect();
      const rect = item.getBoundingClientRect();
      return box.top <= rect.top && box.bottom >= rect.bottom;
    }),
  );
  await voice.press("Enter");
  assert.equal(await voice.inputValue(), "茉莉");
  await voice.press("ArrowDown");
  assert.equal(await activeVoice.getAttribute("aria-selected"), "true");
  await voice.press("ArrowDown");
  assert.match(await activeVoice.innerText(), /春风/);
  await voice.press("Enter");
  assert.equal(await voice.inputValue(), "春风");
  await main.keyboard.type("nova");
  assert.equal(await voice.inputValue(), "nova");
  assert.equal(await activeVoice.locator("span").innerText(), "nova");
  await voice.press("Escape");
  assert.equal(await voice.inputValue(), "春风");
  await main.keyboard.insertText("茉");
  assert.equal(await voice.inputValue(), "茉");
  await voice.press("Enter");
  assert.equal(await voice.inputValue(), "茉莉");
  console.log(
    "Typing again after choosing or cancelling replaces the voice label",
  );
  const mainWindow = await app.browserWindow(main);
  const size = await mainWindow.evaluate((window) => window.getContentSize());
  await mainWindow.evaluate((window) => window.setContentSize(770, 560));
  await main.waitForFunction(() => innerWidth <= 771);
  await voice.click();
  await voice.fill("long-name");
  await main.screenshot({ path: path.join(dir, "voices-narrow.png") });
  assert.ok(
    await voices.evaluate((list) => list.scrollWidth <= list.clientWidth + 1),
  );
  await voice.press("Escape");
  await mainWindow.evaluate(
    (window, size) => window.setContentSize(...size),
    size,
  );
  console.log("Reopening a voice keeps it visible and selected until changed");
  // Use language-neutral names to exercise the language index, irrespective
  // of which voices the host actually has installed.
  await main.evaluate(() => {
    const samples = [
      { name: "Aoi", lang: "ja-JP" },
      { name: "Brook", lang: "en_US" },
      { name: "Sophie", lang: "fr-FR" },
    ];
    speechSynthesis.getVoices = () =>
      samples.map((v) => ({ ...v, localService: true, voiceURI: v.name }));
    speechSynthesis.dispatchEvent(new Event("voiceschanged"));
  });
  const languageVoice = combo("语言音色");
  await languageVoice.click();
  for (const [query, name] of [
    ["日语", "Aoi"],
    ["本机 英语", "Brook"],
    ["en-US", "Brook"],
    ["ＦＲＥＮＣＨ", "Sophie"],
    ["在线 春", "春风"],
  ]) {
    await languageVoice.fill(query);
    assert.equal(await voices.getByRole("option").count(), 1, query);
    assert.equal(await activeVoice.locator("span").first().textContent(), name);
  }
  await languageVoice.fill("日语");
  await main.screenshot({ path: path.join(dir, "language-search.png") });
  await languageVoice.press("Escape");
  console.log("Voice search matches localized languages, tags and source");
  await button("自定义 AI 指令").click();
  await button("添加 AI 指令").click();
  await button("空白").click();
  await button("选择指令图标").click();
  const icon = main.getByLabel("搜索图标", { exact: true });
  const picker = main.getByRole("dialog", { name: "选择指令图标" });
  const grid = picker.locator(".glyph-grid");
  const firstRowVisible = () => grid.evaluate((el) => el.scrollTop === 0);
  const scrollToEnd = () =>
    grid.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
      return el.scrollTop;
    });
  const searchY = (await icon.boundingBox()).y;
  for (const query of ["tabler:book-2", "not-an-existing-icon-123", "book"]) {
    await icon.fill(query);
    assert.ok(
      Math.abs((await icon.boundingBox()).y - searchY) < 1,
      "search moved while filtering",
    );
  }
  const pager = picker.locator("footer small");
  assert.equal(await pager.innerText(), "1/2");
  assert.ok((await scrollToEnd()) > 0);
  await button("下一页").click();
  assert.equal(await pager.innerText(), "2/2");
  assert.ok(await firstRowVisible());
  assert.ok(await button("下一页").isDisabled());
  await main.keyboard.press("Enter");
  assert.equal(await pager.innerText(), "2/2");
  await button("上一页").click();
  assert.equal(await pager.innerText(), "1/2");
  assert.ok(await button("上一页").isDisabled());
  await icon.fill("");
  await button("Tabler").click();
  assert.ok((await scrollToEnd()) > 0);
  await button("Remix").click();
  assert.ok(await firstRowVisible());
  assert.ok((await scrollToEnd()) > 0);
  await icon.fill("arrow");
  assert.ok(await firstRowVisible());
  await picker.getByRole("button", { name: "全部", exact: true }).click();
  for (const [query, expected] of [
    ["书", "tabler:book"],
    ["ＴＡＢＬＥＲ：ＢＯＯＫ", "tabler:book"],
    ["arrow right", "tabler:arrow-right"],
    ["Remix translate", "ri:translate"],
    ["tabler:book-2", "tabler:book-2"],
  ]) {
    await icon.fill(query);
    assert.equal(
      await grid.locator("button").first().getAttribute("aria-label"),
      expected,
    );
  }
  assert.equal(
    await picker.locator("footer [role=status]").textContent(),
    "找到 1 个图标",
  );
  console.log(
    "Icon search stays put, new results start at the top and both page boundaries stay open",
  );
  const iconId = main.getByLabel("图标 ID", { exact: true });
  for (const key of ["ArrowDown", "Enter"]) {
    await ime(icon, key, key === "Enter");
    assert.ok(await icon.evaluate((el) => document.activeElement === el));
  }
  await icon.press("Enter");
  assert.equal(await icon.isVisible(), false);
  assert.equal(await iconId.inputValue(), "tabler:book-2");
  await button("选择指令图标").click();
  await icon.fill("book");
  const activeIcon = () =>
    main.evaluate(() => document.activeElement.ariaLabel);
  await icon.press("ArrowDown");
  assert.equal(await activeIcon(), "tabler:book");
  await main.keyboard.press("ArrowRight");
  assert.equal(await activeIcon(), "tabler:book-2");
  await main.keyboard.press("ArrowDown");
  assert.equal(
    await activeIcon(),
    await grid.locator("button").nth(7).getAttribute("aria-label"),
  );
  await main.keyboard.press("End");
  await main.keyboard.press("ArrowRight");
  assert.equal(await pager.innerText(), "2/2");
  assert.equal(
    await activeIcon(),
    await grid.locator("button").first().getAttribute("aria-label"),
  );
  await main.keyboard.press("PageUp");
  assert.equal(await activeIcon(), "tabler:book");
  await main.keyboard.press("Tab");
  assert.equal(await activeIcon(), "下一页");
  await main.keyboard.press("Shift+Tab");
  await main.keyboard.press("ArrowUp");
  assert.ok(await icon.evaluate((el) => document.activeElement === el));
  await icon.fill("ri:translate");
  await icon.press("ArrowDown");
  await main.keyboard.press("ArrowRight");
  await main.keyboard.press("Enter");
  assert.equal(await iconId.inputValue(), "ri:translate-2");
  assert.equal(await activeIcon(), "选择指令图标");
  await waitForConfig(main, (config) =>
    config.actions.some((a) => a.icon === "ri:translate-2"),
  );
  console.log(
    "Enter chooses the first match and the icon grid supports keyboard paging with one tab stop",
  );
  await button("选择指令图标").click();
  await icon.fill("书");
  await ime(icon, "Escape");
  assert.ok(await icon.isVisible());
  await icon.press("Escape");
  assert.equal(await icon.isVisible(), false);
  assert.equal(await iconId.inputValue(), "ri:translate-2");
  console.log("Model, voice and icon pickers leave candidate keys to the IME");
  const savedIcon = (expected) =>
    waitForConfig(main, (config) =>
      config.actions.some((a) => a.name === "新指令" && a.icon === expected),
    );
  await iconId.fill("tabler:book");
  await savedIcon("tabler:book");
  await iconId.press("End");
  await iconId.pressSequentially("-unknown");
  await savedIcon("ri:translate-2");
  assert.equal(await iconId.inputValue(), "tabler:book-unknown");
  assert.equal(await iconId.getAttribute("aria-invalid"), "true");
  await main
    .locator(".autosave-state")
    .filter({ hasText: "图标 ID 未保存" })
    .waitFor();
  await ime(iconId, "Escape", true);
  assert.equal(await iconId.inputValue(), "tabler:book-unknown");
  await iconId.press("Escape");
  assert.equal(await iconId.inputValue(), "ri:translate-2");
  await iconId.fill(" ＴＡＢＬＥＲ：ＢＯＯＫ－２ ");
  await iconId.press("Enter");
  await savedIcon("tabler:book-2");
  assert.equal(await iconId.inputValue(), "tabler:book-2");
  await iconId.fill("tabler:microscope");
  await savedIcon("tabler:microscope");
  await iconId.press("Escape");
  await savedIcon("tabler:book-2");
  await main.locator(".autosave-state").filter({ hasText: "已保存" }).waitFor();
  console.log(
    "Invalid icon IDs and cancelled edits restore the pre-edit icon even after a valid prefix was saved",
  );

  await main.evaluate(() =>
    window.readfinch.call("panelOpen", { source: "empty" }),
  );
  const panel =
    app.windows().find((w) => w.url().includes("mode=panel")) ??
    (await app.waitForEvent("window", (w) => w.url().includes("mode=panel")));
  panel.setDefaultTimeout(5000);
  panel.on("pageerror", (error) => errors.push(error.message));
  const source = panel.getByLabel("原文", { exact: true });
  await source.fill("还在输入");
  const win = await app.browserWindow(panel);
  for (const legacy of [false, true]) {
    await ime(source, "Escape", legacy);
    // A round trip after keydown lets any dismiss IPC run first.
    await panel.evaluate(() => window.readfinch.call("interactionGet"));
    assert.ok(await win.evaluate((window) => window.isVisible()));
    assert.equal(await source.inputValue(), "还在输入");
  }
  await source.press("Escape");
  await panel.evaluate(() => window.readfinch.call("interactionGet"));
  assert.equal(await win.evaluate((window) => window.isVisible()), false);
  console.log("Only an unhandled Escape dismisses the input panel");
  await button("通用").click();
  await excluded.waitFor();
  // Stop the renderer's debounce timer. The main process and its file writes
  // keep running, so only a flush on blur can satisfy these checks.
  const start = Date.now();
  await main.clock.install({ time: start });
  await main.clock.pauseAt(start + 5000);
  try {
    await excluded.fill("New editor");
    await excluded.press("Tab");
    await persisted(["New editor"]);
    await excluded.fill("Another app");
    await main.evaluate(() => window.dispatchEvent(new Event("blur")));
    await persisted(["Another app"]);
  } finally {
    await main.clock.resume();
  }
  console.log(
    "Leaving the list or switching windows saves pending exclusions before the debounce timer",
  );
  assert.deepEqual(errors, []);
} catch (error) {
  await main.screenshot({ path: path.join(dir, "failure.png") });
  throw error;
} finally {
  await app.close();
}
