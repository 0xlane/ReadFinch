// A real v1.3.0 profile, generated and validated with that release's config code.
// Exercise the Electron startup/save/restart path without Keychain prompts.
import { _electron as electron } from "playwright";
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const dir = path.resolve(".local/profile-upgrade-" + Date.now());
await mkdir(dir, { recursive: true });
const original = await readFile("tests/fixtures/config-v17.json", "utf8");
const old = JSON.parse(original);
const configFile = path.join(dir, "config.json");
await writeFile(configFile, original);
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
let app, page;
async function launch() {
  app = await electron.launch({
    args: [".", "--settings", "--data-dir=" + dir],
    env,
  });
  page = await app.firstWindow();
  await page.getByRole("heading", { name: "通用", exact: true }).waitFor();
  return api("snapshot");
}
function api(method, arg) {
  return page.evaluate(
    ({ method, arg }) => window.readfinch.call(method, arg),
    { method, arg },
  );
}
try {
  const { config, revision } = await launch();
  assert.equal(config.schemaVersion, 18);
  assert.deepEqual(config.selection, {
    ...old.selection,
    toolbarPosition: "auto",
  });
  assert.deepEqual(config.defaults, {
    ...old.defaults,
    secondaryLanguage: "简体中文",
  });
  // A disabled action already owns Option+Shift+A. Its binding must survive.
  assert.deepEqual(config.shortcuts, { ...old.shortcuts, lastResult: "" });
  assert.equal(config.actions[1].shortcut, "Shift+Option+A");
  assert.equal(config.actions[1].enabled, false);
  assert.equal(config.actions[0].prompt, old.actions[0].prompt);
  assert.deepEqual(config.providers, old.providers);
  assert.equal(await readFile(configFile + ".bak", "utf8"), original);
  config.defaults.secondaryLanguage = null;
  config.selection.toolbarPosition = "below";
  await api("saveConfig", { config, revision });
  await app.close();
  const next = await launch();
  assert.deepEqual(next.config, config);
  assert.notEqual(await readFile(configFile + ".bak", "utf8"), original);
  const upgrades = (await api("configBackups")).filter(
    (item) => item.source === "before-upgrade",
  );
  assert.equal(upgrades.length, 1);
  const { fileName, savedAt } = upgrades[0];
  assert.equal(
    await readFile(path.join(dir, "backups", fileName), "utf8"),
    original,
  );
  const preview = await api("previewImport", { fileName, savedAt });
  assert.equal(preview.identical, false);
  assert.equal(preview.config.schemaVersion, 18);
  assert.deepEqual((await api("snapshot")).config, config);
  await api("applyImport", {
    token: preview.token,
    revision: preview.revision,
    mode: "replace",
  });
  const restored = (await api("snapshot")).config;
  assert.equal(restored.defaults.secondaryLanguage, "简体中文");
  assert.equal(restored.selection.toolbarPosition, "auto");
  assert.deepEqual(restored.selection.excludedApps, old.selection.excludedApps);
  assert.deepEqual(restored.shortcuts, config.shortcuts);
  assert.ok(
    (await api("configBackups")).some(
      (item) => item.source === "before-restore",
    ),
  );
  console.log(
    "v17 profile upgraded, restarted and restored with custom shortcuts, exclusions and providers intact.",
  );
} finally {
  await app?.close();
}
