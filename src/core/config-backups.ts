import { lstat, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { ConfigBackup } from "../shared/api";

const previous = "config.json.bak";
const unavailable = "备份已更改或移除。请刷新列表后重试。";
const pattern =
  /^(\d{4}-\d{2}-\d{2}T\d{2})-(\d{2})-(\d{2})-(\d{3})Z-(before-upgrade|before-import|before-restore|before-download|conflict-local|conflict-remote|external-local)-[0-9a-f]{6}\.json$/;

async function info(file: string) {
  try {
    return await lstat(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

// Only enumerate metadata. Old snapshots can contain large prompt templates.
export async function listConfigBackups(dir: string) {
  const entries: ConfigBackup[] = [];
  const last = await info(path.join(dir, previous));
  if (last?.isFile())
    entries.push({
      fileName: previous,
      source: "previous",
      savedAt: last.mtimeMs,
    });
  const folder = path.join(dir, "backups");
  if ((await info(folder))?.isDirectory()) {
    for (const file of await readdir(folder, { withFileTypes: true })) {
      if (!file.isFile()) continue;
      const match = pattern.exec(file.name);
      if (!match) continue;
      const [, hour, minute, second, ms, label] = match;
      const savedAt = Date.parse(
        hour + ":" + minute + ":" + second + "." + ms + "Z",
      );
      if (Number.isFinite(savedAt))
        entries.push({
          fileName: file.name,
          source: label as ConfigBackup["source"],
          savedAt,
        });
    }
  }
  return entries.sort(
    (a, b) => b.savedAt - a.savedAt || a.fileName.localeCompare(b.fileName),
  );
}

export async function readConfigBackup(
  dir: string,
  selected: Pick<ConfigBackup, "fileName" | "savedAt">,
) {
  // Resolve a current list entry, never a caller-provided path. The rolling
  // backup may have been replaced since the list was opened.
  const backup = (await listConfigBackups(dir)).find(
    (b) => b.fileName === selected.fileName && b.savedAt === selected.savedAt,
  );
  if (!backup) throw Error(unavailable);
  const folder = backup.source === "previous" ? dir : path.join(dir, "backups");
  const file = path.join(folder, backup.fileName);
  const stat = await info(file);
  if (
    !stat?.isFile() ||
    (backup.source === "previous" && stat.mtimeMs !== backup.savedAt)
  )
    throw Error(unavailable);
  if (stat.size > 2_000_003) throw Error("配置文件超过 2 MB");
  return { backup, raw: await readFile(file, "utf8") };
}
