import { randomUUID } from "node:crypto";
import { copyFile } from "node:fs/promises";
import { atomicWrite, readJson } from "./store";
import { t } from "../shared/i18n";

// Optional device preferences must not prevent startup. Keep a broken file
// untouched until its owner explicitly changes the corresponding preference.
export class DeviceFile<T> {
  unavailable = false;
  private writes = Promise.resolve();
  constructor(
    private readonly file: string,
    private readonly parse: (raw: unknown) => T,
  ) {}

  async read(fallback: T) {
    try {
      const raw = await readJson<unknown>(this.file, undefined);
      const value = raw === undefined ? fallback : this.parse(raw);
      this.unavailable = false;
      return value;
    } catch {
      this.unavailable = true;
      return fallback;
    }
  }

  save(value: T, beforeWrite?: () => Promise<void>) {
    const write = this.writes.then(async () => {
      if (this.unavailable) {
        try {
          await copyFile(this.file, this.file + "." + randomUUID() + ".bak");
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT")
            throw Error(t("无法备份原文件，本次修改未保存。"));
        }
      }
      await beforeWrite?.();
      await atomicWrite(this.file, JSON.stringify(value));
      this.unavailable = false;
    });
    this.writes = write.catch(() => {});
    return write;
  }
}
