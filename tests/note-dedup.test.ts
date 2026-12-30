import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { LocalNotes } from "../src/core/local-notes";
import { legacyBookId } from "../src/shared/notebases";
import type { NoteInput } from "../src/shared/notes";

const entry: NoteInput = {
  notebook: "Vocabulary",
  notebaseId: "words",
  actionId: "dictionary",
  actionName: "Dictionary",
  format: "dictionary",
  source: "Blossoms",
  result: JSON.stringify({ term: "blossom", definition: "flower" }),
  title: "blossom",
  sourceApp: "Book",
  model: "first",
  targetLanguage: "English",
};
const all = { offset: 0, notebook: "", search: "" };

test("lookups, suggested notes and duplicate batches share a normalized key scoped to a notebook", () => {
  const notes = new LocalNotes(":memory:");
  const id = notes.save(entry);
  const another: NoteInput = {
    ...entry,
    notebook: "Renamed",
    source: "  ＢＬＯＳＳＯＭＳ  ",
    excerpt: "We saw blossoms.",
    sourceApp: "Other",
    model: "second",
    actionId: "copied",
    targetLanguage: "简体中文",
    title: "Blossoms",
    result: '{"term":"Blossoms","definition":"花朵"}',
  };
  assert.equal(notes.save(another), id);
  assert.equal(notes.save({ ...another, source: "Blossom" }), id);
  assert.equal(notes.list(all).total, 1);
  assert.equal(notes.get(id)?.result, entry.result);
  assert.equal(notes.get(id)?.sourceApp, "Book");
  const otherBook = notes.save({ ...entry, notebaseId: "new-book" });
  assert.notEqual(otherBook, id);
  const phrase = { ...entry, source: "Déjà  vu", title: undefined };
  const [one, two] = notes.saveMany([
    phrase,
    { ...phrase, source: "DE\u0301JA\u0300\tVU", result: "different" },
  ]);
  assert.equal(one, two);
  assert.equal(notes.list(all).total, 3);
  notes.delete(id);
  assert.equal(notes.existingId(another), undefined);
  assert.notEqual(notes.save(another), id);
  assert.equal(notes.list(all).total, 3);
  notes.close();
});

test("a shared meaning, arbitrary column title or a repeat passage is not a duplicate word", () => {
  const notes = new LocalNotes(":memory:");
  const river = {
    ...entry,
    title: "noun",
    source: "river",
    result: '{"term":"river","type":"noun"}',
  };
  assert.notEqual(
    notes.save(river),
    notes.save({
      ...river,
      source: "lake",
      result: '{"term":"lake","type":"noun"}',
    }),
  );
  const passage = {
    ...entry,
    source: "Two separate revisions.",
    format: "writing" as const,
  };
  assert.notEqual(
    notes.save(passage),
    notes.save({ ...passage, result: "another version" }),
  );
  assert.equal(notes.existingId(passage), notes.save(passage));
  assert.equal(
    notes.existingId({ ...passage, result: "a different translation" }),
    undefined,
  );
  const lookup = {
    ...entry,
    source: "Español",
    title: undefined,
    format: "markdown" as const,
  };
  assert.equal(
    notes.save(lookup),
    notes.save({ ...lookup, source: "ESPAÑOL", model: "other" }),
  );
  assert.equal(notes.list(all).total, 5);
  const chinese = { ...passage, source: "这是同一段。" };
  assert.notEqual(
    notes.save(chinese),
    notes.save({ ...chinese, result: "修改稿" }),
  );
  notes.close();
});

test("legacy duplicate rows remain addressable across restart and deletion, with no new duplicates", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "readfinch-term-index-"));
  const file = path.join(dir, "notes.sqlite");
  const legacy = new DatabaseSync(file);
  legacy.exec(
    "CREATE TABLE notes (id TEXT PRIMARY KEY, created INTEGER NOT NULL, notebook TEXT NOT NULL, actionId TEXT NOT NULL, actionName TEXT NOT NULL, format TEXT NOT NULL, source TEXT NOT NULL, result TEXT NOT NULL, sourceApp TEXT NOT NULL, model TEXT NOT NULL, targetLanguage TEXT NOT NULL)",
  );
  for (const created of [1, 2])
    legacy
      .prepare(
        "INSERT INTO notes VALUES (?, ?, 'Vocabulary', 'dictionary', 'Dictionary', 'dictionary', 'Blossoms', ?, '', '', '')",
      )
      .run("old" + created, created, "value" + created);
  legacy.close();
  const a = new LocalNotes(file);
  const id = legacyBookId("Vocabulary");
  a.indexLegacyBooks([{ name: "Vocabulary", id, columns: [] }]);
  const upgraded = { ...entry, notebaseId: id };
  assert.equal(a.save(upgraded), "old2");
  assert.equal(a.list(all).total, 2);
  a.close();
  const b = new LocalNotes(file);
  assert.equal(b.get("old1")?.result, "value1");
  b.delete("old2");
  assert.equal(b.save(upgraded), "old1");
  b.delete("old1");
  assert.equal(b.list(all).total, 0);
  assert.throws(() => b.saveMany([upgraded, { ...upgraded, source: "" }]));
  assert.equal(b.existingId(upgraded), undefined);
  const c = new LocalNotes(file);
  const saved = b.save(upgraded);
  assert.equal(c.save({ ...upgraded, model: "other" }), saved);
  assert.equal(b.list(all).total, 1);
  c.close();
  b.close();
});
