import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  utimes,
  readFile,
  readdir,
  rename,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  listConfigBackups,
  readConfigBackup,
} from "../src/core/config-backups";
import { ConfigStore } from "../src/core/store";
import { parseConfig } from "../src/shared/config";

async function fixture() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "readfinch-previous-"));
  const store = new ConfigStore(dir);
  await store.init();
  const initial = await readFile(store.file, "utf8");
  const first = store.config;
  first.providers[0].name = "Last saved";
  await store.save(first);
  const saved = await readFile(store.file, "utf8");
  const next = store.config;
  next.providers[0].name = "New edit";
  return { store, initial, saved, next, backup: store.file + ".bak" };
}

test("unchanged saves preserve the last distinct settings and still enforce revisions", async () => {
  const { store, initial, saved, next, backup } = await fixture();
  const before = store.revision;
  await store.save(store.config);
  await store.save(JSON.stringify(store.config));
  assert.equal(await readFile(backup, "utf8"), initial);
  assert.equal(await readFile(store.file, "utf8"), saved);
  await store.save(next);
  await assert.rejects(store.save(next, before), /其他窗口/);
  await store.save(next);
  assert.equal(await readFile(backup, "utf8"), saved);
});

test("editor formatting alone is harmless and its exact bytes survive the next change", async () => {
  const { store, initial, next, backup } = await fixture();
  const reformatted = "\uFEFF" + JSON.stringify(store.config) + "\r\n";
  await writeFile(store.file, reformatted);
  await store.save(store.config);
  assert.equal(await readFile(backup, "utf8"), initial);
  await store.save(next);
  assert.equal(await readFile(backup, "utf8"), reformatted);
});

for (const damaged of [true, false]) {
  test(`an external ${damaged ? "invalid" : "valid"} change cannot replace the last good backup or be overwritten`, async () => {
    const { store, initial, saved, next, backup } = await fixture();
    const external = store.config;
    external.providers[0].name = "External";
    const raw = damaged ? "{broken" : JSON.stringify(external);
    await writeFile(store.file, raw);
    for (let i = 0; i < 2; i++)
      await assert.rejects(store.save(next), /应用外/);
    assert.equal(await readFile(store.file, "utf8"), raw);
    assert.equal(await readFile(backup, "utf8"), initial);
    assert.equal(store.config.providers[0].name, "Last saved");
    const folder = path.join(store.dir, "backups");
    const files = await readdir(folder);
    assert.equal(files.length, 1);
    const snapshot = await readFile(path.join(folder, files[0]), "utf8");
    assert.deepEqual(parseConfig(snapshot), parseConfig(saved));
    await writeFile(store.file, saved);
    await store.save(next);
    assert.equal(await readFile(backup, "utf8"), saved);
  });
}

test("moving the primary file does not recreate it on autosave", async () => {
  const { store, initial, next, backup } = await fixture();
  await rename(store.file, path.join(store.dir, "moved.json"));
  await assert.rejects(store.save(next), /应用外/);
  assert.equal(await readFile(backup, "utf8"), initial);
  assert.deepEqual((await readdir(store.dir)).sort(), [
    "config.json.bak",
    "moved.json",
  ]);
});

test("the recovery list includes only application backups and resolves them newest first", async () => {
  const { store, initial, saved, backup } = await fixture();
  await utimes(backup, 100, 100);
  const dir = store.dir;
  for (const label of [
    "before-import",
    "before-download",
    "conflict-local",
    "conflict-remote",
    "external-local",
    "before-restore",
  ] as const)
    await store.backup(label);
  const folder = path.join(dir, "backups");
  await writeFile(path.join(folder, "personal-file.json"), saved);
  await writeFile(
    path.join(folder, "2026-01-01T12-00-00-123Z-unrelated-123abc.json"),
    saved,
  );
  await mkdir(
    path.join(folder, "2026-01-01T12-00-00-123Z-before-import-123abc.json"),
  );
  const list = await listConfigBackups(dir);
  assert.equal(list.length, 7);
  assert.equal(new Set(list.map((b) => b.source)).size, 7);
  assert.ok(list.every((b, i) => !i || b.savedAt <= list[i - 1].savedAt));
  assert.equal(list.at(-1)!.source, "previous");
  assert.equal((await readConfigBackup(dir, list.at(-1)!)).raw, initial);
  const entry = list.find((item) => item.source === "before-import")!;
  const { raw } = await readConfigBackup(dir, entry);
  assert.deepEqual(parseConfig(raw), parseConfig(saved));
  assert.deepEqual(store.previewImport(raw, entry).backup, entry);
  for (const fileName of ["personal-file.json", "config.json", store.file])
    await assert.rejects(
      readConfigBackup(dir, { ...entry, fileName }),
      /已更改或移除/,
    );
  await rename(
    path.join(folder, entry.fileName),
    path.join(folder, "moved.json"),
  );
  await assert.rejects(readConfigBackup(dir, entry), /已更改或移除/);
  await utimes(backup, 200, 200);
  await assert.rejects(readConfigBackup(dir, list.at(-1)!), /已更改或移除/);
});
