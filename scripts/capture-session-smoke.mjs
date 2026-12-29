// Run with node --import tsx scripts/capture-session-smoke.mjs after npm run build.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { _electron as electron } from "playwright";
import { defaultConfig } from "../src/shared/config.ts";

if (
  process.platform === "linux" &&
  (process.env.XDG_SESSION_TYPE === "wayland" || process.env.WAYLAND_DISPLAY)
) {
  console.log(
    "Skipping the desktopCapturer test on the system portal capture path.",
  );
  process.exit(0);
}

const dir = path.resolve(".local/capture-session-" + Date.now());
await mkdir(dir, { recursive: true });
console.log(dir);
const errors = [];
let requests = 0,
  aborted = 0,
  finish;
const server = createServer(async (req, res) => {
  for await (const _ of req) {
    /* Consume the request before streaming. */
  }
  const frame = (content) =>
    `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
  res.writeHead(200, { "content-type": "text/event-stream" });
  res.on("close", () => {
    if (!res.writableEnded) aborted++;
  });
  res.write(frame("Reply " + ++requests));
  finish = () => res.end(frame(" complete") + "data: [DONE]\n\n");
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const config = defaultConfig();
config.appearance.language = "zh-CN";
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
  model: "gpt-4o",
  modelKind: "vision",
  endpoint: "http://127.0.0.1:" + server.address().port + "/v1",
  requiresKey: false,
});
config.defaults.ocrProfileId = config.providers[0].id;
await writeFile(path.join(dir, "config.json"), JSON.stringify(config));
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
  const native = await app.browserWindow(panel);
  const settings = await app.browserWindow(main);
  const until = async (condition, message) => {
    for (let i = 0; i < 90; i++) {
      if (await condition()) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.fail(message);
  };
  const session = () =>
    panel.evaluate(() => window.readfinch.call("interactionGet"));
  await app.evaluate(
    ({ desktopCapturer, app, nativeImage, screen, systemPreferences }) => {
      if (process.platform === "darwin")
        systemPreferences.getMediaAccessStatus = () => "granted";
      const synthetic = async () => {
        if (globalThis.failCapture) throw Error("Synthetic capture failure");
        const width = 900,
          height = 630;
        const bitmap = Buffer.alloc(width * height * 4, 0xfa);
        const thumbnail = nativeImage.createFromBitmap(bitmap, {
          width,
          height,
        });
        if (thumbnail.isEmpty()) throw Error("Synthetic image was empty");
        app.once("browser-window-created", (_event, w) => {
          // Exercise capture IPC on the synthetic image without displaying a fullscreen window.
          w.show = () => {};
          w.focus = () => {};
          w.webContents.setBackgroundThrottling(false);
        });
        return [
          {
            display_id: String(
              screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id,
            ),
            thumbnail,
          },
        ];
      };
      desktopCapturer.getSources = synthetic;
      if (desktopCapturer.getSources !== synthetic)
        throw Error("Cannot isolate capture");
    },
  );
  const begin = () => panel.evaluate(() => window.readfinch.call("capture"));
  const failCapture = async (page) => {
    await app.evaluate(() => {
      globalThis.failCapture = true;
    });
    try {
      await page.evaluate(() => window.readfinch.call("capture"));
    } finally {
      await app.evaluate(() => {
        globalThis.failCapture = false;
      });
    }
    const notice = page
      .getByRole("alert")
      .filter({ hasText: "截图失败。Synthetic capture failure" });
    await notice.waitFor({ timeout: 5000 });
    return notice;
  };
  const capture = async (trigger = begin) => {
    await trigger();
    const match = (w) => !w.isClosed() && w.url().includes("mode=capture");
    const overlay =
      app.windows().find(match) ??
      (await app.waitForEvent("window", { predicate: match, timeout: 6200 }));
    await overlay.waitForFunction(
      () => document.querySelector(".capture-overlay > img")?.complete,
      undefined,
      { timeout: 5200 },
    );
    assert.equal(
      (await overlay.evaluate(() => window.readfinch.call("captureData")))
        .width,
      900,
    );
    return overlay;
  };
  const cancel = async (overlay) => {
    const close = overlay.waitForEvent("close", { timeout: 6000 });
    await overlay.keyboard.press("Escape").catch((e) => {
      if (!overlay.isClosed()) throw e;
    });
    await close;
    await until(
      () => native.evaluate((win) => win.isVisible()),
      "Result panel should return",
    );
  };

  await panel.waitForFunction(() =>
    document.activeElement?.classList.contains("source-editor"),
  );
  await source.fill("Please keep this draft.");
  await source.evaluate((el) => el.setSelectionRange(7, 11, "backward"));
  const initial = (await session()).id;
  if (process.platform !== "darwin") {
    // No visible initiating window, as when using the global shortcut
    // after switching away from a draft. macOS also checks key-window state.
    await settings.evaluate((win) => win.hide());
    await native.evaluate((win) => win.emit("blur"));
    await until(
      async () => !(await native.evaluate((win) => win.isVisible())),
      "Draft should auto-hide",
    );
    const hiddenWarning = await failCapture(panel);
    assert.ok(await native.evaluate((win) => win.isVisible()));
    assert.equal((await session()).id, initial);
    assert.equal(await source.inputValue(), "Please keep this draft.");
    assert.deepEqual(
      await source.evaluate((el) => [
        el.selectionStart,
        el.selectionEnd,
        el.selectionDirection,
      ]),
      [7, 11, "backward"],
    );
    assert.equal(requests, 0);
    await hiddenWarning.getByRole("button", { name: "重试截图" }).waitFor();
    await hiddenWarning.getByRole("button", { name: "关闭通知" }).click();
    await hiddenWarning.waitFor({ state: "hidden" });
    await settings.evaluate((win) => win.showInactive());
    console.log(
      "Capture failure brings back an auto-hidden draft with its selection",
    );
  }
  const warning = await failCapture(panel);
  assert.equal((await session()).id, initial);
  assert.equal(await source.inputValue(), "Please keep this draft.");
  assert.ok(await settings.evaluate((win) => win.isVisible()));
  const retry = await capture(() => button("重试截图").click());
  await begin();
  assert.equal(
    app.windows().filter((w) => w.url().includes("mode=capture")).length,
    1,
  );
  await cancel(retry);
  await warning.waitFor({ state: "hidden" });
  assert.ok(await settings.evaluate((win) => win.isVisible()));
  assert.ok(
    await source.evaluate((el) => document.activeElement === el),
    "Retrying a capture should return the keyboard to the draft",
  );
  assert.equal((await session()).id, initial);
  assert.equal(await source.inputValue(), "Please keep this draft.");
  assert.deepEqual(
    await source.evaluate((el) => [
      el.selectionStart,
      el.selectionEnd,
      el.selectionDirection,
    ]),
    [7, 11, "backward"],
  );
  assert.equal(requests, 0);

  await source.press("Enter");
  await panel.getByText("Reply 1", { exact: true }).waitFor();
  const streamWarning = await failCapture(panel);
  await streamWarning.getByRole("button", { name: "关闭通知" }).click();
  await streamWarning.waitFor({ state: "hidden" });
  await cancel(await capture());
  assert.equal(aborted, 0, "Dismissing a capture must leave the stream open");
  await button("停止").waitFor();
  const overlay = await capture();
  finish();
  await panel
    .getByText("Reply 1 complete", { exact: true })
    .waitFor({ state: "attached" });
  await cancel(overlay);
  await button("重新生成").waitFor();
  assert.equal((await session()).id, initial);
  assert.equal(requests, 1);
  assert.equal(aborted, 0);
  console.log(
    "Escape restores the selection and preserves both pending and completed translations.",
  );

  await button("重新生成").click();
  await panel.getByText("Reply 2", { exact: true }).waitFor();
  const crop = await capture();
  assert.equal(aborted, 0);
  await crop.evaluate(() => {
    window.addEventListener(
      "pointerdown",
      (e) => {
        window.dragId = e.pointerId;
      },
      true,
    );
  });
  const drag = async () => {
    await crop.mouse.move(40, 70);
    await crop.mouse.down();
    await crop.mouse.move(260, 190);
  };
  const selection = crop.locator(".crop-selection");
  await drag();
  const original = await selection.boundingBox();
  assert.ok(original);
  for (const type of ["pointermove", "pointercancel", "pointerup"]) {
    await crop.locator(".capture-overlay").dispatchEvent(type, {
      pointerType: "touch",
      isPrimary: false,
      pointerId: 42,
      button: 0,
      clientX: 450,
      clientY: 300,
      bubbles: true,
    });
    assert.deepEqual(
      await selection.boundingBox(),
      original,
      "A second pointer cannot change or submit the crop",
    );
  }
  await crop.evaluate(() =>
    document
      .querySelector(".capture-overlay")
      .releasePointerCapture(window.dragId),
  );
  await crop.mouse.move(275, 210);
  await selection.waitFor({ state: "detached", timeout: 2000 });
  await crop.mouse.up();
  await drag();
  await crop.evaluate(() => window.dispatchEvent(new Event("blur")));
  await selection.waitFor({ state: "detached", timeout: 2000 });
  await crop.mouse.up();
  assert.equal(aborted, 0);
  console.log(
    "Stray pointer events are ignored and interrupted drags reset without accepting a crop.",
  );
  await drag();
  const closed = crop.waitForEvent("close", { timeout: 6000 });
  await crop.mouse.up().catch((e) => {
    if (!crop.isClosed()) throw e;
  });
  await closed;
  await button("识别文字").waitFor();
  await until(
    () => aborted === 1,
    "Accepting a new crop must stop the replaced translation",
  );
  assert.equal((await session()).source, "capture");
  assert.notEqual((await session()).id, initial);
  assert.equal(requests, 2, "A cloud OCR preview must wait for confirmation");
  console.log(
    "A confirmed crop replaces the unpinned translation only when the preview is ready.",
  );
  await panel.evaluate(() =>
    window.readfinch.call("window", { command: "dismiss" }),
  );
  await main.evaluate(() =>
    window.readfinch.call("settingsOpen", { tab: "ocr" }),
  );
  const settingsWarning = await failCapture(main);
  assert.ok(await settings.evaluate((win) => win.isVisible()));
  assert.ok(!(await native.evaluate((win) => win.isVisible())));
  await settingsWarning.getByRole("button", { name: "关闭通知" }).click();
  await settingsWarning.waitFor({ state: "hidden" });
  assert.equal(requests, 2);
  console.log(
    "Capture failures leave drafts, live requests and settings intact with retry and dismissal in place.",
  );
  assert.deepEqual(errors, []);
} catch (error) {
  if (panel && !panel.isClosed()) {
    console.error({
      errors,
      requests,
      text: await panel.locator("body").innerText(),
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
