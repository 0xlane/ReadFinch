import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import type { ConfigBackup } from "../shared/api";
import { getLocale, t } from "../shared/i18n";
import "./config-backups.css";

const sources: Record<ConfigBackup["source"], string> = {
  previous: "上次保存前",
  "before-upgrade": "配置升级前",
  "before-import": "导入前",
  "before-restore": "恢复前",
  "before-download": "下载远程配置前",
  "conflict-local": "同步冲突时的本机配置",
  "conflict-remote": "同步冲突时的远程配置",
  "external-local": "外部修改前的本机配置",
};

export function backupLabel(entry: ConfigBackup) {
  return (
    t(sources[entry.source]) +
    " · " +
    new Date(entry.savedAt).toLocaleString(getLocale())
  );
}

export function ConfigBackups({
  revision,
  busy,
  review,
}: {
  revision: string;
  busy: boolean;
  review: (entry: ConfigBackup, trigger: HTMLButtonElement) => void;
}) {
  const [open, setOpen] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [rows, setRows] = useState<ConfigBackup[]>();
  const [error, setError] = useState("");
  const group = useRef<HTMLDetailsElement>(null);
  const scrollOnLoad = useRef(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setRows(undefined);
    setError("");
    void window.readfinch.call("configBackups").then(
      (entries) => {
        if (!cancelled) setRows(entries);
      },
      () => {
        if (!cancelled) setError(t("无法读取备份列表。请检查数据目录后重试。"));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [open, revision, refresh]);
  useLayoutEffect(() => {
    if (open && (rows || error) && scrollOnLoad.current) {
      group.current?.scrollIntoView({ block: "nearest" });
      scrollOnLoad.current = false;
    }
  }, [open, rows, error]);

  return (
    <details
      className="config-backups"
      ref={group}
      onToggle={(e) => {
        const expanded = e.currentTarget.open;
        scrollOnLoad.current = expanded;
        if (!expanded) {
          setRows(undefined);
          setError("");
        }
        setOpen(expanded);
      }}
    >
      <summary>{t("查看配置备份")}</summary>
      <div className="config-backups-heading">
        <span>{t("选择一份备份查看差异。恢复前会自动备份当前配置。")}</span>
        <button
          className="icon-button"
          title={t("刷新备份列表")}
          aria-label={t("刷新备份列表")}
          disabled={busy || (!rows && !error)}
          onClick={() => setRefresh((r) => r + 1)}
        >
          <RefreshCw size={15} />
        </button>
      </div>
      {error ? (
        <p role="alert">{error}</p>
      ) : !rows ? (
        <p role="status">{t("正在读取备份…")}</p>
      ) : !rows.length ? (
        <p role="status">
          {t("暂无配置备份。修改设置后，上一个版本会保留在这里。")}
        </p>
      ) : (
        <ul>
          {rows.map((entry) => {
            const label = backupLabel(entry);
            return (
              <li key={entry.fileName} title={entry.fileName}>
                <span>{label}</span>
                <button
                  className="secondary"
                  disabled={busy}
                  aria-label={t("预览备份 {0}", label)}
                  onClick={(event) => review(entry, event.currentTarget)}
                >
                  {t("预览")}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </details>
  );
}
