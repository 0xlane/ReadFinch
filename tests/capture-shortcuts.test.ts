import assert from "node:assert/strict";
import test from "node:test";
import { defaultConfig, parseConfig } from "../src/shared/config";
import { shortcutBindings } from "../src/shared/shortcuts";

test("direct clipboard translation stays opt-in and separate from reading", () => {
  const initial = defaultConfig();
  const legacy = structuredClone(initial);
  Reflect.deleteProperty(legacy.shortcuts, "clipboardTranslate");
  const config = parseConfig(legacy);
  assert.equal(config.shortcuts.clipboardTranslate, "");
  assert.equal(config.shortcuts.clipboard, initial.shortcuts.clipboard);
  assert.ok(
    !shortcutBindings(config).some((item) => item.id === "clipboardTranslate"),
  );
  config.shortcuts.clipboardTranslate = config.shortcuts.clipboard;
  assert.throws(() => parseConfig(config), /快捷键冲突/);
});

for (const [key, chord] of [
  ["captureTranslate", "Alt+S"],
  ["captureCopy", "Alt+C"],
] as const) {
  test(
    key + " uses a separate binding and respects previous preferences",
    () => {
      const config = defaultConfig();
      assert.equal(
        shortcutBindings(config).find((b) => b.id === key)?.key,
        chord,
      );
      assert.equal(config.shortcuts.capture, "Alt+Shift+S");
      const legacy = structuredClone(config);
      Reflect.deleteProperty(legacy.shortcuts, key);
      assert.equal(parseConfig(legacy).shortcuts[key], chord);
      const custom = structuredClone(legacy);
      custom.shortcuts.capture = chord;
      const read = parseConfig(custom);
      assert.equal(read.shortcuts.capture, chord);
      assert.equal(read.shortcuts[key], "");
      read.shortcuts.capture = "Alt+Shift+S";
      assert.equal(parseConfig(JSON.stringify(read)).shortcuts[key], "");
      const dormant = legacy.actions.find((item) => item.id === "dictionary")!;
      dormant.enabled = false;
      dormant.shortcut = chord.replace("Alt", "option");
      assert.equal(parseConfig(legacy).shortcuts[key], "");
      config.shortcuts[key] = "Control+Alt+K";
      assert.equal(parseConfig(config).shortcuts[key], "Control+Alt+K");
      config.shortcuts[key] = "";
      assert.equal(parseConfig(config).shortcuts[key], "");
      Reflect.deleteProperty(config.shortcuts, key);
      config.shortcuts.capture = "";
      assert.equal(parseConfig(config).shortcuts[key], "");
      config.shortcuts[key] = config.shortcuts.input;
      assert.throws(() => parseConfig(config), /快捷键冲突/);
    },
  );
}
