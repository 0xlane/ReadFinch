import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import english from "../src/shared/en.json";
import { translate } from "../src/shared/i18n";

test("English messages preserve each numbered argument", () => {
  const args = (text: string) => (text.match(/\{\d+\}/g) ?? []).sort();
  for (const [source, message] of Object.entries(english)) {
    assert.deepEqual(args(message), args(source), source);
  }
});

test("selection bridge statuses and replacement errors are available in English", async () => {
  // These strings originate outside TypeScript but are displayed in settings
  // and in the result panel through the same translation table.
  for (const file of [
    "native/windows/SelectionBridge.cs",
    "native/macos/SelectionBridge.swift",
  ]) {
    const source = await readFile(file, "utf8");
    const messages = source.matchAll(
      /(?:message\s*=|"message"\s*:|(?:Timeout)?Exception\()\s*"([^"\r\n]+)"/gu,
    );
    let checked = 0;
    for (const [, text] of messages) {
      if (!/\p{Script=Han}/u.test(text)) continue;
      assert.doesNotMatch(translate(text, "en"), /\p{Script=Han}/u, text);
      checked++;
    }
    assert.ok(checked, file);
  }
});
