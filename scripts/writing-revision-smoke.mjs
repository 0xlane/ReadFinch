// Run with node --import tsx scripts/writing-revision-smoke.mjs after npm run build.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { _electron as electron } from "playwright";
import { defaultConfig } from "../src/shared/config.ts";
import { capturePanel } from "./capture-panel.mjs";

const dir = path.resolve(".local/writing-revision-" + Date.now());
await mkdir(dir, { recursive: true });
console.log(dir);
const errors = [];
let requests = 0,
  revision = null;
let annotations = [];
const server = createServer(async (req, res) => {
  for await (const _ of req) {
    /* consume request */
  }
  const content = JSON.stringify({
    场合: "Test",
    标注: JSON.stringify(annotations),
    改后: revision,
    总评: "Comment " + ++requests,
  });
  res.writeHead(200, { "content-type": "text/event-stream" });
  res.end(
    "data: " +
      JSON.stringify({ choices: [{ delta: { content } }] }) +
      "\n\ndata: [DONE]\n\n",
  );
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const config = defaultConfig();
config.appearance.language = "zh-CN";
config.selection.automatic = false;
config.defaults.sourceLanguage = "English";
config.defaults.targetLanguage = "简体中文";
config.cache.enabled = true;
config.noteSuggestion.enabled = false;
for (const key in config.shortcuts) config.shortcuts[key] = "";
for (const action of config.actions) action.shortcut = "";
Object.assign(config.providers[0], {
  model: "writing-test",
  endpoint: "http://127.0.0.1:" + server.address().port + "/v1",
  requiresKey: false,
});
await writeFile(path.join(dir, "config.json"), JSON.stringify(config));
const env = { ...process.env, READFINCH_TEST_HOOKS: "1" };
delete env.ELECTRON_RUN_AS_NODE;
let app, panel;
try {
  app = await electron.launch({
    args: [".", "--data-dir=" + dir, "--settings"],
    env,
  });
  app.on("window", (page) =>
    page.on("pageerror", (e) => errors.push(e.message)),
  );
  const main = await app.firstWindow();
  await main.locator(".settings-content").waitFor();
  await app.evaluate(({ clipboard }) => {
    globalThis.writes = [];
    const write = async (text) => {
      globalThis.writes.push(text);
    };
    clipboard.writeText = write;
    if (clipboard.writeText !== write) throw Error("Cannot isolate clipboard");
  });
  // Use a synthetic replaceable selection. Never perform native replacement.
  const select = async (index, text = "A test phrase.") => {
    await app.evaluate(
      (_, { index, text }) =>
        globalThis.__readfinchTest.select({
          token: "writing-" + index,
          text,
          app: "ReadFinch test",
          x: 405,
          y: 221,
          canReplace: true,
        }),
      { index, text },
    );
    await main.evaluate(() =>
      window.readfinch.call("selectionOpen", { actionId: "polish" }),
    );
  };
  await select(1);
  panel =
    app.windows().find((w) => w.url().includes("mode=panel")) ??
    (await app.waitForEvent("window", (w) => w.url().includes("mode=panel")));
  panel.setDefaultTimeout(6500);
  const button = (name) => panel.getByRole("button", { name, exact: true });
  const replace = button("替换原文");
  const copy = panel
    .locator(".rf-result > .rf-inline-tools")
    .getByRole("button", { name: "复制结果", exact: true });
  const incomplete = async (number) => {
    await panel.getByText("Comment " + number, { exact: true }).waitFor();
    await panel.getByText("模型未返回改后版本，请重新生成。").waitFor();
    await button("重试").waitFor();
    assert.equal(await replace.count(), 0);
    assert.equal(await panel.locator(".revision").count(), 0);
    assert.equal(await button("保存到本地笔记库").count(), 0);
    assert.ok(await copy.isDisabled());
    assert.equal(requests, number);
  };
  await incomplete(1);
  await capturePanel(app, panel, path.join(dir, "incomplete.png"));
  revision = "";
  await select(2);
  await incomplete(2);
  revision = "  \n  ";
  await select(3);
  await incomplete(3);
  assert.deepEqual(await app.evaluate(() => globalThis.writes), []);
  console.log(
    "Blank revisions remain retryable and never enable replace, copy, save or cache reuse",
  );

  revision = "  An improved phrase.\n  ";
  await button("重试").click();
  await replace.waitFor();
  await copy.click();
  await panel.locator('.rf-inline-tools [title="已复制"]').waitFor();
  assert.deepEqual(await app.evaluate(() => globalThis.writes), [revision]);
  assert.equal(requests, 4);
  revision = null;
  await button("重新生成").click();
  await incomplete(5);
  await button("恢复上次结果").click();
  await replace.waitFor();
  assert.equal(
    await panel.locator(".revision").textContent(),
    "  An improved phrase.\n  ",
  );
  assert.equal(requests, 5);
  await app.evaluate(() => globalThis.__readfinchTest.clearSelection());
  await replace.waitFor({ state: "detached" });
  assert.ok(await copy.isEnabled());
  console.log(
    "Only a complete revision with its original live selection can replace text",
  );
  const passage = "They say this short passage need work.";
  annotations = [
    {
      text: "need",
      type: "grammar",
      tier: "error",
      replacement: "needs",
      note: "句子的主语 passage 是单数，要用第三人称单数形式。",
    },
  ];
  revision = passage.replace("need", "needs");
  await select(4, passage);
  const word = panel.locator(".writing-annotation");
  const tip = panel.getByRole("tooltip");
  await word.waitFor();
  await button("重新生成").waitFor();
  const win = await app.browserWindow(panel);
  await win.evaluate((w) => {
    // Match a manual resize so a pending content measurement won't
    // restore the automatic width as the writing card settles.
    w.emit("will-resize", {}, w.getBounds());
    w.setContentSize(320, 520);
  });
  await panel.waitForFunction(() => innerWidth < 325);
  await word.hover();
  await tip.waitFor();
  assert.ok(
    await tip.evaluate((node) => {
      const rect = node.getBoundingClientRect();
      return (
        rect.left >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight
      );
    }),
  );
  assert.ok(
    await panel
      .locator(".writing-marked")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  );
  await tip.hover();
  assert.match(await tip.innerText(), /needs/);
  assert.equal(await tip.locator("strong").innerText(), "语法错误");
  assert.equal(
    await panel.locator(".writing-analysis li small").innerText(),
    "语法错误",
  );
  await panel.mouse.move(20, 45);
  await tip.waitFor({ state: "detached" });
  await word.focus();
  await tip.waitFor();
  await panel.keyboard.press("Escape");
  await tip.waitFor({ state: "detached" });
  assert.equal(await win.evaluate((w) => w.isVisible()), true);
  assert.ok(await word.evaluate((el) => el.matches(":focus")));
  await panel.keyboard.press("Enter");
  await tip.waitFor();
  await panel.keyboard.press("ControlOrMeta+a");
  assert.equal(
    await panel.evaluate(() => document.getSelection().toString()),
    passage,
    "Select the keyboard-focused original even before the first click",
  );
  await panel.evaluate(() => document.getSelection().removeAllRanges());
  await word.click();
  await panel.keyboard.press("ControlOrMeta+a");
  assert.equal(
    await panel.evaluate(() => document.getSelection().toString()),
    passage,
  );
  await panel.keyboard.press("Escape");
  await button("藏答案").click();
  await word.hover();
  await tip.waitFor();
  assert.doesNotMatch(await tip.innerText(), /needs|第三人称/);
  console.log(
    "Writing hints stay on screen, dismiss independently and never enter the selected original",
  );
  const repetition = "Reading a little every day day makes a difference.";
  revision = repetition.replace("day day", "day");
  annotations = [
    {
      text: "a little every day",
      type: "good",
      replacement: "",
      note: "表达自然。",
    },
    {
      text: "day",
      occurrence: 2,
      type: "grammar",
      fix: "",
      note: "删除重复的词。",
    },
    {
      text: "makes a difference",
      tier: "good",
      replacement: "makes a difference",
    },
  ];
  await select(5, repetition);
  const details = panel.locator(".writing-analysis li");
  await details.nth(2).waitFor();
  await button("重新生成").waitFor();
  assert.deepEqual(await details.locator("b").allTextContents(), ["删掉"]);
  assert.match(await details.nth(1).innerText(), /day → 删掉/);
  await word.first().hover();
  assert.match(await tip.innerText(), /表达自然/);
  assert.equal(await tip.locator("b").count(), 0);
  await word.nth(1).hover();
  assert.equal(await tip.locator("b").innerText(), "删掉");
  await word.nth(2).hover();
  assert.equal(await tip.locator("b").count(), 0);
  console.log(
    "Empty fixes never turn a strength into a deletion, while actual removals remain clear",
  );
  const unchanged = "Reading a little every day makes a difference.";
  revision = unchanged;
  annotations = [annotations[0]];
  await select(6, unchanged);
  await panel.getByText("改后版本与原文相同", { exact: true }).waitFor();
  await button("重新生成").waitFor();
  assert.equal(await replace.count(), 0);
  assert.equal(await panel.locator(".revision").count(), 0);
  assert.equal(await panel.getByText("查看修改对比").count(), 0);
  assert.equal(await button("藏答案").count(), 0);
  assert.match(await details.innerText(), /表达自然/);
  assert.ok(await copy.isEnabled());
  await panel.locator(".writing-revision button").click();
  await panel
    .locator(".writing-revision")
    .getByRole("button", { name: "已复制" })
    .waitFor();
  assert.equal(await app.evaluate(() => globalThis.writes.at(-1)), unchanged);
  // Even a one-character punctuation edit is a real revision.
  annotations = [];
  revision = unchanged;
  await select(7, unchanged.slice(0, -1));
  await replace.waitFor();
  assert.equal(await panel.locator(".revision").innerText(), unchanged);
  assert.equal(await panel.getByText("查看修改对比").count(), 1);
  console.log(
    "An unchanged revision stays copyable without a redundant diff or replacement",
  );
  annotations = [
    { text: "·", type: "punctuation", fix: " " },
    { text: "café", type: "good", fix: "café" },
    { text: "|", type: "punctuation", fix: "\n" },
  ];
  revision = "Read the café menu.\nThen rest.";
  await select(8, "Read·the cafe\u0301 menu.|Then rest.");
  await details.nth(2).waitFor();
  await button("重新生成").waitFor();
  assert.deepEqual(await details.locator("b").allTextContents(), [
    "空格",
    "换行",
  ]);
  await word.first().focus();
  await tip.waitFor();
  assert.equal(await tip.locator("b").innerText(), "空格");
  await word.nth(1).focus();
  assert.equal(await tip.locator("b").count(), 0);
  await word.nth(2).focus();
  assert.equal(await tip.locator("b").innerText(), "换行");
  console.log(
    "Whitespace suggestions are visible and a typeset equivalent is not a correction.",
  );
  const overlapping = "It is a good choice.";
  revision = "It is a reliable option.";
  annotations = [
    {
      text: "a good choice",
      type: "clarity",
      fix: "a reliable option",
      note: "说明具体优点。".repeat(50),
    },
    { text: "good", type: "good", note: "用词常见。" },
    {
      text: "good",
      type: "word choice",
      fix: "reliable",
      note: "说明它很可靠。",
    },
  ];
  await select(9, overlapping);
  await details.nth(2).waitFor();
  await button("重新生成").waitFor();
  const inner = word.filter({ hasText: /^good$/ });
  await inner.hover();
  await tip.waitFor();
  assert.match(await inner.getAttribute("class"), /error/);
  assert.deepEqual(await tip.locator("strong").allTextContents(), [
    "用词",
    "亮点",
    "清晰",
  ]);
  assert.deepEqual(await tip.locator("b").allTextContents(), [
    "reliable",
    "a reliable option",
  ]);
  await word.last().hover();
  assert.equal(await tip.locator("strong").innerText(), "清晰");
  const focused = (locator) => locator.evaluate((el) => el.matches(":focus"));
  const tabStop = panel.locator('.writing-annotation[tabindex="0"]');
  assert.equal(await tabStop.count(), 1);
  assert.equal(await tabStop.textContent(), "a ");
  await word.first().focus();
  await panel.keyboard.press("PageDown");
  assert.ok(await tip.evaluate((el) => el.scrollTop > 0));
  await panel.keyboard.press("ArrowRight");
  assert.ok(await focused(inner));
  assert.equal(await tip.evaluate((el) => el.scrollTop), 0);
  await panel.keyboard.press("End");
  assert.ok(await focused(word.last()));
  await panel.keyboard.press("Home");
  assert.ok(await focused(word.first()));
  await panel.keyboard.press("ArrowRight");
  await panel.keyboard.press("Tab");
  assert.ok(await focused(button("藏答案")));
  await panel.keyboard.press("Shift+Tab");
  assert.ok(await focused(inner));
  await panel.keyboard.press("Escape");
  await tip.waitFor({ state: "detached" });
  await panel.keyboard.press("ControlOrMeta+a");
  assert.equal(
    await panel.evaluate(() => window.getSelection().toString()),
    overlapping,
  );
  await panel.evaluate(() => window.getSelection().removeAllRanges());
  await button("藏答案").click();
  await inner.focus();
  await tip.waitFor();
  assert.equal(await tip.locator("strong").count(), 3);
  assert.doesNotMatch(await tip.innerText(), /说明|用词常见|reliable|option/);
  console.log(
    "Overlapping feedback stays reachable without duplicating the passage or revealing answers.",
  );
  const paragraph = "They follow the long and winding road. ".repeat(20).trim();
  annotations = [
    { text: "go", type: "grammar", fix: "goes" },
    {
      text: paragraph,
      type: "clarity",
      fix: "They follow the road.",
      note: "可以删掉重复的描述。".repeat(40),
    },
  ];
  revision = "She goes home. They follow the road.";
  await select(10, "She go home.\n" + paragraph);
  await details.nth(1).waitFor();
  await button("重新生成").waitFor();
  await win.evaluate((w) => {
    w.emit("will-resize", {}, w.getBounds());
    w.setContentSize(320, 440);
  });
  await panel.waitForFunction(() => innerWidth < 325);
  await word.first().hover();
  await word.first().focus();
  await panel.keyboard.press("End");
  assert.ok(await focused(word.last()));
  await tip.locator("b").filter({ hasText: "They follow" }).waitFor();
  assert.ok(
    await tip.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return (
        rect.top >= 0 &&
        rect.bottom <= innerHeight &&
        el.scrollHeight > el.clientHeight
      );
    }),
  );
  await panel.keyboard.press("PageDown");
  assert.ok(await tip.evaluate((el) => el.scrollTop > 0));
  await panel.keyboard.press("PageUp");
  const start = await tip.locator(".writing-hint span").evaluate((el) => {
    const rect = el.getBoundingClientRect();
    return { x: rect.left + 1, y: rect.top + 8 };
  });
  await panel.mouse.move(start.x, start.y);
  await panel.mouse.down();
  await panel.mouse.move(start.x + 115, start.y, { steps: 7 });
  await panel.mouse.up();
  const selected = () =>
    panel.evaluate(() => document.getSelection().toString());
  assert.match(await selected(), /删掉/);
  assert.ok(await focused(tip));
  await panel.keyboard.press("ControlOrMeta+a");
  const feedback = await selected();
  assert.match(feedback, /可以删掉重复的描述/);
  assert.match(feedback, /They follow the road\./);
  assert.doesNotMatch(feedback, /She goes/);
  await panel.mouse.move(14, 38);
  assert.equal(await selected(), feedback);
  await panel.keyboard.press("Escape");
  await tip.waitFor({ state: "hidden" });
  assert.ok(await focused(word.last()));
  assert.equal(await selected(), "");
  await panel.keyboard.press("Home");
  assert.ok(await focused(word.first()));
  assert.equal(await tip.locator("b").innerText(), "goes");
  console.log(
    "Long feedback stays visible and selectable until Escape returns focus to its phrase.",
  );
  assert.deepEqual(errors, []);
} catch (error) {
  if (panel && !panel.isClosed()) {
    console.error({
      errors,
      requests,
      text: (await panel.locator("body").innerText()).slice(-380),
    });
    await capturePanel(app, panel, path.join(dir, "failure.png")).catch(
      () => {},
    );
  }
  throw error;
} finally {
  await app?.close();
  server.closeAllConnections();
  server.close();
}
