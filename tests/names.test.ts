import assert from "node:assert/strict";
import test from "node:test";
import { defaultConfig } from "../src/shared/config";
import { createNotebase } from "../src/shared/notebases";
import { uniqueName } from "../src/shared/names";

test("generated names keep complete characters and reserve space for two-digit numbers", () => {
  const used = new Set<string>();
  const original = "X".repeat(71) + "e\u0301🐦🌙🏡!";
  for (let n = 1; n <= 12; n++) {
    const name = uniqueName(original, (s) => used.has(s), " · Copy");
    used.add(name);
    assert.equal(
      name,
      "X".repeat(n < 10 ? 71 : 70) +
        (n === 1 ? "e\u0301" : "") +
        " · Copy" +
        (n === 1 ? "" : " " + n),
    );
    assert.ok(name.length <= 80);
  }
});

test("automatic notebook names avoid splitting a grapheme, explicit duplicates still require a different name", () => {
  const config = defaultConfig();
  const action = { ...config.actions[0], name: "N".repeat(77) + "🐦!" };
  config.actions[0] = action;
  const first = createNotebase(config, action);
  const second = createNotebase(first, action);
  assert.equal(second.localNotebases.at(-1)?.name, "N".repeat(77) + " 2");
  assert.throws(() => createNotebase(first, action, action.name.toLowerCase()));
});
