// Run with node --import tsx scripts/find-smoke.mjs after npm run build.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { _electron as electron } from "playwright";
import { capturePanel } from "./capture-panel.mjs";
import { defaultConfig, parseConfig } from "../src/shared/config.ts";

const dir = path.resolve(".local/find-" + Date.now());
await mkdir(dir, { recursive: true });
console.log(dir);
let requests = 0,
  stream;
const errors = [];
const reasoning = "Hidden needle reasoning" + "\nA new thought.".repeat(18);
const server = createServer(async (req, res) => {
  for await (const _ of req) {
    /* Read the request before streaming. */
  }
  requests++;
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  const delta = (data) =>
    res.write(
      "data: " + JSON.stringify({ choices: [{ delta: data }] }) + "\n\n",
    );
  delta({
    reasoning_content:
      requests === 1 ? "Hidden needle" : "Hidden needle reasoning",
  });
  const done = () => res.end("data: [DONE]\n\n");
  if (requests === 1) {
    const updates = [
      { reasoning_content: reasoning.slice("Hidden needle".length) },
      { reasoning_content: "\nFinal thought." },
      { content: "First Needle [A+B] 🐦\n" },
      { content: "A line of text.\n".repeat(80) + "Second needle\n" },
      { content: "Another line.\n".repeat(60) + "Third NEEDLE." },
    ];
    stream = () => {
      delta(updates.shift());
      if (!updates.length) done();
    };
  } else if (requests === 2 || requests === 3) {
    const content = JSON.stringify({
      词条: "serendipity",
      句中词形: null,
      音标: null,
      词性: "noun",
      释义:
        requests === 2
          ? "意外发现美好事物的机缘。也指巧合。"
          : "重新生成的释义。",
      句子: null,
      句子翻译: null,
      难度: "C1",
      记忆技巧: null,
    });
    if (requests === 2) {
      const middle = content.indexOf("也指");
      const badge = content.indexOf('"难度"');
      delta({ content: content.slice(0, middle) });
      stream = () => {
        delta({ content: content.slice(middle, badge) });
        stream = () => {
          delta({ content: content.slice(badge) });
          done();
        };
      };
    } else {
      delta({ content });
      done();
    }
  } else if (requests === 4) {
    delta({
      content: JSON.stringify({
        场合: "日常表达",
        标注: "[]",
        改后: "Small steps make a difference.",
        总评: "保持主谓一致。",
      }),
    });
    done();
  } else if (requests === 6) {
    delta({
      content: [
        "| Expression | Meaning in context | Usage | Register | Word family | Alternative |",
        "| --- | --- | --- | --- | --- | --- |",
        "| flight | travel by air | formal | neutral | fly, flown | departure schedule |",
        "",
        "| 自然 | 解释 |",
        "| --- | --- |",
        "| 测试 | " + "B".repeat(160) + " |",
        "",
        "# Examples",
        "### In context",
        "Compare `fly` and `flight time`.",
        "",
        "```js",
        'const term = "fold";',
        "```",
      ].join("\n"),
    });
    done();
  } else {
    delta({ content: "x ".repeat(20000) });
    done();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const config = defaultConfig();
config.appearance.language = "zh-CN";
config.appearance.fontSize = 22;
config.selection.automatic = false;
config.defaults.sourceLanguage = "English";
config.defaults.targetLanguage = "简体中文";
if ("secondaryLanguage" in config.defaults)
  config.defaults.secondaryLanguage = "English";
config.cache.enabled = false;
config.noteSuggestion.enabled = false;
for (const key in config.shortcuts) config.shortcuts[key] = "";
for (const action of config.actions) {
  action.shortcut = "";
  action.pinned = false;
}
Object.assign(config.providers[0], {
  model: "find",
  endpoint: "http://127.0.0.1:" + server.address().port + "/v1",
  requiresKey: false,
});
config.actions.push({
  ...config.actions[0],
  id: "test-md",
  name: "阅读测试",
  legacyEditable: true,
  system: "Test",
  prompt: "{{selection}}",
  format: "markdown",
});
await writeFile(
  path.join(dir, "config.json"),
  JSON.stringify(parseConfig(config)),
);
const env = { ...process.env };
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
  const open = (source, actionId) =>
    main.evaluate((arg) => window.readfinch.call("panelOpen", arg), {
      source,
      actionId,
    });
  await open("empty", "translate");
  panel =
    app.windows().find((w) => w.url().includes("mode=panel")) ??
    (await app.waitForEvent("window", (w) => w.url().includes("mode=panel")));
  panel.setDefaultTimeout(7000);
  const button = (name) => panel.getByRole("button", { name, exact: true });
  const source = panel.getByLabel("原文", { exact: true });
  const field = panel.getByRole("searchbox", { name: "在结果中查找" });
  const mac = process.platform === "darwin";
  const selectAll = async () => {
    await panel.keyboard.press(mac ? "Meta+a" : "Control+a");
    return panel.evaluate(() => getSelection().toString());
  };
  const find = () =>
    panel.keyboard.press(
      process.platform === "darwin" ? "Meta+f" : "Control+f",
    );
  const status = async (value) => {
    await panel
      .locator(".result-find")
      .getByText(value, { exact: true })
      .waitFor();
    assert.ok(await field.evaluate((el) => document.activeElement === el));
  };
  const checkVisible = async () => {
    const measured = await panel.evaluate(() => {
      const current = CSS.highlights.get("rf-current");
      const rect = [...current][0].getBoundingClientRect();
      const view = document
        .querySelector(".panel-scroll")
        .getBoundingClientRect();
      return {
        visible: rect.top >= view.top && rect.bottom <= view.bottom,
        y: document.querySelector(".panel-scroll").scrollTop,
      };
    });
    assert.ok(measured.visible, JSON.stringify(measured));
    return measured.y;
  };
  const original = "A needle in the original should not be counted.";
  await source.fill(original);
  await selectAll();
  assert.deepEqual(
    await source.evaluate((el) => [el.selectionStart, el.selectionEnd]),
    [0, original.length],
  );
  await source.press("Enter");
  const selection = () =>
    panel.evaluate(() => [getSelection().toString(), getSelection().direction]);
  await button("展开思考").click();
  const thinking = panel.locator(".thinking-content p");
  // A range in the still-clipped paragraph has no visible text in Chromium.
  await panel
    .locator(".thinking-reveal")
    .evaluate((el) =>
      Promise.allSettled(
        el.getAnimations().map((animation) => animation.finished),
      ),
    );
  await thinking.evaluate((el) =>
    getSelection().setBaseAndExtent(el.firstChild, 7, el.firstChild, 13),
  );
  assert.deepEqual(await selection(), ["needle", "forward"]);
  stream();
  await thinking.filter({ hasText: "reasoning" }).waitFor();
  assert.deepEqual(await selection(), ["needle", "forward"]);
  const thoughts = panel.locator(".thinking-content");
  await thoughts.evaluate(async (el) => {
    await Promise.allSettled(
      el
        .closest(".thinking-reveal")
        .getAnimations()
        .map((a) => a.finished),
    );
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    );
  });
  assert.ok(
    await thoughts.evaluate(
      (el) => el.scrollHeight > el.clientHeight && el.scrollTop === 0,
    ),
  );
  await thoughts.evaluate((el) => {
    getSelection().removeAllRanges();
    return new Promise((resolve) => {
      el.addEventListener("scroll", () => resolve(), { once: true });
      el.scrollTop = el.scrollHeight;
    });
  });
  stream();
  await thinking.filter({ hasText: "Final thought." }).waitFor();
  await panel.waitForFunction(() => {
    const el = document.querySelector(".thinking-content");
    return el.scrollHeight - el.scrollTop - el.clientHeight < 1;
  });
  console.log(
    "Selecting a thought pauses following until the reader returns to the bottom",
  );
  await button("收起思考").click();
  await panel.locator(".thinking-reveal").waitFor({ state: "hidden" });
  stream();
  const result = panel.locator(".rf-translation");
  await result.filter({ hasText: "First Needle" }).waitFor();
  await result.evaluate((el) =>
    getSelection().setBaseAndExtent(el.firstChild, 12, el.firstChild, 6),
  );
  stream();
  await result.filter({ hasText: "Second needle" }).waitFor();
  assert.deepEqual(await selection(), ["Needle", "backward"]);
  await find();
  assert.equal(await field.inputValue(), "Needle");
  console.log(
    "A streamed translation and its expanded reasoning preserve selections in both directions",
  );
  await field.fill("needle");
  await status("1 / 2");
  await selectAll();
  assert.deepEqual(
    await field.evaluate((el) => [el.selectionStart, el.selectionEnd]),
    [0, 6],
  );
  await checkVisible();
  await field.press("Enter");
  await status("2 / 2");
  assert.ok((await checkVisible()) > 0);
  const scroll = panel.locator(".panel-scroll");
  await scroll.evaluate((el) => {
    el.scrollTop = 0;
  });
  stream();
  await status("2 / 3");
  assert.equal(
    await scroll.evaluate((el) => el.scrollTop),
    0,
    "Streaming text should not pull the reader back to the active match",
  );
  await field.press("F3");
  await status("3 / 3");
  assert.ok((await checkVisible()) > 0);
  await capturePanel(app, panel, path.join(dir, "last.png"));
  await button("下一处匹配").click();
  await status("1 / 3");
  await checkVisible();
  await field.press("Shift+Enter");
  await status("3 / 3");
  await button("上一处匹配").click();
  await status("2 / 3");
  await field.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await field.dispatchEvent("keydown", { key: "Escape", isComposing: true });
  await status("2 / 3");
  await find();
  assert.deepEqual(
    await field.evaluate((el) => [el.selectionStart, el.selectionEnd]),
    [0, 6],
  );
  await field.fill("[A+B] 🐦");
  await status("1 / 1");
  await checkVisible();
  await scroll.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await field.press("Enter");
  await checkVisible();
  await field.fill("not present");
  await status("无匹配");
  assert.ok(await button("下一处匹配").isDisabled());
  await field.press("Escape");
  await field.waitFor({ state: "hidden" });
  assert.ok(await result.isVisible());
  assert.equal(await panel.evaluate(() => CSS.highlights.size), 0);
  assert.equal(requests, 1);
  console.log(
    "Find stays local, tracks streaming text and navigates literal matches in both directions",
  );
  await scroll.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await result.evaluate((el) => {
    const node = el.firstChild;
    const start = node.textContent.lastIndexOf("NEEDLE");
    getSelection().setBaseAndExtent(node, start + 6, node, start - 1);
  });
  await find();
  await status("3 / 3");
  assert.equal(await field.inputValue(), "NEEDLE");
  assert.ok((await checkVisible()) > 0);
  await field.press("Enter");
  await status("1 / 3");
  await field.press("Shift+F3");
  await status("3 / 3");
  await field.press("Escape");
  await field.waitFor({ state: "hidden" });
  console.log(
    "Find starts at the selected occurrence and wraps in both directions.",
  );
  const translation = await result.textContent();
  assert.equal(await selectAll(), translation);
  await panel.locator(".rf-source-text").click();
  assert.equal(await selectAll(), original);
  await result.click({ position: { x: 10, y: 10 } });
  assert.equal(await selectAll(), translation);
  await button("展开思考").click();
  await panel.locator(".thinking-content p").click();
  assert.equal(
    await panel
      .locator(".thinking-content p")
      .evaluate((el) => getComputedStyle(el).fontSize),
    "22px",
  );
  assert.equal(await selectAll(), reasoning + "\nFinal thought.");
  await button("收起思考").click();
  assert.equal(await selectAll(), translation);
  await panel.evaluate(() => getSelection().removeAllRanges());
  await panel.locator(".thinking-reveal").waitFor({ state: "hidden" });
  console.log(
    "Select all follows the reading area and leaves editors and search in control",
  );
  await scroll.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  const bottom = await scroll.evaluate((el) => el.scrollTop);
  const bookmark = button("保存到本地笔记库");
  await bookmark.click();
  const create = panel.getByRole("dialog", { name: "创建笔记库？" });
  await create.waitFor();
  assert.ok(
    await create.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return (
        rect.top >= 0 &&
        rect.bottom <= innerHeight &&
        el.contains(document.activeElement)
      );
    }),
  );
  await capturePanel(app, panel, path.join(dir, "create-notebook.png"));
  await panel.keyboard.press("Escape");
  await create.waitFor({ state: "hidden" });
  assert.ok(await bookmark.evaluate((el) => document.activeElement === el));
  assert.ok(
    Math.abs((await scroll.evaluate((el) => el.scrollTop)) - bottom) < 1,
  );
  assert.equal(requests, 1);
  console.log(
    "Escape cancels creating a notebook and restores focus at the same reading position",
  );
  await result.evaluate((el) => {
    const range = new Range();
    range.setStart(el.firstChild, 6);
    range.setEnd(el.firstChild, 12);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  });
  await find();
  await status("1 / 3");
  assert.equal(await field.inputValue(), "Needle");
  await open("action-test", "dictionary");
  await source.fill("serendipity");
  await button("测试「词典」").click();
  await panel.locator(".definition").filter({ hasText: "机缘" }).waitFor();
  assert.equal(
    await panel
      .locator(".action-card")
      .evaluate((el) => getComputedStyle(el).fontSize),
    "22px",
  );
  assert.equal(await field.count(), 0);
  const definition = panel.locator(".definition");
  const wordPosition = async () => {
    await definition.scrollIntoViewIfNeeded();
    return definition.evaluate((el) => {
      const r = new Range();
      const start = el.textContent.indexOf("美好事物");
      r.setStart(el.firstChild, start);
      r.setEnd(el.firstChild, start + 4);
      const { left, right, top, height } = r.getBoundingClientRect();
      return { left: left + 2, right: right - 2, y: top + height / 2 };
    });
  };
  // Start a backward drag, extend it through a partial render, then finish
  // generation with a new badge before the definition in the reading order.
  const initial = await wordPosition();
  await panel.mouse.move(initial.right, initial.y);
  await panel.mouse.down();
  await panel.mouse.move((initial.right + initial.left) / 2, initial.y, {
    steps: 5,
  });
  stream();
  await definition.filter({ hasText: "巧合" }).waitFor();
  await panel.mouse.move(initial.left, initial.y, { steps: 5 });
  await panel.mouse.up();
  assert.deepEqual(await selection(), ["美好事物", "backward"]);
  stream();
  await button("重新生成").waitFor();
  assert.deepEqual(await selection(), ["美好事物", "backward"]);
  await find();
  await status("1 / 1");
  assert.equal(await field.inputValue(), "美好事物");
  await field.press("Escape");
  await field.waitFor({ state: "hidden" });
  console.log(
    "Streaming definitions preserve a backward drag and the selection for Find.",
  );
  const card = await selectAll();
  assert.match(card, /意外发现美好事物的机缘/);
  assert.equal(card.split("serendipity").length, 2);
  assert.doesNotMatch(card, /思考|Hidden needle/);
  await capturePanel(app, panel, path.join(dir, "selected-card.png"));
  await panel.evaluate(() => getSelection().removeAllRanges());
  await find();
  assert.equal(await field.inputValue(), "");
  await field.fill("美好事物");
  await status("1 / 1");
  await checkVisible();
  await capturePanel(app, panel, path.join(dir, "dictionary.png"));
  await button("关闭查找").click();
  await field.waitFor({ state: "hidden" });
  assert.equal(await panel.evaluate(() => CSS.highlights.size), 0);
  assert.equal(requests, 2);
  console.log(
    "Selected text seeds the query and each result owns its own find bar, including dictionary cards",
  );
  await app.evaluate(({ clipboard }) => {
    const write = async (text) => {
      globalThis.copied = text;
    };
    clipboard.writeText = write;
    if (clipboard.writeText !== write) throw Error("Cannot isolate clipboard");
  });
  // Dispatch a synthetic shortcut so a regression cannot touch the OS clipboard.
  const handlesCopy = () =>
    panel.evaluate(
      (mac) =>
        !document.activeElement.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "c",
            ctrlKey: !mac,
            metaKey: mac,
            cancelable: true,
            bubbles: true,
          }),
        ),
      mac,
    );
  const term = await wordPosition();
  for (const reverse of [false, true]) {
    await panel.evaluate(() => getSelection().removeAllRanges());
    await panel.mouse.move(reverse ? term.right : term.left, term.y);
    await panel.mouse.down();
    await panel.mouse.move(reverse ? term.left : term.right, term.y, {
      steps: 8,
    });
    await panel.mouse.up();
    assert.equal(
      await panel.evaluate(() => getSelection().toString()),
      "美好事物",
    );
    assert.equal(await handlesCopy(), false, "Preserve native card selection");
  }
  assert.equal(await app.evaluate(() => globalThis.copied), undefined);
  assert.match(await selectAll(), /意外发现美好事物的机缘/);
  assert.equal(await handlesCopy(), false);
  await button("重新生成").click();
  await panel.getByText("重新生成的释义。", { exact: true }).waitFor();
  await button("重新生成").waitFor();
  assert.ok(
    await handlesCopy(),
    "Discarded cards must not block copying a new result",
  );
  await panel.locator('.rf-result [title="已复制"]').waitFor();
  assert.match(await app.evaluate(() => globalThis.copied), /重新生成的释义/);
  assert.match(await selectAll(), /重新生成的释义/);
  console.log(
    "Regeneration releases the previous card's selection for copy and select all",
  );
  await open(
    "action-test",
    config.actions.find((a) => a.format === "writing").id,
  );
  const draft = "Small steps makes a difference.";
  await source.fill(draft);
  await button("测试「写作改进」").click();
  await panel.locator(".revision").waitFor();
  assert.equal(await selectAll(), "Small steps make a difference.");
  await panel.locator(".writing-marked").click();
  assert.equal(await selectAll(), draft);
  await panel.locator(".revision").click();
  assert.equal(await selectAll(), "Small steps make a difference.");
  await panel.locator(".writing-show").click();
  assert.equal(await selectAll(), draft);
  console.log(
    "Select all keeps the marked original and the visible revision separate",
  );
  await main.evaluate(() =>
    window.readfinch.call("setTheme", { theme: "dark" }),
  );
  await open("empty", "translate");
  await source.fill("Repeated characters");
  // Trigger Find on the first render of the answer. Polling the UI before
  // pressing the shortcut would miss a gap between paint and subscription.
  await panel.evaluate((mac) => {
    const observer = new MutationObserver(() => {
      if (!document.querySelector(".rf-translation")?.textContent) return;
      observer.disconnect();
      document.activeElement.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "f",
          ctrlKey: !mac,
          metaKey: mac,
          cancelable: true,
          bubbles: true,
        }),
      );
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }, mac);
  await source.press("Enter");
  await panel.locator(".rf-translation").waitFor();
  await field.waitFor();
  assert.ok(await field.evaluate((el) => document.activeElement === el));
  await field.fill("x");
  await status("1 / 20000");
  await field.press("Shift+F3");
  await status("20000 / 20000");
  assert.ok((await checkVisible()) > 0);
  const win = await app.browserWindow(panel);
  await win.evaluate((w) => w.setContentSize(320, 490));
  await panel.waitForFunction(() => innerWidth < 330);
  await field.press("Enter");
  await status("1 / 20000");
  await checkVisible();
  await field.press("Shift+Enter");
  await status("20000 / 20000");
  await checkVisible();
  const layout = await panel.locator(".result-find").evaluate((el) => ({
    width: el.clientWidth,
    contents: el.scrollWidth,
    field: el.querySelector("input").getBoundingClientRect().width,
    ranges: CSS.highlights.get("rf-match").size,
  }));
  assert.ok(
    layout.contents <= layout.width && layout.field > 55,
    JSON.stringify(layout),
  );
  assert.ok(layout.ranges <= 1000);
  await capturePanel(app, panel, path.join(dir, "narrow-dark.png"));
  await result.evaluate((el) => {
    document.activeElement.blur();
    const text = el.firstChild;
    getSelection().setBaseAndExtent(text, 20, text, 21);
  });
  await find();
  await status("11 / 20000");
  await checkVisible();
  console.log(
    "Every match stays navigable without a live range per occurrence",
    layout,
  );
  await open("action-test", "test-md");
  await source.fill("Read a structured answer");
  await button("测试「阅读测试」").click();
  const tables = panel.locator(".rf-result .markdown-table");
  const wide = tables.first();
  await wide.waitFor();
  await win.evaluate((w) => {
    w.emit("will-resize", {}, w.getBounds());
    w.setContentSize(320, 490);
  });
  await panel.waitForFunction(() => innerWidth < 330);
  assert.ok(await wide.evaluate((el) => el.scrollWidth > el.clientWidth));
  assert.ok(
    await tables.last().evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  );
  assert.ok(await scroll.evaluate((el) => el.scrollWidth <= el.clientWidth));
  const usage = wide.getByRole("columnheader", { name: "Usage" });
  assert.deepEqual(
    await usage.evaluate((el) => {
      const range = new Range();
      range.selectNodeContents(el);
      return [range.getClientRects().length, getComputedStyle(el).fontSize];
    }),
    [1, "22px"],
  );
  const visibleCell = async (term) => {
    await field.fill(term);
    await status("1 / 1");
    await checkVisible();
    return wide.evaluate((el) => {
      const table = el.getBoundingClientRect();
      const rect = [
        ...CSS.highlights.get("rf-current"),
      ][0].getBoundingClientRect();
      if (rect.left < table.left - 1 || rect.right > table.right + 1)
        throw Error("Match outside the visible columns");
      return el.scrollLeft;
    });
  };
  await find();
  assert.ok((await visibleCell("departure schedule")) > 0);
  await capturePanel(app, panel, path.join(dir, "last-column.png"));
  assert.ok((await visibleCell("Expression")) < 1);
  assert.equal(await scroll.evaluate((el) => el.scrollLeft), 0);
  assert.equal(requests, 6);
  console.log(
    "Wide tables keep words intact and Find reveals the correct column without scrolling the rest of the answer sideways.",
  );
  await field.press("Escape");
  const textSize = () =>
    panel.locator(".rf-result .markdown").evaluate((el) => {
      const size = (selector) =>
        parseFloat(getComputedStyle(el.querySelector(selector)).fontSize);
      return [
        size("h1"),
        size("h3"),
        size("p"),
        size("p code"),
        size("pre code"),
      ];
    });
  const [title, heading, body, inline, block] = await textSize();
  assert.ok(title > heading && heading >= body && body === 22);
  assert.ok(inline >= 20 && inline === block);
  await main.evaluate(async () => {
    const { config, revision } = await window.readfinch.call("snapshot");
    config.appearance.fontSize = 12;
    await window.readfinch.call("saveConfig", { config, revision });
  });
  await panel.waitForFunction(
    () =>
      getComputedStyle(document.querySelector(".rf-result .markdown"))
        .fontSize === "12px",
  );
  const [smallTitle, smallHeading, ...rest] = await textSize();
  assert.ok(smallTitle < title && smallHeading < heading && smallHeading >= 12);
  assert.deepEqual(rest, [12, 12, 12]);
  console.log(
    "Markdown headings and code adapt to the reading size on the open result.",
  );
  assert.deepEqual(errors, []);
} catch (error) {
  if (panel && !panel.isClosed()) {
    console.error({
      errors,
      requests,
      text: (await panel.locator("body").innerText()).slice(-320),
    });
    await panel
      .screenshot({ path: path.join(dir, "failure.png"), timeout: 2000 })
      .catch(() => {});
  }
  throw error;
} finally {
  await app?.close();
  server.closeAllConnections();
  server.close();
}
