import test from "node:test";
import assert from "node:assert/strict";
import { defaultConfig, parseConfig } from "../src/shared/config";
import {
  appExclusion,
  toolbarEnabled,
  toolbarItems,
  editToolbar,
} from "../src/shared/toolbar";
import {
  toolbarAnchor,
  toolbarPlacement,
  toolbarWindowLayout,
} from "../src/core/toolbar-placement";
test("the toolbar follows a keyboard selection on another monitor and ignores off-screen text bounds", () => {
  const display = { x: -1536, y: -220, width: 1536, height: 864 };
  const mouse = { x: 370, y: 400 },
    word = { x: -1520, y: -207 };
  assert.deepEqual(toolbarAnchor(mouse, word, display), word);
  assert.deepEqual(toolbarAnchor(mouse, { x: -2000, y: -300 }, display), mouse);
  const nearby = { x: -1420, y: -170 };
  assert.deepEqual(toolbarAnchor(nearby, word, display), nearby);
  assert.deepEqual(toolbarAnchor(nearby, word, display, true), word);
  assert.deepEqual(
    toolbarAnchor(mouse, { x: -2000, y: -300 }, display, true),
    mouse,
  );
  for (const anchor of [word, { x: -1, y: 643 }]) {
    const closed = toolbarWindowLayout(anchor, display, 5, 5, "none", false);
    assert.equal(closed.shape, undefined);
    assert.equal(closed.bounds.height, closed.bar.height + 16);
    for (const mode of ["more", "disable"] as const) {
      const open = toolbarWindowLayout(anchor, display, 5, 5, mode, false);
      assert.equal(open.bounds.y + open.bar.y, closed.bounds.y + closed.bar.y);
      assert.equal(open.bounds.x + open.bar.x, closed.bounds.x + closed.bar.x);
    }
  }
});
test("menu expansion stays on the monitor and keeps the toolbar anchored", () => {
  for (const x of [-1920, 0, 1920]) {
    const area = { x, y: -200, width: 1024, height: 768 };
    for (const anchor of [
      { x, y: -200 },
      { x: x + 1020, y: 560 },
    ]) {
      const base = toolbarPlacement(anchor, area, 6, 11, "none");
      for (const mode of ["disable", "more"] as const) {
        const { bounds, bar, popup } = toolbarPlacement(
          anchor,
          area,
          6,
          11,
          mode,
        );
        assert.ok(popup);
        assert.equal(bounds.x + bar.x, base.bounds.x + base.bar.x);
        assert.equal(bounds.y + bar.y, base.bounds.y + base.bar.y);
        assert.ok(
          bounds.x >= x &&
            bounds.x + bounds.width <= x + 1024 &&
            bounds.y >= area.y &&
            bounds.y + bounds.height <= 568,
        );
      }
    }
  }
});
test("toolbar position defaults to the previous placement and flips at screen edges", () => {
  const config = defaultConfig();
  const { toolbarPosition, ...selection } = config.selection;
  assert.equal(
    parseConfig({ ...config, selection }).selection.toolbarPosition,
    "auto",
  );
  assert.throws(() =>
    parseConfig({
      ...config,
      selection: { ...selection, toolbarPosition: "left" },
    }),
  );
  const area = { x: -1200, y: -100, width: 1200, height: 800 };
  for (const position of ["above", "below"] as const) {
    for (const y of [-95, 250, 695]) {
      const anchor = { x: -640, y };
      const up = y === 695 || (position === "above" && y === 250);
      for (const mode of ["none", "more", "disable"] as const) {
        const { bar, bounds } = toolbarWindowLayout(
          anchor,
          area,
          4,
          7,
          mode,
          true,
          position,
        );
        assert.ok(Math.abs(bounds.x + bar.x + bar.width / 2 - anchor.x) <= 1);
        assert.equal(bounds.y + bar.y, up ? y - 56 : y + 24);
        assert.ok(bounds.y >= area.y && bounds.y + bounds.height <= 700);
      }
    }
  }
});
test("application exclusions match Windows process names with or without .exe", () => {
  const config = defaultConfig();
  config.selection.excludedApps = ["  Editor.EXE  ", "writing app", "   "];
  assert.equal(appExclusion(config, "EDITOR", "win32"), "  Editor.EXE  ");
  assert.equal(appExclusion(config, "Editor.exe", "win32"), "  Editor.EXE  ");
  assert.equal(appExclusion(config, "EditorPlus", "win32"), undefined);
  assert.equal(appExclusion(config, "Editor", "darwin"), undefined);
  assert.equal(appExclusion(config, "Editor", "linux"), undefined);
  assert.equal(appExclusion(config, "My Writing App", "darwin"), "writing app");
  assert.equal(appExclusion(config, "Unrelated", "win32"), undefined);
  assert.equal(
    toolbarEnabled(config, "Editor", 0),
    process.platform !== "win32",
  );
  config.selection.excludedApps = ["EDITOR"];
  assert.equal(toolbarEnabled(config, "EditorPlus", 0), false);
});

test("toolbar moves and pins include local speech and preserve disabled actions", () => {
  let c = defaultConfig();
  c.actions[2].enabled = false;
  c = editToolbar(c, {
    type: "move",
    token: "t",
    key: "speech",
    over: "action:dictionary",
  });
  assert.deepEqual(
    toolbarItems(c)
      .slice(0, 3)
      .map((x) => x.key),
    ["action:translate", "action:dictionary", "speech"],
  );
  assert.equal(c.actions[2].id, "sentence");
  c = editToolbar(c, { type: "pin", token: "t", key: "speech", pinned: false });
  assert.equal(c.selection.speechPinned, false);
  c.selection.disabledToolbarApps = ["editor"];
  assert.equal(toolbarEnabled(c, "Editor", 0), false);
  assert.equal(toolbarEnabled(c, "Editor2", 999, 998), false);
  assert.equal(toolbarEnabled(c, "Editor2", 999, 999), true);
});
