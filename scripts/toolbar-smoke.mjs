import { _electron as electron } from "playwright";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";

const dir = path.resolve(".local/toolbar-" + Date.now()),
  output = process.argv.includes("--verify-only")
    ? dir
    : "docs/screenshots/current";
await mkdir(dir, { recursive: true });
await mkdir(output, { recursive: true });
const env = { ...process.env, READFINCH_TEST_HOOKS: "1" };
delete env.ELECTRON_RUN_AS_NODE;
let app, main, pill, popup;
const checks = [];
const check = (s) => {
  checks.push(s);
  console.log(s);
};
async function launch() {
  app = await electron.launch({
    args: [
      ".",
      "--settings",
      "--data-dir=" + dir,
      ...process.argv
        .slice(2)
        .filter((arg) => arg.startsWith("--force-device-scale-factor=")),
    ],
    env,
  });
  main = await app.firstWindow();
  main.setDefaultTimeout(7000);
  await main.locator("main h1").waitFor();
}
const call = (m, arg) =>
  main.evaluate(([m, arg]) => window.readfinch.call(m, arg), [m, arg]);
const state = () => call("snapshot");
const visible = () =>
  app.evaluate(
    ({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((w) => w.webContents.getURL().includes("mode=pill"))
        ?.isVisible() ?? false,
  );
async function until(predicate, label) {
  for (let i = 0; i < 80; i++) {
    if (await predicate()) return;
    await new Promise((r) => setTimeout(r, 75));
  }
  throw Error("Timed out: " + label);
}
let seq = 0;
async function select(name = "Reader") {
  await app.evaluate(
    ({ screen }, a) => {
      const area = screen.getPrimaryDisplay().workArea;
      const anchor = {
        x: area.x + Math.round(area.width * 0.4),
        y: area.y + Math.round(area.height * 0.38),
      };
      globalThis.__readfinchTest.pointer(anchor);
      globalThis.__readfinchTest.select(a, anchor);
    },
    {
      app: name,
      token: "s" + ++seq,
      text: "A selected sentence.",
      x: 200,
      y: 200,
      canReplace: false,
    },
  );
}
const button = (page, name) => page.getByRole("button", { name, exact: true });
async function pointerAt(page, x, y) {
  const nativeWindow = await app.browserWindow(page);
  const frame = await nativeWindow.evaluate((w) => w.getBounds());
  await app.evaluate((_, point) => globalThis.__readfinchTest.pointer(point), {
    x: frame.x + x,
    y: frame.y + y,
  });
}
async function hover(locator) {
  const box = await locator.boundingBox();
  await pointerAt(
    locator.page(),
    box.x + box.width / 2,
    box.y + box.height / 2,
  );
  await locator.hover();
}
async function click(locator) {
  const box = await locator.boundingBox();
  await pointerAt(
    locator.page(),
    box.x + box.width / 2,
    box.y + box.height / 2,
  );
  await locator.click();
}
async function move(x, y, options, page = popup) {
  await pointerAt(page, x, y);
  await page.mouse.move(x, y, options);
}

async function checkToolbarSpeech() {
  // Keep playback inside the isolated fixture and control every transition.
  await pill.evaluate(() => {
    window.SpeechSynthesisUtterance = class {};
    window.speechSynthesis.getVoices = () => [];
    window.speechSynthesis.speak = (utterance) => {
      window.currentReading = utterance;
    };
    window.speechSynthesis.cancel = () => {
      window.currentReading = null;
    };
  });
  await click(button(popup, "朗读"));
  for (const page of [popup, pill]) {
    const stop = button(page, "停止朗读");
    await stop.waitFor();
    assert.equal(await stop.getAttribute("aria-busy"), "true");
    assert.equal(await stop.getAttribute("title"), "正在准备音频，点击停止");
  }
  await pill.evaluate(() => {
    window.speechSynthesis.getVoices = () => [
      {
        voiceURI: "test:reader",
        name: "Test",
        default: true,
        localService: true,
        lang: "en-US",
      },
    ];
    window.speechSynthesis.dispatchEvent(new Event("voiceschanged"));
  });
  await until(
    async () =>
      (await button(popup, "停止朗读").getAttribute("aria-busy")) === "false",
    "playback started",
  );
  await pill.evaluate(() => window.currentReading.onerror(new Event("error")));
  for (const page of [popup, pill]) {
    const retry = button(page, "重试朗读");
    await retry.waitFor();
    assert.equal(await retry.getAttribute("aria-pressed"), "false");
    assert.equal(
      await retry.getAttribute("aria-description"),
      "系统语音播放失败，请更换音色重试。",
    );
    assert.equal(
      await retry.getAttribute("title"),
      await retry.getAttribute("aria-description"),
    );
  }
  await click(button(popup, "重试朗读"));
  await button(pill, "停止朗读").waitFor();
  await click(button(popup, "停止朗读"));
  await button(pill, "朗读").waitFor();
  assert.equal(
    await button(popup, "朗读").getAttribute("aria-description"),
    null,
  );
  check(
    "Both toolbar surfaces share voice preparation, playback errors, retry and stop",
  );
}

async function checkLongMenu() {
  const { config, revision } = await state();
  const template = config.actions.find((a) => a.id === "dictionary");
  config.actions.push(
    ...Array.from({ length: 10 }, (_, i) => ({
      ...template,
      id: "test-command-" + i,
      name:
        i === 7 || i === 8
          ? "Translate this full passage into " +
            (i === 7 ? "English" : "Korean")
          : "Test " + i,
      pinned: false,
      shortcut: "",
    })),
  );
  await call("saveConfig", { config, revision });
  await select();
  const more = button(pill, "更多指令");
  const scroll = popup.locator(".toolbar-scroll");
  const grip = button(popup, "调整顺序 朗读");
  const index = async () => (await state()).config.selection.speechIndex;
  const last = config.actions.filter((a) => a.enabled).length;
  await hover(more);
  await scroll.waitFor();
  const menuWindow = await app.browserWindow(popup);
  await until(
    () => menuWindow.evaluate((win) => win.isVisible()),
    "long menu shown",
  );
  for (const language of ["English", "Korean"]) {
    const name = "Translate this full passage into " + language;
    const command = button(popup, name);
    assert.equal(await command.getAttribute("title"), name);
    const label = command.locator(".toolbar-label");
    await until(
      async () => (await label.getAttribute("data-tail")) === language,
      "distinct long command endings",
    );
    assert.equal(await label.textContent(), name);
  }
  check(
    "Commands with a common prefix keep their distinguishing suffix and full tooltip",
  );
  assert.equal(
    await menuWindow.evaluate((win) => win.isFocused()),
    false,
    "hover must not take keyboard focus",
  );
  await click(more);
  await scroll.waitFor({ state: "hidden" });
  await click(more);
  await scroll.waitFor();
  await until(
    () => menuWindow.evaluate((win) => win.isFocused()),
    "menu activated",
  );
  async function navigate(key, label) {
    await popup.keyboard.press(key);
    assert.equal(
      await popup.evaluate(() => document.activeElement.ariaLabel),
      label,
    );
  }
  await navigate("Tab", "翻译");
  await navigate("ArrowDown", "朗读");
  await navigate("ArrowRight", "固定 朗读");
  await navigate("End", "固定 Test 9");
  const pinned = async () => (await state()).config.actions.at(-1).pinned;
  await popup.keyboard.down("Enter");
  await until(pinned, "pin the last command");
  await popup.keyboard.down("Enter");
  await popup.keyboard.up("Enter");
  await popup.waitForTimeout(150);
  assert.equal(await pinned(), true, "holding Enter should only pin once");
  await navigate("ArrowLeft", "Test 9");
  await navigate("ArrowDown", "翻译");
  await navigate("ArrowUp", "Test 9");
  await navigate("Home", "翻译");
  await navigate("ArrowLeft", "调整顺序 翻译");
  await navigate("ArrowRight", "翻译");
  assert.equal(await index(), config.selection.speechIndex);
  check(
    "A click enables keyboard navigation between commands and pins without reordering on entry",
  );
  await hover(grip);
  async function dragToEdge(end) {
    const b = await scroll.boundingBox();
    const g = await grip.boundingBox();
    const center = g.y + g.height / 2;
    assert.ok(
      center > b.y && center < b.y + b.height,
      "the moved grip should stay in view",
    );
    await move(g.x + g.width / 2, center);
    await popup.mouse.down();
    await move(b.x + 16, b.y + (end ? b.height - 5 : 5), { steps: 5 });
    const row = popup.locator(".toolbar-row");
    const target = end ? row.last() : row.first();
    await until(
      async () =>
        scroll.evaluate(
          (el, down) =>
            down
              ? el.scrollTop >= el.scrollHeight - el.clientHeight - 1
              : el.scrollTop === 0,
          end,
        ),
      "edge scrolling",
    );
    await until(
      async () => (await target.getAttribute("data-over")) === "true",
      "drag across long menu",
    );
    await popup.mouse.up();
  }
  await dragToEdge(true);
  await until(async () => (await index()) === last, "move to end");
  await until(
    async () =>
      await grip.evaluate((el) => !el.parentElement.nextElementSibling),
    "last grip rendered",
  );
  await dragToEdge(false);
  await until(async () => (await index()) === 0, "move to beginning");
  check(
    "Holding a grip at either edge scrolls past the first five actions and drops on the indicated row",
  );
  await until(
    () => grip.evaluate((el) => !el.parentElement.previousElementSibling),
    "first grip rendered",
  );
  await grip.focus();
  for (let n = 0; n < 9; n++) await popup.keyboard.press("ArrowDown");
  await until(async () => (await index()) === 9, "all nine steps saved");
  const visibleGrip = () =>
    grip.evaluate((el) => {
      const bounds = el.closest(".toolbar-scroll").getBoundingClientRect();
      const row = el.getBoundingClientRect();
      return (
        el === document.activeElement &&
        row.top >= bounds.top &&
        row.bottom <= bounds.bottom
      );
    });
  await until(visibleGrip, "focus follows the grip past the fold");
  for (let n = 0; n < 9; n++) await popup.keyboard.press("ArrowUp");
  await until(async () => (await index()) === 0, "all reverse steps saved");
  await until(visibleGrip, "focus follows the grip back up");
  check(
    "Rapid arrow presses reorder by one step each and keep the focused grip in view",
  );
}

async function disable() {
  await hover(pill.locator(".selection-toolbar"));
  await click(button(pill, "关闭划词工具栏"));
  await button(popup, "全局禁用").waitFor();
}
async function shot(name) {
  await pill.waitForTimeout(140);
  await pill.screenshot({
    omitBackground: true,
    path: output + "/" + name + ".png",
  });
  if (popup && (await popup.locator(".toolbar-menu").count()))
    await popup.screenshot({
      omitBackground: true,
      path: output + "/" + name + "-menu.png",
    });
}
try {
  await launch();
  const s = await state();
  s.config.appearance.language = "zh-CN";
  await call("saveConfig", { config: s.config, revision: s.revision });
  await call("setTheme", { theme: "light" });
  await select();
  await until(
    () => app.windows().some((w) => w.url().includes("mode=pill")),
    "toolbar window",
  );
  pill = app.windows().find((w) => w.url().includes("mode=pill"));
  pill.setDefaultTimeout(7000);
  await until(
    () => app.windows().some((w) => w.url().includes("mode=toolbar-menu")),
    "prewarmed menu window",
  );
  popup = app.windows().find((w) => w.url().includes("mode=toolbar-menu"));
  popup.setDefaultTimeout(7000);
  await button(pill, "更多指令").waitFor();
  await shot("toolbar-light");
  const frame = () =>
    app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((w) => w.webContents.getURL().includes("mode=pill"))
        .getBounds(),
    );
  const beforeHover = await frame(),
    barBefore = await pill.locator(".selection-toolbar").boundingBox();
  if (process.platform === "darwin") {
    await until(visible, "native macOS toolbar");
    const properties = await app.evaluate(({ BrowserWindow }) => {
      const toolbar = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().includes("mode=pill"),
      );
      return [
        toolbar.isFocused(),
        toolbar.isFocusable(),
        toolbar.isVisibleOnAllWorkspaces(),
      ];
    });
    assert.deepEqual(properties, [false, false, true]);
    check(
      "macOS shows the toolbar across Spaces without taking keyboard focus",
    );
  }
  async function checkWindowsPixels() {
    if (process.platform !== "win32") return;
    const handle = await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((w) => w.webContents.getURL().includes("mode=pill"))
        .getNativeWindowHandle()
        .readBigUInt64LE()
        .toString(),
    );
    const rect = await pill.getByRole("toolbar").evaluate((el) => {
      const b = el.getBoundingClientRect();
      return [
        b.x / innerWidth,
        b.y / innerHeight,
        b.width / innerWidth,
        b.height / innerHeight,
      ].map(String);
    });
    execFileSync(path.join(dir, "ToolbarHitTest.exe"), [handle, ...rect], {
      windowsHide: true,
    });
  }
  if (process.platform === "win32") {
    execFileSync(
      path.join(
        process.env.WINDIR,
        "Microsoft.NET/Framework64/v4.0.30319/csc.exe",
      ),
      [
        "/nologo",
        "/r:System.Drawing.dll",
        "/out:" + path.join(dir, "ToolbarHitTest.exe"),
        path.resolve("tests/fixtures/ToolbarHitTest.cs"),
      ],
      { windowsHide: true, stdio: "inherit" },
    );
    await checkWindowsPixels();
  }
  await popup.evaluate(() => {
    window.menuShows = 0;
    new MutationObserver((changes) => {
      for (const change of changes)
        for (const added of change.addedNodes)
          if (added.nodeType === 1 && added.matches(".toolbar-menu"))
            window.menuShows++;
    }).observe(document.body, { childList: true, subtree: true });
  });
  await hover(button(pill, "更多指令"));
  await popup.locator(".toolbar-menu").waitFor();
  await hover(popup.locator(".toolbar-row").first());
  await pill.waitForTimeout(350);
  assert.equal(await popup.evaluate(() => window.menuShows), 1);
  const afterHover = await frame();
  const barAfter = await pill.locator(".selection-toolbar").boundingBox();
  await checkWindowsPixels();
  for (const axis of ["x", "y"]) {
    assert.ok(
      Math.abs(
        beforeHover[axis] + barBefore[axis] - afterHover[axis] - barAfter[axis],
      ) <= 1,
      "Menu displaced the icon strip on screen",
    );
  }
  assert.deepEqual(
    await frame(),
    beforeHover,
    "menu opening must not resize or move the strip window",
  );
  assert.deepEqual(
    await pill.locator(".selection-toolbar").boundingBox(),
    barBefore,
  );
  check(
    "Hover opens the menu once and crossing into the rows keeps the icon strip stationary on screen",
  );
  const more = button(pill, "更多指令");
  const menu = popup.locator(".toolbar-menu:not(.disable-menu)");
  async function leaveMore() {
    await move(-40, -40, undefined, pill);
    await menu.waitFor({ state: "hidden" });
    assert.equal(await visible(), true, "only the expanded menu should close");
    assert.equal(await more.getAttribute("aria-expanded"), "false");
  }
  async function hoverMore() {
    await hover(more);
    await menu.waitFor();
    const menuWindow = await app.browserWindow(popup);
    await until(
      () => menuWindow.evaluate((win) => win.isVisible()),
      "visible command menu",
    );
  }
  await leaveMore();
  await hoverMore();
  await click(more);
  await menu.waitFor({ state: "hidden" });
  await pill.waitForTimeout(350);
  assert.equal(
    await menu.count(),
    0,
    "click-closing must not immediately reopen under the pointer",
  );
  await click(more);
  await menu.waitFor();
  await leaveMore();
  await hoverMore();
  await hover(
    pill
      .getByRole("toolbar")
      .getByRole("button", { name: "翻译", exact: true }),
  );
  await menu.waitFor({ state: "hidden" });
  check(
    "More closes on pointer exit or a click after hover expansion; click-opened menus also auto-close, and hovering another toolbar action closes More",
  );
  await hoverMore();
  const rows = popup.locator(".toolbar-row");
  assert.equal(
    await rows.count(),
    s.config.actions.filter((a) => a.enabled).length + 1,
  );
  assert.ok(!app.windows().some((w) => w.url().includes("mode=panel")));
  for (const theme of ["light", "dark"]) {
    await call("setTheme", { theme });
    await pill.waitForFunction(
      (v) => document.documentElement.dataset.theme === v,
      theme,
    );
    await shot("toolbar-more-" + theme);
  }
  await click(button(popup, "固定 词典"));
  await until(
    async () =>
      (await state()).config.actions.find((a) => a.id === "dictionary")
        .pinned === false,
    "unpin",
  );
  assert.equal(
    await pill
      .getByRole("toolbar")
      .getByRole("button", { name: "词典", exact: true })
      .count(),
    0,
  );
  await click(button(popup, "固定 词典"));
  await until(
    async () =>
      (await state()).config.actions.find((a) => a.id === "dictionary").pinned,
    "repin",
  );
  const grip = button(popup, "调整顺序 朗读");
  await grip.focus();
  await grip.press("ArrowDown");
  await until(
    async () => (await state()).config.selection.speechIndex === 2,
    "reorder",
  );
  const from = await grip.boundingBox(),
    to = await button(popup, "调整顺序 词典").boundingBox();
  await move(from.x + from.width / 2, from.y + from.height / 2);
  await popup.mouse.down();
  await move(to.x + to.width / 2, to.y + to.height / 2, {
    steps: 6,
  });
  await popup.mouse.up();
  await until(
    async () => (await state()).config.selection.speechIndex === 1,
    "pointer reorder",
  );
  const dragStart = await grip.boundingBox();
  await move(
    dragStart.x + dragStart.width / 2,
    dragStart.y + dragStart.height / 2,
  );
  await popup.mouse.down();
  await move(1, 1, { steps: 4 });
  await pill.waitForTimeout(300);
  assert.equal(
    await menu.isVisible(),
    true,
    "an active drag must not be interrupted by hover dismissal",
  );
  await popup.mouse.up();
  await menu.waitFor({ state: "hidden" });
  await hoverMore();
  await leaveMore();
  await hoverMore();
  check(
    "Pinning and sorting do not leave the menu permanently open; an active drag stays open and an outside drop closes it",
  );
  await checkToolbarSpeech();
  await click(
    rows
      .filter({ has: popup.locator('[aria-label="调整顺序 翻译"]') })
      .getByRole("button", { name: "翻译", exact: true }),
  );
  await until(
    () => app.windows().some((w) => w.url().includes("mode=panel")),
    "result window",
  );
  const panel = app.windows().find((w) => w.url().includes("mode=panel"));
  const session = await panel.evaluate(() =>
    window.readfinch.call("interactionGet"),
  );
  assert.equal(session.text, "A selected sentence.");
  assert.equal(session.actionId, "translate");
  check(
    "More opens in the selection toolbar, preserves the selection, and pins and ordering update the strip",
  );
  await select();
  await shot("toolbar-dark");
  await hoverMore();
  await click(button(popup, "添加自定义 AI 指令"));
  await main
    .getByRole("heading", { name: "自定义 AI 指令", exact: true })
    .waitFor();
  await main
    .getByRole("dialog", { name: "添加指令" })
    .getByRole("button", { name: "空白", exact: true })
    .click();
  await until(
    async () => (await state()).config.actions.some((a) => a.name === "新指令"),
    "toolbar creates inline command",
  );
  await select();
  await disable();
  for (const theme of ["light", "dark"]) {
    await call("setTheme", { theme });
    await pill.waitForFunction(
      (v) => document.documentElement.dataset.theme === v,
      theme,
    );
    await shot("toolbar-disable-" + theme);
  }
  await click(button(popup, "在当前应用中禁用"));
  await until(async () => !(await visible()), "hide app");
  await select("READER");
  assert.equal(await visible(), false);
  await select("Reader Pro");
  await until(visible, "different app");
  await disable();
  await popup
    .locator(".disable-menu")
    .getByRole("button", { name: "设置", exact: true })
    .click();
  await button(main, "重新启用 Reader").click();
  await until(
    async () => !(await state()).config.selection.disabledToolbarApps.length,
    "reenable reader",
  );
  await select("Reader");
  await disable();
  await click(button(popup, "全局禁用"));
  await until(
    async () => !(await state()).config.selection.automatic,
    "global disable",
  );
  await select("Another app");
  assert.equal(await visible(), false);
  await main
    .getByRole("switch", { name: "自动显示划词工具栏", exact: true })
    .click();
  await until(
    async () => (await state()).config.selection.automatic,
    "resume globally",
  );
  await checkLongMenu();
  await select();
  await disable();
  await click(button(popup, "禁用 1 小时"));
  await until(
    async () => (await state()).toolbarPausedUntil > Date.now() + 3500000,
    "timed pause",
  );
  const paused = (await state()).toolbarPausedUntil;
  await app.close();
  app = null;
  await launch();
  assert.equal((await state()).toolbarPausedUntil, paused);
  await select();
  assert.equal(await visible(), false);
  await button(main, "立即恢复").click();
  await until(
    async () => (await state()).toolbarPausedUntil === 0,
    "resume temporary pause",
  );
  await select();
  await until(visible, "toolbar resumed");
  check(
    "New action editor, per-app and global disable, and a one-hour pause that survives restart and can be resumed from Settings",
  );
  await writeFile(
    process.argv.includes("--verify-only")
      ? path.join(dir, "report.json")
      : "docs/toolbar-verification.json",
    JSON.stringify(
      {
        checks,
        scope:
          "Real Electron windows with development selection events, a screen-coordinate test cursor, and an isolated profile; native CGEvent coverage is recorded separately",
      },
      null,
      2,
    ),
  );
} finally {
  await app?.close();
}
