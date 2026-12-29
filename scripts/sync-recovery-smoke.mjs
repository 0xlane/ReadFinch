// Run with node --import tsx scripts/sync-recovery-smoke.mjs after npm run build.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { _electron as electron } from "playwright";
import { defaultConfig, parseConfig } from "../src/shared/config.ts";

const dir = path.resolve(".local/sync-recovery-" + Date.now());
await mkdir(dir, { recursive: true });
console.log(dir);
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const config = defaultConfig();
config.appearance.language = "zh-CN";
config.selection.automatic = false;
config.noteSuggestion.enabled = false;
for (const key in config.shortcuts) config.shortcuts[key] = "";
for (const action of config.actions) action.shortcut = "";
Object.assign(config.providers[0], {
  name: "Local model",
  model: "demo",
  endpoint: "http://127.0.0.1:1/v1",
  requiresKey: false,
});
const current = JSON.stringify(parseConfig(config));
const settingsFile = path.join(dir, "config.json");
const historyFile = path.join(dir, "sync-baseline.json");
const deviceFile = path.join(dir, "device-sync.json");
const invalid = '{"hash":';
const requests = [];
const errors = [];
let remote;
let etag = '"local-fixture"';
let hold;
const server = createServer(async (req, res) => {
  requests.push(req.method);
  assert.equal(req.url, "/ReadFinch/config.json");
  if (req.method === "PUT") {
    assert.equal(req.headers["if-none-match"], "*");
    remote = "";
    for await (const chunk of req) remote += chunk;
    res.writeHead(201).end();
    return;
  }
  assert.equal(req.method, "GET");
  if (hold) await hold.promise;
  if (!remote) res.writeHead(404).end();
  else
    res
      .writeHead(200, {
        "Content-Type": "application/json",
        ETag: etag,
      })
      .end(remote);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
server.unref();
const device = {
  enabled: true,
  url: "http://127.0.0.1:" + server.address().port,
  username: "",
  remotePath: "ReadFinch/config.json",
};
await writeFile(settingsFile, current);
await writeFile(historyFile, invalid);
await writeFile(deviceFile, JSON.stringify(device));

let app;
try {
  app = await electron.launch({
    args: [".", "--settings", "--data-dir=" + dir],
    env,
    timeout: 12000,
  });
  const main = await app.firstWindow({ timeout: 8000 });
  main.setDefaultTimeout(6000);
  main.on("pageerror", (e) => errors.push(e.message));
  const call = (method, arg) =>
    main.evaluate(
      ([method, arg]) => window.readfinch.call(method, arg),
      [method, arg],
    );
  const button = (name) => main.getByRole("button", { name, exact: true });
  await main.locator(".settings-content").waitFor();
  await (await app.browserWindow(main)).evaluate((w) => w.setSize(760, 560));
  async function inView(locator) {
    assert.ok(
      await locator.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        const pane = el.closest(".settings-content").getBoundingClientRect();
        return (
          rect.top >= pane.top - 1 &&
          rect.bottom <= pane.bottom + 1 &&
          rect.left >= pane.left - 1 &&
          rect.right <= pane.right + 1
        );
      }),
    );
  }
  const before = await call("snapshot");
  assert.equal(before.sync.historyUnavailable, true);
  assert.equal(before.sync.lastSync, undefined);
  await call("settingsOpen", { tab: "config" });
  const warning = main
    .getByRole("status")
    .filter({ hasText: "无法读取上次同步记录" });
  await warning.waitFor();
  await warning.scrollIntoViewIfNeeded();
  await main.screenshot({ path: path.join(dir, "history.png") });
  assert.deepEqual(requests, []);
  const sync = button("立即同步");
  await sync.click();
  const conflict = main.locator(".settings-card.conflict");
  const focused = main.locator(".settings-card.conflict:focus");
  await focused.waitFor();
  await main.screenshot({ path: path.join(dir, "on-conflict.png") });
  assert.deepEqual(requests, ["GET"]);
  assert.equal(await readFile(historyFile, "utf8"), invalid);
  assert.equal(await readFile(settingsFile, "utf8"), current);
  assert.equal(remote, undefined);
  assert.ok(await conflict.evaluate((el) => document.activeElement === el));
  await inView(button("创建远程文件"));
  assert.equal(await button("用远程配置覆盖本机").count(), 0);
  assert.equal(await main.locator(".alert.success").count(), 0);
  await main.keyboard.press("Escape");
  await conflict.waitFor({ state: "hidden" });
  assert.ok(await sync.evaluate((el) => document.activeElement === el));
  await inView(sync);
  assert.deepEqual(requests, ["GET"]);

  await sync.click();
  await conflict.waitFor();
  const url = main.getByPlaceholder("https://dav.example.com/");
  await url.fill(device.url + "/other");
  await conflict.waitFor({ state: "hidden" });
  await url.fill(device.url);
  assert.deepEqual(requests, ["GET", "GET"]);
  await sync.press("Enter");
  await focused.waitFor();
  await main.screenshot({ path: path.join(dir, "missing.png") });
  await button("创建远程文件").click();
  await conflict.waitFor({ state: "hidden" });
  await warning.waitFor({ state: "hidden" });
  assert.deepEqual(requests, ["GET", "GET", "GET", "GET", "PUT", "GET"]);
  await inView(main.locator(".sync-feedback"));
  const after = await call("snapshot");
  assert.equal(after.sync.historyUnavailable, false);
  assert.ok(after.sync.lastSync);
  const synced = await main.locator("#webdav-settings .helper").innerText();
  assert.ok(
    synced.includes(new Date(after.sync.lastSync).toLocaleString("zh-CN")),
  );
  assert.equal(after.revision, before.revision);
  assert.equal(JSON.parse(remote).providers[0].name, "Local model");
  // A failed connection test must not put Enter on the sync button.
  const test = button("测试连接");
  const good = remote;
  remote = "{";
  await test.click();
  const failure = main.locator(".sync-feedback[role=alert]");
  await failure.waitFor();
  await inView(failure);
  await main.screenshot({ path: path.join(dir, "test-failed.png") });
  assert.ok(await test.evaluate((el) => document.activeElement === el));
  remote = good;
  await main.keyboard.press("Enter");
  await main.locator(".sync-feedback.success").waitFor();
  assert.deepEqual(requests.slice(6), ["GET", "GET"]);
  assert.ok(await test.evaluate((el) => document.activeElement === el));
  const elsewhere = await call("saveSync", { ...device, username: "another" });
  assert.equal(elsewhere.sync.lastSync, undefined);
  assert.equal(elsewhere.sync.historyUnavailable, false);
  const original = await call("saveSync", device);
  assert.equal(original.sync.lastSync, after.sync.lastSync);
  assert.deepEqual(requests.slice(6), ["GET", "GET"]);
  const other = JSON.parse(remote);
  other.providers[0].name = "Remote model";
  other.providers[0].model = "remote-v2";
  other.providers[0].requiresKey = true;
  other.actions[0].name = "翻译书摘";
  other.actions[0].shortcut = "Alt+Shift+1";
  other.appearance.fontSize = 18;
  const excluded = other.selection.excludedApps.pop();
  remote = JSON.stringify(parseConfig(other));
  etag = 'W/"weak"';
  await writeFile(historyFile, invalid);
  const initial = requests.length;
  hold = Promise.withResolvers();
  try {
    await test.click();
    await test.locator(".spin").waitFor();
    assert.ok(await test.isDisabled());
    assert.equal(await main.locator(".sync-feedback").count(), 0);
  } finally {
    hold.resolve();
    hold = undefined;
  }
  await main
    .locator(".sync-feedback")
    .filter({ hasText: "缺少强 ETag" })
    .waitFor();
  assert.equal(await main.locator(".sync-feedback.success").count(), 0);
  await sync.click();
  await focused.waitFor();
  const upload = button("用本机配置覆盖远程");
  const download = button("用远程配置覆盖本机");
  assert.ok(await upload.isDisabled());
  assert.ok(await download.isEnabled());
  await conflict.getByText(/无法安全覆盖远程文件/).waitFor();
  await main.screenshot({ path: path.join(dir, "weak.png") });
  const changes = conflict.locator(".sync-changes");
  assert.equal(await changes.locator("pre").count(), 0);
  const summary = await changes.innerText();
  assert.match(summary, /1 个账号需要 API Key/);
  assert.match(summary, /指令.*更新 1/);
  assert.match(summary, /阅读字号/);
  assert.match(summary, /将移除 1 条排除规则/);
  await main.keyboard.press("Tab");
  await main.keyboard.press("Enter");
  await changes.getByText(/remote-v2/).waitFor();
  assert.match(await changes.innerText(), /Local model.*→.*Remote model/);
  for (const row of (await changes.locator("summary").all()).slice(1))
    await row.click();
  await changes.locator("pre").first().waitFor();
  assert.equal(await changes.locator("pre").count(), 2);
  assert.equal(await changes.locator("kbd").count(), 1);
  assert.equal(
    await changes
      .locator(".import-item")
      .filter({ hasText: "翻译书摘" })
      .count(),
    2,
  );
  assert.match(
    await changes.locator(".import-settings").innerText(),
    /15.*→.*18/,
  );
  assert.ok((await changes.innerText()).includes(excluded));
  assert.ok(
    await conflict.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  );
  await main.screenshot({ path: path.join(dir, "compare.png") });
  await changes.locator(".sync-full summary").click();
  await changes.locator("pre").first().waitFor({ state: "detached" });
  await main.keyboard.press("Escape");
  await conflict.waitFor({ state: "hidden" });
  assert.deepEqual(requests.slice(initial), ["GET", "GET"]);
  assert.equal((await call("snapshot")).revision, before.revision);
  // Exercise shortcut preview without registering any system shortcut.
  other.actions[0].shortcut = "";
  remote = JSON.stringify(parseConfig(other));
  await sync.click();
  await focused.waitFor();
  await download.click();
  await conflict.waitFor({ state: "hidden" });
  assert.equal(
    (await call("snapshot")).config.providers[0].name,
    "Remote model",
  );
  assert.deepEqual(requests.slice(initial), [
    "GET",
    "GET",
    "GET",
    "GET",
    "GET",
  ]);
  console.log(
    "Weak ETags are explained before choosing. Cancel and download remain available without a PUT.",
  );
  assert.deepEqual(errors, []);
  console.log(
    "Unreadable history keeps startup available and requires a choice before creating a missing remote file.",
  );
} finally {
  await app?.close();
  server.closeAllConnections();
  server.close();
}
