import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultConfig, parseConfig } from "../src/shared/config";
import { definition } from "../src/shared/action-templates";
import { localizeBuiltinAction } from "../src/shared/action-language";
import history from "../src/shared/action-default-history.json";
import { locateAnnotations } from "../src/shared/annotations";
import {
  defaultLayout,
  displayFields,
  MAX_LAYOUT_LENGTH,
  jsonContract,
  OutputSchema,
  parseOutput,
  renameLayoutField,
  streamingValues,
  type OutputField,
} from "../src/shared/action-output";
import { mapNoteToBook, noteOutput } from "../src/shared/notes";
import { createNotebase } from "../src/shared/notebases";
import { LocalNotes } from "../src/core/local-notes";
import { actionMessages } from "../src/core/providers";
import { parseSuggestions } from "../src/core/note-suggestions";
import { CompletionCache } from "../src/core/completion-cache";
const fields: OutputField[] = [
  {
    id: "quote",
    name: "原 文",
    type: "string",
    source: "selection",
    description: "",
  },
  {
    id: "gloss",
    name: '解"释',
    type: "string",
    source: "model",
    description: "Use {{targetLanguage}}",
  },
  {
    id: "score",
    name: "分数",
    type: "number",
    source: "model",
    description: "Accuracy",
  },
];
const raw = JSON.stringify({ '解"释': "line\n<&> “好”", 分数: 0 });
const command = {
  ...defaultConfig().actions[2],
  id: "reader",
  name: "Reader",
  outputSchema: fields,
  layout: defaultLayout,
};
test("templates ship their actual fields; upgrades preserve customized legacy commands and old free-form replies", () => {
  const cfg = defaultConfig();
  assert.deepEqual(
    cfg.actions.map((a) => a.outputSchema?.length),
    [undefined, 9, 3, 5],
  );
  const old = {
    ...cfg,
    schemaVersion: 8,
    actions: [
      {
        ...cfg.actions[1],
        outputSchema: undefined,
        layout: undefined,
        sample: undefined,
        system: "my own v8 instructions",
      },
    ],
  };
  const upgraded = parseConfig(old).actions[0];
  assert.equal(upgraded.system, old.actions[0].system);
  assert.equal(upgraded.legacyEditable, true);
  assert.equal(upgraded.outputSchema, undefined);
  assert.deepEqual(parseConfig(JSON.stringify(cfg)), cfg);
  assert.equal(definition("blank").outputSchema.length, 1);
});
test("dictionary prompts isolate separated parts and disambiguate repeated forms without overwriting custom hints", () => {
  const id = "dictionary-context-term";
  for (const locale of ["zh-CN", "en"] as const) {
    const action = defaultConfig().actions.find((a) => a.id === "dictionary")!;
    const field = action.outputSchema!.find((f) => f.id === id)!;
    field.description = history[locale].dictionary.outputSchema.find(
      (f) => f.id === id,
    )!.description;
    const current = () =>
      localizeBuiltinAction(action, locale, "English").outputSchema!.find(
        (f) => f.id === id,
      )!;
    const hint = current().description;
    assert.match(hint, /occurrence/);
    const example = hint.match(/\[\{.*?\}\]/)?.[0];
    assert.deepEqual(
      locateAnnotations("put it on", example).map((part) => part.text),
      ["put", "on"],
    );
    field.description += " My own notes.";
    assert.equal(current().description, field.description);
  }
  const example = "I read a book and then went online to book a room.";
  assert.equal(
    locateAnnotations(example, [{ text: "book", occurrence: 2 }])[0].start,
    example.lastIndexOf("book"),
  );
});
test("contracts validate localized names, numbers, nullable fields and the untouched selection; placeholders expand only once", () => {
  const vars = {
    text: "{{targetLanguage}}",
    context: "manual",
    targetLanguage: "English",
  };
  const [system, user] = actionMessages(
    { ...command, prompt: "{{selection}} · {{paragraphs}}" },
    vars,
  );
  assert.equal(user.content, "{{targetLanguage}} · manual");
  assert.match(system.content, /Use English/);
  assert.deepEqual(jsonContract(fields).required, ['解"释', "分数"]);
  const parsed = parseOutput(raw, fields);
  assert.deepEqual(
    displayFields(fields, parsed, "<img> literal").map((f) => f.value),
    ["<img> literal", "line\n<&> “好”", 0],
  );
  for (const wrong of [
    {},
    { '解"释': 0, 分数: 1 },
    { '解"释': null, 分数: "0" },
    { '解"释': null, 分数: 0, "原 文": "fake" },
  ])
    assert.throws(() => parseOutput(JSON.stringify(wrong), fields));
  assert.doesNotThrow(() =>
    parseOutput('{"解\\"释":null,"分数":null}', fields),
  );
  for (const change of [
    [fields[0]],
    [...fields, fields[1]],
    [{ ...fields[1], name: "ctx" }],
    [{ ...fields[1], name: "__proto__" }],
  ])
    assert.equal(OutputSchema.safeParse(change).success, false);
});
test("partial JSON retains Unicode and escaped strings before closing quotes; nested keys cannot masquerade as fields", () => {
  assert.deepEqual({ ...streamingValues(raw) }, JSON.parse(raw));
  assert.equal(streamingValues('{"解\\"释":"先\\n好\\u4')['解"释'], "先\n好");
  assert.equal(streamingValues('{"解\\"释":"先\\')['解"释'], "先");
  assert.equal(
    streamingValues('{"解\\"释":"文字 \\"分数\\":42","分数":0').分数,
    0,
  );
  assert.deepEqual({ ...streamingValues('{"unwanted":{"分数":999}') }, {});
});
test("renames rewrite references without touching literals, member names or plain text", () => {
  const before =
    'Title: Word {{ Word }} {{ ["Word"] }} {% if Word != "Word" %}{{ f.Word }}{% endif %}';
  assert.equal(
    renameLayoutField(before, "Word", 'a "b"'),
    'Title: Word {{ ["a \\"b\\""] }} {{ ["a \\"b\\""] }} {% if ["a \\"b\\""] != "Word" %}{{ f.Word }}{% endif %}',
  );
});
test("layout renames respect loop and assignment scope, filters and comments", () => {
  const local = "{% for Word in ctx.fields %}{{ Word.name }}{% endfor %}";
  const comment = "{% comment %}{{ Word }}{% endcomment %}";
  const source =
    local +
    "\r\n🐦{{ item | default: Word }}" +
    comment +
    "{% assign Word = Word %}{{ Word }}";
  assert.equal(
    renameLayoutField(source, "Word", "解释"),
    local +
      '\r\n🐦{{ item | default: ["解释"] }}' +
      comment +
      '{% assign Word = ["解释"] %}{{ Word }}',
  );
  assert.equal(
    renameLayoutField('{% if ["if"] %}{{ if }}{% endif %}', "if", "Yes"),
    '{% if ["Yes"] %}{{ ["Yes"] }}{% endif %}',
  );
  const partial = "{{ Word }}{% if";
  assert.equal(renameLayoutField(partial, "Word", "changed"), partial);
});
test("renames detect shadowing only where the replacement stops reading the field", () => {
  const loop = "{% for item in ctx.fields %}{{ item.name }}{% endfor %}";
  assert.equal(
    renameLayoutField(loop + "{{ Word }}", "Word", "item"),
    loop + '{{ ["item"] }}',
  );
  assert.equal(
    renameLayoutField("{% assign item = Word %}{{ item }}", "Word", "item"),
    '{% assign item = ["item"] %}{{ item }}',
  );
  const source =
    '{% for item in ctx.fields %}{{ item.value | default: ["Word"] }}{% endfor %}{{ Word }}';
  assert.equal(renameLayoutField(source, "Word", "item"), null);
  assert.equal(
    renameLayoutField("{% assign item = 1 %}{{ Word }}", "Word", "item"),
    null,
  );
  const view = noteOutput(
    {
      ...command,
      outputSchema: [{ ...fields[1], name: "Word" }],
      layout: source,
      noteLabels: { gloss: "item" },
    },
    "source",
    '{"Word":"book"}',
  );
  assert.equal(view.outputView?.layout, source);
  assert.equal(view.outputView?.outputSchema[0].name, "Word");
  assert.deepEqual(JSON.parse(view.result), { Word: "book" });
});
test("note column renames swap field names once without changing filters or loop variables", () => {
  const view = noteOutput(
    {
      ...command,
      outputSchema: [
        { ...fields[1], name: "Word" },
        { ...fields[2], name: "Score" },
      ],
      layout:
        '{% for Word in ctx.fields %}{{ Word.name }}{% endfor %}{{ ["Word"] | default: Score }}{{ Score }}',
      noteLabels: { gloss: "Score", score: "Word" },
    },
    "source",
    '{"Word":"book","Score":0}',
  );
  assert.deepEqual(JSON.parse(view.result), { Score: "book", Word: 0 });
  assert.equal(
    view.outputView?.layout,
    '{% for Word in ctx.fields %}{{ Word.name }}{% endfor %}{{ ["Score"] | default: ["Word"] }}{{ ["Word"] }}',
  );
});
test("long note titles fit their field without splitting characters or changing stored text", () => {
  const cfg = defaultConfig();
  const action = { ...command, noteTitleField: "quote" };
  cfg.actions.push(action);
  const next = createNotebase(cfg, action, "Reading");
  const stored = next.actions.at(-1)!;
  const db = new LocalNotes(":memory:");
  try {
    for (const cluster of ["🐦", "e\u0301", "👩🏽‍💻", "🇨🇳"]) {
      const prefix = "文".repeat(251 - cluster.length);
      const source = prefix + cluster + " ending";
      const result = noteOutput(action, source, raw);
      assert.equal(result.title, prefix);
      assert.equal(
        noteOutput(action, prefix.slice(1) + cluster + "!", raw).title,
        prefix.slice(1) + cluster,
      );
      const mapped = mapNoteToBook(next, stored, {
        source,
        result: raw,
        notebook: "Reading",
        format: action.format,
        actionId: action.id,
        actionName: action.name,
        targetLanguage: "中文",
        sourceApp: "Reader",
        model: "fixture",
      });
      const note = db.get(db.save(mapped))!;
      assert.equal(note.title, prefix);
      assert.equal(note.source, source);
      assert.equal(
        note.cells?.[stored.noteConnection!.mappings.quote!],
        source,
      );
    }
  } finally {
    db.close();
  }
});
test("mapped local notes and recommendations snapshot numeric data and original text after command removal", () => {
  const action = {
    ...command,
    noteTitleField: "score",
    noteLabels: { score: "等级" },
  };
  const projection = noteOutput(action, "unchanged", raw);
  assert.equal(projection.title, "0");
  assert.equal(JSON.parse(projection.result).等级, 0);
  const [entry] = parseSuggestions(
    JSON.stringify({
      notes: [
        { term: "unchanged", summary: "一条记录", result: JSON.parse(raw) },
      ],
    }),
    action,
    { text: "Keep unchanged here.", targetLanguage: "中文" },
    "Reader",
    "m",
  );
  const vault = new LocalNotes(":memory:");
  try {
    const id = vault.save(entry.note);
    const note = vault.get(id)!;
    assert.deepEqual(note.outputView, projection.outputView);
    assert.equal(note.source, "unchanged");
    assert.equal(note.excerpt, "Keep unchanged here.");
    assert.equal(
      vault.list({ offset: 0, search: "", notebook: "" }).notes[0].source,
      "0",
    );
  } finally {
    vault.close();
  }
});
test("long column labels never push an otherwise valid complete note beyond its storage limits", () => {
  const template = '<p>{{ ["term"] }}</p>';
  const outputSchema = [{ ...fields[1], name: "term" }];
  const db = new LocalNotes(":memory:");
  try {
    for (const [layout, term] of [
      [template.padEnd(MAX_LAYOUT_LENGTH, " "), "full layout"],
      [template, "x".repeat(1_000_000 - JSON.stringify({ term: "" }).length)],
    ]) {
      const action = { ...command, layout, outputSchema };
      const cfg = defaultConfig();
      cfg.actions.push(action);
      const next = createNotebase(cfg, action, "Terms", {
        gloss: "Definition in this context",
      });
      const stored = next.actions.at(-1)!;
      const result = JSON.stringify({ term });
      const mapped = mapNoteToBook(next, stored, {
        source: "example",
        result,
        outputView: { layout, outputSchema },
        notebook: "Terms",
        format: action.format,
        actionId: action.id,
        actionName: action.name,
        targetLanguage: "English",
        sourceApp: "Reader",
        model: "fixture",
      });
      const note = db.get(db.save(mapped))!;
      assert.equal(note.result, result);
      assert.deepEqual(note.outputView, { layout, outputSchema });
      assert.equal(note.cells?.[stored.noteConnection!.mappings.gloss!], term);
    }
  } finally {
    db.close();
  }
});
test("native JSON Schema is requested; only an explicit format rejection falls back, and malformed output never enters cache", async (t) => {
  const bodies: Record<string, unknown>[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: unknown, init: RequestInit) => {
      const b = JSON.parse(String(init.body));
      bodies.push(b);
      if (b.response_format)
        return new Response("unsupported response_format", { status: 400 });
      return Response.json({
        choices: [{ message: { content: bodies.length === 2 ? "{}" : raw } }],
      });
    },
  );
  const cache = new CompletionCache(),
    profile = {
      ...defaultConfig().providers[0],
      model: "fixture",
      requiresKey: false,
      outputContract: jsonContract(fields),
    };
  const run = () =>
    cache.run(
      profile,
      actionMessages(command, {}),
      undefined,
      new AbortController().signal,
      () => {},
      false,
      (r) => {
        parseOutput(r, fields);
      },
    );
  await assert.rejects(run);
  assert.equal(await run(), raw);
  assert.equal(await run(), raw);
  assert.equal(bodies.length, 4);
  assert.deepEqual(bodies[0].response_format, {
    type: "json_schema",
    json_schema: {
      name: "action_result",
      strict: true,
      schema: profile.outputContract,
    },
  });
  assert.equal(bodies[1].response_format, undefined);
});
