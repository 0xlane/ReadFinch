import assert from "node:assert/strict";
import test from "node:test";
import { defaultConfig } from "../src/shared/config";
import { snapshotOutput, type OutputField } from "../src/shared/action-output";
import { getLocale, setLocale } from "../src/shared/i18n";
import { copyableResult, structuredResult } from "../src/shared/result-text";

function sample(id: string) {
  const action = defaultConfig().actions.find((item) => item.id === id)!;
  const { values, selection } = action.sample!;
  const fields = action.outputSchema!;
  const output = Object.fromEntries(
    fields
      .filter((f) => f.source === "model")
      .map((f) => [f.name, values[f.id]]),
  );
  return copyableResult(
    JSON.stringify(output),
    action.format,
    snapshotOutput(action),
    selection,
  );
}

test("built-in cards copy reading material without serialized word forms or sentence marks", () => {
  const dictionary = sample("dictionary");
  assert.match(dictionary, /句中词形\nblossoms\n/);
  assert.match(dictionary, /cherry blossoms/);
  const sentence = sample("sentence");
  assert.match(sentence, /主语 · Small observations\n句子的核心主语。/);
  assert.match(sentence, /定语 · carefully recorded/);
  assert.match(sentence, /谓语 · can lead to/);
  assert.match(sentence, /译文\n仔细记录/);
  assert.doesNotMatch(dictionary + sentence, /\[\{|"text"|"note"/);
  assert.equal(sample("polish"), "She goes to the library every week.");
});

const field: OutputField = {
  id: "sentence-analysis-annotations",
  name: "My parts",
  description: "",
  type: "string",
  source: "model",
};
function parts(value: string, changes: Partial<OutputField> = {}) {
  return copyableResult(
    JSON.stringify({ [field.name]: value }),
    "markdown",
    { outputSchema: [{ ...field, ...changes }] },
    value,
  );
}

test("renamed sentence annotations use card labels and keep explanations for every part", () => {
  const old = getLocale();
  try {
    setLocale("en");
    const marks = [
      { text: "jumped", type: "predicate", note: "What happened" },
      {
        text: "over the wall",
        role: "Direction",
        head: "jumped",
        obstacle: "A phrase",
        restore: "Restored",
        note: "Where it went",
      },
    ];
    assert.equal(
      parts(JSON.stringify(marks)),
      "Predicate · jumped\nWhat happened\n\nDirection · over the wall\nLinked word · jumped\nA phrase\nRestored\nWhere it went",
    );
    assert.equal(
      parts(JSON.stringify(marks), { id: "dictionary-context-term" }),
      "jumped · over the wall",
    );
    assert.equal(parts("[]"), "");
  } finally {
    setLocale(old);
  }
});

test("custom JSON, literal selections, incomplete data and plain translations survive copying", () => {
  const raw = '[{"text":"quoted","note":"First\\nSecond"}]';
  assert.equal(parts(raw, { id: "custom-output" }), raw);
  assert.equal(parts(raw, { source: "selection" }), raw);
  for (const value of [
    "already plain",
    raw.slice(0, -1),
    "[null]",
    '[{"text":"part","note":123}]',
    '{"key":"value"}',
  ])
    assert.equal(parts(value), value);
  const literal = '  {"term":"orange"}\n\n';
  assert.equal(copyableResult(literal, "markdown"), literal);
  assert.equal(
    copyableResult('{"code":"keep me"}', "dictionary"),
    '{"code":"keep me"}',
  );
});

test("old dictionary results copy all readable details, including memory tips", () => {
  const raw = JSON.stringify({
    term: "orange",
    phonetic: "/ɔrɪndʒ/",
    partOfSpeech: "noun",
    difficulty: "A1",
    definition: "a fruit",
    example: "An orange.",
    translation: "一个橙子。",
    memoryTips: "First\nSecond",
  });
  assert.equal(
    copyableResult("```json\n" + raw + "\n```\n", "dictionary"),
    "orange\n\n/ɔrɪndʒ/ · noun · A1\n\na fruit\n\nAn orange.\n一个橙子。\n\n记忆技巧\nFirst\nSecond",
  );
  assert.equal(
    copyableResult(
      '{"definition":"a fruit"}',
      "dictionary",
      undefined,
      "orange",
    ),
    "orange\n\na fruit",
  );
  assert.deepEqual(
    structuredResult('{"term":"orange","definition":"a fru', true),
    { term: "orange", definition: "a fru" },
  );
});
