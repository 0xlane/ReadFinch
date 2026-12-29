import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ConfigStore } from "../src/core/store";
import {
  defaultConfig,
  mergeConfig,
  parseConfig,
  shortcutPreview,
} from "../src/shared/config";

async function fixture() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "readfinch-preview-"));
  const store = new ConfigStore(dir);
  await store.init();
  return store;
}

test("shortcut preview tracks cleared bindings, disabled commands and replace-only losses by ID", () => {
  const local = defaultConfig();
  const incoming = structuredClone(local);
  incoming.shortcuts.input = "Control+Shift+I";
  incoming.shortcuts.selection = "";
  incoming.actions[1].enabled = false;
  incoming.actions.pop();
  const rows = shortcutPreview(parseConfig(incoming), "win32", local);
  const row = (id: string) => rows.find((b) => b.id === id)!;
  assert.equal(row("input").previous, "Alt + A");
  assert.equal(row("input").key, "Ctrl + Shift + I");
  assert.equal(row("selection").previous, "Ctrl + Shift + Space");
  assert.equal(row("selection").key, "");
  assert.equal(row("action:dictionary").localOnly, false);
  assert.equal(row("action:dictionary").key, "");
  assert.equal(row("action:polish").localOnly, true);
  assert.equal(row("action:polish").key, "");
  assert.equal(row("action:polish").previous, "Alt + Shift + W");
  assert.equal(new Set(rows.map((row) => row.id)).size, rows.length);
});

test("equivalent platform modifier aliases have no visible shortcut change", () => {
  const local = defaultConfig(),
    incoming = defaultConfig();
  for (const [platform, alias] of [
    ["win32", "Ctrl"],
    ["darwin", "Cmd"],
  ]) {
    incoming.shortcuts.selection = alias + "+Shift+Space";
    const binding = shortcutPreview(incoming, platform, local).find(
      (b) => b.id === "selection",
    )!;
    assert.equal(binding.key, binding.previous);
  }
});

test("a matching file and an unchanged merge are distinguished before writing a backup", async () => {
  const store = await fixture();
  const incoming = store.config;
  const same = store.previewImport(JSON.stringify(incoming, null, 4));
  assert.equal(same.identical, true);
  assert.equal(same.mergeUnchanged, true);
  incoming.actions.pop();
  const subset = store.previewImport(JSON.stringify(incoming));
  assert.equal(subset.identical, false);
  assert.equal(subset.mergeUnchanged, true);
  incoming.appearance.fontSize = 22;
  assert.equal(
    store.previewImport(JSON.stringify(incoming)).mergeUnchanged,
    false,
  );
});

test("preview distinguishes a shortcut conflict on merge from an invalid file", async () => {
  const store = await fixture();
  const incoming = defaultConfig();
  const [retained] = incoming.actions.splice(1, 1);
  assert.ok(retained.shortcut);
  incoming.shortcuts.input = retained.shortcut;
  const before = await readFile(store.file, "utf8");
  const review = store.previewImport(JSON.stringify(incoming));
  assert.match(review.mergeError!, /快捷键冲突/);
  assert.ok(review.mergeError!.includes(retained.name));
  assert.deepEqual(review.config, incoming);
  assert.equal(review.revision, store.revision);
  assert.throws(() => mergeConfig(store.config, review.config), /快捷键冲突/);
  incoming.shortcuts.input = "";
  assert.equal(
    store.previewImport(JSON.stringify(incoming)).mergeError,
    undefined,
  );
  assert.equal(await readFile(store.file, "utf8"), before);
  assert.deepEqual(await readdir(store.dir), ["config.json"]);
});

test("merging individually valid configs respects the saved byte limit, including non-ASCII text", async () => {
  const store = await fixture();
  const expanded = (prefix: string, count: number) => {
    const cfg = defaultConfig();
    for (let i = 0; i < count; i++)
      cfg.providers.push({
        ...cfg.providers[0],
        id: prefix + i,
        instruction: "雀".repeat(12000),
      });
    return cfg;
  };
  await store.save(expanded("local", 30));
  const revision = store.revision;
  const raw = JSON.stringify(expanded("new", 30));
  const preview = store.previewImport(raw);
  assert.match(preview.mergeError!, /2 MB/);
  assert.equal(preview.config.providers.length, 31);
  assert.equal(store.revision, revision);
  const large = JSON.stringify(expanded("new", 60));
  assert.ok(large.length < 2_000_000 && Buffer.byteLength(large) > 2_000_000);
  assert.throws(() => store.previewImport(large), /2 MB/);
  await assert.rejects(() => store.save(parseConfig(large)), /2 MB/);
  assert.equal(store.revision, revision);
});
