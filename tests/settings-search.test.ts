import assert from "node:assert/strict";
import test from "node:test";
import { defaultConfig } from "../src/shared/config";
import { translate, setLocale } from "../src/shared/i18n";
import { searchSettings, pageNames } from "../src/shared/settings-search";
import { panelShortcutRows } from "../src/shared/panel-shortcuts";
import { currentShortcutPlatform } from "../src/shared/shortcuts";

test("settings search matches page and section names, blanks and punctuation in both languages", () => {
  const config = defaultConfig();
  for (const locale of ["zh-CN", "en"] as const) {
    setLocale(locale);
    try {
      for (const [tab, label] of Object.entries(pageNames)) {
        for (const input of [label, translate(label, "en")])
          assert.equal(searchSettings(config, input)[0].tab, tab, input);
      }
      assert.equal(searchSettings(config, "AI指令")[0].tab, "actions");
      assert.equal(
        searchSettings(config, "ＡＰＩ－ｋｅｙ")[0].selector,
        ".provider-key-field",
      );
      assert.equal(
        searchSettings(config, "代理 API")[0].selector,
        ".provider-proxy",
      );
      assert.equal(
        searchSettings(config, "advanced options proxy")[0].advanced,
        true,
      );
      assert.equal(searchSettings(config, "快捷键")[0].section, undefined);
      assert.equal(
        searchSettings(config, "shortcuts").filter((m) => m.shortcutId).length,
        Object.keys(config.shortcuts).length +
          config.actions.length +
          panelShortcutRows(false).length,
      );
      assert.equal(
        searchSettings(config, "Alt+Shift+S")[0].shortcutId,
        "shortcut-capture",
      );
      assert.equal(
        searchSettings(config, "取词与入口").length,
        Object.keys(config.shortcuts).length,
      );
      assert.equal(
        searchSettings(config, "Alt+S")[0].shortcutId,
        "shortcut-captureTranslate",
      );
      assert.equal(
        searchSettings(config, "Alt+C")[0].shortcutId,
        "shortcut-captureCopy",
      );
      assert.equal(
        searchSettings(config, "剪贴板翻译")[0].shortcutId,
        "shortcut-clipboardTranslate",
      );
      for (const row of panelShortcutRows(
        currentShortcutPlatform() === "darwin",
      ))
        assert.equal(searchSettings(config, row.label)[0].shortcutId, row.id);
      assert.equal(
        searchSettings(config, "上次结果")[0].shortcutId,
        "shortcut-lastResult",
      );
      assert.equal(
        searchSettings(config, "Alt+Shift+A")[0].shortcutId,
        "shortcut-lastResult",
      );
      assert.equal(
        searchSettings(config, "中英互译")[0].selector,
        "#secondaryLanguage",
      );
      assert.equal(searchSettings(config, "shtcts").length, 0);
      assert.equal(searchSettings(config, "   ... ").length, 0);
    } finally {
      setLocale("zh-CN");
    }
  }
});
test("Mac modifier searches keep the symbol and only show matching bindings", () => {
  const config = defaultConfig();
  const mac = (query: string) => searchSettings(config, query, "darwin");
  assert.deepEqual(
    mac("⌘S").map((m) => m.shortcutId),
    ["shortcut-panel-save"],
  );
  assert.deepEqual(
    mac("⌥⇧A").map((m) => m.shortcutId),
    ["shortcut-lastResult"],
  );
  assert.equal(mac("Option + Shift + A")[0].shortcutId, "shortcut-lastResult");
  assert.equal(mac("⌘+")[0].shortcutId, "shortcut-panel-larger");
  assert.equal(mac("⌘-")[0].shortcutId, "shortcut-panel-smaller");
  assert.ok(mac("⌥").length > 1);
  assert.ok(mac("⌥").every((item) => item.chord?.includes("⌥")));
  assert.deepEqual(mac("⌘Z"), []);
});
test("custom commands and providers are searchable without indexing prompts or connection details", () => {
  const config = defaultConfig();
  config.actions.push({
    ...config.actions[1],
    id: "my-command",
    name: "音标 Quiz",
    prompt: "private prompt",
  });
  config.providers[0].name = "My local provider";
  config.providers[0].endpoint = "https://private.endpoint.example";
  const results = searchSettings(config, "音标-Quiz");
  assert.equal(results[0].actionId, "my-command");
  assert.equal(results[1].shortcutId, "shortcut-action-my-command");
  assert.equal(
    searchSettings(config, "My local")[0].providerId,
    config.providers[0].id,
  );
  assert.deepEqual(searchSettings(config, "private"), []);
});
