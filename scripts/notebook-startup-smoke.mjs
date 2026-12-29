// Run with node --import tsx scripts/notebook-startup-smoke.mjs after npm run build.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { _electron as electron } from "playwright";
import { defaultConfig, parseConfig } from "../src/shared/config.ts";
import { legacyBookId } from "../src/shared/notebases.ts";
import { LocalNotes } from "../src/core/local-notes.ts";

const server = createServer((req, res) => {
  req.resume();
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  res.end(
    "data: " +
      JSON.stringify({ choices: [{ delta: { content: "仍可翻译" } }] }) +
      "\n\ndata: [DONE]\n\n",
  );
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
server.unref();

async function check(mode) {
  const dir = path.resolve(".local/notebook-" + mode + "-" + Date.now());
  await mkdir(dir, { recursive: true });
  const config = defaultConfig();
  config.appearance.language = "zh-CN";
  config.selection.automatic = false;
  config.noteSuggestion.enabled = false;
  config.defaults.sourceLanguage = "English";
  config.defaults.targetLanguage = "简体中文";
  for (const key in config.shortcuts) config.shortcuts[key] = "";
  for (const action of config.actions) action.shortcut = "";
  Object.assign(config.providers[0], {
    model: "Offline",
    requiresKey: false,
    endpoint: "http://127.0.0.1:" + server.address().port + "/v1",
  });
  const settings = path.join(dir, "config.json");
  if (mode === "full") {
    config.localNotebases = Array.from({ length: 1000 }, (_, i) => ({
      id: "book-" + i,
      name: "Reference " + i,
      columns: [{ id: "word", name: "Word", type: "string" }],
    }));
  }
  const original = JSON.stringify(parseConfig(config));
  await writeFile(settings, original);
  const file = path.join(dir, "local-notes.sqlite");
  let lock, id, app;
  const errors = [];
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  try {
    if (mode === "locked" || mode === "full") {
      const notes = new LocalNotes(file);
      const legacy = {
        notebook: "旧版文摘",
        actionId: "translate",
        actionName: "翻译",
        format: "markdown",
        source: "An older paragraph",
        result: "旧版内容",
        sourceApp: "Reader",
        model: "Offline",
        targetLanguage: "中文",
      };
      id = notes.save(legacy);
      if (mode === "full")
        notes.save({
          ...legacy,
          notebook: "Reference 0",
          notebaseId: "book-0",
          source: "Current paragraph",
          result: "现有内容",
        });
      notes.close();
      if (mode === "locked") {
        lock = new DatabaseSync(file);
        lock.exec("BEGIN EXCLUSIVE");
      }
    } else if (mode === "corrupt") await writeFile(file, "invalid fixture");
    app = await electron.launch({
      args: [".", "--data-dir=" + dir, "--settings"],
      env,
      timeout: 12000,
    });
    const main = await app.firstWindow({ timeout: 8000 });
    main.setDefaultTimeout(6000);
    main.on("pageerror", (e) => errors.push(e.message));
    await main.locator(".settings-content").waitFor();
    const call = (method, arg) =>
      main.evaluate(
        ([method, arg]) => window.readfinch.call(method, arg),
        [method, arg],
      );

    if (mode === "full") {
      await call("settingsOpen", { tab: "notes", noteId: id });
      await main
        .locator(".note-detail")
        .getByText("旧版内容", { exact: true })
        .waitFor();
      const filter = main.getByLabel("筛选笔记本");
      const historical = legacyBookId("旧版文摘");
      await filter.selectOption({ label: "历史笔记 · 旧版文摘" });
      assert.equal(await filter.inputValue(), historical);
      const page = await call("notesList", {
        notebook: "",
        search: "older",
        notebaseId: historical,
        offset: 0,
      });
      assert.equal(page.total, 1);
      assert.equal(page.notes[0].id, id);
      assert.equal((await call("noteGet", { id })).result, "旧版内容");
      await filter.selectOption("book-0");
      await main
        .locator(".note-list[aria-busy=false] .note-row")
        .filter({ hasText: "Current paragraph" })
        .click();
      await main
        .locator(".note-detail")
        .getByText("现有内容", { exact: true })
        .waitFor();
      assert.equal((await call("snapshot")).config.localNotebases.length, 1000);
      assert.equal(await readFile(settings, "utf8"), original);
      assert.deepEqual(errors, []);
      console.log(
        "Historical and current notes remain readable at the notebook limit",
        dir,
      );
      return;
    }
    await call("panelOpen", { source: "empty", actionId: "translate" });
    const isPanel = (w) => w.url().includes("mode=panel");
    const panel =
      app.windows().find(isPanel) ??
      (await app.waitForEvent("window", isPanel));
    panel.setDefaultTimeout(6000);
    panel.on("pageerror", (e) => errors.push(e.message));
    const source = panel.getByLabel("原文", { exact: true });
    await source.fill("Translation is still available.");
    await source.press("Enter");
    await panel.getByText("仍可翻译", { exact: true }).waitFor();
    await panel
      .getByRole("button", { name: "保存到本地笔记库", exact: true })
      .click();
    const dialog = panel.getByRole("dialog", { name: "创建笔记库？" });
    if (mode === "during-save") {
      // A reader can block the commit even if a deferred write was allowed.
      const empty = new LocalNotes(file);
      empty.list({ search: "", notebook: "", offset: 0 });
      empty.close();
      lock = new DatabaseSync(file);
      lock.exec("BEGIN; SELECT * FROM notes");
      const create = dialog.getByRole("button", { name: "创建并保存" });
      await create.click();
      await dialog.getByRole("alert").waitFor();
      assert.match(
        await dialog.getByRole("alert").innerText(),
        /本地笔记库正被占用/,
      );
      await panel.screenshot({ path: path.join(dir, "retry-save.png") });
      assert.equal(lock.prepare("SELECT COUNT(*) AS n FROM notes").get().n, 0);
      assert.deepEqual(
        JSON.parse(await readFile(settings, "utf8")).localNotebases,
        [],
      );
      assert.equal(
        (await call("snapshot")).config.actions.find(
          (a) => a.id === "translate",
        ).noteConnection,
        undefined,
      );
      lock.close();
      lock = undefined;
      await create.press("Enter");
      const view = panel.getByRole("button", { name: "在笔记库中查看" });
      await view.click();
      const detail = main.locator(".note-detail");
      await detail.getByText("仍可翻译", { exact: true }).waitFor();
      const books = JSON.parse(await readFile(settings, "utf8")).localNotebases;
      assert.equal(books.length, 1);
      const page = await call("notesList", {
        notebook: "",
        search: "",
        offset: 0,
      });
      assert.equal(page.total, 1);
      assert.equal(page.notes[0].notebaseId, books[0].id);
      lock = new DatabaseSync(file);
      lock.exec("BEGIN EXCLUSIVE");
      await detail.getByRole("button", { name: "删除笔记" }).click();
      const confirm = main.getByRole("dialog", { name: "删除笔记？" });
      await confirm.getByRole("button", { name: "确认删除" }).click();
      await confirm.getByRole("alert").waitFor();
      assert.match(
        await confirm.getByRole("alert").innerText(),
        /本地笔记库正被占用/,
      );
      lock.close();
      lock = undefined;
      await confirm.getByRole("button", { name: "取消" }).click();
      assert.equal(
        (await call("noteGet", { id: page.notes[0].id })).result,
        "仍可翻译",
      );
      assert.deepEqual(errors, []);
      console.log(
        "Lock during first save, retry and delete checks passed",
        dir,
      );
      return;
    }
    await dialog.getByRole("button", { name: "创建并保存" }).click();
    await dialog.getByRole("alert").waitFor();
    assert.match(
      await dialog.getByRole("alert").innerText(),
      /无法打开本地笔记库/,
    );
    const create = dialog.getByRole("button", { name: "创建并保存" });
    assert.ok(await create.evaluate((el) => document.activeElement === el));
    // A held Enter should never submit a second request on failure.
    assert.equal(
      await create.evaluate((el) =>
        el.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Enter",
            repeat: true,
            cancelable: true,
            bubbles: true,
          }),
        ),
      ),
      false,
    );
    // With neither button focused, Escape still belongs to the modal.
    if (mode === "corrupt") await create.blur();
    await panel.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.ok(
      await panel
        .locator(".note-bookmark")
        .evaluate((el) => document.activeElement === el),
    );
    assert.ok(
      await (await app.browserWindow(panel)).evaluate((w) => w.isVisible()),
    );
    assert.deepEqual(
      (await call("snapshot")).config.localNotebases,
      config.localNotebases,
    );

    await call("settingsOpen", { tab: "notes", noteId: id });
    const retry = main.getByRole("button", { name: "重试", exact: true });
    await retry.waitFor();
    await main.screenshot({ path: path.join(dir, "unavailable.png") });
    if (lock) {
      lock.close();
      lock = undefined;
      await retry.click();
      await main.getByText("旧版内容", { exact: true }).waitFor();
      const recovered = await call("noteGet", { id });
      const books = JSON.parse(await readFile(settings, "utf8")).localNotebases;
      assert.deepEqual(
        books.map((b) => b.name),
        ["旧版文摘"],
      );
      assert.equal(recovered.notebaseId, books[0].id);
      assert.deepEqual((await call("snapshot")).config.localNotebases, books);
    } else {
      await retry.click();
      await retry.waitFor();
      assert.equal(await readFile(file, "utf8"), "invalid fixture");
    }
    assert.deepEqual(errors, []);
    console.log(mode, "translation and notebook startup checks passed", dir);
  } finally {
    lock?.close();
    await app?.close();
  }
}
try {
  await check("full");
  await check("locked");
  await check("corrupt");
  await check("during-save");
} finally {
  server.close();
}
