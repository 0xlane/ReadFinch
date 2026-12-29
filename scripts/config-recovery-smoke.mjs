// Run with node --import tsx scripts/config-recovery-smoke.mjs after npm run build.
import assert from "node:assert/strict";
import {
  mkdir,
  readdir,
  readFile,
  rename,
  writeFile,
  utimes,
  stat,
} from "node:fs/promises";
import path from "node:path";
import { _electron as electron } from "playwright";
import { defaultConfig, parseConfig } from "../src/shared/config.ts";
const dir = path.resolve(".local/config-flow-" + Date.now());
await mkdir(dir, { recursive: true });
console.log(dir);
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const make = (label, locale = "zh-CN") => {
  const config = defaultConfig();
  config.appearance.language = locale;
  config.selection.automatic = false;
  config.cache.enabled = false;
  config.noteSuggestion.enabled = false;
  for (const key in config.shortcuts) config.shortcuts[key] = "";
  for (const action of config.actions) action.shortcut = "";
  Object.assign(config.providers[0], {
    name: label,
    endpoint: "http://127.0.0.1:1/v1",
    model: "config-test",
    requiresKey: false,
  });
  return parseConfig(config);
};
const errors = [];

async function run(name, primary, backup, args, test, files = {}) {
  const data = path.join(dir, name);
  await mkdir(data, { recursive: true });
  const file = path.join(data, "config.json");
  if (primary !== null) await writeFile(file, primary);
  if (backup !== null) await writeFile(file + ".bak", backup);
  for (const [name, contents] of Object.entries(files))
    await writeFile(path.join(data, name), contents);
  const app = await electron.launch({
    args: [".", "--data-dir=" + data, ...args],
    env,
  });
  try {
    const main = await app.firstWindow();
    main.setDefaultTimeout(6500);
    main.on("pageerror", (e) => errors.push(e.message));
    const call = (method, arg) =>
      main.evaluate(
        ([method, arg]) => window.readfinch.call(method, arg),
        [method, arg],
      );
    await main.locator(".settings-content").waitFor();
    const native = await app.browserWindow(main);
    await test({ call, main, native, app, data, file });
    assert.deepEqual(errors, []);
  } finally {
    await app.close();
  }
}
const raw = JSON.stringify(make("Current"));
const backup = JSON.stringify(make("Backup"));
const broken = '{"unclosed":';

for (const expired of [true, false]) {
  const name = expired ? "pause-expired" : "pause-active";
  const contents = expired ? '{"until":"invalid"}' : broken;
  const folder = path.join(dir, name);
  await mkdir(folder, { recursive: true });
  const timer = path.join(folder, "device-toolbar.json");
  await writeFile(timer, contents);
  const modified = new Date(Date.now() - (expired ? 90 : 15) * 60_000);
  await utimes(timer, modified, modified);
  const expected = Math.floor((await stat(timer)).mtimeMs) + 3_600_000;
  await run(name, raw, null, ["--settings"], async ({ main, call, file }) => {
    const state = await call("snapshot");
    assert.equal(state.toolbarPausedUntil, expired ? 0 : expected);
    assert.equal(state.toolbarPauseEstimated, !expired);
    assert.equal(await readFile(timer, "utf8"), contents);
    const pause = main.getByText(/无法读取暂停记录/);
    if (expired) {
      assert.equal(await pause.count(), 0);
      console.log(
        "An unreadable pause older than one hour cannot restart its timer.",
      );
      return;
    }
    await pause.scrollIntoViewIfNeeded();
    assert.ok(
      await pause.evaluate(
        (el) =>
          el.getBoundingClientRect().top >=
          el.parentElement.querySelector("time").getBoundingClientRect()
            .bottom -
            1,
      ),
    );
    await main.screenshot({ path: path.join(folder, "pause.png") });
    await main.getByRole("button", { name: "取消定时暂停" }).click();
    await pause.waitFor({ state: "hidden" });
    const after = await call("snapshot");
    assert.equal(after.toolbarPausedUntil, 0);
    assert.equal(after.toolbarPauseEstimated, false);
    assert.equal(after.config.selection.automatic, false);
    assert.equal(await readFile(file, "utf8"), raw);
    assert.deepEqual(JSON.parse(await readFile(timer, "utf8")), { until: 0 });
    const backups = (await readdir(folder)).filter(
      (f) => f.startsWith("device-toolbar.json.") && f.endsWith(".bak"),
    );
    assert.equal(backups.length, 1);
    assert.equal(
      await readFile(path.join(folder, backups[0]), "utf8"),
      contents,
    );
    console.log(
      "An active pause can be cancelled independently of the automatic toolbar preference.",
    );
  });
}

for (const mode of ["settings", "tray", "resume"]) {
  const config = make("Timed pause");
  config.selection.automatic = mode === "resume";
  const until = Date.now() + 50 * 60_000;
  await run(
    "reenable-" + mode,
    JSON.stringify(config),
    null,
    ["--settings"],
    async ({ main, app, call, data }) => {
      // Inspect the actual Electron menu without opening the system tray.
      await app.evaluate(({ Menu }) => {
        const build = Menu.buildFromTemplate;
        Menu.buildFromTemplate = function (...args) {
          const menu = build.apply(this, args);
          const item = menu.items.find((item) => item.label === "划词工具栏");
          if (item) globalThis.toolbarItem = item;
          return menu;
        };
      });
      await call("setTheme", { theme: "light" });
      const toggle = main.getByRole("switch", {
        name: "自动显示划词工具栏",
        exact: true,
      });
      const status = main.locator(".native-state");
      const paused = main.getByText(/暂停至/);
      const checked = () => app.evaluate(() => globalThis.toolbarItem.checked);
      await paused.waitFor();
      assert.equal(await checked(), false);
      assert.equal(
        await status.innerText(),
        config.selection.automatic ? "自动划词已暂停" : "自动划词已关闭",
      );
      const before = await call("snapshot");
      assert.equal(before.toolbarPausedUntil, until);
      if (mode === "settings") {
        const stale = structuredClone(before.config);
        stale.selection.automatic = true;
        await assert.rejects(
          call("saveConfig", { config: stale, revision: "stale" }),
        );
        assert.equal((await call("snapshot")).toolbarPausedUntil, until);
        await toggle.click();
      } else {
        await app.evaluate(() => {
          const item = globalThis.toolbarItem;
          item.click(item, null, {});
        });
      }
      await paused.waitFor({ state: "hidden" });
      const after = await call("snapshot");
      assert.equal(after.config.selection.automatic, true);
      assert.equal(after.toolbarPausedUntil, 0);
      assert.equal(await checked(), true);
      assert.equal(await toggle.getAttribute("aria-checked"), "true");
      assert.doesNotMatch(await status.innerText(), /已关闭|已暂停/);
      assert.deepEqual(
        JSON.parse(
          await readFile(path.join(data, "device-toolbar.json"), "utf8"),
        ),
        { until: 0 },
      );
      console.log("One action resumes the toolbar from " + mode + ".");
    },
    { "device-toolbar.json": JSON.stringify({ until }) },
  );
}

for (const [kind, contents] of [
  ["invalid", broken],
  ["shape", '{"enabled":true,"url":3}'],
]) {
  await run(
    "webdav-" + kind,
    raw,
    null,
    ["--settings"],
    async ({ main, call, data, file }) => {
      const local = path.join(data, "device-sync.json");
      const state = await call("snapshot");
      assert.equal(state.config.providers[0].name, "Current");
      assert.equal(state.sync.settingsUnavailable, true);
      assert.equal(state.sync.enabled, false);
      assert.equal(state.sync.url, "");
      await call("settingsOpen", { tab: "config" });
      const area = main.locator("#webdav-settings");
      const warning = area
        .getByRole("alert")
        .filter({ hasText: "本机 WebDAV 设置无法读取" });
      await warning.waitFor();
      assert.ok(
        await area.getByRole("button", { name: "立即同步" }).isDisabled(),
      );
      await area.getByRole("button", { name: "测试连接" }).click();
      await area.getByText("请填写 WebDAV 服务器地址。").waitFor();
      assert.equal(await readFile(local, "utf8"), contents);
      assert.ok(!(await readdir(data)).some((name) => name.endsWith(".bak")));
      await warning.scrollIntoViewIfNeeded();
      await main.screenshot({ path: path.join(data, "webdav.png") });
      const address = "http://127.0.0.1:1/";
      await area.getByPlaceholder("https://dav.example.com/").fill(address);
      await warning.waitFor({ state: "hidden" });
      const backups = (await readdir(data)).filter(
        (name) => name.startsWith("device-sync.json.") && name.endsWith(".bak"),
      );
      assert.equal(backups.length, 1);
      assert.equal(
        await readFile(path.join(data, backups[0]), "utf8"),
        contents,
      );
      assert.equal(JSON.parse(await readFile(local, "utf8")).url, address);
      assert.equal((await call("snapshot")).sync.enabled, false);
      assert.equal(await readFile(file, "utf8"), raw);
      console.log(
        kind,
        "WebDAV recovery preserves the original until edited, backs it up and keeps sync off.",
      );
    },
    { "device-sync.json": contents },
  );
}

await run(
  "current",
  "\uFEFF" + raw,
  backup,
  ["--settings"],
  async ({ call, main, app, data, file }) => {
    const state = await call("snapshot");
    assert.equal(state.config.providers[0].name, "Current");
    assert.equal(state.recovery, undefined);
    assert.equal(await readFile(file, "utf8"), "\uFEFF" + raw);
    assert.equal(await main.locator(".config-recovery").count(), 0);
    const importFile = path.join(data, "import.json");
    await writeFile(importFile, "\uFEFF" + JSON.stringify(make("Imported")));
    await app.evaluate(({ dialog }, file) => {
      const pick = async () => ({ canceled: false, filePaths: [file] });
      dialog.showOpenDialog = pick;
      if (dialog.showOpenDialog !== pick)
        throw Error("Cannot isolate file picker");
    }, importFile);
    const preview = await call("previewImport");
    assert.equal(preview.config.providers[0].name, "Imported");
    assert.equal((await call("snapshot")).config.providers[0].name, "Current");
    console.log(
      "An intact configuration and import preview preserve the current file.",
    );
    const incoming = make("Imported");
    const p = incoming.providers[0];
    p.requiresKey = true;
    const endpoint = p.endpoint;
    const checkKeys = async (missing) => {
      await writeFile(importFile, JSON.stringify(parseConfig(incoming)));
      const result = await call("previewImport");
      assert.deepEqual(result.missingProviderIds, missing);
      assert.ok(!JSON.stringify(result).includes("fixture-secret"));
    };
    await checkKeys([p.id]);
    const setKey = (value) =>
      call("saveCredential", {
        id: "text:" + p.id,
        expectedScope: endpoint,
        value,
      });
    await setKey("fixture-secret");
    await checkKeys([]);
    p.endpoint = endpoint + "/";
    await checkKeys([]);
    p.endpoint = endpoint + "/different";
    await checkKeys([p.id]);
    p.endpoint = endpoint;
    incoming.providers.push({ ...p, id: "same-name" });
    await checkKeys(["same-name"]);
    incoming.providers[1].enabled = false;
    await checkKeys([]);
    await setKey("");
    const setHeader = (name) =>
      call("providerHeaders", {
        id: p.id,
        endpoint,
        value: JSON.stringify({ [name]: "fixture-secret" }),
      });
    await setHeader("X-Api-Key");
    await checkKeys([]);
    await setHeader("X-Trace");
    await checkKeys([p.id]);
    console.log(
      "Import detects missing keys by account and endpoint without returning credentials.",
    );
  },
);

for (const locale of ["zh-CN", "en"]) {
  const login = locale === "en";
  const restored = JSON.stringify(make("Backup", locale));
  await run(
    locale,
    broken,
    "\uFEFF" + restored,
    login ? ["--autostart"] : [],
    async ({ call, main, native, app, data, file }) => {
      const state = await call("snapshot");
      assert.equal(state.config.providers[0].name, "Backup");
      assert.equal(state.recovery?.source, "backup");
      const name = state.recovery.originalFile;
      assert.match(name, /^config-invalid-\d+\.json$/);
      const original = path.join(data, name);
      assert.equal(await readFile(original, "utf8"), broken);
      assert.equal(
        parseConfig(await readFile(file, "utf8")).providers[0].name,
        "Backup",
      );
      assert.equal(
        (await readdir(data)).filter((f) => f.startsWith("config-invalid"))
          .length,
        1,
      );
      const notice = main.locator(".config-recovery");
      await notice.waitFor({ state: "attached" });
      if (login) {
        assert.equal(await native.evaluate((w) => w.isVisible()), false);
        await call("settingsOpen", { tab: "general" });
      }
      await notice.waitFor();
      assert.ok(await native.evaluate((w) => w.isVisible()));
      assert.match(
        await notice.innerText(),
        login ? /Settings restored from backup/ : /已从备份恢复配置/,
      );
      await app.evaluate(({ shell }) => {
        const reveal = (file) => {
          globalThis.revealed = file;
        };
        shell.showItemInFolder = reveal;
        if (shell.showItemInFolder !== reveal)
          throw Error("Cannot isolate file manager");
      });
      const reveal = notice.getByRole("button", {
        name: login ? "Show original file" : "定位原文件",
      });
      await reveal.click();
      assert.equal(await app.evaluate(() => globalThis.revealed), original);
      await rename(original, path.join(data, "moved.json"));
      await reveal.click();
      await notice.getByRole("status").waitFor();
      await notice
        .getByRole("button", {
          name: login ? "Dismiss notification" : "关闭通知",
        })
        .click();
      await notice.waitFor({ state: "hidden" });
      await call("settingsOpen", { tab: "config" });
      await main
        .getByRole("heading", {
          name: login ? "Local storage and recovery" : "本机存储与恢复",
        })
        .waitFor();
      assert.equal(await notice.count(), 0);
      console.log(
        locale,
        "Recovery identifies the preserved file and respects startup visibility and dismissal.",
      );
    },
  );
}

await run(
  "import",
  raw,
  backup,
  ["--settings"],
  async ({ call, main, native, app, data }) => {
    const first = path.join(data, "第一份-设备 A.json");
    const invalid = path.join(data, "第二份-设备 B.json");
    await writeFile(first, JSON.stringify(make("From A")));
    await writeFile(invalid, broken);
    await app.evaluate(({ dialog }) => {
      const picker = async () => ({
        canceled: !globalThis.pick,
        filePaths: globalThis.pick ? [globalThis.pick] : [],
      });
      dialog.showOpenDialog = picker;
      if (dialog.showOpenDialog !== picker)
        throw Error("Cannot isolate file picker");
    });
    const select = (path) =>
      app.evaluate((_, value) => {
        globalThis.pick = value;
      }, path);
    await native.evaluate((w) => w.setContentSize(760, 560));
    await call("settingsOpen", { tab: "config" });
    const button = (name) => main.getByRole("button", { name, exact: true });
    const choose = button("选择文件"),
      replace = button("备份并替换");
    const pick = async (file) => {
      await select(file);
      await choose.click();
    };
    const feedback = async (text) => {
      const message = main.getByText(text, { exact: false });
      await message.waitFor();
      assert.ok(
        await message.evaluate((el) => {
          const box = el.getBoundingClientRect(),
            view = el.closest(".settings-content").getBoundingClientRect();
          return box.top >= view.top - 1 && box.bottom <= view.bottom + 1;
        }),
        "File feedback should stay in view",
      );
    };
    await pick(first);
    await replace.waitFor();
    await main.getByText(path.basename(first), { exact: true }).waitFor();
    await pick(invalid);
    await feedback("JSON 格式无效");
    assert.equal(await replace.count(), 0);
    assert.equal((await call("snapshot")).config.providers[0].name, "Current");

    await select(first);
    const old = await call("previewImport");
    await select(invalid);
    await assert.rejects(() => call("previewImport"), /JSON/);
    await assert.rejects(
      () =>
        call("applyImport", {
          token: old.token,
          mode: "replace",
          revision: old.revision,
        }),
      /预览已过期/,
    );
    await pick(first);
    await replace.waitFor();
    await button("取消").click();
    await replace.waitFor({ state: "hidden" });
    assert.ok(await choose.evaluate((el) => document.activeElement === el));

    const sample = make("Same name");
    const p = sample.providers[0];
    Object.assign(p, { requiresKey: true, model: "sample-large" });
    sample.providers.push({ ...p, id: "second", model: "m".repeat(180) });
    sample.actions[0].name = sample.actions[1].name = "Same command";
    sample.actions[0].shortcut = "Alt+Shift+1";
    sample.actions[1].shortcut = "Alt+Shift+2";
    sample.actions.pop();
    sample.selection.automatic = true;
    const removed = sample.selection.excludedApps.pop();
    sample.selection.excludedApps[0] =
      sample.selection.excludedApps[0].toUpperCase();
    sample.localNotebases.push({
      id: "terms",
      name: "Terms",
      columns: [{ id: "word", name: "Word", type: "string" }],
    });
    const reviewFile = path.join(data, "preview.json");
    await writeFile(reviewFile, JSON.stringify(parseConfig(sample)));
    await pick(reviewFile);
    const review = main.locator(".config-import");
    await review.waitFor();
    assert.ok(await review.evaluate((el) => document.activeElement === el));
    await feedback("备份并替换");
    assert.match(await review.innerText(), /2 个账号需要 API Key/);
    assert.match(await review.innerText(), /合并会保留 1 个仅在本机的项目/);
    assert.match(await review.innerText(), /将移除 1 条排除规则/);
    assert.match(await review.innerText(), /将开启自动划词/);
    await main.keyboard.press("Tab");
    await main.keyboard.press("Enter");
    await review.getByText(/sample-large/).waitFor();
    const rows = review.locator("details").first().locator(".import-item");
    assert.equal(await rows.count(), 2);
    assert.match(await rows.first().innerText(), /Current.*→.*Same name/);
    assert.ok(
      await review.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
    for (const summary of (await review.locator("summary").all()).slice(1))
      await summary.click();
    assert.equal(await review.locator("kbd").count(), 2);
    assert.match(await review.innerText(), /Terms/);
    assert.ok((await review.innerText()).includes(removed));
    await main.keyboard.press("Escape");
    await review.waitFor({ state: "hidden" });
    assert.ok(await choose.evaluate((el) => document.activeElement === el));
    assert.equal((await call("snapshot")).config.selection.automatic, false);
    console.log(
      "Preview shows local changes, excluded rules and duplicate names before any settings are applied.",
    );

    const local = await call("snapshot");
    const kept = local.config.actions.at(-1);
    kept.name = "My saved command";
    kept.providerId = local.config.providers[0].id;
    const savedLocal = await call("saveConfig", {
      config: local.config,
      revision: local.revision,
    });
    const disabled = make("Disabled account");
    disabled.actions.pop();
    disabled.providers.push({
      ...disabled.providers[0],
      id: "other",
      name: "Replacement",
    });
    disabled.providers[0].enabled = false;
    disabled.defaults.textProfileId = "other";
    await writeFile(reviewFile, JSON.stringify(parseConfig(disabled)));
    await pick(reviewFile);
    const alert = review.getByRole("alert");
    await alert.waitFor();
    assert.match(
      await alert.innerText(),
      /无法合并.*Disabled account.*My saved command/,
    );
    assert.ok(await button("合并配置").isDisabled());
    assert.ok(await replace.isEnabled());
    await button("取消").click();
    const conflict = await call("previewImport");
    await assert.rejects(
      () =>
        call("applyImport", {
          token: conflict.token,
          mode: "merge",
          revision: conflict.revision,
        }),
      /My saved command/,
    );
    assert.equal((await call("snapshot")).revision, savedLocal.revision);
    assert.ok(!(await readdir(data)).includes("backups"));
    console.log(
      "Blocked merges name the affected command, allow replacement and leave local settings untouched.",
    );

    await pick(first);
    await replace.waitFor();
    const changed = await call("snapshot");
    changed.config.providers[0].name = "Later edit";
    await call("saveConfig", {
      config: changed.config,
      revision: changed.revision,
    });
    await feedback("本机配置已更改");
    assert.equal(await replace.count(), 0);
    const previous = await call("previewImport");
    const current = await call("snapshot");
    current.config.appearance.fontSize = 18;
    const edited = await call("saveConfig", {
      config: current.config,
      revision: current.revision,
    });
    await assert.rejects(
      () =>
        call("applyImport", {
          token: previous.token,
          mode: "replace",
          revision: edited.revision,
        }),
      /本机配置已更改/,
    );
    assert.equal(
      (await call("snapshot")).config.providers[0].name,
      "Later edit",
    );

    await pick(first);
    await replace.click();
    await feedback("配置导入成功");
    assert.equal((await call("snapshot")).config.providers[0].name, "From A");
    assert.equal(await replace.count(), 0);
    const backups = await readdir(path.join(data, "backups"));
    assert.equal(backups.length, 1);
    const saved = parseConfig(
      await readFile(path.join(data, "backups", backups[0]), "utf8"),
    );
    assert.equal(saved.providers[0].name, "Later edit");
    assert.equal(saved.appearance.fontSize, 18);
    console.log(
      "Only the displayed file can be imported and newer local edits invalidate the preview.",
    );
  },
);

await run(
  "restore",
  raw,
  backup,
  ["--settings"],
  async ({ call, main, native, data, file }) => {
    const folder = path.join(data, "backups");
    await mkdir(folder, { recursive: true });
    const brokenName = "2026-01-01T12-01-01-123Z-conflict-remote-123abc.json";
    await writeFile(path.join(folder, brokenName), broken);
    await writeFile(path.join(folder, "personal-file.json"), raw);
    await native.evaluate((w) => w.setContentSize(760, 560));
    await call("settingsOpen", { tab: "config" });
    const group = main.locator(".config-backups");
    const rows = group.locator("li");
    const previous = rows.filter({ hasText: "上次保存前" }).getByRole("button");
    const review = main.locator(".config-import");
    const restore = review.getByRole("button", { name: "备份并恢复" });
    await group.locator("summary").click();
    await previous.waitFor();
    assert.equal(await rows.count(), 2);
    await previous.click();
    await restore.waitFor();
    assert.match(await review.innerText(), /恢复预览.*\n+上次保存前/);
    assert.doesNotMatch(await review.innerText(), /合并配置/);
    await main.keyboard.press("Escape");
    await review.waitFor({ state: "hidden" });
    assert.ok(await previous.evaluate((el) => document.activeElement === el));
    assert.equal(await readFile(file, "utf8"), raw);
    await rows
      .filter({ hasText: "同步冲突时的远程配置" })
      .getByRole("button")
      .click();
    await main.getByText("JSON 格式无效", { exact: false }).waitFor();
    assert.equal(await review.count(), 0);
    assert.equal(await readFile(file, "utf8"), raw);
    await rename(
      path.join(folder, brokenName),
      path.join(folder, "moved.json"),
    );
    await rows
      .filter({ hasText: "同步冲突时的远程配置" })
      .getByRole("button")
      .click();
    await main.getByText("备份已更改或移除", { exact: false }).waitFor();
    await group.getByRole("button", { name: "刷新备份列表" }).click();
    await rows
      .filter({ hasText: "同步冲突时的远程配置" })
      .waitFor({ state: "hidden" });
    await previous.click();
    await restore.click();
    await main.getByText("配置已恢复", { exact: false }).waitFor();
    assert.equal((await call("snapshot")).config.providers[0].name, "Backup");
    const undo = rows.filter({ hasText: "恢复前" }).first();
    await undo.waitFor();
    await undo.getByRole("button").click();
    await restore.waitFor();
    assert.match(await review.innerText(), /恢复前 ·/);
    await restore.click();
    await review.waitFor({ state: "hidden" });
    assert.equal((await call("snapshot")).config.providers[0].name, "Current");
    assert.equal(
      parseConfig(await readFile(file, "utf8")).providers[0].name,
      "Current",
    );
    assert.equal(
      (await readdir(folder)).filter((f) => f.includes("-before-restore-"))
        .length,
      2,
    );
    console.log(
      "Backup preview can be cancelled, missing or invalid files stay harmless, and a restore is reversible.",
    );

    const sameName = "2026-01-01T11-01-01-123Z-before-import-a4a4a4.json";
    await writeFile(path.join(folder, sameName), raw);
    await group.getByRole("button", { name: "刷新备份列表" }).click();
    await rows.filter({ hasText: "导入前" }).getByRole("button").click();
    await review.getByText("与当前配置相同，无需更改。").waitFor();
    assert.equal(await restore.count(), 0);
    await review.getByRole("button", { name: "关闭" }).click();
    const entries = await call("configBackups");
    const { fileName, savedAt } = entries.find((e) => e.fileName === sameName);
    const identical = await call("previewImport", { fileName, savedAt });
    assert.ok(identical.identical);
    await call("applyImport", {
      token: identical.token,
      revision: identical.revision,
      mode: "replace",
    });
    assert.deepEqual(await call("configBackups"), entries);
    console.log(
      "Restoring unchanged settings cannot create duplicate recovery points.",
    );
    const changes = make("Current", "en");
    changes.appearance.fontSize = 22;
    changes.appearance.theme = "dark";
    changes.defaults.targetLanguage = "日本語";
    const eventName = "2026-01-02T11-01-01-123Z-before-download-b5b5b5.json";
    await writeFile(
      path.join(folder, eventName),
      JSON.stringify(parseConfig(changes)),
    );
    await group.getByRole("button", { name: "刷新备份列表" }).click();
    await rows
      .filter({ hasText: "下载远程配置前" })
      .getByRole("button")
      .click();
    await restore.waitFor();
    assert.match(await review.innerText(), /指令 \(4\) 相同/);
    const general = review.locator(".import-settings");
    await general.locator("summary").click();
    const comparison = await general.innerText();
    assert.match(comparison, /英语 → 日语/);
    assert.match(comparison, /15 → 22/);
    assert.match(comparison, /跟随系统 → 深色/);
    await restore.click();
    await review.waitFor({ state: "hidden" });
    const after = (await call("snapshot")).config;
    assert.equal(after.appearance.fontSize, 22);
    assert.equal(after.appearance.theme, "dark");
    assert.equal(after.defaults.targetLanguage, "日本語");
    await main
      .getByText("Settings restored. Your previous settings were backed up.")
      .waitFor();
    assert.equal(await main.locator("html").getAttribute("lang"), "en");
    await rows
      .filter({ hasText: "Before restore" })
      .first()
      .getByRole("button")
      .click();
    await review.getByRole("button", { name: "Back up and restore" }).click();
    await main.getByText("配置已恢复，之前的配置已备份。").waitFor();
    assert.equal(await main.locator("html").getAttribute("lang"), "zh-CN");
    console.log(
      "Target language, theme and font size are previewed without mislabeling localized example changes.",
    );
  },
);
