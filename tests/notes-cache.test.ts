import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { CompletionCache } from "../src/core/completion-cache";
import { LocalNotes } from "../src/core/local-notes";
import { defaultConfig, parseConfig } from "../src/shared/config";
import oldBuiltinPrompts from "../src/shared/action-default-history.json";
import { toolbarWindowLayout } from "../src/core/toolbar-placement";
import { noteDeletePreview, type NoteInput } from "../src/shared/notes";

test("delete confirmation distinguishes long titles and keeps both ends of the original intact", () => {
  const title = "同一篇阅读材料".repeat(32);
  for (const ending of ["A", "B"]) {
    assert.equal(
      noteDeletePreview({ title: title + ending, source: "Reading" }),
      title + ending,
    );
  }
  const prefix = "x".repeat(159);
  const tail = "y".repeat(79);
  const source = prefix + "👩🏽‍💻" + "z".repeat(400) + "e\u0301" + tail;
  for (const value of [undefined, source.slice(0, 250)]) {
    assert.equal(
      noteDeletePreview({ title: value, source }),
      prefix + " … " + tail,
    );
  }
  assert.equal(
    noteDeletePreview({ source: "short original" }),
    "short original",
  );
});

test("complete answers are reused within TTL, scoped to actual inputs, and regeneration bypasses cache", async (t) => {
  let now = 1000,
    count = 0;
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ choices: [{ message: { content: "result " + ++count } }] }),
  );
  const cache = new CompletionCache(() => now);
  cache.configure({ enabled: true, minutes: 1 });
  const profile = {
    ...defaultConfig().providers[0],
    model: "A",
    requiresKey: false,
  };
  const signal = new AbortController().signal;
  const run = (p = profile, text = "a", refresh = false) =>
    cache.run(
      p,
      [{ role: "user", content: text }],
      undefined,
      signal,
      () => {},
      refresh,
    );
  assert.equal(await run(), "result 1");
  assert.equal(await run(), "result 1");
  assert.equal(await run({ ...profile, model: "B" }), "result 2");
  assert.equal(await run(profile, "b"), "result 3");
  assert.equal(await run({ ...profile, temperature: 0.8 }), "result 4");
  now += 60000;
  assert.equal(await run(), "result 5");
  assert.equal(await run(profile, "a", true), "result 6");
  assert.equal(await run(), "result 6");
  cache.clear();
  assert.equal(await run(), "result 7");
  cache.configure({ enabled: false, minutes: 1 });
  assert.equal(await run(), "result 8");
  assert.equal(await run(), "result 9");
});
test("the service default and explicit reasoning efforts make distinct requests and cache entries", async (t) => {
  const sent: Record<string, unknown>[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: unknown, options: RequestInit) => {
      sent.push(JSON.parse(String(options.body)));
      return Response.json({
        choices: [{ message: { content: String(sent.length) } }],
      });
    },
  );
  const cache = new CompletionCache();
  const profile = {
    ...defaultConfig().providers[0],
    model: "reasoner",
    requiresKey: false,
  };
  const run = (
    reasoningEffort?: "high" | "xhigh",
    providerOptions?: { seed: number },
  ) =>
    cache.run(
      { ...profile, reasoningEffort, providerOptions },
      [],
      undefined,
      new AbortController().signal,
      () => {},
    );
  assert.equal(await run(), "1");
  assert.equal(await run("xhigh"), "2");
  assert.equal(await run("high"), "3");
  assert.equal(await run("xhigh"), "2");
  assert.ok(!("reasoning_effort" in sent[0]));
  assert.deepEqual(
    sent.slice(1).map((body) => body.reasoning_effort),
    ["xhigh", "high"],
  );
  assert.equal(await run("high", { seed: 42 }), "4");
  assert.equal(await run("high", { seed: 42 }), "4");
  assert.equal(sent[3].seed, 42);
});
test("clearing in flight, cancellation and incomplete streams cannot populate cache", async (t) => {
  let answer!: (value: Response) => void,
    count = 0;
  t.mock.method(globalThis, "fetch", async () => {
    count++;
    return new Promise<Response>((r) => {
      answer = r;
    });
  });
  const c = new CompletionCache(),
    p = { ...defaultConfig().providers[0], model: "A", requiresKey: false };
  const run = (signal = new AbortController().signal) =>
    c.run(p, [], undefined, signal, () => {});
  const response = (finish_reason: string) =>
    Response.json({
      choices: [{ message: { content: "part" }, finish_reason }],
    });
  const first = run();
  c.clear();
  answer(response("stop"));
  await first;
  const second = run();
  assert.equal(count, 2);
  answer(response("length"));
  await assert.rejects(second);
  const abort = new AbortController(),
    third = run(abort.signal);
  abort.abort();
  answer(response("stop"));
  await third.catch(() => {});
  const last = run();
  assert.equal(count, 4);
  answer(response("stop"));
  await last;
  assert.equal(await run(), "part");
  assert.equal(count, 4);
});
test("local notes retain structured output and provenance across restart and support independent search and deletion", async () => {
  const file = path.join(
    await mkdtemp(path.join(os.tmpdir(), "readfinch-notes-")),
    "notes.sqlite",
  );
  const n: NoteInput = {
    actionId: "dictionary",
    actionName: "词典",
    notebook: "生词本",
    format: "dictionary",
    source: "serendipity",
    result: '{"definition":"意外发现"}',
    sourceApp: "Reader",
    model: "lookup",
    targetLanguage: "简体中文",
  };
  const db = new LocalNotes(file);
  const id = db.save(n);
  assert.equal(db.save(n), id);
  db.save({ ...n, notebook: "写作", format: "writing", result: "different" });
  db.close();
  const again = new LocalNotes(file);
  const q = { search: "意外", notebook: "", offset: 0 };
  assert.equal(again.list(q).total, 1);
  assert.equal(again.get(id)?.sourceApp, "Reader");
  assert.equal(again.get(id)?.result, n.result);
  assert.equal(again.list({ ...q, notebook: "写作" }).total, 0);
  again.delete(id);
  assert.equal(again.get(id), null);
  assert.equal(again.list({ ...q, search: "" }).total, 1);
  again.close();
});
test("first-save batches do not connect locked books or retain rows from failed config writes", async () => {
  const file = path.join(
    await mkdtemp(path.join(os.tmpdir(), "readfinch-first-save-")),
    "notes.sqlite",
  );
  const notes = new LocalNotes(file);
  const query = { search: "", notebook: "", offset: 0 };
  const row: NoteInput = {
    notebook: "Reading",
    notebaseId: "new-book",
    source: "try",
    result: "尝试",
    format: "markdown",
    sourceApp: "Reader",
    model: "model",
    targetLanguage: "中文",
    actionName: "翻译",
    actionId: "translate",
  };
  const rows = [row, { ...row, source: "retry", result: "重试" }];
  let changes = 0;
  const connect = async () => {
    changes++;
  };
  try {
    const old = notes.save({ ...row, notebaseId: "old-book" });
    const reader = new DatabaseSync(file);
    try {
      reader.exec("BEGIN; SELECT * FROM notes");
      await assert.rejects(LocalNotes.saveNewBook(file, rows, connect), {
        code: "ERR_SQLITE_ERROR",
      });
    } finally {
      reader.close();
    }
    await assert.rejects(
      LocalNotes.saveNewBook(file, [row, { ...rows[1], result: "" }], connect),
    );
    assert.equal(changes, 0);
    await assert.rejects(
      LocalNotes.saveNewBook(file, rows, async () => {
        throw new Error("conflicting external change");
      }),
      /conflicting external change/,
    );
    assert.deepEqual(
      notes.list(query).notes.map((n) => n.id),
      [old],
    );
    const ids = await LocalNotes.saveNewBook(file, rows, connect);
    assert.equal(changes, 1);
    assert.deepEqual(
      ids.map((id) => notes.get(id)?.result),
      ["尝试", "重试"],
    );
    assert.equal(notes.list(query).total, 3);
  } finally {
    notes.close();
  }
});
test("malformed note metadata leaves the body and neighboring entries readable", async () => {
  const file = path.join(
    await mkdtemp(path.join(os.tmpdir(), "readfinch-note-fields-")),
    "notes.sqlite",
  );
  const notes = new LocalNotes(file);
  const input: NoteInput = {
    notebook: "Study",
    source: "word",
    sourceApp: "Reader",
    model: "model",
    targetLanguage: "中文",
    actionId: "dictionary",
    actionName: "词典",
    format: "dictionary",
    result: '{"Meaning":"保留原文"}',
    outputView: {
      outputSchema: [
        {
          id: "meaning",
          name: "Meaning",
          source: "model",
          description: "",
          type: "string",
        },
      ],
    },
    cells: { label: "保留原文", count: 0, extra: null },
  };
  const ids = Array.from({ length: 6 }, (_, i) =>
    notes.save({ ...input, source: "word " + i }),
  );
  notes.close();
  const broken = new DatabaseSync(file);
  const views = ["{", '{"outputSchema":[null]}'];
  for (const [index, view] of views.entries())
    broken
      .prepare("UPDATE notes SET outputView = ? WHERE id = ?")
      .run(view, ids[index]);
  broken
    .prepare("UPDATE notes SET result = ? WHERE id = ?")
    .run('{"unexpected":"完整的值"}', ids[2]);
  broken
    .prepare("UPDATE notes SET cells = ? WHERE id = ?")
    .run("invalid", ids[3]);
  broken
    .prepare("UPDATE notes SET cells = ? WHERE id = ?")
    .run('{"count":[]}', ids[4]);
  broken.close();
  try {
    const books = notes.legacyBooks(defaultConfig());
    assert.equal(books.length, 1);
    assert.ok(books[0].columns.some((c) => c.name === "Meaning"));
    notes.indexLegacyBooks(books);
    assert.equal(notes.list({ search: "", notebook: "", offset: 0 }).total, 6);
    for (const [i, id] of ids.entries()) {
      const row = notes.get(id)!;
      assert.equal(row.source, "word " + i);
      assert.equal(
        row.result,
        i === 2 ? '{"unexpected":"完整的值"}' : input.result,
      );
      assert.equal(row.invalidOutput, i < 3 ? true : undefined);
      assert.deepEqual(row.outputView, i < 3 ? undefined : input.outputView);
      assert.deepEqual(row.cells, i === 3 || i === 4 ? undefined : input.cells);
    }
  } finally {
    notes.close();
  }
  const original = new DatabaseSync(file, { readOnly: true });
  try {
    for (const [index, view] of views.entries())
      assert.equal(
        original
          .prepare("SELECT outputView FROM notes WHERE id=?")
          .get(ids[index])?.outputView,
        view,
      );
    assert.equal(
      original.prepare("SELECT cells FROM notes WHERE id=?").get(ids[3])?.cells,
      "invalid",
    );
  } finally {
    original.close();
  }
});
test("notebook search matches displayed titles and multilingual content literally", () => {
  const notes = new LocalNotes(":memory:");
  const input: NoteInput = {
    actionId: "custom",
    actionName: "Résumé",
    notebook: "French",
    notebaseId: "book-a",
    format: "markdown",
    title: "Été à Paris",
    source: "ПРИВЕТ, мир!",
    excerpt: "ＡＢＣ　１２３",
    result: "Café 100%_off",
    sourceApp: "Reader",
    model: "lookup",
    targetLanguage: "Français",
  };
  const id = notes.save(input);
  notes.save({ ...input, notebook: "Other", notebaseId: "book-b" });
  const query = { notebook: "", notebaseId: "book-a", offset: 0 };
  for (const search of [
    "été",
    "привет",
    "abc 123",
    "CAFE\u0301",
    "RÉSUMÉ",
    "%_",
  ]) {
    const page = notes.list({ ...query, search });
    assert.equal(page.total, 1, search);
    assert.equal(page.notes[0].id, id);
    assert.equal(page.notes[0].notebaseId, "book-a");
    assert.equal(page.notes[0].source, input.title);
  }
  assert.equal(notes.list({ ...query, search: "100xxoff" }).total, 0);
  assert.equal(notes.list({ ...query, search: "cafe" }).total, 0);
  assert.equal(notes.list({ ...query, search: "  " }).total, 1);
  assert.equal(notes.list({ ...query, search: "été", offset: 30 }).total, 1);
  assert.equal(notes.get(id)?.excerpt, input.excerpt);
  notes.close();
});
test("notebook destinations follow the last saved names without modifying older notes", () => {
  const notes = new LocalNotes(":memory:");
  const note: NoteInput = {
    actionId: "translate",
    actionName: "Translate",
    notebook: "Z",
    notebaseId: "first",
    format: "markdown",
    source: "First entry",
    result: "Translation",
    sourceApp: "",
    model: "",
    targetLanguage: "",
  };
  const [old] = notes.saveMany([
    note,
    { ...note, notebook: "A", source: "Second entry" },
    { ...note, notebook: "A", notebaseId: "second" },
    { ...note, notebaseId: undefined },
  ]);
  const page = notes.list({ offset: 0, notebook: "", search: "" });
  assert.deepEqual(page.destinations, [
    { id: "first", name: "A" },
    { id: "second", name: "A" },
  ]);
  assert.equal(page.notes[0].notebaseId, null);
  assert.equal(page.notes.at(-1)?.notebaseId, "first");
  assert.equal(notes.get(old)?.notebook, "Z");
  notes.close();
});
test("v6 migration retires only untouched sample commands and recognizes custom model IDs", () => {
  const current = defaultConfig(),
    old = { ...current, schemaVersion: 6 };
  old.providers[0].model = "org/private-id";
  const simple = {
    ...old.actions[0],
    id: "shorten",
    name: "精简表达",
    prompt: oldBuiltinPrompts.en.translate.prompt,
    icon: "align" as const,
    system:
      "Shorten the text without losing essential facts. Preserve names, numbers, technical content and the source language. Return only the revision.",
    shortcut: "",
    pinned: false,
  };
  old.actions = [...old.actions, simple];
  old.actions[3] = { ...old.actions[3], name: "润色" };
  const config = parseConfig(old);
  assert.equal(config.actions.length, 4);
  assert.equal(config.actions[3].name, "写作改进");
  assert.equal(config.providers[0].customModel, true);
  simple.pinned = true;
  assert.ok(
    parseConfig(old).actions.some((a) => a.id === "shorten" && a.pinned),
  );
});
test("hovering More does not move or resize the native shaped window at either screen edge", () => {
  for (const anchor of [
    { x: -1010, y: 5 },
    { x: -8, y: 710 },
  ]) {
    const area = { x: -1024, y: 0, width: 1024, height: 768 };
    const closed = toolbarWindowLayout(anchor, area, 5, 5, "none", true);
    assert.equal(closed.shape?.length, 1);
    for (const mode of ["more", "disable"] as const) {
      const open = toolbarWindowLayout(anchor, area, 5, 5, mode, true);
      assert.deepEqual(open.bounds, closed.bounds);
      assert.deepEqual(open.bar, closed.bar);
      assert.equal(open.shape?.length, 2);
    }
  }
});
test("every featured and legacy icon resolves offline and IDs can round-trip in instructions", async () => {
  const { catalogIcons, iconPosition, defaultIconId, featuredIcons } =
    await import("../src/shared/icons");
  assert.equal(new Set(catalogIcons).size, 11534);
  assert.equal(featuredIcons.length, 30);
  for (const id of [
    ...Object.values(defaultIconId),
    ...featuredIcons.map((i) => i.id),
  ])
    assert.ok(iconPosition(id), id);
  const cfg = defaultConfig();
  for (const id of [
    "tabler:microscope",
    "ri:book-open-line",
    "streamline-color:dictionary-language-book-flat",
  ]) {
    cfg.actions[1].icon = id;
    assert.equal(parseConfig(JSON.stringify(cfg)).actions[1].icon, id);
  }
  cfg.actions[1].icon = "tabler:not-a-real-glyph";
  assert.throws(() => parseConfig(cfg));
});
test("links to an older saved result open the page that contains it", () => {
  const store = new LocalNotes(":memory:");
  const template: NoteInput = {
    notebook: "A",
    notebaseId: "reader",
    actionId: "a",
    actionName: "Command",
    format: "markdown",
    source: "one",
    result: "answer",
    sourceApp: "",
    model: "m",
    targetLanguage: "en",
  };
  const earliest = store.save(template);
  for (let i = 0; i < 65; i++)
    store.save({ ...template, source: "entry " + i });
  const page = store.list({
    search: "",
    notebook: "",
    offset: 0,
    focusId: earliest,
  });
  assert.equal(page.offset, 60);
  assert.ok(page.notes.some((n) => n.id === earliest));
  const filtered = store.list({ search: "ENTRY", notebook: "A", offset: 60 });
  assert.equal(filtered.total, 65);
  assert.equal(filtered.notes.length, 5);
  assert.equal(filtered.notes[0].source, "entry 4");
  assert.equal(Object.hasOwn(filtered.notes[0], "hits"), false);
  const focusId = filtered.notes[0].id;
  for (let i = 0; i < 30; i++) {
    store.save({ ...template, source: "unrelated " + i });
    store.save({
      ...template,
      notebook: "B",
      notebaseId: "other",
      source: "entry " + i,
    });
  }
  const query = {
    search: "ENTRY",
    notebook: "",
    notebaseId: "reader",
    focusId,
    offset: 30,
  };
  const refreshed = store.list(query);
  assert.equal(refreshed.offset, 60);
  assert.equal(refreshed.notes[0].id, focusId);
  assert.equal(store.list({ ...query, focusId: earliest }).offset, 30);
  store.delete(focusId);
  assert.equal(store.list(query).offset, 30);
  store.close();
});
