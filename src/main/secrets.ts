import path from "node:path";
import { z } from "zod";
import { atomicWrite, readJson } from "../core/store";
import { t } from "../shared/i18n";
type Credential = { value: string; scope: string };
const stored = z.record(
  z.string(),
  z.looseObject({ value: z.string(), scope: z.string() }),
);
const encrypted = z.record(
  z.string(),
  z.looseObject({ ciphertext: z.string(), scope: z.string() }),
);

// Only old installations need the OS key store. New credentials never use it.
async function decryptLegacy(ciphertext: string) {
  const { safeStorage } = await import("electron");
  if (!(await safeStorage.isAsyncEncryptionAvailable()))
    throw Error("Legacy storage unavailable");
  return (
    await safeStorage.decryptStringAsync(Buffer.from(ciphertext, "base64"))
  ).result;
}

export class Secrets {
  private values: Record<string, Credential> = {};
  private requireOriginal = false;
  unavailable?: "credentials.json" | "credentials.enc.json";
  constructor(
    private dir: string,
    private decrypt = decryptLegacy,
  ) {}
  private get file() {
    return path.join(this.dir, "credentials.json");
  }
  init() {
    const task = this.queue.then(() => this.load());
    this.queue = task.catch(() => {});
    return task;
  }
  private async load() {
    let file: NonNullable<Secrets["unavailable"]> = "credentials.json";
    let migrating = false;
    try {
      // A file containing JSON null is damaged, not a fresh installation.
      const saved = await readJson<unknown>(this.file, undefined);
      if (saved !== undefined) this.values = stored.parse(saved);
      else {
        // Never re-import a deleted credential while retrying a failed read.
        if (this.requireOriginal) return;
        migrating = true;
        file = "credentials.enc.json";
        const legacy = encrypted.parse(
          await readJson<unknown>(path.join(this.dir, file), {}),
        );
        const migrated: Record<string, Credential> = {};
        for (const [id, record] of Object.entries(legacy)) {
          try {
            migrated[id] = {
              value: await this.decrypt(record.ciphertext),
              scope: record.scope,
            };
          } catch {
            // Preserve the original encrypted file; unavailable keys can be re-entered.
          }
        }
        file = "credentials.json";
        await atomicWrite(this.file, JSON.stringify(migrated));
        this.values = migrated;
      }
      this.requireOriginal = false;
      this.unavailable = undefined;
    } catch {
      // Never expose partial values or write through a failed read.
      this.values = {};
      this.requireOriginal = !migrating;
      this.unavailable = file;
    }
  }
  private checkAvailable() {
    if (this.unavailable)
      throw Error(t("本机凭据文件无法读取，请在设置中重试。"));
  }
  ids(scopeFor: (id: string) => string) {
    return Object.keys(this.values).filter(
      (id) => this.values[id].scope === scopeFor(id),
    );
  }
  async get(id: string, scope: string) {
    // A connection probe may start immediately after the editor loses focus.
    await this.queue;
    this.checkAvailable();
    const record = this.values[id];
    return record?.scope === scope ? record.value : undefined;
  }
  private queue: Promise<unknown> = Promise.resolve();
  set(id: string, value: string, scope: string) {
    const task = this.queue.then(() => this.write(id, value, scope));
    this.queue = task.catch(() => {});
    return task;
  }
  private async write(id: string, value: string, scope: string) {
    this.checkAvailable();
    if (
      !/^(text|ocr|headers):[\w-]+$|^webdav$/.test(id) ||
      value.length > 16000
    )
      throw Error("凭据字段无效");
    const next = { ...this.values };
    if (value) next[id] = { value, scope };
    else delete next[id];
    await atomicWrite(this.file, JSON.stringify(next));
    this.values = next;
  }
}
