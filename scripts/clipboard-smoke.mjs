// Run with node --import tsx scripts/clipboard-smoke.mjs after npm run build.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { _electron as electron } from "playwright";
import { capturePanel } from "./capture-panel.mjs";
import { defaultConfig } from "../src/shared/config.ts";

const dir = path.resolve(".local/clipboard-" + Date.now());
await mkdir(dir, { recursive: true });
console.log(dir);
const png = (await readFile("tests/fixtures/bilingual-light.png")).toString(
  "base64",
);
const requests = [];
const server = createServer(async (req, res) => {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  requests.push(JSON.parse(raw));
  res.writeHead(200, { "content-type": "text/event-stream" });
  res.end(
    'data: {"choices":[{"delta":{"content":"OCR test result"}}]}\n\ndata: [DONE]\n\n',
  );
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const config = defaultConfig();
config.appearance.language = "zh-CN";
config.selection.automatic = false;
for (const key in config.shortcuts) config.shortcuts[key] = "";
for (const action of config.actions) action.shortcut = "";
config.noteSuggestion.enabled = false;
config.providers.push({
  ...config.providers[0],
  id: "ocr-fixture",
  name: "OCR fixture",
  model: "ocr-fixture",
  modelKind: "vision",
  endpoint: "http://127.0.0.1:" + server.address().port + "/v1",
  requiresKey: false,
});
config.defaults.ocrProfileId = "ocr-fixture";
config.providers.push({
  ...config.providers.at(-1),
  id: "alternate",
  name: "Alternate OCR",
  model: "alternate",
});
config.cache.enabled = false;
await writeFile(path.join(dir, "config.json"), JSON.stringify(config));
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
let app, panel;
try {
  app = await electron.launch({
    args: [".", "--data-dir=" + dir, "--settings"],
    env,
  });
  const main = await app.firstWindow();
  const errors = [];
  main.on("pageerror", (e) => errors.push(e.message));
  await main.locator(".settings-content").waitFor();
  // Only the test process sees these items. Never touch the host clipboard.
  await app.evaluate(({ clipboard, ClipboardItem }, base64) => {
    const image = new Blob([Buffer.from(base64, "base64")], {
      type: "image/png",
    });
    const item = new ClipboardItem({ "image/png": image });
    globalThis.sample = {};
    globalThis.imageReads = 0;
    const text = async () => {
      if (globalThis.sample.delayed) {
        globalThis.pendingRead = Promise.withResolvers();
        return globalThis.pendingRead.promise;
      }
      if (globalThis.sample.busy) throw Error("clipboard busy");
      return globalThis.sample.text ?? "";
    };
    const read = async () => {
      globalThis.imageReads++;
      if (globalThis.sample.invalid)
        return [
          new ClipboardItem({
            "image/png": new Blob(["bad"], { type: "image/png" }),
          }),
        ];
      return globalThis.sample.image ? [item] : [];
    };
    clipboard.readText = text;
    clipboard.read = read;
    if (clipboard.readText !== text || clipboard.read !== read)
      throw Error("Cannot isolate clipboard");
  }, png);
  const sample = (value) =>
    app.evaluate((_, v) => {
      globalThis.sample = v;
    }, value);
  const read = () =>
    main.evaluate(() =>
      window.readfinch.call("panelOpen", { source: "clipboard" }),
    );
  const info = () =>
    panel.evaluate(() => window.readfinch.call("interactionGet"));
  await sample({ text: "Keep this text.", image: true });
  await read();
  panel =
    app.windows().find((w) => w.url().includes("mode=panel")) ??
    (await app.waitForEvent("window", (w) => w.url().includes("mode=panel")));
  panel.on("pageerror", (e) => errors.push(e.message));
  panel.setDefaultTimeout(8000);
  const source = panel.getByLabel("原文", { exact: true });
  await panel.getByText("Keep this text.", { exact: true }).waitFor();
  assert.equal((await info()).source, "clipboard");
  assert.equal(await app.evaluate(() => globalThis.imageReads), 0);
  const preview = panel.locator(".rf-source-text");
  for (const article of ["First", "Next"]) {
    await sample({
      text: Array.from({ length: 90 }, (_, i) => article + " line " + i).join(
        "\n",
      ),
    });
    await read();
    await preview.filter({ hasText: article + " line 0" }).waitFor();
    await panel.getByRole("button", { name: "展开原文" }).click();
    assert.equal(
      await preview.evaluate((el) => el.scrollTop),
      0,
      "A reused window opens each article at its own beginning",
    );
    await preview.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    assert.ok((await preview.evaluate((el) => el.scrollTop)) > 1000);
  }
  await sample({ text: "a".repeat(99999) + "🐦padding" });
  await read();
  await panel.getByText(/剪贴板内容过长/).waitFor();
  const truncated = await info();
  assert.equal(truncated.text.length, 99999);
  assert.ok(truncated.text.isWellFormed());
  await sample({ text: " \r\n " });
  await read();
  await panel.getByText(/剪贴板中没有文字或图片/).waitFor();
  assert.equal((await info()).id, truncated.id);
  assert.ok((await preview.innerText()).startsWith("aaaa"));
  const retry = panel.getByRole("button", { name: "重新读取剪贴板" });
  await retry.waitFor();
  await panel.evaluate(() =>
    window.readfinch.call("window", { command: "dismiss" }),
  );
  await read();
  await panel
    .getByRole("button", { name: "读取剪贴板", exact: true })
    .waitFor();
  await panel.waitForFunction(() =>
    document.activeElement?.classList.contains("source-editor"),
  );
  await panel.getByText(/剪贴板中没有文字或图片/).waitFor();
  assert.equal(await retry.count(), 0);
  await capturePanel(app, panel, path.join(dir, "empty.png"));
  await panel.keyboard.insertText("Manual text");
  assert.equal(await source.inputValue(), "Manual text");
  assert.equal(await retry.count(), 0);
  assert.equal(await panel.getByText(/剪贴板中没有文字或图片/).count(), 0);
  await source.evaluate((el) => el.setSelectionRange(2, 6));
  const manual = await info();
  await sample({ busy: true });
  await read();
  await panel.getByText(/无法读取剪贴板/).waitFor();
  assert.equal((await info()).id, manual.id);
  assert.equal(await source.inputValue(), "Manual text");
  assert.deepEqual(
    await source.evaluate((el) => [el.selectionStart, el.selectionEnd]),
    [2, 6],
  );
  await capturePanel(app, panel, path.join(dir, "busy.png"));
  await panel.getByRole("button", { name: "关闭通知" }).click();
  await retry.waitFor({ state: "hidden" });
  assert.ok(await source.evaluate((el) => document.activeElement === el));
  await sample({ invalid: true });
  await read();
  await panel.getByText("图片格式或大小无效").waitFor();
  assert.equal(await source.inputValue(), "Manual text");
  await sample({ text: "Read on retry" });
  await retry.click();
  await panel.getByText("Read on retry", { exact: true }).waitFor();
  assert.notEqual((await info()).id, manual.id);
  assert.equal(await retry.count(), 0);
  assert.equal(requests.length, 0);
  console.log(
    "Clipboard prefers text, reports truncation, recovers from empty and busy states",
  );

  await sample({ delayed: true });
  await main.evaluate(() => {
    window.pending = window.readfinch.call("panelOpen", {
      source: "clipboard",
    });
  });
  await main.evaluate(() =>
    window.readfinch.call("panelOpen", { source: "empty" }),
  );
  await source.fill("New draft");
  await app.evaluate(() => globalThis.pendingRead.resolve("Late clipboard"));
  await main.evaluate(() => window.pending);
  assert.equal(await source.inputValue(), "New draft");
  assert.equal((await info()).source, "empty");
  console.log("A delayed clipboard read cannot overwrite another draft");

  async function pendingClipboard() {
    await sample({ delayed: true });
    await panel.evaluate(() => {
      window.opening = false;
      const off = window.readfinch.on("inputReadStarted", () => {
        off();
        window.opening = true;
      });
    });
    await main.evaluate(() => {
      window.pending = window.readfinch.call("panelOpen", {
        source: "clipboard",
      });
    });
    await panel.waitForFunction(() => window.opening);
  }
  const typedId = (await info()).id;
  for (const composing of [false, true]) {
    await source.fill("");
    await pendingClipboard();
    if (composing) await source.dispatchEvent("compositionstart");
    else await source.fill("Typing before the clipboard was ready");
    await app.evaluate(() => globalThis.pendingRead.resolve("Late clipboard"));
    await main.evaluate(() => window.pending);
    assert.equal((await info()).id, typedId);
    assert.equal(
      await source.inputValue(),
      composing ? "" : "Typing before the clipboard was ready",
    );
    if (composing) await source.dispatchEvent("compositionend");
  }
  await source.fill("New draft");
  console.log("Typing and IME composition supersede a read in the same window");

  const transfer = (kind, options = {}) =>
    source.evaluate(
      async (el, { kind, png, options }) => {
        const data = new DataTransfer();
        const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
        const original = new Blob([bytes], { type: "image/png" });
        let file = original;
        if (options.encode) {
          const decoded = await createImageBitmap(original);
          const canvas = new OffscreenCanvas(decoded.width, decoded.height);
          canvas.getContext("2d").drawImage(decoded, 0, 0);
          decoded.close();
          file = await canvas.convertToBlob({ type: options.encode });
          if (file.type !== options.encode)
            throw Error("Fixture encoding failed");
        }
        if (options.invalid)
          file = new Blob(["invalid"], { type: "image/png" });
        if (options.text) data.setData("text/plain", options.text);
        data.items.add(
          new File([file], "fixture." + file.type.split("/")[1], {
            type: file.type,
          }),
        );
        if (options.multiple)
          data.items.add(new File([file], "second.png", { type: "image/png" }));
        const common = { bubbles: true, cancelable: true };
        const event =
          kind === "paste"
            ? new ClipboardEvent("paste", { ...common, clipboardData: data })
            : new DragEvent("drop", { ...common, dataTransfer: data });
        el.dispatchEvent(event);
        return event.defaultPrevented;
      },
      { kind, png, options },
    );
  assert.equal(await transfer("paste", { text: "Text and image" }), false);
  assert.equal(await transfer("paste"), true);
  await panel.getByText(/请先清空原文/).waitFor();
  assert.equal(await source.inputValue(), "New draft");
  await source.fill("");
  const emptyId = (await info()).id;
  await panel.evaluate(() => {
    const decode = window.createImageBitmap;
    window.createImageBitmap = async (blob) => {
      window.createImageBitmap = decode;
      const result = await decode(blob);
      await new Promise((resolve) => {
        window.releaseBitmap = resolve;
      });
      return result;
    };
  });
  await transfer("paste");
  await panel.waitForFunction(() => !!window.releaseBitmap);
  await source.fill("Typed during image decoding");
  await panel.evaluate(async () => {
    window.releaseBitmap();
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    );
  });
  assert.equal(await source.inputValue(), "Typed during image decoding");
  assert.equal((await info()).id, emptyId);
  await source.fill("");
  assert.equal(await transfer("drop", { invalid: true }), true);
  await panel.getByText("图片格式或大小无效").waitFor();
  assert.equal(await transfer("drop", { multiple: true }), true);
  await panel.getByText("请一次添加一张图片。").waitFor();
  assert.equal(await transfer("paste"), true);
  await panel.getByText("剪贴板图片", { exact: true }).waitFor();
  await panel.getByRole("button", { name: "识别文字", exact: true }).waitFor();
  assert.equal((await info()).source, "clipboard");
  assert.equal(requests.length, 0);
  const pasted = await info();
  for (const encode of ["image/webp", "image/jpeg"]) {
    await main.evaluate(() =>
      window.readfinch.call("panelOpen", { source: "empty" }),
    );
    await panel.getByText("可粘贴截图或拖入图片").waitFor();
    if (encode === "image/webp") {
      // Capturing the previous viewport mid-resize can freeze CDP's emulated size.
      await panel.waitForFunction(() => {
        const scroll = document.querySelector(".panel-scroll");
        const body = document.querySelector(".rf-body");
        return (
          scroll &&
          body &&
          Math.abs(scroll.clientHeight - body.clientHeight) < 6
        );
      });
      await capturePanel(app, panel, path.join(dir, "paste-ready.png"));
    }
    assert.equal(await transfer("drop", { encode }), true);
    await panel.getByText("来自图片", { exact: true }).waitFor();
    await panel
      .getByRole("button", { name: "识别文字", exact: true })
      .waitFor();
    const dropped = await info();
    assert.equal(dropped.source, "image");
    assert.equal(dropped.capture.width, pasted.capture.width);
    assert.equal(dropped.capture.height, pasted.capture.height);
    assert.equal(requests.length, 0);
  }
  console.log(
    "PNG pastes and JPEG or WebP drops open OCR previews, preserving drafts and mixed text",
  );

  await main.evaluate(() =>
    window.readfinch.call("panelOpen", { source: "empty" }),
  );
  const importImage = panel.getByRole("button", {
    name: "导入图片",
    exact: true,
  });
  await importImage.waitFor();
  const importId = (await info()).id;
  const choose = async (file) => {
    await app.evaluate(({ dialog }, path) => {
      globalThis.filePickerUsed = false;
      dialog.showOpenDialog = async () => {
        globalThis.filePickerUsed = true;
        return { canceled: !path, filePaths: path ? [path] : [] };
      };
    }, file);
    await importImage.click();
    assert.ok(await app.evaluate(() => globalThis.filePickerUsed));
  };
  await choose(null);
  assert.equal((await info()).id, importId);
  const webpPath = path.join(dir, "sample.WEBP");
  await writeFile(webpPath, "not an image");
  await choose(webpPath);
  await panel.getByText("图片格式不支持或超过 24 MB").waitFor();
  await writeFile(webpPath, "RIFF0000WEBPbroken");
  await choose(webpPath);
  await panel.getByText("图片格式或大小无效").waitFor();
  assert.equal((await info()).id, importId);
  const webp = await panel.evaluate(async (png) => {
    const image = new Image();
    image.src = "data:image/png;base64," + png;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    canvas.getContext("2d").drawImage(image, 0, 0);
    return canvas.toDataURL("image/webp", 0.95);
  }, png);
  assert.match(webp, /^data:image\/webp;base64,/);
  await writeFile(webpPath, Buffer.from(webp.split(",")[1], "base64"));
  await choose(webpPath);
  await panel.getByRole("button", { name: "识别文字", exact: true }).waitFor();
  const imported = await info();
  assert.equal(imported.source, "image");
  assert.equal(imported.capture.width, pasted.capture.width);
  assert.equal(imported.capture.height, pasted.capture.height);
  assert.equal(requests.length, 0);
  console.log(
    "File picker recovers from cancel or invalid images and previews WebP without uploading",
  );

  await sample({ invalid: true });
  await read();
  await panel.getByText("图片格式或大小无效").waitFor();
  assert.equal((await info()).id, imported.id);
  assert.equal((await info()).source, "image");
  await panel.getByAltText("文字来源原图").waitFor();
  assert.equal(requests.length, 0);
  await sample({ image: true });
  await retry.click();
  await panel.getByText("剪贴板图片", { exact: true }).waitFor();
  await panel.getByAltText("文字来源原图").waitFor();
  const recognize = panel.getByRole("button", {
    name: "识别文字",
    exact: true,
  });
  await recognize.waitFor();
  assert.equal(requests.length, 0);
  await capturePanel(app, panel, path.join(dir, "preview.png"));
  const again = panel.getByRole("button", { name: "重新识别", exact: true });
  const method = panel.getByLabel("识别方式", { exact: true });
  assert.equal(await again.count(), 0);
  await method.selectOption("alternate");
  await panel.getByText("点击识别后，将原图发送到「Alternate OCR」").waitFor();
  assert.equal(requests.length, 0);
  assert.equal(await again.count(), 0);
  const chosenImage = (await info()).id;
  await pendingClipboard();
  await recognize.click();
  await panel.waitForFunction(
    () => document.querySelector(".source-editor")?.value === "OCR test result",
  );
  await app.evaluate(() =>
    globalThis.pendingRead.resolve("Old clipboard text"),
  );
  await main.evaluate(() => window.pending);
  assert.equal((await info()).id, chosenImage);
  assert.equal(await source.inputValue(), "OCR test result");
  await sample({ image: true });
  console.log(
    "Recognizing the current image supersedes a pending clipboard read",
  );
  assert.equal(requests.length, 1);
  assert.equal(requests[0].model, "alternate");
  assert.match(JSON.stringify(requests[0]), /data:image\/png;base64,/);
  await method.click();
  await panel.keyboard.press("ArrowUp");
  assert.equal(
    await panel.evaluate(
      () => document.querySelector("select:open option:focus")?.value,
    ),
    "ocr-fixture",
  );
  await panel.keyboard.press("Escape");
  assert.equal(await method.inputValue(), "alternate");
  assert.equal(requests.length, 1);
  await method.press("Enter");
  await panel.keyboard.press("ArrowUp");
  await panel.keyboard.press("Enter");
  await panel.getByText("使用「OCR fixture」识别原图").waitFor();
  await again.waitFor();
  assert.deepEqual(
    requests.map((value) => value.model),
    ["alternate", "ocr-fixture"],
  );
  await main.evaluate(async () => {
    const { config, revision } = await window.readfinch.call("snapshot");
    config.defaults.ocrProfileId = "ocr-offline";
    await window.readfinch.call("saveConfig", { config, revision });
  });
  await read();
  await panel.waitForFunction(
    () =>
      document.querySelector(".source-editor")?.value.includes("Small steps"),
    null,
    { timeout: 30000 },
  );
  assert.equal(requests.length, 2);
  await source.fill("Manual correction");
  await method.selectOption("alternate");
  await recognize.waitFor();
  await panel.getByText("点击识别后，将原图发送到「Alternate OCR」").waitFor();
  assert.equal(await source.inputValue(), "Manual correction");
  assert.equal(await again.count(), 0);
  assert.equal(requests.length, 2);
  await recognize.click();
  await again.waitFor();
  assert.equal(requests.length, 3);
  assert.equal(requests.at(-1).model, "alternate");
  assert.deepEqual(errors, []);
  console.log(
    "Clipboard image uses local OCR automatically and remote OCR only after confirmation",
  );
} catch (e) {
  if (panel && !panel.isClosed())
    await panel
      .screenshot({ path: path.join(dir, "failure.png"), timeout: 2000 })
      .catch(() => {});
  throw e;
} finally {
  await app?.close();
  server.closeAllConnections();
  server.close();
}
