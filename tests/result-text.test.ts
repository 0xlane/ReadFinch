import assert from "node:assert/strict";
import test from "node:test";
import { defaultConfig } from "../src/shared/config";
import {
  snapshotOutput,
  streamingValues,
  type OutputField,
} from "../src/shared/action-output";
import { getLocale, setLocale } from "../src/shared/i18n";
import {
  canReplaceWith,
  copyableResult,
  replacementText,
  structuredResult,
  validateActionResult,
} from "../src/shared/result-text";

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
      "Predicate · jumped\nWhat happened\n\nDirection · over the wall\nLinked word · jumped\nKey point · A phrase\nRestored form · Restored\nWhere it went",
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

test("copied clause names match the current interface and retain custom roles", () => {
  const old = getLocale();
  const marks = JSON.stringify([
    {
      text: "Had I known",
      type: "adverbial",
      form: "clause",
      sense: "condition",
    },
    { text: "which I saw", role: "定语从句" },
    { text: "what I said", type: "object", form: "clause" },
    { text: "wherever", type: "adverbial", form: "clause", sense: "unknown" },
    { text: "beside", role: "Direction" },
  ]);
  try {
    setLocale("zh-CN");
    assert.match(parts(marks), /条件状语从句 · Had I known/);
    assert.match(parts(marks), /宾语从句 · what I said/);
    assert.match(parts(marks), /状语从句 · wherever/);
    setLocale("en");
    assert.match(parts(marks), /Conditional clause · Had I known/);
    assert.match(parts(marks), /Relative clause · which I saw/);
    assert.match(parts(marks), /Direction · beside/);
  } finally {
    setLocale(old);
  }
});

test("sentence explanations translate grammatical codes and distinguish restoration from notes", () => {
  const old = getLocale();
  const input = JSON.stringify([
    {
      text: "Tired",
      type: "adverbial",
      form: "past-participle",
      sense: "cause",
    },
    { text: "to wait", type: "object", form: "infinitive", sense: "unknown" },
    {
      text: "Had I known",
      type: "adverbial",
      form: "clause",
      sense: "condition",
      obstacle: "inversion",
      restore: "If I had known",
      note: "Suppose I knew.",
    },
  ]);
  try {
    setLocale("zh-CN");
    const zh = parts(input);
    assert.match(zh, /状语 · Tired\n过去分词 · 表示原因/);
    assert.match(zh, /宾语 · to wait\n不定式/);
    assert.match(
      zh,
      /条件状语从句 · Had I known\n难点 · 倒装\n还原 · If I had known\nSuppose I knew/,
    );
    assert.doesNotMatch(zh, /past-participle|inversion|unknown/);
    setLocale("en");
    assert.match(parts(input), /Past participle · Reason/);
    assert.match(
      parts(input),
      /Key point · Inversion\nRestored form · If I had known/,
    );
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

test("copying midway through a word form or sentence mark keeps only complete annotations", () => {
  const view = (id: string) => ({ outputSchema: [{ ...field, id }] });
  const copy = (raw: string, id: string) =>
    copyableResult(raw, "markdown", view(id), "", true);
  const forms = "dictionary-context-term";
  const items = [{ text: "took" }, { text: "off" }];
  const raw = JSON.stringify({ [field.name]: JSON.stringify(items) });
  for (let i = 0; i <= raw.length; i++) {
    const prefix = raw.slice(0, i);
    const expected =
      prefix.indexOf("}", raw.indexOf("off")) >= 0
        ? "took · off"
        : prefix.includes("}")
          ? "took"
          : "";
    assert.equal(copy(prefix, forms), expected, prefix);
  }
  const sentence = [
    { text: "left", role: "Action", note: 'He said "go".' },
    { text: "today", role: "Time", note: "Incomplete" },
  ];
  const line = JSON.stringify({ [field.name]: JSON.stringify(sentence) });
  const interrupted = line.slice(0, line.indexOf("Incomplete") + 2);
  assert.equal(copy(interrupted, field.id), 'Action · left\nHe said "go".');
  assert.equal(
    copy(interrupted, "other"),
    streamingValues(interrupted)[field.name],
  );
  assert.equal(parts("[unrelated]", { id: forms }), "[unrelated]");
  assert.equal(parts('[{"text":"took"}', { id: forms }), '[{"text":"took"}');
});

test("feedback-only writing copies the advice in reading order and cannot replace a selection", () => {
  const advice = { ...field, id: "improve-writing-annotations" };
  const feedback = { ...writing, outputSchema: [advice] };
  const selection = "She go very very often.";
  const data = [
    {
      text: "very",
      occurrence: 2,
      type: "clarity",
      fix: "",
      note: "Only once.",
    },
    { text: "go", type: "grammar", replacement: "goes", note: "Singular." },
    { text: "She", type: "good", replacement: "" },
  ];
  const raw = JSON.stringify({ [advice.name]: JSON.stringify(data) });
  const copy = (source: string) =>
    copyableResult(raw, "writing", snapshotOutput(feedback), source);
  const old = getLocale();
  try {
    setLocale("en");
    assert.equal(
      copy(selection),
      "She\nStrength\n\ngo → goes\nGrammar\nSingular.\n\nvery → Remove\nClarity\nOnly once.",
    );
    assert.match(
      copy("Edited source"),
      /^very → Remove[\s\S]*go → goes[\s\S]*She\nStrength$/,
    );
    const input = JSON.stringify([
      { text: "word", replacement: "  " },
      { text: "stay", replacement: "stay" },
    ]);
    assert.equal(parts(input, advice), "word → Space × 2\n\nstay");
    const other = '[{"text":"one","replacement":42}]';
    assert.equal(parts(other, advice), other);
    setLocale("zh-CN");
    assert.match(copy(selection), /go → goes\n语法错误/);
    assert.match(copy(selection), /very → 删掉/);
    assert.equal(replacementText(raw, feedback), "");
    const partial = raw.slice(0, raw.indexOf("Singular"));
    assert.equal(
      copyableResult(
        partial,
        "writing",
        snapshotOutput(feedback),
        selection,
        true,
      ),
      "very → 删掉\n清晰\nOnly once.",
    );
  } finally {
    setLocale(old);
  }
});

test("partial cards never retract displayed text or show half a surrogate pair", () => {
  const view = {
    outputSchema: [{ ...field, name: "definition", id: "definition" }],
  };
  const definition = '读 🐦\n"quoted" C:\\users \\u12 ``` code  ';
  const raw = JSON.stringify({ definition });
  for (const json of [
    raw,
    "```json\n" + raw.replace("🐦", "\\ud83d\\udc26") + "\n```",
  ]) {
    let previous = "";
    for (let i = 1; i <= json.length; i++) {
      const part = json.slice(0, i);
      const visible = String(streamingValues(part).definition ?? "");
      assert.ok(visible.startsWith(previous));
      assert.ok(definition.startsWith(visible));
      assert.doesNotMatch(visible, /[\ud800-\udfff]/u);
      assert.equal(structuredResult(part, true)?.definition ?? "", visible);
      assert.equal(copyableResult(part, "dictionary", view), visible);
      previous = visible;
    }
    assert.equal(previous, definition);
  }
  assert.equal(
    structuredResult('{"metadata":{"definition":"nested"}', true),
    null,
  );
});

test("interrupted legacy commands copy readable fields while replacement stays unavailable", () => {
  const partial = (
    text: string,
    format: "dictionary" | "writing" | "markdown",
  ) => copyableResult(text, format, undefined, "orange", true);
  const word = '{"definition":"a fruit","example":"Fresh';
  const edit = '{"revision":"Please try';
  assert.equal(partial(word, "dictionary"), "orange\n\na fruit\n\nFresh");
  assert.equal(partial(edit, "writing"), "Please try");
  assert.equal(
    replacementText(edit, { ...writing, outputSchema: undefined }),
    "",
  );
  for (const pending of [
    '{"definition":',
    '{"definition":"',
    '```json\n{"term":',
    '{"meta":{"definition":"hidden"}',
  ])
    assert.equal(partial(pending, "dictionary"), "");
  assert.equal(partial('{"setting":"casual', "writing"), "");
  assert.equal(partial("Plain answer", "writing"), "Plain answer");
  assert.equal(partial(word, "markdown"), word);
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

const writing = defaultConfig().actions.find((a) => a.id === "polish")!;
const revisionField: OutputField = {
  ...field,
  id: "improve-writing-improved",
  name: "Edited paragraph",
};
const renamed = { ...writing, outputSchema: [revisionField] };

test("missing or incomplete revisions can neither replace the original nor clear the clipboard", () => {
  for (const revision of [null, "", "  \n\t\u3000"]) {
    const raw = JSON.stringify({ [revisionField.name]: revision });
    assert.throws(() => validateActionResult(raw, renamed), /改后版本/);
    assert.equal(replacementText(raw, renamed), "");
    assert.equal(copyableResult(raw, "writing", snapshotOutput(renamed)), "");
  }
  for (const invalid of [
    "not JSON",
    '{"Edited paragraph":"partial',
    "{}",
    '{"Edited paragraph":33}',
  ])
    assert.equal(replacementText(invalid, renamed), "");
});

test("only the identified model revision can replace text, including when renamed", () => {
  const value = "  第一行\r\n\n  Second line. \n";
  const raw = JSON.stringify({ [revisionField.name]: value });
  assert.equal(replacementText(raw, renamed), value);
  assert.equal(copyableResult(raw, "writing", snapshotOutput(renamed)), value);
  const custom = {
    ...renamed,
    outputSchema: [{ ...revisionField, id: "custom-field" }],
  };
  assert.doesNotThrow(() => validateActionResult(raw, custom));
  assert.equal(copyableResult(raw, "writing", snapshotOutput(custom)), value);
  assert.equal(replacementText(raw, custom), "");
  assert.equal(replacementText(raw, { ...renamed, format: "markdown" }), "");
  const selectionOnly = {
    ...renamed,
    outputSchema: [{ ...revisionField, source: "selection" as const }, field],
  };
  assert.equal(
    replacementText(
      JSON.stringify({ [field.name]: "a suggestion" }),
      selectionOnly,
    ),
    "",
  );
  const legacy = { ...writing, outputSchema: undefined };
  assert.equal(
    replacementText(JSON.stringify({ improved: value }), legacy),
    value,
  );
  assert.equal(
    replacementText(JSON.stringify({ revision: value }), legacy),
    value,
  );
  assert.equal(replacementText('{"explanation":"helpful note"}', legacy), "");
  assert.equal(replacementText("arbitrary notes", legacy), "");
  assert.doesNotThrow(() => validateActionResult("arbitrary notes", legacy));
  assert.equal(copyableResult("arbitrary notes", "writing"), "arbitrary notes");
  assert.equal(copyableResult('{"revision":null}', "writing"), "");
});

test("a large valid revision stays copyable even when the native selection limit is exceeded", () => {
  const text = "字".repeat(100001);
  assert.equal(canReplaceWith(text.slice(1)), true);
  assert.equal(canReplaceWith("  \r\n"), false);
  assert.equal(canReplaceWith("before\0after"), false);
  const raw = JSON.stringify({ [revisionField.name]: text });
  assert.equal(copyableResult(raw, "writing", snapshotOutput(renamed)), text);
  assert.equal(replacementText(raw, renamed), "");
});
