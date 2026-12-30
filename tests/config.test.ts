import { legacyConfig } from "./legacy-config";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, readdir } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {
  defaultConfig,
  parseConfig,
  mergeConfig,
  promptVariables,
  cleanupLines,
} from "../src/shared/config";
import { ConfigStore, digest, readJson } from "../src/core/store";
import {
  listConfigBackups,
  readConfigBackup,
} from "../src/core/config-backups";
test("a UTF-8 BOM never resets valid desktop preferences or hides a working backup", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "readfinch-bom-"));
  const store = new ConfigStore(dir);
  const config = defaultConfig();
  config.selection.automatic = false;
  config.actions[0].prompt += "\nKeep \uFEFF inside the prompt.";
  config.shortcuts.capture = "";
  const raw = "\uFEFF" + JSON.stringify(config);
  assert.deepEqual(parseConfig(raw), config);
  assert.throws(() => parseConfig("\uFEFF{broken"), /JSON/);
  await writeFile(store.file, raw);
  await store.init();
  assert.deepEqual(store.config, config);
  assert.equal(store.recovery, undefined);
  assert.equal(await readFile(store.file, "utf8"), raw);
  assert.deepEqual(await readdir(dir), ["config.json"]);

  await writeFile(store.file + ".bak", raw);
  await writeFile(store.file, "{broken");
  const recovered = new ConfigStore(dir);
  await recovered.init();
  assert.ok(recovered.recovery);
  assert.deepEqual(recovered.config, config);
  const pause = path.join(dir, "device-toolbar.json");
  await writeFile(pause, '\uFEFF{"until":12345}');
  assert.deepEqual(await readJson(pause, { until: 0 }), { until: 12345 });
});

test("portable round-trip preserves references and stable IDs without duplication", () => {
  const local = defaultConfig();
  local.actions[0].providerId = local.providers[0].id;
  const imported = parseConfig(JSON.stringify(local));
  assert.deepEqual(imported, local);
  assert.deepEqual(mergeConfig(local, imported), local);
  assert.equal(digest(local), digest(imported));
});
test("automatic selection stays off after losing the exclusions in both settings files", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "readfinch-recovery-"));
  const store = new ConfigStore(dir);
  await store.init();
  assert.equal(store.config.selection.automatic, true);
  assert.equal(store.recovery, undefined);
  await writeFile(store.file, "{broken");
  await writeFile(store.file + ".bak", "{also-broken");
  const recovered = new ConfigStore(dir);
  await recovered.init();
  assert.equal(recovered.recovery?.source, "defaults");
  assert.equal(recovered.config.selection.automatic, false);
  const original = path.join(dir, recovered.recovery!.originalFile);
  assert.equal(await readFile(original, "utf8"), "{broken");
  assert.equal(await readFile(store.file + ".bak", "utf8"), "{also-broken");
  const restarted = new ConfigStore(dir);
  await restarted.init();
  assert.equal(restarted.config.selection.automatic, false);
  assert.equal(restarted.recovery, undefined);
});
test("schema rejects secrets, invalid references, duplicate IDs, invalid versions and retired provider fields", () => {
  for (const mutate of [
    (c: any) => (c.apiKey = "secret"),
    (c: any) => (c.providers[0].apiKey = "secret"),
    (c: any) => (c.schemaVersion = 50),
    (c: any) => (c.defaults.textProfileId = "missing"),
    (c: any) => (c.actions[0].providerId = "missing"),
    (c: any) => c.actions.push(c.actions[0]),
    (c: any) => (c.providers[0].endpoint = "https://key:secret@example.com/v1"),
    (c: any) => (c.ocrProfiles = []),
    (c: any) => (c.providers[0].kind = "ollama"),
    (c: any) => (c.defaults.ocrProfileId = "missing"),
    (c: any) => {
      c.providers[0].model = "";
      c.defaults.ocrProfileId = c.providers[0].id;
    },
  ]) {
    const c = defaultConfig();
    mutate(c);
    assert.throws(() => parseConfig(c));
  }
});
test("v0 migration adds font size, unknown fields remain rejected", () => {
  const old = legacyConfig();
  old.schemaVersion = 0;
  delete old.appearance.fontSize;
  const next = parseConfig(old);
  assert.equal(next.schemaVersion, 18);
  assert.equal(next.appearance.fontSize, 15);
});
test("substitution is single-pass and preserves source tokens literally", () => {
  assert.equal(
    promptVariables("{{text}} / {{context}}", {
      text: "{{context}}",
      context: "private",
    }),
    "{{context}} / private",
  );
});
test("line cleanup preserves code, paths, logs and paragraph boundaries", () => {
  assert.equal(
    cleanupLines("你好\n世界\n\nHello\nworld"),
    "你好世界\n\nHello world",
  );
  assert.equal(
    cleanupLines("C:\\apps\\test\n  const x = 1;"),
    "C:\\apps\\test\n  const x = 1;",
  );
});
test("store persists actions, protects last valid state and detects concurrent writes", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "readfinch-store-"));
  const store = new ConfigStore(dir);
  await store.init();
  const original = store.config;
  const changed = store.config;
  changed.actions[0].name = "A changed action";
  await store.save(changed);
  const restored = new ConfigStore(dir);
  await restored.init();
  assert.equal(restored.config.actions[0].name, "A changed action");
  assert.equal(
    JSON.parse(await readFile(store.file + ".bak", "utf8")).actions[0].name,
    original.actions[0].name,
  );
  const revision = store.revision;
  await assert.rejects(() => store.save({ ...changed, schemaVersion: 99 }));
  assert.equal(store.revision, revision);
  const c = store.config;
  c.actions.reverse();
  await store.save(c, revision);
  await assert.rejects(() => store.save(changed, revision), /其他窗口/);
  await writeFile(store.file, "broken");
  const recovery = new ConfigStore(dir);
  await recovery.init();
  assert.equal(recovery.config.actions[0].name, "A changed action");
  assert.equal(recovery.recovery?.source, "backup");
  assert.equal(recovery.config.selection.automatic, true);
  assert.ok((await readdir(dir)).some((f) => f.startsWith("config-invalid")));
});

test("v15 shortcut migration is persisted once with a recoverable original", async () => {
  const dir = await mkdtemp(
    path.join(os.tmpdir(), "readfinch-shortcut-upgrade-"),
  );
  const old: any = defaultConfig();
  old.schemaVersion = 15;
  delete old.shortcuts.input;
  const original = JSON.stringify(old);
  const store = new ConfigStore(dir);
  await writeFile(store.file, original);
  await store.init();
  assert.equal(
    JSON.parse(await readFile(store.file, "utf8")).schemaVersion,
    18,
  );
  assert.equal(await readFile(store.file + ".bak", "utf8"), original);
  const config = store.config;
  config.shortcuts.input = "";
  await store.save(config);
  const reopened = new ConfigStore(dir);
  await reopened.init();
  assert.equal(reopened.config.shortcuts.input, "");
});

test("v16 shortcut upgrade is saved once and clearing OCR remains disabled after restart", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "readfinch-bob-shortcuts-"));
  const old: any = defaultConfig();
  old.schemaVersion = 16;
  old.shortcuts.capture = "CmdOrCtrl+Shift+2";
  old.actions[0].shortcut = "Alt+T";
  const original = JSON.stringify(old);
  const store = new ConfigStore(dir);
  await writeFile(store.file, original);
  await store.init();
  const saved = JSON.parse(await readFile(store.file, "utf8"));
  assert.equal(saved.schemaVersion, 18);
  assert.equal(saved.shortcuts.capture, "Alt+Shift+S");
  assert.equal(saved.actions[0].shortcut, "Alt+D");
  assert.equal(await readFile(store.file + ".bak", "utf8"), original);
  const changed = store.config;
  changed.shortcuts.capture = "";
  changed.actions[0].shortcut = "Alt+T";
  await store.save(changed);
  const before = await readFile(store.file, "utf8");
  const reopened = new ConfigStore(dir);
  await reopened.init();
  assert.deepEqual(reopened.config, changed);
  assert.equal(await readFile(store.file, "utf8"), before);
});

test("v17 profiles keep a byte-for-byte backup and respect both opt-outs after restart", async () => {
  const dir = await mkdtemp(
    path.join(os.tmpdir(), "readfinch-result-upgrade-"),
  );
  const old: any = defaultConfig(["zh-CN"]);
  old.schemaVersion = 17;
  delete old.selection.toolbarPosition;
  delete old.defaults.secondaryLanguage;
  delete old.shortcuts.lastResult;
  old.shortcuts.input = "Ctrl+Alt+I";
  const original = "\uFEFF" + JSON.stringify(old) + "\r\n";
  const store = new ConfigStore(dir);
  await writeFile(store.file, original);
  await store.init();
  const upgraded = JSON.parse(await readFile(store.file, "utf8"));
  assert.equal(upgraded.schemaVersion, 18);
  assert.equal(upgraded.selection.toolbarPosition, "auto");
  assert.deepEqual(upgraded.defaults, {
    ...old.defaults,
    secondaryLanguage: "English",
  });
  assert.deepEqual(upgraded.shortcuts, {
    ...old.shortcuts,
    lastResult: "Alt+Shift+A",
  });
  assert.equal(await readFile(store.file + ".bak", "utf8"), original);
  upgraded.shortcuts.lastResult = "";
  upgraded.defaults.secondaryLanguage = null;
  await store.save(upgraded);
  const restarted = new ConfigStore(dir);
  await restarted.init();
  assert.deepEqual(restarted.config, upgraded);
  const backups = (await listConfigBackups(dir)).filter(
    (item) => item.source === "before-upgrade",
  );
  assert.equal(backups.length, 1);
  const { raw } = await readConfigBackup(dir, backups[0]);
  assert.equal(raw, original);
  assert.equal(
    restarted.previewImport(raw, backups[0]).config.schemaVersion,
    18,
  );
  assert.notEqual(await readFile(store.file + ".bak", "utf8"), original);
});

test("opening a newer profile leaves it and the rolling backup untouched", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "readfinch-newer-"));
  const store = new ConfigStore(dir);
  const current = defaultConfig();
  const future = JSON.stringify({
    ...current,
    schemaVersion: current.schemaVersion + 1,
    extraPreference: true,
  });
  const backup = JSON.stringify(current);
  await writeFile(store.file, future);
  await writeFile(store.file + ".bak", backup);
  await assert.rejects(store.init(), /更新版本/);
  assert.equal(await readFile(store.file, "utf8"), future);
  assert.equal(await readFile(store.file + ".bak", "utf8"), backup);
  assert.deepEqual((await readdir(dir)).sort(), [
    "config.json",
    "config.json.bak",
  ]);
});
