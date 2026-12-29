import test from "node:test";
import assert from "node:assert/strict";
import { createToolbarEditor } from "../src/core/toolbar-edits";
import { defaultConfig, type Config } from "../src/shared/config";
import { toolbarItems } from "../src/shared/toolbar";

const speech = { key: "speech", token: "selected" };
const down = { ...speech, type: "step", direction: "down" } as const;
const up = { ...down, direction: "up" } as const;

function fixture() {
  const saved: number[] = [];
  const store = {
    config: defaultConfig(),
    revision: "0",
    async save(config: unknown, expected?: string) {
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.equal(expected, store.revision);
      store.revision = String(Number(expected) + 1);
      store.config = config as Config;
      return store.config;
    },
  };
  const edit = createToolbarEditor(store, async () => {
    saved.push(store.config.selection.speechIndex);
  });
  return { store, saved, edit };
}

test("steps arriving during a save start from the updated order and share one write", async () => {
  const { store, saved, edit } = fixture();
  const last = toolbarItems(store.config).length - 1;
  const first = edit(down);
  await Promise.resolve();
  const held = Array.from({ length: 10 }, () => edit(down));
  await Promise.all([
    first,
    ...held,
    edit(up),
    edit({ ...speech, type: "pin", pinned: false }),
  ]);
  assert.deepEqual(saved, [2, last - 1]);
  assert.equal(store.config.selection.speechPinned, false);
  assert.equal(toolbarItems(store.config)[last - 1].key, "speech");
});
test("a blocked step is a no-op and a rejected edit does not block the next gesture", async () => {
  const { store, saved, edit } = fixture();
  await edit(up);
  await edit(up);
  assert.deepEqual(saved, [0]);
  await assert.rejects(edit({ ...down, key: "removed" }));
  await edit(down);
  assert.equal(store.config.selection.speechIndex, 1);
  assert.deepEqual(saved, [0, 1]);
});
