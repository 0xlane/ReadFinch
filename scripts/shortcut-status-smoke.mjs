// Run with node --import tsx scripts/shortcut-status-smoke.mjs after npm run build.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { _electron as electron } from "playwright";
import { defaultConfig } from "../src/shared/config.ts";

const dir = path.resolve(".local/shortcut-status-" + Date.now());
await mkdir(dir, { recursive: true });
console.log(dir);
const config = defaultConfig();
config.appearance.language = "zh-CN";
config.selection.automatic = false;
for (const name in config.shortcuts) config.shortcuts[name] = "";
for (const action of config.actions) action.shortcut = "";
await writeFile(path.join(dir, "config.json"), JSON.stringify(config));
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [".", "--data-dir=" + dir, "--settings"],
  env,
});
const main = await app.firstWindow();
main.setDefaultTimeout(7000);
const errors = [];
main.on("pageerror", (error) => errors.push(error.message));
const snapshot = () => main.evaluate(() => window.readfinch.call("snapshot"));
const field = (name) => main.getByLabel(name + "快捷键", { exact: true });
async function record(name, keys) {
  await field(name).click();
  await main.getByText("按组合键 · Esc 取消 · Backspace 清空").waitFor();
  await field(name).press(keys);
}
try {
  await main.locator(".settings-content").waitFor();
  // Reserve two keys in the isolated Electron process before the registry tries
  // to use them. Only take keys the OS reports as available to this process.
  const [inputKey, actionKey, freeKey] = await app.evaluate(
    ({ globalShortcut }) => {
      const keys = [];
      for (let n = 12; n >= 1 && keys.length < 3; n--) {
        const key = "Control+Alt+Shift+F" + n;
        if (globalShortcut.register(key, () => {})) keys.push(key);
      }
      if (keys.length !== 3) throw Error("Need three unused test combinations");
      globalShortcut.unregister(keys[2]);
      return keys;
    },
  );
  await main.evaluate(
    async ([inputKey, actionKey]) => {
      const { config, revision } = await window.readfinch.call("snapshot");
      config.shortcuts.input = inputKey;
      config.actions.find((a) => a.id === "translate").shortcut = actionKey;
      await window.readfinch.call("saveConfig", { config, revision });
    },
    [inputKey, actionKey],
  );
  await main.getByRole("button", { name: "快捷键", exact: true }).click();
  await main.getByText("已保存 · 2 个快捷键未生效", { exact: true }).waitFor();
  for (const label of ["输入翻译", "翻译"]) {
    const input = field(label);
    assert.equal(await input.getAttribute("aria-invalid"), "true");
    assert.ok(
      await input.evaluate((el) => {
        const hint = document.getElementById(
          el.getAttribute("aria-describedby"),
        );
        return (
          hint &&
          el.closest(".shortcut-row").contains(hint) &&
          hint.textContent.includes("占用")
        );
      }),
    );
  }
  await main.screenshot({ path: path.join(dir, "conflict.png") });
  await record("输入翻译", "Escape");
  assert.equal(await field("输入翻译").getAttribute("aria-invalid"), "true");
  await record("输入翻译", freeKey);
  await main.getByText("已保存 · 1 个快捷键未生效", { exact: true }).waitFor();
  await main.waitForFunction(
    async (key) =>
      (await window.readfinch.call("snapshot")).config.shortcuts.input === key,
    freeKey,
  );
  assert.equal(await field("输入翻译").getAttribute("aria-invalid"), null);
  assert.equal(await field("翻译").getAttribute("aria-invalid"), "true");
  assert.equal(
    await app.evaluate(
      ({ globalShortcut }, key) => globalShortcut.isRegistered(key),
      freeKey,
    ),
    true,
  );
  await record("翻译", "Backspace");
  await main.waitForFunction(
    async () =>
      (await window.readfinch.call("snapshot")).shortcutErrors.length === 0,
  );
  await main.locator(".autosave-state").filter({ hasText: "已保存" }).waitFor();
  assert.equal(await main.locator(".shortcut-row [role=alert]").count(), 0);
  assert.equal(
    (await snapshot()).config.actions.find((a) => a.id === "translate")
      .shortcut,
    "",
  );
  console.log(
    "Both occupied shortcuts are flagged inline. Escape keeps the warning. Rebinding or clearing resolves it",
  );
  await record("读取剪贴板", inputKey);
  await main.getByText("已保存 · 1 个快捷键未生效", { exact: true }).waitFor();
  await record("翻译", actionKey);
  await main.getByText("已保存 · 2 个快捷键未生效", { exact: true }).waitFor();
  const saved = await snapshot();
  const retry = main.getByRole("button", { name: "重试注册", exact: true });
  const release = (key) =>
    app.evaluate(
      ({ globalShortcut }, key) => globalShortcut.unregister(key),
      key,
    );
  await release(inputKey);
  await retry.click();
  await main.getByText(/仍有快捷键未生效/).waitFor();
  assert.equal(await field("读取剪贴板").getAttribute("aria-invalid"), null);
  assert.equal(await field("翻译").getAttribute("aria-invalid"), "true");
  await release(actionKey);
  await retry.click();
  await main.getByText("快捷键已全部生效。").waitFor();
  assert.equal(await retry.count(), 0);
  const recovered = await snapshot();
  assert.equal(recovered.revision, saved.revision);
  assert.deepEqual(recovered.config, saved.config);
  assert.deepEqual(recovered.shortcutErrors, []);
  assert.ok(
    await app.evaluate(
      ({ globalShortcut }, keys) =>
        keys.every((key) => globalShortcut.isRegistered(key)),
      [inputKey, actionKey, freeKey],
    ),
  );
  console.log(
    "Retry restores newly available shortcuts without rewriting configuration",
  );
  for (const [name, key] of [
    ["翻译", freeKey],
    ["输入翻译", actionKey],
  ]) {
    const previous = await field(name).inputValue();
    await record(name, key);
    const conflict = main.locator(".shortcut-row [role=alert]");
    await conflict.filter({ hasText: /快捷键冲突，已保留原设置。/ }).waitFor();
    assert.ok((await conflict.innerText()).includes(key.split("+").at(-1)));
    assert.equal(await field(name).getAttribute("aria-invalid"), null);
    await main.getByText("快捷键未更改", { exact: true }).waitFor();
    assert.equal(await field(name).inputValue(), previous);
    assert.equal((await snapshot()).revision, recovered.revision);
    assert.equal(await main.getByText("待完善", { exact: true }).count(), 0);
  }
  await main.screenshot({ path: path.join(dir, "duplicate.png") });
  await record("读取剪贴板", "Backspace");
  await main.waitForFunction(
    async () =>
      (await window.readfinch.call("snapshot")).config.shortcuts.clipboard ===
      "",
  );
  assert.equal(await main.locator(".shortcut-row [role=alert]").count(), 0);
  assert.equal((await snapshot()).config.shortcuts.input, freeKey);
  assert.equal(
    (await snapshot()).config.actions.find((a) => a.id === "translate")
      .shortcut,
    actionKey,
  );
  assert.deepEqual(errors, []);
  console.log(
    "Duplicate bindings retain the old key without blocking other settings from saving",
  );
} catch (error) {
  console.error(
    (await snapshot()).shortcutErrors,
    await main.locator(".shortcuts-page").innerText(),
  );
  await main.screenshot({ path: path.join(dir, "failure.png") });
  throw error;
} finally {
  await app.close();
}
