import test from "node:test";
import assert from "node:assert/strict";
import { SilentOcr } from "../src/core/silent-ocr";

function fixture() {
  const clipboard = {
    value: "previous",
    writes: [] as string[],
    readText: async () => clipboard.value,
    has: async () => false,
    writeText: async (value: string) => {
      clipboard.writes.push(value);
    },
  };
  return { worker: new SilentOcr(), clipboard };
}
test("silent OCR copies only complete non-empty results and preserves indentation", async () => {
  const { worker, clipboard } = fixture();
  assert.equal(await worker.copy(async () => " \n ", clipboard), "empty");
  await assert.rejects(
    worker.copy(async () => {
      throw Error("offline failure");
    }, clipboard),
  );
  assert.deepEqual(clipboard.writes, []);
  assert.equal(
    await worker.copy(async () => "  one\r\ntwo\n", clipboard),
    "copied",
  );
  assert.deepEqual(clipboard.writes, ["  one\ntwo"]);
});
test("a stale worker cannot overwrite newer copies, even when cancellation is ignored", async () => {
  const { worker, clipboard } = fixture();
  assert.equal(
    await worker.copy(async () => {
      clipboard.value = "newer";
      return "old";
    }, clipboard),
    "changed",
  );
  let release!: (value: string) => void;
  let notify!: () => void;
  const gate = new Promise<string>((resolve) => {
    release = resolve;
  });
  const started = new Promise<void>((resolve) => {
    notify = resolve;
  });
  const first = worker.copy(async () => {
    notify();
    return gate;
  }, clipboard);
  await started;
  await worker.copy(async () => "second", clipboard);
  release("first");
  assert.equal(await first, "cancelled");
  const pending = worker.copy(async () => "unwanted", clipboard);
  worker.cancel();
  assert.equal(await pending, "cancelled");
  assert.deepEqual(clipboard.writes, ["second"]);
});
