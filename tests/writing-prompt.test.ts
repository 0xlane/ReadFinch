import assert from "node:assert/strict";
import test from "node:test";
import { actionMessages } from "../src/core/providers";
import { defaultConfig, type Action } from "../src/shared/config";
import {
  canonicalizeBuiltinConfig,
  localizeBuiltinAction,
  localizeBuiltinConfig,
} from "../src/shared/action-language";
import {
  alignWritingSystem,
  definition,
  presetLayout,
} from "../src/shared/action-templates";
import { replacementText } from "../src/shared/result-text";

function copy(locale: "en" | "zh-CN"): Action {
  return {
    ...defaultConfig().actions.find((a) => a.id === "polish")!,
    ...definition("polish", locale),
    name: "My revision",
    id: "custom-revision",
  };
}

function contract(action: Action) {
  const [message] = actionMessages(action, {
    text: "Test selection",
    targetLanguage: "English",
  });
  const lines = message.content.split("\n");
  const keys = lines
    .filter((line) => line.startsWith('In "'))
    .map(
      (line) => JSON.parse(line.slice(3, line.indexOf('", ') + 1)) as string,
    );
  const schema = JSON.parse(lines.at(-1)!);
  return { keys, required: schema.required, system: message.content };
}

test("generated writing prompts follow literal field names over successive edits", () => {
  const action = copy("zh-CN");
  const fields = action.outputSchema!;
  const rename = (id: string, name: string) => {
    const next = fields.map((f) => (f.id === id ? { ...f, name } : f));
    action.system = alignWritingSystem(action.system, fields, next);
    fields.splice(0, fields.length, ...next);
  };
  const original = action.system;
  rename("improve-writing-improved", "修订正文");
  rename("improve-writing-summary", '意见 "简短" {{selection}}');
  const result = contract(action);
  assert.deepEqual(result.keys, [
    "场合",
    "标注",
    "修订正文",
    '意见 "简短" {{selection}}',
  ]);
  assert.deepEqual(result.required, result.keys);
  assert.doesNotMatch(result.system, /Test selection/);
  assert.equal(
    replacementText(
      JSON.stringify(
        Object.fromEntries(
          result.keys.map((name) => [
            name,
            name === "修订正文" ? "Reviewed." : null,
          ]),
        ),
      ),
      action,
    ),
    "Reviewed.",
  );
  rename("improve-writing-improved", "改后");
  rename("improve-writing-summary", "总评");
  assert.equal(action.system, original);
});

test("an older template copy with renamed fields is repaired without translating custom keys or prompts", () => {
  const config = defaultConfig();
  const custom = copy("en");
  custom.outputSchema![3].name = "My edit";
  custom.layout = presetLayout("polish", custom.outputSchema!, "en");
  config.actions.push(custom);
  const original = structuredClone(custom);
  const stored = canonicalizeBuiltinConfig(config);
  const repaired = stored.actions.at(-1)!;
  const result = contract(repaired);
  assert.deepEqual(result.keys, result.required);
  assert.ok(result.keys.includes("My edit"));
  assert.deepEqual({ ...repaired, system: custom.system }, original);
  assert.deepEqual(custom, original);
  assert.deepEqual(
    localizeBuiltinConfig(stored, "zh-CN").actions.at(-1),
    repaired,
  );
  assert.deepEqual(canonicalizeBuiltinConfig(stored), stored);
  custom.system += "\nKeep my custom remarks.";
  assert.deepEqual(localizeBuiltinAction(custom, "zh-CN", "English"), custom);
  assert.equal(
    alignWritingSystem(custom.system, custom.outputSchema!, []),
    custom.system,
  );
});

test("generated writing instructions only name model-generated text fields that still exist", () => {
  const action = copy("en");
  const fields = action.outputSchema!;
  const next = structuredClone(fields).filter(
    (f) => f.id !== "improve-writing-setting",
  );
  next.find((f) => f.id === "improve-writing-summary")!.source = "selection";
  next.find((f) => f.id === "improve-writing-annotations")!.type = "number";
  action.system = alignWritingSystem(action.system, fields, next);
  action.outputSchema = next;
  const result = contract(action);
  assert.deepEqual(result.keys, ["Revision"]);
  assert.deepEqual(result.required, ["Annotations", "Revision"]);
  assert.doesNotMatch(action.system, /undefined|Use tier error/);
  const both = localizeBuiltinAction(
    { ...action, id: "polish" },
    "zh-CN",
    "English",
  );
  const localized = contract(both);
  assert.deepEqual(localized.keys, ["改后"]);
  assert.ok(localized.required.includes("改后"));
});
