// Run with node --import tsx scripts/sentence-smoke.mjs after npm run build.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { _electron as electron } from "playwright";
import { defaultConfig } from "../src/shared/config.ts";

const dir = path.resolve(".local/sentence-" + Date.now());
await mkdir(dir, { recursive: true });
console.log(dir);
const config = defaultConfig();
config.appearance.language = "zh-CN";
config.selection.automatic = false;
for (const key in config.shortcuts) config.shortcuts[key] = "";
for (const action of config.actions) action.shortcut = "";
const sentence = config.actions.find((a) => a.id === "sentence");
function example(id, selection, marks) {
  config.actions.push({
    ...sentence,
    id,
    pinned: false,
    name: id,
    sample: {
      selection,
      targetLanguage: "简体中文",
      values: {
        "sentence-analysis-annotations": JSON.stringify(marks),
        "sentence-analysis-translation": "",
      },
    },
  });
}
example("nested", "The birds that arrived early sang.", [
  { text: "The birds", type: "subject" },
  { text: "that arrived early", type: "attributive", form: "clause" },
  { text: "that", type: "subject" },
  { text: "arrived", type: "predicate" },
  { text: "early", type: "adverbial" },
  { text: "sang", type: "predicate" },
]);
example("overlap", "The birds that arrived early sang.", [
  { text: "The birds that arrived early", type: "subject" },
  {
    text: "that arrived early",
    type: "attributive",
    form: "clause",
    head: "birds",
  },
  { text: "that", type: "subject" },
  { text: "arrived", type: "predicate" },
  { text: "early", type: "adverbial" },
  { text: "sang", type: "predicate" },
]);
example("embedded", "The small birds in the tree sang.", [
  { text: "The small birds in the tree", type: "subject" },
  { text: "small", type: "attributive" },
  { text: "in the tree", type: "attributive" },
  { text: "sang", type: "predicate" },
]);
example("linked", "I saw birds near the blue birds that birds like.", [
  { text: "I", type: "subject" },
  { text: "saw", type: "predicate" },
  { text: "blue", type: "attributive", head: "birds" },
  { text: "birds", occurrence: 2, type: "object" },
  {
    text: "that birds like",
    type: "attributive",
    form: "clause",
    head: "blue birds",
  },
]);
example("fragment", "When she arrived", [
  { text: "When she arrived", type: "adverbial", form: "clause" },
  { text: "she", type: "subject" },
  { text: "arrived", type: "predicate" },
]);
example("covered", "Where she went and why", [
  { text: "Where she went and why", type: "subject" },
  { text: "Where she went", type: "subject", form: "clause" },
  { text: "and why", type: "subject", form: "clause" },
]);
example("scrambled", "They know that she knows.", [
  { text: "knows", type: "predicate" },
  { text: "that", type: "connector" },
  { text: "know", type: "predicate" },
  { text: "They", type: "subject" },
  { text: "that she knows", type: "object", form: "clause" },
  { text: "she", type: "subject" },
]);
example("grammar", "Had I known, I would have waited.", [
  {
    text: "Had I known",
    type: "adverbial",
    form: "clause",
    sense: "condition",
    obstacle: "inversion",
    restore: "If I had known",
    note: "与过去的事实相反。",
  },
  { text: "Had", type: "predicate", obstacle: "inversion" },
  { text: "I", type: "subject" },
  { text: "known", type: "predicate" },
  { text: "I", type: "subject", occurrence: 2 },
  { text: "would have waited", type: "predicate", obstacle: "subjunctive" },
]);
example("legacy-roles", "The winter air made the water cold.", [
  { text: "The winter air", role: "主语" },
  { text: "made", role: "谓语" },
  { text: "the water", role: "宾语" },
  { text: "cold", role: "补语" },
]);
await writeFile(path.join(dir, "config.json"), JSON.stringify(config));
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [".", "--settings", "--data-dir=" + dir],
  env,
});
const main = await app.firstWindow();
main.setDefaultTimeout(5000);
const errors = [];
main.on("pageerror", (error) => errors.push(error.message));
const card = main.locator(".layout-preview .sentence-analysis");
const button = (name) => card.getByRole("button", { name, exact: true });
const mode = button("只看主干");
const prev = button("上一处标注");
const next = button("下一处标注");
const linked = () =>
  main.evaluate(() =>
    [...(CSS.highlights.get("rf-sentence-head") ?? [])].map((range) =>
      range.toString(),
    ),
  );
const open = async (actionId, phrase) => {
  await main.evaluate(
    (actionId) =>
      window.readfinch.call("settingsOpen", { tab: "actions", actionId }),
    actionId,
  );
  await card
    .locator(".sentence-original")
    .filter({ hasText: phrase })
    .waitFor();
};
async function selected(text, position) {
  assert.equal(await card.locator(".sentence-quote").textContent(), text);
  assert.equal(await card.locator(".sentence-nav small").innerText(), position);
  assert.ok(
    await card.locator('.sentence-fragment[data-selected="true"]').count(),
    "The inspector should point to visible text",
  );
}
try {
  await main.locator(".settings-content").waitFor();
  await open("sentence", "Small observations");
  await next.click();
  await selected("carefully recorded", "2 / 3");
  assert.deepEqual(await linked(), ["observations"]);
  await mode.click();
  assert.deepEqual(await linked(), []);
  await selected("Small observations", "1 / 2");
  assert.ok(await prev.isDisabled());
  await mode.click();
  await selected("carefully recorded", "2 / 3");
  await mode.click();
  await next.click();
  await selected("can lead to", "2 / 2");
  assert.ok(await next.isDisabled());
  await card.locator(".clause-fold").click();
  await selected("carefully recorded", "2 / 3");
  console.log(
    "Main-clause navigation skips hidden modifiers and restores the current phrase",
  );

  await open("nested", "The birds");
  await card.getByText("arrived", { exact: true }).click();
  await selected("arrived", "4 / 6");
  await mode.click();
  await selected("The birds", "1 / 2");
  assert.equal(await card.locator(".clause-fold").count(), 1);
  assert.equal(await button("展开定语从句").innerText(), "定语从句 …");
  await next.click();
  await selected("sang", "2 / 2");
  await prev.click();
  await selected("The birds", "1 / 2");
  await card.locator(".clause-fold").click();
  await selected("that arrived early", "2 / 6");
  await card.getByText("early", { exact: true }).hover();
  await selected("early", "5 / 6");
  await open("fragment", "When she arrived");
  assert.ok(await mode.isDisabled());
  await selected("When she arrived", "1 / 3");
  await open("covered", "Where she went");
  assert.ok(
    await mode.isDisabled(),
    "Adjacent clauses leave no visible anchor",
  );
  await selected("Where she went and why", "1 / 3");
  console.log(
    "Nested annotations collapse together and an isolated clause remains readable",
  );
  await open("scrambled", "They know");
  const order = ["They", "know", "that she knows", "that", "she", "knows"];
  for (const [i, text] of order.entries()) {
    if (i) await next.click();
    await selected(text, i + 1 + " / 6");
  }
  await prev.click();
  await selected("she", "5 / 6");
  await mode.click();
  await selected("know", "2 / 2");
  await mode.click();
  await selected("she", "5 / 6");
  console.log(
    "Navigation follows the sentence, visiting an enclosing clause before its parts",
  );
  await main.getByRole("button", { name: "重放", exact: true }).click();
  await main
    .locator('.action-card[data-status="streaming"] .sentence-fragment')
    .filter({ hasText: "knows" })
    .evaluate((el) => el.click());
  await main.locator('.action-card[data-status="done"]').waitFor();
  await selected("knows", "6 / 6");
  console.log(
    "Later annotations do not move a selection made during streaming",
  );
  const active = card.locator('.sentence-fragment[tabindex="0"]');
  const focused = (el) => el.evaluate((node) => node.matches(":focus"));
  const move = async (key, text, position) => {
    await main.keyboard.press(key);
    await selected(text, position);
    assert.ok(await focused(active), "Keep keyboard focus on " + text);
  };
  await active.focus();
  await move("Home", "They", "1 / 6");
  await move("ArrowRight", "know", "2 / 6");
  await move("ArrowRight", "that she knows", "3 / 6");
  assert.equal(
    await active.getAttribute("aria-label"),
    "that she knows · 宾语从句",
  );
  await move("ArrowRight", "that", "4 / 6");
  await move("ArrowLeft", "that she knows", "3 / 6");
  await move("Enter", "that she knows", "3 / 6");
  assert.ok(
    await active.evaluate((el) =>
      [
        { isComposing: true },
        { keyCode: 229 },
        { ctrlKey: true },
        { shiftKey: true },
      ].every((flags) =>
        el.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "ArrowRight",
            bubbles: true,
            cancelable: true,
            ...flags,
          }),
        ),
      ),
    ),
  );
  await selected("that she knows", "3 / 6");
  await move("End", "knows", "6 / 6");
  await main.keyboard.press("Tab");
  assert.ok(await focused(button("朗读原句")));
  const objectClause = button("宾语从句 · that she knows");
  await objectClause.click();
  await selected("that she knows", "3 / 6");
  assert.equal(await objectClause.getAttribute("aria-pressed"), "true");
  await move("ArrowRight", "that", "4 / 6");
  assert.equal(await objectClause.getAttribute("aria-pressed"), "false");
  await prev.hover();
  await objectClause.hover();
  await selected("that she knows", "3 / 6");
  await button("断句").click();
  const phrase = card.locator(".sentence-original");
  assert.equal(await phrase.locator('[tabindex="0"]').count(), 1);
  assert.equal(await phrase.textContent(), "They know that she knows.");
  assert.equal(
    await phrase.evaluate((el) => {
      const selection = document.getSelection();
      selection.selectAllChildren(el);
      return selection.toString();
    }),
    "They know that she knows.",
  );
  await mode.click();
  assert.equal(await objectClause.count(), 0);
  console.log(
    "Clause labels reach enclosing annotations without changing the source or adding Tab stops",
  );
  await card.locator(".clause-fold").press("Enter");
  assert.ok(await focused(active));
  await selected("that she knows", "3 / 6");
  await prev.press("Enter");
  await main.keyboard.press("Enter");
  await selected("They", "1 / 6");
  assert.ok(await focused(prev));
  assert.ok(await prev.isDisabled());
  await main.keyboard.press("Enter");
  await selected("They", "1 / 6");
  await main.keyboard.press("ArrowRight");
  await selected("know", "2 / 6");
  console.log(
    "Keyboard navigation keeps one text stop and survives unfolding and reaching the ends",
  );
  await open("overlap", "The birds");
  await selected("The birds that arrived early", "1 / 6");
  await mode.click();
  await selected("The birds …", "1 / 2");
  assert.equal(await active.getAttribute("aria-label"), "The birds … · 主语");
  await mode.click();
  await selected("The birds that arrived early", "1 / 6");
  await open("embedded", "The small");
  await mode.click();
  await selected("The … birds …", "1 / 2");
  await mode.click();
  await selected("The small birds in the tree", "1 / 4");
  console.log(
    "Folded modifiers stay out of the enclosing phrase and its accessible name",
  );
  await open("linked", "I saw birds");
  await active.press("End");
  await selected("that birds like", "5 / 5");
  assert.deepEqual(await linked(), ["blue birds"]);
  const original = card.locator(".sentence-original");
  await original.evaluate((el) => {
    const range = new Range();
    range.selectNodeContents(el);
    const selection = document.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await card
    .locator(".sentence-fragment")
    .filter({ hasText: /^birds$/ })
    .hover();
  assert.deepEqual(await linked(), []);
  await card
    .locator(".sentence-fragment")
    .filter({ hasText: /^blue$/ })
    .hover();
  assert.deepEqual(await linked(), ["birds"]);
  assert.equal(
    await main.evaluate(() => document.getSelection().toString()),
    await original.textContent(),
  );
  console.log(
    "Linked words span annotations and moving the pointer preserves text selection",
  );
  await open("grammar", "Had I known");
  assert.deepEqual(await linked(), []);
  await main.getByRole("button", { name: "320 px", exact: true }).click();
  const role = card.locator(".sentence-inspector-heading strong");
  assert.equal(await role.innerText(), "条件状语从句");
  await mode.click();
  const clause = button("展开条件状语从句");
  assert.equal(await clause.getAttribute("title"), "Had I known");
  await clause.click();
  await selected("Had I known", "1 / 6");
  await card.getByText("难点 · 倒装", { exact: true }).waitFor();
  await card.getByText("还原 · If I had known", { exact: true }).waitFor();
  await card.getByText("would have waited", { exact: true }).click();
  await card.getByText("难点 · 虚拟语气", { exact: true }).waitFor();
  assert.equal(await card.getByText(/If I had known/).count(), 0);
  assert.ok(await card.evaluate((el) => el.scrollWidth <= el.clientWidth));
  console.log("A narrow card identifies the clause before and after expanding");
  await open("legacy-roles", "The winter air");
  await main.getByRole("button", { name: "320 px", exact: true }).click();
  await main.getByRole("button", { name: "深色预览", exact: true }).click();
  const originals = card.locator(".sentence-original");
  for (const [code, style] of [
    ["subject", "solid"],
    ["predicate", "wavy"],
    ["object", "double"],
    ["complement", "dotted"],
  ]) {
    const phrase = originals.locator('[data-role="' + code + '"]');
    await phrase.click();
    assert.equal(await phrase.getAttribute("data-selected"), "true");
    for (const el of [phrase, role]) {
      assert.equal(await el.getAttribute("data-role"), code);
      assert.equal(
        await el.evaluate((n) => getComputedStyle(n).textDecorationStyle),
        style,
      );
    }
    assert.equal(
      await originals.textContent(),
      "The winter air made the water cold.",
    );
  }
  assert.ok(await card.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await card.screenshot({ path: path.join(dir, "legacy-roles.png") });
  console.log(
    "Current phrases and their labels retain the same grammar markers in older saved analyses",
  );
  assert.deepEqual(errors, []);
} catch (error) {
  await main
    .screenshot({ path: path.join(dir, "failure.png") })
    .catch(() => {});
  throw error;
} finally {
  await app.close();
}
