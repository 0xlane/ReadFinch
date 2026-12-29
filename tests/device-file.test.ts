import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { DeviceFile } from "../src/core/device-file";
import { DavSettingsSchema, davUrl } from "../src/core/sync";

const initial = {
  enabled: false,
  url: "",
  username: "",
  remotePath: "ReadFinch/config.json",
};
async function setup() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "readfinch-device-"));
  const file = path.join(dir, "device-sync.json");
  const settings = new DeviceFile(file, (raw) => DavSettingsSchema.parse(raw));
  return { dir, file, settings };
}
test("optional settings distinguish first use, an intact file and invalid data", async () => {
  const { file, dir, settings } = await setup();
  assert.deepEqual(await settings.read(initial), initial);
  assert.equal(settings.unavailable, false);
  assert.deepEqual(await readdir(dir), []);
  const edited = { ...initial, username: "Alice" };
  await writeFile(file, "\uFEFF" + JSON.stringify(edited));
  assert.deepEqual(await settings.read(initial), edited);
  assert.equal(settings.unavailable, false);
  for (const broken of [
    "{",
    "null",
    '{"url":5}',
    JSON.stringify({ ...edited, enabled: "false" }),
  ]) {
    await writeFile(file, broken);
    assert.deepEqual(await settings.read(initial), initial);
    assert.equal(settings.unavailable, true);
    assert.equal(await readFile(file, "utf8"), broken);
  }
});
test("a concurrent edit preserves one original and the last preference", async () => {
  const { file, dir, settings } = await setup();
  const broken = Buffer.from([123, 255, 0, 33]);
  await writeFile(file, broken);
  await settings.read(initial);
  const changed = { ...initial, url: "http://127.0.0.1:1/" };
  const order: string[] = [];
  await Promise.all([
    settings.save(initial, async () => {
      await new Promise((resolve) => setTimeout(resolve, 15));
      order.push("first");
    }),
    settings.save(changed, async () => {
      order.push("second");
    }),
  ]);
  assert.deepEqual(order, ["first", "second"]);
  assert.equal(settings.unavailable, false);
  assert.deepEqual(await settings.read(initial), changed);
  const backups = (await readdir(dir)).filter((name) => name.endsWith(".bak"));
  assert.equal(backups.length, 1);
  assert.deepEqual(await readFile(path.join(dir, backups[0])), broken);
});
test("unreadable original data blocks a replacement when it cannot be backed up", async () => {
  const { file, settings } = await setup();
  await mkdir(file);
  await settings.read(initial);
  assert.equal(settings.unavailable, true);
  let started = false;
  await assert.rejects(
    settings.save(initial, async () => {
      started = true;
    }),
    /无法备份原文件/,
  );
  assert.equal(started, false);
  assert.equal(settings.unavailable, true);
});
test("a malformed WebDAV URL reports the localized input error", () => {
  for (const url of ["", "not a server", "file:///folder", "https://"])
    assert.throws(() => davUrl({ ...initial, url }), /WebDAV 地址无效/);
});
