import test from "node:test";
import assert from "node:assert/strict";
import { reverseLanguages } from "../src/renderer/reverse-languages";
import {
  panelCommand,
  panelKeyLabel,
  panelKeys,
} from "../src/renderer/panel-shortcuts";

test("reverse translation uses the actual direction and never guesses an unknown source", () => {
  assert.deepEqual(reverseLanguages("auto", "en", "简体中文"), {
    source: "简体中文",
    target: "English",
  });
  assert.deepEqual(reverseLanguages("auto", "zh", "English"), {
    source: "English",
    target: "简体中文",
  });
  assert.deepEqual(reverseLanguages("繁體中文", "en", "zh-CN"), {
    source: "简体中文",
    target: "繁體中文",
  });
  assert.equal(reverseLanguages("auto", undefined, "English"), undefined);
  assert.equal(reverseLanguages("auto", "und", "English"), undefined);
  assert.equal(reverseLanguages("auto", "en", "English"), undefined);
});

function press(key: string, options: Partial<KeyboardEvent> = {}, mac = false) {
  return panelCommand(
    {
      key,
      ctrlKey: !mac,
      metaKey: mac,
      ...options,
    } as KeyboardEvent,
    mac,
  );
}

test("panel actions distinguish speech from pin and leave other modifiers alone", () => {
  for (const mac of [false, true]) {
    for (const [command, key] of Object.entries(panelKeys)) {
      const shifted = key.startsWith("Shift+");
      assert.equal(
        press(
          shifted ? key.slice(6) : key.toLowerCase(),
          { shiftKey: shifted },
          mac,
        ),
        command,
      );
    }
    assert.equal(press("=", {}, mac), "larger");
    assert.equal(press("+", { shiftKey: true }, mac), "larger");
    assert.equal(press("R", { shiftKey: true }, mac), undefined);
    assert.equal(press("s", { altKey: true }, mac), undefined);
    assert.equal(press("a", {}, mac), undefined);
    assert.equal(press("c", {}, mac), undefined);
    assert.equal(press("w", { ctrlKey: true, metaKey: true }, mac), undefined);
    assert.equal(press("r", { isComposing: true }, mac), undefined);
    assert.equal(press("r", { keyCode: 229 }, mac), undefined);
    assert.equal(press("s", { defaultPrevented: true }, mac), undefined);
    assert.equal(press("p", { ctrlKey: mac, metaKey: !mac }, mac), undefined);
  }
  assert.equal(panelKeyLabel("pin", true), "⌘ ⇧ P");
  assert.equal(panelKeyLabel("pin", false), "Ctrl+Shift+P");
});
