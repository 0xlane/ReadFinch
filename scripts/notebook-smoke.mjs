// Run with node --import tsx scripts/notebook-smoke.mjs after npm run build.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { _electron as electron } from "playwright";
import { LocalNotes } from "../src/core/local-notes.ts";
import { defaultConfig } from "../src/shared/config.ts";
import { NOTE_PAGE_SIZE } from "../src/shared/notes.ts";

const dir = path.resolve(".local/notebook-" + Date.now());
await mkdir(dir, { recursive: true });
console.log(dir);
const config = defaultConfig();
config.appearance.language = "zh-CN";
config.selection.automatic = false;
for (const key in config.shortcuts) config.shortcuts[key] = "";
for (const action of config.actions) action.shortcut = "";
await writeFile(path.join(dir, "config.json"), JSON.stringify(config));
const notes = new LocalNotes(path.join(dir, "local-notes.sqlite"));
const count = NOTE_PAGE_SIZE * 2 + 1;
const ids = notes.saveMany(
  Array.from({ length: count }, (_, i) => ({
    notebook: "Reading",
    actionId: "translate",
    actionName: "翻译",
    source: "Passage " + i,
    result: i === 1 ? "Long note\n\n".repeat(80) : "Translation " + i,
    format: "markdown",
    model: "Fixture",
    sourceApp: "Reader",
    targetLanguage: "English",
  })),
);
notes.close();

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [".", "--data-dir=" + dir, "--settings"],
  env,
});
const main = await app.firstWindow();
main.setDefaultTimeout(5000);
const errors = [];
main.on("pageerror", (error) => errors.push(error.message));
const rows = main.locator(".note-row");
const open = (noteId) =>
  main.evaluate(
    (noteId) => window.readfinch.call("settingsOpen", { tab: "notes", noteId }),
    noteId,
  );
async function assertInView(locator) {
  const bounds = await locator.evaluate((element) => {
    const { top, bottom } = element.getBoundingClientRect();
    const view = element.closest(".settings-content").getBoundingClientRect();
    return { top, bottom, min: view.top, max: view.bottom };
  });
  assert.ok(
    bounds.top >= bounds.min && bounds.bottom <= bounds.max,
    "Expected visible content: " + JSON.stringify(bounds),
  );
}
try {
  await main.locator(".settings-content").waitFor();
  await open(ids[4]);
  await main
    .locator(".note-detail")
    .getByText("Passage 4", { exact: true })
    .waitFor();
  await main.getByText("2 / 3", { exact: true }).waitFor();
  await assertInView(main.locator(".note-row[aria-expanded=true]"));
  await assertInView(main.locator(".note-detail"));
  await main.screenshot({ path: path.join(dir, "linked.png") });

  await main.getByLabel("上一页").click();
  await rows
    .first()
    .getByText("Passage " + (count - 1), { exact: true })
    .waitFor();
  await assertInView(rows.first());
  assert.ok(
    await rows.first().evaluate((row) => row === document.activeElement),
  );
  await main.getByLabel("下一页").click();
  await rows
    .first()
    .getByText("Passage " + (count - 1 - NOTE_PAGE_SIZE), { exact: true })
    .waitFor();
  await assertInView(rows.first());
  await rows.last().click();
  await main
    .locator(".note-detail")
    .getByText("Passage 1", { exact: true })
    .waitFor();
  await assertInView(rows.last());
  await assertInView(main.locator(".note-detail h3").first());
  assert.deepEqual(errors, []);
  console.log("Note links and pagination bring the requested notes into view");
} catch (error) {
  await main.screenshot({ path: path.join(dir, "failure.png") });
  throw error;
} finally {
  await app.close();
}
