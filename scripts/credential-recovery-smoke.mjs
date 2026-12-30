// Run with node --import tsx scripts/credential-recovery-smoke.mjs after npm run build.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { _electron as electron } from "playwright";
import { defaultConfig, parseConfig } from "../src/shared/config.ts";
import { LocalNotes } from "../src/core/local-notes.ts";

const dir = path.resolve(".local/credentials-flow-" + Date.now());
await mkdir(dir, { recursive: true });
console.log(dir);
let requests = 0;
const server = createServer((req, res) => {
  requests++;
  req.resume();
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  res.end(
    'data: {"choices":[{"delta":{"content":"你好"}}]}\n\ndata: [DONE]\n\n',
  );
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
server.unref();
const config = defaultConfig();
config.appearance.language = "zh-CN";
config.selection.automatic = false;
config.noteSuggestion.enabled = false;
for (const key in config.shortcuts) config.shortcuts[key] = "";
for (const action of config.actions) action.shortcut = "";
const provider = Object.assign(config.providers[0], {
  endpoint: "http://127.0.0.1:" + server.address().port + "/v1",
  model: "fixture",
  stream: true,
  requiresKey: false,
});
await writeFile(
  path.join(dir, "config.json"),
  JSON.stringify(parseConfig(config)),
);
const file = path.join(dir, "credentials.json");
const broken = '{"text:incomplete":{"value":"fixture-only",';
await writeFile(file, broken);
const notes = new LocalNotes(path.join(dir, "local-notes.sqlite"));
const noteId = notes.save({
  notebook: "Offline",
  source: "A paragraph",
  result: "仍能打开",
  actionId: "translate",
  actionName: "翻译",
  format: "markdown",
  sourceApp: "Reader",
  model: "Fixture",
  targetLanguage: "中文",
});
notes.close();
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [".", "--data-dir=" + dir],
  env,
  timeout: 16000,
});
try {
  const main = await app.firstWindow({ timeout: 11000 });
  const native = await app.browserWindow(main);
  const errors = [];
  main.on("pageerror", (e) => errors.push(e.message));
  main.setDefaultTimeout(7000);
  const call = (method, arg) =>
    main.evaluate(
      ([method, arg]) => window.readfinch.call(method, arg),
      [method, arg],
    );
  const notice = main.locator(".credential-recovery");
  await notice.waitFor();
  assert.ok(await native.evaluate((win) => win.isVisible()));
  const initial = await call("snapshot");
  assert.equal(initial.credentialIssue, "credentials.json");
  assert.deepEqual(initial.credentialIds, []);
  assert.equal(initial.sync.hasPassword, false);
  assert.ok(!JSON.stringify(initial).includes("fixture-only"));
  const account = "text:" + provider.id;
  await assert.rejects(
    call("saveCredential", { id: account, value: "replacement" }),
    /凭据/,
  );
  const check = () => call("testText", { profileId: provider.id });
  await assert.rejects(check(), /凭据/);
  const retry = notice.getByRole("button", { name: "重新读取凭据" });
  await retry.click();
  await notice.getByRole("status").waitFor();
  assert.ok(!(await notice.innerText()).includes("fixture-only"));
  assert.equal(await readFile(file, "utf8"), broken);
  await main.screenshot({ path: path.join(dir, "retry.png") });
  console.log(
    "Startup and failed retries preserve the damaged file. No request leaves without its original credentials.",
  );
  assert.equal((await call("noteGet", { id: noteId })).result, "仍能打开");
  await call("settingsOpen", { tab: "ocr" });
  await main
    .getByRole("button", { name: "用样例图片测试", exact: true })
    .click();
  const result = main.locator(".ocr-test-result pre");
  await result.waitFor({ timeout: 40000 });
  assert.ok((await result.innerText()).trim().length > 5);
  assert.equal(requests, 0);
  console.log(
    "Local notes and offline OCR remain usable while account storage is unavailable.",
  );
  await call("settingsOpen", { tab: "config" });
  const sync = main.locator("#webdav-settings");
  await sync.locator(".credential-link").waitFor();
  assert.equal(await sync.locator('input[type="password"]').count(), 0);
  assert.ok(await sync.getByRole("button", { name: "测试连接" }).isDisabled());
  await sync.locator(".credential-link").press("Enter");
  assert.ok(await retry.evaluate((el) => el === document.activeElement));
  await call("settingsOpen", { tab: "text" });
  const key = main.locator("#provider-key");
  const advanced = main.locator(".provider-advanced");
  await advanced.locator("summary").click();
  await advanced.locator(".credential-link").waitFor();
  assert.equal(await main.locator("input#provider-key").count(), 0);
  assert.equal(
    await main.getByRole("textbox", { name: "自定义请求头" }).count(),
    0,
  );
  assert.equal(
    await main.getByRole("button", { name: "获取模型列表" }).count(),
    0,
  );
  assert.ok(await main.locator("#provider-name").isEditable());
  await key.click();
  assert.ok(
    await retry.evaluate((el) => {
      const box = el.getBoundingClientRect();
      return (
        el === document.activeElement &&
        box.top >=
          el.closest(".settings-content").getBoundingClientRect().top &&
        box.bottom <= innerHeight
      );
    }),
  );
  console.log(
    "Unavailable credential controls lead to Retry. Regular settings stay editable.",
  );
  const restored = JSON.stringify({
    [account]: { scope: provider.endpoint, value: "restored-fixture" },
  });
  await writeFile(file, restored);
  await retry.press("Enter");
  await notice.waitFor({ state: "detached" });
  const state = await call("snapshot");
  assert.equal(state.credentialIssue, undefined);
  assert.ok(state.credentialIds.includes(account));
  assert.ok(!JSON.stringify(state).includes("restored-fixture"));
  await main.locator("input#provider-key").waitFor();
  assert.equal(await key.inputValue(), "");
  await main.getByRole("textbox", { name: "自定义请求头" }).waitFor();
  assert.equal(await main.locator(".provider-json-error").count(), 0);
  await call("settingsOpen", { tab: "config" });
  await sync.locator('input[type="password"]').waitFor();
  assert.ok(await sync.getByRole("button", { name: "测试连接" }).isEnabled());
  assert.equal(requests, 0);
  await check();
  assert.equal(requests, 1);
  assert.equal(await readFile(file, "utf8"), restored);
  assert.deepEqual(errors, []);
  console.log(
    "Reloading a repaired file restores provider access in place. Only an explicit test sends a request.",
  );
} finally {
  await app.close();
  server.closeAllConnections();
  server.close();
}
