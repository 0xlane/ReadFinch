import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { build } from "esbuild";
import { _electron as electron } from "playwright";

const dir = path.resolve(".local/layout-text-" + Date.now());
await mkdir(dir, { recursive: true });
await build({
  stdin: {
    resolveDir: process.cwd(),
    loader: "tsx",
    contents: `
      import React from "react";
      import { createRoot } from "react-dom/client";
      import { flushSync } from "react-dom";
      import { Result } from "./src/renderer/Result";
      import { SchemaResult } from "./src/renderer/SchemaResult";
      import { renderCard } from "./src/renderer/action-layout";
      import { definition } from "./src/shared/action-templates";
      import { setLocale } from "./src/shared/i18n";
      const root = createRoot(document.getElementById("root"));
      window.readfinch = { call: async (method, args) => { if (method === "clipboardWrite") window.copiedText = args.text; } };
      window.showResult = (source, revision, finished, locale = "zh-CN", stage = "ready") => {
        setLocale(locale);
        const view = definition("polish", locale);
        const values = ["Technical support request", JSON.stringify([{text:"Help me", replacement:"Please help me", note:"Polite request", tier:"awkward"}]), revision, "Preserves the error details."];
        const output = Object.fromEntries(view.outputSchema.filter(f => f.source === "model").map((f, i) => [f.name, values[i]]));
        const text = stage === "empty" ? "" : stage === "setting" ? JSON.stringify({[view.outputSchema[1].name]: values[0]}).slice(0, -1) : JSON.stringify(output);
        flushSync(() => root.render(<SchemaResult view={view} source={source} text={finished ? text : text.slice(0, -1)} targetLanguage="English" finished={finished} />));
      };
      window.showParts = (body, topic = "", source = "demo") => {
        const view = {
          outputSchema: ["body", "topic"].map(name => ({ id:name, name, type:"string", source:"model", description:"" })),
          layout: '<article>{% if topic != "" %}<h3>{{topic}}</h3>{% endif %}<p>{{body}}</p></article>',
        };
        const text = JSON.stringify({body, topic});
        flushSync(() => root.render(<SchemaResult view={view} source={source} text={text} targetLanguage="English" finished={false} />));
      };
      window.showMarkdown = (text, finished = false) => {
        flushSync(() => root.render(<Result text={text} format="markdown" source="demo" finished={finished} />));
      };
      window.showConditional = (values, finished, locale, layout = "{% if score > 0 %}<p>{{body}}</p>{% endif %}") => {
        setLocale(locale);
        const view = {
          outputSchema: ["original", "body", "score"].map(name => ({
            id: name, name, type: name === "score" ? "number" : "string",
            source: name === "original" ? "selection" : "model", description: "",
          })),
          layout,
        };
        flushSync(() => root.render(<SchemaResult view={view} source="Original" text={JSON.stringify(values)} targetLanguage="English" finished={finished} />));
      };
      window.checkUnsafe = () => {
        const result = renderCard({outputSchema:[{id:"text",name:"text",type:"string",source:"model",description:""}],layout:'<img src="https://example.invalid/probe"><button onclick="alert(1)" data-speak="javascript:literal text">Speak</button><script>alert(1)</script>'}, {}, "", "", "done");
        return { warning: result.warning, unsafe: result.body.querySelectorAll("img,script,[onclick]").length, speech: result.body.querySelector("button").dataset.speak };
      };
    `,
  },
  bundle: true,
  outfile: path.join(dir, "fixture.js"),
  plugins: [
    {
      name: "inline-css",
      setup(builder) {
        builder.onResolve({ filter: /\?inline$/ }, (args) => ({
          path: path.resolve(
            args.resolveDir,
            args.path.replace(/\?inline$/, ""),
          ),
          namespace: "inline-css",
        }));
        builder.onLoad(
          { filter: /.*/, namespace: "inline-css" },
          async (args) => {
            // Shadow styles need their @imports inlined just like the app's
            // Vite build. The temporary fixture has no adjacent stylesheets.
            const css = await build({
              entryPoints: [args.path],
              bundle: true,
              write: false,
            });
            return { contents: css.outputFiles[0].text, loader: "text" };
          },
        );
      },
    },
  ],
});
await writeFile(
  path.join(dir, "index.html"),
  '<html data-theme="light"><meta charset="utf-8"><style>body{font:15px system-ui;margin:24px;color:#222}.layout-warning{color:red}</style><div id="root"></div><script src="fixture.js"></script></html>',
);
await writeFile(
  path.join(dir, "main.cjs"),
  'const {app,BrowserWindow}=require("electron");app.setPath("userData",__dirname);app.whenReady().then(()=>{const win=new BrowserWindow({width:700,height:900,show:false,webPreferences:{sandbox:true}});win.loadFile(__dirname+"/index.html")});',
);
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ args: [path.join(dir, "main.cjs")], env });
try {
  const page = await app.firstWindow();
  await page.waitForFunction(() => typeof window.showResult === "function");
  const source =
    "Help me solve this error: bsk daemon start\n\nerror: cannot start an independent Windows daemon; the daemon process was created but still belongs to a Job Object after breakaway; use `bsk daemon start --foreground` in a persistent host task: daemon process still belongs to a Job Object after breakaway\nhint: The daemon process was created, so the immediate Job Object allows breakaway, but the process still belongs to a Job Object after breakaway, for example an outer Job held by an IDE, a launcher or a system service. Run `bsk daemon start --foreground` in a persistent host task that outlives client commands. If another host or terminal does not run inside that Job, `bsk daemon start` from there can succeed. Use the same BSK_HOME and OS user as the clients. Then set BSK_AUTO_START=0 for client commands and verify `bsk status --json` in a separate invocation.";
  for (const original of [
    source,
    '  javascript:example\n</script><!-- --> "quotes" <tag> & {{ value }}\n  ',
  ]) {
    const revision = original.replace("Help me", "Please help me");
    for (const locale of ["zh-CN", "en"]) {
      for (const finished of [false, true]) {
        await page.evaluate(
          (args) => window.showResult(...args),
          [original, revision, finished, locale],
        );
        assert.equal(
          await page.locator(".writing-marked").textContent(),
          original,
        );
        if (finished && revision === original) {
          assert.equal(await page.locator(".revision").count(), 0);
          assert.equal(
            await page.locator(".writing-show").innerText(),
            locale === "en"
              ? "The revision matches the original"
              : "改后版本与原文相同",
          );
          await page.locator(".writing-revision button").click();
          assert.equal(await page.evaluate(() => window.copiedText), revision);
        } else {
          assert.equal(await page.locator(".revision").textContent(), revision);
          assert.equal(await page.locator(".diff").count(), finished ? 1 : 0);
          assert.equal(
            (await page.locator(".revision mark").count()) > 0,
            finished,
          );
        }
        const preserved = await page
          .locator("[data-writing]")
          .evaluate((el) => el.dataset.original);
        assert.equal(preserved, original);
        assert.equal(await page.locator(".layout-warning").count(), 0);
        assert.equal(await page.locator("script:not([src]),img").count(), 0);
      }
    }
  }
  await page.evaluate(
    (args) => window.showResult(...args),
    ["Keep running 🏃‍♀️!", "Keep running 🏃‍♂️!", true],
  );
  assert.deepEqual(await page.locator(".revision mark").allTextContents(), [
    "🏃‍♂️",
  ]);
  const comparison = page.getByText("查看修改对比", { exact: true });
  await comparison.click();
  await page.locator(".diff ins").waitFor();
  assert.equal(await page.locator(".diff ins").textContent(), "🏃‍♂️");
  assert.equal(await page.locator(".diff del").textContent(), "🏃‍♀️");
  await comparison.click();
  console.log(
    "A writing correction never splits the visible parts of a joined emoji.",
  );
  const printed = "A copy of the café menu.";
  const typeset = "A co\u00adpy of the cafe\u0301 menu.";
  await page.evaluate(
    (args) => window.showResult(...args),
    [typeset, printed, true],
  );
  assert.equal(
    await page.locator(".writing-show").innerText(),
    "仅调整了字符格式",
  );
  assert.equal(await page.locator(".diff, .revision").count(), 0);
  await page.locator(".writing-revision button").click();
  assert.equal(await page.evaluate(() => window.copiedText), printed);
  const correction = printed.replace("menu", "receipt");
  await page.evaluate(
    (args) => window.showResult(...args),
    [typeset, correction, true],
  );
  assert.deepEqual(await page.locator(".revision mark").allTextContents(), [
    "receipt",
  ]);
  assert.equal(await page.locator(".revision").textContent(), correction);
  await comparison.click();
  await page.locator(".diff ins").waitFor();
  assert.equal(await page.locator(".diff del").textContent(), "menu");
  assert.equal(await page.locator(".diff ins").textContent(), "receipt");
  await comparison.click();
  console.log(
    "Character formatting stays out of word corrections and preserves the exact copy.",
  );
  const spaced = "The  article\twas clear.\n\nYes.";
  const tightened = "The article was clear.\nYes.";
  await page.evaluate(
    (args) => window.showResult(...args),
    [spaced, tightened, true],
  );
  assert.equal(await page.locator(".revision mark").count(), 0);
  const spacing = page.getByText("查看间距和换行调整", { exact: true });
  await spacing.click();
  await page.locator(".diff [data-space]").first().waitFor();
  assert.ok(
    await page
      .locator(".diff [data-space]")
      .evaluateAll((edits) =>
        edits.every(
          (node) =>
            getComputedStyle(node, "::before").content.includes(
              node.dataset.space,
            ) && node.getBoundingClientRect().width > 20,
        ),
      ),
    "The space labels need to be visible inside the result shadow root",
  );
  assert.deepEqual(
    await page
      .locator(".diff del")
      .evaluateAll((els) => els.map((el) => el.getAttribute("data-space"))),
    ["− 空格 × 2", "− 制表符", "− 换行"],
  );
  assert.equal(
    await page.locator(".diff ins").first().getAttribute("aria-label"),
    "插入空格",
  );
  assert.equal(await page.locator(".revision").textContent(), tightened);
  await page.locator(".writing-revision button[aria-label]").click();
  assert.equal(await page.evaluate(() => window.copiedText), tightened);
  await spacing.click();
  console.log(
    "Space, tab and line break edits are legible without adding labels to the copy.",
  );
  const oldParagraph = "The first draft uses this expression. ".repeat(180);
  const newParagraph = "A clearer version describes the idea directly. ".repeat(
    180,
  );
  const before = "Opening\n" + oldParagraph + "\nClosing";
  const after = "Opening\n" + newParagraph + "\nClosing";
  await page.evaluate(
    (args) => window.showResult(...args),
    [before, after, true],
  );
  await page.getByText("按段落查看修改对比", { exact: true }).click();
  await page.locator(".diff ins").waitFor();
  assert.equal(await page.locator(".revision").textContent(), after);
  for (const [skip, expected] of [
    ["INS", before],
    ["DEL", after],
  ]) {
    const reconstructed = await page.locator(".diff").evaluate(
      (el, skip) =>
        [...el.children]
          .filter((part) => part.tagName !== skip)
          .map((part) => part.textContent)
          .join(""),
      skip,
    );
    assert.equal(reconstructed, expected);
  }
  await page.evaluate(
    (args) => window.showResult(...args),
    [oldParagraph, newParagraph, true, "en"],
  );
  assert.equal(await page.locator(".revision").textContent(), newParagraph);
  assert.equal(await page.locator(".diff").count(), 0);
  await page
    .getByText(/too many changes for a word-by-word comparison/)
    .waitFor();
  console.log(
    "Large revisions show an exact paragraph comparison or explain why it is unavailable",
  );
  await page.evaluate(
    (text) =>
      window.showResult(text, text.replace("Help me", "Please help me"), true),
    source,
  );
  assert.equal(await page.locator(".writing-annotation").count(), 1);
  const revision = source.replace("Help me", "Please help me");
  await page.getByRole("button", { name: "复制结果", exact: true }).click();
  assert.equal(await page.evaluate(() => window.copiedText), revision);
  for (const stage of ["empty", "setting"]) {
    await page.evaluate(
      (args) => window.showResult(...args),
      [source, "", false, "zh-CN", stage],
    );
    assert.equal(await page.locator(".writing-pending").count(), 1);
    assert.equal(
      await page.getByRole("button", { name: "改后", exact: true }).count(),
      0,
    );
  }
  await page.evaluate((args) => window.showResult(...args), [source, "", true]);
  assert.equal(await page.locator(".writing-pending").count(), 0);
  assert.equal(await page.locator(".writing-revision").count(), 0);
  await page.evaluate(
    (args) => window.showResult(...args),
    [source, revision, true],
  );
  await page.screenshot({
    path: path.join(dir, "writing-result.png"),
    fullPage: true,
  });
  const unsafe = await page.evaluate(() => window.checkUnsafe());
  assert.ok(unsafe.warning);
  assert.equal(unsafe.unsafe, 0);
  assert.equal(unsafe.speech, "javascript:literal text");
  console.log(
    "Writing source, revision, annotations, streaming, both locales, literal markup and unsafe-layout rejection passed.",
  );
  console.log(path.join(dir, "writing-result.png"));
  const fields = page.locator(".action-card .layout-fields");
  const output = { body: "literal <b>answer</b>", score: 0 };
  const conditional = (...args) =>
    page.evaluate((args) => window.showConditional(...args), args);
  await conditional(output, false, "zh-CN");
  assert.equal(await fields.count(), 0);
  await conditional(output, true, "zh-CN");
  const reveal = fields.locator("summary");
  assert.match(await reveal.innerText(), /未显示/);
  assert.equal(await fields.locator("p").first().isVisible(), false);
  await reveal.focus();
  await page.keyboard.press("Enter");
  const selection = await fields.evaluate((el) => {
    const range = document.getSelection();
    range.selectAllChildren(el);
    const text = range.toString();
    range.removeAllRanges();
    return text;
  });
  assert.match(selection, /answer/);
  assert.doesNotMatch(selection, /未显示/);
  assert.deepEqual(await fields.locator("p").allTextContents(), [
    output.body,
    "0",
  ]);
  assert.equal(await fields.locator("b").count(), 0);
  await conditional({ ...output, score: 1 }, true, "en");
  assert.equal(await fields.count(), 0);
  assert.equal(await page.locator(".action-card p").innerText(), output.body);
  await conditional(
    output,
    true,
    "en",
    '<button data-speak="example"></button>',
  );
  assert.equal(await fields.count(), 0);
  assert.equal(await page.locator(".action-card [data-speak]").count(), 1);
  await conditional({ body: "", score: null }, true, "en");
  assert.match(
    await page.locator(".action-card").innerText(),
    /No output fields/,
  );
  await conditional(output, true, "en");
  assert.match(await reveal.innerText(), /hidden by this layout/);
  console.log(
    "A finished empty layout offers its literal fields on demand, keeping zero and skipping the original.",
  );
  const selections = await page.evaluate(() => {
    const pick = () => {
      const card = document.querySelector(".schema-result").shadowRoot;
      const text = card.querySelector("article p").firstChild;
      getSelection().setBaseAndExtent(text, 6, text, 12);
    };
    window.showParts("First Needle");
    pick();
    window.showParts("First Needle later", "Needle");
    const kept = getSelection().toString();
    window.showParts("First flower later", "Needle");
    const changed = getSelection().toString();
    window.showParts("First Needle later", "Needle");
    pick();
    window.showParts("First Needle later", "Needle", "another source");
    return [kept, changed, getSelection().toString()];
  });
  assert.deepEqual(selections, ["Needle", "", ""]);
  console.log(
    "A new heading keeps the selected passage. Changing the text or source releases it.",
  );
  for (const [before, suffix, tag] of [
    ["First Needle", " continues **later**.", "P"],
    ["First **Needle", "** and another Needle.", "STRONG"],
    ["First [Needle", "](https://example.invalid) or another Needle.", "SPAN"],
    ["First `Needle", "` appears in code.", "CODE"],
    ["See [link](https://example.invalid/Needle", ") later Needle", null],
  ]) {
    const result = await page.evaluate(
      ([before, suffix]) => {
        window.showMarkdown(before);
        const walker = document.createTreeWalker(
          document.querySelector(".markdown p"),
          NodeFilter.SHOW_TEXT,
        );
        let node;
        while ((node = walker.nextNode()) && !node.data.includes("Needle")) {}
        const start = node.data.indexOf("Needle");
        const selection = getSelection();
        selection.setBaseAndExtent(node, start + 6, node, start);
        window.showMarkdown(before + suffix, true);
        if (!selection.toString()) return null;
        return [
          selection.toString(),
          selection.direction,
          selection.focusNode.parentElement.tagName,
        ];
      },
      [before, suffix],
    );
    assert.deepEqual(result, tag ? ["Needle", "backward", tag] : null, before);
  }
  console.log(
    "Markdown selections follow inline formatting and drop hidden link targets.",
  );
} finally {
  await app.close();
}
