import {
  mkdir,
  readFile,
  writeFile,
  rename,
  copyFile,
  open,
} from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { initialTargetLanguage } from "../shared/languages";
import { parseJsonFile } from "../shared/json-file";
import type { ConfigBackup, ConfigRecovery } from "../shared/api";
import {
  defaultConfig,
  mergeConfig,
  NewerConfigError,
  parseConfig,
  type CredentialMove,
  type Config,
} from "../shared/config";
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object")
    return (
      "{" +
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => JSON.stringify(k) + ":" + canonical(v))
        .join(",") +
      "}"
    );
  return JSON.stringify(value);
}
export const digest = (value: unknown) =>
  createHash("sha256").update(canonical(value)).digest("hex");
export async function atomicWrite(file: string, data: string) {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = file + "." + randomUUID() + ".tmp";
  const handle = await open(temp, "wx", 0o600);
  try {
    await handle.writeFile(data, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(temp, file);
}
export async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return parseJsonFile(await readFile(file, "utf8")) as T;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return fallback;
    throw Error(
      `本机状态文件无法读取：${path.basename(file)}。请先备份并恢复。`,
    );
  }
}
export class ConfigStore {
  private value: Config = defaultConfig();
  private persisted = "";
  private savedConflict = false;
  private queue: Promise<unknown> = Promise.resolve();
  recovery?: ConfigRecovery;
  credentialMoves: CredentialMove[] = [];
  parse(input: unknown) {
    // An imported old "follow" value has no target of its own. Do not re-detect on this device.
    return parseConfig(input, [], () => this.value.defaults.targetLanguage);
  }
  private readConfig(raw: string) {
    const moves: CredentialMove[] = [];
    const config = parseConfig(raw, moves, () =>
      initialTargetLanguage(this.preferredLanguages()),
    );
    this.credentialMoves = moves;
    return this.normalize(config);
  }
  constructor(
    readonly dir: string,
    private readonly normalize: (config: Config) => Config = (config) => config,
    private readonly preferredLanguages: () => readonly string[] = () => [],
  ) {}
  get file() {
    return path.join(this.dir, "config.json");
  }
  get config() {
    return structuredClone(this.value);
  }
  get revision() {
    return digest(this.value);
  }
  private async persist(raw: string) {
    await atomicWrite(this.file, raw);
    this.persisted = raw;
    this.savedConflict = false;
  }
  async init() {
    this.recovery = undefined;
    this.savedConflict = false;
    await mkdir(this.dir, { recursive: true });
    let raw: string;
    try {
      raw = await readFile(this.file, "utf8");
      this.value = this.readConfig(raw);
      this.persisted = raw;
    } catch (e) {
      // A downgrade is not corruption. Never replace a newer profile with
      // older preferences (in particular, older application exclusions).
      if (e instanceof NewerConfigError) throw e;
      if ((e as NodeJS.ErrnoException).code === "ENOENT") {
        this.value = this.normalize(defaultConfig(this.preferredLanguages()));
        await this.persist(JSON.stringify(this.value, null, 2));
        return;
      }
      const broken = path.join(this.dir, `config-invalid-${Date.now()}.json`);
      await copyFile(this.file, broken);
      const originalFile = path.basename(broken);
      try {
        this.value = this.readConfig(
          await readFile(this.file + ".bak", "utf8"),
        );
        this.recovery = { source: "backup", originalFile };
      } catch (error) {
        if (error instanceof NewerConfigError) throw error;
        this.value = this.normalize(defaultConfig(this.preferredLanguages()));
        // The user's exclusions are unavailable. Leave automatic reads off
        // until they can review the list or restore a working configuration.
        this.value.selection.automatic = false;
        this.recovery = { source: "defaults", originalFile };
      }
      await this.persist(JSON.stringify(this.value, null, 2));
      return;
    }
    const original = parseJsonFile(raw);
    const persistUpgrade = [14, 15, 16, 17].includes(original.schemaVersion);
    if (
      persistUpgrade ||
      original.defaults.targetLanguage === "system" ||
      original.defaults.targetLanguage === "auto"
    ) {
      // Older schemas may still need credential moves on startup. Freeze only
      // their language until the existing credential migration has finished.
      const upgraded = persistUpgrade
        ? this.value
        : {
            ...original,
            defaults: {
              ...original.defaults,
              targetLanguage: this.value.defaults.targetLanguage,
            },
          };
      const serialized = JSON.stringify(upgraded, null, 2) + "\n";
      // Leave a large but valid legacy file readable on the next launch.
      // A later explicit save will run the normal size check.
      if (Buffer.byteLength(serialized) > 2_000_000) return;
      // A subsequent autosave rotates .bak. Keep the exact pre-upgrade file
      // independently, without re-parsing it through the current schema.
      if (persistUpgrade) await this.writeBackup("before-upgrade", raw);
      await atomicWrite(this.file + ".bak", raw);
      await this.persist(serialized);
    }
  }
  private prepare(input: unknown) {
    const next = parseConfig(this.normalize(this.parse(input)));
    const serialized = JSON.stringify(next, null, 2) + "\n";
    if (Buffer.byteLength(serialized) > 2_000_000)
      throw Error("配置文件超过 2 MB");
    return { next, serialized };
  }
  canSerialize(input: Config): boolean {
    try {
      this.prepare(input);
      return true;
    } catch {
      return false;
    }
  }
  previewImport(input: string, backup?: ConfigBackup) {
    const { next: config } = this.prepare(input);
    const revision = this.revision;
    const identical = digest(config) === revision;
    let mergeUnchanged = identical;
    let mergeError: string | undefined;
    if (!backup && !identical) {
      try {
        const { next } = this.prepare(mergeConfig(this.value, config));
        mergeUnchanged = digest(next) === revision;
      } catch (error) {
        mergeError = (error as Error).message;
      }
    }
    return { config, revision, mergeError, backup, identical, mergeUnchanged };
  }
  async save(input: unknown, expected = this.revision): Promise<Config> {
    const { next, serialized } = this.prepare(input);
    const task = this.queue.then(async () => {
      if (expected !== this.revision)
        throw Error("配置已被其他窗口或同步更新，请重新载入后重试");
      const previous = await readFile(this.file, "utf8").catch((error) => {
        if (error.code === "ENOENT") return null;
        throw error;
      });
      if (previous !== null && previous !== this.persisted) {
        // Reformatting or adding a BOM in an editor does not change settings.
        try {
          if (
            digest(parseJsonFile(previous)) ===
            digest(parseJsonFile(this.persisted))
          )
            this.persisted = previous;
        } catch {
          // A damaged external edit also needs to stay intact.
        }
      }
      if (previous !== this.persisted) {
        // Keep the last working version if the primary file was changed
        // externally. Repeated autosave attempts need just one snapshot.
        if (previous !== null && !this.savedConflict) {
          await this.backup("external-local");
          this.savedConflict = true;
        }
        throw Error(
          "配置文件已在应用外更改或移除。为避免覆盖，未保存本次修改。请核对文件后重启伴读雀。",
        );
      }
      // An unchanged save must not rotate the last distinct backup. Legacy
      // files still need their first explicit save after credential migration.
      if (
        digest(next) === expected &&
        parseJsonFile(previous).schemaVersion === next.schemaVersion
      )
        return this.config;
      await atomicWrite(this.file + ".bak", previous);
      await this.persist(serialized);
      this.value = next;
      return this.config;
    });
    this.queue = task.catch(() => {});
    return task;
  }
  async backup(
    label: Exclude<ConfigBackup["source"], "previous" | "before-upgrade">,
    value: Config = this.config,
  ) {
    return this.writeBackup(label, JSON.stringify(parseConfig(value), null, 2));
  }
  private async writeBackup(
    label: Exclude<ConfigBackup["source"], "previous">,
    raw: string,
  ) {
    const file = path.join(
      this.dir,
      "backups",
      `${new Date().toISOString().replace(/[:.]/g, "-")}-${label}-${randomUUID().slice(0, 6)}.json`,
    );
    await atomicWrite(file, raw);
    return file;
  }
}
