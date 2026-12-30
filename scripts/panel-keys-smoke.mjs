// node --import tsx scripts/panel-keys-smoke.mjs (after npm run build)
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { _electron as electron } from "playwright";
import { defaultConfig } from "../src/shared/config.ts";

const dir = path.resolve(".local/panel-keys-" + Date.now());
await mkdir(dir, { recursive: true });
const config = defaultConfig(["zh-CN"]);
config.appearance.language = "zh-CN";
config.selection.automatic = false;
config.noteSuggestion.enabled = false;
for (const id of Object.keys(config.shortcuts)) config.shortcuts[id] = "";
for (const action of config.actions) action.shortcut = "";

let requests = 0;
const prompts = [];
const server = createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  prompts.push(JSON.stringify(JSON.parse(body).messages));
  const answer = "测试回复 " + ++requests;
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  res.end(
    "data: " +
      JSON.stringify({ choices: [{ delta: { content: answer } }] }) +
      "\n\ndata: [DONE]\n\n",
  );
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
server.unref();
Object.assign(config.providers[0], {
  model: "local-test",
  requiresKey: false,
  endpoint: "http://127.0.0.1:" + server.address().port + "/v1",
});
await writeFile(path.join(dir, "config.json"), JSON.stringify(config));
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [".", "--settings", "--data-dir=" + dir],
  env,
});
const errors = [];
app.on("window", (page) => page.on("pageerror", (e) => errors.push(e.message)));
const mod = process.platform === "darwin" ? "Meta+" : "Control+";
try {
  const main = await app.firstWindow();
  await main.locator("#root > *").first().waitFor();
  if (process.platform === "darwin") {
    const roles = await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu()?.items.flatMap((item) =>
        (item.submenu?.items ?? []).map((entry) => entry.role?.toLowerCase()),
      ),
    );
    for (const role of ["undo", "redo", "cut", "copy", "paste", "selectall"])
      assert.ok(roles?.includes(role), "Missing native editing role " + role);
    assert.ok(!roles.includes("reload"));
  }
  main.setDefaultTimeout(8000);
  await main.evaluate(() =>
    window.readfinch.call("settingsOpen", { tab: "shortcuts" }),
  );
  const row = main.locator("#shortcut-panel-reverse");
  await row.waitFor();
  assert.equal(
    await row.locator("kbd").textContent(),
    mod === "Meta+" ? "⌘ L" : "Ctrl+L",
  );
  const search = main.locator(".settings-search input");
  if (await search.count()) {
    for (const [query, target] of [
      ["截图翻译", "captureTranslate"],
      ["静默截图 OCR", "captureCopy"],
      ["剪贴板翻译", "clipboardTranslate"],
      [await row.locator("kbd").textContent(), "panel-reverse"],
    ]) {
      await search.fill(query);
      await main.locator(".settings-search [role=option]").first().waitFor();
      await search.press("Enter");
      await main.locator("#shortcut-" + target + ".setting-found").waitFor();
    }
  }
  await main.evaluate(() =>
    window.readfinch.call("panelOpen", {
      source: "empty",
      actionId: "translate",
    }),
  );
  const isPanel = (page) => page.url().includes("mode=panel");
  const panel =
    app.windows().find(isPanel) ?? (await app.waitForEvent("window", isPanel));
  panel.setDefaultTimeout(8000);
  const press = (key) => panel.keyboard.press(mod + key);
  const command = (id) => panel.locator('[data-panel-command="' + id + '"]');
  const field = panel.locator(".source-editor");
  await field.fill("The library opens early on weekdays.");
  await field.press(mod + "a");
  assert.ok(
    await field.evaluate(
      (el) => el.selectionStart === 0 && el.selectionEnd === el.value.length,
    ),
  );
  await field.press("ArrowRight");
  await press("l");
  await press("r");
  await press("s");
  assert.equal(requests, 0);
  await field.press("Enter");
  await panel.getByText("测试回复 1", { exact: true }).waitFor();
  await command("save").waitFor();
  const size = () =>
    panel
      .locator(".rf-translation")
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const initial = await size();
  await press("=");
  assert.equal(await size(), initial + 1);
  await press("0");
  assert.equal(await size(), initial);
  await press("Shift+p");
  await panel.locator("[data-panel-command=pin][aria-pressed=true]").waitFor();
  // Cancel speech at the button to verify targeting without producing audio.
  await panel.evaluate(() =>
    document.addEventListener(
      "click",
      (event) => {
        const button = event.target.closest('[data-panel-command="read"]');
        if (!button) return;
        event.stopPropagation();
        button.dataset.invoked = "yes";
      },
      { capture: true },
    ),
  );
  await press("p");
  assert.equal(await command("read").getAttribute("data-invoked"), "yes");
  for (const extra of [
    { repeat: true },
    { isComposing: true },
    { altKey: true },
  ])
    await panel.evaluate(
      ({ extra, mac }) =>
        window.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "r",
            ctrlKey: !mac,
            metaKey: mac,
            ...extra,
          }),
        ),
      { extra, mac: mod === "Meta+" },
    );
  await press("s");
  const dialog = panel.locator("dialog[open]");
  await dialog.waitFor();
  await press("r");
  await press("Shift+p");
  assert.equal(await command("pin").getAttribute("aria-pressed"), "true");
  assert.equal(requests, 1);
  await dialog.locator("button.primary").click();
  await panel.locator(".note-bookmark.saved").waitFor();
  await press("r");
  await panel.getByText("测试回复 2", { exact: true }).waitFor();
  assert.equal(requests, 2);
  await command("reverse").waitFor();
  const nativePanel = await app.browserWindow(panel);
  await nativePanel.evaluate((win) => {
    win.emit("will-resize", {}, win.getBounds());
    win.setContentSize(320, 460);
  });
  await panel.waitForFunction(() => window.innerWidth <= 322);
  assert.ok(
    await command("reverse").evaluate((el) => {
      const toolbar = el.closest(".rf-inline-tools");
      return (
        toolbar.scrollWidth <= toolbar.clientWidth + 1 &&
        toolbar.getBoundingClientRect().right <= window.innerWidth + 1
      );
    }),
    "the result toolbar fits the minimum window width",
  );
  const target = panel.locator(".rf-header .language-select");
  const originalLanguage = await target.inputValue();
  await press("l");
  await panel.getByText("测试回复 3", { exact: true }).waitFor();
  await command("reverse").waitFor();
  assert.equal(
    await panel.locator(".rf-source-text").textContent(),
    "测试回复 2",
  );
  assert.match(prompts.at(-1), /测试回复 2/);
  assert.doesNotMatch(prompts.at(-1), /The library opens/);
  assert.equal(await target.inputValue(), "English");
  await press("l");
  await panel.getByText("测试回复 2", { exact: true }).waitFor();
  assert.equal(await target.inputValue(), originalLanguage);
  assert.equal(
    await panel.locator(".rf-source-text").textContent(),
    "The library opens early on weekdays.",
  );
  assert.equal(requests, 3);
  const defaults = await main.evaluate(
    async () => (await window.readfinch.call("snapshot")).config.defaults,
  );
  assert.equal(defaults.sourceLanguage, config.defaults.sourceLanguage);
  assert.equal(defaults.targetLanguage, config.defaults.targetLanguage);
  await press("w");
  const visible = () =>
    app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().some(
        (win) =>
          win.isVisible() && win.webContents.getURL().includes("mode=panel"),
      ),
    );
  for (let n = 0; n < 50 && (await visible()); n++)
    await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(await visible(), false);
  assert.deepEqual(errors, []);
  console.log(
    "Panel keys passed. Draft, IME, repeat, modal, reading size, pin, speech, note, refresh, reverse, restore, close.",
  );
} finally {
  await app.close();
  server.close();
}
