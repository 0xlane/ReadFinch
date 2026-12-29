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
  if (!remote) res.writeHead(404).end();
  else
    res
      .writeHead(200, {
        "Content-Type": "application/json",
        ETag: '"local-fixture"',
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
  await button("立即同步").click();
  const conflict = main.locator(".settings-card.conflict");
  await conflict.waitFor();
  await main.screenshot({ path: path.join(dir, "on-conflict.png") });
  assert.deepEqual(requests, ["GET"]);
  assert.equal(await readFile(historyFile, "utf8"), invalid);
  assert.equal(await readFile(settingsFile, "utf8"), current);
  assert.equal(remote, undefined);
  await conflict.scrollIntoViewIfNeeded();
  await main.screenshot({ path: path.join(dir, "missing.png") });
  assert.ok(await button("使用远程配置").isDisabled());
  await button("保留本机配置").click();
  await conflict.waitFor({ state: "hidden" });
  await warning.waitFor({ state: "hidden" });
  assert.deepEqual(requests, ["GET", "GET", "PUT", "GET"]);
  const after = await call("snapshot");
  assert.equal(after.sync.historyUnavailable, false);
  assert.ok(after.sync.lastSync);
  assert.equal(after.revision, before.revision);
  assert.equal(JSON.parse(remote).providers[0].name, "Local model");
  assert.deepEqual(errors, []);
  console.log(
    "Unreadable history keeps startup available and requires a choice before creating a missing remote file.",
  );
} finally {
  await app?.close();
  server.closeAllConnections();
  server.close();
}
